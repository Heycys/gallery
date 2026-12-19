import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { parse } from "parse5";
import { SNAPSHOT_FORMATS } from "../core/snapshots.mjs";
import { countedText, lineCount } from "../formats/markdown/lines.mjs";
import { ASSETS, publicPathOf } from "../render/assets.mjs";
import { BUTTONS } from "../editor/page/look.mjs";
import { EMBED_PROTOCOL, EMBED_REASONS, EMBED_SCRIPT, EMBED_STREAM_SCRIPT, EMBED_SURFACE, EMBED_TEXT_SCRIPT, EMBED_VERSION, EMBED_VIEWS, embedPlace, hostOrigin } from "../shared/embed.mjs";
import { escapeAttribute, escapeText, scriptJson } from "../shared/escape.mjs";
import { fileLanguage, htmlLang } from "../shared/file-language.mjs";
import { formatById as formatRow, languageOf } from "../shared/format-rows.mjs";
import { EMBED_BUILT } from "../shared/host-capabilities.mjs";
import { attr } from "../shared/html-tree.mjs";
import { inLanguage, t } from "../shared/i18n/index.mjs";
import { kitPublicDirectory, vendorDirectory } from "../shared/paths.mjs";
import { problemOfV1 } from "../shared/embed-wire.mjs";
import { SNAPSHOT_KIND, contentProblem, nextGen, pageAbilities, pageFeatures, panelKey, snapshotContent } from "./embed-content.mjs";
import { DRAFT_MOST } from "./embed-drafts.mjs";
import { GRANT_ACTIONS, errorCode, isWorkspace, redactLine } from "./host-grants.mjs";
import { LOCAL_HOST } from "./host-registry.mjs";
import { refuseUpgrade } from "./push-socket.mjs";
import { snapshotPage, snapshotSourcePage, snapshotViews } from "./snapshot-page.mjs";
import { WINDOW_FIRST, createTextWindows, windowAsk, windowedOf } from "./embed-window.mjs";
import { NONCE_MARK } from "./trusted-page.mjs";

// The embed source (docs/embed.md "The embed and its two protocols"): a server of its own on this computer, 127.0.0.1 at
// a port the system gives, started as a host makes its first panel (./host-routes.mjs), that does one thing: it serves a
// snapshot's page, read only, to the window of a host that frames it, at an address of that panel's alone,
// /e/<capability>/…. Its origin is neither Gallery's nor a folder's: a page there reads nothing of Gallery's (no token, no
// cookie, no route of the main server answers it), and Gallery's main server keeps refusing every frame another origin makes of
// it (./request-guard.mjs framedFromAway, unchanged). It works as a local folder's content source does (./content-source.mjs):
//   - the capability: 18 random bytes for each panel, known to the host that made it alone; it answers nothing once the panel is
//     disposed (POST /__gallery/host/dispose), left unused PANEL_IDLE, pushed out past PANELS_MOST of its host's, the grant it was
//     made of gone (./host-grants.mjs), or the server stopped (no panel outlives the process). A request without a live one is
//     answered 404, as one for a path that is not there;
//   - each panel is one host's (./host-registry.mjs; the built-in one's for a panel of v1): it shows a snapshot as that host holds
//     it, that host alone disposes it, and what another host withdraws, however alike, leaves it as it is;
//   - a panel is a grant, a source, a view and a generation: the grant it was made of (none for one of v1), and the actions it
//     gives when its maker said them; the content source it shows its document from (./embed-content.mjs: a snapshot's, made of
//     the store for that host, unless its maker gives another), which alone is read for its page and its files, and is closed
//     with the panel; the view it is first shown in; the generation of its page (from 1, one more for each page sent: a reload,
//     the other view), which the page's data carries for the second protocol (src/shared/embed-wire.mjs gen);
//   - the Host header 127.0.0.1:<its port> exactly (a name made to point at 127.0.0.1 is refused); GET and HEAD alone; an Origin
//     header its own or none (another page's fetch of it is refused, as it would be unreadable anyway); never a service worker's script, never for an <embed> or <object> or a worker (Sec-Fetch-Dest); no CORS header, ever;
//     Cross-Origin-Resource-Policy: same-origin, Referrer-Policy: no-referrer;
//   - the page, /e/<capability>/ (the panel's view), …/rendered, …/source, …/raw and …/image (each document in a view of its
//     format's: a text's source, a data file's raw lines, a picture alone, a Markdown document either): to a frame or a window of its own (the host may
//     open it at the top: a view of its own whose messages its preload carries, which this version leaves to the host's side),
//     under the embed's policy (embedPolicy): its scripts its own origin's alone (no inline one: the trusted page's snippets are
//     taken out, never served), no fetch, nothing of the network, a form or a <base> of none, framed by the origin the host
//     declared for the panel alone (frame-ancestors). What runs is Gallery's: the kit's files the frozen page names
//     (/e/<capability>/kit/…, /vendor/…) and the page's script (/e/<capability>/embed.js: src/editor/page/embed-page.mjs, the
//     embed's messages); the document's own scripts never (its HTML blocks are grey lines: ./snapshot-page.mjs);
//   - the page's files (its pictures, /e/<capability>/r/<path>; the kit's, the page's script) to the page's own requests alone
//     (Sec-Fetch-Site same-origin), each of the kind it is (an image's, a script's, a style's, a font's); a picture the
//     snapshot's object for that path (./snapshot-store.mjs object: never another version's, never a disk's; a picture's snapshot
//     its own picture at its own path), nothing for one
//     withdrawn or not listed.
// The page carries what its script needs (a JSON script of data, which no policy runs): the panel's id, the host's origin, the
// snapshot's id and the host's reference of its version, the view, the source's text (a quote's excerpt and its lines), each
// unit's lines, the headings, and the words of its problems in the page's language; the protocols its page may speak (versions:
// [1, 2], a grant's panel [2] alone, whatever its host says first); and for the second protocol its generation
// (gen), the features it offers the host (features: ./embed-content.mjs pageFeatures, a page of a problem its ways on alone) and
// its document (doc: { provider, id, path, format, version, sha256 }, the source's, a page of a problem the first two alone), and
// `wire`: what the second protocol's ready says (session: its document's key hashed, opaque; abilities: ./embed-content.mjs
// pageAbilities, with save and without), a page of a problem's code (src/shared/embed-wire.mjs WIRE_PROBLEMS: evicted apart from
// missing), and the words of its problems, its ways on and its notes in the page's language. The first protocol's page reads of
// these its features alone (a quote said only where they offer one); a panel of the first protocol shows Markdown alone, as it did
// (any other format the page of a problem, unsupported). A data file's page carries where its records start (`records`: what a
// quote of its raw lines names), a picture's its path and size (`image`). A page asked for with ?lang=zh or ?lang=en (the second protocol's look) is made in that language, the panel's from
// then on; any other query is not read.
// A panel whose source changes (one with subscribe: a host's buffer, ./embed-content.mjs bufferContent) follows it (its page's
// data says `follows`): its page's policy lets it fetch of its own origin alone (connect-src 'self': the embed source, never Gallery's main server, another port),
// and /e/<capability>/fresh/<view> answers its page as it would be sent now, to the page's own fetch alone (Sec-Fetch-Site
// same-origin, Sec-Fetch-Dest empty), its generation not moved (the same page, its words of a newer version: what the page swaps in
// where the reader is as its host says `changed`, src/editor/page/embed-page/v2.mjs). A snapshot's panel never changes: its
// policy fetches nothing, and it has no such address.
// A grant's panel shows a text's source and a data file's raw lines on the text surface (docs/folders.md "Editing in the embed"):
// its page is the lines page as before (what shows when the surface does not load, and what a page of v1 shows), and its data
// names the surface's entry (/e/<capability>/kit/surface/surface.js: the kit's CodeMirror, src/render/surface-build.mjs, each of
// its chunks at the same address, to the page's own requests for a script alone), the text page's module
// (/e/<capability>/embed-text.js: src/editor/page/embed-text.mjs, which the page's script imports) and the language its lines are
// colored as (src/shared/format-rows.mjs languageOf), with its words (the find bar's, the cards'): the page holds no table of words.
// It edits where its grant, its source and its document let it (`edit`: src/shared/host-capabilities.mjs effective's, a buffer's
// source of Markdown, a text or code up to 2 MB, its saves the host's to take: the second protocol's save, receipt and read) and
// its host agreed to save. Such a panel's page alone fetches of its own origin besides a following one's (connect-src 'self'): its
// recovery draft (/e/<capability>/draft: PUT, GET, DELETE, ./embed-drafts.mjs: the reader's words its host has not taken, kept on
// this computer by the panel's document's key, which a panel of another host, workspace or document never reads), to its own fetch
// alone (its origin's Origin, Sec-Fetch-Site same-origin, JSON of DRAFT_MOST bytes of words at most); a snapshot's page fetches
// nothing still (connect-src 'none'), script-src 'self' and nosniff as ever.
// A grant's panel of a large text (past EMBED_LIMITS.edit, 2 MB, up to EMBED_LIMITS.window, 20 MB: a text's source, a data file's
// raw lines, a Markdown document past 2 MB as its source) is shown read only a window of lines at a time (docs/folders.md "A large
// text in the embed"; ./embed-window.mjs): its page (`windowed` in its data) is sent with its first lines alone (the lines page of
// them, what shows when its module does not load), never its text, and names the windowed page's module (/e/<capability>/
// embed-stream.js: src/editor/page/embed-stream.mjs, the folders' stream page over the embed's window, no CodeMirror, no
// renderer), which asks /e/<capability>/window for its lines as the reader scrolls: ?from=<line, from 0>&count=<1 to 400> (&whole=1:
// whole lines, a quote's) or ?offset=<UTF-16 offset> (the line it is on), &v=<the version's SHA-256> the version the page shows; each
// number in decimal digits, `from` within the lines, `offset` within the text, a key of none or twice refused (400), a version that
// is not the source's now refused (409 changed: the page takes the newer one in as the host says `changed`). To the page's own
// fetch alone (Sec-Fetch-Site same-origin, Sec-Fetch-Dest empty), of the panel's own content source alone, its answer JSON under
// default-src 'none'. Such a page alone of a snapshot's fetches of its own origin (connect-src 'self'); the index of each version
// (where every 128th line starts: no word of it) is the embed source's, the words read again of the source at each window; the
// generation of the lines a window gives is the panel's own (one more as its words are seen to change, an undo's too: linesGen).

