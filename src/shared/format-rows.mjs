import { TEXT_LIMITED_LIMIT } from "./text-tiers.mjs";

// The rows of the format registry (docs/folders.md "Formats"): one description of plain data each, the one place a format is
// said. The server's registry (src/formats/registry.mjs `formats`) makes each row an adapter (its capabilities, its read, its
// plan of an edit); everything else that needs to know of a format by a file's name or by what the row says of it reads this
// module: the folders' settings (src/shared/folders.mjs HIDEABLE_FORMATS), 新建 (src/shared/new-kinds.mjs), the external editor
// (src/workbench/external-editor.mjs), the text surface (src/server/folder-text.mjs, src/editor/surface/, the build of its
// languages: src/render/surface-build.mjs), the scan's counts, a page's untitled name, the workbench's guess of a favorite's
// format. A system imports only itself, src/shared/ and src/core/ (tests/unit/boundaries.mjs), so the rows live here, pure and
// safe in the browser (no import but the text tiers' numbers), and every list of formats elsewhere is made of them.
// desktop/main/open.cjs, a CommonJS module of the app, cannot import it: its EXTENSIONS stay written there, held to the rows
// whose open.desktop is true by tests/unit/desktop-open.mjs (and the
// list of the files the system offers Gallery for, desktop/main/file-types.json, to the rows whose open.associate is true: tests/unit/desktop-assoc.mjs).
//
// A row, what it says (the fields before the descriptions are those the registry's adapters and the runtime have always read):
//   id, label          the format's id ("markdown") and its name
//   match              which files are of it: `extensions` (lower case, with the dot; a file's in any case), `names` (whole
//                      file names, any case: a code file's Dockerfile, Makefile, .gitignore), `declared` (told by
//                      the file's own head, gallery-html: never by its name alone, formatOf passes it by), `layout` and
//                      `pairs` (an old Gallery document: a folder holding one of the pairs of files, never a file's name)
//   family, view       the family of its page (blocks, readonly, table, text) and what shows it (page, sandbox, grid, records,
//                      text, legacy, sheets: a workbook's sheets)
//   edit, limits       whether the block editor edits it and up to what size; the other limits of its kind
//   module, icon       its adapter's module (loaded once a file of it is shown) and the workbench's icon of its row
//   engine | planner   who plans its edits: an edit engine (markdown, html) or a planner (data, text); textEdit, wordEdit
//                      whether a plain text file's text, a plain page's words are edited; cells (a row of bytes') whether the cells of
//                      an Excel workbook are
// The descriptions (what the systems above derive their lists from; `capabilitiesOf` of the registry still says, file by file,
// what it can do: by its size, its encoding, its rights, never by one of these):
//   group              how a list groups it: "document", "data", "config", "text" or "code"
//   views              the views of it that can be chosen, the first the one it opens in ("document" its page, "source" its
//                      raw text read only, "page" a plain page as it is, "table" a data file's table, "raw" its raw lines,
//                      "text" the text surface)
//   newKind            false, or what 新建 makes of it: `extensions` (the first the one a new file gets, those a file named by a
//                      command may end in), `titled` (its first words name the file once)
//   language           the text surface's language for its text: a language of src/shared/surface-languages.mjs ("lang-json"),
//                      an object of them by extension or whole name, or null (plain text)
//   open               `external`: "system" (the system's own program may be asked to open it, its extensions each looked over:
//                      the external editor's SAFE_EXTENSIONS), "configured" (only the program the reader's own config names, never
//                      the system's own: a file a system would run), "none"; `system`: of a "configured" row, the extensions
//                      whose files the system's own program may open all the same (each looked over too: a LaTeX document and its
//                      bibliography, where the row's packages and installers stay "configured"; externalOf says it of a file);
//                      `desktop`: whether the desktop app's 打开文件…, a file dropped on it and the system's 打开方式 take it
//                      `associate` (a boolean every row of FORMATS and of PREVIEWS says): whether the desktop app lists itself among the
//                      programs the system offers for a file of it (Windows's 打开方式 and 默认应用, macOS's 打开方式), a candidate and never
//                      the default: only the formats Gallery shows and edits as themselves say true (a code file, a picture, a PDF,
//                      a sound, a video say false: the system's own program does those better); true needs `desktop` true. The list of
//                      it is desktop/main/file-types.json, made of these rows by desktop/scripts/file-types.mjs and held to them, to the
//                      builder's mac.fileAssociations and to the installer's ProgIDs by tests/unit/desktop-assoc.mjs
//   register           when a file of it gets a record of the FileRegistry: "scan" (the folder's scan lists it) or "open"
//                      (only when it is opened by name)
//   machine            (optional: true on the rows of a plain text file, a JSON and a YAML) whether programs write files of it by the
//                      thousand: in a folder of very many files one of these gets its record only once it is used
//                      (src/server/folder-light.mjs, docs/folders.md "Files used"); the notes' and the tables' rows never say it
//   index              what the search reads of it: "full" (its words), "name" (its name alone), "none"
//   large              what a file past its limits is: "raw" (its raw text, read only), "view" (shown, not edited), "window"
//                      (read a window at a time, edited), "tiers" (the text surface's tiers: src/shared/text-tiers.mjs), null
//   hideable           whether 文件夹设置's 显示哪些格式 may leave it out of a column (a Gallery document never)
//   binary             (optional: on the xlsx row alone of FORMATS) whether its files are bytes, never text: the registry's adapter
//                      of such a row reads it by a read of its own, never its default `source.text()` (src/formats/registry.mjs
//                      throws for one that has none), the server never decodes one as text (its textOf, a command, an export, an
//                      isolated page: docs/folders.md "Excel workbooks") and no route of an edit takes one but a workbook's own; the previews' rows below
//                      all say it
//
// PREVIEWS, below FORMATS: the files Gallery only looks at (a picture, a PDF, a sound, a video: docs/folders.md "Previews"), a second
// table of the same shape that is never one of FORMATS, so that no caller of formatOf (a file opened by itself, the external editor,
// the column's 文档, the index, a write) ever takes one for a document: they are registered nowhere, indexed by their name alone,
// never decoded as text, never written. fileKindOf says which of the two tables a name is of (a format first: a .ts is code).

