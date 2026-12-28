import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { FORMATS, PREVIEWS, bareName, extensionsOf, formatById, formatOf, languageOf, rowNamed } from "../../src/shared/format-rows.mjs";
import * as registry from "../../src/formats/registry.mjs";
import { LIMITS } from "../../src/formats/xlsx/index.mjs";
import { TEXT_LANGUAGES, TEXT_LANGUAGE_NAMES, TEXT_LANGUAGE_PACKAGES } from "../../src/shared/surface-languages.mjs";
import { SURFACE_LANGUAGES } from "../../src/render/surface-build.mjs";
import { HIDEABLE_FORMATS } from "../../src/shared/folders.mjs";
import { NEW_FORMATS, NEW_KINDS } from "../../src/shared/new-kinds.mjs";
import { EXTENSION_OF } from "../../src/shared/conversions.mjs";
import { TEXT_PLUGINS, TEXT_TIERED } from "../../src/server/folder-text.mjs";
import { TEXT_FORMATS } from "../../src/server/folder-scan.mjs";
import { SAFE_EXTENSIONS } from "../../src/workbench/external-editor.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// The format rows' description (src/shared/format-rows.mjs; docs/folders.md "Formats"): every row says each of its fields (group,
// views, newKind, language, open, register, index, large, hideable) with a value of its kind; the lists that were written out by
// hand in several places now made of the rows, each held to what it was (the hideable formats, the kinds of 新建, a conversion's
// extension, the text surface's formats and their tiers, the plain text formats of a count, the desktop app's extensions); the
// languages of the text surface held to one table (src/shared/surface-languages.mjs), the surface's chunks
// (src/render/surface-build.mjs), its loaders (src/editor/surface/index.mjs) and their modules, each loader giving a language;
// languageOf, rowNamed and bareName. Which program opens a file outside Gallery (open.external) is tests/unit/external-editor.mjs's.

const GROUPS = ["document", "data", "text", "config", "code"];
const VIEWS = ["document", "source", "page", "table", "raw", "text"];
const LARGE = ["raw", "view", "window", "tiers", null];
// The surface's own packages (src/render/surface-build.mjs PACKAGES, before its languages').
const OWN = ["@codemirror/state", "@codemirror/view", "@codemirror/commands", "@codemirror/search", "@codemirror/language", "@codemirror/lint", "@lezer/highlight"];

// ---------- every row described ----------
{
  assert.equal(FORMATS, registry.FORMATS, "the registry's rows are these");
  assert.equal(registry.formatOf, formatOf);
  assert.deepEqual(FORMATS.map((row) => row.id), ["markdown", "gallery-html", "web-html", "xlsx", "csv", "json", "jsonl", "yaml", "text", "latex", "code", "gallery-legacy"], "twelve rows, in this order");
  for (const row of FORMATS) {
    const at = row.id;
    assert.ok(Object.isFrozen(row), `${at}: frozen`);
    assert.ok(GROUPS.includes(row.group), `${at}: group`);
    assert.ok(Array.isArray(row.views) && row.views.length > 0 && row.views.every((view) => VIEWS.includes(view)) && new Set(row.views).size === row.views.length, `${at}: views`);
    if (row.newKind === false) assert.ok(true);
    else {
      assert.ok(row.newKind && Array.isArray(row.newKind.extensions) && row.newKind.extensions.length > 0, `${at}: newKind's extensions`);
      assert.ok(row.newKind.extensions.every((extension) => (row.match.extensions ?? []).includes(extension)), `${at}: a new file's extensions are the row's`);
      assert.equal(typeof row.newKind.titled, "boolean", `${at}: newKind.titled`);
    }
    const languages = row.language === null ? [] : typeof row.language === "string" ? [row.language] : Object.values(row.language);
    assert.ok(row.language === null || languages.length > 0, `${at}: language`);
    for (const language of languages) assert.ok(TEXT_LANGUAGE_NAMES.includes(language), `${at}: ${language} is a language of the surface's table`);
    assert.ok(row.open && ["system", "configured", "none"].includes(row.open.external) && typeof row.open.desktop === "boolean" && typeof row.open.associate === "boolean", `${at}: open`);
    assert.ok(["scan", "open"].includes(row.register), `${at}: register`);
    assert.ok(["full", "name", "none"].includes(row.index), `${at}: index`);
    assert.ok(LARGE.includes(row.large), `${at}: large`);
    assert.equal(typeof row.hideable, "boolean", `${at}: hideable`);
    assert.equal(formatById(at), row);
  }
  // What each row is today (the pass that brought these fields changed nothing a reader sees).
  const today = Object.fromEntries(FORMATS.map((row) => [row.id, [row.group, row.views.join("+"), row.newKind ? row.newKind.extensions.join(" ") : "-", row.open.external, row.open.desktop, row.large]]));
  assert.deepEqual(today, {
    markdown: ["document", "document+source", ".md .markdown", "system", true, "raw"],
    "gallery-html": ["document", "document+source", ".html .htm", "system", true, "view"],
    "web-html": ["document", "page+source", "-", "system", true, "view"],
    csv: ["data", "table+raw", ".csv", "system", true, "window"],
    jsonl: ["data", "table+raw", ".jsonl", "system", true, "window"],
    xlsx: ["data", "table", ".xlsx", "system", true, "view"],
    text: ["text", "text", ".txt", "system", true, "tiers"],
    json: ["config", "text", ".json", "system", true, "tiers"],
    yaml: ["config", "text", ".yaml .yml", "system", true, "tiers"],
    latex: ["text", "text", ".tex", "configured", true, "tiers"],
    code: ["code", "text", "-", "configured", true, "tiers"],
    "gallery-legacy": ["document", "page", "-", "system", false, null],
  });
}

