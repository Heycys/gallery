import { statSync } from "node:fs";
import path from "node:path";
import { parse as parseHtml } from "parse5";
import { identityParts } from "../core/documents/identity.mjs";
import { headSplices, lookValue, verdict, withSplices } from "../formats/gallery-html/index.mjs";
import { referencesWhere } from "../render/asset-references.mjs";
import { ownLookOf } from "../shared/document-look.mjs";
import { newNames } from "../shared/new-names.mjs";
import { WORKSPACE_ID } from "../shared/project-id.mjs";

// An old document's source made a Gallery HTML file (4a, docs/folders.md "Migration"): the plan's and the run's (the same text
// both times: the plan's digest binds the source, the run makes it again and checks it against the plan's hash).
//
// What changes, and nothing else (6.7: written in place, never the whole file printed again):
//   - its head: <meta name="gallery:format" content="1">, <meta name="gallery:id" content="<Native ID>">, the description
//     and the look its doc.json said (gallery:look: every choice it made, a default too: convertDocument), each a meta line
//     after the charset (headSplices); main's data-doc-id made the Native ID (it held the old folder's slug);
//   - each static relative reference (`scan`: what the renderer reads as one, src/render/asset-references.mjs referencesOf: an
//     element's src, href and xlink:href (an SVG's picture too), poster, an <object>'s data, the background of a body or a
//     table's part, each candidate of a srcset, a style's url(); and a string of a <script type="application/json"> (a
//     database's option icon "assets/<file>") naming a file that is there or moves), written for where it leads after the move:
//     its own folder's assets/ are the folder's assets/<name>-…, another old document's doc.html is that document's new file,
//     what stays (materials/, the user's files) is reached from the new place; the parts it ends in that are the same kept as
//     written (folder-relink.mjs's rule);
//   - a page block or a link of 图标视图 to another old document (<a class="doc-link-mention" href="../<slug>/doc.html">)
//     gets that document's Native ID beside its new path (data-doc-target: 3e's form, docs/folders.md "References between
//     documents");
//   - an address of the old server's (http://127.0.0.1:<port>/~ws-<id>/generated/<slug>.html, /generated/<slug>.html) of a
//     document migrated with it: the path to its new file;
//   - a file of the format's names before 2026-10-26 (report-page …: no main.doc-page) read through newNames first, as every
//     tool does at its first write (src/shared/old-names.mjs).
// A source with no <head> or no main.doc-page after that is not migrated (`problem`).
//
// The check of a conversion (`checkConversion`: the plan's, the verify step's, a source converted again in the commit): the
// new text and the old the same byte for byte but at the places the conversion writes (each reference's address, a page
// block's data-doc-target, main's data-doc-id, the head's gallery and description metas); each reference leading, from the
// new file, where the old one led after the move (the renderer's own reading of them, referencesWhere, holds the same); a
// reference whose file was there leading to a file there after the commit.

/** The descriptions the old runtime filled in by itself (新文档, 新报告): never carried into a file (5 of 替用户定的). */
export const FILLER_DESCRIPTIONS = new Set(["新文档", "新报告", "New document", "New report"]);

