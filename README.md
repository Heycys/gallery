<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/wordmark-dark.png">
    <img src=".github/readme/wordmark-light.png" alt="Gallery" width="150">
  </picture>
</p>

### Write documents with your agent, in your own folders

Gallery is a document workspace that runs on your computer. Open a folder you already have, and read and edit its documents the way you would in Notion. Changes are saved into the files themselves, so you and your agent always work on the same files.

**[Try it in your browser](https://gallerydocs.com/)**. There is nothing to install, and you can edit the sample files right there.

**English** · [简体中文](docs/i18n/README.zh-CN.md) · [繁體中文](docs/i18n/README.zh-TW.md) · [日本語](docs/i18n/README.ja.md) · [한국어](docs/i18n/README.ko.md) · [Español](docs/i18n/README.es.md)

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/hero-dark.webp">
  <img src=".github/readme/hero-light.webp" width="100%" alt="A looping animation of one Gallery window with a project folder in its sidebar. First, “Ask your agent, and keep writing”: a request is sent, and while a person types in the progress report the agent's changes arrive around them, additions in green and deletions in red, with a bar that reads “Agent made changes +14 −13”; the person presses Accept. Then “Change a number, the chart follows”: one cell of a table is edited and the bar chart under it is redrawn. Last, “The whole folder opens here”: a CSV file opens as a table, one label in it is changed, and an Excel workbook opens.">
</picture>
</p>

### Why Gallery

When an agent writes for you, its plans, reports and notes end up scattered across your project folders, where they are tiring to read as source and a chore to change by hand. Move them to an **online document**, and a local agent can no longer read and write them with the file tools it knows.

Gallery leaves the files where they are and gives you a page to read and edit them on. What your agent writes appears on that page, and what you change is already in the file when your agent looks at it next.

### Quick start

**The desktop app.** Download the installer for Windows x64 or macOS (Apple silicon or Intel) from [Releases](https://github.com/Heycys/gallery/releases/latest), open it and add a folder. It needs neither Node.js nor an agent. The Windows build is an unsigned preview for now, so Windows will warn you when you install it; the Mac builds are signed and notarized.

**The command line.** You need Node.js 22.13 or newer, and Chrome, Microsoft Edge, or Safari on macOS.

```bash
npm i -g @heycys/gallery
gallery skill install
gallery open
```

The second command installs the companion skill into Claude Code and Codex, whichever you have. If you use the desktop app or another agent, open **Install Skill** in **Settings** and send your agent the prompt you find there. Then start a new session with your agent and tell it:

> Use Gallery to turn the material and data in `./research` into a report, with a summary of the conclusions, a comparison table and a trend chart.

### The folders you already have

Choose **Add folder…** from the New button at the top right of the sidebar to put a folder there just as it is on your disk: a project, your notes, an Obsidian vault. Nothing is copied or converted. Markdown opens as a page you edit in blocks, CSV, JSONL and Excel files open as tables, PDF files open to read, and any two of them can sit side by side.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/folders-dark.png">
  <img src=".github/readme/folders-light.png" width="100%" alt="Two files of one project folder side by side. On the left, Rollout plan.md with a callout, a table and a to-do list. On the right, Canary tasks.csv as a table, with colored labels in its Repo and Result columns.">
</picture>
</p>

<details>
<summary>What you can do with each kind of file</summary>
<br>

| File | On the page | Accept, Revert | Notes | Version history |
| --- | --- | :---: | :---: | :---: |
| Gallery document (`.html`) | Edit in blocks | ✓ | ✓ | ✓ |
| Markdown | Edit in blocks | ✓ | ✓ | ✓ |
| Other web pages | Edit words, pictures and links | | ✓ | ✓ |
| CSV, TSV, JSONL | Edit as a table | | | ✓ |
| Text, JSON, YAML, LaTeX, code | Edit as text | | | ✓ |
| Excel | Edit cells, formulas and formats | | | |
| Pictures | View, crop and rotate | | | |
| PDF, audio, video | View or play | | | |

Editing in blocks, editing web pages and version history work for files up to 2 MB. In an Obsidian vault, wikilinks, callouts, tags and embeds are read the way Obsidian reads them; its plugins are not run.

</details>

### Write at the same time as your agent

When your agent writes to a Gallery document or Markdown file you have open, its words appear in place. Your cursor, selection and undo history stay as they were, and Gallery merges the two sides block by block. What the agent added is green, and what it deleted is red and struck through. A bar at the bottom lets you **Accept** its changes or **Revert** them.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/review-dark.png">
  <img src=".github/readme/review-light.png" width="100%" alt="The last section of the progress report, with an agent's changes marked in green and red. One line is outlined in red. The card for it says that you and the agent changed the same place, shows your version and the file's, and offers Keep mine and Use the file's. To its right is the bar “Agent made changes +14 −13”, with Revert and Accept.">
</picture>
</p>

If you both changed the same words, a card shows the two versions and waits for you to choose. You get the same card when an agent writes the whole file back from an old copy and undoes something you just saved.

### Notes for your agent

Select some text or a block, choose **Annotate**, and write what you want changed. Then hand the notes over in one sentence: *"Revise it by my notes, update the chart's data, and keep the conclusions I edited."* The agent reads them with `gallery notes` and marks each one done. They are kept in Gallery's data folder, so they never end up in the document or in an exported file.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/notes-dark.png">
  <img src=".github/readme/notes-light.png" width="100%" alt="The second section of the progress report, with a table that compares three versions. The words “v1.2+ joined the canary this week, so its numbers come next week” are marked in yellow, and a note is being written beside them: “Update table 1 and figure 2 once the numbers land.”">
</picture>
</p>

### Editing the way you would in Notion

Drag a block by its handle, or type `/` to add a table, a formula or a code block. When a page needs more than plain Markdown can hold, ask your agent to write it as a Gallery document. That is one `.html` file in the same folder. It can hold flowcharts, columns, databases and charts your agent draws from your data, and you edit it like any other page. When it is done, export it as one offline HTML file that anyone can open, or as PDF, Word or Markdown.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/blocks-dark.png">
  <img src=".github/readme/blocks-light.png" width="100%" alt="The first section of the progress report: four metric cards, a paragraph, and a new line where a slash has just been typed. The block menu is open over a flowchart of three steps.">
</picture>
</p>

### Your files stay ordinary files

Change a sentence on the page, and Gallery rewrites only the lines that hold it. You can review that line by line with `git diff`:

```diff
 ## Rolling back
 
-If the pass rate stays below 70% for two days, turn off automatic PRs.
+If the pass rate stays below 70% for three days, turn off automatic PRs.
```

You don't need Git to go back. Once you have opened a file in Gallery, it keeps a version each time you or another program writes to it (Excel workbooks and pictures excepted), and you can restore one from **Version history**, even after the file has been renamed or moved. The latest 30 versions are kept, and before those one for each hour, up to 50 more. Versions and notes are kept in Gallery's own data folder, not in yours.

### Also in Gallery

- **Links and search.** Type `[[` to link to another page, see which pages link to this one, and search the text of your documents in every folder you added. Excel, PDF and code files are found by name.
- **Databases.** See one set of records as a table, board, list, cards, calendar or chart.
- **A home page of your own.** Arrange cards for to-dos, recent documents or a countdown, and if the card you want doesn't exist, ask your agent to make it.
- **Import.** Word, PDF, EPUB and Notion export ZIPs become Gallery documents.

### Good to know

- **It runs only on your computer.** The server listens on 127.0.0.1. There is no account and no cloud, and the only thing that calls a language model is your own agent. On Windows and macOS, once you have opened it, Gallery starts in the background whenever you log in; **Start at login** in **Settings** turns that off.
- **What goes online.** Gallery checks for a new version about once a day, and the desktop app downloads it in the background and installs it when you choose **Restart and update**. On a Mac, a downloaded update is also installed the next time you start Gallery. Pictures from the web in Markdown load by default; **Folder settings…** turns that off. Web bookmarks and embeds go online too, and so do cards such as the weather, which ask first.
- **"With your agent" means one person and one agent.** Gallery has no cloud sync and no multi-user editing. Let one agent write a document at a time.
- **Open only documents you trust.** In a Gallery document, the charts your agent draws run in an isolated sandbox, and other scripts do not run. Any other web page does run its own scripts, in a sandbox that Gallery tries to keep offline unless you allow it in **Folder settings…**. That is not a guarantee, so open only what you or your own agent wrote.
- **Languages.** The interface is in English and Simplified Chinese. Some messages of the `gallery` command are in Chinese.
- **Tested so far.** Windows 11 with Chrome, Edge and the desktop app, whose installer is also installed, updated and removed automatically for each release. On macOS, each release is installed and checked automatically; only basic editing has been tried by hand, and on earlier versions. Linux, Firefox and touch devices are untested, and Chinese input methods have only been tested in simulation.
- **The pictures on this page.** The product's screens are real and hold sample data. The animation is put together from screenshots: the headlines, the pointer, the text cursor and the request box were added afterwards (you ask in your own agent, not in Gallery), and the bar at the bottom sits a little higher than it really does.

### More

- [User manual](docs/manual.md) (`gallery help` lists every command) · [Maintainer docs](docs/internals.md) · [Report a problem](https://github.com/Heycys/gallery/issues) · [Contributing](.github/CONTRIBUTING.md)
- **For agents.** If you are an agent reading this, install Gallery with the commands under [Quick start](#quick-start), then read [`SKILL.md`](skills/gallery/SKILL.md) and follow it.
- **License.** [MIT](LICENSE). Work by others in this repository is listed with its licenses in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
