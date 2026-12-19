import fs from "node:fs/promises";
import { destination, escapeWords } from "../formats/markdown/escape.mjs";
import { fileWords } from "../shared/file-language.mjs";
import { fromPosix, readJsonFile, sha256Of, throughLink, workspaceLinkFiles } from "./legacy.mjs";
import { namesIn } from "./names.mjs";

// An old workspace's web links (5a-0, docs/folders.md "Migration"): each was a folder of the workspace's root holding link.json
// alone ({ url, title, icon?, siteIcon? }), a row of the old sidebar. 0.5.0 has no web links in a folder (the unified folders
// show files), so the migration writes them as one Markdown file in the workspace's own folder, a list of each one's title and
// address, which opens like any file of a folder:
//
//   # 网页链接
//
//   - [标题](https://example.com/)
//
// The old link.json files stay where they are (a migration never takes away a file it does not convert) and are copied into the
// backup. No file where the workspace has no web link (or none that reads); a name taken at the root takes a number, as every
// name the migration gives does (names.mjs `namesIn`).

/** The words of the file's name and heading, in the file language (src/shared/file-language.mjs: the system's, GALLERY_LANGUAGE). */
export const WEB_LINKS_WORDS = Object.freeze({ zh: "网页链接", en: "Web links" });

const collapse = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

/**
 * What link.json `file` of workspace `root` says: { url, title } (the address an http or https one, as the URL's own spelling;
 * the title, or the address's host where it has none), or { skipped: why }: `linked` (reached through a link: never read),
 * `unreadable` (no JSON object), `no-url` (no http or https address).
 */
export async function readWebLink(root, file) {
  if (await throughLink(root, file)) return { skipped: "linked" };
  const value = await readJsonFile(fromPosix(root, file));
  if (!value || typeof value !== "object" || Array.isArray(value)) return { skipped: "unreadable" };
  let url = null;
  try {
    const parsed = new URL(collapse(value.url));
    if ((parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname) url = parsed;
  } catch {}
  if (!url) return { skipped: "no-url" };
  return { url: url.href, title: collapse(value.title) || url.hostname };
}

// The slugs of the links in the order the old sidebar showed them (its outline's top level, then what hangs below each row,
// each once), then the rest by slug.
function sidebarOrder(slugs, outline) {
  const wanted = new Set(slugs);
  const order = [];
  const seen = new Set();
  const walk = (parent) => {
    for (const slug of outline?.children?.[parent] ?? []) {
      if (typeof slug !== "string" || seen.has(slug)) continue;
      seen.add(slug);
      if (wanted.has(slug)) order.push(slug);
      walk(slug);
    }
  };
  walk("");
  return [...order, ...slugs.filter((slug) => !order.includes(slug))];
}

/**
 * The Markdown file's text for `items` ([{ title, url }]), its heading in `language`. Its own words escaped (escape.mjs), so they
 * read back as written; a title on one line (its white space collapsed, as `readWebLink` gives it).
 */
export function weblinksMarkdown(items, language) {
  const lines = items.map((item) => `- [${escapeWords(collapse(item.title), { tier: 1, cell: true })}](${destination(item.url)})`);
  return `# ${fileWords(WEB_LINKS_WORDS, language)}\n\n${lines.join("\n")}\n`;
}

/**
 * What of workspace `root`'s web links the migration writes (null where it has none: no link.json at all):
 * { files (each link.json read or not, relative to `root`, posix: copied to the backup, never taken away; one reached through a
 * link is none), skipped: [{ slug, why }],
 * items: [{ slug, title, url }] (in the old sidebar's order), name (the file's name at the root, null where no link reads: nothing
 * is written), target (its path relative to `root`), numbered (the name taken: a number added), lang, count, sha256, size (of the
 * Markdown) }. `outline`: the workspace's old outline (legacy.mjs `workspaceOutline`).
 */
export async function planWebLinks(root, { language, platform = process.platform, outline = null } = {}) {
  const found = await workspaceLinkFiles(root);
  if (!found.length) return null;
  const read = new Map();
  const skipped = [];
  for (const { slug, file } of found) {
    const link = await readWebLink(root, file);
    if (link.skipped) skipped.push({ slug, why: link.skipped });
    else read.set(slug, { slug, title: link.title, url: link.url });
  }
  const items = sidebarOrder([...read.keys()], outline).map((slug) => read.get(slug));
  // A link.json reached through a link is never read nor copied (the migration leaves what a link reaches where it is).
  const plan = { files: found.filter((link) => !skipped.some((each) => each.slug === link.slug && each.why === "linked")).map((link) => link.file), skipped, items, name: null, target: null, numbered: false, lang: language, count: items.length, sha256: null, size: 0 };
  if (!items.length) return plan;
  const stem = fileWords(WEB_LINKS_WORDS, language);
  const { name, numbered } = namesIn(await fs.readdir(root).catch(() => []), { platform }).take(stem, ".md");
  const bytes = Buffer.from(weblinksMarkdown(items, language), "utf8");
  return { ...plan, name, target: name, numbered, sha256: sha256Of(bytes), size: bytes.length };
}