const frozen = (value) => Object.freeze(value);
const listOf = (...items) => frozen(items);

// The code files (the `code` row below): the extensions it names, the whole names, and the text surface's language of each (one the
// surface has a chunk for: src/shared/surface-languages.mjs; the others none, plain text; a .scss and a .less read as CSS, which
// colors what they share with it; the languages of a Go, a Rust, a Java file and the rest are CodeMirror's legacy modes, calmed:
// src/editor/surface/legacy.mjs; a .php, a .bat, a .cmd, a .cfg, a .conf, a Makefile and the plain names have none: docs/folders.md "Code
// files"). A name of the second list is a file with no extension (or a dot name: a .gitignore has none); the language table
// names such a dot name whole too (.editorconfig, .npmrc: INI's), and a Gemfile and a Rakefile are Ruby's. The extensions after the
// .pl (H2 `code-ext-more`) are the common ones of languages the table already has, read as that language: a .cc .cxx .hh .hxx as C++,
// a .kts as Kotlin, a .psd1 as PowerShell, a .pm as Perl, a .groovy as Groovy, a .properties as INI, a .rake and a .gemspec as Ruby.
const CODE_EXTENSIONS = listOf(".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx", ".py", ".pyw", ".rb", ".go", ".rs", ".java", ".kt", ".swift", ".c", ".h", ".cpp", ".hpp", ".cs", ".php", ".sh", ".bash", ".zsh", ".ps1", ".psm1", ".bat", ".cmd", ".sql", ".css", ".scss", ".less", ".xml", ".toml", ".ini", ".cfg", ".conf", ".gradle", ".lua", ".r", ".pl",
  ".cc", ".cxx", ".hh", ".hxx", ".kts", ".psd1", ".pm", ".groovy", ".properties", ".rake", ".gemspec");
const CODE_NAMES = listOf("Dockerfile", "Makefile", "LICENSE", ".gitignore", ".gitattributes", ".editorconfig", ".npmrc", ".nvmrc", "Gemfile", "Rakefile");
const CODE_LANGUAGES = frozen({
  ".js": "lang-javascript", ".mjs": "lang-javascript", ".cjs": "lang-javascript", ".jsx": "lang-jsx",
  ".ts": "lang-typescript", ".mts": "lang-typescript", ".cts": "lang-typescript", ".tsx": "lang-tsx",
  ".py": "lang-python", ".pyw": "lang-python",
  ".sh": "lang-shell", ".bash": "lang-shell", ".zsh": "lang-shell",
  ".sql": "lang-sql",
  ".go": "lang-go", ".rs": "lang-rust", ".java": "lang-java", ".c": "lang-c",
  ".cpp": "lang-cpp", ".hpp": "lang-cpp", ".h": "lang-cpp", ".cc": "lang-cpp", ".cxx": "lang-cpp", ".hh": "lang-cpp", ".hxx": "lang-cpp",
  ".cs": "lang-csharp", ".kt": "lang-kotlin", ".kts": "lang-kotlin", ".swift": "lang-swift", ".rb": "lang-ruby", ".rake": "lang-ruby", ".gemspec": "lang-ruby", Gemfile: "lang-ruby", Rakefile: "lang-ruby",
  ".toml": "lang-toml", ".ps1": "lang-powershell", ".psm1": "lang-powershell", ".psd1": "lang-powershell", ".lua": "lang-lua", ".r": "lang-r", ".pl": "lang-perl", ".pm": "lang-perl",
  ".gradle": "lang-groovy", ".groovy": "lang-groovy", ".ini": "lang-ini", ".properties": "lang-ini", ".editorconfig": "lang-ini", ".npmrc": "lang-ini",
  ".css": "lang-css", ".scss": "lang-css", ".less": "lang-css",
  ".xml": "lang-xml",
  Dockerfile: "lang-dockerfile",
});

