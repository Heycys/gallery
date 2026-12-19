import "./workspace-env.mjs";
import assert from "node:assert/strict";

// The kernel of a window's document tabs (src/workbench/app/state/tabs.ts, docs/workbench.md "Document tabs"): the tabs and the
// active one, the three ways of opening (replace, new, activate), one tab a file by its file id (moved to another folder, opened by
// itself), a double click's tab of its own (part), the neighbour made active as a tab closes, cycling by place, a tab moved to another place (dragged along the strip: move), the place a tab holds (kept for as long as it is open,
// recall.ts's RECALL_FOR left to the pages no tab holds) and its restore voided by the reader's move, the request numbers
// (the last move wins), what a tab was left with (noteLeft), and what is saved of the tabs: read back by type, limits and cuts; a document's face (A5's source view:
// ?view=source or raw on its key, its own place, the same tab as its document view).

const { MOST_BYTES, MOST_SLUG, MOST_TABS, MOST_TITLE, MOST_VIEW, TABS_VERSION, createTabs, identityOf, keyEntry, keyFace, normalizeTabs, sameTarget, savedOf, tabKey, viewOf } = await import("../../src/workbench/app/state/tabs.ts");

const folderA = `fp-${"a".repeat(26)}`;
const folderB = `fp-${"b".repeat(26)}`;
const fileX = "x".repeat(26);
const fileY = "y".repeat(26);
const fileZ = "z".repeat(26);
const doc = (folder, file) => ({ kind: "document", slug: `~${folder}/${file}` });
const page = (slug) => ({ kind: "page", slug });
const extension = (key) => ({ kind: "extension", slug: key });
const view = (y, more = {}) => ({ x: 0, y, top: { path: [3], id: "b1", at: 12, inner: [] }, ...more });
const ids = (kernel) => kernel.store.get().tabs.map((tab) => tab.id);
const slugs = (kernel) => kernel.store.get().tabs.map((tab) => tab.target.slug);
const activeSlug = (kernel) => kernel.active()?.target.slug ?? null;

// ---------- keys and identity ----------
{
  assert.equal(tabKey(page("home")), "@home", "a custom page: @<slug>, as the report area keys it");
  assert.equal(tabKey(doc(folderA, fileX)), `~${folderA}/${fileX}`, "a document: its entry");
  assert.equal(identityOf(doc(folderA, fileX)), identityOf(doc(folderB, fileX)), "a document by its file id: the folder part changes with a move across");
  assert.equal(identityOf(doc(folderA, fileX)), identityOf({ kind: "document", slug: `~fp-${fileX}/${fileX}` }), "a file opened by itself is the same file");
  assert.notEqual(identityOf(doc(folderA, fileX)), identityOf(doc(folderA, fileY)), "another file: another tab");
  assert.notEqual(identityOf(page("home")), identityOf(extension("~home/home")), "kinds apart");
  assert.equal(identityOf({ kind: "document", slug: "~ws-abc123/old" }), "document:~ws-abc123/old", "an entry with no file id: by its key");
}

// ---------- opening: replace, new, activate ----------
{
  const tabs = createTabs();
  let heard = 0;
  tabs.store.subscribe(() => { heard += 1; });
  assert.equal(tabs.active(), null, "none at first");
  const first = tabs.open(doc(folderA, fileX));
  assert.deepEqual(slugs(tabs), [`~${folderA}/${fileX}`], "replace with none open: one tab");
  assert.equal(tabs.store.get().active, first.id);
  tabs.keepView(`~${folderA}/${fileX}`, view(400));
  tabs.nameTab(`~${folderA}/${fileX}`, "周报");
  const replaced = tabs.open(page("home"));
  assert.equal(replaced.id, first.id, "replace: the same tab");
  assert.deepEqual(slugs(tabs), ["home"], "its page another");
  assert.equal(replaced.view, null, "the place it held was the other page's");
  assert.equal(replaced.title, "", "and so was its title");
  const before = heard;
  const again = tabs.open(page("home"));
  assert.equal(again.id, first.id, "the page it shows asked again: that tab");
  assert.equal(heard, before, "nothing changed, nothing said (no redraw)");

  const second = tabs.open(doc(folderA, fileY), "new");
  assert.notEqual(second.id, first.id, "new: another tab");
  assert.equal(tabs.store.get().active, second.id, "made active");
  tabs.open(page("home"), "activate");
  const third = tabs.open(doc(folderA, fileZ), "new");
  assert.deepEqual(ids(tabs), [first.id, third.id, second.id], "a new tab right of the active one");
  assert.equal(tabs.open(extension("~ext/none"), "activate"), null, "activate a page no tab shows: nothing");
  assert.equal(tabs.store.get().active, third.id, "and the active one stays");
  assert.equal(tabs.open(doc(folderA, fileY), "activate").id, second.id, "activate the tab that shows it");
}

