// The link a local folder's Markdown page writes to a subpage it made ("/" 子页面: S4b of the subpages' plan, docs/folders.md
// "Subpages"): the page at `pagePath`, the new note at `subPath` (both paths of the folder, posix, from its root), in the subpages'
// folder beside the page (笔记.md and 笔记/调研.md). Pure.
//
// A vault that writes wikilinks (its dialect's, and .obsidian/app.json's `useMarkdownLinks` not true: Obsidian's default) gets one,
// `{ wiki }` its inside (what stands between [[ and ]], no extension, no alias), by app.json's `newLinkFormat`:
//   - "shortest" (Obsidian's default, and any other value): the note's name alone where the vault finds that one by it (`resolves`,
//     the folder's own lookup: folder-links.mjs wikiTarget), else its path from the vault's root (Obsidian's shortest that is unique);
//   - "relative": its path from the page's folder (笔记/调研);
//   - "absolute": its path from the vault's root (a folder of a vault added alone: `inner`, its path in the vault, before it).
// Any other folder (and a vault that writes Markdown links) a Markdown link, `{ href }` its address: the path from the page's folder
// ("absolute" in a vault: from the vault's root), a `%` written %25 and a space %20 as a picture pasted is linked
// (folder-attachments.mjs linkFrom: CommonMark's destination holds no space bare; Obsidian writes them so too), a `#` %23 and a `?`
// %3F as a Gallery document's reference escapes its parts (references.mjs escapedPart: a link reads what follows a # as a heading,
// what follows a ? as a query: a page `C#.md`, `Issue #12.md` has a folder of that name), the rest as it is (a Chinese name stays
// readable in the file). The words over it are the page's to choose (the title typed). A wikilink whose inside would hold what a
// wikilink reads otherwise (a # a heading, a ^ a block, a | an alias, a bracket: a folder of such a name, a name a title cannot give,
// stemOfTitle taking them out) is a Markdown link instead, which leads there whatever its name (its # escaped so).
//
// wikiAtom(inside): the wikilink as the view draws it (src/formats/markdown/render.mjs `atom`: its kind, its source's hash, its
// inside, its words the inside as written: no alias, no heading), which the page puts in as an atom of its own and the Markdown
// writer writes as [[inside]] (words.mjs newAtom), the file's view then the very same (verify.mjs).

import { escapeAttribute, escapeTyped } from "../shared/escape.mjs";
import { hashText } from "../formats/markdown/parse.mjs";

const MARKDOWN = /\.(?:md|markdown)$/i;
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
// A path's address (above): each part escaped, "/" between them as it is (an absolute one's whole path likewise).
const encoded = (written) => written.split("/").map((part) => part.replace(/%/g, "%25").replace(/ /g, "%20").replace(/#/g, "%23").replace(/\?/g, "%3F")).join("/");
// What a wikilink's inside cannot hold and still name a note by its path alone (render.mjs WIKILINK, wikiParts).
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
 * { wiki } or { href } (above). `vault`: the folder is an Obsidian vault's; `wikilinks`: it writes wikilinks (a vault, app.json's
 * useMarkdownLinks not true);
 * `format`: app.json's newLinkFormat; `inner`: a folder of a vault added alone, its path in the vault ("" none);
 * `resolves(inside)`: whether a wikilink of that inside, on the page, leads to the new note (the bare name's check).
 */
export function subpageLink({ pagePath, subPath, vault = false, wikilinks = false, format = "shortest", inner = "", resolves = () => false }) {
  const fromVault = (relative) => (inner ? `${inner}/${relative}` : relative);
  if (wikilinks) {
    const bare = subPath.replace(MARKDOWN, "");
    const name = bare.slice(bare.lastIndexOf("/") + 1);
    const wiki = format === "relative" ? relativeTo(parentOf(pagePath), bare) : format === "absolute" ? fromVault(bare) : resolves(name) ? name : fromVault(bare);
    if (wiki.trim() === wiki && wiki && !WIKI_UNSAFE.test(wiki)) return { wiki };
  }
  if (vault && format === "absolute") return { href: encoded(fromVault(subPath)) };
  return { href: encoded(relativeTo(parentOf(pagePath), subPath)) };
}

/** The wikilink of `inside` as the view draws it (above): the markup the page puts in. */
export const wikiAtom = (inside) => `<span class="doc-md-atom" data-md-kind="wikilink" data-md="${hashText(`[[${inside}]]`).slice(0, 8)}" data-md-href="${escapeAttribute(inside)}">${escapeTyped(inside)}</span>`;
