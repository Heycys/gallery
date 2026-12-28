// What each gallery command says of itself (gallery help <command>, gallery <command> --help): its
// first line "Usage: gallery <command> …", the rest what it does, what it prints and its exit codes.
// Kept here, not as comments at the top of each command's file (the release bundles the commands,
// and a bundle keeps no comments), and loaded alone by gallery.mjs: help and --version import
// nothing else. A document is a file, named by its path (0.5.0: no workspace);
// the commands of the old workspaces are gone (RETIRED: each says so in one line,
// exit 1). The usage of gallery block and gallery page is kept by subcommand in ./usage-sections.mjs (which imports
// nothing either): USAGE.block and USAGE.page are the whole of it, helpText says a line for each subcommand
// or one in full.

import { BLOCK_SECTIONS, PAGE_SECTIONS, overviewUsage, subUsage, wholeUsage } from "./usage-sections.mjs";

/** The commands help lists. */
export const COMMANDS = ["new", "import", "open", "serve", "stop", "sandbox", "preview", "preferences", "startup", "check", "export", "qa", "list", "search", "read", "set", "cells", "extension", "block", "page", "skill", "duplicate", "move", "favorite", "notes", "status", "history", "revert", "update", "doctor", "emoji", "icon-theme", "settings", "folder", "migrate", "host"];
/** The commands of the old workspaces, gone in 0.5.0 (5a): what each says instead, one line (exit 1). */
export const RETIRED = {
  init: "gallery init 在 0.5.0 去掉了：没有工作区了，文档就是文件。",
  workspaces: "gallery workspaces 在 0.5.0 去掉了：侧栏里是文件夹，gallery list（或 gallery folder list）列出它们。",
  link: "gallery link 在 0.5.0 去掉了：侧栏不再放网页链接，把链接写进文档里（迁移把旧工作区的网页链接写成那个文件夹里的 网页链接.md）。",
  copy: "gallery copy 在 0.5.0 去掉了：文档是文件，用文件工具复制到别的文件夹；同一个文件夹里复制一份：gallery duplicate <文件>。",
  column: "gallery column 在 0.5.0 去掉了：侧栏的一栏就是一个文件夹，gallery folder add <目录> 加一栏，gallery folder remove 移走。",
  trash: "gallery trash 在 0.5.0 去掉了：删掉的文件进系统的回收站（在侧栏里删，或者用文件工具删）。",
};
/** What follows each of RETIRED, and what --workspace says (5a). */
export const RETIRED_NEXT = "新建文档：gallery new <文件.html>；把文件夹放进侧栏：gallery folder add <目录>；旧工作区：gallery migrate <路径>。";
/** What --workspace says (5a): exit 1. */
export const WORKSPACE_RETIRED = "--workspace 在 0.5.0 去掉了：命令直接收文件的路径（gallery read <文件>、gallery check <文件>）。" + RETIRED_NEXT;
/** Other names of commands: gallery component … is gallery block …, its name before custom blocks were called so. */
export const ALIASES = { component: "block" };

// How every command that takes a document names it (5a: no slug, no workspace).
const FILE_NAMED = `A file is named by its path (from here, or whole) or by a local folder's address as the sidebar has it (~fp-<id>/<link>,
alone or in a whole address: http://127.0.0.1:8080/#~fp-<id>/<link>); a file opened by itself also by ~fp-<its file id>/<its file id>
(the ref an extension's resolve gives it; refused once it is in the trash or not there). A slug, an address of Gallery 0.4's workspaces (#~ws…,
/generated/…) and an old document's doc.html (its .json of the same name beside it, or in an old workspace) are refused in one line (exit 1):
gallery migrate <path> makes them files. A doc.html or report.html alone, with no gallery:format, is a plain page like any.`;

