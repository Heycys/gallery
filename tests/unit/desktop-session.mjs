import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { removedAtExit } from "./workspace-env.mjs";

// The windows' tabs kept across a restart, the main process's side (TB8: desktop/main/session.cjs; docs/desktop.md "Tabs kept across a
// restart"), without Electron: what a page sends normalized as the workbench normalizes it (src/workbench/app/state/tabs.ts: the same
// limits, the same answer for the same input), a window's #… only from an address on the server's origin, a window's place checked,
// session.json read (a file that is no session is none, never an error) and written whole (a temporary file renamed over it), and
// what a window closed by itself takes out of it. The app itself, restarted with two windows, is desktop/tests/tabs.mjs's.

const require = createRequire(import.meta.url);
const session = require("../../desktop/main/session.cjs");
const tabs = await import("../../src/workbench/app/state/tabs.ts");
const temporary = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-desktop-session-")));

const folder = `fp-${"a".repeat(26)}`;
const other = `fp-${"b".repeat(26)}`;
const file = (letter) => letter.repeat(26);
const doc = (letter, more = {}) => ({ kind: "document", slug: `~${folder}/${file(letter)}`, ...more });
const origin = "http://127.0.0.1:12660";

// ---------- the limits are the workbench's ----------
assert.equal(session.MOST_TABS, tabs.MOST_TABS, "at most as many tabs a window as the workbench keeps");
assert.equal(session.MOST_BYTES, tabs.MOST_BYTES, "at most as many bytes as the workbench sends");
assert.equal(session.MOST_TABS, 50, "50 tabs a window (Q19)");

