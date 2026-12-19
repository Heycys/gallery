import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chartScripts, documentScripts, judgeCode } from "../../src/render/chart-scripts.mjs";
import { chromeReading, parseReport, placeAll, selectsReadAlike, settleDocument, sharingTrees, tagsStartAt } from "../../src/render/report-tree.mjs";
import { holdMapApart, pageHtml, putMapBack } from "../../src/server/page-pipeline.mjs";
import { projectHtml } from "../../src/server/project-html.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { placed } from "./fixtures/placed.mjs";
import { servedStamps } from "../../src/render/media-ref.mjs";
import { scriptJson } from "../../src/shared/escape.mjs";
import { ASSETS, publicPathOf, withKitTags } from "../../src/render/assets.mjs";
import { createChartSandbox } from "../../src/server/chart-sandbox.mjs";
import { sanitize } from "../../src/render/kit/chart-frames/render.js";
import { valueOk } from "../../src/render/kit/chart-frames/allowed.js";
import { JSDOM } from "jsdom";
import { opaqueOrigin } from "../../src/server/request-guard.mjs";
import { freshPage, isolatedKeys, NONCE_MARK, nonced, nonceKeeper, readOwnPage, reallyIn, trustOwnPage, trustView, webFramed, withTheme } from "../../src/server/trusted-page.mjs";
import { frameMessage, FRAME_CHANNEL, OFFLINE_POLICY, policyText } from "../../src/core/security.mjs";
import { FILE_SANDBOX, WEB_SANDBOX } from "../../src/shared/web-links.mjs";
import { OFFLINE_ARGUMENTS, OFFLINE_DROPPED, OFFLINE_PAGE_POLICY, startBrowser, withOfflinePolicy } from "../../src/transfer/browser.mjs";

// The trusted page (stage 1e; docs/render.md "The trusted page",
// "Charts on the trusted page"): the judge of a document's scripts (src/render/chart-scripts.mjs) on what an Agent writes;
// the view made the trusted page's (its scripts marked, its meta refresh made inert, the chart frames' config in, the
// placeholders' style) and an answer's nonce and policy (src/server/trusted-page.mjs); the kit's tags of the trusted page
// (chart-frames.js in place of charts.js, d3 left out, every script tag Gallery's with the nonce, one the document wrote
// replaced or taken out); the chart sandbox's answers (src/server/chart-sandbox.mjs); a request of an opaque origin; the
// offline policy of a page Gallery's own browser runs a document's scripts in; a frame's key message.

// ---------- the judge ----------
const cases = [
  ["chart", `DocCharts.define("a", ({ host }) => { d3.select(host).append("svg"); });`],
  ["chart", `ReportCharts.define("a", ({ host }) => {});`],
  ["chart", `"use strict";\nconst fmt = d3.format(",");\nconst COLORS = ["#a", "#b"];\nfunction axis(g) { return g; }\nDocCharts.define("a", ({ host }) => axis(fmt(1)));`],
  ["chart", `(() => {\n  const scale = d3.scaleLinear().domain([0, 1]);\n  DocCharts.define("a", ({ host }) => scale(0));\n})();`],
  ["chart", `(function () { DocCharts.define("a", () => {}); }).call(this);`],
  ["chart", `const draw = ({ host }) => {}; DocCharts.define("a", draw); DocCharts.define("b", { mount({ host, signal }) { host.addEventListener("click", () => {}, { signal }); } });`],
  ["chart", `const sizes = { small: 160, large: Math.round(240 * 1.5) }; class Legend {} DocCharts.define("a", () => new Legend());`],
  ["chart", `const { scaleLinear } = d3; DocCharts.define("a", () => scaleLinear());`],
  ["helper", `// only a comment`],
  ["helper", `function shared(rows) { return rows.length; }`],
  ["mixed", `DocCharts.define("a", () => {}); document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {}));`],
  ["mixed", `DocCharts.define("a", () => {}); const chart = DocCharts.get("#c");`],
  ["mixed", `DocCharts.define("a", () => {}); setTimeout(() => {}, 100);`],
  ["mixed", `const data = JSON.parse(document.getElementById("data").textContent); DocCharts.define("a", () => data);`],
  ["mixed", `if (window.DocCharts) DocCharts.define("a", () => {});`],
  ["mixed", `let n = 0; n += 1; DocCharts.define("a", () => n);`],
  ["other", `document.title = "x";`],
  ["other", `fetch("https://example.com/").then(() => {});`],
  ["other", `localStorage.setItem("k", "v");`],
  ["other", `const x = 1 +;`],
];
for (const [expected, code] of cases) assert.equal(judgeCode(code).kind, expected, code);

const page = (body, head = "") => `<!doctype html><html><head><meta charset="utf-8">${head}</head><body><main data-doc-id="x">${body}</main></body></html>`;
const judged = chartScripts(page(`<p onclick="go()">a</p><a href=" javascript:alert(1)">b</a><svg><script>alert(1)</script></svg>
<script type="application/json">{"a":1}</script><script type="text/template"><b></b></script><template><script>no()</script><img onerror="no()"></template>
<script src="/kit/runtime.js"></script><script src="/kit/charts.js?v=0123456789abcdef"></script><script src="https://cdn.example.com/x.js"></script>
<script type="module">import("x")</script><script>DocCharts.define("a", () => {});</script><script nonce="${NONCE_MARK}">gallery()</script>`), { own: NONCE_MARK });
assert.deepEqual(judged.scripts.map((script) => script.kind), ["other", "other", "other", "chart"], "an <svg> script, a script of another address, a module and a chart's: data, a template type, a <template>'s, the kit's tags and Gallery's own (the mark) none of the document's code");
assert.deepEqual([judged.handlers.length, judged.addresses.length, judged.blocked, judged.code.length], [1, 1, 5, 1], "an on… attribute, a javascript: address (its leading blank taken off as a browser does), what the placeholder counts, the code the frames get");

