# User manual

Gallery opens the folders on your computer, so that you can write documents and edit tables in them the way you do in Notion, on your own or together with an AI agent.

- [Install and open](#install-and-open)
- [Add a folder](#add-a-folder)
- [Write a document](#write-a-document): blocks, tables, pictures and icons
- [Write with your agent](#write-with-your-agent): the skill, its changes, your comments
- [Open other files](#open-other-files): Markdown, CSV, JSONL, code and Excel
- [Find and organize](#find-and-organize): search, tabs, split view, favorites, trash
- [Restore an old version](#restore-an-old-version)
- [Export and share](#export-and-share)
- [Update](#update)

Shortcuts are given for Windows. On a Mac, press <kbd>⌘</kbd> instead of <kbd>Ctrl</kbd>.

## Install and open

1. Go to the [download page](https://github.com/Heycys/gallery/releases/latest) and get the installer for your computer:
   - Windows: the `.exe`
   - Mac with Apple silicon: the `.dmg` with `arm64` in its name
   - Mac with Intel: the `.dmg` with `x64` in its name
2. Open the installer. On a Mac, drag Gallery into **Applications**.
3. Open Gallery. Your files are listed in the sidebar on the left, and the one you open is shown on the right.

The Windows build isn’t signed yet, so Windows will warn you about it. Before you go on, make sure the installer came from the download page above.

You can also install Gallery from the command line and use it in your browser. With Node.js 22.13 or newer installed, run:

```
npm i -g @heycys/gallery
gallery open
```

## Add a folder

1. Click the new-document button at the top of the sidebar, then **Add folder…** in its menu.
2. Click the folder icon beside the box, pick a folder, and click **Add**.

<img src="images/manual/en/folder.webp" width="480" alt="The new-document button at the top of the sidebar has opened a menu. Its last item is “Add folder…”.">

Your files stay where they are; Gallery only opens and edits them. To take a folder off the sidebar, right-click its name and choose **Remove folder**. Nothing in it is deleted.

## Write a document

1. Click the new-document button at the top of the sidebar, then **New Gallery document**.
2. Type a title, press <kbd>Enter</kbd>, and start writing.

What you write is saved as you go. To undo a mistake, press <kbd>Ctrl</kbd> + <kbd>Z</kbd>.

### Add headings, lists, tables and equations

Type `/` on an empty line and choose from the menu. Keep typing to search it: `/table`, for example.

<img src="images/manual/en/slash.webp" width="780" alt="A slash typed on an empty line has opened a menu with text, headings, a bulleted list and a numbered list.">

### Move a block, or turn it into something else

Point at a paragraph, and a handle `⠿` appears to the left of it.

- **Drag the handle** to move the block somewhere else.
- **Click the handle** to open a menu. There you can turn the block into a heading, a list, a to-do or a highlight, change its color, or delete it.

<img src="images/manual/en/block.webp" width="780" alt="A click on the handle beside a paragraph has opened a menu: what the paragraph can be turned into at the top, then Color, Add below and Delete.">

### Format text

Select some text, and a toolbar appears with bold, underline and colors. To add a link, select the text and press <kbd>Ctrl</kbd> + <kbd>K</kbd>.

### Edit a table

- **Add rows and columns:** click the `+` at the table’s bottom right corner to add a row. Hold it and drag down for several rows, or to the right for columns.
- **Insert in the middle, or delete:** drag across a few cells to select them, then click **More** in the toolbar above them.
- **Change a column’s width:** drag the line between two columns.

<img src="images/manual/en/table.webp" width="780" alt="Two cells of a table are selected. “More” in the toolbar above them is open, with items to insert and delete rows and columns.">

### Add a picture

Drag an image file into the document, or copy an image and press <kbd>Ctrl</kbd> + <kbd>V</kbd>.

### Add an icon

Point at the document’s title and click **Add icon**. Click the icon to choose another emoji or symbol, or to upload a picture of your own.

## Write with your agent

An agent is an AI assistant that can read and write the files on your computer, such as Claude Code or Codex. Gallery works without one too.

### Teach your agent to use Gallery

The skill is a set of instructions for your agent. You install it once.

1. In Gallery, open **Settings**, click **Install Skill**, then **Copy**.
2. Send the copied message to your agent. It installs the skill by itself.
3. Then start a new session with your agent.

You can also get the file whose name begins with `gallery-skill` from the [download page](https://github.com/Heycys/gallery/releases/latest), send it to your agent and say “Install this skill for me”. If you use the command line, run `gallery skill install`.

### Ask it for a document

Mention Gallery, and say what to use and what to make of it. For example:

> Use Gallery to turn sales.csv into a progress report, with conclusions, a table and a chart.

The document appears in the sidebar. You can open it and edit it while the agent is still writing: Gallery merges what you both do.

You can also ask it to edit an Excel workbook, rename a file or change Gallery’s settings: “Switch Gallery to dark”, for example.

### See what it changed

What the agent added is green, and what it deleted is red. When you have read it, choose one of the two buttons at the bottom:

- **Accept** keeps the changes.
- **Revert** puts back what was there before.

<img src="images/manual/en/agent.webp" width="780" alt="A progress report with two places marked in green and red. The bar at the bottom says “Agent made changes +2 −2”, with Revert and Accept.">

If you both changed the same words, a card at the bottom left asks which to keep: **Keep mine** or **Use the file’s**.

### Leave comments for it to work through

1. Point at the right-hand side of a paragraph, click the comment button (**Annotate**) that appears beside it, and write what you want changed.
2. Tell your agent “Go through my comments in the progress report”.

<img src="images/manual/en/note.webp" width="780" alt="A line of a list is marked in yellow, with the comment button to its right and a small card under it that reads “Keep 20 lines at most.”">

## Open other files

Click a file in the sidebar to open it. What you change is saved into that file.

| File | What you can do |
| --- | --- |
| Markdown | Write and edit it like a Gallery document |
| CSV and JSONL | Edit it as a table, sort it and filter it |
| Code, JSON and other text | Edit it as text |
| Excel | Edit cells, write formulas, change colors, alignment, number formats and column widths, add and rename sheets, start a new workbook |
| PDF, pictures, sound and video | View it or play it |

- **Markdown from other tools:** folding blocks and callouts written the way Obsidian, VitePress or Notion write them are recognized, and you can edit them.
- **Edit a CSV or JSONL table:** double-click a cell. Click a column’s name to sort, filter, insert or delete.
- **Edit an Excel workbook:** click a cell and type. Start with `=` for a formula, and right-click to change colors and number formats. Rows and columns can’t be inserted or deleted yet.
- **See JSONL as a table:** click **Table** at the top right.
- **Turn a CSV into Excel, or Excel into CSV:** click `···` at the top right and choose **Convert to**. A workbook stays where it is; a CSV goes to the system’s Recycle Bin (Trash on a Mac), and **Undo** right after brings it back.
- **Code files are missing?** Click **Other files** at the end of the folder to list them.
- **Don’t want pictures in the list?** Right-click the folder’s name, choose **Folder settings…**, and untick **Image** under **Formats shown**. Pictures in a document’s `assets` folder are never listed.

<img src="images/manual/en/csv.webp" width="780" alt="A CSV file open as a table. A double click on a cell of the Status column has opened its three options: On target, Watching and Below target.">

## Find and organize

- **Search:** click the magnifying glass at the top of the sidebar and type a few words. It looks through the files of every folder.
- **Open several tabs:** hold <kbd>Ctrl</kbd> and click files in the sidebar.
- **Get a closed tab back:** right-click an empty part of the top bar and choose **Reopen tab**.
- **See two files side by side:** drag a file from the sidebar to the right half of the page and let go, or right-click a tab and choose **Split right**. Drag a tab to the other side’s tabs to move it there.
- **Favorites:** click the star at the top right, and the file is listed under **Favorites** in the sidebar.
- **Rename, move or delete:** right-click a file in the sidebar. What you delete can be restored under **Settings › Trash**.

<img src="images/manual/en/split.webp" width="1240" alt="Two files side by side: the document “Beijing trip” on the left and the Excel file “Trip budget” on the right.">

## Restore an old version

1. Open the file, click `···` at the top right, and choose **Version history**.
2. Click a time on the right to see the file as it was then, with what changed that time.
3. Click **Restore** and confirm. What you have now is kept as a version too, so you can always come back to it.

Excel workbooks have no version history. After you edit one in Gallery, click `···` and choose **Save a copy from before the changes…**. This puts a copy beside it, from before the first edit on the last day you edited it in Gallery. Edits made in Excel leave none.

<img src="images/manual/en/history.webp" width="1180" alt="The version history: every change by its time on the right, and on the left the version that is selected, its changes in green and red.">

## Export and share

1. Click `···` at the top right and choose **Export**.
2. Choose an **Export format**, then click **Export**.

- **HTML** is best for sending to someone. It is a single file that opens in any browser, without Gallery.
- **PDF** is best for printing.
- **Word and Markdown** let you go on editing in another app.

To show a document to people in the room, choose **Present** in the same menu, and only the document stays on the screen. Press <kbd>Esc</kbd> to leave.

## Update

1. Click **Settings** at the bottom left and open **About Gallery**.
2. Click **Check for Updates**. If there is a new version, click **Download**, and then **Restart and update**.

If you use the command line, you can run `gallery update` instead.

If something does not work, or you have an idea, choose **Send feedback** on the same page. It opens the issues page on GitHub.

---

This manual covers the things you do often. There is also a [complete reference](manual-reference.zh-CN.md), which is only in Chinese for now; `gallery help` lists every command in English.
