import { createHash } from "node:crypto";
import path from "node:path";
import { makePlace } from "./documents/place.mjs";
import { PURPOSE, resolveResource } from "./resources.mjs";
import { purposeTakes } from "../shared/resource-rules.mjs";
import { mediaTypeOf } from "../shared/media.mjs";
import { FORMATS, PREVIEWS, looksLike, previewLimit, rowNamed, typeOf } from "../shared/format-rows.mjs";
import { EMBED_BUILT } from "../shared/host-capabilities.mjs";
import { JPEG_MOST, imageSize } from "../shared/image-size.mjs";
import { strictText } from "../shared/text-units.mjs";

// A snapshot (docs/embed.md): a document as a host handed it to Gallery at one version, kept as
// it came and never read from a disk again. Where a local folder's document is a live file (its text the file's now, its
// pictures the folder's), a snapshot is sealed: its text and every file it names are objects kept by their content
// (SHA-256), listed by a manifest, so that a quote of it can always be read again at the version the reader saw, and a
// picture of it is that version's whatever the disk holds now under the same name.
//
// This module is the contract, pure (no disk: tests/unit/boundaries.mjs holds the core to that): what a host's bundle must
// be to be taken, the manifest it is kept as, and where a reference of the snapshot's document leads in it. The objects and
// manifests are kept by ../server/snapshot-store.mjs; the page read only by ../server/snapshot-page.mjs.
//
// A bundle, as a host hands it in (all of it at once: Gallery fetches nothing of a host's):
//   { artifact: { id, sha256 }   the host's reference of the version: its id an opaque string (1 to SNAPSHOT_LIMITS.artifact
//                                code points, no control character: what the second protocol's doc.version carries), sha256
//                                what the host says the source's bytes hash to (lowercase hex). Gallery hashes them itself and
//                                refuses a bundle whose hash is another ("digest"): what is shown is what the host says it is,
//                                or nothing.
//     path                       the document's path in the host's tree ("docs/report.md"): its name, and the folder its
//                                relative references are read from
//     format                     a row's id of the format rows (src/shared/format-rows.mjs) a snapshot takes (SNAPSHOT_FORMATS,
//                                "markdown" when none is given): Markdown, a plain text, JSON, YAML, LaTeX, a code file, a CSV
//                                or TSV, a JSONL, a Gallery document's or a plain page's HTML, a picture; its path named as one
//                                of that row's (its extensions, its whole names), else "unsupported"
//     source                     its bytes: a text's UTF-8, a picture's those of a picture of its kind (looksLike), within its
//                                row's pixels (previewLimit); anything else "unsupported" (past the pixels "too-large")
//     resources                  [{ path, sha256, bytes }]: the files it may name (its pictures), each hashed again
//     dialect? }                 { wikilinks, breaks }: how its Markdown reads (none: GitHub's), as a folder's settings say it
// Or, a bundle too large to hand in at once, an upload's plan (checkSnapshotPlan; ../server/host-upload.mjs): the same fields,
// the source's `size` in place of its bytes and each resource's `size` in place of its `bytes`, the objects then handed in one by
// one, each by its hash, and the snapshot it makes the same as the bundle's of those bytes.
// A path (the document's, each resource's) is the host's portable relative path: "/" between non-empty parts, no "." or ".."
// part, no \ : * ? " < > | or control character, no part a Windows device's name (con, nul.txt, com1…) or ending in a dot or
// a space, at most 1024 characters; two paths of the bundle that differ in case alone are refused ("conflict").
//
// The manifest: { v, id, artifact, format, path, dialect, source: { sha256, size }, resources: { [path]: { sha256, size } } }.
// `id` is the SHA-256 of all of it but `id` (written in one order): the same bundle is the same snapshot, whoever hands it in.
// So a manifest says what the snapshot is and nothing of who holds it: which hosts do, and what each has withdrawn of it, is
// each host's own claim (../server/snapshot-store.mjs), since two hosts that handed in the same bundle hold the one manifest.
// What the functions below read is a manifest as one host holds it (claimedManifest): `revoked`, the paths that host withdrew,
// beside the rest. A revoked file is never served, and a reference to it is said "revoked", never answered by another file of
// the same name (another version's, the disk's). A manifest without the list has nothing withdrawn.

