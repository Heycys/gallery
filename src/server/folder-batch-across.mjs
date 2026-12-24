import { randomBytes } from "node:crypto";
import path from "node:path";
import { verdict } from "../formats/gallery-html/index.mjs";
import { said, saying } from "../shared/i18n/index.mjs";
import { goneSync, mayBeThereSync } from "../shared/there.mjs";
import { PAGE, UNDO_FOR, barePictures, itemOf, unseenOf } from "./document-lifecycle.mjs";
import { BATCHES_KEPT, BATCH_MOST } from "./folder-batch.mjs";
import { referencesTo, relinkHtml } from "./folder-relink.mjs";
import { eachText } from "./texts-read.mjs";

// A column's selection moved into another column at once (batch-across; docs/folders.md "Batch operations", "Into another
// column"): what ./folder-batch.mjs is for a move in one column, for two. One for the server (./projects.mjs makes it and wires
// its one route), since a batch is of two folders and no runtime's:
//
//   POST /__gallery/workspace/folder-batch-across { step: "plan", from, to, into?, items: [{ doc } | { dir } | { file }] }
//        read only: each item's verdict as a column's own plan gives it (its identity kept the same way), against the new
//        folder's names and rules; `ask: "links"` when other documents' links lead into what moves (or links will lead nowhere
//        that nothing writes), asked over the whole batch (`impact.links`: the lifecycle's acrossQuestion)
//   … { step: "run", batch, links?, only? }
//        the batch's own items, one after another, each by the lifecycle's moveAcross (its copies, its checks and its way back
//        are its own; what the plan saw looked at again under its hold), asked about the links once (`links` "keep" | "update"),
//        then the links written once for where everything is (the lifecycle's relinkMovedAcross, the two folders held)
//   … { step: "cancel", batch }          the item being moved is finished (a page whose folder is across, too), the rest left where they are
//   GET  …?id=                           { total, done, running, cancelled }
//
// Links (052-across-links, docs/folders.md "Moved into another folder"): as a single move writes them. The links of what moves to
// pages are always written for where they lead after the batch (a relative path across folders, between two of the batch as they
// lie in the new folder); the other documents' of the two folders that lead into what moves asked about once (`links` absent:
// the question; "keep" left, "update" written). Each item moves with its links to pages as they were (moveAcross `pages` false);
// once all that go are across, the two folders held, they are read again and written for where everything is (one that failed or
// was stopped where it stayed). What a document draws from that is no page (a picture, a data file; an <img>
// of a Markdown file's HTML, a vault's embed by a bare name) always goes with it: copied as a single move copies it, written to
// where it went with a folder chosen whole, or, where it is of the batch, its item moved first (ordered: linksOf's `within`) and the
// reference written to where it is. What an earlier batch between the same two columns took across counts as this one's (acrossOf):
// what failed is tried again as a batch of its own, the pictures it draws from across already. Not undone: as a single move
// across columns.
//
// Subpages (docs/folders.md "Subpages", S2b): a page chosen with its subpages' folder takes it along: the folder an item of the batch
// of its own (`along` the page's key; chosen besides, that item), moved right before the page, what is chosen in it covered by it;
// the page not moved after it, the folder moved back (or said where it is). A folder holding files of others' (`mixed`) asked once
// before the run ({ ask: "mixed" }; its `folder` "with" | "without" the answer: without, the folders stay and the pages go alone).
// A single page dragged across with its folder is such a batch too (./projects.mjs folder-move).

const LINKING = new Set(["markdown", "gallery-html", "web-html"]);
// The reasons that say an item is not what was chosen any more: skipped, never failed (as ./folder-batch.mjs's).
const SKIPPED = new Set(["missing", "renamed", "changed", "registered"]);
const nameOf = (relative) => relative.slice(relative.lastIndexOf("/") + 1);
const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);
const absolute = (side, relative) => path.join(side.root, ...relative.split("/").filter(Boolean));
const no = (status, reason, message, extra = {}) => [status, { ok: false, reason, ...saying(message), ...extra }];
const refuse = (entry, reason, message) => ({ ...entry, verdict: "refused", reason, message });

/**
 * Where a path is once `moves` ([{ from, to }], none inside another) are made: `(relative)` -> { item (the move it is, or lies
 * in), path } or null for one that stays. `key`: a name as its disk compares names (FolderSide nameKey).
 */
