// A thread that looks like a browser's worker to server.js (./first-start.mjs): its requests answered from the build's folder.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";

const { made, language, base, disk, packs, under, open, settings } = workerData;
globalThis.gallerySite = { require: createRequire(import.meta.url).bind(null, "typescript") };
const TEXT = /\.(html|md|csv|jsonl?|txt|css|js|mjs|ts|svg)$/;
const root = "http://site.test/new/";
const given = { ...disk, files: { ...disk.files }, remote: { ...disk.remote } };
for (const [name, file] of Object.entries(packs)) {
  if (TEXT.test(name)) given.files[name] = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  else given.remote[name] = [`packs:${file}`, fs.statSync(file).size];
}
const fileOf = (url) => { const name = decodeURI(url.slice(root.length)); return name.startsWith("packs:") ? name.slice(6) : path.join(made, name); };

globalThis.self = globalThis;
globalThis.location = { origin: "http://site.test", href: "http://site.test/" };
globalThis.fetch = async (url) => (url === `${root}disk` ? Response.json(given) : new Response(fs.readFileSync(fileOf(url))));
globalThis.XMLHttpRequest = class { open(_, url) { this.url = url; } send() { const bytes = fs.readFileSync(fileOf(this.url)); this.status = 200; this.response = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length); } };
let said;
const up = new Promise((resolve) => { said = resolve; });
globalThis.postMessage = (value) => { if (value.up || value.failed) said(value); };

await import(pathToFileURL(path.join(made, "server.js")));
globalThis.onmessage({ data: { base, root, sid: "new", language, disk: "disk", making: true } });
const { failed } = await up;
if (failed) parentPort.postMessage({ failed });
else {
  const { port1, port2 } = new MessageChannel();
  globalThis.onmessage({ data: { port: port2 } });
  let serial = 0;
  const told = (asked) => new Promise((resolve, reject) => {
    const id = ++serial;
    const hear = ({ data }) => { if (data.id !== id || !(data.end || data.failed || "answer" in data)) return; port1.removeEventListener("message", hear); if (data.failed) reject(new Error(data.failed)); else resolve(data.end ? data.head : data.answer); };
    port1.addEventListener("message", hear);
    port1.start?.();
    port1.postMessage({ id, ...asked });
  });
  if (settings) { const { status, json } = await told({ op: "ask", file: open[0], route: "folder/settings", body: settings }); if (status !== 200) throw new Error(`the folder's settings: ${status} ${JSON.stringify(json)}`); }
  // Each document opened once, as the workbench opens it.
  for (const file of open) {
    const address = await told({ op: "address", file });
    const [, project, document] = /^#~([^/]+)\/(.+)$/.exec(address) ?? [];
    if (!project) throw new Error(`${file} is not in the folders of the site's server`);
    const { status } = await told({ method: "GET", url: `/~${project}/generated/${document}.html`, headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" } });
    if (status !== 200) console.log(`${file}: ${status}`);
  }
  const found = await told({ op: "snapshot", under });
  // A text as a text; a file still the package's own picture, its bytes.
  parentPort.postMessage({ answers: globalThis.gallerySite.answers ?? {}, found: Object.fromEntries(Object.entries(found).map(([name, value]) => [name, value === null ? null : value.url ? new Uint8Array(fs.readFileSync(fileOf(value.url))) : TEXT.test(name) || !path.extname(name) ? new TextDecoder().decode(value) : value])) });
}