/**
 * What a snapshot may hold at most: its source's bytes, one resource's, how many resources, all of its bytes, an artifact id's
 * code points (the second protocol's version, ../shared/embed-wire.mjs: a page says what the store took, never a ready dropped).
 */
export const SNAPSHOT_LIMITS = Object.freeze({ source: 20_000_000, resource: 32 * 1024 * 1024, resources: 1000, total: 256 * 1024 * 1024, artifact: 256 });
/** The bytes one host's snapshots may hold at most (../server/snapshot-store.mjs: past it that host's used longest ago go, never another's). */
export const SNAPSHOT_QUOTA = 1024 * 1024 * 1024;
// A row of the format rows by its id (FORMATS' or PREVIEWS').
const rowOf = (id) => FORMATS.find((row) => row.id === id) ?? PREVIEWS.find((row) => row.id === id) ?? null;
/**
 * The formats a snapshot may be of, made of the format rows and the embed's table of what a panel does (src/shared/host-capabilities.mjs
 * EMBED_BUILT: the rows a snapshot's panel shows, whose view is no "not-in-embed": every text, a picture; never a PDF, a sound, a
 * video, a workbook, an old Gallery document): by the row's id, { id, label, binary (a picture: its source bytes, never text),
 * test(name) (whether a document's path is named as one of the row's: its extensions, its whole names) }.
 */
export const SNAPSHOT_FORMATS = Object.freeze(Object.fromEntries(EMBED_BUILT.snapshot.map((id) => {
  const row = rowOf(id);
  return [id, Object.freeze({ id, label: row.label, binary: Boolean(row.binary), test: (name) => rowNamed(row, String(name ?? "")) })];
})));
/** Whether a snapshot of format `format` is a text (its source read as UTF-8), not a picture. */
export const snapshotTakesText = (format) => Object.hasOwn(SNAPSHOT_FORMATS, format) && !SNAPSHOT_FORMATS[format].binary;
// The bytes a snapshot's source may hold at most: a text's SNAPSHOT_LIMITS.source, a picture's what a picture of a snapshot may be.
const sourceMost = (format) => (SNAPSHOT_FORMATS[format]?.binary ? SNAPSHOT_LIMITS.resource : SNAPSHOT_LIMITS.source);

/**
 * Why the source of a snapshot of picture format `format` named `name` is not taken, its first bytes `head` (a Uint8Array: the
 * whole, or its first JPEG_MOST) of `size` bytes in all: { reason: "unsupported" (no picture of its kind: its row's looksLike),
 * "too-large" (its pixels, an SVG's bytes, past its row's: previewLimit, the pixels its head says), detail } or null.
 */
export function snapshotPictureProblem(format, name, head, size) {
  const row = rowOf(format);
  if (!row || !SNAPSHOT_FORMATS[format]?.binary) return null;
  const bytes = head instanceof Uint8Array ? head : new Uint8Array(head ?? []);
  if (!looksLike(row, bytes.subarray(0, 4096), name)) return { reason: "unsupported", detail: `the source is no ${row.label.toLowerCase()} of its name` };
  const found = imageSize(bytes.subarray(0, JPEG_MOST));
  const limit = previewLimit(row, { name, size, width: found?.width ?? 0, height: found?.height ?? 0 });
  return limit ? { reason: "too-large", detail: `the source's ${limit}` } : null;
}
/** Why a bundle is refused, or a reference of a snapshot answered nothing. */
export const SNAPSHOT_REASONS = Object.freeze({
  shape: "not a bundle of the shape above (a field missing or of another type, a path the portable rule refuses)",
  conflict: "two of its paths are one (the same, or the same in another case)",
  digest: "a hash the host gave is not the hash of the bytes it gave",
  "too-large": "past SNAPSHOT_LIMITS (or the quota)",
  unsupported: "a format no snapshot takes (SNAPSHOT_FORMATS), a path not named as one of its, a text's source not UTF-8, a picture's not one of its kind",
  missing: "no such file in the snapshot (or no such snapshot)",
  revoked: "the host withdrew it",
  evicted: "the store let it go to stay under the host's quota: the host hands it in again",
});