// ---------- the trusted page's view ----------
{
  const html = page(`<div data-doc-chart="bars"><script type="application/json">[1]</script></div>
<script>DocCharts.define("bars", () => {}); ReportCharts.define('line', () => {});</script>
<script>document.title = "x";</script>`, `<meta http-equiv="Refresh" content="0;url=https://example.com/"><script src="/kit/chart-frames.js?v=1" data-doc-kit="chart-frames" nonce="${NONCE_MARK}"></script>`);
  const { html: shown, judged: seen } = trustView(html);
  assert.equal(seen.scripts.length, 2, "the document's two scripts, the kit's tag none of them");
  assert.ok(/<script data-doc-script="chart">DocCharts/.test(shown) && /<script data-doc-script="other" data-doc-script-reason="line 1: document\.title = &quot;x&quot;;">/.test(shown), "each script marked with what the judge made of it, one that runs nowhere with why");
  assert.ok(!/\shttp-equiv=/i.test(shown) && shown.includes('data-doc-http-equiv="Refresh"'), "the meta refresh inert in the view");
  const config = JSON.parse(/<script type="application\/json" id="doc-chart-frames" data-doc-dev nonce="[^"]+">([^<]*)<\/script>/.exec(shown)[1]);
  assert.deepEqual([config.code.length, config.types], [1, ["bars", "line"]], "the chart frames' config: the chart script, the types it defines");
  assert.ok(shown.indexOf('id="doc-chart-frames"') < shown.indexOf("<meta charset"), "first in the head");
  assert.ok(shown.includes("data-doc-blocked-style"), "the placeholders' style, for the script that runs nowhere");
  assert.ok(!trustView(page("<p>a</p>")).html.includes("doc-chart-frames") && !trustView(page("<p>a</p>")).html.includes("data-doc-blocked-style"), "no config where no chart is drawn, no style where nothing is blocked");
  assert.ok(trustView(page('<p onclick="x()">a</p>')).html.includes('<div class="doc-scripts-note" data-doc-dev role="note" data-doc-handlers="1"'), "a line after the main saying its handlers do not run");
  // What it found, told to the workbench by the page (the state's unrun: 隔离预览 is offered only then, the user's 2026-12-13): a meta on a page with a
  // script that is no chart's, an inline handler, a javascript: link; none on a page with nothing of the kind (a chart's script runs in its frame).
  const unrun = (body) => trustView(page(body)).html.includes('<meta name="gallery-unrun" content="1" data-doc-dev>');
  assert.deepEqual([unrun('<script>document.title = 1;</script>'), unrun('<p onclick="x()">a</p>'), unrun('<a href="javascript:void(0)">a</a>'), unrun('<script src="https://example.com/x.js"></script>')], [true, true, true, true], "a script of the document\'s, a handler, a javascript: link, a script of another address: marked");
  assert.deepEqual([unrun('<p>a</p>'), unrun('<div data-doc-chart="bars"><script type="application/json">[1]</script></div><script>DocCharts.define("bars", () => {});</script>')], [false, false], "a page with no script, and one whose only script is a chart\'s: not marked");
  // An answer: the mark a fresh nonce, the frame's address put in, the policy naming that nonce.
  const one = freshPage(`${nonceKeeper}${shown}`, { sandbox: "http://127.0.0.1:5555", frameSrc: "http://127.0.0.1:5555/f/0123456789abcdef/frame.html" });
  const two = freshPage(shown, { sandbox: "http://127.0.0.1:5555", frameSrc: "x" });
  const nonce = /script-src 'nonce-([^']+)'/.exec(one.policy)[1];
  assert.ok(!one.body.includes(NONCE_MARK) && one.body.includes(` nonce="${nonce}"`) && one.policy !== two.policy, "each answer a nonce of its own, the mark never served");
  assert.ok(one.body.includes('"src":"http://127.0.0.1:5555/f/0123456789abcdef/frame.html"'), "the chart frame's address of the sandbox now");
  assert.ok(/frame-src http:\/\/127\.0\.0\.1:5555;/.test(one.policy) && /img-src 'self' data: blob:;/.test(one.policy) && /connect-src 'self' data:;/.test(one.policy), one.policy);
  // Frames of the web only where the page holds an embed block of a web page (webFramed): an <iframe> of the document's own
  // markup, or one a script would point there, is none.
  const embed = page('<figure class="doc-embed"><iframe class="doc-embed-frame" src="https://example.com/"></iframe></figure>');
  assert.ok(webFramed(embed) && /frame-src http:\/\/127\.0\.0\.1:5555 https:;/.test(freshPage(embed, { sandbox: "http://127.0.0.1:5555", frameSrc: "x" }).policy), "an embed block of a web page: frames of the web");
  assert.ok(!webFramed(page('<iframe src="https://example.com/"></iframe>')) && !webFramed(page('<figure class="doc-embed"><iframe src="/x"></iframe></figure>')), "a frame of the document's own, or an embed of no web page: none");
  assert.ok(!webFramed(page('<figure class="doc-embed"><svg><iframe src="https://example.com/"></iframe></svg></figure>')), "an <iframe> of SVG in an embed block (no frame): none (5a-Q2's re-review)");
  assert.ok(freshPage(shown, {}).body.includes('"src":""') && !/127\.0\.0\.1:5555/.test(freshPage(shown, {}).policy), "no sandbox: no frame of it, its charts not drawn (fail closed)");
  assert.ok(/img-src 'self' data: blob: https:/.test(freshPage(shown, { remoteImages: true }).policy), "pictures of the web where the folder shows them");
  assert.equal(nonced('<script type="module" src="/x.mjs" data-doc-dev></script><script nonce="a">b</script>', 2), `<script type="module" src="/x.mjs" data-doc-dev nonce="${NONCE_MARK}"></script><script nonce="a">b</script>`, "a snippet of Gallery's: the mark last in each tag that has no nonce");
}

// ---------- a custom page, Gallery's own ----------
// trustOwnPage (a custom page whose file really is in the pages folder: docs/render.md "The trusted page"): each of its own
// running scripts with the mark (inline, of another address, a module, one in an <svg>; data and Gallery's own left as they
// are), its own on… attributes' hashes as a browser reads them; freshPage's script-src-attr of them alone; reallyIn by the
// real path.
{
  const own = `<html><head><script nonce="${NONCE_MARK}">gallery()</script><script type="application/json">{}</script></head><body>
<button onclick="go(&quot;a&quot;)">x</button><svg onload="void 0"><script>s()</script></svg>
<script>mine()</script><script src="assets/app.js"></script><script type="module">m()</script><script>  </script></body></html>`;
  const { html, handlers } = trustOwnPage(own);
  const marked = (html.match(/<script\b[^>]*>/g) ?? []).filter((tag) => tag.includes(`nonce="${NONCE_MARK}"`));
  assert.equal(marked.length, 5, `its own four running scripts and Gallery's one carry the mark:
${html}`);
  assert.ok(html.includes('<script type="application/json">{}</script>') && html.includes("<script>  </script>"), "data, and a script with no code, as they are");
  const sha = (value) => createHash("sha256").update(value, "utf8").digest("base64");
  assert.deepEqual(handlers, [sha('go("a")'), sha("void 0")], "its handlers' hashes, entities decoded");
  const policy = freshPage(html, { handlers: [...handlers, handlers[0], "not a hash"] }).policy;
  assert.ok(policy.includes(`script-src-attr 'unsafe-hashes' 'sha256-${handlers[0]}' 'sha256-${handlers[1]}'`) && !policy.includes("not a hash"), `its handlers by their hashes alone, once each: ${policy}`);
  assert.ok(!freshPage(html, {}).policy.includes("script-src-attr"), "no handler: no script-src-attr (none runs)");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "trusted-page-"));
  const pages = path.join(scratch, "pages");
  const away = path.join(scratch, "away");
  fs.mkdirSync(path.join(pages, "a"), { recursive: true });
  fs.mkdirSync(away);
  fs.writeFileSync(path.join(pages, "a", "page.html"), "x");
  fs.writeFileSync(path.join(away, "page.html"), "x");
  fs.symlinkSync(away, path.join(pages, "b"), "junction");
  assert.ok(reallyIn(path.join(pages, "a", "page.html"), [pages]), "a page's file in the pages folder");
  assert.ok(!reallyIn(path.join(pages, "b", "page.html"), [pages]), "a page's file named in it, really elsewhere (a junction out)");
  assert.ok(!reallyIn(path.join(pages, "c", "page.html"), [pages]) && !reallyIn(path.join(away, "page.html"), [pages]) && !reallyIn(pages, [pages]) && !reallyIn(path.join(pages, "a", "page.html"), [path.join(scratch, "none")]), "none there, one elsewhere, the folder itself, a folder not there: no");
  assert.ok(reallyIn(path.join(pages, "a", "page.html"), [path.join(scratch, "none"), pages]), "in any of the folders");
  fs.rmdirSync(path.join(pages, "b"));
  fs.rmSync(scratch, { recursive: true, force: true });
}

