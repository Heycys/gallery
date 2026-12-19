import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { addKeys, blockedOf, coveredBy, keyKind, pickedCounts, pickKey, placeKeys, pruneKeys, rangeKeys, toggleKey, withoutCovered } from "../../src/shared/selection.mjs";

// Choosing several rows of a local folder's column (src/shared/selection.mjs; the workbench's state/selection.ts, docs/workbench.md
// "Choosing several"): a row known by its key, never by where it stands; a Shift+click's range taken from the rows on screen alone;
// a chosen folder standing for what it holds, its rows no keys of their own; a level read again only ever taking keys away (the
// requirement's 不能悄悄扩大操作范围); what cannot be moved or deleted told apart (V4 of the batch files plan).

// Keys: a document by its file id (a rename outside keeps it), a folder and a loose file by their paths.
assert.equal(pickKey("doc", "f-12"), "doc:f-12");
assert.equal(pickKey("dir", "drafts/2026"), "dir:drafts/2026");
assert.equal(pickKey("file", "a/x.png"), "file:a/x.png");
assert.equal(keyKind("doc:f-12"), "doc");
assert.equal(keyKind("dir:"), "dir");
assert.equal(keyKind("file:a:b.txt"), "file", "a path with a colon in it: the kind is before the first");
assert.equal(keyKind("fav:x"), null);
assert.equal(keyKind(""), null);
assert.equal(keyKind(undefined), null);

// rangeKeys: from the anchor to the row, both in, in the order on screen, whichever way round.
const shown = ["dir:a", "doc:1", "doc:2", "dir:b", "file:b/x.png", "doc:3"];
assert.deepEqual(rangeKeys(shown, "doc:1", "dir:b"), ["doc:1", "doc:2", "dir:b"]);
assert.deepEqual(rangeKeys(shown, "dir:b", "doc:1"), ["doc:1", "doc:2", "dir:b"], "upwards: still top to bottom");
assert.deepEqual(rangeKeys(shown, "doc:2", "doc:2"), ["doc:2"]);
assert.deepEqual(rangeKeys(shown, null, "doc:3"), ["doc:3"], "no anchor: the row alone");
assert.deepEqual(rangeKeys(shown, "doc:9", "doc:3"), ["doc:3"], "an anchor folded away (not on screen): the row alone, the range never reaching what is hidden");
assert.deepEqual(rangeKeys(shown, "doc:1", "doc:9"), [], "a row not on screen: nothing");
// What a closed folder holds is not on screen, so a range across it leaves it out: the order is the screen's.
const closed = ["dir:a", "doc:4"]; // dir:a closed, holding doc:1, doc:2
assert.deepEqual(rangeKeys(closed, "dir:a", "doc:4"), ["dir:a", "doc:4"]);

// coveredBy: the chosen folder holding a path (never itself, never by a shared prefix of names), the outermost of two.
assert.equal(coveredBy("a/b/c.md", ["a"]), "a");
assert.equal(coveredBy("a/b/c.md", ["a/b", "a"]), "a", "the outermost");
assert.equal(coveredBy("a", ["a"]), null, "a folder does not hold itself");
assert.equal(coveredBy("ab/c.md", ["a"]), null, "a/ is no prefix of ab/");
assert.equal(coveredBy("a.md", ["a"]), null);
assert.equal(coveredBy("x.md", [""]), null, "the column's root is never a chosen folder");
assert.equal(coveredBy("x.md", []), null);

// withoutCovered: what the chosen folders among the keys hold let go of, in their order.
const paths = { "doc:1": "a/one.md", "doc:2": "a/b/two.md", "doc:3": "three.md", "file:a/x.png": "a/x.png", "dir:a": "a", "dir:a/b": "a/b", "dir:c": "c" };
const pathOf = (key) => paths[key];
assert.deepEqual(withoutCovered(["doc:1", "doc:3", "dir:a", "file:a/x.png", "dir:a/b", "doc:2"], pathOf), ["doc:3", "dir:a"]);
assert.deepEqual(withoutCovered(["doc:1", "doc:3"], pathOf), ["doc:1", "doc:3"], "no folder: as they were");
assert.deepEqual(withoutCovered(["dir:c", "doc:1"], pathOf), ["dir:c", "doc:1"], "a folder holding none of them");