// The LaTeX sources (the `latex` row below): a document (.tex, .ltx), a package and a class (.sty, .cls), a documented source and its
// installer (.dtx, .ins: docstrip's), a bibliography and its style (.bib, .bst). What a compile writes (.aux, .bbl, .toc, .out,
// .synctex.gz, .log: a .log is the text row's) is none of it. The text surface's language of each: TeX's (CodeMirror's legacy stex,
// src/editor/surface/lang-latex.mjs), a bibliography's and a style's own (lang-bibtex.mjs, lang-bst.mjs).
const LATEX_EXTENSIONS = listOf(".tex", ".ltx", ".sty", ".cls", ".dtx", ".ins", ".bib", ".bst");
const LATEX_LANGUAGES = frozen({
  ".tex": "lang-latex", ".ltx": "lang-latex", ".sty": "lang-latex", ".cls": "lang-latex", ".dtx": "lang-latex", ".ins": "lang-latex",
  ".bib": "lang-bibtex",
  ".bst": "lang-bst",
});

// A plain text file (docs/folders.md "Plain text"): a .txt or .log, a .json, a .yaml or .yml, shown as its text on a page of its
// own (the text surface, src/server/folder-text.mjs), its planner "text"; read whole up to 20 MB (src/shared/text-tiers.mjs
// TEXT_LIMITED_LIMIT: a larger one's size alone, streamed). Searchable as its lines are. `textEdit`: its text edited on that
// page (its edits planned by src/formats/text/plan.mjs, a JSON's tree by src/formats/json/plan.mjs, written by the
// DocumentService, its versions kept). 新建 makes a .txt (a .log is no kind of its), a .json, a .yaml (a command's .yml too).
const plainText = ([id, label, extensions, module, icon, group, made, language]) => frozen({
  id,
  label,
  match: frozen({ extensions: frozen(extensions) }),
  family: "text",
  view: "text",
  edit: false,
  limits: frozen({ read: TEXT_LIMITED_LIMIT }),
  module,
  icon,
  planner: "text",
  textEdit: true,
  group,
  views: listOf("text"),
  newKind: frozen({ extensions: frozen(made), titled: false }),
  language,
  open: frozen({ external: "system", desktop: true, associate: true }),
  register: "scan",
  machine: true,
  index: "full",
  large: "tiers",
  hideable: true,
});

/**
 * The formats, in the order a file is matched against them, which is also the order the lists of them have (新建其他…, 显示的格式):
 * the tables together, then the data, then the texts.
 */
