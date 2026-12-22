// The link a local folder's Markdown page writes to a subpage it made ("/" 子页面: S4b of the subpages' plan, docs/folders.md
// "Subpages"): the page at `pagePath`, the new note at `subPath` (both paths of the folder, posix, from its root), in the subpages'
// folder beside the page (笔记.md and 笔记/调研.md). Pure.
//
// A vault that writes wikilinks (its dialect's, and .obsidian/app.json's `useMarkdownLinks` not true: Obsidian's default) gets one,
// `{ wiki }` its inside (what stands between [[ and ]], no extension, no alias), by app.json's `newLinkFormat` (wikiInside, below).
// Any other folder (and a vault that writes Markdown links) a Markdown link, `{ href }` its address: the path from the page's folder
// ("absolute" in a vault: from the vault's root), a `%` written %25 and a space %20 as a picture pasted is linked
// (folder-attachments.mjs linkFrom: CommonMark's destination holds no space bare; Obsidian writes them so too), a `#` %23 and a `?`
// %3F as a Gallery document's reference escapes its parts (references.mjs escapedPart: a link reads what follows a # as a heading,
// what follows a ? as a query: a page `C#.md`, `Issue #12.md` has a folder of that name), the rest as it is (a Chinese name stays
// readable in the file). The words over it are the page's to choose (the title typed). A wikilink whose inside would hold what a
// wikilink reads otherwise (a # a heading, a ^ a block, a | an alias, a bracket: a folder of such a name, a name a title cannot give,
// stemOfTitle taking them out), or one the view would not read back as that very link (a name of `&amp;` or `a\*b`, words to
// Markdown: wikiAtom null), is a Markdown link instead, which leads there whatever its name (its # escaped so).
//
// wikiInside({ fromPath, toPath, format, inner, resolves }): the inside of a vault's wikilink from the page at `fromPath` to the
// file at `toPath` (any file of the folder: a note's `.md` left off, any other ending kept, [[资料.pdf]]), its "shortest name" as
// Obsidian writes one, by `format` (app.json's `newLinkFormat`):
//   - "shortest" (Obsidian's default, and any other value): the name alone where the vault finds that file by it (`resolves`, the
//     folder's own lookup: folder-links.mjs wikiTarget, the names' table), else its path from the vault's root;
//   - "relative": its path from the page's folder (笔记/调研);
//   - "absolute": its path from the vault's root (a folder of a vault added alone: `inner`, its path in the vault, before it).
// Null where no wikilink can name it so (above). The "@" and "[[" menu's link-for (052-link-menu-server) adds a heading after it.
//
// wikiAtom({ inside, alias, embed, cell }) (or wikiAtom(inside)): the wikilink as the view draws it (src/formats/markdown/render.mjs
// `atom`: its kind, its source's hash, its address, its words), which the page puts in as an atom of its own and the Markdown writer
// writes back as that source (words.mjs newAtom), the file's view then the very same (verify.mjs). `inside` what it names (data-md-href:
// a target and its heading, no alias), `alias` the words it shows ("" or the words the view shows of `inside` alone: none written,
// `[[inside]]`; others `[[inside|alias]]`, src/shared/wikilinks.mjs wikiSource), `embed` an embed's (`![[…]]`: of a picture, its
// picture; in a vault alone), `cell` one for a table's cell (each `|` written `\|`, its hash that source's: an alias in a cell needs
// it, the writer refusing one whose hash is the bar's bare). Drawn by the view itself (one line of `x`, the source, `x`; in a table's
// cell for `cell`): the markup is the view's by construction, and null where the view reads the source as no such atom (words
// Markdown reads otherwise: `*a*`, `&amp;`, `a\*b`, a web address after a space; nothing to name: `[[ ]]`, `[[#]]`), and where the
// atom it draws names or shows other than asked (its data-md-href not `inside`, its words not `alias` or what the view shows of
// `inside`, a picture's src not `inside`: a `\` at the end of a target or heading before an alias, an alias of `\|`).

import { hashText } from "../formats/markdown/parse.mjs";
import { view } from "../formats/markdown/index.mjs";
import { unescapeText } from "../shared/escape.mjs";
import { wikiLabel, wikiParts, wikiSource } from "../shared/wikilinks.mjs";

