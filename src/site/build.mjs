// Gallery on a static page: node src/site/build.mjs [--out <folder>] [--base /gallery/] [--plain] [--sample <name>] [--samples <folder>] [--theme dark] [--languages en,zh] [--sizes wide,laptop,phone]
// Made of the release package (release/npm/, `npm run release:build` first), so that what the site shows is the version just built:
//   sw.js                  carries the pages' requests to the server (src/site/browser/sw.mjs)
//   g/<id>/                everything else, <id> being the content's own hash: an address here never says two things, and a browser keeps it
//     gallery.js             the page's side: mount(), src/site/browser/gallery.mjs
//     server.js              Gallery's own server (src/server/production.mjs) for a Web Worker, Node's modules stood in for (src/site/node/), in one file
//     later.js               what only an export or a conversion asks for (jsdom)
//     disk.<lang>.json       the disk it starts with: the package's files it reads, the sample's folder (src/site/samples/<sample>/<lang>/),
//                            the home page and the blocks a first start makes, made here by that same server
//     first.<lang>.<size>.html  the first frame: the window as it will be, as plain HTML (src/site/first.mjs, made in a browser)
//     act.<lang>.<act>.<size>.html  where each act comes to rest, so too (wide, phone: src/site/moments.mjs)
//     app/                   the browser's half as the package has it: the workbench (web/), the page modules, the kit, the vendors' files
//     start.<lang>.zst       what the window starts with, in one: the server, its disk, of app/ what a first open asks for; acts.<lang>.zst: what the acts open besides (src/site/packs.mjs)
//   c/<hash>/chart-frame.html  the page a chart is drawn in, <hash> being its own content's: a tab older than the build asks for it too
//   third-party-notices.txt  whose work is in all of it, with each licence's text
//   site.json, index.html  what a page needs to know, and a plain page to try it on. site.json: { id, version, root, script, first: { <lang>: { wide, laptop,
//                          phone: the frame's file } }, acts: { <lang>: { <act>: { wide, phone } } }, frames: { <lang>: { <size>: { width, height, file (the document the frame shows) } } },
//                          noscript: { <lang> } }
// `--plain`: without a browser: no first frames and no list of what to fetch at once. A build for the site is never plain.
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { compareStandIns, INSTEAD, NARROW, narrowAsKnown, NOT_HERE, threadsAsked, WORKERS } from "./checks.mjs";
import { HIDDEN, HIDDEN_SETTINGS, INSTEAD as SAID_INSTEAD } from "./absent.mjs";
import { firstStart } from "./first-start.mjs";
import { firstFrames, SIZES } from "./first.mjs";
import { sampleHome } from "./sample-home.mjs";
import { words } from "./browser/words.mjs";
import en from "../shared/i18n/en.mjs";
import { NODE } from "./node/index.mjs";
import { notices } from "./notices.mjs";
import { packOf } from "./packs.mjs";

const here = import.meta.dirname;
const root = path.resolve(here, "..", "..");
const option = (name, fallback) => { const at = process.argv.indexOf(name); return at === -1 ? fallback : process.argv[at + 1]; };
const out = path.resolve(option("--out", path.join(root, "release", "site")));
const base = option("--base", "/gallery/");
const plain = process.argv.includes("--plain");
const readable = process.argv.includes("--readable");
const release = path.join(root, "release", "npm");
if (!fs.existsSync(path.join(release, "release.json"))) throw new Error("release/npm is not there: npm run release:build first");
const { version } = JSON.parse(fs.readFileSync(path.join(release, "release.json"), "utf8"));
const esbuild = createRequire(path.join(root, "package.json"))("esbuild");
const LANGUAGES = option("--languages", "en,zh").split(",");
const SAMPLE = option("--sample", "everyday");
const SAMPLES = path.resolve(option("--samples", path.join(here, "samples")));
const THEME = option("--theme", "dark"); // how the stills look before a script says anything: as the site's page, which has no other
const ONLY = option("--sizes", Object.keys(SIZES).join(",")).split(",");
const TARGET = ["es2024", "chrome120", "safari17", "firefox121"];

