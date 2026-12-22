// Usage: node --max-old-space-size=2048 tests/probes/page-parse-compare.mjs --trees <a>,<b> [--roots <dir>,…] [--md <n>] [--web <n>]
//          [--convert <n>] [--fragments <n>] [--out <dir>] [--keep <dir>]
//
// A manual probe (a page's trees read once, its editor's map held apart while it is made): the
// pages two checkouts serve for the same documents, compared byte for byte. <a> and <b> are checkouts (a worktree of main and
// the branch: each with its kit built, node src/cli/build-kit.mjs), each run as a source server (src/server/start.mjs
// --worker) on temporary roots (data, assets with Gallery's block packs, documents, the system's bin). The documents, one
// folder of them made here and listed once (their file ids given then), and the state of that moment copied back before
// each checkout's server starts, so that both answer the same files with the same ids and the same state:
//   - Markdown: the repository's own (docs, notes, skills, the fixtures; not node_modules, .claude, release, reports), and a
//     sample (every k-th, in the order of their paths, --md of them, default 800) of the Markdown under --roots (read only,
//     copied; above 600 KB skipped), generated ones (markdownOfSize);
//   - Gallery documents: the fixtures that are one (gallery:format), a new document (gallery-starter.mjs), the Component
//     Catalog and the 0.4 documents of the showcase workspace made one by the migration's converter, --convert (default
//     250) Markdown of the sample converted by the server (转换为 › Gallery 文档) before the state is kept, and a few of
//     them starting with a byte order mark;
//   - plain web pages: the folders demo's (copied whole: its Markdown, CSV and JSONL too), the
//     fixtures' .html that are no Gallery document, a sample of the .html under --roots (--web, default 400);
//   - the inputs of the security tests (each string of tests/unit and tests/browser/scenarios files about scripts, frames,
//     sandboxes, nonces, charts that holds markup of that kind: --fragments of them, default 300) and inputs of our own
//     (misnested tags, <template>, HTML in <svg> and <math>, <noscript>, an attribute's quote left open, <plaintext>, a
//     document that ends inside each of them), each as a Gallery document, a web page and a Markdown file, in the middle
//     of the body and at its very end (no </body> after: what Gallery puts at the end goes where the parser is then).
// For each document: its page (/generated/<id>.html: the editing page, or the read-only one) and its 演示视图 (?present),
// their status, type and Content-Security-Policy, and the body, made alike first only in what differs on every run: each
// answer's nonce, a port (the servers' own), the content source's capability (/c/<24 letters>/, random per server) and the
// stamps of a checkout's own files (?v=, /v/: of their paths and times, so another checkout's; numbered in the order they are
// first seen, one stamp one number). Prints one line per format; exit code 1 when anything differs. Each answer is kept as
// its hash (the first checkout's compressed too): --out writes both sides of each page that differs. --keep: the documents and the kept state made once, there (made again if missing), for runs after.
import "../unit/workspace-env.mjs";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { projectRoot } from "../../src/shared/paths.mjs";
import { baseOf, checkConversion, convertDocument, driveOf } from "../../src/migrations/convert.mjs";
import { galleryStarter } from "../../src/server/gallery-starter.mjs";
import { markdownOfSize } from "../fixtures/formats/generate.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const TREES = String(flag("--trees", "")).split(",").filter(Boolean).map((dir) => path.resolve(dir));
const ROOTS = String(flag("--roots", "")).split(",").filter(Boolean).map((dir) => path.resolve(dir));
const MD = Number(flag("--md", 800));
const WEB = Number(flag("--web", 400));
const CONVERT = Number(flag("--convert", 250));
const FRAGMENTS = Number(flag("--fragments", 300));
const OUT = flag("--out", null);
const KEEP = flag("--keep", null);
if (TREES.length !== 2) {
  console.error("usage: node tests/probes/page-parse-compare.mjs --trees <a>,<b> [--roots <dir>,…] [--md <n>] [--web <n>] [--convert <n>] [--fragments <n>] [--out <dir>] [--keep <dir>]");
  process.exit(2);
}
// The drafts folder (not in git): this checkout's, else the main checkout's (a worktree's is .claude/worktrees/<name>).
const exists = (file) => fs.stat(file).then(() => true, () => false);
const PROTO = (await exists(path.join(projectRoot, ".proto"))) ? path.join(projectRoot, ".proto") : path.resolve(projectRoot, "..", "..", "..", ".proto");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (...args) => console.error("[page-compare]", ...args);
const work = KEEP ? path.resolve(KEEP) : await fs.mkdtemp(path.join(os.tmpdir(), "gallery-page-compare-"));
const root = path.join(work, "root"); // what each server runs on (its roots and the documents' folder, registered at this path)
const pristine = path.join(work, "pristine"); // the same as it was once listed, copied back before each server
const LIMIT = 600 * 1024;

