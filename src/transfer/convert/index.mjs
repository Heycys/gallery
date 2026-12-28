import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CONVERSIONS, converts } from "../../shared/conversions.mjs";
import { runJob } from "../jobs.mjs";
import { lossWords } from "./losses.mjs";
import { textLossCounts, textToGallery } from "./text.mjs";

// 转换为 ›'s converters (MF-18a and MF-18b, D22; docs/folders.md "Converting"), one
// for each row of src/shared/conversions.mjs: what a file of one format becomes in another, and what it loses on the way. A
// converter is `{ lossless, run(input) }`: `lossless` "always" (its bytes as they are: Markdown and plain text into each other, a
// change of the extension alone) or "check" (what it cannot carry counted each time: ./losses.mjs), `run` resolving to { text?,
// bytes?, same?, counts, copies?, unreadable? } (`bytes`: a workbook's; `same`: the file's own bytes; `copies`: pictures to put in assets/ beside it;
// `unreadable`: a said() message, the source is no file of its format: nothing is converted). The documents' run in the worker
// that reads pages (./documents.mjs), the data files' (./data.mjs, ./workbook.mjs) and the configuration files' (./config.mjs) there
// too, for the time a 2 MB file may take, whatever it holds. A workbook into CSV files is none of these: it is read by its own
// workers (src/server/sheet-worker.mjs's csv job, ./sheet-csv.mjs) and stays where it is.

const same = async () => ({ same: true, counts: [] });
const inWorker = async (input) => input.run("convert", {
  from: input.from, to: input.to, source: input.text, file: input.file, stem: input.stem, place: input.place, targets: input.targets, root: input.root, scratch: input.scratch, dialect: input.dialect, ...(input.kept ? { kept: input.kept } : {}),
});
/**
 * The time a conversion of Markdown into a Gallery document may take (ms) on a text of `characters`: CONVERT_LIMIT's `base` and
 * `perMB` for each MB (GALLERY_CONVERT_LIMIT: one number of ms, the tests').
 */
export const CONVERT_LIMIT = Object.freeze({ base: 20_000, perMB: 20_000 });
export function convertLimitOf(characters) {
  const fixed = Number(process.env.GALLERY_CONVERT_LIMIT);
  if (Number.isFinite(fixed) && fixed > 0) return fixed;
  return Math.round(CONVERT_LIMIT.base + (CONVERT_LIMIT.perMB * characters) / 1_000_000);
}
// Markdown into a Gallery document: on the Markdown page's view (./markdown-gallery.mjs), in a worker of its own held to its time
// (convertLimitOf); past it, or past the worker's heap, the import's way (`legacy`, held to the same time), whose losses the
// dialog then lists; past that too, the conversion fails (its error's `limit`: the lifecycle says so), the original untouched.
const markdownInWorker = async (input) => {
  const payload = { from: input.from, to: input.to, source: input.text, file: input.file, stem: input.stem, root: input.root, scratch: input.scratch, dialect: input.dialect, wikiTargets: input.wikiTargets ?? {} };
  const limit = convertLimitOf(input.text.length);
  try {
    return await input.run("convert", payload, { limit });
  } catch (error) {
    if (!error?.limit) throw error;
    return input.run("convert", { ...payload, legacy: true }, { limit });
  }
};

export const CONVERTERS = Object.freeze({
  "gallery-html>markdown": Object.freeze({ lossless: "check", run: inWorker }),
  "gallery-html>text": Object.freeze({ lossless: "check", run: inWorker }),
  "markdown>gallery-html": Object.freeze({ lossless: "check", run: markdownInWorker, scratch: true }),
  "markdown>text": Object.freeze({ lossless: "always", run: same }),
  "text>gallery-html": Object.freeze({ lossless: "check", run: async ({ text, stem }) => ({ text: await textToGallery(text, { title: stem }), counts: textLossCounts(text) }) }),
  "text>markdown": Object.freeze({ lossless: "always", run: same }),
  "csv>xlsx": Object.freeze({ lossless: "check", run: inWorker }),
  "csv>jsonl": Object.freeze({ lossless: "check", run: inWorker }),
  "jsonl>csv": Object.freeze({ lossless: "check", run: inWorker }),
  "json>yaml": Object.freeze({ lossless: "check", run: inWorker }),
  "yaml>json": Object.freeze({ lossless: "check", run: inWorker }),
});

