// Which icon of a file icon theme a file or a folder takes (设置 › 组件列表 › 文件图标; docs/workbench.md "File icon themes"),
// as VS Code's file icon themes pick one (its src/vs/workbench/services/themes/browser/fileIconThemeData.ts makes each of a theme's
// associations a CSS rule, and the most specific rule that matches the label's classes wins). The rules' weights are counted here as
// that stylesheet's selectors weigh, so that the order is the same without a stylesheet:
//   file                    2      the default file icon
//   languageIds[id]         3      the file's language (languageOf below: VS Code's built-in languages' extensions and names)
//   fileExtensions[ext]     3 + n  n the extension's parts (".d.ts" 2): a longer one wins over a shorter
//   fileNames[name]         4 + n  a whole name, over any extension of as many parts
//   folder                  2
//   folderNames[name]       3
//   folderExpanded          6      an open folder: VS Code's twistie selector weighs 4 more, so that an open folder's generic icon
//   folderNamesExpanded     7      wins over a named folder's closed one (what VS Code shows)
// A key written "parent/name" (fileExtensions, fileNames, folderNames) matches only in a folder of that name and weighs 1 more; the
// light section (`light`, used on a light workbench) weighs 1 more than the base one (VS Code's `.vs` before it). Of rules of one
// weight the later wins (base before light; in a section: folder, folderExpanded, file, folderNames, folderNamesExpanded,
// languageIds, fileExtensions, fileNames, each in its keys' order): close to VS Code's stylesheet, whose rules are grouped by
// icon. A rule whose icon has no picture (a font character: not covered) is passed over for the next. High contrast is not used.
// Pure: the workbench (src/workbench/app/state/iconTheme.ts) and the tests read it; the server prepares the theme
// (src/shared/icon-themes.mjs pageTheme).

/**
 * The language a file is in by its name, as VS Code's built-in languages (and a few common extensions') ids say it: the id a
 * theme's languageIds name, or null. Whole names first (Dockerfile, Makefile), then the longest extension it ends with.
 * Enough for the themes' languageIds, not a language detector: no first line is read.
 */
const LANGUAGES = {
  bat: "bat cmd",
  bibtex: "bib",
  c: "c i",
  clojure: "clj cljs cljc cljx clojure edn",
  coffeescript: "coffee cson iced",
  cpp: "cpp cppm cc ccm cxx cxxm c++ hpp hh hxx h++ h ii ino inl ipp ixx tpp txx",
  csharp: "cs csx cake",
  css: "css",
  "cuda-cpp": "cu cuh",
  dart: "dart",
  diff: "diff patch rej",
  dockerfile: "dockerfile containerfile",
  fsharp: "fs fsi fsx fsscript",
  go: "go",
  groovy: "groovy gvy gradle nf",
  handlebars: "handlebars hbs hjs",
  html: "html htm shtml xhtml xht mdoc jsp asp aspx jshtm volt ejs rhtml",
  ignore: "gitignore gitignore_global git-blame-ignore-revs",
  ini: "ini",
  java: "java jav",
  javascript: "js es6 mjs cjs pac",
  javascriptreact: "jsx",
  json: "json bowerrc jscsrc webmanifest js.map css.map ts.map har jslintrc jsonld geojson ipynb vuerc",
  jsonc: "jsonc eslintrc eslintrc.json jsfmtrc jshintrc swcrc hintrc babelrc code-workspace code-snippets",
  jsonl: "jsonl ndjson",
  julia: "jl",
  kotlin: "kt kts",
  latex: "tex ltx ctx",
  less: "less",
  log: "log",
  lua: "lua",
  makefile: "mk mak",
  markdown: "md mkd mdwn mdown markdown markdn mdtxt mdtext workbook",
  "objective-c": "m",
  "objective-cpp": "mm",
  perl: "pl pm pod t psgi",
  php: "php php4 php5 phtml ctp",
  plaintext: "txt",
  powershell: "ps1 psm1 psd1 pssc psrc",
  properties: "conf properties cfg directory gitattributes gitconfig gitmodules editorconfig repo",
  pug: "pug jade",
  python: "py rpy pyw cpy gyp gypi pyi ipy pyt",
  r: "r rhistory rprofile rt",
  razor: "cshtml razor",
  ruby: "rb rbx rjs gemspec rake ru erb podspec rbi",
  rust: "rs",
  scss: "scss",
  shellscript: "sh bash bashrc bash_aliases bash_profile bash_login ebuild eclass profile bash_logout xprofile xsession xsessionrc zsh zshrc zprofile zlogin zlogout zshenv zsh-theme fish ksh csh cshrc tcshrc yashrc yash_profile",
  sql: "sql dsql",
  svelte: "svelte",
  swift: "swift",
  tex: "sty cls bbx cbx",
  toml: "toml",
  typescript: "ts cts mts",
  typescriptreact: "tsx",
  vb: "vb brs vbs bas vba",
  vue: "vue",
  xml: "xml xsd ascx atom axml axaml bpmn cpt csl csproj dita ditamap dtd ent mod dtml fsproj fxml iml isml jmx launch menu mxml nuspec opml owl proj props pt publishsettings pubxml rdf rng rss shproj storyboard svg targets tld tmx vbproj vcxproj wsdl wxi wxl wxs xaml xbl xib xlf xliff xpdl xul xoml",
  xsl: "xsl xslt",
  yaml: "yaml yml eyaml eyml cff winget",
};
const NAMES = {
  dockerfile: "dockerfile", containerfile: "dockerfile", makefile: "makefile", gnumakefile: "makefile", ocamlmakefile: "makefile",
  rakefile: "ruby", gemfile: "ruby", guardfile: "ruby", podfile: "ruby", capfile: "ruby", vagrantfile: "ruby", "tsconfig.json": "jsonc",
  "jsconfig.json": "jsonc", ".gitignore": "ignore", commit_editmsg: "git-commit", merge_msg: "git-commit", "git-rebase-todo": "git-rebase",
  jenkinsfile: "groovy", ".bashrc": "shellscript", ".zshrc": "shellscript", ".profile": "shellscript",
};
const BY_EXTENSION = new Map(Object.entries(LANGUAGES).flatMap(([id, words]) => words.split(" ").map((word) => [word, id])));

