"use strict";
// A verified update given to macOS's updater (docs/desktop.md "Check for updates", **Signed Macs**). Electron's autoUpdater is
// Squirrel.Mac, which takes an address and fetches by itself, saying nothing of how far it is; so the app fetches the ZIP
// (update-download.cjs) and Squirrel is given an address on this computer: a server on 127.0.0.1 alone, its two addresses under a
// secret made for this one time, there only until Squirrel has the file. Squirrel unpacks it and checks the application's signature
// against the installed one's, as it does for a file from anywhere; nothing here says the update is good.
const http = require("node:http");
const { createReadStream } = require("node:fs");
const { stat } = require("node:fs/promises");
const { randomBytes } = require("node:crypto");

/** Seconds in which Squirrel neither asks for anything nor finishes: unpacking and checking come after its last byte. */
const QUIET = 5 * 60;

/** Resolves once Squirrel has `file` unpacked, checked and ready for the next quit; rejects with its reason. `second`: update-download.cjs. */
async function handOver(file, { latest, updater, second = 1000 }) {
  const { size } = await stat(file);
  let quiet = 0;
  const secret = `/${randomBytes(32).toString("hex")}`;
  const server = http.createServer((request, response) => {
    if (request.method !== "GET" || ![`${secret}/feed`, `${secret}/zip`].includes(request.url)) {
      response.writeHead(404).end();
      return;
    }
    quiet = 0;
    if (request.url.endsWith("/feed")) {
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ url: `${origin}${secret}/zip`, name: latest }));
      return;
    }
    response.writeHead(200, { "Content-Type": "application/zip", "Content-Length": size });
    createReadStream(file).on("data", () => { quiet = 0; }).on("error", () => response.destroy()).pipe(response);
  });
  await new Promise((resolve, reject) => server.on("error", reject).listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let clock, off = () => {};
  try {
    await new Promise((resolve, reject) => {
      const missing = () => reject(new Error("no update"));
      updater.once("error", reject);
      updater.once("update-not-available", missing);
      updater.once("update-downloaded", resolve);
      off = () => {
        updater.removeListener("error", reject);
        updater.removeListener("update-not-available", missing);
        updater.removeListener("update-downloaded", resolve);
      };
      clock = setInterval(() => { if (++quiet > QUIET) reject(new Error("macOS's updater said nothing")); }, second);
      updater.setFeedURL({ url: `${origin}${secret}/feed` });
      updater.checkForUpdates();
    });
  } finally {
    clearInterval(clock);
    off();
    server.close();
    server.closeAllConnections();
  }
}

module.exports = { handOver };
