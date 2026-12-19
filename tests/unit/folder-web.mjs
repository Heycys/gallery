import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { formatOf } from "../../src/formats/registry.mjs";
import { titleOf, view, wordsOf } from "../../src/formats/web-html/index.mjs";
import { REFUSED_DESTS, TYPES, frameScript, policyOf, requestedPath, typeOf, withFrameScript } from "../../src/server/content-source.mjs";
import { devServes, framedFromAway } from "../../src/server/request-guard.mjs";
import { framedNavigation, noticeAddress, noticeLanguage } from "../../src/server/frame-notice.mjs";
import { pageAway } from "../../src/shared/net-policy.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { SANDBOX, hostPolicy, sourcePage } from "../../src/server/folder-web.mjs";
import { trustOf } from "../../src/shared/folders.mjs";
import { fileLines, fileSteps } from "../../src/editor/source/lines.mjs";

// A local folder's plain .html (stage P5; docs/folders.md
// "Plain HTML"): the web-html format and its adapter; the content source's routes and refusals (the capability, the Host,
// another site's request, a dot name, a tool's folder, a .gitignore, a workspace inside, a link out of the folder, another
// folder's files, a type no web page uses, a method other than GET and HEAD, a service worker), its two policies, its
// types, its frame script; the host page (the token in its edit's config alone, MF-5b; its frame-src); a file a page loaded changed, the page told
// again; the history of the file's own text (listed with its lines, a version's page, restored, undone); the edit service
// never writing such a file. The browser's side (the sandbox reaching neither the token nor /__gallery/, the network shut
// while restricted) is tests/browser/scenarios/folder-web.mjs.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-web-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const TOKEN = "f".repeat(32);

// ---------- the format, its adapter ----------
{
  assert.equal(formatOf("a.html").id, "web-html");
  assert.equal(formatOf("A.HTM").id, "web-html");
  assert.equal(formatOf("a.md").id, "markdown");
  assert.equal(formatOf("a.xhtml"), null);
  const page = "<!doctype html><html><head><title> 销售  报表 </title><style>p{}</style><script>var x = '不是字';</script></head><body><h1>一月</h1><p>收入 <b>12</b> 万</p><div>甲<br>乙</div><template><p>藏着</p></template></body></html>";
  assert.equal(titleOf(page), "销售 报表");
  assert.deepEqual(wordsOf(page), ["一月", "收入 12 万", "甲", "乙"], "a line a block, no script, no style, no template");
  const shown = view(page, { name: "report.html" });
  assert.equal(shown.title.text, "销售 报表");
  assert.match(shown.text, /<h1 class="doc-title">销售 报表<\/h1>/);
  assert.match(shown.text, /<p>收入 12 万<\/p>/);
  assert.equal(view("<p>x</p>", { name: "无题.htm" }).title.text, "无题", "no <title>: its file's name");
  assert.equal(view("<title>a<b</title>", { name: "x.html" }).text.includes("a&lt;b"), true, "escaped");
}

