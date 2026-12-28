import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// The tabs a window closed last (src/workbench/app/state/closedTabs.ts, docs/workbench.md "Closed tabs opened again") and the tab put
// back at its place (state/tabs.ts insert), bundled with esbuild as the workbench bundles them: newest first, one step each time; a file closed twice kept once, as it was last; the ones
// open again meanwhile passed over; MOST_CLOSED of them; the store told only when the list is another. Put back: at the place it had,
// its title and its reader's place with it, the active tab not changed; past the end the last; a file open already: that tab, nothing
// changed.

const bundled = await build({
  stdin: {
    contents: 'export * from "./src/workbench/app/state/closedTabs.ts";\nexport { createTabs } from "./src/workbench/app/state/tabs.ts";',
    resolveDir: fileURLToPath(new URL("../../", import.meta.url)),
    loader: "ts",
    sourcefile: "closed-tabs-entry.ts",
  },
  bundle: true, platform: "browser", format: "esm", write: false, logLevel: "silent",
});
const { MOST_CLOSED, createClosedTabs, createTabs } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

const folderA = `fp-${"a".repeat(26)}`;
const folderB = `fp-${"b".repeat(26)}`;
const [fileX, fileY, fileZ] = ["x", "y", "z"].map((letter) => letter.repeat(26));
const doc = (file, folder = folderA) => ({ kind: "document", slug: `~${folder}/${file}` });
const view = (y) => ({ x: 0, y, top: { path: [3], id: "b1", at: 12, inner: [] } });
const closed = (target, more = {}) => ({ target, title: "", view: null, at: 0, side: null, steps: null, ...more });
const none = () => false;

// ---------- newest first, one step each time ----------
{
  const list = createClosedTabs();
  let told = 0;
  list.store.subscribe(() => { told += 1; });
  assert.equal(list.any(none), false, "nothing closed yet");
  assert.equal(list.take(none), null);
  assert.equal(told, 0, "nothing changed, nobody told");
  list.put(closed(doc(fileX), { title: "甲", at: 1, side: "right" }));
  list.put(closed(doc(fileY), { title: "乙" }));
  assert.equal(told, 2);
  assert.equal(list.any(none), true);
  const newest = list.take(none);
  assert.equal(newest.title, "乙", "the one closed last");
  assert.deepEqual(list.take(none), closed(doc(fileX), { title: "甲", at: 1, side: "right" }), "then the one before it, as it was closed");
  assert.equal(list.take(none), null, "then none");
}

// ---------- one file once; the ones open again passed over ----------
{
  const list = createClosedTabs();
  list.put(closed(doc(fileX), { title: "as first closed" }));
  list.put(closed(doc(fileY)));
  list.put(closed(doc(fileX, folderB), { title: "as last closed" }));
  assert.equal(list.store.get().length, 2, "by its file: moved to another folder between, still the one file");
  assert.equal(list.take(none).title, "as last closed");
  assert.equal(list.take(none).target.slug, doc(fileY).slug);

  list.put(closed(doc(fileX)));
  list.put(closed(doc(fileY)));
  list.put(closed(doc(fileZ)));
  const open = (target) => target.slug !== doc(fileX).slug;
  assert.equal(list.any(open), true, "the oldest is not open");
  assert.equal(list.take(open).target.slug, doc(fileX).slug, "the newer ones are open again: passed over");
  assert.equal(list.store.get().length, 0, "and not offered later");
  list.put(closed(doc(fileY)));
  assert.equal(list.any(open), false, "only one that is open: nothing to reopen");
  assert.equal(list.take(open), null);
}

// ---------- so many and no more ----------
{
  const list = createClosedTabs();
  for (let i = 0; i < MOST_CLOSED + 3; i += 1) list.put(closed({ kind: "page", slug: `p${i}` }));
  assert.equal(list.store.get().length, MOST_CLOSED);
  assert.equal(list.store.get()[0].target.slug, "p3", "the oldest go first");
}

// ---------- put back at its place ----------
{
  const tabs = createTabs();
  tabs.open(doc(fileX));
  tabs.open(doc(fileY), "new");
  const { active } = tabs.store.get();
  const slugs = () => tabs.store.get().tabs.map((tab) => tab.target.slug);
  const back = tabs.insert(doc(fileZ), { title: "丙", view: view(400), at: 1 });
  assert.deepEqual(slugs(), [doc(fileX).slug, doc(fileZ).slug, doc(fileY).slug], "between the two, where it was");
  assert.equal(back.title, "丙");
  assert.equal(back.view.y, 400, "the place its reader was at");
  assert.equal(tabs.store.get().active, active, "not made active: switching to it is the ordinary switch");
  const before = tabs.store.get();
  assert.equal(tabs.insert(doc(fileZ, folderB), { title: "", view: null, at: 0 }).id, back.id, "its file open already: that tab");
  assert.equal(tabs.store.get(), before, "nothing changed");
  tabs.insert({ kind: "page", slug: "home" }, { title: "", view: { x: "no" }, at: 99 });
  assert.equal(slugs().at(-1), "home", "fewer tabs than there were: the last");
  assert.equal(tabs.store.get().tabs.at(-1).view, null, "a place that is none: none");
}

console.log("closed-tabs: ok");
