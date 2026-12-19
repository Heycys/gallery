import { parentPort } from "node:worker_threads";
import { sourcePlaces } from "./notes.mjs";
import { planTextEdit } from "./put.mjs";
import { elementTablesOf, readPage } from "./projection.mjs";
import { webTarget } from "./target.mjs";

// The worker a plain web page is parsed in for its words' editing (docs/folders.md "Editing a plain page's words"): ./parse-pool.mjs starts it and stops it when a job runs past its time
// limit or the page fills its heap, so that a page made to be slow to parse (MF-5a's review: a <select><plaintext> before a
// tag of 150,000 attributes, 50 s) holds this thread alone, never the server's. The release bundles it as dist/web-parse.mjs
// (src/cli/release-build.mjs), beside the chunk that starts it.
//
// Its jobs ({ id, type, payload } in, { id, result } or { id, error } out):
//   project { bytes }                      the page read for editing (readPage) and what its frame is sent: { ok: false, reason }
//                                          or { ok: true, html (the projection, null when it reads back otherwise), head (the
//                                          place of html right after its <head>'s start tag: where the bridge goes, or null),
//                                          table: [[hash, editable, reason]] by ordinal, title: { text, editable, reason } |
//                                          null, page, declared (whether it says its encoding), removed, editable (how many
//                                          texts edit), elements: { image, link } (MF-11: [[hash, editable, reason]] by ordinal
//                                          of the pictures and the links: projection.mjs elementTablesOf), based (whether it
//                                          has a <base href>: a picture's relative address read from there, MF-11's review M3) }
//   plan { text, edits, settled, depth }   planTextEdit's answer (a units plan or { refused })
//   places { text, anchors }               where a plain page's 批注 are in its file (./notes.mjs sourcePlaces: { places } or { reason })
//   target { bytes, anchor }               what words selected in the live preview are in the file and whether they edit (W3:
//                                          ./target.mjs webTarget)

/** What a frame is sent of page `page` (readPage's) and what the host shows of it. */
export function projectedOf(page) {
  if (!page.ok) return { ok: false, reason: page.reason };
  const table = page.texts.map(({ hash, editable, reason }) => (editable ? [hash, 1] : [hash, 0, reason ?? "parser"]));
  return {
    ok: true,
    html: page.html,
    head: page.head ?? null,
    declared: page.declared === true,
    table,
    title: page.title ? { text: page.title.value, editable: page.title.editable, ...(page.title.reason ? { reason: page.title.reason } : {}) } : null,
    page: page.page,
    removed: { ...page.removed },
    editable: table.reduce((sum, row) => sum + row[1], 0),
    elements: elementTablesOf(page),
    based: page.based !== null && page.based !== undefined,
  };
}

const JOBS = {
  project: ({ bytes }) => projectedOf(readPage(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))),
  plan: ({ text, edits, settled, depth }) => planTextEdit(text, edits, { settled: settled === true, depth: Number.isSafeInteger(depth) ? depth : 0 }),
  places: ({ text, anchors }) => sourcePlaces(text, anchors),
  target: ({ bytes, anchor }) => webTarget(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), anchor),
};

parentPort?.on("message", ({ id, type, payload }) => {
  try {
    const job = JOBS[type];
    if (!job) throw new Error(`no job ${type}`);
    parentPort.postMessage({ id, result: job(payload ?? {}) });
  } catch (error) {
    parentPort.postMessage({ id, error: { message: String(error?.message ?? error) } });
  }
});