export const FORMATS = frozen([
  frozen({
    id: "markdown",
    label: "Markdown",
    match: frozen({ extensions: listOf(".md", ".markdown") }),
    family: "blocks",
    view: "page",
    edit: true,
    limits: frozen({ edit: 2_000_000 }),
    module: "markdown/bounded.mjs",
    icon: "markdown",
    engine: "markdown",
    group: "document",
    views: listOf("document", "source"),
    newKind: frozen({ extensions: listOf(".md", ".markdown"), titled: true }),
    language: "lang-markdown",
    open: frozen({ external: "system", desktop: true, associate: true }),
    register: "scan",
    index: "full",
    large: "raw",
    hideable: true,
  }),
  // A Gallery document that is one .html of a folder (docs/folders.md "Gallery HTML"): its <head>'s <meta name="gallery:format">,
  // told from a plain page lazily (match.declared: never by its name alone; src/server/html-detect.mjs says it as the file is
  // opened or Gallery makes it). Its page the editor's, its edits the edit engine's (engine "html", written back in place).
  frozen({
    id: "gallery-html",
    label: "Gallery",
    match: frozen({ extensions: listOf(".html", ".htm"), declared: true }),
    family: "blocks",
    view: "page",
    edit: true,
    limits: frozen({ edit: 2_000_000 }),
    module: "gallery-html/view.mjs",
    icon: "gallery",
    engine: "html",
    group: "document",
    views: listOf("document", "source"),
    newKind: frozen({ extensions: listOf(".html", ".htm"), titled: true }),
    language: "lang-html",
    open: frozen({ external: "system", desktop: true, associate: true }),
    register: "scan",
    index: "full",
    large: "view",
    hideable: false,
  }),
  // A plain web page (docs/folders.md "Plain HTML"): shown as it is, its scripts running, in a sandbox on the folder's content
  // source (src/server/content-source.mjs); its history keeps the file's own text. Its words and its <title> edited up to 2 MB
  // (`wordEdit`: on a projection of it no script of its own runs in, each edit a text node's words written where the file has
  // them, never its markup); `edit` stays false (no block editor's). 新建 makes no plain page: a new .html is a Gallery document.
  frozen({
    id: "web-html",
    label: "HTML",
    match: frozen({ extensions: listOf(".html", ".htm") }),
    family: "readonly",
    view: "sandbox",
    edit: false,
    limits: frozen({ history: 2_000_000, words: 2_000_000 }),
    module: "web-html/index.mjs",
    icon: "web",
    wordEdit: true,
    group: "document",
    views: listOf("page", "source"),
    newKind: false,
    language: "lang-html",
    open: frozen({ external: "system", desktop: true, associate: true }),
    register: "scan",
    index: "full",
    large: "view",
    hideable: true,
  }),
  // An Excel workbook (docs/folders.md "Excel workbooks"): an .xlsx or .xlsm shown a sheet at a time as a table of the
  // values it last saved (src/formats/xlsx/, read in a worker by src/server/sheet-pool.mjs, served by src/server/folder-sheets.mjs),
  // an .xlsm's macros never run. Its cells are edited on that page (`cells`; written by
  // src/server/sheet-writes.mjs, a file up to `limits.edit`, the rest of it left as it was), never by the block editor. Its files are bytes (`binary`), never decoded as text. 新建
  // makes a blank .xlsx (src/formats/xlsx/blank.mjs), never an .xlsm (it is there for its macros). No history, no export, no annotations; its name alone searched. The system's own program opens it (Excel, WPS, Numbers), and the
  // desktop app is never offered for it (the system's own program does it better).
  frozen({
    id: "xlsx",
    label: "Excel",
    match: frozen({ extensions: listOf(".xlsx", ".xlsm") }),
    family: "table",
    view: "sheets",
    edit: false,
    cells: true,
    limits: frozen({ read: 200 * 1024 * 1024, edit: 50 * 1024 * 1024 }),
    module: "xlsx/index.mjs",
    icon: "sheets",
    group: "data",
    views: listOf("table"),
    newKind: frozen({ extensions: listOf(".xlsx"), titled: false }),
    language: null,
    open: frozen({ external: "system", desktop: true, associate: false }),
    register: "scan",
    index: "name",
    large: "view",
    hideable: true,
    binary: true,
  }),
  // A table of data (docs/folders.md "CSV and JSONL"): a .csv or .tsv shown as a table, a .jsonl or .ndjson as a list of records
  // (or a table of their keys), read a window at a time however large (src/server/folder-data.mjs); edited in place a cell (a
  // record) at a time (its planner "data": each edit written where the file has it, its delimiter, quotes and line endings kept;
  // `edit` stays false: no block editor's); sorting and filtering change only what shows. Its history keeps the file's own text
  // up to 2 MB. 新建 makes a .csv or a .jsonl (a .tsv and an .ndjson are no kind of its).
  frozen({
    id: "csv",
    label: "CSV",
    match: frozen({ extensions: listOf(".csv", ".tsv") }),
    family: "table",
    view: "grid",
    edit: false,
    limits: frozen({ history: 2_000_000 }),
    module: "csv/index.mjs",
    icon: "table",
    planner: "data",
    group: "data",
    views: listOf("table", "raw"),
    newKind: frozen({ extensions: listOf(".csv"), titled: false }),
    language: null,
    open: frozen({ external: "system", desktop: true, associate: true }),
    register: "scan",
    index: "full",
    large: "window",
    hideable: true,
  }),
  plainText(["json", "JSON", [".json"], "json/index.mjs", "json", "config", [".json"], "lang-json"]),
  frozen({
    id: "jsonl",
    label: "JSONL",
    match: frozen({ extensions: listOf(".jsonl", ".ndjson") }),
    family: "table",
    view: "records",
    edit: false,
    limits: frozen({ history: 2_000_000 }),
    module: "jsonl/index.mjs",
    icon: "records",
    planner: "data",
    group: "data",
    views: listOf("table", "raw"),
    newKind: frozen({ extensions: listOf(".jsonl"), titled: false }),
    language: null,
    open: frozen({ external: "system", desktop: true, associate: true }),
    register: "scan",
    index: "full",
    large: "window",
    hideable: true,
  }),
  plainText(["yaml", "YAML", [".yaml", ".yml"], "yaml/index.mjs", "yaml", "config", [".yaml", ".yml"], "lang-yaml"]),
  plainText(["text", "Text", [".txt", ".log"], "text/index.mjs", "text", "text", [".txt"], null]),
  // A LaTeX source (docs/folders.md "LaTeX"): a .tex and the files that go with it (LATEX_EXTENSIONS above), shown and edited as its
  // text on the text surface exactly as a plain text file is (planner "text": the same tiers, plan and write, a byte-order mark and the
  // line endings kept, its versions kept), its column listing it, its words searched; colored by its language (TeX's, a .bib's), its
  // sections an outline beside it. Gallery compiles nothing and draws no formula: what it shows is the source. 新建 makes a .tex (its
  // starter src/shared/new-kinds.mjs plainStarter). A .sty, a .cls, a .dtx, an .ins or a .bst is TeX (or BibTeX) that runs as a
  // package, a class, an installer or a style, and a Windows .ins is a program's settings the system acts on: opened outside Gallery
  // by the program the reader's own external editor setting names alone (`open.external: "configured"`), never by the system's own,
  // as a code file is. A document (.tex, .ltx) and a bibliography (.bib), what a reader writes in, no system runs: the system's own
  // program may open them (`open.system`; on a machine with a TeX distribution its editor), so that one not UTF-8, which Gallery
  // only shows, opens somewhere to be edited with no setting (the LaTeX acceptance's fourth finding, 2026-12-15).
  frozen({
    id: "latex",
    label: "LaTeX",
    match: frozen({ extensions: LATEX_EXTENSIONS }),
    family: "text",
    view: "text",
    edit: false,
    limits: frozen({ read: TEXT_LIMITED_LIMIT }),
    module: "text/index.mjs",
    icon: "latex",
    planner: "text",
    textEdit: true,
    group: "text",
    views: listOf("text"),
    newKind: frozen({ extensions: listOf(".tex"), titled: false }),
    language: LATEX_LANGUAGES,
    open: frozen({ external: "configured", system: listOf(".tex", ".ltx", ".bib"), desktop: true, associate: false }),
    register: "scan",
    index: "full",
    large: "tiers",
    hideable: true,
  }),
  // A code file (docs/folders.md "Code files"): a script, a source file, a stylesheet, a program's configuration, by its extension or
  // its whole name (a Dockerfile, a Makefile, a .gitignore). It is shown on the text surface as a plain text file is, edited there
  // by the same plan (planner "text": the same tiers and write, a byte-order mark and the line endings kept), with the language of
  // its extension where the surface has one, the others plain. Gallery is no editor of code, so the column never lists one and no
  // scan makes a record of it (`register: "open"`: a folder's `.claude`, its sources and its dependencies are no column's); a file
  // gets its record when it is opened by its name (gallery open, a link). The search knows it by its name alone (`index: "name"`),
  // 显示哪些格式 has no part in it (`hideable: false`) and 新建 makes none. What a system would run (.js, .py, .ps1, .bat, .sh…) is
  // opened outside Gallery by the program the reader's own external editor setting names alone, never by the system's (`open.external:
  // "configured"`: src/workbench/external-editor.mjs, held by tests/unit/external-editor.mjs). The desktop app's 打开文件… and a file dropped on it
  // take it: they only show its text.
  frozen({
    id: "code",
    label: "Code",
    match: frozen({ extensions: CODE_EXTENSIONS, names: CODE_NAMES }),
    family: "text",
    view: "text",
    edit: false,
    limits: frozen({ read: TEXT_LIMITED_LIMIT }),
    module: "text/index.mjs",
    icon: "code",
    planner: "text",
    textEdit: true,
    group: "code",
    views: listOf("text"),
    newKind: false,
    language: CODE_LANGUAGES,
    open: frozen({ external: "configured", desktop: true, associate: false }),
    register: "open",
    index: "name",
    large: "tiers",
    hideable: false,
  }),
  // An old Gallery document found in a folder (docs/folders.md "Old Gallery documents"): a folder below the root holding doc.html
  // and doc.json (report.html and report.json in one made before 0.1) whose .html reads as one (a <main class="doc-page"> and no
  // gallery:format, as the migration reads it: src/core/documents/legacy.mjs legacySource, the one rule; a plain page with a data
  // file of its name is none). Its record's path is its doc.html; its column lists it as one document named as its folder (marked
  // 旧版). Shown read only, a line on top saying an Agent migrates it into a single file (gallery migrate), never edited here. No
  // module: its page is the folder runtime's. Its doc.html opens elsewhere as any .html does (by the web-html row's name).
  frozen({
    id: "gallery-legacy",
    label: "Gallery",
    match: frozen({ layout: "folder", pairs: frozen([["doc.html", "doc.json"], ["report.html", "report.json"]].map(frozen)) }),
    family: "readonly",
    view: "legacy",
    edit: false,
    limits: frozen({}),
    module: null,
    icon: "legacy",
    group: "document",
    views: listOf("page"),
    newKind: false,
    language: null,
    open: frozen({ external: "system", desktop: false, associate: false }),
    register: "scan",
    index: "full",
    large: null,
    hideable: false,
  }),
]);