/**
 * The embed page's policy: scripts of its own origin alone, nothing fetched (`follows`: of its own origin alone, a page whose source
 * changes; `socket`: and the WebSocket of its own origin, a file panel's stream, ./embed-file.mjs: said as it is, a browser that
 * reads no ws: in 'self' never refusing it), framed by `ancestor` (the host's origin) alone.
 */
export const embedPolicy = (ancestor, { follows = false, socket = null } = {}) => [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'",
  `connect-src ${follows ? `'self'${socket ? ` ${socket}` : ""}` : "'none'"}`, `frame-ancestors ${ancestor}`, "base-uri 'none'", "form-action 'none'",
].join("; ");
/** Whether a panel's content source changes (has subscribe): its page follows it (above). */
const follows = (content) => typeof content?.subscribe === "function";
/** The policy of everything else it serves (a picture opened by its address shows as a picture, an SVG runs nothing). */
const FILE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
/** What a request is for (Sec-Fetch-Dest) that the embed source never answers. */
export const EMBED_REFUSED_DESTS = new Set(["embed", "object", "worker", "sharedworker", "serviceworker", "fencedframe", "webidentity", "audioworklet", "paintworklet"]);
/** What a page is served to: a window of its own, a frame, a browser (or a host's process) that says nothing. */
const PAGE_DESTS = new Set(["document", "iframe", "frame"]);
/** A panel left unused this long (ms) answers nothing more: the host makes it again. */
export const PANEL_IDLE = 12 * 60 * 60 * 1000;
/** One host's panels at once at most: past it the one of its used longest ago goes, never another host's. */
export const PANELS_MOST = 64;
const CAPABILITY = /^[A-Za-z0-9_-]{24}$/;
/**
 * The views a panel's page is asked for by its address (/e/<capability>/<view>): the first protocol's two, and the one view of a
 * data file's raw lines and of a picture, which a page of theirs loads itself again at (another language). Each document is shown
 * in a view of its own format's (./snapshot-page.mjs snapshotViews), whichever is asked.
 */
const PAGE_VIEWS = Object.freeze([...EMBED_VIEWS, "raw", "image"]);

/** The kit's files a snapshot's page may load, by their path under a panel's address ("kit/report.css", "vendor/katex/…"). */
function kitFilesOf({ kit, vendor }) {
  const files = new Map();
  for (const asset of ASSETS) {
    if (asset.frame) continue;
    const served = publicPathOf(asset).slice(1);
    files.set(served, asset.file ? path.join(kit, asset.file) : path.join(vendor, ...asset.vendor.path.split("/").slice(2)));
  }
  return files;
}
const KATEX_FONT = /^vendor\/katex\/fonts\/(KaTeX_[A-Za-z0-9_-]+\.woff2)$/;
// A file of the text surface's folder (its entry, its languages, its chunks: names of letters, digits, _ and -, then .js).
const SURFACE_FILE = /^kit\/surface\/([A-Za-z0-9_-]{1,80}\.js)$/;
// The largest body of a draft's write: its words and the words they were typed over (DRAFT_MOST bytes of UTF-8 each) as JSON
// escapes them, a control character six.
const DRAFT_BODY = 12 * DRAFT_MOST + 4096;

