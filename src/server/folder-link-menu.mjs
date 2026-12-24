import fs from "node:fs/promises";
import path from "node:path";
import { referenceHref } from "../core/documents/references.mjs";
import { galleryHeadings } from "../formats/gallery-html/blocks.mjs";
import { formatOf } from "../formats/registry.mjs";
import { formatById, previewById, previewOf } from "../shared/format-rows.mjs";
import { FOLDER_READ_LIMIT } from "../shared/folders.mjs";
import { saying } from "../shared/i18n/index.mjs";
import { wikiLabel, wikiParts } from "../shared/wikilinks.mjs";
import { stemOfTitle } from "./folder-attachments.mjs";
import { headingFor, inVault } from "./folder-links.mjs";
import { secretName } from "./folder-names.mjs";
import { subpageLink, wikiAtom, wikiInside } from "./subpage-link.mjs";

// 0.5.2 双链 (docs/folders.md "Links, peeks and backlinks", "The link menu's answers"): what the link menu ("@" and "[[" on a local
// folder's page) asks of its folder, made by the folder's runtime with its `deps` (./folder-runtime.mjs linkDeps) and answered through
// its routes (the runtime has refused another site's ask and one whose `from` is no document of the folder, 404 `missing`, and waited
// for the folder's first full read). Nothing here writes: what the page writes, it writes (its commit, the writer's check).
//
//   GET /__gallery/folder/link-files?from=&q=&limit=
//     The folder's files "@"'s list has none of (a PDF, a picture, a CSV, a plain web page, a text file…), found by their names as quick
//     open finds them (the runtime's names(q, { previews }): no file read), this folder's alone: { ok, files: [{ name (the file's whole
//     name), path (from the root), dir, format (its record's format, or its preview's kind: image, pdf, audio, video), kind (picture |
//     pdf | media | data | text | web | other: the row's icon), slug? (its record's file id), href (the reference the page at `from`
//     writes to it: referenceHref) }], pending (the walk still on its way: ask again), more? }. None of a Gallery document or a Markdown
//     one ("@"'s list has them), a format the settings hide, a secret by its name, a file of an assets/ folder (a page's attachments).
//     No words: none listed, the walk warmed for the next ask.
//   GET /__gallery/folder/link-for?from=&to=<file id>|path=<a file of no record>|name=<words>&heading=&alias=&embed=&cell=&folder=
//     What the page at `from` writes for the one chosen, as its kind writes a link (3.2 of the plan): one of
//       { chip: { href, target? } }               a Gallery page's page block (links/views.mjs pageChip): a document, its Native ID
//       { mention: { href, words } }              a plain Markdown page's page block ([words](href)<!-- gallery:mention -->)
//       { link: { href, words } }                 a plain link: a file that is no document, an alias, a vault of Markdown links, a
//                                                 vault's link to another registered folder (a wikilink leaves no vault)
//       { wiki: { inside, alias?, embed? }, atom } a vault's wikilink (wikiAtom's markup, `cell` one for a table's cell)
//     `to` a document of this folder or of another registered one (`folder` its project id, where the page knows it), `path` a file
//     of this folder no record is of, `name` (a vault's page alone, else 409 `vault`) the words "]]" closed that name no row: a
//     vault of wikilinks writes them as typed (a note not there yet, drawn pale, made as it is clicked: link-place; a name the
//     view reads otherwise 400 `query`), a vault of Markdown links links what the name leads to now, else where link-place makes
//     it; `heading` the anchor link-headings gave (a Markdown note's slug, a vault's heading words, a
//     Gallery document's block id; `^id` a vault's block); `alias` the words the link shows; `embed` a vault's `![[…]]` (400
//     `no-embed` elsewhere, 409 `no-embed` where no wikilink can name it); `cell` a table cell's wikilink. 400 `no-heading` for a
//     heading of a file that is no document, 404 `missing` for a target that is none, 409 `page` for a page of no link menu.
//   GET /__gallery/folder/link-headings?from=&to=<file id>
//     The headings of a document (this folder's or another registered one's), for "[[x#": { ok, format, headings: [{ text, level,
//     anchor } (a Markdown note's: its heading's words in a vault, the page's folder, else its anchor as GitHub writes it) | { text,
//     level, block } (a Gallery document's h1 to h3 that have a block id: data-block-id)], more?, large? }, 200 at most; a file past
//     FOLDER_READ_LIMIT (or a Markdown one too costly to read) none, `large`.
//   GET /__gallery/folder/link-place?from=&name=
//     Where a vault's new note of that name goes when its pale link is clicked (Obsidian's way): { ok, dir, name (its file name,
//     `.md`) } by app.json's newFileLocation ("root", none: the vault's root, a folder of a vault added alone its own root;
//     "current": the page's folder; "folder": newFileFolderPath, the root where it is none of this folder's), a name with a "/" a
//     path from the vault's root (409 `dir` where that folder is not there); { ok, exists: <file id> } where the link names a
//     document now. 409 `vault` off a vault's Markdown page, 409 `name` for a name no file may have as it is (Obsidian refuses
//     it), 409 `not-note` for a name of another ending (no note is made for [[资料.pdf]]), 409 `taken` for a file there no record
//     is of yet.
// `close()` as the runtime closes (nothing kept).

