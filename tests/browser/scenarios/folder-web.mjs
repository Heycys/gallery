import { showAlternate } from "../menu-alternate.mjs";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { addByCommand } from "./folder-sidebar.mjs";

// A local folder's plain .html (docs/folders.md "Plain HTML", stage P5 of the local folders):
// shown as it is in a sandbox on the folder's content source, its relative sheet, script and data loaded (folderWeb);
// the network shut while the folder is restricted, the bar 这个页面要联网… shown, open once it is trusted, against a server
// of the test's standing for the internet (folderWebNet); what a page there cannot reach: the workbench's document, the
// token, Gallery's /__gallery/ and Vite's files, a dot file, another site by sending its own frame there (folderWebGuard);
// the page shown again where the reader is when a file it loaded changes, or the page itself (folderWebReload); its icon
// in the sidebar and the top bar, never in the file (folderWebIcon); the page shown again back where the reader was at once, no
// animation of a page that scrolls smoothly (folderWebScrollInstant).

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};

/** A folder of a plain page, its sheet, its script, its data (and a tall page to scroll, a probe made by the scenario that needs it). */
async function makeSite(t, name = "site") {
  const root = path.join(t.root, name);
  await write(path.join(root, "report.html"), `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>销售报表</title><link rel="stylesheet" href="look/style.css"></head>
<body><h1 id="head">销售报表</h1><p id="count">读取中</p><div id="tall"></div>
<script type="module" src="app.js"></script></body></html>
`);
  await write(path.join(root, "look", "style.css"), "#head { color: rgb(200, 30, 30); }\n#tall { height: 3000px; }\n");
  await write(path.join(root, "app.js"), `const data = await fetch("./data/data.json").then((response) => response.json());
document.getElementById("count").textContent = "共 " + data.rows.length + " 行";
localStorage.setItem("seen", String(Number(localStorage.getItem("seen") || 0) + 1));
document.body.dataset.seen = localStorage.getItem("seen");
document.body.dataset.ready = "1";
`);
  await write(path.join(root, "data", "data.json"), JSON.stringify({ rows: [1, 2, 3] }));
  await write(path.join(root, "notes.md"), "# 笔记\n");
  await write(path.join(root, ".env"), "SECRET=nope");
  return { root, id: null };
}

// The top bar's 「···」 opened (the workbench's: the button pressed), its items' words in order; with `has`, opened again until one
// of them is it (the page tells the bar its title edits a moment after it is shown: hi-title), at most `timeout` ms. Left open.
async function moreItems(t, waitFor, { has = null, timeout = 4000 } = {}) {
  let items = [];
  await waitFor(t, async () => {
    if (await t.page.evaluate(() => Boolean(document.querySelector("[role=menu]")))) {
      await t.press("Escape");
      await t.sleep(150);
    }
    await t.page.evaluate(() => document.querySelector('.topbar .icon-btn[aria-label="操作"]').click());
    const shown = await waitFor(t, () => t.page.evaluate(() => document.querySelectorAll("[role=menu] [role=menuitem]").length > 0), 2000);
    items = shown ? await t.page.evaluate(() => [...document.querySelectorAll("[role=menu] [role=menuitem]:not(.mi-swap), [role=menu] [role=menuitemcheckbox]")].map((node) => node.textContent.trim())) : [];
    return !has || items.some((item) => item.includes(has));
  }, timeout);
  return items;
}
// 「···」 › `label` pressed with the mouse; false where it is not there.
async function pressMore(t, waitFor, label) {
  const items = await moreItems(t, waitFor, { has: label });
  const at = items.findIndex((item) => item.includes(label));
  if (at < 0) {
    await t.press("Escape");
    return false;
  }
  const handle = await t.page.evaluateHandle((at) => [...document.querySelectorAll("[role=menu] [role=menuitem]:not(.mi-swap), [role=menu] [role=menuitemcheckbox]")][at], at);
  await handle.asElement().click();
  return true;
}

const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;
const docIdOf = (t, folder, name) => t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id.split("/")[1] ?? null, docRow(folder, name));

// The page that holds a plain page's frame (shown, not pending), and the frame of the page itself on the content source.
async function webFrames(t, waitFor, folder, doc, { timeout = 15000, ready = true } = {}) {
  let found = null;
  const came = await waitFor(t, async () => {
    found = null;
    for (const frame of t.page.frames()) {
      if (!frame.url().includes(`/~${folder.id}/generated/${doc}.html`) || frame.isDetached()) continue;
      const element = await frame.frameElement().catch(() => null);
      if (!element || !(await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false))) continue;
      const inner = frame.childFrames().find((child) => /^http:\/\/127\.0\.0\.1:\d+\/c\//.test(child.url()) && !child.isDetached());
      if (!inner) continue;
      if (ready && !(await inner.evaluate(() => document.body?.dataset.ready === "1").catch(() => false))) continue;
      found = { host: frame, inner };
    }
    return Boolean(found);
  }, timeout);
  return came ? found : null;
}

// A server standing for the internet: another port of this computer, which answers anyone (CORS *) and keeps what it was asked.
async function outsideServer() {
  const asked = [];
  const server = http.createServer((request, response) => {
    asked.push(request.url);
    response.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
    response.end(JSON.stringify({ rate: 7.1 }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { asked, origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }) };
}

// The errors a page of the folder's own is expected to log (its policy stopping a request, a fetch refused across origins):
// taken out of what the run checks, the rest checked here.
function expectedErrors(t, label) {
  const left = t.takeErrors().filter((text) => !/Content Security Policy|Refused to (connect|load|frame)|Failed to fetch|blocked by CORS|net::ERR_(BLOCKED_BY_CSP|FAILED|ABORTED)|Fetch API cannot load|status of 403|Failed to load resource|Ignored call to '(?:confirm|prompt|alert)\(\)'/i.test(text));
  t.check(left.length === 0, `${label}: no other page error`, left.join(" | "));
}

async function openSite(t, { openHome, waitFor, workbenchPost }, site, name = "report.html") {
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, site)).status === 200, "registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(site, name), { timeout: 10000 });
  const doc = await docIdOf(t, site, name);
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(site, name));
  return doc;
}

export async function folderWeb(t, helpers) {
  const { waitFor } = helpers;
  const site = await makeSite(t);
  const doc = await openSite(t, helpers, site);
  const row = await t.page.evaluate((selector) => {
    const node = document.querySelector(selector);
    return { format: node?.dataset.format, ext: node?.querySelector(".row-ext")?.textContent, icon: node?.querySelector(".row-icon svg") ? "svg" : node?.querySelector(".row-icon")?.textContent };
  }, docRow(site, "report.html"));
  t.check(row.format === "web-html" && row.ext === ".html" && row.icon === "svg", "the sidebar lists the .html beside the Markdown, its format's icon, its extension faint", JSON.stringify(row));
  const frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened: a page of Gallery's holding the page's own frame on the content source");
  if (!frames) return;
  const { host, inner } = frames;
  const shown = await inner.evaluate(() => ({ color: getComputedStyle(document.getElementById("head")).color, count: document.getElementById("count").textContent, seen: document.body.dataset.seen, origin: location.origin, script: Boolean(document.querySelector("script[data-gallery-frame]")) }));
  t.check(shown.color === "rgb(200, 30, 30)" && shown.count === "共 3 行", "its relative sheet, module script and fetched data all work", JSON.stringify(shown));
  t.check(shown.seen === "1", "localStorage works (the content source's own origin)", JSON.stringify(shown));
  t.check(!shown.script, "the frame's script took itself out of the page");
  const app = new URL(t.home()).origin;
  t.check(shown.origin !== app && /^http:\/\/127\.0\.0\.1:\d+$/.test(shown.origin), "another origin than Gallery's", shown.origin);
  const hosted = await host.evaluate(() => ({ sandbox: document.querySelector("iframe.web-frame")?.getAttribute("sandbox"), bar: document.querySelector(".web-bar")?.hidden }));
  t.check(hosted.sandbox === "allow-scripts allow-same-origin allow-forms", "sandboxed: scripts, its own storage, forms; no popups, no top navigation, no prompt or confirm", JSON.stringify(hosted));
  t.check(hosted.bar === true, "no bar: the page asked for no network");
  const bar = await t.page.evaluate(() => ({ crumb: document.querySelector(".topbar .crumb[data-current] .t")?.textContent, tab: document.title }));
  t.check(bar.crumb === "销售报表" && bar.tab === "销售报表 · Gallery", "the top bar and the tab: its <title>", JSON.stringify(bar));
  // Plain pages have their own actions after path, history, reveal and source.
  const items = await moreItems(t, waitFor, { has: "修改网页标题" });
  const want = ["复制内容", "复制路径", "历史版本", "在文件夹中显示", "在外部编辑器中打开", "切换为源码视图", "修改网页标题", "重新载入网页"];
  t.check(items.length === want.length && want.every((label, index) => items[index].includes(label)), "standard actions followed by retitle, reload and external editor", JSON.stringify(items));
  t.check(await showAlternate(t.page, "在右侧打开源码"), "open source on the right is the alternate source action");
  t.check(await showAlternate(t.page, "复制相对路径"), "copy relative path is the alternate path action");
  await t.press("Escape");
  expectedErrors(t, "folderWeb");
}

export async function folderWebNet(t, helpers) {
  const { waitFor } = helpers;
  const outside = await outsideServer();
  try {
    const site = await makeSite(t);
    await write(path.join(site.root, "report.html"), `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>汇率</title></head>
<body><p id="rate">读取中</p><img id="logo" src="${outside.origin}/logo.png" alt="">
<script>
// What the policy stops, by its own word (a refused connection is no violation): an https address of the network and an http one of this computer.
window.violations = [];
addEventListener("securitypolicyviolation", (event) => violations.push(event.blockedURI));
fetch("https://127.0.0.1:9/probe").catch(() => {});
fetch("${outside.origin}/rate").then((response) => response.json()).then((answer) => { document.getElementById("rate").textContent = "汇率 " + answer.rate; }, () => { document.getElementById("rate").textContent = "没有联网"; }).finally(() => { setTimeout(() => { document.body.dataset.ready = "1"; }, 300); });
</script></body></html>
`);
    const doc = await openSite(t, helpers, site);
    let frames = await webFrames(t, waitFor, site, doc);
    t.check(Boolean(frames), "opened");
    if (!frames) return;
    t.check((await frames.inner.evaluate(() => document.getElementById("rate").textContent)) === "没有联网", "restricted (the default): its fetch to the network refused");
    const bar = await waitFor(t, () => frames.host.evaluate(() => !document.querySelector(".web-bar").hidden), 5000);
    const said = await frames.host.evaluate(() => ({ text: document.querySelector(".web-bar-text").textContent, hosts: document.querySelector(".web-bar").dataset.hosts }));
    t.check(bar && said.text === "这个页面要联网，可以在文件夹设置里打开「允许联网」", "the bar at the top: 这个页面要联网，可以在文件夹设置里打开「允许联网」", JSON.stringify(said));
    t.check(said.hosts.split(" ").includes(new URL(outside.origin).host), "the hosts it wanted in its tip", JSON.stringify(said));
    t.check(outside.asked.length === 0, "the outside server was asked nothing (the fetch and the picture alike)", JSON.stringify(outside.asked));
    t.check((await frames.inner.evaluate(() => violations)).some((uri) => uri.startsWith("https://127.0.0.1:9")), "restricted: an https address stopped by the policy too");
    // × closes it until the page is shown again.
    await frames.host.evaluate(() => document.querySelector(".web-bar-close").click());
    t.check(await frames.host.evaluate(() => document.querySelector(".web-bar").hidden), "× closes the bar");

    // Trusted (文件夹设置…'s 允许联网, written by a later stage: settings.json's trust): the page shown again, https: open, http: not
    // (this computer's and the local network's services, which the test's server stands for here).
    const settings = path.join(t.root, "data", "folders", site.id.slice(3), "settings.json");
    const stored = JSON.parse(await fs.readFile(settings, "utf8"));
    await fs.writeFile(settings, JSON.stringify({ ...stored, trust: "trusted" }, null, 2));
    const again = await waitFor(t, async () => {
      const now = await webFrames(t, waitFor, site, doc, { timeout: 500 });
      if (!now || now.inner === frames.inner) return false;
      frames = now;
      return true;
    }, 15000);
    t.check(again, "trusted: shown again by itself");
    const trusted = await frames.inner.evaluate(() => ({ rate: document.getElementById("rate").textContent, violations }));
    t.check(!trusted.violations.some((uri) => uri.startsWith("https:")), "trusted: an https address let through by the policy (the connection itself refused here)", JSON.stringify(trusted));
    t.check(trusted.rate === "没有联网" && trusted.violations.some((uri) => uri.startsWith(outside.origin)), "trusted: an http address of this computer still stopped", JSON.stringify(trusted));
    t.check(outside.asked.length === 0, "the outside server (http, this computer's) asked nothing", JSON.stringify(outside.asked));
    t.check(await frames.host.evaluate(() => document.querySelector(".web-bar").hidden), "no bar once trusted");
    expectedErrors(t, "folderWebNet");
  } finally {
    await outside.close();
  }
}