// ---------- the kit's tags of the trusted page ----------
{
  const source = page(`<div data-doc-chart="bars"><script type="application/json">[1]</script></div>`) .replace("</body>", `<script src="/kit/runtime.js" data-doc-kit="runtime" defer></script><script src="/vendor/d3.v7.9.0.min.js" data-doc-vendor="d3"></script><script>DocCharts.define("bars", ({ host }) => d3.select(host));</script></body>`);
  const trusted = withKitTags(source, { nonce: "N", href: (asset) => `${publicPathOf(asset)}?v=1` });
  const plain = withKitTags(source, { href: (asset) => `${publicPathOf(asset)}?v=1` });
  assert.ok(trusted.includes('<script src="/kit/chart-frames.js?v=1" data-doc-kit="chart-frames" nonce="N"></script>') && !trusted.includes("/kit/charts.js") && !trusted.includes("d3.v7"), "chart-frames.js in place of charts.js, d3 left out");
  assert.ok(!trusted.includes(" defer>") && trusted.includes('<script src="/kit/runtime.js?v=1" data-doc-kit="runtime" nonce="N"></script>'), "a kit tag the document wrote, however, is Gallery's own in its place");
  assert.ok([...trusted.matchAll(/<script src="[^"]+"[^>]*>/g)].every((match) => match[0].includes('nonce="N"')), "every script tag of the kit's carries the nonce");
  assert.ok(plain.includes("/kit/charts.js?v=1") && plain.includes("d3.v7") && !plain.includes("nonce="), "a page that runs the document's scripts (an export, a build) as ever");
  assert.ok(ASSETS.find((asset) => asset.id === "chart-frame").frame && ASSETS.find((asset) => asset.id === "chart-frames").instead === "charts");
}

// ---------- the chart sandbox ----------
{
  const sandbox = createChartSandbox({ logger: { warn() {}, info() {} } });
  const origin = await sandbox.start();
  sandbox.allow("http://127.0.0.1:4999");
  sandbox.allow("https://example.com");
  const frame = sandbox.frameAddress();
  assert.ok(frame.startsWith(`${origin}/f/`) && frame.endsWith("/frame.html"));
  const asked = (url, headers = {}) => fetch(url, { headers: { "sec-fetch-dest": "iframe", ...headers } });
  const framed = await asked(frame);
  const policy = framed.headers.get("content-security-policy");
  assert.equal(framed.status, 200);
  assert.ok(policy.startsWith("sandbox allow-scripts;") && /connect-src 'none'/.test(policy) && /frame-src 'none'/.test(policy) && /frame-ancestors http:\/\/127\.0\.0\.1:4999$/.test(policy), `the frame page's policy: ${policy}`);
  assert.match(framed.headers.get("cache-control"), /immutable/);
  const [d3, runtime] = await Promise.all(["d3.js", "chart-frame.js"].map((name) => asked(frame.replace("frame.html", name))));
  assert.ok(d3.status === 200 && runtime.status === 200 && runtime.headers.get("cross-origin-resource-policy") === "cross-origin");
  assert.equal((await asked(frame, { "sec-fetch-dest": "document" })).status, 403, "the frame page at the top: refused");
  assert.equal((await fetch(frame, { method: "POST", headers: { "sec-fetch-dest": "iframe" } })).status, 405);
  assert.equal((await asked(frame.replace(/\/f\/[0-9a-f]+\//, "/f/0123456789abcdef/"))).status, 404, "another stamp: nothing");
  assert.equal((await asked(`${origin}/f/x/../../etc`)).status, 404);
  // An isolated preview: the sandbox's outer page (no script, its one frame the document's page, framed by Gallery's alone),
  // and the document's page in it, once (scripts in a sandbox, nothing reaching the network, framed by the outer page in Gallery's).
  const preview = sandbox.preview("<!doctype html><p>预览</p>");
  const outer = await asked(preview);
  const outerPolicy = outer.headers.get("content-security-policy");
  const outerText = await outer.text();
  assert.ok(outer.status === 200 && !/<script/i.test(outerText) && outerText.includes(`<iframe sandbox="allow-scripts" src="${new URL(preview).pathname}doc"`), `the outer page: ${outerText}`);
  assert.ok(outerPolicy.startsWith("default-src 'none';") && outerPolicy.includes(`frame-src ${preview}doc;`) && /frame-ancestors http:\/\/127\.0\.0\.1:4999 https:\/\/example\.com$/.test(outerPolicy) === false && /frame-ancestors http:\/\/127\.0\.0\.1:4999$/.test(outerPolicy), `its policy: its one frame, framed by Gallery's alone: ${outerPolicy}`);
  const shown = await asked(`${preview}doc`);
  const shownPolicy = shown.headers.get("content-security-policy");
  assert.ok(shown.status === 200 && (await shown.text()).includes("预览") && shownPolicy.startsWith("sandbox allow-scripts;") && /connect-src 'none'/.test(shownPolicy) && /frame-src data: blob:;/.test(shownPolicy) && shownPolicy.endsWith(`frame-ancestors ${origin} http://127.0.0.1:4999`), `the document's page: scripts in a sandbox, nothing reaching the network: ${shownPolicy}`);
  assert.equal((await asked(`${preview}doc`)).status, 404, "the document's page once: a reload of it finds none");
  // In the workbench's theme from the first frame (the user's 2026-12-13: a white flash and a white strip where the scrollbar is, in the dark): the outer
  // page says its color scheme and its ground (the system's where none is asked), and the page's own <html> the theme the kit takes as the reader's choice.
  const themed = (await (await asked(sandbox.preview("<!doctype html><p>x</p>", { theme: "dark" }))).text());
  const system = (await (await asked(sandbox.preview("<!doctype html><p>x</p>"))).text());
  assert.ok(themed.includes(":root { color-scheme: dark; }") && themed.includes("background: light-dark(#ffffff, #181818)") && system.includes(":root { color-scheme: light dark; }") && !/<script/i.test(themed), "the outer page in the theme asked, else the system's");
  assert.equal(withTheme("<!doctype html><html lang=\"zh\"><head></head></html>", "dark"), "<!doctype html><html lang=\"zh\" data-doc-theme=\"dark\"><head></head></html>", "the first <html> start tag told the theme");
  assert.equal(withTheme("<html data-doc-theme=\"light\" lang=\"en\"><body><html></body>", "dark"), "<html lang=\"en\" data-doc-theme=\"dark\"><body><html></body>", "its own choice replaced, the first tag alone");
  // The start tag as the parser reads it (the same reading as withLook's): a ">" in a value is no end of it.
  assert.equal(withTheme('<!doctype html><html title="A > B" lang="zh"><head></head></html>', "dark"), '<!doctype html><html title="A > B" lang="zh" data-doc-theme="dark"><head></head></html>', "a > in a value: the tag and its attributes kept");
  assert.equal(withTheme('<!-- <html> --><html data-doc-theme=light lang=zh data-doc-theme="x">', "dark"), '<!-- <html> --><html lang=zh data-doc-theme="dark">', "not an <html> in a comment; its own choice taken off however often written");
  // A preview taken lets go of its page at once; what the previews not yet taken hold is kept to a budget of bytes, the
  // oldest dropped first (the newest always kept, however large).
  {
    const small = createChartSandbox({ logger: { warn() {}, info() {} }, previewBytes: 1000 });
    await small.start();
    small.allow("http://127.0.0.1:4999");
    const a = small.preview(`<p>${"a".repeat(600)}</p>`);
    const b = small.preview(`<p>${"b".repeat(600)}</p>`);
    assert.deepEqual([(await asked(a)).status, (await asked(b)).status], [404, 200], "past the budget: the oldest dropped");
    assert.equal((await asked(`${b}doc`)).status, 200);
    const c = small.preview(`<p>${"c".repeat(600)}</p>`);
    assert.deepEqual([(await asked(b)).status, (await asked(c)).status, (await asked(`${b}doc`)).status], [200, 200, 404], "a page taken holds no bytes: another fits beside it, its own served once");
    const big = small.preview(`<p>${"d".repeat(5000)}</p>`);
    assert.deepEqual([(await asked(c)).status, (await asked(big)).status, (await asked(`${big}doc`)).status], [404, 200, 200], "one larger than the budget: kept alone");
    await small.close();
  }
  assert.equal((await asked(`${origin}/p/AAAAAAAAAAAAAAAAAAAAAAAA/`)).status, 404, "an id it does not hold");
  await sandbox.close();
  await assert.rejects(sandbox.start(), /closed/, "closed for good: a request still coming starts no listener again");
}

// ---------- the keys of 隔离预览 ----------
{
  const keys = isolatedKeys();
  const key = keys.issue("demo");
  assert.ok(/^[A-Za-z0-9_-]{24}$/.test(key) && !keys.take("other", keys.issue("demo")) && keys.take("demo", key) && !keys.take("demo", key), "a key opens its own document's preview, once");
  assert.ok(!keys.take("demo", "") && !keys.take("demo", null), "no key: none");
  let made = 0;
  while (keys.room() && made < 100) made += 1;
  assert.equal(made, 30, "thirty previews a minute at most");
}

// ---------- the page's end, and where Gallery's tags go ----------
{
  const doc = (body, after = "") => `<!doctype html><html><head><title>t</title></head><body><main class="doc-page"><p>a</p>${body}</main>${after}</body></html>\n`;
  // A start tag, a comment, a script left open at the end: settled, so that what Gallery puts after is read as its own.
  for (const [name, html] of [["a start tag", doc("", '<script src="data:x" x=')], ["at the head", '<!doctype html><html><head><script src="data:x" \n</head><body><p>h</p></body></html>\n'], ["a comment", doc("", "<!-- open")], ["a script", doc("", "<script>var a = 1;")], ["an escaped script", doc("", "<script><!--<script>var a;")], ["a style", doc("", "<style>p{}")], ["a plaintext", doc("", "<plaintext>x")], ["a quoted attribute", doc("", '<img src="abc')]]) {
    const settled = settleDocument(html);
    assert.ok(tagsStartAt(settled, [settled.length])[0], `${name} left open at the end: settled`);
    const placed = placeAll(settled, [{ where: "body-end", text: `<script nonce="${NONCE_MARK}">ours()</script>` }]);
    const scripts = [];
    const visit = (node) => { if (node.tagName === "script") scripts.push(node); (node.childNodes ?? []).forEach(visit); };
    visit(parseReport(placed));
    const ours = scripts.filter((node) => node.childNodes.some((child) => child.value === "ours()"));
    assert.ok(ours.length === 1 && ours[0].attrs.find(({ name: attribute }) => attribute === "nonce")?.value === NONCE_MARK && scripts.every((node) => node === ours[0] || !node.attrs.some(({ name: attribute }) => attribute === "nonce")), `${name}: Gallery's script its own, the nonce on no script of the document's`);
  }
  const fine = doc("");
  assert.equal(settleDocument(fine), fine, "a page that ends well: as it is");

  // An end where a tag of Gallery's would not work (select-end, 2026-12-13): an open <select> (where parse5 drops a <meta>, a <div>,
  // a <style> and every end tag), a <template> (inert content), an <svg> (a <script> there the SVG's): closed at the end, the
  // innermost first, so that Gallery's script and its note are its own elements of the page, by the nonce, and no script of the
  // document's has it. Each ending inside the paragraph (the rest of the page after it, swallowed by the parser) and at the end.
  // By parse5's reading and by Chrome's (chromeReading: since its customizable <select>, what a select holds read as the body
  // reads it, a <style>, an <xmp>, a <title> there raw text: select-end's review).
  const ours = (page) => [page, chromeReading(page) ?? page].map((html) => {
    const scripts = [];
    const notes = [];
    const visit = (node, inert) => {
      if (node.tagName === "script") scripts.push({ node, inert });
      if (node.tagName === "div" && (node.attrs ?? []).some(({ name, value }) => name === "class" && value === "gallery-note")) notes.push({ node, inert });
      (node.childNodes ?? []).forEach((child) => visit(child, inert));
      if (node.content) visit(node.content, true);
    };
    visit(parseReport(html), false);
    const mine = scripts.filter(({ node }) => node.childNodes.some((child) => child.value === "ours()"));
    const html5 = "http://www.w3.org/1999/xhtml";
    return {
      works: mine.length === 1 && !mine[0].inert && mine[0].node.namespaceURI === html5 && mine[0].node.attrs.find(({ name }) => name === "nonce")?.value === NONCE_MARK
        && notes.length === 1 && !notes[0].inert && notes[0].node.namespaceURI === html5,
      theirs: scripts.filter(({ node }) => node !== mine[0]?.node).every(({ node }) => !node.attrs.some(({ name }) => name === "nonce")),
    };
  }).reduce((a, b) => ({ works: a.works && b.works, theirs: a.theirs && b.theirs }));
  const at = (ending, inside) => inside
    ? `<!doctype html><html><head><title>t</title></head><body><main class="doc-page"><p>选：${ending}</p><p>后面的段</p></main></body></html>\n`
    : `<!doctype html><html><head><title>t</title></head><body><main class="doc-page"><p>选：${ending}`;
  // [ending, what closes it inside the paragraph, at the end] (a </template> closes all a template holds: one is enough)
  const ENDINGS = [
    ["<select><option>甲<option>乙", "</select>"], ["<select><optgroup label=g><option>x", "</select>"], ["<table><tr><td><select><option>x", "</select>"],
    ["<template><p>x", "</template>"], ["<template><select><option>x", "</template>"], ["<select><template><p>x", "</template></select>"],
    ["<svg><foreignObject><select><option>x", "</select>"], ["<table><template><tr>", "</template>"], ["<object><select><option>x", "</select>"],
    ["<math><mtext><select><option>x", "</select>"], ["<select><svg><style>x", "</select>", "</svg></select>"], ["<select><datalist><option>x", "</select>"],
    // what Chrome reads as raw text in a select (parse5 drops the tag there): closed first, then the select (parse5's), each read
    // by the other reading as an end tag of nothing open; a template's the same
    ["<select><xmp>x", "</xmp></select>"], ["<select><style>a{}", "</style></select>"], ["<select><option>甲<noscript>x", "</noscript></select>"],
    ["<select><title>x", "</title></select>"], ["<select><iframe>x", "</iframe></select>"], ["<select><noembed>x", "</noembed></select>"],
    ["<select><noframes>x", "</noframes></select>"], ["<select><optgroup><option><noscript>x", "</noscript></select>"], ["<template><select><xmp>x", "</xmp></template>"],
    ["<select><style><template>x", "</style></template></select>"], ["<select><table><style>x", "</style></select>"], ["<select><div><xmp>x", "</xmp></select>"],
    ["<table><tr><td><select><style>a{}", "</style></select>"],
    // foreign content: a </p> after it inside the paragraph ends it (as a browser reads it too); at the end, closed
    ["<svg><g>", "", "</svg>"], ["<math><mrow><mn>1</mn>", "", "</math>"], ["<svg><svg><g>", "", "</svg></svg>"], ["<template><svg><g>", "</template>"],
    // where it worked before: as it was (raw text closed as before; a <math>'s <mi> and a foreignObject reading HTML)
    ["<math><mi>x", ""], ["<svg><foreignObject><div>x", ""], ["<object><param name=a value=b>x", ""], ["<datalist><option>x", ""], ["<table><tr><td>x", ""],
    ["<noscript><p>x", "</noscript>"], ["<noembed>x", "</noembed>"], ["<noframes>x", "</noframes>"], ["<iframe>x", "</iframe>"], ["<xmp>x", "</xmp>"], ["<textarea>x", "</textarea>"],
  ];
  for (const [ending, inParagraph, atEnd = inParagraph] of ENDINGS) {
    for (const inside of [true, false]) {
      const html = at(ending, inside);
      const name = `${inside ? "in a paragraph" : "at the end"}: ${ending}`;
      const settled = settleDocument(html);
      // only Gallery's view changed: the page's own text, every byte, then what closes it
      assert.equal(settled, html + (inside ? inParagraph : atEnd), `${name}: settled`);
      assert.ok(tagsStartAt(settled, [settled.length])[0], `${name}: its end takes a tag of Gallery's that works`);
      const placed = placeAll(settled, [{ where: "body-end", text: `<div class="gallery-note" data-doc-dev></div><script nonce="${NONCE_MARK}">ours()</script>` }]);
      const { works, theirs } = ours(placed);
      assert.ok(works && theirs, `${name}: Gallery's note and script its own elements of the page (no template, no SVG), the nonce on no script of the document's`);
    }
  }
  // A <plaintext> in a select (Chrome's reading): taken out where it starts, as one parse5 reads; then the select closed.
  for (const inside of [true, false]) {
    const html = at("<select><plaintext>x", inside);
    const settled = settleDocument(html);
    assert.equal(settled, `${html.slice(0, html.indexOf("<plaintext>"))}</select>`, `<select><plaintext> ${inside ? "in a paragraph" : "at the end"}`);
    const { works, theirs } = ours(placeAll(settled, [{ where: "body-end", text: `<div class="gallery-note" data-doc-dev></div><script nonce="${NONCE_MARK}">ours()</script>` }]));
    assert.ok(works && theirs, "<select><plaintext>: Gallery's note and script its own elements in both readings");
  }
  // What the end of the branch before the review settled to ("</select>" alone): Chrome's reading takes no tag there.
  const xmpEnd = `${at("<select><xmp>x", false)}</select>`;
  assert.ok(!tagsStartAt(xmpEnd, [xmpEnd.length])[0], "an <xmp> in a select: no place for Chrome's reading");
  // Where Chrome's reading holds the paragraphs after a select parse5 closed (at an <input>, a <keygen>, a <select>, its </select>)
  // as raw text: no editing page (selectsReadAlike: the editor's map would name blocks Chrome's page has not); the page's own
  // </body> no place for Gallery's tags (placeAll refuses it, reason "place"); the kit's scripts go to the page's end, settled,
  // where both readings take them as elements (every one written, none text). A select read to the end, or one whose words
  // alone differ, reads alike.
  const elementsWith = (html, nonce) => {
    let count = 0;
    const visit = (node) => {
      if ((node.attrs ?? []).some(({ name, value }) => name === "nonce" && value === nonce) && node.namespaceURI === "http://www.w3.org/1999/xhtml") count++;
      (node.childNodes ?? []).forEach(visit);
    };
    visit(parseReport(html));
    return count;
  };
  for (const ending of ["<select><title><input>x", "<select><noscript><select>x", "<select><title><keygen>x", "<select><plaintext><input>x", "<select><xmp></select>z"]) {
    const html = at(ending, true);
    assert.equal(selectsReadAlike(html), false, `${ending}: Chrome reads the paragraphs after it apart`);
    const settled = settleDocument(html);
    assert.ok(tagsStartAt(settled, [settled.length])[0], `${ending}: its end settled for both readings`);
    if (/<\/body>/.test(settled)) assert.throws(() => placeAll(settled, [{ where: "body-end", text: "<script>ours()</script>" }]), (error) => error.reason === "place", `${ending}: its </body> refused`);
    const kitted = withKitTags(settled, { nonce: NONCE_MARK });
    const written = kitted.split(`nonce="${NONCE_MARK}"`).length - 1;
    assert.ok(written > 0 && kitted.indexOf(`nonce="${NONCE_MARK}"`) > settled.length - 2, `${ending}: the kit's scripts at the page's end`);
    for (const reading of [kitted, chromeReading(kitted)]) assert.equal(elementsWith(reading, NONCE_MARK), written, `${ending}: the kit's scripts elements in both readings`);
  }
  for (const ending of ["<select><option>甲<option>乙", "<select><xmp>x", "<select><style>a{}", "<select><plaintext>x", "<select><option>a</option></select>", "<select><textarea>x</textarea>", "<b>x</b>"]) {
    assert.equal(selectsReadAlike(at(ending, true)), true, `${ending}: reads alike`);
  }
  // A page whose end takes no tag of Gallery's even settled: a <frameset>'s (no body: every tag after it dropped), or more left open
  // than settling closes. Its head takes them as ever; its end refused, `reason` "place" (the editing page then read only).
  for (const [name, html] of [
    ["a frameset", '<!doctype html><html><head><title>t</title></head>\n<frameset cols="50%,50%"><frame src="a.html"><frame src="b.html"></frameset>\n</html>\n'],
    ["a frameset left open", '<!doctype html><html><head><title>t</title></head>\n<frameset cols="50%,50%"><frame src="a.html">'],
    ["twenty templates", `<!doctype html><html><head><title>t</title></head><body><main class="doc-page"><p>x</p>${"<template>".repeat(20)}y`],
  ]) {
    const settled = settleDocument(html);
    assert.ok(settled.startsWith(html) && !tagsStartAt(settled, [settled.length])[0], `${name}: no end that takes a tag`);
    assert.ok(placeAll(settled, [{ where: "head-end", text: "<script>head()</script>" }]).includes("<script>head()</script>\n</head>"), `${name}: its head takes Gallery's tags`);
    assert.throws(() => placeAll(settled, [{ where: "body-end", text: "<script>ours()</script>" }]), (error) => error.reason === "place", `${name}: its end refused, reason "place"`);
  }
  // A place in a template's content is none (inert): a <main> a template holds is no place after it, the body's end is.
  const inert = '<!doctype html><html><head><title>t</title></head><body><template><main class="doc-page"><p>x</p></main></template><p>y</p></body></html>';
  const noted = placeAll(inert, [{ where: "main-after", text: "<div>note</div>" }]);
  assert.ok(noted.indexOf("note") > noted.indexOf("</template>") && noted.indexOf("note") < noted.indexOf("</body>"), noted);
  // The tree's places, never a pattern of the text: a <style> holding "</head>" is no end of the head.
  const styled = '<!doctype html><html><head><style>/* </head> */</style></head><body><main><p>k</p></main></body></html>';
  const put = placeAll(styled, [{ where: "head-start", text: "<script>first()</script>" }, { where: "head-end", text: "<script>last()</script>" }, { where: "main-after", text: "<div>note</div>" }]);
  assert.ok(put.indexOf("/* </head> */</style>") < put.indexOf("last()") && put.indexOf("last()") < put.indexOf("</head><body>") && put.indexOf("first()") < put.indexOf("<style>") && put.indexOf("</main>") < put.indexOf("note"), put);
}

// ---------- a page's trees read once, its editor's map held apart (md-s11) ----------
{
  // Within sharingTrees the tree of the text read last handed again; another text, or none, read anew; nothing kept after.
  const a = "<!doctype html><p>a</p>", b = "<!doctype html><p>b</p>";
  const outside = parseReport(a);
  assert.notEqual(parseReport(a), outside, "outside: each reading its own tree");
  sharingTrees(() => {
    const first = parseReport(a);
    assert.equal(parseReport(a), first, "the same text: its tree handed again");
    assert.notEqual(parseReport(b), first, "another text: its own");
    assert.notEqual(parseReport(a), first, "the text before that: read anew (one tree kept, the last)");
    assert.equal(sharingTrees(() => parseReport(a)), parseReport(a), "nested: the outer one's");
  });
  assert.throws(() => sharingTrees(() => { parseReport(a); throw new Error("made none"); }), /made none/);
  assert.notEqual(parseReport(a), parseReport(a), "after it (thrown or not): none kept");
  // A reader that changed a tree it was handed: the next that asks is told (the tests' fingerprint, `check`).
  const print = (tree) => {
    const out = [];
    const visit = (node) => {
      out.push(node.nodeName, JSON.stringify(node.attrs ?? null), node.value ?? node.data ?? "", node.sourceCodeLocation?.startOffset ?? "", node.sourceCodeLocation?.endOffset ?? "");
      (node.childNodes ?? []).forEach(visit);
      if (node.content) visit(node.content);
    };
    visit(tree);
    return out.join("\u0001");
  };
  assert.throws(() => sharingTrees(() => { parseReport(a).childNodes.pop(); parseReport(a); }, { check: print }), /changed by one of its readers/);

  // The page as the folder runtime makes it (folder-runtime.mjs editorPage: pageHtml, Gallery's checks and the editor's snippet at
  // the body's end, projectHtml), its map held apart or not: the same bytes, and no step changing a tree another is handed.
  const here = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-shared-trees-"));
  fs.mkdirSync(path.join(here, "x"));
  const where = placed("x", here);
  const kit = (asset) => `${publicPathOf(asset)}?v=0123456789abcdef`;
  const map = { slug: "x", token: "t", blocks: [{ src: "/__gallery/edit/src/x.mjs", page: "/generated/abc.html", home: "/pages/home", block: "/__gallery/components/gallery/card", quoted: `it's '/__gallery/x' and \`/generated/y.html\``, words: "a & b </script> <!--  " }] };
  const snippet = `<script type="application/json" id="doc-edit-map" data-doc-dev>${scriptJson(map)}</script>
  <script data-doc-dev>document.currentScript.remove(); import(${scriptJson("/__gallery/edit/v/0123456789abcdef/src/editor/page/editor.mjs")});</script>`;
  const instrument = (html) => ({ html, snippet, head: "<style data-doc-dev>.x{}</style>\n  <script data-doc-dev>head()</script>", scripts: { snippet: 2, head: 1 } });
  const made = (text, base, apart) => sharingTrees(() => {
    const page = pageHtml(text, { ...where, kit, instrument, live: (shown) => `<script data-doc-dev>live(${scriptJson(servedStamps(shown, "x"))})</script>`, apart });
    const shown = placeAll(page.html, [{ where: "body-end", text: nonced('<div data-doc-dev><script data-doc-dev>checks()</script></div>', 1) }, { where: "body-end", text: page.snippet }]);
    return putMapBack(projectHtml(shown, base), page.apart, base);
  }, { check: print });
  const fixtures = path.join(projectRoot, "tests", "fixtures", "gallery-html");
  const pages = [
    ...fs.readdirSync(fixtures).filter((name) => name.endsWith(".html")).map((name) => [name, fs.readFileSync(path.join(fixtures, name), "utf8")]),
    ["pictures, a BOM", `﻿${page('<p><img src="assets/a.png"><image src="assets/b.png"></p><figure class="doc-image"><img src="assets/c.png"></figure>')}`],
    ["a web embed", page('<figure class="doc-embed"><IFRAME class="doc-embed-frame" src="https://example.com/"></IFRAME></figure><svg><iframe src="https://example.org/"></iframe></svg>')],
    ["a chart, a template", page('<div data-doc-chart="bars"><script type="application/json">[1]</script></div><script>DocCharts.define("bars", () => {});</script><template><p>t<script>x()</script></template>')],
    ...["<svg>", "<math>", "<template>", "<table><tr><td>x", "<select><option>x", "<svg><foreignObject><div>x", "<noscript>", "<textarea>x", "<plaintext>x"].map((end) => [`ending in ${end}`, `<!doctype html><html><head><meta charset="utf-8"></head><body><main data-doc-id="x"><p>a</p></main>${end}`]),
  ];
  for (const [name, text] of pages) {
    for (const base of ["/~fp-test", null]) {
      let whole;
      try {
        whole = made(text, base, false);
      } catch (error) {
        assert.throws(() => made(text, base, true), { message: error.message }, `${name}: refused alike, its map held apart or not`);
        continue;
      }
      assert.equal(made(text, base, true), whole, `${name} (${base ?? "no base"}): the same page, its map held apart or not`);
    }
  }
  const scoped = made(page("<p>a</p>"), "/~fp-test", true);
  assert.ok(scoped.includes('"/~fp-test/generated/abc.html"') && scoped.includes("'/~fp-test/__gallery/x'") && scoped.includes("`/~fp-test/generated/y.html`") && !scoped.includes('"/generated/abc.html"'), "the map's addresses scoped as projectHtml scopes a script of Gallery's");
  // A snippet of another shape read whole as before; a mark not there once refused.
  for (const other of ["<script>a()</script>", `${snippet.replace("{", "{\r")}`, '<script type="application/json" id="doc-edit-map" data-doc-dev></script>', '<script type="application/json" id="doc-edit-map" data-doc-dev>{"a":"<"}</script>']) {
    assert.equal(holdMapApart(other), null, `not held apart: ${other.slice(0, 60)}`);
  }
  const held = holdMapApart(snippet);
  assert.ok(held && !held.snippet.includes('"slug"') && held.snippet.includes(held.mark), "the map out, its mark in its place");
  assert.throws(() => putMapBack("<p>no mark</p>", held, null), /once/);
  assert.throws(() => putMapBack(`${held.mark}${held.mark}`, held, null), /once/);
  fs.rmSync(here, { recursive: true, force: true });
}

// ---------- a snippet's scripts counted, the view's renames, the stamps read off the tree ----------
{
  assert.throws(() => nonced('<script>a()</script><script>b()</script>', 1), /refused/, "a snippet holding another number of scripts than its call says: refused");
  assert.throws(() => nonced('<script>var s = "</script><script>evil()</script>";</script>', 1), /refused/, "one whose text ends its script and starts another: refused");
  assert.throws(() => nonced("<script>a()</script>"), /caller/, "no number: refused");
  const forged = page(`<script type="application/json" id="doc-edit-map">{"token":"x"}</script><p id="doc-chart-frames">x</p><script type="application/json" data-doc-snapshot>{}</script><script type="application/json" data-ge-page>{}</script>
<link rel="prefetch" href="https://example.com/a"><link rel="dns-prefetch preconnect" href="https://example.com/"><link rel="icon" href="https://example.com/i.png"><link rel="stylesheet" href="/x.css">`);
  const view = trustView(forged).html;
  assert.ok(!/\sid="doc-edit-map"/.test(view) && view.includes('data-doc-was-id="doc-edit-map"') && !/\sid="doc-chart-frames"/.test(view) && !/\sdata-doc-snapshot[\s>]/.test(view) && !/\sdata-ge-page[\s>]/.test(view), `a document's element of Gallery's id or mark: renamed in the view: ${view}`);
  assert.ok(!/<link rel="(?:prefetch|dns-prefetch preconnect|icon)"/.test(view) && view.includes('<link data-doc-was-rel="prefetch"') && view.includes('<link rel="stylesheet" href="/x.css">'), "a prefetch, a preconnect, an icon: their rel renamed; a stylesheet as it is (its policy governs it)");
  const stamped = '<p>参考：/__gallery/edit/asset/demo?src=%3C%2Fscript%3E&v=0123456789ab</p><img src="/__gallery/edit/asset/demo?src=shot.png&amp;v=abcdefabcdef">';
  assert.deepEqual(servedStamps(stamped, "demo"), { "shot.png": "abcdefabcdef" }, "the stamps a page names its files by, read off its attributes: never its words");
  assert.equal(scriptJson({ a: "</script>\u2028" }), '{"a":"\\u003c/script>\\u2028"}', "JSON in a script: no <, no U+2028");
}

// ---------- what no tree may miss (N2): http-equiv and an asking rel renamed by the text ----------
{
  const odd = page(`<p>文中写 http-equiv=refresh 和 rel=prefetch 两个词。</p><select><svg><style><meta HTTP-EQUIV="refresh" content="1;url=https://example.com/r"><link rel="prefetch" href="https://example.com/p"></style></svg></select>
<a rel="prefetch" href="#a">链接</a><div http-equiv="x">d</div><math><mi><![CDATA[><meta http-equiv=refresh content="0;url=https://example.com/c">]]></mi></math>`);
  const view = trustView(odd).html;
  assert.ok(view.includes("<p>文中写 http-equiv=refresh 和 rel=prefetch 两个词。</p>"), "a document's words as they are");
  assert.ok(view.includes('<meta data-doc-http-equiv="refresh" content="1;url=https://example.com/r"><link data-doc-was-rel="prefetch"'), `inside <select><svg><style> (parse5 reads text, Chrome SVG markup): renamed all the same: ${view}`);
  assert.ok(view.includes('<meta data-doc-http-equiv=refresh content="0;url=https://example.com/c">') && view.includes('<div data-doc-http-equiv="x">'), "in foreign content's CDATA, and on any element: renamed");
  assert.ok(view.includes('<a rel="prefetch" href="#a">'), "a rel on an element the tree reads as no <link>: as it is");
  // A rel's value read as a browser reads it, its character references decoded (the third review's L1); Gallery's own tab
  // icon, carrying the nonce mark, never renamed (L2), a document's of the same attributes renamed.
  const entities = trustView(page(`<link rel="pre&#102;etch" href="https://example.com/e1"><link rel="&#105;con" href="https://example.com/e2"><link rel=pre&#x66;etch href=https://example.com/e3><link rel="pr&#101;load" as="image" href="https://example.com/e4"><select><svg><style><link rel="pre&#x66;etch" href="https://example.com/e5"></style></svg></select>
<link rel="icon" href="/__gallery/edit/icon?value=x&amp;tab=1" data-doc-tab-icon nonce="${NONCE_MARK}"><link rel="icon" href="https://example.com/forged" data-doc-tab-icon>`)).html;
  assert.ok(["pre&#102;etch", "&#105;con", "pr&#101;load"].every((value) => entities.includes(`<link data-doc-was-rel="${value}"`)) && entities.includes("<link data-doc-was-rel=pre&#x66;etch") && entities.includes('<link data-doc-was-rel="pre&#x66;etch" href="https://example.com/e5">'), `a rel's value written with character references: renamed all the same: ${entities}`);
  assert.ok(entities.includes(`<link rel="icon" href="/__gallery/edit/icon?value=x&amp;tab=1" data-doc-tab-icon nonce="${NONCE_MARK}">`) && entities.includes('<link data-doc-was-rel="icon" href="https://example.com/forged" data-doc-tab-icon>'), "Gallery's own tab icon kept (its nonce mark), a document's of the same attributes renamed");
}

// ---------- a frame the document writes and a shadow tree it declares (5a-Q2): their links never reach the window ----------
{
  // <iframe srcdoc>: sandboxed first in its start tag (a sandbox of the document's after it is none to the browser), its words as
  // written, narrowed to the document's own sandbox where it wrote one (never loosened); a srcdoc the tree reads on no <iframe> (a
  // parser that differs from parse5's may read one there) renamed; a document's words and Gallery's own (the nonce mark) as they are.
  const SANDBOX = 'sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"';
  const framed = trustView(page(`<p>文中写 srcdoc 和 shadowrootmode 两个词。</p><IFRAME srcdoc="&lt;a href=about:blank target=_top&gt;x&lt;/a&gt;" sandbox="allow-top-navigation allow-scripts"></IFRAME><iframe srcdoc='<base target="_top"><a href="about:blank">y</a>'></iframe><iframe src="https://example.com/e"></iframe><div srcdoc="z"></div><select><svg><style><iframe srcdoc="w"></iframe></style></svg></select><iframe srcdoc="g" nonce="${NONCE_MARK}"></iframe>`)).html;
  assert.ok(framed.includes("<p>文中写 srcdoc 和 shadowrootmode 两个词。</p>"), "a document's words as they are");
  assert.ok(framed.includes(`<IFRAME sandbox="" srcdoc="&lt;a href=about:blank target=_top&gt;x&lt;/a&gt;" sandbox="allow-top-navigation allow-scripts">`), `a srcdoc frame sandboxed first, ours narrowed to its own (none of ours in it: nothing allowed), its own after it (none to the browser): ${framed}`);
  assert.ok(framed.includes(`<iframe ${SANDBOX} srcdoc='<base target="_top"><a href="about:blank">y</a>'></iframe>`), "one in single quotes, setting <base target> of its own");
  assert.ok(framed.includes(`<iframe sandbox="${WEB_SANDBOX}" src="https://example.com/e"></iframe>`), "a web page's frame: an embed block's sandbox");
  assert.ok(framed.includes('<div data-doc-was-srcdoc="z">') && framed.includes('<iframe sandbox="" data-doc-was-srcdoc="w">'), `a srcdoc the tree reads on no <iframe> (on a <div>; inside <select><svg><style>, which Chrome reads as markup): renamed, the <iframe there the strictest sandbox: ${framed}`);
  // Every other frame the document writes (5a-Q2's review: an old embed block's allow-top-navigation-by-user-activation, an author's
  // sandbox or none): a web page's WEB_SANDBOX (narrowed to the author's), an HTML file's or any other address's FILE_SANDBOX, a
  // PDF's none (a sandboxed frame shows none); an <iframe the tree reads as no tag (in <select>, which Chrome reads as a frame now)
  // the strictest; one in a document's words, a textarea's or a script's text, or another tag's attribute as it is.
  const OLD_WEB = "allow-scripts allow-popups allow-top-navigation-by-user-activation allow-forms allow-same-origin allow-storage-access-by-user-activation allow-popups-to-escape-sandbox";
  assert.ok(!/allow-top-navigation/.test(WEB_SANDBOX), `a web page's sandbox lets it navigate no window but its own: ${WEB_SANDBOX}`);
  const frames = trustView(page(`<figure class="doc-embed"><iframe class="doc-embed-frame" src="https://example.com/old" sandbox="${OLD_WEB}" loading="lazy"></iframe></figure><iframe src="HTTPS://example.com/a" sandbox="ALLOW-SCRIPTS allow-top-navigation"></iframe><iframe src="assets/x.html"></iframe><iframe src="assets/y.html" sandbox="allow-scripts"></iframe><iframe src="assets/a.pdf"></iframe><iframe src="assets/b.PDF?page=2#x"></iframe><iframe src="/"></iframe><iframe></iframe><select><iframe src="https://example.com/s"></iframe></select><p>写着 &lt;iframe src=x&gt; 的字</p><textarea><iframe src="t"></textarea><div title="<iframe src=d>">d</div>`, `<script type="application/json"><iframe src="j"></script>`)).html;
  assert.ok(frames.includes(`<iframe sandbox="${WEB_SANDBOX}" class="doc-embed-frame" src="https://example.com/old" sandbox="${OLD_WEB}"`), `an old embed block's web page: today's sandbox first, no navigation of the window: ${frames}`);
  assert.ok(frames.includes('<iframe sandbox="allow-scripts" src="HTTPS://example.com/a" sandbox="ALLOW-SCRIPTS allow-top-navigation">'), "an author's own sandbox: ours narrowed to it, never loosened (allow-top-navigation none of ours)");
  assert.ok(frames.includes(`<iframe sandbox="${FILE_SANDBOX}" src="assets/x.html">`) && frames.includes('<iframe sandbox="allow-scripts" src="assets/y.html" sandbox="allow-scripts">'), "an HTML file's frame: FILE_SANDBOX, narrowed to its own");
  assert.ok(frames.includes('<iframe src="assets/a.pdf">') && frames.includes('<iframe src="assets/b.PDF?page=2#x">'), "a PDF's frame: none (the browser shows no PDF in a sandboxed one)");
  assert.ok(frames.includes(`<iframe sandbox="${FILE_SANDBOX}" src="/">`) && frames.includes(`<iframe sandbox="${FILE_SANDBOX}"></iframe>`), "a page of Gallery's own origin, a frame of no address: FILE_SANDBOX (no origin of their own)");
  assert.ok(frames.includes('<select><iframe sandbox="" src="https://example.com/s">'), `an <iframe the tree reads as no tag: the strictest sandbox: ${frames}`);
  // A <frameset> document's <frame>s (5a-Q2's re-review): Chrome reads no sandbox on a <frame>, so each loads nothing in the view (its
  // src renamed, however written); one of no address as it is.
  const frameset = trustView(`<!doctype html><html><head><meta charset="utf-8"></head><frameset rows="50%,50%"><frame SRC="assets/x.html" name="a"><frame src="https://example.com/"><frame></frameset></html>`).html;
  assert.ok(frameset.includes('<frameset rows="50%,50%"><frame data-doc-was-src="assets/x.html" name="a"><frame data-doc-was-src="https://example.com/"><frame></frameset>'), `a <frame> loads nothing in the view: ${frameset}`);
  assert.ok(frames.includes("<p>写着 &lt;iframe src=x&gt; 的字</p>") && frames.includes('<textarea><iframe src="t"></textarea>') && frames.includes('<div title="<iframe src=d>">') && frames.includes('<script type="application/json"><iframe src="j"></script>'), "words, a textarea's and a script's text, another tag's attribute: as they are");
  assert.ok(framed.includes(`<iframe srcdoc="g" nonce="${NONCE_MARK}">`), "Gallery's own frame (its nonce mark): as it is");
  // <template shadowrootmode="closed">: opened in the view, however its mode is written (the tree's reading, the first written); a
  // shadowrootmode the tree reads on no <template>, and the shadowroot of before, renamed.
  const shadowed = trustView(page(`<div><template shadowrootmode='closed'><a href="about:blank" target="_top">x</a></template></div><div><template SHADOWROOTMODE=&#99;losed shadowrootmode=open><a>y</a></template></div><div><template shadowrootmode="open"><a>z</a></template></div><div><template shadowroot="closed"><a>v</a></template></div><svg><template shadowrootmode="closed"><a>u</a></template></svg><select><svg><style><template shadowrootmode="closed"></template></style></svg></select>`)).html;
  assert.ok(shadowed.includes('<template shadowrootmode="open"><a href="about:blank" target="_top">x</a></template>'), `a closed one opened: ${shadowed}`);
  assert.ok(shadowed.includes('<template shadowrootmode="open" shadowrootmode=open><a>y</a>'), "its mode written with a character reference, in capitals: the tree's reading opened");
  assert.ok(shadowed.includes('<template shadowrootmode="open"><a>z</a>'), "an open one as it is");
  assert.ok(shadowed.includes('<template data-doc-was-shadowroot="closed">') && shadowed.includes('<svg><template data-doc-was-shadowrootmode="closed">'), `the shadowroot of before, and a shadowrootmode the tree reads on an SVG element: renamed: ${shadowed}`);
  assert.ok(shadowed.includes('<select><svg><style><template shadowrootmode="open">'), "inside <select><svg><style> (an HTML template to parse5): opened, whatever the browser reads there");
  // One of another value (empty, a word the browser does not know, a blank around "closed"): the browser makes no tree of it and
  // draws the host's own content, left as it is (5a-Q2's review: made open, a tree drawn over the host hid that content).
  const unknown = trustView(page(`<div><template shadowrootmode="bogus"><b>T</b></template><p>可见一</p></div><div><template shadowrootmode=""><b>T</b></template><p>可见二</p></div><div><template shadowrootmode=" closed"><b>T</b></template><p>可见三</p></div><div><template ShadowRootMode="CLOSED"><b>T</b></template><p>可见四</p></div>`)).html;
  assert.ok(unknown.includes('<template shadowrootmode="bogus"><b>T</b></template><p>可见一</p>') && unknown.includes('<template shadowrootmode=""><b>T</b></template><p>可见二</p>') && unknown.includes('<template shadowrootmode=" closed"><b>T</b></template><p>可见三</p>'), `a mode the browser makes no tree of: as it is: ${unknown}`);
  assert.ok(unknown.includes('<template shadowrootmode="open"><b>T</b></template><p>可见四</p>'), "CLOSED in capitals: opened");
}

// ---------- the browser that runs a document's scripts: offline ----------
{
  for (const flag of ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--host-resolver-rules=MAP * ~NOTFOUND", "--proxy-server=http://127.0.0.1:9", "--proxy-bypass-list=<-loopback>"]) assert.ok(OFFLINE_ARGUMENTS.includes(flag), `the offline browser's ${flag}`);
  assert.deepEqual([...OFFLINE_DROPPED], ["--disable-popup-blocking"], "popups blocked (puppeteer's default unblocks them)");
  let given = null;
  await startBrowser({ executablePath: "x", args: ["--a"], offline: true, attempts: 1, start: async (options) => { given = options; return { browser: { on() {} }, stop: async () => {} }; } }).then(({ close }) => close());
  assert.ok(given.args.includes("--a") && given.args.includes("--proxy-server=http://127.0.0.1:9") && given.dropped.includes("--disable-popup-blocking"), "startBrowser with offline: the offline arguments, popups not unblocked");
}

// ---------- a custom page's file, read through one handle ----------
{
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "trusted-own-"));
  const pages = path.join(scratch, "pages");
  fs.mkdirSync(path.join(pages, "a"), { recursive: true });
  fs.writeFileSync(path.join(pages, "a", "page.html"), "<p>own</p>");
  fs.mkdirSync(path.join(scratch, "away"));
  fs.writeFileSync(path.join(scratch, "away", "page.html"), "<p>away</p>");
  fs.symlinkSync(path.join(scratch, "away"), path.join(pages, "b"), "junction");
  assert.deepEqual(readOwnPage(path.join(pages, "a", "page.html"), [pages]), { text: "<p>own</p>", trusted: true }, "a page's file in the pages folder: read, trusted");
  assert.deepEqual(readOwnPage(path.join(pages, "b", "page.html"), [pages]), { text: "<p>away</p>", trusted: false }, "one named there through a junction out: read, not trusted");
  assert.equal(readOwnPage(path.join(pages, "c", "page.html"), [pages]), null, "none there: null");
  assert.deepEqual(readOwnPage(path.join(pages, "a", "page.html"), [path.join(scratch, "elsewhere")]), { text: "<p>own</p>", trusted: false }, "a folder that is not Gallery's: not trusted");
  fs.rmdirSync(path.join(pages, "b"));
  fs.rmSync(scratch, { recursive: true, force: true });
}

// ---------- a static chart's drawing kept to the list (src/render/kit/chart-frames/allowed.js, render.js sanitize) ----------
// A place in the same drawing, url(#id), is kept (its id prefixed with the chart's) however its function's name is cased, as CSS
// reads it; an address elsewhere goes, in any case.
{
  const dom = new JSDOM("<!doctype html><body></body>");
  const before = { document: globalThis.document, Node: globalThis.Node };
  Object.assign(globalThis, { document: dom.window.document, Node: dom.window.Node });
  try {
    const kept = (html) => {
      const box = dom.window.document.createElement("div");
      box.append(sanitize(html, "c1-"));
      return box.querySelector("rect")?.getAttribute("fill") ?? null;
    };
    const drawing = (fill) => `<svg><defs><linearGradient id="shade"></linearGradient></defs><rect fill="${fill}"></rect></svg>`;
    for (const fill of ["url(#shade)", "URL(#shade)", "Url( '#shade' )", "uRL(&quot;#shade&quot;)"]) assert.equal(kept(drawing(fill)), "url(#c1-shade)", `a place in the same drawing: ${fill}`);
    for (const fill of ["url(https://example.com/x)", "URL(//example.com/x)", "URL(#shade) url(https://example.com/x)", "URL(data:image/png;base64,AA)", "url(#shade\\29)", "URL(#shade", "Url('#shade&quot;)"]) assert.equal(kept(drawing(fill)), null, `an address elsewhere: ${fill}`);
    // The render frame's rule of a value is the sanitizer's (valueOk): a drawing with a value the page would drop is live,
    // never shown without it.
    assert.deepEqual(["url(#a)", "URL(#a)", "url(https://x)", "URL(https://x)", "url(#a) URL(#b)", "x\\y"].map((value) => valueOk("rect", "fill", value)), [true, true, false, false, true, false]);
    assert.deepEqual([valueOk("image", "href", " data:image/png;base64,AA"), valueOk("image", "href", "https://x/a.png"), valueOk("use", "href", "#a"), valueOk("use", "xlink:href", "https://x#a"), valueOk("rect", "href", "data:image/png;base64,AA"), valueOk("rect", "id", "a:b")], [true, false, true, false, false, true]);
  } finally {
    Object.assign(globalThis, before);
    dom.window.close();
  }
}

// ---------- the rest ----------
assert.ok(opaqueOrigin({ origin: "null" }) && opaqueOrigin({ origin: " NULL " }) && !opaqueOrigin({ origin: "http://127.0.0.1:1" }) && !opaqueOrigin({}), "Origin: null, an opaque origin's");
assert.equal(OFFLINE_PAGE_POLICY, policyText(OFFLINE_POLICY));
assert.ok(withOfflinePolicy("<!doctype html>\n<html><head></head></html>").startsWith(`<!doctype html><meta http-equiv="Content-Security-Policy" content="${OFFLINE_PAGE_POLICY}">`) && withOfflinePolicy("<p>x").startsWith("<meta http-equiv"), "the offline policy before anything of the page's");
assert.deepEqual(frameMessage({ g: FRAME_CHANNEL, t: "key", key: "z", code: "KeyZ", ctrlKey: true, extra: 1 }, { from: "live" }), { ok: true, message: { t: "key", key: "z", code: "KeyZ", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false } }, "a key a live frame hands the page");
assert.equal(frameMessage({ g: FRAME_CHANNEL, t: "key", key: "z" }, { from: "live" }).ok, false, "neither Ctrl nor ⌘: no key of the page's shortcuts");
assert.equal(frameMessage({ g: FRAME_CHANNEL, t: "key", key: "z", ctrlKey: true }, { from: "render" }).ok, false, "the render frame hands no key");

// The cases of the judge sent where documentScripts reads them: a meta refresh's place.
const metas = documentScripts(page("", '<meta http-equiv=" refresh " content="1">')).metas;
assert.equal(metas.length, 1);
console.log(`Checked the trusted page: the judge of a document's scripts on ${cases.length} cases and a page of every kind of script; the view made the trusted page's (scripts marked, a meta refresh inert, the chart frames' config, the placeholders' style) and each answer's nonce and policy; a custom page's own scripts and handlers, trusted by its file's real path; the kit's tags of the trusted page; the chart sandbox's frame page, files, refusals and isolated previews (an outer page of no script, the document's page once) and its close; the keys of 隔离预览; the page's end settled and Gallery's tags placed where the tree says (an open select, template, svg or math closed at the end, what Chrome's reading makes raw text in a select first, Gallery's note and script then its own elements by parse5's reading and Chrome's, the kit's scripts too; a select Chrome reads past where parse5 closes it no editing page; a frameset's end, or more left open than settling closes, refused with reason place); a page's trees read once and its editor's map held apart (the same bytes, no tree changed by a reader); a snippet's scripts counted; the view's renames, every frame the document writes sandboxed (srcdoc, a web page's, any other's, narrowed to its own; a PDF's none) and a declared closed shadow tree opened (5a-Q2); the stamps read off the tree; a custom page's file read through one handle; Origin: null; the offline policy; a live frame's key.`);