export function carriedBy(moves, key) {
  const byPath = new Map(moves.map((each) => [key(each.from), each]));
  return (relative) => {
    const parts = relative.split("/");
    for (let at = 1; at <= parts.length; at++) {
      const item = byPath.get(key(parts.slice(0, at).join("/")));
      if (item) return { item, path: [item.to, ...parts.slice(at)].join("/") };
    }
    return null;
  };
}

/**
 * The links `moves` ([{ key, from, to }]: a path of side `source`, its path in side `target`) have a part in, the documents of
 * `source` read once: `inbound` the documents that stay and link into what moves (paths), `outbound` [{ doc, target }] what
 * moves linking to a page that stays, `within` [{ doc, from, target, to, page, holds }] a document of item `from` naming a path
 * of item `to`: `page` whether a page (else a picture, a file: it goes with the document, never broken), `holds` whether the
 * link as it is written leads to it from its new place (read again as the new folder reads its documents: its dialect, its
 * names). A link that leads nowhere already is none, nor one inside a folder that moves whole while it holds: one it writes
 * from the root (`/资料/s.md`, a vault's `资料/s.md`) to a page of its own reads otherwise once the folder lies deeper or higher,
 * and is one (`from` and `to` the same item); its pictures the move writes to where they went with it (moveAcross).
 * `staying: false`: `within` alone is wanted, the documents that stay are not read (a run's order asks no more).
 */
export async function linksOf(source, target, moves, { staying = true } = {}) {
  const goes = carriedBy(moves, source.nameKey);
  const comes = carriedBy(moves.map(({ from, to }) => ({ from: to, to: from })), target.nameKey);
  const docs = source.store.list({ light: true });
  const docsThen = [...target.store.list({ light: true }), ...docs.flatMap((doc) => {
    const at = goes(doc.path);
    return at ? [{ ...doc, path: at.path }] : [];
  })];
  const here = (relative) => mayBeThereSync(absolute(source, relative));
  const there = (relative) => {
    const was = comes(relative);
    return mayBeThereSync(absolute(target, relative)) || Boolean(was && here(was.path));
  };
  const links = { inbound: [], outbound: [], within: [] };
  await eachText(source, docs.filter((doc) => LINKING.has(doc.format) && (staying || goes(doc.path))), async (doc, got) => {
    if (!got || got.problem) return;
    // An .html never opened that declares itself a Gallery document is one, as a single move reads it (moveAcross). A plain page
    // (batch-ui, the note trash-many left) that stays is read for what of it leads to what moves (an <img>'s src, an <a>'s href:
    // relinkHtml's), counted with `inbound` (and `pages`), never written; one that moves, nothing of it read, as before.
    const plain = doc.format === "web-html" && !verdict(got.text).gallery;
    if (plain && goes(doc.path)) return;
    const at = goes(doc.path);
    const named = new Map(); // a path of the old folder it names -> whether every link of it to that path holds
    // Its attributes' references (a Gallery document's, a piece of HTML of a Markdown file's: an <img>, an <a>), as the move reads them.
    const attributes = (html) => {
      const { changes } = relinkHtml(html, { from: doc.path, to: at?.path ?? doc.path, moved: (relative) => {
        if (!named.has(relative)) named.set(relative, true);
        return goes(relative)?.path ?? null;
      } });
      for (const change of changes) named.set(change.target, false);
    };
    if (doc.format === "markdown") {
      // An embed of a picture by its name alone (`![[图.png]]`): the one the vault finds by it, for what moves (moveAcross takes it along).
      const bare = at ? await barePictures(source, doc.id, got.text) : null;
      const byName = bare ? (name) => bare.get(name) ?? null : null;
      const then = at ? new Map(referencesTo(got.text, { from: at.path, dialect: target.linking(), docs: docsThen, exists: there }).map((each) => [each.start, each.target])) : new Map();
      for (const each of referencesTo(got.text, { from: doc.path, dialect: source.linking(), docs, exists: here, named: byName, html: true })) {
        if (each.kind === "html") {
          attributes(each.source);
          continue;
        }
        if (!each.target) continue;
        const now = then.get(each.start);
        const to = goes(each.target);
        const holds = Boolean(now && to) && target.nameKey(now) === target.nameKey(to.path);
        named.set(each.target, holds && (named.get(each.target) ?? true));
      }
    } else attributes(got.text);
    let inbound = false;
    for (const [relative, holds] of named) {
      if (source.nameKey(relative) === source.nameKey(doc.path) || !here(relative)) continue;
      const other = goes(relative);
      const page = PAGE.test(relative);
      if (!at) inbound ||= Boolean(other);
      else if (!other) {
        if (page) links.outbound.push({ doc: doc.path, target: relative });
      } else if (other.item !== at.item || (page && !holds)) links.within.push({ doc: doc.path, from: at.item.key, target: relative, to: other.item.key, page, holds });
    }
    if (inbound) links.inbound.push(doc.path);
    if (inbound && plain) links.pages = (links.pages ?? 0) + 1;
  }, { silent: () => {} });
  return links;
}

