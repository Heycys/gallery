// What Gallery makes at its first start on a computer (the blocks' packs in ~/.gallery, the home page, the list of folders), made once as
// the site is built, by the site's own server: a visitor's start finds it there. firstStart() runs server.js in a thread of Node's that
// looks to it like a browser's worker, and reads its disk.
import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";

const HOME = "/Users/you";
const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
/** A folder's id (src/shared/folders.mjs) made of its path, so that it is the same in every build. */
const idOf = async (folder) => {
  const { createHash } = await import("node:crypto");
  const bytes = createHash("sha256").update(folder).digest().subarray(0, 16);
  let bits = 0;
  let held = 0;
  let id = "";
  for (const byte of bytes) { held = (held << 8) | byte; bits += 8; while (bits >= 5) { id += ALPHABET[(held >> (bits - 5)) & 31]; bits -= 5; } held &= 0xff; }
  return id + ALPHABET[(held << (5 - bits)) & 31];
};
const BEGUN = "2026-01-05T09:00:00.000Z";
// What belongs to the one start that made it.
const OF_ITS_OWN = /^\/data\/(server\.|last-port|.*\.lock$|logs\/|tmp\/|cache\/|keys|token$|documents\/|pages\/|updates|folders\/[^/]+\/(?!settings\.json$))/;

/** { found, answers }: `found`, { [path]: its text, a Uint8Array (a picture), or null (an empty folder) } of what a first start adds under /data and ~/.gallery; `answers`, what the server asked TypeScript as it opened the documents `open` (./instead/asked-before.mjs). `made`: the build's folder with server.js; `packs`: { [path on the disk]: file }; `settings`: what is set of the folder, as its settings card asks it. */
export async function firstStart({ made, language, base, disk, packs, folder, open, settings = null }) {
  const listed = JSON.stringify({ version: 2, folders: [{ id: await idOf(folder), root: folder, added: BEGUN }] }, null, 2);
  const files = { ...disk.files, "/data/folders.json": `${listed}\n` };
  // Gallery's own default is written in Chinese alone: an English visitor finds the English example of 写作偏好 in its place.
  if (language === "en") {
    const text = fs.readFileSync(new URL("../shared/preference-examples/project-report.en.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    files[`${HOME}/.gallery/preferences/${/^# (.+)$/m.exec(text)[1].trim()}.md`] = text;
  }
  const thread = new Worker(new URL("./first-start-thread.mjs", import.meta.url), { workerData: { made: path.resolve(made), language, base, disk: { ...disk, files }, packs, open, settings, under: ["/data", `${HOME}/.gallery`] }, stdout: true, stderr: true });
  let words = "";
  for (const stream of [thread.stdout, thread.stderr]) stream.on("data", (part) => { words += part; });
  const { found, answers, failed } = await new Promise((resolve, reject) => { thread.once("message", resolve); thread.once("error", reject); thread.once("exit", (code) => reject(new Error(`the first start ended (${code})\n${words}`))); });
  await thread.terminate();
  if (process.env.GALLERY_SITE_LOG) console.log(words);
  if (failed) throw new Error(`the site's server did not start: ${failed}\n${words}`);
  // The same in every build: no hour of the day in it.
  const still = (name, value) => (name.startsWith("/data/") && typeof value === "string" ? value.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, BEGUN).replace(/,\s*"identity": "[^"]*"/g, "") : value);
  return { found: Object.fromEntries(Object.entries(found).filter(([name]) => !OF_ITS_OWN.test(name)).map(([name, value]) => [name, still(name, value)])), answers };
}
