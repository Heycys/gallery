import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import ts from "typescript";
import { createRequire } from "node:module";
import EN from "../../src/shared/i18n/en.mjs";
import { inLanguage } from "../../src/shared/i18n/index.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// What Gallery copies for an Agent says it in the UI's language (设置 › 语言; the user's of 2026-12-16: “复制批注的内容要和用户在gallery设置的对应
// 的语言对齐……其他的这种复制给agent看的文字也一样的道理”; docs/workbench.md, 设置 › 语言): a sentence or a prompt in
// Chinese while the UI is Chinese and in English while it is English, the reader's own things in it (a path, a name, a page's title) as they
// are. Each place of the workbench and of a page that puts such words on the clipboard, run as it runs (its own module, the shared t() of
// src/shared/i18n/ it speaks through, set to one language and to the other with inLanguage):
//   - the workbench (bundled here, every import but the UI's words a stub: the module's own code alone): 设置 › 安装 Skill…'s prompt
//     (SkillInstall.tsx skillPrompt), the empty workspace's 跟 Agent 说 (ReportView.tsx EmptyWorkspace, drawn by React as it shows it),
//     the migration cards' 复制给 Agent 的话 (migration/sentences.ts: each state's), 添加文件夹…'s and the old documents' (commands.ts
//     copyMigrationText, what it writes to the clipboard);
//   - a page (in jsdom): a custom page's first-open note and a blank page's (board/hint.mjs showHint, showBlank: the sentence shown and
//     what its 复制 writes).
// A copied reference of lines (src/shared/line-reference.mjs) and a host's quote (src/shared/host-quote.mjs) are held in both languages by
// tests/unit/line-reference.mjs and tests/unit/host-quote.mjs; the notes' 复制批注 by tests/unit/annotations.mjs and md-notes-copy.mjs; the
// pages' own in the browser by tests/browser/scenarios/agent-copy-language.mjs (the text page's 复制引用给 Agent, an old document's line,
// the sidebar's 复制给 Agent 的话, 安装 Skill…'s 复制).

const HAN = /[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/u;
/** `text` holds no Chinese (nor Chinese punctuation) but what `own` says (the reader's own words: a path, a name). */
const english = (text, ...own) => {
  let left = text;
  for (const words of [...own].sort((a, b) => b.length - a.length)) left = left.split(words).join(""); // the longest first: a name inside a path
  return !HAN.test(left);
};
const zh = (run) => inLanguage("zh", run);
// The one toast of a sentence copied for an Agent, every place's (docs/workbench.md, 设置 › 语言).
const ONE_TOAST = "已复制，交给 Agent 就行";
const en = (run) => inLanguage("en", run);

// ---------- the workbench's modules, each bundled alone ----------

const require = createRequire(import.meta.url);
const I18N = path.join(projectRoot, "src/shared/i18n/index.mjs");
// A stub of what a module imports: each name it imports from there (and `default`) a function that returns itself, whose every property
// is itself, so that the module's top-level code (createStore(…), a constant made of another module's) runs.
const STUB = `const stub = new Proxy(function () {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => "" : key === Symbol.iterator ? function* () {} : key === "then" ? undefined : stub), apply: () => stub, construct: () => stub });`;
// The names `text` (a module's source) imports from `from`: its named imports, those it reads of a namespace import, a default.
function namesFrom(text, from, name) {
  const names = new Set();
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, /\.tsx$/.test(name) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const spaces = new Set();
  for (const node of source.statements) {
    const specifier = (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : null;
    if (specifier !== from) continue;
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      if (clause?.name) names.add("default");
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const each of bindings.elements) names.add((each.propertyName ?? each.name).text);
      if (bindings && ts.isNamespaceImport(bindings)) spaces.add(bindings.name.text);
    } else if (node.exportClause && ts.isNamedExports(node.exportClause)) for (const each of node.exportClause.elements) names.add((each.propertyName ?? each.name).text);
  }
  if (spaces.size) {
    const visit = (node) => {
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && spaces.has(node.expression.text)) names.add(node.name.text);
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return names;
}
/**
 * The module `file` (of src/workbench/app) bundled with its imports stubbed, but the UI's words (the very module the test speaks through:
 * imported as itself, so that inLanguage is the module's) and the ones `real` names (React, and its own of the workbench a function needs),
 * `more` appended to its source (to name a function it does not export). The module's exports, as an import gives them.
 */
async function isolated(file, { real = [], more = "" } = {}) {
  const full = path.join(projectRoot, "src/workbench/app", file);
  const source = `${fs.readFileSync(full, "utf8")}\n${more}`;
  const keep = (args) => real.some((name) => (name instanceof RegExp ? name.test(args.path) : args.path === name || args.path.endsWith(`/${name}`)));
  const plugin = {
    name: "isolate",
    setup(on) {
      on.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === "entry-point") return null;
        if (/i18n\/index\.mjs$/.test(args.path)) return { path: pathToFileURL(I18N).href, external: true };
        // React as itself (Node loads it, as the test does: one React, its hooks the renderer's); a module of the workbench's own bundled.
        if (/^react(\/jsx-runtime)?$/.test(args.path) && keep(args)) return { path: pathToFileURL(require.resolve(args.path)).href, external: true };
        if (keep(args)) return null;
        const importer = args.importer && fs.existsSync(args.importer) ? args.importer : full;
        const names = namesFrom(importer === full ? source : fs.readFileSync(importer, "utf8"), args.path, importer);
        if (args.path === "react/jsx-runtime") for (const name of ["jsx", "jsxs", "Fragment"]) names.add(name); // what JSX is made of
        return { path: `${args.path}?${[...names].sort().join(",")}`, namespace: "stub", pluginData: { names } };
      });
      on.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
        const names = [...(args.pluginData?.names ?? [])].filter((name) => name !== "default");
        return { contents: `${STUB}\n${names.map((name) => `export const ${name} = stub;`).join("\n")}\nexport default stub;`, loader: "js" };
      });
    },
  };
  const loader = full.endsWith(".tsx") ? "tsx" : "ts";
  const bundled = await build({
    stdin: { contents: source, resolveDir: path.dirname(full), loader, sourcefile: path.basename(full) },
    bundle: true, platform: "node", format: "esm", write: false, logLevel: "silent", plugins: [plugin], jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env.DEV": "false" },
  });
  return import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);
}

