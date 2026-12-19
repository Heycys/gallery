import { iconKind } from "./emoji/icon-value.mjs";

// Web addresses as the workbench and the pages take them (docs/workbench.md "Web links"): an address checked (linkAddress,
// linkValue: http or https, 2048 characters at most, a title of 1 to 200), an icon an emoji or an icon of the 图标 tab
// (linkIcon), a site's own icon as a data: address (SITE_ICON_TYPES, SITE_ICON_BYTES: one a link.json holds, kept), the
// sandbox a web page's frame has (WEB_SANDBOX: the embed block's, an extension's entry with an address) and where the
// workbench frames one (webFrameAddress), whether an address is this Gallery's own (ownAddress). An extension's entries take
// their addresses and icons by these (./extension-sidebar.mjs). The same on the server, in the gallery command and in the
// workbench. A web link's folder of an old workspace (<slug>/link.json) is read by the migration (src/migrations/weblinks.mjs).

/** A web link's file in its folder (an old workspace's). */
export const LINK_FILE = "link.json";
const LINK_LIMITS = { url: 2048, title: 200 };
/** The largest site icon a link keeps, in bytes (its data: address holds them in base64). */
export const SITE_ICON_BYTES = 16 * 1024;
/** The media types of a site icon a link keeps. */
export const SITE_ICON_TYPES = ["image/png", "image/x-icon", "image/vnd.microsoft.icon", "image/svg+xml", "image/jpeg", "image/webp", "image/gif"];

/** Whether `value` is a site icon a link keeps: a base64 data: address of one of SITE_ICON_TYPES, SITE_ICON_BYTES at most. */
function isSiteIcon(value) {
  if (typeof value !== "string") return false;
  const match = /^data:([a-z+./-]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || !SITE_ICON_TYPES.includes(match[1])) return false;
  const bytes = (match[2].length * 3) / 4 - (match[2].endsWith("==") ? 2 : match[2].endsWith("=") ? 1 : 0);
  return bytes > 0 && bytes <= SITE_ICON_BYTES;
}

/**
 * The sandbox of a web page's frame, the embed block's and the sidebar's web link's: scripts, its own origin (a page of
 * another site, which can then not reach the workbench's), forms, popups that leave the sandbox. No navigation of the window
 * around it (5a-Q2's review: allow-top-navigation-by-user-activation let a link of the page's named _top, or a
 * script of it after the reader's click, take the workbench away, whatever it held unsaved): a link of the page's that names
 * _top does nothing, one of _blank opens a tab of its own; the reader opens the page itself by 在浏览器中打开.
 */
export const WEB_SANDBOX = "allow-scripts allow-popups allow-forms allow-same-origin allow-storage-access-by-user-activation allow-popups-to-escape-sandbox";
/** The sandbox of an HTML file's frame (an embed block's): scripts with no origin of its own, popups, forms, dialogs. */
export const FILE_SANDBOX = "allow-scripts allow-popups allow-forms allow-modals";

/**
 * Where the workbench shows web page `url` (a web link, an extension's entry with an address): a page of Gallery's own
 * that frames it (GET /__gallery/web-frame?url=…, src/server/web-frame.mjs), so that the workbench's own policy frames
 * Gallery's origin and the chart sandbox's alone (a document's frame that a meta refresh or its own navigation would take to
 * the web goes nowhere: docs/workbench.md "Web links", docs/render.md "The trusted page").
 */
export const webFrameAddress = (url) => `/__gallery/web-frame?url=${encodeURIComponent(String(url ?? ""))}`;

const tidy = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

/**
 * Address `value` as a link takes it: { url } (the URL's own spelling, a scheme written in) or
 * { refused, message } — "url" (no address), "scheme" (not http or https: javascript:, file:, data:…),
 * "long" (over 2048 characters). An address written without a scheme (example.com/a) is taken as https.
 */
export function linkAddress(value) {
  const written = tidy(value);
  if (!written) return { refused: "url", message: "网址不能是空的" };
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(written) ? written : `https://${written}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    return { refused: "url", message: "这不是一个网址" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { refused: "scheme", message: "只能链接 http 或 https 的网址" };
  if (!url.hostname) return { refused: "url", message: "这不是一个网址" };
  if (url.href.length > LINK_LIMITS.url) return { refused: "long", message: "网址太长了（最多 2048 个字符）" };
  return { url: url.href };
}

/** Whether `icon` is one a link takes: an emoji or an icon of the 图标 tab. */
export const linkIcon = (icon) => ["emoji", "glyph"].includes(iconKind(icon));

/**
 * A link's file as it is to be written: { value: { url, title, icon?, siteIcon? } } or { refused, message }
 * (linkAddress's, "title": empty or over 200 characters, "icon": no emoji nor icon of the 图标 tab). A site
 * icon that is none (isSiteIcon) is left out, never refused: the add never fails for it.
 */
export function linkValue({ url, title, icon = null, siteIcon = null }) {
  const address = linkAddress(url);
  if (address.refused) return address;
  const name = tidy(title);
  if (!name || name.length > LINK_LIMITS.title) return { refused: "title", message: "名称不能是空的，也不能超过 200 个字" };
  if (icon !== null && icon !== undefined && icon !== "" && !linkIcon(icon)) return { refused: "icon", message: "图标只能是表情或图标页签里的图标" };
  return { value: { url: address.url, title: name, ...(icon ? { icon } : {}), ...(isSiteIcon(siteIcon) ? { siteIcon } : {}) } };
}

/** What link.json's text says, as a link: { url, title, icon?, siteIcon? }, or null for a file that is no link (one written by hand wrong). */
export function readLinkText(text) {
  let value;
  try {
    value = JSON.parse(String(text).replace(/^﻿/, ""));
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const made = linkValue({ url: value.url, title: value.title, icon: linkIcon(value.icon) ? value.icon : null, siteIcon: value.siteIcon });
  return made.value ?? null;
}

/**
 * Whether address `url` is this Gallery's own (`port` its server's): the workbench's host by any of
 * its names (127.0.0.1, localhost, ::1) and port. A link there is refused: framed with the sandbox's
 * allow-same-origin and scripts, the workbench's own page could reach the workbench.
 */
export function ownAddress(url, port) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const given = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
  return ["127.0.0.1", "localhost", "::1", "0.0.0.0"].includes(host) && String(port) === given;
}
