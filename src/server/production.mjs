import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import { kitPublicDirectory, release, releaseFile, vendorDirectory, workbenchDirectory } from "../shared/paths.mjs";
import { serviceLocation } from "../shared/service-location.mjs";
import { internalWorkspace } from "../shared/gallery-paths.mjs";
import { serve } from "../shared/http.mjs";
import { layoutOf } from "../shared/places.mjs";
import { homeFailure, makeDefaultHome } from "../editor/home-page.mjs";
import { ensureDefaultFolder } from "./default-folder.mjs";
import { installOfficialPacks } from "../shared/block-packs.mjs";
import { followOnRead, followShipped } from "../shared/shipped-blocks.mjs";
import { createProjects } from "./projects.mjs";
import { bringShippedIconThemes } from "./icon-themes.mjs";
import { recoverAtStart } from "../migrations/index.mjs";
import { serveStatic } from "./static.mjs";
import { workbenchPolicy } from "./web-frame.mjs";

// The release's server (docs/render.md, "Live preview"): node:http on 127.0.0.1, no Vite. The
// service's routes (./projects.mjs: the app host and the folders' runtimes, the dev server's own), then the built workbench and the
// kit's and vendors' files by their path (./static.mjs), else 404. Started
// by a gallery command as its own process (dist/server.mjs --port <n>: ./start.mjs, a keeper running it
// as its worker and starting it again when it crashes: ./supervisor.mjs; GALLERY_SERVER_KIND says "cli"),
// detached, or in the foreground by gallery serve. It stops on POST /__gallery/workspace/stop
// (gallery stop, and a command replacing an older Gallery's server), on SIGINT/SIGTERM, and by itself
// when the package it runs from is replaced (npm i -g of another version writes a new release.json:
// its chunks, browser modules and kit are then another version's, which it would serve under its own
// stamps), so that its keeper (or the next command) starts the new one. Closing, it ends the pages' event streams,
// takes its announcement away (<data>/server.json) and keeps its port in <data>/last-port.

/**
 * Start the server on `port` (127.0.0.1 only). `web`: the built workbench's folder (index.html,
 * assets/), the release's; `kind`: "cli" (default) or "dev"; `exit(code, why)`: what ends the process once it
 * closed (POST stop, a signal: why "stopped"; a new release: why "replaced", which a worker ends with an exit
 * code its keeper starts the new package's server on: ./start.mjs); `watch`: whether the folders and the global places are watched. Resolves to
 * { server, port, routes, close() } once it listens and has announced itself. A migration a process ended in the middle of its
 * commit goes on to its end first (gallery migrate: src/migrations/index.mjs recoverAtStart, 7.5's 6), before the default
 * folder is read.
 */
export async function startProductionServer(options = {}) {
  await recoverAtStart({ logger: options.log ?? console });
  return startServer(options);
}