/** The extension of file name `name` ("" for none), lower case: ".md". */
export const extensionOf = (name) => {
  const base = String(name ?? "").split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot).toLowerCase() : "";
};

// The last part of a path, lower case: what a whole name (match.names) is held to.
const leafOf = (name) => (String(name ?? "").split(/[\\/]/).pop() ?? "").toLowerCase();

/**
 * Whether file name `name` is one of row `row`'s by the name alone: an extension it names, or a whole name of its `match.names`
 * (upper and lower case alike). A row told by a file's head (declared) answers too: formatOf passes it by; an old document's
 * (layout) never does, a folder's files being what tell it.
 */
export const rowNamed = (row, name) => {
  if (!row?.match || row.match.layout) return false;
  const leaf = leafOf(name);
  if (!leaf) return false;
  if (row.match.names?.some((each) => each.toLowerCase() === leaf)) return true;
  const extension = extensionOf(name);
  return Boolean(extension) && (row.match.extensions?.includes(extension) ?? false);
};

/** The format of file name `name` (by its name: never one a file declares, gallery-html: a plain page's until it is looked at), or null for a file of none of them. */
export const formatOf = (name) => FORMATS.find((row) => !row.match.declared && rowNamed(row, name)) ?? null;

/** The format whose id is `id`, or null. */
export const formatById = (id) => FORMATS.find((row) => row.id === id) ?? null;