export const USAGE = {
  preview: `Usage: gallery preview <page.html> [--out <file>] [--open] [--shots <dir>] [--only <names>]
       gallery preview new <name>
Build a standalone interactive HTML preview with current Gallery styles, theme and width controls.
Local scripts/styles are embedded. --shots uses the same Chrome/Edge tooling as gallery check.
It executes trusted page code only in its isolated browser profile; it edits no Gallery documents.
See references/previews.md for configuration and screenshots.`,
  preferences: `Usage: gallery preferences list [--json] [--all]
       gallery preferences on|off <name>
       gallery preferences order <name>...
With no arguments, list is the default. List enabled global writing preference files in their configured order. Read the files
relevant to this writing task by title and scope. --all also shows disabled files (for managing preferences).
Every file lives in ~/.gallery/preferences/ (GALLERY_ASSETS_DIR names another folder for ~/.gallery); Gallery's first start makes
通用写作.md there, its generic default, when there is none.
order puts the ones named first, in that order (the earlier wins where two conflict), the others after them as they stood.
Names may be the displayed title or relative path. Only change files, order or enabled state when asked by the user. Files are
never moved when disabled.`,
  sandbox: `Usage: gallery sandbox [start] [--name <name>] [--extension <dir>]... [--from <folder>] [--demo] [--open] [--keep]
       gallery sandbox list
       gallery sandbox env <name>
       gallery sandbox stop <name>
Start an isolated Gallery in the foreground on a free loopback port and print its URL and folder: a data folder, an assets
folder (~/.gallery's place) and 我的文档 of its own, all temporary. --from <folder> copies a folder's files into its 我的文档
(a folder of Gallery documents, Markdown, anything; an old workspace is copied as it is, to try gallery migrate on).
--open opens the URL. Ctrl+C or sandbox stop closes the service and removes its temporary files.
--keep leaves the files for inspection. --demo makes sample documents.
Each --extension copies and enables a trusted source directory. Changes reinstall the copy and keep
its current enable setting; its workbench script activates again. Installed extension backends
run with your OS permissions. Use sandbox env in a separate shell to point Gallery CLI at the sandbox:
gallery new <its 我的文档>/<name>.html, gallery read and gallery check work there as anywhere.`,
  startup: `Usage: gallery startup [status|enable|disable|run|unregister]
Show or change this user's login startup setting (JSON). Windows and macOS installed packages
(npm's and the desktop app's) enable it on the first service start by default. enable/disable also
update the operating system; the choice persists across upgrades. run is the silent login launcher:
reuse the shared service and saved port, never open a browser. gallery stop stops it until the next
login or gallery open. There is one login item: an npm package's service leaves one that runs an
installed desktop app as it is. unregister (the desktop app's uninstaller runs it) removes the item
when it runs this Gallery and keeps the choice, so the npm package's next service registers itself.
Source checkouts, npx caches and GALLERY_NO_AUTOSTART=1 never register login items.
Exits 1 if the system cannot apply the setting; 2 for an unknown action.`,
  new: `Usage: gallery new <file.html> ["<title>"] [--add-folder] [--no-preview] [--open]
       gallery new <file.md> ["<title>"] [--add-folder] [--no-preview] [--open]
       gallery new <file.xlsx> [--add-folder] [--no-preview] [--open]
A new Gallery document (one .html) at that path, its folder there already: the starter of one (its <head>'s gallery:format, a new
gallery:id, the hint line at the start of <body>: keep both; its lang and its words follow the system's language, or
GALLERY_LANGUAGE=zh|en), never over a file, made by the running Gallery server (found or started: it runs on after this command)
so that the sidebar knows it at once. gallery new <file.md> makes a Markdown file the same way (# <title>, or empty),
gallery new <file.xlsx> a blank Excel workbook of one sheet, Sheet1 (no title goes into it; gallery cells <file> --set "A1=…" writes
its cells; an .xlsm, with macros, is refused).
In a folder of the sidebar (我的文档, the default folder: ~/Documents/Gallery or the folder GALLERY_DEFAULT_WORKSPACE names; or a
folder gallery folder add added) it is that folder's document; in none, Gallery opens that one file by itself (the sidebar's 临时文件:
itself and the assets/ beside it, nothing else of its folder) and says how to add the folder (gallery folder add <dir>), which
--add-folder does first.
A subpage (a page's subpages are the files of the folder beside it of its name: 方案.html and 方案/, 笔记.md and 笔记/):
gallery new 方案/<name>.html "<title>" beside 方案.html or 方案.md, the folder made first when it is not there (one level: never two
at once), says （「方案.html」的子页面） after its path and a line for the folder it made. With no page of that name beside it, the
ordinary 没有这个文件夹, saying where a subpage goes; refused (exit 1) where that page can have none: two pages of its name, a name no
folder may have (assets, a build's, a dot or a blank last, a name the system keeps), a file of that name there, the folder's
settings' 同名文件夹作为子页面 off.
Then says what it made, the next step (下一步：, the first: send the user the address now; then write the file as the skill says,
and run gallery check <file>), and last its addresses: the Agent's own page, then the one to give the user. It opens no browser:
the user opens the address you send (--open opens the default browser at the document, and says whether it did; --no-browser is
still taken and changes nothing). With no server to be had, the starter is written all the same, and a 问题 line says to open it
with gallery open <file> once Gallery runs. --no-preview (or GALLERY_NO_PREVIEW=1) starts none: a server running already makes it
as above; with none the starter is written here and a 提示 line says to run gallery open <file> when it goes to the user (exit 0).
Never in a place the folder's sidebar column does not list (gallery open opens a file there by its path; Gallery makes
none): a folder of a build's output or of packages on any level of the path (node_modules, dist, build, out, target, _site,
coverage, vendor, __pycache__, venv, bower_components, any case), a dot name, what .gitignore or the folder's settings exclude. Refused in one line (exit 1) saying
which folder, why, and a place to use instead.
A file of another format Gallery shows (a plain page, a .csv, .json, .jsonl, .yaml, .txt, .log, a LaTeX source) is yours to write with your own
tools; then gallery open <file> (gallery new of one: exit 1).
A name that is no path (Gallery 0.4's gallery new weekly "周报", a slug) is refused in one line naming a file to give instead.
A title that starts with "-" and a letter would be read as an option: put "--" before the arguments (gallery new 回顾.html -- "-Q3 回顾").
Editing supports desktop Chrome, Edge and Safari on macOS.
Exits 1 when the file is there already, its folder is not, the sidebar would not list it, the server refuses it, or a slug is given; 2 for a
command line that is wrong.`,

  import: `Usage: gallery import <file> ["<title>"] [--to <folder> | --to <file.html>] [--no-preview] [--open]
Gallery documents made of a file, each one .html (its own head, a new gallery:id), by the code the workbench's 导入
makes them with: Markdown (.md, .markdown, .mdx, .txt, .text), HTML (.html, .htm), CSV (.csv), Word (.docx), PDF
(.pdf: its text), EPUB (.epub) or a .zip of them (a Notion export: one document a page, a page's pages in a folder
named as its file is). Where: the folder --to names, or the file --to names (the first document's; refused when it is
there already), else 我的文档. Each is named by its title (the argument's for the first, else the file's: front matter,
first heading, name), " 2", " 3"… added when the name is taken: never over a file. A page and its pages' folder are named
together (its subpages: the folder of its name beside it), so they always match: a folder of that name there already, or a name
the sidebar lists no folder by (Build, node_modules…), and both take the next, X 2.html and X 2/. Pictures go into assets/ beside it.
In a folder of the sidebar the running Gallery server writes them (found or started, as gallery new does; with
--no-preview only one running), so its sidebar shows them at once; else this command writes them, and a folder not in
the sidebar is said with how to add it (gallery folder add <folder>). Then says what it made, what it could not bring as
the file has it (by line), the next step and, with a server, the addresses (the one to give the user last). No browser
is opened but with --open. 我的文档 still a workspace of Gallery 0.4 (not migrated): without --to, the documents go
into it as before (gallery migrate "<我的文档>" makes it a folder of single .html files).
Never into a place the folder's sidebar column does not list (as gallery new: a folder of a build's output or of packages on
any level of the path, a dot name, what .gitignore or the folder's settings exclude): refused in one line saying which folder,
why, and a place to use instead.
Put "--" before a title that starts with "-" and a letter.
Exits 1 when the file or the folder is not there, the file --to names is there already, the sidebar would not list the place,
or 我的文档 is not in the sidebar and --to names nothing; 2 for a kind it does not take, and for --open with --no-browser.`,

  open: `Usage: gallery open [--no-browser] [--settings extensions] [--json]
       gallery open <file> [--add-folder] [--present] [--no-browser] [--json]
       gallery open <file> --line <N | N-M> | --heading "<words>" | --block <id> [--no-browser] [--json]
       gallery open <file.xlsx> --cell <sheet!B12> [--no-browser] [--json]
Starts the Gallery server (or uses the one running: it runs on after this command, its log in <data>/logs/server.log), waits
until it answers, and opens the default browser at the workbench's home, or at the file in it (--no-browser, or
GALLERY_NO_BROWSER=1, opens none). --settings extensions (with no file) opens the extension list in Settings.
<file> is a file by its path (any file Gallery shows: a Gallery document that is one .html, a .md, a .csv or .tsv, a .jsonl, a
plain page shown as it is, a .txt, .log, .json, .yaml or .yml, a LaTeX source: .tex, .bib, .sty, .cls…) or a local folder's address (~fp-<id>/<link>): its folder's in the
sidebar (a file its folder's scan has not reached yet is found at once), or the file opened by itself (the sidebar's 临时文件: itself and
the assets/ beside it), with a line on how to add its folder (gallery folder add <dir>, or --add-folder first). A link is opened
as its target. A file of a folder its column does not list opens all the same, by its path: one in a dot folder (.claude), in
node_modules or another folder of a build's output or of packages, one .gitignore or the folder's settings exclude, a lockfile,
a file of no format Gallery knows that reads as text (a LICENSE, an .env: shown as text, read only); a 提示 line says the column
does not list it, and its page says why on a line on top. A file in .git (.hg, .svn) opens read only. A link to a file outside
the folder (a symbolic link, a junction on its way) is refused; a file of no format that is not text is refused.
An Excel workbook (.xlsx, .xlsm) opens in its sheets' view (the reader may change its cells there, and so does gallery cells); --cell 销售!B12 (a quoted name when it holds a space or a symbol:
--cell "'成本 & 费用'!C3"; B12 alone is the sheet shown) opens it at that sheet with that cell selected: the address printed is the one to give
the user (its ?at= says the cell), a sheet that is not there, a hidden one, a chart sheet or a word that is no cell is refused (exit 1) before
anything starts, and the page says a row or column the file hides. --line, --heading and --block are refused for it.
A picture, a PDF, a sound or a video (.png .jpg .gif .webp .svg …, .pdf, .mp3 .wav …, .mp4 .webm …) opens in its file view, only
looked at, never changed: its folder's, or, in no folder added, that one file by itself (the sidebar's 临时文件; nothing else of its folder);
--line, --heading and --block are refused for it. --json says its kind (preview) and no format.
--present (with a Gallery document) opens it in the workbench's 演示视图 (full-screen show, no editor): the address to give the
user is the workbench's with ?present before the #; the workbench shows the document that way once it has opened it, and takes
?present off the address (a browser goes full screen only on the reader's own click, so the show fills the window instead).
Another file has no 演示视图: a 提示 line says so, and it opens as it would without.
--line, --heading or --block (one of them; with a file) opens the file at that place, so that "look at line 120" and "look at the
section 配置" take the reader there: the address printed is the one to give the user. --line 40 or --line 40-45 (counted from 1 as
gallery read numbers the lines; the lines of a file of 20 MB or less are counted, and a line past the last is refused, exit 1): code, a
LaTeX source, a .txt, a .json or a .yaml opens with those lines at the top and selected; a CSV, a JSONL or a plain page opens in its raw lines (its
源码 view); a Markdown file or a Gallery document opens at the block that holds the line (the first of them for a range; the block's
id is in the address: #~fp-<id>/<link>/<block id>). --heading "words" (a Markdown file or a Gallery document: the heading whose words
are those exactly, else the one that holds them in any case; two or more that do refuse, naming each with its line, exit 1) opens at
that heading's block. --block <id> (a Markdown file or a Gallery document: gallery read <file> --map lists the ids) opens at that
block; one the file has not is refused. A place past what the file has, or on a format it has none (--heading on code), is refused
in one line: 问题： …, exit 1. Gallery says the place back on a 定位： line (the block and lines it landed on), and the file's version
on a 版本： line (the first 8 characters of the hash of its bytes, the name gallery history gives it): what gallery status says
a selection of the reader's is of. --json adds fileVersion ({ the first 16 }) and locate ({ by, line, endLine, block, said }).
${FILE_NAMED}
Prints the file (its folder, or that it is opened by itself), a line on the server only when there is news (it started now, an
older one was replaced, or it is on another port than the last command found it on: an address given before no longer works),
the document's page alone (the Agent's own) and last the address to give the user. Editing supports desktop Chrome, Edge and
Safari on macOS: open the address there.
--json (a program's: the desktop app reads it) prints one line of JSON and nothing else: { ok, address (the workbench's, or the
file's to give the user), port, pid, keeper, version, distribution, kind, started, replaced, movedFrom, data, browser }, a file's
with workbench, agentAddress, file, folder, loose, format and notes (its 提示 lines); a failure { ok: false, reason, message }.
Exits 1 when the file is not there or is no file Gallery shows (a link out of its folder, a file of no format that is not text), no server answers, or the shared Gallery server takes the request
and gives no answer (a second server is never started beside it); 2 for --present without a file, --settings with a file, and
another mistake in the command line.`,

  serve: `Usage: gallery serve [--port <n>]
Runs the shared Gallery server in the foreground until Ctrl+C (gallery open runs one in the
background instead). Prints the address once it answers. --port picks the port (else the last one
this Gallery data directory used, else the first free one from 8080).
Exits 1 when this shared server runs already (its address said) or the port is taken.`,

  stop: `Usage: gallery stop
Stops the shared Gallery server, the one gallery open or gallery new started: it finishes the saves in its queue first. A server
npm run dev runs (Gallery's own development) is stopped where it runs.
Exits 0 when it stopped or none runs, 1 when it could not be stopped.`,

  check: `Usage: gallery check <file>... [--allow-failures] [--no-look]
Checks each file named on its own, by its format: the command that ends an Agent's writing, of a new document or a revision alike.
Files of several formats go in one check, one format's after another's. There is no "every document": nothing named is refused
(one line, exit 1).
${FILE_NAMED}
A Gallery document (one .html) is read as its page shows it (natural HTML made the kit's in memory, its hint line left out, each
finding naming the file's own line), writing nothing (no block id, no record): its structure, its custom blocks, what any export
needs (its pictures and files within reach: its folder's; for a file opened by itself the assets/ beside it), its chart scripts,
its TypeScript. Problems to act on first ("fix") come before the others ("note"). It also holds it to what must stay whole in it,
each failure saying how to mend it: a data-block-id that is not an id Gallery made (eight lowercase letters and digits, a letter
first: only Gallery makes one, so take the attribute off), an id moved off a list item onto the paragraph in it (put it back on the
<li>). Of each that passes, the cards and whole blocks (a figure or chart, a picture, a file, a bookmark, an embedded page, a
layout of the document's own, a database, a custom block's instance) added or changed since the last look are opened in Chrome or
Edge at 1024 and 360px: what fails there (a chart that drew nothing, its text cut or outside its card, a picture that did not
load, the page wider than the window) is a failure, what may matter (words cut or over each other in a block) a 提示 line, and a
picture of each block at each width is listed under look, for you to open and judge (kept in Gallery's data folder,
documents/<file id>/qa/). A change of text alone (text, headings, lists, quotes, formulas, code, tables) opens no browser. A block
once looked at is not looked at again until it changes. --no-look leaves the browser out; no browser: an UNVERIFIED line, once,
and no failure. An .html with no gallery:format (a plain page) has no check: a skip line says so, and it is no failure (exit 0;
Gallery shows it as it is, and it need not become a Gallery document); an offline file Gallery exported is skipped so too. One that
declares gallery:format and is no Gallery document (no <main class="doc-page">, a version this Gallery does not read) fails.
A .md is checked as Markdown, each finding with its line (<path>:<line>): FAIL for a file that is not UTF-8 (Gallery only shows it)
or a front matter whose YAML does not read (or a --- at the start that never closes); fix for a relative link or picture whose
file is not there (a [[link]] or ![[embed]] of an Obsidian vault looked for as Obsidian does), ** or * beside Chinese punctuation
that makes no bold or italic (GitHub shows the stars: write <strong> or <em>) when a pair of them stands in one line's words, two
kinds of line ending in one file; note for what Gallery's page cannot change (a block it can only move or delete whole), a lone
** beside Chinese punctuation, a heading a link's #anchor names that is not there, a link out of the folder, a file over 2 MB or
with two names (Gallery only shows it).
A CSV or TSV and a JSONL are checked as their pages read them, each finding with its line: a JSONL line that reads as no JSON
and a quote a CSV leaves open fail, a CSV record with another number of cells than its header is a fix, a file not UTF-8 or over
2 MB a note.
An Excel workbook (.xlsx, .xlsm; check writes nothing) is checked as the page reads it: it must open (an open password, an old .xls or
.xlsb under the name, a damaged file, an empty one, a text or web page under the name each fail with one sentence, exit 1); a note for each
shown sheet's formulas the file keeps no result of (check and the page calculate none on opening: they show 未计算; the cells are named), for a workbook that
asks to be calculated on opening (fullCalcOnLoad: openpyxl and XlsxWriter write it: every formula shows 未计算 then, one written with
gallery cells too), for error cells and
for a sheet read in part; a hidden sheet is not looked at. No version of it is kept. gallery cells changes it.
A .json, .yaml or .yml (by its path, as any file) has its syntax checked, each error with its line and column
(<path>:<line>:<column>): FAIL, stderr (a JSON is read up to its first error: run check again once it is fixed; a YAML lists its
errors, the first 100). One larger than 2 MB (never read: only its size is asked), not UTF-8, or a YAML too big to read through is
no pass: a skip line says why, and the next step says to check it with your own tool (exit 0). A .txt or .log has no syntax: a
skip line; a LaTeX source (.tex, .bib…) is compiled by nothing here: a skip line too (compile it with your own TeX tools).
One OK line for a file with nothing. It ends with what to do next: open the pictures listed, or, with nothing failed, hand the
document over (no export unless the user asks).
Exits 1 when a file fails, unless --allow-failures.`,

  export: `Usage: gallery export <file.html>... [--allow-failures] [--original-images]
       gallery export <file.html>... --format pdf|markdown|docx|html [--paper A4|A3|Letter|Legal|Tabloid] [--scale <percent>] [--no-files]
       gallery export <file.html>... [--allow-images <https sources>] [--embeds-as-links]
       gallery export <file.md>... --format docx [--no-files]
       gallery export <file.html|file.md>... --subpages [--format …]
       (each with [--out <folder> | --out <file>] [--force])
Exports each Gallery document named (one .html) as the workbench's 导出 does, writing nothing of the file: what the export is made
of is the file as its page shows it (natural HTML as the kit's markup, a block id for each block that has none, the same ones at
every export), its hint line and its comment for Agents left out, in memory. Needs no server. Each is held first to what any export
needs (its custom blocks, its pictures and files within reach): one that fails is not written ("FAIL <file>: N problems" and its
lines), exit 1 unless --allow-failures (nothing written then either).
${FILE_NAMED}
Written into Gallery's data folder's exports/ (gallery doctor names the data folder), named as its file is (a number after the name
when it is taken: 周报 2.html), or into --out's folder (made when it is not there); --out ending in .html, .htm, .pdf, .md, .docx or .zip is
the file itself, for one document (never over a Gallery document, the one exported least of all; another file there only with
--force). Where one of its blocks reads the documents (the cards' to-dos, recent documents, a table), the file holds them as they
are now, of its own folder's documents alone.
The offline file (the default; --format html): one standalone HTML file, which reaches nothing on the network but an embed's page.
Its pictures are copies as light as the page needs (the document's own files stay as they are): at most twice the reading column
wide (1424px; none narrower at 全宽), a PNG (a screenshot) and a JPEG wider than that written as a WebP of quality 0.9, which the
user's Chrome or Edge draws; an SVG, a GIF, an animation and one already light as they are. Under its "Exported" line: "  pictures:
N of M made lighter for the page …, <before> → <after>", and those the browser could not read (each as it is), or that there was
no browser to (they are as they are then). --original-images embeds every picture as it is.
--format pdf|markdown: the page as a PDF (Chrome or Edge prints it: GALLERY_BROWSER names one; --paper A4, the default, A3, Letter,
Legal or Tabloid, and --scale, a percentage above 10 and below 200, 100 the default) or as Notion-style Markdown (a page that links
pictures or files, or a chart's picture, makes a .zip: the page, its pictures and files in assets/ beside it). --no-files leaves
the document's pictures and files out (the dialog's 文件和图片除外; their links stay).
--format docx: the page as a Word file (.docx, one file whatever it holds; no Word needed): its title in Word's Title style, its headings
Word's Heading 1–6, its lists, tables (merged cells too), links, footnotes and formulas Word's own, editable there; its pictures and
its charts' pictures inside it (Chrome or Edge takes a chart's picture, and draws an SVG, a WebP or an AVIF as a PNG; without one a
chart is its data's table and such a picture its name), a picture of the web a link to it. A4, its text in the theme's fonts, not
the document's own font, size, spacing or width (said on a line "  look: …" where it has one; a PDF and the offline file keep them). Under
its "Exported" line: "  pictures: N embedded", and what stands instead of the others. --no-files: no picture in it (as
the Markdown export without its files): each picture of the document its name, a chart its data's table.
A Markdown file (.md, in a folder of the sidebar or in none) is exported as a Word file alone (--format docx; any other format is refused,
exit 1, as for the other files that are themselves what a reader opens): the file as it is saved, read as its page reads it, its pictures
the file's own by its page's rules (none out of its folder), the rest as above; one too large to be shown as a document (past 2 MB, or too
costly to read) or not UTF-8 is refused (exit 1).
--subpages (the dialog's 包含子页面): a page with subpages (a Gallery document or a Markdown file of a folder of the sidebar, its
subpages in the folder of its name beside it: 方案.html and 方案/) is exported with them as one .zip named as its title, laid out as the
disk has them from the page's own folder (方案.html, 方案/调研.html, 方案/调研/访谈.md…): each Gallery document in the format asked, named
as its file with that format's extension; a Markdown file as it is (with the pictures it shows: one above the page's folder in the
assets/ beside it), but with --format docx its Word file (a Markdown page takes --format docx alone, as without); every other file
the folder's column lists, and its pictures, PDFs, sounds and videos, as they are (none it passes over: a dotted folder, node_modules,
what its settings or .gitignore leave out; no attachments' assets/; with --no-files none of the pictures and files, a Markdown file's
addresses as written; a file of no kind Gallery opens, a .zip or a .docx, never). The links between its pages are their relative paths
in the zip in an offline file and in Markdown, their words in a PDF and in Word. Refused (exit 1, nothing written) past 300 documents
or 3000 pictures and files, a file past 64 MB or 256 MB of files in all, a page of it that cannot be read (no UTF-8, too large), or
where a page fails the checks (FAIL naming its file). A page with no subpages (or a file opened by itself) is exported alone, as without. Not with --original-images,
--allow-images or --embeds-as-links (exit 2). A running Gallery makes it (its server's 导出); else it is made here, needing none.
For a program that publishes the offline file on another platform (an extension's backend: it puts the file's pictures there and
their web addresses in the file), two options of the html file, which no other format takes:
  --allow-images <sources>     its pictures may load from these https sources too, which its policy (no network)
                               blocks otherwise: https: (any https address) or origins, https://cdn.example.com or
                               https://*.example.com (a port may follow, no path), separated by commas or the
                               option given again; anything else is refused (exit 2). Rewriting the file's policy
                               instead breaks the day its words change: this option is the interface
  --embeds-as-links            each embed block a link to the page it shows (the bookmark's card), for a platform
                               that strips frames; an embedded file of the document, which a reader elsewhere
                               cannot open, its name alone
Such a file is held to the checks as every export of a file is. In a folder it is <name>-web.html (周报-web.html), never the name of
the offline file that reaches nothing. Under its "Exported" line, a file whose pictures may load from the network says so: "  network:
its pictures may load from <sources> …".
Prints each file made ("Exported <absolute path> (<bytes> bytes)", its pictures' line under it), and last 交给用户（离线文件）：,
（PDF）：, （Word 文档）：, （Markdown）： or （Markdown 压缩包）： with the file's absolute path (an html file's kind followed by 不含文件和图片, 可显示网络图片
or 嵌入块换成链接 when it is made so; with subpages 交给用户（含子页面的压缩包，离线文件）： and so on).
A CSV, a JSONL, a plain page, a plain text file (.txt, .log, .json, .yaml) and a LaTeX source are each the file a reader opens:
no export of one (exit 1, saying this kind of file has none); a Markdown file is too, but for its Word file (--format docx, above).
Exits 1 when a document fails or is not exported, unless --allow-failures; 2 for options that do not go together (--paper or --scale
without --format pdf, --allow-images or --embeds-as-links with another format or with --subpages) or a value it does not take.`,

  qa: `Usage: gallery qa   (0.5.0: gallery check <file> instead)
The look an Agent's writing ends with is gallery check <file>'s: the cards and whole blocks of a Gallery document added or changed
since its last look, opened in Chrome or Edge at 1024 and 360px and pictured for you to open (gallery help check). gallery qa, the
whole export of a workspace's document at every width, takes no file: gallery qa <file> says so in one line (问题：… with the
gallery check to run instead), exit 1; a slug is refused as every command refuses one.
Exits 1.`,

  list: `Usage: gallery list [<words>...] [--json]
       gallery list <folder path> [<words>...] [--json]
       gallery list [<words>...] --folder <path or id> [--json]
The folders in the sidebar (我的文档 first, then each folder gallery folder add added): each one's name, path and id, then its
files by their path in it, the one edited last first, 50 a folder at most (with words, those whose path holds one; a file is not
read for its title, so that a synced drive downloads nothing). <folder path> (an added folder's own path: any other folder's is a
word, a subfolder's name finding the files under it) or --folder <path or id> lists that folder alone, every file. --json prints one object instead: { "folders": [{ "id", "name", "path", "there", "total", "documents": [{ "path",
"file", "doc" (its id in Gallery: the page's address ends with its last eight characters), "edited", "parent" (for a subpage: its
page's path, the page beside its folder; left out for none) }] }] }.
gallery read <file> reads one; gallery new <file.html> makes one.
Exits 1 when --folder names no added folder.`,

  set: `Usage: gallery set <file> [--title "<title>"] [--icon <icon>|none] [--description "<text>"]
                     [--font sans|serif|mixed] [--size 13…31|small|default|large] [--spacing compact|default|loose]
                     [--width narrow|default|wide] [--full on|off] [--wide-tables on|off]
                     [--wide-databases on|off] [--all]
Changes a document's title, page icon, description or look as the workbench's 重命名, the page's icon picker and its 字体与布局
menu do, each part as its format holds it, through its folder's runtime (the running server's, so that the page open in the
browser shows it at once; else one made here): a Gallery document (one .html) has its title (the h1 of its header, and <title>
where that holds the h1's words, else the whole of it), its icon (div.doc-icon before the h1: made, changed, or taken away with
none), its description and the look its author chose in the file itself, written in place, the rest of the file as it is; any
other file its icon in Gallery's data folder, a Markdown document its look as the reader's own. What its format does not hold is
refused, said.
An icon is an emoji or an icon of the 图标 tab (/icons/<name>_<color>.svg, Tabler's /icons/tabler/<name>_<color>.svg, the colors
gray, lightgray, brown, yellow, orange, green, blue, purple, pink, red). A picture or a custom emoji (自定义表情, gallery emoji
list) is chosen on the page with its icon picker, which copies it beside the file: refused here (exit 1).
A title that starts with "-" and a letter is written --title="-Q3 回顾".
--font (等线体 sans, 衬线体 serif, 混合体 mixed: the title and headings serif), --size (字体大小: the body text's px, 13 to 31, a
pixel a step as the menu's + and - go; small, default and large are 15, 16 and 18), --spacing (正文间距), --width
(正文宽度), --full on|off (全宽: the page at the full width of its area), --wide-tables on|off (宽表格: a table wider than the text,
centred and past the text on both sides, as far as the page's edges) and --wide-databases on|off (宽多维表格: a 多维表格 the same
way) set the look the document shows, as the 字体与布局 menu does. --wide-tables and --wide-databases are the page's switches: in a
Gallery document they set every table (多维表格), each one's own data-doc-wide="on|off" (the block menu's) taken away in the same
write, said. Only the choices named are written: the document's other choices of its own stay, and a choice that
is the default (--font sans) is a choice all the same. --all (应用到全部文档) makes the look the document shows (these choices
included; alone it applies the look it has now) the default look of every document, kept with the user's settings, no document's
file: the documents with choices of their own keep them.
${FILE_NAMED}
Prints what changed (each field).
Exits 1 when the file is not there, holds none of what was asked (a page with no h1.doc-title, a format without it), or the icon is
a picture or a custom emoji; 2 for an icon that is none of these or a look value that is not one of the choices.`,

  cells: `Usage: gallery cells <file.xlsx|.xlsm> [--set <sheet!cell=value>] [--look <area=look>] [--width <columns=width>] [--add-sheet <name>] [--from <file.json>] [--accept-warnings] [--json]
       gallery cells <file.xlsx|.xlsm> --rename <name=new name> [--json]
Change an Excel workbook (what its cells hold and how they look, its columns' widths, new sheets) by the patch Gallery's own edits use: the
file is not read into a model and written out again, so its charts, pictures, pivot tables, macros, styles and the sheets not touched stay
as they are. The formulas that read the cells are calculated again (one Gallery cannot calculate is left with no result, shown 未计算,
never 0) and Excel is told to calculate everything as it opens. Use it instead of openpyxl and the like, which lose charts and leave
formulas with no result. Each option as often as needed, together in one run.
All the cells are written, or none. The same goes for the looks, widths and sheets of that run: where one is refused, those before it are taken
back. Whatever order they are given in, sheets are added first, then the looks, the values, the widths: a value goes into a cell that has its look
already (007 into a column made text stays 007, 12 into one made percent is 12%). Each kind is a write of its own: a run stopped by force (its
process ended) leaves what it had written by then, whole, so gallery read the file before you run it again.
--look 销售!A1:D1="bold center fill:blue", --look B:B=money: how an area looks; what is not named stays as it is, a later --look goes over an
earlier one. An area is a cell, B2:D9, whole columns (B, B:D) or rows (3:3, 3:5: as far as the sheet has content, this run's included). A look
is words with spaces between: bold italic; left center right; a number format: general, number (1234.50), thousands (1,234.50), money
(¥1,234.50), percent (12.50%), date, time, text, or last in the look Excel's own code: format:0.0%, format:yyyy-mm-dd, format:#,##0"元"
(words and signs of your own in quotes; a fourth part, after three ;, is for text alone);
color:<c> (the words) and fill:<c> (the ground), <c> gray, orange, yellow, green, blue, purple, pink, red (as a fill each is a pale one) or #RRGGBB;
no-bold, no-italic, no-align, no-color, no-fill take one off.
--width 销售!A=20, --width B:D=12, --width A:D=auto: whole columns, in characters as Excel's 列宽 counts them (a Chinese one is two), or auto: as
wide as what they show (worked out, not measured: a little off is possible). auto makes a column that was wider narrower too: name only the
columns that need it.
--add-sheet 汇总: a blank sheet after the last one; the same run may fill it (--set 汇总!A1=…).
gallery read <file> --looks prints the looks and widths there are, in these same words.
--set 销售!B12=120, --set "'Q1 report'!C3=苹果" (a sheet's name with a space or a symbol in quotes), --set B12=120 (a workbook of one sheet).
The value is what a person types into the cell in Excel: 120, -3.5, 12%, ¥1,200, 2026-12-27, 14:30, TRUE, #N/A, words. 007 becomes the
number 7 (write '007 to keep it as words); nothing after = empties the cell (its format stays).
A formula begins with = (--set '销售!B12==SUM(C2:C11)': in single quotes, a shell reads $ and ( itself; many go into a --from file),
with English function names and commas. It is checked before it is written: one Excel would not open (a bracket missing, a function, name,
sheet or column that is not there, a wrong number of arguments) is refused with the reason, and so is one that Excel would spill over
several cells. '=… keeps words that begin with =.
--from <file.json>: a list of items, a sheet's together or each with its own "sheet":
  [{ "sheet": "销售", "cells": [{ "cell": "A1", "value": "月份", "look": "bold" }, { "cell": "B12", "value": 120, "was": 100 },
     { "cell": "B13", "value": "=SUM(B2:B12)" }, { "area": "B:B", "look": "money", "width": 12 }] },
   { "sheet": "汇总", "cell": "A1", "value": "合计" }]
A string value is typed as --set's, a number, true or false is the value itself (0.25 in a percent cell is 25%), null empties. "look" and "width"
are --look's and --width's words (a width a number too), of an "area", a "look" of a "cell" with its value as well. "was" (a number, the words shown, a formula as "=SUM(A1:A3)", null for an empty cell) is checked first: where a cell
holds something else nothing is written, and what it holds is printed. Give it where a person or another program may have changed the file since you read it.
Nothing is written, with the reason and what to do, when Excel (or WPS) has the file open, a sheet is protected against looks or widths,
or a cell is locked (named; the unlocked cells of a protected sheet are changed as ever), part of a pivot table, of a table's header or totals or of an array formula, or covered by a merged area (write its
first cell), or the workbook is signed, password protected for changes, shared or too large.
The rules the workbook sets for its cells (Excel's data validation: a list to choose from, numbers or dates within limits, a text's length)
hold here as in Excel: a value one does not allow is refused, with what it allows, and nothing is written. A rule that only warns refuses
too, until --accept-warnings says to write it anyway. A cell whose rule Gallery cannot judge (a formula of its own, a list worked out by one)
is written and named as not checked.
--rename "Sheet1=销售" calls a sheet another name, by itself (no --set with it): every place in the workbook that names the sheet (formulas,
defined names, charts, pivot tables, rules, links) says the new one, as when Excel renames it. Words inside a string (INDIRECT("Sheet1!A1"))
stay, in Excel too. A name Excel does not take, or one another sheet has, is refused.
Before the first change of the day the file is kept as it was (its path printed; a workbook has no 历史版本).
Through the running server when there is one (an open page follows), else in this process under the same locks.
Prints each cell written as it shows, the sheets added, the looks and widths given, the formulas calculated again, those with no result, and
whether the workbook calculates by hand.
--json: { "ok": true, "file", "version", "same" (nothing to change), "addedSheets": ["汇总"], "looks": [{ "area", "look", "to" (what a whole
column or row came to), "unchanged" }], "widths": [{ "columns", "width", "unchanged" }], "widthsNotWritten": [{ "columns", "hidden" (else: nothing
in it to fit) }], "cells": [{ "cell", "shown", "type", "unchanged", "uncalculated", "note" }], "calculated": [{ "cell", "shown", "type", "uncalculated" }], "more",
"replacedFormulas": [{ "cell", "formula" }], "uncheckedRules": { "count", "cells" }, "uncalculated": { "count", "first" }, "manualCalculation",
"original"; "renamed": { "from", "to" } for --rename }; a refusal is { "ok": false, "reason", "message", "warning" (true: --accept-warnings writes it),
"written" (only when a run stopped half way and could not be taken back: the parts that are in the file), "maybeWritten" (instead, where
another program saved the file half way: they may be in it or not), "next", "cells": [{ "cell", "message",
"result" (what a formula held back comes to), "workbookSays" (the workbook's own words for the mistake), "was", "now": { "shown", "value", "formula" } }] }.
Exits 0 written (or nothing to change), 1 refused (nothing written), 2 a mistake in the command.`,

  extension: `Usage: gallery extension new <id> "<name>" [--ui] [--server]
       gallery extension list [--json]
       gallery extension check <id> [--shot <file>] [--press <button>]
       gallery extension settings <id> [<key>=<value>...] [--json]
       gallery extension install <folder | .zip> [--enable]
       gallery extension enable <id>
       gallery extension disable <id>
       gallery extension remove <id>
Extensions live in ~/.gallery/extensions/<id>/ (GALLERY_ASSETS_DIR names another folder for ~/.gallery), every document's.
A sidebar.json supplies a column of links; a program's columns/<column>.json (written by its backend,
GALLERY_EXTENSION_COLUMNS) more columns, shown while it is enabled. An extension.json declares workbench script/style,
backend server.command, icon and Agent instructions. Either or both may be present.
new without flags creates sidebar.json. --ui and/or --server create a program template,
version 0.1.0, AGENT.md, activate/dispose UI and/or a Node HTTP backend with GET /health; with both,
the UI's button asks the backend's GET /hello through Gallery's proxy and toasts the answer.
Edit the files, run check, then enable. check validates the manifest and every declared file,
starts an isolated sandbox copy (even if disabled), waits for the backend to listen and checks UI
errors and slot buttons in Chrome/Edge. --shot writes a screenshot. --press clicks the slot button with
that label (or text) and prints each request it makes to the backend's api/ with its status and answer,
the toasts shown and errors thrown; a failed request, an error toast or a throw fails the check.
Failures include backend exit code and the last 20 log lines, paths and script addresses given as the
extension's own files. A sidebar-only check prints its tree and notes as before.
check never enables the original extension or writes anything of yours. It runs the extension's code
with the user's OS permissions, as sandbox does. Check only extensions you trust.
Install replaces extension files, preserving the enabled setting unless --enable is passed.
list prints capabilities and AGENT.md paths; --json prints { folder, extensions: [...] } (the extensions
folder even when empty; each with backend and workbenchError status, and settings: its settings' values).
settings prints the settings an extension.json declares ("settings": [{ key, type, label, default, help }],
type boolean), each with its value, and the file its backend reads them from (GALLERY_EXTENSION_SETTINGS);
<key>=<value> pairs (true or false, on or off) set them as the switches on its detail in 设置 › 扩展列表 do,
through the running Gallery, which tells its open pages (api.settings); --json prints { id, enabled, file,
settings: [{ key, type, label, help, default, value }] }. Setting is refused while the extension is
disabled, for a key it does not declare and for a value of another type. remove deletes its settings too.
A workbench script must export activate(api) (there is no window.gallery); check fails without it.
Changed files reload activate/dispose UI and restart a running backend.
Exits 0 on success, 1 when validation/runtime fails, 2 for invalid arguments.
See references/extensions.md for the public UI API, manifest and sidebar.json format.`,

  // The usage of the commands with subcommands is kept by subcommand (./usage-sections.mjs): the text here is the whole of it.
  block: wholeUsage(BLOCK_SECTIONS),

  page: wholeUsage(PAGE_SECTIONS),

  duplicate: `Usage: gallery duplicate <file>
A copy of a Gallery document (one .html) or a Markdown file of a folder in the sidebar, beside it in the same folder, as its
row menu's 创建副本 makes one: named the original's name with 副本 (" copy" on a system whose language is not Chinese: 周报
副本.html; " 2" and on when that is taken), its bytes the original's but for a Gallery document's Native ID (gallery:id),
which is new: another document. The pictures it names stay where they are (assets/ beside it is shared, nothing copied); its
title is the original's (gallery set <copy> --title "…" changes it); nothing kept of the original (history, notes) goes with
it. Through the running Gallery server when there is one (the sidebar shows the copy at once), else made here.
<file> is the document's path or its folder's address (~fp-<id>/<link>). Prints the copy's path, then its addresses when a
server runs (the Agent's own page, then the one to give the user).
Exits 1 when the file is not there, is in no folder of the sidebar (gallery folder add <dir> first), is no Gallery document
nor Markdown (a data file, a plain page, an old workspace's document: gallery migrate), or no name was free.`,

  move: `Usage: gallery move <file|folder> <folder/ | new path> [--with-folder|--without-folder] [--json]
Renames or moves a file or a folder of the sidebar, as its row's 重命名 and 移动到… do: the links to it in the other documents of that
folder are written for where it went (Gallery documents' and Markdown's; a relative link of what moves too), and its address, 批注,
history and icon stay its own. A page takes its subpages' folder along, renamed with it.
<folder/> (a folder there, or one to be made, written with a / after it: made, with those above it) keeps the name; a new path moves and
renames at once: gallery move 销售.csv 数据/2026-12-销售.csv. The extension stays (no conversion). Never over a file. All of it is done, or
nothing is.
A folder of the document's name beside it that also holds files that are neither subpages nor their pictures (server.md beside a server/ of
code) is the user's to decide about: nothing is done, some of those files are named, and you ask the user, then run it again with
--with-folder (the folder is renamed or moved too) or --without-folder (it stays, and the subpages in it).
Then says what it did, how many documents had their links written and which (ten by path, then how many more), and, by name, the files whose links are yours to change: plain web pages
(Gallery never writes their addresses), files that are not UTF-8, and some links in a vault's front matter. While the folder is still being
read it waits some seconds, then goes ahead and says that not all of it was read: search the folder for the old name it gives, and change
the links you find. --json: { "folder", "from", "to", "file", "updated", "relinked" (the paths of all those), "missed", "propsLeft", "subpages", "partial" (not all of the folder
was read), "reading" (it still is), "unread" (some folders of what moved that did not read) }. Through the running Gallery server when there
is one (the sidebar follows at once), else here.
Within one folder of the sidebar only: into another one the user drags it there, and a picture or a file in no folder of the sidebar is
moved with your own file tools (then gallery check the documents that link to it).
Exits 1 when it is not there, something of that name is, it cannot go there or the user is to be asked; 2 for a command line that is wrong.`,

  search: `Usage: gallery search <words> [--json]
The documents of the sidebar's folders whose name, title or text has the words (one phrase, upper and lower case alike), as the sidebar's
搜索文档 finds them: Gallery documents, Markdown, web pages, tables and text files, each with its path, how many times, and the first
lines that have them. Those with the words in their name or title first, then the most hits; 50 at most. An HTML file is read as its text, no
tags; a code file is found by its name alone (its words: your own search). Starts the Gallery server when none runs; the first search of a large folder reads it (a minute at most, then says how many documents
were looked for by their names alone).
--json: { "words", "documents": [{ "file", "title", "format", "inTitle", "count", "lines" }], "more", "whole", "byNameOnly" }.
Exits 0 with nothing found, 1 when no server is to be had, 2 with no words.`,

  favorite: `Usage: gallery favorite <file> [--off]
Puts a document of a folder in the sidebar (named by its path or its folder's address, ~fp-<id>/<link>) in the sidebar's 收藏,
or takes it out with --off, as its row menu does; a file opened by itself (in no folder of the sidebar) has no 收藏. Through
the running Gallery server when there is one, else here. Says what changed, or that nothing needed to.
Exits 1 when the file is not there or is in no folder of the sidebar.`,

  notes: `Usage: gallery notes [<file.html|file.md>] [--all] [--json]
       gallery notes done <file.html|file.md> <id>... [--undo] [--json]
       gallery notes remove <file.html|file.md> <id>... | --done | --all [--json]
The reader's 批注 (annotations) of a Gallery document (one .html), a plain page or a Markdown file (a data file and a plain text
file have none: exit 1, saying so): suggestions for you, each about words of the document or blocks of it, kept in Gallery's
data folder (documents/<file id>/annotations.json; never edit that file: these commands are the way). They are the reader's alone: no
command adds one, and what you would note goes in your hand-off.
gallery notes with no file finds them: the documents that have open ones, each with how many, the newest first (the only one's are listed
at once); --json: { "documents": [{ "file", "open" }] }. gallery notes <file> lists the open ones in page order: each one's id, the blocks it is about (their data-block-id; "whole" when
it is the blocks themselves), where it is (the headings above it), the words it is about (quote) and the suggestion (text). Act on
the suggestion in the file by the block ids (a Markdown file's: by its lines, below), then mark it done: that is how the reader sees what you have dealt with.
One whose words are gone from the document (rewritten or deleted) is kept, listed as no longer finding where it was, with the
words it was on; one whose words are in several places alike that nothing around them tells apart, as not telling which: the
reader places either again in Gallery (or deletes it). Never delete them for it; say in your hand-off what became of them.
A plain page's note has no block: it says its words, the words round them (前后文) and where they stand in the file (源码: the
line and column, or why it has none); --json adds kind "web", prefix, suffix, line, column, offset and source.
A Markdown file's note has no block id either (the .md has none, and nothing of the note is ever written into it): it says its line
(源码: "line 12", or "lines 12–14 (whole block)" where the lines are of the whole block its words are in, not of the words), with
"line numbers may be out of date" where the file has changed since they were worked out, the words it is about and the suggestion:
change the .md by those lines, only those, and check them against the words first when they may be out of date. One whose words are
gone says so with the line it was last at, and is never moved to another line for it; so does one whose words are in several places
alike. A file Gallery shows as its text (over 2 MB, not UTF-8, too costly to read) lists its notes the same: each is looked for by its words
in the file (one not found keeps its last lines, as out of date), except in a file not UTF-8, where the lines are the last ones.
--json adds kind "markdown", "version" (the file as read now: what gallery read --format json says), and on each
note "lines" ({ "start", "end", "exact": false where they are of the whole block }, or null) and "stale"; the list "why" where the file
is shown as its text.
Every note says where it stands (status), a Gallery document's as a plain page's: open (未处理) or resolved (已完成: you said
you acted on it, or the reader marked it so; one of before waiting as 待你确认, and a note of 0.4 marked done, read so). gallery notes
<file> lists the open ones and counts the others (--all lists every one, each with its status); gallery notes done puts them in
已完成, where the reader sees what you changed by the page's review of your changes and restores one to open if it is not right
(listed again then). --undo puts them back to open; remove --done deletes the resolved ones. --json's notes have "status" (and
"again", "reviewAt", "resolvedAt" where they have them), and the list "hidden": { "resolved" } where it leaves them out.
What it prints is in the system's language (Chinese on a Chinese system, else English; GALLERY_LANGUAGE=zh or en the other): its
labels, 原文 (quote), 前后文 (context), 建议 (suggestion), 源码 (source) and why a note has no line; --json's fields are the same in both.
gallery check <file.md> says the notes of a Markdown file whose words are gone or in several places alike, with the line each was last at
(the same lines a Gallery document's check says), before its findings.
gallery notes done <file> <id>... puts them in 已完成 (resolved); 复制批注 leaves them out. --undo puts them back to
open. A suggestion the reader rewrites afterwards is a new one: open again.
gallery notes remove deletes: the ids named, every resolved one (--done, as 删除已完成 does), or all of the document's (--all, as
全部删除 does).
Only when the reader asks you to; marking done is the default way to finish with one. A removal can be taken back: with the page
open the reader sees 已删除 N 条批注 with 撤销 (a few seconds); with no page open it cannot be undone, so say what you removed.
Each is written through the running server when there is one (an open page shows it at once), else here by the same code (a file
in no folder of the sidebar opened by itself), on the file's notes as they are.
${FILE_NAMED}
Every id named must exist, else nothing changes. --json prints one object, then adds fields, never changes them: for the list {
"document", "title", "file", "notes": [ { "id", "text", "quote", "blocks": [data-block-id...], "whole", "where": [<headings>],
"place": "found" | "lost" | "ambiguous", "count" (ambiguous: how many places), "status" (and "again", "reviewAt", "resolvedAt"),
"created", "updated" } ] } (a Markdown file's notes have no "blocks": "lines" and "stale" instead) (0.5.0's W7: "status" in place of 0.4's "done"); for done { "document", "done": [ids] } (or "undone");
for remove { "document", "removed": [ { "id", "text", "quote", "status" } ] }.
Exits 1 when the file or an id is not there, the file has no 批注 (no Gallery document, plain page or Markdown file) or the server refuses; 2 for a command
line that is wrong (no ids, two ways to remove at once).`,

  read: `Usage: gallery read <file.html> [--format full|markdown|text|html|json] [--json]
       gallery read <file.html> --outline | --map [--json]
       gallery read <file.html> --block <id> | --section <id|"heading words"> [--format …]
       gallery read <file.md> [--outline | --map | --block <id> | --section <id|words>] [--format markdown|text|json]
       gallery read <file.csv|file.jsonl|plain page.html> [--format text|json|html]
       gallery read <file.txt|file.log|file.json|file.yaml|file.yml> [--format text|json]
       gallery read <file.tex|file.bib|… | code file> [--format text|json]
       gallery read <code file | LaTeX source | file.txt | file.json | file.yaml | file.csv | file.jsonl | plain page.html> --lines <N | N-M> [--json]
       gallery read <file.xlsx | file.xlsm> [--sheet <name>] [--rows <N | N-M>] [--looks] [--format text|markdown|json]
A document as one reads it, to read instead of a script of your own: it writes nothing (no file, no block id, no export, no record),
needs no server, and reads the file as it is now, also while the server runs and the reader edits. An address naming a block
reads that block.
${FILE_NAMED}
A Gallery document (one .html; the hint line at the start of its <body> left out, as Gallery shows it):
--format full, the default: every block of the page in reading order, nothing dropped. A head first (title, file, lines, last edit,
description, the page's own style and script by their lines), then a row per line, its left column the line in the file where a
block starts and its data-block-id. What Markdown says well is Markdown (headings, paragraphs and their marks, lists, to-dos,
quotes, code, formulas, tables); what it cannot is written as what it is, between ┌─ <name> and └─ (sections, callouts, highlight
panels, the opening summary, disclosures, tabs tab by tab, columns, flowcharts step by step, detail cards with the links that open
them, cards: a chart's type and its data or the table it is drawn from, a drawing's words and its own HTML or SVG, pictures, files,
bookmarks and embeds with their fields and files, whole blocks and custom block instances with their data, own HTML and slots), a
list, a quote, a table and a code block opening with a ── <name> line; {…} after a block is its classes and attributes as the file
has them (colors, alignment, sizes). It ends by saying all blocks are there, or with a 提示 line listing exactly what could not be
shown, by line.
--format markdown: the Markdown the export writes (as the workbench's 复制页面内容): lossy, a comment at its end saying what it left
out. text: the words alone. html: the file's own text of the page's <main> (or of the part read), exactly, to edit by exact spans.
json (or --json): one object, then adds fields, never changes them: { "document": { "slug" (its file id), "title", "icon",
"description", "file", "workspace" (its folder), "lines", "edited" }, "format", "mode", "part": null | { "option", "words", "line", "endLine" }, "natural", "unsaved": null | {
"save", "conflicts" }, "code": [ { "tag", "line", "endLine", "charts" } ], "blocks": [ { "n" (reading order), "id" (data-block-id or
null), "kind", "type" ("unit", "wrapper", "loose"), "name", "level", "parent", "index", "depth", "place", "line", "endLine", "tag",
"text", "markdown", "html", "attributes", "data", "children" } ], "missing": [ { "n", "line", "why" } ] }.
--outline: the headings in order (as the page's 目录 lists them), indented by level, with their line, id and how many blocks their
section holds, then its databases (多维表格), each with its line, id, the heading it follows and its columns, records and views;
--map: every block on a line, indented by depth. --block <id> reads one block with what it holds; --section <id|"heading words"> a
heading's section (the heading and what follows it up to the next heading of its level or higher, as the page folds it), or the
section the block named stands in; either in any format.
What it prints is for reading: to change the document, edit the file itself by exact spans; never write the file back from what
gallery read printed. A 提示 line says when the reader's page has edits not saved yet or a conflict (the file is behind it).
A page with subpages (a Gallery document or a Markdown file of a sidebar's folder, the folder of its name beside it: 方案/ of
方案.html) ends its default view, --outline and --map with a line naming them, the folder first: 子页面（方案/，在 <path>）：调研.md、预算.csv,
20 names at most (等 N 个 past them), none read; --format json adds "subpages": [{ "path", "file", "format", "subpages" (how many
its own has) }, … { "path", "file", "folder": true, "count" } for a folder in it], [] for none.
A Markdown file: its default view is the file itself, every line numbered (the lines to edit it by, with your file tools), after a
head (its big title, file, lines, line ending, a BOM, last edit, its local folder); --outline its headings, each with the lines of
its section and its block id; --map each block (as Gallery's page has them) with its lines and id; --block <id> and --section
<id|"heading words"> those lines alone. --format markdown: the text as it is (no numbers); text: its words as the page shows them;
json: { "document": { "file", "folder", "folderId", "path", "doc", "title", "icon", "listed", "lines", "eol", "bom", "problem",
"edited" }, "format", "mode", "part", "unsaved", "headings": [{ "id", "depth", "text", "anchor", "title", "line", "endLine",
"sectionEnd" }], "blocks": [{ "id", "name", "line", "endLine", "parent", "depth" }], "text" (the lines read, without numbers) };
html: none, a .md has no HTML of its own (exit 2).
A plain page, a CSV or a JSONL is read as its lines, numbered, under a head (its kind, its title or its rows and columns, its
records): it has no blocks, so no --outline, --map, --block, --section or --format markdown (exit 2).
A code file (.ts, .py, .sh, a Dockerfile…; by its path, as any file) and a LaTeX source (.tex, .bib, .sty, .cls, .dtx, .ins, .ltx, .bst) are read as their lines too, numbered under a head (its kind, file, lines, line ending,
last edit, version): the numbers are the ones gallery open --line and gallery status say. A plain text file (.txt, .log, .json, .yaml, .yml) is read as its
text alone, as it is (the default, --format text and --format markdown alike; a code file's and a LaTeX source's --format text is its text alone too);
--format json: { "title" (its file's name), "format" (text, json, yaml, latex or code), "text", "lines" (their count), "version" (the first 16
characters of the hash of its bytes) }.
--lines 40 or --lines 40-45 (a text file, a code file, a plain page, a CSV, a JSONL; not a Markdown file or a Gallery document: those have
--block and --section) reads those lines only, numbered, as in the whole file; --format text prints them alone, --json adds "range": {
"line", "endLine" }. A line past the file's last is refused (exit 1). The head of every format that is read as lines says the file's version after its last
edit (版本 <8 characters>), and --json has it as "version" (in "document" where the format has one).
An Excel workbook (.xlsx, .xlsm) is read as the page shows it, in the process of the command (the reader of the page, within its limits; no server
needed, nothing written, no version of it kept): the default view is its directory (each sheet's name, whether it shows or is hidden, its
rows and columns: those read, or the <dimension> the file says) and the rows of the file's own sheet (or the --sheet <name> asked for: by its
name, exactly, else in any case; a hidden sheet is refused, its cells never read), --rows 1-50 by default (the sheet's own row numbers from 1:
the left column is Excel's, the hidden rows and columns of the sheet are left out), each cell as it shows (a date, a percent, a leading zero
as the file formats them), a formula's result as the file keeps it: a formula the file keeps no result of (openpyxl writes none), or any in a
workbook that asks to be calculated on opening, is 未计算 (never 0: read calculates nothing; gallery cells calculates what follows the cells it writes, but nothing in a workbook that asks so). At most 2,000 rows or 200 KB of text are
listed; where it stops, one sentence says the rows to ask for next. --looks adds how the cells of those rows look (the empty ones too) and how
wide the sheet's columns are, in the words gallery cells takes: 销售!A1:D1=bold fill:blue, 销售!A=20 (json: "looks": [{ "area", "look" }], "widths":
[{ "columns", "width" }], "defaultWidth"); the default view and json only. --format text: the cells between tabs and lines alone; markdown: a table
under the column letters; json (or --json): { "document": { "file", "folder", "path", "format": "xlsx", "size", "edited", "version",
"macro", "fullCalcOnLoad", "date1904", "sheets": [{ "name", "state", "kind", "active", "dimension", "rows", "cols" }] }, "format", "mode",
"sheet": { "name", "index", "kind", "range": { "from", "to" }, "rows", "cols", "read", "protected" (true: a protected sheet, whose
locked cells gallery cells refuses) }, "rows": [{ "row", "cells": [{ "ref", "col", "text"
(as shown), "type", "state" ("uncalculated" | "missing" | "unread" | null), "value" (as Excel's bar writes it; a number, true or false as such), "formula", "sharedFrom",
"arrayFrom" (another cell of an array formula's range: the cell that has the formula), "stored" }] }], "hiddenRows", "uncalculated", "more": null | { "reason", "next" } }. --lines, --outline, --map, --block, --section and
--format html are refused for a workbook (exit 2).
No blocks and no HTML: --outline, --map, --block, --section and --format html say so (exit 1); past 2 MB its size alone is read,
never the file, and said (exit 1): read it with your own file tools.
Exits 1 when the file, the block or the heading is not there (or several headings have those words); 2 for a mistake in the
command line.`,

  status: `Usage: gallery status [<file>] [--json]
What the reader has open in the browser, from the running server: every document and custom page open in a tab of the workbench,
the one used last first. Use it when the reader says "this document", "this paragraph", "here" without naming it: the first one is
that, at the selection (else at the caret). It only asks: it starts no server and writes nothing. With none running it says so
(exit 0). With <file> (a path, or a local folder's address): what the reader has open of that file alone, or that it is not open.
For each: its address (~fp-<folder id>/<file id>) and title, its file (the one to edit), whether the tab is shown and the window
has the focus, how long ago the reader last did something there, where saving stands (已保存, 有修改还没保存, 有冲突, or 没连上服务),
how many 批注 it has, and what is selected or where the caret is, by the file's lines as the page's blocks stand in it (选中：「…」
（wiki/a.md:12-15）, then the first lines there, numbered; 光标在 wiki/a.md:12; a block not in the file yet, an edit not saved,
said so). A text page (code, a .txt, a .json, a .yaml, a CSV's or JSONL's raw lines, a Markdown file's source view) says its own
lines and columns: 选中：「…」（src/a.ts:12:3 到 15:9：行:列，结尾的列在最后一个字后面）, 光标在 src/a.ts:40:7: no block of it is looked
for in the file; a 版本： line tells which version of the file the lines are of (the first 8 characters of the hash of its bytes: gallery open and
gallery read print the file's) and whether the file is that version still; when it is not, the lines may have moved. An Excel workbook's page
(.xlsx, .xlsm) says the cells selected: 选中：「华东 | 笔记本 …」（销售!A2:B4，共 6 格）, the sheet's name quoted as an address needs it
(gallery open --cell takes it back; gallery read <file> --sheet 销售 --rows 2-4 reads those rows), the first words of up to eight cells and how
many cells are selected; it has no version and no block. 问题： lines name an open document that is not saved (changes waiting, or a conflict): ask the reader to settle it on the
page first, then change the file, or he gets a conflict card for your write.
The tabs report to the server every 20 seconds and when something changes; a tab that closed is gone at once, one that stopped
reporting after 90 seconds. Everything stays in the server's memory, on this computer (the selected words need the server's token
to read).
--json prints one object, then adds fields, never changes them: { "running": false, "open": [] } when no server runs, else {
"running": true, "port", "open": [ { "tab", "kind": "document" | "page", "slug" (~fp-<folder id>/<file id>, or a custom page's
@ and its slug, as gallery page list says it), "title", "file", "visible", "focused", "idle": <seconds>, "save": "saved" |
"pending" | "conflict" | "offline", "conflicts": <number>, "notes": <number of 批注>, "fileVersion" (the file now: the first 16
characters of the hash of its bytes), "caret": { "block", "text" } | null (a text page's adds "line", "column", "version": the version of
the file its text is of), "selection": { "kind": "text" | "blocks",
"blocks": [data-block-id...], "text", "truncated", "length" } | null (a text page's has no blocks, adds "lines": { "line", "column", "endLine",
"endColumn" } and "version"; a workbook's adds "cells": { "sheet", "range" } (Excel's: "B12", "B2:C5") and "length" (the cells selected)), "markdown": { "path" (in its folder), "selection": [{ "line",
"endLine" }] | null, "caret": { "line", "endLine" } | null, "missing": [ids not in the file], "excerpt": [{ "line", "text" }] } } ],
"last": <the first of open, or null> }.
Exits 0; 1 when the server does not answer.`,

  history: `Usage: gallery history <file> [--json]
       gallery history <file> --show <version> [--json]
       gallery history <file> --changes <version> [--json]
       gallery history <file> --restore <version> [--json]
A file's recent versions, as the workbench's 历史版本 lists them (the document's ··· menu): Gallery keeps each file it shows (a
Gallery document that is one .html, a .md, a .csv, a .jsonl, a plain page, a .txt, .log, .json, .yaml or .yml up to 2 MB) as it
was before and after each of its own writes (the
user's edits on the page, a revert, a restore, a rename) and as each write of anyone else's left it (an Agent's, Obsidian's, git's,
a write while no server ran, which the next server keeps as it starts): each version its whole text, in Gallery's data folder. A
file in no folder of the sidebar is opened by itself first.
Lists them, the newest first: its version (the first 8 characters, what --show, --changes and --restore take), when it was kept
(local time), who made it (用户: the user's edits on the page, 撤回, 恢复 in the workbench; 外部: a write of another program's, an
Agent's, Obsidian's, git's: Gallery cannot tell which), what made it.
--show <version> prints that version's text, its lines numbered.
--changes <version> prints what that version changed of the one kept before it, every block: 加了 and 删了 with the block's words,
改了 with its words before and now (原来：, 现在：); the first one kept has none before it. A file of no blocks (a plain page, a
data file, a plain text file) is refused (exit 1): its versions are its whole text, which --show prints.
--restore <version> writes that version as the file (a version is named by those 8 characters, 6 at least, or its whole id or
version), through the running server's folder when there is one (an open page shows it at once; a page with edits not saved yet
keeps them), else here: what the file was is kept as a version first, so a restore is taken back by restoring that one (said on
the 提示 line). The restore is a write from outside: the page shows it as 外部修改 for the user to keep or take back (gallery revert
<file> takes it back too). Prints the blocks it took back of the file.
${FILE_NAMED}
--json: { "document": { "file", "folder", "path", "doc" }, "current", "versions": [{ "id", "version", "short", "time", "by" ("user",
"outside" or null), "kind", "from", "current" }] }; with --show: { "document", "version", "text" }; with --changes and --restore,
what they print as one object. Fields are only ever added.
Exits 1 when the file is not there, no version has that name or several do (the 问题 line names them), or the file kept changing (an
Agent writing it: nothing written); 2 for a mistake in the command line.`,

  revert: `Usage: gallery revert <file>
Takes back what was written outside (an Agent, Obsidian, an editor, git) since the user last kept (确认) or reverted it, as the page's
「撤回」 does (the bar at the page's bottom): the file as the user had it before the first such write since, with the user's own edits
saved meanwhile kept in it; a Gallery document (one .html) or a Markdown file. Through the running server's folder when there is
one (an open page shows it at once; a page with edits not saved yet keeps them), else here by the same code, on the same state. What
the file was is kept as a version first: gallery history <file> --restore <version> brings it back (the 提示 line says which); the
page's own 撤销 stays the page's, for the tab that reverted there.
Gallery keeps a file from when a page opened it or a command (new, open, read, check, notes, set) named it, not before: gallery read a file
before you change it (of a file the sidebar does not list read and check keep none: gallery open <file> --no-browser).
${FILE_NAMED}
Prints what it took back (how many writes, how many blocks), a line each block (去掉了加的 what was added, 改回了 what was changed,
放回了删的 what was deleted, with its kind, data-block-id and first words).
Exits 1 when there is nothing to take back (问题 and 下一步 lines say so: the user kept or reverted the changes, or nothing was written
from outside since, the write that replaced a new document's starter being no change; gallery history is the way to an older
version then), when the file is not there, or the file kept changing (an Agent writing it: nothing written); 2 for a mistake in the
command line.`,

  update: `Usage: gallery update [--check | --sync-skills] [--npm] [--json]
Bring the Gallery of this computer to one version, the newest stable release: the desktop app (its update panel
opens, and the user confirms there), the global npm package, and the user's Gallery skills. With both the app
and the npm package, npm's goes to the app's new version, or to the version the app has when there is no newer
one, or none could be asked about. What is not installed is not added, and nothing goes to an older version. One part
that fails does not hold back the others: its line says why, and the command to run by hand.
  --check        Ask the release source now, and say what is older, without installing or opening anything.
  --npm          The global npm package alone, even beside the app.
  --sync-skills  Only refresh installed user skills from this package, offline.
  --json         Print one result: the target, versions and next action, "npm" for the npm package beside the
                 app, "behind" while the two still differ, and "skills".
The skills are those in Claude Code's and Codex's homes, in the skills folders of the other tools in the user's home
(~/.factory/skills, ~/.agents/skills, ...) and where gallery skill install wrote one. A project's skill, one in a git work
tree (a home folder kept in git too), a link and a newer one are left as they are; the older of them are named with the
command that updates each. A skill's folder that held files of the user's own is kept whole in Gallery's data folder, old-skills/, and named. Restart the Agent session to read changed skills.
Exits 0 when all of it was done or there was nothing to do, 1 when a part failed or could not be checked.`,
  doctor: `Usage: gallery doctor [--json]
Is this machine ready for Gallery: one line each, and the one thing to do first. Run it when a command is
not found or prints 需要处理：…, and do what its last line says.
Looks at: Node (22.13 or newer); this Gallery, and whether npm has a newer one (read from the small cache
gallery --version keeps, never waited for: a stale cache starts the background check, and the next run
knows); the desktop app and the npm package when both are installed at two versions; the Gallery skills installed where
gallery skill install writes them (Claude Code's and Codex's homes, and this folder's .claude/ and .codex/) and in the
other tools' skills folders of the user's home, older or newer than this gallery; whether Gallery's data folder
can be written; 我的文档 (the default folder: there, not made yet, removed from the sidebar by the user, not in it for another
reason (never registered at this path, or refused at the first start), or a workspace of Gallery 0.4
to migrate); the variable of Gallery 0.4 that named a workspace, when it is set (no command reads it since 0.5.0); a Chrome or
Edge to look at pages with
(GALLERY_BROWSER=<executable> picks one).
Each line starts 好 (nothing to do), 问题 (something to do) or 提示 (worth knowing, nothing to do). The last
line is 下一步：, the one thing to do first, by this order: Node, the data folder, 我的文档, the skill, a newer Gallery
(ask the user first: it changes their machine), the browser; when nothing is a 问题 it says 一切正常。
It changes nothing (it writes a file into the data folder to know that it can, and takes it away).
--json: one object { "ok": whether nothing is a problem, "version", "data", "checks": [{ "id": "node", "gallery", "copies", "skill",
"data", "documents", "workspace-variable" or "browser"; "status": "ok", "problem" or "note"; "text"; and its own fields }],
"next": the one thing to do, or null }. Fields are only ever added.
The other commands say 需要处理：… (运行 gallery doctor) as their last line when a skill installed is older
than this gallery (stdout, or stderr when the command failed; never with --json, help, --version or doctor;
nothing with GALLERY_NO_UPDATE_CHECK, CI or NO_UPDATE_NOTIFIER). A newer Gallery on npm is said by
gallery --version (新版本：…) and here, not by them.
Exits 0 when nothing is a problem, 1 else.`,

  folder: `Usage: gallery folder add <path>
       gallery folder list [--json]
       gallery folder remove <path or id>
       gallery folder settings <path or id> [<key>=<value>...] [--json]
       gallery folder pending [--json]
       gallery folder accept <file id> <candidate's file id>
       gallery folder fresh <file id>
The local folders of the sidebar (添加本地文件夹…: a folder of the user's own files, each a column of its real folders
and the files Gallery shows, edited in Gallery where they are). Only when the user asks.
add registers the folder at <path> (relative to here, or whole) as the sidebar's 添加本地文件夹… does, after saying
what its card's preview says: how many Markdown files in how many folders, how many a .gitignore passed over,
whether it looks like an Obsidian vault (a folder not counted within a second is added with none of this said).
Refused as the card refuses: a disk's root, the user's home folder,
Gallery's data folder, a workspace of Gallery 0.4 (gallery migrate it first), a folder inside an added one or
holding one (one file would be two folders' to write), nothing there. Nothing is written in the folder: the registry
and what Gallery keeps of it (ids, history, icons) are in Gallery's data folder (GALLERY_DATA_DIR, else
%LOCALAPPDATA%\\gallery on Windows). A running Gallery shows its column at once (last in the sidebar).
remove takes one off the sidebar, named by its path or its id (fp- and 26 letters and digits): only the registry changes,
no file is touched, and what Gallery keeps of it stays for when it is added again.
list prints each one's name, id, path and how many documents its column lists (or that it is not there now:
moved, or its drive away). --json: { "enabled", "folders": [{ "id", "name", "path", "there", "documents" }] }.
settings shows a folder's 文件夹设置… (named by its path, its id or its name in the sidebar), or sets what is given, several at once:
formats, the formats its column lists (markdown, html, csv, jsonl, excel, text, json, yaml, latex, pdf, image, media, the folder's own,
or all): "formats=markdown,pdf" lists those alone, "formats-=pdf,image" takes some off, formats+=pdf puts one back (no file changes,
and Gallery documents are always listed; in quotes, as PowerShell splits a word at its commas); "format:<name>=.py,.ts" adds a format of the folder's own (empty: takes it away); web-pictures on|off
(pictures of the web shown); gitignore on|off (what .gitignore names left out); subpages on|off; exclude, the paths left out, in
.gitignore's syntax ("exclude=归档/,*.draft.md" the whole list, exclude+=归档/ and exclude-=归档/ one of them). Whether the folder's pages may go
online (允许联网) is shown and never set: the user's own, in the sidebar's card. --json: { "folder", "settings": [{ "key", "value",
"takes", "label" }], "ownFormats", "userOnly": { "allowNetwork" } }.
pending lists the files Gallery could not tell (待确认: a file it knew went, one came that may be it, the evidence not enough
to say), each with its candidates and why (the same inode, the same Gallery document id, the same content, its name);
--json: { "pending": [{ "fileId", "folder", "path", "candidates": [{ "fileId", "folder", "path", "why" }] }] }. Only
when the user says which: accept <file id> <candidate> takes that candidate as the file (its history, notes and icon
come back to it); fresh <file id> says none is (those candidates are not offered again). Through the running Gallery
when there is one.
A file of a local folder (any format Gallery shows) is named by its path (or its workbench address, ~fp-<id>/<link>) for
every command (read, check, open, history, status, revert, set…; one with nothing of that kind for its format says so);
gallery list --folder lists one folder's documents.
add also refuses Gallery's asset folder
(GALLERY_ASSETS_DIR, else ~/.gallery) and anything in it or holding it, and an old Gallery workspace says to migrate it first
(gallery migrate); its preview, which reads no file's content, also says how many old
Gallery workspaces below the folder it did not count.
Exits 1 when the folder is refused or not added (remove), 2 for a mistake in the command line.`,

  host: `Usage: gallery host add <name> [--key-file <path>] [--json]
       gallery host list [--json]
       gallery host remove <host> [--json]
       gallery host grants [<host>] [--json]
       gallery host revoke <host> --grant <id> | --workspace <word> | --all [--json]
       gallery host supports <file> [--provider snapshot|buffer|file] [--json]
The hosts of this computer: programs that keep versions of documents and show one in a window of their own (an editor's side panel,
say), each registered by a name and known by a key of its own. What one asks of Gallery (the snapshots it hands in, its grants, its
panels) is its alone, and what it revokes is its own: a host never reaches another's. Only when the user asks for a host to be set up.
A <host> is its id (h-…, as list says it) or its name (any case); local is the built-in one, which asks by the management key
(host.key in Gallery's data folder, GALLERY_DATA_DIR names another) and registers the others.
add registers a host by <name> (1 to 80 characters, not "local", not one a host has already in any case; 64 hosts at most) and gives its
key, 64 hex characters, once: Gallery keeps only its hash, so a lost key means remove, then add again. The host sends it as
Authorization: Bearer <key> to the running Gallery (POST /__gallery/host/v2/…, from this computer, with no Origin). --key-file <path>
writes the key into that file instead of the output (made new, never over a file there; its owner's alone, 0o600, on Windows the
rights its folder gives) and prints no key, --json included.
list prints each host's id, name, when it was registered and what it holds: snapshots handed in, grants and panels (those two only
while Gallery runs). --json: { "ok", "server" (whether a Gallery server answered), "hosts": [{ "id", "name", "added", "snapshots",
"grants", "panels" }] }; add: { "ok", "host": { "id", "name", "added" }, "key" or "keyFile", "server" }.
remove takes a host off: its key opens nothing from the next request, its grants are withdrawn, its panels closed, what only it
handed in is deleted. { "ok", "host", "grants" (ids), "closed" (panels), "snapshots" (how many), "server" }.
grants prints the grants made (what a host's window may do with one document, for 12 hours unused or 7 days at most; in a running
Gallery's memory alone): id, host, the host's word for the workspace, the document, the actions, when it ends, its panels. { "ok",
"server", "grants": [{ "id", "host", "workspace", "doc": { "provider", "id" }, "actions", "origin", "made", "expires", "idle",
"panels" }] }.
revoke withdraws a host's grants, closing their panels: one by --grant <id>, those of one workspace by --workspace <word>, or every
one with --all; it takes one of the three (naming none revokes none). { "ok", "host", "grants" (ids), "closed", "server" }.
supports says what a panel can do with a file, by the one table a running Gallery answers a host's supports request from: for each
source (snapshot, buffer, file; --provider names one) which of view, source, locate, quote, annotate, edit and export it does, or why
not (a reason code and its words) and what to do instead, its views and how it locates and quotes. It reads the file's size, a
picture's pixels and a text's encoding from its head; asks nobody. --json: { "ok", "file", "name", "size", "kind", "format", "label",
"answers": { <source>: { "views", "actions", "limits", "by" } } }.
With a Gallery server running, add, remove, grants, revoke and list go through it (by the management key); with none, add, list and
remove change hosts.json in the data folder themselves, and grants and revoke find none (a grant lives in a server's memory).
Words follow the system's language (GALLERY_LANGUAGE zh or en). A failure with --json is { "ok": false, "reason", "message" }.
Exits 1 when a host or a grant is not there, a name is taken or refused, a key file is there already or cannot be made, the file of
supports is not there, or a server does not answer; 2 for a mistake in the command line.`,

  migrate: `Usage: gallery migrate [<path>...] [--backup <dir>] [--json]
       gallery migrate --run <id>
       gallery migrate --status [<id>] [--json]
       gallery migrate --list [--json]
       gallery migrate --clear <id> [--yes]
Old Gallery content made the new layout (docs/folders.md "Migration"): an old workspace (a folder whose gallery.json is
Gallery's) and old documents (<slug>/doc.html with doc.json, or report.html with report.json) become single Gallery
.html files in place (<slug>/doc.html -> <title>.html in the same folder, its attachments -> assets/<title>-<name>), their
history, annotations and the workspace's sidebar, favorites and global things (blocks, custom pages, extensions, writing
preferences, emoji, keys, settings) taken where they are kept now. An Agent runs it, in two steps, the user's yes between:
With paths (a workspace, a folder holding old documents at any depth, one document's folder or doc.html), or none (this
computer's: the default folder, every registered workspace, every added local folder holding old documents), it plans:
each document's new name (renamed where the title is no file name or is taken: never over a file), what stays where it is,
what cannot be migrated and why, what becomes of the history, a pending review (archived, not carried) and the global things,
where the backup goes (the same disk, outside the project: --backup <dir> names another folder) and how much it takes.
A workspace holding a document that cannot be migrated is refused whole (said: which, why, what to do), as is a plan whose
backup would be in a source or an added folder, or of sources another migration is committing. Files reached through a
link (a junction, a symbolic link) stay where they are. Nothing is touched; the plan is <data>/migrations/<id>.json, which
the workbench's migration card reads (--json prints it; its "next" says what to do next, its reasons carry a stable "code").
--run <id> runs it: every file it takes away backed up and checked, the new files made aside and verified, then committed
under the documents' locks (paused, said why, when the sources changed since the plan: plan again); the backup is kept.
Stopped anywhere (the process ended, a disk full, a file held), --run <id> again goes on where it stopped, nothing made
twice; a server starting finishes a commit begun first. With a Gallery server running, the server runs it (closing the
window does not stop it); one whose own workspace is migrated is stopped first and started again after (npm run dev's is
not: said). --status prints a migration (the newest without an id): its plan, its progress, why it paused, or once done the
whole report, which the workbench's card does not show (it hands this to the Agent): the documents renamed and why, the
attachments renamed, the files left where they are, what was not migrated and why, the history, where the global things
went, what was not brought over (another workspace's: where it is in the backup and how to install it; ask the user),
the files changed meanwhile, what only the backup keeps, the new places, each old file's new one (all of them, with their
file id and Native ID, in --json's result.map), then what to tell the user. --list prints every migration. --clear <id>
lists what a done migration's backup alone holds (what was not brought over, the old trash, versions that would not
convert, archived reviews, and apart what needs no word to the user); with --yes, once the user said so, it deletes the
backup.
Exits 1 when a migration paused, failed or is refused, 2 for a mistake in the command line.`,

  emoji: `Usage: gallery emoji add <name> <image>
       gallery emoji list [--json]
Your custom emoji (自定义表情: the page icon picker's "+"), kept in ~/.gallery/emoji-library/ (GALLERY_ASSETS_DIR names another
folder for ~/.gallery), every document's.
add puts an image in the library under <name>, as the workbench's picker does: lower-case letters, Chinese characters (and other
letters without case), digits, - and _ (under 50 characters; white space becomes -, :name: is read as name; upper-case letters are
made lower-case), a name neither the library nor a standard emoji has. The image is a PNG, JPEG, GIF, WebP, AVIF, SVG or ICO file
of 2 MB at most, a path on this computer or an http(s) address the image is downloaded from. Prints the library's file and,
下一步：, how to use it: the page's icon picker lists it (自定义表情), and copies its image beside the document as the page's icon
(gallery set <file> --icon takes an emoji or an icon of the 图标 tab, not a custom emoji).
list prints the emoji (name and file); --json prints one object, { "library": <its absolute path>, "emojis": [ { "name", "id",
"file" (in the library folder), "path" (absolute), "created" (ISO time) } ] }; the fields are only ever added to.
Exits 1 when the image is not there, is not an image or is over 2 MB, the address gives none, or the name is taken; 2 for a name it
does not take.`,

  "icon-theme": `Usage: gallery icon-theme list [--json]
       gallery icon-theme import <file.vsix> [--use]
       gallery icon-theme use <theme>
       gallery icon-theme off
       gallery icon-theme remove <theme>
The file icons of the sidebar and the tabs (设置 › 组件列表 › 文件图标): Gallery 原生 (id gallery), Gallery's own icons, and the file
icon themes imported from VS Code extensions, kept in ~/.gallery/icon-themes/ (GALLERY_ASSETS_DIR names another folder for
~/.gallery). One theme is in use at a time (the data folder's settings.json says which); a file's own icon (gallery set <file>
--icon) is always shown over the theme's. The system's icons of files (Explorer, Finder) are not changed. Gallery ships one
theme, Material Icon Theme (id material-icon-theme), which the first start of a Gallery server imports, not in use; removed, it
is not put back.
list prints each theme (its id, its name, where it came from) and which is in use; --json prints one object, { "folder", "themes":
[ { "id", "label", "builtin", "version", "extension", "source", "imported", "icons", "uncovered" } ], "current", "stamp",
"missing"? (a theme the settings name that is gone: Gallery 原生 is used) }; the fields are only ever added to.
import reads a VS Code extension's file icon themes: a .vsix (as the Marketplace or Open VSX downloads it), a zip of an
extension's folder, or the folder itself (~/.vscode/extensions/<publisher>.<name>-<version>). Only its resources are read, never
its code: package.json's contributes.iconThemes, each theme's JSON (iconDefinitions; file, folder, folderExpanded, folderNames,
folderNamesExpanded, fileExtensions, fileNames, languageIds; its light and highContrast sections) and the pictures it names (SVG,
PNG, JPEG, GIF, WebP). It says what is not covered: icons drawn with a font character or a mask, pictures not in the package, and
a theme whose JSON the extension writes as it runs (not imported: Gallery runs no extension code). A theme imported again is
replaced and keeps its id. The theme in use stays as it was; --use uses the new one.
use <theme> uses a theme (its id or its name, in any case); off goes back to Gallery 原生; remove <theme> takes an imported theme
away (Gallery 原生 is used in its place where it was in use). Each goes through the running Gallery when there is one, whose
sidebar, tabs and settings follow at once.
Exits 1 when a theme is not there, a package holds no file icon theme Gallery can show, or the settings cannot be written; 2 for a
mistake in the command line.`,

  settings: `Usage: gallery settings [<key>=<value>...] [--json]
The interface's settings that Gallery keeps on this computer, for when the user asks for one: with no arguments, each one's key, value, what
it is and what it takes; with <key>=<value>, those set (several at once), the open pages following at once. The keys:
  font, size, spacing, width, full, wide-tables, wide-databases   the look (字体与布局) of every document that has none of its own
                     (one document's: gallery set <file>, which takes the same words)
  text-size          the px of the text in a text file, a code file and a source view, or default
  json-level         how many levels a JSON's tree opens to, or all
  recent, recent-limit   the sidebar's 临时文件: shown or not, how many it lists
  file-icons         the file icon theme (gallery icon-theme list says each; import one with gallery icon-theme import)
  startup            whether Gallery starts at login (an installed Gallery on Windows or macOS)
Kept by the browser or the desktop app's window, set in each one open now (none open: exit 1, nothing changed: run gallery open, which
opens one in the browser, wait some seconds until it shows, then this again; the browser and the desktop app each keep their own, so a user of
the desktop app is asked to open that; else ask the user only where no window can be opened):
  theme system|light|dark, density compact|regular|roomy, sidebar-width, motion (减少动态效果)
  outline-collapsed, outline-width, backdrop (图片背景) checker|white|black
  language zh|en (the window loads again), quiet-notices, remember-blocks, trash-limit 0|10|100 (MB)
  edit-frame, show-changes, show-added, show-removed, history-changes
The list also names what has a command of its own (a folder's settings: gallery folder settings; writing preferences, blocks,
extensions), and what is the user's alone, with its place in 设置. --json: { "settings": [{ "key", "value" (null: no window open to say
it), "takes", "label", "group" }], "windows": ["desktop"|"browser"], "elsewhere": [{ "what", "command" }], "browserOnly": [{ "page", "names" }] }.
Exits 1 when a setting cannot be changed here (no window open, startup of a Gallery that is not installed), 2 for a key or a value it
does not know.`,

  skill: `Usage: gallery skill install [--agent claude|codex] [--project] [--dir <path>]
Writes the Gallery skill that matches this gallery command (what an Agent reads to write documents
with it: SKILL.md, references/, sdk/) where the Agent reads skills:
  Claude Code   ~/.claude/skills/gallery (CLAUDE_CONFIG_DIR/skills/gallery when that is set)
  Codex         ~/.codex/skills/gallery (CODEX_HOME/skills/gallery when that is set)
for each of them whose folder is there and the one that runs this command (none: Claude Code's), or the one --agent names. --project
writes it into this folder's .claude/skills/gallery (.codex/skills/gallery for Codex) instead, for
this project alone; --dir <path> writes it into <path> itself, the skill's own folder, for any other agent.
A Gallery skill there is replaced (nothing done when it holds the same files; a folder that held files of your own is kept whole in
Gallery's data folder, old-skills/, and named). An older Gallery's
skill (the whole tools: package.json and src/, or reports/, its SKILL.md named gallery or
html-report-studio), there or anywhere in that skills folder, is moved whole into
Gallery's data folder, old-skills/old-skill-<date>/ (never deleted), its documents with it (an old layout:
gallery migrate <its reports/> makes them Gallery documents, said), so that the Agent sees one Gallery skill. Says what it did and where, and last the SKILL.md for the
Agent that ran it to read now; a new Agent session loads the skill by itself.
Exits 1, changing nothing, when a target holds something else or an older skill's preview server
still runs (stop it first); 1 too when an older skill cannot be moved (it stays where it is).`,
};