// toggleKey: out if in; in (last) if not, a folder put in letting go of what it holds; a key a chosen folder holds not put in.
assert.deepEqual(toggleKey(["doc:3"], "doc:1", pathOf), ["doc:3", "doc:1"]);
assert.deepEqual(toggleKey(["doc:3", "doc:1"], "doc:1", pathOf), ["doc:3"]);
assert.deepEqual(toggleKey(["doc:1", "doc:2", "doc:3"], "dir:a", pathOf), ["doc:3", "dir:a"], "choosing a folder lets go of what it holds (V5: it goes with the folder)");
assert.deepEqual(toggleKey(["dir:a"], "doc:1", pathOf), ["dir:a"], "a row the chosen folder holds: no key of its own");
assert.deepEqual(toggleKey(["dir:a"], "dir:a/b", pathOf), ["dir:a"], "nor a folder inside it");
assert.deepEqual(toggleKey(["dir:a", "doc:3"], "dir:a", pathOf), ["doc:3"], "the folder let go of: what it holds is not chosen again by itself");

// addKeys: a range put in, none taken out, the old ones first; a folder in the range letting go of what it holds, in the range or before it.
assert.deepEqual(addKeys(["doc:3"], ["doc:1", "doc:3", "file:a/x.png"], pathOf), ["doc:3", "doc:1", "file:a/x.png"]);
assert.deepEqual(addKeys(["doc:2"], ["dir:a", "doc:1", "file:a/x.png", "doc:3"], pathOf), ["dir:a", "doc:3"], "the folder at the range's top: its rows below it (open, on screen) and doc:2 chosen before go with it");
assert.deepEqual(addKeys([], ["doc:1", "doc:1"], pathOf), ["doc:1"], "a key twice: once");
assert.deepEqual(addKeys(["doc:1"], [], pathOf), ["doc:1"]);

// A page with subpages (S3 of the subpages' plan): its key stands for its folder of its name (coverOf), so what is in it goes with it,
// as with a chosen folder; a page with none covers nothing.
const pagePaths = { ...paths, "doc:p": "p.md", "doc:k": "p/kid.md", "doc:kk": "p/kid/deep.md", "dir:p/kid": "p/kid" };
const pageOf = (key) => pagePaths[key];
const kidsOf = (key) => (key === "doc:p" ? "p" : key.startsWith("dir:") ? key.slice(4) : undefined);
assert.deepEqual(toggleKey(["doc:k", "doc:3"], "doc:p", pageOf, kidsOf), ["doc:3", "doc:p"], "a page chosen lets go of its subpages");
assert.deepEqual(toggleKey(["doc:p"], "doc:kk", pageOf, kidsOf), ["doc:p"], "a subpage of a chosen page: no key of its own");
assert.deepEqual(toggleKey(["doc:p"], "dir:p/kid", pageOf, kidsOf), ["doc:p"], "nor a folder in its folder");
assert.deepEqual(addKeys([], ["doc:p", "doc:k", "doc:kk", "doc:3"], pageOf, kidsOf), ["doc:p", "doc:3"], "a range over an open page: its subpages go with it");
assert.deepEqual(withoutCovered(["doc:3", "doc:1"], pageOf, kidsOf), ["doc:3", "doc:1"], "no page with subpages among them: as they were");
assert.deepEqual(withoutCovered(["doc:p", "doc:k"], pageOf, () => undefined), ["doc:p", "doc:k"], "a page of no subpages' folder covers nothing");

// pruneKeys: a level read again takes away what is gone, keeps what it cannot tell of, never adds.
assert.deepEqual(pruneKeys(["doc:1", "doc:2", "dir:c"], new Set(["doc:2", "dir:c", "doc:9"])), ["doc:2", "dir:c"], "doc:9 new on disk: not chosen by itself");
assert.deepEqual(pruneKeys(["doc:1", "doc:2"], (key) => key === "doc:2", (key) => key === "doc:1"), ["doc:1", "doc:2"], "doc:1's level being read: kept");
assert.deepEqual(pruneKeys(["doc:1"], new Set()), [], "gone");