// The folder is emptied first, so only one a build made before is taken.
if (fs.existsSync(out) && fs.readdirSync(out).length && !fs.existsSync(path.join(out, "site.json"))) throw new Error(`${out} has files in it and is no build of the site: give another --out`);
fs.rmSync(out, { recursive: true, force: true });
const made = path.join(out, "g", "new"); // named by its content at the end
fs.mkdirSync(made, { recursive: true });
const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(made, name)), { recursive: true }); fs.writeFileSync(path.join(made, name), text); };
const slash = (file) => file.split(path.sep).join("/");
const listed = (folder, keep = () => true) => (fs.existsSync(folder) ? fs.readdirSync(folder, { recursive: true, withFileTypes: true }) : []).filter((entry) => entry.isFile())
  .map((entry) => slash(path.relative(folder, path.join(entry.parentPath, entry.name)))).filter(keep).sort();

// ---------- the charts' frame ----------

// The charts' frame (src/server/chart-sandbox.mjs framePage, framePolicy), its policy in the page, the site having no headers of its own, and its scripts too: an origin of its own means
// that no cache and no service worker answers it (and a page put there from here would keep to the policy of the document around it), so it comes by the line each time: as one file, not
// as one that asks for two. The site holds the newest build alone, and a tab that was opened before that was published shows its charts later: so the frame lies outside the builds, at an
// address of its own content's, where every build finds it for as long as it says the same.
const { framePolicy, policyText } = await import("../core/security.mjs");
const policy = policyText(Object.fromEntries(Object.entries(framePolicy("https://gallery.invalid")).filter(([name]) => !["sandbox", "frame-ancestors"].includes(name)))); // (neither is read of a <meta>)
const plainly = (code, name) => { if (/<\/script|<!--/i.test(code)) throw new Error(`${name} would end the element it stands in`); return code; };
const frame = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">${["vendor/d3.v7.9.0.min.js", "kit/chart-frame.js"].map((name) => `<script>${plainly(fs.readFileSync(path.join(release, name), "utf8"), name)}</script>`).join("")}</head><body></body></html>`;
const CHARTS = `c/${createHash("sha256").update(frame).digest("hex").slice(0, 12)}/chart-frame.html`;
fs.mkdirSync(path.dirname(path.join(out, CHARTS)), { recursive: true });
fs.writeFileSync(path.join(out, CHARTS), frame);

// ---------- the server ----------

await compareStandIns(INSTEAD);
narrowAsKnown();
const STUBS = /^(esbuild|vite|@vitejs\/plugin-react|typescript|pdfjs-dist|shiki|puppeteer-core)(\/.*)?$/;
const minify = { minifyWhitespace: !readable, minifySyntax: !readable };
const common = { absWorkingDir: root, bundle: true, platform: "browser", format: "esm", target: TARGET, ...minify, legalComments: "none", logLevel: "warning", conditions: ["worker"], metafile: true, write: false, supported: { "top-level-await": true } };

// What the second bundle takes from the first: the stand-ins (one disk, one clock), the words and their language.
const SHARED = [...new Set(Object.values(NODE))].map((name) => `src/site/node/${name}`).concat("src/site/node/globals.mjs", "src/shared/i18n/index.mjs");
const exportsOf = async (file) => {
  const { metafile } = await esbuild.build({ absWorkingDir: root, entryPoints: [file], bundle: false, format: "esm", write: false, metafile: true, outdir: "x" });
  return Object.values(metafile.outputs)[0].exports;
};
const names = Object.fromEntries(await Promise.all([...SHARED, "src/transfer/read-view.mjs"].map(async (file) => [file, await exportsOf(file)])));
const passedOn = (from, list) => `const all = ${from};\n${list.filter((name) => name !== "default").map((name) => `export const ${name} = all[${JSON.stringify(name)}];`).join("\n")}\n${list.includes("default") ? "export default all.default;" : ""}`;