USAGE.component = USAGE.block;
// A command gone (RETIRED): gallery help <it> says so, as running it does.
for (const [command, line] of Object.entries(RETIRED)) USAGE[command] = `Usage: gallery ${command} (gone in 0.5.0)\n${line}${RETIRED_NEXT}`;

// The commands whose usage is kept by subcommand (./usage-sections.mjs), by name.
const SECTIONED = { block: BLOCK_SECTIONS, page: PAGE_SECTIONS };

/**
 * What gallery help <command> [<subcommand>] (and gallery <command> [<subcommand>] --help) prints, of
 * `command` (its other names too): { text } or, for a command with subcommands and a subcommand it has
 * not, { unknown: its subcommands' names }. A command with subcommands says what it is and a line for each
 * subcommand, and one subcommand in full; every other command (and a subcommand of a command that is not
 * kept by subcommand: gallery help trash list) is printed whole. `brief` (--brief): the usage lines alone, with every line they
 * go on in; an overview by subcommand is as short as that already.
 */
export function helpText(command, sub = undefined, { brief = false } = {}) {
  // The usage lines are the first and the indented ones after it.
  const answer = (text) => ({ text: brief && text ? text.split(/\n(?=[^ \t])/, 1)[0] : text });
  const name = ALIASES[command] ?? command;
  const sections = SECTIONED[name];
  if (!sections) return answer(USAGE[name]);
  if (sub === undefined) return { text: overviewUsage(sections) };
  const found = sections.subs.find((one) => one.name === sub);
  return found ? answer(subUsage(sections, found)) : { unknown: sections.subs.map((one) => one.name) };
}