// ---------- a workbook's edit, judged by the file ----------
{
  // The switch (`cells`) as it is, on: a workbook of at most its size is changed (the rest of what may keep it is asked of its bytes:
  // src/server/sheet-writes.mjs).
  const row = formatById("xlsx");
  const can = (own, size) => registry.formatAdapter(own).capabilities({ size }).edit;
  assert.deepEqual([row.cells, row.limits.edit], [true, LIMITS.EDIT_FILE]);
  assert.match(can({ ...row, cells: false }, 1000), /^read only/, "off: none is");
  assert.equal(can(row, row.limits.edit), true);
  assert.match(can(row, row.limits.edit + 1), /larger than 52428800 bytes/);
  assert.match(registry.formatAdapter(row).capabilities({ size: 1 }).history, /^none/, "no versions of it kept");
}

// ---------- the lists made of the rows, each what it was ----------
{
  assert.deepEqual(HIDEABLE_FORMATS, ["markdown", "web-html", "xlsx", "csv", "json", "jsonl", "yaml", "text", "latex", "image", "pdf", "audio", "video"], "the formats a folder may hide (no code file: the column never lists one)");
  assert.deepEqual(NEW_FORMATS, ["gallery-html", "markdown", "xlsx", "csv", "json", "jsonl", "yaml", "text", "latex"], "the kinds of 新建");
  assert.deepEqual(NEW_KINDS.map((kind) => [kind.id, kind.extension, String(kind.name), kind.titled]), [
    ["gallery-html", ".html", "/(?:\\.html|\\.htm)$/i", true],
    ["markdown", ".md", "/(?:\\.md|\\.markdown)$/i", true],
    ["xlsx", ".xlsx", "/(?:\\.xlsx)$/i", false],
    ["csv", ".csv", "/(?:\\.csv)$/i", false],
    ["json", ".json", "/(?:\\.json)$/i", false],
    ["jsonl", ".jsonl", "/(?:\\.jsonl)$/i", false],
    ["yaml", ".yaml", "/(?:\\.yaml|\\.yml)$/i", false],
    ["text", ".txt", "/(?:\\.txt)$/i", false],
    ["latex", ".tex", "/(?:\\.tex)$/i", false],
  ]);
  for (const kind of NEW_KINDS) assert.ok(typeof kind.refusal === "string" && kind.refusal.length > 0, `${kind.id}: its refusal said`);
  assert.deepEqual({ ...EXTENSION_OF }, { "gallery-html": ".html", markdown: ".md", csv: ".csv", jsonl: ".jsonl", xlsx: ".xlsx", text: ".txt", json: ".json", yaml: ".yaml", latex: ".tex" }, "a conversion's extension (a .tex none converts into: no conversion names it)");
  assert.deepEqual(Object.keys(TEXT_PLUGINS), ["json", "yaml", "text", "latex", "code"], "the text surface's formats");
  const { language: codeLanguage, ...code } = TEXT_PLUGINS.code;
  const { language: latexLanguage, ...latex } = TEXT_PLUGINS.latex;
  assert.deepEqual(latex, { edit: true, wrap: true }, "a LaTeX source: edited, wrapped, its language by its extension");
  assert.equal(latexLanguage, formatById("latex").language, "the row's language table");
  assert.deepEqual({ ...TEXT_PLUGINS, latex: undefined, code: undefined }, {
    text: { edit: true, language: null, wrap: true },
    json: { edit: true, language: "lang-json", wrap: true, tree: true },
    yaml: { edit: true, language: "lang-yaml", wrap: true, kind: "yaml" },
    latex: undefined,
    code: undefined,
  });
  assert.deepEqual(code, { edit: true, wrap: true }, "a code file: edited, wrapped, its language by its name");
  assert.equal(codeLanguage, formatById("code").language, "the row's language table");
  assert.deepEqual([...TEXT_TIERED], ["json", "yaml", "text", "latex", "code"], "the tiered ones");
  assert.deepEqual([...TEXT_FORMATS], ["json", "yaml", "text", "latex"], "the plain text formats a scan lists and a count tells (no code file: no scan lists one)");
  // The desktop app's (CommonJS, its list written out: held to the rows whose open.desktop is true, the formats' and the previews'
  // (a picture, a PDF, a sound, a video: only looked at, docs/folders.md "Previews"), as tests/unit/desktop-open.mjs holds them).
  const desktopRows = [...FORMATS, ...PREVIEWS].filter((row) => row.open.desktop);
  const open = createRequire(import.meta.url)("../../desktop/main/open.cjs");
  assert.deepEqual([...open.EXTENSIONS].sort(), [...new Set(extensionsOf(desktopRows))].sort(), "open.cjs's extensions");
  assert.deepEqual([...open.NAMES].sort(), desktopRows.flatMap((row) => (row.match.names ?? []).map((name) => name.toLowerCase())).sort(), "open.cjs's whole names");
  // Each extension of a row opened by the system's own program has been looked over.
  for (const extension of extensionsOf(FORMATS.filter((row) => row.open.external === "system"))) assert.ok(SAFE_EXTENSIONS.includes(extension), extension);
}