const node = (name) => `src/site/node/${NODE[name] ?? (() => { throw new Error(`src/site/node has nothing for node:${name}`); })()}`;
const BARE = /^(fs|path|crypto|url|util|stream|events|buffer|os|http|https|zlib|net|tls|child_process|module|vm)$/;
/** The bundles' plugin; `second`: the one of ./browser/later.mjs. */
const inBrowser = ({ second }) => ({
  name: "in-a-browser",
  setup(build) {
    const shared = (file) => (second ? { path: file, namespace: "shared" } : { path: path.join(root, file) });
    build.onResolve({ filter: /^site:quoted$/ }, () => ({ path: "list", namespace: "site-quoted" }));
    build.onLoad({ filter: /.*/, namespace: "site-quoted" }, () => ({ contents: quoted.map((name) => `import ${JSON.stringify(slash(path.join(root, name)))};`).join("\n"), loader: "js", resolveDir: root }));
    build.onResolve({ filter: /^site:shared$/ }, () => ({ path: "list", namespace: "site-shared" }));
    build.onLoad({ filter: /.*/, namespace: "site-shared" }, () => ({ contents: `${SHARED.map((file, at) => `import * as m${at} from ${JSON.stringify(`./${file}`)};`).join("\n")}\nexport const SHARED = { ${SHARED.map((file, at) => `${JSON.stringify(file)}: m${at}`).join(", ")} };`, resolveDir: root, loader: "js" }));
    build.onLoad({ filter: /.*/, namespace: "shared" }, ({ path: file }) => ({ contents: passedOn(`globalThis.gallerySite.shared[${JSON.stringify(file)}]`, names[file]), loader: "js" }));
    build.onResolve({ filter: /^node:/ }, ({ path: name }) => shared(node(name.slice(5))));
    build.onResolve({ filter: BARE }, ({ path: name }) => shared(node(name)));
    // jsdom: its one file read as it loads, put in it; its worker for a synchronous XHR, never made.
    build.onLoad({ filter: /[\\/]jsdom[\\/]lib[\\/].*[\\/](computed-style|XMLHttpRequest-impl)\.js$/ }, async ({ path: file }) => {
      const sheet = path.join(path.dirname(file), "../../../browser/default-stylesheet.css");
      const text = (await fs.promises.readFile(file, "utf8")).replace(/require\.resolve\([^)]*\)/g, '""')
        .replace(/fs\.readFileSync\([\s\S]*?\n\)/, () => JSON.stringify(fs.readFileSync(sheet, "utf8")));
      return { contents: text, loader: "js", resolveDir: path.dirname(file) };
    });
    build.onResolve({ filter: /^undici(\/.*)?$/ }, () => ({ path: path.join(here, "instead", "undici.cjs") }));
    build.onResolve({ filter: STUBS }, ({ path: name }) => ({ path: name, namespace: "not-here" }));
    build.onLoad({ filter: /.*/, namespace: "not-here" }, ({ path: name }) => ({ contents: `module.exports = new Proxy({}, { get: (_, key) => key === "__esModule" ? undefined : class { constructor() { throw new Error(${JSON.stringify(`${name} is not on the site`)}); } } });`, loader: "js" }));
    build.onResolve({ filter: /^\./ }, ({ path: name, resolveDir, importer }) => {
      const file = slash(path.relative(root, path.resolve(resolveDir, name)));
      if (INSTEAD[file]) return { path: path.join(here, "instead", INSTEAD[file]) };
      if (second && SHARED.includes(file)) return shared(file);
      if (!second && file === "src/transfer/read-view.mjs" && !slash(importer).endsWith("later.mjs")) return { path: file, namespace: "later" };
      return undefined;
    });
    build.onLoad({ filter: /.*/, namespace: "later" }, ({ path: file }) => ({ contents: passedOn("(await globalThis.gallerySite.later()).readView", names[file]), loader: "js" }));
    // (The names stay as they are written: a function's text is put in a page here and there, `${guardDrops}`, and calls the others by them.)
    build.onLoad({ filter: /\.mjs$/ }, async ({ path: file, namespace }) => {
      if (namespace !== "file") return undefined;
      const name = slash(path.relative(root, file));
      if (!WORKERS.includes(name) && !ASKED[name] && name !== WORDS) return undefined;
      let text = await fs.promises.readFile(file, "utf8");
      if (name === WORDS) return { contents: ofServer(text), loader: "js" };
      if (WORKERS.includes(name)) text = started(text, name);
      if (ASKED[name]) text = asking(text, name);
      return { contents: text, loader: "js", resolveDir: path.dirname(file) };
    });
  },
});
// Node's threads: each worker module made a function of what it is started with (./node/worker_threads.mjs).
function started(text, name) {
  const imports = [...text.matchAll(/^import\s[^;]*?;\s*$/gm)].map(([line]) => line);
  let body = text;
  for (const line of imports) body = body.replace(line, "");
  if (/^await |^export default/m.test(body)) throw new Error(`${name}: a worker module this build cannot make a function of`);
  return `${imports.filter((line) => !line.includes("node:worker_threads")).join("\n")}\nexport default function start({ parentPort, workerData }) {\n${body.replace(/^export (?=(async )?function|const|class)/gm, "")}\n}\n`;
}
// Two things a start would fetch megabytes for, asked once as the site is built (./instead/asked-before.mjs): what TypeScript says of the
// samples' scripts, and the digests of the blocks' pictures. And the pictures of the emojis in the samples, for which it would read all of the pack (0.9 MB).
const ASKED = {
  "src/render/emoji.mjs": [["export function emojiDataUrl(emoji) {", 'export function emojiDataUrl(emoji) { return askedBefore("emoji", emoji, () => emojiDataUrlAnew(emoji)); }\nfunction emojiDataUrlAnew(emoji) {']],
  "src/render/chart-scripts.mjs": [["export function judgeCode(source) {", 'export function judgeCode(source) { return askedBefore("judge", source, () => judgeAnew(source)); }\nfunction judgeAnew(source) {']],
  "src/render/assets.mjs": [["function withoutComments(source) {", 'function withoutComments(source) { return askedBefore("words", source, () => withoutCommentsAnew(source)); }\nfunction withoutCommentsAnew(source) {']],
  "src/server/chart-sandbox.mjs": [["const bytes = fs.readFileSync(file);", "const bytes = digestAway(file) ?? fs.readFileSync(file);"]], // (what it serves, the site does: CHARTS)
  "src/shared/component-catalog.mjs": [["const digest = hashOf((hash) => hash.update(readFileSync(real)));", "const digest = digestAway(real) ?? hashOf((hash) => hash.update(readFileSync(real)));"]],
};
function asking(text, name) {
  for (const [here, instead] of ASKED[name]) {
    if (text.split(here).length !== 2) throw new Error(`${name}: "${here}" is not written there as this build knows it (ASKED, src/site/build.mjs)`);
    text = text.replace(here, () => instead);
  }
  return `import { askedBefore, digestAway } from "../site/instead/asked-before.mjs";\n${text}`;
}

