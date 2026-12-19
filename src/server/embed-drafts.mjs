import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../shared/files.mjs";

// The recovery drafts of an embedded panel that edits (docs/folders.md "Editing in the embed", "Drafts"; the multi-host plan's
// D27): the reader's words a panel's page could not get into its host's buffer (the host away, a conflict's card, the panel
// closing with a batch out), kept on this computer by the server, never in the page's own storage (the embed source's origin is
// another port each time Gallery starts, and a host's frame may keep no storage at all). One file a document session:
//   <data>/embed-drafts/<host>/<the document's key hashed>.json
// the key a panel's (src/server/embed-content.mjs panelKey: its host, its workspace, its document's provider and id; never a path),
// so that only a panel of the same host, workspace and document reads it (another grant of them: the host's window opened again
// after a crash, H16), and no panel of another host, workspace or document ever does. What it holds: { v, base (the SHA-256 of
// the host's words the draft's text was typed over), version (the host's word for that version), text (the reader's whole text in
// the host's line endings, as the batch would have made it), editGen (the reader's edits it holds), basis? (those words themselves,
// DRAFT_MOST bytes at most, kept where their SHA-256 is `base`: a draft found after they changed puts the reader's changes alone
// into the words then, the page's draftOver, never its whole text over every change since; the review of H16), at (when it was
// written) }.
//   put(key, host, draft)   the draft written (whole, atomically: a temp file renamed over), or refused: { ok: false, reason }
//                           ("shape": not a draft; "too-large": its text past DRAFT_MOST bytes of UTF-8); { ok: true, at }
//   get(key, host)          { ok: true, draft } or { ok: false, reason: "missing" }; one past DRAFT_KEEP since it was written is
//                           taken away as it is asked, missing
//   remove(key, host)       taken away (its words are in the host's buffer now: the page says so): whether there was one
//   sweep()                 every draft past DRAFT_KEEP taken away (run as the drafts are made, and once a day after)
// Nothing of a draft is logged; a file that reads as no draft is taken away as it is asked.

/** The most a draft's text holds, in bytes of UTF-8 (the embed's edit bound: src/shared/host-capabilities.mjs EMBED_LIMITS.edit). */
export const DRAFT_MOST = 2_000_000;
/** How long a draft is kept since it was last written (ms). */
export const DRAFT_KEEP = 7 * 24 * 60 * 60 * 1000;
/** The folder of the drafts under the data folder. */
export const DRAFTS_FOLDER = "embed-drafts";
const SWEEP_EVERY = 24 * 60 * 60 * 1000;
const HASH = /^[0-9a-f]{64}$/;
const HOST_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const PLAIN = /^[^\u0000-\u001f\u007f]*$/;
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const hashOf = (words) => createHash("sha256").update(words).digest("hex");

/**
 * What draft `value` is as a page hands it in (above): { base, version, text, editGen, basis? }, or { wrong } (why not). `most` its
 * text's bound in bytes (and its basis's).
 */
export function draftOf(value, { most = DRAFT_MOST } = {}) {
  if (!plain(value)) return { wrong: "a draft is an object" };
  const { base, version, text, editGen } = value;
  if (typeof base !== "string" || !HASH.test(base)) return { wrong: "base: the SHA-256 of the words it was typed over" };
  if (typeof version !== "string" || !version || version.length > 256 || !PLAIN.test(version)) return { wrong: "version: the host's word for them" };
  if (typeof text !== "string") return { wrong: "text: the reader's words" };
  if (Buffer.byteLength(text, "utf8") > most) return { too: true };
  if (!Number.isSafeInteger(editGen) || editGen < 0) return { wrong: "editGen: the reader's edits it holds" };
  // (The words it was typed over: kept only as they are those of `base`, within the bound; else none, the draft as it is.)
  const { basis } = value;
  const kept = typeof basis === "string" && Buffer.byteLength(basis, "utf8") <= most && hashOf(basis) === base;
  return { draft: { base, version, text, editGen, ...(kept ? { basis } : {}) } };
}

/**
 * The drafts of data folder `data` (above). `now()`, `keep` (DRAFT_KEEP), `most` (DRAFT_MOST): the tests'.
 */
export function createEmbedDrafts({ data, now = () => Date.now(), keep = DRAFT_KEEP, most = DRAFT_MOST, logger = console } = {}) {
  if (typeof data !== "string" || !data) throw new TypeError("the embed's drafts are kept in a data folder");
  const root = path.join(data, DRAFTS_FOLDER);
  // (A host's id is a registered host's, h- and hex, or the built-in "local": a name of the folder as it is. Any other, hashed.)
  const folderOf = (host) => path.join(root, HOST_NAME.test(String(host)) ? String(host) : `x-${hashOf(String(host)).slice(0, 32)}`);
  const fileOf = (key, host) => path.join(folderOf(host), `${hashOf(String(key))}.json`);
  let swept = 0;
  const sweepSoon = () => {
    if (now() - swept < SWEEP_EVERY) return;
    swept = now();
    void sweep().catch(() => {});
  };

  async function sweep() {
    const hosts = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
    let gone = 0;
    for (const host of hosts) {
      if (!host.isDirectory()) continue;
      const folder = path.join(root, host.name);
      for (const name of await fs.readdir(folder).catch(() => [])) {
        if (!name.endsWith(".json")) continue;
        const file = path.join(folder, name);
        const facts = await fs.stat(file).catch(() => null);
        if (facts && now() - facts.mtimeMs > keep) {
          await fs.rm(file, { force: true }).catch(() => {});
          gone++;
        }
      }
    }
    return gone;
  }

  return {
    async put(key, host, value) {
      sweepSoon();
      const made = draftOf(value, { most });
      if (made.too) return { ok: false, reason: "too-large" };
      if (!made.draft) return { ok: false, reason: "shape", detail: made.wrong };
      const at = now();
      const file = fileOf(key, host);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await writeAtomic(file, JSON.stringify({ v: 1, ...made.draft, at }));
      return { ok: true, at };
    },
    async get(key, host) {
      sweepSoon();
      const file = fileOf(key, host);
      const text = await fs.readFile(file, "utf8").catch(() => null);
      if (text === null) return { ok: false, reason: "missing" };
      let value = null;
      try {
        value = JSON.parse(text);
      } catch {}
      const made = draftOf(value, { most });
      const at = Number(value?.at);
      if (!made.draft || !Number.isFinite(at) || now() - at > keep) {
        await fs.rm(file, { force: true }).catch((error) => logger.warn?.(`[gallery] the embed's drafts: ${error?.code ?? "failed"}`));
        return { ok: false, reason: "missing" };
      }
      return { ok: true, draft: { ...made.draft, at } };
    },
    async remove(key, host) {
      const file = fileOf(key, host);
      const there = await fs.stat(file).then(() => true, () => false);
      if (there) await fs.rm(file, { force: true });
      return there;
    },
    sweep,
    /** Where the drafts are (the tests'). */
    root,
  };
}