// What the workbench writes to the clipboard (navigator.clipboard.writeText), caught.
const clipboard = { written: [] };
const clipboardWas = Object.getOwnPropertyDescriptor(globalThis.navigator, "clipboard");
Object.defineProperty(globalThis.navigator, "clipboard", { configurable: true, value: { writeText: async (text) => { clipboard.written.push(text); }, write: async () => {} } });

// 设置 › 安装 Skill…: the prompt names the command, in either language; nothing else of it is Chinese in English.
{
  const { skillPrompt } = await isolated("features/preferences/SkillInstall.tsx", { more: "export { skillPrompt };" });
  const command = 'node "D:\\工具\\gallery\\src\\cli\\bin.mjs"';
  const request = "请用本机已有的 Gallery 为我安装 Skill，装好后告诉我版本号。";
  assert.match(EN[request], /install the Gallery Skill for me .*tell me the installed version/);
  for (const cli of [command, "gallery", "npx -y @heycys/gallery@^0.5.0"]) {
    const exact = `${cli} skill install`;
    for (const [lang, text] of [[zh, request], [en, EN[request]]]) {
      const words = lang(() => skillPrompt(cli));
      assert.deepEqual(words, { request: text, exact, prompt: `${text}\n\`${exact}\`` });
      if (lang === en) assert.ok(english(words.prompt, cli), "English except the user's command path");
    }
  }
  assert.equal(zh(() => skillPrompt("")).prompt, "", "loading never offers an incomplete command");
}

// The empty workspace's 跟 Agent 说, drawn as the workbench draws it (its sentence is the one its 复制 writes: the same const).
{
  const { EmptyWorkspace } = await isolated("features/report/ReportView.tsx", { real: [/^react(\/jsx-runtime)?$/], more: "export { EmptyWorkspace };" });
  const { createElement } = await import(pathToFileURL(require.resolve("react")).href);
  const { renderToStaticMarkup } = await import(pathToFileURL(require.resolve("react-dom/server")).href);
  const sayOf = (html) => /<div class="report-blank-say"><span>([^<]*)<\/span>/.exec(html)?.[1] ?? null;
  const shownZh = zh(() => renderToStaticMarkup(createElement(EmptyWorkspace)));
  assert.equal(sayOf(shownZh), "用 Gallery 写一份周报：这周做了什么，下周打算做什么。", shownZh);
  const shownEn = en(() => renderToStaticMarkup(createElement(EmptyWorkspace)));
  assert.equal(sayOf(shownEn), EN["用 Gallery 写一份周报：这周做了什么，下周打算做什么。"], shownEn);
  assert.ok(english(sayOf(shownEn)) && /Use Gallery/.test(sayOf(shownEn)), "English: it names Gallery, nothing Chinese");
  assert.ok(english(shownEn.replace(/<[^>]+>/g, " ")), `the card around it English too: ${shownEn}`);
}

