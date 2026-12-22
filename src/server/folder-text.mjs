import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { VERSION_PARTS } from "../core/documents/service.mjs";
import { BUTTONS, TOKENS } from "../editor/page/look.mjs";
import { FORMATS, formats as formatRows, languageOf } from "../formats/registry.mjs";
import { outlineOfAsync } from "../formats/markdown/outline-lines.mjs";
import { chosenEncoding, decodeText, detectTextEncoding } from "../formats/text/encoding.mjs";
import { escapeAttribute, escapeText, scriptJson } from "../shared/escape.mjs";
import { pageScrollbar } from "../shared/scrollbar/style.mjs";
import { jsonOpUnits, keepWorked } from "../shared/json-edits.mjs";
import { JSON_TREE_LIMIT, TEXT_EDIT_LIMIT, TEXT_ENCODINGS, TEXT_HISTORY_LIMIT, TEXT_INLINE_LIMIT, TEXT_LIMITED_LIMIT, TEXT_LINE_LIMIT, TEXT_LONG_LINE, cutLines, textAbilities } from "../shared/text-tiers.mjs";
import { withUnits } from "../shared/text-units.mjs";
import { writeRefused } from "./document-service.mjs";
import { liveFor } from "./document-writes.mjs";
import { createWebHistory } from "./folder-web.mjs";
import { createTextStream } from "./text-kinds/stream.mjs";
import { nonceKeeper } from "./trusted-page.mjs";

// A local folder's plain text files on the text surface (MF-3; docs/folders.md
// "Plain text"): the page of a .txt, a .log, a .json, a .yaml (the registry's planner "text"), its edits, its versions.
//
// The page (textPage, served by ./folder-runtime.mjs as a data file's is: a page of Gallery's origin, its nonce, no word of the
// file in its markup) holds what its module (src/editor/page/text-view/) needs in its #gallery-data: the file's text as it is
// (strict UTF-8, a byte-order mark kept), its version (the DocumentService's four parts, its source "h:<hash>" of those very
// bytes), whether it edits here and why not, and the address of the text surface (CodeMirror 6, built into kit/surface/ by
// src/render/surface-build.mjs, stamped: the module imports it then, never a page of another format). A text past
// TEXT_INLINE_LIMIT (1 MB) is not in the markup (`fetch`): the page reads it (text-read), its version, its hash and whether it
// edits all of that one read, and edits nothing until that read is whole (the size tiers of 2026-12-12: parsing a 20 MB page for
// its nonce alone took two seconds). What a page of each size is (edited, limited, streamed; a JSON's tree) is
// src/shared/text-tiers.mjs textAbilities', the one rule the page, the write's checks and the commands read.
//
// What each format of the text surface does is a row of TEXT_PLUGINS: whether its text edits (MF-3: a .txt or .log; MF-7: a
// .json; MF-8: a YAML), what language the surface reads it as (CodeMirror's: lang-json, lang-yaml, loaded as their own chunks),
// whether its lines wrap, whether it has a tree (MF-7: a .json's, src/editor/page/text-view/json.mjs), and its kind: what more the
// server reads of it for its page (MF-8: a YAML's outline and syntax problems, ./text-kinds/yaml.mjs, imported when a YAML page
// first asks: KINDS). A text edits here when its row says so, its format's capabilities say so at its size
// (src/formats/registry.mjs: up to 20 MB), it reads (UTF-8), it holds no U+0000 (why "binary": a UTF-16 file with no byte-order
// mark, mostly ASCII, reads as strict UTF-8 with a NUL after each character, and a byte typed into it would shift every code unit
// after it: the review of MF-3, its sixth; MF-9's tiers say "binary" of a text they show holding one too, its page's words the
// same, and no UTF-16 is guessed for it: the reader sees its NULs), it is a file of one name (a hard link is never written: the
// core refuses it, LINKED) and no line of it is longer than TEXT_LINE_LIMIT (1,000,000 bytes of UTF-8: such a file is the limited
// tier, read only; a JSON's tree up to 10 MB edits it all the same). A JSON's or YAML's line past TEXT_LONG_LINE (100,000 bytes)
// shows its text simplified (`simple`: no syntax colors, no wrapping, still edited: a dense line of a megabyte took 200 ms a key
// with them, 10 ms without, Astra's measurements of 2026-12-12).
//
// Another program appending to it (a log): the bytes Gallery last saw of each file are known (their size and hash), and a read
// that finds them followed by more is an append, so the file is `live` for the next LIVE_QUIET_MS (./document-writes.mjs; the
// mount asks live(), the DocumentService's write of it then takes as many bytes as it replaces alone, anything else refused
// "held": the review of MF-3, its fourth). A file another program keeps writing is read once for its page, its text, its hash and its
// version all of those bytes (the mount hashes the bytes read, never the file again: the review of the size tiers, its first), never
// "busy" nor "missing" for it. "Busy" (409), never "missing", is,
// to a read or an edit of its page, a file whose append stopped inside a character (the bytes last read whole followed by more,
// all UTF-8 but its last 1 to 3 bytes, the start of a character not yet written: a block-buffered writer's 8 KB cut there, which
// the next write completes): never "not UTF-8" for that moment (the page would have shown a card, or drawn itself again as
// the page that says so, for a file that is UTF-8: the recheck's #0, #2). Its page served then says so (its problem "cut": the
// file's end is half a character, waited for), and draws itself again once the stream tells of bytes it shows; a file found so
// first is what its bytes are (the corpus's cut UTF-8). The same bytes still so after CUT_WAIT (no write completes them: their
// writer killed, a Latin-1 file whose last character is its only one past ASCII) are what they are, "not UTF-8" to a read, an
// edit and the page alike (busy for ever, the page waited on for ever: the recheck's second round, its #7); a server started
// anew knows no bytes read whole before, and says so at once. The DocumentService's own read of the file, made under its lock
// after the route's (an append cut inside a character between the two), is busy too, never a 500 (the second round's #8).
//
// Its edits (POST /__gallery/folder/text-edit { slug, version, request, base, units }): the page's units of the file's text
// (src/shared/text-units.mjs unitsOfChanges) committed by the DocumentService (commit(): the registry's text row plans them,
// src/formats/text/plan.mjs; the core writes them byte for byte under the file's lock; a request sent again answered from its
// receipt), answered { ok, version, wrote, conflicts }: a conflict "changed" when someone else wrote the file since the page's
// version, "units" for units that are no edit of it, "large" for a text that would be larger than 20 MB; nothing written then.
// A .json's tree edits the same route (MF-7): { slug, version, request, base, tree } (one operation of src/shared/json-edits.mjs
// in place of the units), planned by the registry's json row (src/formats/json/plan.mjs: the text read again as JSON, the keys
// and the value the page saw held, the units worked out on the text itself), answered alike; a conflict "duplicate-key",
// "empty-key", "path", "value", "node", "bad", "check" besides; "tree-large" (400) for a tree's edit of a file past JSON_TREE_LIMIT
// (10 MB: its tree is not built, its text edits). A .json with a line past TEXT_LINE_LIMIT (a minified one: its text read only)
// takes its tree's edits all the same up to 10 MB (its tree is no long line). An edit written whose
// bytes are those the server worked out answers too whether the text it left edits on its page ({ editable, why, size, tier,
// view, tree, treeEdit, simple, opens }: whyOf and textAbilities, as a read says: MF-7's recheck #2, #7, the page taking its
// tree's write without reading it; a text batch's too, a line past 1 MB typed or pasted making the page read only at once, the
// limited tier); so does a request sent again
// and answered from its receipt, of the file as it is when it is still those bytes (MF-7's second recheck).
// The file's text now (POST /__gallery/folder/text-read { slug }): what the page reads again when someone else wrote it.
// What its kind reads of it now (POST /__gallery/folder/text-outline { slug }; MF-8: a YAML's outline and its syntax problems, in
// the editor's places and lines, of the bytes whose hash it answers: the page drops an answer of a text it no longer holds).
//
// Its versions (历史版本): commit() keeps the text before and after each commit of the reader's (as the Markdown engine keeps
// one a commit), the page keeps the text as it is first served (or as an Agent's command first names the file: named, G10's mid 1),
// and someone else's writes are kept as the watcher tells them,
// at most once every `keepEvery` ms (a log another program appends to); a restore writes the version whole through the
// DocumentService, its format named (the write port lets a plain text file's write through for its own format alone). Each is
// the file's own text, up to 2 MB, kept as a plain page's are (./folder-web.mjs createWebHistory), each version's file named
// ".txt" (a .log's, a .txt's, a .yaml's alike). Each is the whole text, so versions are kept of a file up to TEXT_HISTORY_LIMIT
// (2 MB, as before the size tiers of 2026-12-12) alone: a larger one keeps none (its page offers none, the history says why).
// Someone else's write of a file whose page was opened is the sidebar's dot (D10: no review of a text).

