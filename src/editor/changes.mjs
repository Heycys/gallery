import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../shared/files.mjs";
import { slugPattern } from "../shared/places.mjs";
import { withRefs } from "../shared/document-refs.mjs";
import { diffRows, hashOf, isNewDocument, scanScope, withScans } from "./source.mjs";

// The Agent's changes under review, on the server (docs/editor.md "Agent's changes"): for each
// report, what the edit service last took of its file (`seen`), and while some write that was not the
// service's own waits for the reader to keep or revert it, the baseline (`base`): the report as its
// pages saw it before that write, the reader's own commits since applied to it too (the service's
// `wrote` with its replay). With a state directory they are changes/<slug>/ there (seen.html,
// base.html, state.json: { v, born, seen, base, since, at, writes, starter? }), read again at every look,
// so that the folder deleted is the review forgotten; else in memory. Never in the report's folder.
// One queue of their own runs everything here in the order it was asked, apart from the commits'.
//
// look(slug, source): the service took the file as `source` (the announcement of a write, a commit's
// read, a hand-in's, a page served). The same as seen: nothing. Else, by blocks (source/changes.mjs
// diffRows, both as pages see them): no change but ids, white space or natural HTML's writing, only
// seen follows; with none under review, one starts with seen as its baseline, unless seen is a new
// document's (isNewDocument: the starter, gallery new's or the workbench's 新建), whose first write
// moves seen alone, so that a new document is not all green, or it is the 写作偏好 page; with one
// under review, it grows (`writes`), and ends when nothing is left of it (written back).
//
// Nothing else lasts between writes: the write after the one that filled the starter starts a review
// as any. A document's first writing (`draft` in state.json, ended by gallery open of it) is gone
// since 2026-11-13 (docs/editor.md): a state.json an older Gallery wrote with it is read without it.
//
// A format whose file is not its view (a local folder's Markdown: `source`, stage P3b of the local folders' plan,
// 3.7; docs/folders.md "The review") keeps both texts as the file's own (seen.md, base.md) and the baseline's own
// shadow ids beside it (base.ids.json: the ids of the units its pages saw, which a commit's replay finds its blocks by):
// what is compared is their views (`source.view`), a commit of the reader's is replayed on the baseline's view and put
// back into base.md (`source.rebase`), and 撤回 writes base.md, the file as it was. What changed in the file and shows
// nowhere on the page (`source.beyond`'s hidden: a comment, a link's definition, its line endings, a block's markup that
// draws the same, what of its front matter the property table does not mark) is a change under review too, said by the
// read (`hidden`), whose lines the page shows (`source.lines`, the read's `lines` action); what of its front matter the
// property table marks (`source.beyond`'s front, stage P2f) is too, counted with the blocks and said by the read
// (`front`: { before }, the baseline's front matter's model, which the page's table is compared with). An empty file (a document Gallery's 新建 made) taken filled is no change
// to review, as a new document's starter; so is the first fill of a file whose first take was `starter` (gallery new's
// Markdown `# title` line: state.json's `starter`, its hash, while seen is still it; never a file of the user's with one
// heading alone, which the review of G10's mid 1 found otherwise not taken back).

const VERSION = 1;
const HTML_FILES = { seen: "seen.html", base: "base.html", state: "state.json" };
const SOURCE_FILES = { seen: "seen.md", base: "base.md", ids: "base.ids.json", state: "state.json" };
const READS_KEPT = 4;
const NO_ROWS = { counts: { added: 0, changed: 0, removed: 0 }, added: [], changed: [], removed: [] };

/**
 * stateDirectory: where changes/ is (or null: in memory); shown(source, slug): the text a report's pages
 * see of its file; bornOf(slug): when it was made (ms: its store's, editor/formats.mjs; a workspace's document, its
 * folder's birth time, which tells a folder made again under the same name); isPage(slug): the 写作偏好 page, never reviewed; log(text): where a failure is said;
 * now(): the clock (ms); valid(slug): a document's id (a workspace's slugs by default). `source`: a format whose file is
 * not its view (editor/formats.mjs markdownFormat's `review`): { ids(text, slug) (the ids of the units its pages see of
 * it), view(text, slug, ids) (its view with those ids: { text }), rebase(text, ids, next, slug) ({ text, ids } of the
 * file whose view is `next`, or null; or a promise of it: a Markdown file's put of the whole baseline in its worker), beyond(base, ids, now, slug) ({ hidden: whether `now` changed what shows nowhere
 * on the page, front: what of its front matter the property table marks, { before, counts }, or null }), isNew(text) (an empty file: a new document's), lines(base, now) (the file's lines compared), files? (the names its texts
 * are kept under: Gallery HTML's seen.html, base.html, its file's own text since 2a; else Markdown's seen.md, base.md) }.
 */
