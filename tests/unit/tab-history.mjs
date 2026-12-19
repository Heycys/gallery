import "./workspace-env.mjs";
import assert from "node:assert/strict";

// Each tab's own way back and forth (src/workbench/app/state/tabHistory.ts, docs/workbench.md "Each tab's way back"): the steps a tab
// has taken and the one it is at, by tab id. A step pushed drops the ones forward of it, a step replaced keeps the rest, a move goes
// one way within the tab and nowhere past its ends, tabs never share steps, a tab closed loses its own, at most MOST_STEPS kept
// (the oldest dropped), a seed (a reload's) puts a whole list at once, and the store says when any tab's steps changed.

const { MOST_STEPS, createTabHistory } = await import("../../src/workbench/app/state/tabHistory.ts");

const folderA = `fp-${"a".repeat(26)}`;
const folderB = `fp-${"b".repeat(26)}`;
const fileX = "x".repeat(26);
const fileY = "y".repeat(26);
const doc = (folder, file, face) => ({ kind: "document", slug: `~${folder}/${file}`, ...(face ? { face } : {}) });
const step = (target, more = {}) => ({ state: target.kind === "page" ? { page: target.slug } : { slug: target.slug, ...more }, url: `#${target.slug}`, target });
const urls = (steps, tab) => steps.list(tab)?.list.map((entry) => entry.url) ?? [];

// ---------- one tab: push, move, the ends ----------
{
  const steps = createTabHistory();
  let heard = 0;
  steps.store.subscribe(() => { heard += 1; });
  assert.deepEqual(steps.can("t1"), { back: false, forward: false }, "a tab with no steps: nowhere to go");
  assert.equal(steps.current("t1"), null);
  steps.push("t1", step(doc(folderA, fileX)));
  assert.deepEqual(steps.can("t1"), { back: false, forward: false }, "its first step: nowhere yet");
  steps.push("t1", step(doc(folderA, fileY)));
  steps.push("t1", step({ kind: "page", slug: "home" }));
  assert.deepEqual(urls(steps, "t1"), [`#~${folderA}/${fileX}`, `#~${folderA}/${fileY}`, "#home"], "three steps in order");
  assert.deepEqual(steps.can("t1"), { back: true, forward: false }, "at the last: back only");
  assert.ok(heard >= 3, "each step said");

  assert.equal(steps.peek("t1", -1).url, `#~${folderA}/${fileY}`, "peek: the step before, not gone to");
  assert.equal(steps.list("t1").at, 2, "still at the last");
  assert.equal(steps.move("t1", -1).url, `#~${folderA}/${fileY}`, "back one");
  assert.deepEqual(steps.can("t1"), { back: true, forward: true }, "in the middle: both");
  assert.equal(steps.move("t1", -1).url, `#~${folderA}/${fileX}`, "back to the first");
  assert.equal(steps.move("t1", -1), null, "nowhere before the first: no move");
  assert.equal(steps.list("t1").at, 0, "still at the first");
  assert.equal(steps.peek("t1", 0), null, "a step of 0 is none");
  assert.equal(steps.move("t1", 1).url, `#~${folderA}/${fileY}`, "forward one");

  steps.push("t1", step(doc(folderB, fileX)));
  assert.deepEqual(urls(steps, "t1"), [`#~${folderA}/${fileX}`, `#~${folderA}/${fileY}`, `#~${folderB}/${fileX}`], "a push from the middle drops what was forward of it");
  assert.deepEqual(steps.can("t1"), { back: true, forward: false });
}

