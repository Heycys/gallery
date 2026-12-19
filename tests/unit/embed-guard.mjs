import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { parse } from "parse5";
import { sha256Of } from "../../src/core/snapshots.mjs";
import { EMBED_REFUSED_DESTS, createEmbedSource, embedHtml, embedPolicy } from "../../src/server/embed-source.mjs";
import { createSnapshotStore } from "../../src/server/snapshot-store.mjs";
import { NONCE_MARK } from "../../src/server/trusted-page.mjs";
import { EMBED_SCRIPT } from "../../src/shared/embed.mjs";

// The embed source's guard (docs/embed.md "The embed and its two protocols": src/server/embed-source.mjs), as the plan's
// checks name it. Every request without a panel's live capability answers 404 (no capability, one of none, one disposed, one
// left unused past its time, one pushed out, the server stopped); every request of another Host, another method, for an
// <embed>, an <object>, a worker or a service worker, of another site for the page's own files, of the wrong kind for a file,
// with another origin's Origin, refused; the page's policy exactly the plan's, every directive (no fetch, framed by the declared
// origin alone); the page's scripts Gallery's own at the panel's address and nothing inline but its data (the trusted page's
// nonce mark never served, a document's script never there); a snapshot withdrawn whole says so and serves nothing of it.
// (That none of them holds the main server's edit token, and that the main server serves none of them: tests/unit/host-routes.mjs,
// which makes them through a running server's POST /__gallery/host/panel.)

const root = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "embed-guard-")));
const data = path.join(root, "data");
// The kit's files as a built kit has them (a few of them: the page names them; the page's script).
const kit = path.join(root, "kit");
const vendor = path.join(root, "vendor");
fs.mkdirSync(path.join(vendor, "katex", "fonts"), { recursive: true });
fs.mkdirSync(kit, { recursive: true });
for (const file of ["runtime.js", "state.js", "tokens.js", "ui.js", "math.js", "tables.js", "code.js", "sheets.js", "dialogs.js", "charts.js"]) fs.writeFileSync(path.join(kit, file), `/* ${file} */`);
fs.writeFileSync(path.join(kit, "report.css"), "body{}");
fs.writeFileSync(path.join(kit, EMBED_SCRIPT), "/* the page's script */");
fs.writeFileSync(path.join(vendor, "katex", "fonts", "KaTeX_Main-Regular.woff2"), "wOF2");
fs.writeFileSync(path.join(vendor, "katex", "katex.min.css"), ".katex{}");

const store = createSnapshotStore({ data });
const encode = (text) => new TextEncoder().encode(text);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==", "base64");
// A document with what must never run: an HTML block's script and a handler, a link of javascript:.
const TEXT = `# 标题\n\n正文 $x^2$ 一段。\n\n![图](assets/a.png)\n\n<script>window.ran = 1</script>\n\n<img src="x" onerror="window.ran = 2">\n\n[链接](javascript:alert(1))\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n${NONCE_MARK} 文中的字\n`;
const source = encode(TEXT);
const put = await store.put({ artifact: { id: "doc-1", sha256: sha256Of(source) }, path: "docs/report.md", format: "markdown", source, resources: [{ path: "docs/assets/a.png", sha256: sha256Of(PNG), bytes: PNG }] });
assert.ok(put.ok, JSON.stringify(put));
const snapshot = put.id;

let clock = 1_000_000;
const HOST = "http://127.0.0.1:5173";
const embed = createEmbedSource({ store, files: { kit, vendor }, now: () => clock, idle: 60_000, most: 3, logger: { warn() {} } });
const made = await embed.open({ snapshot, origin: HOST });
const base = new URL(made.address);
const port = Number(base.port);
const cap = base.pathname.split("/")[2];
assert.equal(made.origin, `http://127.0.0.1:${port}`);
assert.match(cap, /^[A-Za-z0-9_-]{24}$/, "a capability of 18 random bytes");
assert.notEqual(made.panel, cap, "the panel's id, which messages carry, is not its capability");