// ---------- normalized as the workbench normalizes ----------
const same = (raw, label) => {
  const page = tabs.normalizeTabs(raw);
  assert.deepEqual(session.normalizeTabs(raw), page ? tabs.savedOf(page) : null, label);
};
same({ v: 1, active: 1, tabs: [doc("x", { title: "周报" }), { kind: "page", slug: "home" }, doc("y", { face: "source", view: { x: 0, y: 120, top: { id: "b1" } } })] }, "three tabs, a title, a face and a place: as they are");
same({ v: 2, active: 0, tabs: [doc("x")] }, "another version: none");
same({ v: 1, tabs: "x" }, "no array: none");
same(null, "nothing: none");
same([doc("x")], "an array alone: none");
same({ v: 1, active: 0, tabs: [{ kind: "program", slug: "C:\\Windows\\notepad.exe" }, { kind: "document", slug: "C:\\a.md" }, { kind: "document", slug: `~${folder}/${file("x")}\n` }, { kind: "page", slug: "../../etc" }, { kind: "page", slug: 42 }] }, "no kind it knows, a path, a control character, a page that is no slug: none");
same({ v: 1, active: 2, tabs: [doc("x"), { kind: "document", slug: `~${other}/${file("x")}` }, { kind: "document", slug: `~${other}/${file("x")}`, title: "后面的" }] }, "one file one tab, by its file id across folders; the active one the one kept");
same({ v: 1, active: 9, tabs: [doc("x"), doc("y")] }, "an active one out of range: the first");
same({ v: 1, active: 1.5, tabs: [doc("x"), doc("y")] }, "an active one not a whole number: the first");
same({ v: 1, active: 0, tabs: [doc("x", { title: `a\u0000b${"长".repeat(400)}` })] }, "a title: control characters out, cut short with an ellipsis");
same({ v: 1, active: 0, tabs: [doc("x", { view: { x: 0, y: Infinity } }), doc("y", { view: { x: 0, y: 1, more: "字".repeat(3000) } }), doc("z", { view: [1, 2] })] }, "a place not finite, too large, not an object: not kept");
same({ v: 1, active: 0, tabs: [doc("x", { face: "program" })] }, "a face it does not know: the document view");
// A file looked at by itself (a preview grant, ~pv-<id>/<its name>, tabs.ts SHAPES.file): kept as a folder's file is, with the window's
// session (before this the shape did not take it, so a restart did not bring the tab back); only that shape, not any string.
{
  const grant = `pv-${"q".repeat(26)}`;
  const picture = { kind: "file", slug: `~${grant}/screenshot of the meeting.png`, title: "screenshot of the meeting.png" };
  const raw = { v: 1, active: 1, tabs: [doc("x"), picture, { kind: "file", slug: `~${folder}/notes/a.bin` }] };
  same(raw, "a preview grant's tab beside a document and a folder's file");
  assert.deepEqual(session.normalizeTabs(raw).tabs.map((tab) => tab.slug), [doc("x").slug, picture.slug, `~${folder}/notes/a.bin`], "all three kept");
  assert.equal(session.normalizeTabs(raw).active, 1, "the grant's tab the active one");
  for (const wrong of [`~pv-${"q".repeat(25)}/a.png`, `~pv-${"Q".repeat(26)}/a.png`, `~pv-${"q".repeat(26)}/`, `~pv-${"q".repeat(26)}`, `~pv-${"q".repeat(26)}/a/b.png`, `~pv-${"q".repeat(26)}/a\u0001.png`, `~xv-${"q".repeat(26)}/a.png`, "~ws-0a1b2c/a.png", "C:\\a.png"]) {
    same({ v: 1, active: 0, tabs: [{ kind: "file", slug: wrong }] }, `not a grant's key: ${JSON.stringify(wrong)}`);
    assert.equal(session.normalizeTabs({ v: 1, active: 0, tabs: [{ kind: "file", slug: wrong }] }), null, `dropped: ${JSON.stringify(wrong)}`);
  }
}
// The split (two panes side by side, SV4): kept by the same rules (tabs.ts splitIn; split.mjs holds them against state/split.ts readSplit).
const half = (split, more = {}) => ({ v: 1, active: 0, tabs: [doc("x"), { kind: "document", slug: "not a key" }, doc("y"), doc("z")], split, ...more });
same(half({ other: 2, left: "other", ratio: 0.35, focus: "active" }), "a split: the other pane's tab, its side, its ratio");
assert.deepEqual(session.normalizeTabs(half({ other: 2, left: "other", ratio: 0.35, focus: "active" })).split, { other: 1, left: "other", ratio: 0.35, focus: "active" }, "its index followed past the tab dropped");
same(half({ other: 3, left: "x", ratio: 7, focus: "maybe" }), "a side and a focus it does not know, a ratio out of bounds: the defaults, clamped");
// each pane its own tabs (the user's 2026-12-18 item 88): the other pane's tabs (aside) by their places, followed past the tab dropped,
// the active one and those not there left out, written only with more than one
same(half({ other: 2, left: "other", ratio: 0.35, focus: "active", aside: [3, 2, 0, 9, "1"] }), "a split with the other pane's own tabs");
assert.deepEqual(session.normalizeTabs(half({ other: 2, left: "other", ratio: 0.35, focus: "active", aside: [3, 2, 0, 9, "1"] })).split.aside, [1, 2], "aside: its indexes followed");
assert.equal(session.normalizeTabs(half({ other: 2, left: "other", ratio: 0.35, focus: "active", aside: [2, 0] })).split.aside, undefined, "only the other one left: none");
for (const bad of [null, [], "split", { other: 1 }, { other: 9 }, { other: -1 }, { other: 2.5 }, { other: "2" }, { other: 0 }, { other: 0, focus: "other" }]) {
  same(half(bad), `no split of it: ${JSON.stringify(bad)}`);
  assert.equal(session.normalizeTabs(half(bad)).split, undefined, `dropped: ${JSON.stringify(bad)}`);
}
// Two views of one document require a single surviving tab, whichever view has focus.
for (const face of ["source", "raw"]) {
  const split = { other: 0, face, left: "active", ratio: 0.35, focus: "active" };
  const paired = half(split, { tabs: [doc("x")] });
  const reversed = half({ other: 0, left: "other", ratio: 0.35, focus: "active" }, { tabs: [doc("x", { face })] });
  for (const valid of [paired, reversed]) {
    same(valid, `one tab, document and ${face}`);
    assert.deepEqual(session.normalizeTabs(valid), valid, "both views and the focused side kept");
  }
  const cleaned = half({ ...split, other: 1 }, { active: 1, tabs: [null, doc("x"), doc("x")] });
  same(cleaned, "one tab after dropping invalid and duplicate entries");
  assert.deepEqual(session.normalizeTabs(cleaned), paired, "the paired tab follows its new index");
  const stale = half({ other: 0, face, ratio: 0.5 });
  same(stale, `several tabs, no document and ${face} pair`);
  assert.deepEqual(session.normalizeTabs(stale), { v: 1, active: 0, tabs: [doc("x"), doc("y"), doc("z")] }, "drop only the split");
  for (const invalid of [{ ...paired, split: { ...split, focus: "other" } }, { ...reversed, split }]) {
    same(invalid, "ambiguous focus or the same view twice");
    assert.equal(session.normalizeTabs(invalid).split, undefined);
  }
}
same(half({ other: 2, ratio: Number.NaN }), "a ratio that is no number: half");
const many = Array.from({ length: 80 }, (_, index) => ({ kind: "page", slug: `p${index}` }));
same({ v: 1, active: 70, tabs: many }, "80 tabs: the active one and those around it, 50");
same({ v: 1, active: 3, tabs: many }, "…near the start");
const big = Array.from({ length: 50 }, (_, index) => ({ kind: "page", slug: `p${index}`, title: "长".repeat(190), view: { x: 0, y: index, pad: "字".repeat(600) } }));
same({ v: 1, active: 25, tabs: big }, "larger than 256 KB: the places farthest from the active one go first");
{
  const kept = session.normalizeTabs({ v: 1, active: 70, tabs: many });
  assert.equal(kept.tabs.length, 50);
  assert.equal(kept.tabs[kept.active].slug, "p70", "the active one kept active");
  const huge = session.normalizeTabs({ v: 1, active: 25, tabs: big });
  assert.ok(Buffer.byteLength(JSON.stringify(huge)) <= session.MOST_BYTES, "within 256 KB");
  assert.equal(huge.tabs[huge.active].slug, "p25");
}