/** The usage lines of one subcommand of a command kept by subcommand (what a mistake in its command line is said with), or null. */
export function synopsisOf(command, sub) {
  const found = SECTIONED[ALIASES[command] ?? command]?.subs.find((one) => one.name === sub);
  return found ? found.usage.map((line, index) => (index === 0 ? `Usage: ${line}` : `       ${line}`)).join("\n") : null;
}

/** The lines of gallery block try in its usage, what a mistake in a command line of try is said with. */
export const TRY_SYNOPSIS = USAGE.block.split("\n").filter((line) => /^(?:Usage:)?\s*gallery block try /.test(line)).map((line, index) => (index === 0 ? `Usage: ${line.trimStart()}` : line)).join("\n");
/** The lines of gallery block pack in its usage, what a mistake in a command line of pack is said with. */
export const PACK_SYNOPSIS = USAGE.block.split("\n").filter((line) => /^(?:Usage:)?\s*gallery block pack /.test(line)).map((line, index) => (index === 0 ? `Usage: ${line.trimStart()}` : line)).join("\n");
/** The lines of gallery page try in its usage, what a mistake in a command line of page try is said with. */
export const PAGE_TRY_SYNOPSIS = USAGE.page.split("\n").filter((line) => /^(?:Usage:)?\s*gallery page try /.test(line)).map((line, index) => (index === 0 ? `Usage: ${line.trimStart()}` : line)).join("\n");

