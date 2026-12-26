# Third-party notices

Gallery's own code is under the MIT License ([LICENSE](LICENSE)). This file names what this repository holds that others made, and the terms each comes under.

The packages in `package.json` are installed by npm under their own licences and are not listed here. The npm package `@heycys/gallery` carries a fuller `THIRD-PARTY-NOTICES.md`, written by `src/cli/release-build.mjs`, which also covers everything the package bundles.

## Emoji pictures: Twemoji

`src/shared/emoji/data/twemoji-svg.bin` holds the pictures of the emojis the picker offers and documents show. They are Twemoji, © Twitter, Inc and other contributors, licensed under [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) (https://github.com/twitter/twemoji).

## Emoji data: emojibase-data and Unicode CLDR

The emoji picker's groups, skin tones, names, keywords and short codes (`categories.json`, `skins.json`, `keywords-zh.json`, `keywords-en.json` and `names.json` in `src/shared/emoji/data/`) are made by `src/cli/import-emoji-data.mjs` from:

- **emojibase-data 18.0.0**, MIT License, © Miles Johnson (https://github.com/milesj/emojibase): `src/shared/emoji/data/LICENSE-emojibase.txt`;
- the **Unicode CLDR** annotations it carries (the names and keywords in Chinese and English), under the Unicode License: `src/shared/emoji/data/LICENSE-unicode.txt`;
- the short codes of **iamcal/emoji-data** (MIT License, © 2013 Cal Henderson, https://github.com/iamcal/emoji-data) and **gemoji** (MIT License, © 2019 GitHub, Inc., https://github.com/github/gemoji), as emojibase-data's presets carry them.

`src/shared/emoji/data/README.md` says what each file holds and how to make it again.

## Icons: MingCute, Tabler, Lucide

- `src/shared/emoji/data/icons.json` holds the page icons: **MingCute** Core Filled 3.0.2, © MingCute Design, Apache License 2.0 (https://github.com/Richard9394/MingCute; `src/shared/emoji/data/LICENSE-mingcute.txt`), and **Tabler** Filled 3.49.0, © Paweł Kuna, MIT License (https://github.com/tabler/tabler-icons; `src/shared/emoji/data/LICENSE-tabler.txt`).
- A few line icons of the workbench, the editor and the kit are **Lucide**'s (https://lucide.dev), as lucide-react 1.67.0 has them: ISC License, with the parts that come from Feather under the MIT License (`src/shared/emoji/data/LICENSE-lucide.txt`). The icons of Obsidian's callout types on a local folder's Markdown page (`src/shared/markdown-looks.mjs`, the kit's `styles/markdown.css`) are Lucide's too, as lucide-static 0.469.0 has them, but flame and list, which Lucide has drawn anew since: those as Lucide draws them now (ISC, the same licence).
- `src/shared/shipped-icon-themes/material-icon-theme-5.41.0.zip` is **Material Icon Theme** 5.41.0, first written by Philipp Kief, © 2025 Material Extensions, MIT License (https://github.com/material-extensions/vscode-material-icon-theme; `src/shared/shipped-icon-themes/LICENSE-material-icon-theme.txt`, and `extension/LICENSE.txt` in the zip): the resources of its VS Code extension alone (its `package.json`, its theme's JSON and the 1,261 icons it names; its code left out), the file icon theme Gallery ships, which a first start imports into the asset folder (`src/shared/shipped-icon-themes/README.md` says how it was made). `tests/fixtures/icon-themes/material-subset/` (a test's theme: tests/unit/icon-themes.mjs and the browser scenario `iconThemes` import it) holds a few dozen of its icons under the same licence (`tests/fixtures/icon-themes/material-subset/extension/LICENSE`).
- The five icons of GitHub's alerts on a local folder's Markdown page (info, light-bulb, report, alert, stop: `src/shared/markdown-looks.mjs`, the kit's `styles/markdown.css`) are GitHub's **Octicons** (https://github.com/primer/octicons), © GitHub, Inc., MIT License.

## The text surface: CodeMirror and its languages

The text surface a local folder's plain text files are shown and edited on (`src/editor/surface/`) is built of **CodeMirror 6** into `kit/surface/` (`src/render/surface-build.mjs`): `@codemirror/state`, `view`, `commands`, `search`, `language`, `lint`, `autocomplete`, `@lezer/highlight`, `@lezer/lr` and `@lezer/common`, and the languages of `src/shared/surface-languages.mjs`, each a chunk of its own loaded only for a file of it: `@codemirror/lang-json`, `lang-yaml`, `lang-markdown`, `lang-html`, `lang-css`, `lang-javascript`, `lang-python`, `lang-sql`, `lang-xml` and `@codemirror/legacy-modes` (its shell and Dockerfile modes, read by `@codemirror/streamparser`), with the Lezer parsers they read (`@lezer/json`, `yaml`, `markdown`, `html`, `css`, `javascript`, `python`, `xml`). All MIT License, © Marijn Haverbeke and others (https://codemirror.net, https://lezer.codemirror.net). They are npm packages of the repository's `package.json`; the npm package's `THIRD-PARTY-NOTICES.md` carries each one's licence text, as its build finds them in the bundle.

## The site's page: its three faces

The site's page (`src/site/page/`) is set in three faces, each cut to the letters its words use by `src/site/page/fonts/make.py`. The page serves each with its licence (SIL Open Font License 1.1, all three).

- `latin.woff2` is cut from **Inter** 4.001 (© 2016 The Inter Project Authors; `src/site/page/fonts/LICENSE-inter.txt`; https://github.com/rsms/inter).
- `han.woff2`, `han-first.woff2` and `han-other.woff2` are cut from **Noto Sans SC** 2.004 (© 2014–2021 Adobe, with Reserved Font Name 'Source'; `src/site/page/fonts/LICENSE-noto-sans-sc.txt`; https://github.com/notofonts/noto-cjk).
- `mono.woff2` is cut from **Geist Mono** 1.701 (© 2024 The Geist Project Authors; `src/site/page/fonts/LICENSE-geist-mono.txt`; https://github.com/vercel/geist-font).

## Small pieces in the source

- `src/shared/math-marks.mjs` draws the TeX logo from the outlines of KaTeX's `KaTeX_Main` font (Computer Modern, which KaTeX ships under the SIL Open Font License 1.1; https://github.com/KaTeX/KaTeX).
- `src/editor/page/clipboard/import/html.mjs` tests which link addresses are safe with the expression DOMPurify uses for it (`IS_ALLOWED_URI`; DOMPurify, © Cure53 and other contributors, Apache License 2.0 or Mozilla Public License 2.0; https://github.com/cure53/DOMPurify).
- `src/editor/page/clipboard/import/colors.mjs` lists the CSS named colours as TinyColor lists them (MIT License, © Brian Grinstead; https://github.com/bgrins/TinyColor).
- `src/formats/markdown/cjk-emphasis.mjs` reads a Markdown file's emphasis beside Chinese, Japanese and Korean by markdown-cjk-friendly's rule, its open and close written as micromark-extension-cjk-friendly writes them (MIT License, © 2025 Tatsunori Uchino; https://github.com/tats-u/markdown-cjk-friendly).
- `src/formats/markdown/obsidian-tasks.mjs` reads an Obsidian vault's task statuses (`- [/] x`) with a construct shaped as micromark-extension-gfm-task-list-item's, its tokens, its states and its check of a space then words after the box (MIT License, © 2020 Titus Wormer; https://github.com/micromark/micromark-extension-gfm-task-list-item).
- `src/formats/web-html/paragraph.mjs` and the paragraph operation of `src/formats/web-html/put.mjs` edit a paragraph of words through its inline tags as one, held to a signature of its structure and split into a write of each of its text nodes, after deckflow/html-editor's `public/textFieldModel.js` (`textStructureSignature`, `planTextFieldContentOperations`; MIT License, © 2026 Deckflow; https://github.com/deckflow/html-editor).
- `src/server/web-pick-frame.mjs` (element and area notes on a plain page, W5) finds a selector that names an element alone and tells which elements can be picked after React Grab's `create-element-selector.ts`, `find-unique-selector.ts` and `is-valid-grabbable-element.ts` (MIT License, © 2025 Aiden Bai; https://github.com/aidenybai/react-grab), and keeps an element's anchor (its tag, its selector, its attributes, its words) after Plannotator's `bridge-script.ts` (Apache License 2.0 or MIT License, © 2025 backnotprop; https://github.com/backnotprop/plannotator). Written anew from their ideas, no code taken.

## Number formats: numfmt

The cells of an Excel workbook are shown through their number formats by **numfmt** (MIT License, © 2020 Borgar Þorsteinsson; https://github.com/borgar/numfmt), as Excel shows them; what a Chinese Excel adds around it (its built-in formats, 上午/下午, Chinese numerals) is Gallery's own (`src/formats/xlsx/display.mjs`). It is an npm package of the repository's `package.json`; the npm package's `THIRD-PARTY-NOTICES.md` carries its licence text, as its build finds it in the bundle.

## Data a block shows

The weather card (`src/packs/gallery/weather/`, `src/packs/gallery-soft/weather/`) asks Open-Meteo's free API for the weather once the reader allows it to go online. Weather data by [Open-Meteo.com](https://open-meteo.com/), licensed under CC BY 4.0; its free API is for non-commercial use.

## Trademarks

The brand icons among the page icons are trademarks of their owners and are there to name those products. Notion, Feishu and Lark, Yuque, Microsoft Word, Excel and PowerPoint, WPS, Google Docs and the other products Gallery reads pasted or imported content from are trademarks of their owners. Gallery is not affiliated with any of them.