const SHA256 = /^[0-9a-f]{64}$/;
/** Whether `value` is a SHA-256 as hex (lowercase). */
export const isSha256 = (value) => typeof value === "string" && SHA256.test(value);
/** The SHA-256 of `bytes` (a Uint8Array or a string, as UTF-8), lowercase hex. */
export const sha256Of = (bytes) => createHash("sha256").update(bytes).digest("hex");

// The host's portable relative path: segments of no \ / : * ? " < > | and no control character (C0 or DEL, as the second
// protocol's paths), joined by "/".
const PORTABLE = /^[^/\\:*?"<>|\u0000-\u001f\u007f]+(?:\/[^/\\:*?"<>|\u0000-\u001f\u007f]+)*$/;
const DEVICE = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?$/i;

/** Why `value` is not a path of a snapshot (above), or null: "shape" for any reason. */
export function snapshotPathProblem(value) {
  if (typeof value !== "string" || !value || value.length > 1024 || !PORTABLE.test(value)) return "shape";
  for (const part of value.split("/")) if (part === "." || part === ".." || DEVICE.test(part) || /[. ]$/.test(part)) return "shape";
  return null;
}

const bytesOf = (value) => (value instanceof Uint8Array ? value : typeof value === "string" ? new TextEncoder().encode(value) : null);
const refused = (reason, detail = "") => Object.freeze({ ok: false, reason, detail });
const plainDialect = (dialect) => ({ wikilinks: Boolean(dialect?.wikilinks), breaks: Boolean(dialect?.breaks) });

// The manifest's fields that name the snapshot, in one order (its id their hash).
const named = (manifest) => ({
  v: 1, artifact: { id: manifest.artifact.id, sha256: manifest.artifact.sha256 }, format: manifest.format, path: manifest.path,
  dialect: plainDialect(manifest.dialect), source: { sha256: manifest.source.sha256, size: manifest.source.size },
  resources: Object.fromEntries(Object.keys(manifest.resources).sort().map((key) => [key, { sha256: manifest.resources[key].sha256, size: manifest.resources[key].size }])),
});
/** The id of a manifest: the SHA-256 of the fields that name it (all but `id`), written in one order. */
export const manifestId = (manifest) => sha256Of(JSON.stringify(named(manifest)));

// A size a plan gives in a resource's bytes' place: a whole number of bytes, or null.
const sizeOf = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);