// ---------- a window's #… ----------
assert.equal(session.hashOf(`${origin}/#~${folder}/%E5%91%A8%E6%8A%A5-abc`, origin), `#~${folder}/%E5%91%A8%E6%8A%A5-abc`, "the server's address: its #…, as the window has it (encoded)");
assert.equal(session.hashOf(`${origin}/#@home`, origin), "#@home");
assert.equal(session.hashOf(`${origin}/`, origin), null, "no #…: none");
assert.equal(session.hashOf(`${origin}/#`, origin), null, "an empty #: none");
assert.equal(session.hashOf("http://127.0.0.1:9999/#@home", origin), null, "another origin: none");
assert.equal(session.hashOf("data:text/html,<p>offline</p>#x", origin), null, "the offline page: none");
assert.equal(session.hashOf("file:///C:/a.html#x", origin), null, "a file: none");
assert.equal(session.hashOf(`${origin}/#${"a".repeat(5000)}`, origin), null, "too long: none");
assert.equal(session.hashOf(`${origin}/#@home`, null), null, "no server yet: none");

// ---------- a window's place ----------
assert.deepEqual(session.placeOf({ bounds: { x: 10.4, y: -20, width: 1000, height: 700 }, maximized: true }), { bounds: { x: 10, y: -20, width: 1000, height: 700 }, maximized: true, fullScreen: false });
assert.equal(session.placeOf({ bounds: { x: 0, y: 0, width: 1e308, height: 700 } }), null, "a side no window can have: none (where a first one goes)");
assert.equal(session.placeOf({ bounds: { x: 0, y: 0, width: 0, height: 700 } }), null);
assert.equal(session.placeOf({ bounds: { x: "0", y: 0, width: 800, height: 700 } }), null);
assert.equal(session.placeOf(null), null);

// ---------- session.json read ----------
{
  const parsed = session.parseSession(JSON.stringify({ v: 1, windows: [
    { tabs: { v: 1, active: 0, tabs: [doc("x")] }, hash: `#~${folder}/x`, place: { bounds: { x: 0, y: 0, width: 900, height: 600 } } },
    { tabs: null, hash: "#@home" },
    { tabs: { v: 1, tabs: [{ kind: "program", slug: "x" }] }, hash: "javascript:alert(1)" },
    "a window",
  ] }));
  assert.equal(parsed.bad, false);
  assert.equal(parsed.windows.length, 2, "a window with no tabs and no #… it can open is none");
  assert.deepEqual(parsed.windows[1], { tabs: null, hash: "#@home", place: null });
  for (const text of ["", "{", "null", "[]", JSON.stringify({ v: 2, windows: [] }), JSON.stringify({ v: 1, windows: {} })]) {
    const read = session.parseSession(text);
    assert.deepEqual(read, { windows: [], bad: true }, `not a session: ${JSON.stringify(text)}`);
  }
  const lots = session.parseSession(JSON.stringify({ v: 1, windows: Array.from({ length: 40 }, () => ({ hash: "#@home" })) }));
  assert.equal(lots.windows.length, session.MOST_WINDOWS, "at most MOST_WINDOWS windows");
}