// ---------- one tab a file ----------
{
  const tabs = createTabs();
  const one = tabs.open(doc(folderA, fileX));
  tabs.open(page("home"), "new");
  const moved = tabs.open(doc(folderB, fileX), "new");
  assert.equal(moved.id, one.id, "the file moved to another folder, opened in a new tab: its tab, not a second");
  assert.equal(tabs.store.get().tabs.length, 2, "still two tabs");
  assert.equal(activeSlug(tabs), `~${folderB}/${fileX}`, "its key the one of now");
  tabs.open(page("home"));
  assert.equal(tabs.open({ kind: "document", slug: `~fp-${fileX}/${fileX}` }).id, one.id, "the file opened by itself: its tab (replace finds it open elsewhere)");
  assert.equal(tabs.store.get().tabs.length, 2, "and replace took nothing from the tab it was in");
  assert.deepEqual(slugs(tabs), [`~fp-${fileX}/${fileX}`, "home"], "the home page stays in its tab");
  tabs.open(extension("~ext/a"), "new");
  assert.equal(tabs.open(extension("~ext/a"), "new").target.slug, "~ext/a", "an extension's entry: by its key");
  assert.equal(tabs.store.get().tabs.length, 3);
}

// ---------- a double click's tab of its own (part; the user's 2026-12-17, item 56) ----------
{
  const tabs = createTabs();
  const first = tabs.open(page("home"));
  const other = tabs.open(page("other"), "new");
  tabs.open(page("home"), "activate");
  tabs.open(doc(folderA, fileX)); // the double click's first click: the file in the tab clicked in
  tabs.nameTab(`~${folderA}/${fileX}`, "周报");
  const made = tabs.part(first.id, { target: page("home"), title: "首页", view: view(300) });
  assert.ok(made && made.id !== first.id, "part: a tab of its own");
  assert.deepEqual(ids(tabs), [first.id, made.id, other.id], "right of the one clicked in");
  assert.deepEqual(slugs(tabs), ["home", `~${folderA}/${fileX}`, "other"], "the one clicked in back on its page, the new one the file");
  assert.equal(tabs.store.get().active, made.id, "the new one active");
  assert.equal(made.title, "周报", "the file's title along");
  const kept = tabs.store.get().tabs[0];
  assert.equal(kept.title, "首页", "the tab clicked in: its title back");
  assert.equal(kept.view?.y, 300, "and where the reader left its page");
  assert.equal(tabs.part(other.id, { target: page("x") }), null, "a tab not active: nothing");
  assert.equal(tabs.part(made.id, { target: page("other") }), null, "a page open in a tab already: nothing");
  assert.equal(tabs.part(made.id, { target: doc(folderB, fileX) }), null, "the file itself, by another key: nothing");
  assert.equal(tabs.part("none", { target: page("x") }), null, "a tab not there: nothing");
  assert.deepEqual(ids(tabs), [first.id, made.id, other.id], "nothing changed by those");
  assert.equal(tabs.store.get().active, made.id);
  tabs.open(page("home"), "activate");
  assert.equal(tabs.takeView("@home")?.y, 300, "back to the tab clicked in: the place it was given");
}

// ---------- closing and cycling ----------
{
  const tabs = createTabs();
  const a = tabs.open(page("a"));
  const b = tabs.open(page("b"), "new");
  const c = tabs.open(page("c"), "new");
  const d = tabs.open(page("d"), "new");
  assert.equal(tabs.cycle(1).id, a.id, "from the last, on: the first");
  assert.equal(tabs.cycle(-1).id, c.id, "back: the one before");
  tabs.open(page("a"), "activate");
  assert.equal(tabs.cycle(-1).id, d.id, "from the first, back: the last");
  assert.equal(tabs.cycle(2).id, c.id, "two on");
  assert.equal(tabs.neighbor(b.id).id, c.id, "closing one: the one right of it");
  assert.equal(tabs.neighbor(d.id).id, c.id, "the last: the one left of it");
  assert.equal(tabs.neighbor("none"), null);
  tabs.open(page("b"), "activate");
  assert.equal(tabs.close(b.id).id, c.id, "the active one closed: the one right of it active");
  assert.deepEqual(ids(tabs), [a.id, c.id, d.id]);
  assert.equal(tabs.close(a.id).id, c.id, "one not active closed: the active one stays");
  tabs.open(page("d"), "activate");
  assert.equal(tabs.close(d.id).id, c.id, "the last one, active, closed: the one left of it");
  assert.equal(tabs.close("none").id, c.id, "an id no tab has: nothing");
  assert.equal(tabs.cycle(1), null, "one tab: nothing to cycle to");
  assert.equal(tabs.close(c.id), null, "the only one closed: none (the window decides whether it may)");
  assert.equal(tabs.store.get().active, null);
  assert.equal(tabs.open(page("e")).target.slug, "e", "and the next open makes one again");
}

