import fs from "node:fs/promises";
import { droppedReportLines, standingLines, takeDropped, unplacedLines } from "../editor/dropped-annotations.mjs";
import { rewriteLines, takeRewrites } from "../editor/rewrites.mjs";
import { isFileId } from "../core/ids.mjs";

/**
 * What the preview wrote of a Gallery document's natural HTML as the kit's markup when the reader edited it since a command last
 * said it (editor/rewrites.mjs: when, and each rule at its line of the file as the Agent had left it), and the 批注 Gallery deleted
 * because the words they were about are gone, before 0.5.0's W7 (editor/dropped-annotations.mjs: each one's id, text and quote),
 * so that the Agent learns why its file changed and says in its hand-off what became of them: once, as what is said is taken
 * away. Then the 批注 whose words are gone or in several places alike (W7: kept, for the reader to place again or delete), at
 * each command while they stay so (unplacedLines): as the running server's check said them (filesSettled), else worked out
 * here of the file as it is now; and how many are open and completed (W7: standingLines), while
 * any is open. gallery check <file> and gallery export <file> say it first (5a-N), of each of `files`
 * [{ file (its path, as the lines name it), fileId, project }]: what the folder runtime's edit service kept of it by its file
 * id in the data folder (the DocumentStateStore's documents/<file id>/rewrites and dropped-annotations, its 批注 in
 * documents/<file id>/annotations.json: src/core/documents/state.mjs), said first, once the running server settled its 批注
 * (filesSettled below). A file with no file id (in no folder, nothing opened it by itself) has none kept.
 *
 * A Markdown file's (md-notes-cli: `markdown`, its document as ./markdown-docs.mjs gives it, of a file in `files`) says none of the
 * first two (a .md has no natural HTML to rewrite and had no 批注 dropped), and one with no annotations.json nothing at all (not even
 * asked of the server: gallery check of a folder of them costs the notes none); each one it cannot place says the lines it was last at
 * (its `place`), never moved onto another line by them.
 */
export async function previewFileNotes(files) {
  const { createDocumentStates } = await import("../server/document-states.mjs");
  const states = createDocumentStates();
  const asked = [];
  for (const each of files) {
    if (each.markdown && !(isFileId(each.fileId) && await fs.stat(states.for(each.fileId).annotations).then(() => true, () => false))) continue;
    asked.push(each);
  }
  const settled = await filesSettled(asked);
  for (const { file, fileId, markdown = null } of asked) {
    if (!isFileId(fileId)) continue;
    const kept = states.for(fileId);
    if (!markdown) {
      for (const line of rewriteLines(file, await takeRewrites({ folder: kept.rewrites }))) console.log(line);
      for (const line of droppedReportLines(kept.annotations, await takeDropped({ folder: kept.droppedAnnotations, notes: kept.annotations }))) console.log(line);
    }
    const unplaced = settled.get(fileId) ?? (markdown ? await unplacedMarkdown(markdown, kept.annotations) : await unplacedHere(file, kept.annotations));
    for (const line of unplacedLines(markdown ? file : kept.annotations, markdown ? await lastLines(unplaced, kept.annotations) : unplaced ?? {})) console.log(line);
    for (const line of standingLines(file, await fs.readFile(kept.annotations, "utf8").catch(() => null))) console.log(line);
  }
}

// The 批注 of a document (`notes`: its annotations.json) its file as it is now (`file`) does not place, worked out here, nothing
// written (no server answered for it: src/editor/annotations.mjs unplacedIn, the file read as its pages see it); null where it
// has none, or either cannot be read.
async function unplacedHere(file, notes) {
  const kept = await fs.readFile(notes, "utf8").catch(() => null);
  if (!kept) return null;
  const text = await fs.readFile(file, "utf8").catch(() => null);
  if (text === null) return null;
  const [{ unplacedIn }, { shownSource }] = await Promise.all([import("../editor/annotations.mjs"), import("../editor/source/natural.mjs")]);
  try {
    return unplacedIn(kept, shownSource(text).text);
  } catch {
    return null; // a file the view cannot read: nothing said of its 批注
  }
}