// The migration cards' 复制给 Agent 的话: each state's sentence, the source's name and path, the migration's id as they are.
{
  const { discoverWorkspaceSentence, discoverFolderSentence, sentenceOf, reportSentence } = await isolated("features/migration/sentences.ts", { real: ["state/migration"] });
  const name = "旧的周报";
  const root = "D:\\文档\\旧的周报";
  const id = "m-20261216t010203z-ab12";
  const migration = (status, more = {}) => ({ id, status, sources: [{ name, root }], next: { action: "status" }, ...more });
  const cases = [
    ["discovered workspace", () => discoverWorkspaceSentence(name, root), "用 gallery migrate 把旧版工作区「旧的周报」"],
    ["discovered documents", () => discoverFolderSentence(root), "用 gallery migrate 把「D:\\文档\\旧的周报」里的旧版 Gallery 文档"],
    ["planned", () => sentenceOf(migration("planned")), "计划没问题，开始迁移「旧的周报」"],
    ["planned, another committing", () => sentenceOf(migration("planned", { next: { action: "run", id: "m-other" } })), "先把迁移 m-other 做完"],
    ["planned, documents that cannot go", () => sentenceOf(migration("planned", { blocked: { code: "problems" } })), "「旧的周报」里有文档迁不了"],
    ["planned, blocked", () => sentenceOf(migration("planned", { blocked: { code: "busy" } })), "「旧的周报」的计划被挡住了"],
    ["paused", () => sentenceOf(migration("paused")), "「旧的周报」的迁移暂停了。用 gallery migrate --status"],
    ["paused, to plan again", () => sentenceOf(migration("paused", { next: { action: "replan" } })), "「旧的周报」的迁移暂停了。请重新验证计划"],
    ["failed", () => sentenceOf(migration("failed")), "「旧的周报」的迁移出错了"],
    ["done", () => sentenceOf(migration("done")), "「旧的周报」的迁移我确认没问题了，用 gallery migrate 清理它的备份"],
    ["done, things in the backup alone", () => sentenceOf(migration("done", { result: { backupOnly: 2 } })), "先用 gallery migrate --clear"],
    ["its report", () => reportSentence(migration("done")), "「旧的周报」迁移完了。请用 gallery migrate --status"],
    ["its report, things not carried", () => reportSentence(migration("done", { result: { notTaken: 3 } })), "有 3 样没带过来"],
  ];
  for (const [what, make, start] of cases) {
    const said = zh(make);
    assert.ok(said.includes(start), `${what}, Chinese: ${said}`);
    const words = en(make);
    assert.notEqual(words, said, `${what}: English is another sentence`);
    assert.ok(english(words, name, root), `${what}, English: nothing Chinese but the source's name and path: ${words}`);
    assert.ok(/gallery migrate/.test(words), `${what}, English: the command named as it is: ${words}`);
  }
}

// 添加文件夹…'s and a folder's old documents' 复制给 Agent 的话 (commands.ts copyMigrationText): what it writes to the clipboard.
{
  const { copyMigrationText } = await isolated("workspace/commands.ts");
  const root = "D:\\文档\\旧文件夹";
  clipboard.written = [];
  zh(() => copyMigrationText(root));
  en(() => copyMigrationText(root));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(clipboard.written[0], `用 gallery migrate 把「${root}」里的旧版 Gallery 文档迁移成新格式，先给我看计划。`);
  assert.equal(clipboard.written[1], EN["用 gallery migrate 把「{0}」里的旧版 Gallery 文档迁移成新格式，先给我看计划。"].replace("{0}", root));
  assert.ok(english(clipboard.written[1], root), clipboard.written[1]);
}

