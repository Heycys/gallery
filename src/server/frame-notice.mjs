import { randomBytes } from "node:crypto";
import { escapeMarkup } from "../shared/escape.mjs";
import { fileLanguage, htmlLang, languageOf } from "../shared/file-language.mjs";
import { serve } from "../shared/http.mjs";
import { inLanguage, t } from "../shared/i18n/index.mjs";
import { framedFromAway } from "./request-guard.mjs";

// What a viewer that shows pages in a frame of its own sees of Gallery (VS Code's Simple Browser and its kin, Cursor's and
// Windsurf's: a vscode-webview:// page holding an iframe, its navigation Sec-Fetch-Site cross-site, Sec-Fetch-Dest iframe). Such a
// frame is refused as any other origin's (./request-guard.mjs framedFromAway; the rule not loosened, no switch: an editable page
// under a decoy frame is the security review of 0.2.0's, and 5a-A's L2); a navigation into it is answered with this notice in
// place of a line of JSON: that Gallery opens in a browser's tab alone, a link opening the same address in one, and the address
// to copy (a viewer may hold its frame to no new window: Simple Browser's iframe has no allow-popups, so its link does nothing
// there, and the notice points to the viewer's own Open in browser, which opens the address its bar holds, #fragment and all; the
// fragment that names a document, #~fp-<id>/<link>, never reaches a server, so the address to copy of a path / says it opens
// Gallery alone). The notice is no page of Gallery's: no script, no token, nothing of a document or a folder, only the address
// the frame itself asked for; and its CSP sandboxes it (an opaque origin), so that the tab its link opens is started as a site
// elsewhere starts it (Sec-Fetch-Site cross-site), never as Gallery's own origin. No frame-ancestors in it: a viewer's frame
// must be able to show it. docs/folders.md "Gallery's own origin".

/** Whether a request (its headers) is the navigation of a frame another origin's page holds (an iframe's or a frame's), which framedFromAway refuses. */
export function framedNavigation(headers = {}) {
  const dest = headers["sec-fetch-dest"];
  return headers["sec-fetch-mode"] === "navigate" && (dest === "iframe" || dest === "frame") && framedFromAway(headers);
}

/**
 * "zh" or "en": the language an Accept-Language header prefers (its tag of the highest q, the first of those, `*` and q=0 none),
 * Chinese for a tag that names it, English for any other; with no header, or none read, the language Gallery writes files in
 * (src/shared/file-language.mjs). A page with no script cannot read the UI's own choice (the browser keeps it, partitioned in a
 * frame besides).
 */
export function noticeLanguage(accept) {
  let best = null;
  let weight = 0;
  for (const part of String(accept ?? "").split(",")) {
    const [tag, ...parameters] = part.split(";").map((piece) => piece.trim());
    if (!tag || tag === "*") continue;
    const q = parameters.map((parameter) => /^q=([0-9.]+)$/i.exec(parameter)?.[1]).find((value) => value !== undefined);
    const quality = q === undefined ? 1 : Number(q);
    if (!(quality > weight)) continue;
    best = tag;
    weight = quality;
  }
  return best ? languageOf(best) : fileLanguage();
}

// The longest address the notice says; a longer one is said as the workbench's (/).
const LONGEST = 2000;

/** The address the notice opens: http://127.0.0.1:<port> with the path and query the request asked for (as toLoopback's), else /. */
export function noticeAddress(requested, port) {
  const origin = `http://127.0.0.1:${port}`;
  const raw = String(requested ?? "/");
  if (!raw.startsWith("/")) return `${origin}/`;
  try {
    const url = new URL(origin + raw);
    if (url.origin !== origin) return `${origin}/`;
    const address = `${origin}${url.pathname}${url.search}`;
    return address.length > LONGEST ? `${origin}/` : address;
  } catch {
    return `${origin}/`;
  }
}

/** Answers a framed navigation (framedNavigation) with the notice: 403, its words in the request's language. */
export function frameNotice(request, response, port = request.socket?.localPort) {
  const code = noticeLanguage(request.headers?.["accept-language"]);
  const words = inLanguage(code, () => ({
    title: t("Gallery 不能在这个窗口里打开"),
    body: t("这个窗口把 Gallery 放在了另一个程序的框里。为了不让别的网页借着框改你的文档，Gallery 只在浏览器的标签页里打开。"),
    open: t("在浏览器中打开"),
    viewer: t("在 VS Code、Cursor 的 Simple Browser 里，点它地址栏右边的「在浏览器中打开」（↗），它带着完整的地址。"),
    copy: t("或者把这个地址复制到浏览器："),
    // The workbench's address: a document the viewer was asked for is named after its #, which the server never hears.
    copyBare: t("或者把这个地址复制到浏览器（它只打开 Gallery，不带原地址 # 后面的文档）："),
  }));
  const said = noticeAddress(request.url, port);
  const bare = new URL(said).pathname === "/";
  const address = escapeMarkup(said);
  const nonce = randomBytes(16).toString("base64");
  const style = `:root { color-scheme: light dark; }
body { font: 15px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; color: #37352f; background: #fff; max-width: 34em; margin: 18vh auto 0; padding: 0 24px; text-align: center; }
h1 { font-size: 20px; font-weight: 600; margin: 0 0 8px; }
p { margin: 0 0 20px; }
.open { display: inline-block; padding: 6px 14px; border-radius: 6px; background: rgba(35,131,226,.14); color: #1a69bd; font-weight: 500; text-decoration: none; }
.open:hover { background: rgba(35,131,226,.22); }
.viewer, .copy { font-size: 13px; color: rgba(55,53,47,.65); }
.viewer { margin: 28px 0 12px; }
.address { display: block; margin-top: 2px; font: 13px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace; color: #37352f; word-break: break-all; user-select: all; }
@media (prefers-color-scheme: dark) {
  body { color: #d4d4d4; background: #191919; }
  .open { background: rgba(67,155,255,.24); color: #7ab8ff; }
  .open:hover { background: rgba(67,155,255,.34); }
  .viewer, .copy { color: rgba(255,255,255,.5); }
  .address { color: #d4d4d4; }
}`;
  const body = `<!doctype html><html lang="${htmlLang(code)}"><head><meta charset="utf-8"><title>Gallery</title>
<style nonce="${nonce}">${style}</style>
</head><body><h1>${escapeMarkup(words.title)}</h1><p>${escapeMarkup(words.body)}</p><p><a class="open" href="${address}" target="_blank" rel="noopener noreferrer">${escapeMarkup(words.open)}</a></p><p class="viewer">${escapeMarkup(words.viewer)}</p><p class="copy">${escapeMarkup(bare ? words.copyBare : words.copy)}<span class="address">${address}</span></p></body></html>`;
  return serve(response, {
    status: 403,
    type: "text/html; charset=utf-8",
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; sandbox allow-popups allow-popups-to-escape-sandbox`,
    },
    body,
  });
}