// ---------- replace, update ----------
{
  const steps = createTabHistory();
  steps.replace("t1", step(doc(folderA, fileX)));
  assert.deepEqual(urls(steps, "t1"), [`#~${folderA}/${fileX}`], "replace with none: the first step");
  steps.push("t1", step(doc(folderA, fileY)));
  steps.replace("t1", step(doc(folderA, fileY, "source")));
  assert.deepEqual(urls(steps, "t1").length, 2, "replace keeps the count");
  assert.equal(steps.current("t1").target.face, "source", "the step now the one given");
  steps.move("t1", -1);
  steps.update("t1", (state) => ({ ...state, view: { x: 0, y: 120 } }));
  assert.deepEqual(steps.current("t1").state, { slug: `~${folderA}/${fileX}`, view: { x: 0, y: 120 } }, "update: the state of the step it is at");
  assert.equal(steps.list("t1").list[1].state.view, undefined, "not the others'");
  steps.update("t9", () => ({ view: 1 }));
  assert.equal(steps.list("t9"), null, "a tab with no steps: update does nothing");

  const kept = { ...step(doc(folderA, fileX)), extra: 1 };
  steps.replace("t2", kept);
  kept.state.slug = "changed";
  kept.target.slug = "changed";
  assert.equal(steps.current("t2").state.slug, `~${folderA}/${fileX}`, "a copy is kept: changing the step given changes nothing");
  assert.ok(!("extra" in steps.current("t2")), "nothing but its state, url and target");
  const read = steps.current("t2");
  read.state.slug = "changed";
  assert.equal(steps.current("t2").state.slug, `~${folderA}/${fileX}`, "a copy is read too");
  assert.deepEqual(Object.keys(steps.current("t2").target).sort(), ["kind", "slug"], "its target: kind, key (and a face where it has one)");

  steps.replace("t3", { state: null, url: "#~fp-x/y", target: null });
  assert.equal(steps.current("t3").state, null, "an address not known yet: no state, no target");
}

// ---------- tabs apart ----------
{
  const steps = createTabHistory();
  for (const file of ["a", "b", "c"]) steps.push("t1", step(doc(folderA, file.repeat(26))));
  steps.push("t2", step(doc(folderB, "d".repeat(26))));
  steps.push("t2", step(doc(folderB, "e".repeat(26))));
  assert.equal(steps.move("t2", -1).url, `#~${folderB}/${"d".repeat(26)}`, "back in t2");
  assert.equal(steps.move("t2", -1), null, "and not past its first into t1's");
  assert.deepEqual(steps.can("t1"), { back: true, forward: false }, "t1 untouched");
  assert.equal(steps.current("t1").url, `#~${folderA}/${"c".repeat(26)}`);
  steps.keep(["t1"]);
  assert.equal(steps.list("t2"), null, "a tab closed: its steps gone");
  assert.equal(steps.list("t1").list.length, 3, "the others' kept");
  let heard = 0;
  steps.store.subscribe(() => { heard += 1; });
  steps.keep(["t1", "t5"]);
  assert.equal(heard, 0, "nothing dropped: nothing said");
  assert.ok(steps.any());
  steps.keep([]);
  assert.ok(!steps.any(), "none kept");
}

// ---------- the most steps ----------
{
  const steps = createTabHistory();
  for (let i = 0; i < MOST_STEPS + 7; i += 1) steps.push("t1", { state: { page: `p${i}` }, url: `#@p${i}`, target: { kind: "page", slug: `p${i}` } });
  const kept = steps.list("t1");
  assert.equal(kept.list.length, MOST_STEPS, `at most ${MOST_STEPS}`);
  assert.equal(kept.list[0].url, "#@p7", "the oldest dropped");
  assert.equal(kept.at, MOST_STEPS - 1, "at the last");
  for (let i = 0; i < 10; i += 1) steps.move("t1", -1);
  steps.seed("t1", Array.from({ length: MOST_STEPS + 3 }, (_, i) => ({ state: null, url: `#s${i}`, target: null })), MOST_STEPS + 1);
  const seeded = steps.list("t1");
  assert.equal(seeded.list.length, MOST_STEPS, "a seed within the limit too");
  assert.equal(seeded.list[seeded.at].url, `#s${MOST_STEPS + 1}`, "at the step it said");
}

// ---------- seed ----------
{
  const steps = createTabHistory();
  steps.seed("t1", [], 0);
  assert.equal(steps.list("t1"), null, "an empty seed: nothing");
  steps.seed("t1", [{ state: null, url: "#a", target: null }, step(doc(folderA, fileX)), { state: null, url: "/", target: null }], 1);
  assert.equal(steps.current("t1").url, `#~${folderA}/${fileX}`, "at the step given");
  assert.deepEqual(steps.can("t1"), { back: true, forward: true }, "the window's steps before and after it");
  steps.seed("t2", [step(doc(folderA, fileY))], 9);
  assert.equal(steps.list("t2").at, 0, "an at past the end: the last");
}

console.log("tab-history: ok");
