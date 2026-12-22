import { decoded } from "../../../shared/page-address.mjs";

// What the link menu reads of what is typed (docs/editor.md "Links", "The link menu"): nothing of the page, so that a unit reads it
// as the page does. "@" and "[[" open one menu; "[[" says more of what it links to: `#` a heading of its target, `|` the words the
// link shows (an alias), `]]` the end, and in a vault `![[` an embed.

/** The characters that open "@" (one of them). */
export const AT = new Set(["@", "＠"]);
// "[[" as it is typed: plain, by a Chinese input method's brackets (【【, what "[" gives there) and full width.
const PAIRS = ["[[", "【【", "［［"];
// What before "[[" makes it an embed (a vault's page): "!", a Chinese input method's too.
const BANGS = new Set(["!", "！"]);
/** What ends "[[…": "]]", 】】, ］］. */
export const CLOSERS = ["]]", "】】", "］］"];

/**
 * What a menu opens on, `data` typed with `before` (the block's text before the caret, what was typed with it) ending so: "@" or
 * "＠"; "[[" (one of PAIRS: its second bracket what was typed); with `embeds` (a vault's Markdown page) "![[" where "!" stands right
 * before the brackets. The opener as it stands in the text, or null.
 */
export function openerOf(before, data, { embeds = false } = {}) {
  const last = typeof data === "string" ? data.at(-1) : undefined;
  if (!last || typeof before !== "string") return null;
  if (AT.has(last)) return AT.has(before.at(-1)) ? before.at(-1) : null;
  const pair = PAIRS.find((each) => each[1] === last && before.endsWith(each));
  if (!pair) return null;
  const bang = before.at(-3);
  return embeds && BANGS.has(bang) ? `${bang}${pair}` : pair;
}

/** Whether `opener` (openerOf) is "[["'s (with "!" or without), which reads `#`, `|` and `]]`. */
export const isWiki = (opener) => typeof opener === "string" && opener.length >= 2;
/** Whether `opener` is an embed's ("![["). */
export const isEmbed = (opener) => typeof opener === "string" && opener.length === 3;

/**
 * What is typed after the opener (`written`), read: { target, heading, alias, closed }. "@"'s (`wiki` false) is all of it the
 * target. "[["'s: `closed` when it ends with a closer (]], 】】, ］］), which is no part of what it names; a lone "]" or "】" at its end
 * is on its way to one and names nothing either; then what follows the first "|" (｜) the alias, what follows the first "#" (＃)
 * before it the heading, the rest the target. `heading` and `alias` null where not typed ("" where typed and empty).
 */
export function readTyped(written, wiki) {
  const text = String(written ?? "");
  if (!wiki) return { target: text, heading: null, alias: null, closed: false };
  const closer = CLOSERS.find((each) => text.endsWith(each));
  let body = closer ? text.slice(0, -closer.length) : text.replace(/[\]】］]$/, "");
  const bar = body.search(/[|｜]/);
  const alias = bar < 0 ? null : body.slice(bar + 1);
  if (bar >= 0) body = body.slice(0, bar);
  const hash = body.search(/[#＃]/);
  return { target: hash < 0 ? body : body.slice(0, hash), heading: hash < 0 ? null : body.slice(hash + 1), alias, closed: Boolean(closer) };
}

/** Two names compared as the menu compares them: Unicode's one form, no case, no spaces round them. */
export const sameName = (a, b) => {
  const left = String(a ?? "").normalize("NFC").trim().toLowerCase();
  return left !== "" && left === String(b ?? "").normalize("NFC").trim().toLowerCase();
};

/** A reference's path (`href`: a path from the page's folder, as the list gives it) decoded: { path, name, stem }, its name without .md, .markdown or .html. */
export function namesOf(href) {
  const path = decoded(String(href ?? "").split(/[?#]/)[0]).replace(/\\/g, "/").replace(/^(?:\.\.?\/)+/, "");
  const name = path.split("/").pop() ?? "";
  return { path, name, stem: name.replace(/\.(?:md|markdown|html?)$/i, "") };
}

/** Whether a page of the list (links/pages.mjs readPages: { title, href }) is the one `target` names whole: its title, its file's name with or without its extension, or its path. */
export function namesPage(page, target) {
  if (!String(target ?? "").trim()) return false;
  if (sameName(page?.title, target)) return true;
  const { path, name, stem } = namesOf(page?.href);
  return [path, path.replace(/\.(?:md|markdown|html?)$/i, ""), name, stem].some((each) => sameName(each, target));
}

/** Whether a file of the folder (links/pages.mjs readFiles: { name, path }) is the one `target` names whole: its name with its extension, or its path. */
export const namesFile = (file, target) => sameName(file?.name, target) || sameName(file?.path, target);

/** Whether a heading (links/pages.mjs readHeadings: { text }) is the one `heading` names whole. */
export const namesHeading = (each, heading) => sameName(each?.text, heading);
