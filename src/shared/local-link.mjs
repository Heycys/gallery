// What of a page's links leads to the reader's own computer wherever a copy of the page is opened (5a-Q's rule, the view copy's:
// src/render/kit/ui.js serializableHtml; 5a-O, a Gallery document exported alone: src/server/gallery-export.mjs): the one rule
// both go by, so that a file given to another holds no path of this computer and no address of its Gallery, which lead nowhere
// on theirs, or to their own. Taken out, the link's words kept, as a link to another document is.
// An href is judged as a browser reads it (urlText, the URL standard's), so that one written to slip past a rule of its
// characters (a tab or a line break inside "file:", a control character before it: fi&#10;le:, &#1;file:) is judged by what
// it opens, and one with no scheme of its own (//host/…) by the address it opens (withScheme): what the rule says of a link is
// the same wherever it is asked (5a-O's review).

const GALLERY_PATH = /^\/(?:generated\/|~|__gallery\/|[a-z0-9]+(?:-[a-z0-9]+)*\/(?:doc|report)\.html$)/i;

/**
 * `href` as a browser reads it before anything else (the URL standard's basic URL parser): its leading and trailing C0 control
 * characters and spaces (U+0000 to U+0020) off, each tab and line break in it (U+0009, U+000A, U+000D) taken out; any other
 * whitespace at its ends off too (String.prototype.trim: a few more links judged, none fewer).
 * @param {string} href
 */
export const urlText = (href) => String(href ?? "").replace(/[\t\n\r]/g, "").replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, "").trim();

/**
 * Whether host `name` (a URL's hostname as the URL parser writes it: an IPv4 address in four decimal parts, an IPv6 one in
 * brackets compressed, a name in lower case) is this computer: localhost and any name under it (a.localhost; a last dot
 * too, localhost.), the loopback addresses (127.x.x.x, [::1], and either written as IPv6 holds IPv4: [::ffff:7f00:1],
 * [::7f00:1]) and the address that means every one of this computer's (0.0.0.0, [::], [::ffff:0:0]), which a browser opens
 * as this computer's.
 * @param {string} name
 */
export function ownHost(name) {
  const host = String(name ?? "").toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (/^127(?:\.\d{1,3}){3}$/.test(host) || host === "0.0.0.0") return true;
  return host === "[::1]" || host === "[::]" || /^\[::(?:ffff:)?(?:7f[0-9a-f]{2}:[0-9a-f]{1,4}|0:0)\]$/.test(host);
}

/**
 * Whether `href` (a link of the page) leads to the reader's own computer: a file: address, a path of a disk (C:\…, C:/…, C|/…,
 * which a copy opened from a disk reads as file:///C:/…; after two slashes too, //C:/…) or of a share of a network
 * (\\server\share\…, \\?\C:\…, //?/C:/…), a path after three slashes or more (///C:/…, ///127.0.0.1:8080/#…: file:///… from a
 * disk, the server's own on its page), a path from the root of the server that shows the page (/~fp-…/generated/…,
 * /generated/…: beside a copy on a disk, the disk's root), or Gallery's own address on this computer written whole (ownHost's, at any port: /#…, /generated/…, /~…,
 * /__gallery/…, /<slug>/doc.html; its path %-escaped or its slashes doubled the same), with a scheme or with none (//host/…:
 * withScheme). A path from the page's folder (../资料/x.pdf, a file beside the copy where it is carried) is none, nor a web
 * address, mailto:, a #block of the page, nor a server of this computer that is no Gallery's (http://localhost:3000/api, the
 * author's own). Judged as a browser reads it (urlText).
 * @param {string} href
 */
export function localLink(href) {
  const text = urlText(href);
  // Three slashes or more either way (///C:/Users/me/…, ///127.0.0.1:8080/#~fp-…): a copy opened from a disk reads it as file:///…,
  // the page Gallery serves as its own address; and a disk's path after two (//C:/…, //c|/…), which withScheme would make
  // http://c:/… of (5a-O's re-review).
  if (/^[\\/]{3}/.test(text) || /^[\\/]{2}[a-z][:|]/i.test(text)) return true;
  if (/^file:/i.test(text) || /^[a-z][:|][\\/]/i.test(text)) return true;
  // Two slashes either way, a backslash among them (a share: \\server\…, \/server, /\server), or a path of the system's that
  // starts so (\\?\…, //?/…, //./…).
  if (/^[\\/]{2}/.test(text) && (text.slice(0, 2).includes("\\") || /^..[?.][\\/]/.test(text))) return true;
  if (/^\/(?![/\\])/.test(text)) return true;
  const address = withScheme(text);
  if (!/^https?:/i.test(address)) return false;
  try {
    const url = new URL(address);
    if (!ownHost(url.hostname)) return false;
    const pathname = decodedPath(url.pathname).replace(/[\\/]{2,}/g, "/");
    return (pathname === "/" && url.hash.length > 1) || GALLERY_PATH.test(pathname);
  } catch {
    return false;
  }
}

// A URL's path with its %-escapes read (/%7Efp-… is /~fp-…, which a server routes the same), or as it is where one does not read.
const decodedPath = (pathname) => {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
};

/**
 * A link with no scheme of its own (//host/…) as the page read it, an http address (`protocol` the page's: "http:" or "https:"),
 * read as a browser reads it (urlText), never a share of the network a copy opened from a disk would read it as
 * (file://host/…); any other `href` as it is, and so a path of this computer's after two slashes (//C:/…, //c|/…, //?/…,
 * //./…: localLink's, which an http address of it would hide), so that a link is judged the same whether it is written so
 * first or asked of localLink as it is (src/render/kit/ui.js writes it first, 5a-O).
 * @param {string} href
 */
export const withScheme = (href, protocol = "http:") => {
  const text = urlText(href);
  return /^\/\/[^/\\]/.test(text) && !SYSTEM_PATH.test(text) ? `${protocol === "https:" ? "https:" : "http:"}${text}` : href;
};
const SYSTEM_PATH = /^[\\/]{2}(?:[a-z][:|]|[?.][\\/])/i;

// ---------- a link as an element: the address it opens, and what else it writes (5a-Q2's review) ----------

const XLINK = "http://www.w3.org/1999/xlink";
/** What a page's links are, as the browser follows them: an <a> with an href (an SVG one's xlink:href too) and an <area> with one. */
export const LINKS = "a[*|href], area[href]";
/** Whether an attribute (a DOM Attr) names an address as a link's href does: href, an SVG link's xlink:href, an attribute written xlink:href. */
export const hrefLike = (attribute) => attribute.localName === "href" || attribute.name.toLowerCase() === "xlink:href";

/**
 * The address a link element of the page opens (`link`: a DOM element LINKS names), as the browser reads it: its href, an SVG
 * link's xlink:href where it has none (an attribute written twice the parser kept the first of); null for none.
 * @param {Element} link
 */
export const hrefOf = (link) => link.getAttribute("href") ?? link.getAttributeNS(XLINK, "href");

/**
 * The attributes of `link` that name an address the browser does not open (hrefLike's but the one hrefOf reads: an SVG link's
 * xlink:href beside its href, an attribute written xlink:href on an HTML link), so that a copy of the page holds no address of
 * this computer there either.
 * @param {Element} link
 */
export function otherHrefs(link) {
  const own = link.hasAttribute("href") ? link.getAttributeNode("href") : link.getAttributeNodeNS(XLINK, "href");
  return [...link.attributes].filter((attribute) => attribute !== own && hrefLike(attribute));
}