/**
 * How a file named `name` of row `row` opens outside Gallery (src/workbench/external-editor.mjs): its row's open.external
 * ("system", "configured", "none"), "system" for an extension a "configured" row's open.system names.
 */
export const externalOf = (row, name = "") => {
  const external = row?.open?.external ?? "none";
  return external === "configured" && (row.open.system ?? []).includes(extensionOf(name)) ? "system" : external;
};

/** Every extension the rows `rows` (all of them by default) name, each once, in their order. */
export const extensionsOf = (rows = FORMATS) => [...new Set(rows.flatMap((row) => row.match.extensions ?? []))];

/**
 * The text surface's language of a file named `name` of row `row` (its `language`: one for every file of it, or one by its
 * extension or its whole name, a dot name too: .editorconfig), or null for plain text.
 */
export const languageOf = (row, name = "") => {
  const language = row?.language ?? null;
  if (language === null || typeof language === "string") return language;
  const leaf = leafOf(name);
  // The file's whole name first, a dot name too (.editorconfig has no extension: extensionOf says none of a name that begins with its
  // dot), then its extension.
  const byName = Object.entries(language).find(([key]) => key.toLowerCase() === leaf);
  if (byName) return byName[1];
  const extension = extensionOf(name);
  return extension && Object.hasOwn(language, extension) ? language[extension] : null;
};

/** A name stripped of the extension of a format it is of (what a page's big title says when it has no words: "笔记" of 笔记.md). */
export const bareName = (name) => {
  const text = String(name ?? "");
  const extension = extensionOf(text);
  return extension && FORMATS.some((row) => row.group !== "code" && row.match.extensions?.includes(extension)) ? text.slice(0, -extension.length) : text;
};

// ---------- PREVIEWS: the files Gallery only looks at ----------
// A row, the fields FORMATS' rows have where they mean the same (id, label, match, icon, group "preview", register, index, open) and
// those of their own:
//   viewer             what shows it in the workbench's file view ("image", "pdf", "audio", "video")
//   types              the media type of each extension (typeOf), what its bytes are sent as
//   looks              which first bytes it is held to (looksLike: a file whose content is no picture is said so, never shown)
//   most               its limits: `bytes` (a file larger is said too large), a picture's `svgBytes` (an SVG's, a text) and `pixels`
//                      (width × height, read from its file's head: src/shared/image-size.mjs, never decoded; previewLimit)
//   sized              (optional) whether its file's head says its width and height (a picture's: src/shared/image-size.mjs),
//                      what a file's facts read it for (src/server/folder-entries.mjs previewFacts)
//   served             how its bytes are sent (src/server/file-preview.mjs, docs/folders.md "Previews"): `dests` what may ask for them
//                      (Sec-Fetch-Dest: a picture's <img>, a sound's or a video's element, a PDF's reader fetching them or the
//                      browser's own reader in a frame; another, a page at the top among them, refused 403), `sandbox` whether
//                      they go under a CSP sandbox of no permission (a PDF's never: the browser's own reader does not run in one)
//   binary             true: bytes, never text (above)
//   register "never"   no record of the FileRegistry, whichever way it is opened; index "name": the quick open finds it by its name
//   open               `external` "system": the system's own program, for an extension of the external editor's SAFE_EXTENSIONS alone,
//                      never the program the reader's own external editor setting names (src/workbench/external-editor.mjs: a preview's "own"); `desktop`:
//                      the desktop app's 打开文件…, a file dropped on it and the system's 打开方式 take it
//                      `associate` false on each (Windows and macOS offer Gallery for none of them: the system's own viewers do them better)
// A picture the browser cannot decode (HEIC, TIFF, PSD) is in no row: a file of no kind, its information page (the plan's D11).
const MiB = 1024 * 1024;
const previewRow = (row) => frozen({ group: "preview", binary: true, register: "never", index: "name", open: frozen({ external: "system", desktop: true, associate: false }), ...row });