export function createChanges({ stateDirectory = null, directoryOf = null, shown, bornOf, isPage = () => false, log = null, now = Date.now, valid = (slug) => slugPattern.test(slug), source = null, testsOf = () => null }) {
  const FILES = source ? source.files ?? SOURCE_FILES : HTML_FILES;
  const memory = new Map(); // slug -> { state, seen, base, ids? }, without a state directory
  // A document's folder of it: `directoryOf(slug)` (where its state store says: a local folder's file's, documents/<file id>/changes),
  // else the workspace's layout's (<state>/changes/<slug>); neither: kept in memory.
  const onDisk = Boolean(directoryOf || stateDirectory);
  const directory = (slug) => (directoryOf ? directoryOf(slug) : path.join(stateDirectory, "changes", slug));
  let chain = Promise.resolve();
  const inChanges = (job) => {
    const run = chain.then(job);
    chain = run.catch((error) => log?.(`changes: ${error.message}`));
    return run;
  };

  // A job's synchronous steps (each between two of its awaits), sharing the scans of the texts they read (source/blocks.mjs
  // withScans): `scope`, a request's (scanScope's: the commit's, whose base, result and file written the job reads again), else
  // the job's own. The rows of a view of megabytes and its rematch's facts each scan it (diffRows twice, beyond's hidden
  // changes twice more), the same few texts some ten times a job before (md-agent-save, 2026-12-12). What it holds is let go
  // with the scope: the job's end, or the request's. Of a document whose tests of its references are its text's alone (`testsOf`,
  // the service's: a Markdown file's, shared/document-refs.mjs MARKDOWN_REFS), each step under them, as its commits are: what it
  // scans is what they take (052-md-table-cells: a picture in a cell is a cell's words by them alone).
  const stepIn = (scope, slug) => {
    const held = scope instanceof Map ? scope : scanScope();
    const tests = testsOf(slug);
    const step = tests ? (run) => withScans(() => withRefs(tests, run), held) : (run) => withScans(run, held);
    step.scope = held;
    return step;
  };

  // ---------- what is kept ----------
  async function readState(slug) {
    if (!onDisk) return memory.get(slug)?.state ?? null;
    try {
      const state = JSON.parse(await fs.readFile(path.join(directory(slug), FILES.state), "utf8"));
      if (state?.v !== VERSION || typeof state.seen !== "string") return null;
      // An older Gallery's first writing (`draft`, until 2026-11-13) counts for nothing: read without it, gone with the next save.
      const { draft: _, ...rest } = state;
      return rest;
    } catch {
      return null;
    }
  }
  async function readText(slug, name) {
    if (!onDisk) return memory.get(slug)?.[name] ?? null;
    return fs.readFile(path.join(directory(slug), FILES[name]), "utf8").catch(() => null);
  }
  // The baseline's own shadow ids (a format with `source`), null for none kept.
  async function readIds(slug) {
    const text = await readText(slug, "ids");
    try {
      const ids = JSON.parse(text ?? "null");
      return Array.isArray(ids) ? ids : null;
    } catch {
      return null;
    }
  }
  // The text the page compares a baseline with: its view (a format with `source`: base.md drawn with its own ids), else itself.
  const baselineView = (slug, base, ids) => (source ? source.view(base, slug, ids).text : base);
  // What the baseline keeps of the file `seen` its pages saw as `then`: the file's own text and the ids of its view
  // (`source`), else that view.
  const baselineOf = (slug, seen, then) => (source ? { base: seen, ids: JSON.stringify(source.ids(seen, slug)) } : { base: then });
  // Whether `next` changed what shows nowhere on the page of `then` (a format with `source`).
  const beyond = (slug, base, ids, next) => (source && base !== next ? source.beyond(base, ids, next, slug) : null);
  // Whether `next` changed of `base` what no block's row says: what shows nowhere, or the property table's rows.
  const unseen = (slug, base, ids, next) => {
    const out = beyond(slug, base, ids, next);
    return Boolean(out && (out.hidden || out.front));
  };
  // The state and the texts given (a text null: taken away), the state last.
  async function save(slug, state, texts = {}) {
    if (!onDisk) {
      const kept = memory.get(slug) ?? {};
      memory.set(slug, { ...kept, ...texts, state });
      return;
    }
    await fs.mkdir(directory(slug), { recursive: true });
    for (const [name, text] of Object.entries(texts)) {
      if (text === null) await fs.rm(path.join(directory(slug), FILES[name]), { force: true });
      else await writeAtomic(path.join(directory(slug), FILES[name]), text);
    }
    await writeAtomic(path.join(directory(slug), FILES.state), `${JSON.stringify(state)}\n`);
  }
  async function forget(slug) {
    memory.delete(slug);
    if (onDisk) await fs.rm(directory(slug), { recursive: true, force: true, maxRetries: 3 });
  }
  const born = async (slug) => (await bornOf(slug)) ?? 0;
  // What a review is known by to the page: it changes with every write it takes in, never with the reader's commits.
  const stampOf = (state) => (state?.base ? `${state.since}|${state.writes}` : null);
  // Nothing under review, `source` seen (`seen` its hash).
  const seenOnly = (state, seen, text) => [{ v: VERSION, born: state?.born ?? 0, seen }, { seen: text, base: null, ...(source ? { ids: null } : {}) }];

  // The state of `slug` as kept, null for none (or one of a folder made again since).
  async function current(slug) {
    const state = await readState(slug);
    if (!state) return null;
    const now = await born(slug);
    if (state.born && now && state.born !== now) {
      await forget(slug);
      return null;
    }
    return state;
  }

  // ---------- looking ----------
  // `starter`: the first take of a file a command just made (gallery new: the folder runtime's keepFile), kept as `starter` in
  // state.json (its hash), so that the first write after it is a new document's fill as isNewDocument's or an empty file's is;
  // only of a file no take saw before, and gone with the first other text seen (seenOnly keeps no `starter`).
  async function lookNow(slug, text, { starter = false, scope = null } = {}) {
    if (typeof text !== "string" || !valid(slug) || isPage(slug)) return false;
    const step = stepIn(scope, slug);
    const hash = hashOf(text);
    const state = await current(slug);
    if (!state) {
      await save(slug, { v: VERSION, born: await born(slug), seen: hash, ...(starter ? { starter: hash } : {}) }, { seen: text });
      return false;
    }
    if (state.seen === hash) return false;
    const seen = await readText(slug, "seen");
    const at = new Date(now()).toISOString();
    if (seen === null) {
      await save(slug, ...seenOnly(state, hash, text));
      return false;
    }
    const then = step(() => shown(seen, slug));
    const next = step(() => shown(text, slug));
    if (!state.base) {
      if (step(() => !diffRows(then, next) && !unseen(slug, seen, null, text))) {
        await save(slug, ...seenOnly(state, hash, text));
        return false;
      }
      // A new document's starter filled (seen a new one's; an empty file of a format with `source`; the text a command that made
      // the file left, `starter`): no change to review, seen alone follows.
      if (step(() => (source ? source.isNew(seen) : isNewDocument(then))) || state.starter === state.seen) {
        await save(slug, ...seenOnly(state, hash, text));
        return false;
      }
      const kept = step(() => baselineOf(slug, seen, then));
      await save(slug, { ...state, seen: hash, base: hashOf(kept.base), since: at, at, writes: 1 }, { seen: text, ...kept });
      return true;
    }
    const base = await readText(slug, "base");
    const ids = source ? await readIds(slug) : null;
    if (base === null || step(() => !diffRows(baselineView(slug, base, ids), next) && !unseen(slug, base, ids, text))) { // written back as it was: nothing left to review
      await save(slug, ...seenOnly(state, hash, text));
      return true;
    }
    const grew = step(() => diffRows(then, next) !== null || unseen(slug, seen, null, text)); // ids, white space, the kit's writing: the same review
    await save(slug, { ...state, seen: hash, ...(grew ? { at, writes: state.writes + 1 } : {}) }, { seen: text });
    return grew;
  }

  // What the service wrote itself: `replay(base)` the baseline with the same edit applied to it.
  async function wroteNow(slug, text, replay, { scope = null, after = null } = {}) {
    if (!valid(slug) || isPage(slug)) return false;
    const step = stepIn(scope, slug);
    await after?.catch(() => {}); // a commit's answer sent first (wrote's `after`)
    const state = await current(slug);
    const hash = hashOf(text);
    if (!state?.base) {
      await save(slug, ...seenOnly(state ?? { born: await born(slug) }, hash, text));
      return false;
    }
    let base = await readText(slug, "base");
    let ids = source ? await readIds(slug) : null;
    // A reader's edit the baseline did not take (2a, the first review's mid 2): kept in the review's state (`untaken`), so that
    // 撤回, which writes the baseline, is refused rather than taking the reader's edit out with the Agent's.
    let untaken = false;
    if (base !== null && replay) {
      try {
        if (!source) step(() => (base = typeof replay === "function" ? replay(base) : base));
        else {
          // On the baseline's view, then put back into its file: base.md and the ids of the view it now is; or (`file`: a
          // change of the file outside its blocks, the front matter's property table; or { file, splices } that keep its
          // blocks, a link's address written again: stage P4b) on its file itself, its blocks' ids kept. The put of the whole
          // baseline (a Markdown file's: some 4 s of 1 MB) awaited, the server's thread serving the rest meanwhile (source.rebase,
          // md-async-put); what it reads before it in the job's scans (`step`). A rebase that answers at once (Gallery HTML's)
          // awaits nothing: the replay one synchronous run as before.
          const asked = typeof replay === "function"
            ? step(() => source.rebase(base, ids, replay(baselineView(slug, base, ids)), slug))
            : step(() => {
              const given = replay.file?.(base) ?? null;
              const file = given !== null && typeof given === "object" ? given.file ?? null : given;
              return file === null ? null : source.refile(base, ids, file, slug, given?.splices ?? null);
            });
          const made = typeof asked?.then === "function" ? await asked : asked;
          if (made) ({ text: base, ids } = made);
          else {
            untaken = true;
            log?.(`changes: ${slug}: the baseline's file did not take the edit`);
          }
        }
      } catch (error) {
        untaken = true;
        log?.(`changes: ${slug}: the baseline did not take the edit (${error.message})`);
      }
    }
    if (base === null || step(() => !diffRows(baselineView(slug, base, ids), shown(text, slug)) && !unseen(slug, base, ids, text))) {
      await save(slug, ...seenOnly(state, hash, text));
      return true;
    }
    await save(slug, { ...state, seen: hash, base: hashOf(base), ...(untaken || state?.untaken ? { untaken: true } : {}) }, { seen: text, base, ...(source ? { ids: JSON.stringify(ids) } : {}) });
    step(() => replay?.seen?.(base, ids)); // the baseline as it is now, the review going on (a property's write answers the page its front matter)
    return false;
  }

  // The last few reads, by the baseline's hash and the version read (and the blocks said apart: `mine`).
  const reads = new Map();
  // `mine`: { since, ids } (the service's: the reader's saved blocks a write took out with no card raised, by the review they
  // came in, its `since`), whose deletion the read says apart (diffRows `marked`: the answer's `mine`, and each group's), only
  // of that review.
  async function readNow(slug, text, mine = null, { scope = null } = {}) {
    const step = stepIn(scope, slug);
    await lookNow(slug, text, { scope: step.scope });
    const next = step(() => shown(text, slug));
    const version = hashOf(next);
    const state = await current(slug);
    if (!state?.base) return { pending: false, version };
    const marked = mine?.since && mine.since === state.since && mine.ids?.size > 0 ? mine.ids : null;
    const key = `${slug} ${state.base} ${version}${source ? ` ${hashOf(text)}` : ""}${marked ? ` ${[...marked].sort().join(",")}` : ""}`;
    let diff = reads.get(key);
    if (diff === undefined) {
      const base = await readText(slug, "base");
      const ids = source && base !== null ? await readIds(slug) : null;
      diff = base === null ? null : step(() => diffRows(baselineView(slug, base, ids), next, marked ? { marked } : undefined));
      // What changed of the file that shows nowhere on the page: said, with no block's change, a review all the same.
      const extra = base !== null ? step(() => beyond(slug, base, ids, text)) : null;
      // The property table's rows (its own marks: the read's `front`), counted as blocks are.
      if (extra?.front) {
        const counts = diff?.counts ?? NO_ROWS.counts;
        const more = extra.front.counts;
        diff = { ...(diff ?? NO_ROWS), counts: { added: counts.added + more.added, changed: counts.changed + more.changed, removed: counts.removed + more.removed }, front: { before: extra.front.before } };
      }
      if (extra?.hidden) diff = { ...(diff ?? NO_ROWS), hidden: true };
      reads.set(key, diff);
      while (reads.size > READS_KEPT) reads.delete(reads.keys().next().value);
    }
    if (!diff) return { pending: false, version };
    // `untaken`: a reader's edit the baseline did not take (its marks then the reader's too; 撤回 refused): said by the bar first.
    return { pending: true, version, stamp: stampOf(state), since: state.since, writes: state.writes, ...diff, ...(state.untaken ? { untaken: true } : {}) };
  }

  return {
    /** The file taken as `source` (`starter`: as a command that made it left it, lookNow): resolves with whether a review started, grew or ended. */
    look: (slug, source, { starter = false, scope = null } = {}) => inChanges(() => lookNow(slug, source, { starter, scope })),
    /**
     * The service wrote `text` (`replay`: the same edit for the baseline); resolves with whether the review ended. `scope`: the
     * request's scans (the commit's: its result's), which the job's steps share (stepIn). `after`: a promise the job waits for
     * before it does anything, in its place in the queue (a commit's answer sent: the baseline's replay, a put of the whole
     * file and its rows again, seconds of a document of megabytes, after the reader is told the save, not before it; every
     * job queued after it still waits for it, md-agent-save).
     */
    wrote: (slug, text, replay = null, { scope = null, after = null } = {}) => inChanges(() => wroteNow(slug, text, replay, { scope, after })),
    /**
     * What the reader is to review of `source` (the file as taken): { pending: false, version } or { pending: true, version, stamp,
     * since, writes, ...diffRows }; `mine` (readNow's), the blocks whose deletion it says apart.
     */
    read: (slug, source, mine = null, { scope = null } = {}) => inChanges(() => readNow(slug, source, mine, { scope })),
    /** Whether `slug` was ever taken (its file seen: a document opened before, docs/folders.md "Writes of many files"). */
    known: (slug) => inChanges(async () => Boolean(await current(slug))),
    /** The hash of the text of `slug`'s file as last taken (seen), null for none: a file renamed outside is known by it. */
    seen: (slug) => inChanges(async () => (await current(slug))?.seen ?? null),
    /** The review's stamp now, null for none. */
    stamp: (slug) => inChanges(async () => stampOf(await current(slug))),
    /** What is kept of a review (for an undo of a revert): { state, seen, base }, or null. */
    snapshot: (slug) => inChanges(async () => {
      const state = await current(slug);
      return state ? { state, seen: await readText(slug, "seen"), base: await readText(slug, "base"), ...(source ? { ids: await readText(slug, "ids") } : {}) } : null;
    }),
    /** The text the page compares a snapshot's baseline with (its view, for a format with `source`), null for none. */
    baseText: (slug, saved) => {
      if (typeof saved?.base !== "string") return null;
      let ids = null;
      try { ids = source ? JSON.parse(saved.ids ?? "null") : null; } catch {}
      return baselineView(slug, saved.base, Array.isArray(ids) ? ids : null);
    },
    /** The file's lines of the baseline and `text` compared (a format with `source`: the read's `lines`), null with nothing under review. */
    lines: (slug, text) => inChanges(async () => {
      const state = await current(slug);
      const base = state?.base ? await readText(slug, "base") : null;
      return source && base !== null && typeof text === "string" ? source.lines(base, text) : null;
    }),
    /** The review ended (kept, or reverted): its baseline gone, seen kept. */
    clear: (slug) => inChanges(async () => {
      const state = await current(slug);
      if (state?.base) await save(slug, { v: VERSION, born: state.born, seen: state.seen }, { base: null, ...(source ? { ids: null } : {}) });
    }),
    /** A snapshot put back. */
    restore: (slug, saved) => inChanges(async () => {
      if (!saved?.state) return;
      await save(slug, saved.state, { seen: saved.seen, base: saved.base, ...(source ? { ids: saved.ids ?? null } : {}) });
    }),
    /** Everything of `slug` forgotten (its folder made, copied to or deleted for good). */
    forget: (slug) => inChanges(() => forget(slug)),
    /** Resolves once what was asked so far is done. */
    idle: () => inChanges(async () => {}),
  };
}