// The 批注 of Markdown document `doc` (./markdown-docs.mjs's: `notes`, its annotations.json) its file as it is now does not place, worked out
// here, nothing written, as unplacedHere does of a Gallery document: its view's blocks given the shadow ids its page has, the words
// searched for in all of them where their block's are gone (the format's `searchAll`: a Markdown file's block ids are worked out by
// their words). null where it has none, or the file is shown as its text (past 2 MB, not UTF-8, too costly to read: its notes are not
// checked, as the server does not check them), or either cannot be read.
async function unplacedMarkdown(doc, notes) {
  const kept = await fs.readFile(notes, "utf8").catch(() => null);
  if (!kept) return null;
  try {
    const { readMarkdown, markdownView } = await import("./markdown-docs.mjs");
    const read = await readMarkdown(doc.file);
    if (!read || read.problem) return null;
    const view = await markdownView(doc, read.text);
    if (view.costly) return null;
    const [{ checkAnnotations, readItems }, { reportUnits, unplaced }] = await Promise.all([import("../shared/annotations.mjs"), import("../editor/annotations.mjs")]);
    const items = readItems(kept);
    if (!items.length) return { lost: [], ambiguous: [] };
    const result = checkAnnotations(items, reportUnits(view.text), { searchAll: true });
    return unplaced(result.items, result.states);
  } catch {
    return null; // a file the view cannot read: nothing said of its 批注
  }
}

// `unplaced` ({ lost, ambiguous }) with, on each, `last`: the lines of the .md it was last at ("line 12", "lines 12–14"), from its `place`
// in the annotations.json (`notes`), where it has one: said, never what it is found by (docs/folders.md "Notes on a Markdown file").
async function lastLines(unplaced, notes) {
  if (!unplaced || (!unplaced.lost.length && !unplaced.ambiguous.length)) return unplaced ?? {};
  const { readItems } = await import("../shared/annotations.mjs");
  const places = new Map(readItems(await fs.readFile(notes, "utf8").catch(() => "")).map((item) => [item.id, item.place]));
  const withLast = (item) => {
    const place = places.get(item.id);
    if (!place || !Number.isInteger(place.startLine) || !Number.isInteger(place.endLine)) return item;
    return { ...item, last: place.endLine > place.startLine ? `lines ${place.startLine}-${place.endLine}` : `line ${place.startLine}` };
  };
  return { lost: unplaced.lost.map(withLast), ambiguous: unplaced.ambiguous.map(withLast) };
}

/**
 * Before previewFileNotes says what is kept (5a-Z): the running server, where
 * one runs, checks the 批注 of each of `files` that has a file id and a `project` (its folder's project id, or a file opened by
 * itself its own: fp-<file id>) against its file as it is now, at once, and answers those it could not place (`notes`: W7),
 * before it answers (POST <project>/__gallery/edit/settle: src/server/folder-runtime.mjs). Its own check runs some 1.9 s after a
 * write (the file quiet for 1.5 s, then 300 ms), so that a command right after an Agent's write would say what the check before
 * it found. Returns file id -> { lost, ambiguous } of each it answered so; no server, one that does not answer, or one that holds
 * no such document (a file it has not opened): none.
 */
async function filesSettled(files) {
  const said = new Map();
  const asked = files.filter(({ fileId, project }) => isFileId(fileId) && typeof project === "string" && project);
  if (!asked.length) return said;
  const [{ findPreviewServer }, { projectBase }] = await Promise.all([import("../shared/preview-server.mjs"), import("../shared/workspace-address.mjs")]);
  const server = await findPreviewServer();
  if (!server) return said;
  const host = `127.0.0.1:${server.port}`;
  for (const { fileId, project } of asked) {
    try {
      const response = await fetch(`http://${host}${projectBase(project)}/__gallery/edit/settle`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: `http://${host}`, "X-Gallery-Token": server.token },
        body: JSON.stringify({ slug: fileId }),
        signal: AbortSignal.timeout(30_000),
      });
      const answer = await response.json().catch(() => null);
      const notes = answer?.ok ? answer.notes : null;
      if (notes && Array.isArray(notes.lost) && Array.isArray(notes.ambiguous)) said.set(fileId, notes);
    } catch {
      return said; // nothing listens there any more, or it did not answer in time: what is kept is said as it is
    }
  }
  return said;
}