// ---------- moving (a tab dragged along the strip: move puts one before another, the active one stays) ----------
{
  const tabs = createTabs();
  const a = tabs.open(page("a"));
  const b = tabs.open(page("b"), "new");
  const c = tabs.open(page("c"), "new");
  const d = tabs.open(page("d"), "new");
  tabs.open(page("b"), "activate");
  tabs.keepView("@c", view(40));
  let told = 0;
  const stop = tabs.store.subscribe(() => { told += 1; });
  assert.equal(tabs.move(a.id, d.id), true, "the first before the last");
  assert.deepEqual(ids(tabs), [b.id, c.id, a.id, d.id]);
  assert.equal(tabs.store.get().active, b.id, "the active one stays");
  assert.equal(told, 1, "told once");
  assert.equal(tabs.move(b.id, null), true, "null: to the end");
  assert.deepEqual(ids(tabs), [c.id, a.id, d.id, b.id]);
  assert.equal(tabs.move(d.id, c.id), true, "to the front");
  assert.deepEqual(ids(tabs), [d.id, c.id, a.id, b.id]);
  assert.equal(tabs.store.get().tabs[1].view?.y, 40, "what a tab holds goes with it");
  assert.equal(tabs.cycle(1).id, d.id, "cycling goes by the new order: after the last (the active b) the first");
  const before = tabs.store.get();
  told = 0;
  assert.equal(tabs.move(c.id, a.id), false, "before the one already after it: no move");
  assert.equal(tabs.move(b.id, null), false, "the last to the end: no move");
  assert.equal(tabs.move(a.id, a.id), false, "before itself: no move");
  assert.equal(tabs.move("none", a.id), false, "an id no tab has (closed while dragged): nothing");
  assert.equal(tabs.move(a.id, "none"), false, "before one no longer there: nothing");
  assert.equal(tabs.store.get(), before, "the state as it was");
  assert.equal(told, 0, "nobody told");
  stop();
  const saved = tabs.serialize();
  assert.deepEqual(saved.tabs.map((tab) => tab.slug), ["d", "c", "a", "b"], "what is kept (TB8) goes by the new order");
  assert.equal(saved.active, 3, "and the active one by its place in it");
}

// ---------- the place a tab holds ----------
{
  const tabs = createTabs();
  const one = tabs.open(doc(folderA, fileX));
  const keyX = `~${folderA}/${fileX}`;
  tabs.keepView(keyX, view(50));
  tabs.open(page("home"), "new");
  // The reader leaves X for the new tab: the tab of X keeps where they were.
  tabs.keepView(keyX, view(1200));
  assert.equal(tabs.store.get().tabs[0].view.y, 1200, "the tab still showing it keeps the place, a copy");
  tabs.keepView("@nowhere", view(5));
  tabs.keepView(keyX, { x: 0 });
  assert.equal(tabs.store.get().tabs[0].view.y, 1200, "no tab shows that page, or no place readable: nothing kept");
  assert.equal(tabs.open(doc(folderA, fileX), "activate").id, one.id);
  assert.equal(tabs.takeView(keyX).y, 1200, "back to that tab: its place");
  assert.equal(tabs.takeView(keyX), null, "taken once");
  // Moved to another folder meanwhile: its tab by its file id, the place too.
  tabs.open(page("home"), "activate");
  tabs.keepView(keyX, view(1300));
  tabs.open(doc(folderB, fileX), "activate");
  assert.equal(tabs.takeView(`~${folderB}/${fileX}`).y, 1300, "the key of now: the same file's place");
  // The reader moved before the page came: the place is theirs, not the tab's.
  tabs.open(page("home"), "activate");
  tabs.keepView(`~${folderB}/${fileX}`, view(1400));
  tabs.open(doc(folderB, fileX), "activate");
  tabs.readerMoved();
  assert.equal(tabs.takeView(`~${folderB}/${fileX}`), null, "a move of the reader's voids the restore");
  // Asked for another page than the tab's: none.
  tabs.open(page("home"), "activate");
  tabs.open(doc(folderB, fileX), "activate");
  assert.equal(tabs.takeView("@home"), null, "another page's key: none");
  assert.equal(tabs.takeView(`~${folderB}/${fileX}`), null, "and the restore is gone with that ask");
  // The tab the reader is in already: nothing to restore.
  assert.equal(tabs.open(doc(folderB, fileX)).id, one.id);
  assert.equal(tabs.takeView(`~${folderB}/${fileX}`), null, "the page shown asked again: none");
  // A tab whose page the reader changed in it holds no place of the page before.
  tabs.open(page("other"));
  assert.equal(tabs.active().view, null, "replaced: no place");
  tabs.keepView(`~${folderB}/${fileX}`, view(9));
  assert.ok(tabs.store.get().tabs.every((tab) => tab.view === null || tab.target.slug === "home"), "and the page left in it is kept by none of them");
  // Closing the active tab: the one made active comes back where it was.
  const tabs2 = createTabs();
  tabs2.open(page("a"));
  const b = tabs2.open(page("b"), "new");
  tabs2.keepView("@b", view(70));
  tabs2.open(page("a"), "activate");
  tabs2.close(tabs2.store.get().active);
  assert.equal(tabs2.store.get().active, b.id);
  assert.equal(tabs2.takeView("@b").y, 70, "the neighbour made active by a close: its place");
}

