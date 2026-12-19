import { refusal, said } from "../shared/i18n/index.mjs";
import { fetchWeb, readLimited, readWhole } from "./net-fetch.mjs";
// What a web page says of itself, for a bookmark (components/bookmark/): its title (og:title, twitter:title or
// <title>), its description (og:description, twitter:description or description), its icon (the
// page's link rel=icon, else /favicon.ico) and its cover (og:image, twitter:image). The page is read
// once (10 s, 1.5 MB at most); the icon and the cover are downloaded by `keep` (8 s, 5 MB at most,
// images only) into the report's folder, so an export holds them; one that cannot be had is left out. Where each may be
// fetched from is the page's reach (net-fetch.mjs fetchWeb's response.reach, its last hop's: "public" once one hop was, 5a-Q): a page
// of the internet's icon and cover are fetched from the internet alone, whatever address its head names (an og:image of
// 192.168.1.1 is none to have); a page of the reader's own network's go by where each stands.

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

const decodeEntities = (text) => text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, entity) => {
  if (entity[0] === "#") {
    const code = entity[1] === "x" || entity[1] === "X" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  }
  return ENTITIES[entity.toLowerCase()] ?? whole;
});
const clean = (text) => decodeEntities(String(text ?? "")).replace(/\s+/g, " ").trim();

function attributesOf(tag) {
  const out = {};
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) out[match[1].toLowerCase()] = match[3] ?? match[4] ?? match[5] ?? "";
  return out;
}