// What a format of the text surface does besides what its row says: a JSON's tree (MF-7), a YAML's outline and syntax problems (MF-8: its kind).
const TEXT_EXTRAS = { json: { tree: true }, yaml: { kind: "yaml" } };
/**
 * What each format of the text surface does (above), a row for each of the registry's rows shown on it (`view` "text": the
 * registry's rows, src/shared/format-rows.mjs): `edit` its row's textEdit, `language` its row's (the surface's language, one or one
 * by a file's extension: languageOf), `wrap` its long lines wrapped; a JSON's `tree`, a YAML's `kind`.
 */
export const TEXT_PLUGINS = Object.freeze(Object.fromEntries(FORMATS.filter((row) => row.view === "text").map((row) => [row.id, Object.freeze({ edit: row.textEdit === true, language: row.language ?? null, wrap: true, ...TEXT_EXTRAS[row.id] })])));

/**
 * 源码视图 (A5 of the workbench plan; docs/folders.md "Source view"): the file's own text on the text surface, shown, never edited,
 * for each of the registry's rows whose `views` name "source" (Markdown, Gallery HTML, plain HTML) or "raw" (CSV, JSONL): `face`
 * which of the two, `language` its row's, `wrap` its long lines wrapped (a source's; a data file's raw lines never are). Its page
 * is the text page in its shown tier (shownState: read as its encoding, each line cut at 10,000 characters; past 20 MB the stream's
 * window), served by ./folder-source.mjs: nothing of the file written (no version kept, no history, the page opened for no write
 * of someone else's to be kept), its text read as it is on the disk (never formatted, never renumbered).
 */
export const SOURCE_PLUGINS = Object.freeze(Object.fromEntries(FORMATS.filter((row) => row.views?.includes("source") || row.views?.includes("raw")).map((row) => {
  const face = row.views.includes("source") ? "source" : "raw";
  return [row.id, Object.freeze({ edit: false, face, language: row.language ?? null, wrap: face === "source" })];
})));

// The kinds (above), each imported where it is named (the release's bundle takes in what a static import names) and only when a
// page of its format asks (POST /__gallery/folder/text-outline): a Markdown, data or text page never loads one. Each folder's
// runtime makes its own, all of them asking the one worker and queue of the server (YAML's: ./text-kinds/yaml.mjs).
const KINDS = { yaml: () => import("./text-kinds/yaml.mjs").then(({ createYamlKind }) => createYamlKind()) };
// The bytes past which each kind reads nothing of a file (its outline's budget: src/formats/yaml/outline.mjs YAML_BUDGET's bytes),
// known here without importing it (the kind is imported only when a page asks).
const KIND_BYTES = { yaml: TEXT_EDIT_LIMIT };

/**
 * The formats of the text surface that have the tiers of src/shared/text-tiers.mjs (MF-9: the TXT and LOG in full; MF-8 the YAML
 * by the same rule; the JSON since the size tiers of 2026-12-12, which had MF-1's page "Gallery 不显示它" past 2 MB): up to 20 MB
 * edited (textAbilities: a line past 1 MB the limited tier), up to 20 MB shown read only whole (limited: a line cut at 10,000
 * characters, no wrapping, no language, no outline, no tree), past that a window of lines at a time (./text-kinds/stream.mjs); a
 * file that is not UTF-8 shown as the encoding found (src/formats/text/encoding.mjs) or chosen, read only, no versions. A YAML's
 * outline and syntax problems, a JSON's tree, are their edited tier's alone (a page shown, not edited, asks for neither: its lines
 * may be cut, its text decoded: never what a tree or a write is made of).
 */
export const TEXT_TIERED = new Set(FORMATS.filter((row) => row.view === "text" && row.large === "tiers").map((row) => row.id));

/** The largest body of a text-edit request (a batch of units with JSON's escapes, a control character six: a paste of megabytes refused, the page saying so). */
export const TEXT_BODY = 8 * 1024 * 1024;

const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
// What a page of the abilities `can` (textAbilities') shows besides its tier: `tree` (a JSON's tree is built, the text read whole),
// `treeEdit` (it edits), `simple` (its text shown without syntax colors or wrapping), `opens` (its first view); none for a text
// shown, never edited (limited, streamed, not UTF-8).
const shapeOf = (can) => ({ tree: Boolean(can?.buildTree), treeEdit: Boolean(can?.editTree), simple: Boolean(can?.simple), opens: can?.opens ?? "text" });
const SHOWN = shapeOf(null);
// Why a source page does not edit, as its writer says it (./folder-source.mjs editsOf) and the page has words of it (text-view/index.mjs
// whySaid): a hard link, A3's (in .git, a file of no format of Gallery's); a CSV's or JSONL's raw lines (B4, ./folder-data-source.mjs
// rawSourceEditor): past 2 MB, a CSV its dialect reads as another encoding, a line past 1 MB, its dialect not read. Any other: "source".
const SOURCE_WHY = new Set(["link", "vcs", "unknown", "raw-large", "raw-encoding", "long-line", "read"]);
const REQUEST_ID = /^[\w-]{8,64}$/;
// state()'s word to a read or an edit of a file whose append stopped inside a character (cutAppend), or to an edit of one whose version is not of the bytes read.
const BUSY = Symbol("busy");
const BUSY_ANSWER = [409, { ok: false, reason: "busy" }];
/** How long the same bytes cut inside a character are waited for (busy) before they are taken for what they are (not UTF-8). */
export const CUT_WAIT = 10_000;
const validVersion = (version) => Boolean(version) && typeof version === "object" && !Array.isArray(version) && VERSION_PARTS.every((part) => typeof version[part] === "string" && version[part].length <= 200);