// ---------- the documents ----------
const SKIP_HERE = new Set(["node_modules", ".git", ".claude", "release", "public", "reports", ".proto"]);
async function filesUnder(root, wanted, skip = new Set([".git", ".claude", ".venv", "__pycache__"])) {
  const found = [];
  const visit = async (dir) => {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue; // a junction (a worktree's node_modules) never followed
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skip.has(entry.name)) await visit(full);
      } else if (entry.isFile() && wanted.test(entry.name)) found.push(full);
    }
  };
  await visit(root);
  return found.sort();
}
const everyKth = (list, count) => {
  if (list.length <= count) return list;
  const step = list.length / count;
  return Array.from({ length: count }, (_, at) => list[Math.floor(at * step)]);
};
const flatName = (root, file) => `${path.basename(root)}__${path.relative(root, file).replace(/[\\/]+/g, "__")}`.replace(/[<>:"|?*]/g, "_").slice(-150);
async function copySmall(files, root, into) {
  await fs.mkdir(into, { recursive: true });
  let copied = 0;
  for (const file of files) {
    const stat = await fs.stat(file).catch(() => null);
    if (!stat || stat.size > LIMIT) continue;
    await fs.copyFile(file, path.join(into, flatName(root, file)));
    copied++;
  }
  return copied;
}

// The strings of the security tests holding markup of scripts, frames, sandboxes and the like.
const SECURITY_TESTS = /(trusted|sandbox|frame|nonce|script|chart|web|embed|policy|csp|guard|page-cache|page-service|folder-web)/i;
const MARKUP = /<(script|iframe|object|embed|meta|base|svg|math|template|noscript|frame|frameset|style|link|form|img|plaintext|xmp|textarea|title|noembed|noframes)\b|srcdoc|sandbox|nonce|\son[a-z]+\s*=/i;
async function securityFragments() {
  const files = [
    ...(await filesUnder(path.join(projectRoot, "tests", "unit"), /\.mjs$/)),
    ...(await filesUnder(path.join(projectRoot, "tests", "browser", "scenarios"), /\.mjs$/)),
  ].filter((file) => SECURITY_TESTS.test(path.basename(file)));
  const found = new Set();
  const unescape = (text) => text.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/gs, (all, c) => (c.length > 1 ? String.fromCharCode(parseInt(c.slice(1), 16)) : ({ n: "\n", t: "\t", r: "\r", 0: "\0" })[c] ?? c));
  for (const file of files) {
    const text = await fs.readFile(file, "utf8");
    for (const [, body] of text.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/gs).map((m) => [m[0], m[1] ?? m[2] ?? m[3]])) {
      if (body.length < 12 || body.length > 20000 || body.includes("${") || !body.includes("<") || !MARKUP.test(body)) continue;
      found.add(unescape(body));
    }
  }
  return everyKth([...found].sort(), FRAGMENTS);
}