async function startServer({
  port, web = workbenchDirectory, kind = process.env.GALLERY_SERVER_KIND === "dev" ? "dev" : "cli",
  exit = (code = 0) => process.exit(code), watch = true, signals = true, log = console,
} = {}) {
  // The server holds no workspace (0.5.0: ./app-routes.mjs, the app host): nothing of one is made, <data>/workspace least of all
  // (G9); what Gallery's own things are named by is the app root, a path that is never made (shared/gallery-paths.mjs
  // internalWorkspace: shared/places.mjs layoutOf names the global places for it).
  const root = internalWorkspace();
  // The default folder (我的文档), registered once at the first start (./default-folder.mjs).
  const folder = await ensureDefaultFolder({ log: (line) => log.log(`[gallery] ${new Date().toISOString()} ${line}`) });
  if (folder.did === "made" || folder.did === "registered") log.log(`[gallery] ${new Date().toISOString()} the default folder: ${folder.root}`);
  // What Gallery kept of the local folders before stage 1b is moved once the server holds the data folder's lease (./projects.mjs listening).
  // Gallery's own packs installed (once each, then as this Gallery's: shared/block-packs.mjs), its blocks as
  // they were added brought up to this Gallery's, now and whenever the catalog reads them (shared/shipped-blocks.mjs).
  await installOfficialPacks(root, { log: (line) => log.log(`[gallery] ${new Date().toISOString()} ${line}`) });
  followOnRead(root, (line) => log.log(`[gallery] ${new Date().toISOString()} ${line}`));
  followShipped(root);
  // The default home page, once (src/editor/home-page.mjs), before the routes read the catalog. (What the page service keeps of its
  // writes is the page's state, layoutOf's pageState: the data folder.)
  const home = await makeDefaultHome(root, { stateDirectory: layoutOf(root).pageState });
  if (home.did === "made") log.log(`[gallery] ${new Date().toISOString()} the default home page made: ${home.file} (${home.cards.length} cards)`);
  else if (home.did === "failed") log.warn(`[gallery] ${new Date().toISOString()} ${homeFailure(home)}`); // and the server starts all the same
  let server = null;
  let releaseWatch = null;
  let iconThemes = null;
  const layout = serviceLocation();
  // Closed: no new request, every open one (the pages' event streams) ended, the port kept for next time.
  const closeServer = async () => {
    if (releaseWatch) fs.unwatchFile(releaseFile, releaseWatch);
    await fsp.writeFile(layout.lastPortFile, `${port}\n`).catch(() => {});
    await new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    await iconThemes?.stop();
  };
  const logger = { info: (text) => log.log(text), warn: (text) => log.warn(text), error: (text) => log.error(text) };
  let replaced = false; // the package replaced under it: said to exit, so that its keeper starts the new one
  const routes = createProjects({ watch, logger, kind, closeServer, exit: () => exit(0, replaced ? "replaced" : "stopped") });
  server = http.createServer((request, response) => {
    routes.handle(request, response, async (error) => {
      if (error) {
        log.error(`[gallery] ${request.method} ${request.url}: ${error.stack ?? error.message}`);
        if (!response.headersSent) serve(response, { status: 500 });
        else response.end();
        return;
      }
      try {
        if (await serveStatic(request, response, { web, kit: kitPublicDirectory, vendor: vendorDirectory, workbench: workbenchPolicy(routes.sandboxOrigin) })) return;
      } catch (failure) {
        log.error(`[gallery] ${request.url}: ${failure.message}`);
      }
      if (!response.headersSent) serve(response, { status: 404 });
    });
  });
  // An open page's event stream stays open for as long as the page: never timed out (the request is read whole at once).
  // A connection idle between two requests is kept two minutes (5 s until 2026-12-16): longer than the HTTP clients a host's process
  // is likely written with keep one (Node's agent 5 s, or a second short of the server's `Keep-Alive: timeout=…`; fetch following
  // that word too; .NET 60 s; Go's net/http and Rust's hyper 90 s), so that such a client lets an idle connection go before the
  // server does. One the server closes as a client asks on it, or while its thread is too busy to read the request already in it
  // (a large document read or made: its timers run before it reads), is reset with the request unread, a host's request answered
  // by nothing (src/embed/host.mjs's own take a connection each, for that). A browser (which keeps one for minutes) looks at a
  // connection before it asks on it, and asks again by itself where one fails before any answer. Node's `headersTimeout` (60 s) and
  // `requestTimeout` (5 min) stay: they count from a request's first byte, never the idle time before it.
  server.keepAliveTimeout = 120_000;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  port = server.address().port;
  try { await routes.listening(port); } catch (error) { await closeServer(); await routes.close(); throw error; }
  // The file icon theme Gallery ships (Material Icon Theme), imported once into the asset folder, not used (./icon-themes.mjs): after
  // the server listens, nothing of its start waiting for it.
  iconThemes = bringShippedIconThemes({ log: (line) => log.log(`[gallery] ${new Date().toISOString()} ${line}`), arrived: (theme) => routes.changed("addDir", theme) });
  // The package replaced under it (an upgrade): it stops, as POST stop stops it, and the next command starts the new one.
  if (release) {
    const text = fs.readFileSync(releaseFile, "utf8");
    releaseWatch = () => {
      let now = null;
      try {
        now = fs.readFileSync(releaseFile, "utf8");
      } catch {}
      if (now === text) return;
      log.log("[gallery] The package was replaced (another version installed): this server stops; its keeper (or the next gallery command) starts the new one.");
      replaced = true;
      routes.stop();
    };
    fs.watchFile(releaseFile, { interval: 3000, persistent: false }, releaseWatch);
  }
  if (signals) for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, () => routes.stop());
  return {
    server,
    port,
    routes,
    /** The file icon theme Gallery ships put there (or found there, or not: installShippedIconThemes' answer): the tests wait for it. */
    iconThemes: iconThemes.done,
    /** Closed without ending the process (the tests). */
    async close() {
      await closeServer();
      await routes.close();
    },
  };
}