// ---------- the content source's parts ----------
{
  assert.equal(requestedPath("a/b%20c.html"), "a/b c.html");
  for (const bad of ["", ".env", "a/.git/config", "a/../b.html", "%2e%2e/b.html", "a/%2e/b", "a//b", "a%5cb.html", "c:/x.html", "a/b.html::$DATA", "a%00.html", "%E0%A4%A", "a%2f..%2f..%2fx.css", "a%2Fb.css"]) assert.equal(requestedPath(bad), null, bad);
  assert.equal(typeOf("a.HTML"), "text/html");
  assert.equal(typeOf("x.wasm"), "application/wasm");
  for (const name of ["a.txt", "a.md", "a.exe", "a.zip", "a.php", "a.env", "a"]) assert.equal(typeOf(name), null, name);
  assert.deepEqual(new Set(Object.values(TYPES).map((type) => type.split("/")[0])), new Set(["text", "application", "image", "font", "audio", "video"]));

  const restricted = policyOf("restricted", "http://127.0.0.1:8080");
  for (const directive of ["default-src", "script-src", "style-src", "img-src", "font-src", "media-src", "connect-src", "frame-src", "worker-src"]) {
    const value = new RegExp(`(?:^|; )${directive} ([^;]*)`).exec(restricted)?.[1] ?? "";
    assert.ok(value.startsWith("'self' data: blob:") && !/https?:|\*/.test(value), `${directive} held to the source: ${value}`);
  }
  assert.match(restricted, /object-src 'none'/);
  assert.match(restricted, /form-action 'self'(;|$)/);
  assert.match(restricted, /frame-ancestors 'self' http:\/\/127\.0\.0\.1:8080/, "framed by the host page and by the source's own pages (a page of the folder framing another)");
  const trusted = policyOf("trusted", "http://127.0.0.1:8080");
  for (const directive of ["default-src", "script-src", "style-src", "img-src", "font-src", "media-src", "connect-src", "frame-src"]) {
    const value = new RegExp(`(?:^|; )${directive} ([^;]*)`).exec(trusted)?.[1] ?? "";
    assert.ok(value.startsWith("'self' data: blob: https:") && !/(^| )(http:|\*)( |$)/.test(value), `trusted: ${directive} https: besides, never http: (this computer's and the local network's servers): ${value}`);
  }
  assert.match(trusted, /connect-src [^;]*wss:/, "trusted: wss: too");
  assert.match(trusted, /object-src 'none'/);
  assert.match(trusted, /frame-ancestors 'self' http:\/\/127\.0\.0\.1:8080/);
  for (const dest of ["document", "sharedworker", "serviceworker", "embed", "object"]) assert.ok(REFUSED_DESTS.has(dest), `never served to a ${dest}`);
  assert.equal(trustOf("trusted"), "trusted");
  assert.equal(trustOf("yes"), "restricted");
  assert.equal(trustOf(undefined), "restricted");
  assert.equal(hostPolicy("restricted", "http://127.0.0.1:5000"), "frame-ancestors 'self'; frame-src http://127.0.0.1:5000", "the frame sent nowhere but the source");
  assert.equal(hostPolicy("trusted", "http://127.0.0.1:5000"), "frame-ancestors 'self'; frame-src http://127.0.0.1:5000 https:", "trusted: https: besides, never http: (Gallery's dev server is http: on this computer)");
  assert.equal(SANDBOX, "allow-scripts allow-same-origin allow-forms", "no allow-modals: no prompt or confirm over the workbench");

  // Where a page's link may send the reader (a tab of its own, no sandbox there): the internet alone.
  const own = ["http://127.0.0.1:8080", "http://127.0.0.1:5000"];
  for (const href of ["https://example.com/a", "http://example.org/x?y=1", "https://8.8.8.8/"]) assert.ok(pageAway(href, own), href);
  for (const href of ["http://127.0.0.1:8080/", "http://127.0.0.1:5000/c/x/fp-aaa111/a.html", "http://127.0.0.1:9999/__open-in-editor?file=x", "http://localhost/", "http://a.localhost/", "http://[::1]/",
    "http://[::ffff:127.0.0.1]/", "http://2130706433/", "http://0x7f.1/", "http://192.168.1.1/", "http://10.1.2.3/", "http://172.20.0.1/", "http://169.254.1.1/", "http://[fe80::1]/", "http://[fd00::1]/",
    "http://router/", "http://nas.local/", "http://x.lan/", "https://user:pass@example.com/", "javascript:alert(1)", "file:///C:/x.html", "data:text/html,x"]) assert.equal(pageAway(href, own), null, href);

  // Gallery's origin: another origin's page framing it, another port of this computer opening it, refused; its own, and a command's, not.
  assert.equal(framedFromAway({ "sec-fetch-site": "same-site", "sec-fetch-dest": "iframe" }), true, "a frame of another port (a content source's page)");
  assert.equal(framedFromAway({ "sec-fetch-site": "cross-site", "sec-fetch-dest": "iframe" }), true);
  assert.equal(framedFromAway({ "sec-fetch-site": "same-site", "sec-fetch-dest": "object" }), true);
  assert.equal(framedFromAway({ "sec-fetch-site": "same-site", "sec-fetch-dest": "document" }), true, "a page of another port opening Gallery at the top");
  assert.equal(framedFromAway({ "sec-fetch-site": "cross-site", "sec-fetch-dest": "document" }), false, "a site's link to the workbench still opens it");
  assert.equal(framedFromAway({ "sec-fetch-site": "same-origin", "sec-fetch-dest": "iframe" }), false, "Gallery's own frames");
  assert.equal(framedFromAway({ "sec-fetch-site": "none", "sec-fetch-dest": "document" }), false, "typed, or opened by a command");
  assert.equal(framedFromAway({ "sec-fetch-site": "same-site", "sec-fetch-dest": "script" }), false);
  assert.equal(framedFromAway({}), false, "a browser that says nothing");
  // A frame's navigation of those (a viewer that frames pages: VS Code's Simple Browser) answered with the notice
  // (src/server/frame-notice.mjs); a frame's fetch, an <embed> or <object>, a page another port opens at the top, Gallery's own
  // frame and a browser saying nothing: not.
  const navigating = (site, dest) => ({ "sec-fetch-site": site, "sec-fetch-dest": dest, "sec-fetch-mode": "navigate" });
  for (const headers of [navigating("cross-site", "iframe"), navigating("same-site", "iframe"), navigating("cross-site", "frame")]) assert.equal(framedNavigation(headers), true, JSON.stringify(headers));
  for (const headers of [{ "sec-fetch-site": "cross-site", "sec-fetch-dest": "iframe", "sec-fetch-mode": "no-cors" }, { "sec-fetch-site": "cross-site", "sec-fetch-dest": "iframe" }, navigating("cross-site", "embed"), navigating("same-site", "object"),
    navigating("same-site", "fencedframe"), navigating("same-site", "document"), navigating("cross-site", "document"), navigating("same-origin", "iframe"), navigating("none", "iframe"), { "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" }, {}]) assert.equal(framedNavigation(headers), false, JSON.stringify(headers));
  // Its language: the Accept-Language's preferred tag, Chinese for zh, English for any other; none: the files' (zh in the tests).
  for (const [accept, code] of [["zh-CN,zh;q=0.9,en;q=0.8", "zh"], ["zh", "zh"], ["zh-Hant-TW", "zh"], ["en-US,en;q=0.9,zh-CN;q=0.8", "en"], ["fr", "en"], ["en;q=0.5, zh-CN;q=0.9", "zh"], ["zh;q=0, en", "en"], ["*, en;q=0.5", "en"], ["zhx", "en"], ["", "zh"], [undefined, "zh"], [" , ;q=1", "zh"]]) assert.equal(noticeLanguage(accept), code, String(accept));
  // Its address: the canonical origin, the path and query asked for; anything else, or one too long, the workbench's.
  assert.equal(noticeAddress("/", 8080), "http://127.0.0.1:8080/");
  assert.equal(noticeAddress("/~fp-abc/周报-1.html?x=1&y=2#z", 8080), "http://127.0.0.1:8080/~fp-abc/%E5%91%A8%E6%8A%A5-1.html?x=1&y=2");
  assert.equal(noticeAddress('/"><img src=x onerror=alert(1)>', 8080), "http://127.0.0.1:8080/%22%3E%3Cimg%20src=x%20onerror=alert(1)%3E", "the markup's characters escaped by the URL");
  assert.equal(noticeAddress("//attacker.example/x", 8080), "http://127.0.0.1:8080//attacker.example/x", "a path, never another host");
  assert.equal(noticeAddress("/\\attacker.example/x", 8080), "http://127.0.0.1:8080//attacker.example/x", "a backslash read as the URL reads it");
  for (const requested of ["http://attacker.example/x", "*", "", undefined, `/${"a".repeat(2000)}`]) assert.equal(noticeAddress(requested, 8080), "http://127.0.0.1:8080/", String(requested).slice(0, 40));
  // npm run dev's Vite: the workbench's modules, the packages, public/, its own; nothing else of the checkout, never a page.
  const dev = { root: "D:/repo", cacheDir: "C:/cache/vite" };
  for (const served of ["/src/workbench/app/main.tsx", "/src/shared/i18n/index.mjs", "/node_modules/.vite/deps/react.js", "/kit/kit.css", "/vendor/katex/katex.min.css", "/@vite/client", "/@id/__x00__react", "/@react-refresh", "/@fs/C:/cache/vite/deps/react.js", "/@fs/D:/repo/node_modules/x/y.js"]) assert.ok(devServes(served, {}, dev), served);
  for (const refused of ["/.proto/folders-demo/网页/销售看板.html", "/README.md", "/package.json", "/src/server/projects.mjs", "/src/editor/page/web-page.mjs", "/docs/folders.md", "/__open-in-editor", "/@fs/D:/repo/.proto/x.html", "/@fs/C:/Users/me/AppData/Local/gallery/token", "/src/workbench/../../.proto/x.html", "/index.html", "/"]) assert.equal(devServes(refused, {}, dev), false, refused);
  assert.equal(devServes("/src/workbench/app/index.html", { "sec-fetch-dest": "document" }, dev), false, "never as a page");
  assert.equal(devServes("/src/workbench/app/main.tsx", { "sec-fetch-dest": "iframe" }, dev), false, "never in a frame");

  const script = "X";
  assert.equal(withFrameScript('<!doctype html><html><head><meta charset="gbk"><title>t</title>', script), '<!doctype html><html><head><meta charset="gbk"><script data-gallery-frame>X</script><title>t</title>', "after a <meta charset>");
  assert.equal(withFrameScript("<!DOCTYPE html>\n<html lang=zh><head><title>t</title>", script), "<!DOCTYPE html>\n<html lang=zh><head><script data-gallery-frame>X</script><title>t</title>", "right in <head>");
  assert.equal(withFrameScript("<!doctype html>\n<p>x</p>", script), "<!doctype html>\n<script data-gallery-frame>X</script><p>x</p>", "never before the doctype");
  assert.equal(withFrameScript("<p>x</p>", script), "<script data-gallery-frame>X</script><p>x</p>");
  // The <meta> a browser reads its encoding from (MF-5b's recheck, its fifth): never one that only mentions "charset=", nor one
  // in a comment, a script's words or a <noscript>.
  assert.equal(withFrameScript('<html><head><meta property="og:description" content="charset=utf-8"><meta charset="utf-8"><title>t</title>', script), '<html><head><meta property="og:description" content="charset=utf-8"><meta charset="utf-8"><script data-gallery-frame>X</script><title>t</title>');
  assert.equal(withFrameScript('<html><head><!-- <meta charset="gbk"> --><title>t</title>', script), '<html><head><script data-gallery-frame>X</script><!-- <meta charset="gbk"> --><title>t</title>');
  assert.equal(withFrameScript('<html><head><noscript><meta charset="gbk"></noscript><title>t</title>', script), '<html><head><script data-gallery-frame>X</script><noscript><meta charset="gbk"></noscript><title>t</title>');
  const frame = frameScript("http://127.0.0.1:8080");
  assert.ok(frame.includes('"http://127.0.0.1:8080"') && !frame.includes("</script"), "the script names the host's origin, closes no tag");
  assert.doesNotThrow(() => new Function(frame), "it parses");
  // Back where the reader was at once, whatever the page says of scrolling (html { scroll-behavior: smooth }: no animation).
  assert.ok(frame.includes('scrollTo({ left: target.x, top: target.y, behavior: "instant" })') && !/scrollTo\(target\.x/.test(frame), "the scroll put back instant");
}

// ---------- the history's lines ----------
{
  const steps = fileSteps("a\nb\nc\n", "a\nB\nc\nd\n");
  assert.deepEqual(steps.map((step) => step.kind), ["same", "del", "add", "same", "add"]);
  assert.deepEqual(fileSteps(null, "x\ny").map((step) => [step.kind, step.b]), [["same", 1], ["same", 2]]);
  const lines = fileLines("a\nb\n", "a\nc\nd\n");
  assert.deepEqual([lines.added, lines.removed, lines.changed], [2, 1, 3]);
  const page = sourcePage({ text: "<b>new</b>\n", before: "<i>old</i>\n" });
  assert.ok(page.includes("&lt;b&gt;new&lt;/b&gt;") && !page.includes("<b>new</b>") && page.includes('data-kind="del"') && page.includes('class="doc-page') && page.includes("data-doc-ready"), "escaped, the line taken out marked, a .doc-page drawn at once (历史版本 waits for one)");
  assert.ok(sourcePage({ text: "x", before: "y", marks: false }).includes('class="marks-off"'), "marks=off");
  assert.ok(sourcePage({ text: "x" }).includes('class="first"'), "the first version: no numbers of a version before it");
}

// ---------- a folder: the content source, the host page, the history ----------
const root = path.join(temporary, "site");
const other = path.join(temporary, "other");
const outside = path.join(temporary, "outside");
const state = path.join(temporary, "site-state");
const otherState = path.join(temporary, "other-state");
await write(path.join(root, "page.html"), `<!doctype html>\n<html><head><meta charset="utf-8"><title>报表</title><link rel="stylesheet" href="style.css"></head>\n<body><p>一</p><script src="app.js"></script></body></html>\n`);
await write(path.join(root, "style.css"), "p { color: red }\n");
await write(path.join(root, "app.js"), "fetch('./data.json');\n");
await write(path.join(root, "data.json"), '{"a":1}\n');
await write(path.join(root, "clip.mp4"), Buffer.alloc(4000, 7));
await write(path.join(root, "note.md"), "# 笔记\n");
await write(path.join(root, "secret.txt"), "not a web page's");
await write(path.join(root, "og.html"), '<!doctype html><html><head><meta property="og:description" content="How to set charset=utf-8 in a page"><title>og</title></head><body><p>中文字</p></body></html>');
await write(path.join(root, "gbk.html"), '<!doctype html><html><head><meta http-equiv="x" http-equiv="Content-Type" content="text/html; charset=gbk"><title>g</title></head><body><p>ascii</p></body></html>');
await write(path.join(root, ".env"), "TOKEN=x");
await write(path.join(root, ".git", "config"), "[core]");
await write(path.join(root, ".hidden", "a.css"), "x");
await write(path.join(root, "node_modules", "pkg", "a.js"), "x");
await write(path.join(root, ".gitignore"), "ignored/\n");
await write(path.join(root, "ignored", "a.css"), "x");
await write(path.join(root, "ws", "gallery.json"), "{}");
await write(path.join(root, "ws", "a.css"), "x");
await write(path.join(outside, "leak.css"), "outside");
await write(path.join(other, "theirs.html"), "<title>theirs</title>");
await write(path.join(other, "theirs.css"), "x");
let linked = true;
try {
  await fs.symlink(outside, path.join(root, "link"), "junction");
} catch {
  linked = false;
}

const quiet = { warn() {}, info() {} };
const updated = [];
const runtime = createFolderRuntime({ id: "fp-aaa111", root, state, watch: false, token: TOKEN, logger: quiet, onUpdated: (docId) => updated.push(docId) });
const theirs = createFolderRuntime({ id: "fp-bbb222", root: other, state: otherState, watch: false, token: TOKEN, logger: quiet });
await Promise.all([runtime.ready, theirs.ready]);
const serverOf = (each) => http.createServer((request, response) => each.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
const server = serverOf(runtime);
const theirServer = serverOf(theirs);
await Promise.all([server, theirServer].map((each) => new Promise((resolve) => each.listen(0, "127.0.0.1", resolve))));
const origin = `http://127.0.0.1:${server.address().port}`;
const theirOrigin = `http://127.0.0.1:${theirServer.address().port}`;
// A request with the headers given (Host among them), as a browser would not send it: http.request.
const raw = (url, { method = "GET", headers = {} } = {}) => new Promise((resolve, reject) => {
  const target = new URL(url);
  const request = http.request({ host: "127.0.0.1", port: target.port, path: target.pathname + target.search, method, headers: { Host: target.host, ...headers } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString("utf8") }));
  });
  request.on("error", reject);
  request.end();
});
const post = (route, body, token = TOKEN) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
const idOf = (each, relative) => each.store().list().find((doc) => doc.path === relative)?.id ?? null;
// A page's stream: the messages it has heard (`data: …`), read as they come.
function stream(slug) {
  const heard = [];
  const controller = new AbortController();
  const done = fetch(`${origin}/__gallery/events?slug=${slug}`, { signal: controller.signal }).then(async (response) => {
    const decoder = new TextDecoder();
    for await (const chunk of response.body) for (const line of decoder.decode(chunk).split("\n")) if (line.startsWith("data: ")) heard.push(line.slice(6));
  }).catch(() => {});
  return { heard, close: () => { controller.abort(); return done; } };
}
const until = async (test, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 25))) if (await test()) return true;
  return false;
};