// Inputs of our own: what a parser reads in an unusual state, and documents that end in it.
const ADVERSARIAL = [
  "<p>段<b>粗<i>斜</b>体</i>后</p>",
  "<table><tr><td>格</td></tr><p>表里的段</p><script>var inTable = 1;</script></table>",
  "<table><tr><td>格",
  "<table><caption>标题<script>var x = 1;</script>",
  "<table><colgroup><col>",
  "<select><option>一<script>var s = 1;</script><option>二",
  "<select><optgroup label=a><option>a",
  "<template><p>模板<script>var t = 1;</script></template><p>后</p>",
  "<template><table><tr><td>模板里的表",
  "<template>",
  "<svg><script>var svgScript = 1;</script><foreignObject><p>HTML 在 svg 里</p><script>var fo = 2;</script></foreignObject></svg>",
  "<svg><title><b>svg 标题</b></title><desc>说明</desc>",
  "<svg><foreignObject><div>没关上",
  "<svg>",
  "<svg><style>a{}</style><a href=\"x\">链</a>",
  "<math><mi><b>粗</b></mi><annotation-xml encoding=\"text/html\"><p>HTML</p></annotation-xml></math>",
  "<math><mtext><img src=\"assets/a.png\">",
  "<math>",
  "<math><annotation-xml encoding=\"text/html\">",
  "<noscript><p>没有脚本</p><script>var n = 1;</script></noscript>",
  "<noscript>",
  "<p title=\"没关上的引号>段落</p><p>下一段</p>",
  "<p title='单引号没关上>段落</p>",
  "<img src=\"assets/a.png\" alt=\"引号没关",
  "<div data-x=\"a\"b=\"c\">属性挤在一起</div>",
  "<plaintext><p>纯文本到底</p></body></html>",
  "<xmp><b>原样</b></xmp>",
  "<xmp>没关上",
  "<textarea>文本框<script>var ta = 1;</script>",
  "<title>正文里的标题",
  "<iframe srcdoc=\"<script>parent.x=1</script>\"></iframe>",
  "<iframe>框里的字",
  "<iframe src=\"https://example.com/\" sandbox></iframe>",
  "<figure class=\"doc-embed\"><iframe class=\"doc-embed-frame\" src=\"https://example.com/\"></iframe></figure>",
  "<noembed><b>noembed</b>",
  "<noframes><b>noframes</b>",
  "<style>body{}",
  "<script>var open = '<!--<script>';",
  "<script><!--<script></script>-->",
  "<!-- 注释没关上",
  "<!-- 注释 --!><p>后</p>",
  "<![CDATA[ 不是 svg 里 ]]><p>后</p>",
  "<svg><![CDATA[<script>var c = 1;</script>]]></svg>",
  "</body><p>body 之后</p>",
  "</html><p>html 之后</p><script>var after = 1;</script>",
  "<body class=\"second\"><p>第二个 body</p>",
  "<head><meta http-equiv=\"refresh\" content=\"0;url=https://example.com\"></head>",
  "<frameset><frame src=\"a.html\"></frameset>",
  "<base href=\"https://example.com/\"><a href=\"x\">链</a>",
  "<object data=\"assets/a.pdf\"></object><embed src=\"assets/a.swf\">",
  "<form action=\"https://example.com/\"><input name=a></form>",
  "<a href=\"javascript:alert(1)\" onclick=\"alert(2)\">链接</a><img src=x onerror=\"alert(3)\">",
  "<script nonce=\"abc\">var own = 1;</script><script type=\"module\">var m = 1;</script><script type=\"application/json\" id=\"doc-edit-map\" data-doc-dev>{\"a\":1}</script>",
  "<script type=\"application/json\" id=\"doc-edit-map\" data-doc-dev>",
  "<div data-doc-dev>__gallery/edit/ /generated/x.html \"/__gallery/components/\"</div>",
  "<div id=\"shadow\"><template shadowrootmode=\"closed\"><a href=\"https://example.com/\">影子</a></template></div>",
  "<p>&lt;script&gt;转义的&lt;/script&gt; &amp;nbsp; &#x3C;iframe&#x3E;</p>",
  "<p>a\u0000b\r\nc\rd</p>",
  "<main><p>第二个 main</p></main><main>没关上的 main",
  "<p><img src=\"assets/a.png\"><image src=\"assets/b.png\"><IMG SRC=\"assets/c.png\"><svg><image href=\"assets/d.png\"/></svg></p>",
  "<IFRAME SRC=\"https://example.com/\"></IFRAME><div class=\"doc-embed\"><IfRaMe src=\"https://example.org/\"></IfRaMe></div>",
  "<div class=\"doc-embed\"><svg><iframe src=\"https://example.com/\"></iframe></svg></div>",
  "<p>gm0123456789abcdef01234567 一段像标记的字</p>",
];