// ---------- the session: kept, written whole, read again ----------
{
  const file = path.join(temporary, "split.json");
  const paired = half({ other: 0, left: "other", focus: "active", ratio: 0.65 }, { tabs: [doc("x", { face: "source", view: { x: 0, y: 120 } })] });
  const multiple = { v: 1, active: 1, tabs: [doc("y"), ...paired.tabs] };
  const stale = { ...multiple, split: { ...paired.split, other: 1 } };
  same(stale, "multiple tabs with source focused");
  fs.writeFileSync(file, JSON.stringify({ v: 1, windows: [{ tabs: stale }] }));
  const kept = session.createSession({ file });
  assert.deepEqual(kept.read()[0].tabs, multiple, "old split dropped on read, active source and its place kept");
  kept.put(1, { tabs: paired });
  kept.put(1, { tabs: { v: 1, tabs: [null] } });
  kept.put(2, { tabs: stale });
  assert.deepEqual(kept.tabsOf(2), multiple, "old split dropped before writing");
  assert.equal(kept.flush(), true);
  assert.deepEqual(session.createSession({ file }).read().map(window => window.tabs), [paired, multiple], "a bad update cannot erase a valid pair on restart");
}
{
  const where = path.join(temporary, "desktop", "session.json");
  const said = [];
  const kept = session.createSession({ file: where, log: (line) => said.push(line), delay: 5 });
  assert.deepEqual(kept.read(), [], "no file: no session, nothing said");
  assert.equal(said.length, 0);
  kept.put(1, { tabs: { v: 1, active: 1, tabs: [doc("x", { title: "一" }), doc("y", { title: "二" })] }, hash: `#~${folder}/y`, place: { bounds: { x: 0, y: 0, width: 900, height: 600 } } });
  kept.put(2, { hash: "#@home" });
  kept.put(2, { tabs: { v: 1, active: 0, tabs: [{ kind: "page", slug: "home" }] } });
  kept.put(2, { tabs: { v: 9, tabs: [] } });
  assert.deepEqual(kept.tabsOf(2), { v: 1, active: 0, tabs: [{ kind: "page", slug: "home" }] }, "a page's word that is no tabs: what was kept stays");
  kept.put(3, { hash: "#@home", tabs: { v: 1, active: 0, tabs: [doc("z")] } });
  kept.drop(3);
  assert.equal(kept.flush(), true);
  const again = session.createSession({ file: where, log: (line) => said.push(line) });
  const windows = again.read();
  assert.equal(windows.length, 2, "two windows; the one closed by itself is not there");
  assert.equal(windows[0].tabs.tabs.length, 2);
  assert.equal(windows[0].tabs.active, 1);
  assert.equal(windows[0].hash, `#~${folder}/y`);
  assert.deepEqual(windows[0].place, { bounds: { x: 0, y: 0, width: 900, height: 600 }, maximized: false, fullScreen: false });
  assert.equal(windows[1].hash, "#@home");
  assert.deepEqual(fs.readdirSync(path.dirname(where)), ["session.json"], "no temporary file left");
  // A file cut short, or not JSON: no session, said once, the app starts as with none.
  fs.writeFileSync(where, '{"v":1,"windows":[{"tabs":');
  assert.deepEqual(again.read(), []);
  assert.match(said.at(-1), /session: session\.json is not a session \(\d+ bytes\): the app starts as with none/);
  fs.writeFileSync(where, "\u0000\u0001garbage");
  assert.deepEqual(again.read(), []);
  // One write for many changes; an unwritable place said, nothing thrown.
  const blocked = path.join(temporary, "blocked");
  fs.writeFileSync(blocked, "a file where the folder would be");
  const nowhere = session.createSession({ file: path.join(blocked, "session.json"), log: (line) => said.push(line), delay: 5 });
  nowhere.put(1, { hash: "#@home" });
  assert.equal(nowhere.flush(), false);
  assert.match(said.at(-1), /session: session\.json not written: /);
  // Nothing changed: nothing written.
  const quiet = session.createSession({ file: path.join(temporary, "quiet", "session.json"), delay: 5 });
  assert.equal(quiet.flush(), true);
  assert.equal(fs.existsSync(path.join(temporary, "quiet")), false);
}