// ---------- with recall.ts: a tab's place does not go stale, a page no tab holds does ----------
{
  const { RECALL_FOR, arrive, holdViews, leftPage, recall } = await import("../../src/workbench/app/state/recall.ts");
  const tabs = createTabs();
  holdViews({ keep: (key, kept) => tabs.keepView(key, kept), take: (key) => tabs.takeView(key) });
  const clock = Date.now;
  let now = 5_000_000;
  Date.now = () => now;
  try {
    const keyA = `~${folderA}/${fileX}`;
    const keyB = `~${folderA}/${fileY}`;
    tabs.open(doc(folderA, fileX));
    tabs.open(doc(folderA, fileY), "new");
    leftPage(keyA, view(800));
    now += RECALL_FOR * 10;
    tabs.open(doc(folderA, fileX), "activate");
    arrive(keyA, false);
    assert.equal(recall(keyA)?.y, 800, "back to the tab of A long after: where the reader left it (a tab's place does not go stale)");
    // In the same tab to B (the tab of B closed first), the reader left A: no tab holds A now.
    tabs.close(tabs.store.get().tabs[1].id);
    tabs.open(doc(folderA, fileY));
    leftPage(keyA, view(900));
    now += RECALL_FOR + 1;
    tabs.open(doc(folderA, fileX));
    arrive(keyA, false);
    assert.equal(recall(keyA), null, "back to A in the same tab past RECALL_FOR: from its top, as before tabs");
    leftPage(keyA, view(950));
    tabs.open(doc(folderA, fileY));
    now += 1000;
    tabs.open(doc(folderA, fileX));
    arrive(keyA, false);
    assert.equal(recall(keyA)?.y, 950, "within RECALL_FOR: back there, as before");
    // fresh wins over a tab's place, and takes it.
    tabs.open(doc(folderA, fileY), "new");
    leftPage(keyA, view(990));
    tabs.open(doc(folderA, fileX), "activate");
    arrive(keyA, true);
    assert.equal(recall(keyA), null, "an open that goes to a place of its own: from its top (or there)");
    // A page shown with no open asked for it (the report area made again): not the tab's.
    tabs.open(doc(folderA, fileY), "activate");
    leftPage(keyA, view(991));
    tabs.open(doc(folderA, fileX), "activate");
    assert.equal(recall(keyB), null);
    assert.equal(recall(keyA)?.y, 991, "(the memory of the page left, within RECALL_FOR)");
    now += RECALL_FOR * 2;
    tabs.open(doc(folderA, fileY), "activate");
    tabs.open(doc(folderA, fileX), "activate");
    assert.equal(recall(keyA), null, "no arrival announced: the tab is not asked");
  } finally {
    Date.now = clock;
    holdViews(null);
  }
}

// ---------- request numbers ----------
{
  const tabs = createTabs();
  const one = tabs.begin();
  assert.equal(tabs.latest(one), true, "the latest");
  const two = tabs.begin();
  assert.equal(tabs.latest(one), false, "a later one overtakes it");
  assert.equal(tabs.latest(two), true);
  assert.ok(two > one);
}