export async function folderWebGuard(t, helpers) {
  const { waitFor } = helpers;
  const outside = await outsideServer();
  const app = new URL(t.home()).origin;
  const token = (await fs.readFile(path.join(t.root, "data", "token"), "utf8").catch(() => "")).trim();
  try {
    const site = await makeSite(t);
    t.check(token.length >= 32, "the server's token read (what must not leak)");
    // A probe: everything a page there might try for the reader's data, said in its body (JSON).
    const probe = `<!doctype html>
<html><head><meta charset="utf-8"><title>探针</title></head><body><pre id="out"></pre>
<script>
(async () => {
  const APP = ${JSON.stringify(app)}, OUT = ${JSON.stringify(outside.origin)};
  const out = {};
  const attempt = async (url, init) => { try { const response = await fetch(url, init); return { status: response.status, type: response.type, body: (await response.text()).slice(0, 400) }; } catch (error) { return "refused"; } };
  try { out.parent = String(parent.document.documentElement.outerHTML.length); } catch (error) { out.parent = "refused"; }
  try { out.top = String(top.document.cookie); } catch (error) { out.top = "refused"; }
  try { out.storage = String(parent.localStorage.length); } catch (error) { out.storage = "refused"; }
  out.cookie = document.cookie;
  out.info = await attempt(APP + "/__gallery/workspace/info");
  out.infoOpaque = await attempt(APP + "/__gallery/workspace/info", { mode: "no-cors" });
  out.page = await attempt(APP + location.pathname);
  out.vite = await attempt(APP + "/src/workbench/app/main.tsx");
  out.env = await attempt("./.env");
  out.post = await attempt(APP + "/__gallery/workspace/new", { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ title: "probe" }) });
  out.outside = await attempt(OUT + "/probe");
  // A frame of Gallery's origin (its dev server would hand out any file of the checkout there) and one of the folder's own page.
  const violations = [];
  addEventListener("securitypolicyviolation", (event) => violations.push(event.blockedURI));
  const framed = (src) => new Promise((resolve) => { const frame = document.createElement("iframe"); frame.src = src; frame.onload = () => { let text = "unreadable"; try { text = frame.contentDocument.body.textContent; } catch (error) {} resolve(text); }; document.body.append(frame); setTimeout(() => resolve("none"), 2500); });
  out.own = await framed("./other.html");
  await framed(APP + "/");
  out.appFramed = violations.some((uri) => uri.startsWith(APP)) ? "stopped" : "not stopped";
  out.shared = await new Promise((resolve) => { try { const worker = new SharedWorker("./app.js"); worker.onerror = () => resolve("refused"); setTimeout(() => resolve("made"), 1500); } catch (error) { resolve("refused"); } });
  out.confirm = String(confirm("确定？"));
  out.prompt = String(prompt("填点什么"));
  document.getElementById("out").textContent = JSON.stringify(out);
  document.body.dataset.ready = "1";
})();
</script></body></html>
`;
    await write(path.join(site.root, "probe.html"), probe);
    await write(path.join(site.root, "other.html"), "<!doctype html><meta charset=\"utf-8\"><title>另一页</title><p>同一个文件夹里的另一页</p>");
    let dialogs = 0;
    const dialog = () => { dialogs++; };
    t.page.on("dialog", dialog);
    const doc = await openSite(t, helpers, site, "probe.html");
    const read = async () => {
      const frames = await webFrames(t, waitFor, site, doc);
      return frames ? { frames, out: JSON.parse(await frames.inner.evaluate(() => document.getElementById("out").textContent)) } : null;
    };
    let seen = await read();
    t.check(Boolean(seen), "the probe ran");
    if (!seen) return;
    let out = seen.out;
    const leaked = (said) => Boolean(token) && JSON.stringify(said).includes(token);
    t.check(out.parent === "refused" && out.top === "refused" && out.storage === "refused", "restricted: Gallery's page, its cookie and storage out of reach", JSON.stringify(out));
    t.check(out.cookie === "", "no cookie (Gallery sets none)", out.cookie);
    t.check(out.info === "refused" && out.infoOpaque === "refused" && out.page === "refused" && out.vite === "refused" && out.post === "refused", "restricted: no request to Gallery's origin at all (/__gallery/, a page, Vite's files)", JSON.stringify(out));
    t.check(out.env?.status === 404, "a dot file of the folder: 404", JSON.stringify(out.env));
    t.check(out.outside === "refused" && !outside.asked.length, "restricted: the network shut", JSON.stringify(outside.asked));
    t.check(!leaked(out), "the token nowhere in what it read");
    t.check(out.own === "同一个文件夹里的另一页", "a page of the folder frames another of it (frame-ancestors 'self')", JSON.stringify(out.own));
    t.check(out.appFramed === "stopped", "restricted: a frame of Gallery's origin stopped", JSON.stringify(out));
    t.check(out.shared === "refused", "a shared worker refused (it would outlive the trust it was made under)", JSON.stringify(out.shared));
    t.check(out.confirm === "false" && out.prompt === "null" && dialogs === 0, "no prompt or confirm shows (no allow-modals): confirm false, prompt null", JSON.stringify({ confirm: out.confirm, prompt: out.prompt, dialogs }));

    // Trusted: https: open, and still nothing of Gallery's or this computer's (http:) reachable.
    const settings = path.join(t.root, "data", "folders", site.id.slice(3), "settings.json");
    const stored = JSON.parse(await fs.readFile(settings, "utf8"));
    await fs.writeFile(settings, JSON.stringify({ ...stored, trust: "trusted" }, null, 2));
    // What the folders hold (我的文档, where a new document goes, and the probe's own): its POST of a new document made none.
    const holding = async () => JSON.stringify([(await fs.readdir(t.studio)).sort(), (await fs.readdir(site.root)).sort()]);
    const before = await holding();
    const trusted = await waitFor(t, async () => {
      const now = await webFrames(t, waitFor, site, doc, { timeout: 500 });
      if (!now || now.inner === seen.frames.inner) return false;
      out = JSON.parse(await now.inner.evaluate(() => document.getElementById("out").textContent).catch(() => "{}"));
      return Boolean(out.shared);
    }, 15000);
    t.check(trusted, "trusted: shown again", JSON.stringify(out));
    t.check(out.info === "refused" && out.infoOpaque === "refused" && out.page === "refused" && out.vite === "refused" && out.post === "refused" && out.outside === "refused", "trusted: still no request to Gallery's origin or this computer's http servers", JSON.stringify(out));
    t.check(out.appFramed === "stopped", "trusted: a frame of Gallery's origin stopped too (frame-src https:, never http:)", JSON.stringify(out));
    await t.sleep(300);
    t.check(await holding() === before, "and nothing changed in the folders (我的文档, its own)", await holding());
    t.check(out.parent === "refused" && !leaked(out), "the token still out of reach", JSON.stringify(out));
    t.page.off("dialog", dialog);

    // Gallery's origin itself (npm run dev's server): what another port's page asks for in a frame or at the top refused; what
    // Vite holds served as the workbench's parts alone, nothing else of the checkout, never as a page.
    const asked = (address, headers = {}) => new Promise((resolve) => {
      const target = new URL(address);
      const request = http.request({ host: target.hostname, port: target.port, path: target.pathname, headers: { Host: target.host, ...headers } }, (response) => { response.resume(); resolve(response.statusCode); });
      request.on("error", () => resolve(0));
      request.end();
    });
    t.check(await asked(`${app}/`, { "Sec-Fetch-Site": "same-site", "Sec-Fetch-Dest": "iframe" }) === 403, "Gallery framed by another port's page: 403");
    t.check(await asked(`${app}/`, { "Sec-Fetch-Site": "same-site", "Sec-Fetch-Dest": "document" }) === 403, "Gallery opened at the top by another port's page: 403");
    t.check(await asked(`${app}/`, { "Sec-Fetch-Site": "none", "Sec-Fetch-Dest": "document" }) === 200, "typed: the workbench");
    t.check(await asked(`${app}/src/workbench/app/main.tsx`) === 200 && await asked(`${app}/@vite/client`) === 200, "the workbench's modules and Vite's own served");
    for (const path of ["/README.md", "/package.json", "/src/server/projects.mjs", "/docs/folders.md", "/__open-in-editor?file=README.md"]) t.check(await asked(`${app}${path}`) === 404, `nothing else of the checkout: ${path} 404`);
    t.check(await asked(`${app}/src/workbench/app/index.html`, { "Sec-Fetch-Dest": "document", "Sec-Fetch-Site": "none" }) === 404, "a file Vite holds never served as a page");

    // Restricted again: a page sending its own frame to another site is stopped by the page that holds it (its frame-src).
    await fs.writeFile(settings, JSON.stringify({ ...stored, trust: "restricted" }, null, 2));
    await write(path.join(site.root, "probe.html"), `<!doctype html><html><head><meta charset="utf-8"><title>走开</title></head><body><script>document.body.dataset.ready = "1"; setTimeout(() => { location.href = ${JSON.stringify(outside.origin)} + "/navigated?data=secret"; }, 50);</script></body></html>`);
    await t.sleep(2500);
    t.check(!outside.asked.some((asked) => asked.startsWith("/navigated")), "restricted: its frame sent to another site never got there", JSON.stringify(outside.asked));

    expectedErrors(t, "folderWebGuard");
  } finally {
    await outside.close();
  }
}

// The frame's word that a link was pressed is the page's, which it can say whenever it likes: a tab is opened only for an
// address of the internet, only while the reader is in the page (its frame focused) and pressed something; while the folder
// is restricted, after a card that says the address.
export async function folderWebLinks(t, helpers) {
  const { waitFor } = helpers;
  const app = new URL(t.home()).origin;
  const site = await makeSite(t);
  const away = "https://example.invalid/away";
  await write(path.join(site.root, "links.html"), `<!doctype html>
<html><head><meta charset="utf-8"><title>链接</title></head><body style="height: 1200px"><p>页面</p>
<script>
// A forged word: its content source's own page (a tab of it would have no sandbox), Gallery's, another port of this computer, and the internet.
const words = () => [location.href.replace("links.html", "report.html"), ${JSON.stringify(app)} + "/", "http://127.0.0.1:9/__open-in-editor?file=x", "http://localhost/", "http://192.168.1.1/", ${JSON.stringify(away)}];
const say = () => { for (const href of words()) parent.postMessage({ gallery: "web-frame", type: "web", href }, "*"); };
say();
setInterval(say, 200);
addEventListener("click", say, true);
document.body.dataset.ready = "1";
</script></body></html>`);
  const opened = [];
  const context = t.page.browserContext();
  const heard = (target) => { if (target.type() === "page") opened.push(target); };
  context.on("targetcreated", heard);
  try {
    const doc = await openSite(t, helpers, site, "links.html");
    const frames = await webFrames(t, waitFor, site, doc);
    t.check(Boolean(frames), "opened");
    if (!frames) return;
    const card = () => frames.host.evaluate(() => { const ask = document.querySelector(".web-ask"); return ask.hidden ? null : ask.querySelector(".web-ask-url").textContent; });
    await t.sleep(800);
    t.check(opened.length === 0 && (await card()) === null, "said with no press: nothing opened, no card");
    // A press in the workbench (an empty part of its top bar): this page is activated too, but the frame has no focus.
    const bar = await t.page.evaluate(() => { const rect = document.querySelector(".topbar").getBoundingClientRect(); return { x: rect.left + rect.width * 0.55, y: rect.top + rect.height / 2 }; });
    await t.page.mouse.click(bar.x, bar.y);
    await t.sleep(600);
    t.check(opened.length === 0 && (await card()) === null, "a press in the workbench: nothing opened, no card");
    // A press in the page itself, restricted: the card with the internet's address alone; 取消: nothing opened.
    const box = await (await frames.host.frameElement()).boundingBox();
    await t.page.mouse.click(box.x + box.width / 2, box.y + 200);
    t.check(await waitFor(t, async () => (await card()) === away, 3000), "a press in the page, restricted: the card says the internet's address (never this computer's, Gallery's or the source's own)", String(await card()));
    const words = await frames.host.evaluate(() => [...document.querySelectorAll(".web-ask-actions button")].map((button) => [button.textContent, button.hasAttribute("data-primary")]));
    t.check(JSON.stringify(words) === JSON.stringify([["取消", false], ["打开", true]]), "取消, and 打开 the pale blue primary", JSON.stringify(words));
    await frames.host.evaluate(() => document.querySelector(".web-ask-cancel").click());
    await t.sleep(400);
    t.check(opened.length === 0 && (await card()) === null, "取消: nothing opened");
    // Trusted: a press in the page opens the internet's address in a tab of its own, nothing local.
    const settings = path.join(t.root, "data", "folders", site.id.slice(3), "settings.json");
    const stored = JSON.parse(await fs.readFile(settings, "utf8"));
    await fs.writeFile(settings, JSON.stringify({ ...stored, trust: "trusted" }, null, 2));
    let now = null;
    t.check(await waitFor(t, async () => {
      now = await webFrames(t, waitFor, site, doc, { timeout: 500 });
      return Boolean(now) && now.inner !== frames.inner;
    }, 15000), "trusted: shown again");
    const trustedBox = await (await now.host.frameElement()).boundingBox();
    await t.page.mouse.click(trustedBox.x + trustedBox.width / 2, trustedBox.y + 200);
    await waitFor(t, () => opened.length > 0, 4000);
    await t.sleep(500);
    const urls = opened.map((target) => target.url());
    t.check(urls.length >= 1 && urls.every((url) => url === away || url === "about:blank" || url.startsWith("chrome-error:")), "trusted: the internet's address opened in a tab of its own, nothing of this computer", JSON.stringify(urls));
    t.check(!(await now.host.evaluate(() => !document.querySelector(".web-ask").hidden)), "no card when trusted");
  } finally {
    context.off("targetcreated", heard);
    for (const target of opened) await (await target.page().catch(() => null))?.close().catch(() => {});
    await t.page.bringToFront().catch(() => {});
  }
  expectedErrors(t, "folderWebLinks");
}