function decodeHtml(bytes, contentType) {
  let charset = /charset=([\w-]+)/i.exec(contentType ?? "")?.[1];
  if (!charset) charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(bytes.subarray(0, 4096).toString("latin1"))?.[1];
  try {
    return new TextDecoder(charset || "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/** A page's title, description, icon and cover (absolute addresses), from its head. */
export function parseMeta(html, base) {
  const headEnd = html.search(/<\/head>/i);
  const head = headEnd > 0 ? html.slice(0, headEnd) : html.slice(0, 300000);
  const meta = {};
  const icons = [];
  for (const [tag] of head.matchAll(/<(meta|link)\b[^>]*>/gi)) {
    const attributes = attributesOf(tag);
    if (/^<meta/i.test(tag)) {
      const key = (attributes.property || attributes.name || attributes.itemprop || "").toLowerCase();
      if (key && attributes.content !== undefined && !(key in meta)) meta[key] = attributes.content;
    } else if (attributes.rel && attributes.href && /(^|\s)(icon|shortcut icon|apple-touch-icon)(\s|$)/i.test(attributes.rel)) {
      icons.push({ rel: attributes.rel.toLowerCase(), href: attributes.href });
    }
  }
  const absolute = (value) => {
    try {
      return value ? new URL(decodeEntities(value), base).href : null;
    } catch {
      return null;
    }
  };
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
  const icon = icons.find((each) => /(^|\s)icon(\s|$)/.test(each.rel)) ?? icons.find((each) => each.rel.includes("icon"));
  return {
    title: clean(meta["og:title"] || meta["twitter:title"] || titleTag || "").slice(0, 300),
    description: clean(meta["og:description"] || meta["twitter:description"] || meta.description || "").slice(0, 600),
    icon: absolute(icon?.href) || absolute("/favicon.ico"),
    cover: absolute(meta["og:image"] || meta["og:image:url"] || meta["og:image:secure_url"] || meta["twitter:image"] || meta["twitter:image:src"]),
  };
}

// An image from the web, or one a page wrote into its link as a data: address (8 s, 5 MB at most), or null; `reach` the page's
// (fetchWeb's response.reach).
async function fetchImage(url, reach) {
  if (!url) return null;
  try {
    const response = await fetchWeb(url, { timeout: 8000, accept: "image/*,*/*;q=0.5", protocols: ["http:", "https:", "data:"], reach });
    const type = (response.headers.get("content-type") ?? "").split(";")[0].trim();
    if (!response.ok || !/^image\//.test(type)) return null;
    const bytes = await readWhole(response, 5 * 1024 * 1024);
    return bytes?.length ? bytes : null;
  } catch {
    return null;
  }
}

/**
 * Anonymous preflight, not proof of the authenticated browser's policy: { frameable, reason? }.
 * Definite framing denials become a card/bookmark. Login/error responses and explicit ancestor
 * allowlists are left for the browser, which has the cookies and actual ancestor context.
 */
export async function frameable(target) {
  try {
    const response = await fetchWeb(target, { timeout: 8000, accept: "text/html,*/*;q=0.8" });
    response.body?.cancel().catch(() => {});
    // Anonymous login/error responses say nothing about the browser's authenticated document.
    if ([401, 403].includes(response.status) || loginAddress(response.url)) return { frameable: true, reason: "auth" };
    if (!response.ok) return { frameable: true, reason: "unknown" };
    const options = (response.headers.get("x-frame-options") ?? "").toLowerCase();
    // Multiple CSP headers are joined with commas (Yuque uses a separate frame policy).
    // Each policy applies; a permissive one cannot undo another policy's restriction.
    const ancestors = (response.headers.get("content-security-policy") ?? "").split(",")
      .map(policy => /(?:^|;)\s*frame-ancestors\s+([^;]*)/i.exec(policy)?.[1]?.trim().toLowerCase())
      .filter(value => value !== undefined);
    // An enforced frame-ancestors directive takes precedence over X-Frame-Options. Explicit
    // origin allowlists require the browser's full ancestor context: do not guess a rejection.
    if (ancestors.length) {
      if (ancestors.some(value => value === "'none'" || value === "'self'")) return { frameable: false, reason: "frame-ancestors" };
      return { frameable: true, ...(ancestors.every(value => value === "*") ? {} : { reason: "unknown" }) };
    }
    if (options.split(",").some(value => /^(deny|sameorigin)$/.test(value.trim()))) return { frameable: false, reason: "x-frame-options" };
    return { frameable: true };
  } catch (error) {
    return error.reason === "url" ? { frameable: false, reason: "url" } : { frameable: true, reason: "unknown" };
  }
}

function loginAddress(address) {
  try {
    const url = new URL(address);
    return /^(?:login|signin|passport|sso)\./i.test(url.hostname) || /\/(?:login|signin|sign-in|oauth2\/challenge)(?:[/.]|$)/i.test(url.pathname);
  } catch { return false; }
}

/**
 * A web page's bookmark: { url (where it ended up), title, description, icon, cover }; the icon and
 * the cover what `keep(bytes, stem)` made of their images (a file of the report's folder), or null.
 * `icon`, `cover`: false leaves that image out (not downloaded).
 */
export async function unfurl(target, keep, { icon: wantIcon = true, cover: wantCover = true } = {}) {
  const response = await fetchWeb(target, { accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8", headers: { "accept-language": "zh-CN,zh;q=0.9,en;q=0.8" } });
  const { reach } = response; // the page's start's, its icon and cover held to it
  const final = response.url || new URL(target).href;
  const type = response.headers.get("content-type") ?? "";
  if (!response.ok) throw refusal(said("网页返回 {0}", response.status), { reason: "download" });
  if (!/html|xml/i.test(type)) {
    response.body?.cancel().catch(() => {});
    return { url: final, title: "", description: "", icon: null, cover: null };
  }
  const info = parseMeta(decodeHtml(await readLimited(response, 1.5 * 1024 * 1024), type), final);
  const save = async (address, stem) => {
    const bytes = await fetchImage(address, reach);
    try {
      return bytes ? await keep(bytes, stem) : null;
    } catch {
      return null; // no image the report keeps (an .ico, say)
    }
  };
  const [icon, cover] = await Promise.all([wantIcon ? save(info.icon, "bookmark-icon") : null, wantCover ? save(info.cover, "bookmark-cover") : null]);
  return { url: final, title: info.title, description: info.description, icon, cover };
}