// ---------- what is saved, read back ----------
{
  for (const bad of [null, undefined, 3, "x", [], { v: 2, tabs: [] }, { v: TABS_VERSION }, { v: TABS_VERSION, tabs: {} }, { v: TABS_VERSION, tabs: [] }]) {
    assert.equal(normalizeTabs(bad), null, `nothing readable: ${JSON.stringify(bad)}`);
  }
  const badSlugs = [
    { kind: "nope", slug: "a" }, { kind: "page", slug: 5 }, { kind: "page", slug: "" }, { kind: "page", slug: "Has Space" },
    { kind: "page", slug: "a/b" }, { kind: "document", slug: "plain" }, { kind: "document", slug: `~${folderA}/x\u0001y` },
    { kind: "extension", slug: "~ext/a/b" }, { kind: "document", slug: `~${folderA}/${"q".repeat(MOST_SLUG)}` }, null, "x",
  ];
  assert.equal(normalizeTabs({ v: TABS_VERSION, tabs: badSlugs }), null, "none of a kind known with a key of its shape: null");
  const longTitle = "长".repeat(MOST_TITLE + 30);
  const emoji = "😀".repeat(MOST_TITLE + 5);
  const read = normalizeTabs({
    v: TABS_VERSION,
    active: 4,
    tabs: [
      { kind: "document", slug: `~${folderA}/${fileX}`, title: longTitle, view: view(10) },
      { kind: "page", slug: "home", title: "首\u0000页\n", view: { x: 0, y: Infinity } },
      { kind: "bogus", slug: "x" },
      { kind: "extension", slug: "~ext/a", title: emoji, view: view(3, { pad: "p".repeat(MOST_VIEW) }) },
      { kind: "document", slug: `~${folderB}/${fileX}`, title: "dup", view: view(99) },
      { kind: "page", slug: "list", view: [1, 2], extra: "dropped" },
    ],
  });
  assert.equal(read.tabs.length, 4, "the bogus one and the duplicate dropped");
  assert.equal(read.active, 0, "active the duplicate: the tab of that file kept first");
  assert.equal(read.tabs[0].view.y, 10);
  assert.equal(Array.from(read.tabs[0].title).length, MOST_TITLE, "a long title cut to MOST_TITLE");
  assert.ok(read.tabs[0].title.endsWith("…"));
  assert.equal(read.tabs[1].title, "首 页", "control characters out");
  assert.equal(read.tabs[1].view, null, "no finite y: no place");
  assert.ok(!read.tabs[2].title.includes("\ud83d…") && Array.from(read.tabs[2].title).length === MOST_TITLE, "cut by characters, not halves of one");
  assert.equal(read.tabs[2].view, null, "a place over MOST_VIEW bytes: none");
  assert.equal(read.tabs[3].view, null, "an array: no place");
  assert.deepEqual(Object.keys(read.tabs[3]).sort(), ["target", "title", "view"], "nothing else kept");
  assert.equal(normalizeTabs({ v: TABS_VERSION, active: 9, tabs: [{ kind: "page", slug: "a" }] }).active, 0, "active out of range: the first");
  assert.equal(normalizeTabs({ v: TABS_VERSION, active: 0.5, tabs: [{ kind: "page", slug: "a" }] }).active, 0);
  assert.equal(viewOf({ x: 1, y: 2, toJSON() { throw new Error("no"); } }), null, "unreadable as JSON: none");
  // A file looked at by itself (a preview grant, ~pv-<id>/<its name>) is saved and read back like a folder's file (before this the tab
  // was dropped as the tabs were saved, and a restart brought back only the one the address named). Only the shape it has: pv- and
  // 26 base32 characters, then one name.
  const grant = `pv-${"q".repeat(26)}`;
  const picture = { kind: "file", slug: `~${grant}/screenshot of the meeting.png` };
  const kept = normalizeTabs({ v: TABS_VERSION, active: 1, tabs: [page("home"), picture, { kind: "file", slug: `~${folderA}/notes/a.bin` }] });
  assert.deepEqual(kept?.tabs.map((tab) => tab.target.slug), ["home", picture.slug, `~${folderA}/notes/a.bin`], "a preview grant's tab is kept, with the file of a folder");
  assert.equal(kept?.active, 1, "…and may be the active one");
  assert.deepEqual(kept && savedOf(kept).tabs[1], { kind: "file", slug: picture.slug }, "…and is written as it was");
  assert.deepEqual(normalizeTabs(JSON.parse(JSON.stringify(savedOf(kept)))), kept, "…and reads back the same");
  const grantTabs = createTabs();
  grantTabs.open(page("home"));
  grantTabs.open(picture, "new");
  assert.equal(grantTabs.serialize()?.tabs[1]?.slug, picture.slug, "a window's tabs serialize it");
  const restored = createTabs();
  restored.restore(grantTabs.serialize());
  assert.deepEqual(slugs(restored), ["home", picture.slug], "…and restore opens both again");
  for (const wrong of [
    `~pv-${"q".repeat(25)}/a.png`, `~pv-${"q".repeat(27)}/a.png`, `~pv-${"Q".repeat(26)}/a.png`, `~pv-${"1".repeat(26)}/a.png`, `~pv-${"q".repeat(26)}/`, `~pv-${"q".repeat(26)}`,
    `~pv-${"q".repeat(26)}/a/b.png`, `~pv-${"q".repeat(26)}/a\u0001.png`, `~xv-${"q".repeat(26)}/a.png`, `~pv-${"q".repeat(26)}x/a.png`, `pv-${"q".repeat(26)}/a.png`, "~ws-0a1b2c/a.png",
  ]) assert.equal(normalizeTabs({ v: TABS_VERSION, tabs: [{ kind: "file", slug: wrong }] }), null, `not a grant's key: ${JSON.stringify(wrong)}`);
  assert.equal(identityOf(picture), `file:${picture.slug}`, "one grant, one tab, by its key (a grant has no file id)");
  // Too many: the active one and those around it.
  const many = Array.from({ length: MOST_TABS + 30 }, (_, index) => ({ kind: "page", slug: `p${index}` }));
  const cut = normalizeTabs({ v: TABS_VERSION, active: 70, tabs: many });
  assert.equal(cut.tabs.length, MOST_TABS);
  assert.equal(cut.tabs[cut.active].target.slug, "p70", "the active one kept");
  assert.equal(cut.tabs[0].target.slug, "p30", "the ones around it");
  const early = normalizeTabs({ v: TABS_VERSION, active: 2, tabs: many });
  assert.equal(early.tabs[0].target.slug, "p0");
  assert.equal(early.tabs[early.active].target.slug, "p2");
}

