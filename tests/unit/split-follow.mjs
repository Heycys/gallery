import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { CLAIM_FOR, carryTyped, createFollow, placeAfter, roleGiven, takeCarried, typesKey } from "../../src/editor/page/split-follow.mjs";
import { changeBetween, lineEdits } from "../../src/editor/page/text-view/line-edits.mjs";

// A page's part in following in a split window (src/editor/page/split-follow.mjs; split-live, docs/workbench.md "Split view, the writer
// follows the focus"), over a jsdom document and a stand-in window whose events the test hands in as trusted (jsdom's dispatched events
// never are):
// - roleGiven: the iframe's data-split-role read, none outside a frame or past one of another origin;
// - typesKey: the keys that type (a character, Enter, Backspace, Delete, an input method's, a paste) and those that do not;
// - createFollow: a page that writes asks nothing; one that follows asks for the right once at the first press (an untrusted one not),
//   the keys typed after the press's end going to a field of its own over the caret (none for a table's page, `field: false`); a key that
//   types nothing asks but takes no keys; write() waits for a composition to end and puts in what was typed at the caret it kept, with the
//   Backspaces pressed before anything was typed, and whether the keys were still in the field; follow() during a claim gives up and says
//   what was typed, the field taking the keys on, each said again with all of them, until the window loses the keyboard (put in after
//   all where the right comes, the notice taken away); a press again during a claim (the field already there, the keyboard not in it)
//   ends the stretch in it, the keys going on at the new caret, write() putting each in in turn; adopt: words of an earlier page put in at
//   once where the page writes, first of what it puts in where it follows; going(): nothing of the page's own hears a press, a click
//   or a key, a key that types still going to the field; a page that writes, going: the field at once where the keyboard is in its text,
//   nothing asked, a press meanwhile starting a stretch of its own; composing(); the root marked as it goes;
// - carryTyped and takeCarried: what was typed (stretch by stretch) handed to the next page of the view, once, past 30 s given to
//   `late` (to be said), never put in; in the
//   order the workbench swaps pages (the next page started, told to write, before the one it replaces goes): taken as it is told to;
// - placeAfter: a caret where the other pane's last write put words in goes after them (the reader typed after it), one before a
//   change stays, one after it moves by what it put in or took away, one in what it replaced goes to its end.

const dom = new JSDOM("<!doctype html><body><p id='text'>甲</p></body>", { url: "http://127.0.0.1/" });
const doc = dom.window.document;
function standIn() {
  const handlers = new Map();
  return {
    document: doc,
    addEventListener: (type, fn) => handlers.set(type, [...(handlers.get(type) ?? []), fn]),
    removeEventListener: (type, fn) => handlers.set(type, (handlers.get(type) ?? []).filter((each) => each !== fn)),
    fire: (type, fields = {}) => {
      const event = { type, isTrusted: true, target: doc.body, stopped: false, prevented: false, stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; }, ...fields };
      (handlers.get(type) ?? []).forEach((fn) => fn(event));
      return event;
    },
    count: () => [...handlers.values()].reduce((sum, list) => sum + list.length, 0),
  };
}
const field = () => doc.querySelector("[data-split-typed]");

// ---------- roleGiven, typesKey ----------
assert.equal(roleGiven({ frameElement: { getAttribute: (name) => (name === "data-split-role" ? "follow" : null) } }), "follow");
assert.equal(roleGiven({ frameElement: { getAttribute: () => null } }), null);
assert.equal(roleGiven({ frameElement: null }), null, "not in a frame");
assert.equal(roleGiven({ get frameElement() { throw new Error("cross-origin"); } }), null, "a frame of another origin");
for (const key of ["a", "中", " ", "Enter", "Backspace", "Delete", "Process"]) assert.equal(typesKey({ key }), true, key);
for (const key of ["Shift", "Control", "Escape", "ArrowLeft", "F5", "Tab"]) assert.equal(typesKey({ key }), false, key);
assert.equal(typesKey({ key: "v", ctrlKey: true }), true, "a paste");
assert.equal(typesKey({ key: "c", ctrlKey: true }), false, "a copy");
assert.equal(typesKey({ key: "z", metaKey: true }), false);
assert.equal(typesKey({ key: "Unidentified", keyCode: 229 }), true, "an input method's");
assert.equal(typesKey({ key: "a", isComposing: true }), true);
assert.ok(CLAIM_FOR >= 2000, "words wait a while for the right");