// What gallery help says of the documents, the folders and what went with 0.5.0.
const FILES = `A document is a file: a Gallery document is one .html (its <head> says gallery:format; its pictures in the assets/
beside it), and Gallery shows Markdown (.md), CSV and JSONL, plain pages and plain text files (.txt, .log, .json, .yaml, a LaTeX source, a code file) too.
Every command names a document by its path (a plain text file's too), or by a local folder's address as the sidebar has it
(~fp-<id>/<link>, alone or in a whole address); a command with nothing for a file's format (no notes of a .txt, no PDF export of
a .md) says so in one line (exit 1).
The sidebar's columns are folders: 我的文档 (the default folder: ~/Documents/Gallery, or the folder GALLERY_DEFAULT_WORKSPACE
names), and each folder gallery folder add adds; a file in none is opened by itself (listed under 临时文件). Your own blocks, pages,
extensions, writing preferences and emoji are in ~/.gallery (GALLERY_ASSETS_DIR names another), what Gallery keeps of each
document (its history, its notes) in its data folder.
The workspaces of Gallery 0.4 (gallery.json, a folder a document: <slug>/doc.html) are made single .html files by
gallery migrate <path>; gallery init, workspaces, link, copy, column and trash went with them, and so did --workspace
and the variable that named a workspace (each says what to do instead, exit 1; the variable is read by nobody).`;

