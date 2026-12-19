import path from "node:path";
import { UPLOAD_FOLDER } from "../core/resources.mjs";
import { inVault } from "./folder-links.mjs";
import { readVaultApp, vaultPlace } from "./folder-scan.mjs";

// Where a picture pasted or dropped on a local folder's Markdown page goes, and how the .md names it (docs/folders.md
// "Pictures pasted"), and the name a new document's title gives its file (docs/folders.md "New documents"). Pure but for reading the vault's .obsidian/app.json (readObsidianApp).
//
// The place, the first that says one:
//   1. the folder's settings (project.json `attachments`), read as Obsidian reads its own: "/" the folder's root,
//      "./" the document's folder, "./<sub>" a folder in it, anything else a folder from the root; written as a
//      Markdown link relative to the document;
//   2. an Obsidian vault's own (.obsidian/app.json): `attachmentFolderPath` as above ("/" when it says none, the
//      vault's default); `useMarkdownLinks` false (Obsidian's default) an embed, ![[image-….png]], as Obsidian's own
//      paste writes it; true a Markdown link by `newLinkFormat`: "absolute" the path from the vault's root (no leading
//      /, as Obsidian writes it: the folder's media route finds such a picture from the root too), "relative" and
//      "shortest" the path from the document's folder (Obsidian writes the bare name for "shortest", which Obsidian
//      alone finds; a relative path every program reads);
//   3. assets/ beside the .md, ![](assets/image-….png): the default every document's new upload has (src/core/resources.mjs
//      UPLOAD_FOLDER, uploadRef: a product's choice, not a format's rule), which a setting above moves.
// A path's spaces are written %20 (CommonMark's destination holds no space bare; Obsidian writes them so too).

// The path in the vault of the folder an app is of (appInFolder's, a vault above): a place from a note's folder worked out there.
const IN_VAULT = Symbol("folder in its vault");

// What each folder's vault settings were read as last (its root -> { app, problem, at, reading }): obsidianApp's.
const vaults = new Map();
/** How long a vault's settings read are taken as they are before obsidianApp reads them again (ms). */
export const OBSIDIAN_FRESH = 2000;

/**
 * What a vault's .obsidian/app.json says, read now: { app (null for no vault, {} for one that says nothing, does not read or is
 * too large), problem (readFolderConfig's: null, or why app.json counted for nothing: "large", "outside", "unreadable"), and
 * for a vault above the folder (K2 of the Obsidian alignment, 2026-12-16: folder-scan.mjs vaultOf, VAULT_UP folders up at
 * most) up (how many folders up it is) and file (its app.json from the folder: "../../.obsidian/app.json") }. By its handle,
 * 1 MB at most, never a synchronous read (Astra's security review of 2026-12-12, its finding on a folder's configuration;
 * folder-scan.mjs readVaultApp: of a vault above nothing but its .obsidian folder and that file). Kept for obsidianApp.
 * The app as it applies to the folder (appInFolder): a vault above's places read into it, its links never written from
 * its root.
 */
export function readObsidianApp(root) {
  const key = path.resolve(root);
  const known = vaults.get(key);
  if (known?.reading) return known.reading;
  const reading = (async () => {
    const { vault, app: written, problem, file } = await readVaultApp(root);
    const app = vault ? appInFolder(written, vault.inner) : null;
    const above = vault?.up ? { up: vault.up, file } : {};
    vaults.set(key, { app, problem, above, at: Date.now(), reading: null });
    return { app, problem, ...above };
  })();
  vaults.set(key, { ...(known ?? { app: null, problem: null, at: 0 }), reading });
  return reading;
}

/**
 * A vault's app.json (`app`, as written) as folder `inner` of the vault has it (vaultOf's `inner`; "" the vault itself: as
 * written). A folder of a vault added alone keeps its links and pictures in it (K2): `attachmentFolderPath` read into it
 * (folder-scan.mjs vaultPlace: a place outside it, the vault's root among them, the folder's root), `newLinkFormat`
 * "absolute" (a path from the vault's root, which names no path of the folder's) written as "relative" (the path from the
 * document, which Obsidian reads too). A place from a note's folder ("./…") stays so, worked out for each note from where it
 * is in the vault (attachmentPlace): one that leads out of the folder the folder's root, as vaultPlace has one from the root.
 */