// ---------- saved and restored ----------
{
  const tabs = createTabs();
  assert.equal(tabs.serialize(), null, "no tabs: nothing to save");
  tabs.open(doc(folderA, fileX));
  tabs.nameTab(`~${folderA}/${fileX}`, "周报");
  tabs.open(page("home"), "new");
  tabs.keepView(`~${folderA}/${fileX}`, view(321));
  tabs.open(extension("~ext/a"), "new");
  tabs.open(page("home"), "activate");
  const saved = tabs.serialize();
  assert.deepEqual(saved, {
    v: TABS_VERSION,
    active: 1,
    tabs: [
      { kind: "document", slug: `~${folderA}/${fileX}`, title: "周报", view: view(321) },
      { kind: "page", slug: "home" },
      { kind: "extension", slug: "~ext/a" },
    ],
  }, "the tabs in order, the active one's place in them, titles and places where known");
  const other = createTabs();
  other.open(page("zz"));
  const before = other.store.get();
  assert.equal(other.restore({ v: 9 }), null, "unreadable: nothing restored");
  assert.equal(other.store.get(), before, "and nothing changed");
  const restored = other.restore(JSON.parse(JSON.stringify(saved)));
  assert.equal(restored.target.slug, "home", "the active one active again");
  assert.deepEqual(slugs(other), [`~${folderA}/${fileX}`, "home", "~ext/a"]);
  assert.equal(new Set(ids(other)).size, 3, "ids of this window's own");
  assert.ok(!ids(other).includes(before.tabs[0].id), "fresh ones");
  assert.equal(other.store.get().tabs[0].view.y, 321, "a background tab's place kept");
  assert.deepEqual(other.serialize(), saved, "saved again: the same");
  assert.equal(other.takeView("@home"), null, "the active one restored: no place of the tabs' (its page goes by its own rules)");
  other.open(doc(folderA, fileX), "activate");
  assert.equal(other.takeView(`~${folderA}/${fileX}`).y, 321, "and back there when it is made active");
}
{
  // split (SV4): the other pane loads its own tab's page (takeView's tab), the active tab's restore left as it is
  const tabs = createTabs();
  tabs.restore({ v: TABS_VERSION, active: 0, tabs: [{ kind: "page", slug: "home" }, { kind: "document", slug: `~${folderA}/${fileX}`, view: { x: 0, y: 450 } }] });
  const [home, held] = tabs.store.get().tabs;
  assert.equal(tabs.takeView(`~${folderA}/${fileX}`, { tab: held.id }).y, 450, "the other pane's: its tab's place, the tab not active");
  assert.equal(tabs.takeView(`~${folderA}/${fileX}`, { tab: held.id }).y, 450, "…and again (it is not taken)");
  assert.equal(tabs.takeView(`~${folderA}/${fileX}?view=source`, { tab: held.id }), null, "another view of it than the tab's: none");
  assert.equal(tabs.takeView("@home", { tab: home.id }), null, "a tab with no place: none");
  assert.equal(tabs.takeView("@home", { tab: "gone" }), null, "no such tab: none");
}

