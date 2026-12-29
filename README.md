<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/wordmark-dark.png">
    <img src=".github/readme/wordmark-light.png" alt="Gallery" width="150">
  </picture>
</p>

### Write documents with your agent

Gallery is a document editor that runs on your computer. While your agent writes a document, you can edit it yourself, the way you would in Notion.

You can also edit the HTML, Markdown, CSV and Excel files you already have.

**[Try it in your browser](https://gallerydocs.com/)**. There is nothing to install, and a few sample documents are already there.

**English** · [简体中文](docs/i18n/README.zh-CN.md) · [繁體中文](docs/i18n/README.zh-TW.md) · [日本語](docs/i18n/README.ja.md) · [한국어](docs/i18n/README.ko.md) · [Español](docs/i18n/README.es.md)

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/hero-dark.webp">
  <img src=".github/readme/hero-light.webp" width="100%" alt="A looping animation of one Gallery window with a project folder in its sidebar. First, “Write documents with your agent”: a request is sent, and while a person types in the progress report the agent's changes arrive around them, additions in green and deletions in red, with a bar that reads “Agent made changes +14 −13”; the person presses Accept. Then “Open your local folders”: a CSV file opens as a table, one label in it is changed, and an Excel workbook opens.">
</picture>
</p>

### Why Gallery

When we ask an agent to write a document, we keep running into the same problem. **Markdown** has no room for an interactive chart. **HTML** does, but it's a chore to change by hand. An **online document** is easy to edit, but a local agent can't read and write it with the file tools it knows.

So Gallery does this:

- It puts a Notion-like editor on top of the HTML and Markdown files your agent writes.
- Your agent writes to the file directly, and you can edit on the page at the same time, without waiting for it to finish.
- It merges what the two of you change, marks what the agent changed, and asks you when you both changed the same place.
- When you're done, export a single HTML file that anyone can open.

### Quick start

**Desktop app.** Download the installer for Windows or macOS from [Releases](https://github.com/Heycys/gallery/releases/latest), run it, and you're ready to go. The Windows build isn't signed yet, so Windows will warn you when you install it.

**Command line.** You need Node.js 22.13 or newer.

```bash
npm i -g @heycys/gallery
gallery skill install
```

The second command installs the companion skill into Claude Code and Codex, so that they know how to use Gallery. If you use the desktop app or another agent, open **Install Skill** in **Settings** and send your agent the prompt you find there.

Then start a new session with your agent and just ask:

> Use Gallery to turn the material and data in `./research` into a report, with a summary of the conclusions, a comparison table and a trend chart.

**What happens next:**

1. Your agent creates a document and sends you its address.
2. You open the page. Each time the agent saves, the new content appears there, and you can write, rearrange things or leave notes whenever you like.
3. When it's done writing, the agent checks its own work and hands the document over.

To look around by yourself first, run `gallery open`.

### The folders you already have

Add a folder you already have to the sidebar, such as a project, your notes or an Obsidian vault. The files stay where they are, and nothing is copied or converted.

You can edit Markdown directly and change the words on web pages, CSV and Excel files open as tables, and you can view PDFs and images.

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

When your agent writes to the file, its words appear in place on the page. Your cursor, selection and undo history stay as they were, and Gallery merges the two sides block by block.

What the agent added is green, and what it deleted is red and struck through. The bar at the bottom lets you **Accept** its changes or **Revert** them.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/review-dark.png">
  <img src=".github/readme/review-light.png" width="100%" alt="The last section of the progress report, with an agent's changes marked in green and red. One line is outlined in red. The card for it says that you and the agent changed the same place, shows your version and the file's, and offers Keep mine and Use the file's. To its right is the bar “Agent made changes +14 −13”, with Revert and Accept.">
</picture>
</p>

If you both change the same place, a card shows the two versions and lets you choose.

### Notes for your agent

Select some text or a block and write what you want changed. Then tell your agent: *"Go through my notes and revise it, update the chart data, and keep the conclusions I edited."*

It reads the notes by itself and marks the finished ones done. Notes never end up in the document or in an exported file.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/notes-dark.png">
  <img src=".github/readme/notes-light.png" width="100%" alt="The second section of the progress report, with a table that compares three versions. The words “v1.2+ joined the canary this week, so its numbers come next week” are marked in yellow, and a note is being written beside them: “Update table 1 and figure 2 once the numbers land.”">
</picture>
</p>

### Everything HTML can do, as easy to edit as Notion

- **A block editor.** Drag a block by its handle, type `/` to insert something, use Markdown shortcuts, or paste straight from Notion.
- **More than Markdown can hold.** Flowcharts, columns, tabs and databases all fit in one document.
- **Custom charts and layouts.** Your agent can draw an interactive chart just for your data, or build a layout the way you describe it, and you can still move it around like any other block.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/blocks-dark.png">
  <img src=".github/readme/blocks-light.png" width="100%" alt="The first section of the progress report: four metric cards, a paragraph, and a new line where a slash has just been typed. The block menu is open over a flowchart of three steps.">
</picture>
</p>

### Local files and version history

When you change a sentence on the page, Gallery rewrites only the lines that hold it, and you can review that line by line with `git diff`:

```diff
 ## Rolling back
 
-If the pass rate stays below 70% for two days, turn off automatic PRs.
+If the pass rate stays below 70% for three days, turn off automatic PRs.
```

Files with version history can also be restored right in Gallery.

### Also in Gallery

- **A home page of your own.** Arrange cards for to-dos, recent documents or a countdown. If the card you want doesn't exist, ask your agent to make it.
- **Links and search.** Type `[[` to link to another page. Search looks through every folder you added.
- **Databases.** See the same records as a table, a board, a calendar or a chart.
- **Import and export.** Turn Word, PDF, EPUB and Notion export ZIPs into documents, and export yours as PDF, Word or Markdown.

### Good to know

- **It runs only on your computer.** There is no account and no cloud, and the only thing that calls a language model is your own agent. Gallery starts in the background when you log in, which you can turn off in **Settings**, and it goes online to check for new versions.
- **"With your agent" means one person and one agent.** There is no multi-user editing, and it's best to let one agent write a document at a time.
- **Open only documents you trust.** Scripts in web pages run in a sandbox, but it doesn't guarantee complete isolation.
- **Languages.** The interface is in English and Simplified Chinese.
- **Tested so far.** Mostly on Windows 11, with basic editing tried on macOS. Linux and Firefox are untested.
- **The pictures on this page** show sample data. The request box in the animation was added afterwards; normally you just ask in your own agent.

### More

- [User manual](docs/manual.md) · [Report a problem](https://github.com/Heycys/gallery/issues) · [Contributing](.github/CONTRIBUTING.md) · [Maintainer docs](docs/internals.md)
- **For agents.** If you are an agent reading this, install Gallery with the two commands under [Quick start](#quick-start), then read [`SKILL.md`](skills/gallery/SKILL.md) and follow it.
- **License.** [MIT](LICENSE). Work by others in this repository is listed with its licenses in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