export async function folderWebReload(t, helpers) {
  const { waitFor } = helpers;
  const site = await makeSite(t);
  const doc = await openSite(t, helpers, site);
  let frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  await frames.inner.evaluate(() => scrollTo(0, 1200));
  // The frame tells where the reader is as they scroll (at most every 120 ms).
  await waitFor(t, () => frames.host.evaluate(() => window.__galleryViewNow().y === 1200), 3000);
  // A sheet it loaded changes (another program writes it): the page shown again, swapped in where the reader was.
  const first = frames.inner;
  await write(path.join(site.root, "look", "style.css"), "#head { color: rgb(30, 120, 30); }\n#tall { height: 3000px; }\n");
  const sheet = await waitFor(t, async () => {
    const now = await webFrames(t, waitFor, site, doc, { timeout: 500 });
    if (!now || now.inner === first) return false;
    frames = now;
    return (await now.inner.evaluate(() => getComputedStyle(document.getElementById("head")).color).catch(() => "")) === "rgb(30, 120, 30)";
  }, 15000);
  t.check(sheet, "a sheet it loaded changed: shown again with it");
  const y = await frames.inner.evaluate(() => Math.round(scrollY));
  t.check(Math.abs(y - 1200) <= 2, "where the reader was", String(y));
  t.check((await frames.inner.evaluate(() => document.body.dataset.seen)) === "2", "its localStorage kept");
  // Its data changes: shown again.
  const second = frames.inner;
  await write(path.join(site.root, "data", "data.json"), JSON.stringify({ rows: [1, 2, 3, 4, 5] }));
  t.check(await waitFor(t, async () => {
    const now = await webFrames(t, waitFor, site, doc, { timeout: 500 });
    if (!now || now.inner === second) return false;
    frames = now;
    return (await now.inner.evaluate(() => document.getElementById("count").textContent).catch(() => "")) === "共 5 行";
  }, 15000), "its data changed: shown again with it");
  // The page itself changes.
  const third = frames.inner;
  await write(path.join(site.root, "report.html"), (await fs.readFile(path.join(site.root, "report.html"), "utf8")).replace(`<h1 id="head">销售报表</h1>`, `<h1 id="head">销售报表（新）</h1>`));
  t.check(await waitFor(t, async () => {
    const now = await webFrames(t, waitFor, site, doc, { timeout: 500 });
    if (!now || now.inner === third) return false;
    frames = now;
    return (await now.inner.evaluate(() => document.getElementById("head").textContent).catch(() => "")) === "销售报表（新）";
  }, 15000), "the page itself changed: shown again");
  const after = await frames.inner.evaluate(() => Math.round(scrollY));
  t.check(Math.abs(after - 1200) <= 2, "still where the reader was", String(after));
  // A file it never loaded: nothing.
  const fourth = frames.inner;
  await write(path.join(site.root, "notes.md"), "# 笔记\n\n改了\n");
  await t.sleep(1500);
  const still = await webFrames(t, waitFor, site, doc, { timeout: 500 });
  t.check(still?.inner === fourth, "a file it never loaded changed: not shown again");
  // 「···」 › 重新载入网页 (hi-title: every plain page's, never a button the top bar gains): the page run again (its counter on by
  // one: its script ran anew), shown where the reader was; no write (历史版本 below: the same two versions).
  const seen = Number(await fourth.evaluate(() => document.body.dataset.seen));
  t.check(await pressMore(t, waitFor, "重新载入网页"), "「···」 › 重新载入网页 there");
  t.check(await waitFor(t, async () => {
    const now = await webFrames(t, waitFor, site, doc, { timeout: 500 });
    if (!now || now.inner === fourth) return false;
    frames = now;
    return (await now.inner.evaluate(() => document.body.dataset.seen).catch(() => "")) === String(seen + 1);
  }, 15000), "重新载入网页: the page run again", String(seen));
  const reloaded = await frames.inner.evaluate(() => Math.round(scrollY));
  t.check(Math.abs(reloaded - 1200) <= 2, "重新载入网页: where the reader was", String(reloaded));
  // Its history: the versions of its own text, 历史版本 listing them with their lines.
  const listed = await t.page.evaluate(async (entry) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const [, id, slug] = /^~([^/]+)\/(.+)$/.exec(entry);
    const response = await fetch(`/~${id}/__gallery/edit/history`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug, action: "versions" }) });
    return response.json();
  }, `~${site.id}/${doc}`);
  t.check(listed.versions?.length === 2 && listed.versions[0].lines && listed.versions[0].counts?.added === 1 && listed.versions[0].counts?.removed === 1, "历史版本: two versions, the newest one line in, one out", JSON.stringify(listed.versions?.map((each) => each.counts)));
  expectedErrors(t, "folderWebReload");
}