const MARKDOWN = /\.(?:md|markdown)$/i;
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
// A path's address (above): each part escaped, "/" between them as it is (an absolute one's whole path likewise).
const encoded = (written) => written.split("/").map((part) => part.replace(/%/g, "%25").replace(/ /g, "%20").replace(/#/g, "%23").replace(/\?/g, "%3F")).join("/");
// What a wikilink's inside cannot hold and still name a file by its path alone (render.mjs WIKILINK, wikiParts).
const WIKI_UNSAFE = /[#^|[\]\n\r]/;

// `to` (a path of the folder) as a path from folder `fromDir` ("" the root): "../" for each part of `fromDir` it is not under.
function relativeTo(fromDir, to) {
  const from = fromDir.split("/").filter(Boolean);
  const parts = to.split("/").filter(Boolean);
  let same = 0;
  while (same < from.length && same < parts.length - 1 && from[same] === parts[same]) same++;
  return [...from.slice(same).map(() => ".."), ...parts.slice(same)].join("/");
}

/**
 * The inside of a vault's wikilink to `toPath` from the page at `fromPath` (above), or null for none. `format`: app.json's
 * newLinkFormat; `inner`: a folder of a vault added alone, its path in the vault ("" none); `resolves(name)`: whether a wikilink of
 * that inside, on the page, leads to `toPath` (the bare name's check, asked of "shortest" alone).
 */
export function wikiInside({ fromPath, toPath, format = "shortest", inner = "", resolves = () => false }) {
  if (typeof toPath !== "string" || !toPath) return null;
  const fromVault = (relative) => (inner ? `${inner}/${relative}` : relative);
  const bare = toPath.replace(MARKDOWN, "");
  const name = bare.slice(bare.lastIndexOf("/") + 1);
  const wiki = format === "relative" ? relativeTo(parentOf(String(fromPath ?? "")), bare) : format === "absolute" ? fromVault(bare) : resolves(name) ? name : fromVault(bare);
  if (!wiki || wiki.trim() !== wiki || WIKI_UNSAFE.test(wiki)) return null;
  return wikiAtom({ inside: wiki }) === null ? null : wiki;
}

/**
 * { wiki } or { href } (above). `vault`: the folder is an Obsidian vault's; `wikilinks`: it writes wikilinks (a vault, app.json's
 * useMarkdownLinks not true);
 * `format`: app.json's newLinkFormat; `inner`: a folder of a vault added alone, its path in the vault ("" none);
 * `resolves(inside)`: whether a wikilink of that inside, on the page, leads to the new note (the bare name's check).
 */
export function subpageLink({ pagePath, subPath, vault = false, wikilinks = false, format = "shortest", inner = "", resolves = () => false }) {
  const fromVault = (relative) => (inner ? `${inner}/${relative}` : relative);
  if (wikilinks) {
    const wiki = wikiInside({ fromPath: pagePath, toPath: subPath, format, inner, resolves });
    if (wiki !== null) return { wiki };
  }
  if (vault && format === "absolute") return { href: encoded(fromVault(subPath)) };
  return { href: encoded(relativeTo(parentOf(pagePath), subPath)) };
}

// The view's own reading of a probe (wikiAtom): a vault's, its page's.
const PROBE = Object.freeze({ wikilinks: true, obsidian: true, breaks: false });
// The longest source drawn (a name is a file's, a heading a line's: far less), so that no request has the view read a book.
const MOST = 4096;
const ATOM = /<span class="doc-md-atom" data-md-kind="(wikilink|embed)"[^>]*>(?:[^<]|<img [^>]*>)*<\/span>/g;

/** The wikilink (or embed) the page puts in, as the view draws its source (above); null for none the view reads back so. */
export function wikiAtom(spec) {
  const options = typeof spec === "string" ? { inside: spec } : spec && typeof spec === "object" ? spec : {};
  const { inside, alias = "" } = options;
  if (alias !== "" && typeof alias !== "string") return null;
  // (Its embed and cell as wikiSource reads them: passed on.)
  const source = wikiSource({ ...options, href: inside, words: alias || null, aliased: false });
  if (source === null || source.length > MOST) return null;
  const md = options.cell ? `| x |\n| --- |\n| x${source}x |\n` : `x${source}x\n`;
  const text = view(md, { doc: "abcd1234", name: "probe.md", dialect: PROBE }).text;
  const main = text.slice(text.indexOf("<main"), text.lastIndexOf("</main>"));
  const found = [...main.matchAll(ATOM)];
  if (found.length !== 1 || (found[0][1] === "wikilink") === Boolean(options.embed)) return null;
  const atom = found[0][0];
  // That very source, all of it: its hash the atom's.
  if (!atom.includes(` data-md="${hashText(source).slice(0, 8)}"`)) return null;
  // And what it names and shows those asked for (052-link-menu-server, the review of 052-wiki-write): a source the view reads
  // otherwise than it was made (a target or heading of a `\` at its end before an alias, `[[a#节\|b]]`, its `\|` an escaped bar; an
  // alias of `\|`, shown `|`) hashes as itself all the same, and its atom would lead elsewhere than the one chosen.
  const picture = /^<span [^>]*><img src="([^"]*)"/.exec(atom);
  if (picture) return unescapeText(picture[1]) === inside ? atom : null;
  const href = /\sdata-md-href="([^"]*)"/.exec(atom)?.[1];
  const shown = atom.slice(atom.indexOf(">") + 1, atom.lastIndexOf("</span>"));
  return href !== undefined && unescapeText(href) === inside && unescapeText(shown) === (alias || wikiLabel(wikiParts(inside))) ? atom : null;
}