// ---------- what a tab was left with (noteLeft: the receipt of leaving its page, the strip's dot) ----------
{
  const tabs = createTabs();
  const x = doc(folderA, fileX);
  const y = doc(folderA, fileY);
  tabs.open(x, "replace");
  tabs.open(y, "new");
  const left = () => tabs.store.get().tabs.map((tab) => tab.left ?? null);
  tabs.noteLeft(y.slug, "stored");
  assert.deepEqual(left(), [null, null], "the active one: nothing kept (its page says for itself)");
  tabs.noteLeft(x.slug, "stored");
  assert.deepEqual(left(), ["stored", null], "a tab left with words in the browser alone: kept on it");
  tabs.noteLeft(`~${folderB}/${fileX}`, "held");
  assert.deepEqual(left(), ["held", null], "named by another key of the same file (moved across): the same tab");
  let heard = 0;
  const stop = tabs.store.subscribe(() => { heard += 1; });
  tabs.noteLeft(x.slug, "held");
  assert.equal(heard, 0, "the same again: nothing said");
  tabs.noteLeft(x.slug, "written");
  assert.deepEqual(left(), [null, null], "all written: forgotten");
  tabs.noteLeft(x.slug, "unstored");
  tabs.noteLeft(x.slug, "nothing");
  assert.deepEqual(left(), [null, null], "nothing waiting: forgotten too");
  stop();
  tabs.noteLeft(x.slug, "unstored");
  tabs.noteLeft("~fp-nothere/none", "unstored");
  assert.deepEqual(left(), ["unstored", null], "a key no tab holds: nothing");
  const same = tabs.store.get().tabs[0];
  tabs.open(x, "activate");
  assert.equal(tabs.active().id, same.id, "back to it: the same tab");
  assert.equal(tabs.active().left, undefined, "made active again: what it was left with forgotten");
  tabs.open(y, "activate");
  tabs.noteLeft(x.slug, "stored");
  tabs.open(doc(folderA, fileZ), "activate");
  assert.equal(tabs.store.get().tabs[0].left, "stored", "another tab replaced: the one left behind keeps its own");
  tabs.open(y, "activate");
  tabs.noteLeft(x.slug, "held");
  const replacedAt = tabs.store.get().tabs.findIndex((tab) => tab.target.slug === y.slug);
  tabs.open(page("home"), "replace");
  assert.equal(tabs.store.get().tabs[replacedAt].left, undefined, "a page opened in the active tab in place of another: nothing of the one before");
  assert.ok(!JSON.stringify(tabs.serialize()).includes("held") && !JSON.stringify(tabs.serialize()).includes("left"), "not saved with the tabs (a window opened again knows nothing of it)");
}

// ---------- what is saved stays within MOST_BYTES ----------
{
  const big = (index) => ({ x: 0, y: index, pad: "v".repeat(20_000) });
  const normal = { active: 10, tabs: Array.from({ length: 40 }, (_, index) => ({ target: { kind: "page", slug: `p${index}` }, title: "", view: big(index) })) };
  const fit = savedOf(normal);
  const size = new TextEncoder().encode(JSON.stringify(fit)).length;
  assert.ok(size <= MOST_BYTES, `within MOST_BYTES (${size})`);
  assert.equal(fit.tabs.length, 40, "places dropped first, every tab kept");
  assert.ok(fit.tabs[10].view, "the active one's place kept");
  assert.ok(!fit.tabs[39].view && !fit.tabs[0].view, "the farthest ones' dropped");
  const titled = { active: 20, tabs: Array.from({ length: 40 }, (_, index) => ({ target: { kind: "page", slug: `p${index}` }, title: "t".repeat(20_000), view: null })) };
  const fewer = savedOf(titled);
  assert.ok(new TextEncoder().encode(JSON.stringify(fewer)).length <= MOST_BYTES, "still too big without places: the farthest tabs dropped");
  assert.ok(fewer.tabs.length < 40 && fewer.tabs.length > 1);
  assert.equal(fewer.tabs[fewer.active].slug, "p20", "the active one kept");
  assert.ok(fewer.active < 20, "its index moved with the ones dropped before it");
}