/**
 * How many bytes at the end of `bytes` are the start of a UTF-8 character not yet whole (1 to 3: its lead byte and the
 * continuation bytes so far, each such that more could make it a character) when every byte before them is UTF-8; else 0 (whole,
 * or anything else that is no UTF-8).
 */
export function cutTail(bytes) {
  for (let count = 1; count <= 3 && count <= bytes.length; count++) {
    const lead = bytes[bytes.length - count];
    if ((lead & 0xc0) === 0x80) continue; // a continuation byte: its lead further back
    const needs = lead >= 0xc2 && lead <= 0xdf ? 2 : lead >= 0xe0 && lead <= 0xef ? 3 : lead >= 0xf0 && lead <= 0xf4 ? 4 : 0;
    if (needs <= count) return 0; // whole, or no lead byte
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(bytes.length - count), { stream: true }); // more could complete it
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, bytes.length - count));
    } catch {
      return 0;
    }
    return count;
  }
  return 0;
}

/** The longest line of `text` in UTF-8 bytes, its ending not counted (D2's 100 KB a line, as text-tiers.mjs textTier's `longest`). */
export function longestLine(text) {
  let most = 0;
  let bytes = 0;
  for (let at = 0; at <= text.length; at++) {
    const code = at < text.length ? text.charCodeAt(at) : 10;
    if (code === 10 || code === 13) {
      most = Math.max(most, bytes);
      bytes = 0;
    } else bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code >= 0xd800 && code <= 0xdfff ? 2 : 3; // a pair's halves: 4 in all
  }
  return most;
}

/**
 * The text page (above): `config` (what its module draws: the slug, the file's name, format, text, version, whether it edits,
 * the surface's address, the token its requests carry, the folder's address) and `module` (text-view/index.mjs's address). Three
 * scripts: the nonce's keeper (src/server/trusted-page.mjs: the surface's styles carry the page's nonce), the data, the module.
 */
export function textPage({ config, module, lang = "zh-CN" }) {
  return `<!doctype html>
<html lang="${escapeAttribute(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeText(config.name ?? "")}</title>
${nonceKeeper}
<script type="application/json" id="gallery-data">${scriptJson(config)}</script>
<style>
${TOKENS}
${BUTTONS}
  :root { color-scheme: light dark; }
  :root[data-theme="light"] { color-scheme: light; }
  :root[data-theme="dark"] { color-scheme: dark; }
  html, body { margin: 0; background: light-dark(#ffffff, #191919); color: var(--ge-tx); }
  /* The page's scrollbar the Gallery document's (the user's 2026-12-18 item 87; src/shared/scrollbar/style.mjs). */
  ${pageScrollbar("html")}
</style>
<script type="module" src="${escapeAttribute(module)}" data-doc-dev></script>
</head>
<body class="tv-body"></body>
</html>
`;
}

/**
 * The text surface of a folder's runtime (./folder-runtime.mjs): `service` its DocumentService, `mount` its mount there, `store`
 * its folder store (fileOf, recordOf), `states` its DocumentStateStore (a file's history), `textOf(docId)` the runtime's read
 * ({ text, problem, bytes, stat } or null), `tell(docId)` its pages told the version now, `told(docId, version)` the version told
 * last set, `onUpdated(docId)` the sidebar's dot, `token` and `base` (the server's, the folder's address), `keepEvery` (ms between
 * two versions kept of someone else's writes), `platform` (how long a file appended to stays live: liveFor), `now` (the tests'
 * clock), `logger`, `rawOf(docId, { cheap })` (the runtime's: whether Markdown file `docId` is shown as its raw text, not as a document
 * — { reason: "large" | "encoding" | "slow" | "heavy", limit? } or null; `cheap`: by its size and encoding alone, no parse: A6, what a
 * source page asks again as its file changes), `sourceEdits(docId, read)` (the runtime's, B3: whether a source page edits its file,
 * ./folder-source.mjs editsOf). Returns { page(docId, { surface, module, lang }), read(body), edit(body), outline(body), taken(docId), named(docId),
 * live(docId), history() }.
 */