const OLD_ADDRESS = new RegExp(String.raw`^(?:https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?)?(?:\/~(${WORKSPACE_ID}))?\/generated\/([a-z0-9]+(?:-[a-z0-9]+)*)\.html((?:[?#].*)?)$`, "i");
const ABSOLUTE = /^(?:[a-z][a-z0-9+.-]*:|\/|#|\?)/i;
// The elements whose background attribute browsers still draw (asset-references.mjs BACKGROUNDS).
const BACKGROUNDS = new Set(["body", "table", "thead", "tbody", "tfoot", "tr", "td", "th"]);
// The head's metas the conversion writes.
const WRITTEN_METAS = new Set(["gallery:format", "gallery:id", "gallery:look", "description"]);

const decodeEntities = (value) => value.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi, (_, dec, hex, name) => (dec ? String.fromCodePoint(Number(dec)) : hex ? String.fromCodePoint(parseInt(hex, 16)) : { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[name.toLowerCase()]));
const escapePart = (part) => part.replace(/%/g, "%25").replace(/\?/g, "%3F").replace(/#/g, "%23");
const classesOf = (node) => (node.attrs?.find((attr) => attr.name === "class")?.value ?? "").split(/\s+/).filter(Boolean);
const decodeUri = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

// An attribute's value as written in `text` at its location: { raw, start } (between its quotes), or null.
function valueAt(text, at) {
  const source = text.slice(at.startOffset, at.endOffset);
  const equals = source.indexOf("=");
  if (equals < 0) return null;
  let from = equals + 1;
  while (/\s/.test(source[from] ?? "")) from++;
  const quote = source[from] === '"' || source[from] === "'" ? source[from] : "";
  const start = from + (quote ? 1 : 0);
  const end = quote ? source.lastIndexOf(quote) : source.length;
  return { raw: source.slice(start, end), start: at.startOffset + start };
}

function* elementsOf(node) {
  for (const child of node.childNodes ?? []) {
    if (child.tagName) yield child;
    yield* elementsOf(child.tagName === "template" ? child.content : child);
  }
}

// `text` with `edits` ([{ start, end, text }], apart) made.
function edited(text, edits) {
  if (!edits.length) return text;
  let out = "";
  let at = 0;
  for (const edit of [...edits].sort((a, b) => a.start - b.start || a.end - b.end)) {
    out += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return out + text.slice(at);
}

// The path from folder `dir` (posix, "" the root) to `target` (posix), "/" between its parts.
export function relativeFrom(dir, target) {
  const a = dir ? dir.split("/") : [];
  const b = target.split("/");
  let same = 0;
  while (same < a.length && same < b.length - 1 && a[same] === b[same]) same++;
  return [...a.slice(same).map(() => ".."), ...b.slice(same)].join("/");
}

// `relative` read from folder `dir` (posix): a path of the folder, or null where it leaves it.
function joinPlain(dir, relative) {
  const parts = dir ? dir.split("/") : [];
  for (const part of relative.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
}

const URL_IN_CSS = /url\(\s*(["']?)([^"')]*)\1\s*\)/gi;
const SRCSET = /(^|,)(\s*)([^\s,]+)/g;
const JSON_STRING = /"((?:[^"\\\n]|\\.)*)"/g;

/**
 * The places of `text` a conversion may write (and the check compares): { refs: [{ start, end (the address as written), raw,
 * kind: "attr" | "css" | "json", tag, mention (the element's start tag end and whether it holds a data-doc-target already, for
 * an <a class="doc-link-mention"> href) }], targets: [{ start, end }] (a page block's data-doc-target, its blank before it) },
 * in the text's order.
 */
export function scan(text) {
  const refs = [];
  const targets = [];
  const tree = parseHtml(text, { sourceCodeLocationInfo: true });
  const addCss = (raw, start) => {
    for (const match of raw.matchAll(URL_IN_CSS)) {
      const inner = match[2];
      const at = start + match.index + match[0].indexOf(inner, 4);
      if (inner.trim()) refs.push({ start: at, end: at + inner.length, raw: inner, kind: "css", tag: null });
    }
  };
  for (const node of elementsOf(tree)) {
    const location = node.sourceCodeLocation;
    if (!location) continue;
    const tag = node.tagName;
    const mention = tag === "a" && classesOf(node).includes("doc-link-mention");
    for (const attribute of location.attrs ? node.attrs : []) {
      const key = attribute.prefix ? `${attribute.prefix}:${attribute.name}` : attribute.name;
      const place = location.attrs[key];
      if (!place) continue;
      const name = attribute.name;
      if (name === "data-doc-target" && mention) {
        let from = place.startOffset;
        while (from > 0 && /\s/.test(text[from - 1])) from--;
        targets.push({ start: from, end: place.endOffset });
        continue;
      }
      const whole = name === "src" || name === "href" || name === "poster" || (name === "data" && tag === "object") || (name === "background" && BACKGROUNDS.has(tag));
      if (!whole && name !== "srcset" && name !== "style") continue;
      const value = valueAt(text, place);
      if (!value) continue;
      if (whole) {
        refs.push({ start: value.start, end: value.start + value.raw.length, raw: value.raw, kind: "attr", tag, name, ...(mention && name === "href" ? { mention: { end: place.endOffset, has: node.attrs.some((each) => each.name === "data-doc-target") } } : {}) });
      } else if (name === "srcset") {
        for (const match of value.raw.matchAll(SRCSET)) {
          const at = value.start + match.index + match[1].length + match[2].length;
          refs.push({ start: at, end: at + match[3].length, raw: match[3], kind: "attr", tag, name });
        }
      } else addCss(value.raw, value.start);
    }
    // A <style>'s own text: its url(…); a <script type="application/json">'s strings.
    if (tag === "style" || (tag === "script" && node.attrs.some((attr) => attr.name === "type" && attr.value.trim().toLowerCase() === "application/json"))) {
      for (const child of node.childNodes ?? []) {
        if (child.nodeName !== "#text" || !child.sourceCodeLocation) continue;
        const { startOffset, endOffset } = child.sourceCodeLocation;
        const raw = text.slice(startOffset, endOffset);
        if (tag === "style") addCss(raw, startOffset);
        else for (const match of raw.matchAll(JSON_STRING)) refs.push({ start: startOffset + match.index + 1, end: startOffset + match.index + 1 + match[1].length, raw: match[1], kind: "json", tag });
      }
    }
  }
  refs.sort((a, b) => a.start - b.start);
  return { refs, targets };
}

// A reference's address read: { path (decoded, its query and fragment off), rest (its ? and # part as written), lead,
// relative } or null for none. Of kind "json": the JSON string's text.
function readRef(ref) {
  let raw = ref.raw;
  if (ref.kind === "json") {
    try {
      raw = JSON.parse(`"${raw}"`);
    } catch {
      return null;
    }
  }
  const text = ref.kind === "attr" ? decodeEntities(raw) : raw;
  const trimmed = text.trim();
  if (!trimmed) return { empty: true, text };
  if (ABSOLUTE.test(trimmed)) return { absolute: true, text: trimmed };
  if (/[\t\n\r\f]/.test(trimmed)) return { absolute: true, text: trimmed }; // a string of lines: no path
  const cut = trimmed.search(/[?#]/);
  const bare = cut < 0 ? trimmed : trimmed.slice(0, cut);
  const rest = cut < 0 ? "" : trimmed.slice(cut);
  return { path: bare.split("/").map(decodeUri).join("/"), rest, text: trimmed };
}

// The context of one conversion: the paths full (from the drive's root, posix: what lets a reference leave the root and come
// back), the plan's moves, what is there.
function contextOf(facts) {
  const prefix = facts.base ? `${facts.base}/` : "";
  const own = (full) => (!prefix ? full : full.toLowerCase().startsWith(prefix.toLowerCase()) ? full.slice(prefix.length) : null);
  const dirOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
  const exists = (full) => {
    if (facts.exists) {
      const inside = own(full);
      if (inside !== null) return facts.exists(inside);
    }
    return facts.drive ? Boolean(statSync(path.join(facts.drive, ...full.split("/")), { throwIfNoEntry: false })?.isFile()) : false;
  };
  return {
    prefix,
    fromDir: `${prefix}${dirOf(facts.from)}`.replace(/\/$/, ""),
    toDir: `${prefix}${dirOf(facts.to)}`.replace(/\/$/, ""),
    moved: (full) => {
      const inside = own(full);
      const goes = inside === null ? null : facts.moved?.(inside) ?? null;
      return goes === null || goes === undefined ? null : `${prefix}${goes}`;
    },
    targetOf: (full) => {
      const inside = own(full);
      return inside === null ? null : facts.targetOf?.(inside) ?? null;
    },
    exists,
    own,
  };
}

// Where reference `ref` (of the old text, read from `dir`) leads after the move: { full (a path from the drive's root), rest,
// address (an old server's address it was) } or null where it is no path of the disk (a web address, an anchor, an empty one,
// a JSON string naming no file), which stays as written.
function leadOf(ref, dir, ctx, facts) {
  const read = readRef(ref);
  if (!read || read.empty) return null;
  if (read.absolute) {
    const old = ref.kind === "attr" ? OLD_ADDRESS.exec(read.text) : null;
    if (!old) return null;
    const found = facts.addressOf?.(old[1] ? old[1].toLowerCase() : null, old[2].toLowerCase()) ?? null;
    return found ? { full: `${ctx.prefix}${found}`, rest: old[3] ?? "", address: true } : null;
  }
  const at = joinPlain(dir, read.path);
  if (at === null) return null;
  const goes = ctx.moved(at);
  if (ref.kind === "json" && goes === null && !ctx.exists(at)) return null; // a string naming no file of the disk
  return { full: goes ?? at, from: at, rest: read.rest, moves: goes !== null };
}

// Reference `ref` written anew to lead to `lead` from folder `toDir`: the parts it ends in that are the same kept as written,
// the new ones written plainly (a "%", "?" or "#" in them escaped, and what an attribute's text, a CSS url() or a JSON string
// may not hold as their own escapes); null where it reads the same already.
function rewritten(ref, lead, toDir) {
  const read = readRef(ref);
  const next = relativeFrom(toDir, lead.full).split("/");
  if (!lead.address && read && !read.absolute && joinPlain(toDir, read.path) === lead.full) return null; // still leads there
  const fresh = (part) => {
    const plain = escapePart(part);
    if (ref.kind === "attr") return plain.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    if (ref.kind === "css") return plain.replace(/["'()\s\\]/g, (c) => `\\${c}`);
    return plain;
  };
  if (ref.kind === "json") {
    const kept = [];
    const parts = read.path.split("/");
    for (let i = parts.length - 1, j = next.length - 1; i >= 0 && j >= 0 && parts[i] === next[j]; i--, j--) kept.unshift(parts[i]);
    const plain = [...next.slice(0, next.length - kept.length).map(escapePart), ...kept].join("/");
    return JSON.stringify(`${plain}${read.rest}`).slice(1, -1);
  }
  if (lead.address) return `${next.map(fresh).join("/")}${lead.rest}`;
  // As written: its lead blank, its parts, its query and fragment (never decoded and encoded again).
  const raw = ref.raw;
  const lead0 = /^\s*/.exec(raw)[0];
  const body = raw.slice(lead0.length).replace(/\s+$/, "");
  const cut = body.search(/[?#]/);
  const bare = cut < 0 ? body : body.slice(0, cut);
  const rest = cut < 0 ? "" : body.slice(cut);
  const rawParts = bare.split("/");
  const plainOf = (part) => decodeUri(ref.kind === "attr" ? decodeEntities(part) : part);
  const kept = [];
  for (let i = rawParts.length - 1, j = next.length - 1; i >= 0 && j >= 0 && plainOf(rawParts[i]) === next[j]; i--, j--) kept.unshift(rawParts[i]);
  return `${lead0}${[...next.slice(0, next.length - kept.length).map(fresh), ...kept].join("/")}${rest}`;
}

/**
 * Old document source `text` made a Gallery HTML file. `facts`: { nativeId, description, look (doc.json's), from (its source's
 * path, posix, relative to its root: <slug>/doc.html), to (its new file's: <标题>.html), base (the root's path from its drive's
 * root, posix: baseOf), drive (the drive's root: path.parse(root).root), moved(rootRelative) (where a path of the root goes: the
 * plan's), targetOf(rootRelative) (the Native ID of the document migrated to that path, or null), addressOf(wsId, slug) (the
 * new path, relative to the root, of document `slug` of workspace `wsId` (null: the root's own), or null), exists(rootRelative)
 * (whether a file is there now) }. Returns { text, problem (null, "head": no <head>, "structure": no main.doc-page), renamed
 * (newNames was needed), links: { relinked, targets, addresses, unresolved: [addresses of the old server's left as they were] } }.
 */
export function convertDocument(source, facts) {
  const bom = source.charCodeAt(0) === 0xfeff ? "﻿" : "";
  let text = bom ? source.slice(1) : source;
  const links = { relinked: 0, targets: 0, addresses: 0, unresolved: [] };
  let parts = identityParts(text);
  let renamed = false;
  if (parts.main && !parts.main.classes.includes("doc-page") && /\breport-page\b/.test(text)) {
    text = newNames(text);
    renamed = true;
    parts = identityParts(text);
  }
  if (!parts.head) return { text: source, problem: "head", renamed, links };
  if (!parts.main || !parts.main.classes.includes("doc-page")) return { text: source, problem: "structure", renamed, links };

  const ctx = contextOf(facts);
  const edits = [];
  for (const ref of scan(text).refs) {
    const read = readRef(ref);
    if (ref.kind === "attr" && read?.absolute && OLD_ADDRESS.test(read.text) && !leadOf(ref, ctx.fromDir, ctx, facts)) {
      if (links.unresolved.length < 50) links.unresolved.push(read.text);
      else links.unresolved.length++;
    }
    const lead = leadOf(ref, ctx.fromDir, ctx, facts);
    if (!lead) continue;
    const after = rewritten(ref, lead, ctx.toDir);
    if (after !== null && after !== ref.raw) {
      edits.push({ start: ref.start, end: ref.end, text: after });
      if (lead.address) links.addresses++;
      else links.relinked++;
    }
    // A page block to another document migrated: its Native ID beside its path.
    if (ref.mention && !ref.mention.has) {
      const target = ctx.targetOf(lead.full);
      if (target) {
        edits.push({ start: ref.mention.end, end: ref.mention.end, text: ` data-doc-target="${target}"` });
        links.targets++;
      }
    }
  }
  text = edited(text, edits);

  // The head, last: its offsets are the text's as it is now.
  const description = typeof facts.description === "string" && facts.description.trim() && !FILLER_DESCRIPTIONS.has(facts.description.trim()) ? facts.description.trim() : undefined;
  // The look its doc.json kept (ownLookOf: each choice it made, the default too) written as it stands (lookValue's defaults, as
  // 保存为文档版式 and gallery set write one: 5a-Z, 5a-Z2), so that a default it chose over the look every document shows
  // (appearance.json's, which stays where it is) is still the default after: one of "default" left out, that look showed through.
  const look = lookValue(ownLookOf(facts.look), { defaults: true }) || undefined;
  text = withSplices(text, headSplices(text, { format: true, nativeId: facts.nativeId, description, look, syncMain: true }));
  return { text: `${bom}${text}`, problem: null, renamed, links };
}

/** Whether `text` is a Gallery HTML file this Gallery opens with Native ID `nativeId` (the run's check of a staged file). */
export function isGalleryFile(text, nativeId) {
  if (!verdict(text).gallery) return false;
  const parts = identityParts(text);
  const meta = parts.metas.find((each) => each.name === "gallery:id");
  return Boolean(meta && String(meta.content ?? "").trim().toLowerCase() === String(nativeId).toLowerCase() && parts.main?.id && parts.main.id.trim().toLowerCase() === String(nativeId).toLowerCase());
}

// `text` with the places a conversion writes blanked (each reference's address a mark, a page block's data-doc-target, main's
// data-doc-id, the head's gallery and description metas with the line they are on taken out): what must be the same byte
// for byte before and after.
function skeletonOf(text, scanned = scan(text)) {
  const cuts = [];
  for (const ref of scanned.refs) cuts.push({ start: ref.start, end: ref.end, text: "\u0001" });
  for (const target of scanned.targets) cuts.push({ start: target.start, end: target.end, text: "" });
  const parts = identityParts(text);
  for (const meta of parts.metas) {
    if (!WRITTEN_METAS.has(String(meta.name ?? "").toLowerCase())) continue;
    let from = meta.start;
    while (from > 0 && /[ \t]/.test(text[from - 1])) from--;
    if (text[from - 1] === "\n") from--;
    if (text[from - 1] === "\r") from--;
    cuts.push({ start: from, end: meta.end, text: "" });
  }
  if (parts.main?.idRange) {
    let from = parts.main.idRange.start;
    while (from > 0 && /\s/.test(text[from - 1])) from--;
    cuts.push({ start: from, end: parts.main.idRange.end, text: "" });
  }
  // Apart and in order (a cut inside another is the outer one's).
  const sorted = cuts.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept = [];
  for (const cut of sorted) if (!kept.length || cut.start >= kept.at(-1).end) kept.push(cut);
  return edited(text, kept);
}

const keyOf = (full) => String(full ?? "").normalize("NFC").toLowerCase();

/**
 * What is wrong with conversion `made` (convertDocument's text) of old source `source` (`facts` as it was made with; `renamed`:
 * newNames was needed): [] when nothing, else the problems ("text": something changed outside the places a conversion writes;
 * "refs <address>": a reference leading elsewhere than the old one did after the move, or one of a different count;
 * "missing <address>": one whose file was there and is not after the commit, `facts.present(rootRelative)`).
 */
export function checkConversion(source, made, facts, { renamed = false } = {}) {
  const strip = (value) => (value.charCodeAt(0) === 0xfeff ? value.slice(1) : value);
  const before = renamed ? newNames(strip(source)) : strip(source);
  const after = strip(made);
  const problems = [];
  const a = scan(before);
  const b = scan(after);
  if (skeletonOf(before, a) !== skeletonOf(after, b)) problems.push("text");
  const ctx = contextOf(facts);
  if (a.refs.length !== b.refs.length) problems.push("refs count");
  else {
    for (const [index, old] of a.refs.entries()) {
      const now = b.refs[index];
      const lead = leadOf(old, ctx.fromDir, ctx, facts);
      if (!lead) {
        if (now.raw !== old.raw) problems.push(`refs ${old.raw}`);
        continue;
      }
      const read = readRef(now);
      const leads = read && !read.absolute && !read.empty ? joinPlain(ctx.toDir, read.path) : null;
      if (leads === null || keyOf(leads) !== keyOf(lead.full) || (read.rest ?? "") !== (lead.rest ?? "")) {
        problems.push(`refs ${old.raw}`);
        continue;
      }
      // Its file there before: there after the commit (moved with it, or a file that stays).
      if (!lead.address && facts.present && lead.from !== undefined && ctx.exists(lead.from)) {
        const inside = ctx.own(lead.full);
        if (inside !== null && !facts.present(inside)) problems.push(`missing ${old.raw}`);
      }
    }
  }
  // The renderer's own reading of the references (src/render/asset-references.mjs): each leads where the old one led.
  const any = (value) => typeof value === "string" && value.trim() !== "";
  const oldRefs = referencesWhere(before, any);
  const newRefs = referencesWhere(after, any);
  if (oldRefs.length !== newRefs.length) problems.push("refs renderer count");
  else {
    const pathOf = (value) => value.trim().replace(/[?#].*$/, "").split("/").map(decodeUri).join("/");
    for (const [index, old] of oldRefs.entries()) {
      const value = old.value.trim();
      const now = newRefs[index].value.trim();
      let from = null;
      if (!ABSOLUTE.test(value)) {
        const at = joinPlain(ctx.fromDir, pathOf(value));
        from = at === null ? null : ctx.moved(at) ?? at;
      } else {
        const address = OLD_ADDRESS.exec(value);
        const found = address ? facts.addressOf?.(address[1] ? address[1].toLowerCase() : null, address[2].toLowerCase()) ?? null : null;
        from = found ? `${ctx.prefix}${found}` : null;
      }
      const to = ABSOLUTE.test(now) ? null : joinPlain(ctx.toDir, pathOf(now));
      if (from === null ? now !== value : to === null || keyOf(from) !== keyOf(to)) problems.push(`refs ${value}`);
    }
  }
  return [...new Set(problems)];
}

/** Root `root`'s path from its drive's root, posix ("Users/me/Documents/Gallery"): convertDocument's `base`. */
export const baseOf = (root) => {
  const resolved = path.resolve(root);
  return resolved.slice(path.parse(resolved).root.length).split(path.sep).filter(Boolean).join("/");
};

/** Root `root`'s drive's root ("C:\\", "/"): convertDocument's `drive`. */
export const driveOf = (root) => path.parse(path.resolve(root)).root;