export function appInFolder(app, inner) {
  if (!inner || !app) return app;
  const placed = { ...app, attachmentFolderPath: vaultPlace(app.attachmentFolderPath, inner) };
  if (placed.newLinkFormat === "absolute") placed.newLinkFormat = "relative";
  // Not one of its settings (no JSON of it, no comparison of them): attachmentPlace's alone, on this very object.
  Object.defineProperty(placed, IN_VAULT, { value: inner, enumerable: false });
  return placed;
}

/**
 * What a vault's .obsidian/app.json says as last read (readObsidianApp: null for no vault, {} for one that says nothing or does
 * not read), for what asks it in the middle of a synchronous step (a link's dialect, the store's fence): read again in the
 * background once what was read is older than OBSIDIAN_FRESH. A folder's runtime reads it as it starts; what can wait for it
 * (a picture pasted, the settings card) reads it anew (readObsidianApp).
 */
export function obsidianApp(root) {
  const known = vaults.get(path.resolve(root));
  if (!known || (!known.reading && Date.now() - known.at > OBSIDIAN_FRESH)) void readObsidianApp(root).catch(() => {});
  return known?.at ? known.app : null;
}

const posix = (relative) => relative.split(/[\\/]+/).filter(Boolean).join("/");
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");

/**
 * A folder as an attachments setting names it, for a document at `docPath` (relative, posix): its path relative to
 * the root (posix, "" the root), or null for one outside the root.
 */
export function attachmentDir(written, docPath) {
  const value = String(written ?? "").trim();
  if (!value || value === "/") return "";
  const here = parentOf(docPath);
  const joined = value === "." || value === "./" ? here : value.startsWith("./") ? posix(`${here}/${value.slice(2)}`) : posix(value.replace(/^\/+/, ""));
  const parts = joined.split("/").filter(Boolean);
  const out = [];
  for (const part of parts) {
    if (part === ".") continue;
    if (part === "..") {
      if (!out.length) return null;
      out.pop();
    } else out.push(part);
  }
  return out.join("/");
}

/** A path of the folder (posix) as a document at `docPath` names it: relative to its folder, spaces as %20. */
export function linkFrom(docPath, target) {
  const from = parentOf(docPath).split("/").filter(Boolean);
  const to = target.split("/").filter(Boolean);
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
  const relative = [...from.slice(same).map(() => ".."), ...to.slice(same)].join("/");
  return encodePath(relative);
}
const encodePath = (written) => written.replace(/%/g, "%25").replace(/ /g, "%20");

/**
 * A path of the folder (posix) as a plain web page at `docPath` names it in an attribute (MF-11: a picture uploaded for its
 * <img src>): relative to its folder, each part percent-encoded as a URL's path part (Chinese, a space, #, ?, % and the rest;
 * ".." as it is), so that the browser reads the very file whatever its name.
 */
export function addressFrom(docPath, target) {
  const from = parentOf(docPath).split("/").filter(Boolean);
  const to = target.split("/").filter(Boolean);
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
  return [...from.slice(same).map(() => ".."), ...to.slice(same).map((part) => encodeURIComponent(part))].join("/");
}

/**
 * Where a picture of document `docPath` goes: { dir (relative to the root, posix), from ("settings" | "obsidian" |
 * "beside"), link(name) -> { src (as the .md writes the address), wiki (an embed of Obsidian's) } }, or null when the
 * place named is outside the folder. `settings`: the folder's (shared/folders.mjs folderSettings); `app`: obsidianApp's.
 */