// ---------- createFollow ----------
{
  // a page that writes: nothing asked, no field
  const win = standIn();
  let asked = 0;
  const follow = createFollow({ win, ask: () => (asked += 1) });
  win.fire("pointerdown");
  win.fire("pointerup");
  win.fire("keydown", { key: "a" });
  assert.equal(asked, 0);
  assert.equal(field(), null);
  follow.stop();
  assert.equal(win.count(), 0, "stopped: no listener left");
}
{
  // a page that follows: one ask at the first press, the field after its end, what is typed put in once it writes
  const win = standIn();
  const marks = [];
  let asked = 0;
  const puts = [];
  const follow = createFollow({ win, following: true, ask: () => (asked += 1), keep: () => ({ at: 3, rect: { left: 40, top: 60, height: 20 } }), put: async (...args) => puts.push(args), mark: (role) => marks.push(role) });
  assert.deepEqual(marks, ["follow"]);
  win.fire("pointerdown", { isTrusted: false });
  assert.equal(asked, 0, "an untrusted press asks nothing");
  win.fire("pointerdown");
  assert.equal(asked, 1);
  assert.equal(follow.claiming(), true);
  assert.equal(field(), null, "no field while the press is held (a drag selects as ever)");
  win.fire("pointerup");
  const box = field();
  assert.ok(box, "the field after the press's end");
  assert.equal(doc.activeElement, box, "the keys go there");
  assert.equal(box.style.left, "40px");
  assert.equal(box.style.top, "60px");
  assert.equal(box.style.pointerEvents, "none");
  win.fire("keydown", { key: "b", target: box });
  assert.equal(asked, 1, "asked once a claim");
  box.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Backspace", cancelable: true }));
  box.value = "子丑";
  box.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Backspace", cancelable: true }));
  assert.deepEqual(follow.typed(), [{ text: "子丑", kept: { at: 3, rect: null, host: null }, back: 1 }], "a Backspace with nothing typed counted, one after the words not (the caret's box not handed on)");
  const done = await follow.write();
  assert.deepEqual(done, { typed: "子丑" });
  assert.deepEqual(puts, [["子丑", { at: 3, rect: { left: 40, top: 60, height: 20 } }, 1, { focused: true }]]);
  assert.equal(field(), null, "the field gone");
  assert.equal(follow.following(), false);
  assert.deepEqual(marks, ["follow", "write"]);
  win.fire("pointerdown");
  assert.equal(asked, 1, "writing: nothing asked");
  follow.stop();
}
{
  // a key first (the keyboard brought here): a key that types takes the field, one that types nothing asks but leaves the caret
  const win = standIn();
  let asked = 0;
  const follow = createFollow({ win, following: true, ask: () => (asked += 1) });
  win.fire("keydown", { key: "Escape" });
  assert.equal(asked, 1, "asked");
  assert.equal(field(), null, "no field for a key that types nothing");
  win.fire("keydown", { key: "x" });
  assert.equal(asked, 1);
  assert.ok(field(), "the field for a key that types");
  await follow.write();
  follow.stop();
}
{
  // a composition going on as the right comes: put in once it ends
  const win = standIn();
  const puts = [];
  const follow = createFollow({ win, following: true, put: async (text) => puts.push(text) });
  win.fire("pointerdown");
  win.fire("pointerup");
  const box = field();
  box.dispatchEvent(new dom.window.CompositionEvent("compositionstart"));
  box.value = "zhong";
  const writing = follow.write();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(puts, [], "nothing put in while composing");
  box.value = "中文";
  box.dispatchEvent(new dom.window.CompositionEvent("compositionend", { data: "中文" }));
  await writing;
  assert.deepEqual(puts, ["中文"], "the composed words put in");
  follow.stop();
}
{
  // told to follow on during a claim (the other pane kept the right): given up, what was typed said, never put in
  const win = standIn();
  const said = [];
  let gaveUp = 0;
  const puts = [];
  const follow = createFollow({ win, following: true, put: async (text) => puts.push(text), say: (text) => said.push(text), gaveUp: () => (gaveUp += 1) });
  win.fire("pointerdown");
  win.fire("pointerup");
  const box = field();
  box.value = "寅";
  follow.follow();
  assert.deepEqual(said, ["寅"]);
  assert.equal(gaveUp, 1);
  assert.equal(field(), box, "the field takes the keys on");
  assert.equal(follow.claiming(), false);
  assert.equal(follow.following(), true);
  // typed on: the same notice said again, with all of it
  box.value = "寅卯";
  box.dispatchEvent(new dom.window.Event("input"));
  box.value = "寅卯辰";
  box.dispatchEvent(new dom.window.Event("input"));
  assert.deepEqual(said, ["寅", "寅卯", "寅卯辰"], "each key said with all the words before it");
  // the keyboard gone from the page: no more taken, nothing put in
  win.fire("blur");
  assert.equal(field(), null, "the field gone once the keyboard left");
  // asked again at the next press
  win.fire("pointerdown");
  assert.equal(follow.claiming(), true);
  await follow.write();
  assert.deepEqual(puts, [], "nothing typed this time: nothing put in");
  follow.stop();
}
{
  // refused, typed on, then the right after all (a press again, the handover through): all of it put in, the notice taken away
  const win = standIn();
  const said = [];
  let unsaid = 0;
  const puts = [];
  let asked = 0;
  const follow = createFollow({ win, following: true, ask: () => (asked += 1), keep: () => ({ at: 1 }), put: async (...args) => puts.push(args), say: (text) => said.push(text), unsay: () => (unsaid += 1) });
  win.fire("pointerdown");
  win.fire("pointerup");
  field().value = "甲";
  follow.refused();
  field().value = "甲乙";
  field().dispatchEvent(new dom.window.Event("input"));
  assert.deepEqual(said, ["甲", "甲乙"]);
  win.fire("pointerdown");
  assert.equal(asked, 2, "a press again asks again");
  win.fire("pointerup");
  assert.equal(field()?.value, "甲乙", "the keyboard still in the field: the words kept there");
  await follow.write();
  assert.deepEqual(puts, [["甲乙", { at: 1 }, 0, { focused: true }]], "put in at the caret");
  assert.equal(unsaid, 1, "the notice taken away");
  follow.stop();
}
{
  // the right not come within CLAIM_FOR: said (with all typed), the field kept
  const win = standIn();
  const said = [];
  let gaveUp = 0;
  let clock = 1000;
  const follow = createFollow({ win, following: true, say: (text) => said.push(text), gaveUp: () => (gaveUp += 1), now: () => clock });
  win.fire("pointerdown");
  win.fire("pointerup");
  field().value = "迟";
  follow.refused(); // (as the timer would)
  assert.deepEqual([said, gaveUp, Boolean(field())], [["迟"], 1, true]);
  follow.stop();
}
{
  // a press again while the right is on its way (the field unseen, the keyboard left it for the page): the stretch in it ends at its
  // caret, the keys go on at the new one; the keyboard taken back by a key too; write() puts each in in turn, the last with the focus
  const win = standIn();
  const puts = [];
  let caret = 3;
  let asked = 0;
  const follow = createFollow({ win, following: true, ask: () => (asked += 1), keep: () => ({ at: caret, rect: { left: caret * 10, top: 5, height: 20 } }), put: async (...args) => puts.push(args) });
  win.fire("pointerdown");
  win.fire("pointerup");
  const box = field();
  box.value = "甲";
  // the second press: the page's own text took the keyboard (as a real press does: the field takes none)
  const page = doc.getElementById("text");
  page.tabIndex = 0;
  page.focus();
  caret = 9;
  win.fire("pointerdown");
  win.fire("pointerup");
  assert.equal(asked, 1, "asked once");
  assert.equal(field(), box, "the same field");
  assert.equal(doc.activeElement, box, "the keyboard back in it");
  assert.equal(box.value, "", "the stretch before kept apart");
  assert.equal(box.style.left, "90px", "over the new caret");
  box.value = "乙";
  // the keyboard taken from it otherwise, then a key: back in the field, the key never the page's
  page.focus();
  caret = 12;
  const key = win.fire("keydown", { key: "丙", target: page });
  assert.equal(doc.activeElement, box);
  assert.equal(key.stopped, true, "the key the field's alone");
  box.value = "丙";
  assert.deepEqual(follow.typed().map((one) => [one.text, one.kept.at]), [["甲", 3], ["乙", 9], ["丙", 12]]);
  await follow.write();
  assert.deepEqual(puts.map(([text, kept, back, how]) => [text, kept.at, back, how.focused]), [["甲", 3, 0, false], ["乙", 9, 0, false], ["丙", 12, 0, true]], "each at its caret, in turn");
  follow.stop();
}
{
  // adopt: words an earlier page carried, put in at once where the page writes; first where it follows
  const win = standIn();
  const puts = [];
  const writing = createFollow({ win, put: async (text, kept) => puts.push([text, kept?.at]) });
  await writing.adopt([{ text: "旧", kept: { at: 2 }, back: 0 }]);
  assert.deepEqual(puts, [["旧", 2]], "writing: put in at once");
  writing.stop();
  puts.length = 0;
  const following = createFollow({ win, following: true, keep: () => ({ at: 7 }), put: async (text, kept) => puts.push([text, kept?.at]) });
  win.fire("pointerdown");
  win.fire("pointerup");
  field().value = "新";
  await following.adopt([{ text: "旧", kept: { at: 2 }, back: 0 }, { text: "", kept: null, back: 0 }]);
  assert.deepEqual(puts, [], "following: kept");
  await following.write();
  assert.deepEqual(puts, [["旧", 2], ["新", 7]], "the carried words first");
  following.stop();
  // carried to a page that follows with nothing typed in it: the right waited for, not asked for (the workbench tells the page to write
  // them; asked, its pane would take the focus from the pane the reader is in), said where it never comes
  let asks = 0;
  const said = [];
  const idle = createFollow({ win, following: true, ask: () => asks++, say: (text) => said.push(text) });
  await idle.adopt([{ text: "旧", kept: { at: 2 }, back: 0 }]);
  assert.equal(asks, 0, "the right not asked for");
  assert.equal(idle.claiming(), true, "waited for (CLAIM_FOR)");
  idle.refused();
  assert.deepEqual(said, ["旧"], "refused: the carried words said, never kept unseen");
  idle.stop();
}
{
  // going(): nothing of the page's own hears a press, a click or a key; a key that types goes to the field
  const win = standIn();
  const follow = createFollow({ win, following: true });
  follow.going();
  const down = win.fire("pointerdown");
  assert.equal(down.stopped, true, "a press the page's own never hears");
  const click = win.fire("click");
  assert.deepEqual([click.stopped, click.prevented], [true, true], "nor a click (a box checked, a link followed)");
  win.fire("pointerup");
  const arrow = win.fire("keydown", { key: "ArrowLeft" });
  assert.equal(arrow.stopped, true, "nor a key");
  const undo = win.fire("keydown", { key: "z", ctrlKey: true });
  assert.deepEqual([undo.stopped, undo.prevented], [true, true], "a shortcut kept from the browser too");
  assert.ok(field(), "the field takes the keys");
  follow.stop();
  // not going: the page's own hears a press
  const other = standIn();
  const plain = createFollow({ win: other, following: true });
  assert.equal(other.fire("pointerdown").stopped, false);
  plain.stop();
}
{
  // a table's page (field: false): asks, takes no keys of its own; write() with nothing typed puts nothing in
  const win = standIn();
  let asked = 0;
  let puts = 0;
  const follow = createFollow({ win, following: true, field: false, ask: () => (asked += 1), put: async () => (puts += 1) });
  win.fire("pointerdown");
  win.fire("pointerup");
  win.fire("keydown", { key: "a" });
  assert.equal(asked, 1);
  assert.equal(field(), null);
  assert.deepEqual(await follow.write(), { typed: "" });
  assert.equal(puts, 0);
  follow.stop();
}