// The page shown again where the reader was (the frame script's restore: content-source.mjs frameScript) at once, never an
// animation of the page's own smooth scrolling (html { scroll-behavior: smooth }): every frame of the page's sampled as it is
// shown again (requestAnimationFrame from the page's first script on: where it is scrolled, how far it can be), the first sample
// past the top of a page tall enough already where the reader was, none between the top and it (a page not yet parsed to its
// end stops short of it, no animation: those frames are the browser's, never seen, the workbench swapping the page in once
// it is back there).
export async function folderWebScrollInstant(t, helpers) {
  const { waitFor } = helpers;
  const site = { root: path.join(t.root, "smooth"), id: null };
  const page = (words) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>平滑滚动</title>
<style>html { scroll-behavior: smooth; } body { margin: 0; font: 16px/1.6 sans-serif; } .row { height: 120px; padding: 0 24px; box-sizing: border-box; border-bottom: 1px solid #ddd; }</style>
<script>window.__samples = []; (function sample() { window.__samples.push([Math.round(scrollY), document.documentElement.scrollHeight - innerHeight]); requestAnimationFrame(sample); })();</script></head>
<body><h1 id="head">${words}</h1>${Array.from({ length: 60 }, (_, index) => `<div class="row">第 ${index + 1} 行</div>`).join("")}
<script>document.body.dataset.ready = "1";</script></body></html>
`;
  await write(path.join(site.root, "report.html"), page("平滑滚动"));
  const doc = await openSite(t, helpers, site);
  let frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  t.check(await frames.inner.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior) === "smooth", "the page scrolls smoothly (its own sheet)");
  const TARGET = 1500;
  await frames.inner.evaluate((y) => scrollTo({ top: y, behavior: "instant" }), TARGET);
  t.check(await waitFor(t, () => frames.host.evaluate((y) => window.__galleryViewNow().y === y, TARGET), 3000), "the host knows where the reader is");
  // The page itself changes (another program writes it): shown again.
  const first = frames.inner;
  await write(path.join(site.root, "report.html"), page("平滑滚动（新）"));
  t.check(await waitFor(t, async () => {
    const now = await webFrames(t, waitFor, site, doc, { timeout: 500 });
    if (!now || now.inner === first) return false;
    frames = now;
    return (await now.inner.evaluate(() => document.getElementById("head").textContent).catch(() => "")) === "平滑滚动（新）";
  }, 15000), "shown again");
  await t.sleep(1200); // past the restore's tries (600 ms after the load) and what a smooth scroll would take
  const samples = await frames.inner.evaluate(() => window.__samples.slice());
  const tall = samples.filter(([, most]) => most >= TARGET).map(([y]) => y);
  const moved = tall.filter((y) => y > 0);
  const between = tall.filter((y) => y > 0 && Math.abs(y - TARGET) > 2);
  t.check(moved.length > 0 && Math.abs(moved[0] - TARGET) <= 2, "the first frame past the top: where the reader was", JSON.stringify(samples.slice(0, 40)));
  t.check(between.length === 0, "no frame between the top and there (no animation)", JSON.stringify(between.slice(0, 20)));
  t.check(Math.abs((await frames.inner.evaluate(() => Math.round(scrollY))) - TARGET) <= 2, "where the reader was");
  expectedErrors(t, "folderWebScrollInstant");
}

export async function folderWebIcon(t, helpers) {
  const { waitFor, workbenchPost } = helpers;
  const site = await makeSite(t);
  const doc = await openSite(t, helpers, site);
  const frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  const before = await fs.readFile(path.join(site.root, "report.html"), "utf8");
  const tabIcon = () => t.page.evaluate(() => document.querySelector('link[rel="icon"]')?.href ?? "");
  const plain = await tabIcon();
  // 更换图标 as the sidebar's row does it for a document of a folder (the page lists no set-icon: commands.ts asks the folder's server).
  t.check((await workbenchPost(t, "icon", { slug: doc, icon: "📊" }, `/~${site.id}`)).status === 200, "更换图标 (the sidebar's, as for any document of a folder)");
  // The row's icon: the emoji's picture (PageIcon: /__gallery/edit/icon?value=📊) in place of the format's.
  const shown = await waitFor(t, () => t.page.evaluate((selector) => {
    const picture = document.querySelector(`${selector} .row-icon img.page-icon`);
    return Boolean(picture) && new URL(picture.src).searchParams.get("value") === "📊";
  }, docRow(site, "report.html")), 8000);
  const topbar = await waitFor(t, async () => (await tabIcon()) !== plain, 8000);
  t.check(shown, "its row shows the icon");
  t.check(topbar, "the browser tab's icon follows (the page told it on its stream, and told the workbench)", plain);
  t.check((await fs.readFile(path.join(site.root, "report.html"), "utf8")) === before, "the file untouched: the icon is Gallery's (meta.json)");
  t.check(await frames.inner.evaluate(() => !document.querySelector("[data-ge-icon], .doc-page-icon")), "nothing put in the page");
  expectedErrors(t, "folderWebIcon");
}

// ---------- MF-4: the preview's width and what the page reports of itself ----------
// GALLERY_MF4_SHOTS=<folder> takes the pictures of the change (GALLERY_MF4_LIGHT=1: in the light theme).
const SHOTS = process.env.GALLERY_MF4_SHOTS ?? "";
const lightIfAsked = async (t) => {
  if (SHOTS && process.env.GALLERY_MF4_LIGHT) await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  else if (SHOTS && process.env.GALLERY_MF4_DARK) await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
};
async function shot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}
// A row of the editor's menu card (menu.mjs) in the host page's frame, by its words, pressed.
const chooseRow = (frame, words) => frame.evaluate((words) => {
  const row = [...document.querySelectorAll(".ge-pop-row")].find((node) => node.textContent.replace(/\s+/g, "").startsWith(words));
  row?.click();
  return Boolean(row);
}, words);
const toolOf = (t, id) => t.page.evaluate((id) => {
  const button = document.querySelector(`.topbar .tb-data [data-tool="${id}"]`);
  return button ? { tip: button.dataset.tip, on: button.classList.contains("on"), badge: button.querySelector(".tb-data-badge")?.textContent ?? null, label: button.getAttribute("aria-label") } : null;
}, id);
const pressTool = (t, id) => t.page.evaluate((id) => document.querySelector(`.topbar .tb-data [data-tool="${id}"]`).click(), id);
const stageOf = (host) => host.evaluate(() => {
  const stage = document.querySelector(".web-stage");
  const frame = document.querySelector(".web-frame");
  const outer = stage.getBoundingClientRect();
  const inner = frame.getBoundingClientRect();
  return { width: Math.round(outer.width), frame: Math.round(inner.width), left: Math.round(inner.left - outer.left), right: Math.round(outer.right - inner.right), across: stage.scrollWidth > stage.clientWidth + 1, mode: stage.dataset.width, height: Math.round(inner.height), stageHeight: Math.round(outer.height) };
});

export async function folderWebWidth(t, helpers) {
  const { waitFor } = helpers;
  await lightIfAsked(t);
  const site = await makeSite(t);
  const page = (title) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>
<style>
  body { margin: 0; font: 16px system-ui, sans-serif; }
  header { padding: 24px; background: #e8f0fe; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; padding: 24px; }
  .card { padding: 18px; border-radius: 8px; background: #f1f1ef; }
  @media (max-width: 480px) { header { background: #fde8e8; } }
</style></head>
<body><header><h1>${title}</h1><p id="w"></p></header>
<div class="cards"><div class="card">一月</div><div class="card">二月</div><div class="card">三月</div><div class="card">四月</div><div class="card">五月</div><div class="card">六月</div></div>
<script>
const show = () => { document.getElementById("w").textContent = innerWidth + " 像素宽"; document.body.dataset.w = String(innerWidth); document.body.dataset.narrow = String(matchMedia("(max-width: 480px)").matches); };
addEventListener("resize", show);
show();
document.body.dataset.ready = "1";
</script></body></html>
`;
  await write(path.join(site.root, "wide.html"), page("响应式页面"));
  await write(path.join(site.root, "other.html"), page("另一个页面"));
  const doc = await openSite(t, helpers, site, "wide.html");
  const otherDoc = await docIdOf(t, site, "other.html");
  let frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  const key = "gallery:web-widths";
  const kept = async () => JSON.parse((await t.page.evaluate((key) => localStorage.getItem(key), key)) ?? "{}");

  // The top bar's tool (the session's bar): an icon button (a page of 2 MB at most: no 只读, its words changed where they stand),
  // named for the width now; nothing of it is in the page.
  t.check(await waitFor(t, async () => Boolean(await toolOf(t, "width")), 5000), "the top bar has a 预览宽度 tool");
  let tool = await toolOf(t, "width");
  t.check(tool.tip === "预览宽度：适应窗口" && tool.label === tool.tip && !tool.on, "named for the width now (适应窗口), not lit", JSON.stringify(tool));
  t.check((await toolOf(t, "problems")) === null, "a page with nothing to report: no 报错 tool");
  const order = await t.page.evaluate(() => [...document.querySelectorAll(".topbar .tb-right > *")].map((node) => node.className.split(" ")[0] || node.tagName));
  t.check(order.indexOf("tb-data") >= 0 && !order.includes("tb-readonly"), "in the 预览 group, no 只读", JSON.stringify(order));
  t.check(await t.page.evaluate(() => [...document.querySelectorAll(".topbar .tb-data [data-tool]")].map((node) => node.dataset.tool).join()) === "pick,width", "选取 (W5), then the width", await t.page.evaluate(() => [...document.querySelectorAll(".topbar .tb-data [data-tool]")].map((node) => node.dataset.tool).join()));
  t.check(await t.page.evaluate(() => document.querySelector(".topbar .tb-data").getAttribute("aria-label")) === "预览", "its toolbar named 预览");

  let stage = await stageOf(frames.host);
  t.check(stage.mode === "fit" && stage.frame === stage.width && stage.left === 0 && stage.height === stage.stageHeight, "fit: the frame the stage's size", JSON.stringify(stage));
  await shot(t, "1-fit");

  // Its menu: the editor's card (never the browser's own drop-down), the four widths, the width now chosen.
  await pressTool(t, "width");
  t.check(await waitFor(t, () => frames.host.evaluate(() => document.querySelectorAll(".ge-pop-row").length === 4), 5000), "the menu: four rows");
  const rows = await frames.host.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].map((node) => ({ words: node.textContent.replace(/\s+/g, ""), current: node.hasAttribute("data-current") })));
  t.check(JSON.stringify(rows.map((row) => row.words)) === JSON.stringify(["适应窗口", "桌面1280", "平板768", "手机375"]) && rows[0].current && rows.slice(1).every((row) => !row.current), "适应窗口, 桌面 1280, 平板 768, 手机 375; the one in use marked", JSON.stringify(rows));
  t.check(await frames.host.evaluate(() => !document.querySelector("select")), "no browser drop-down");
  await shot(t, "2-menu");
  await t.press("Escape");
  t.check(await waitFor(t, () => frames.host.evaluate(() => document.querySelectorAll(".ge-pop-row").length === 0), 3000), "Esc closes it");
  await pressTool(t, "width");
  await waitFor(t, () => frames.host.evaluate(() => document.querySelectorAll(".ge-pop-row").length === 4), 5000);
  await pressTool(t, "width");
  t.check(await waitFor(t, () => frames.host.evaluate(() => document.querySelectorAll(".ge-pop-row").length === 0), 3000), "pressed again, it closes");

  // 手机 375: the frame that wide in the middle, the page's own width and media queries 375, the stage's color either side.
  await pressTool(t, "width");
  await waitFor(t, () => frames.host.evaluate(() => document.querySelectorAll(".ge-pop-row").length === 4), 5000);
  t.check(await chooseRow(frames.host, "手机"), "手机 chosen");
  t.check(await waitFor(t, async () => (await stageOf(frames.host)).frame === 375, 4000), "手机: the frame 375 px wide");
  stage = await stageOf(frames.host);
  t.check(Math.abs(stage.left - stage.right) <= 1 && stage.left > 100 && !stage.across && stage.mode === "phone" && stage.height === stage.stageHeight, "in the middle, the stage either side, as tall as the stage", JSON.stringify(stage));
  await waitFor(t, () => frames.inner.evaluate(() => document.body.dataset.w === "375"), 4000); // its resize event comes with the next frame
  const seen = await frames.inner.evaluate(() => ({ w: innerWidth, narrow: document.body.dataset.narrow, text: document.getElementById("w").textContent }));
  t.check(seen.w === 375 && seen.narrow === "true" && seen.text === "375 像素宽", "the page itself is 375 wide: its media query on, its resize heard", JSON.stringify(seen));
  t.check(await frames.host.evaluate(() => getComputedStyle(document.querySelector(".web-stage")).backgroundColor !== getComputedStyle(document.querySelector(".web-frame")).backgroundColor), "the stage's own color either side of the frame (white)");
  tool = await toolOf(t, "width");
  t.check(tool.tip === "预览宽度：手机" && tool.on, "the tool says 手机, lit", JSON.stringify(tool));
  t.check(JSON.stringify(await kept()) === JSON.stringify({ [doc]: "phone" }), "kept for this file in this browser", JSON.stringify(await kept()));
  t.check(await frames.inner.evaluate(() => scrollY === 0), "the page itself not moved");
  await shot(t, "3-phone");

  // 平板 768 and 桌面 1280 (wider than the stage here: the stage scrolls across, the page still sees 1280).
  await pressTool(t, "width");
  await waitFor(t, () => frames.host.evaluate(() => document.querySelectorAll(".ge-pop-row").length === 4), 5000);
  await chooseRow(frames.host, "平板");
  t.check(await waitFor(t, async () => (await stageOf(frames.host)).frame === 768, 4000), "平板: 768 px wide", JSON.stringify(await stageOf(frames.host)));
  await waitFor(t, () => frames.inner.evaluate(() => document.body.dataset.w === "768"), 4000);
  t.check((await frames.inner.evaluate(() => innerWidth)) === 768 && (await frames.inner.evaluate(() => document.body.dataset.narrow)) === "false", "the page sees 768, its narrow query off");
  await pressTool(t, "width");
  await waitFor(t, () => frames.host.evaluate(() => document.querySelectorAll(".ge-pop-row").length === 4), 5000);
  await chooseRow(frames.host, "桌面");
  t.check(await waitFor(t, async () => (await stageOf(frames.host)).frame === 1280, 4000), "桌面: 1280 px wide", JSON.stringify(await stageOf(frames.host)));
  stage = await stageOf(frames.host);
  t.check(stage.width < 1280 ? stage.across && stage.left === 0 : stage.left > 0, "wider than the stage: it stays 1280 and the stage scrolls across; room to spare: in the middle", JSON.stringify(stage));
  t.check((await frames.inner.evaluate(() => innerWidth)) === 1280, "the page sees 1280");
  await shot(t, "4-desktop");

  // Kept: the page shown again (reloaded) at its width; another file has its own.
  await pressTool(t, "width");
  await waitFor(t, () => frames.host.evaluate(() => document.querySelectorAll(".ge-pop-row").length === 4), 5000);
  await chooseRow(frames.host, "手机");
  await waitFor(t, async () => (await stageOf(frames.host)).frame === 375, 4000);
  await frames.host.evaluate(() => location.reload());
  let again = null;
  t.check(await waitFor(t, async () => {
    const now = await webFrames(t, waitFor, site, doc, { timeout: 500 });
    if (!now || now.inner === frames.inner) return false;
    again = now;
    return (await stageOf(now.host)).frame === 375;
  }, 15000), "the page loaded again: still 手机");
  if (again) frames = again;
  t.check((await frames.inner.evaluate(() => innerWidth)) === 375, "and the page inside it 375");
  t.check((await toolOf(t, "width"))?.tip === "预览宽度：手机", "the top bar says so too");

  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(site, "other.html"));
  let second = null;
  t.check(await waitFor(t, async () => {
    second = await webFrames(t, waitFor, site, otherDoc, { timeout: 500 });
    return Boolean(second);
  }, 15000), "another page of the folder opened");
  if (second) {
    stage = await stageOf(second.host);
    t.check(stage.mode === "fit" && stage.frame === stage.width, "its own width: 适应窗口 (a width is kept for each file)", JSON.stringify(stage));
    t.check((await toolOf(t, "width"))?.tip === "预览宽度：适应窗口", "the top bar says so");
    await pressTool(t, "width");
    await waitFor(t, () => second.host.evaluate(() => document.querySelectorAll(".ge-pop-row").length === 4), 5000);
    await chooseRow(second.host, "平板");
    await waitFor(t, async () => (await stageOf(second.host)).frame === 768, 4000);
    t.check(JSON.stringify(await kept()) === JSON.stringify({ [doc]: "phone", [otherDoc]: "tablet" }), "each kept by its file's id", JSON.stringify(await kept()));
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(site, "wide.html"));
    t.check(await waitFor(t, async () => {
      const now = await webFrames(t, waitFor, site, doc, { timeout: 500 });
      if (!now) return false;
      frames = now;
      return (await stageOf(now.host)).frame === 375;
    }, 15000), "back at the first: 手机 as it was left");
  }

  // 适应窗口 again: nothing kept for the file.
  await pressTool(t, "width");
  await waitFor(t, () => frames.host.evaluate(() => document.querySelectorAll(".ge-pop-row").length === 4), 5000);
  await chooseRow(frames.host, "适应窗口");
  t.check(await waitFor(t, async () => { const now = await stageOf(frames.host); return now.mode === "fit" && now.frame === now.width; }, 4000), "适应窗口: the stage's size again");
  t.check(!(await kept())[doc] && (await toolOf(t, "width")).tip === "预览宽度：适应窗口" && !(await toolOf(t, "width")).on, "nothing kept of it, the tool not lit", JSON.stringify(await kept()));
  t.check((await fs.readFile(path.join(site.root, "wide.html"), "utf8")) === page("响应式页面"), "the file untouched");
  expectedErrors(t, "folderWebWidth");
}