/** The converter of a direction, or null. */
export const converterOf = (from, to) => (converts(from, to) ? CONVERTERS[`${from}>${to}`] ?? null : null);

// The resolver of a converted Gallery document's links: none followed (its page blocks written by the words its file gives,
// as an offline export reads them: src/server/gallery-export.mjs).
const NO_LINK = Object.freeze({ address: null, workbench: false, fileId: null, name: null, block: null, place: null, stray: false });

/**
 * File `file` (its text `text`, of format `from`; `place` the document's: src/core/documents/place.mjs) converted into format
 * `to`, `stem` the converted file's name without its extension, `root` its folder's, `dialect` a CSV's the reader chose ({ delimiter,
 * quote, header }; none: detected from its text) or a Markdown file's folder's (dialectOf: a vault's Obsidian syntax, wikilinks, its
 * line breaks), `wikiTargets` the pictures a Markdown file's embeds name ({ name: its path from the file's folder }:
 * ./wiki-pictures.mjs, found by the server), `kept` what Gallery keeps of a CSV's columns (for a workbook). Resolves to { text (null:
 * its own bytes, `same`, or `bytes`), bytes?, same, copies, losses (said()'s,
 * ./losses.mjs: the dialog's list), lossless } or { unreadable (said()'s) } when the source is no file of its format. `run`: the
 * conversion worker's job (./jobs.mjs runJob; a test's own).
 */
export async function convertDocument({ from, to, text, file, stem, place = null, root, dialect = null, wikiTargets = {}, kept = null, run = runJob }) {
  const converter = converterOf(from, to);
  if (!converter) throw new Error(`no conversion from ${from} to ${to}`);
  const targets = from === "gallery-html" && place
    ? await (await import("../read-view.mjs")).readingTargets(text, { place, places: Object.freeze({ placeOf: (id) => (id === place.fileId ? place : null), resolveLink: () => NO_LINK }) })
    : null;
  const scratch = converter.scratch ? await fs.mkdtemp(path.join(os.tmpdir(), "gallery-convert-")) : null;
  try {
    const out = await converter.run({ from, to, text, file, stem, place, targets, root, scratch, dialect, wikiTargets, kept, run });
    if (out.unreadable) return { unreadable: out.unreadable };
    const copies = [];
    // The pictures the worker could not find again where the Markdown refers to them: read now, before the scratch goes. One
    // that cannot be read throws (nothing converted: the caller says so), never a document that names a picture it leaves out
    // (S3-11 of the 2026-12-13 cross-check, its review).
    for (const { from: copy, name } of out.copies ?? []) {
      let bytes;
      try {
        bytes = await fs.readFile(copy);
      } catch (error) {
        throw new Error(`the picture ${name} of the conversion not read back from ${copy}: ${error.message}`, { cause: error });
      }
      copies.push({ name, bytes });
    }
    const counts = out.counts ?? [];
    return { text: out.same ? null : out.text ?? null, ...(out.bytes ? { bytes: Buffer.from(out.bytes) } : {}), same: Boolean(out.same), copies, losses: lossWords(counts), counts, lossless: converter.lossless === "always" || counts.length === 0 };
  } finally {
    if (scratch) await fs.rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
}

/** The directions there are a converter for (the table's, each with its converter: tests/unit/convert.mjs holds them to it; a workbook's is not among them). */
export const convertible = () => CONVERSIONS.filter((row) => CONVERTERS[`${row.from}>${row.to}`]);