{
  // a page that writes, shown anew (going): what is typed from then on is the field's, at once where the keyboard is in its text (an
  // input method's or the system's panel puts words in with no key), nothing asked of the workbench; a press: a stretch of its own
  const text = doc.querySelector("#text");
  text.setAttribute("contenteditable", "true");
  text.tabIndex = -1;
  text.focus();
  const win = standIn();
  let asked = 0;
  let at = 1;
  const follow = createFollow({ win, ask: () => (asked += 1), keep: () => ({ at }) });
  assert.equal(win.fire("keydown", { key: "a", target: text }).stopped, false, "a page that writes: its own keys");
  assert.equal(field(), null);
  follow.going();
  assert.ok(field() && doc.activeElement === field(), "the field takes the keyboard as the page goes");
  assert.equal(follow.composing(), false);
  field().dispatchEvent(new dom.window.CompositionEvent("compositionstart"));
  assert.equal(follow.composing(), true, "a word composed in it");
  field().value = "接着打";
  field().dispatchEvent(new dom.window.CompositionEvent("compositionend"));
  assert.equal(follow.composing(), false);
  const down = win.fire("pointerdown", { target: text });
  assert.equal(down.stopped, true, "nothing of the page's own hears the press");
  text.focus();
  at = 5;
  win.fire("pointerup", { target: text });
  assert.equal(win.fire("click", { target: text }).prevented, true, "nor the click");
  field().value = "别处";
  assert.deepEqual(follow.typed().map((one) => [one.text, one.kept.at]), [["接着打", 1], ["别处", 5]], "each where its caret was");
  assert.equal(asked, 0, "the right not asked for");
  assert.equal(follow.claiming(), false);
  follow.stop();
  text.blur();
  // the keyboard elsewhere (a dialog over the page, the pane beside): no field until a key or a press comes here
  const other = createFollow({ win, keep: () => null });
  other.going();
  assert.equal(field(), null, "the keyboard not in the text: left where it is");
  assert.equal(win.fire("keydown", { key: "b" }).stopped, true);
  assert.ok(field(), "a key that types: the field");
  other.stop();
  text.removeAttribute("contenteditable");
  text.removeAttribute("tabindex");
}