/** The previews, a picture's, a PDF's, a sound's and a video's: never one of FORMATS (their extensions apart: tests/unit/preview-kinds.mjs). */
export const PREVIEWS = frozen([
  previewRow({
    id: "image",
    label: "Image",
    match: frozen({ extensions: listOf(".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".ico", ".bmp") }),
    viewer: "image",
    icon: "fileImage",
    types: frozen({ ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".bmp": "image/bmp" }),
    looks: "image",
    sized: true,
    most: frozen({ bytes: 64 * MiB, svgBytes: 20 * MiB, pixels: 8192 * 8192 }),
    served: frozen({ dests: listOf("image", "empty"), sandbox: true }),
  }),
  previewRow({
    id: "pdf",
    label: "PDF",
    match: frozen({ extensions: listOf(".pdf") }),
    viewer: "pdf",
    icon: "filePdf",
    types: frozen({ ".pdf": "application/pdf" }),
    looks: "pdf",
    most: frozen({ bytes: 512 * MiB }),
    served: frozen({ dests: listOf("empty", "iframe", "embed", "object"), sandbox: false }),
  }),
  previewRow({
    id: "audio",
    label: "Audio",
    match: frozen({ extensions: listOf(".mp3", ".wav", ".ogg", ".oga", ".opus", ".m4a", ".aac", ".flac") }),
    viewer: "audio",
    icon: "fileAudio",
    types: frozen({ ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac" }),
    looks: "audio",
    most: frozen({}),
    served: frozen({ dests: listOf("audio", "video", "empty"), sandbox: true }),
  }),
  previewRow({
    id: "video",
    label: "Video",
    match: frozen({ extensions: listOf(".mp4", ".m4v", ".webm", ".mov", ".ogv", ".mkv") }),
    viewer: "video",
    icon: "fileVideo",
    types: frozen({ ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".ogv": "video/ogg", ".mkv": "video/x-matroska" }),
    looks: "video",
    most: frozen({}),
    served: frozen({ dests: listOf("audio", "video", "empty"), sandbox: true }),
  }),
]);

/** The preview row of file name `name` (by its extension), or null for a file of none. */
export const previewOf = (name) => PREVIEWS.find((row) => rowNamed(row, name)) ?? null;

/** The preview whose id is `id`, or null. */
export const previewById = (id) => PREVIEWS.find((row) => row.id === id) ?? null;

/**
 * What a file named `name` is, by its name alone: { kind: "format", row } (a row of FORMATS: formatOf, first, so that a .ts is code),
 * { kind: "preview", row } (a row of PREVIEWS), or { kind: "unknown" } (its information page).
 */
export const fileKindOf = (name) => {
  const format = formatOf(name);
  if (format) return { kind: "format", row: format };
  const preview = previewOf(name);
  return preview ? { kind: "preview", row: preview } : { kind: "unknown" };
};

/**
 * Which old Excel file a name says: "xls" (.xls, .xlt: the binary workbook before 2007, and its template) or "xlsb" (.xlsb: the binary
 * workbook since), else null. Neither is a format (no row: Gallery shows .xlsx and .xlsm, the "xlsx" row) and neither is ever read as
 * text, whatever its bytes look like (a file's facts do not sniff it, a path's opening refuses it): its information page says what it is
 * and how to see it here (docs/folders.md "All files"); its row's icon is the workbook's (the workbench's features/preview/kinds.ts).
 */
export const officeOf = (name) => {
  const extension = extensionOf(name);
  return extension === ".xls" || extension === ".xlt" ? "xls" : extension === ".xlsb" ? "xlsb" : null;
};

/** The media type preview row `row` sends a file named `name` as ("application/octet-stream" for an extension it has none of). */
export const typeOf = (row, name) => row?.types?.[extensionOf(name)] ?? "application/octet-stream";

/**
 * Why a file of preview row `row` is too large to show, or null: "bytes" (`size` past its `most.bytes`, an SVG's past `most.svgBytes`),
 * "pixels" (`width` × `height`, from its head, past `most.pixels`). `name`: the file's (an SVG's limit is its own).
 */
export const previewLimit = (row, { name = "", size = 0, width = 0, height = 0 } = {}) => {
  const most = row?.most ?? {};
  const bytes = extensionOf(name) === ".svg" && most.svgBytes ? most.svgBytes : most.bytes;
  if (bytes && size > bytes) return "bytes";
  if (most.pixels && extensionOf(name) !== ".svg" && width > 0 && height > 0 && width * height > most.pixels) return "pixels";
  return null;
};

// ---------- looksLike: whether a file's first bytes are of its kind ----------
const ascii = (bytes, at, text) => {
  if (at + text.length > bytes.length) return false;
  for (let index = 0; index < text.length; index++) if (bytes[at + index] !== text.charCodeAt(index)) return false;
  return true;
};
const startsWith = (bytes, signature, at = 0) => at + signature.length <= bytes.length && signature.every((byte, index) => bytes[at + index] === byte);
// The pictures by their signatures (an AVIF by its ftyp's brands: avif, avis).
const RASTER = {
  png: (bytes) => startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  jpeg: (bytes) => startsWith(bytes, [0xff, 0xd8, 0xff]),
  gif: (bytes) => ascii(bytes, 0, "GIF87a") || ascii(bytes, 0, "GIF89a"),
  webp: (bytes) => ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP"),
  bmp: (bytes) => ascii(bytes, 0, "BM") && bytes.length >= 26,
  ico: (bytes) => startsWith(bytes, [0x00, 0x00, 0x01, 0x00]) && bytes.length >= 6 && (bytes[4] | (bytes[5] << 8)) > 0,
  avif: (bytes) => ascii(bytes, 4, "ftyp") && brandsOf(bytes).some((brand) => brand === "avif" || brand === "avis"),
};
// An ISO base media file's ftyp brands (its major brand, then the compatible ones), as far as the head holds them.
function brandsOf(bytes) {
  if (!ascii(bytes, 4, "ftyp") || bytes.length < 12) return [];
  const size = ((bytes[0] << 24) >>> 0) + (bytes[1] << 16) + (bytes[2] << 8) + bytes[3];
  const end = Math.min(bytes.length, size >= 16 ? size : 16);
  const brands = [String.fromCharCode(...bytes.subarray(8, 12))];
  for (let at = 16; at + 4 <= end; at += 4) brands.push(String.fromCharCode(...bytes.subarray(at, at + 4)));
  return brands;
}
// An SVG by its text: an <svg element among the first bytes (after a byte-order mark, an XML declaration, comments, a doctype),
// and no zero byte (UTF-16 is no SVG a browser takes from a file's bytes here).
const svgText = (bytes) => !bytes.includes(0) && /<svg[\s>/]/i.test(new TextDecoder("utf-8").decode(bytes.subarray(0, 4096)));
// An ISO base media file (MP4, M4A, MOV), or a QuickTime file whose first atom is another than ftyp.
const isoMedia = (bytes) => ascii(bytes, 4, "ftyp") || ["moov", "mdat", "wide", "free", "skip", "pnot"].some((atom) => ascii(bytes, 4, atom));
const LOOKS = {
  image: (bytes, extension) => (extension === ".svg" ? svgText(bytes) : extension ? Object.values(RASTER).some((test) => test(bytes)) : svgText(bytes) || Object.values(RASTER).some((test) => test(bytes))),
  pdf: (bytes) => { for (let at = 0; at < Math.min(bytes.length, 1024); at++) if (ascii(bytes, at, "%PDF-")) return true; return false; },
  audio: (bytes) => ascii(bytes, 0, "ID3") || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) || ascii(bytes, 0, "ADIF")
    || (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WAVE")) || ascii(bytes, 0, "OggS") || ascii(bytes, 0, "fLaC") || isoMedia(bytes),
  video: (bytes) => isoMedia(bytes) || startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]) || ascii(bytes, 0, "OggS"),
};

/**
 * Whether `head` (a file's first bytes, a Uint8Array: 4 KB do) looks like a file of preview row `row`: a picture's signature (PNG,
 * JPEG, GIF, WebP, BMP, ICO, an AVIF's ftyp), an SVG's `<svg` in its text (with `name`, an .svg is held to its text and any other
 * picture to a signature), a PDF's `%PDF-` in its first 1024 bytes, a sound's (ID3 or an MPEG frame's sync, ADIF, RIFF/WAVE, OggS,
 * fLaC, an ftyp), a video's (an ftyp or a QuickTime atom, EBML, OggS). Pure.
 */
export const looksLike = (row, head, name = "") => {
  const bytes = head instanceof Uint8Array ? head : new Uint8Array(head ?? []);
  if (!bytes.length) return false;
  const test = LOOKS[row?.looks];
  return test ? test(bytes, name ? extensionOf(name) : "") : false;
};
