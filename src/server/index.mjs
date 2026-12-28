import fs from "node:fs/promises";
import path from "node:path";
import { projectRoot } from "../shared/paths.mjs";
import { installOfficialPacks } from "../shared/block-packs.mjs";
import { followOnRead, followShipped } from "../shared/shipped-blocks.mjs";
import { homeFailure, makeDefaultHome } from "../editor/home-page.mjs";
import { ensureDefaultFolder } from "./default-folder.mjs";
import { internalWorkspace } from "../shared/gallery-paths.mjs";
import { createProjects } from "./projects.mjs";
import { bringShippedIconThemes } from "./icon-themes.mjs";
import { devServes } from "./request-guard.mjs";
import { sourceWatched } from "./app-routes.mjs";
import { earlyScript, withEarlyScript } from "../workbench/early-script.mjs";

// The Vite dev-server plugin of npm run dev:local and of the servers the gallery commands start in a
// source checkout (src/cli/server-process.mjs): the service's routes (./projects.mjs: the app host and the folders' runtimes,
// which the release's own server serves too: ./production.mjs) in Vite's middleware, before Vite's own, and
// Vite only for the workbench (src/workbench/app/, React: its modules transformed, their hot reload)
// and public/ (the kit's and vendors' files by their path, what npm run dev's predev wrote). Vite's
// watcher (chokidar) tells the routes of a change in the kit's sources and the editor's modules; the app host watches the global
// places itself (./app-routes.mjs), each folder's runtime its folder.

const workbenchPage = path.join(projectRoot, "src", "workbench", "app", "index.html");

/** Prepare the app host's first start, as the release's server does (./production.mjs): the default folder, Gallery's own block
 * packs, their updates, and the initial home page (the file icon theme Gallery ships comes once it listens, below). No workspace is
 * made, <data>/workspace least of all (G9): Gallery's own things are the global places', named by the app root
 * (shared/gallery-paths.mjs internalWorkspace, a path never made). */
export async function prepareHost() {
  const root = internalWorkspace();
  // The default folder (我的文档), registered once at the first start (./default-folder.mjs).
  await ensureDefaultFolder({ log: (line) => console.log(`[gallery] ${line}`) });
  // What Gallery kept of the local folders before stage 1b is moved once the server holds the data folder's lease (./projects.mjs listening).
  // Gallery's own packs installed (once each, then as this Gallery's), its blocks as they were added
  // brought up to this Gallery's, now and whenever the catalog reads them.
  await installOfficialPacks(root, { log: (line) => console.log(`[gallery] ${line}`) });
  followOnRead(root, (line) => console.log(`[gallery] ${line}`));
  followShipped(root);
  const home = await makeDefaultHome(root);
  if (home.did === "made") console.log(`[gallery] the default home page made: ${home.file} (${home.cards.length} cards)`);
  else if (home.did === "failed") console.warn(`[gallery] ${homeFailure(home)}`); // and the server starts all the same
  return { home };
}

export function reportPreview() {
  return {
    name: "gallery",
    apply: "serve",
    configureServer(server) {
      // What this server is: one a gallery command started (GALLERY_SERVER_KIND=cli, src/cli/server-process.mjs),
      // which gallery stop stops, or npm run dev's, stopped where it runs.
      const kind = process.env.GALLERY_SERVER_KIND === "cli" ? "cli" : "dev";
      // The page's first script (../workbench/early-script.mjs), bundled at the first page asked for, again when a file of it changed.
      let early = null;
      const earlyText = () => (early ??= earlyScript({ minify: false }).catch((error) => { early = null; throw error; }));
      server.watcher.on("all", (event, file) => { void early?.then(({ files }) => { if (files.includes(path.resolve(file))) early = null; }, () => {}); });
      const routes = createProjects({
        logger: server.config.logger,
        kind,
        // The workbench's page, Vite's way (/@vite/client and the React refresh preamble added).
        workbenchPage: async (url, request) => server.transformIndexHtml(url, withEarlyScript(await fs.readFile(workbenchPage, "utf8"), (await earlyText()).text), request.originalUrl),
        closeServer: async () => {
          server.httpServer?.closeAllConnections?.();
          await server.close();
        },
      });
      server.httpServer?.once("listening", () => {
        const port = server.httpServer.address()?.port;
        if (!port) return;
        routes.listening(port).then(() => {
          // The file icon theme Gallery ships, imported once, after the server listens as the release's is (./icon-themes.mjs).
          const iconThemes = bringShippedIconThemes({ log: (line) => console.log(`[gallery] ${line}`), arrived: (theme) => routes.changed("addDir", theme) });
          server.httpServer.once("close", () => { void iconThemes.stop(); void routes.close(); });
        }, async error => { server.config.logger.error(error.message); await routes.close(); await server.close(); });
      });
      // Registered here, before Vite's own middlewares, so these routes win over Vite's static files and its SPA fallback.
      server.middlewares.use(routes.handle);
      // What the routes leave to Vite: the workbench's modules, the packages, public/ and Vite's own alone, never as a page
      // (./request-guard.mjs devServes: its root is the whole checkout, whose every file it would hand out on Gallery's origin).
      server.middlewares.use((request, response, next) => {
        let pathname = "/";
        try {
          pathname = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
        } catch {}
        if (devServes(pathname, request.headers, { root: server.config.root, cacheDir: server.config.cacheDir })) return next();
        response.statusCode = 404;
        response.setHeader("Content-Type", "text/plain; charset=utf-8");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.end("Not found");
      });
      // The app host follows the global places itself (./app-routes.mjs).
      server.watcher.add(sourceWatched);
      server.watcher.on("all", (event, file) => routes.changed(event, file));
      // A file the watcher cannot watch (EBUSY or EPERM: another program holds it on Windows) is said and
      // passed over: unheard, chokidar's error event stopped the whole server (2026-11-08, 2026-11-13).
      server.watcher.on("error", (error) => server.config.logger.warn(`[gallery] not watched: ${error?.path ?? ""} (${error?.code ?? error?.message ?? error})`));
    },
  };
}