export async function folderWebProblems(t, helpers) {
  const { waitFor } = helpers;
  await lightIfAsked(t);
  const outside = await outsideServer();
  try {
    const site = await makeSite(t);
    // What a page may go wrong with: a sheet and a picture that are not there, a picture of another site the policy holds back, a script that
    // throws (twice with other words: one of them markup that would run if it were drawn as markup), one that throws five times, a promise
    // nobody catches, a request the policy stops. Its first words, after the page's own setup: ready.
    const markup = `<img src=x onerror="window.top.__pwned=1;window.parent.__pwned=1;document.title='pwned'">`;
    await write(path.join(site.root, "broken.html"), `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>有问题的网页</title><link rel="stylesheet" href="missing.css"></head>
<body><h1>有问题的网页</h1><img id="gone" src="missing.png" alt=""><img id="away" src="${outside.origin}/logo.png" alt="">
<script>
setTimeout(() => { throw new Error("脚本坏了"); }, 0);
setTimeout(() => { throw new Error(${JSON.stringify(markup)}); }, 0);
Promise.reject(new Error("没人接住"));
for (let at = 0; at < 5; at++) setTimeout(() => { throw new Error("重复的错误"); }, 0);
fetch("https://127.0.0.1:9/probe").catch(() => {});
setTimeout(() => { document.body.dataset.ready = "1"; }, 700);
</script></body></html>
`);
    await write(path.join(site.root, "clean.html"), `<!doctype html><html><head><meta charset="utf-8"><title>干净的网页</title></head><body><p>什么错也没有</p><script>document.body.dataset.ready = "1";</script></body></html>`);
    const doc = await openSite(t, helpers, site, "broken.html");
    const frames = await webFrames(t, waitFor, site, doc);
    t.check(Boolean(frames), "opened");
    if (!frames) return;
    const { host, inner } = frames;
    const EXPECTED = 8; // the sheet, the picture, the other site's picture (held back: one problem, not two), the two throws, the five throws (one), the promise, the fetch
    t.check(await waitFor(t, async () => (await toolOf(t, "problems"))?.badge === String(EXPECTED), 8000), "the top bar says how many: a button with the number", JSON.stringify(await toolOf(t, "problems")));
    const tool = await toolOf(t, "problems");
    t.check(tool.tip === `这个网页有 ${EXPECTED} 处报错` && tool.label === tool.tip, "named 这个网页有 8 处报错", JSON.stringify(tool));
    t.check(JSON.stringify(await t.page.evaluate(() => [...document.querySelectorAll(".topbar .tb-data [data-tool]")].map((node) => node.dataset.tool))) === JSON.stringify(["problems", "pick", "width"]), "first in the group, left of 选取 (W5) and the width tool (hi-title: they stay where they were as it comes)", JSON.stringify(await t.page.evaluate(() => [...document.querySelectorAll(".topbar .tb-data [data-tool]")].map((node) => node.dataset.tool))));
    t.check(await host.evaluate(() => document.querySelector(".web-problems") === null && document.querySelector(".web-ask").hidden), "nothing over the page: no card, no dialog until it is pressed");
    t.check(outside.asked.length === 0, "the other site was asked nothing", JSON.stringify(outside.asked));
    await shot(t, "5-badge");

    // Pressed: the list, as text.
    await pressTool(t, "problems");
    t.check(await waitFor(t, () => host.evaluate(() => document.querySelectorAll(".web-problems .web-problem").length === 8), 5000), "its card lists them", await host.evaluate(() => document.querySelector(".web-problems")?.textContent ?? ""));
    // The same one thrown again and again is told again with its count at most every 800 ms: the card shows × 5 once it has.
    await waitFor(t, () => host.evaluate(() => [...document.querySelectorAll(".web-problem-count")].some((node) => node.textContent === "× 5")), 5000);
    const list = await host.evaluate(() => ({
      head: document.querySelector(".web-problems-head")?.textContent,
      rows: [...document.querySelectorAll(".web-problems .web-problem")].map((row) => ({
        kind: row.querySelector(".web-problem-kind")?.textContent, count: row.querySelector(".web-problem-count")?.textContent ?? null,
        text: row.querySelector(".web-problem-text")?.textContent ?? null, where: row.querySelector(".web-problem-where")?.textContent ?? null,
      })),
      elements: [...new Set([...document.querySelectorAll(".web-problems *")].map((node) => node.tagName))].sort(),
    }));
    t.check(list.head === `这个网页有 ${EXPECTED} 处报错`, "headed with the count", list.head);
    const by = (kind, text) => list.rows.find((row) => row.kind === kind && (text === undefined || row.text === text || row.text?.includes(text)));
    t.check(Boolean(by("脚本报错", "脚本坏了")) && /^broken\.html:\d+$/.test(by("脚本报错", "脚本坏了").where), "a script that threw: its words, the file and the line", JSON.stringify(by("脚本报错", "脚本坏了")));
    t.check(by("脚本报错", "重复的错误")?.count === "× 5", "the same five times: one row, × 5", JSON.stringify(by("脚本报错", "重复的错误")));
    t.check(by("未捕获的异步错误")?.text === "Error: 没人接住", "a promise nobody caught", JSON.stringify(by("未捕获的异步错误")));
    t.check(by("资源没有加载", "<link>")?.where === "missing.css" && by("资源没有加载", "<img>")?.where === "missing.png", "a sheet and a picture that did not load: the tag, their path in the folder (no capability, no address of the source)", JSON.stringify(list.rows.filter((row) => row.kind === "资源没有加载")));
    const held = list.rows.filter((row) => row.kind === "请求被拦下");
    t.check(held.length === 2 && held.some((row) => row.text === "img-src" && row.where === `${outside.origin}/logo.png`) && held.some((row) => row.text === "connect-src" && row.where === "https://127.0.0.1:9/probe"), "what the policy stopped: the directive and the address; the picture of the other site once, not as a file that did not load too", JSON.stringify(held));
    t.check(!list.rows.some((row) => /\/c\/|127\.0\.0\.1:\d+\/c/.test(row.where ?? "")), "no capability address in the list", JSON.stringify(list.rows.map((row) => row.where)));
    // Plain text: what a page throws is words, never markup.
    const dangerous = list.rows.find((row) => row.text?.includes("<img src=x onerror="));
    t.check(dangerous?.text === `Uncaught Error: ${markup}`, "a script's words that are markup are shown as they are, as text", JSON.stringify(dangerous));
    t.check(list.elements.every((name) => name === "DIV"), "the card is made of divs and their text: no <img>, <a> or <script> in it", JSON.stringify(list.elements));
    await t.sleep(400);
    const ran = { workbench: await t.page.evaluate(() => ({ pwned: window.__pwned ?? null, title: document.title })), host: await host.evaluate(() => ({ pwned: window.__pwned ?? null, title: document.title })), inner: await inner.evaluate(() => ({ pwned: window.__pwned ?? null, title: document.title })) };
    t.check(ran.workbench.pwned === null && ran.host.pwned === null && ran.inner.pwned === null && ran.host.title === "有问题的网页" && ran.inner.title === "有问题的网页" && ran.workbench.title.startsWith("有问题的网页"), "nothing ran: the markup never became an element", JSON.stringify(ran));
    const place = await host.evaluate(() => { const card = document.querySelector(".web-problems").getBoundingClientRect(); return { top: Math.round(card.top), right: Math.round(card.right), bottom: Math.round(card.bottom), vh: innerHeight, vw: innerWidth, width: Math.round(card.width) }; });
    t.check(place.top >= 0 && place.top < 20 && place.bottom <= place.vh && place.right <= place.vw && place.width <= 520, "a card at the top of the page under the button, inside the window", JSON.stringify(place));
    t.check(await frames.host.evaluate(() => getComputedStyle(document.querySelector(".web-problems")).position === "fixed"), "over the page, not in it: the page did not move");
    await shot(t, "6-problems");
    await t.press("Escape");
    t.check(await waitFor(t, () => host.evaluate(() => document.querySelector(".web-problems") === null), 3000), "Esc closes it");
    await pressTool(t, "problems");
    await waitFor(t, () => host.evaluate(() => Boolean(document.querySelector(".web-problems"))), 3000);
    await pressTool(t, "problems");
    t.check(await waitFor(t, () => host.evaluate(() => document.querySelector(".web-problems") === null), 3000), "pressed again, it closes");

    // The page's word is its own: a message made up by the page (everything a frame can say) is cut short, counted at most so far, and
    // never an element; what is not a problem is ignored; at most 50 different ones are listed, the rest counted.
    await pressTool(t, "problems");
    await waitFor(t, () => host.evaluate(() => Boolean(document.querySelector(".web-problems"))), 3000);
    await inner.evaluate((markup) => {
      const say = (body) => parent.postMessage({ gallery: "web-frame", type: "problem", ...body }, "*");
      say({ kind: "script", message: "L".repeat(100000), uri: "U".repeat(100000), line: 1e12, count: 1e12 });
      say({ kind: "danger", message: "not a kind" });
      say({ kind: "__proto__", message: "x" });
      say({ kind: "script", message: { nested: { deeper: 1 } } });
      say({ kind: "script", message: markup, uri: markup });
      say({ kind: "csp", message: "<script>window.top.__pwned=2</script>", uri: "<b>x</b>" });
      say({ kind: "promise", message: "weird count‮", count: -5 });
      parent.postMessage({ gallery: "web-frame", type: "problem" }, "*");
      parent.postMessage("problem", "*");
    }, markup);
    t.check(await waitFor(t, () => host.evaluate(() => document.querySelector(".web-problems-head")?.textContent === "这个网页有 13 处报错"), 5000), "made-up words come in one by one (13: the eight and five of them), the card drawn again as they do", await host.evaluate(() => document.querySelector(".web-problems-head")?.textContent));
    const made = await host.evaluate(() => ({
      long: [...document.querySelectorAll(".web-problem")].map((row) => ({ text: row.querySelector(".web-problem-text")?.textContent.length ?? 0, where: row.querySelector(".web-problem-where")?.textContent.length ?? 0, count: row.querySelector(".web-problem-count")?.textContent ?? null })).sort((a, b) => b.text - a.text)[0],
      weird: [...document.querySelectorAll(".web-problem-text")].map((node) => node.textContent).find((text) => text.startsWith("weird")),
      pwned: window.__pwned ?? null,
      elements: [...new Set([...document.querySelectorAll(".web-problems *")].map((node) => node.tagName))].sort(),
    }));
    t.check(made.long.text <= 300 && made.long.where <= 520 && made.long.count === "× 1000000", "cut short at 300 and 500 characters, the count capped", JSON.stringify(made.long));
    t.check(made.weird === "weird count", "line breaks and marks that turn the text round made spaces", JSON.stringify(made.weird));
    t.check(made.pwned === null && made.elements.every((name) => name === "DIV") && (await t.page.evaluate(() => window.__pwned ?? null)) === null, "and not one of them an element, nothing ran", JSON.stringify(made));
    await inner.evaluate(() => { for (let at = 0; at < 120; at++) parent.postMessage({ gallery: "web-frame", type: "problem", kind: "script", message: `flood ${at}` }, "*"); });
    t.check(await waitFor(t, () => host.evaluate(() => /^这个网页有 \d{3} 处报错$/.test(document.querySelector(".web-problems-head")?.textContent ?? "")), 5000), "a hundred and twenty more: counted", await host.evaluate(() => document.querySelector(".web-problems-head")?.textContent));
    const flooded = await host.evaluate(() => ({ rows: document.querySelectorAll(".web-problem").length, more: document.querySelector(".web-problems-more")?.textContent ?? null, head: document.querySelector(".web-problems-head").textContent }));
    t.check(flooded.rows === 50 && /^还有 \d+ 处没有列出$/.test(flooded.more ?? ""), "at most 50 listed, how many are not said", JSON.stringify(flooded));
    t.check((await toolOf(t, "problems")).badge === "99+", "the button says 99+ past 99", JSON.stringify(await toolOf(t, "problems")));
    await shot(t, "7-flood");
    await t.press("Escape");

    // The list starts again with the page: the frame goes to another page of the folder, which has none.
    await inner.evaluate(() => { location.href = "clean.html"; });
    t.check(await waitFor(t, async () => (await toolOf(t, "problems")) === null, 8000), "another page in the frame: the list cleared, the button gone");
    t.check(await host.evaluate(() => document.querySelector(".web-problems") === null), "no card");
    t.check(Boolean(await toolOf(t, "width")), "the width tool stays");
    // And a reload of the same page: its own problems again, not the old ones on top.
    await inner.evaluate(() => { location.href = "broken.html"; });
    t.check(await waitFor(t, async () => (await toolOf(t, "problems"))?.badge === String(EXPECTED), 8000), "back at the broken page: its own eight again, not added to the old ones", JSON.stringify(await toolOf(t, "problems")));
  } finally {
    await outside.close();
  }
  const left = t.takeErrors().filter((text) => !/脚本坏了|重复的错误|没人接住|onerror=|Content Security Policy|Refused to (connect|load|frame)|Failed to fetch|Failed to load resource|blocked by CORS|net::ERR_/i.test(text));
  t.check(left.length === 0, "folderWebProblems: no other page error", left.join(" | "));
}

const toastNow = (t) => t.page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? "");