// The question as the plan's `impact.links` and the run's say it (the lifecycle's acrossQuestion, ./document-lifecycle.mjs; none:
// nothing to ask, its count 0). `within` (the links between two of the batch that broke, before 052-across-links) kept for the
// old readers, always 0 now: those are written for where both are.
const NOTHING_ASKED = { inbound: 0, outbound: 0, within: 0, count: 0, names: [], more: false };
const linksSaid = (question) => {
  if (!question) return NOTHING_ASKED;
  const { ok: _, ask: __, broken: ___, asked: ____, ...said } = question;
  return { ...said, within: 0 };
};
// What of `entries` (the batch's, each ok) moves into `into` of the new folder, as documents: [{ docId, from, to, format }] (`side`'s).
const insideOf = (side, entries, into) => entries.flatMap((entry) => {
  const dest = joinPath(into, entry.name);
  if (entry.kind === "doc") {
    const record = side.store.recordOf(entry.fileId);
    return record ? [{ docId: entry.fileId, from: entry.path, to: dest, format: record.format }] : [];
  }
  const key = `${side.nameKey(entry.path)}/`;
  return side.store.list().filter((doc) => side.nameKey(doc.path).startsWith(key)).map((doc) => ({ docId: doc.id, from: doc.path, to: `${dest}${doc.path.slice(entry.path.length)}`, format: doc.format }));
});

/**
 * The order `entries` ([{ key, kind, name }]) are moved in: an item another's documents draw a picture or a file from goes before it (it is
 * then written to where that is, not copied a second time), and a folder named assets before all (what a document takes along
 * is copied into assets/ beside it: made first by that, the name would be taken); else as they were chosen, two that need each
 * other too (the first takes copies along).
 */
export function ordered(entries, within) {
  const first = (entry) => entry.kind === "dir" && entry.name.toLowerCase() === "assets";
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  const needs = new Map();
  for (const { from, to, page } of within) if (!page && byKey.has(to)) needs.set(from, (needs.get(from) ?? new Set()).add(to));
  const out = [];
  const met = new Set();
  const visit = (entry) => {
    if (met.has(entry.key)) return;
    met.add(entry.key);
    for (const key of needs.get(entry.key) ?? []) visit(byKey.get(key));
    out.push(entry);
  };
  for (const entry of [...entries.filter(first), ...entries]) visit(entry);
  return out;
}

/**
 * The batches across columns (above): `lifecycle` the server's (moveAcross), `open(id)` a column's runtime by its project id, once
 * it is ready, or null (removed from the sidebar, its disk away, a file opened by itself).
 */