/** gallery help: the commands, one line each, and where the documents are. */
export const OVERVIEW = `Usage: gallery <command> [options]
Gallery: documents written as HTML, edited in the browser, exported as one offline file.

  gallery new <file.html|file.md|file.xlsx> ["<title>"]  a Gallery document (or a Markdown file, a blank workbook) there; prints its address
  gallery import <file> [--to <folder|file.html>]    a Gallery document made of a file (Markdown, HTML, Word, PDF…)
  gallery open [<file>] [--no-browser]               start or reuse the server and open the browser (at the file)
  gallery serve [--port <n>]                         run the server in the foreground
  gallery stop                                       stop the shared Gallery server
  gallery sandbox [start|list|env|stop] [--from <dir>]  test in an isolated Gallery instance
  gallery preview <page.html> [--open] [--shots <dir>] build an interactive UI preview
  gallery preferences list|on|off|order              discover or manage writing preferences
  gallery check <file>...                            check files; pictures of a Gallery document's new or changed cards
  gallery export <file.html>... [--format pdf|markdown|docx]  its offline file, in <data>/exports/ or --out
  gallery export <file.md> --format docx             a Word file directly from Markdown
  gallery list [<words>...] | <folder> [--json]      the sidebar's folders and their files, those the words name
  gallery search <words> [--json]                    the documents of the sidebar whose name, title or text has the words
  gallery read <file> [--outline|--block <id>|--section <id>]  a document, every block with its line and id (writes nothing)
  gallery set <file> --title|--icon|--font|--size|--width…  combine document settings (字体与布局)
  gallery cells <file.xlsx> --set 销售!B12=120 …     an Excel workbook's cells, looks, widths, new sheets, keeping the rest of it
  gallery duplicate <file>                           a copy beside it in its folder (<name> 副本.html)
  gallery move <file|folder> <folder/|new path>      rename or move it, the links to it in other documents rewritten
  gallery favorite <file> [--off]                    put a folder's document in the sidebar's 收藏, or take it out
  gallery notes <file> [--all]                       list annotations (批注)
  gallery notes done|remove <file> <id>...           mark done or remove by id
  gallery status [--json]                            what the browser has open and selected, and what is unsaved
  gallery history <file> [--json] [--restore <version>]  a document's earlier versions; restore one
  gallery revert <file>                              take back the Agent's changes since the user last confirmed
  gallery update [--check] [--npm] [--json]          update the app, the npm package and installed user skills
  gallery doctor [--json]                            check Node, Gallery, the skill, 我的文档 and the browser
  gallery emoji add <name> <image> | list            your own emoji (自定义表情)
  gallery icon-theme list | import <vsix> | use <theme> | off  file icons of the sidebar and tabs (文件图标)
  gallery folder add <path> | list | remove          a folder of yours in the sidebar (本地文件夹)
  gallery folder settings <folder> [<key>=<value>...]  its settings: the formats it lists, web pictures, paths left out
  gallery settings [<key>=<value>...]                the interface's settings: list them, or set some
  gallery host add <name> | list | remove | grants   the programs that show your documents in windows of theirs (宿主)
  gallery host revoke <host> | supports <file>       withdraw a host's grants; what a panel can do with a file
  gallery migrate [<path>...] | --run <id> | --status  old workspaces and documents made single .html files (plan, then run)
  gallery extension list | check <id> | settings <id>  the extensions: their sidebar columns, as shown, and their settings
  gallery block new|add|list|show|check [<id>]       make, add, list, read and check custom blocks
  gallery block pack|menu|net on|off <name>          设置 › 组件列表's switches: a pack, a block in the menus, a block online
  gallery page new|list|open|set|move [<slug>]       make, list, open, rename and order custom pages (boards of cards)
  gallery page add <slug> <block> [--x --y --w --h] [--set k=v]  put a card of a block on a page, its id given
  gallery page try <slug> <card id> --press <sel>    a reader's gestures on a card, and what they wrote
  gallery page check <slug>                          what is wrong with a page, what changed, its pictures
  gallery page card|reset-cards <slug> [<card id>]   change, move, resize or remove a card; the home page's default cards
  gallery skill install [--agent claude|codex]       write the Agent's skill for this version
  gallery help [<command> [<subcommand>]] [--brief]  add --brief for just the usage lines
  gallery startup status|enable|disable             background service at login (Windows/macOS)
  gallery --version                                  the version, then what is newer than it

${FILES}
gallery --version prints the version first, then a line for each installed Gallery skill older than this
gallery (技能：…) and one when its release cache knows a newer Gallery, or when the desktop app and the npm
package are installed at two versions (新版本：…).
Use gallery update --check to ask now. Background checks never hold up this command.
GALLERY_NO_UPDATE_CHECK=1 (or CI, NO_UPDATE_NOTIFIER) turns that check off. No other command says them.
Edit in desktop Chrome, Edge or Safari on macOS. gallery check's pictures need Chrome or Edge. Node 22.13 or newer.`;
