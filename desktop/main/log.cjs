"use strict";
// The desktop app's log, <data folder>/logs/desktop.log, beside the server's: what the main process did and every error it caught.
// Nothing the app does opens a dialog for an error (docs/desktop.md "Testing the desktop app"): it is a line here. Kept under 2 MB:
// past that, the one before is desktop.log.1. Its size is looked at as the app starts and again after each 256 KB it wrote, so that
// a page that has the app refuse something again and again cannot grow it for as long as the app runs.
const fs = require("node:fs");
const path = require("node:path");

const LIMIT = 2 * 1024 * 1024;
const LOOK_AGAIN = 256 * 1024;

function createLog(file, { started = Date.now(), limit = LIMIT, lookAgain = LOOK_AGAIN } = {}) {
  let ready = false;
  let written = 0; // bytes written since the size was last looked at
  const prepare = () => {
    ready = true;
    written = 0;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (fs.statSync(file).size > limit) fs.renameSync(file, `${file}.1`);
    } catch {}
  };
  const log = (...parts) => {
    if (!ready || written > lookAgain) prepare();
    const text = parts.map((part) => (part instanceof Error ? part.stack ?? part.message : typeof part === "string" ? part : JSON.stringify(part))).join(" ");
    const line = `[${new Date().toISOString()} +${Date.now() - started}ms] ${text}\n`;
    try {
      fs.appendFileSync(file, line);
      written += Buffer.byteLength(line);
    } catch {}
  };
  log.file = file;
  return log;
}

/** `log`, but at most `most` lines each `ms`; the rest are counted, and the count is said when the next period starts. */
function quiet(log, { most = 50, ms = 60_000, clock = Date.now } = {}) {
  let from = -Infinity;
  let lines = 0;
  let dropped = 0;
  return (text) => {
    const now = clock();
    if (now - from >= ms) {
      if (dropped) log(`security: ${dropped} more refusals not logged`);
      from = now;
      lines = 0;
      dropped = 0;
    }
    if (lines < most) {
      lines += 1;
      log(text);
    } else dropped += 1;
  };
}

module.exports = { createLog, quiet };
