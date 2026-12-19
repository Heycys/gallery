import { assetFile, assetProblem, embedFile, extensionOf, iconImageFile, imageFile, mediaTypeOf, referencedFile } from "./media.mjs";
import { isFileLink } from "./page-address.mjs";

// The two rules of what a document's reference may name (docs/internals.md
// "Core contracts", Resources), read from the reference's text alone: what src/core/resources.mjs (the ResourceResolver)
// applies to a place, adding where the file is on the disk (the root it may not leave, its real path), and what a page
// of the editor applies to its own document (the rule its edit map names, which the server took of the document's
// place: editor/page/served.mjs). Which rule a document goes by is the resolver's to say of its place (resourceRule),
// never a caller's. Pure and browser-safe: no import that needs Node.
//
//   assets    the old layout's (a Gallery workspace's document, before the migration): a file right in the document's
//             assets/ folder, of a flat ASCII name (shared/media.mjs assetFile), as written, nothing else. What it
//             takes and says is exactly what it took before the resolver (behaviour unchanged).
//   relative  every other document's (a local folder's): a path from the document's folder, "../" up to the folder's
//             root (the resolver holds the root), read as a browser reads an address of the page: its query and
//             fragment dropped, its %-escapes read, a backslash a "/" (a browser's reading of a URL of the web).
//
// Each rule answers, for a reference's text (`value`) and what it is for (`purpose`, one of src/core/resources.mjs
// PURPOSES: picture, icon, file, embed, link, any):
//   refusal(value, purpose)  why it may not name a file (a key of the resolver's REFUSALS: scheme, shape, type,
//                            encoding), or null. Lexical: whether it stays in the root is the resolver's.
//   target(value)            the file it names, a path from the document's folder ("/" between the parts), or null:
//                            what the resolver joins to the folder and an address carries
//   candidate(value)         whether the rule looks at it at all (an export embeds it, a check says why it fails):
//                            the old rule a reference starting assets/ (any case, ./ before it), the relative one any
//                            path of the folder's (no scheme, no address from the site's root, no fragment alone)
//   reference(value)         the file a candidate names wherever it stands, or null (shared/media.mjs referencedFile
//                            for the old rule): what a check looks for on the disk to say why the rule refuses it
//   problem(value, purpose)  what a check says after the value and a colon when the rule refuses it (null: none)
//   file(value, purpose)     whether it names a file the rule takes for `purpose` (refusal null)
//   mention(href, target)    whether a page block (<a class="doc-link-mention">) may hold address `href` and target
//                            `target` (its data-doc-target, null for none): mentionTakes below

/** The extensions of the documents a folder holds: a link to one is a link to a document ("page"), not a file to save. */
export const DOCUMENT_EXTENSIONS = Object.freeze(["html", "htm", "md", "markdown", "csv", "tsv", "jsonl"]);

// The types each purpose takes, by the file's extension.
const PICTURE = (name) => mediaTypeOf(name).startsWith("image/");
const TAKES = {
  picture: PICTURE,
  icon: (name) => PICTURE(name) && extensionOf(name) !== "ico",
  embed: (name) => /\.(?:html?|pdf)$/i.test(name),
  file: () => true,
  link: () => true,
  any: () => true,
};

// ---------- the old layout's rule ----------

const ASSET_REFERENCE = /^\s*(?:\.\/)?assets\//i;
// What each purpose takes of a file the rule names (the routes' MEDIA_ROUTES and the icon's, as before): any file for
// "file" and "link" (assetFile, of any case), but for "any" (a reference of the page's other markup:
// render/asset-references.mjs) the folder written in lowercase too, as that check always held it.
const ASSET_TAKES = {
  picture: imageFile,
  icon: iconImageFile,
  embed: embedFile,
  file: assetFile,
  link: assetFile,
  any: (value) => value.startsWith("assets/") && assetFile(value),
};

const assetsRule = Object.freeze({
  name: "assets",
  file: (value, purpose = "any") => assetsRule.refusal(value, purpose) === null,
  refusal(value, purpose = "any") {
    const text = typeof value === "string" ? value.trim() : "";
    if (!text || /^javascript:/i.test(text) || /^[a-z][a-z0-9+.-]*:/i.test(text)) return "scheme";
    if (!assetFile(value)) return "shape";
    return (ASSET_TAKES[purpose] ?? ASSET_TAKES.any)(value) ? null : "type";
  },
  target: (value) => (assetFile(value) ? value : null),
  mention: (href, target = null) => mentionTakes("assets", href, target),
  candidate: (value) => typeof value === "string" && ASSET_REFERENCE.test(value),
  reference: (value) => referencedFile(value),
  problem(value, purpose = "any") {
    if (purpose === "picture" || purpose === "icon") return assetProblem(value, { picture: true });
    if (purpose === "any") return assetProblem(value) ?? `the folder is assets/, in lowercase: write it so (assets/${String(value).slice("assets/".length)})`;
    return assetProblem(value);
  },
});

// ---------- every other document's rule ----------