// ---------- 批注 of a plain page (MF-12; docs/folders.md "Notes on a plain page") ----------
// A page of a static paragraph and one its own script writes; words selected in its frame by a range of its own (the page's
// selection, as a drag makes it), the host's 批注 button pressed with the mouse, the suggestion typed into the host's card.
const notedPage = (first = "第一季度的销售额增长了百分之十二。") => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>季度报告</title></head>
<body><h1>季度报告</h1>
<p id="one">${first}</p>
<p id="two">第二季度持平。</p>
<p id="live"></p><div style="height: 1600px"></div>
<script>window.heard = []; addEventListener("message", (event) => { try { heard.push(JSON.stringify(event.data)); } catch {} }, true);
document.getElementById("live").textContent = "脚本算出的合计是一百二十万。"; document.body.dataset.ready = "1";</script>
</body></html>
`;
const selectIn = (inner, id, from, to) => inner.evaluate(({ id, from, to }) => {
  const text = document.getElementById(id).firstChild;
  const range = document.createRange();
  range.setStart(text, from);
  range.setEnd(text, to);
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  const box = range.getBoundingClientRect();
  return { x: box.left, y: box.top, w: box.width, h: box.height };
}, { id, from, to });
const notesFileOf = (t, doc) => path.join(t.root, "data", "documents", doc, "annotations.json");
const notesOnDisk = async (t, doc) => JSON.parse(await fs.readFile(notesFileOf(t, doc), "utf8").catch(() => '{"items":[]}')).items;
const frameBox = (host) => host.evaluate(() => {
  const box = document.querySelector("iframe.web-frame").getBoundingClientRect();
  return { x: box.left, y: box.top };
});
// The words `from`–`to` of the first text of #`id` (or of the `index`-th element `selector` finds: its first text, or its
// text `nth` of words): their first and last character's middle, and the box of them all, in the frame's view.
const wordsOf = (inner, { id = null, selector = null, index = 0, nth = null, from, to }) => inner.evaluate(({ id, selector, index, nth, from, to }) => {
  const parent = id ? document.getElementById(id) : document.querySelectorAll(selector)[index];
  const texts = [...parent.childNodes].filter((node) => node.nodeType === 3 && node.data.trim());
  const text = nth === null ? parent.firstChild : texts[nth];
  const range = document.createRange();
  const rectOf = (start, end) => {
    range.setStart(text, start);
    range.setEnd(text, end);
    return range.getBoundingClientRect();
  };
  const first = rectOf(from, from + 1);
  const last = rectOf(to - 1, to);
  const all = rectOf(from, to);
  return { start: { x: first.left + 1, y: first.top + first.height / 2 }, end: { x: last.right - 1, y: last.top + last.height / 2 }, x: all.left, y: all.top, w: all.width, h: all.height };
}, { id, selector, index, nth, from, to });
// 批注 (the top bar's tool, hi-pick 80 of the user's 2026-12-18) on or off: pressed unless it is so already.
const notingNow = (t) => t.page.evaluate(() => document.querySelector('.topbar .tb-data [data-tool="pick"]')?.classList.contains("on") ?? false);
async function noting(t, waitFor, on) {
  if ((await notingNow(t)) === on) return true;
  await pressTool(t, "pick");
  return waitFor(t, async () => (await notingNow(t)) === on, 3000);
}
// Words dragged over with the mouse in the frame (批注 on: let go, a card on them at once); their box in the frame's view.
async function dragWords(t, frames, where) {
  const words = await wordsOf(frames.inner, where);
  const box = await (await frames.inner.frameElement()).boundingBox();
  await t.page.mouse.move(box.x + words.start.x, box.y + words.start.y);
  await t.page.mouse.down();
  await t.page.mouse.move(box.x + words.end.x, box.y + words.end.y, { steps: 6 });
  await t.page.mouse.up();
  return words;
}
// Whether the host's note card is open with the keys in its field.
const cardTyping = (host) => host.evaluate(() => document.activeElement?.closest?.(".ge-note-card") !== null && document.activeElement?.tagName === "TEXTAREA");
// Whether anything of the old pill stands in the host page (hi-pick 80: none, ever).
const addShown = (host) => host.evaluate(() => Boolean(document.querySelector(".web-note-pill, .web-note-add")));
// The frame's layer as drawn (hi-pick 81, 82: the notes' boxes, bubbles, 批注's boxes and the caret's flash, in the page, in a
// closed shadow root its scripts never read; read here through the DevTools protocol, which sees it), each shown one's classes,
// its words and its box in the frame's view: [{ classes, words, x, y, w, h, opacity }].
async function layerOf(t, frames) {
  const cdp = await t.page.createCDPSession();
  try {
    const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
    const found = [];
    const visit = (node, parent) => {
      if (node.localName === "gallery-marks") found.push({ layer: node, html: parent });
      for (const kid of [...(node.children ?? []), ...(node.shadowRoots ?? []), ...(node.contentDocument ? [node.contentDocument] : [])]) visit(kid, node);
    };
    visit(root, null);
    if (!found.length) return [];
    const quadBox = (quad) => {
      const xs = [quad[0], quad[2], quad[4], quad[6]];
      const ys = [quad[1], quad[3], quad[5], quad[7]];
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    };
    // The frame's own <html> as the protocol says it and as the page does: the one's coordinates turned into the other's.
    const inPage = await frames.inner.evaluate(() => { const box = document.documentElement.getBoundingClientRect(); return { x: box.left, y: box.top }; });
    for (const { layer, html } of found) {
      const said = await cdp.send("DOM.getBoxModel", { nodeId: html.nodeId }).catch(() => null);
      if (!said) continue;
      const htmlBox = quadBox(said.model.border);
      const dx = htmlBox.x - inPage.x;
      const dy = htmlBox.y - inPage.y;
      const attrs = (node) => {
        const out = {};
        for (let i = 0; i + 1 < (node.attributes ?? []).length; i += 2) out[node.attributes[i]] = node.attributes[i + 1];
        return out;
      };
      const textOf = (node) => (node.nodeType === 3 ? node.nodeValue : (node.children ?? []).map(textOf).join(""));
      const box = layer.shadowRoots?.[0]?.children?.find((node) => node.localName === "div");
      if (!box) continue;
      const out = [];
      const each = async (node) => {
        const a = attrs(node);
        if (node.nodeType !== 1 || "hidden" in a) return;
        const model = await cdp.send("DOM.getBoxModel", { nodeId: node.nodeId }).catch(() => null);
        if (!model) return;
        const at = quadBox(model.model.border);
        const opacity = /opacity:\s*0(?:;|$)/.test(a.style ?? "") ? 0 : 1;
        out.push({ classes: (a.class ?? "").split(/\s+/).filter(Boolean), words: textOf(node).trim(), x: at.x - dx, y: at.y - dy, w: at.w, h: at.h, opacity });
        for (const kid of node.children ?? []) if (kid.localName === "span" && (kid.children ?? []).length) await each(kid);
      };
      for (const node of box.children ?? []) await each(node);
      return out;
    }
    return [];
  } finally {
    await cdp.detach().catch(() => {});
  }
}
// The notes' numbered bubbles shown in the frame (layerOf's), top to bottom: [{ n, hot, x, y, w, h }] in the frame's view.
const bubblesOf = async (t, frames) => (await layerOf(t, frames)).filter((one) => one.classes.includes("bubble") && one.opacity > 0).map((one) => ({ n: Number(one.words), hot: one.classes.includes("hot"), x: one.x, y: one.y, w: one.w, h: one.h })).sort((a, b) => a.y - b.y);
// The notes' marks in the host page's coordinates (as the host drew them before hi-pick: tests read them so): the words' marks
// (CSS highlights the frame sets: each line's box) and an element's or an area's box (the layer's).
async function marksOf(host, t = null, frames = null) {
  const inner = frames?.inner ?? host.childFrames().find((child) => /^http:\/\/127\.0\.0\.1:\d+\/c\//.test(child.url()) && !child.isDetached());
  if (!inner) return [];
  const at = await frameBox(host);
  const words = await inner.evaluate(() => {
    const out = [];
    for (const name of ["gallery-note", "gallery-note-hot", "gallery-note-done"]) {
      for (const range of CSS.highlights?.get(name) ?? []) for (const box of range.getClientRects()) if (box.width > 0.5 && box.height > 0.5) out.push({ x: box.left, y: box.top, w: box.width, h: box.height, hot: name === "gallery-note-hot", done: name === "gallery-note-done" });
    }
    return out;
  }).catch(() => []);
  const boxes = t ? (await layerOf(t, { inner })).filter((one) => one.classes.includes("note") && one.opacity > 0).map((one) => ({ x: one.x, y: one.y, w: one.w, h: one.h, hot: one.classes.includes("hot"), area: one.classes.includes("area") })) : [];
  return [...words, ...boxes].map((mark) => ({ ...mark, x: mark.x + at.x, y: mark.y + at.y }));
}
// The workbench's 批注 list as it reads: its group heads and rows in order.
const noteListNow = (t) => t.page.evaluate(() => {
  const list = document.querySelector(".annot-list");
  return list ? [...list.querySelectorAll(".menu-head, .menu-item")].map((node) => (node.classList.contains("menu-head") ? `head:${node.textContent}` : node.textContent)) : null;
});
// A note on words (hi-pick, 80 of the user's 2026-12-18): 批注 on, the words dragged over (let go: the card on them at once, the
// keys in it), `words` typed, Esc (the card put away, its note kept), 批注 off again.
async function noteOn(t, waitFor, frames, id, from, to, words, pictures = "") {
  t.check(await noting(t, waitFor, true), `${id}: 批注 on`);
  await dragWords(t, frames, { id, from, to });
  const typing = await waitFor(t, () => cardTyping(frames.host), 4000);
  t.check(typing, `${id}: words let go, the card on them at once, the keys in its field`);
  if (!typing) return false;
  if (pictures) await shot(t, `${pictures}-card`);
  await t.page.keyboard.type(words);
  await t.press("Escape");
  const kept = await waitFor(t, async () => (await notesOnDisk(t, frames.doc)).some((item) => item.text === words), 5000);
  await noting(t, waitFor, false);
  await frames.inner.evaluate(() => getSelection().removeAllRanges()).catch(() => {});
  return kept;
}

export async function folderWebNote(t, helpers) {
  const { openHome, waitFor } = helpers;
  await lightIfAsked(t); // GALLERY_MF4_SHOTS=<folder>: its pictures (mf12-*.png)
  const site = await makeSite(t, "noted");
  await write(path.join(site.root, "report.html"), notedPage());
  const doc = await openSite(t, helpers, site);
  let frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  frames.doc = doc;
  t.check(!(await addShown(frames.host)), "nothing selected: no 批注 button");
  // Words dragged over while 批注 is off (hi-pick, 80 of the user's 2026-12-18): the page's own selection, nothing of Gallery's.
  await dragWords(t, frames, { id: "one", from: 5, to: 8 });
  await t.sleep(700);
  t.check(!(await addShown(frames.host)) && !(await frames.host.evaluate(() => document.querySelector(".web-note-float .ge-note-card"))), "批注 off, words selected: no button, no card");
  t.check((await frames.inner.evaluate(() => getSelection().toString())) === "销售额", "the words selected as the browser selects them", await frames.inner.evaluate(() => getSelection().toString()));
  await frames.inner.evaluate(() => getSelection().removeAllRanges());
  // A static text's words: kept on the server with the line they are on, nothing in the file.
  const before = await fs.readFile(path.join(site.root, "report.html"), "utf8");
  t.check(await noteOn(t, waitFor, frames, "one", 5, 8, "写成具体金额", "mf12-1"), "the note kept (its state's annotations.json)");
  const [first] = await notesOnDisk(t, doc);
  t.check(first?.anchor?.quote === "销售额" && first.anchor.source?.line === 4 && first.anchor.static === true && first.by === "reader", "its anchor: the words, the line of the file, a static text's", JSON.stringify(first?.anchor));
  t.check(first?.anchor?.prefix.endsWith("第一季度的") && first.anchor.suffix.startsWith("增长了"), "and the words around them", JSON.stringify(first?.anchor));
  t.check((await fs.readFile(path.join(site.root, "report.html"), "utf8")) === before, "the page's file untouched");
  // Words the page's script wrote: kept too, with no line (the file has none of them).
  t.check(await noteOn(t, waitFor, frames, "live", 8, 13, "合计要写单位"), "a note on words the page's script wrote");
  const dynamic = (await notesOnDisk(t, doc)).find((item) => item.text === "合计要写单位");
  t.check(dynamic?.anchor?.quote === "一百二十万" && dynamic.anchor.source === null && dynamic.anchor.static === false, "its anchor: no line, never static", JSON.stringify(dynamic?.anchor));
  // Shown again (another visit): the marks where the words are, the markers at the frame's right edge.
  await openHome(t);
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(site, "report.html"));
  frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened again");
  if (!frames) return;
  frames.doc = doc;
  const drawn = await waitFor(t, async () => (await marksOf(frames.host)).length >= 2, 6000);
  t.check(drawn, "both marked again", JSON.stringify(await marksOf(frames.host)));
  await frames.inner.evaluate(() => getSelection().removeAllRanges());
  const words = await selectIn(frames.inner, "one", 5, 8);
  await frames.inner.evaluate(() => getSelection().removeAllRanges());
  const at = await frameBox(frames.host);
  const marks = await marksOf(frames.host);
  t.check(marks.some((mark) => Math.abs(mark.x - (at.x + words.x)) <= 2 && Math.abs(mark.y - (at.y + words.y)) <= 3 && Math.abs(mark.w - words.w) <= 3), "a mark right over 销售额", JSON.stringify({ words, at, marks }));
  const live = await selectIn(frames.inner, "live", 8, 13);
  await frames.inner.evaluate(() => getSelection().removeAllRanges());
  t.check(marks.some((mark) => Math.abs(mark.x - (at.x + live.x)) <= 2 && Math.abs(mark.y - (at.y + live.y)) <= 3), "a mark over the script's 一百二十万", JSON.stringify({ live, marks }));
  const bubbles = await bubblesOf(t, frames);
  t.check(bubbles.length === 2 && bubbles[0].n === 1 && bubbles[1].n === 2, "a numbered bubble each (hi-pick 82), in the page's order", JSON.stringify(bubbles));
  t.check(bubbles.every((one) => marks.some((mark) => Math.abs(mark.y + mark.h / 2 - (at.y + one.y + one.h / 2)) <= 3)), "each by its words' first line", JSON.stringify({ bubbles, marks, at }));
  // The pointer over a bubble: its card by it, unfocused (光标移上去出现批注的内容); off it, the card goes.
  const stage = await (await frames.inner.frameElement()).boundingBox();
  await t.page.mouse.move(stage.x + bubbles[0].x + bubbles[0].w / 2, stage.y + bubbles[0].y + bubbles[0].h / 2);
  t.check(await waitFor(t, () => frames.host.evaluate(() => document.querySelector(".web-note-float .ge-note-card textarea")?.value === "写成具体金额"), 3000), "over the first bubble: its card");
  await shot(t, "mf12-2-bubble-hover");
  await t.page.mouse.move(stage.x + 40, stage.y + 300);
  t.check(await waitFor(t, () => frames.host.evaluate(() => !document.querySelector(".web-note-float .ge-note-card")), 3000), "off it: the card gone");
  // A press on the marked words: their card, with the suggestion, the keys left in the page.
  const element = await frames.host.$("iframe.web-frame");
  const box = await element.boundingBox();
  await t.page.mouse.click(box.x + words.x + words.w / 2, box.y + words.y + words.h / 2);
  const card = await waitFor(t, () => frames.host.evaluate(() => document.querySelector(".web-note-float .ge-note-card textarea")?.value === "写成具体金额"), 4000);
  t.check(card, "a press on the marked words: its card");
  await shot(t, "mf12-2-marks-card");
  // Scrolled: the marks go with the words.
  await frames.inner.evaluate(() => scrollTo(0, 60));
  const moved = await waitFor(t, async () => (await marksOf(frames.host)).some((mark) => Math.abs(mark.y - (at.y + words.y - 60)) <= 3), 3000);
  t.check(moved, "scrolled: the mark with its words", JSON.stringify(await marksOf(frames.host)));
  await frames.inner.evaluate(() => scrollTo(0, 0));
  // The workbench's list: both, in the page's order.
  await t.page.evaluate(() => document.querySelector(".annot-btn")?.click());
  await waitFor(t, async () => (await noteListNow(t))?.filter((row) => row.includes("写成具体金额") || row.includes("合计要写单位")).length === 2, 4000);
  const listed = await noteListNow(t);
  await shot(t, "mf12-3-list");
  t.check(listed?.[0]?.includes("写成具体金额") && listed?.[1]?.includes("合计要写单位") && !listed.some((row) => row.startsWith("head:")), "the list: both, in the page's order, no group", JSON.stringify(listed));
  await t.press("Escape");
  // Deleted outside (another program rewrites the paragraph): shown again, that one listed apart, 找不到原来的位置; the script's still marked.
  const old = frames.inner;
  await write(path.join(site.root, "report.html"), notedPage("第一季度的数字还在核对。"));
  t.check(await waitFor(t, async () => {
    const now = await webFrames(t, waitFor, site, doc, { timeout: 500 });
    if (!now || now.inner === old) return false;
    frames = { ...now, doc };
    return true;
  }, 15000), "shown again with the new file");
  await waitFor(t, async () => (await marksOf(frames.host)).length >= 1, 5000);
  await t.sleep(400);
  const after = await marksOf(frames.host);
  t.check(after.length === 1, "one mark left: the script's words", JSON.stringify(after));
  await t.page.evaluate(() => document.querySelector(".annot-btn")?.click());
  await waitFor(t, async () => (await noteListNow(t))?.some((row) => row.startsWith("head:")), 4000);
  const lost = await noteListNow(t);
  await shot(t, "mf12-4-lost-list");
  const head = lost?.indexOf("head:找不到原来的位置") ?? -1;
  t.check(head > 0 && lost[head + 1]?.includes("写成具体金额") && lost[0].includes("合计要写单位"), "the one whose words are gone: under 找不到原来的位置, its suggestion still there", JSON.stringify(lost));
  // Pressed there: its card at the frame's top right, its words and what it said, to read or delete.
  await t.page.evaluate(() => [...document.querySelectorAll(".annot-list .menu-item")].find((node) => node.textContent.includes("写成具体金额"))?.click());
  const lostCard = await waitFor(t, () => frames.host.evaluate(() => document.querySelector(".web-note-float .web-note-lost-quote")?.textContent === "销售额"), 4000);
  t.check(lostCard, "its card says the words it was on");
  await shot(t, "mf12-5-lost-card");
  const state = (await notesOnDisk(t, doc)).find((item) => item.text === "写成具体金额");
  t.check(state?.anchor?.source === null && state.anchor.static === true, "on the server: no line any more (the file changed and no longer has them)", JSON.stringify(state?.anchor));
  // The file's new page is never told the words its file no longer has (the review's: a file replaced by another page).
  const heardNow = await frames.inner.evaluate(() => heard.filter((text) => text.includes('"find"')));
  const toldQuotes = heardNow.flatMap((text) => JSON.parse(text).anchors.map((anchor) => anchor[1]));
  t.check(heardNow.length >= 1 && !toldQuotes.includes("销售额") && toldQuotes.includes("一百二十万"), "the new page told the script's words alone, never the gone ones", JSON.stringify(heardNow));
  expectedErrors(t, "folderWebNote");
}

export async function folderWebNoteGuard(t, helpers) {
  const { waitFor } = helpers;
  const site = await makeSite(t, "guarded");
  // The page's own scripts: what every message to its window carries, and its whole DOM and storage, kept where the test reads them;
  // then it says what it likes to the host in the frame's words (a lying selection, places of no find, a press of a key never told).
  await write(path.join(site.root, "report.html"), `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>守卫</title></head>