// A request of the source, every header as given (Host the right one unless given).
const ask = (pathname, { method = "GET", headers = {} } = {}) => new Promise((resolve, reject) => {
  const request = http.request({ host: "127.0.0.1", port, path: pathname, method, setHost: false, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, text: Buffer.concat(chunks).toString("utf8") }));
  });
  request.on("error", reject);
  request.end();
});
const page = `/e/${cap}/`;

// ---------- the page: the header combinations ----------
// [what, headers, status]: a frame's navigation (cross-site, the host's), a window of its own (none), a host's process (none at
// all) served; an <embed>, an <object>, a worker of any kind refused; a page's script or picture asking for it refused.
const PAGE_TABLE = [
  ["a frame of the host's", { "Sec-Fetch-Dest": "iframe", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate" }, 200],
  ["a frame of the same site", { "Sec-Fetch-Dest": "iframe", "Sec-Fetch-Site": "same-site" }, 200],
  ["a frame (frameset)", { "Sec-Fetch-Dest": "frame", "Sec-Fetch-Site": "cross-site" }, 200],
  ["a window of its own, typed", { "Sec-Fetch-Dest": "document", "Sec-Fetch-Site": "none" }, 200],
  ["a window of its own, opened by the host", { "Sec-Fetch-Dest": "document", "Sec-Fetch-Site": "cross-site" }, 200],
  ["a host's process (no Sec-Fetch)", {}, 200],
  ["its own origin's Origin", { Origin: `http://127.0.0.1:${port}` }, 200],
  ...[...EMBED_REFUSED_DESTS].map((dest) => [`Sec-Fetch-Dest ${dest}`, { "Sec-Fetch-Dest": dest, "Sec-Fetch-Site": "cross-site" }, 403]),
  ["a script asking for the page", { "Sec-Fetch-Dest": "script", "Sec-Fetch-Site": "cross-site" }, 403],
  ["a picture asking for the page", { "Sec-Fetch-Dest": "image", "Sec-Fetch-Site": "cross-site" }, 403],
  ["a fetch of another page (Origin)", { "Sec-Fetch-Dest": "empty", "Sec-Fetch-Site": "cross-site", Origin: HOST }, 403],
  ["an opaque origin's request", { Origin: "null" }, 403],
  ["a service worker's script", { "Service-Worker": "script" }, 403],
  ["another Host: localhost", { Host: `localhost:${port}` }, 403],
  ["another Host: another port", { Host: `127.0.0.1:${port + 1}` }, 403],
  ["another Host: a name made to point here", { Host: `attacker.example:${port}` }, 403],
  ["another Host: no port", { Host: "127.0.0.1" }, 403],
];
for (const [what, headers, status] of PAGE_TABLE) assert.equal((await ask(page, { headers })).status, status, `the page, ${what}`);
for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) assert.equal((await ask(page, { method })).status, 405, `${method} refused`);
assert.equal((await ask(page, { method: "HEAD" })).status, 200, "HEAD answered");
for (const view of ["rendered", "source"]) assert.equal((await ask(`${page}${view}`, { headers: { "Sec-Fetch-Dest": "iframe" } })).status, 200, `the ${view} view`);
assert.equal((await ask(`${page}edit`)).status, 404, "no view but the two");

// ---------- the page's files: its own requests alone, each of its kind ----------
const own = { "Sec-Fetch-Site": "same-origin" };
const FILE_TABLE = [
  ["the page's script", `${page}${EMBED_SCRIPT}`, { ...own, "Sec-Fetch-Dest": "script" }, 200],
  ["a kit script", `${page}kit/runtime.js`, { ...own, "Sec-Fetch-Dest": "script" }, 200],
  ["the kit's styles", `${page}kit/report.css`, { ...own, "Sec-Fetch-Dest": "style" }, 200],
  ["a KaTeX font", `${page}vendor/katex/fonts/KaTeX_Main-Regular.woff2`, { ...own, "Sec-Fetch-Dest": "font" }, 200],
  ["a picture of the snapshot", `${page}r/docs/assets/a.png`, { ...own, "Sec-Fetch-Dest": "image" }, 200],
  ["a picture, a host's process", `${page}r/docs/assets/a.png`, {}, 200],
  ["a script of another site", `${page}kit/runtime.js`, { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Dest": "script" }, 403],
  ["a script of the same site", `${page}kit/runtime.js`, { "Sec-Fetch-Site": "same-site", "Sec-Fetch-Dest": "script" }, 403],
  ["a script typed in (none)", `${page}kit/runtime.js`, { "Sec-Fetch-Site": "none", "Sec-Fetch-Dest": "document" }, 403],
  ["a picture of another site", `${page}r/docs/assets/a.png`, { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Dest": "image" }, 403],
  ["a script as a style", `${page}kit/runtime.js`, { ...own, "Sec-Fetch-Dest": "style" }, 403],
  ["a style as a script", `${page}kit/report.css`, { ...own, "Sec-Fetch-Dest": "script" }, 403],
  ["a picture as a script", `${page}r/docs/assets/a.png`, { ...own, "Sec-Fetch-Dest": "script" }, 403],
  ["a script as a document", `${page}kit/runtime.js`, { ...own, "Sec-Fetch-Dest": "document" }, 403],
  ["a script for a worker", `${page}kit/runtime.js`, { ...own, "Sec-Fetch-Dest": "worker" }, 403],
  ["a file of the kit's not named", `${page}kit/chart-frame.js`, own, 404],
  ["a path out of the kit", `${page}kit/../token`, own, 404],
  ["a path out of the kit, encoded", `${page}kit/%2e%2e%2ftoken`, own, 404],
  ["a picture not listed", `${page}r/docs/assets/b.png`, own, 404],
  ["a picture by another path", `${page}r/assets/a.png`, own, 404],
  ["a picture by a path up (a slash encoded in a part)", `${page}r/docs/..%2Fdocs/assets/a.png`, own, 404],
  ["a picture by a path with a backslash", `${page}r/docs%5Cassets%5Ca.png`, own, 404],
  ["the snapshot's source", `${page}r/docs/report.md`, own, 404],
];
for (const [what, pathname, headers, status] of FILE_TABLE) assert.equal((await ask(pathname, { headers })).status, status, what);

// Every answer's own headers.
for (const pathname of [page, `${page}kit/runtime.js`, `${page}r/docs/assets/a.png`, "/nothing"]) {
  const answer = await ask(pathname, { headers: own });
  assert.equal(answer.headers["x-content-type-options"], "nosniff", pathname);
  assert.equal(answer.headers["cross-origin-resource-policy"], "same-origin", pathname);
  assert.equal(answer.headers["referrer-policy"], "no-referrer", pathname);
  assert.equal(answer.headers["access-control-allow-origin"], undefined, `${pathname}: no CORS header`);
  assert.ok(answer.headers["content-security-policy"], `${pathname}: a policy`);
}
const picture = await ask(`${page}r/docs/assets/a.png`, { headers: own });
assert.equal(picture.headers["content-type"], "image/png");
assert.match(picture.headers["content-security-policy"], /sandbox/, "a picture opened by its address runs nothing");

// ---------- the page's policy: every directive ----------
const served = await ask(page, { headers: { "Sec-Fetch-Dest": "iframe" } });
const policy = Object.fromEntries(served.headers["content-security-policy"].split(";").map((part) => part.trim().split(/\s+/)).map(([name, ...values]) => [name, values.join(" ")]));
assert.deepEqual(policy, {
  "default-src": "'none'", "script-src": "'self'", "style-src": "'self' 'unsafe-inline'", "img-src": "'self' data:", "font-src": "'self'",
  "connect-src": "'none'", "frame-ancestors": HOST, "base-uri": "'none'", "form-action": "'none'",
}, "the embed's policy, exactly the plan's");
assert.equal(served.headers["content-security-policy"], embedPolicy(HOST));
assert.equal(served.headers["content-type"], "text/html; charset=utf-8");
assert.equal(served.headers["cache-control"], "no-store");

// ---------- what the page holds ----------
const html = served.text;
const scripts = [];
const walk = (node) => {
  for (const child of node.childNodes ?? []) {
    if (child.tagName === "script") scripts.push(Object.fromEntries(child.attrs.map(({ name, value }) => [name, value])));
    if (child.attrs?.some(({ name }) => /^on/i.test(name))) assert.fail(`a handler attribute served: <${child.tagName} ${child.attrs.map(({ name }) => name).join(" ")}>`);
    walk(child);
    if (child.content) walk(child.content);
  }
};
walk(parse(html));
assert.ok(scripts.length >= 2, "the kit's scripts and the page's");
for (const each of scripts) {
  if (each.type === "application/json") {
    assert.equal(each.id, "gallery-embed", "the page's data alone is inline (no policy runs it)");
    continue;
  }
  assert.ok(each.src?.startsWith(`/e/${cap}/`), `a script of the panel's address alone: ${JSON.stringify(each)}`);
  assert.equal(each.nonce, undefined, "no nonce on a script");
}
assert.ok(scripts.some((each) => each.src === `/e/${cap}/${EMBED_SCRIPT}`), "the page's script");
assert.ok(!html.includes(NONCE_MARK), "the trusted page's nonce mark never served (a document's words holding it neither)");
assert.ok(!/\snonce=/i.test(html), "no nonce attribute left");
assert.ok(!/<meta[^>]+http-equiv/i.test(html) && !/<base[\s>]/i.test(html), "no meta http-equiv, no base");
assert.ok(!/window\.ran/.test(html.replace(/<script type="application\/json" id="gallery-embed">[\s\S]*?<\/script>/, "")), "the document's script and handler are no tags of the page (its HTML blocks are grey lines)");
assert.ok(!/href="javascript:/i.test(html), "no link of javascript:");
const config = JSON.parse(/<script type="application\/json" id="gallery-embed">([\s\S]*?)<\/script>/.exec(html)[1]);
assert.equal(config.host, HOST, "the page posts to the declared origin");
assert.equal(config.panel, made.panel);
assert.equal(config.snapshot, snapshot);
assert.deepEqual(config.artifact, { id: "doc-1", sha256: sha256Of(source) });
assert.ok(!JSON.stringify(config).includes(cap) || config.base === `/e/${cap}/`, "the capability only as the page's own address");
assert.ok(config.lines.length > 0 && config.headings.length === 1, "its units' lines and its headings");
// embedHtml alone: every script but those kept goes, an inline one, a typed one, one of another address, one in a template.
const cleaned = embedHtml(`<!doctype html><html><head><meta http-equiv="refresh" content="0;url=https://x.test"><base href="https://x.test/"><script nonce="${NONCE_MARK}">a()</script><script src="/k.js" type="module"></script></head><body><template><script>b()</script></template><svg><script>c()</script></svg><script src="/k.js" nonce="${NONCE_MARK}"></script><script src="/other.js"></script></body></html>`, { kept: new Set(["/k.js"]), language: "en", tail: "<i>tail</i>" });
assert.deepEqual([...cleaned.matchAll(/<script[^>]*>/g)].map((match) => match[0]), ['<script src="/k.js" >'], cleaned);
assert.ok(cleaned.includes('data-ge-language="en"') && cleaned.includes("<i>tail</i></body>") && !cleaned.includes("refresh") && !cleaned.includes("<base"), cleaned);

// ---------- the source view: no script of its own inline ----------
const sourceView = (await ask(`${page}source`, { headers: { "Sec-Fetch-Dest": "iframe" } })).text;
assert.ok(!/<script(?![^>]*\bsrc=)(?![^>]*application\/json)[^>]*>/.test(sourceView), "the source view's inline scripts taken out");
assert.ok(sourceView.includes("window.ran = 1".replace(/</g, "&lt;")), "the source's words shown as words");
assert.ok(!sourceView.includes(NONCE_MARK));

// ---------- capabilities ----------
for (const [what, pathname] of [["no capability", "/"], ["no capability, the prefix", "/e/"], ["an empty one", "/e//"], ["one of none", `/e/${"A".repeat(24)}/`], ["one cut short", `/e/${cap.slice(0, 23)}/`], ["one longer", `/e/${cap}x/`], ["its case changed", `/e/${cap.toUpperCase() === cap ? cap.toLowerCase() : cap.toUpperCase()}/`], ["the panel's id as one", `/e/${made.panel}/`]]) {
  assert.equal((await ask(pathname)).status, 404, what);
}
// Left unused past its time: gone (and stays gone).
clock += 59_000;
assert.equal((await ask(page)).status, 200, "used within its time");
clock += 60_001;
assert.equal((await ask(page)).status, 404, "an expired capability");
clock += 1;
assert.equal((await ask(`${page}kit/runtime.js`, { headers: own })).status, 404, "an expired capability's files");
// Disposed: gone, its files too.
const second = await embed.open({ snapshot, origin: HOST, view: "source" });
const secondPage = new URL(second.address).pathname;
assert.equal((await ask(secondPage)).status, 200);
assert.match((await ask(secondPage)).text, /class="ln"/, "first shown in the view the host asked for");
assert.ok(embed.dispose(second.panel));
assert.equal(embed.dispose(second.panel), false, "disposed once");
for (const pathname of [secondPage, `${secondPage}rendered`, `${secondPage}kit/runtime.js`, `${secondPage}r/docs/assets/a.png`]) assert.equal((await ask(pathname, { headers: own })).status, 404, `a disposed panel: ${pathname}`);
// Past `most` panels, the one used longest ago goes.
const opened = [];
for (let at = 0; at < 4; at++) {
  clock += 10;
  opened.push(await embed.open({ snapshot, origin: HOST }));
}
assert.equal((await ask(new URL(opened[0].address).pathname)).status, 404, "pushed out past the most");
assert.equal((await ask(new URL(opened[3].address).pathname)).status, 200);
// A declared origin of no shape: no panel.
for (const origin of ["*", "http://a.test/x", "'self'", "http://a.test; script-src *", "javascript://x"]) await assert.rejects(embed.open({ snapshot, origin }), /origin/, origin);
// Each panel's frame-ancestors its own host's alone.
const elsewhere = await embed.open({ snapshot, origin: "https://other.example" });
assert.match((await ask(new URL(elsewhere.address).pathname)).headers["content-security-policy"], /frame-ancestors https:\/\/other\.example;/);

// ---------- withdrawn whole: the page says so, nothing of it served ----------
const kept = opened[3];
const keptPage = new URL(kept.address).pathname;
const revoked = await store.revoke({ id: snapshot });
assert.ok(revoked.ok);
assert.ok(embed.revoked(revoked).includes(kept.panel), "the panels of the snapshot named");
const notice = await ask(keptPage, { headers: { "Sec-Fetch-Dest": "iframe" } });
assert.equal(notice.status, 200);
assert.ok(!notice.text.includes("正文") && !notice.text.includes("标题"), "nothing of the snapshot in the page");
assert.equal(JSON.parse(/<script type="application\/json" id="gallery-embed">([\s\S]*?)<\/script>/.exec(notice.text)[1]).problem, "revoked");
assert.equal(notice.headers["content-security-policy"], embedPolicy(HOST));
assert.equal((await ask(`${keptPage}r/docs/assets/a.png`, { headers: own })).status, 404, "its pictures not served");

// ---------- stopped: no capability outlives the server ----------
await embed.close();
await assert.rejects(ask(keptPage), /ECONNREFUSED|ECONNRESET/, "the server stopped");

console.log(`Checked the embed source's guard: ${PAGE_TABLE.length} header combinations of the page and ${FILE_TABLE.length} of its files (Host exact, GET and HEAD alone, no <embed>, <object>, worker or service worker, another site's request of its files refused, each file of its kind, another origin's Origin refused, CORP same-origin, no referrer, no CORS); no capability, one of none, an expired one, a disposed panel's, one pushed out, the server stopped: 404 or nothing; the page's policy every directive of the plan's, framed by the declared origin alone; its scripts the kit's and its own at the panel's address, nothing inline but its data, no nonce or nonce mark, no document script or handler; a snapshot withdrawn whole said so with nothing of it served.`);