// The one walk of a bundle's checks, whichever way it comes: with its bytes (`sized` false: checkSnapshot), or as an upload's plan,
// each `bytes` a `size` in its place and the source's `size` beside its path (`sized`: checkSnapshotPlan), whose bytes' hashes and
// the source's UTF-8 are checked as they come in and as the upload is committed (../server/snapshot-store.mjs). One walk, so that
// the two take the same bundles and refuse the rest in the same order for the same reasons.
function checked(bundle, sized) {
  if (!bundle || typeof bundle !== "object") return refused("shape", "no bundle");
  const { artifact, path: docPath, format = "markdown", resources = [], dialect = null } = bundle;
  if (!artifact || typeof artifact.id !== "string" || !artifact.id || [...artifact.id].length > SNAPSHOT_LIMITS.artifact || /[\u0000-\u001f\u007f]/.test(artifact.id)) return refused("shape", "artifact.id");
  if (!isSha256(artifact.sha256)) return refused("shape", "artifact.sha256");
  if (typeof format !== "string" || !Object.hasOwn(SNAPSHOT_FORMATS, format)) return refused("unsupported", `format ${String(format).slice(0, 40)}`);
  if (snapshotPathProblem(docPath)) return refused("shape", "path");
  if (!SNAPSHOT_FORMATS[format].test(docPath)) return refused("unsupported", `a document of ${SNAPSHOT_FORMATS[format].label}'s path is named as one of its (its extensions, its names)`);
  if (dialect !== null && (typeof dialect !== "object" || Array.isArray(dialect))) return refused("shape", "dialect");
  const source = sized ? sizeOf(bundle.size) : bytesOf(bundle.source);
  if (source === null) return refused("shape", sized ? "size" : "source");
  const sourceSize = sized ? source : source.length;
  if (sourceSize > sourceMost(format)) return refused("too-large", "source");
  if (!sized) {
    if (sha256Of(source) !== artifact.sha256) return refused("digest", "source");
    if (SNAPSHOT_FORMATS[format].binary) {
      const wrong = snapshotPictureProblem(format, docPath, source, sourceSize);
      if (wrong) return refused(wrong.reason, wrong.detail);
    } else {
      try {
        strictText(source);
      } catch {
        return refused("unsupported", "the source is not UTF-8");
      }
    }
  }
  if (!Array.isArray(resources)) return refused("shape", "resources");
  if (resources.length > SNAPSHOT_LIMITS.resources) return refused("too-large", "resources");
  const seen = new Set([docPath.toLowerCase()]);
  const objects = new Map([[artifact.sha256, source]]);
  const sizes = new Map([[artifact.sha256, sourceSize]]);
  const table = {};
  let total = sourceSize;
  for (const [index, each] of resources.entries()) {
    const at = `resources[${index}]`;
    if (!each || typeof each !== "object") return refused("shape", at);
    if (snapshotPathProblem(each.path)) return refused("shape", `${at}.path`);
    if (seen.has(each.path.toLowerCase())) return refused("conflict", `${at}.path`);
    seen.add(each.path.toLowerCase());
    if (!isSha256(each.sha256)) return refused("shape", `${at}.sha256`);
    const bytes = sized ? sizeOf(each.size) : bytesOf(each.bytes);
    if (bytes === null) return refused("shape", `${at}.${sized ? "size" : "bytes"}`);
    const size = sized ? bytes : bytes.length;
    if (size > SNAPSHOT_LIMITS.resource) return refused("too-large", at);
    if (!sized && sha256Of(bytes) !== each.sha256) return refused("digest", at);
    // (A plan's two sizes of one hash: one of them is not that content's.)
    if (sized && sizes.has(each.sha256) && sizes.get(each.sha256) !== size) return refused("digest", `${at}.size`);
    table[each.path] = { sha256: each.sha256, size };
    if (!objects.has(each.sha256)) {
      objects.set(each.sha256, bytes);
      sizes.set(each.sha256, size);
      total += size;
    }
  }
  if (total > SNAPSHOT_LIMITS.total) return refused("too-large", "all of it");
  const manifest = { artifact: { id: artifact.id, sha256: artifact.sha256 }, format, path: docPath, dialect: plainDialect(dialect), source: { sha256: artifact.sha256, size: sourceSize }, resources: table };
  const id = manifestId(manifest);
  const listed = [...objects.keys()].map((sha256) => (sized ? { sha256, size: sizes.get(sha256) } : { sha256, bytes: objects.get(sha256) }));
  return Object.freeze({ ok: true, manifest: Object.freeze({ ...named(manifest), id }), objects: listed, size: total });
}

/**
 * A host's bundle (above) checked: { ok: true, manifest, objects: [{ sha256, bytes }] (its source's and its resources', each
 * once), size (their bytes) } or { ok: false, reason (SNAPSHOT_REASONS), detail }. Every hash is Gallery's own.
 */
export const checkSnapshot = (bundle) => checked(bundle, false);

/**
 * An upload's plan (src/server/host-upload.mjs: a bundle that comes in its objects one at a time) checked as checkSnapshot checks
 * a bundle: the bundle's fields, its source's bytes a `size` in their place, each resource's `bytes` a `size` ({ path, sha256,
 * size }) → { ok: true, manifest (the snapshot it is to be, its id the same as the bundle's of those bytes), objects: [{ sha256,
 * size }] (each once), size } or { ok: false, reason, detail }: the same refusals, but for what the bytes alone can say (their
 * hashes, the source's UTF-8: the store's as they come in), and a plan that gives one hash two sizes ("digest").
 */
export const checkSnapshotPlan = (plan) => checked(plan, true);

/**
 * A manifest as it was kept (`value`, parsed JSON), checked again: the manifest, or null for one of another shape or whose
 * id is not its own (a file of the store's changed by hand is no snapshot).
 */
