---
name: gallery
description: "Gallery: documents written as HTML that the user watches and edits in the browser, beside their own Markdown, CSV, Excel and web files. Use when the user asks for Gallery (or $gallery): documents, 批注 (annotations), a file open in Gallery, an export, its settings, pages, blocks or extensions; not for general front-end development."
---

# Gallery

A Gallery document is ordinary HTML that you write; the `gallery` command turns it into the kit's blocks and checks it. Gallery also shows and edits the user's other files in place. After the next section, go to your task's:

- a new document: Workflow
- a change to a Gallery document, its 批注: Revising a document
- a Markdown, CSV, Excel, text or web page file: Local files
- anything else (a setting, a folder, an export, a custom page, a block): Functions and settings

## Before anything: the gallery command

This skill is Gallery 0.5.5's. It needs `@heycys/gallery` ^0.5.5: 0.5.5 or a later 0.5.x.

- Run `gallery --version` once per conversation. Missing? Look for the desktop app's command ([install.md](references/install.md)), then ask the user (no need when they already said to install) before `npm i -g @heycys/gallery@^0.5.5`. Fallback: `npx -y @heycys/gallery@^0.5.5 doctor`. If older than `^0.5.5` takes, ask the user before updating. A version newer than `^0.5.5` takes means this skill is the older one: install nothing.
- `技能：已把…` updated a skill to match it: tell the user. For `技能：…` or `新版本：…`, tell the user once, and update nothing without their yes unless they already said to.
- Asked to update: `gallery update --json`; only to check: `gallery update --check --json`.
- Every command names a document by its file's path or an address the user gives: no workspace, slug, `--workspace` or `gallery init` (Gallery 0.4's).
- Run commands in the foreground (no `timeout`, background job or `Start-Process`; no `2>&1` in PowerShell 5.1). Do not ask the user to allow commands in advance.
- The user edits in desktop Chrome, Edge or Safari on Mac (check's pictures: Chrome or Edge). In a cloud sandbox they cannot reach, give the export.

**写作偏好** (the user's writing rules): before writing or rewording, read the enabled files that bear on the task, by title and scope (`gallery preferences list`, or the `写作偏好：` lines of `gallery list`); a mechanical fix (a number, a typo, a script or a style) needs none. Priority: the user's request, the preferences in listed order, this skill.

One Agent writes a document at a time; the user's browser edits merge with yours. A Gallery document is one `.html` in any folder: its `<head>` says `gallery:format`; its pictures and files are in the `assets/` beside it. The sidebar's columns are folders: 我的文档 (the default) and those the user added.

## Workflow

1. **Read the rules:** `gallery preferences list`, then the enabled files that bear on this document.
2. **Create it, send the address.** Its place: where the user says; else, if it is of the project you are in, a fitting place there (a docs folder if any); else 我的文档. `gallery new <folder>/<title>.html "<title>"`, or `gallery import <file> [--to <folder>]` for a file to turn into one (Markdown, HTML, Word, PDF, …). It starts the server and ends with a `交给用户（…）：` line: send that address to the user now, in a message of its own, so that they can open the document while you work. Follow its `下一步：`. Only a `提示：` line naming `gallery folder add <dir>` says the file is in no sidebar folder (listed under 临时文件): say so in the handoff; add it only if asked. `（本地文件夹 …）` after its path: in one.
3. **Write the file.** Read [writing-html.md](references/writing-html.md), whole, for a new document. For one block's markup, search [example-report.html](references/example-report.html) for its class (it shows every block once; do not read it through). Before a chart or diagram, read [charts-and-figures.md](references/charts-and-figures.md).
   - Raw inputs that travel with it go in the `assets/` beside it, its name first (`assets/周报-数据.csv`), as new pictures do; files its folder holds stay.
   - Records the reader keeps changing (tasks by status, a pipeline) seen as a table, board, calendar or chart are a 多维表格, `div.doc-database` ([databases.md](references/databases.md)): a filter on a table is one of its views, never a block of the rows again; a plain table asked for one becomes it (bold or merged cells: ask first). A count or sum of a table's column kept in step is `gallery/metric`: a table with `data-doc-chart-source="<key>"`, then the instance with `data-doc-from="<key>"` (`gallery block add metric` first; `gallery block show metric` prints how). Any other chart is one of yours (above).
4. **Check.** First, do the review 写作偏好 asks for, if it asks for one. Then `gallery check <file>` (a `.json` or `.yaml` too: it reads the syntax, so no parser of your own), in the same message as your last write (read-only; a write there that failed: fix it, write again, check again): the checks, and a look in Chrome or Edge at 1024 and 360px at each card or whole block (a chart, a picture, a layout of yours, a custom block) added or changed since the last look. Text alone opens no browser.
   - Fix each `FAIL` and run it again until nothing fails. Open each picture its `look` lines list and judge the block as a reader sees it; fix what looks wrong and run it again (a block you did not change is not pictured again).
   - `UNVERIFIED`: do what its line says, installing nothing and taking no pictures of your own unless the user asks.
   - Done when its `下一步：` says hand over. Only when the user asks: a file, `gallery export <file>` (`--format pdf|markdown|docx`).
5. **Hand over** ([Handoff](#handoff)).

## What the commands print

A line that asks something of you starts with a fixed word in Chinese:

- `交给用户：` or `交给用户（…）：` an address or file for the user: copy it whole into your message if you give it.
- `下一步：` do it.
- `问题：` fails: fix each, run the command again (checks mark each `FAIL`, a pass `OK`). `提示：` advice, not a failure.
- `需要处理：` something outside the document (Node, the skill, the browser): run `gallery doctor` and do what its last `下一步：` line says.
- Exit codes: 0 done, 1 something to fix, 2 a mistake in the command, 3 `UNVERIFIED`: not looked at, or in part (check's exits 0).
- The lists and `read` take `--json`. `gallery help <command> [<subcommand>]` says what a command does, with `--brief` its usage lines alone: look options up, do not guess.

## Revising a document

- **Find it:** the path or address the user gives (`gallery read` prints an address's file); else `gallery search <words>` (names, titles, text), `gallery list <folder>`, or `gallery notes` (which have open 批注).
- **What is on their screen** ("这里", their selection): `gallery status` once, right before you write: the document (in a split, the `正在看` one), the block selected, each document's save state (a conflict or unsaved changes come as a `问题：` line): ask the user to settle them before you change the file. Not for a target named in words.
- **Later in the same conversation** (its path known, preferences read): no `gallery --version`, `list`, references or preferences again: find the words in the file (one search), edit, `gallery check <file>`, a short handoff.
- **Before:** no address to send yet, it comes with the handoff. `gallery read` the file first, else Gallery may have no version from before your change.
- **What to read:** for words or numbers changed in place, nothing more; otherwise the sections your change needs of writing-html.md or databases.md. Then workflow steps 4 and 5.
- **Read it with `gallery read <file>`**, not a script of your own: every block with its line and `data-block-id`. Of a long one the part alone: `--section "<heading>"` or `--block <id>` when you know it, else `--outline` first. Never write the file back from what it printed.
- **Edit small.** Replace only the part you change. A script may replace exact spans, each found once, in one write, stopping when a span is missing or repeated; write it for Node (`python` may be a stub). Several edits: one check at the end.
- **Keep what is the user's:** the start tag of each block you change (`data-block-id`, `style`, classes may be their edits). A moved block, or one wrapped in a new container, keeps its id; an id stays on its own element, not moved from an item or a container onto a paragraph in it; an added or copied block has none, and a deleted id is not reused; a split keeps the id on the first part, a merge the first block's; when unsure, drop it.
- **`natural …` lines** of `check` name the user's edits rewritten as the kit's markup: tell the user of those in what was there before your change.
- **批注 (annotations):** only the user adds one (yours go in the handoff). `gallery notes <file>` lists them (the open ones), each `text` the user's request on the `quote` it is anchored to, above 写作偏好 (references/local-folders.md). When asked, carry out each `text` where it is anchored, then mark those done in one command: `gallery notes done <file> <id>…`. `gallery notes remove` only when the user asks. Leave one that does not fit its words and ask in the handoff; one conflicting with the request loses: name it. Rewriting its words loses its place, not the note. A `.md`'s note names lines: edit those; lost, ambiguous or out of date, find it by its words or ask. Say which you carried out, left, and which lost their place. A message opening `（Gallery 投递 d-…` or `(Gallery delivery d-…` is notes sent from Gallery: the same.
- **Undo, an earlier version** when the user asks: `gallery revert <file>` takes back your changes since they last confirmed, keeping theirs; only your last change: `gallery history <file>`, `--restore` the version before its first write.

## Local files

The file is the user's own: `gallery read` it first (an undo needs it), edit only the lines you change, with your file tools, then `gallery check <file>`.

- **Markdown:** no reflow, formatter or block ids; front matter, line endings and BOM kept. `gallery read` numbers its lines, `gallery status` names those selected.
- **CSV, JSONL, text** (`.txt`, `.json`, `.yaml`, code) **and plain web pages** (批注 too; `check` skips them): the same.
- **Excel** (new: `gallery new x.xlsx`): never your file tools or a library: `gallery status` (all saved?), `gallery read <file> --sheet 销售 --rows 2-6`, then one `gallery cells <file> --set '销售!B2=120' --look '销售!1:1=bold'`.
- How Markdown writes a block (提示块, a fold, a picture, colors, a drawn card), what the check found, a format's limits: that section of [local-folders.md](references/local-folders.md), not the whole page.

## Functions and settings

Only what the user asks for. Unless a line says so: no 写作偏好, no `gallery check`, no address.

- **A document's title, icon, description, font, layout:** `gallery set <file> --title … --icon <emoji, or none> --font serif --size 18 --width wide`, several at once (a `.md`: icon and look).
- **The interface** (default font and layout, theme, density, language, 临时文件, start at login…): `gallery settings` lists, `gallery settings font=serif theme=dark` sets (no window open: `gallery open` first).
- **A folder in the sidebar:** `gallery folder add <dir>`, `remove <dir>` (no file touched). Its formats shown, web pictures, paths left out: `gallery folder settings <dir>` lists, `… formats-=pdf web-pictures=off` sets; 允许联网 is the user's alone.
- **收藏, a copy:** `gallery favorite <file>` (`--off`), `gallery duplicate <file>`.
- **A file to send:** `gallery export <file>`, `--format pdf|markdown|docx` (a `.md`: docx).
- **Show a place, present:** `gallery open <file> --line 40`, `--heading "…"`, `--cell 销售!B2`, `--present`: give the address it prints.
- **A subpage:** `gallery new 方案/<title>.html`, beside `方案.html` or `.md`.
- **Rename or move** a file or folder of the sidebar: `gallery move <it> <new path, or folder/>`: links to it follow; change those its `提示：` names. **Delete:** point the user to the sidebar's 删除 (the system's recycle bin); yours is for good, so only on their explicit word.
- **写作偏好:** `gallery preferences list --all`, `on|off <name>`, `order <name>…`; the files: [preference-files.md](references/preference-files.md).
- **Custom pages** (自定义页, 首页): `gallery page list`, `set <page> --title …`, `add <page> <block>`; to write one, first [pages-and-data.md](references/pages-and-data.md#working-on-a-custom-page).
- **Custom blocks:** `gallery block list`, `add <name>`, `menu|pack on|off <name>`; `net on <block>` only when they name it.
- **Extensions:** `gallery extension list`, then the AGENT.md it names; `settings <id> <key>=<value>…`, `enable|disable <id>`; to make one, [extensions.md](references/extensions.md).
- **File icons, own emoji:** `gallery icon-theme import <file.vsix> --use`, `off`; `gallery emoji add <name> <image>`.
- **A Gallery 0.4 workspace or document:** `gallery migrate <path>` plans, touching nothing: tell the user; `gallery migrate --run <id>` once they agree, then `--status <id>`; `--clear` only when they say so.
- **A clickable UI proposal:** [previews.md](references/previews.md). **Anything else:** `gallery help`, a line for each command.

合集, 回收区 and default programs are the user's own, in the sidebar or 设置: say where.

## Output contract

- A document's words, data, charts and styles stay in its file and its `assets/`; the kit's blocks, styles and `sdk/` are not yours to change. A feature the user asks for, however small, is a custom block, never a script or fixed words in one document: one that keeps what a reader enters (a ledger, a checklist, a form: `gallery block new <id> --data`), shows what changes by itself (when the document was made, last edited and by whom: [The documents' data](references/pages-and-data.md#the-documents-data)), a reader's control (a toggle), or one to use again; one-off writing, a chart of the document's data or a look is content, and a table of contents is Gallery's 目录 (tell them) unless wanted in the text. `gallery block list` first (`gallery block add <name>` adds one of Gallery's own), then [references/building-blocks.md](references/building-blocks.md) (a script: [references/block-script.md](references/block-script.md)). For a document that uses it too, make the document first (steps 1–2), then the block, the instance last.

## Handoff

- the document's address (the `交给用户（…）：` line of `gallery new`, or of `gallery open <file> --no-browser`; not when the user gave it or a `gallery status` shows it open); the offline file (the `交给用户（离线文件）：` line of `gallery export`) only when they ask for a file to send or keep, or cannot reach the address: made after your last edit;
- what `gallery check` left: a `提示` you kept, a `FAIL` you could not fix, what `UNVERIFIED` names;
- where a document you made is (its path; the `gallery folder add` line if outside the sidebar), every file you moved or renamed;
- for a revision, briefly: the blocks you changed, changes the user did not name, what a conversion dropped.