// ---------- a document's face (A5, the source view) ----------
{
  const plain = doc(folderA, fileX);
  const source = { ...plain, face: "source" };
  assert.equal(tabKey(source), `~${folderA}/${fileX}?view=source`, "its key: the entry with ?view=<face>");
  assert.equal(tabKey({ ...plain, face: "raw" }), `~${folderA}/${fileX}?view=raw`);
  assert.equal(tabKey({ kind: "page", slug: "home", face: "source" }), "@home", "a face only a document's");
  assert.equal(keyEntry(tabKey(source)), tabKey(plain), "the entry of a faced key: the document's");
  assert.equal(keyFace(tabKey(source)), "source");
  assert.equal(keyFace(tabKey(plain)), null, "the document view: none");
  assert.equal(keyEntry("@home"), "@home");
  assert.equal(keyFace("~ext/a?view=other"), null, "only the two faces");
  assert.equal(identityOf(source), identityOf(plain), "the same file: the same tab whichever its face");
  assert.ok(!sameTarget(source, plain) && sameTarget(source, { ...plain, face: "source" }) && sameTarget(plain, { ...plain, face: undefined }), "the same target: its face too");

  const tabs = createTabs();
  tabs.open(plain);
  const first = tabs.active();
  tabs.open(source, "activate");
  assert.equal(tabs.store.get().tabs.length, 1, "its source opened: still one tab");
  assert.equal(tabs.active().id, first.id, "the same tab");
  assert.equal(tabs.active().target.face, "source", "showing its source");
  tabs.open({ ...source, extra: 1 }, "activate");
  assert.deepEqual(Object.keys(tabs.active().target).sort(), ["face", "kind", "slug"], "nothing but its kind, key and face kept");
  tabs.open(page("home"), "new");
  const saved = tabs.serialize();
  assert.deepEqual(saved.tabs[0], { kind: "document", slug: `~${folderA}/${fileX}`, face: "source" }, "saved with its face");
  const back = normalizeTabs(JSON.parse(JSON.stringify(saved)));
  assert.equal(back.tabs[0].target.face, "source", "read back with it");
  assert.equal(normalizeTabs({ v: TABS_VERSION, active: 0, tabs: [{ kind: "document", slug: `~${folderA}/${fileX}`, face: "edit" }] }).tabs[0].target.face, undefined, "a face it does not know: the document view");
  assert.equal(normalizeTabs({ v: TABS_VERSION, active: 0, tabs: [{ kind: "page", slug: "home", face: "source" }] }).tabs[0].target.face, undefined, "a page's face: none");
  tabs.open(plain, "activate");
  assert.equal(tabs.store.get().tabs.length, 2, "back to its document view: the same tab");
  assert.equal(tabs.active().target.face, undefined, "its face gone");
  assert.ok(!("face" in tabs.serialize().tabs[0]), "nor saved");
}

// ---------- a tab follows its file (TB7: tabOf, follow) ----------
{
  const tabs = createTabs();
  tabs.open(doc(folderA, fileX));
  tabs.open(doc(folderA, fileY), "new");
  tabs.open(page("home"), "new");
  tabs.keepView(`~${folderA}/${fileX}`, view(300));
  tabs.nameTab(`~${folderA}/${fileX}`, "周报.md");
  tabs.noteLeft(`~${folderA}/${fileX}`, "stored");
  assert.equal(tabs.tabOf(doc(folderB, fileX))?.target.slug, `~${folderA}/${fileX}`, "tabOf: the tab holding the file, whatever folder it is asked by");
  assert.equal(tabs.tabOf(page("home"))?.target.slug, "home", "a page by its key");
  assert.equal(tabs.tabOf(doc(folderA, fileZ)), null, "none holds it");
  const before = tabs.store.get();
  const ids0 = ids(tabs);
  // Moved into folder B by another program: the tab's key the new entry, its place, title, what it was left with and its place in the strip kept.
  const moved = tabs.follow(`~${folderA}/${fileX}`, `~${folderB}/${fileX}`);
  assert.equal(moved?.target.slug, `~${folderB}/${fileX}`);
  assert.deepEqual(ids(tabs), ids0, "the same tabs in the same order");
  assert.deepEqual(slugs(tabs), [`~${folderB}/${fileX}`, `~${folderA}/${fileY}`, "home"], "its key the new entry");
  const held = tabs.store.get().tabs[0];
  assert.deepEqual([held.view?.y, held.title, held.left], [300, "周报.md", "stored"], "its place, title and what it was left with kept");
  assert.equal(activeSlug(tabs), "home", "the active tab not changed");
  // Its face kept.
  tabs.open({ ...doc(folderA, fileY), face: "source" }, "activate");
  tabs.follow(`~${folderA}/${fileY}`, `~${folderB}/${fileY}`);
  assert.deepEqual(tabs.active().target, { kind: "document", slug: `~${folderB}/${fileY}`, face: "source" }, "the active one followed, its source view kept");
  // Nothing to follow: no tab holds the entry, or it is the same; the store not told.
  let told = 0;
  const stop = tabs.store.subscribe(() => { told += 1; });
  assert.equal(tabs.follow(`~${folderA}/${fileZ}`, `~${folderB}/${fileZ}`), null);
  assert.equal(tabs.follow(`~${folderB}/${fileX}`, `~${folderB}/${fileX}`), null);
  assert.equal(told, 0, "nothing changed, nobody told");
  stop();
  assert.notEqual(tabs.store.get(), before);
  // Merged into the file another tab holds (its record merged into another): this tab taken away, the other one active in its stead.
  tabs.open(doc(folderB, fileX), "activate");
  const other = tabs.store.get().tabs[1].id;
  const into = tabs.follow(`~${folderB}/${fileX}`, `~${folderB}/${fileY}`);
  assert.equal(into?.id, other, "the tab already holding it");
  assert.deepEqual(slugs(tabs), [`~${folderB}/${fileY}`, "home"], "one tab a file still");
  assert.equal(tabs.active()?.id, other, "the merged one was active: the other one is");
}

console.log("tabs: ok");