export function readManifest(value) {
  if (!value || typeof value !== "object" || value.v !== 1 || !isSha256(value.id)) return null;
  const { artifact, source, resources } = value;
  if (!artifact || typeof artifact.id !== "string" || !isSha256(artifact.sha256) || !Object.hasOwn(SNAPSHOT_FORMATS, value.format) || snapshotPathProblem(value.path)) return null;
  if (!source || !isSha256(source.sha256) || !Number.isSafeInteger(source.size) || !resources || typeof resources !== "object" || Array.isArray(resources)) return null;
  for (const [key, entry] of Object.entries(resources)) if (snapshotPathProblem(key) || !entry || !isSha256(entry.sha256) || !Number.isSafeInteger(entry.size)) return null;
  const manifest = { ...named(value), id: value.id };
  return manifestId(manifest) === value.id ? Object.freeze(manifest) : null;
}

/**
 * Manifest `manifest` as the host that withdrew paths `revoked` of it holds it: its `revoked` those of them it lists, each
 * once. What a host's panel is made from, and what the functions below read.
 */
export const claimedManifest = (manifest, revoked = []) => Object.freeze({ ...manifest, revoked: Object.freeze([...new Set(revoked)].filter((key) => Object.hasOwn(manifest.resources, key)).sort()) });
// The paths withdrawn of a manifest as a host holds it: none for one as it was kept.
const withdrawn = (manifest) => manifest.revoked ?? [];

// ---------- where a reference of a snapshot's document leads ----------

// The folder a snapshot's paths are read in: one of no disk (nothing ever reads it: the files below answer for it), the
// snapshot's id under it, so that the ResourceResolver's rules (src/core/resources.mjs: a path from the document's folder that
// stays in the root, read as a browser reads an address, of a type its purpose takes) hold a snapshot's references as they
// hold a local folder's.
const VIRTUAL = path.resolve(path.sep, "gallery-snapshots");
/** The root a snapshot's paths are read under (a path of no disk). */
export const snapshotRoot = (manifest) => path.join(VIRTUAL, manifest.id);
const absolute = (manifest, relative) => path.join(snapshotRoot(manifest), ...relative.split("/"));
// The path in the snapshot of absolute path `file` (under its root): "" for the root itself, null for one outside it.
const relativeOf = (manifest, file) => {
  const relative = path.relative(snapshotRoot(manifest), file);
  if (relative === "") return "";
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
  return relative.split(path.sep).join("/");
};
// The paths of the snapshot a reference may lead to: its live resources (none revoked) and its document.
const livePaths = (manifest) => {
  const revoked = new Set(withdrawn(manifest));
  return [manifest.path, ...Object.keys(manifest.resources).filter((key) => !revoked.has(key))];
};

/**
 * The disk of snapshot `manifest` as the ResourceResolver reads one (shared/disk-files.mjs's shape: { realpath(file),
 * excluded() }): a file's path when the manifest lists it and it is not revoked (its folders and the root too), null for any
 * other: no path outside the manifest is ever there, and no disk is read.
 */
export function snapshotFiles(manifest) {
  const files = new Set();
  const folders = new Set([""]);
  for (const relative of livePaths(manifest)) {
    files.add(relative);
    const parts = relative.split("/");
    for (let at = 1; at < parts.length; at++) folders.add(parts.slice(0, at).join("/"));
  }
  const realpath = (file) => {
    const relative = typeof file === "string" ? relativeOf(manifest, path.resolve(file)) : null;
    return relative !== null && (files.has(relative) || folders.has(relative)) ? path.resolve(file) : null;
  };
  return Object.freeze({ realpath, excluded: () => [] });
}

/** The place of snapshot `manifest`'s document (src/core/documents/place.mjs): in its root of no disk, its folder its path's. */
export function snapshotPlace(manifest) {
  const sourcePath = absolute(manifest, manifest.path);
  return makePlace({ fileId: `snapshot-${manifest.id.slice(0, 16)}`, folderId: null, sourcePath, baseDir: path.dirname(sourcePath), resourceRoot: snapshotRoot(manifest), locationRevision: manifest.id.slice(0, 12), relativePath: manifest.path });
}

/**
 * Where reference `ref` of snapshot `manifest`'s document leads (as written in it: "./chart.png", "../img/a.png", "/img/a.png"
 * from the root), for `purpose` (src/core/resources.mjs PURPOSES; a picture by default): { ok: true, path (its path in the
 * snapshot), sha256, size, type } or { ok: false, reason: "revoked" | "missing" | a refusal of the resolver's (REFUSALS of
 * src/core/resources.mjs) }. With `wiki` (an embed of Obsidian's, ![[chart.png]]: the dialect's wikilinks) it is looked for
 * from the root too, then by its name alone where the snapshot holds one file of that name. Only ever the manifest: a file
 * it does not list is "missing", one it withdrew "revoked", never another of the same name.
 */
