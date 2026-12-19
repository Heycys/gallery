import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { readerPolicy } from "../../src/core/security.mjs";
import { ASSETS, publicFileOf } from "../../src/render/assets.mjs";
import { loadKitFile } from "../../src/render/kit-build.mjs";
import { isReaderLibraryFile, pdfjsRoot, READER_LIBRARY, readerLibraryCopies, readerLibraryFile, readerLibraryType } from "../../src/render/pdf-assets.mjs";
import { createChartSandbox } from "../../src/server/chart-sandbox.mjs";
import { hostMessage, outsideAddress, PDF_LIMITS, READER_KEYS, readerMessage } from "../../src/shared/pdf-messages.mjs";

// The PDF reader on the chart sandbox (docs/render.md "The PDF reader"): its files by the list alone (src/render/pdf-assets.mjs),
// one pdf.js in all of them; the routes under /pdf/ (src/server/pdf-reader-host.mjs) over HTTP: the page a frame's alone, its
// policy, who may frame it, every other name, stamp, destination and host refused; and the messages between the reader and the
// workbench (src/shared/pdf-messages.mjs), each side's, anything else dropped. The reader at work: the scenario pdfReader.

// ---------- pdf.js's files ----------
{
  const version = JSON.parse(fs.readFileSync(path.join(pdfjsRoot, "package.json"), "utf8")).version;
  for (const name of READER_LIBRARY) assert.ok(fs.statSync(readerLibraryFile(name)).isFile(), `${name} is in pdfjs-dist`);
  // The library, its worker and the viewer (bundled into the kit's script) are one version: pdf.js refuses two.
  for (const name of ["legacy/build/pdf.min.mjs", "legacy/build/pdf.worker.min.mjs"]) assert.ok(fs.readFileSync(readerLibraryFile(name), "utf8").includes(version), `${name} is pdf.js ${version}`);
  const script = await loadKitFile("pdf-frame.js");
  assert.ok(script.includes(`"${version}"`), `the reader's script carries the viewer of pdf.js ${version}`);
  assert.ok(!/\bimport\s*[{*"']|\bexport\s*\{/.test(script.slice(0, 2000)), "…bundled: it imports nothing as it loads");

  const names = (folder) => fs.readdirSync(path.join(pdfjsRoot, folder));
  for (const [folder, sample] of [["cmaps", "cmaps/GBK-EUC-H.bcmap"], ["standard_fonts", "standard_fonts/FoxitSerif.pfb"], ["standard_fonts", "standard_fonts/LiberationSans-Regular.ttf"], ["wasm", "wasm/openjpeg.wasm"], ["wasm", "wasm/jbig2.wasm"], ["wasm", "wasm/qcms_bg.wasm"], ["iccs", "iccs/CGATS001Compat-v2-micro.icc"], ["legacy/web/images", "legacy/web/images/annotation-note.svg"], ["legacy/web/images", "legacy/web/images/loading-icon.gif"]]) {
    assert.ok(isReaderLibraryFile(sample) && names(folder).includes(path.posix.basename(sample)), `${sample} is there and may be asked for`);
  }
  // No JavaScript of a PDF's runs: its engine is not among the files, nor is anything but what the reader reads.
  for (const name of ["wasm/quickjs-eval.wasm", "wasm/quickjs-eval.js", "legacy/build/pdf.sandbox.min.mjs", "legacy/build/pdf.mjs", "legacy/web/pdf_viewer.mjs", "package.json", "LICENSE", "cmaps/LICENSE", "cmaps/../package.json", "../package.json", "wasm/openjpeg_nowasm_fallback.js", "legacy/web/images/toolbarButton-zoomIn.svg", "cmaps/", "cmaps", "", "/cmaps/GBK-EUC-H.bcmap", "cmaps/a/b.bcmap"]) assert.equal(isReaderLibraryFile(name), false, `${JSON.stringify(name)} may not be asked for`);
  assert.equal(readerLibraryType("wasm/openjpeg.wasm"), "application/wasm");
  assert.equal(readerLibraryType("cmaps/GBK-EUC-H.bcmap"), "application/octet-stream");
  // What the release copies for it, with what the import's copies already bring (pdf.min.mjs, the worker, cmaps/, standard_fonts/): all it
  // may ask for, the licences beside.
  const copies = readerLibraryCopies(names);
  for (const name of ["legacy/web/pdf_viewer.css", "wasm/openjpeg.wasm", "wasm/jbig2.wasm", "wasm/qcms_bg.wasm", "wasm/LICENSE_OPENJPEG", "wasm/LICENSE_JBIG2", "wasm/LICENSE_QCMS", "iccs/CGATS001Compat-v2-micro.icc", "iccs/LICENSE", "legacy/web/images/annotation-note.svg"]) assert.ok(copies.includes(name), `the release carries ${name}`);
  assert.ok(!copies.some((name) => /quickjs|fallback|sandbox|\.map$/.test(name)), "no JavaScript engine, no fallback, no map");
  const brought = new Set([...copies, "legacy/build/pdf.min.mjs", "legacy/build/pdf.worker.min.mjs", ...names("cmaps").map((name) => `cmaps/${name}`), ...names("standard_fonts").map((name) => `standard_fonts/${name}`)]);
  for (const folder of ["cmaps", "standard_fonts", "wasm", "iccs", "legacy/web/images", "legacy/web", "legacy/build"]) for (const name of names(folder).map((name) => `${folder}/${name}`)) if (isReaderLibraryFile(name)) assert.ok(brought.has(name), `${name}: the release has it`);
}

// ---------- the policy ----------
{
  const policy = readerPolicy(["http://127.0.0.1:8080"], "http://127.0.0.1:5000/pdf/0123456789abcdef/");
  assert.deepEqual(policy.sandbox, ["allow-scripts"], "an opaque origin, no window, form, download or navigation of the top");
  assert.deepEqual(policy["default-src"], ["'none'"]);
  assert.ok(!JSON.stringify(policy).includes("unsafe-eval'") || policy["script-src"].includes("'wasm-unsafe-eval'"), "WebAssembly alone");
  assert.ok(!Object.values(policy).flat().some((source) => ["'unsafe-inline'", "'unsafe-eval'", "'self'", "*", "https:", "http:"].includes(source)), "nothing inline, nothing evaluated, nothing of the web");
  assert.deepEqual(policy["connect-src"], ["http://127.0.0.1:5000/pdf/0123456789abcdef/"], "it fetches its own files alone");
  assert.throws(() => readerPolicy([], "http://127.0.0.1:5000/pdf/x/"));
  assert.throws(() => readerPolicy(["'self'"], "http://127.0.0.1:5000/pdf/x/"));
  assert.throws(() => readerPolicy(["http://127.0.0.1:8080"], "http://127.0.0.1:5000/pdf/x"));
  assert.throws(() => readerPolicy(["http://127.0.0.1:8080"], "http://127.0.0.1:5000/; script-src */"));
}

// ---------- the routes ----------
for (const id of ["pdf-frame", "pdf-frame-styles"]) {
  const asset = ASSETS.find((each) => each.id === id);
  assert.ok(asset?.frame, `${id} is the sandbox's, no page's`);
  if (!fs.existsSync(publicFileOf(asset))) { fs.mkdirSync(path.dirname(publicFileOf(asset)), { recursive: true }); fs.writeFileSync(publicFileOf(asset), await loadKitFile(asset.file)); }
}
const sandbox = createChartSandbox({ logger: { warn() {} } });
assert.equal(sandbox.readerAddress(), null, "no address before it listens");
const origin = await sandbox.start();
// One request, its path as written (no URL made of it: "..", "%2e").
const ask = (pathname, { method = "GET", headers = {} } = {}) => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(origin);
  const request = http.request({ hostname, port, path: pathname, method, headers: { host: `${hostname}:${port}`, ...headers } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
  });
  request.on("error", reject);
  request.end();
});
try {
  const address = new URL(sandbox.readerAddress());
  assert.equal(address.origin, origin);
  assert.match(address.pathname, /^\/pdf\/[0-9a-f]{16}\/reader\.html$/);
  const base = address.pathname.slice(0, -"reader.html".length);
  const frame = { "sec-fetch-dest": "iframe", "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" };
  assert.equal((await ask(address.pathname, { headers: frame })).status, 403, "nobody may frame it until Gallery's origin is told");
  sandbox.allow("http://127.0.0.1:8123");
  sandbox.allow("http://localhost:8123");
  const page = await ask(address.pathname, { headers: frame });
  assert.equal(page.status, 200);
  assert.equal(page.headers["content-type"], "text/html; charset=utf-8");
  assert.match(page.headers["cache-control"], /immutable/);
  const policy = Object.fromEntries(page.headers["content-security-policy"].split("; ").map((part) => { const [name, ...sources] = part.split(" "); return [name, sources]; }));
  assert.deepEqual(policy["frame-ancestors"], ["http://127.0.0.1:8123", "http://localhost:8123"], "framed by Gallery's pages alone");
  assert.ok(!policy["frame-ancestors"].includes(origin), "…never by a page of the sandbox's own origin, where a document's code runs");
  assert.deepEqual(policy.sandbox, ["allow-scripts"]);
  for (const name of ["script-src", "connect-src", "style-src", "img-src"]) assert.ok(policy[name].includes(`${origin}${base}`) && !policy[name].includes(origin), `${name}: this stamp's files, no other address of the sandbox's`);
  assert.equal(page.headers["access-control-allow-origin"], undefined, "the page itself is read by no other");
  const html = page.body.toString();
  assert.ok(!/<script(?![^>]*\ssrc=)/.test(html) && !/\sstyle=|<style/.test(html), "no inline script or style");
  assert.ok(html.indexOf("pdf.min.mjs") < html.indexOf("pdf-frame.js"), "the library before the reader's script");

  // Every file the page names, and one of each folder: read by a sandboxed frame.
  const named = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(named, ["pdfjs/legacy/web/pdf_viewer.css", "pdf-frame.css", "pdfjs/legacy/build/pdf.min.mjs", "pdf-frame.js"]);
  for (const name of [...named, "pdfjs/legacy/build/pdf.worker.min.mjs", "pdfjs/cmaps/GBK-EUC-H.bcmap", "pdfjs/standard_fonts/FoxitSerif.pfb", "pdfjs/wasm/openjpeg.wasm", "pdfjs/iccs/CGATS001Compat-v2-micro.icc", "pdfjs/legacy/web/images/annotation-note.svg"]) {
    const answer = await ask(base + name, { headers: { "sec-fetch-dest": "empty", origin: "null" } });
    assert.equal(answer.status, 200, name);
    assert.equal(Number(answer.headers["content-length"]), answer.body.length, `${name}: its length`);
    assert.equal(answer.headers["access-control-allow-origin"], "null", `${name}: a sandboxed frame may read it, no site`);
    assert.equal(answer.headers["cross-origin-resource-policy"], "cross-origin");
    assert.equal(answer.headers["x-content-type-options"], "nosniff");
    assert.match(answer.headers["cache-control"], /immutable/);
  }
  assert.deepEqual((await ask(`${base}pdfjs/legacy/build/pdf.min.mjs`)).body, fs.readFileSync(readerLibraryFile("legacy/build/pdf.min.mjs")), "the library as pdfjs-dist has it");
  const headed = await ask(`${base}pdf-frame.js`, { method: "HEAD" });
  assert.deepEqual([headed.status, headed.body.length, Number(headed.headers["content-length"]) > 1000], [200, 0, true], "HEAD: the head alone");

  // Refused: another destination, another stamp, a name not listed, a way out of the folder, another host, a writing method.
  for (const dest of ["document", "embed", "object", "worker", "sharedworker", "serviceworker", "fencedframe"]) assert.equal((await ask(address.pathname, { headers: { "sec-fetch-dest": dest } })).status, 403, `the page as a ${dest}`);
  for (const dest of ["script", "empty", "style", "image"]) assert.equal((await ask(address.pathname, { headers: { "sec-fetch-dest": dest } })).status, 403, `the page as ${dest}`);
  assert.equal((await ask(`${base}pdfjs/legacy/build/pdf.worker.min.mjs`, { headers: { "sec-fetch-dest": "worker" } })).status, 403, "the worker is imported by the reader's own, started by nobody");
  const other = base.replace(/[0-9a-f]{16}/, "0000000000000000");
  for (const pathname of [`${other}reader.html`, `${other}pdf-frame.js`, "/pdf/", "/pdf", base, `${base}pdfjs/`, `${base}pdfjs/package.json`, `${base}pdfjs/wasm/quickjs-eval.wasm`, `${base}pdfjs/../../../package.json`, `${base}pdfjs/cmaps/../package.json`, `${base}pdfjs/cmaps/..%2f..%2fpackage.json`, `${base}pdfjs/cmaps%5c..%5cpackage.json`, `${base}pdfjs//etc/hosts`, `${base}chart-frame.js`, `${base}constructor`, `${base}__proto__`]) assert.equal((await ask(pathname)).status, 404, pathname);
  assert.equal((await ask(address.pathname, { headers: { ...frame, host: "gallery.example:80" } })).status, 403, "another host");
  assert.equal((await ask(address.pathname, { method: "POST", headers: frame })).status, 405);
  // What was there is as it was: the chart frame's page.
  const chart = new URL(sandbox.frameAddress());
  assert.equal((await ask(chart.pathname, { headers: frame })).status, 200, "the chart frame beside it");
} finally {
  await sandbox.close();
}
assert.equal(sandbox.readerAddress(), null, "no address once closed");

// ---------- what the workbench hears ----------
{
  const size = 20 * 1024 * 1024;
  const heard = (data) => readerMessage(data, { size });
  assert.deepEqual(heard({ t: "ready", more: 1 }), { t: "ready" }, "the fields known alone");
  for (const data of [null, undefined, 5, "ready", [], ["ready"], new Uint8Array(4), {}, { t: "open" }, { t: "toString" }, { g: "chart-frame", t: "size", height: 5 }]) assert.equal(heard(data), null, `dropped: ${JSON.stringify(data)}`);
  assert.deepEqual(heard({ t: "need", begin: 0, end: PDF_LIMITS.chunk }), { t: "need", begin: 0, end: PDF_LIMITS.chunk });
  assert.deepEqual(heard({ t: "need", begin: size - 1, end: size }), { t: "need", begin: size - 1, end: size });
  for (const [begin, end] of [[-1, 5], [0, 0], [5, 4], [0, size + 1], [size, size + 1], [0, PDF_LIMITS.piece + 1], [0.5, 4], ["0", 5], [0, "5"], [NaN, 5], [0, Infinity], [undefined, undefined]]) assert.equal(heard({ t: "need", begin, end }), null, `no range: ${begin}–${end}`);
  assert.deepEqual(heard({ t: "state", page: 2, pages: 9, scale: 1.5, mode: "page-fit" }), { t: "state", page: 2, pages: 9, scale: 1.5, mode: "page-fit", at: 0, outline: false, text: null });
  // Where in its page, whether it has contents and a text layer: a fraction held to 0–1, booleans alone (anything else: not said)
  assert.deepEqual(heard({ t: "state", page: 2, pages: 9, scale: 1, mode: null, at: 0.25, outline: true, text: false }), { t: "state", page: 2, pages: 9, scale: 1, mode: null, at: 0.25, outline: true, text: false });
  for (const [at, said] of [[3, 1], [-2, 0], [NaN, 0], ["0.5", 0], [Infinity, 0], [null, 0]]) assert.equal(heard({ t: "state", page: 1, pages: 1, scale: 1, at }).at, said, `at ${at}`);
  for (const outline of [1, "true", {}, null]) assert.equal(heard({ t: "state", page: 1, pages: 1, scale: 1, outline }).outline, false);
  for (const text of [1, "false", {}, undefined]) assert.equal(heard({ t: "state", page: 1, pages: 1, scale: 1, text }).text, null);
  assert.equal(heard({ t: "state", page: 2, pages: 9, scale: 1.5, mode: "<b>" }).mode, null);
  for (const state of [{ page: 0, pages: 9, scale: 1 }, { page: 10, pages: 9, scale: 1 }, { page: 1, pages: PDF_LIMITS.pages + 1, scale: 1 }, { page: 1, pages: 9, scale: 0 }, { page: 1, pages: 9, scale: NaN }, { page: 1, pages: 9, scale: -1 }, { page: 1, pages: 9, scale: Infinity }, { page: 1, pages: 9, scale: "1" }, { page: "1", pages: 9, scale: 1 }]) assert.equal(heard({ t: "state", ...state }), null, JSON.stringify(state));
  // A scale pdf.js fits to the pane is not held to its own least and most: a timeline on one long page (0.05), an icon of 24 pt
  // (30). Said as it is within PDF_LIMITS.shown, held to its ends beyond them, never dropped (the frame would stay unshown).
  const scaled = (scale) => heard({ t: "state", page: 1, pages: 1, scale, mode: "page-width" })?.scale;
  for (const scale of [0.05, 30.3]) assert.equal(scaled(scale), scale, `a scale of ${scale}`);
  const [least, most] = PDF_LIMITS.shown;
  for (const [scale, said] of [[least, least], [most, most], [1e-6, least], [1e9, most]]) assert.equal(scaled(scale), said, `a scale of ${scale}`);
  assert.deepEqual(heard({ t: "find", state: "found", current: 2, total: 15 }), { t: "find", state: "found", current: 2, total: 15 });
  for (const find of [{ state: "lost", current: 0, total: 0 }, { state: "found", current: 3, total: 2 }, { state: "found", current: -1, total: 2 }, { state: "found" }]) assert.equal(heard({ t: "find", ...find }), null);
  for (const key of READER_KEYS) assert.deepEqual(heard({ t: "key", key }), { t: "key", key });
  for (const key of ["Mod+S", "Mod+Alt+M", "a", "", null, "mod+k", { toString: () => "Mod+K" }]) assert.equal(heard({ t: "key", key }), null, "no other key");
  for (const kind of ["start", "broken"]) assert.deepEqual(heard({ t: "trouble", kind }), { t: "trouble", kind });
  for (const kind of ["missing", "password"]) assert.equal(heard({ t: "trouble", kind }), null, `no trouble ${kind}`);
  // A password asked: again (wrong) when the one given did not open it; nothing else of it said
  assert.deepEqual(heard({ t: "locked" }), { t: "locked", wrong: false });
  assert.deepEqual(heard({ t: "locked", wrong: true, password: "x" }), { t: "locked", wrong: true });
  assert.deepEqual(heard({ t: "locked", wrong: "yes" }), { t: "locked", wrong: false });
  // A link out: http, https, mailto, as the URL writes itself.
  assert.deepEqual(heard({ t: "link", address: "https://example.com/a b" }), { t: "link", address: "https://example.com/a%20b" });
  assert.equal(outsideAddress("HTTPS://EXAMPLE.com"), "https://example.com/");
  assert.equal(outsideAddress("mailto:someone@example.com"), "mailto:someone@example.com");
  assert.equal(outsideAddress("https://пример.example/"), "https://xn--e1afmkfd.example/", "another alphabet's name as it is asked for");
  for (const address of ["javascript:alert(1)", " javascript:alert(1)", "java\nscript:alert(1)", "data:text/html,x", "file:///etc/passwd", "blob:null/x", "vbscript:x", "ftp://example.com/", "/relative", "example.com", "", "http://", "https://user:word@example.com/", "https://user@example.com/", `https://example.com/${"a".repeat(PDF_LIMITS.address)}`, null, 5, ["https://example.com/"]]) assert.equal(outsideAddress(address), null, `no link: ${String(address).slice(0, 60)}`);
}

// ---------- what the reader hears ----------
{
  const bytes = new ArrayBuffer(8);
  const opened = hostMessage({ t: "open", size: 8, bytes, theme: "dark", page: 4, at: 0.5, scale: "page-fit", panel: "thumbs", words: { page: "第 {0} 页", outline: "目录", thumbs: "缩略图".repeat(40), more: "x" } });
  assert.deepEqual({ ...opened, bytes: null }, { t: "open", size: 8, bytes: null, theme: "dark", page: 4, at: 0.5, scale: "page-fit", panel: "thumbs", words: { page: "第 {0} 页", outline: "目录", thumbs: "缩略图".repeat(40).slice(0, PDF_LIMITS.words) } });
  assert.equal(opened.bytes, bytes);
  assert.deepEqual(hostMessage({ t: "open", size: 8, bytes: null }), { t: "open", size: 8, bytes: null, theme: "light", page: 1, at: 0, scale: "page-width", panel: null, words: { page: "{0}", outline: "", thumbs: "" } });
  for (const [at, panel] of [[7, "side"], [-1, "outline "], ["0.5", 1]]) {
    const said = hostMessage({ t: "open", size: 8, bytes: null, at, panel });
    assert.ok(said.at >= 0 && said.at <= 1 && typeof said.at === "number" && said.panel === null, JSON.stringify({ at, panel }));
  }
  assert.equal(hostMessage({ t: "open", size: 9, bytes }), null, "bytes of another length");
  assert.equal(hostMessage({ t: "open", size: 0, bytes: null }), null);
  assert.deepEqual(hostMessage({ t: "range", begin: 4, bytes }), { t: "range", begin: 4, bytes });
  assert.deepEqual(hostMessage({ t: "range", begin: 4, bytes: null }), { t: "range", begin: 4, bytes: null });
  assert.equal(hostMessage({ t: "range", begin: 4, bytes: "x" }), null);
  assert.deepEqual(hostMessage({ t: "goto", page: 7 }), { t: "goto", page: 7 });
  assert.equal(hostMessage({ t: "goto", page: 0 }), null);
  assert.deepEqual(hostMessage({ t: "scale", scale: 1.25 }), { t: "scale", scale: 1.25 });
  assert.equal(hostMessage({ t: "scale", scale: "auto" }), null);
  assert.deepEqual(hostMessage({ t: "find", query: "x".repeat(500), again: 1 }), { t: "find", query: "x".repeat(PDF_LIMITS.query), again: false, back: false });
  assert.deepEqual(hostMessage({ t: "find-close" }), { t: "find-close" });
  assert.deepEqual(hostMessage({ t: "theme", theme: "blue" }), { t: "theme", theme: "light" });
  for (const panel of ["outline", "thumbs", null]) assert.deepEqual(hostMessage({ t: "panel", panel, more: 1 }), { t: "panel", panel });
  for (const panel of [undefined, "", "Outline", "sidebar", 1, {}]) assert.equal(hostMessage({ t: "panel", panel }), null, `no panel ${String(panel)}`);
  // A password: whole, up to its limit, or not at all (never cut short: that would be another password)
  for (const password of ["gallery", "", "密码 with spaces", "x".repeat(PDF_LIMITS.password)]) assert.deepEqual(hostMessage({ t: "password", password }), { t: "password", password });
  for (const password of ["x".repeat(PDF_LIMITS.password + 1), 1234, null, undefined, ["gallery"]]) assert.equal(hostMessage({ t: "password", password }), null, "no password");
  for (const data of [null, "open", {}, { t: "ready" }, { t: "eval", code: "1" }, { t: "locked" }]) assert.equal(hostMessage(data), null);
}
console.log("Checked the PDF reader on the chart sandbox: pdf.js's files by a list, one version; the page's policy and who may frame it; every other request refused; the messages of both sides, anything else dropped.");