export function createFolderText({ service, mount, store, states, textOf, tell, told, onUpdated = () => {}, token, base, keepEvery = 5000, platform = process.platform, now: clock = Date.now, logger = console, held = () => null, rawOf = null, sourceEdits = null }) {
  const opened = new Set(); // doc ids whose page was served: someone else's writes kept among their versions, and the dot
  const own = new Map(); // doc id -> the hash of the bytes the reader's last write left (no dot, no version of someone else's)
  const seen = new Map(); // doc id -> the hash of the text last taken
  const kept = new Map(); // doc id -> { at, timer }
  const kinds = {}; // kind -> Promise of it, made when a page of its format first asks (KINDS)
  const known = new Map(); // doc id -> { size, hash } of the bytes last read or written (an append told by them)
  const whole = new Map(); // doc id -> { size, hash } of the bytes last read or written that were UTF-8 (an append cut inside a character told by them)
  const appended = new Map(); // doc id -> when it was last seen appended to
  const writing = new Map(); // doc id -> the hash of the bytes the reader's write in flight leaves (read meanwhile: no append)
  const cuts = new Map(); // doc id -> { hash, at } of the bytes cut inside a character, since when they were seen so
  // Bytes `bytes` the ones `before` ({ size, hash }) followed by more.
  const follows = (bytes, before) => Boolean(before) && bytes.length > before.size && hashOf(bytes.subarray(0, before.size)) === before.hash;
  // The bytes of doc `docId` read now (`decoded`: UTF-8): an append of the ones known (as long and more, those first) said so,
  // unless they are the ones the reader's own write leaves (typed at the end: read by the watcher before its answer is back);
  // known from now on (and as the last read whole when they are UTF-8).
  const saw = (docId, bytes, decoded = true) => {
    if (!bytes) return;
    const before = known.get(docId);
    const hash = hashOf(bytes);
    if (hash !== writing.get(docId) && follows(bytes, before)) appended.set(docId, clock());
    known.set(docId, { size: bytes.length, hash });
    if (decoded) whole.set(docId, { size: bytes.length, hash });
  };
  // A read of doc `docId` that is no UTF-8 for a moment alone: the bytes last read whole followed by more, cut inside a character,
  // those very bytes seen so for CUT_WAIT at most (other bytes so, the wait anew: a block-buffered writer's next block).
  const cutAppend = (docId, bytes) => {
    if (!bytes || !(cutTail(bytes) > 0) || !follows(bytes, whole.get(docId))) {
      cuts.delete(docId);
      return false;
    }
    const hash = hashOf(bytes);
    const was = cuts.get(docId);
    if (was?.hash !== hash) {
      cuts.set(docId, { hash, at: clock() });
      return true;
    }
    return clock() - was.at <= CUT_WAIT;
  };
  // The reader's write of `bytes` (null: not known beforehand) to doc `docId` by `run`; its bytes known once it is written.
  const ownWrite = async (docId, bytes, run) => {
    const hash = bytes ? hashOf(bytes) : null;
    if (hash) writing.set(docId, hash);
    try {
      return await run(hash);
    } finally {
      if (hash && writing.get(docId) === hash) writing.delete(docId);
    }
  };
  const live = (docId) => clock() - (appended.get(docId) ?? -Infinity) < liveFor(platform);
  const formatOf = (docId) => store.recordOf(docId)?.format ?? null;
  const pluginOf = (docId) => TEXT_PLUGINS[formatOf(docId)] ?? null;
  // The source view's (SOURCE_PLUGINS) for a request of it (`source`), else the text surface's.
  const pluginFor = (docId, source) => (source ? SOURCE_PLUGINS[formatOf(docId)] ?? null : pluginOf(docId));
  const fileText = async (docId) => {
    const got = await textOf(docId);
    return got && !got.problem ? got.text : null;
  };
  // A restore's write (the version whole, its format named), the reader's: false when the file is not `expect` any more; what
  // the disk refused (a hard link, another program's open or append, read-only: writeRefused) said as it is, never 文件一再被修改
  // (the review of MF-3, its third).
  async function write(docId, text, expect) {
    const file = store.fileOf(docId);
    if (!file) return false;
    try {
      const bytes = Buffer.from(text, "utf8");
      return await ownWrite(docId, bytes, async (hash) => {
        const written = await mount.write(docId, text, { expect, file, by: "reader", format: formatOf(docId) });
        if (written) {
          own.set(docId, hash);
          known.set(docId, { size: bytes.length, hash });
          whole.set(docId, { size: bytes.length, hash });
        }
        return written;
      });
    } catch (error) {
      logger.warn?.(`[gallery] ${file}: not restored (${error.code ?? error.message})`);
      return writeRefused(error) ?? false;
    }
  }
  let kept_ = null;
  const history = () => (kept_ ??= createWebHistory({ historyOf: (docId) => states.for(docId).history, token, base, textOf: fileText, write, extension: () => ".txt", keepLimit: TEXT_HISTORY_LIMIT }));
  // Someone else's text kept among the versions, at most once every keepEvery ms (the last of a burst when the time comes).
  function keepLater(docId) {
    const entry = kept.get(docId) ?? { at: 0, timer: null };
    kept.set(docId, entry);
    if (entry.timer) return;
    const run = async () => {
      entry.timer = null;
      entry.at = Date.now();
      const text = await fileText(docId);
      if (text !== null) await history().keep(docId, text);
    };
    const wait = Math.max(0, keepEvery - (Date.now() - entry.at));
    if (!wait) return void run().catch(() => {});
    entry.timer = setTimeout(() => void run().catch(() => {}), wait);
    entry.timer.unref?.();
  }

  const stream = createTextStream({ fileOf: (docId) => store.fileOf(docId), logger });
  // Whether the runtime's read finds doc `docId`'s file (false: gone, or reached through a link, a folder of its path swapped for a
  // junction to one outside: the review of MF-3, its first), asked before each window and search of the stream, which opens the
  // file by its path itself: never a line of a file outside the folder. Past 2 MB textOf reads none of its bytes (its size alone).
  const reached = async (docId) => Boolean(await Promise.resolve(textOf(docId)).catch(() => null));
  const tiered = (docId) => TEXT_TIERED.has(formatOf(docId));
  // How an encoding other than UTF-8 is told to the page (null: the file is UTF-8 as ever): { id, guessed (the file does not say
  // it), chosen (the reader's), partial (a half character at the end of a UTF-8 text left out), bom }.
  const encodingInfo = ({ id, guessed = false, chosen = false, partial = 0, bom = 0 }) => (id === "utf-8" && !chosen && !guessed && !partial ? null : { id, guessed, chosen, partial, bom });
  // A text shown, never edited (MF-9): read as the encoding found or `chosen` (the reader's), a line cut at 10,000 characters. `read`:
  // textOf's; `bytes`: the file's (read whole here for one past 2 MB). Why it is read only: a text holding U+0000 "binary" (as an
  // edited text's, state below: a UTF-16 file with no byte-order mark, or no text at all), else not UTF-8, past 2 MB, a long line.
  // `unsure`: a text of no long line shown so because its version is not known (state: why "read", not "long-line").
  // `whole` (the source view's, A5): its lines shown whole up to TEXT_LINE_LIMIT a line (textAbilities' edit tier: a minified page's
  // one line as it is), past TEXT_LONG_LINE simplified (no colours, no wrapping), past TEXT_LINE_LIMIT cut as the limited tier's.
  async function shownState(docId, read, chosen, { unsure = false, whole = false } = {}) {
    const bytes = read.bytes ?? (await fs.readFile(store.fileOf(docId) ?? "").catch(() => null));
    if (!bytes) return null;
    const found = detectTextEncoding(bytes);
    const id = chosen ?? found.encoding;
    const partial = id === found.encoding ? found.partial : 0;
    const decoded = decodeText(bytes, id, { partial });
    const longest = whole ? longestLine(decoded) : 0;
    const cut = whole && longest <= TEXT_LINE_LIMIT ? { text: decoded, cuts: [], cut: 0 } : cutLines(decoded);
    const info = encodingInfo({ id, guessed: !chosen && found.guessed, chosen: Boolean(chosen), partial, bom: id === found.encoding ? found.bom : 0 });
    const size = read.stat.size;
    const sse = read.bytes ? hashOf(read.bytes) : hashOf(`${size} ${read.stat.mtimeMs}`);
    const why = cut.text.includes("\u0000") ? "binary" : info ? "encoding" : size > TEXT_EDIT_LIMIT ? "large" : unsure ? "read" : "long-line";
    return { text: cut.text, version: null, sse, editable: false, why, size, problem: null, tier: size > TEXT_EDIT_LIMIT || cut.cut ? "limited" : "edit", view: true, encoding: info, cuts: cut.cuts, cut: cut.cut, ...SHOWN, ...(whole ? { simple: longest > TEXT_LONG_LINE } : {}) };
  }
  // A text past 20 MB, a window of it at a time (./text-kinds/stream.mjs): its facts and first lines, the text none. Its first lines
  // holding U+0000: "binary" (the file is never read whole: those lines alone tell).
  async function streamState(docId, read, chosen) {
    const opened = await stream.opened(docId, { encoding: chosen });
    if (!opened) return null;
    const { lines, ...facts } = opened;
    const info = encodingInfo({ id: facts.encoding, guessed: facts.guessed, chosen: facts.chosen, bom: facts.bom });
    const why = lines.some((line) => line.t.includes("\u0000")) ? "binary" : info ? "encoding" : "large";
    return { text: "", version: null, sse: hashOf(`${read.stat.size} ${read.stat.mtimeMs}`), editable: false, why, size: read.stat.size, problem: null, tier: "stream", view: true, encoding: info, cuts: [], cut: 0, ...SHOWN, stream: { ...facts, lines } };
  }

  // What the page is given of the file now: { text, version, sse, editable, why, size, problem, tier ("edit", "limited", "stream"),
  // view (shown, never edited: no saver on its page), encoding (not UTF-8: shownState's), cuts, stream, tree, treeEdit, simple,
  // opens (shapeOf: textAbilities' of its size and its longest line) }, null (gone), or BUSY (`cut`, a read or an edit of its page:
  // an append cut inside a character, cutAppend; its page served then, `cut` "page": the problem "cut", above; `edit`: an edit's,
  // a version not of the bytes read). `chosen`: the reader's encoding
  // for a file shown, not edited. An append cut inside a character is waited for (busy, the problem "cut") before the tiers: a .txt
  // or .log so for longer than CUT_WAIT (or found so first) is then shown as UTF-8 with its half character left out (shownState).
  // A text past 20 MB is never read whole here (textOf: "large", no bytes), so never "cut" nor busy: its stream decodes what it reads.
  async function state(docId, { cut = false, chosen = null, edit = false, source = false } = {}) {
    const record = store.recordOf(docId);
    const plugin = pluginFor(docId, source);
    if (!record || !plugin) return null;
    // The source view (SOURCE_PLUGINS): read up to 20 MB whatever its format reads (textOf's `limit`), past that its stream's
    // window; shown as a text shown never edited is (its lines whole up to 1 MB: shownState's `whole`), read only for its own
    // reason ("source": the top bar's 只读 says so) where it is UTF-8 with no U+0000. Nothing of the file known for an append (saw),
    // nothing of it written. A source that edits (B3, `sourceEdits`: ./folder-source.mjs editsOf, the writer of its format saying
    // so: a Markdown's up to 2 MB, not too costly to read) is the text whole with the version of these very bytes (the mount's),
    // edited on its page (no `view`: its saver, POST /__gallery/folder/source-edit); one its writer says why not is read only for
    // that reason (a hard link, a file in .git…; a CSV's or JSONL's raw lines, B4: past 2 MB, a line past 1 MB…: SOURCE_WHY), else for
    // "source". Its writer is asked whatever the lines shown (a line past 1 MB cut: no edit, the writer's reason said all the same).
    if (source) {
      const read = await textOf(docId, { limit: TEXT_LIMITED_LIMIT });
      if (!read) return null;
      if (read.stat.size > TEXT_LIMITED_LIMIT) return streamState(docId, read, chosen);
      const shown = await shownState(docId, read, chosen, { whole: true });
      if (!shown || shown.why === "binary" || shown.why === "encoding") return shown;
      const edits = sourceEdits && !chosen && read.bytes ? await Promise.resolve(sourceEdits(docId, read)).catch(() => null) : null;
      // Its text the file's as a write reads it (strict UTF-8, its byte-order mark kept as U+FEFF: the units its page sends are of that
      // text; shownState's decoding takes the mark off), never a text the decoder made.
      if (edits && edits.why === null && !shown.cut && read.problem === null && typeof read.text === "string") {
        const version = await mount.version(docId, { bytes: read.bytes });
        if (version?.source === `h:${shown.sse}`) return { ...shown, text: read.text, version, editable: true, why: null, view: false, nlink: read.stat.nlink };
      }
      return { ...shown, why: SOURCE_WHY.has(edits?.why) ? edits.why : "source" };
    }
    const read = await textOf(docId);
    if (!read) return null;
    if (cut && read.problem === "encoding" && cutAppend(docId, read.bytes)) {
      saw(docId, read.bytes, false);
      if (cut === "page") return { text: "", version: null, sse: hashOf(read.bytes), editable: false, why: "cut", size: read.stat.size, problem: "cut", tier: "edit", view: false, encoding: null, cuts: [], cut: 0, ...SHOWN };
      return BUSY;
    }
    saw(docId, read.bytes, !read.problem);
    // A file past 20 MB or not UTF-8 shown by its tier (MF-9: a text of the .txt and .log's format; a YAML's, a JSON's alike).
    if (tiered(docId)) {
      if (read.stat.size > TEXT_LIMITED_LIMIT) return streamState(docId, read, chosen);
      if (read.problem) return shownState(docId, read, chosen);
    }
    // A file Gallery does not show (a format of the surface with no tiers: none since the JSON took them): no version, nothing of it written.
    if (read.problem) return { text: "", version: null, sse: read.bytes ? hashOf(read.bytes) : hashOf(`${read.stat.size} ${read.stat.mtimeMs}`), editable: false, why: read.problem, size: read.stat.size, problem: read.problem, ...SHOWN };
    // The version of the very bytes read (the mount hashes them, the file never read a second time): the text, its hash and its
    // version are of one read, whatever another program writes meanwhile. (Read twice and compared, as before the size tiers, a
    // log of 1 to 20 MB appended to faster than those reads and three hashes took never matched: its page "missing", its saves
    // "busy", where main showed it read only: the review of the size tiers, its first.) A write is held to these bytes all the
    // same: its base checked under the file's lock (the DocumentService's commit, the plan's own `base`).
    const version = await mount.version(docId, { bytes: read.bytes });
    if (!version) return null;
    const sse = read.bytes ? hashOf(read.bytes) : hashOf(`${read.stat.size} ${read.stat.mtimeMs}`);
    const hashed = version.source.startsWith("h:");
    // A mount that read the file again for its version and found other bytes (none of the DocumentService's: it hashes the bytes
    // given): to a page and its read, the text shown read only (why "read": 没能完整读出), as main showed a file whose version it
    // did not know, never "busy" or "missing"; to an edit, busy (its page sends it again).
    if (hashed && version.source !== `h:${sse}`) return tiered(docId) && !edit ? shownState(docId, read, chosen, { unsure: true }) : BUSY;
    const longest = longestLine(read.text);
    const can = textAbilities(formatOf(docId), { size: read.stat.size, longest });
    const why = whyOf(docId, { hashed, size: read.stat.size, text: read.text, nlink: read.stat.nlink, longest });
    // A line past 1 MB (a JSON's past 10 MB too, its tree not built): the limited tier (MF-9), the text shown with each line cut
    // at 10,000 characters, read only (a text holding U+0000 too: shownState says "binary" of it, as here).
    if (can.tier === "limited" && (why === "long-line" || why === "binary") && tiered(docId)) return shownState(docId, read, chosen);
    return { text: read.text, version, sse, editable: why === null, why, size: read.stat.size, problem: null, nlink: read.stat.nlink, tier: "edit", view: false, encoding: null, cuts: [], cut: 0, ...shapeOf(can) };
  }
  // Why doc `docId`'s text does not edit on its page, or null: of its bytes' text `text` (`size` bytes, `nlink` names, a version
  // `hashed` of them, a `problem` of their reading; `longest` its longest line, in bytes, when known). The page's read and an edit's
  // answer alike (MF-7's recheck #2, #7: a tree's write that makes a line past TEXT_LINE_LIMIT, or takes the last one away, says so
  // with its answer).
  function whyOf(docId, { problem = null, hashed = true, size, text, nlink = 1, longest = undefined }) {
    const plugin = pluginOf(docId);
    const capable = formatRows.byId(formatOf(docId))?.capabilities({ size }).edit === true;
    // `held`: the runtime's reason a file is shown, never edited, by where it is or how it was told (A3: "vcs", "unknown").
    return problem ? problem
      : held(docId) ? held(docId)
      : !hashed ? "large"
      : !plugin?.edit || !capable ? "format"
      : text.includes("\u0000") ? "binary"
      : nlink > 1 ? "link"
      : (longest ?? longestLine(text)) > TEXT_LINE_LIMIT ? "long-line"
      : null;
  }

  // A Markdown's headings by its lines (src/formats/markdown/outline-lines.mjs) for the raw view of a file Gallery does not read as a
  // document (A6): of the text its page shows (a file up to 20 MB, each line as shown), a stream's by one scan of the file (./text-kinds/stream.mjs);
  // kept for the bytes it was made of (the last few files).
  const outlines = new Map(); // doc id -> { key, answer }
  async function markdownOutline(docId, chosen) {
    const now = await state(docId, { source: true, chosen });
    if (now === BUSY || !now) return [404, { ok: false, reason: "missing" }];
    const empty = { ok: true, sse: now.sse, headings: [], truncated: false, partial: false };
    if (now.why === "binary" || now.problem) return [200, empty];
    const key = `${now.sse}${chosen ?? ""}`;
    const held_ = outlines.get(docId);
    if (held_?.key === key) return [200, held_.answer];
    let made;
    if (now.tier === "stream") {
      made = await stream.outline(docId, { encoding: chosen });
      if (!made) return [404, { ok: false, reason: "missing" }];
    } else made = await outlineOfAsync(now.text);
    const answer = { ...empty, headings: made.headings, truncated: made.truncated, partial: Boolean(made.partial) };
    if (!answer.partial) {
      outlines.delete(docId);
      outlines.set(docId, { key, answer });
      while (outlines.size > 4) outlines.delete(outlines.keys().next().value);
    }
    return [200, answer];
  }

  return {
    /**
     * Doc `docId`'s page (nonced by the caller: three scripts), or null. `surface`: the surface's stamped address; `module`: the page
     * module's; `look`: the size its text shows ({ size, own }: the runtime's textSizeOf, T3), carried in its config so that it draws
     * at that size from the first frame. `ref`: the path a copied reference names the file by ({ path, full }: ./ref-path.mjs), carried as `config.ref`.
     * `notes`: a source page's 批注 ({ any }: whether the file has some; md-notes-source), carried as `config.notes`; none, it shows none.
     * `levels`: a JSON's tree's 展开层级 ({ level, own }: the runtime's jsonLevelOfDoc, 0.5.2), carried as `config.levels` so that its tree
     * opens at that level from the first frame.
     */
    async page(docId, { surface, module, streamModule = null, lang, name, path: relative, ref = null, look = null, levels = null, source = false, fallback = null, notes = null }) {
      const now = await state(docId, { cut: "page", source });
      if (!now || now === BUSY) return null;
      // The source view (./folder-source.mjs) opens nothing: no write of someone else's kept for it, its version told by its own stream.
      if (!source) {
        opened.add(docId);
        seen.set(docId, now.sse);
        told(docId, now.sse);
      }
      // A text shown, never edited (a limited one, a streamed one, one not UTF-8) keeps no versions: nothing of it is written; nor
      // does one past TEXT_HISTORY_LIMIT (each version the whole text).
      const versions = !source && !now.problem && !now.view && now.size <= TEXT_HISTORY_LIMIT;
      if (versions) void history().keep(docId, now.text, { kind: "write" });
      const plugin = pluginFor(docId, source);
      // The source view's language where its text is whole (not cut, UTF-8, no line past 100 KB: textAbilities' simple), its
      // syntax colors those of its row (lang-markdown, lang-html: src/shared/format-rows.mjs); none on a data file's raw lines.
      // A Markdown file the worker took too long to read (A6: fallback "slow": emphasis or brackets nested thousands deep) is shown with no
      // colours either: the language's parser throws on such nesting (RangeError, its stack), a page error and the colours stopped.
      const sourceLanguage = source && now.tier === "edit" && !now.encoding && longestLine(now.text) <= TEXT_LONG_LINE && fallback?.reason !== "slow" ? languageOf({ language: plugin.language }, name) : null;
      // A text past TEXT_INLINE_LIMIT is fetched by the page (text-read), not carried in its markup: the page has neither its
      // version nor its hash, and edits nothing, until that one read gives them all (reading.mjs loadText).
      const fetch = !now.problem && now.tier !== "stream" && now.size > TEXT_INLINE_LIMIT;
      const config = {
        slug: docId, name, path: relative, ...(ref ? { ref } : {}), format: formatOf(docId), base, token, surface, lang,
        text: fetch ? "" : now.text, fetch,
        version: fetch ? null : now.version, sse: fetch ? null : now.sse, editable: fetch ? false : now.editable, why: now.why, size: now.size, problem: now.problem,
        // `simple`: a JSON's or YAML's line past 100,000 bytes, its text shown with no syntax colors and no wrapping (a YAML's
        // gutter of problems and its Tab as spaces kept: the page sets the language's base alone), still edited, said over the text.
        language: source ? sourceLanguage : now.view ? null : languageOf({ language: plugin.language }, name), simple: Boolean(now.simple), wrap: plugin.wrap && now.tier === "edit",
        tree: plugin.tree === true && Boolean(now.tree), treeEdit: Boolean(now.treeEdit), opens: now.opens ?? "text",
        // A YAML's outline and syntax problems (MF-8) on its edited tier alone: a page shown, not edited, has no saver and its text may be cut.
        outline: Boolean(plugin.kind) && !now.view,
        history: versions,
        tier: now.tier ?? "edit", view: Boolean(now.view), encoding: now.encoding ?? null, encodings: now.encoding ? TEXT_ENCODINGS : null, cuts: now.cuts ?? [], cut: now.cut ?? 0,
        ...(now.stream ? { stream: now.stream } : {}),
        // 显示 › 字体大小 (T3): the size it shows ("small", "default", "large") and whether the file has its own (else the default of every text page).
        look: look ?? { size: 0, own: false },
        // A JSON's tree's 展开层级 (0.5.2: ../shared/json-level.mjs): the level it opens to and whether the file has its own.
        ...(levels && !source ? { levels } : {}),
        // The source view (./folder-source.mjs): which face it is, the page reading its file through the source routes.
        // `fallback`: the file is shown so because Gallery does not read it as a document (A6: its reason, and for "slow" the seconds).
        ...(source ? { source: { face: plugin.face, ...(fallback ? { fallback: fallback.reason, ...(fallback.limit ? { limit: fallback.limit } : {}) } : {}) } } : {}),
        // Its 批注 (md-notes-source: a Markdown file's source read as a document): `any`, whether it has some (none: nothing of them
        // asked, no marks loaded, until the reader makes the first: D14).
        ...(source && notes ? { notes: { any: notes.any === true } } : {}),
      };
      return textPage({ config, module: now.tier === "stream" && streamModule ? streamModule : module, lang });
    },
    /**
     * POST /__gallery/folder/text-read { slug, encoding? }: the file's text now, as the page is given it: [status, answer]. `encoding`
     * (one of TEXT_ENCODINGS): the reader's choice for a file shown and not edited.
     */
    async read(body) {
      const slug = body?.slug;
      const source = body?.source === true;
      if (typeof slug !== "string" || !pluginFor(slug, source)) return [404, { ok: false, reason: "missing" }];
      const now = await state(slug, { cut: !source, chosen: chosenEncoding(body.encoding), source });
      if (now === BUSY) return BUSY_ANSWER;
      if (!now) return [404, { ok: false, reason: "missing" }];
      const { lines: _first, ...facts } = now.stream ?? {};
      // The source view (A6): whether its file is now shown as its raw text as the page was served (`fallback`: the page asks for the full
      // check, with a parse, only when it is one that waits on that: a plain source page asks the cheap one).
      const fallback = source && rawOf ? await Promise.resolve(rawOf(slug, { cheap: body.fallback !== true })).catch(() => null) : undefined;
      return [200, { ok: true, ...(fallback !== undefined ? { fallback: fallback?.reason ?? null } : {}), text: now.text, version: now.version, sse: now.sse, editable: now.editable, why: now.why, size: now.size, problem: now.problem, tier: now.tier ?? "edit", view: Boolean(now.view), encoding: now.encoding ?? null, cuts: now.cuts ?? [], cut: now.cut ?? 0, tree: Boolean(now.tree), treeEdit: Boolean(now.treeEdit), simple: Boolean(now.simple), opens: now.opens ?? "text", ...(now.stream ? { stream: facts } : {}) }];
    },
    /**
     * POST /__gallery/folder/text-window { slug, from, count, encoding? }: lines of a text past 20 MB (./text-kinds/stream.mjs window),
     * [status, answer]. Nothing of the file written.
     */
    async window(body) {
      const slug = body?.slug;
      if (typeof slug !== "string" || !pluginFor(slug, body?.source === true)) return [404, { ok: false, reason: "missing" }];
      if (!(await reached(slug))) return [404, { ok: false, reason: "missing" }];
      const answer = await stream.window(slug, { from: body.from, count: body.count, encoding: chosenEncoding(body.encoding) });
      return answer ? [200, { ok: true, ...answer }] : [404, { ok: false, reason: "missing" }];
    },
    /**
     * POST /__gallery/folder/text-search { slug, q, from, matchCase, encoding?, gen? }: the lines of a text past 20 MB that hold the
     * words, in the file's order, a scan with a time budget (./text-kinds/stream.mjs search): [status, answer].
     */
    async search(body) {
      const slug = body?.slug;
      if (typeof slug !== "string" || !pluginFor(slug, body?.source === true)) return [404, { ok: false, reason: "missing" }];
      if (!(await reached(slug))) return [404, { ok: false, reason: "missing" }];
      const answer = await stream.search(slug, { q: body.q, from: body.from, matchCase: body.matchCase === true, encoding: chosenEncoding(body.encoding), gen: Number.isInteger(body.gen) ? body.gen : null });
      return answer ? [answer.ok ? 200 : 409, answer] : [404, { ok: false, reason: "missing" }];
    },
    /** POST /__gallery/folder/text-edit { slug, version, request, base, units } or a .json's { …, tree } (above): [status, answer]. */
    async edit(body) {
      const slug = body?.slug;
      if (typeof slug !== "string" || !pluginOf(slug)) return [404, { ok: false, reason: "missing" }];
      // A format read only on the surface (none since MF-7 and MF-8: every row edits): refused before the service is asked.
      if (!pluginOf(slug).edit) return [400, { ok: false, reason: "format" }];
      const { version, request, base: hash, units } = body;
      const tree = pluginOf(slug).tree && body.tree && typeof body.tree === "object" && !Array.isArray(body.tree) ? body.tree : null;
      if (!validVersion(version) || typeof request !== "string" || !REQUEST_ID.test(request) || typeof hash !== "string" || (!tree && (!Array.isArray(units) || units.length === 0))) return [400, { ok: false, reason: "body" }];
      // A file its page shows read only (a line past TEXT_LINE_LIMIT bytes, a hard link, past 20 MB, not UTF-8): no edit of it taken
      // either; a tree's edit of a file whose tree does not edit (past JSON_TREE_LIMIT: "tree-large"), none.
      const now = await state(slug, { cut: true, edit: true });
      // An append cut inside a character (or a version not of the bytes read: state): busy (the page sends it again a moment
      // later), never "missing", never "not UTF-8".
      if (now === BUSY) return BUSY_ANSWER;
      if (!now) return [404, { ok: false, reason: "missing" }];
      if (tree && !now.treeEdit) return [400, { ok: false, reason: !now.view && now.size > JSON_TREE_LIMIT ? "tree-large" : "format", why: now.why }];
      if (!now.editable && !(tree && now.why === "long-line")) return [400, { ok: false, reason: "format", why: now.why }];
      // The bytes the write will leave, when the units are of the text read just now (the watcher reading them before the answer
      // is back takes them for the reader's, never for an append: ownWrite), known once written (an append after them told). A
      // tree's edit: the units it makes of that text (src/shared/json-edits.mjs jsonOpUnits), kept by the hash of the bytes they are
      // of for its plan (keepWorked: the plan under the file's lock checks the bytes it reads are of that hash and takes them,
      // never reading and checking the whole JSON a second time; other bytes, worked out again: the size tiers of 2026-12-12).
      let after = null;
      let afterText = null;
      try {
        if (now.sse === hash) {
          const made = tree ? jsonOpUnits(now.text, tree) : { edits: units };
          if (tree && Array.isArray(made.edits)) keepWorked(hash, tree, made.edits);
          if (made.edits?.length) {
            afterText = withUnits(now.text, made.edits);
            after = Buffer.from(afterText, "utf8");
          }
        }
      } catch {}
      return ownWrite(slug, after, async (expected) => {
        let answer;
        try {
          answer = await service.commit({ fileId: slug, version, requestId: request, operations: tree ? { base: hash, tree } : { base: hash, units }, by: "reader" });
        } catch (error) {
          // Read whole just now (state), not UTF-8 to the service's own read under the file's lock: an append cut inside a
          // character between the two, busy as the route's own read says it (the page sends it again: its next read says what
          // the bytes are then), never a 500 with words of the server's (the recheck's second round, its #8). Nothing was written.
          if (error?.code === "ENCODING") return BUSY_ANSWER;
          throw error;
        }
        if (!answer.ok) return [answer.reason === "missing" ? 404 : answer.reason === "format" ? 400 : 409, answer];
        if (answer.wrote && answer.version?.source?.startsWith("h:")) {
          const source = answer.version.source.slice(2);
          own.set(slug, source);
          seen.set(slug, source);
          opened.add(slug);
          if (after && expected === source) {
            known.set(slug, { size: after.length, hash: source });
            whole.set(slug, { size: after.length, hash: source });
            // Whether the text it left edits on its page, as a read would say (MF-7's recheck #2, #7: the page takes the bytes
            // its tree wrote without reading them, saving.mjs adoptKnown; a text batch's, its confirm), and how it shows there.
            const longest = longestLine(afterText);
            const can = textAbilities(formatOf(slug), { size: after.length, longest });
            const why = whyOf(slug, { size: after.length, text: afterText, nlink: now.nlink, longest });
            // A line past 1 MB: the limited tier, shown read only (state's shownState).
            const shown = can.tier === "limited" && (why === "long-line" || why === "binary") && tiered(slug);
            answer = { ...answer, editable: why === null, why, size: after.length, tier: shown && cutLines(afterText).cut ? "limited" : "edit", view: shown, ...(shown ? SHOWN : shapeOf(can)) };
          } else if (now.sse === source && !now.problem) {
            // Sent again and answered from its receipt (the first answer lost on its way): what the file it left is now, read
            // just before (MF-7's second recheck).
            answer = { ...answer, editable: now.editable, why: now.why, size: now.size, tier: now.tier ?? "edit", view: Boolean(now.view), tree: Boolean(now.tree), treeEdit: Boolean(now.treeEdit), simple: Boolean(now.simple), opens: now.opens ?? "text" };
          }
          await tell(slug);
        }
        return [200, answer];
      });
    },
    /**
     * POST /__gallery/folder/text-outline { slug, rows }: what its kind reads of the file's text now (MF-8: a YAML's outline and
     * syntax problems, ./text-kinds/yaml.mjs), [status, { ok, sse, over, checked, rows, problems, errors, warnings, least,
     * documents }]: `sse` the hash of the bytes it read (the page takes an answer only while its own text is of those bytes: one
     * of an older text is dropped), `over` why there is no outline ("bytes", "nodes", "depth"…: the outline's budget; "large",
     * "encoding": a file the page does not show), `checked` whether its problems were looked for. `rows: false` (a page whose
     * outline is closed, MF-8's review): the answer has none (`rows` null), only the problems: a list of 50,000 rows is megabytes.
     */
    async outline(body) {
      const slug = body?.slug;
      // A Markdown's headings by its lines, for its raw view (A6): { ok, sse, headings: [{ line, level, text }], truncated, partial }.
      if (body?.source === true && typeof slug === "string" && formatOf(slug) === "markdown") return markdownOutline(slug, chosenEncoding(body.encoding));
      const kind = typeof slug === "string" ? pluginOf(slug)?.kind : null;
      if (!kind || !KINDS[kind]) return [404, { ok: false, reason: "missing" }];
      // A file its size alone says is past the outline's budget of bytes: answered so without its text read (the size tiers of
      // 2026-12-12: never 20 MB read and handed to the worker to be told it is too large), its hash of its size and time as a
      // read of a text not read whole is (the page takes it for the text it holds only while that is so: it asks again after a write).
      const file = store.fileOf(slug);
      const stat = file ? await fs.stat(file).catch(() => null) : null;
      if (!stat) return [404, { ok: false, reason: "missing" }];
      const budget = KIND_BYTES[kind] ?? Infinity;
      if (stat.size > budget) return [200, { ok: true, sse: hashOf(`${stat.size} ${stat.mtimeMs}`), over: "bytes", checked: false, rows: null, problems: [], errors: 0, warnings: 0, least: false, documents: 0 }];
      const read = await textOf(slug);
      if (!read) return [404, { ok: false, reason: "missing" }];
      const sse = read.bytes ? hashOf(read.bytes) : hashOf(`${read.stat.size} ${read.stat.mtimeMs}`);
      if (read.problem) return [200, { ok: true, sse, over: read.problem, checked: false, rows: null, problems: [], errors: 0, warnings: 0, least: false, documents: 0 }];
      kinds[kind] ??= KINDS[kind]();
      const made = await (await kinds[kind]).outline(read.text, sse);
      return [200, { ok: true, sse, ...made, ...(body.rows === false ? { rows: null } : {}) }];
    },
    /** The watcher's news of doc `docId`'s file: someone else's write of a file whose page was opened kept and dotted; its pages told. */
    async taken(docId) {
      // A text past 20 MB: appended to, its index grows from its last line (a log followed); anything else, read anew by its next window.
      if (tiered(docId)) await stream.noticed(docId).catch((error) => logger.warn?.(`[gallery] ${docId}: ${error.message}`));
      // Read when its page was served or its bytes are known (an append told: live), else not at all (a file never opened).
      const read = opened.has(docId) || known.has(docId) ? await textOf(docId) : null;
      saw(docId, read?.bytes ?? null, Boolean(read) && !read.problem);
      if (opened.has(docId)) {
        const hash = read?.bytes ? hashOf(read.bytes) : null;
        if (hash && hash !== seen.get(docId) && hash !== own.get(docId)) {
          onUpdated(docId);
          if (!read.problem) keepLater(docId);
        }
        if (hash) seen.set(docId, hash);
      }
      await tell(docId);
    },
    /**
     * A file an Agent's command named (the runtime's keepFile, G10's mid 1): opened as its page's serving opens it (someone else's
     * writes kept among its versions and dotted from now on), its text kept as a version at once where its page would keep one
     * (UTF-8, edited, TEXT_HISTORY_LIMIT at most). Resolves to whether its versions are kept.
     */
    async named(docId) {
      const now = await state(docId, { cut: "page" });
      if (!now || now === BUSY) return false;
      opened.add(docId);
      seen.set(docId, now.sse);
      const versions = !now.problem && !now.view && now.size <= TEXT_HISTORY_LIMIT;
      if (versions) await history().keep(docId, now.text, { kind: "write" });
      return versions;
    },
    /** Whether doc `docId`'s file was seen appended to within the last LIVE_QUIET_MS (the mount's live: its edits held, Astra's review's High 3). */
    live,
    history,
  };
}
