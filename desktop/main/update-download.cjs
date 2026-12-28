"use strict";
// One file of a release fetched whole (docs/desktop.md "Check for updates", **The download**), without Electron. What it is comes with
// it: { url, name, size, digest } of GitHub's API (install-update.cjs releaseFor). It is `<name>` in `dir` only once its size and
// SHA-256 are those; until then it is `<name>.<digest>.part`, which a cut connection, an app that quit and a retry go on with.
const fsp = require("node:fs/promises");
const path = require("node:path");
const { createReadStream } = require("node:fs");
const { createHash } = require("node:crypto");

/** Seconds in which nothing arrives before a connection is given up, and how many connections in a row may bring next to nothing. */
const QUIET = 30;
const TRIES = 6;
const NEXT_TO_NOTHING = 64 * 1024;
/** A network that was there and is away (nobody answers at all) is asked for once a minute, so many times: four hours. */
const AWAY = 240;
const MINUTE = 60;
/** Slow: at the pace of the last WINDOW seconds the rest takes longer than PATIENCE seconds (until it takes less than half of that). */
const WINDOW = 20;
const PATIENCE = 10 * 60;

const failure = (reason, message = reason) => Object.assign(new Error(message), { reason });

async function verified(file, asset) {
  try {
    const stat = await fsp.lstat(file);
    if (!stat.isFile() || stat.size !== asset.size) return false;
    const hash = createHash("sha256");
    for await (const part of createReadStream(file)) hash.update(part);
    return hash.digest("hex") === asset.digest;
  } catch { return false; }
}

/**
 * The verified file's path. `progress({ bytes, slow })` as bytes arrive. Rejects with `reason`: "network" when TRIES connections in a
 * row brought next to nothing (or, once some of it had come, nobody answered for AWAY minutes), "integrity" for what is not the file asked for (nothing of it is kept), "disk" when it cannot be
 * written. `second` is the clock's step in ms: seconds are counted, not read off a clock, so a computer that slept has not waited.
 */
async function download(asset, { dir, fetchImpl, progress = () => {}, log = () => {}, second = 1000 }) {
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, asset.name);
  if (await verified(file, asset)) return file;
  await fsp.rm(file, { force: true, recursive: true });
  const part = `${file}.${asset.digest.slice(0, 16)}.part`;
  const kept = await fsp.lstat(part).catch(() => null);
  if (kept && !(kept.isFile() && kept.size <= asset.size)) await fsp.rm(part, { force: true, recursive: true });
  let bytes = kept?.isFile() && kept.size <= asset.size ? kept.size : 0;
  let earlier = bytes > 0; // some of it is from before: when the whole is not the file, it is fetched once more from the start

  let quiet = 0, connection = null, arrived = 0, slow = false;
  let begun = false, answered = false; // some of it came in this run; the connection at hand was answered
  const pace = [];
  const clock = setInterval(() => {
    if (++quiet > QUIET) connection?.abort(new Error("nothing arrived"));
    pace.push(arrived);
    arrived = 0;
    if (pace.length > WINDOW) pace.shift();
    if (pace.length < WINDOW) return;
    const each = pace.reduce((sum, one) => sum + one, 0) / WINDOW;
    slow = asset.size - bytes > each * (slow ? PATIENCE / 2 : PATIENCE);
    progress({ bytes, slow });
  }, second);

  /** One connection: what is missing of the file, put after what is there. Returns when it ends, whole or not. */
  async function take() {
    connection = new AbortController();
    quiet = 0;
    answered = false;
    let handle = null;
    try {
      const response = await fetchImpl(asset.url, { signal: connection.signal, credentials: "omit", ...(bytes && { headers: { Range: `bytes=${bytes}-` } }) });
      answered = true;
      if (response.status === 206) {
        const range = /^bytes (\d+)-\d+\/(\d+)$/.exec(response.headers.get("content-range") ?? "");
        if (!range || Number(range[1]) !== bytes || Number(range[2]) !== asset.size) throw failure("integrity", "another part, or of another file");
      } else if (response.status === 416) throw failure("integrity", "the server's file is shorter");
      else if (response.status !== 200) throw new Error(`answered ${response.status}`);
      else bytes = 0; // the whole file, whether asked for or not
      handle = await fsp.open(part, bytes ? "a" : "w", 0o600).catch((error) => { throw failure("disk", error.message); });
      for await (const piece of response.body) {
        quiet = 0;
        if (bytes + piece.length > asset.size) throw failure("integrity", "longer than the file");
        await handle.appendFile(piece).catch((error) => { throw failure("disk", error.message); });
        bytes += piece.length;
        arrived += piece.length;
        begun = true;
        progress({ bytes, slow });
      }
    } finally {
      connection.abort();
      await handle?.close();
    }
  }

  try {
    progress({ bytes, slow });
    for (let tries = 0, away = 0, furthest = bytes; ;) {
      try {
        if (bytes < asset.size) await take();
        if (bytes === asset.size) {
          if (await verified(part, asset)) break;
          throw failure("integrity");
        }
        throw new Error("cut");
      } catch (error) {
        if (error.reason === "integrity") {
          await fsp.rm(part, { force: true });
          if (!earlier) throw error;
          earlier = false;
          bytes = furthest = 0;
        } else if (error.reason) throw error;
        else {
          // Nobody there, where somebody was before: the network is away (or the computer changes to another), which says nothing
          // of the file or of its server, so it is no try of the six.
          const gone = begun && !answered;
          if (gone) away += 1;
          else [tries, away] = [tries + 1, 0];
          if (bytes >= furthest + NEXT_TO_NOTHING) [tries, furthest] = [gone ? 0 : 1, bytes];
          if (away < 7) log(`update: ${error.message} at ${bytes} of ${asset.size}`);
          if (tries >= TRIES || away >= AWAY) throw failure("network", error.message);
          await new Promise((resolve) => setTimeout(resolve, second * Math.min(MINUTE, 2 ** (gone ? away : tries))));
        }
      }
    }
    await fsp.rename(part, file).catch((error) => { throw failure("disk", error.message); });
    return file;
  } finally {
    clearInterval(clock);
  }
}

module.exports = { download, verified, QUIET, TRIES, AWAY };
