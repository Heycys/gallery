// The text surface's languages (docs/render.md "The text surface"): the one table of them. Each is a chunk of its own in
// kit/surface/ (its entry src/editor/surface/<name>.mjs, built by src/render/surface-build.mjs, which takes its entries and the
// packages it stamps from here), imported by the surface only when a page shows a file of it (src/editor/surface/index.mjs
// loadLanguage, a static import of each: a bundle takes in what a static import names), so that a page of another format loads
// none of them. A row of the format registry names one (src/shared/format-rows.mjs `language`); tests/unit/format-describe.mjs
// holds the three together (every name a row gives is here, every one here has its module and its loader).
//
// `packages`: the npm packages its chunk is built of beyond the surface's own (its version is in the build's stamp; the release's
// THIRD-PARTY-NOTICES.md names what the build bundled). Several share a package (TypeScript, JSX and JavaScript are one parser's
// dialects; a shell script, a Dockerfile, TeX and the code files' Go, Rust, Java, C and the rest are CodeMirror's legacy modes): the build
// puts what they share in a chunk of its own (the five of clike's, C to Kotlin, one), never a copy in each. A BibTeX bibliography's and
// its style's are Gallery's own small modes, of no package.

const row = (name, ...packages) => Object.freeze({ name, packages: Object.freeze(packages) });

/** The languages, each its chunk's name. */
export const TEXT_LANGUAGES = Object.freeze([
  row("lang-json", "@codemirror/lang-json"),
  row("lang-yaml", "@codemirror/lang-yaml"),
  row("lang-markdown", "@codemirror/lang-markdown"),
  row("lang-html", "@codemirror/lang-html"),
  row("lang-css", "@codemirror/lang-css"),
  row("lang-javascript", "@codemirror/lang-javascript"),
  row("lang-jsx", "@codemirror/lang-javascript"),
  row("lang-typescript", "@codemirror/lang-javascript"),
  row("lang-tsx", "@codemirror/lang-javascript"),
  row("lang-python", "@codemirror/lang-python"),
  row("lang-sql", "@codemirror/lang-sql"),
  row("lang-xml", "@codemirror/lang-xml"),
  row("lang-shell", "@codemirror/legacy-modes"),
  row("lang-dockerfile", "@codemirror/legacy-modes"),
  row("lang-latex", "@codemirror/legacy-modes"),
  row("lang-bibtex"),
  row("lang-bst"),
  row("lang-go", "@codemirror/legacy-modes"),
  row("lang-rust", "@codemirror/legacy-modes"),
  row("lang-java", "@codemirror/legacy-modes"),
  row("lang-c", "@codemirror/legacy-modes"),
  row("lang-cpp", "@codemirror/legacy-modes"),
  row("lang-csharp", "@codemirror/legacy-modes"),
  row("lang-kotlin", "@codemirror/legacy-modes"),
  row("lang-swift", "@codemirror/legacy-modes"),
  row("lang-ruby", "@codemirror/legacy-modes"),
  row("lang-toml", "@codemirror/legacy-modes"),
  row("lang-powershell", "@codemirror/legacy-modes"),
  row("lang-lua", "@codemirror/legacy-modes"),
  row("lang-r", "@codemirror/legacy-modes"),
  row("lang-perl", "@codemirror/legacy-modes"),
  row("lang-groovy", "@codemirror/legacy-modes"),
  row("lang-ini", "@codemirror/legacy-modes"),
]);

/** The languages' names. */
export const TEXT_LANGUAGE_NAMES = Object.freeze(TEXT_LANGUAGES.map((each) => each.name));

/** The packages of the languages' chunks, each once. */
export const TEXT_LANGUAGE_PACKAGES = Object.freeze([...new Set(TEXT_LANGUAGES.flatMap((each) => each.packages))]);