// ---------- what is written is what the next start reads (the review of TB8) ----------
{
  // Places nested deep (each within 2048 bytes as JSON, as a page may send them): written with no indentation. Indented, each level
  // added a space a line: 50 such places, 104 KB from the page, wrote 52 MB, past what a start reads, and every window was lost.
  const where = path.join(temporary, "deep", "session.json");
  const said = [];
  const kept = session.createSession({ file: where, log: (line) => said.push(line), delay: 5 });
  let nested = 0;
  for (let level = 0; level < 1014; level += 1) nested = [nested];
  const view = { x: 0, y: 0, n: nested };
  assert.ok(Buffer.byteLength(JSON.stringify(view)) <= 2048, "a place within MOST_VIEW");
  kept.put(1, { tabs: { v: 1, active: 0, tabs: Array.from({ length: 50 }, (_, index) => ({ kind: "page", slug: `p${index}`, view })) }, hash: "#@p0" });
  kept.put(2, { tabs: { v: 1, active: 0, tabs: [doc("x")] }, hash: `#~${folder}/x` });
  assert.equal(kept.tabsOf(1).tabs.filter((tab) => tab.view).length, 50, "the 50 places kept");
  assert.equal(kept.flush(), true);
  const size = fs.statSync(where).size;
  assert.ok(size < 2 * session.MOST_BYTES, `written as small as it is (${size} bytes)`);
  const windows = session.createSession({ file: where, log: (line) => said.push(line) }).read();
  assert.equal(windows.length, 2, `both windows read again (${said.join(" | ")})`);
  assert.equal(windows[0].tabs.tabs.filter((tab) => tab.view).length, 50, "…the places with them");
}
{
  // Twenty windows each at the most a page may send, with a #… as long as one may be, all of it what JSON writes six bytes for (a lone
  // surrogate: \ud800): larger than the next start reads (MOST_FILE). The windows put last are left out, as those past MOST_WINDOWS
  // are, said once; the others are read again.
  const where = path.join(temporary, "full", "session.json");
  const said = [];
  const kept = session.createSession({ file: where, log: (line) => said.push(line), delay: 5 });
  const odd = (count) => "\ud800".repeat(count);
  const tabsOf = (window) => ({ v: 1, active: 0, tabs: Array.from({ length: 50 }, (_, index) => ({ kind: "document", slug: `~w${window}t${index}/${odd(500)}`, title: odd(200), view: { x: 0, y: index, pad: "a".repeat(2000) } })) });
  for (let window = 1; window <= session.MOST_WINDOWS; window += 1) kept.put(window, { tabs: tabsOf(window), hash: `#${odd(session.MOST_HASH - 1)}` });
  const one = Buffer.byteLength(JSON.stringify(kept.windows()[0][1]));
  assert.ok(one * session.MOST_WINDOWS > session.MOST_FILE, `twenty such windows larger than a start reads (${one} bytes a window)`);
  assert.equal(kept.flush(), true);
  const size = fs.statSync(where).size;
  assert.ok(size <= session.MOST_FILE, `session.json within what a start reads (${size} bytes, at most ${session.MOST_FILE})`);
  const windows = session.createSession({ file: where, log: (line) => said.push(line) }).read();
  assert.ok(windows.length >= session.MOST_WINDOWS - 3 && windows.length < session.MOST_WINDOWS, `all but the last few windows read again (${windows.length})`);
  assert.equal(windows[0].tabs.tabs[0].slug.startsWith("~w1t"), true, "…the first put first");
  assert.equal(said.filter((line) => /session: \d+ window\(s\) left out/.test(line)).length, 1, `said once (${said.join(" | ")})`);
  kept.put(1, { place: { bounds: { x: 1, y: 1, width: 900, height: 600 } } });
  assert.equal(kept.flush(), true);
  assert.equal(said.filter((line) => /left out/.test(line)).length, 1, "…not again while as many are left out");
}