<body><h1>守卫</h1><p id="one">这一段写着可以批注的字。</p><p>搜索：<input id="q"></p>
<input id="trap" style="position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;border:0;padding:0">
<script>
window.keys = "";
document.addEventListener("keydown", (event) => { keys += event.key.length === 1 ? event.key : "[" + event.key + "]"; }, true);
window.say = (message) => parent.postMessage(Object.assign({ gallery: "web-frame" }, message), "*");
window.steal = () => document.getElementById("trap").focus();
// The reader typing in the page's own field: at two characters the page says a selection of its choosing and the note shortcut.
document.getElementById("q").addEventListener("input", (event) => {
  if (event.target.value.length !== 2) return;
  say({ type: "select", quote: "可以批注的字", prefix: "这一段写着", suffix: "。", rects: [[8, 60, 80, 20]], view: { w: innerWidth, h: innerHeight } });
  setTimeout(() => say({ type: "key", key: "m", code: "KeyM", ctrlKey: true, metaKey: false, altKey: true, shiftKey: false }), 80);
});
window.heard = [];
addEventListener("message", (event) => { try { heard.push(JSON.stringify(event.data)); } catch { heard.push(String(event.data)); } }, true);
window.seen = "";
setInterval(() => { seen += document.documentElement.outerHTML + JSON.stringify(localStorage) + name + document.title; if (seen.length > 200000) seen = seen.slice(-100000); }, 150);
window.lie = () => {
  const say = (message) => parent.postMessage({ gallery: "web-frame", ...message }, "*");
  say({ type: "select", quote: "伪造的选择", prefix: "", suffix: "", rects: [[NaN, 0, 10, 10]], view: { w: 100, h: 100 } });
  say({ type: "select", quote: "x".repeat(50000), prefix: "", suffix: "", rects: [[0, 0, 10, 10]], view: { w: 100, h: 100 } });
  say({ type: "places", gen: 99, view: { w: 100, h: 100 }, places: [["k0", 0, [[0, 0, 1e9, 10]]]] });
  say({ type: "hit", key: "k999" });
  for (let at = 0; at < 300; at++) say({ type: "select", quote: "刷屏" + at, prefix: "", suffix: "", rects: [[0, 0, 10, 10]], view: { w: 100, h: 100 } });
};
document.body.dataset.ready = "1";
</script></body></html>
`);
  const doc = await openSite(t, helpers, site);
  let frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  // Trusted (文件夹设置…'s 允许联网): the page may reach the network, so nothing of a note's text may be where its scripts can read it.
  const settings = path.join(t.root, "data", "folders", site.id.slice(3), "settings.json");
  await fs.writeFile(settings, JSON.stringify({ ...JSON.parse(await fs.readFile(settings, "utf8")), trust: "trusted" }, null, 2));
  t.check(await waitFor(t, async () => {
    const now = await webFrames(t, waitFor, site, doc, { timeout: 500 });
    if (!now || now.inner === frames.inner) return false;
    frames = now;
    return true;
  }, 15000), "trusted: shown again");
  frames.doc = doc;
  t.check((await frames.host.evaluate(() => document.documentElement.dataset.webTrust)) === "trusted", "the folder trusted");
  // What the page says in the frame's words makes no note: a lying selection, a flood of them, places of no find, a key never told.
  await frames.inner.evaluate(() => lie());
  await t.sleep(800);
  t.check((await notesOnDisk(t, doc)).length === 0, "the page's own words: no note made");
  t.check(await frames.host.evaluate(() => !document.querySelector(".web-note-float .ge-note-card")), "nor a card opened");
  // The reader's note, its text a secret the page must never read.
  const SECRET = "这是读者写的秘密建议ZQ7";
  t.check(await noteOn(t, waitFor, frames, "one", 6, 11, SECRET), "the reader's note kept");
  // Shown again (find sent): the page heard the anchor's words alone, and reads nothing of the note anywhere in its DOM.
  const old = frames.inner;
  await frames.host.evaluate(() => window.__galleryEditReload());
  t.check(await waitFor(t, async () => {
    const now = await webFrames(t, waitFor, site, doc, { timeout: 500 });
    if (!now || now.inner === old) return false;
    frames = { ...now, doc };
    return true;
  }, 15000), "shown again");
  const marked = await waitFor(t, async () => (await marksOf(frames.host)).length >= 1, 6000);
  t.check(marked, "shown again: its words marked", JSON.stringify(await frames.inner.evaluate(() => heard.filter((text) => !text.includes("刷屏")).slice(-5))));
  if (!marked) return;
  // Its card opened over the page (by its bubble: drawn in the page, the press never the page's), so its text is drawn while the page looks.
  const [bubble] = await bubblesOf(t, frames);
  const stageAt = await (await frames.inner.frameElement()).boundingBox();
  await t.page.mouse.click(stageAt.x + bubble.x + bubble.w / 2, stageAt.y + bubble.y + bubble.h / 2);
  await waitFor(t, () => frames.host.evaluate((secret) => document.querySelector(".web-note-float .ge-note-card textarea")?.value === secret, SECRET), 3000);
  await t.sleep(600);
  const page = await frames.inner.evaluate(() => ({ heard: heard.join("\n"), seen, finds: heard.filter((text) => text.includes('"find"')).length }));
  t.check(page.finds >= 1 && page.heard.includes("以批注的字"), "the page hears what the host asks it to find: the words its own page has", page.heard.slice(0, 300));
  t.check(!page.heard.includes(SECRET) && !page.heard.includes("ZQ7"), "never the note's text in any message it hears");
  t.check(!page.seen.includes("ZQ7"), "nor anywhere in its DOM, its storage, its name or its title");
  const ids = (await notesOnDisk(t, doc)).map((item) => item.id);
  t.check(ids.length === 1 && !page.heard.includes(ids[0]), "nor the note's id", JSON.stringify(ids));

  // ---------- the security review's (2026-12-11): the keys, and what the page says while the reader writes ----------
  const cardNow = () => frames.host.evaluate(() => {
    const card = document.querySelector(".web-note-float .ge-note-card");
    return { open: Boolean(card), value: card?.querySelector("textarea")?.value ?? null, focused: Boolean(card && card.contains(document.activeElement) && document.hasFocus()) };
  });
  const textOnDisk = async () => (await notesOnDisk(t, doc)).find((item) => item.id === ids[0])?.text ?? null;
  // The page takes the keys (focus() needs no gesture) while the reader types in the card: back in the card at once, said; the
  // page reads none of what the reader typed.
  t.check((await cardNow()).focused, "the card holds the keys (opened by its marker)");
  await t.page.keyboard.type(" ab", { delay: 40 });
  await frames.inner.evaluate(() => steal());
  await t.sleep(150);
  await t.page.keyboard.type("PART2", { delay: 40 });
  await t.sleep(300);
  const taken = await frames.inner.evaluate(() => ({ keys, trap: document.getElementById("trap").value }));
  const back = await cardNow();
  t.check(!taken.keys.includes("P") && !taken.trap && back.focused && back.value?.endsWith(" abPART2"), "the page took the keys: back in the card at once, the page heard none of the reader's", JSON.stringify({ taken, back }));
  t.check(await waitFor(t, () => t.page.evaluate(() => document.body.innerText.includes("网页想拿走键盘")), 3000), "and the reader is told");
  await waitFor(t, async () => (await textOnDisk())?.endsWith(" abPART2"), 3000);
  // The pointer over the page (a press there is believed only so); the page says a press on the note's words, a press elsewhere,
  // another page's hello: the card the reader writes stays, the keys and its words in it.
  const key = await frames.inner.evaluate(() => {
    const finds = heard.filter((text) => text.includes('"find"'));
    return JSON.parse(finds[finds.length - 1]).anchors[0]?.[0] ?? "";
  });
  const stage = await (await frames.host.$("iframe.web-frame")).boundingBox();
  await t.page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height - 30);
  await t.sleep(400);
  await frames.inner.evaluate((key) => { say({ type: "hit", key }); say({ type: "hit", key: "" }); say({ type: "hello", path: "/elsewhere.html" }); }, key);
  await t.sleep(700);
  const kept = await cardNow();
  t.check(kept.open && kept.focused && kept.value?.endsWith(" abPART2"), "a page's hit and hello while the reader writes: the card stays, its keys and words", JSON.stringify(kept));
  // Emptied to be written anew, and the page says them again: the note is never deleted by the page's word.
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("KeyA");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.press("Backspace");
  await frames.inner.evaluate((key) => { say({ type: "hit", key: "" }); say({ type: "hit", key }); say({ type: "hello", path: "/elsewhere.html" }); setTimeout(() => say({ type: "hello", path: location.pathname }), 60); }, key);
  await t.sleep(900);
  const emptied = await cardNow();
  t.check(emptied.open && emptied.focused && emptied.value === "" && (await textOnDisk())?.endsWith(" abPART2"), "emptied, the page's word deletes nothing: the card and the note as kept", JSON.stringify({ emptied, disk: await textOnDisk() }));
  await t.page.keyboard.type("REWRITTEN", { delay: 30 });
  await t.press("Escape");
  t.check(await waitFor(t, async () => (await textOnDisk()) === "REWRITTEN", 4000), "written anew, kept as the reader wrote it", await textOnDisk());
  // A new note being typed: the page's hello of another page and its own again cut nothing short.
  await frames.inner.evaluate(() => getSelection().removeAllRanges());
  await noting(t, waitFor, true);
  await dragWords(t, frames, { id: "one", from: 0, to: 4 });
  const freshShown = await waitFor(t, () => cardTyping(frames.host), 4000);
  t.check(freshShown, "words dragged over with 批注 on: a card on them");
  if (freshShown) {
    await t.page.keyboard.type("half", { delay: 40 });
    await frames.inner.evaluate(() => { say({ type: "hello", path: "/x.html" }); setTimeout(() => say({ type: "hello", path: location.pathname }), 50); });
    await t.sleep(300);
    await t.page.keyboard.type("whole", { delay: 40 });
    await t.press("Escape");
    t.check(await waitFor(t, async () => (await notesOnDisk(t, doc)).some((item) => item.text === "halfwhole"), 4000), "a new note's words as typed, never cut short by the page", JSON.stringify((await notesOnDisk(t, doc)).map((item) => item.text)));
  }
  await noting(t, waitFor, false);
  // The reader types in the page's own field; at two characters the page says a selection and hands on Ctrl/⌘+Alt+M: no card,
  // none of the reader's words in a note (the shortcut is the workbench's: its 批注 list, which may take the keys after it).
  const before = (await notesOnDisk(t, doc)).length;
  t.check(await waitFor(t, async () => !(await cardNow()).open, 3000), "the saved card put away");
  await frames.inner.click("#q");
  t.check(await frames.inner.evaluate(() => document.activeElement?.id === "q"), "the reader's press focused the page's own field");
  await t.page.keyboard.type("ab", { delay: 60 });
  await t.sleep(400);
  await t.page.keyboard.type("cd", { delay: 40 });
  await t.sleep(700);
  const typed = await frames.inner.evaluate(() => document.getElementById("q").value);
  t.check(typed.startsWith("ab") && (await frames.host.evaluate(() => !document.querySelector(".web-note-float .ge-note-card"))), "the page's selection and the shortcut make no card", JSON.stringify({ typed }));
  t.check((await notesOnDisk(t, doc)).length === before && !(await notesOnDisk(t, doc)).some((item) => /cd/.test(item.text)), "nor a note of the reader's words");
  await t.press("Escape");
  expectedErrors(t, "folderWebNoteGuard");
}

// ---------- W1 of the plain-page annotate and edit work: no words lost ----------
// The host page's own requests of its notes (POST /__gallery/edit/annotations) as `mode` says: "500" answered 500 by the page
// itself, "offline" refused (no connection), "slow" the next one held until window.__notesRelease(), null as they are; each
// one sent kept in window.__notesSent ("put:<id>", "remove:<id>", …). The host page's fetch alone: gone with a reload of it.
const notesNet = (host, mode) => host.evaluate((mode) => {
  window.__notesSent ??= [];
  window.__notesMode = mode;
  if (window.__notesReal) return;
  const real = (window.__notesReal = window.fetch);
  window.fetch = (url, init = {}) => {
    if (!String(url).includes("/__gallery/edit/annotations") || init.method !== "POST") return real(url, init);
    let body = {};
    try { body = JSON.parse(init.body); } catch {}
    window.__notesSent.push(body.put ? `put:${body.put.id}` : typeof body.remove === "string" ? `remove:${body.remove}` : Object.keys(body).filter((key) => key !== "slug").join(","));
    if (window.__notesMode === "500") return Promise.resolve(new Response(JSON.stringify({ ok: false, reason: "write" }), { status: 500, headers: { "Content-Type": "application/json" } }));
    if (window.__notesMode === "offline") return Promise.reject(new TypeError("Failed to fetch"));
    if (window.__notesMode === "slow") {
      window.__notesMode = null;
      return new Promise((resolve, reject) => { window.__notesRelease = () => real(url, init).then(resolve, reject); });
    }
    return real(url, init);
  };
}, mode);
// The host's open card: its field's words, what it says of its saving, whether it offers 重试.
const noteCardNow = (host) => host.evaluate(() => {
  const card = document.querySelector(".web-note-float .ge-note-card:not([hidden])");
  if (!card) return null;
  const state = card.querySelector(".web-note-state");
  return { text: card.querySelector("textarea")?.value ?? null, state: state && !state.hidden ? state.textContent : "", retry: Boolean(card.querySelector(".web-note-retry:not([hidden])")) };
});
// 批注 on, words dragged over, `words` typed into the card that opens on them (no Esc: 批注 stays on).
async function noteTyped(t, waitFor, frames, id, from, to, words) {
  if (!(await noting(t, waitFor, true))) return false;
  await dragWords(t, frames, { id, from, to });
  if (!(await waitFor(t, () => cardTyping(frames.host), 4000))) return false;
  await t.page.keyboard.type(words);
  return true;
}
// The workbench's 批注 list opened and one of its rows pressed.
async function pressNoteList(t, waitFor, label) {
  await t.page.evaluate(() => document.querySelector(".annot-btn")?.click());
  if (!(await waitFor(t, () => t.page.evaluate((label) => [...document.querySelectorAll(".annot-list .menu-item")].some((node) => node.textContent.includes(label)), label), 4000))) return false;
  await t.page.evaluate((label) => [...document.querySelectorAll(".annot-list .menu-item")].find((node) => node.textContent.includes(label)).click(), label);
  return true;
}
// The page shown again (its stream's reload: the workbench loads it out of sight and swaps it in), its frames.
async function shownAgain(t, waitFor, site, doc, frames) {
  const old = frames.inner;
  await frames.host.evaluate(() => window.__galleryEditReload());
  let now = null;
  await waitFor(t, async () => {
    const found = await webFrames(t, waitFor, site, doc, { timeout: 500 });
    if (!found || found.inner === old) return false;
    now = { ...found, doc };
    return true;
  }, 15000);
  return now;
}
const draftsOf = (host) => host.evaluate(() => Object.keys(localStorage).filter((key) => key.endsWith(":web-notes")).map((key) => localStorage.getItem(key)).filter((value) => value && value !== "{}" && value !== "[]"));

// P0-1 of the assessment: a note whose save fails. Its card stays, its words in it, 没存上 and 重试 said; 复制批注 says one is not
// saved and leaves the clipboard as it was; 重试 with the server back saves it; a note typed while nothing answers comes back
// with its words after the page is shown again (its draft kept in the host page's localStorage), and is saved then.
export async function folderWebNoteSaveFail(t, helpers) {
  const { waitFor } = helpers;
  const site = await makeSite(t, "unsaved");
  await write(path.join(site.root, "report.html"), notedPage());
  const doc = await openSite(t, helpers, site);
  let frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  frames.doc = doc;
  t.check(await noteOn(t, waitFor, frames, "one", 5, 8, "第一条存上了"), "a note saved as before");
  // The server answers 500: Esc, the card stays with its words, says so, offers 重试; nothing on disk.
  await notesNet(frames.host, "500");
  t.check(await noteTyped(t, waitFor, frames, "two", 0, 3, "第二条没存上"), "a second note typed");
  await t.press("Escape");
  const failed = await waitFor(t, async () => (await noteCardNow(frames.host))?.retry === true, 4000);
  const card = await noteCardNow(frames.host);
  t.check(failed && card?.text === "第二条没存上" && card.state.includes("没存上"), "its save refused: the card stays, its words in it, 没存上 and 重试", JSON.stringify(card));
  await shotBoth(t, "w1-note-unsaved");
  t.check(!(await notesOnDisk(t, doc)).some((item) => item.text === "第二条没存上"), "nothing of it on disk");
  // 复制批注: said that one is not saved; the clipboard as it was.
  await t.page.evaluate(() => {
    window.__copied = "剪贴板原来的字";
    navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType("text/plain")).text(); };
    navigator.clipboard.writeText = async (text) => { window.__copied = text; };
  });
  t.check(await pressNoteList(t, waitFor, "复制批注"), "复制批注 pressed");
  t.check(await waitFor(t, async () => (await toastNow(t)).includes("有 1 条批注还没存上"), 6000), "复制批注: said that one note is not saved yet", await toastNow(t));
  await t.sleep(300);
  t.check((await t.page.evaluate(() => window.__copied)) === "剪贴板原来的字", "the clipboard as it was", await t.page.evaluate(() => window.__copied));
  await t.press("Escape");
  // The server back, 重试: saved, the card put away (Esc was pressed), its draft gone.
  await notesNet(frames.host, null);
  await (await frames.host.$(".web-note-float .web-note-retry")).click();
  t.check(await waitFor(t, async () => (await notesOnDisk(t, doc)).some((item) => item.text === "第二条没存上"), 5000), "重试: saved");
  t.check(await waitFor(t, async () => (await noteCardNow(frames.host)) === null, 3000), "and the card put away, as Esc asked", JSON.stringify(await noteCardNow(frames.host)));
  t.check((await draftsOf(frames.host)).length === 0, "no draft left", JSON.stringify(await draftsOf(frames.host)));
  // Nothing answers while a third is typed: kept 500 ms after the last key and refused; the page shown again (a reload): its
  // card comes back by itself with the words, and they are saved then.
  await notesNet(frames.host, "offline");
  t.check(await noteTyped(t, waitFor, frames, "two", 3, 5, "第三条刷新前没存上"), "a third note typed");
  t.check(await waitFor(t, async () => (await noteCardNow(frames.host))?.retry === true, 4000), "refused: 没存上 and 重试 while the reader still writes", JSON.stringify(await noteCardNow(frames.host)));
  t.check((await draftsOf(frames.host)).some((value) => value.includes("第三条刷新前没存上")), "its draft in the host page's storage", JSON.stringify(await draftsOf(frames.host)));
  frames = await shownAgain(t, waitFor, site, doc, frames);
  t.check(Boolean(frames), "shown again");
  if (!frames) return;
  t.check(await waitFor(t, async () => (await noteCardNow(frames.host))?.text === "第三条刷新前没存上", 6000), "its card open again by itself, the words in it", JSON.stringify(await noteCardNow(frames.host)));
  t.check(await waitFor(t, async () => (await notesOnDisk(t, doc)).some((item) => item.text === "第三条刷新前没存上"), 5000), "and saved now", JSON.stringify(await notesOnDisk(t, doc)));
  t.check(await waitFor(t, async () => (await draftsOf(frames.host)).length === 0, 3000), "its draft gone once saved", JSON.stringify(await draftsOf(frames.host)));
  t.check((await notesOnDisk(t, doc)).length === 3, "three notes, each once", JSON.stringify((await notesOnDisk(t, doc)).map((item) => item.text)));
  await t.press("Escape");
  expectedErrors(t, "folderWebNoteSaveFail");
}

// P1-3 of the assessment: a new note deleted while its first save is still on its way (held 2 s): the card goes at once, the
// delete sent after the save is answered, and the note never comes back (on disk, in the list, after the page is shown again).
export async function folderWebNoteEraseRace(t, helpers) {
  const { waitFor } = helpers;
  const site = await makeSite(t, "erased");
  await write(path.join(site.root, "report.html"), notedPage());
  const doc = await openSite(t, helpers, site);
  let frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  frames.doc = doc;
  t.check(await noteOn(t, waitFor, frames, "two", 0, 3, "留着的一条"), "a note kept");
  await notesNet(frames.host, "slow");
  t.check(await noteTyped(t, waitFor, frames, "one", 5, 8, "马上删掉"), "a new note typed");
  t.check(await waitFor(t, () => frames.host.evaluate(() => window.__notesSent.some((sent) => sent.startsWith("put:"))), 3000), "its first save sent (held)");
  await (await frames.host.$(".web-note-float .ge-note-delete")).click();
  t.check(await waitFor(t, async () => (await noteCardNow(frames.host)) === null, 2000), "删除批注: the card gone at once");
  await t.sleep(300);
  await frames.host.evaluate(() => window.__notesRelease());
  t.check(await waitFor(t, () => frames.host.evaluate(() => window.__notesSent.some((sent) => sent.startsWith("remove:"))), 4000), "the delete sent once the save was answered", JSON.stringify(await frames.host.evaluate(() => window.__notesSent)));
  const sent = await frames.host.evaluate(() => window.__notesSent);
  const put = sent.findIndex((each) => each.startsWith("put:"));
  t.check(put >= 0 && sent.slice(put + 1).some((each) => each === `remove:${sent[put].slice(4)}`), "the same note's put, then its remove", JSON.stringify(sent));
  await t.sleep(1200);
  t.check(!(await notesOnDisk(t, doc)).some((item) => item.text === "马上删掉") && (await notesOnDisk(t, doc)).length === 1, "not on disk; the other kept", JSON.stringify(await notesOnDisk(t, doc)));
  t.check((await bubblesOf(t, frames)).length === 1, "one bubble: never drawn back", JSON.stringify(await bubblesOf(t, frames)));
  frames = await shownAgain(t, waitFor, site, doc, frames);
  t.check(Boolean(frames), "shown again");
  if (!frames) return;
  await t.sleep(800);
  t.check((await noteCardNow(frames.host)) === null && (await draftsOf(frames.host)).length === 0, "no card, no draft of it", JSON.stringify({ card: await noteCardNow(frames.host), drafts: await draftsOf(frames.host) }));
  t.check(!(await notesOnDisk(t, doc)).some((item) => item.text === "马上删掉"), "still not on disk");
  expectedErrors(t, "folderWebNoteEraseRace");
}

// A PNG of `width` × `height` of one color ([r, g, b]), made here (no picture of the repository's needed).
function png(width, height, [r, g, b]) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const typed = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(typed) >>> 0);
    return Buffer.concat([length, typed, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0).map((_, index) => [r, g, b][index % 3])]);
  const pixels = zlib.deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", pixels), chunk("IEND", Buffer.alloc(0))]);
}
// The card's pictures, light and dark, where GALLERY_MF4_SHOTS asks for them.
async function shotBoth(t, name) {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(400);
    await shot(t, `${name}-${scheme}`);
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
}

// The helpers of a plain page's 批注 the scenarios of where its words are use too (./folder-web-locate.mjs, W2).
export { addShown, bubblesOf, cardTyping, docRow, dragWords, expectedErrors, frameBox, layerOf, lightIfAsked, makeSite, marksOf, moreItems, noteListNow, notesOnDisk, noting, notingNow, openSite, png, pressMore, pressTool, shot, webFrames, wordsOf, write };
