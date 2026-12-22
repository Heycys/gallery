---
name: gallery
description: "Gallery: an agent-first, HTML-native document tool. You write a document as ordinary HTML; the user watches and edits it in the browser as you write it and gets one offline HTML file. Use when the user asks for Gallery (or $gallery); not for general front-end development."
---

# Gallery

A Gallery document is ordinary HTML that you write; the `gallery` command turns it into the kit's blocks and checks it.

## Before anything: the gallery command

This skill is Gallery 0.5.3's. It needs `@heycys/gallery` ^0.5.3: 0.5.3 or a later 0.5.x.

- Update on request: `gallery update --json`. Check only: `gallery update --check --json`, then stop. See [install.md](references/install.md).
- Run `gallery --version` once per conversation. Missing? Check desktop first, then ask the user (no need when they already said to install) before `npm i -g @heycys/gallery@^0.5.3`. Fallback: `npx -y @heycys/gallery@^0.5.3 doctor`. If older than `^0.5.3` takes, ask the user before updating. A version newer than `^0.5.3` takes means this skill is the older one: install nothing.
- `技能：已把…` updated a skill to match it: tell the user. For `技能：…` or `新版本：…`, tell the user once, and update nothing without their yes unless they already said to. Continue the task.
- Every command names a document by its file's path or an address the user gives: no workspace, slug, `--workspace` or `gallery init` (Gallery 0.4's).
- Run commands in the foreground without `timeout`, background job or `Start-Process`. Ask the user to allow `gallery *` (`gallery.cmd *` in PowerShell); in PowerShell 5.1 give no `2>&1`. Resolve `references/` and `sdk/` from this file's folder.
- Edit at `交给用户（…）：` in desktop Chrome, Edge or Safari on Mac (check's pictures: Chrome or Edge). In an unreachable cloud sandbox, give the export.

**写作偏好** (the user's writing rules): before writing or rewording, read the enabled files that bear on the task, by title and scope (the `写作偏好：` lines of `gallery list` name them, as `gallery preferences list` does); a mechanical fix (a number, a typo, a script or a style) needs none. Priority: the user's request, the preferences in listed order, this skill. Change preference files, their order or on/off state only when asked ([references/preference-files.md](references/preference-files.md)). A custom page has none.

One Agent writes a document at a time; the user's browser edits merge with yours. A Gallery document is one `.html` in any folder: its `<head>` says so (`gallery:format`, `gallery:id`) and holds its title, description and look; its pictures and files are in the `assets/` beside it. The sidebar's columns are folders: 我的文档 (the default) and those the user added.

## Workflow

1. **Read the rules:** `gallery preferences list`, then the enabled files that bear on this document.
2. **Create it, send the address.** Its place: where the user says; else, for a document of the project you are in, a fitting place in it (a docs folder if any); else 我的文档. `gallery new <folder>/<title>.html "<title>"`, or `gallery import <file> [--to <folder>]` for a file to turn into one (Markdown, HTML, Word, PDF, …). It starts the server and ends with a `交给用户（…）：` line: send that address to the user now, in a message of its own, so that they can open the document while you work. Follow its `下一步：`. Only a `提示：` line naming `gallery folder add <dir>` says the file is in no sidebar folder (listed under 临时文件): say so in the handoff; add it only if asked. `（本地文件夹 …）` after its path: in one.
3. **Write the file.** Read [references/writing-html.md](references/writing-html.md), whole, for a new document. For one block's markup, search [references/example-report.html](references/example-report.html) for its class (it shows every block once; do not read it through). Before a chart or a diagram, read [references/charts-and-figures.md](references/charts-and-figures.md).
   - Raw inputs that travel with it go in the `assets/` beside it, its name first (`assets/周报-数据.csv`), as new pictures do; files its folder holds stay.
   - Records the reader keeps changing (tasks by status, a pipeline) seen as a table, board, calendar or chart are a 多维表格, `div.doc-database` ([references/databases.md](references/databases.md)): a filter on a table is one of its views, never a block of the rows again; a plain table asked for one becomes it (bold or merged cells: ask first). A count or sum of a table's column kept in step is `gallery/metric`: a table with `data-doc-chart-source="<key>"`, then the instance with `data-doc-from="<key>"` (`gallery block add metric` first; `gallery block show metric` prints how). Any other chart is one of yours (above).
4. **Check.** First, do the review 写作偏好 asks for, if it asks for one. Then `gallery check <file>` (a `.json` or `.yaml` too: it reads the syntax, so no parser of your own), in the same message as your last write (read-only; a write there that failed: fix it, write again, check again): the checks, and a look in Chrome or Edge at 1024 and 360px at each card or whole block (a chart, a picture, a layout of yours, a custom block) added or changed since the last look. Text alone opens no browser.
   - Fix each `FAIL` and run it again until nothing fails. Open each picture its `look` lines list and judge the block as a reader sees it; fix what looks wrong and run it again (a block you did not change is not pictured again).
   - `UNVERIFIED`: do what its line says, installing nothing and taking no pictures of your own unless the user asks.
   - Done when its `下一步：` says hand over. Only when the user asks: a file, `gallery export <file>` (`--format pdf|markdown|docx`).
5. **Hand over** ([Handoff](#handoff)).

## What the commands print

A line that asks something of you starts with a fixed word, in Chinese whatever the user's language:

- `交给用户：` or `交给用户（…）：` an address or file for the user: copy it whole into your message when you give them one.
- `下一步：` do it.
- `问题：` fails: fix each, run the command again (checks mark each `FAIL`, a pass `OK`). `提示：` advice, not a failure.
- `需要处理：` something outside the document (Node, the skill, 我的文档, the browser): run `gallery doctor` and do what its last `下一步：` line says.
- Exit codes: 0 done, 1 something to fix, 2 a mistake in the command, 3 `UNVERIFIED`: not looked at, or in part (check's exits 0).
- The lists (`list`, `folder list`, `page list`, `block list`, `notes`, `history`, `status`, `migrate`) and `read` take `--json`. `gallery help <command> [<subcommand>]` gives a command's options: look one up instead of guessing.

## Revising a document

- **Find it:** the path or address the user gives (every command takes either; `gallery read` prints an address's file); else `gallery list <words>`: the sidebar's folders, each with its files whose path holds the words (`gallery list <folder>`: all of one).
- **What is on their screen** ("这里", their selection, "this paragraph"): `gallery status` once, right before you write: the document in their browser (in a split, the `正在看` one), the block selected, each document's save state (a conflict or unsaved changes come as a `问题：` line): ask the user to settle them before you change the file. Not for a target named in words.
- **Later in the same conversation** (its path known, preferences read): no `gallery --version`, `list`, references or preferences again: find the words in the file (one search), edit, `gallery check <file>`, a short handoff.
- **Before you change anything:** no address to send yet, it comes with the handoff. Gallery keeps the version before your change by itself (「Agent 的修改」 marks it).
- **What to read:** for words or numbers changed in place, nothing more; otherwise what your change needs of references/writing-html.md or references/databases.md. After the change, workflow steps 4 and 5.
- **Read it with `gallery read <file>`**, not a script of your own: every block with its line and `data-block-id`, none left out (a long one: `--outline`, then `--section <id>`). Never write the file back from what it printed.
- **Edit small.** Replace only the part you change. A script may replace exact spans, each found once, in one write, stopping when a span is missing or repeated; write it for Node (`python` may be a stub). Write files with the file tool, one per call. A change of several edits: make them one right after another.
- **Keep what is the user's:** the start tag of each block you change (`data-block-id`, `style`, classes may be their edits). A moved block, or one wrapped in a new container, keeps its id (cut and paste the element as it is); an id stays on its own element, not moved from an item or a container onto a paragraph in it; an added or copied block has none, and a deleted id is not reused; a split keeps the id on the first part, a merge the first block's; when unsure, drop it.
- **A block made another** (a table made Sheet tabs, a list a flowchart) keeps what the old one held: numbers, units, scope line, colors.
- **`natural …` lines** (of `check` or `export`) say which elements the user's edits in Gallery rewrote as the kit's markup: tell the user of those in what was there before your change.
- **Beyond the request:** change what the revision needs; name it in the handoff.
- **批注 (annotations):** `gallery notes <file>` lists them (the open ones), each `text` the user's request on the `quote` it is anchored to, above 写作偏好 (references/local-folders.md). When asked, carry out each `text` where it is anchored; leave one that does not fit its words and ask in the handoff; one conflicting with the request loses: name it. `gallery notes done <file> <id>…` those carried out: they go to 已完成 (the user can reopen); `gallery notes remove` only when the user asks. Rewriting its words loses its place, not the note (`gallery check` says; the user re-places it). A `.md`'s note names lines: edit those, no mark, comment or id; if lost, ambiguous or out of date, find it by its words or ask, not by its old line. Say which you carried out, left, and which lost their place. A message opening `（Gallery 投递 d-…` or `(Gallery delivery d-…` is notes sent from Gallery: the same.
- **Undo** when the user asks: `gallery revert <file>` takes back your changes since they last confirmed, keeping theirs; only your last change: `gallery history <file>`, `--restore` the version before its first write.

## Markdown in a local folder

A `.md` in a folder is the file itself: edit only the lines you change, with your file tools (no reflow, formatter or block ids; front matter, line endings, BOM kept), then `gallery check`. `gallery read` numbers its lines, `gallery status` names those selected. A CSV, JSONL, plain page (批注 too; `check` skips it) or text (`.txt`, `.json`, `.yaml`) the same; an `.xlsx` is read only. More: [references/local-folders.md](references/local-folders.md).

## Organizing documents

Collections (合集) are the user's, made in the sidebar.

- **New document:** where step 2 says. A page's subpages are the files in `方案/` beside `方案.html` or `.md`: `gallery new 方案/<title>.html` makes one (and the folder).
- **Rename, move or delete** a file only when asked, with your file tools (a move takes the pictures in `assets/` it alone uses along; a page, its subpages), then `gallery check` the documents linking to them. Deleting: point the user to the sidebar's 删除 (the system's recycle bin); yours is for good, so only on their explicit word.
- **Copy** with `gallery duplicate <file>` (a new `gallery:id`; history and annotations stay with the original), not by copying the file.
- **Title, icon, description, font, layout:** `gallery set <file> --title … --icon <emoji, or none> --description … --font …` writes the `<head>` and header together (not the file's name).
- **Folders, favorites** only when asked: `gallery folder add <dir>`, `gallery favorite <file>`. Extensions: `gallery extension list`, then the AGENT.md it lists ([references/extensions.md](references/extensions.md)).
- **File icons** only when asked: `gallery icon-theme list`, `import <file.vsix> [--use]` (a VS Code theme), `use <theme>`, `off`.
- **Gallery 0.4's workspaces and documents** (a folder with `gallery.json`; `doc.html` beside `doc.json`) are read-only until migrated: `gallery migrate <path>` plans, touching nothing; tell the user the plan, `gallery migrate --run <id>` once they agree; after, `--status <id>` is the report: say what needs a look, ask before installing. `--clear` only when they say so.
- **Custom pages (自定义页)** are the user's own pages in the sidebar, which you design when they ask ("首页加一张卡片…"). A page is no document (no 写作偏好, no export): read [Working on a custom page](references/pages-and-data.md#working-on-a-custom-page) first. Reorder or rename pages only when asked.

## Output contract

- The `.html` and its `assets/` are the editable source; what Gallery keeps of it (history, annotations) is in its data folder. `gallery export <file>` writes the offline, single-file deliverable (to the data folder's `exports/`, or `--out`). Only when you hand one over (the user asks for a file, or a cloud sandbox they cannot reach), make it after your last edit and give that file or a copy, not the `.html`.
- A document's words, data, charts and styles stay in its file and its `assets/`; the kit's blocks, styles and `sdk/` are not yours to change. A feature the user asks for, however small, is a custom block (kept in `~/.gallery/`), never a script or fixed words in one document: one that keeps what a reader enters (a ledger, a checklist, a form: `gallery block new <id> --data`), shows what changes by itself (when the document was made, last edited and by whom: [The documents' data](references/pages-and-data.md#the-documents-data)), a reader's control (a toggle), or one to use again; one-off writing, a chart of the document's data or a look is content, and a table of contents is Gallery's 目录 (tell them) unless wanted in the text. `gallery block list` first (`gallery block add <name>` adds one of Gallery's own), then [references/building-blocks.md](references/building-blocks.md) (a script: [references/block-script.md](references/block-script.md)). For a document that uses it too, make the document first (steps 1–2), then the block, the instance last.

## Handoff

- the document's address (the `交给用户（…）：` line of `gallery new`, or of `gallery open <file> --no-browser`; not when the user gave it to you or a `gallery status` you ran shows it open); the offline file (the `交给用户（离线文件）：` line of `gallery export`) only when they ask for a file to send or keep;
- what `gallery check` left: a `提示` you kept, a `FAIL` you could not fix, what `UNVERIFIED` names;
- where a document you made is (its path; the `gallery folder add` line if outside the sidebar), every file you moved or renamed;
- for a revision, briefly: the blocks you changed, changes the user did not name, what a conversion dropped.

## References

A clickable UI proposal or standalone prototype: [previews.md](references/previews.md). Exact API types: `sdk/*.d.ts`, from [`sdk/index.d.ts`](sdk/index.d.ts).