try {
  const doc = idOf(runtime, "page.html");
  assert.ok(doc, "page.html is a document of the folder");
  const tree = (await (await fetch(`${origin}/__gallery/folder/tree?dir=`)).json()).documents.map((each) => [each.name, each.format]);
  assert.deepEqual(tree.filter(([name]) => name === "page.html" || name === "note.md"), [["note.md", "markdown"], ["page.html", "web-html"]], "listed with its format beside the Markdown");
  assert.ok(!tree.some(([name]) => ["style.css", "app.js"].includes(name)), "a page's files are no documents");
  assert.deepEqual(tree.filter(([name]) => name === "secret.txt"), [["secret.txt", "text"]], "a .txt a plain text document (MF-1), which the content source serves none of all the same");

  // The host page: Gallery's own, its frame on the content source, its frame held to the source. The token in its config's
  // edit alone (W3: its words changed where they stand through Gallery's own route, as a text page's), never in what the content source
  // serves (below: the frame's page has none).
  const hosted = await raw(`${origin}/generated/${doc}.html`);
  assert.equal(hosted.status, 200);
  assert.ok(!/role="toolbar"/.test(hosted.body), "no bar of an edit mode over the stage (the top bar's old edit mode is gone)");
  assert.equal(hosted.body.split(TOKEN).length, 3, "the token in the page that holds the frame twice: its edit's and its 批注's (MF-12)");
  assert.match(hosted.headers["content-security-policy"], /^frame-ancestors 'self'; frame-src http:\/\/127\.0\.0\.1:\d+; script-src 'nonce-[\w+/=-]+'; object-src 'none'; base-uri 'none'; form-action 'none'$/, "restricted: its frame goes nowhere but the source; its one script by the answer's nonce (stage 1e)");
  const hostNonce = /script-src 'nonce-([^']+)'/.exec(hosted.headers["content-security-policy"])[1];
  assert.ok(hosted.body.includes(` nonce="${hostNonce}" src=`), "web-page.mjs carries that nonce");
  assert.equal(hosted.headers["set-cookie"], undefined, "no cookie");
  const config = JSON.parse(/<script type="application\/json" id="gallery-web">([^<]*)<\/script>/.exec(hosted.body)[1]);
  assert.equal(config.title, "报表", "its title: the file's <title>");
  assert.equal(config.sandbox, SANDBOX);
  assert.equal(config.trust, "restricted");
  assert.deepEqual(config.edit, { token: TOKEN, name: "page" }, "its words changed where they stand (2 MB at most): the token, the file's name for its unsaved words given back");
  assert.deepEqual(Object.keys(config.notes).sort(), ["token", "version"], "its 批注 (MF-12): the token, at any size, and (W2) the version it was served at");
  assert.equal(config.notes.token, TOKEN);
  assert.match(config.notes.version, /^h:[0-9a-f]{16}$/, "the mount's version of its bytes: the one a note's hint is stamped at (src/server/web-notes.mjs)");
  const source = runtime.content();
  const cap = source.capability;
  assert.ok(cap.length >= 24, "a capability of 18 random bytes");
  assert.equal(config.src, `${source.origin}/c/${cap}/fp-aaa111/page.html`);
  assert.equal(config.origin, source.origin);
  assert.notEqual(source.origin, origin, "another origin than Gallery's");
  const at = (relative, options) => raw(`${source.origin}/c/${cap}/fp-aaa111/${relative}`, options);

  // Served: the page with the frame script first, under the restricted policy, no CORS header, no cookie.
  const served = await at("page.html");
  assert.equal(served.status, 200);
  assert.match(served.headers["content-type"], /^text\/html/);
  assert.ok(served.body.startsWith('<!doctype html>\n<html><head><meta charset="utf-8"><script data-gallery-frame>'), "the frame's script right after its charset");
  // Its encoding read as the edit reads it (src/shared/page-charset.mjs; MF-5b's recheck, its fifth): an og:description that
  // mentions "charset=" no declaration (charset=utf-8 said), a <meta> Chrome reads with its http-equiv twice one (none said).
  assert.equal((await at("og.html")).headers["content-type"], "text/html; charset=utf-8");
  assert.equal((await at("gbk.html")).headers["content-type"], "text/html");
  assert.ok(served.body.includes(`var HOST = "${origin}"`), "the script tells the page that hosts it alone");
  assert.ok(!served.body.includes(TOKEN), "no token in the frame's page");
  assert.equal(served.headers["access-control-allow-origin"], undefined, "no CORS header");
  assert.equal(served.headers["cross-origin-resource-policy"], "same-origin");
  assert.equal(served.headers["set-cookie"], undefined);
  assert.match(served.headers["content-security-policy"], /connect-src 'self' data: blob:/);
  assert.match(served.headers["content-security-policy"], new RegExp(`frame-ancestors 'self' ${origin.replace(/\./g, "\\.")}`));
  // What it is asked for: a frame and the source's own fetch alone get a page; a page at the top, a plugin's, a shared worker never.
  assert.equal((await at("page.html", { headers: { "Sec-Fetch-Dest": "iframe", "Sec-Fetch-Site": "same-site" } })).status, 200, "the host page's frame");
  assert.equal((await at("page.html", { headers: { "Sec-Fetch-Dest": "iframe", "Sec-Fetch-Site": "same-origin" } })).status, 200, "a page of the folder framed by another of it");
  assert.equal((await at("page.html", { headers: { "Sec-Fetch-Dest": "empty", "Sec-Fetch-Site": "same-origin" } })).status, 200, "its own fetch");
  assert.equal((await at("page.html", { headers: { "Sec-Fetch-Dest": "document", "Sec-Fetch-Site": "same-site" } })).status, 403, "never a page at the top (no sandbox there)");
  assert.equal((await at("page.html", { headers: { "Sec-Fetch-Dest": "document", "Sec-Fetch-Site": "none" } })).status, 403, "typed into the address bar neither");
  assert.equal((await at("style.css", { headers: { "Sec-Fetch-Dest": "document", "Sec-Fetch-Site": "none" } })).status, 403, "nor any file of it at the top (an SVG would run there)");
  assert.equal((await at("page.html", { headers: { "Sec-Fetch-Dest": "script", "Sec-Fetch-Site": "same-origin" } })).status, 403, "a page as a script: no");
  assert.equal((await at("app.js", { headers: { "Sec-Fetch-Dest": "sharedworker", "Sec-Fetch-Site": "same-origin" } })).status, 403, "a shared worker refused (it would outlive the trust it was made under)");
  assert.equal((await at("page.html", { headers: { "Sec-Fetch-Dest": "embed" } })).status, 403);
  assert.equal((await at("app.js", { headers: { "Sec-Fetch-Dest": "script", "Sec-Fetch-Site": "same-origin" } })).status, 200, "its scripts as scripts");
  assert.equal(served.headers["x-content-type-options"], "nosniff");
  const sheet = await at("style.css", { headers: { Referer: `${source.origin}/c/${cap}/fp-aaa111/page.html` } });
  assert.equal(sheet.status, 200);
  assert.equal(sheet.headers["content-type"], "text/css; charset=utf-8");
  assert.equal((await at("data.json")).body, '{"a":1}\n', "data a page fetches");
  const part = await at("clip.mp4", { headers: { Range: "bytes=100-199" } });
  assert.deepEqual([part.status, part.headers["content-range"], part.body.length], [206, "bytes 100-199/4000", 100], "a range of a video");
  assert.equal((await at("clip.mp4", { headers: { Range: "bytes=9000-" } })).status, 416);
  // The one answer of a file's bytes (src/server/file-answer.mjs): its stamp its tag, a suffix, several ranges the whole, If-Range.
  assert.match(part.headers.etag, /^"[0-9a-f]{12}"$/, "its tag: the file's stamp, as the media routes'");
  assert.deepEqual([(await at("clip.mp4", { headers: { Range: "bytes=-10" } })).headers["content-range"], (await at("clip.mp4", { headers: { Range: "bytes=0-1,5-6" } })).status], ["bytes 3990-3999/4000", 200], "a suffix; several ranges the whole");
  assert.equal((await at("clip.mp4", { headers: { Range: "bytes=10-5" } })).status, 416, "an end before its start: 416");
  assert.equal((await at("clip.mp4", { headers: { Range: "bytes=0-9", "If-Range": part.headers.etag } })).status, 206, "If-Range its tag: the range");
  assert.equal((await at("clip.mp4", { headers: { Range: "bytes=0-9", "If-Range": '"000000000000"' } })).status, 200, "If-Range another: the whole");
  assert.equal((await at("clip.mp4", { headers: { "If-None-Match": part.headers.etag } })).status, 304);
  assert.equal((await at("page.html", { method: "HEAD" })).status, 200);

  // Refused: what is no web page's or not the folder's to give.
  const refused = ["secret.txt", "note.md", ".env", ".git/config", ".hidden/a.css", "node_modules/pkg/a.js", "ignored/a.css", "ws/a.css", "nothing.css", "%2e%2e/outside/leak.css", "..%2foutside%2fleak.css", ".gitignore"];
  if (linked) refused.push("link/leak.css");
  for (const relative of refused) assert.equal((await at(relative)).status, 404, `${relative} refused`);
  if (process.platform === "win32") assert.equal((await at("GIT~1/config")).status, 404, "a short name of .git refused (its real path checked)");
  assert.equal((await raw(`${source.origin}/c/${"A".repeat(cap.length)}/fp-aaa111/page.html`)).status, 404, "another capability: 404");
  assert.equal((await raw(`${source.origin}/c/${cap}/fp-bbb222/theirs.html`)).status, 404, "another folder's id with this capability: 404");
  assert.equal((await raw(`${source.origin}/page.html`)).status, 404);
  assert.equal((await at("page.html", { headers: { Host: `localhost:${source.port}` } })).status, 403, "Host localhost: refused (one origin)");
  assert.equal((await at("page.html", { headers: { Host: "evil.example" } })).status, 403, "another Host (DNS rebinding): refused");
  assert.equal((await at("page.html", { headers: { Host: `127.0.0.1:${source.port + 1}` } })).status, 403);
  assert.equal((await at("page.html", { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403, "a request another site started: refused");
  assert.equal((await at("page.html", { headers: { "Sec-Fetch-Site": "same-site" } })).status, 200, "the workbench's (another port of 127.0.0.1)");
  assert.equal((await at("app.js", { headers: { "Service-Worker": "script" } })).status, 403, "a service worker refused");
  assert.equal((await at("page.html", { method: "POST" })).status, 405);
  assert.equal((await at("page.html", { method: "OPTIONS", headers: { Origin: "http://evil.example", "Access-Control-Request-Method": "GET" } })).status, 405, "no preflight answered");

  // Another folder: a port (an origin) of its own, its own capability; neither opens the other's files.
  const theirHost = await raw(`${theirOrigin}/generated/${idOf(theirs, "theirs.html")}.html`);
  assert.equal(theirHost.status, 200);
  const theirSource = theirs.content();
  assert.notEqual(theirSource.port, source.port, "a port of its own");
  assert.notEqual(theirSource.capability, cap);
  assert.equal((await raw(`${theirSource.origin}/c/${cap}/fp-bbb222/theirs.css`)).status, 404, "this folder's capability opens nothing of theirs");
  assert.equal((await raw(`${source.origin}/c/${theirSource.capability}/fp-bbb222/theirs.css`)).status, 404, "theirs nothing here");
  assert.equal((await raw(`${theirSource.origin}/c/${theirSource.capability}/fp-bbb222/theirs.css`)).status, 200);

  // Trusted: the network open (the policy frames it and no more), the host page's frame free.
  await write(path.join(state, "settings.json"), JSON.stringify({ version: 1, trust: "trusted" }));
  assert.equal((await at("page.html")).status, 404, "the trust changed: the old capability answers nothing (a page, a worker or a frame of the old trust keeps no address)");
  const trustedCap = source.capability;
  assert.notEqual(trustedCap, cap, "a new capability for the new trust");
  const trustedAt = (relative) => raw(`${source.origin}/c/${trustedCap}/fp-aaa111/${relative}`);
  assert.equal((await trustedAt("page.html")).headers["content-security-policy"], policyOf("trusted", origin));
  assert.match((await raw(`${origin}/generated/${doc}.html`)).headers["content-security-policy"], /frame-src http:\/\/127\.0\.0\.1:\d+ https:;/);
  await write(path.join(state, "settings.json"), JSON.stringify({ version: 1, trust: "restricted" }));
  assert.equal((await trustedAt("page.html")).status, 404, "taken back: the trusted capability answers nothing either");
  assert.notEqual(source.capability, trustedCap);
  const back = source.capability;
  const atNow = (relative, options) => raw(`${source.origin}/c/${back}/fp-aaa111/${relative}`, options);
  assert.equal((await atNow("page.html")).status, 200);

  // Its stream: a file the page loaded changed (style.css, asked for by page.html), the page told again; the page itself too.
  const events = stream(doc);
  try {
    assert.ok(await until(() => events.heard.length >= 1), "told its version as it connects");
    const first = events.heard[0];
    assert.match(first, /^report [0-9a-f]{16}-\d+-r$/, first);
    await write(path.join(root, "style.css"), "p { color: blue }\n");
    await runtime.noticed(["style.css"]);
    assert.ok(await until(() => events.heard.length >= 2), "a sheet it loaded changed: told");
    assert.notEqual(events.heard[1], first);
    await write(path.join(root, "secret.txt"), "changed");
    await runtime.noticed(["secret.txt"]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(events.heard.length, 2, "a file it never loaded: nothing told");
    await write(path.join(root, "page.html"), (await fs.readFile(path.join(root, "page.html"), "utf8")).replace("<p>一</p>", "<p>二</p>"));
    await runtime.noticed(["page.html"]);
    assert.ok(await until(() => events.heard.length >= 3), "the page itself changed: told");
    assert.ok(updated.includes(doc), "the sidebar's dot (someone else changed a page opened)");
    await write(path.join(state, "settings.json"), JSON.stringify({ version: 1, trust: "trusted" }));
    await runtime.refresh();
    assert.ok(await until(() => events.heard.length >= 4 && events.heard.at(-1).endsWith("-t")), "the folder trusted: told again");
    await write(path.join(state, "settings.json"), JSON.stringify({ version: 1, trust: "restricted" }));
    await runtime.refresh();
    // The icon changed from the sidebar: told on its stream (the page says it to the workbench).
    assert.equal((await post("/__gallery/workspace/icon", { slug: doc, icon: "📊" })).status, 200);
    assert.ok(await until(() => events.heard.includes('icon "📊"')), "its icon told");
  } finally {
    await events.close();
  }

  // Its history: the file's own text, kept as its page was served and as it changed; listed with its lines; a version's
  // page (its key); restored (the reader's), and the restore undone.
  const listed = await post("/__gallery/edit/history", { slug: doc, action: "versions" });
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  const versions = listed.body.versions;
  assert.ok(versions.length >= 2, JSON.stringify(versions));
  assert.equal(versions[0].current, true);
  assert.deepEqual(versions[0].counts, { added: 1, changed: 0, removed: 1 }, "one line changed: one in, one out");
  assert.equal(versions[0].lines, true);
  assert.equal(versions.at(-1).counts, null, "the first: nothing before it");
  assert.equal(versions.at(-1).by, null);
  assert.equal(versions[0].by, "agent", "someone else's write (外部)");
  const viewed = await raw(`${origin}${versions[0].view.replace("/~fp-aaa111", "")}`);
  assert.equal(viewed.status, 200);
  assert.ok(viewed.body.includes("&lt;p&gt;二&lt;/p&gt;") && viewed.body.includes('data-kind="del"'), "the version's lines, the one it changed marked");
  assert.match(viewed.headers["content-security-policy"], /default-src 'none'/);
  assert.equal((await raw(`${origin}/generated/${doc}.html?version=${versions[0].id}&key=${"0".repeat(32)}`)).status, 404, "another key: none");
  assert.equal((await raw(`${origin}${versions[0].view.replace("/~fp-aaa111", "")}`, { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  const older = versions.at(-1);
  const restored = await post("/__gallery/edit/history", { slug: doc, action: "restore", version: older.id });
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  assert.ok((await fs.readFile(path.join(root, "page.html"), "utf8")).includes("<p>一</p>"), "the file is the version again");
  const dots = updated.length;
  await runtime.noticed(["page.html"]);
  assert.equal(updated.length, dots, "the reader's own restore: no sidebar dot");
  const again = await post("/__gallery/edit/history", { slug: doc, action: "versions" });
  assert.equal(again.body.versions[0].kind, "restore");
  assert.equal(again.body.versions[0].by, "reader");
  assert.equal((await post("/__gallery/edit/history", { slug: doc, action: "undo", undo: restored.body.undo })).status, 200);
  assert.ok((await fs.readFile(path.join(root, "page.html"), "utf8")).includes("<p>二</p>"), "undone");
  assert.equal((await post("/__gallery/edit/history", { slug: doc, action: "versions" }, "x")).status, 403, "the token checked");

  // The edit service never takes such a file: no commit writes it.
  const before = await fs.readFile(path.join(root, "page.html"), "utf8");
  const commit = await post("/__gallery/edit/commit", { slug: doc, opening: null, texts: [], units: [], touch: [] });
  assert.notEqual(commit.status, 200, JSON.stringify(commit.body));
  assert.equal(await fs.readFile(path.join(root, "page.html"), "utf8"), before, "untouched");
  assert.equal(runtime.edits().known ? await runtime.edits().known(doc) : false, false);

  // Its port kept for the folder's next start (a page's localStorage stays where it was).
  assert.equal(JSON.parse(await fs.readFile(path.join(state, "content.json"), "utf8")).port, source.port);
  // Nothing of Gallery's in the folder.
  assert.ok(!(await fs.readdir(root)).some((name) => /^\.gallery|content\.json|docs\.json/.test(name)));
} finally {
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => theirServer.close(resolve));
  server.closeAllConnections?.();
  await runtime.close();
  await theirs.close();
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
console.log("folder-web: ok");