// ---------- carryTyped, takeCarried ----------
{
  const map = new Map();
  const store = { getItem: (key) => (map.has(key) ? map.get(key) : null), setItem: (key, value) => map.set(key, value), removeItem: (key) => map.delete(key) };
  carryTyped("doc", { text: "", kept: null, back: 0 }, store);
  assert.equal(map.size, 0, "nothing typed: nothing carried");
  carryTyped("doc", [{ text: "卯", kept: { at: 2, rect: { left: 1 } }, back: 1 }, { text: "辰", kept: { at: 5 }, back: 0 }], store);
  const carried = takeCarried("doc", store);
  assert.deepEqual(carried.map((one) => one.text), ["卯", "辰"], "stretch by stretch");
  assert.deepEqual(carried[0].kept, { at: 2, rect: null, host: null }, "the caret's box not carried (the next page's is its own)");
  assert.equal(carried[0].back, 1);
  assert.equal(takeCarried("doc", store), null, "taken once");
  carryTyped("doc", { text: "巳", kept: null, back: 0 }, store);
  assert.deepEqual(takeCarried("doc", store).map((one) => one.text), ["巳"], "one stretch alone");
  // The order the workbench swaps pages in (ReportView: the next page loaded and started before the one it replaces goes): the next
  // page takes nothing as it starts, the old one carries as it goes, the next takes it as it is told to write.
  const old = createFollow({ win: standIn(), following: true, keep: () => ({ at: 4 }) });
  const puts = [];
  const next = createFollow({ win: standIn(), following: true, put: async (text, kept) => puts.push([text, kept?.at]) });
  assert.equal(takeCarried("doc", store), null, "the next page starts: nothing carried yet");
  // (the old page's field, as a press and a key made it)
  const oldWin = standIn();
  const oldFollow = createFollow({ win: oldWin, following: true, keep: () => ({ at: 4 }) });
  oldWin.fire("pointerdown");
  oldWin.fire("pointerup");
  field().value = "午";
  carryTyped("doc", oldFollow.typed(), store); // its pagehide
  oldFollow.stop();
  await next.adopt(takeCarried("doc", store)); // told to write: split-role write takes what was carried first
  await next.write();
  assert.deepEqual(puts, [["午", 4]], "put in at the old page's caret");
  old.stop();
  next.stop();
  carryTyped("doc", { text: "辰" }, store);
  const raw = JSON.parse(map.get("gallery-split-typed:doc"));
  map.set("gallery-split-typed:doc", JSON.stringify({ ...raw, at: Date.now() - 31000 }));
  const late = [];
  assert.equal(takeCarried("doc", store, (list) => late.push(...list)), null, "past 30 s: none to put in");
  assert.deepEqual(late.map((one) => one.text), ["辰"], "told, to be said");
  assert.equal(map.size, 0, "once");
}