// ---------- a page's: a custom page's notes (board/hint.mjs) ----------
{
  const dom = new JSDOM('<!doctype html><html><head></head><body><main class="gallery-page"></main></body></html>', { url: "http://127.0.0.1:8080/generated/home.html", pretendToBeVisual: true });
  const NAMES = ["window", "document", "Node", "Element", "HTMLElement", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "CSS", "MutationObserver", "ResizeObserver"];
  const saved = new Map(NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const name of NAMES) {
    if (name === "window") globalThis.window = dom.window;
    else if (dom.window[name] !== undefined) globalThis[name] = typeof dom.window[name] === "function" && !/^[A-Z]/.test(name) ? dom.window[name].bind(dom.window) : dom.window[name];
  }
  dom.window.focus = () => {};
  try {
    const { showBlank, showHint } = await import("../../src/editor/page/board/hint.mjs");
    const copiedOf = async (note) => {
      clipboard.written = [];
      note.querySelector(".ge-home-hint-copy").dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 10));
      return clipboard.written.at(-1) ?? null;
    };
    for (const [what, show, title, start] of [
      ["the first-open note", (map) => showHint(map, { hosted: true }), "首页", "用 Gallery 在「首页」这一页加一张卡片"],
      ["a blank page", (map) => showBlank(map), "灵感", "用 Gallery 把「灵感」这个自定义页写出来"],
    ]) {
      for (const language of ["zh", "en"]) {
        dom.window.document.querySelector("main").replaceChildren();
        const note = inLanguage(language, () => show({ slug: "home", token: "x", hint: true, blank: true, title }));
        assert.ok(note, `${what}: shown`);
        const shown = note.querySelector(".ge-home-hint-say span").textContent;
        const around = note.textContent; // (before 复制: what it says after is said later, out of inLanguage's run, as a page speaks one language throughout)
        const copied = await copiedOf(note);
        assert.equal(copied, shown, `${what} (${language}): its 复制 writes the sentence shown`);
        // Its toast the one every copy for an Agent says (the visual check of 2026-12-16: this one said 已复制这句话，发给 Agent 就行).
        const toast = dom.window.document.querySelector(".ge-toast")?.textContent ?? "";
        assert.ok(toast === ONE_TOAST || toast === EN[ONE_TOAST], `${what} (${language}): its toast ${ONE_TOAST}: ${toast}`);
        if (language === "zh") assert.ok(shown.startsWith(start), `${what}, Chinese: ${shown}`);
        else {
          assert.ok(/^Use Gallery/.test(shown) && shown.includes(`“${title}”`) && english(shown, title), `${what}, English: names Gallery and the page, nothing else Chinese: ${shown}`);
          assert.ok(english(around, title), `${what}, English: the note around it too: ${around}`);
        }
      }
    }
  } finally {
    // (The globals as they were: the units run one after another in one process, tests/unit/run.mjs.)
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    dom.window.close();
  }
}

// One toast for one act: no place says another (the empty workspace and a custom page said 已复制这句话，发给 Agent 就行 until 2026-12-16),
// and each of the workbench's places that copy for an Agent says this one.
assert.ok(!Object.hasOwn(EN, "已复制这句话，发给 Agent 就行") && Object.hasOwn(EN, ONE_TOAST), "en.mjs: one entry for the toast");
for (const file of ["src/workbench/app/features/report/ReportView.tsx", "src/workbench/app/features/migration/sentences.ts", "src/workbench/app/workspace/commands.ts", "src/workbench/app/features/preferences/SkillInstall.tsx", "src/editor/page/board/hint.mjs", "src/editor/page/folder-page.mjs"]) {
  const text = fs.readFileSync(path.join(projectRoot, file), "utf8");
  assert.ok(text.includes(`t('${ONE_TOAST}')`) || text.includes(`t("${ONE_TOAST}")`), `${file}: says ${ONE_TOAST}`);
  assert.ok(!text.includes("已复制这句话"), `${file}: no other toast for it`);
}

// Every sentence above has its English (tests/unit/i18n.mjs holds every t() literal to one; these are the ones copied for an Agent).
for (const key of ["用 Gallery 写一份周报：这周做了什么，下周打算做什么。", "用 Gallery 在「{0}」这一页加一张卡片，记我每天喝了几杯水。别动我摆好的卡片。", "用 Gallery 把「{0}」这个自定义页写出来：放上我这周的待办，和离月底还有几天。", "用 gallery migrate 把「{0}」迁移成单个 .html，先给我看计划。"]) {
  assert.ok(Object.hasOwn(EN, key) && english(String(EN[key]).replace("{0}", "")), `${key}: its English, nothing Chinese in it`);
}

if (clipboardWas) Object.defineProperty(globalThis.navigator, "clipboard", clipboardWas);
else delete globalThis.navigator.clipboard;
console.log("agent copy language: ok");