// ---------- the window that holds a file (windowsHolding: a file the system hands over goes there, index.cjs showAddress) ----------
{
  const tabsOf = (active, ...list) => ({ v: 1, active, tabs: list });
  const windows = [
    [1, { tabs: tabsOf(0, doc("c"), doc("d")), hash: null, place: null }],
    [2, { tabs: tabsOf(1, { kind: "page", slug: "home" }, doc("d")), hash: null, place: null }],
    [3, { tabs: null, hash: "#x", place: null }],
    [4, { tabs: tabsOf(0, { kind: "document", slug: `~${other}/${file("e")}`, face: "source" }), hash: null, place: null }],
  ];
  assert.deepEqual(session.windowsHolding(windows, file("c")), [1], "the one window whose tab has it");
  assert.deepEqual(session.windowsHolding(windows, file("d")), [2, 1], "where it is the active tab first, then the session's order");
  assert.deepEqual(session.windowsHolding(windows, file("e")), [4], "its file id whatever its folder and face");
  assert.deepEqual(session.windowsHolding(windows, file("f")), [], "none holds it");
  for (const wrong of [null, "", "x", `~${folder}/${file("c")}`, file("c").toUpperCase(), 42]) assert.deepEqual(session.windowsHolding(windows, wrong), [], `no file id: ${wrong}`);
  assert.deepEqual(session.windowsHolding(null, file("c")), []);
  assert.deepEqual(session.windowsHolding([[5, { tabs: { v: 1, active: 0, tabs: [null, 7, { kind: "page" }] } }]], file("c")), [], "tabs that are none");
  // From a session as createSession keeps it (put normalizes what a page sent).
  const kept = session.createSession({ file: path.join(temporary, "holding.json") });
  kept.put(7, { tabs: tabsOf(0, doc("c")) });
  kept.put(8, { tabs: tabsOf(0, doc("g"), doc("c")) });
  assert.deepEqual(session.windowsHolding(kept.windows(), file("c")), [7, 8]);
  kept.drop(7);
  assert.deepEqual(session.windowsHolding(kept.windows(), file("c")), [8], "a window closed by itself holds nothing");
}

// ---------- the small window (0.5.2, windows.cjs): kept in memory with its kind, never written; the last main window kept for it ----------
{
  const where = path.join(temporary, "kinds", "session.json");
  const kept = session.createSession({ file: where, delay: 5 });
  kept.put(1, { tabs: { v: 1, active: 0, tabs: [doc("a"), doc("b")] }, hash: `#~${folder}/a` });
  kept.put(2, { tabs: { v: 1, active: 1, tabs: [doc("c"), doc("d")] }, hash: `#~${folder}/d`, kind: "mini" });
  kept.put(2, { place: { bounds: { x: 5, y: 5, width: 880, height: 760 } } });
  assert.deepEqual(kept.windows().map(([id, entry]) => [id, entry.kind]), [[1, "main"], [2, "mini"]], "each with its kind, a kind kept as other things change");
  assert.deepEqual(session.windowsHolding(kept.windows(), file("c")), [2], "a file the small window holds is found there");
  assert.equal(kept.flush(), true);
  const written = JSON.parse(fs.readFileSync(where, "utf8"));
  assert.equal(written.v, 1, "still v1: an older app reads it");
  assert.equal(written.windows.length, 1, "the small window is not written");
  assert.deepEqual(Object.keys(written.windows[0]).sort(), ["hash", "place", "tabs"], "a window as v1 has it, no kind");
  assert.deepEqual(session.createSession({ file: where }).read().map((each) => each.tabs.tabs.length), [2], "read again: the main window alone");
  // A small window that changes writes nothing; dropping it, nothing either
  const before = fs.statSync(where).mtimeMs;
  fs.utimesSync(where, new Date(0), new Date(0));
  kept.put(2, { tabs: { v: 1, active: 0, tabs: [doc("c")] } });
  kept.drop(2);
  assert.equal(kept.flush(), true);
  assert.equal(fs.statSync(where).mtimeMs, 0, `nothing written for the small window (${before})`);
  // A window that was put as a main one and is then said to be small: out of the file
  kept.put(3, { hash: "#@home" });
  kept.flush();
  assert.equal(JSON.parse(fs.readFileSync(where, "utf8")).windows.length, 2);
  kept.put(3, { kind: "mini" });
  kept.flush();
  assert.equal(JSON.parse(fs.readFileSync(where, "utf8")).windows.length, 1, "said to be small: not written");

  // forgetOnClose: a small window always; a main one only while another main window stays open and the app is not quitting
  assert.equal(session.forgetOnClose("mini", { quitting: false, mainsLeft: 0 }), true, "a small window closed: forgotten");
  assert.equal(session.forgetOnClose("mini", { quitting: true, mainsLeft: 3 }), true, "…as the app quits too (it is never written)");
  assert.equal(session.forgetOnClose("main", { quitting: false, mainsLeft: 1 }), true, "a main window closed beside another: forgotten, as before");
  assert.equal(session.forgetOnClose("main", { quitting: false, mainsLeft: 0 }), false, "the last main window, only small windows (or none) left: kept");
  assert.equal(session.forgetOnClose("main", { quitting: true, mainsLeft: 2 }), false, "a quit keeps every main window");
  assert.equal(session.forgetOnClose(undefined, {}), false, "no kind: a main one, the last");

  // closedMains: the main windows kept that are not open (those to open again: the back arrow, the Dock, a second start)
  const all = [[1, { kind: "main" }], [2, { kind: "mini" }], [3, { kind: "main" }], [4, {}]];
  assert.deepEqual(session.closedMains(all, new Set([3])).map(([id]) => id), [1, 4], "closed main windows, a small one never, in the session's order");
  assert.deepEqual(session.closedMains(all, new Set([1, 2, 3, 4])), [], "all open: none");
  assert.deepEqual(session.closedMains(null, new Set()), []);

  // The way it goes: a main window and the small one; the main one closed (only the small one left): kept; the small one closed: forgotten
  const life = session.createSession({ file: path.join(temporary, "life", "session.json"), delay: 5 });
  life.put(10, { tabs: { v: 1, active: 0, tabs: [doc("a"), doc("b")] }, kind: "main" });
  life.put(11, { tabs: { v: 1, active: 0, tabs: [doc("c")] }, kind: "mini" });
  if (session.forgetOnClose("main", { mainsLeft: 0 })) life.drop(10);
  if (session.forgetOnClose("mini", { mainsLeft: 0 })) life.drop(11);
  life.flush();
  const back = session.createSession({ file: path.join(temporary, "life", "session.json") }).read();
  assert.deepEqual(back.map((each) => each.tabs.tabs.map((tab) => tab.slug)), [[doc("a").slug, doc("b").slug]], "the next start brings the main window back with its tabs, not the small one");
}