{
  // the source added 甲 at the end of 第二段。, the document view's caret there: after 甲
  const end = changeBetween("第二段。", "第二段。甲");
  assert.equal(placeAfter([end], 4), 5, "a caret where the other pane put words in: after them");
  assert.equal(placeAfter([end], 2), 2, "a caret before the change stays");
  assert.equal(placeAfter([changeBetween("abcdef", "abXcdef")], 6), 7, "a caret after an insertion moves by it");
  assert.equal(placeAfter([changeBetween("abcdef", "abef")], 5), 3, "a caret after a deletion moves back by it");
  assert.equal(placeAfter([changeBetween("abcdef", "abXYef")], 3), 4, "a caret in what was replaced: at the end of what came in");
  assert.equal(placeAfter([], 3), 3, "no change: where it was");
  // a source's lines (text-view/line-edits.mjs): two lines changed, the caret on the line between them and at the end of the second
  const before = "# 甲\n\n第一段。\n\n第二段。\n";
  const after = "# 甲\n\n第一段。右\n\n第二段。左\n";
  const changes = lineEdits(before, after);
  assert.equal(changes.length, 2, "one change for each line");
  assert.equal(after.slice(0, placeAfter(changes, before.indexOf("第二段。") + 4)), "# 甲\n\n第一段。右\n\n第二段。左", "at the end of 第二段。: after 左, the line before moved by 右");
  assert.equal(placeAfter(changes, before.indexOf("\n\n第二段")), after.indexOf("\n\n第二段"), "between the two: moved by the first alone");
}

dom.window.close();
console.log("split-follow: ok");