export function attachmentPlace({ docPath, settings = {}, app = null }) {
  if (typeof settings.attachments === "string" && settings.attachments.trim()) {
    const dir = attachmentDir(settings.attachments, docPath);
    if (dir === null) return null;
    return { dir, from: "settings", link: (name) => ({ src: linkFrom(docPath, dir ? `${dir}/${name}` : name), wiki: false }) };
  }
  if (app) {
    const written = typeof app.attachmentFolderPath === "string" ? app.attachmentFolderPath : "/";
    const inner = app[IN_VAULT];
    // A folder of a vault added alone (appInFolder): a place from the note's folder read from the note's place in the vault,
    // into the folder (its path there taken off) or else the folder's root ("": as a place out of it from the vault's root).
    const dir = inner && written.trim().startsWith("./") ? inVault(attachmentDir(written, `${inner}/${docPath}`), inner) ?? "" : attachmentDir(written, docPath);
    if (dir === null) return null;
    const markdown = app.useMarkdownLinks === true;
    const absolute = app.newLinkFormat === "absolute";
    return {
      dir, from: "obsidian",
      link: (name) => {
        const whole = dir ? `${dir}/${name}` : name;
        if (!markdown) return { src: name, wiki: true };
        return { src: absolute ? encodePath(whole) : linkFrom(docPath, whole), wiki: false };
      },
    };
  }
  const dir = posix(`${parentOf(docPath)}/${UPLOAD_FOLDER}`);
  return { dir, from: "beside", link: (name) => ({ src: linkFrom(docPath, `${dir}/${name}`), wiki: false }) };
}

/**
 * The folders (relative, posix) a picture may be written right in, for the write fence (docs/folders.md "Writes"):
 * for each document path of `docPaths`, its place by the rules above. A Set.
 */
export function attachmentDirs({ docPaths, settings = {}, app = null }) {
  const dirs = new Set();
  for (const docPath of docPaths) {
    const place = attachmentPlace({ docPath, settings, app });
    if (place) dirs.add(place.dir);
  }
  return dirs;
}

// ---------- a new document's file name ----------

// What no file name holds on Windows or macOS (and what makes a Markdown or Obsidian link awkward: # ^ [ ]).
const UNSAFE = /[\u0000-\u001f\u007f<>:"/\\|?*#^[\]]/g;
const RESERVED = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i; // a device's name, alone or before the first dot
const MOST_BYTES = 180; // the stem's UTF-8 bytes at most: a name's limit is 255, " 99.md" and room to spare

/**
 * A file name's stem made of a title (2.5 of the plan): its characters a file name cannot hold taken out, white space
 * one space, no dot or space at its ends (Windows drops a trailing one; a leading dot hides the file), a device's name
 * Windows keeps (CON, NUL, COM1…), alone or before the first dot, given a "_" after it (CON_, Aux.总结 → Aux_.总结: a name a
 * file and a folder both may have, ../shared/subpages.mjs folderNameRefusal, as the migration names one, ../migrations/names.mjs
 * nameOfTitle; the review of S6 of the subpages: "Aux.总结_" is one the folder rule refuses with any number, and an import of a page
 * of that title with subpages failed whole), cut to MOST_BYTES bytes of UTF-8 at a character's end. "" when nothing is left.
 */
export function stemOfTitle(title) {
  let stem = String(title ?? "").replace(UNSAFE, " ").replace(/\s+/g, " ").trim().replace(/^[.\s]+|[.\s]+$/g, "");
  if (!stem) return "";
  const head = stem.split(".")[0];
  if (RESERVED.test(head)) stem = `${head}_${stem.slice(head.length)}`;
  let bytes = 0;
  let out = "";
  for (const ch of stem) {
    bytes += Buffer.byteLength(ch);
    if (bytes > MOST_BYTES) break;
    out += ch;
  }
  return out.replace(/[.\s]+$/g, "");
}

/** `<stem><extension>`, or `<stem> 2<extension>`, ` 3`… : the first that `taken(name)` says is free. */
export function freeName(stem, extension, taken) {
  for (let count = 1; ; count++) {
    const name = `${stem}${count > 1 ? ` ${count}` : ""}${extension}`;
    if (!taken(name)) return name;
  }
}