// The English of the whole of Gallery (./src/shared/i18n/en.mjs, 5,000 entries): the server's own words of it are taken, those written in a
// module of the server's or in a file of its disk. The pages bring their own.
const WORDS = "src/shared/i18n/en.mjs";
let spoken = null; // the texts the server's words are looked for in; null: every word
const ofServer = (text) => (spoken === null ? text : text.split(/\r?\n/).filter((line) => { const key = /^  ("(?:[^"\\]|\\.)*"): .*,$/.exec(line)?.[1]; return !key || spoken.includes(key.slice(1, -1)) || spoken.includes(JSON.parse(key)); }).join("\n"));

// The modules whose functions' text is put in a page (`(${guardDrops})(window)`, `${webMark.toString()}`): such a text calls the module's other
// names, and a bundle gives a second top-level name of the same spelling another one. The module loaded first keeps its own, so these are.
let quoted = [];
const quotes = new Map(); // their functions so put, by module
function quotedIn(names) {
  const found = new Set();
  for (const name of names) {
    const text = fs.readFileSync(path.join(root, name), "utf8");
    for (const [, one] of text.matchAll(/\$\{(\w+)(?:\.toString\(\))?\}/g)) {
      const from = text.match(new RegExp(`^import \\{[^}]*\\b${one}\\b[^}]*\\} from "(\\.[^"]+)"`, "m"))?.[1];
      const file = from ? slash(path.join(path.dirname(name), from)) : name;
      if (file.endsWith(".mjs") && new RegExp(`^(export )?(async )?function ${one}\\(|^(export )?const ${one} = (async )?(\\([^)]*\\)|\\w+) =>`, "m").test(from ? fs.readFileSync(path.join(root, file), "utf8") : text)) {
        found.add(file);
        quotes.set(file, (quotes.get(file) ?? new Set()).add(one));
      }
    }
  }
  // Those that import nothing before those that do: what a module imports is loaded before it.
  const imports = (name) => (/^import |^export .* from /m.test(fs.readFileSync(path.join(root, name), "utf8")) ? 1 : 0);
  return [...found].sort((a, b) => imports(a) - imports(b) || (a < b ? -1 : 1));
}
/** The names of its module that a quoted function would not find in a page, the bundle `code` (its lines and comments kept) having given them another spelling after all. */
function renamedIn(code) {
  const parts = new Map();
  for (const part of code.split(/^ *\/\/ (?=\S+$)/m)) { const name = part.slice(0, part.indexOf("\n")); parts.set(name, (parts.get(name) ?? "") + part); }
  const seen = new Set();
  const lost = [...quotes].flatMap(([name, functions]) => {
    const source = fs.readFileSync(path.join(root, name), "utf8");
    const known = [...source.matchAll(/^(?:export )?(?:async )?(?:const|let|class|function\*?) (\w+)/gm)].map(([, each]) => each)
      .concat([...source.matchAll(/^import \{([^}]*)\} from/gm)].flatMap(([, list]) => list.split(",").map((each) => each.split(" as ").at(-1).trim()).filter(Boolean)));
    return [...functions].flatMap((one) => {
      const text = new RegExp(`^( *)(?:(?:async )?function ${one}\\d*\\(|(?:var )?${one}\\d* = )(?:.*;|.*\\{\\n[\\s\\S]*?^\\1\\};?)$`, "m").exec(parts.get(name) ?? "")?.[0];
      if (!text) return []; // (nothing here uses it)
      seen.add(one);
      return [...new Set(text.match(/[\w$]+/g))].filter((each) => { const was = /^(\w*?\D)\d+$/.exec(each)?.[1]; return known.includes(was) && !known.includes(each) && !new RegExp(`(?:const|let|var|function|class) ${each}\\b|(?:[(,{\\[]|: ) ?${each} ?(?:[,)}\\]=]|=>)`).test(text); }).map((each) => `${name}: ${each} in ${one}`);
    });
  });
  if (option("--metafile")) console.log(`put in pages: ${[...seen].join(", ")}`);
  return seen.has("levelOf") ? lost : ["src/shared/qa-levels.mjs: levelOf is not in the bundle as this build looks for it"];
}

const bundle = async (entry, { second }) => {
  const shim = second ? "" : await small("shim", "iife", { HIDDEN: JSON.stringify(HIDDEN), HIDDEN_SETTINGS: JSON.stringify(HIDDEN_SETTINGS), NARROW: JSON.stringify(NARROW), CHARTS: JSON.stringify(`${base}${CHARTS}`) });
  const { outputFiles, metafile } = await esbuild.build({
    ...common, minifyWhitespace: false, entryPoints: [path.join(here, "browser", entry)], outfile: path.join(made, entry),
    define: { "import.meta.url": JSON.stringify("http://gallery.invalid/app/dist/server.mjs"), ...(second ? {} : { SHIM: JSON.stringify(shim), INSTEAD: JSON.stringify(SAID_INSTEAD), PACKAGE: JSON.stringify(Object.fromEntries(["package.json", "release.json"].map((name) => [`/app/${name}`, fs.readFileSync(path.join(release, name), "utf8")]))) }) },
    inject: [second ? "shared-globals" : path.join(here, "node", "globals.mjs")],
    plugins: [...(second ? [{ name: "globals", setup: (build) => { build.onResolve({ filter: /^shared-globals$/ }, () => ({ path: "src/site/node/globals.mjs", namespace: "shared" })); } }] : []), inBrowser({ second })],
  });
  const renamed = second || !quoted.length ? [] : renamedIn(outputFiles[0].text);
  if (renamed.length) throw new Error(`a function put in a page as its text would not find a name of its module:\n  ${renamed.join("\n  ")}`);
  if (readable) { write(entry.replace(".mjs", ".js"), outputFiles[0].contents); return metafile; }
  // Where a file exports nothing esbuild shortens the names inside functions alone: those a module calls its own, a quoted function's among them, stay as
  // they are. The second file exports, and is asked for by an export alone: its names all stay.
  const { code } = await esbuild.transform(outputFiles[0].text, { target: TARGET, minifyWhitespace: true, minifyIdentifiers: !second, legalComments: "none" });
  const kept = new Set(code.match(/[\w$]+/g));
  const gone = [...outputFiles[0].text.matchAll(/^(?:async )?(?:function\*?|class|var|let|const) ([\w$]+)/gm)].map(([, name]) => name).filter((name) => !kept.has(name));
  if (gone.length) throw new Error(`${entry}: names of modules were shortened, and functions put in a page as their text look for them: ${gone.slice(0, 8).join(", ")}`);
  write(entry.replace(".mjs", ".js"), code);
  return metafile;
};
const small = async (name, format, define = {}) => (await esbuild.build({ absWorkingDir: root, entryPoints: [path.join(here, "browser", `${name}.mjs`)], bundle: true, format, target: TARGET, minify: !readable, write: false, legalComments: "none", logLevel: "warning", define: { BASE: JSON.stringify(base), ...define } })).outputFiles[0].text;

await bundle("server.mjs", { second: false }).then(({ inputs }) => { spoken = inputs; });
quoted = quotedIn(Object.keys(spoken).filter((name) => /^src\/(?!site\/).*\.mjs$/.test(name)));
if (option("--metafile")) console.log(`quoted in pages: ${quoted.join(", ")}`);
const second = await bundle("later.mjs", { second: true });
const texts = [...new Set([...Object.keys(spoken), ...Object.keys(second.inputs)])].filter((name) => name.startsWith("src/") && name !== WORDS).map((name) => fs.readFileSync(path.join(root, name), "utf8"));
spoken = [...texts, ...listed(path.join(release, "packs", "gallery"), (name) => /\.(json|js|html)$/.test(name)).map((name) => fs.readFileSync(path.join(release, "packs", "gallery", name), "utf8"))].join("\n");
const first = await bundle("server.mjs", { second: false });
if (Object.keys(first.inputs).some((name) => /node_modules\/(jsdom|docx)\//.test(name))) throw new Error("server.js holds jsdom: something of src/ asks for src/transfer/ as it loads");
threadsAsked([...new Set([...Object.keys(first.inputs), ...Object.keys(second.inputs)])]);
if (option("--metafile")) fs.writeFileSync(option("--metafile"), JSON.stringify({ first, second }));
fs.writeFileSync(path.join(out, "third-party-notices.txt"), notices({ root, release, inputs: [...Object.keys(first.inputs), ...Object.keys(second.inputs)] }));

// ---------- the browser's half, as the package has it ----------

const copied = [];
const copy = (from, to = from) => { fs.mkdirSync(path.dirname(path.join(made, "app", to)), { recursive: true }); fs.copyFileSync(path.join(release, from), path.join(made, "app", to)); copied.push(to); };
for (const file of listed(path.join(release, "web", "assets"))) copy(`web/assets/${file}`);
for (const file of listed(path.join(release, "kit"))) copy(`kit/${file}`);
for (const file of listed(path.join(release, "vendor"), (file) => /^(d3\.|katex\/|typescript\/typescript\.js)/.test(file))) copy(`vendor/${file}`);
for (const file of listed(path.join(release, "browser-pages"))) copy(`browser-pages/${file}`);
// The modules a page imports that are in no bundle (a custom page's, a data view's), and the emoji data: each fetched when it is asked for.
for (const file of listed(path.join(release, "browser"))) copy(`browser/${file}`);

// ---------- the disk the server starts with, for each language ----------

const lf = (text) => text.replace(/\r\n/g, "\n");
const TEXT = /\.(html|md|csv|jsonl?|txt|css|js|mjs|ts|svg)$/;
const shipped = {};
for (const name of listed(path.join(release, "starter"))) shipped[`/app/starter/${name}`] = lf(fs.readFileSync(path.join(release, "starter", name), "utf8"));
shipped["/app/assets/writing-preferences.md"] = lf(fs.readFileSync(path.join(release, "assets", "writing-preferences.md"), "utf8"));
for (const name of listed(path.join(release, "assets", "preference-examples"))) shipped[`/app/assets/preference-examples/${name}`] = lf(fs.readFileSync(path.join(release, "assets", "preference-examples", name), "utf8"));
shipped["/app/web/index.html"] = fs.readFileSync(path.join(release, "web", "index.html"), "utf8");
const ofApp = Object.fromEntries(copied.map((name) => [`/app/${name}`, [`app/${name}`, fs.statSync(path.join(made, "app", name)).size]]));
const HOME = "/Users/you";
const samples = {};
for (const language of LANGUAGES) {
  const from = path.join(SAMPLES, SAMPLE, language);
  const agent = JSON.parse(fs.readFileSync(path.join(from, "agent.json"), "utf8"));
  const files = { ...shipped };
  const remote = { ...ofApp };
  const folder = `${HOME}/Documents/Gallery`;
  for (const name of listed(path.join(from, "files"))) {
    const bytes = fs.readFileSync(path.join(from, "files", name));
    if (TEXT.test(name)) files[`${folder}/${name}`] = lf(bytes.toString("utf8"));
    else { const at = `samples/${language}/${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}${path.extname(name)}`; write(at, bytes); remote[`${folder}/${name}`] = [at, bytes.length]; }
  }
  samples[language] = { folder, name: language === "zh" ? "我的文档" : en["我的文档"], open: `${folder}/${agent.open}`, outline: Boolean(agent.outline), recent: agent.recent ?? [], acts: agent.acts };
  // What a first start makes of its own (the blocks, the home page, the folders' list): made by this same server, now.
  const packs = Object.fromEntries(listed(path.join(release, "packs", "gallery")).map((name) => [`/app/packs/gallery/${name}`, path.join(release, "packs", "gallery", name)]));
  const { found: begun, answers } = await firstStart({ made, language, base, disk: { files, remote }, packs, folder, open: Object.keys(files).filter((name) => name.startsWith(`${HOME}/`)), settings: agent.formats ? { formats: agent.formats } : null });
  const page = `${HOME}/.gallery/pages/home/page`;
  begun[`${page}.html`] = sampleHome(begun[`${page}.html`], JSON.parse(fs.readFileSync(path.join(from, "home.json"), "utf8")));
  begun[`${page}.json`] = begun[`${page}.json`].replace(/,\s*"hint": true/, "");
  for (const [name, value] of Object.entries(begun)) {
    if (value === null || typeof value === "string") files[name] = value;
    else { const at = `packs/${createHash("sha256").update(value).digest("hex").slice(0, 12)}${path.extname(name)}`; if (!fs.existsSync(path.join(made, at))) write(at, value); remote[name] = [at, value.length]; }
  }
  write(`disk.${language}.json`, JSON.stringify({ files, remote, answers, tables: agent.tables ?? {} }));
}

// ---------- the page's side ----------

const { KEYS } = await import("../shared/renamed-storage.mjs"); // (the names Gallery keeps its language and theme under)
const UNPACK = JSON.stringify(await small("unpack", "iife"));
const facts = (more = {}) => ({ KEYS: JSON.stringify({ language: KEYS.language, theme: KEYS.theme, sidebar: KEYS.sidebar, outline: KEYS.outlineOpen }), SAMPLE: JSON.stringify(SAMPLE), SAMPLE_FILES: JSON.stringify(samples), EARLY: "null", AHEAD: "null", FIRST: "null", UNPACK, ...more });
fs.writeFileSync(path.join(out, "sw.js"), await small("sw", "iife"));
write("gallery.js", await small("gallery", "esm", facts()));
const finish = () => {
  const hash = createHash("sha256");
  for (const name of listed(made)) hash.update(`${name}\n`).update(createHash("sha256").update(fs.readFileSync(path.join(made, name))).digest());
  const id = hash.update(fs.readFileSync(path.join(out, "sw.js"))).update(base).digest("hex").slice(0, 12);
  fs.renameSync(made, path.join(out, "g", id));
  return id;
};
const page = (id, { frames = null, acts = null } = {}) => {
  const each = (make) => frames && Object.fromEntries(LANGUAGES.map((language) => [language, Object.fromEntries(ONLY.map((size) => [size, make(language, size)]))]));
  fs.writeFileSync(path.join(out, "site.json"), `${JSON.stringify({ id, version, root: `g/${id}/`, script: `g/${id}/gallery.js`, first: each((language, size) => `g/${id}/first.${language}.${size}.html`), acts: acts && Object.fromEntries(LANGUAGES.map((language) => [language, Object.fromEntries(Object.keys(samples[language].acts ?? {}).map((act) => [act, Object.fromEntries(Object.keys(acts[language] ?? {}).map((size) => [size, `g/${id}/act.${language}.${act}.${size}.html`]))]))])), frames: each((language, size) => frames[language][size].facts), noscript: Object.fromEntries(LANGUAGES.map((language) => [language, words[language].noscript])) }, null, 2)}\n`);
  fs.writeFileSync(path.join(out, "index.html"), fs.readFileSync(path.join(here, "browser", "try.html"), "utf8").replaceAll("%BASE%", base).replaceAll("%ROOT%", `${base}g/${id}/`).replace("%NOSCRIPT%", words.en.noscript));
  fs.writeFileSync(path.join(out, "404.html"), "<!doctype html><meta charset=utf-8><title>Not found</title>Not found");
  fs.writeFileSync(path.join(out, ".nojekyll"), "");
};
let stills = {};
if (!plain) {
  page("new");
  const taken = (stills = await firstFrames({ out, base, languages: LANGUAGES, sizes: ONLY, theme: THEME }));
  for (const [language, sizes] of Object.entries(taken.frames)) for (const [size, { html }] of Object.entries(sizes)) write(`first.${language}.${size}.html`, html);
  for (const [language, sizes] of Object.entries(taken.acts)) for (const [size, acts] of Object.entries(sizes)) for (const [act, html] of Object.entries(acts)) write(`act.${language}.${act}.${size}.html`, html);
  // The packs, in the order in which their files are wanted: where the acts come to rest first, for one who scrolls on before the window is live, or whose line is slow (what they add is
  // small, being so like each other; the one with a photograph in it is not); then the server; the editor, the largest, which the page asks for last, at the end.
  const still = (language) => Object.keys(taken.acts[language].wide).map((act) => `act.${language}.${act}.wide.html`).filter((name) => fs.statSync(path.join(made, name)).size < 300e3);
  const early = Object.fromEntries(LANGUAGES.map((language) => { const late = (name) => name.startsWith("app/browser-pages/"); const all = taken.early[language]; return [language, [...still(language), "server.js", `disk.${language}.json`, ...all.filter((name) => !late(name)), ...all.filter(late)]]; }));
  for (const [pack, lists] of [["start", early], ["acts", taken.ahead]]) for (const [language, names] of Object.entries(lists)) write(`${pack}.${language}.zst`, packOf(made, names));
  write("gallery.js", await small("gallery", "esm", facts({ EARLY: JSON.stringify(early), AHEAD: JSON.stringify(taken.ahead), FIRST: "true" })));
}
const id = finish();
page(id, stills);

const at = path.join(out, "g", id);
const size = (name) => { const bytes = fs.readFileSync(path.join(at, name)); return `${name} ${Math.round(bytes.length / 1024)} KB, gzip ${Math.round(gzipSync(bytes, { level: 9 }).length / 1024)} KB`; };
for (const name of ["server.js", "later.js", "gallery.js", ...LANGUAGES.map((language) => `disk.${language}.json`), ...(plain ? [] : LANGUAGES.flatMap((language) => [`start.${language}.zst`, `acts.${language}.zst`, ...ONLY.map((size) => `first.${language}.${size}.html`)]))]) console.log(`  ${size(name)}`);
console.log(`built ${version} into ${out} (g/${id})`);
if (Object.keys(NOT_HERE).length) console.log(`not on the site: ${Object.entries(NOT_HERE).map(([name, why]) => `${path.basename(name)} (${why})`).join("; ")}`);