// A request's body, `most` bytes at most: { text } or { too }.
function bodyOf(request, most) {
  if (Number(request.headers["content-length"]) > most) {
    request.resume();
    return Promise.resolve({ too: true });
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let over = false;
    request.on("data", (chunk) => {
      if (over) return;
      size += chunk.length;
      if (size > most) {
        over = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(over ? { too: true } : { text: Buffer.concat(chunks).toString("utf8") }));
    request.on("error", reject);
  });
}
const FILE_KINDS = { ".js": ["text/javascript; charset=utf-8", "script"], ".css": ["text/css; charset=utf-8", "style"], ".woff2": ["font/woff2", "font"] };

// The parts of a path of a request past /e/<capability>/r/, decoded: a snapshot's path (src/core/snapshots.mjs: its portable
// rule is the store's to apply), or null for one that does not decode or names nothing.
function requestedPath(rest) {
  if (typeof rest !== "string" || !rest || rest.length > 4096) return null;
  try {
    const parts = rest.split("/").map((part) => decodeURIComponent(part));
    return parts.every(Boolean) ? parts.join("/") : null;
  } catch {
    return null;
  }
}
const encodedPath = (relative) => relative.split("/").map(encodeURIComponent).join("/");

/**
 * A snapshot's page (./snapshot-page.mjs) as the embed serves it: every script but those `kept` (the kit's files the page names
 * at the panel's address) taken out, with every <meta http-equiv> and <base>; no nonce left on anything (the trusted page's mark
 * is never served: it would let a document's words be given the nonce of a page of Gallery's own origin); `language` on the root
 * (the kit's words); `tail` (the page's data, its style, its script) last in its body.
 */
export function embedHtml(html, { kept, language, tail }) {
  const edits = [];
  const remove = (node) => {
    const at = node.sourceCodeLocation;
    if (at) edits.push({ start: at.startOffset, end: at.endOffset, text: "" });
  };
  let root = null;
  let body = null;
  const walk = (node) => {
    for (const child of node.childNodes ?? []) {
      const name = child.tagName;
      if (name === "html") root = child;
      if (name === "body") body = child;
      if (name === "script") {
        const src = attr(child, "src");
        if (src === undefined || !kept.has(src) || attr(child, "type") !== undefined) {
          remove(child);
          continue;
        }
      }
      if ((name === "meta" && attr(child, "http-equiv") !== undefined) || name === "base") {
        remove(child);
        continue;
      }
      const nonce = child.sourceCodeLocation?.attrs?.nonce;
      if (nonce) edits.push({ start: nonce.startOffset, end: nonce.endOffset, text: "" });
      walk(child);
      if (child.content) walk(child.content);
    }
  };
  walk(parse(html, { sourceCodeLocationInfo: true }));
  const rootTag = root?.sourceCodeLocation?.startTag;
  if (rootTag) edits.push({ start: rootTag.endOffset - 1, end: rootTag.endOffset - 1, text: ` data-ge-language="${escapeAttribute(language)}"` });
  const end = body?.sourceCodeLocation?.endTag?.startOffset ?? html.length;
  edits.push({ start: end, end, text: tail });
  let out = html;
  for (const { start, end: stop, text } of edits.sort((a, b) => b.start - a.start || b.end - a.end)) out = out.slice(0, start) + text + out.slice(stop);
  // (A nonce attribute is the parser's to find; its mark, wherever else it might stand, goes too.)
  return out.replaceAll(NONCE_MARK, "");
}

// What the page shows of a reveal, of a problem and its ways on, and of a quote found again (its own style, which the policy lets
// in). Its theme is the root's data-embed-theme (src/editor/page/embed-page/view.mjs: the host's look, else the system's), the
// system's before the page's script runs. Buttons are flat: no border, a light fill as the pointer is over them; the first way on
// a pale blue.
const EMBED_STYLE = `<style>
  :root { --embed-tx: #37352f; --embed-tx2: #787774; --embed-bg: #ffffff; --embed-hover: rgba(55, 53, 47, 0.08); --embed-press: rgba(55, 53, 47, 0.14); --embed-pri: rgba(35, 131, 226, 0.14); --embed-pri-hover: rgba(35, 131, 226, 0.22); --embed-pri-press: rgba(35, 131, 226, 0.30); --embed-pri-tx: #1a69bd; --embed-mark: rgba(35, 131, 226, 0.14); --embed-card: 0 4px 16px rgba(15, 15, 15, 0.10), 0 0 0 1px rgba(15, 15, 15, 0.05); }
  :root[data-embed-theme="dark"] { --embed-tx: #d4d4d4; --embed-tx2: #9b9b9b; --embed-bg: #252525; --embed-hover: rgba(255, 255, 255, 0.08); --embed-press: rgba(255, 255, 255, 0.14); --embed-pri: rgba(67, 155, 255, 0.24); --embed-pri-hover: rgba(67, 155, 255, 0.34); --embed-pri-press: rgba(67, 155, 255, 0.44); --embed-pri-tx: #7ab8ff; --embed-mark: rgba(82, 156, 240, 0.2); --embed-card: 0 4px 16px rgba(0, 0, 0, 0.40), 0 0 0 1px rgba(255, 255, 255, 0.08); }
  @media (prefers-color-scheme: dark) { :root:not([data-embed-theme]) { --embed-tx: #d4d4d4; --embed-tx2: #9b9b9b; --embed-bg: #252525; --embed-hover: rgba(255, 255, 255, 0.08); --embed-mark: rgba(82, 156, 240, 0.2); } :root:not([data-embed-theme]):has(.embed-problem) { background: #191919; } }
  :root[data-embed-theme="light"]:has(.embed-problem) { background: #ffffff; color-scheme: light; }
  :root[data-embed-theme="dark"]:has(.embed-problem) { background: #191919; color-scheme: dark; }
  [data-embed-reveal] { scroll-margin-top: 48px; background-color: var(--embed-mark); border-radius: 4px; transition: background-color 600ms ease; }
  [data-embed-reveal="faded"] { background-color: transparent; }
  .embed-problem { max-width: 520px; margin: 18vh auto 0; padding: 0 24px; font: 14px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; color: var(--embed-tx2); text-align: center; }
  .embed-problem p { margin: 0; }
  .embed-ways { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin-top: 14px; }
  .embed-way { appearance: none; border: 0; margin: 0; height: 28px; padding: 0 10px; border-radius: 6px; background: transparent; color: var(--embed-tx); font: 14px/28px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; white-space: nowrap; cursor: pointer; }
  .embed-way:hover, .embed-way:focus-visible { background: var(--embed-hover); outline: none; }
  .embed-way:active { background: var(--embed-press); }
  .embed-way[data-primary] { background: var(--embed-pri); color: var(--embed-pri-tx); font-weight: 500; }
  .embed-way[data-primary]:hover, .embed-way[data-primary]:focus-visible { background: var(--embed-pri-hover); }
  .embed-way[data-primary]:active { background: var(--embed-pri-press); }
  .embed-note { position: fixed; top: 10px; left: 0; right: 0; margin: 0 auto; width: max-content; z-index: 10; box-sizing: border-box; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; max-width: calc(100vw - 20px); padding: 6px 6px 6px 14px; border-radius: 10px; background: var(--embed-bg); color: var(--embed-tx); box-shadow: var(--embed-card); font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
  .embed-note-text { margin-right: 6px; }
  .embed-note .embed-way { height: 26px; line-height: 26px; padding: 0 8px; font-size: 13px; }
  .embed-note .embed-note-close { color: var(--embed-tx2); }
</style>`;

// The words of a page's problems, in its language (the page's script shows them: it holds no table of words).
const problemWords = (language) => inLanguage(language, () => ({
  digest: t("这不是宿主要显示的那个版本，没有显示。"),
  revoked: t("这个版本已被撤回，不能再显示。"),
  missing: t("找不到这个版本。"),
  "too-large": t("这个版本太大，不能在这里显示。"),
  unsupported: t("这种格式还不能在这里显示。"),
}));

// The second protocol's words, in the page's language: each problem's (src/shared/embed-wire.mjs WIRE_PROBLEMS; those of the
// first protocol's reasons its words), each way on's, and the notes of a quote found again. The page holds no table of words.
const pageWords = (language) => inLanguage(language, () => ({
  problems: {
    "version-mismatch": t("引用的不是这一版。"), missing: t("找不到这个版本。"), evicted: t("这个版本已被清理，需要宿主重新提供。"),
    "resource-missing": t("这份文档用到的文件找不到了。"), revoked: t("这个版本已被撤回，不能再显示。"), expired: t("这个面板的授权已过期。"),
    forbidden: t("宿主没有授权显示这份文档。"), unsupported: t("这种格式还不能在这里显示。"), "too-large": t("这个版本太大，不能在这里显示。"),
    timeout: t("等了太久没有回应。"), disconnected: t("和 Gallery 的连接断了。"), busy: t("面板还没准备好，请稍后再试。"),
    conflict: t("文档在别处改了，和这里的修改有冲突。"), "not-writer": t("现在由别的窗口编辑这份文档，这里只能看。"), internal: t("出了点问题，这里显示不了。"),
  },
  actions: {
    reload: t("重新载入"), reprovide: t("重新提供"), reconnect: t("重新连接"), "view-source": t("查看源码"), "copy-reference": t("复制引用"),
    "open-externally": t("用默认程序打开"), "open-in-gallery": t("在 Gallery 里打开"), "request-grant": t("重新申请授权"), "open-version": t("打开那个版本"),
    relocate: t("重新定位"), "keep-mine": t("保留我的"), "take-theirs": t("用对方的"), "copy-mine": t("复制我的"), "save-as": t("另存为文件"),
    copy: t("编辑副本"), apply: t("应用到工作区"),
  },
  notes: {
    ambiguous: t("引用的字在这一版里有 {0} 处，选一处："), lost: t("引用的字在这一版里找不到了。"), line: t("第 {0} 行@candidate"), lines: t("第 {0}–{1} 行"),
    close: t("关闭"), copied: t("已复制"), version: t("版本 {0}"), revoked: t("这个面板的授权已收回，不能再显示。"),
    large: t("这一版太大，这里不能重新定位引用。"),
  },
}));
// The text page's words, in the page's language (src/editor/page/embed-text.mjs shows them: it holds no table of words): the find
// bar's (CodeMirror's phrases, as a folder's text page says them), its cards' and its notes'.
const textWords = (language) => inLanguage(language, () => ({
  phrases: {
    Find: t("查找"), Replace: t("替换为"), next: t("下一个"), previous: t("上一个"), "match case": t("区分大小写"), regexp: t("正则表达式"),
    "by word": t("全词匹配"), replace: t("替换"), "replace all": t("全部替换"), close: t("关闭"), "Go to line": t("跳到行"), go: t("跳转"),
    "current match": t("当前匹配"), "on line": t("行号"), "replaced match on line $": t("替换了第 $ 行的匹配"), "replaced $ matches": t("替换了 $ 处匹配"),
    "Control character": t("控制字符"), "Selection deleted": t("已删除选中内容"),
  },
  cards: {
    conflicts: t("{0} 处冲突", 1), unsaved: t("没有保存"), label: t("冲突"),
    conflict: t("宿主那边的这份文档在你改的时候被改过了，你后来的改动还没有交给宿主。"),
    lines: t("两边都改了这几行（按你这边的行号）：第 {0} 行。"), linesMore: t("两边都改了这几行（按你这边的行号）：第 {0} 行，还有 {1} 处。"), and: t("、"),
    mine: t("你的版本"), theirs: t("宿主的版本"),
    conflictNote: t("保留你的：两边都改了的行用你的，宿主在别处改的留着。用对方的：先把你的全文存成恢复草稿，再显示宿主现在的内容。"),
    refused: t("宿主没有接受这次修改。"), refusedWhy: t("宿主没有接受这次修改：{0}"), unfit: t("这一处改动没法照原样交给宿主，没有交出去。"),
    waiting: t("宿主还没有回应，稍后自动再试。"),
    unkept: t("恢复草稿没有存成：先复制你的字，再用对方的；或者保留你的、再存一次。"),
    keepMine: t("保留我的、再存一次"), retry: t("再试一次"), takeTheirs: t("用对方的"), copyMine: t("复制我的"), copied: t("已复制"),
    putBack: t("放回了上次没有交给宿主的改动。"),
    // Withdrawn with the reader's words, and a draft of other words found as the page opened (H16).
    revoked: t("这个面板的授权已收回，这些改动没有存进去，也不会再存。可以复制，或者另存为文件。"),
    revokedSent: t("最后发出的那次保存没有等到回应，可能已经存进去了。"),
    saveAs: t("另存为文件"), fileName: t("{0}（没写进文件的改动 {1}）{2}"),
    recoverTitle: t("上次没保存的改动"),
    recovered: t("上次关掉时有改动没有存进去。之后这份文档又被改过，所以没有自动放回。"),
    draftMine: t("你上次的草稿"), draftNow: t("现在的版本"),
    recoverNote: t("用我的草稿：把你上次改的放进现在的版本，别人之后在别处改的留着，两边都改了的行用你的；当作你的修改保存，可以撤销。保留现在的：删掉这份草稿。"),
    recoverNoteWhole: t("用我的草稿：把草稿的全文放进来，每一处不同（包括没有列出的）都会换成草稿里的样子；当作你的修改保存，可以撤销。保留现在的：删掉这份草稿。"),
    recoverNoteKeep: t("可以复制草稿，或者另存为文件。保留现在的：删掉这份草稿。"),
    recoverMore: t("还有 {0} 处不同没有列出。"), recoverBoth: t("有 {0} 处你和别人都改了，用我的草稿会用你的。"),
    useDraft: t("用我的草稿"), keepNow: t("保留现在的"), copyDraft: t("复制草稿"),
  },
}));

// A panel's session as the second protocol says it: its document's key (./embed-content.mjs panelKey), hashed, opaque.
const sessionOf = (panel) => createHash("sha256").update(panel.key).digest("base64url").slice(0, 43);

/** The page that says why a panel shows nothing (`reason`, EMBED_REASONS): its words, and its script, which says it to the host as it asks. */
function problemPage({ reason, code = null, config, prefix, language }) {
  const words = problemWords(language);
  const shown = (code && pageWords(language).problems[code]) || words[reason] || words.missing;
  return `<!doctype html>
<html lang="${escapeAttribute(htmlLang(language))}" data-ge-language="${escapeAttribute(language)}"><head><meta charset="utf-8"><title>Gallery</title>
<meta name="color-scheme" content="light dark">${EMBED_STYLE}</head>
<body><main class="embed-problem"><p>${escapeText(shown)}</p></main>
<script type="application/json" id="gallery-embed">${scriptJson({ ...config, problem: reason, words })}</script>
<script src="${escapeAttribute(`${prefix}${EMBED_SCRIPT}`)}"></script>
</body></html>
`;
}

/**
 * The embed source over snapshot store `store` (./snapshot-store.mjs: a panel of a snapshot reads it through its content source,
 * ./embed-content.mjs snapshotContent). Options: `language()` the pages' language by default ("zh" or "en": Gallery's file
 * language); `files` where the kit's built files are ({ kit, vendor }, the package's by default) and the page's script (`bridge`:
 * kit/embed.js; `text`: kit/embed-text.js; `stream`: kit/embed-stream.js); `granted(host, grant)` whether a panel's grant still holds, asked at every request of it
 * (./host-grants.mjs use); `drafts` the panels' recovery drafts (./embed-drafts.mjs createEmbedDrafts: none, no panel keeps one);
 * `now()`, `idle` (PANEL_IDLE), `most` (PANELS_MOST): the tests'. Returns { open, dispose, revoked, closeGrants, closeHost,
 * panelsOf, has, describe, handle (the tests'), origin, port, close }.
 */
export function createEmbedSource({ store, granted = () => false, drafts = null, language = () => fileLanguage(), files = {}, now = () => Date.now(), idle = PANEL_IDLE, most = PANELS_MOST, logger = console, fileRoutes = null, applyRoutes = null }) {
  const kit = files.kit ?? kitPublicDirectory;
  const vendor = files.vendor ?? vendorDirectory;
  const bridge = files.bridge ?? path.join(kit, EMBED_SCRIPT);
  const textModule = files.text ?? path.join(kit, EMBED_TEXT_SCRIPT);
  const streamModule = files.stream ?? path.join(kit, EMBED_STREAM_SCRIPT);
  // The indexes of the large texts the panels show, by version (./embed-window.mjs: shared by the panels of one version).
  const windows = createTextWindows();
  const kitFiles = kitFilesOf({ kit, vendor });
  // capability -> { id, capability, host, grant, actions, key, content, origin, view, gen, place, language, used, gone, lines (its
  // large text's generation: linesGen below), windowed (its page last sent the windowed one: a file's routes, ./embed-file.mjs,
  // read and write nothing of it) }
  const panels = new Map();
  const capabilities = new Map(); // panel id -> capability
  let server = null;
  let port = 0;
  const upgraded = new Set(); // the sockets of its streams (WebSockets: the server's close waits for them, closeAllConnections knows them not)
  let starting = null;
  let closed = false;

  // A panel's content source let go (its close, whatever it answers: a source's fault is logged, never the reader's).
  const release = (content) => {
    const failed = (error) => logger.warn?.(redactLine(`[gallery] the embed source, a content source's close: ${errorCode(error)}`));
    try {
      Promise.resolve(content.close()).catch(failed);
    } catch (error) {
      failed(error);
    }
  };
  const drop = (panel) => {
    panels.delete(panel.capability);
    capabilities.delete(panel.id);
    release(panel.content);
  };
  // Whether panel `panel` still answers: used within `idle`, and its grant (one of v1 has none) holding.
  const alive = (panel) => now() - panel.used <= idle && (panel.grant === null || granted(panel.host, panel.grant));
  // The live panel of a capability written in an address, or null (none, disposed, left unused past `idle`, its grant gone).
  const panelOf = (given) => {
    if (!CAPABILITY.test(given)) return null;
    const asked = Buffer.from(given);
    for (const [capability, panel] of panels) {
      const kept = Buffer.from(capability);
      if (kept.length !== asked.length || !timingSafeEqual(kept, asked)) continue;
      if (!alive(panel)) {
        drop(panel);
        return null;
      }
      panel.used = now();
      return panel;
    }
    return null;
  };

  // A file's panels (./embed-file.mjs, H14): their own requests and their writers, answered by the file routes (`fileRoutes`).
  fileRoutes?.attach({ get port() { return port; }, panelOf, live: (panel) => panels.get(panel.capability) === panel && alive(panel), has: (id) => capabilities.has(id), panelById: (id) => panels.get(capabilities.get(id)) ?? null });
  // 应用到工作区 (./embed-apply.mjs, H15): a snapshot panel's target, its card's data and its confirm, answered by `applyRoutes`.
  applyRoutes?.attach({ get port() { return port; }, panelOf, live: (panel) => panels.get(panel.capability) === panel && alive(panel), has: (id) => capabilities.has(id), panelById: (id) => panels.get(capabilities.get(id)) ?? null });

  const plain = (response, status, text) => {
    response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'", "Cross-Origin-Resource-Policy": "same-origin", "Referrer-Policy": "no-referrer" });
    response.end(text);
  };
  const own = { "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin", "Referrer-Policy": "no-referrer", "X-DNS-Prefetch-Control": "off", "Cache-Control": "no-store" };
  const send = (request, response, type, body, headers = {}) => {
    response.writeHead(200, { ...own, "Content-Type": type, "Content-Length": body.length, ...headers });
    response.end(request.method === "HEAD" ? undefined : body);
  };

  // The panel's page in `view` (rendered or source), or the page of its problem, made of what its content source reads alone. Its
  // generation is taken as the page is sent, once nothing more is waited on (so the page sent last is the newest): one more than
  // the page before for a GET, a HEAD's the one a GET would be given and none spent; `fresh` (a following page's fetch of it as it
  // is now, above) the page's own, none spent.
  // `apply`: the card of 应用到工作区 (./embed-apply.mjs pageData) beside the page's data, the page fetching of its own origin (its confirm).
  async function page(request, response, panel, view, { fresh = false, apply = null } = {}) {
    const prefix = `/e/${panel.capability}/`;
    const { content } = panel;
    // (versions: the protocols its page may speak. A grant's panel the second alone: the first knows no grant to hold it to.)
    const config = { protocol: EMBED_PROTOCOL, v: EMBED_VERSION, panel: panel.id, host: panel.origin, base: prefix, snapshot: content.kind === SNAPSHOT_KIND ? content.doc.id : null, versions: panel.grant === null ? [1, 2] : [2], ...(follows(content) ? { follows: true } : {}) };
    // (A file's panel: its stream a WebSocket of its own origin, ./embed-file.mjs.)
    const socket = fileRoutes?.socket(panel) ?? null;
    const policy = embedPolicy(panel.origin, { follows: follows(content), socket });
    const gen = () => (fresh ? Math.max(1, panel.gen) : request.method === "GET" ? (panel.gen = nextGen(panel.gen)) : nextGen(panel.gen));
    // (A page of a problem: the first protocol's reason, and the second's code, where it says more: an evicted snapshot.)
    const problem = (reason, code = problemOfV1(reason)) => {
      const said = { ...config, gen: gen(), features: pageFeatures({ kind: content.kind }), doc: { provider: content.doc.provider, id: content.doc.id }, wire: { session: sessionOf(panel), code, words: pageWords(panel.language) } };
      return send(request, response, "text/html; charset=utf-8", Buffer.from(problemPage({ reason, code, config: said, prefix, language: panel.language })), { "Content-Security-Policy": policy });
    };
    if (panel.gone) return problem(panel.gone);
    // A grant's panel of a large text: its windowed page (below), its text never read whole.
    if (panel.grant !== null) {
      const now = await content.meta();
      if (now?.ok && Object.hasOwn(SNAPSHOT_FORMATS, now.format) && windowedOf(now)) return windowedPage({ request, response, panel, meta: now, config, gen, problem });
    }
    const read = await content.read();
    if (!read?.ok) return problem(EMBED_REASONS.includes(read?.reason) ? read.reason : "missing", read?.reason === "evicted" ? "evicted" : undefined);
    const { meta, text } = read;
    // (A panel of v1's: Markdown alone, as the first protocol has it; a grant's: every format a snapshot takes.)
    if (!Object.hasOwn(SNAPSHOT_FORMATS, meta.format) || (panel.grant === null && meta.format !== "markdown")) return problem("unsupported");
    const kitAddress = (asset) => `${prefix}${publicPathOf(asset).slice(1)}`;
    const address = (relative) => `${prefix}r/${encodedPath(relative)}`;
    const made = await snapshotPage({ read, view, lang: panel.language, kit: kitAddress, address });
    // The source view's units and headings (a reveal of a heading, a place by its block) are the rendered view's.
    const facts = made.view === "source" && !made.fallback && snapshotViews(meta.format).includes("rendered") ? await snapshotPage({ read, view: "rendered", lang: panel.language, kit: kitAddress, address }) : made;
    // (Disposed or withdrawn while its page was made: nothing of the document goes out after the host was told so.)
    if (panels.get(panel.capability) !== panel) return plain(response, 404, "Not found");
    if (panel.gone) return problem(panel.gone);
    const { md } = countedText(text);
    const kept = new Set(ASSETS.filter((asset) => !asset.frame && publicPathOf(asset).endsWith(".js")).map(kitAddress));
    const wire = wireOf(panel, meta);
    const surface = textSurface(panel, made, meta, text, wire);
    const data = {
      ...config, gen: gen(), features: pageFeatures({ kind: content.kind, meta, actions: panel.actions }),
      doc: { provider: content.doc.provider, id: content.doc.id, path: meta.path, format: meta.format, version: meta.version, sha256: meta.sha256 },
      artifact: { ...(meta.artifact ?? {}) }, view: made.view, fallback: made.fallback ?? null, lang: panel.language, md, count: lineCount(md),
      lines: facts.view === "rendered" ? facts.lines : [], headings: facts.view === "rendered" ? facts.headings.map(({ id, depth, text: words, anchor }) => ({ id, depth, text: words, anchor })) : [],
      header: facts.view === "rendered" ? facts.header ?? null : null, place: panel.place, words: problemWords(panel.language),
      wire,
      // (A data file's records, where each starts: what its raw view's quote names; a picture's path and size: what it quotes.)
      ...(made.records ? { records: made.records } : {}), ...(made.image ? { image: made.image } : {}),
      ...(surface ?? {}),
      // (A file's panel, ./embed-file.mjs: its version as the DocumentService says it, whether it edits and writes, its words.)
      ...(read.gallery && fileRoutes ? fileRoutes.pageData(panel, read, surface, panel.language) : {}),
      // (The card's page writes, once the reader confirms: it offers save, which its `saved { state: "versioned" }` is of.)
      ...(apply ? { apply, features: [...new Set([...pageFeatures({ kind: content.kind, meta, actions: panel.actions }), "save"])] } : {}),
    };
    // (A text page's look: the editor's buttons, which its cards read; its palette the lines page's own, look.mjs TOKENS.)
    const look = surface ? `<style>${BUTTONS}</style>\n` : "";
    const tail = `${EMBED_STYLE}\n${look}<script type="application/json" id="gallery-embed">${scriptJson(data)}</script>\n<script src="${escapeAttribute(`${prefix}${EMBED_SCRIPT}`)}"></script>\n`;
    const html = embedHtml(made.html, { kept, language: panel.language, tail });
    panel.windowed = false;
    return send(request, response, "text/html; charset=utf-8", Buffer.from(html), { "Content-Security-Policy": surface?.edit || apply ? embedPolicy(panel.origin, { follows: true, socket }) : policy });
  }

  // The generation of panel `panel`'s large text's lines (its windowed page's data and each window's `gen`: the stream page drops an
  // answer of a generation below the one it holds, and forgets what it read at another), taken as its words now (`meta`, just read)
  // are seen: one more each time they are not the words the panel was last seen to show, never one less; the same words, the same.
  // The panel's own, never the index's (shared by the panels of one version, and made again when let go): words of a version before
  // written back (an undo) come back a newer generation, never the older one their index was first made with (the page held a
  // generation above it: it would never take them in); an index made again of the same words keeps what the page read.
  const linesGen = (panel, meta) => {
    const words = `${meta.sha256 ?? ""} ${meta.size}`;
    if (panel.lines?.words !== words) panel.lines = { words, gen: nextGen(panel.lines?.gen ?? 0) };
    return panel.lines.gen;
  };

  // The windowed page of panel `panel`'s large text `meta` (above): its first lines alone, as the lines page shows them, and the
  // data its module reads (`windowed`: the panel's generation of its lines, lines, size, length, byte order mark and those first
  // lines); its abilities without a heading's or a block's place (no outline of it is made here). `config`, `gen` and `problem`
  // page()'s.
  async function windowedPage({ request, response, panel, meta, config, gen, problem }) {
    const prefix = `/e/${panel.capability}/`;
    const { content } = panel;
    // (Its words' generation as they were read, before anything is waited on: linesGen above.)
    const lines = linesGen(panel, meta);
    const made = await windows.of(content, { meta });
    if (!made.ok) return problem(EMBED_REASONS.includes(made.reason) ? made.reason : "missing", made.reason === "evicted" ? "evicted" : undefined);
    const { index } = made;
    const first = await windows.lines(content, index, { from: 0, count: Math.min(WINDOW_FIRST, index.total) });
    if (panels.get(panel.capability) !== panel) return plain(response, 404, "Not found");
    if (panel.gone) return problem(panel.gone);
    if (!first.ok) return problem("missing");
    // (Its places by line and offset alone: what the table says of a text past 2 MB, src/shared/host-capabilities.mjs.)
    const wire = wireOf(panel, meta);
    const view = snapshotViews(meta.format).includes("raw") ? "raw" : "source";
    const data = {
      ...config, gen: gen(), features: pageFeatures({ kind: content.kind, meta, actions: panel.actions }),
      doc: { provider: content.doc.provider, id: content.doc.id, path: meta.path, format: meta.format, version: meta.version, sha256: meta.sha256 },
      artifact: { ...(meta.artifact ?? {}) }, view, fallback: null, lang: panel.language, md: "", count: index.total, lines: [], headings: [], header: null,
      place: panel.place, words: problemWords(panel.language), wire,
      // (A JSONL's records are its lines; a CSV's are not counted here: its quotes may hold a line break.)
      ...(meta.format === "jsonl" ? { records: { first: 1, starts: null, count: index.total } } : {}),
      windowed: { gen: lines, total: index.total, size: index.size, length: index.length, bom: index.bom > 0, lines: first.lines },
      textModule: `${prefix}${EMBED_STREAM_SCRIPT}`,
      // (A file's panel, ./embed-file.mjs: its stream of the file's versions, which its page follows, the panel read only; another's
      // none: pageData's.)
      ...(fileRoutes ? fileRoutes.pageData(panel, { gallery: { version: null, editable: false, why: "too-large" } }, null, panel.language) : {}),
    };
    const rows = first.lines.map((line) => line.t).join("\n");
    const tail = `${EMBED_STYLE}\n<style>${BUTTONS}</style>\n<script type="application/json" id="gallery-embed">${scriptJson(data)}</script>\n<script src="${escapeAttribute(`${prefix}${EMBED_SCRIPT}`)}"></script>\n`;
    const html = embedHtml(snapshotSourcePage({ text: rows, lang: panel.language }), { kept: new Set(), language: panel.language, tail });
    panel.windowed = true;
    const socket = fileRoutes?.socket(panel) ?? null;
    return send(request, response, "text/html; charset=utf-8", Buffer.from(html), { "Content-Security-Policy": embedPolicy(panel.origin, { follows: true, socket }) });
  }

  // A window of panel `panel`'s large text (above): its lines, or the line an offset is on, of its own content source as it is now,
  // the request's numbers held to its index (./embed-window.mjs windowAsk). A panel of no large text (any more: the page is made
  // again) answers reload; a version not the page's, changed.
  async function windowAnswer(request, response, panel, query) {
    const json = (status, value) => {
      const body = Buffer.from(JSON.stringify(value));
      response.writeHead(status, { ...own, "Content-Type": "application/json; charset=utf-8", "Content-Length": body.length, "Content-Security-Policy": "default-src 'none'" });
      response.end(request.method === "HEAD" ? undefined : body);
    };
    if (panel.grant === null) return plain(response, 404, "Not found");
    // (Its shape before anything is read: a key of none, a number of no such shape.)
    const shaped = windowAsk(query, { total: Infinity, length: Infinity });
    if (!shaped.ok) return json(400, { ok: false, reason: shaped.reason });
    if (panel.gone) return json(410, { ok: false, reason: panel.gone });
    const { content } = panel;
    const meta = await content.meta();
    if (!meta?.ok) return json(410, { ok: false, reason: meta?.reason === "evicted" ? "evicted" : "missing" });
    if (!Object.hasOwn(SNAPSHOT_FORMATS, meta.format) || !windowedOf(meta)) return json(409, { ok: false, reason: "reload" });
    // (Its words' generation as they were read, before anything is waited on: linesGen above. An answer of words seen before a newer
    // version's never comes of a generation above that one's.)
    const gen = linesGen(panel, meta);
    const made = await windows.of(content, { meta });
    if (!made.ok) return json(409, { ok: false, reason: made.reason === "changed" ? "changed" : "missing" });
    const { index } = made;
    const asked = windowAsk(query, index);
    if (!asked.ok) return json(400, { ok: false, reason: asked.reason });
    if (asked.version !== null && asked.version !== index.sha256) return json(409, { ok: false, reason: "changed", sha256: index.sha256 });
    const answer = asked.kind === "offset" ? await windows.lineAt(content, index, asked.offset) : await windows.lines(content, index, asked);
    // (Disposed or withdrawn while its lines were read: nothing of them goes out.)
    if (panels.get(panel.capability) !== panel || !alive(panel)) return plain(response, 404, "Not found");
    if (panel.gone) return json(410, { ok: false, reason: panel.gone });
    if (!answer.ok) return json(409, { ok: false, reason: answer.reason });
    return json(200, { ...answer, gen, sha256: index.sha256 });
  }

  // What a grant's panel's page of a text's lines (`made`: the source view, a data file's raw lines) shows them with (above): the
  // text surface's entry, the text page's module, the language, its words, and whether it edits (`edit`: its abilities', `wire`, a
  // source that edits, EMBED_BUILT.edit); null for another page (a rendered one, a picture's, a panel of v1's: its rows as ever).
  function textSurface(panel, made, meta, text, wire) {
    if (panel.grant === null || (made.view !== "source" && made.view !== "raw")) return null;
    const prefix = `/e/${panel.capability}/`;
    const edit = EMBED_BUILT.edit.includes(panel.content.kind) && panel.actions?.includes("edit") === true && wire.abilities?.actions?.edit === true;
    return {
      surface: `${prefix}kit/${EMBED_SURFACE.entry}`, textModule: `${prefix}${EMBED_TEXT_SCRIPT}`,
      language: made.view === "source" ? languageOf(formatRow(meta.format), meta.path) ?? null : null, wrap: made.view === "source",
      bom: text.charCodeAt(0) === 0xfeff, edit, textWords: textWords(panel.language),
    };
  }
  // Whether panel `panel` edits its document (its draft's route answers it): a grant's whose actions edit, of a source that edits.
  const edits = (panel) => panel.grant !== null && panel.actions?.includes("edit") === true && EMBED_BUILT.edit.includes(panel.content.kind);

  // The panel's recovery draft (above, ./embed-drafts.mjs): PUT { base, version, text, editGen } (written: { ok, at }), GET (it, or
  // 404), DELETE (taken away: { ok, removed }). Its key the panel's document's, its host the panel's: never another's.
  async function draft(request, response, panel) {
    if (!drafts || !edits(panel)) return plain(response, 404, "Not found");
    const json = (status, value) => {
      const body = Buffer.from(JSON.stringify(value));
      response.writeHead(status, { ...own, "Content-Type": "application/json; charset=utf-8", "Content-Length": body.length, "Content-Security-Policy": "default-src 'none'" });
      response.end(request.method === "HEAD" ? undefined : body);
    };
    if (request.method === "GET" || request.method === "HEAD") {
      const found = await drafts.get(panel.key, panel.host);
      return found.ok ? json(200, { ok: true, draft: found.draft }) : json(404, { ok: false, reason: "missing" });
    }
    if (request.method === "DELETE") return json(200, { ok: true, removed: await drafts.remove(panel.key, panel.host) });
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(String(request.headers["content-type"] ?? "").trim())) return json(415, { ok: false, reason: "type" });
    const body = await bodyOf(request, DRAFT_BODY);
    if (body.too) return json(413, { ok: false, reason: "too-large" });
    let value = null;
    try {
      value = JSON.parse(body.text);
    } catch {
      return json(400, { ok: false, reason: "json" });
    }
    // (Disposed or withdrawn while its words came: nothing of them kept.)
    if (panels.get(panel.capability) !== panel || !alive(panel)) return plain(response, 404, "Not found");
    const put = await drafts.put(panel.key, panel.host, value);
    return put.ok ? json(200, put) : json(put.reason === "too-large" ? 413 : 400, { ok: false, reason: put.reason });
  }

  // What the second protocol's ready says of panel `panel`'s document `meta` (above), and its words.
  const wireOf = (panel, meta) => {
    const abilities = pageAbilities({ kind: panel.content.kind, meta, actions: panel.actions, lang: panel.language });
    return { session: sessionOf(panel), abilities: abilities?.all ?? null, abilitiesRead: abilities?.read ?? null, words: pageWords(panel.language) };
  };

  // A picture of the panel's document: its content source's file for exactly that path, or nothing.
  async function picture(request, response, panel, rest) {
    const relative = requestedPath(rest);
    if (!relative || panel.gone) return plain(response, 404, "Not found");
    // A file's picture (./embed-file.mjs): sent as a file is (its tag, a range), from its folder inside the grant's root alone.
    if (typeof panel.content.answer === "function") return (await panel.content.answer(request, response, relative, { ...own, "Content-Security-Policy": FILE_POLICY })) || plain(response, 404, "Not found");
    const found = await panel.content.resource(relative);
    if (!found?.ok || !(found.bytes instanceof Uint8Array) || typeof found.type !== "string" || panel.gone || panels.get(panel.capability) !== panel) return plain(response, 404, "Not found");
    return send(request, response, found.type, Buffer.from(found.bytes.buffer, found.bytes.byteOffset, found.bytes.byteLength), { "Content-Security-Policy": FILE_POLICY });
  }

  // A file of the kit's (or the page's script) by its path, of the kind its request says.
  async function kitFile(request, response, file, dest) {
    const kind = FILE_KINDS[path.extname(file).toLowerCase()];
    if (!kind) return plain(response, 404, "Not found");
    if (dest !== undefined && dest !== kind[1]) return plain(response, 403, "Forbidden");
    const body = await fs.readFile(file).catch(() => null);
    if (!body) return plain(response, 404, "Not found");
    return send(request, response, kind[0], body, { "Content-Security-Policy": FILE_POLICY });
  }

  async function handle(request, response) {
    try {
      // A file panel's page's own requests (./embed-file.mjs): its edit and read (POST), its stream of the file's versions.
      if (fileRoutes && (await fileRoutes.handle(request, response))) return;
      // A snapshot panel's confirm of 应用到工作区 (./embed-apply.mjs): POST /e/<capability>/apply.
      if (applyRoutes && (await applyRoutes.handle(request, response))) return;
      // (A write is a recovery draft's alone, below: PUT and DELETE of /e/<capability>/draft.)
      const writes = request.method === "PUT" || request.method === "DELETE";
      if (request.method !== "GET" && request.method !== "HEAD" && !writes) return plain(response, 405, "Method not allowed");
      if (!port || request.headers.host !== `127.0.0.1:${port}`) return plain(response, 403, "Forbidden");
      if (request.headers["service-worker"] !== undefined) return plain(response, 403, "Forbidden");
      // A request that names an origin (another page's fetch, a CORS request) is one of its own origin's or none.
      if (request.headers.origin !== undefined && request.headers.origin !== `http://127.0.0.1:${port}`) return plain(response, 403, "Forbidden");
      const dest = request.headers["sec-fetch-dest"];
      if (EMBED_REFUSED_DESTS.has(dest)) return plain(response, 403, "Forbidden");
      const asked = new URL(request.url ?? "/", "http://127.0.0.1");
      const { pathname } = asked;
      const parts = /^\/e\/([^/]+)\/(.*)$/.exec(pathname);
      const panel = parts ? panelOf(parts[1]) : null;
      if (!panel) return plain(response, 404, "Not found");
      const rest = parts[2];
      if (writes && rest !== "draft") return plain(response, 405, "Method not allowed");
      if (rest === "draft") {
        // The page's own fetch alone: of its origin (a write names it: a browser's PUT and DELETE always do), never a frame's load.
        const site = request.headers["sec-fetch-site"];
        if ((site !== undefined && site !== "same-origin") || (dest !== undefined && dest !== "empty")) return plain(response, 403, "Forbidden");
        if (writes && request.headers.origin !== `http://127.0.0.1:${port}`) return plain(response, 403, "Forbidden");
        return await draft(request, response, panel);
      }
      // The panel's page with 应用到工作区's card (./embed-apply.mjs), once its host bound a target: in the view asked (?view=), else its own.
      if (rest === "apply" && applyRoutes) {
        if (dest !== undefined && !PAGE_DESTS.has(dest)) return plain(response, 403, "Forbidden");
        const lang = asked.searchParams.get("lang");
        if (lang === "zh" || lang === "en") panel.language = lang;
        const shown = asked.searchParams.get("view");
        return await page(request, response, panel, PAGE_VIEWS.includes(shown) ? shown : panel.view, { apply: await applyRoutes.pageData(panel) });
      }
      if (rest === "" || PAGE_VIEWS.includes(rest)) {
        if (dest !== undefined && !PAGE_DESTS.has(dest)) return plain(response, 403, "Forbidden");
        // The language a host's look asks for: the panel's from now on (another value, or none, leaves it as it is).
        const lang = asked.searchParams.get("lang");
        if (lang === "zh" || lang === "en") panel.language = lang;
        return await page(request, response, panel, rest || panel.view);
      }
      // A windowed page's lines (above): its own fetch alone.
      if (rest === "window") {
        const site = request.headers["sec-fetch-site"];
        if ((site !== undefined && site !== "same-origin") || (dest !== undefined && dest !== "empty")) return plain(response, 403, "Forbidden");
        return await windowAnswer(request, response, panel, asked.searchParams);
      }
      // A following page's fetch of itself as it is now (above): its own fetch alone.
      const freshView = /^fresh\/(rendered|source)$/.exec(rest)?.[1];
      if (freshView) {
        if (!follows(panel.content)) return plain(response, 404, "Not found");
        const site = request.headers["sec-fetch-site"];
        if ((site !== undefined && site !== "same-origin") || (dest !== undefined && dest !== "empty")) return plain(response, 403, "Forbidden");
        return await page(request, response, panel, freshView, { fresh: true });
      }
      // The page's own files: to the page's own requests alone.
      const site = request.headers["sec-fetch-site"];
      if (site !== undefined && site !== "same-origin") return plain(response, 403, "Forbidden");
      if (rest.startsWith("r/")) {
        if (dest !== undefined && dest !== "image") return plain(response, 403, "Forbidden");
        return await picture(request, response, panel, rest.slice(2));
      }
      if (rest === EMBED_SCRIPT) return await kitFile(request, response, bridge, dest);
      // The text page's module and the surface's files, of a grant's panel (a page of v1 shows rows alone): scripts alone.
      if (panel.grant !== null && rest === EMBED_TEXT_SCRIPT) return await kitFile(request, response, textModule, dest ?? "script");
      if (panel.grant !== null && rest === EMBED_STREAM_SCRIPT) return await kitFile(request, response, streamModule, dest ?? "script");
      const surfaceFile = panel.grant !== null ? SURFACE_FILE.exec(rest)?.[1] : undefined;
      if (surfaceFile) return await kitFile(request, response, path.join(kit, EMBED_SURFACE.folder, surfaceFile), dest ?? "script");
      const font = KATEX_FONT.exec(rest);
      const file = kitFiles.get(rest) ?? (font ? path.join(vendor, "katex", "fonts", font[1]) : null);
      if (file) return await kitFile(request, response, file, dest);
      return plain(response, 404, "Not found");
    } catch (error) {
      logger.warn?.(redactLine(`[gallery] the embed source: ${errorCode(error)}`));
      if (!response.headersSent) plain(response, 500, "Error");
      else response.destroy();
    }
  }

  async function start() {
    if (closed) throw new Error("closed");
    if (server) return `http://127.0.0.1:${port}`;
    starting ??= new Promise((resolve, reject) => {
      const made = http.createServer((request, response) => void handle(request, response));
      made.keepAliveTimeout = 5000;
      // A file panel's stream (./embed-file.mjs upgrade: a WebSocket); any other upgrade refused. Its sockets closed with the server.
      made.on("upgrade", (request, socket, head) => {
        upgraded.add(socket);
        socket.once("close", () => upgraded.delete(socket));
        socket.on("error", () => socket.destroy());
        try {
          if (closed || !fileRoutes?.upgrade(request, socket, head)) refuseUpgrade(socket, 404);
        } catch (error) {
          logger.warn?.(redactLine(`[gallery] the embed source, an upgrade: ${errorCode(error)}`));
          socket.destroy();
        }
      });
      made.once("error", reject);
      made.listen(0, "127.0.0.1", () => {
        made.off("error", reject);
        if (closed) {
          made.close();
          reject(new Error("closed"));
          return;
        }
        server = made;
        port = made.address().port;
        resolve(`http://127.0.0.1:${port}`);
      });
    }).finally(() => { starting = null; });
    return starting;
  }

  // Whether `actions` is a grant's actions (./host-grants.mjs GRANT_ACTIONS), or none (null: not said).
  const grantActions = (actions) => actions === null || (Array.isArray(actions) && actions.every((action) => GRANT_ACTIONS.includes(action)));

  const closeAll = (wanted) => {
    const ids = [];
    for (const panel of [...panels.values()]) {
      if (!wanted(panel)) continue;
      drop(panel);
      ids.push(panel.id);
    }
    return ids;
  };

  return {
    /**
     * A panel of host `host`'s, of snapshot `snapshot` (its id: the caller has checked the store holds it for that host) or of
     * content source `content` (./embed-content.mjs, its maker's; the panel's from then on, closed with it), framed by a page of
     * origin `origin` (the host's, shared/embed.mjs hostOrigin), first shown in `view` with the reader at `place`, its words in
     * `language`, living no longer than grant `grant` (none for one of v1), whose actions are `actions` (a grant's actions, what
     * its page offers is held to: none said, a panel of v1 views and quotes, a grant's views alone) and whose workspace is
     * `workspace` (the host's word: the key of its document, ./embed-content.mjs panelKey): { panel (its id, which every message
     * carries), address (its page's), origin (the embed source's), addresses: { rendered, source } }, or null for a grant gone
     * meanwhile (the content source closed then). Past `most` panels of that host's, its one used longest ago goes.
     */
    async open({ snapshot = null, content = null, origin, view = "rendered", place = null, language: wanted = null, host = LOCAL_HOST, grant = null, actions = null, workspace = null }) {
      const declared = hostOrigin(origin);
      if (!declared) throw new Error("a panel is framed by an origin of the host's (scheme://host[:port])");
      if (!EMBED_VIEWS.includes(view)) throw new Error(`a panel's view is one of ${EMBED_VIEWS.join(", ")}`);
      if (!grantActions(actions)) throw new Error(`a panel's actions are a grant's, of ${GRANT_ACTIONS.join(", ")}`);
      if (workspace !== null && !isWorkspace(workspace)) throw new Error("a panel's workspace is the host's word for it");
      const source = content ?? (typeof snapshot === "string" && snapshot ? snapshotContent({ store, id: snapshot, host }) : null);
      const wrong = contentProblem(source);
      if (wrong) throw new Error(`a panel shows a snapshot or a content source (${wrong})`);
      const at = await start().catch((error) => {
        release(source);
        throw error;
      });
      if (grant !== null && !granted(host, grant)) {
        release(source);
        return null;
      }
      for (const panel of [...panels.values()]) if (now() - panel.used > idle) drop(panel);
      const own = [...panels.values()].filter((panel) => panel.host === host).sort((a, b) => a.used - b.used);
      for (const panel of own.slice(0, Math.max(0, own.length - most + 1))) drop(panel);
      const capability = randomBytes(18).toString("base64url");
      const id = randomBytes(18).toString("base64url");
      const panel = {
        id, capability, host, grant, actions: actions === null ? (grant === null ? null : Object.freeze(["view"])) : Object.freeze(GRANT_ACTIONS.filter((action) => actions.includes(action))),
        key: panelKey({ host, workspace, content: source }), content: source, origin: declared, view, gen: 0, place: embedPlace(place),
        language: wanted === "en" || wanted === "zh" ? wanted : language() === "en" ? "en" : "zh", used: now(), gone: null, lines: null, windowed: false,
      };
      panels.set(capability, panel);
      capabilities.set(id, capability);
      const base = `${at}/e/${capability}/`;
      return { panel: id, address: base, origin: at, addresses: { rendered: `${base}rendered`, source: `${base}source` } };
    },
    /** Panel `id` of host `host` disposed: its address answers nothing any more. Whether that host had such a panel. */
    dispose(id, { host = LOCAL_HOST } = {}) {
      const capability = capabilities.get(id);
      const panel = capability ? panels.get(capability) : null;
      if (!panel || panel.host !== host) return false;
      drop(panel);
      return true;
    },
    /** The panels made of grants `ids` closed (./host-grants.mjs: withdrawn), as disposed ones are. Their ids. */
    closeGrants: (ids) => closeAll((panel) => panel.grant !== null && ids.includes(panel.grant)),
    /** Every panel of host `host` closed. Their ids. */
    closeHost: (host) => closeAll((panel) => panel.host === host),
    /**
     * Host `host`'s withdrawal done in the store (./snapshot-store.mjs revoke's answer: `snapshots` withdrawn whole, `paths`
     * withdrawn from one): its panels of a snapshot withdrawn whole say so (problem revoked) from their next load. The ids of every
     * panel of its of a snapshot it touched (the host loads them again: a picture withdrawn shows missing at the next load).
     */
    revoked({ snapshots = [], paths = [] } = {}, { host = LOCAL_HOST } = {}) {
      const whole = new Set(snapshots);
      const touched = new Set([...whole, ...paths.map((each) => each.id)]);
      const ids = [];
      for (const panel of panels.values()) {
        const { doc } = panel.content;
        if (panel.host !== host || doc.provider !== SNAPSHOT_KIND || !touched.has(doc.id)) continue;
        if (whole.has(doc.id)) panel.gone = "revoked";
        ids.push(panel.id);
      }
      return ids;
    },
    /** The ids of host `host`'s panels (of grant `grant` alone, of document `doc` ({ provider, id }) alone, when given). */
    panelsOf: (host, { grant = null, doc = null } = {}) => [...panels.values()].filter((panel) => panel.host === host && (grant === null || panel.grant === grant) && (doc === null || (panel.content.doc.provider === doc.provider && panel.content.doc.id === doc.id))).map((panel) => panel.id),
    /** Whether panel `id` is live. */
    has: (id) => capabilities.has(id),
    /**
     * Panel `id` of host `host` as it stands: { id, host, grant, actions (null: v1's), doc (its source's { provider, id }), key
     * (its document's, ./embed-content.mjs panelKey), view (the one it was first shown in), gen (its page's, 0 before any) }, or
     * null for none of that host's. Nothing that opens it (its capability) is in it.
     */
    describe(id, { host = LOCAL_HOST } = {}) {
      const capability = capabilities.get(id);
      const panel = capability ? panels.get(capability) : null;
      if (!panel || panel.host !== host) return null;
      return Object.freeze({ id: panel.id, host: panel.host, grant: panel.grant, actions: panel.actions, doc: Object.freeze({ provider: panel.content.doc.provider, id: panel.content.doc.id }), key: panel.key, view: panel.view, gen: panel.gen });
    },
    handle,
    get origin() { return port ? `http://127.0.0.1:${port}` : null; },
    get port() { return port; },
    async close() {
      closed = true;
      await starting?.catch(() => {});
      for (const panel of [...panels.values()]) drop(panel);
      panels.clear();
      capabilities.clear();
      if (!server) return;
      const was = server;
      server = null;
      await new Promise((resolve) => {
        was.close(() => resolve());
        was.closeAllConnections?.();
        for (const socket of upgraded) socket.destroy();
        upgraded.clear();
      });
    },
  };
}
