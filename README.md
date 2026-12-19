<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/wordmark-dark.png">
    <img src=".github/readme/wordmark-light.png" alt="Gallery" width="190">
  </picture>
</p>

<h3 align="center">Write HTML documents with your agent</h3>

<p align="center">
  Gallery is a document editor that runs on your computer: while an agent writes an HTML document, you can edit it directly, the way you would in Notion.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@heycys/gallery"><img alt="npm" src="https://img.shields.io/npm/v/@heycys/gallery?label=npm&color=2383e2"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-2383e2"></a>
</p>

<p align="center">
  <b>English</b> · <a href="docs/i18n/README.zh-CN.md">简体中文</a> · <a href="docs/i18n/README.zh-TW.md">繁體中文</a> · <a href="docs/i18n/README.ja.md">日本語</a> · <a href="docs/i18n/README.ko.md">한국어</a> · <a href="docs/i18n/README.es.md">Español</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/hero-dark.webp">
    <img src=".github/readme/hero-light.webp" width="100%" alt="A looping animation in three acts. One: a request is typed into an input box and an agent writes a progress report: the heading, metric cards, a table and a chart appear in place as the page scrolls down, and Accept is clicked on the bar at the bottom. Two: on the same page someone presses Enter, types a sentence, makes a few words bold, types a slash to insert a code block and pastes a config into it. Three: on the home page a Recently edited card is added, then dragged to trade places with My to-dos.">
  </picture>
</p>

<!-- The online demo (once it is deployed): <p align="center"><sub><a href="https://heycys.github.io/gallery/">Open an exported document online</a></sub></p> -->

## Why Gallery

Ask an agent to write a document and you often run into the same problem. Have it **write Markdown**, and there is no place for an interactive chart. Have it **write HTML**, and changing anything yourself is a chore. Use an **online document**, and a local agent can't read and write it with the file tools it knows.

What Gallery does about it:

- It puts a Notion-style editor on top of the HTML file the agent writes.
- The agent writes the document's `.html` file directly, and you edit the same document the way you would in Notion. Neither gets in the other's way.
- Gallery merges the two sides by itself, marks what the agent changed, and waits for you where the two conflict.
- When the document is done, export it as a standalone HTML file (or another format) that anyone can open.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/flow-dark.png">
    <img src=".github/readme/flow-light.png" width="100%" alt="Three windows in one picture. In a terminal, the agent takes a one-line request, creates the document file with gallery new and exports it with gallery export. In the middle, the same document open in Gallery, listed under My documents in the sidebar. In front, the exported file open in an ordinary browser from a file:// address.">
  </picture>
</p>

## Quick start

```bash
npm i -g @heycys/gallery
gallery skill install
```

The second command installs the companion skill into Claude Code (`~/.claude/skills/gallery`) and Codex (`~/.codex/skills/gallery`), whichever you have. Then just tell your agent:

> Use Gallery to turn the material and data in `./research` into a report, with a summary of the conclusions, a comparison table and a trend chart.

**What happens next:**

1. The agent reads your standing writing preferences (`~/.gallery/preferences/`), runs `gallery new` to create the document, and sends you its local address.
2. Once the page is open in your browser, whatever the agent saves appears on it right away. You can write, rearrange, or select some text and leave a note at any time.
3. When the document is done, the agent checks it with `gallery check`, looks at the pictures it takes of any new or changed charts and layouts, and hands the document to you. It writes the single offline file with `gallery export` when you ask for one.

**Other ways to start:**