export function createAcrossBatches({ lifecycle, open, logger = console }) {
  const batches = new Map();
  const prune = () => {
    for (const [id, batch] of batches) if (!batch.running && Date.now() - batch.at > UNDO_FOR) batches.delete(id);
    const idle = [...batches.values()].filter((batch) => !batch.running).sort((a, b) => a.at - b.at);
    while (batches.size >= BATCHES_KEPT && idle.length) batches.delete(idle.shift().id);
  };
  const batchOf = (id) => {
    const batch = typeof id === "string" ? batches.get(id) : null;
    return batch && (batch.running || Date.now() - batch.at <= UNDO_FOR) ? batch : null;
  };
  const gone = () => no(404, "batch", "这批操作已经过期了（超过 10 分钟，或者服务重启过）：请重新选择");
  const bothOf = ({ from, to }) => Promise.all([open(from), open(to)]);
  const movesIn = (entries, into) => entries.map((entry) => ({ key: entry.key, from: entry.path, to: joinPath(into, entry.name) }));

  /** { step: "plan" } (above). */
  async function plan({ from = null, to = null, into = "", items = null } = {}) {
    if (typeof from !== "string" || typeof to !== "string" || from === to) return no(400, "folder", "要两个不同的本地文件夹");
    if (!Array.isArray(items) || !items.length) return no(400, "items", "没有选中任何项");
    if (items.length > BATCH_MOST) return no(400, "most", said("一次最多处理 {0} 项：请分几次做", BATCH_MOST));
    const asked = new Map();
    for (const item of items) {
      const kind = item && typeof item === "object" ? ["doc", "dir", "file"].find((each) => typeof item[each] === "string") : null;
      if (!kind) return no(400, "items", "选中的项不对");
      asked.set(`${kind}:${item[kind]}`, { kind, value: item[kind] });
    }
    const [source, target] = await bothOf({ from, to });
    if (!source || !target) return no(404, "folder", "找不到这个本地文件夹");
    if (typeof into !== "string" || !target.lists(into)) return no(404, "dir", "找不到要移到的文件夹");
    const [own, there] = [source.side(), target.side()];
    const under = (relative, folder) => own.nameKey(relative) === own.nameKey(folder) || own.nameKey(relative).startsWith(`${own.nameKey(folder)}/`);
    const { look, saidOr, passedAt, use } = source.batches();
    // Folders no read reached yet read first (docs/folders.md "A folder never read").
    const chosen = [...asked.values()];
    const missed = await lifecycle.readFirst(own, { fileIds: chosen.filter(({ kind }) => kind === "doc").map(({ value }) => value), dirs: chosen.filter(({ kind, value }) => kind === "dir" && value && source.lists(value)).map(({ value }) => value) });
    await lifecycle.readFirst(there, { into });
    await use([...asked.values()].map(({ value }) => value)); // (of them, the files listed with no record: folder-light.mjs)
    const looked = new Map();
    const quiet = await lifecycle.waitingAt(own, chosen.map(({ kind, value }) => (kind === "doc" ? own.store.recordOf(value)?.path : kind === "dir" ? value : null)).filter(Boolean));
    for (const [key, { kind, value }] of asked) {
      const entry = saidOr(await look(own, key, kind, value), quiet);
      // A file chosen that is a document now (look's `was`), chosen besides as that document: once, as the document chosen.
      const had = looked.get(entry.key);
      if (had && (!had.was || entry.was)) continue;
      const loose = entry.kind !== "doc" && entry.kind !== "dir" && entry.verdict === "ok";
      looked.set(entry.key, loose ? refuse(entry, "loose-across", said("「{0}」不是 Gallery 认得的文档：这样的文件只能在同一栏里移动", entry.name)) : entry);
    }
    let entries = [...looked.values()];
    // A page's subpages' folder an item of its own, right before its page (chosen besides: that item), `along` the page's key.
    for (const entry of [...entries]) {
      if (entry.kind !== "doc" || entry.verdict !== "ok") continue;
      const along = await lifecycle.pageAlong(own, entry.fileId).catch(() => ({ ok: false }));
      if (!along.ok || (!along.pair && !along.ask)) continue;
      const folder = along.pair ? along.pair.dir : joinPath(entry.path.includes("/") ? entry.path.slice(0, entry.path.lastIndexOf("/")) : "", along.folder);
      const key = `dir:${folder}`;
      let item = entries.find((each) => each.kind === "dir" && own.nameKey(each.path) === own.nameKey(folder));
      if (!item) {
        item = await look(own, key, "dir", folder);
        if (item.verdict !== "ok") continue;
        item.synthetic = true; // not chosen: the page's alone
      } else if (item.verdict !== "ok") continue;
      entries = entries.filter((each) => each !== item);
      entries.splice(entries.indexOf(entry), 0, item);
      item.along = entry.key;
      entry.with = item.key;
      entry.subpages = own.store.list({ light: true }).filter((doc) => under(doc.path, folder) && doc.path !== folder).length;
      if (along.ask) entry.mixed = { folder: along.folder, others: along.others, names: along.names, ...(along.cut ? { cut: true } : {}) };
    }
    const covers = entries.filter((entry) => entry.kind === "dir" && entry.verdict === "ok").sort((a, b) => a.path.length - b.path.length);
    for (const entry of entries) {
      const cover = entry.path ? covers.find((dir) => dir !== entry && under(entry.path, dir.path)) : null;
      if (cover) entry.covered = cover.path;
    }
    const where = into ? nameOf(into) : path.basename(there.root);
    const names = await there.namesIn(into);
    const inDisk = (folder, file) => {
      const relative = path.relative(folder, file);
      return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
    };
    const free = () => entries.filter((entry) => !entry.covered && entry.verdict === "ok");
    for (const entry of free()) {
      const dest = joinPath(into, entry.name);
      const inside = entry.kind === "dir" ? own.store.list().filter((doc) => under(doc.path, entry.path)) : [];
      if (inside.some((doc) => own.isLegacy(doc.id))) Object.assign(entry, refuse(entry, "legacy", "旧版 Gallery 文档在这里只能看：可以让 Agent 迁移成单个 .html"));
      // One column's folder may lie in another's: never into itself.
      else if (entry.kind === "dir" && inDisk(absolute(own, entry.path), absolute(there, into))) Object.assign(entry, refuse(entry, "inside", "文件夹不能移到它自己里面"));
      else if (names.has(there.nameKey(entry.name)) || mayBeThereSync(absolute(there, dest))) Object.assign(entry, refuse(entry, "taken", said("「{0}」里已经有「{1}」了", where, entry.name)));
      else if (passedAt(there, dest, entry.kind === "dir") || inside.some((doc) => passedAt(there, `${dest}${doc.path.slice(entry.path.length)}`, false))) Object.assign(entry, refuse(entry, "passed", said("移到「{0}」以后，侧栏不再列出「{1}」（那里的 .gitignore 写了它，或者文件夹设置排除了它）：换个地方", where, entry.name)));
    }
    const byName = new Map();
    for (const entry of free()) byName.set(there.nameKey(entry.name), [...(byName.get(there.nameKey(entry.name)) ?? []), entry]);
    for (const group of byName.values()) if (group.length > 1) for (const entry of group) Object.assign(entry, refuse(entry, "clash", said("这一批里有几项都叫「{0}」，移到「{1}」会重名，都没有移动", entry.name, where)));
    // A page and its folder go together or not at all: one of the two refused, the other with it (its words the one's).
    for (const entry of entries.filter((each) => each.with)) {
      const item = entries.find((each) => each.key === entry.with);
      if (!item || item.covered) continue;
      if (item.verdict === "refused" && entry.verdict === "ok") Object.assign(entry, refuse(entry, item.reason, said("「{0}」的子页面文件夹移不过去：{1}", entry.name, item.message?.message ?? item.message ?? "")));
      else if (entry.verdict === "refused" && item.verdict === "ok") Object.assign(item, refuse(item, entry.reason, entry.message));
    }
    const live = free();
    const notes = lifecycle.notesOf(own, there);
    const question = live.length ? await lifecycle.acrossQuestion(own, there, { moves: movesIn(live, into), inside: insideOf(own, live, into), notes }) : null;
    const links = { ...linksSaid(question), ...notes.said(), ...missed };
    prune();
    const id = randomBytes(9).toString("base64url");
    batches.set(id, { id, from, to, into, at: Date.now(), entries, running: false, cancelled: false, total: 0, done: 0, results: new Map(), ran: false, made: [], copies: new Map(), folder: null });
    const mixed = live.filter((entry) => entry.mixed).map((entry) => ({ key: entry.key, ...entry.mixed }));
    return [200, {
      ok: true, batch: id, op: "across", from, to, into,
      items: entries.map((entry) => ({
        key: entry.key, kind: entry.kind, name: entry.name, path: entry.path, verdict: entry.verdict,
        ...(entry.reason ? { reason: entry.reason } : {}), ...(entry.message ? saying(entry.message) : {}),
        ...(entry.covered ? { covered: entry.covered } : {}), ...(entry.files !== undefined ? { files: entry.files } : {}), ...(entry.was ? { was: entry.was } : {}),
        ...(entry.along ? { along: entry.along } : {}), ...(entry.with ? { with: entry.with, subpages: entry.subpages } : {}), ...(entry.mixed ? { mixed: entry.mixed } : {}),
      })),
      ...(mixed.length ? { mixed } : {}),
      impact: {
        docs: live.filter((entry) => entry.kind === "doc").length, dirs: live.filter((entry) => entry.kind === "dir" && !entry.along).length, files: 0,
        subpages: live.reduce((sum, entry) => sum + (entry.subpages ?? 0), 0),
        inside: live.reduce((sum, entry) => sum + (entry.files ?? 0), 0),
        refused: entries.filter((entry) => !entry.covered && entry.verdict === "refused").length, links,
      },
      ...(question ? { ask: "links" } : {}),
    }];
  }

  // Every item's result, a folder's covered ones as their folder's (as ./folder-batch.mjs's): its state, and why where it stayed.
  const resultsOf = (batch) => {
    const resultOf = (entry) => {
      if (entry.verdict !== "ok") return { key: entry.key, state: SKIPPED.has(entry.reason) ? "skipped" : "failed", reason: entry.reason, ...saying(entry.message) };
      return batch.results.get(entry.key) ?? { key: entry.key, state: "skipped", reason: "idle" };
    };
    return batch.entries.map((entry) => {
      const cover = entry.covered ? batch.entries.find((each) => each.kind === "dir" && each.path === entry.covered) : null;
      if (!cover) return resultOf(entry);
      const { state, to, reason } = resultOf(cover);
      if (state === "done") return { key: entry.key, state, covered: entry.covered, from: entry.path, to: `${to}${entry.path.slice(entry.covered.length)}` };
      return { key: entry.key, state, covered: entry.covered, ...(reason ? { reason } : {}) };
    });
  };

  // What is across already, for the next item `batch` moves from `own` to `there` (the lifecycle's `batch`): what this batch moved
  // and the copies it made, then what the kept batches between the same two columns did, the latest first, one's where the old
  // place has nothing (a file put there since is what a document draws from now). `copies` the batch's own map, the lifecycle
  // adding to it, read through to the earlier ones' (a copy is used only while it still holds the original's bytes).
  function acrossOf(batch, own, there) {
    const earlier = [...batches.values()].filter((each) => each !== batch && each.from === batch.from && each.to === batch.to).reverse();
    const placed = (each) => {
      const goes = carriedBy(each.made, own.nameKey);
      return (relative) => {
        const at = goes(relative)?.path ?? null;
        return at !== null && mayBeThereSync(absolute(there, at)) ? at : null;
      };
    };
    const now = placed(batch);
    const then = earlier.filter((each) => each.made.length).map(placed);
    const copied = [batch, ...earlier].map((each) => each.copies);
    return {
      arrived: (relative) => {
        const at = now(relative);
        if (at !== null || !then.length || mayBeThereSync(absolute(own, relative))) return at;
        for (const before of then) {
          const was = before(relative);
          if (was !== null) return was;
        }
        return null;
      },
      copies: {
        has: (file) => copied.some((each) => each.has(file)),
        get: (file) => copied.find((each) => each.has(file))?.get(file),
        set: (file, from) => batch.copies.set(file, from),
      },
    };
  }

  // One item of `batch` moved: the lifecycle's answer, what it threw as a refusal.
  async function moveOne(batch, entry) {
    const [source, target] = await bothOf(batch).catch(() => []); // asked for each: a column removed meanwhile, or made again, is no runtime to go on with
    if (!source || !target) return { ok: false, reason: "folder", message: "找不到这个本地文件夹" };
    const [own, there] = [source.side(), target.side()];
    const [from, dest] = [entry.path, joinPath(batch.into, entry.name)];
    const inside = own.store.list().filter((doc) => (entry.kind === "doc" ? doc.id === entry.fileId : own.nameKey(doc.path).startsWith(`${own.nameKey(from)}/`))).map((doc) => ({ docId: doc.id, from: doc.path, to: `${dest}${doc.path.slice(from.length)}` }));
    const copies = batch.copies.size;
    try {
      return await lifecycle.moveAcross(own, there, { fileId: entry.kind === "doc" ? entry.fileId : null, dir: entry.kind === "dir" ? from : null, to: batch.into, links: "keep", seen: entry.kind === "doc" ? from : entry.seen, batch: acrossOf(batch, own, there) });
    } catch (error) {
      logger.warn?.(`[gallery] ${absolute(own, from)}: moved across folders in a batch: ${error.message}`);
      // Thrown once it was across (what follows a move: the columns told, a link written): it has moved, and is said so; what it
      // took along is there, its references to it not known written (`missed`).
      if (mayBeThereSync(absolute(there, dest)) && (goneSync(absolute(own, from)) || inside.some(({ docId }) => target.knows(docId)))) return { ok: true, moved: true, from, dest, inside, copied: [], missed: batch.copies.size > copies ? inside.map(({ to }) => nameOf(to)) : [], across: false, kept: null };
      return { ok: false, reason: "move", message: said("没能移动「{0}」：{1}", entry.name, error.message) };
    }
  }

  // A page's subpages' folder that went across ahead of its page (`result` its item's) moved back where it was, the page not across.
  async function moveBack(batch, result) {
    const [source, target] = await bothOf(batch).catch(() => []);
    if (!source || !target) return { ok: false };
    const back = await lifecycle.moveAcross(target.side(), source.side(), { dir: result.to, to: result.from.includes("/") ? result.from.slice(0, result.from.lastIndexOf("/")) : "", links: "keep", pages: false }).catch((error) => ({ ok: false, message: error.message }));
    if (!back.ok) logger.warn?.(`[gallery] ${absolute(target.side(), result.to)}: a page's subpages' folder not moved back: ${back.message?.message ?? back.message ?? back.reason}`);
    return back;
  }

  /** { step: "run" } (above). */
  async function run({ batch: id = null, links = null, only = null, folder = null } = {}) {
    const batch = batchOf(id);
    if (!batch) return gone();
    if (batch.running) return no(409, "busy", "这批操作正在进行");
    if (links !== null && links !== "keep" && links !== "update") return no(400, "links", "链接怎么处理没说对");
    if (only !== null && (!Array.isArray(only) || only.some((key) => typeof key !== "string"))) return no(400, "only", "选中的项不对");
    if (batch.ran) return no(409, "ran", "这一批已经移动过了：要再移动请重新选择");
    if (folder === "with" || folder === "without") batch.folder = folder;
    const mixed = batch.entries.find((entry) => entry.mixed && entry.verdict === "ok" && !entry.covered);
    if (mixed && !batch.folder) return [200, { ok: true, batch: batch.id, ask: "mixed", folder: mixed.mixed.folder, others: mixed.mixed.others, names: mixed.mixed.names, ...(mixed.mixed.cut ? { cut: true } : {}) }];
    // `only` a page: its folder with it. "without": a page's folder that is no item chosen stays where it is.
    const wanted = only ? new Set([...only, ...batch.entries.filter((entry) => entry.with && only.includes(entry.key)).map((entry) => entry.with)]) : null;
    const chosenAlone = (entry) => entry.along && batch.folder === "without" && entry.synthetic;
    const todo = batch.entries.filter((entry) => !entry.covered && entry.verdict === "ok" && (!wanted || wanted.has(entry.key)) && !chosenAlone(entry));
    Object.assign(batch, { running: true, cancelled: false, total: todo.length, done: 0 });
    try {
      const [source, target] = await bothOf(batch);
      if (!source || !target) return no(404, "folder", "找不到这个本地文件夹");
      const [own, there] = [source.side(), target.side()];
      // Asked again: a link written since the plan is asked about too.
      const question = await lifecycle.acrossQuestion(own, there, { moves: movesIn(todo, batch.into), inside: insideOf(own, todo, batch.into) });
      if (question && links !== "keep" && links !== "update") return [200, { ok: true, batch: batch.id, ask: "links", broken: true, ...linksSaid(question) }];
      // The order: what a document draws from goes first (linksOf's `within`).
      const found = await linksOf(own, there, movesIn(todo, batch.into), { staying: false });
      // The old folder's documents as they were before: what the links read once all are across.
      const before = own.store.list({ light: true });
      batch.ran = true;
      const ids = [];
      for (const entry of ordered(todo, found.within)) {
        // A page whose subpages' folder went ahead of it and did not get across: the page stays too.
        const folderOf = entry.with && batch.folder !== "without" ? batch.results.get(entry.with) : null;
        // 取消 stops what is not started, never a page whose folder is across already: the two are one step (4.6 of the plan: both
        // across or neither), so the page follows its folder (the review of S2b: a 取消 between them left one in each column).
        if (batch.cancelled && folderOf?.state !== "done") {
          batch.results.set(entry.key, { key: entry.key, state: "cancelled" });
          continue;
        }
        if (folderOf && folderOf.state !== "done") {
          batch.results.set(entry.key, { key: entry.key, state: "failed", reason: "folder", ...saying(said("「{0}」的子页面文件夹没能移过去，页面也没有移动", entry.name)) });
          batch.done++;
          continue;
        }
        const done = await moveOne(batch, entry);
        batch.done++;
        if (!done.ok) {
          const { ok: _, status: __, reason, message, ...extra } = done;
          // The page not across after its folder: the folder back where it was (nothing of the two moved), or said where it is.
          let left = null;
          if (folderOf?.state === "done") {
            const back = await moveBack(batch, folderOf);
            if (back.ok) {
              batch.results.set(entry.with, { key: entry.with, state: "failed", reason: "back", ...saying(said("「{0}」没能移过去，它的子页面文件夹已经移回原处", entry.name)) });
              batch.made = batch.made.filter((each) => each.to !== folderOf.to);
            } else left = said("「{0}」没能移过去，它的子页面文件夹已经在「{1}」里了，没能移回原处", entry.name, folderOf.to);
          }
          batch.results.set(entry.key, { key: entry.key, state: SKIPPED.has(reason) && !left ? "skipped" : "failed", reason: left ? "parted" : reason, ...saying(left ?? message), ...extra });
          continue;
        }
        batch.made.push({ from: done.from, to: done.dest });
        ids.push(...done.inside.map(({ docId }) => docId));
        batch.results.set(entry.key, {
          key: entry.key, state: "done", from: done.from, to: done.dest, ...(entry.kind === "doc" ? { doc: entry.fileId } : {}),
          ...(folderOf?.state === "done" ? { dir: { from: folderOf.from, to: folderOf.to } } : {}), ...(entry.along ? { along: entry.along } : {}),
          docs: done.inside.map(({ docId, from, to }) => ({ id: docId, from, to })), copied: done.copied, missed: done.missed, across: done.across, kept: done.kept ?? null,
        });
      }
      // The links, once all that go are across (stopped or failed half way: where each is now), the two folders held: what moved
      // its links to pages, with "update" the other documents' too (relinkMovedAcross).
      const moved = todo.map((entry) => batch.results.get(entry.key)).filter((result) => result?.state === "done");
      const byId = new Map(before.map((doc) => [doc.id, doc]));
      const written = await lifecycle.relinkMovedAcross(own, there, {
        moves: moved.map((result) => ({ from: result.from, to: result.to })),
        inside: moved.flatMap((result) => result.docs.map(({ id: docId, from, to }) => ({ docId, from, to, format: byId.get(docId)?.format ?? "markdown" }))),
        before, links, asked: question?.asked ?? [],
      }).catch((error) => {
        logger.warn?.(`[gallery] links of a batch across folders not written: ${error.message}`);
        return { partial: true, updated: 0, missed: moved.flatMap((result) => result.docs.map(({ to }) => nameOf(to))), propsLeft: [], wikis: 0, left: {}, unasked: [] };
      });
      const now = await open(batch.to).catch(() => null);
      const facts = now ? (await Promise.all(ids.map((docId) => now.factsOf(docId).catch(() => null)))).filter(Boolean) : [];
      const missed = [...new Set([...moved.flatMap((result) => result.missed ?? []), ...written.missed])];
      // Stopped or failed half way: the links of one that stayed to one that went lead nowhere now, and no one was asked about them.
      const unasked = written.unasked.length ? { count: written.unasked.reduce((sum, each) => sum + each.count, 0), names: written.unasked.slice(0, 5).map((each) => each.name), more: written.unasked.length > 5 } : null;
      return [200, { ok: true, batch: batch.id, results: resultsOf(batch), docs: facts, undo: false, ...unseenOf(written), updated: written.updated, missed, propsLeft: written.propsLeft, wikis: written.wikis, left: written.left, ...(unasked ? { unasked } : {}) }];
    } finally {
      batch.at = Date.now();
      batch.running = false;
    }
  }

  /** GET ?id= (above). */
  function status(id) {
    const batch = batchOf(id);
    if (!batch) return gone();
    return [200, { ok: true, batch: batch.id, op: "across", total: batch.total, done: batch.done, running: batch.running, cancelled: batch.cancelled }];
  }

  /** { step: "cancel" } (above). */
  function cancel({ batch: id = null } = {}) {
    const batch = batchOf(id);
    if (!batch) return gone();
    if (batch.running) batch.cancelled = true;
    return [200, { ok: true, batch: batch.id, running: batch.running }];
  }

  const steps = { plan, run, cancel };
  return {
    status,
    /** The route's POST (above): its body's `step` done, [status, answer]. */
    post: async ({ step = null, ...body } = {}) => (Object.hasOwn(steps, step) ? steps[step](body) : no(400, "step", "不认识的批量操作")),
  };
}