// blockedOf: what the server's plan would refuse as it is shown (V13): a version store's folder or what it holds, a dependency's or a
// build's, a symbolic link, an old Gallery document; anything else goes on (the plan still checks).
assert.equal(blockedOf({ kind: "dir", dim: "vcs" }), "vcs");
assert.equal(blockedOf({ kind: "file", dim: "dependency" }), "dim");
assert.equal(blockedOf({ kind: "file", dim: "dim" }), "dim");
assert.equal(blockedOf({ kind: "file", link: true }), "link");
assert.equal(blockedOf({ kind: "doc", format: "gallery-legacy" }), "legacy");
assert.equal(blockedOf({ kind: "doc", format: "markdown" }), null);
assert.equal(blockedOf({ kind: "dir" }), null);
assert.equal(blockedOf(undefined), null);

// pickedCounts: each kind, and the ones that cannot go, named.
const facts = { "doc:1": { name: "one.md" }, "doc:2": { name: "old", format: "gallery-legacy" }, "dir:.git": { name: ".git", dim: "vcs" }, "dir:c": { name: "c" }, "file:a/x.png": { name: "x.png" }, "file:l": { name: "l", link: true } };
assert.deepEqual(pickedCounts(Object.keys(facts), (key) => facts[key]), {
  docs: 2, dirs: 2, files: 2,
  blocked: [{ key: "doc:2", name: "old", reason: "legacy" }, { key: "dir:.git", name: ".git", reason: "vcs" }, { key: "file:l", name: "l", reason: "link" }],
});
assert.deepEqual(pickedCounts([], () => undefined), { docs: 0, dirs: 0, files: 0, blocked: [] });

// placeKeys (batch-drag): the choice dragged and let go between two rows of a level, that level's new list. The dragged ones that are
// there are taken out of where they stand and put, in their order on screen, before or after the row let go at (or first, or last);
// the rest keep their order. Only those that stand there once it is done are put in (one that failed to move is not).
assert.deepEqual(placeKeys(["a", "b", "c", "d"], ["a", "c", "d"], ["a", "c", "d"], "before", "b"), ["a", "c", "d", "b"], "three of one level put above the fourth");
assert.deepEqual(placeKeys(["a", "b", "c", "d"], ["a", "c"], ["a", "c"], "after", "d"), ["b", "d", "a", "c"], "after the last");
assert.deepEqual(placeKeys(["a", "b", "c"], ["b"], ["b"], "after", "a"), ["a", "b", "c"], "where it is already: the same list");
assert.deepEqual(placeKeys(["old", "zz"], [], ["a", "c", "d"], "after", "old"), ["old", "a", "c", "d", "zz"], "moved in from elsewhere, after old");
assert.deepEqual(placeKeys(["old", "zz"], [], ["a", "d"], "after", "old"), ["old", "a", "d", "zz"], "c failed to move: not in the list");
assert.deepEqual(placeKeys(["x", "a", "b"], ["x"], ["x", "m"], "before", "b"), ["a", "x", "m", "b"], "one already there and one moved in, together");
assert.deepEqual(placeKeys(["a", "b"], [], ["n"], "start"), ["n", "a", "b"], "first");
assert.deepEqual(placeKeys(["a", "b"], [], ["n"], "end"), ["a", "b", "n"], "last");
assert.deepEqual(placeKeys(["a", "b"], [], ["n"], "before", "gone"), ["n", "a", "b"], "a row no longer there: first, as a single row's");
assert.deepEqual(placeKeys(["x", "y"], [], ["x"], "after", "y"), ["x", "y"], "a folder of the level's name (another's, not moved in): the level's own keeps its place");
assert.deepEqual(placeKeys([], [], ["a", "a"], "end"), ["a"], "a key twice: once");

console.log("Checked choosing several in the sidebar (shared/selection.mjs): keys by file id and path, a range from the rows on screen alone, a chosen folder standing for what it holds, a level read again only taking keys away, what cannot be moved or deleted told apart, a choice dragged between two rows put there in its order.");