/** A lower-cased file name's dot suffixes, longest first ("a.d.ts" → "d.ts", "ts"); none for a name with no dot after its first character. */
const suffixesOf = (name) => {
  const parts = name.split(".");
  return parts.slice(1).map((_, at) => parts.slice(at + 1).join("."));
};

/** The language id of file `name` (any case), or null. */
export function languageOf(name) {
  const lower = String(name ?? "").toLowerCase();
  if (Object.hasOwn(NAMES, lower)) return NAMES[lower];
  for (const suffix of suffixesOf(lower)) if (BY_EXTENSION.has(suffix)) return BY_EXTENSION.get(suffix);
  return null;
}

// What a key of fileExtensions, fileNames or folderNames says: its parent folder (written "parent/name"; null for none) and its name.
const keyOf = (key) => {
  const lower = key.toLowerCase();
  const slash = lower.lastIndexOf("/");
  return slash < 0 ? { parent: null, name: lower } : { parent: lower.slice(0, slash), name: lower.slice(slash + 1) };
};

// One section's rules indexed for a look: { file, folder, folderExpanded: a rule or null; folderNames, folderNamesExpanded,
// fileExtensions, fileNames, languageIds: Maps of a name to its rules }, each rule { icon, weight, order, parent }.
function indexOf(section, bonus, start) {
  let order = start;
  const one = (icon, weight) => (typeof icon === "string" && icon ? { icon, weight: weight + bonus, order: order++, parent: null } : null);
  const many = (table, weight) => {
    const map = new Map();
    if (!table || typeof table !== "object") return map;
    for (const [key, icon] of Object.entries(table)) {
      if (typeof icon !== "string" || !icon) continue;
      const { parent, name } = keyOf(key);
      const rule = { icon, weight: weight(name) + bonus + (parent === null ? 0 : 1), order: order++, parent };
      map.set(name, [...(map.get(name) ?? []), rule]);
    }
    return map;
  };
  const parts = (name) => name.split(".").length;
  const languages = section?.languageIds && typeof section.languageIds === "object" ? { ...section.languageIds } : {};
  if (!languages.jsonc && languages.json) languages.jsonc = languages.json;
  const index = {
    folder: one(section?.folder, 2),
    folderExpanded: one(section?.folderExpanded, 6),
    file: one(section?.file, 2),
    folderNames: many(section?.folderNames, () => 3),
    folderNamesExpanded: many(section?.folderNamesExpanded, () => 7),
    languageIds: many(languages, () => 3),
    fileExtensions: many(section?.fileExtensions, (name) => 3 + parts(name)),
    fileNames: many(section?.fileNames, (name) => 4 + parts(name)),
  };
  return { index, next: order };
}

// The rules of `index` that match: of the names a map holds, those whose parent is none or the file's.
const matching = (map, name, parent) => (map.get(name) ?? []).filter((rule) => rule.parent === null || rule.parent === parent);

/**
 * A matcher of theme `theme` ({ icons: { <definition>: <url> }, dark, light }: the associations of its base and light sections,
 * src/shared/icon-themes.mjs pageTheme): `iconOf({ name, folder, open, parent }, { light })` is the url of the icon a file (or a
 * folder, open or not) named `name` in a folder named `parent` takes, on a light workbench or not; null where the theme gives
 * none with a picture (Gallery's own icon shows then).
 */
export function iconThemeMatcher(theme) {
  const icons = theme?.icons && typeof theme.icons === "object" ? theme.icons : {};
  const dark = indexOf(theme?.dark, 0, 0);
  const light = theme?.light ? indexOf(theme.light, 1, dark.next).index : null;
  const rulesOf = (index, { name, folder, open, parent }) => {
    if (!index) return [];
    if (folder) {
      return [index.folder, open ? index.folderExpanded : null, ...matching(index.folderNames, name, parent), ...(open ? matching(index.folderNamesExpanded, name, parent) : [])].filter(Boolean);
    }
    const language = languageOf(name);
    return [
      index.file,
      ...(language ? matching(index.languageIds, language, null) : []),
      ...suffixesOf(name).flatMap((suffix) => matching(index.fileExtensions, suffix, parent)),
      ...matching(index.fileNames, name, parent),
    ].filter(Boolean);
  };
  return function iconOf({ name = "", folder = false, open = false, parent = "" } = {}, { light: onLight = false } = {}) {
    const file = { name: String(name).toLowerCase(), folder, open, parent: String(parent ?? "").toLowerCase() };
    const rules = [...rulesOf(dark.index, file), ...(onLight ? rulesOf(light, file) : [])];
    rules.sort((a, b) => b.weight - a.weight || b.order - a.order);
    for (const rule of rules) if (typeof icons[rule.icon] === "string") return icons[rule.icon];
    return null;
  };
}