// ---------- the languages of the text surface: one table ----------
{
  assert.deepEqual(TEXT_LANGUAGE_NAMES, TEXT_LANGUAGES.map((each) => each.name));
  assert.equal(new Set(TEXT_LANGUAGE_NAMES).size, TEXT_LANGUAGE_NAMES.length, "each once");
  assert.ok(TEXT_LANGUAGE_NAMES.every((name) => /^lang-[a-z]+$/.test(name)), "lang-<name>");
  assert.deepEqual(SURFACE_LANGUAGES, TEXT_LANGUAGE_NAMES, "the surface's chunks: the table's");
  const manifest = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));
  for (const name of TEXT_LANGUAGE_PACKAGES) assert.ok(manifest.devDependencies?.[name], `${name}: a package of the repository`);
  for (const { name, packages } of TEXT_LANGUAGES) {
    const file = path.join(projectRoot, "src", "editor", "surface", `${name}.mjs`);
    assert.ok(fs.existsSync(file), `${name}: its module`);
    const source = fs.readFileSync(file, "utf8");
    for (const imported of source.matchAll(/from "(@[^"/]+\/[^"/]+)/g)) assert.ok(packages.includes(imported[1]) || OWN.includes(imported[1]), `${name} imports ${imported[1]}, a package its row names (or the surface's own)`);
  }
  const surface = await import("../../src/editor/surface/index.mjs");
  assert.deepEqual(surface.LANGUAGE_NAMES, TEXT_LANGUAGE_NAMES, "loadLanguage's: the table's");
  for (const name of TEXT_LANGUAGE_NAMES) assert.ok(await surface.loadLanguage(name), `${name}: loaded, a language`);
  for (const name of [null, undefined, "", "json", "yaml", "lang-nope", "toString", "__proto__", "constructor"]) assert.equal(await surface.loadLanguage(name), null, `${String(name)}: none`);
  assert.equal(surface.languageBase("lang-yaml").length, 2, "YAML's gutter and spaces for a tab");
  assert.deepEqual(surface.languageBase("lang-json"), []);
  assert.deepEqual(surface.languageBase("lang-latex"), [], "TeX keeps its tabs: no spaces for a tab");
}

// ---------- languageOf, rowNamed, bareName ----------
{
  assert.equal(languageOf(formatById("json"), "a.json"), "lang-json");
  assert.equal(languageOf(formatById("text"), "a.txt"), null);
  const mapped = { language: { ".ts": "lang-typescript", ".tsx": "lang-tsx", Dockerfile: "lang-dockerfile" } };
  assert.equal(languageOf(mapped, "a.TS"), "lang-typescript", "by the extension, in any case");
  assert.equal(languageOf(mapped, "b.tsx"), "lang-tsx");
  assert.equal(languageOf(mapped, "Dockerfile"), "lang-dockerfile", "by the whole name");
  assert.equal(languageOf(mapped, "c.js"), null);
  assert.equal(languageOf(null, "a.json"), null);
  assert.equal(rowNamed(formatById("markdown"), "A.MD"), true);
  assert.equal(rowNamed(formatById("markdown"), "a.mdx"), false);
  assert.equal(rowNamed(formatById("gallery-legacy"), "doc.html"), false, "a folder's row names no file");
  const named = { match: { names: ["Dockerfile", "Makefile"] } };
  assert.equal(rowNamed(named, "dockerfile"), true, "a whole name, in any case");
  assert.equal(rowNamed(named, "Dockerfile.bak"), false);
  assert.equal(formatOf("a.json").id, "json");
  assert.equal(formatOf("a.html").id, "web-html", "a .html by its name: a plain page's until its head is read (gallery-html is declared)");
  for (const name of ["x.js", "x.ts", "x.toml", "x.xml", "Dockerfile", "makefile", ".gitignore", "a.d.ts", "X.PY", "a.cc", "a.hxx", "build.gradle.kts", "a.psd1", "a.pm", "a.groovy", "a.properties", "a.rake", "a.gemspec", "Gemfile", "gemfile", "Rakefile"]) assert.equal(formatOf(name).id, "code", `${name}: a code file`);
  for (const name of ["x.exe", "x.svg", "x.png", "noext", "Dockerfile.bak", "gitignore", "x.js.map", "", "Gemfile.lock", "Rakefile.bak", "x.kts.bak"]) assert.equal(formatOf(name), null, `${name}: no row`);
  // A code file's language: by its extension, or its whole name; the others plain.
  const codeRow = formatById("code");
  for (const [name, language] of [["a.js", "lang-javascript"], ["a.mjs", "lang-javascript"], ["a.cjs", "lang-javascript"], ["a.jsx", "lang-jsx"], ["a.ts", "lang-typescript"], ["a.mts", "lang-typescript"], ["a.tsx", "lang-tsx"], ["a.py", "lang-python"], ["a.sh", "lang-shell"], ["a.bash", "lang-shell"], ["a.sql", "lang-sql"], ["a.css", "lang-css"], ["a.scss", "lang-css"], ["a.less", "lang-css"], ["a.xml", "lang-xml"], ["Dockerfile", "lang-dockerfile"], ["dockerfile", "lang-dockerfile"], ["a.go", "lang-go"], ["a.ps1", "lang-powershell"], [".editorconfig", "lang-ini"], [".npmrc", "lang-ini"], ["a.cc", "lang-cpp"], ["a.cxx", "lang-cpp"], ["a.hh", "lang-cpp"], ["a.hxx", "lang-cpp"], ["a.kts", "lang-kotlin"], ["build.gradle.kts", "lang-kotlin"], ["a.psd1", "lang-powershell"], ["a.pm", "lang-perl"], ["a.groovy", "lang-groovy"], ["a.properties", "lang-ini"], ["a.rake", "lang-ruby"], ["a.gemspec", "lang-ruby"], ["Gemfile", "lang-ruby"], ["gemfile", "lang-ruby"], ["Rakefile", "lang-ruby"], ["Makefile", null], [".gitignore", null], ["a.php", null], ["a.bat", null], ["a.cfg", null], ["a.conf", null]]) assert.equal(languageOf(codeRow, name), language, `${name}: ${language}`);
  assert.ok(Object.values(codeRow.language).every((language) => TEXT_LANGUAGE_NAMES.includes(language)), "every language a code file gets has its chunk");
  assert.ok(codeRow.match.extensions.every((extension) => /^\.[a-z0-9]+$/.test(extension)), "extensions lower case, with the dot");
  assert.equal(codeRow.register, "open", "never listed by a scan");
  assert.equal(codeRow.index, "name", "found by its name alone");
  assert.equal(codeRow.hideable, false);
  assert.equal(codeRow.newKind, false);
  assert.deepEqual(codeRow.open, { external: "configured", desktop: true, associate: false }, "opened outside Gallery by the configured program alone");
  // A LaTeX source: its extensions in any case, its language by its extension (TeX's, a bibliography's, a style's), listed, searched
  // by its words, hidden by 显示哪些格式, made by 新建, opened outside Gallery by the configured program alone but a document and a
  // bibliography (a .sty runs, a Windows .ins is a program's settings); what a compile writes is none of it.
  const latexRow = formatById("latex");
  for (const name of ["paper.tex", "A.TEX", "x.ltx", "my.sty", "my.cls", "pkg.dtx", "pkg.ins", "refs.bib", "REFS.Bib", "plain.bst"]) assert.equal(formatOf(name)?.id, "latex", `${name}: a LaTeX source`);
  for (const name of ["paper.aux", "paper.bbl", "paper.toc", "paper.out", "paper.synctex.gz", "paper.blg", "paper.fls", "paper.pdf"]) assert.equal(formatOf(name), null, `${name}: what a compile writes, no row`);
  assert.equal(formatOf("paper.log").id, "text", "a compile's .log: a text file, as any .log");
  for (const [name, language] of [["a.tex", "lang-latex"], ["A.TEX", "lang-latex"], ["a.ltx", "lang-latex"], ["a.sty", "lang-latex"], ["a.cls", "lang-latex"], ["a.dtx", "lang-latex"], ["a.ins", "lang-latex"], ["a.bib", "lang-bibtex"], ["a.BIB", "lang-bibtex"], ["a.bst", "lang-bst"]]) assert.equal(languageOf(latexRow, name), language, `${name}: ${language}`);
  assert.deepEqual([latexRow.register, latexRow.index, latexRow.hideable, latexRow.large, latexRow.planner, latexRow.textEdit], ["scan", "full", true, "tiers", "text", true]);
  // Outside Gallery: a package, a class, an installer, a style by the configured program alone; a document and a bibliography by the
  // system's own too (its open.system: the LaTeX acceptance's fourth finding, 2026-12-15; tests/unit/external-editor.mjs's). Not one
  // the system offers Gallery for (associate false: the desktop app's list, desktop/main/file-types.json, names no LaTeX source).
  assert.deepEqual(latexRow.open, { external: "configured", system: [".tex", ".ltx", ".bib"], desktop: true, associate: false });
  assert.deepEqual(latexRow.match.extensions.filter((extension) => SAFE_EXTENSIONS.includes(extension)), [".tex", ".ltx", ".bib"], "of a LaTeX source's extensions only a document's and a bibliography's opened by the system's own program");
  for (const [name, bare] of [["笔记.md", "笔记"], ["a.markdown", "a"], ["page.HTML", "page"], ["t.csv", "t"], ["t.tsv", "t"], ["l.jsonl", "l"], ["l.ndjson", "l"], ["n.txt", "n"], ["n.log", "n"], ["c.json", "c"], ["c.yaml", "c"], ["c.YML", "c"], ["x.js", "x.js"], ["paper.tex", "paper"], ["refs.bib", "refs"], ["a.b.md", "a.b"], ["noext", "noext"], ["app.ts", "app.ts"], ["Dockerfile", "Dockerfile"]]) assert.equal(bareName(name), bare, name);
}

console.log("Checked the format rows' description: every row's fields, the lists made of them (hideable, 新建, conversions, the text surface's, a count's, the desktop app's), the text surface's languages held to one table (its chunks, loaders and modules, each loaded), languageOf, rowNamed and bareName.");