export function snapshotResource(manifest, ref, { purpose = PURPOSE.picture, wiki = false } = {}) {
  if (typeof ref !== "string" || !ref.trim()) return { ok: false, reason: "missing" };
  const place = snapshotPlace(manifest);
  const files = snapshotFiles(manifest);
  const revoked = new Set(withdrawn(manifest));
  const answer = (relative) => {
    if (revoked.has(relative)) return { ok: false, reason: "revoked", path: relative };
    const entry = manifest.resources[relative];
    if (!entry) return null;
    if (!purposeTakes(purpose, relative)) return { ok: false, reason: "type", path: relative };
    return { ok: true, path: relative, sha256: entry.sha256, size: entry.size, type: mediaTypeOf(relative) };
  };
  const depth = manifest.path.split("/").length - 1;
  const fromRoot = (rest) => [...Array(depth).fill(".."), rest].join("/");
  const bare = ref.replace(/^[\\/]+/, "");
  const candidates = [ref.startsWith("/") ? fromRoot(bare) : ref];
  if (wiki) candidates.push(fromRoot(bare));
  let refusal = null;
  for (const candidate of candidates) {
    const resolved = resolveResource(place, candidate, purpose, files);
    if (!resolved.allowed) {
      refusal ??= resolved.reason;
      continue;
    }
    const relative = relativeOf(manifest, resolved.path);
    const found = relative ? answer(relative) : null;
    if (found) return found;
  }
  // An embed by its name alone: the one file of the snapshot of that name (any case, as Obsidian finds it), never a guess
  // among several.
  if (wiki) {
    let written = ref.split(/[?#]/)[0];
    try {
      written = decodeURIComponent(written);
    } catch {}
    const parts = written.split(/[\\/]/).filter(Boolean);
    if (parts.length === 1) {
      const name = parts[0].toLowerCase();
      const same = [...Object.keys(manifest.resources)].filter((key) => key.split("/").at(-1).toLowerCase() === name);
      if (same.length === 1) return answer(same[0]);
    }
  }
  return { ok: false, reason: refusal ?? "missing" };
}

/**
 * The live object of path `relative` of snapshot `manifest` for `purpose` (what a route serves by a path the snapshot's page
 * names: never a reference read again): { ok: true, path, sha256, size, type } or { ok: false, reason: "revoked" | "missing" |
 * "type" }. Exactly the manifest's path, any case other is another; a picture's snapshot's own path its source (the picture).
 */
export function snapshotObject(manifest, relative, { purpose = PURPOSE.picture } = {}) {
  if (snapshotPathProblem(relative)) return { ok: false, reason: "missing" };
  // A picture's snapshot: its document is the picture its page shows, at its own path (of its row's type: a .bmp too, which no
  // reference of a page's takes); a text's document is never a file served.
  if (relative === manifest.path && SNAPSHOT_FORMATS[manifest.format]?.binary) return { ok: true, path: relative, sha256: manifest.source.sha256, size: manifest.source.size, type: typeOf(rowOf(manifest.format), relative) };
  if (withdrawn(manifest).includes(relative)) return { ok: false, reason: "revoked", path: relative };
  const entry = Object.hasOwn(manifest.resources, relative) ? manifest.resources[relative] : null;
  if (!entry) return { ok: false, reason: "missing" };
  if (!purposeTakes(purpose, relative)) return { ok: false, reason: "type", path: relative };
  return { ok: true, path: relative, sha256: entry.sha256, size: entry.size, type: mediaTypeOf(relative) };
}

/** The objects snapshot `manifest` still holds (its source's, its live resources'): a Set of their SHA-256s. */
export const liveObjects = (manifest) => {
  const revoked = new Set(withdrawn(manifest));
  return new Set([manifest.source.sha256, ...Object.entries(manifest.resources).filter(([key]) => !revoked.has(key)).map(([, entry]) => entry.sha256)]);
};