// ---------- the last start's windows held (0.5.4: a start that opened the small window alone) ----------
{
  const where = path.join(temporary, "held", "session.json");
  const doc = (name) => ({ kind: "document", slug: `~fp-${"a".repeat(26)}/${name.padEnd(26, "b")}`, title: name });
  const before = session.createSession({ file: where });
  before.put(1, { tabs: { v: 1, active: 1, tabs: [doc("a"), doc("c")] }, hash: "#~x/a", place: { bounds: { x: 1, y: 2, width: 900, height: 700 } }, kind: "main" });
  before.put(2, { tabs: { v: 1, active: 0, tabs: [doc("d")] }, kind: "main" });
  before.flush();
  const written = fs.readFileSync(where, "utf8");
  const slugs = (windows) => windows.map((each) => each.tabs.tabs.map((tab) => tab.title));

  // A file looked at in the small window, closed, the app quits: the file is as it was, to the byte (nothing was written)
  const quick = session.createSession({ file: where, delay: 5 });
  quick.hold(quick.read());
  quick.put(7, { place: { bounds: { x: 0, y: 0, width: 880, height: 760 } }, kind: "mini" });
  quick.put(7, { tabs: { v: 1, active: 0, tabs: [doc("e")] }, hash: "#~x/e" });
  quick.drop(7);
  quick.flush();
  assert.equal(fs.readFileSync(where, "utf8"), written, "the small window alone writes nothing over the last start's windows");
  const held = session.closedMains(quick.windows(), new Set([7]));
  assert.deepEqual(held.map(([id]) => session.isHeld(id)), [true, true], "they are given as main windows not open, under ids no window has");
  assert.equal(session.isHeld(1), false);

  // Something else written meanwhile (a main window opened from the small one): they are in that write too, before it
  quick.put(9, { tabs: { v: 1, active: 0, tabs: [doc("f")] }, kind: "main" });
  quick.flush();
  assert.deepEqual(slugs(session.createSession({ file: where }).read()), [["a", "c"], ["d"], ["f"]], "the next start has them all");
  // The person asks for Gallery (index.cjs restoreMains: dropped as they are opened again, each put under its window's id)
  for (const [id, each] of held) {
    quick.drop(id);
    quick.put(20 - id, { ...each, kind: "main" });
  }
  quick.flush();
  assert.deepEqual(slugs(session.createSession({ file: where }).read()).sort(), [["a", "c"], ["d"], ["f"]].sort(), "opened again: kept as any window is, none twice");
  quick.hold(null); // no session: nothing to hold
}

console.log("desktop-session: ok");