const galleryOf = (title, body, { end = false } = {}) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>${title}</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
  <p>前面的一段。</p>
${end ? "</main>\n" + body : body + "\n  <p>后面的一段。</p>\n</main>\n</body>\n</html>\n"}`;
const webOf = (title, body, { end = false } = {}) => (/<html|<!doctype/i.test(body) ? body : `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>${title}</title></head>
<body>
<h1>${title}</h1>
<p>前面的一段。</p>
${end ? body : body + "\n<p>后面的一段。</p>\n</body>\n</html>\n"}`);
const markdownOf = (title, body, { end = false } = {}) => `# ${title}\n\n前面的一段。\n\n${body}\n${end ? "" : "\n后面的一段。\n"}`;
const galleryOfWhole = (text) => (/<head\b[^>]*>/i.test(text) ? text.replace(/<head\b[^>]*>/i, (head) => `${head}\n<meta name="gallery:format" content="1">`) : null);

async function makeDocuments(root) {
  const dirs = Object.fromEntries(["md", "md-roots", "gallery", "convert", "web", "web-roots", "demo", "fragments", "own"].map((name) => [name, path.join(root, name)]));
  for (const dir of Object.values(dirs)) await fs.mkdir(dir, { recursive: true });
  const counts = {};
  // Markdown: the repository's, the fixtures', generated ones, and the roots' sample.
  counts.repoMarkdown = await copySmall(await filesUnder(projectRoot, /\.md$/i, SKIP_HERE), projectRoot, dirs.md);
  for (const [name, bytes] of [["mixed-8k.md", 8192], ["mixed-64k.md", 65536], ["mixed-200k.md", 200 * 1024]]) await fs.writeFile(path.join(dirs.md, `generated-${name}`), markdownOfSize(bytes));
  const rootMarkdown = [];
  for (const root of ROOTS) rootMarkdown.push(...(await filesUnder(root, /\.(md|markdown)$/i)).map((file) => ({ root, file })));
  const sampled = everyKth(rootMarkdown, MD);
  counts.rootMarkdownAll = rootMarkdown.length;
  counts.rootMarkdown = 0;
  for (const { root, file } of sampled) counts.rootMarkdown += await copySmall([file], root, dirs["md-roots"]);
  // Gallery documents.
  const fixtures = await filesUnder(path.join(projectRoot, "tests", "fixtures"), /\.html?$/i, new Set([".git", "node_modules", "component-catalog"]));
  counts.galleryFixtures = 0;
  counts.webFixtures = 0;
  for (const file of fixtures) {
    const text = await fs.readFile(file, "utf8");
    const into = /<meta\s+name=["']?gallery:format/i.test(text) ? (counts.galleryFixtures++, dirs.gallery) : (counts.webFixtures++, dirs.web);
    await fs.writeFile(path.join(into, flatName(path.join(projectRoot, "tests", "fixtures"), file)), text);
  }
  await fs.writeFile(path.join(dirs.gallery, "starter.html"), await galleryStarter({ title: "新文档", nativeId: "5f0c7a52-6f43-4a1d-9e2b-5c8d7e6f1a31", language: "zh" }));
  const catalog = path.join(projectRoot, "tests", "fixtures", "component-catalog");
  const converted = async (folder, name, out) => {
    const file = ["doc.html", "report.html"].map((each) => path.join(folder, each));
    const source = await fs.readFile(file[0], "utf8").catch(() => fs.readFile(file[1], "utf8")).catch(() => null);
    if (source === null) return false;
    const meta = JSON.parse(await fs.readFile(path.join(folder, "doc.json"), "utf8").catch(() => fs.readFile(path.join(folder, "report.json"), "utf8")).catch(() => "{}"));
    const here = path.dirname(folder);
    const nativeId = crypto.createHash("sha1").update(name).digest("hex").replace(/^(.{8})(.{4})(.{3})(.{3})(.{12}).*$/, "$1-$2-4$3-a$4-$5");
    const facts = { nativeId, description: meta.description, look: meta.look, from: `${path.basename(folder)}/doc.html`, to: `${path.basename(folder)}/${name}.html`, base: baseOf(here), drive: driveOf(here), moved: () => null, targetOf: () => null, addressOf: () => null };
    const made = convertDocument(source, facts);
    if (made.problem || checkConversion(source, made.text, facts).length) return false;
    await fs.writeFile(path.join(out, `${name}.html`), made.text);
    await fs.cp(path.join(folder, "assets"), path.join(out, "assets"), { recursive: true }).catch(() => {});
    return true;
  };
  counts.showcase = Number(await converted(catalog, "catalog", dirs.gallery));
  const showcase = path.join(PROTO, "showcase", "reports");
  for (const entry of await fs.readdir(showcase, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const out = path.join(dirs.gallery, `showcase-${entry.name}`);
    await fs.mkdir(out, { recursive: true });
    if (await converted(path.join(showcase, entry.name), entry.name, out)) counts.showcase++;
  }
  // A few with a byte order mark first, pictures and links in them (the BOM's own reading: folder-view images, gallery-export eachLink).
  for (const [at, body] of ['<p><img src="assets/a.png" alt="图"></p>', '<p><a href="other.html">链</a> <a href="#x">锚</a></p>', '<figure class="doc-image"><img src="assets/b.png"></figure>'].entries()) {
    await fs.writeFile(path.join(dirs.gallery, `bom-${at}.html`), `﻿${galleryOf(`带 BOM ${at}`, body)}`);
    await fs.writeFile(path.join(dirs.web, `bom-${at}.html`), `﻿${webOf(`带 BOM ${at}`, body)}`);
    await fs.writeFile(path.join(dirs.md, `bom-${at}.md`), `﻿${markdownOf(`带 BOM ${at}`, body)}`);
  }
  // Markdown of the sample to convert (转换为 › Gallery 文档, once the server runs): the small ones.
  const small = [];
  for (const name of (await fs.readdir(dirs["md-roots"])).sort()) if ((await fs.stat(path.join(dirs["md-roots"], name))).size < 40 * 1024) small.push(name);
  for (const name of everyKth(small, CONVERT)) await fs.copyFile(path.join(dirs["md-roots"], name), path.join(dirs.convert, name));
  // Web pages: the demo (whole) and the roots' sample.
  await fs.cp(path.join(PROTO, "folders-demo"), dirs.demo, { recursive: true }).catch(() => {});
  const rootPages = [];
  for (const root of ROOTS) rootPages.push(...(await filesUnder(root, /\.html?$/i)).map((file) => ({ root, file })));
  counts.rootPagesAll = rootPages.length;
  counts.rootPages = 0;
  for (const { root, file } of everyKth(rootPages, WEB)) counts.rootPages += await copySmall([file], root, dirs["web-roots"]);
  // The security tests' inputs and our own, each in three formats, in the middle and at the end.
  const fragments = await securityFragments();
  counts.securityFragments = fragments.length;
  counts.ownFragments = ADVERSARIAL.length;
  for (const [set, list] of [["fragments", fragments], ["own", ADVERSARIAL]]) {
    for (const [at, body] of list.entries()) {
      const name = `${set}-${String(at).padStart(3, "0")}`;
      const whole = /<html|<!doctype/i.test(body);
      for (const end of [false, true]) {
        if (whole && end) continue;
        const suffix = end ? "-end" : "";
        const gallery = whole ? galleryOfWhole(body) : galleryOf(name, body, { end });
        if (gallery) await fs.writeFile(path.join(dirs[set], `${name}${suffix}.gallery.html`), gallery);
        await fs.writeFile(path.join(dirs[set], `${name}${suffix}.web.html`), webOf(name, body, { end }));
        await fs.writeFile(path.join(dirs[set], `${name}${suffix}.md`), markdownOf(name, body, { end }));
      }
    }
  }
  return counts;
}

// ---------- a server of one checkout ----------
async function freePort() {
  const range = /^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "");
  const listenOn = (port) => new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(null));
    server.listen(port, "127.0.0.1", () => {
      const { port: given } = server.address();
      server.close(() => resolve(given));
    });
  });
  if (!range) return listenOn(0);
  for (let port = Number(range[1]); port <= Number(range[2]); port++) if ((await listenOn(port)) !== null) return port;
  throw new Error("no free port");
}
async function startServer(tree, root) {
  const dirs = Object.fromEntries(["data", "home", "assets", "trash", "tmp"].map((name) => [name, path.join(root, name)]));
  for (const dir of Object.values(dirs)) await fs.mkdir(dir, { recursive: true });
  const port = await freePort();
  const env = { ...process.env, NODE_OPTIONS: "--max-old-space-size=4096", TEMP: dirs.tmp, TMP: dirs.tmp, TMPDIR: dirs.tmp, GALLERY_DATA_DIR: dirs.data, GALLERY_DEFAULT_WORKSPACE: dirs.home, GALLERY_ASSETS_DIR: dirs.assets, GALLERY_SYSTEM_TRASH: dirs.trash, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh" };
  delete env.GALLERY_NO_PACKS; // Gallery's block packs in the (temporary) assets folder: custom blocks draw
  const child = spawn(process.execPath, [path.join(tree, "src", "server", "start.mjs"), "--port", String(port), "--worker"], { cwd: dirs.tmp, env, stdio: ["ignore", "pipe", "pipe"] });
  const output = [];
  child.stdout.on("data", (chunk) => output.push(String(chunk)));
  child.stderr.on("data", (chunk) => output.push(String(chunk)));
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const origin = `http://127.0.0.1:${port}`;
  for (let tries = 0; !(await fetch(`${origin}/__gallery/workspace/info`).then((r) => r.ok, () => false)); tries++) {
    if (child.exitCode !== null || tries > 600) {
      child.kill();
      throw new Error(`server did not start:\n${output.join("").slice(-3000)}`);
    }
    await sleep(200);
  }
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  const headers = { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token };
  return {
    origin, port, headers, output,
    post: (address, body) => fetch(`${origin}${address}`, { method: "POST", headers, body: JSON.stringify(body) }).then((r) => r.json()),
    async stop() {
      if (child.exitCode === null) child.kill();
      await exited;
      await sleep(300);
    },
  };
}
async function documentsOf(server, base, dir = "") {
  const tree = await (await fetch(`${server.origin}${base}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json();
  const documents = (tree.documents ?? []).map((doc) => ({ path: doc.path, id: doc.id, format: doc.format }));
  for (const folder of tree.folders ?? []) documents.push(...(await documentsOf(server, base, folder.path)));
  return documents;
}

// ---------- the state kept once, put back before each server ----------
// The folder's files keep their own (a file's id goes with the file itself, its inode: src/shared/folders.mjs, the file
// registry), so the documents stay where they were listed, each put back in place (its bytes and its time) when a server
// changed it; Gallery's own roots (data, documents' homes, assets, the bin) are copied back whole.
const ROOT_DIRS = ["data", "home", "assets", "trash"];
async function copyRoots(from, to) {
  for (const name of [...ROOT_DIRS, "tmp"]) await fs.rm(path.join(to, name), { recursive: true, force: true, maxRetries: 5 });
  for (const name of ROOT_DIRS) {
    if (await exists(path.join(from, name))) await fs.cp(path.join(from, name), path.join(to, name), { recursive: true, preserveTimestamps: true });
  }
}
const sha = (bytes) => crypto.createHash("sha1").update(bytes).digest("hex");
async function manifestOf(dir) {
  const files = {};
  for (const file of await filesUnder(dir, /./, new Set())) {
    const [bytes, stat] = await Promise.all([fs.readFile(file), fs.stat(file)]);
    files[path.relative(dir, file)] = { sha: sha(bytes), mtime: stat.mtime.getTime(), atime: stat.atime.getTime() };
  }
  return files;
}
// The documents as listed again: what a server wrote put back in place, a file it made taken away. Answers what it changed.
async function putDocumentsBack(manifest) {
  const dir = path.join(root, "documents");
  const now = await manifestOf(dir);
  const changed = [];
  for (const [name, was] of Object.entries(manifest)) {
    const file = path.join(dir, name);
    const is = now[name];
    if (!is || is.sha !== was.sha) {
      changed.push(name);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, await fs.readFile(path.join(pristine, "documents", name)));
    }
    if (!is || is.sha !== was.sha || is.mtime !== was.mtime) await fs.utimes(file, new Date(was.atime), new Date(was.mtime));
  }
  for (const name of Object.keys(now)) if (!manifest[name]) {
    changed.push(name);
    await fs.rm(path.join(dir, name), { force: true });
  }
  return changed;
}
async function listedOnce() {
  const marker = path.join(pristine, "listed.json");
  if (await exists(marker)) return JSON.parse(await fs.readFile(marker, "utf8"));
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
  await fs.rm(pristine, { recursive: true, force: true, maxRetries: 5 });
  await fs.mkdir(root, { recursive: true });
  const counts = await makeDocuments(path.join(root, "documents"));
  log("documents made", JSON.stringify(counts));
  const server = await startServer(TREES[0], root);
  let listed;
  try {
    const added = await server.post("/__gallery/workspace/folder-add", { path: path.join(root, "documents"), after: "docs" });
    if (!added.id) throw new Error(`folder-add: ${JSON.stringify(added)}`);
    const base = `/~${added.id}`;
    let documents = await documentsOf(server, base);
    let converted = 0;
    for (const doc of documents.filter((each) => each.path.startsWith("convert/"))) {
      const ask = await server.post(`${base}/__gallery/folder/convert`, { slug: doc.id, to: "gallery-html" });
      const done = ask.ask === "lossy" ? await server.post(`${base}/__gallery/folder/convert`, { slug: doc.id, to: "gallery-html", confirm: ask.version }) : ask;
      if (done.ok && !done.ask) converted++;
    }
    counts.converted = converted;
    documents = await documentsOf(server, base);
    listed = { base, counts, documents };
  } finally {
    await server.stop();
  }
  await fs.mkdir(pristine, { recursive: true });
  await copyRoots(root, pristine);
  await fs.cp(path.join(root, "documents"), path.join(pristine, "documents"), { recursive: true, preserveTimestamps: true });
  listed.manifest = await manifestOf(path.join(root, "documents"));
  await fs.writeFile(marker, JSON.stringify(listed));
  return listed;
}

// ---------- the pages ----------
// What differs from one server to the next whatever the checkout: each answer's nonce, the servers' ports, the content
// origin's capability (src/server/content-source.mjs: random per server, the first part of a web page's frame address), and
// the stamps of a checkout's files in their addresses (?v=, /v/: src/server/stamps.mjs, a hash of each file's path and time,
// another in each checkout), numbered by first sight in the answer, so that the same stamp in two places stays one.
const canonical = (text, port) => {
  const stamps = new Map();
  return text
    .replace(/nonce="[^"]*"/g, 'nonce="N"')
    .replace(/\/c\/[A-Za-z0-9_-]{24}\//g, "/c/CAPABILITY/")
    .replace(/'nonce-[^']*'/g, "'nonce-N'")
    .replaceAll(`127.0.0.1:${port}`, "127.0.0.1:PORT")
    .replace(/(127\.0\.0\.1|localhost):\d{2,5}/g, "$1:P")
    .replace(/([?&]v=|\/v\/)([0-9a-f]{16})\b/g, (all, before, stamp) => `${before}S${stamps.get(stamp) ?? stamps.set(stamp, stamps.size).get(stamp)}`);
};
// Each answer's facts (its hash, whether it is a 200 and an editing page); the first checkout's answer kept too, compressed
// (thousands of pages of megabytes), for the second's to be written beside it where they differ (--out).
const NL = String.fromCharCode(10);
async function pagesOf(tree, listed, against = null) {
  await copyRoots(pristine, root); // Gallery's state as listed
  const before = await putDocumentsBack(listed.manifest); // the documents as listed (their ids theirs: the same files)
  if (before.length) log("put back before serving:", before.length, before.slice(0, 5).join(", "));
  const server = await startServer(tree, root);
  const pages = new Map();
  try {
    let done = 0;
    for (const doc of listed.documents) {
      for (const query of ["", "?present"]) {
        const address = `${listed.base}/generated/${doc.id}.html${query}`;
        let answer;
        try {
          const response = await fetch(`${server.origin}${address}`, { signal: AbortSignal.timeout(180000) });
          const body = await response.text();
          answer = [response.status, response.headers.get("content-type"), canonical(response.headers.get("content-security-policy") ?? "", server.port), canonical(body, server.port)].join("\n\u0001\n");
        } catch (error) {
          answer = `failed: ${error.message}`;
        }
        const key = `${doc.path}${query}`;
        const facts = { hash: sha(answer), ok: answer.startsWith(`200${NL}`), edited: answer.includes('id="doc-edit-map"'), failed: answer.startsWith("failed:") };
        if (!against) facts.text = zlib.gzipSync(answer);
        else if (OUT && against.get(key)?.hash !== facts.hash) {
          const name = key.replace(/[\\/?:]+/g, "__");
          await fs.mkdir(OUT, { recursive: true });
          await fs.writeFile(path.join(OUT, `${name}.a.txt`), against.get(key) ? zlib.gunzipSync(against.get(key).text) : "(none)");
          await fs.writeFile(path.join(OUT, `${name}.b.txt`), answer);
        }
        pages.set(key, facts);
      }
      if (++done % 200 === 0) log(path.basename(tree), done, "of", listed.documents.length, `${Math.round(process.uptime())} s`);
    }
  } finally {
    await server.stop();
  }
  const written = await putDocumentsBack(listed.manifest);
  if (written.length) log(`${path.basename(tree)} changed ${written.length} document file(s) as it served them:`, written.slice(0, 10).join(", "));
  pages.written = written.length;
  return pages;
}

const listed = await listedOnce();
log("documents", listed.documents.length, JSON.stringify(listed.counts));
const results = [];
for (const tree of TREES) {
  log("serving", tree);
  results.push(await pagesOf(tree, listed, results[0] ?? null));
}

const formatOf = new Map(listed.documents.map((doc) => [doc.path, doc.format]));
const byFormat = {};
const differing = [];
for (const [key, a] of results[0]) {
  const b = results[1].get(key);
  const format = formatOf.get(key.replace(/\?present$/, "")) ?? "?";
  const row = (byFormat[format] ??= { documents: 0, pages: 0, ok: 0, edited: 0, same: 0, differ: 0, failed: 0 });
  row.pages++;
  if (a.ok) row.ok++;
  if (a.edited) row.edited++; // an editing page (its editor's map in it)
  if (!key.endsWith("?present")) row.documents++;
  if (a.failed || b?.failed) row.failed++;
  if (a.hash === b?.hash) row.same++;
  else {
    row.differ++;
    differing.push(key);
  }
}
for (const [format, row] of Object.entries(byFormat).sort()) console.log(`${format.padEnd(14)} documents ${row.documents}  pages ${row.pages} (200: ${row.ok}, editing: ${row.edited})  same ${row.same}  differ ${row.differ}  (failed on either side ${row.failed})`);
if (differing.length) console.log(`differ: ${differing.slice(0, 40).join(", ")}${differing.length > 40 ? " …" : ""}`);
if (!KEEP) await fs.rm(work, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
process.exit(differing.length ? 1 : 0);