- **Download the skill and let your agent install it.** Get `gallery-skill-<version>.zip` from [Releases](https://github.com/heycys/gallery/releases), send it to your agent and ask it to install it.
- **Use the desktop app.** The [Releases](https://github.com/heycys/gallery/releases) page has an unsigned preview for Windows x64 and signed, notarized installers for Apple silicon and Intel Macs. The desktop app includes Node.js.
- **Look around the workbench first.** Run `gallery open`, or bring in a document you already have with `gallery import ./notes.md` (Markdown, Word, PDF, HTML, CSV, EPUB and Notion export ZIPs).
- **Things to say next:** *"Revise it by my notes, update the chart's data, and keep the conclusions I edited."* · *"Make me a home page with my to-dos, recent documents and a launch countdown."*

**Requirements:** Node.js `22.13` or newer. Edit in desktop **Chrome**, **Microsoft Edge** or **Safari on macOS**. The pictures `gallery check` takes and PDF export need Chrome or Edge. The desktop app doesn't need Node.js.

## How it works

A document is one `.html` file, and it can live in any folder of yours. The sidebar's columns are folders: **My documents** (`~/Documents/Gallery`) is there from the start, and **Add folder…** (or `gallery folder add`) puts another one beside it, such as a project, a notes folder or an Obsidian vault.

```text
~/Documents/Gallery/                # My documents, the default folder (any folder of yours works the same way)
├── release-review.html             # a document: the one source (shared by the agent, the editor and Git)
├── assets/                         # its images and attachments, beside it
└── meeting-notes.md                # Markdown, CSV and JSONL files are shown and edited where they are
```

What Gallery records itself stays out of your folders: your notes on a document (never in the document or the export), its version history and, by default, the files you export are in Gallery's data folder, and your custom blocks, canvas pages (the home page is one), extensions and writing preferences are in `~/.gallery/`.

A document is standard, plain-text HTML on your disk (its `<head>` says `gallery:format` and holds the document's own id), so your agent, Git and any editor can read and write it. Change a sentence on the page and Gallery rewrites only the lines that hold it, leaving every other byte as it was, so `git diff` can be reviewed line by line.

Coming from Gallery 0.4, where a document was a folder holding `doc.html` and `doc.json`? An old workspace shows in the sidebar as a card with **Start migration** (or run `gallery migrate <path>`); the [user manual](docs/manual.zh-CN.md) has the details.

## Features

### Both of you write at once, without interruption

When the agent writes to the file, what it wrote appears in place on the page. Your cursor, selection and undo history stay as they were. Gallery merges the two sides block by block.

What the agent added is marked in green, and what it deleted is shown in red, struck through. A bar at the bottom lets you **Accept** or **Revert** its changes. Every version in **Version history** can be restored.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/review-dark.png">
  <img src=".github/readme/review-light.png" width="100%" alt="A document with the agent's changes marked: added words in green, deleted words struck through in red. The bar at the bottom reads “Agent made changes +14 −13”, with Revert and Accept. Beside it a conflict card shows your version and the file's, with Keep mine and Use the file's under them.">
</picture>

If you and the agent both changed the same spot, a card lets you choose. **No text is lost.** If the agent rewrites the whole file from an old copy and undoes something you just saved, you get a card too. Gallery does all it can not to lose a word by accident.

### Leave notes, hand them back

Select text or a block and write what you want changed. The agent reads the notes itself with `gallery notes`. Notes are kept in Gallery's data folder, so they never end up in the document or the exported file.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/notes-dark.png">
  <img src=".github/readme/notes-light.png" width="100%" alt="A sentence selected in a document is marked in yellow, with a note being written beside it: “Update table 1 and figure 2 once the numbers land.” In the terminal at the lower right, gallery notes prints the same note: its text and the words it quotes.">
</picture>

### The expressiveness of HTML, edited like Notion

- **A block editor you can use at once:** drag handles, the `/` menu (with a Chinese input method `、` opens it too; type letters to filter), Markdown shortcuts, selection across blocks, and pasting straight from Notion and Feishu.
- **Far denser than Markdown:** tables with merged cells and sorting, KaTeX math, Shiki code highlighting, toggle lists, tabs, callouts, detail cards, step flowcharts, web bookmarks and embeds are all built in.
- **Free-form figures and custom blocks:** the agent can draw an interactive figure in D3 for the data at hand, or write a custom whole block with styles of its own for a special layout. On the page you can still move it as one block and edit the words in it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/editing-dark.png">
  <img src=".github/readme/editing-light.png" width="100%" alt="The block menu that typing a slash opens in a document: To-do list, Table, Block equation and Code, then Text, Small text and the headings. In the text to its right, “the same main model” is selected and bold, with the format bar under it and bold switched on.">
</picture>

### Make the home page your own

The home page is a canvas of cards you can drag and resize: notes, to-dos, a countdown, a habit tracker, recently edited documents, an edit heatmap, the weather. Ask your agent for a card that isn't there and it builds one with `gallery block`, or a whole page with `gallery page`. For example:

> Design a progress card for my home page where I can change this week's target and how many are done.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/home-dark.png">
  <img src=".github/readme/home-light.png" width="100%" alt="Four cards on the home page's canvas: a countdown (12 days to launch, with a month calendar), a note, My to-dos and Recently edited. The countdown is held by its grip, and the canvas shows the dots that cards snap to.">
</picture>

## Common commands

Everything an agent needs from the workbench (create, read, favorite, version history, notes, export and so on) has an equivalent `gallery` command, so it never has to click through the interface with browser automation. A document is a file, so moving, renaming and deleting one is the agent's own file tools' work:

| Command | What it does |
| --- | --- |
| `gallery open [<file>]` | Starts the local server (it listens on `127.0.0.1` only) and opens the workbench, or one document, in your default browser |
| `gallery new <file.html> "<title>"` | Creates a document at that path, starts the local server and prints the document's address |
| `gallery import <file> [--to <folder>]` | Turns Markdown, HTML, Word, PDF, CSV, EPUB or a ZIP (Notion exports included) into documents |
| `gallery list [<words>...]` | Lists the sidebar's folders and their files, or the ones that match the words (`--json` too) |
| `gallery folder add <path>` | Puts a folder of yours in the sidebar (`list` and `remove` too) |
| `gallery notes <file>` | Shows a document's notes, marks them done or removes them |
| `gallery history <file>` / `revert` | Shows earlier versions and restores one, or takes back the agent's changes you have not accepted |
| `gallery check <file>...` | A read-only check of a document's structure, assets and inline scripts, with pictures of its new or changed charts and layouts to look at |
| `gallery export <file.html>...` | Runs the check and writes the single offline file (to `exports/` in Gallery's data folder, or where `--out` says; also `--format pdf\|markdown\|docx`) |
| `gallery migrate <path>` | Plans, then (with `--run`) turns a 0.4 workspace and its documents into single `.html` files |
| `gallery block` / `gallery page` | Creates, installs, checks and tests custom blocks, block packs and custom canvas pages |
| `gallery doctor` | Checks the Node version, the installed skill, whether Gallery's data folder can be written and the local browser |

For every option, run `gallery help` or see the [user manual](docs/manual.zh-CN.md) (Chinese for now).

<details>
<summary><b>And also</b></summary>
<br>

- **Writing preferences.** Your standing rules for the agent (what to write, in what order, how to title things) live in `~/.gallery/preferences/`. The agent reads them before it writes.
- **A dot when something changed.** When your agent updates a page you aren't looking at, a blue dot appears next to it in the sidebar.
- **Workbench.** The folders of your disk as they are (any folder you add, with Markdown, CSV and JSONL files shown and edited too), collections that gather documents from different folders, favorites, full-text search, presentation view. Light and dark themes; the interface is in English and Chinese.
- **Extensions.** Add panels and settings to the workbench, with a backend of their own.

</details>

## Good to know

- **It runs only on your computer.** The server listens on 127.0.0.1, so only this computer can reach it. There is no account and no cloud; the only thing that calls a language model is your own agent. Bookmarks, embeds and online cards such as the weather go online, and cards ask first. Once a day, in the background, `gallery` also asks the npm registry (the one your npm uses) whether there is a newer version; `GALLERY_NO_UPDATE_CHECK=1` turns that off. Installed with `npm i -g` on Windows or macOS, Gallery starts its server when you log in; turn that off with **Start at login** in **Settings**, or with `gallery startup disable`.
- **"Together" means you and your agent.** Gallery has no cloud sync and no multi-user editing. Let one agent write a document at a time.
- **A document's own scripts do not run inside Gallery.** The charts an agent draws are drawn in an isolated sandbox, any other script shows a note, and **Isolated preview** runs a whole document read-only in a sandbox. Still, open only documents that you or your own agent wrote.
- **Tested so far:** Windows 11 with Chrome and Edge, and macOS with Chrome and Safari (basic editing and saving). Linux, Firefox and touch devices are untested, and Chinese input methods have been tested by simulation only.
- **The pictures on this page** show the product's real pages: every picture at rest is a state the product was really in, and the motion between them is replayed frame by frame. The arrangement was made afterwards: where the windows sit, the enlarged pieces laid over them, the request box at the start of the first picture, the terminal windows (their commands and output are real), the browser's address bar and the pointer. The documents and the home page in them hold sample data.

## How it's tested

Merging two writers into one file is the part that has to be right, so it gets the most testing:

- over 700 scenarios that drive a real Chrome, including simulated input-method typing;
- randomized runs in which a person and an agent take turns editing the same document: the file and the page must agree, and every character either ends up in the file or is listed for you to copy;
- before every release, the packed build is installed and every command is run once.

## For agents

If you are an agent reading this: install Gallery with the two commands under [Quick start](#quick-start), then read [`SKILL.md`](skills/gallery/SKILL.md) and follow it.

## More

- [User manual](docs/manual.zh-CN.md) (Chinese for now) · [`SKILL.md`](skills/gallery/SKILL.md) · [Maintainer docs](docs/internals.md) · [Releases](https://github.com/heycys/gallery/releases)
- **Contributing.** The most useful help right now is trying Gallery on macOS or Linux, or in Safari and Firefox, and [reporting what you see](https://github.com/heycys/gallery/issues). For bugs, include your OS, browser, Node version and Gallery version. To work on the code, start with [CONTRIBUTING.md](.github/CONTRIBUTING.md).
- **License.** [MIT](LICENSE). What the repository holds of others' work (the emoji pictures and data, the icon sets) is listed with its licences in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