// The menu's kind of a file, by what its row says (src/shared/format-rows.mjs): a picture, a sound or a video by the types it is
// served as, a PDF, a data file (its group), a text one (the text surface's family: a text, JSON, YAML, LaTeX or code file), a plain
// web page.
const servedAs = (row, pattern) => Object.values(row.types ?? {}).some((type) => pattern.test(type));
/** The menu's kind of a file of format (or preview kind) `format`: picture | pdf | media | data | text | web | other. */
export function fileKind(format) {
  const row = previewById(format) ?? formatById(format);
  if (!row) return "other";
  if (servedAs(row, /^image\//)) return "picture";
  if (row.id === "pdf") return "pdf";
  if (servedAs(row, /^(?:audio|video)\//)) return "media";
  if (row.group === "data") return "data";
  if (row.family === "text") return "text";
  return row.id === "web-html" ? "web" : "other";
}

const MARKDOWN = /\.(?:md|markdown)$/i;
const FILES_MOST = 20;
const FILES_ASKED = 50; // the names asked to find the files among (the documents "@" lists take places of them)
const HEADINGS_MOST = 200;
const WORDS_MOST = 300;
const HEADING_LONGEST = 1000;
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const nameOf = (relative) => relative.slice(relative.lastIndexOf("/") + 1);
const flag = (value) => value === "1" || value === "true";
const BREAK = /[\r\n]/;
// A path from the root the page names a file by: no empty, `.` or `..` part, no backslash, no NUL, on Windows no ":" (a drive, a stream).
const plainPath = (relative) => typeof relative === "string" && relative !== "" && !relative.startsWith("/") && !/[\\\0]/.test(relative) && !(process.platform === "win32" && relative.includes(":")) && relative.split("/").every((part) => part && part !== "." && part !== "..");

/**
 * A heading's words as Obsidian writes them after a link's `#` (its stripHeading: what a wikilink cannot hold, `:`, `#`, `|`, `^`,
 * `\`, a bracket, `%%`, a line break, each a space; spaces as one), which the folder reads back by the heading's words or its slug
 * (folder-links.mjs headingFor).
 */
export const vaultHeading = (text) => String(text ?? "").replace(/([:#|^\\\r\n[\]]|%%)/g, " ").replace(/\s+/g, " ").trim();

// A fragment of a Markdown link's address: a `%` %25, a space %20 (CommonMark's destination holds none bare), the rest as it is.
const fragmentOf = (anchor) => (anchor ? `#${anchor.replace(/%/g, "%25").replace(/ /g, "%20")}` : "");
// A reference (referenceHref's: each part's % ? # escaped, a space kept) as a Markdown link's address: its spaces %20.
const markdownHref = (href) => href.replace(/ /g, "%20");

const bad = (reason) => [400, { ok: false, reason }];
const refused = (reason, message) => [409, { ok: false, reason, ...saying(message) }];
const MISSING = [404, { ok: false, reason: "missing" }];

/** The link menu's routes of a folder, made with its runtime's `deps` (above). */
export function createLinkMenu(deps) {
  const fileOfPath = (relative) => path.join(deps.root, ...relative.split("/"));

  // The page `from` writes in: { kind: "gallery" | "plain" | "wiki" | "vault" (a vault of Markdown links), path, file, app }, or null
  // (a page of no link menu: a CSV's, a text file's).
  async function pageOf(from) {
    const store = deps.store;
    const record = store?.recordOf(from);
    const file = store?.fileOf(from);
    if (!record || !file) return null;
    if (deps.isGallery(from)) return { kind: "gallery", path: record.path, file, app: null };
    if (record.format !== "markdown") return null;
    const dialect = deps.dialect() ?? {};
    // As a "/" 子页面 decides (folder-runtime.mjs subpageRef): a vault's app.json, its useMarkdownLinks.
    const app = dialect.obsidian || dialect.wikilinks ? await deps.obsidianApp() : null;
    const kind = !app ? "plain" : dialect.wikilinks && app.useMarkdownLinks !== true ? "wiki" : "vault";
    return { kind, path: record.path, file, app };
  }

  // Another folder's runtime and what it was made with, of document `fileId` (`folder` its project id where the page knows it):
  // one open now first (deps.running()), else the library's read of the registered folders. { runtime, deps, project, doc? } or null.
  async function elsewhere(fileId, folder = null) {
    for (const each of deps.running()) {
      if (each.project === deps.id || (folder && each.project !== folder)) continue;
      if (each.runtime?.knows?.(fileId)) return { runtime: each.runtime, deps: each.runtime.linkModules?.().deps ?? null, project: each.project };
    }
    const session = deps.library().session();
    const doc = (await session.documents()).flatMap((each) => each.docs).find((each) => each.fileId === fileId && each.project !== deps.id && (!folder || each.project === folder));
    if (!doc) return null;
    const owner = await session.folderOf(doc.project);
    return owner ? { runtime: owner.runtime, deps: owner.runtime.linkModules?.().deps ?? null, project: doc.project, doc, session } : null;
  }

  // ---------- link-files ----------
  async function linkFiles(query) {
    const words = String(query.q ?? "").trim();
    const limit = Math.min(FILES_MOST, Math.max(1, Number.parseInt(query.limit ?? "", 10) || 4));
    if (!words || deps.loose || deps.single) {
      if (!deps.loose && !deps.single) await deps.names("", { previews: true }).catch(() => null); // warmed for the next ask
      return [200, { ok: true, files: [], pending: false }];
    }
    const found = await deps.names(words, { previews: true, limit: FILES_ASKED });
    const page = deps.store.fileOf(query.from);
    const files = [];
    let more = Boolean(found.more);
    for (const result of found.results ?? []) {
      const relative = result.path;
      const name = result.name ?? nameOf(relative);
      if (secretName(name) || deps.attachmentsOf(relative)) continue;
      let format = null;
      if (result.doc) {
        // "@"'s list has the Gallery documents and the Markdown ones (and an old Gallery document is none of a link's).
        if (deps.referableFormat(result.doc.id, result.doc.format) || result.doc.format === "gallery-legacy") continue;
        format = result.doc.format;
      } else format = result.preview ?? result.format ?? previewOf(name)?.id ?? formatOf(name)?.id ?? null;
      if (files.length === limit) {
        more = true;
        break;
      }
      files.push({
        name, path: relative, dir: parentOf(relative), format, kind: fileKind(format),
        ...(result.doc ? { slug: result.doc.id } : {}),
        href: referenceHref(path.dirname(page), fileOfPath(relative)),
      });
    }
    return [200, { ok: true, files, pending: Boolean(found.pending), ...(more ? { more: true } : {}) }];
  }

  // ---------- link-headings ----------
  // The headings of document `fileId` read by `owner` (a runtime's deps), the anchors as page kind `vault` (the page's folder a vault)
  // links them: [status, body].
  async function headingsOf(owner, fileId, vault) {
    const record = owner.store?.recordOf(fileId);
    const format = record ? owner.referableFormat(fileId, record.format) : null;
    if (format === "markdown") {
      const got = await owner.textOf(fileId);
      if (!got) return MISSING;
      const view = got.problem ? null : await owner.viewOf(fileId, got);
      if (!view || view.costly) return [200, { ok: true, format, headings: [], large: true }];
      const all = view.headings ?? [];
      const headings = all.slice(0, HEADINGS_MOST).map((each) => ({ text: each.text, level: each.depth, anchor: vault ? vaultHeading(each.text) : each.anchor }));
      return [200, { ok: true, format, headings: headings.filter((each) => each.anchor), ...(all.length > HEADINGS_MOST ? { more: true } : {}) }];
    }
    if (format === "gallery-html") {
      const got = await owner.textOf(fileId, { limit: FOLDER_READ_LIMIT });
      if (!got) return MISSING;
      if (got.problem) return [200, { ok: true, format, headings: [], large: true }];
      // A heading of the document's blocks (its title, in its header, none), one with a block id alone: a link names a block by it.
      const all = galleryHeadings(got.text).filter((each) => each.level <= 3 && each.id && each.text);
      return [200, { ok: true, format, headings: all.slice(0, HEADINGS_MOST).map((each) => ({ text: each.text, level: each.level, block: each.id })), ...(all.length > HEADINGS_MOST ? { more: true } : {}) }];
    }
    return [200, { ok: true, format: record?.format ?? null, headings: [] }];
  }
  async function linkHeadings(query) {
    const to = query.to;
    if (typeof to !== "string" || !to) return bad("query");
    // Anchors as the page's link-for writes them: a vault's page (wikilinks or Markdown links) by the heading's words.
    const page = await pageOf(query.from);
    const vault = page?.kind === "wiki" || page?.kind === "vault";
    if (deps.known(to)) return headingsOf(deps, to, vault);
    const other = await elsewhere(to, query.folder ?? null);
    return other?.deps ? headingsOf(other.deps, to, vault) : MISSING;
  }

  // ---------- link-for ----------
  // The words of heading `anchor` of document `fileId` (read by `owner`): a Markdown note's heading found as a click finds it, a
  // Gallery document's heading block by its id; `anchor` itself where none is (a heading typed, a `^id`).
  async function headingWords(owner, fileId, format, anchor, vault) {
    if (anchor.startsWith("^")) return anchor;
    try {
      if (format === "markdown") {
        const view = await owner.viewOf(fileId);
        const found = view?.headings ? headingFor(view.headings, anchor, { wiki: vault, nested: vault }) : null;
        if (found?.text) return found.text;
      } else if (format === "gallery-html") {
        const got = await owner.textOf(fileId, { limit: FOLDER_READ_LIMIT });
        const found = got && !got.problem ? galleryHeadings(got.text).find((each) => each.id === anchor) : null;
        if (found?.text) return found.text;
      }
    } catch {}
    return anchor;
  }

  async function linkFor(query) {
    const { from, to = null, path: asked = null, name: unmade = null } = query;
    if ([to, asked, unmade].filter((each) => each !== null).length !== 1) return bad("query");
    const alias = String(query.alias ?? "").trim();
    const heading = String(query.heading ?? "").trim();
    const embed = flag(query.embed);
    const cell = flag(query.cell);
    if (alias.length > WORDS_MOST || BREAK.test(alias) || heading.length > HEADING_LONGEST || BREAK.test(heading)) return bad("query");
    const page = await pageOf(from);
    if (!page) return refused("page", "这一页不能插入链接");
    if (embed && page.kind !== "wiki") return bad("no-embed");
    if (unmade !== null) return linkNamed(query, page, heading, alias, embed, cell);
    const store = deps.store;
    const inner = deps.inner();
    const pageDir = path.dirname(page.file);

    // ---- the target ----
    let target = null; // { here, id?, path, file, format, doc (a Gallery or Markdown document), nativeId?, title?, project? }
    if (asked !== null) {
      if (!plainPath(asked) || secretName(nameOf(asked))) return MISSING;
      const file = fileOfPath(asked);
      const id = store.idOf(file);
      if (id) {
        if (!deps.known(id)) return MISSING;
      } else {
        const stat = await fs.stat(file).catch(() => null);
        const real = stat?.isFile() ? await fs.realpath(file).catch(() => null) : null;
        const root = await fs.realpath(deps.root).catch(() => deps.root);
        if (!real || !(real === root || real.startsWith(root.endsWith(path.sep) ? root : root + path.sep))) return MISSING;
        target = { here: true, path: asked, file, format: previewOf(nameOf(asked))?.id ?? formatOf(nameOf(asked))?.id ?? null, doc: false };
      }
      if (id) target = { id };
    } else target = { id: to };
    if (target.id) {
      const id = target.id;
      if (deps.known(id)) {
        const record = store.recordOf(id);
        const file = store.fileOf(id);
        if (!record || !file) return MISSING;
        const format = deps.referableFormat(id, record.format);
        target = { here: true, id, path: record.path, file, format: format ?? record.format, doc: Boolean(format) };
        if (format === "gallery-html") target.nativeId = await deps.nativeOfDoc(id, file);
        if (format) target.title = (await deps.describe(id).catch(() => null))?.title ?? null;
      } else {
        const other = await elsewhere(id, query.folder ?? null);
        if (!other) return MISSING;
        const session = other.session ?? deps.library().session();
        const doc = other.doc ?? (await session.documents()).flatMap((each) => each.docs).find((each) => each.fileId === id);
        if (!doc) return MISSING;
        target = { here: false, id, path: doc.path, file: doc.file, format: doc.format, doc: true, nativeId: doc.nativeId ?? null, project: other.project, owner: other.deps, session };
        target.title = (await other.runtime.describe?.(id).catch(() => null))?.title ?? null;
      }
    }
    if (heading && !target.doc) return bad("no-heading");
    const fileName = nameOf(target.path);
    // What a link to it says of it: a document's title (a Markdown one's file name, as its page block says), a file's whole name.
    const titled = target.title || (target.doc ? fileName.replace(MARKDOWN, "") : fileName);
    const vault = page.kind === "wiki" || page.kind === "vault";
    const shownHeading = heading ? await headingWords(target.here ? deps : target.owner ?? deps, target.id, target.format, heading, vault) : "";
    const withHeading = (base) => (heading ? wikiLabel({ target: base, heading: shownHeading, alias: "" }) : base);
    const self = target.id === from;

    // ---- another registered folder's document: a page block as "@" gives one; a vault a plain link (a wikilink leaves no vault) ----
    if (!target.here) {
      if (embed) return refused("no-embed", "别的文件夹里的文档不能嵌入");
      const href = target.session.hrefFor(deps.resourcePlace(from, page.file), { file: target.file }, { block: heading || null });
      if (page.kind === "gallery" && !alias) return [200, { ok: true, chip: { href, ...(target.nativeId ? { target: target.nativeId } : {}) } }];
      if (page.kind === "gallery") return [200, { ok: true, link: { href, words: alias } }];
      if (page.kind === "plain" && !alias) return [200, { ok: true, mention: { href, words: withHeading(titled) } }];
      return [200, { ok: true, link: { href: markdownHref(href), words: alias || withHeading(titled) } }];
    }

    // ---- this folder's ----
    const href = referenceHref(pageDir, target.file, { block: heading || null });
    if (page.kind === "gallery") {
      if (target.doc && !alias) return [200, { ok: true, chip: { href, ...(target.nativeId ? { target: target.nativeId } : {}) } }];
      return [200, { ok: true, link: { href, words: alias || (target.doc ? withHeading(titled) : fileName) } }];
    }
    // A Markdown link's address as the folder writes one (subpageLink's: a vault of "absolute" from its root, else from the page's
    // folder; each part's % # ? and space escaped), its heading after it.
    const address = () => subpageLink({ pagePath: page.path, subPath: target.path, vault, wikilinks: false, format: page.app?.newLinkFormat, inner }).href + fragmentOf(heading);
    if (page.kind === "plain") {
      if (target.doc && !alias) return [200, { ok: true, mention: { href, words: withHeading(titled) } }];
      return [200, { ok: true, link: { href: address(), words: alias || (target.doc ? withHeading(titled) : fileName) } }];
    }
    // A vault: its file's name the words (a note's without its .md, as Obsidian shows one).
    const named = target.format === "markdown" ? fileName.replace(MARKDOWN, "") : fileName;
    if (page.kind === "vault") return [200, { ok: true, link: { href: address(), words: alias || withHeading(named) } }];
    // A vault of wikilinks: the inside by newLinkFormat (wikiInside: "shortest" the name alone where the vault finds that very file
    // by it, as a click finds one: GET folder/resolve), its heading after it; a link to a heading of the page itself `[[#…]]`.
    let inside = null;
    if (self && heading) inside = `#${heading}`;
    else {
      const bare = target.path.replace(MARKDOWN, "");
      const name = nameOf(bare);
      let found = false;
      if ((page.app?.newLinkFormat ?? "shortest") !== "relative" && page.app?.newLinkFormat !== "absolute") {
        const [status, body] = await deps.resolve(from, { wiki: name }).catch(() => [500, null]);
        found = status === 200 && ((body?.kind === "doc" && body.doc?.id === target.id && target.id !== undefined) || (body?.kind === "other" && body.path === target.path));
      }
      const wiki = wikiInside({ fromPath: page.path, toPath: target.path, format: page.app?.newLinkFormat, inner, resolves: (each) => found && each === name });
      if (wiki !== null) inside = heading ? `${wiki}#${heading}` : wiki;
    }
    const atom = inside === null ? null : wikiAtom({ inside, alias, embed, ...(cell ? { cell } : {}) });
    if (atom) return [200, { ok: true, wiki: { inside, ...(alias ? { alias } : {}), ...(embed ? { embed: true } : {}) }, atom }];
    // No wikilink names it so (a `#`, `^`, `|` or bracket in its path, words the view reads otherwise): a Markdown link, as "/" 子页面
    // writes one then; no embed.
    if (embed) return refused("no-embed", "这个文件不能用 ![[ ]] 嵌入");
    return [200, { ok: true, link: { href: address(), words: alias || withHeading(named) } }];
  }

  // A vault's link by the words "]]" closed (`name`), which no row of the menu named whole (052-link-menu-page: the reader's own
  // words, the note perhaps not there yet). A vault of wikilinks: [[name#heading|alias]] as typed (Obsidian keeps what is typed; a
  // note not there drawn pale, made as it is clicked: link-place), the atom wikiAtom draws, 400 `query` where it draws none. A vault of
  // Markdown links: what the name leads to now (a note, a file: as one chosen is linked), else a link to where link-place makes it.
  async function linkNamed(query, page, heading, alias, embed, cell) {
    if (page.kind !== "wiki" && page.kind !== "vault") return refused("vault", "只有 Obsidian 库里的笔记能这样新建");
    const written = String(query.name).trim();
    if (!written || written.length > WORDS_MOST || BREAK.test(written) || /[#|]/.test(written)) return bad("query");
    if (page.kind === "wiki") {
      const inside = heading ? `${written}#${heading}` : written;
      const atom = wikiAtom({ inside, alias, embed, ...(cell ? { cell } : {}) });
      return atom ? [200, { ok: true, wiki: { inside, ...(alias ? { alias } : {}), ...(embed ? { embed: true } : {}) }, atom }] : bad("query");
    }
    const asking = { ...query, name: null };
    const [status, body] = await deps.resolve(query.from, { wiki: written }).catch(() => [500, null]);
    if (status === 200 && body?.kind === "doc" && body.doc?.id) return linkFor({ ...asking, to: body.doc.id });
    if (status === 200 && body?.kind === "other" && typeof body.path === "string" && !heading) return linkFor({ ...asking, path: body.path });
    const [placed, where] = await notePlace(page, query.from, written);
    if (placed !== 200) return [placed, where];
    if (where.exists) return linkFor({ ...asking, to: where.exists });
    const relative = where.dir ? `${where.dir}/${where.name}` : where.name;
    const href = subpageLink({ pagePath: page.path, subPath: relative, vault: true, wikilinks: false, format: page.app?.newLinkFormat, inner: deps.inner() }).href + fragmentOf(heading);
    const stem = where.name.replace(MARKDOWN, "");
    return [200, { ok: true, link: { href, words: alias || (heading ? wikiLabel({ target: stem, heading, alias: "" }) : stem) } }];
  }

  // ---------- link-place ----------
  async function linkPlace(query) {
    const page = await pageOf(query.from);
    if (!page || page.kind === "plain" || page.kind === "gallery") return refused("vault", "只有 Obsidian 库里的笔记能这样新建");
    return notePlace(page, query.from, String(query.name ?? ""));
  }

  // Where a vault's note of `typed` (a link's target: its heading and alias none of it) goes, from the page `from` (`page`, a vault's):
  // [200, { ok, dir, name } | { ok, exists }] or a refusal (above).
  async function notePlace(page, from, typed) {
    const written = wikiParts(typed).target.replaceAll("\\", "/").replace(/^\/+/, "");
    if (!written || written.length > WORDS_MOST || BREAK.test(written)) return bad("query");
    // The note the link names now (made meanwhile, elsewhere in the vault): opened, none made.
    const [status, body] = await deps.resolve(from, { wiki: written }).catch(() => [500, null]);
    if (status === 200 && body?.kind === "doc" && body.doc?.id) return [200, { ok: true, exists: body.doc.id }];
    // The folder still being read: the note may be there, none made beside it (resolve's "reading").
    if (body?.reason === "reading") return refused("reading", "文件夹还在读取，稍后再试");
    const parts = written.replace(MARKDOWN, "").split("/");
    const leaf = parts.pop().trim();
    // A file of another ending (资料.pdf, 数据.csv): no note is made for it (Obsidian makes notes alone).
    const kind = /\.[a-z0-9]{1,10}$/i.test(leaf) ? previewOf(leaf) ?? formatOf(leaf) : null;
    if (kind && kind.id !== "markdown") return refused("not-note", "这个链接指向的不是笔记，没有新建");
    const stem = stemOfTitle(leaf);
    if (!stem || stem !== leaf) return refused("name", "笔记的名字里有文件名不能用的字");
    const inner = deps.inner();
    const app = page.app ?? {};
    const isDir = async (dir) => {
      if (dir === "") return true;
      const stat = await fs.stat(fileOfPath(dir)).catch(() => null);
      return Boolean(stat?.isDirectory());
    };
    let dir = "";
    if (parts.length) {
      // A path from the vault's root (Obsidian's): one of this folder's (a folder of a vault added alone: its part of it), there.
      if (parts.some((part) => !part.trim() || part === "." || part === "..")) return bad("query");
      const there = inVault(parts.map((part) => part.trim()).join("/").replace(/^\/+/, ""), inner);
      if (there === null || !(await isDir(there))) return refused("dir", "链接里的文件夹不在这里");
      dir = there;
    } else if (app.newFileLocation === "current") dir = parentOf(page.path);
    else if (app.newFileLocation === "folder") {
      const asked = String(app.newFileFolderPath ?? "").split("/").map((part) => part.trim()).filter(Boolean).join("/");
      const inFolder = asked && !asked.split("/").some((part) => part === "." || part === "..") ? inVault(asked, inner) : null;
      dir = inFolder && (await isDir(inFolder)) ? inFolder : "";
    }
    const name = `${stem}.md`;
    const relative = dir ? `${dir}/${name}` : name;
    const there = deps.store.idOf(fileOfPath(relative));
    if (there && deps.known(there)) return [200, { ok: true, exists: there }];
    if (await fs.stat(fileOfPath(relative)).catch(() => null)) return refused("taken", "这里已经有同名的文件了");
    return [200, { ok: true, dir, name }];
  }

  return {
    routes: {
      "link-files": linkFiles,
      "link-for": linkFor,
      "link-headings": linkHeadings,
      "link-place": linkPlace,
    },
    close() {},
  };
}