// A name Windows reads as a device in any folder (CON, NUL, COM1, CONIN$…, an extension after it too: nul.png).
const DEVICE = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(?:\..*)?$/i;

/**
 * A reference read as a path of the document's folder (the relative rule): { target, reason }, `target` the file it
 * names from the document's folder ("../figures/x.png", "/" between the parts, its "." and ".." taken out but the ".."
 * it starts with), `reason` why it names none (scheme, shape, encoding; null with a target). Read as a browser reads
 * an address of the page (its query and fragment dropped, its %-escapes read once, a backslash a "/"), then held to what
 * no file system may read as another path: no NUL or control character, no drive (C:), no UNC (\\server), no ":" in a
 * part (an NTFS stream, a drive again), no part ending in a dot or a space (Windows drops them: "x.png." is x.png), no
 * device's name (CON, NUL, COM1, CONIN$, nul.png: Windows opens the device whatever folder it is written in); no
 * address from the site's root (/x: none of the folder's), and a file (not ".." or the folder itself) at its end. A hidden
 * part is no refusal here: what a purpose takes of one is partsRefusal's, held to the real path too by the resolver (a
 * name's letters alone prove nothing: GIT~1 is .git on a disk that keeps short names).
 */
export function relativeTarget(value) {
  const refused = (reason) => ({ target: null, reason });
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return refused("shape");
  if (/^[a-z]:/i.test(text)) return refused("encoding"); // a drive, before it reads as a scheme of one letter
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return refused("scheme");
  if (/^[\\/]{2}/.test(text)) return refused(text.startsWith("//") ? "scheme" : "encoding"); // a network address; a UNC path
  const bare = text.replace(/[?#].*$/s, "");
  if (!bare) return refused("shape"); // a fragment or a query alone: the page itself
  let read = bare;
  try {
    read = decodeURIComponent(bare);
  } catch {
    // a stray "%": the name as it is (a browser asks for it so too)
  }
  if (/[\u0000-\u001f\u007f]/.test(read)) return refused("encoding");
  read = read.replace(/\\/g, "/");
  if (/^\/\//.test(read) || /^[a-z]:/i.test(read)) return refused("encoding"); // %2F%2F, C%3A: what the escapes hid
  if (read.startsWith("/")) return refused("shape");
  const parts = [];
  for (const part of read.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0 || parts.at(-1) === "..") parts.push("..");
      else parts.pop();
      continue;
    }
    if (part.includes(":") || /[. ]$/.test(part) || DEVICE.test(part)) return refused("encoding");
    parts.push(part);
  }
  if (parts.length === 0 || parts.at(-1) === "..") return refused("shape");
  return { target: parts.join("/"), reason: null };
}

// ---------- hidden parts and secrets ----------

// The names of a path's part no reference may name, whatever it is for, by its name or by its real path's (any case):
// what holds secrets or a program's state (a repository's, keys, credentials, environment files, Gallery's own .gallery).
const SECRET = /^(?:.git|.svn|.hg|.env.*|.ssh|.gnupg|.aws|.azure|.kube|.docker|.gallery|.netrc|.npmrc|.pypirc|.git-credentials)$/i;
// The purposes that take no hidden part at all (a file handed out for saving, an embed's page, a link): a picture, an
// icon and a reference whose use a route settles after (any) take one (an Obsidian vault's .attachments, a repository's
// .github/readme/hero.png), all but the secrets.
const STRICT = new Set(["file", "embed", "link"]);

/** Whether file `name` (a path, a real one too) is of a type `purpose` takes, by its extension (a picture, an icon's, an embed's page or PDF; any file else). */
export const purposeTakes = (purpose, name) => (TAKES[purpose] ?? TAKES.any)(String(name ?? ""));

/** Whether a path's part names a secret (SECRET: .git, .env…, .ssh, .gnupg, .aws, .gallery…), any case. */
export const secretPart = (part) => SECRET.test(String(part));
/** Whether a path's part is hidden (its name starts with a dot; "." and ".." are no names). */
export const hiddenPart = (part) => String(part).startsWith(".") && part !== "." && part !== "..";

/**
 * Why the parts of a path (its names from the root or the document's folder, ".." left out) may not be read for
 * `purpose`, or null: a secret's name for any ("shape"), a hidden part for a file, an embed and a link ("shape"). What the
 * resolver holds a reference's text to, and its real path again (src/core/resources.mjs).
 */
export function partsRefusal(parts, purpose = "any") {
  const names = parts.filter((part) => part && part !== "..");
  if (names.some(secretPart)) return "shape";
  if (STRICT.has(purpose) && names.some(hiddenPart)) return "shape";
  return null;
}

// What a check says of each reason the relative rule refuses a reference for (after the value and a colon).
const RELATIVE_WORDS = {
  scheme: "it is no file of the document's folder: write the file's path from the document's folder (figures/x.png, ../figures/x.png)",
  shape: "it names no file a document may read by a path from its folder (an address from the site's root, a folder, a secret's folder or file such as .git or .env, Gallery's own data, a hidden file for a file to save, an embed or a link), by its name or by its real path: write the path of a file of the folder from the document's folder (figures/x.png, ../figures/x.png)",
  encoding: "it holds what a file system reads as another path (a backslash leading two, a drive such as C:, a NUL, a \":\", a name ending in a dot or a space): write the file's path from the document's folder, \"/\" between its parts",
  outside: "it leaves the folder the document is in: a document names files of its folder alone",
  escape: "its real path leaves the folder the document is in (a symbolic link or a junction leads out of it)",
};
const TYPE_WORDS = {
  picture: "it is no picture format a page shows (png, jpg, gif, webp, avif, svg or ico): convert it to one",
  icon: "an icon's picture is a png, jpg, gif, webp, avif or svg: convert it to one",
  embed: "an embed shows an HTML or PDF file: show a picture with <img>, a file to save with a link",
};

const relativeRule = Object.freeze({
  name: "relative",
  file: (value, purpose = "any") => relativeRule.refusal(value, purpose) === null,
  refusal(value, purpose = "any") {
    const { target, reason } = relativeTarget(value);
    if (reason) return reason;
    return partsRefusal(target.split("/"), purpose) ?? ((TAKES[purpose] ?? TAKES.any)(target) ? null : "type");
  },
  target: (value) => relativeTarget(value).target,
  mention: (href, target = null) => mentionTakes("relative", href, target),
  candidate: (value) => relativeTarget(value).reason === null,
  reference: (value) => relativeTarget(value).target,
  problem(value, purpose = "any") {
    const reason = relativeRule.refusal(value, purpose);
    return reason ? (reason === "type" ? TYPE_WORDS[purpose] ?? null : RELATIVE_WORDS[reason]) : null;
  },
});

// ---------- page blocks ----------

const WEB_PAGE = /^https?:\/\/[^\s"<>]+$/i;
const SELF = /^#[^\s"<>]+$/;
const NATIVE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// A document on another drive, which no path from the folder reaches (src/core/documents/references.mjs referenceHref).
const OTHER_DRIVE = /^file:\/\/\/[A-Za-z]:\/[^"<>\u0000-\u001f]+$/i;

/**
 * Whether a page block (<a class="doc-link-mention">, docs/folders.md "References between documents") of a document of
 * rule `name` may hold address `href` and `target` (its data-doc-target, null for none). The old layout's (assets),
 * exactly as before 3e: a web page's address, ../<slug>/doc.html[#<block>] or #<block>, no target. A folder's (relative):
 * a web page's address (no target), #<block>, or a document of a folder (DOCUMENT_EXTENSIONS) by a path from the
 * document's folder (../工作/计划.html, as an Agent writes it: the rule's reading of a path, any number of ".." in
 * front, the root no limit here, as the document may be another folder's) or, on another drive, by a file: address;
 * its target, where written, a Native ID. A backslash anywhere refused, written or %-escaped (3e's review: "/" between
 * a path's parts, as Gallery writes it, so that the same file reads the same on every system; the lock says so).
 */
export function mentionTakes(name, href, target = null) {
  const text = typeof href === "string" ? href : "";
  if (WEB_PAGE.test(text)) return target === null;
  if (name !== "relative") return target === null && isFileLink(text);
  if (target !== null && !NATIVE_ID.test(String(target))) return false;
  if (text.includes(String.fromCharCode(92)) || /%5c/i.test(text)) return false;
  if (SELF.test(text)) return true;
  if (/^file:/i.test(text)) return OTHER_DRIVE.test(text) && documentTarget(text.replace(/[?#].*$/s, ""));
  const file = relativeTarget(text).target;
  return file !== null && documentTarget(file);
}

/** The rules by name. */
export const RESOURCE_RULES = Object.freeze({ assets: assetsRule, relative: relativeRule });

/** The rule of name `name` ("assets" or "relative"), the old layout's for none or another (what a page told none goes by). */
export const rulesOf = (name) => RESOURCE_RULES[name] ?? assetsRule;

/** What a refusal of the relative rule, or of the root and the real path a resolver adds, says (a check's words). */
export const relativeWords = (reason, purpose = "any") => (reason === "type" ? TYPE_WORDS[purpose] ?? null : RELATIVE_WORDS[reason] ?? null);

/** A target (a path from the document's folder) written back as a reference: what a resolver's reading of it gives again (its %, ? and # escaped). */
export const referenceOf = (target) => String(target).replace(/%/g, "%25").replace(/\?/g, "%3F").replace(/#/g, "%23");

/** Whether a target names a document of a folder by its extension (a link to it is to a page). */
export const documentTarget = (target) => DOCUMENT_EXTENSIONS.includes(extensionOf(String(target ?? "")));

/** Whether a target names a page of a folder one reads by moving to it (a Gallery or a plain HTML page, Markdown), not a data file a page draws from (CSV, JSONL: a move takes those along). */
export const pageTarget = (target) => ["html", "htm", "md", "markdown"].includes(extensionOf(String(target ?? "")));
