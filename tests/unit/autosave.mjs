import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { sectionAfter } from "../../src/editor/components/section/page.mjs";
import { checkLeft, lostKey, pendingKey, readLost, recover, stateKey } from "../../src/editor/page/autosave.mjs";
import { ELEMENT_ID, atomSource, newAtom, newContainer, newHost, serializeInner } from "../../src/editor/page/core.mjs";
import { pack, unpack } from "../../src/editor/page/sync-state.mjs";
import { addBlockIds, commitEdits, hashOf } from "../../src/editor/source.mjs";
import { advance, browser, list, open as openOn, page, play, removeUnit, seal, server, stop, storage } from "./page-harness.mjs";

// Autosave (docs/editor.md, "Autosave", "Crash buffer"): when commits go, what happens when an
// answer is lost or never comes, what the page keeps in the crash buffer, when it may reload by
// itself, and what a page opening on the report does with what another left. The page's side runs
// in jsdom (autosave.mjs over commit.mjs) against the server's (commitEdits), with the network, the
// browser's storage and time played (page-harness.mjs): a commit's answer delivered, held, lost
// after the file was written, or refused as busy; the clock moved by hand.

const SOURCE = page(`  <section class="doc-section" aria-labelledby="a">
    <h2 id="a">第一章</h2>
    <p>甲段落，写的是开头。</p>
    <p>乙段落，写的是中间。</p>
  </section>

  <section class="doc-section" aria-labelledby="b">
    <h2 id="b">第二章</h2>
    <p>丙段落，在第二章。</p>
  </section>
`);

const SECTION_B = /\n\n  <section class="doc-section" aria-labelledby="b"[^>]*>[\s\S]*?<\/section>/;

// A page opened on SOURCE (its own server and storage, unless given), no reload counted yet.
function open(source = SOURCE, { local = storage(), net = server(source), holding, makeRoom } = {}) {
  browser.reloads = 0;
  return openOn(net, local, { holding, makeRoom });
}

play();
try {
  // An answer lost after the file took the commit (the preview server restarted in the middle, say),
  // and the reader writes on in the block it made: the commit goes again as it went, then what was
  // written since. Before, the page built it anew: the server took the block it made already as
  // done, and the words written since never reached the file while the page said all was saved.
  {
    const t = open();
    const focus = sectionAfter(t.section("第一章")).focus;
    focus.textContent = "新段落A";
    t.net.mode = "lose";
    t.change(true);
    await advance();
    assert.ok(t.net.file.includes("新段落A") && t.autosave.state.offline, "written, the answer lost: offline for the page");
    focus.textContent = "新段落A，又写了B";
    t.change();
    await advance(10000);
    assert.deepEqual(t.net.posts[1].body, t.net.posts[0].body, "sent again as it went, its id too");
    assert.ok(t.net.file.includes("新段落A，又写了B"), "and the words written since after it");
    assert.deepEqual(t.conflicts, []);
    assert.ok(t.autosave.state.waiting === 0 && !t.autosave.state.syncing && t.buffer() === null, "nothing left");
    assert.ok(!t.autosave.state.foreign && browser.reloads === 0 && !t.net.posts.some((post) => post.url.includes("/reverted")), "given the answer it had: no one else wrote, nothing to show");
  }

  // The same in an existing paragraph: no conflict of the reader with their own words, and nothing
  // said to have been merged (the file had those words already).
  {
    const t = open();
    const host = t.text("甲段落");
    host.textContent = "甲段落，写的是开头X。";
    t.net.mode = "lose";
    t.change(true);
    await advance();
    host.textContent = "甲段落，写的是开头XY。";
    t.change();
    await advance(10000);
    assert.ok(t.net.file.includes("甲段落，写的是开头XY。"));
    assert.deepEqual(t.conflicts, []);
    const commits = t.net.posts.filter((post) => post.url.includes("/commit"));
    assert.equal(commits.length, 3, "the lost one, sent again, then the rest");
    assert.equal(commits[1].body.texts[0].parts[0].html, "甲段落，写的是开头X。");
  }

  // Busy: tried again as it went, later.
  {
    const t = open();
    t.text("乙段落").textContent = "乙段落（改）。";
    t.net.mode = "busy";
    t.change(true);
    await advance();
    t.net.mode = "deliver";
    await advance(1500);
    assert.ok(t.net.file.includes("乙段落（改）。") && t.autosave.state.waiting === 0);
  }

  // A commit on its way, and the reader puts the page back as it was: the buffer still holds the
  // commit (its answer may never come; the file may have it), and the page then takes it out again.
  // Leaving meanwhile sends nothing more: what is on its way is in the buffer.
  {
    const t = open();
    let release;
    t.net.gate = new Promise((resolve) => (release = resolve));
    const host = t.text("丙段落");
    host.textContent = "丙段落（在途）。";
    t.change(true);
    await advance();
    host.textContent = "丙段落，在第二章。";
    t.change();
    assert.ok(t.buffer()?.sent?.texts?.[0]?.parts[0].html === "丙段落（在途）。", "the commit on its way stays in the buffer");
    t.autosave.leave();
    await advance();
    assert.equal(t.net.posts.length, 1, "leaving sends no second commit while one is on its way");
    t.net.gate = null;
    release();
    await advance(5000);
    assert.ok(t.net.file.includes("<p data-block-id") && t.net.file.includes("丙段落，在第二章。") && !t.net.file.includes("在途"), "then taken out again");
    assert.equal(t.buffer(), null);
  }

  // A block the file refuses (written into a section the Agent deleted meanwhile): held for the
  // reader. The page does not reload over it when the Agent's write comes in, the crash buffer holds
  // it, and its card has the reader's words. Given up (撤销这一块), the page reloads.
  {
    const t = open();
    t.text("丙段落").textContent = "丙段落，在第二章（改）。"; // the section and its blocks get their ids
    t.change(true);
    await advance(3000);
    const box = list(t.document, t.section("第二章"), ["新的一段"]);
    t.net.file = t.net.file.replace(SECTION_B, "");
    t.change(true);
    await advance(3000);
    assert.equal(t.conflicts.length, 1);
    const [conflict] = t.conflicts;
    assert.ok(conflict.kind === "insert" && conflict.key.startsWith("i") && conflict.mine.includes("新的一段"), JSON.stringify({ ...conflict, element: undefined }));
    assert.equal(t.autosave.state.held, 1, "held, as conflicts of text are");
    assert.ok(JSON.stringify(t.buffer()).includes("新的一段"), "in the crash buffer");
    t.autosave.heard("someone-else");
    await advance(10000);
    assert.equal(browser.reloads, 0, "no reload over it");
    box.remove();
    t.commits.resolve(conflict.key, "discard");
    t.change(true);
    await advance(3000);
    assert.equal(browser.reloads, 1, "given up: the page shows the file");
  }

  // A block no commit can carry yet (a new row of columns, one of which holds nothing): the crash
  // buffer keeps its text, and the page does not reload by itself over it. Finished, it goes in.
  {
    const t = open();
    const row = newContainer(t.document, "columns");
    const [left, right] = [newContainer(t.document, "column"), newContainer(t.document, "column")];
    const words = newHost(t.document, "paragraph");
    words.textContent = "子项的文字";
    left.append(words);
    row.append(left, right);
    t.section("第一章").append(row);
    t.change(true);
    await advance(3000);
    assert.equal(t.autosave.state.drafts, 1);
    assert.deepEqual(t.buffer()?.keep, [{ why: "draft", text: "子项的文字" }]);
    t.autosave.heard("someone-else");
    await advance(10000);
    assert.equal(browser.reloads, 0, "no reload over it");
    const other = newHost(t.document, "paragraph");
    other.textContent = "父项";
    right.append(other);
    t.change();
    await advance(10000);
    assert.ok(t.net.file.includes("父项") && t.net.file.includes("子项的文字"));
    assert.equal(browser.reloads, 1, "written: the page shows the file");
  }

  // The check for texts put back (POST /__gallery/edit/reverted) takes a while; the reader changes
  // something meanwhile: no reload then, only once that is saved and the reader pauses.
  {
    const t = open();
    t.text("甲段落").textContent = "甲段落（改）。";
    t.change(true);
    await advance(3000);
    let release;
    t.net.revertGate = new Promise((resolve) => (release = resolve));
    t.autosave.heard("someone-else");
    await advance(2000);
    assert.ok(t.net.posts.some((post) => post.url.includes("/reverted")), "the check is on its way");
    t.text("乙段落").textContent = "乙段落（检查时改）。";
    t.change();
    release();
    t.net.revertGate = null;
    await advance(100);
    assert.equal(browser.reloads, 0, "not while something waits");
    await advance(10000);
    assert.ok(t.net.file.includes("乙段落（检查时改）。"));
    assert.equal(browser.reloads, 1);
  }

  // The crash buffer cannot be written (storage full or blocked): the page says so, once.
  {
    const t = open();
    t.local.failing = true;
    t.net.mode = "offline";
    t.text("甲段落").textContent = "甲段落（存不下）。";
    t.change(true);
    await advance();
    t.text("甲段落").textContent = "甲段落（还是存不下）。";
    t.change();
    await advance(1500);
    assert.deepEqual(t.warnings, ["storage"]);
    assert.ok(t.autosave.state.unstored);
  }
  // Refused, then room made (a plain text page's kept words of a page long closed: text-view/kept.mjs createKeptRoom, the
  // recheck of MF-3, its second round's #5): written again at once, nothing said.
  {
    const local = storage();
    let full = true;
    const made = [];
    const t = open(SOURCE, { local, makeRoom: (key, value) => { made.push(key); full = false; return local.set(key, value); } });
    const set = local.set.bind(local);
    local.set = (key, value) => (full ? false : set(key, value));
    t.net.mode = "offline";
    t.text("甲段落").textContent = "甲段落（腾出地方）。";
    t.change(true);
    await advance(1500);
    assert.deepEqual([t.warnings, made.length > 0, Boolean(t.autosave.state.unstored)], [[], true, false], "room made: stored, no warning");
    assert.ok(local.keys().some((key) => made.includes(key)) && local.get(made[0]).includes("腾出地方"), "the crash buffer written under its key");
  }

  // A block one load committed and the next committed again is one text to the revert check, in the
  // load after: where it started, what it was between and the reader's last words; written back as the
  // second load read it, it is held for the reader with those words.
  {
    const local = storage();
    const net = server(SOURCE);
    browser.reloads = 0;
    const shownAgain = async (t, change) => {
      net.file = change(net.file);
      t.autosave.heard(hashOf(net.file));
      await advance(5000);
      t.autosave.close();
    };
    let t = openOn(net, local);
    t.text("甲段落").textContent = "甲段落（一）。";
    t.change(true);
    await advance(3000);
    await shownAgain(t, (text) => text.replace("丙段落，在第二章。", "丙段落，在第二章（AI）。"));
    t = openOn(net, local);
    const read = net.file;
    t.text("甲段落").textContent = "甲段落（二）。";
    t.change(true);
    await advance(3000);
    await shownAgain(t, (text) => text.replace("丙段落，在第二章（AI）。", "丙段落，在第二章（AI 又改）。"));
    assert.equal(browser.reloads, 2, "shown again twice");
    t = openOn(net, local);
    net.file = read.replace("乙段落，写的是中间。", "乙段落，写的是中间（AI）。");
    t.autosave.heard(hashOf(net.file));
    await advance(5000);
    const asked = net.posts.filter((post) => post.url.includes("/reverted")).at(-1).body.texts;
    assert.deepEqual(asked.map(({ original, earlier, block }) => [original, earlier, block.before]), [["甲段落，写的是开头。", ["甲段落（一）。"], "甲段落（二）。"]], JSON.stringify(asked));
    assert.deepEqual(t.reverts.map(({ theirs, mine }) => [theirs, mine]), [["甲段落（一）。", "甲段落（二）。"]], JSON.stringify(t.reverts));
    t.autosave.close();
  }

  // A block a later load committed back as the first found it is asked of what it was between: an Agent
  // writing back the file it read before puts back what the reader took back, held for them.
  {
    const local = storage();
    const net = server(SOURCE);
    browser.reloads = 0;
    const shownAgain = async (t, change) => {
      net.file = change(net.file);
      t.autosave.heard(hashOf(net.file));
      await advance(5000);
      t.autosave.close();
    };
    let t = openOn(net, local);
    t.text("甲段落").textContent = "甲段落（一）。";
    t.change(true);
    await advance(3000);
    const read = net.file;
    await shownAgain(t, (text) => text.replace("丙段落，在第二章。", "丙段落，在第二章（AI）。"));
    t = openOn(net, local);
    t.text("甲段落").textContent = "甲段落，写的是开头。";
    t.change(true);
    await advance(3000);
    await shownAgain(t, (text) => text.replace("丙段落，在第二章（AI）。", "丙段落，在第二章（AI 又改）。"));
    assert.equal(browser.reloads, 2, "shown again twice, nothing asked");
    t = openOn(net, local);
    net.file = read.replace("乙段落，写的是中间。", "乙段落，写的是中间（AI）。");
    t.autosave.heard(hashOf(net.file));
    await advance(5000);
    assert.deepEqual([t.reverts.map(({ theirs, mine }) => [theirs, mine]), browser.reloads], [[["甲段落（一）。", "甲段落，写的是开头。"]], 2], JSON.stringify(t.reverts));
    t.autosave.close();
  }

  // What the page committed is kept for its next load in the tab when the page goes away too (pagehide: a
  // reload of the reader's, another document opened in a workbench), not only when it is shown again.
  {
    const local = storage();
    const net = server(SOURCE);
    browser.reloads = 0;
    let t = openOn(net, local);
    t.text("甲段落").textContent = "甲段落，人改的。";
    t.change(true);
    await advance(3000);
    t.autosave.leave();
    t.autosave.close();
    t = openOn(net, local);
    net.file = SOURCE.replace("丙段落，在第二章。", "丙段落，在第二章（AI）。"); // the Agent writes back what it read before
    t.autosave.heard(hashOf(net.file));
    await advance(5000);
    assert.deepEqual([t.reverts.map(({ theirs, mine }) => [theirs, mine]), browser.reloads], [[["甲段落，写的是开头。", "甲段落，人改的。"]], 0], JSON.stringify(t.reverts));
    t.autosave.close();
  }

  // A paragraph the reader made and saved, which the Agent then replaced with a picture, as asked (feedback
  // of 2026-11-17: a card came, "Agent 的写入删掉了你这次新建的这一块", the page held behind it): nothing held,
  // the page shows the file. The page of a later load, which took that block from the journal, lists nothing
  // of it either. Taken out with nothing in its place, it is held, as before.
  {
    const local = storage();
    const t = open(SOURCE, { local });
    const net = t.net;
    const added = newHost(t.document, "paragraph");
    added.textContent = "读者写的占位：这里放截图。";
    t.text("甲段落").after(added);
    t.change(true);
    await advance(3000);
    assert.ok(net.file.includes("读者写的占位：这里放截图。"), net.file);
    const placeholder = /\n\s*<p[^>]*>读者写的占位：这里放截图。<\/p>/;
    net.file = net.file.replace(placeholder, '\n    <p><img src="assets/shot.png" alt="截图"></p>');
    t.autosave.heard(hashOf(net.file));
    await advance(5000);
    assert.deepEqual([t.reverts.map((entry) => entry.mine), browser.reloads], [[], 1], "replaced by a picture: nothing held, the page shows the file");
    t.autosave.close();
    // A later load takes the block from the journal of a load that made it (gone away: the reader's reload,
    // another document opened); the Agent replaces it meanwhile, the last of its section.
    const kept = storage();
    const net2 = server(SOURCE);
    browser.reloads = 0;
    let later = openOn(net2, kept);
    const again = newHost(later.document, "paragraph");
    again.textContent = "第二个占位。";
    later.text("乙段落").after(again);
    later.change(true);
    await advance(3000);
    later.autosave.leave();
    later.autosave.close();
    net2.file = net2.file.replace(/\n\s*<p[^>]*>第二个占位。<\/p>/, '\n    <figure><img src="assets/shot.png"><figcaption>第二张图</figcaption></figure>');
    later = openOn(net2, kept);
    later.autosave.opened(new Set());
    await advance(5000);
    assert.ok(net2.posts.some((post) => post.url.includes("/reverted") && post.body.units?.length === 1), "asked of the block the load before made");
    assert.deepEqual([later.reverts.length, readLost(kept, "demo").map((item) => item.text)], [0, []], "the next load, on the Agent's picture: nothing held, nothing listed");
    later.autosave.close();
    // Taken out with nothing in its place by a write from what was read before it was made: held for the reader, as
    // before. By one that saw it (the units beside it with the ids its commit gave them; the feedback of 2026-12-04):
    // the writer's own, nothing held.
    for (const [label, before, held] of [["from before it was made", true, true], ["by a write that saw it", false, false]]) {
      const third = open(SOURCE, { local: storage() });
      browser.reloads = 0;
      const read = third.net.file;
      const made = newHost(third.document, "paragraph");
      made.textContent = "读者写的第三段。";
      third.text("甲段落").after(made);
      third.change(true);
      await advance(3000);
      third.net.file = before ? read.replace("乙段落，写的是中间。", "乙段落，Agent 改的。") : third.net.file.replace(/\n\s*<p[^>]*>读者写的第三段。<\/p>/, "");
      third.autosave.heard(hashOf(third.net.file));
      await advance(5000);
      assert.deepEqual([third.reverts.map((entry) => [entry.gone, entry.mine]), browser.reloads], held ? [[[true, "读者写的第三段。"]], 0] : [[], 1], `taken out, nothing in its place, ${label}: ${held ? "held" : "nothing held, the page shows the file"}`);
      third.autosave.close();
    }
  }

  // An empty paragraph the reader made and saved (Enter at the end of the page), which the Agent's next write of the
  // whole file leaves out (the user's of 2026-11-29: a card each time): nothing of the reader's is lost, nothing held,
  // the page shows the file. A line break alone in it counts as nothing; a formula is something, held as before.
  for (const [label, inner, held] of [["empty", "", false], ["a line break alone", "<br>", false], ["a formula", '<span class="doc-math-inline">\\(x\\)</span>', true]]) {
    const t = open(SOURCE, { local: storage() });
    browser.reloads = 0;
    const read = t.net.file; // the Agent's copy, from before the paragraph was made (a write that saw it takes it out as its own anyway)
    const added = newHost(t.document, "paragraph");
    added.innerHTML = inner;
    t.text("丙段落").after(added);
    t.change(true);
    await advance(3000);
    const before = t.net.file;
    t.net.file = read.replace("甲段落，写的是开头。", "甲段落，Agent 改的。");
    assert.ok(/丙段落，在第二章。<\/p>\n\s*<p data-block-id="[a-z0-9]{8}">/.test(before) && t.net.file !== before, `${label}: saved, then left out by the Agent's write: ${before}`);
    t.autosave.heard(hashOf(t.net.file));
    await advance(5000);
    assert.deepEqual([t.reverts.length, browser.reloads], held ? [1, 0] : [0, 1], `${label}: ${held ? "held for the reader" : "nothing held, the page shows the file"}`);
    t.autosave.close();
  }

  // Someone else writes the file back to a text the page wrote a moment ago, before the page heard of its own writes (an
  // Agent's old copy, read between the reader's two commits): with no word from the server, the page took it for the late
  // word of its own write (OWN_FOR) and the reader's last words went unseen until its next commit (P3a's finding); the
  // server saying the text is no write of its own ("report <version> other") has it asked at once, a card held.
  for (const other of [true, false]) {
    const t = open(addBlockIds(SOURCE).text, { local: storage() });
    const host = t.text("甲段落");
    host.textContent = "甲段落，写的是开头，读者第一次。";
    t.change(true);
    await advance(2000);
    const first = t.net.file;
    host.textContent = "甲段落，写的是开头，读者第一次，又写了第二次。";
    t.change(true);
    await advance(2000);
    assert.ok(t.net.file.includes("又写了第二次") && t.autosave.state.waiting === 0, "both written");
    t.net.file = first; // the old copy: the page's first write, word for word
    t.autosave.heard(hashOf(t.net.file), false, Date.now(), other);
    await advance(500);
    assert.deepEqual(t.reverts.map((entry) => entry.mine), other ? ["甲段落，写的是开头，读者第一次，又写了第二次。"] : [], other ? "said no write of the page's: a card at once" : "with no word, taken for the late word of its own write (as before)");
    t.autosave.close();
  }

  // The word of the file the page opened on, said late (an Agent's write is told its pages once the file has been still a
  // moment, so a page opened on it within that moment hears of it after it opened) and heard while the page's first commit
  // is on its way, or waits to go again (offline): the version the page knew as it heard it. Judged against the version that
  // commit's answer gave, it was taken for an Agent writing the file back as it was: the page shown anew, its undo steps gone
  // (5a-X: packageNewWrites in the folder studio, three runs of four). The revert check is asked once, for the file's version
  // even where it has nothing to ask of (a deletion; packageNewWrites' first commit is a custom block made from "/"): the
  // page's own write is there, a late word, nothing to show.
  for (const how of ["on its way", "offline", "nothing to ask of"]) {
    const t = open(addBlockIds(SOURCE).text, { local: storage() });
    const opening = hashOf(t.net.file);
    let release = null;
    if (how !== "offline") t.net.gate = new Promise((resolve) => (release = resolve));
    else t.net.mode = "offline";
    if (how === "nothing to ask of") removeUnit(t.text("乙段落"));
    else t.text("乙段落").textContent = "乙段落，读者改的。";
    t.change(true);
    await advance();
    assert.ok(how === "offline" ? t.autosave.state.offline : t.net.posts.length === 1, `${how}: the commit waits`);
    t.autosave.heard(opening, false, Date.now(), true);
    if (release) {
      t.net.gate = null;
      release();
    } else t.net.mode = "deliver";
    await advance(10000);
    assert.ok((how === "nothing to ask of" ? !t.net.file.includes("乙段落") : t.net.file.includes("乙段落，读者改的。")) && t.autosave.state.waiting === 0, `${how}: written`);
    assert.deepEqual([t.autosave.state.foreign, browser.reloads, t.reverts.length], [false, 0, 0], `${how}: the late word of the file it opened on is no one else's write, nothing held, the page not shown anew`);
    assert.equal(t.net.posts.filter((post) => post.url.includes("/reverted")).length, 1, `${how}: the revert check asked once`);
    t.autosave.close();
  }
  // Written back so after that commit (its answer lost, the commit sent again: the server's answer kept, the file as the
  // Agent left it), heard while the commit waits to go again: the revert check finds the reader's words put back, a card;
  // 接受 Agent 的 shows the file. (The review of 5a-X: the late word judged by its version alone set nothing to show, and the
  // page stayed on the reader's words, the card decided.)
  {
    const t = open(addBlockIds(SOURCE).text, { local: storage() });
    const read = t.net.file;
    t.text("乙段落").textContent = "乙段落，读者改的。";
    t.net.mode = "lose";
    t.change(true);
    await advance();
    assert.ok(t.net.file.includes("乙段落，读者改的。") && t.autosave.state.offline, "written, the answer lost");
    t.net.file = read; // written back as the page opened on it
    t.autosave.heard(hashOf(read), false, Date.now(), true);
    await advance(10000);
    assert.deepEqual(t.reverts.map((entry) => entry.mine), ["乙段落，读者改的。"], "written back after that commit: the reader's words held, a card");
    assert.equal(browser.reloads, 0, "the card holds the page");
    assert.equal(await t.autosave.decide(t.reverts[0].key, false), true, "接受 Agent 的");
    await advance(10000);
    assert.deepEqual([t.autosave.state.foreign, browser.reloads], [true, 1], "the page shows the file");
    t.autosave.close();
  }
  // The same with nothing for the revert check to ask of (the reader deleted a paragraph; written back with it): nothing
  // held, the page shows the file. (The review of 5a-X: no check was sent, the page went on without the paragraph the file
  // has.)
  {
    const t = open(addBlockIds(SOURCE).text, { local: storage() });
    const read = t.net.file;
    removeUnit(t.text("乙段落"));
    t.net.mode = "lose";
    t.change(true);
    await advance();
    assert.ok(!t.net.file.includes("乙段落") && t.autosave.state.offline, "deleted, the answer lost");
    t.net.file = read;
    t.autosave.heard(hashOf(read), false, Date.now(), true);
    await advance(20000);
    assert.deepEqual([t.autosave.state.foreign, browser.reloads, t.reverts.length], [true, 1, 0], "written back after that commit: the page shows the file");
    t.autosave.close();
  }
  // An older copy written back, the version of the page's own earlier commit (the one the page knew while the next waited to
  // go again): the page shows the file.
  {
    const t = open(addBlockIds(SOURCE).text, { local: storage() });
    t.text("甲段落").textContent = "甲段落，第一次。";
    t.change(true);
    await advance(3000);
    const first = t.net.file;
    t.autosave.heard(hashOf(first)); // its own word
    await advance(100);
    removeUnit(t.text("丙段落"));
    t.net.mode = "lose";
    t.change(true);
    await advance();
    assert.ok(!t.net.file.includes("丙段落") && t.autosave.state.offline, "deleted, the answer lost");
    t.net.file = first; // the Agent writes back the copy it read after the first commit
    t.autosave.heard(hashOf(first), false, Date.now(), true);
    await advance(20000);
    assert.deepEqual([t.autosave.state.foreign, browser.reloads, t.reverts.length], [true, 1, 0], "the older copy written back: the page shows the file");
    t.autosave.close();
  }
  // The file's version answered while the page's next commit waits to go again (written, its answer lost): judged once that
  // commit is answered, by whether it wrote that version. Its own write: a late word, nothing shown. The file written back
  // after it (and no other word of that): someone else's write, the page shows the file.
  for (const back of [false, true]) {
    const t = open(addBlockIds(SOURCE).text, { local: storage() });
    const read = t.net.file;
    let release = null;
    t.net.gate = new Promise((resolve) => (release = resolve));
    removeUnit(t.text("乙段落"));
    t.change(true);
    await advance();
    t.autosave.heard(hashOf(read), false, Date.now(), true);
    let answer = null;
    t.net.revertGate = new Promise((resolve) => (answer = resolve));
    t.net.gate = null;
    release();
    await advance();
    assert.equal(t.net.posts.filter((post) => post.url.includes("/reverted")).length, 1, `${back}: the first commit answered, the revert check asked`);
    removeUnit(t.text("丙段落"));
    t.net.mode = "lose";
    t.change(true);
    await advance();
    assert.ok(!t.net.file.includes("丙段落") && t.autosave.state.offline, `${back}: the next deleted, its answer lost`);
    if (back) t.net.file = read;
    t.net.revertGate = null;
    answer();
    await advance();
    assert.deepEqual([t.autosave.state.foreign, browser.reloads], [false, 0], `${back}: nothing judged while that commit waits`);
    await advance(20000);
    assert.equal(t.autosave.state.waiting, 0, `${back}: sent again, answered`);
    assert.deepEqual([t.autosave.state.foreign, browser.reloads], back ? [true, 1] : [false, 0], back ? "written back after it: the page shows the file" : "its own write: nothing shown");
    t.autosave.close();
  }
  // Someone else wrote another paragraph while that commit was on its way (its answer says so): the late word asks the
  // revert check first, and the check the answer asks then is asked again by it, the answer the late word's: the page shows
  // their write as soon as that is answered (the late word asks as every caller asks: maybeReload after it), not a moment
  // later when the commit's own call to show the file comes round again.
  {
    const t = open(addBlockIds(SOURCE).text, { local: storage() });
    const opening = hashOf(t.net.file);
    let release = null;
    t.net.gate = new Promise((resolve) => (release = resolve));
    t.text("乙段落").textContent = "乙段落，读者改的。";
    t.change(true);
    await advance();
    assert.equal(t.net.posts.length, 1, "the commit is on its way");
    t.net.file = t.net.file.replace("甲段落，写的是开头。", "甲段落，Agent 改的。");
    t.autosave.heard(opening, false, Date.now(), true);
    await advance(2000); // the reader's pause (QUIET) over
    let answer = null;
    t.net.revertGate = new Promise((resolve) => (answer = resolve));
    t.net.gate = null;
    release();
    await advance();
    assert.deepEqual([t.net.posts.filter((post) => post.url.includes("/reverted")).length, browser.reloads], [1, 0], "answered: one check on its way, the page waits for it");
    t.net.revertGate = null;
    answer();
    await advance();
    assert.ok(t.net.file.includes("乙段落，读者改的。") && t.net.file.includes("甲段落，Agent 改的。"), "both in the file");
    assert.deepEqual([t.reverts.length, browser.reloads], [0, 1], "nothing held, the page shows the file with their write once the check is answered");
    await advance(10000);
    assert.equal(browser.reloads, 1, "once");
    t.autosave.close();
  }
  // The everyday case: a commit answered, the next on its way, and the word of the first (the page's own, no `other`) heard
  // meanwhile: its own, as before, no revert check asked (the review of 5a-X: the late word looked at first asked one).
  {
    const t = open(addBlockIds(SOURCE).text, { local: storage() });
    t.text("甲段落").textContent = "甲段落，第一次。";
    t.change(true);
    await advance();
    const first = hashOf(t.net.file);
    let release = null;
    t.net.gate = new Promise((resolve) => (release = resolve));
    t.text("乙段落").textContent = "乙段落，第二次。";
    t.change(true);
    await advance();
    t.autosave.heard(first); // the first commit's own word
    t.net.gate = null;
    release();
    await advance(10000);
    assert.deepEqual([t.autosave.state.foreign, browser.reloads, t.net.posts.filter((post) => post.url.includes("/reverted")).length], [false, 0, 0], "its own word: nothing asked, nothing shown");
    t.autosave.close();
  }

  // The same replacement in two writes far apart (a review, 2026-11-17): the Agent takes the reader's
  // paragraph out (a card, the page held), then puts the picture where it stood. Asked of again, the file no
  // longer puts the paragraph back: the card goes undecided, the page shows the file. Before, a card held was
  // never judged again, the page stayed behind it, and 恢复我的 undid what was asked. A later write that puts
  // nothing in its place leaves the card standing. (A document whose blocks had ids: nothing of the commit that made
  // the paragraph tells the first write saw it, which is a card; in one whose blocks had none, the ids that commit gave
  // the units beside it would, and no card would come: the feedback of 2026-12-04.)
  for (const [label, second, lapses] of [["the picture where it stood", (file) => file.replace(/(<p[^>]*>甲段落[^<]*<\/p>)/, '$1\n    <p><img src="assets/shot.png" alt="截图"></p>'), true], ["a change elsewhere", (file) => file.replace("丙段落，在第二章。", "丙段落，Agent 改了。"), false]]) {
    const t = open(addBlockIds(SOURCE).text, { local: storage() });
    const added = newHost(t.document, "paragraph");
    added.textContent = "读者写的占位：这里放截图。";
    t.text("甲段落").after(added);
    t.change(true);
    await advance(3000);
    assert.ok(t.net.file.includes("读者写的占位：这里放截图。"), t.net.file);
    // (and a word of its own elsewhere: the file as the page opened on it would be the page's own for a moment)
    t.net.file = t.net.file.replace(/\n\s*<p[^>]*>读者写的占位：这里放截图。<\/p>/, "").replace("乙段落，写的是中间。", "乙段落，写的是中间（Agent）。");
    t.autosave.heard(hashOf(t.net.file));
    await advance(5000);
    assert.deepEqual([t.reverts.map((entry) => [entry.gone, entry.mine]), browser.reloads], [[[true, "读者写的占位：这里放截图。"]], 0], `${label}: taken out first: a card, the page held`);
    t.net.file = second(t.net.file);
    t.autosave.heard(hashOf(t.net.file));
    await advance(15000); // the second write one of a burst with the first: shown once the file is still
    assert.deepEqual([t.lapsed, browser.reloads], lapses ? [[t.reverts[0].key], 1] : [[], 0], `${label}: ${lapses ? "the card gone, the page shows the file" : "the card stands"}`);
    t.autosave.close();
  }

  // A card held for a text the file, asked of again for a later write, no longer puts back goes undecided too (the feedback of
  // 2026-12-04: the Agent's tool wrote the file again while the cards stood; they went on saying the file held what it no longer
  // did, 恢复我的 could only fail, and 接受 Agent 的 showed the page as the file was by then, empty): the file holding the reader's
  // words again, the card goes and nothing is listed; holding other words, or no such block, the card goes and the reader's
  // words are listed, as what a page could not put back; either way the page shows the file.
  // (The later writes start from the file as the reader's commit left it, its ids in it, as the Agent's tool keeps a copy of it.)
  for (const [label, later, listedToo] of [["the reader's words written back", (file) => file.replace("丙段落，在第二章。", "丙段落，在第二章（AI 三）。"), false], ["the block taken out of the document", (file) => file.replace(/\n\s*<p[^>]*>甲段落[^<]*<\/p>/, ""), true], ["other words", (file) => file.replace("甲段落，人改的。", "甲段落，Agent 第三版。"), true]]) {
    const local = storage();
    const t = open(SOURCE, { local });
    browser.reloads = 0;
    const read = t.net.file;
    t.text("甲段落").textContent = "甲段落，人改的。";
    t.change(true);
    await advance(3000);
    const written = t.net.file;
    t.net.file = read.replace("丙段落，在第二章。", "丙段落，在第二章（AI）。"); // written back from what the Agent read before
    t.autosave.heard(hashOf(t.net.file));
    await advance(5000);
    assert.deepEqual(t.reverts.map(({ mine }) => mine), ["甲段落，人改的。"], `${label}: a card first`);
    t.net.file = later(written);
    assert.ok(t.net.file !== read.replace("丙段落，在第二章。", "丙段落，在第二章（AI）。"), `${label}: written again`);
    t.autosave.heard(hashOf(t.net.file));
    await advance(15000);
    const words = readLost(local, "demo").filter((item) => item.why === "reverted").map((item) => item.html ?? item.text);
    assert.deepEqual([t.lapsed, browser.reloads, words], [[t.reverts[0].key], 1, listedToo ? ["甲段落，人改的。"] : []], `${label}: the card gone, the page shows the file${listedToo ? ", the reader's words listed" : ""}`);
    t.autosave.close();
    if (listedToo) continue;
    // The file holding the reader's words, the text stays asked of: the old copy written back once more is a card again in
    // the page shown anew (the review of 2026-12-04: forgotten as 接受 Agent 的 forgets it, no card, nothing listed).
    const next = openOn(t.net, local);
    next.autosave.opened(new Set());
    await advance(1000);
    t.net.file = read.replace("丙段落，在第二章。", "丙段落，在第二章（AI 四）。");
    next.autosave.heard(hashOf(t.net.file));
    await advance(5000);
    assert.deepEqual(next.reverts.map(({ mine }) => mine), ["甲段落，人改的。"], `${label}: put back once more, a card again`);
    next.autosave.close();
  }

  // A card for a text the reader commits again while it stands (typing in that block: the commit merges the new words with
  // the file's, the put back merged in) stays, showing the words it was raised for, never withdrawn as one the file holds as
  // committed (the review of 2026-12-04: withdrawn with nothing said, those words nowhere).
  {
    const local = storage();
    const t = open(SOURCE, { local });
    browser.reloads = 0;
    const read = t.net.file;
    t.text("甲段落").textContent = "甲段落，人改的。";
    t.change(true);
    await advance(3000);
    t.net.file = read.replace("丙段落，在第二章。", "丙段落，在第二章（AI）。");
    t.autosave.heard(hashOf(t.net.file));
    await advance(5000);
    assert.deepEqual(t.reverts.map(({ mine }) => mine), ["甲段落，人改的。"], "a card first");
    t.text("甲段落").textContent = "再甲段落，人改的。";
    t.change(true);
    await advance(8000);
    assert.deepEqual([t.lapsed, t.reverts.length, browser.reloads], [[], 1, 0], `typed on in that block: the card stays ${t.net.file.match(/<p[^>]*>[^<]*甲段落[^<]*<\/p>/)?.[0]}`);
    t.autosave.close();
  }

  // How many revert checks a page asked, what it holds for the reader of them, and what it listed.
  const questions = (net) => net.posts.filter((post) => post.url.includes("/reverted")).length;
  const putBack = (t) => t.reverts.map(({ theirs, mine }) => [theirs, mine]);
  const listedWords = (t) => readLost(t.local, "demo").filter((item) => item.why === "reverted").map((item) => item.text);

  // The page asks of what it committed right before it shows someone else's write, about the file as it
  // is then; an Agent's write of the whole file from what it read before, landing after that answer and
  // before the page shown again is served, is the file that page opens on, which it never hears of as a
  // write (the version it was served). It asks at once (opened) of what the load before it committed, kept
  // with the version that load last knew: the text put back held for the reader, the block that load
  // made and the write took out listed with its words (fuzz seed 4102's timing; the scenario
  // agentRevertAtReload). The same where the page went away (the reader's reload, another document opened,
  // the document opened again in another tab: the journal in localStorage, by tab): opened on another
  // version than the page before last knew, what it kept is asked of at once; on the very version, nothing
  // is asked. A block an earlier load made is asked of as long as the page shows it, in every load after.
  {
    // A load that commits a text and a block it made, then hears of an Agent's write that puts nothing back
    // and is shown again: its server, its storage.
    const shownAgain = async () => {
      const local = storage();
      const net = server(SOURCE);
      browser.reloads = 0;
      const t = openOn(net, local);
      t.text("甲段落").textContent = "甲段落，人改的。";
      const added = newHost(t.document, "paragraph");
      added.textContent = "读者新写的一段";
      t.text("乙段落").after(added);
      t.change(true);
      await advance(3000);
      assert.ok(net.file.includes("甲段落，人改的。") && net.file.includes("读者新写的一段"), net.file);
      net.file = net.file.replace("丙段落，在第二章。", "丙段落，在第二章（AI）。");
      t.autosave.heard(hashOf(net.file));
      await advance(5000);
      assert.deepEqual([t.reverts.length, browser.reloads], [0, 1], "nothing put back: shown again");
      t.autosave.close();
      return { local, net };
    };
    const STALE = SOURCE.replace("丙段落，在第二章。", "丙段落，在第二章（AI 重写）。"); // what the Agent read before the reader's edits, with a change of its own
    {
      // The Agent's write from what it read before the reader's edits lands as the page is shown again.
      const { local, net } = await shownAgain();
      net.file = STALE;
      const t = openOn(net, local);
      t.autosave.opened();
      await advance(5000);
      assert.deepEqual(putBack(t), [["甲段落，写的是开头。", "甲段落，人改的。"]], `the text put back held: ${JSON.stringify(t.reverts)}`);
      assert.ok(listedWords(t).some((text) => text.includes("读者新写的一段")) && t.listed === 1, `the block taken out listed: ${JSON.stringify(readLost(t.local, "demo"))}`);
      assert.deepEqual([browser.reloads, t.autosave.state.held], [1, 1], "the page waits for the reader");
      t.autosave.close();
    }
    {
      // Shown again on the very file it asked of: nothing to ask. Gone away (the reader's reload), the file the
      // same: nothing asked again. Gone away, the Agent's write from what it read before landing meanwhile: the
      // next page asks at once, the text a card, the block the first load made (shown by the second, asked of
      // as long as it is) listed.
      const { local, net } = await shownAgain();
      const asked = questions(net);
      let t = openOn(net, local);
      t.autosave.opened();
      await advance(3000);
      assert.equal(questions(net), asked, "opened on the file asked of: no question");
      t.autosave.leave();
      t.autosave.close();
      t = openOn(net, local);
      t.autosave.opened(new Set());
      await advance(3000);
      assert.deepEqual([questions(net), t.reverts.length, t.listed], [asked, 0, 0], "the reader's reload, the file as that page knew it: no question");
      t.autosave.leave();
      t.autosave.close();
      net.file = STALE; // written back from what the Agent read before, the page gone
      t = openOn(net, local);
      t.autosave.opened(new Set());
      await advance(5000);
      assert.equal(questions(net), asked + 1, "the file another: asked at once");
      assert.deepEqual(putBack(t), [["甲段落，写的是开头。", "甲段落，人改的。"]], `the text put back held: ${JSON.stringify(t.reverts)}`);
      assert.ok(listedWords(t).some((text) => text.includes("读者新写的一段")) && t.listed === 1, `the block two loads back made listed: ${JSON.stringify(readLost(t.local, "demo"))}`);
      assert.deepEqual([browser.reloads, t.autosave.state.held], [1, 1], "the page waits for the reader");
      t.autosave.close();
    }
    {
      // The document opened again in another tab: what a tab still open kept is its own; a tab gone, its
      // departure is taken and asked of.
      const { local, net } = await shownAgain();
      let t = openOn(net, local);
      t.autosave.opened();
      await advance(3000);
      t.autosave.leave();
      t.autosave.close();
      net.file = STALE;
      const asked = questions(net);
      t = openOn(net, local, { tab: "other" });
      t.autosave.opened(new Set(["tab"]));
      await advance(5000);
      assert.deepEqual([questions(net), t.reverts.length], [asked, 0], "the tab that kept it still open: not this page's to ask");
      t.autosave.close();
      t = openOn(net, local, { tab: "third" });
      t.autosave.opened(new Set());
      await advance(5000);
      assert.deepEqual(putBack(t), [["甲段落，写的是开头。", "甲段落，人改的。"]], `that tab gone: asked of in the new one, the text held: ${JSON.stringify(t.reverts)}`);
      assert.ok(listedWords(t).some((text) => text.includes("读者新写的一段")), "and the block listed");
      t.autosave.close();
    }
  }

  // A list the reader made, its item made with it, gone from the file written back while the page was away:
  // listed once, the item's words among the list's (it went with it, as one card decides both on the page).
  {
    const local = storage();
    const net = server(SOURCE);
    browser.reloads = 0;
    let t = openOn(net, local);
    list(t.document, t.section("第一章"), ["读者的条目"]);
    t.change(true);
    await advance(3000);
    assert.ok(net.file.includes("读者的条目"), net.file);
    t.autosave.leave();
    t.autosave.close();
    net.file = SOURCE;
    t = openOn(net, local);
    t.autosave.opened(new Set());
    await advance(5000);
    assert.deepEqual(listedWords(t), ["读者的条目"], `listed once: ${JSON.stringify(readLost(t.local, "demo"))}`);
    t.autosave.close();
  }

  // Two tabs' pages edit one text in turn: the page taking both their journals puts the texts in the order
  // they were committed, not the order it took them (its own tab's first, others' once it knows which are
  // gone) nor the order the pages went away. The reader's latest words, in the file, are no one's revert:
  // nothing held, at its opening nor at an Agent's later write elsewhere.
  {
    const local = storage();
    const net = server(SOURCE);
    browser.reloads = 0;
    const x = openOn(net, local, { tab: "x" });
    x.text("甲段落").textContent = "甲段落B。";
    x.change(true);
    await advance(3000);
    const y = openOn(net, local, { tab: "y" });
    y.text("甲段落").textContent = "甲段落C。";
    y.change(true);
    await advance(3000);
    assert.ok(net.file.includes("甲段落C。"), net.file);
    y.autosave.leave(); // the reader's F5 in tab y, tab x still open
    y.autosave.close();
    await advance(1000);
    const y2 = openOn(net, local, { tab: "y" });
    y2.autosave.opened(new Set(["x"]));
    await advance(3000);
    x.autosave.leave(); // tab x closed, after tab y went away the first time
    x.autosave.close();
    await advance(1000);
    y2.autosave.leave(); // F5 again
    y2.autosave.close();
    const y3 = openOn(net, local, { tab: "y" });
    y3.autosave.opened(new Set());
    await advance(5000);
    assert.deepEqual([putBack(y3), y3.listed], [[], 0], `the reader's latest words: nothing held ${JSON.stringify(y3.reverts)}`);
    net.file = net.file.replace("丙段落，在第二章。", "丙段落（AI 改）。");
    y3.autosave.heard(hashOf(net.file));
    await advance(5000);
    assert.deepEqual(putBack(y3), [], `nor at an Agent's write elsewhere: ${JSON.stringify(y3.reverts)}`);
    y3.autosave.close();
  }

  // A page done with before it heard which tabs are open (a workbench showing it again at once: the
  // page heard a write right after it connected), or going to be shown again, takes no other tab's journal:
  // the page shown next does, and asks of it. One whose write the reader asked for failed takes it then.
  {
    const gone = async () => {
      const local = storage();
      const net = server(SOURCE);
      browser.reloads = 0;
      const x = openOn(net, local, { tab: "x" });
      x.text("甲段落").textContent = "甲段落，人改的。";
      x.change(true);
      await advance(3000);
      x.autosave.leave();
      x.autosave.close(); // tab x closed
      net.file = SOURCE.replace("丙段落，在第二章。", "丙段落，在第二章（AI 重写）。"); // the Agent's write from what it read before
      return { local, net };
    };
    {
      const { local, net } = await gone();
      const y = openOn(net, local, { tab: "y" });
      y.autosave.close(); // the workbench's reloader
      y.autosave.opened(new Set());
      const y2 = openOn(net, local, { tab: "y" });
      y2.autosave.opened(new Set());
      await advance(5000);
      assert.deepEqual(putBack(y2), [["甲段落，写的是开头。", "甲段落，人改的。"]], `closed first: the next page asks ${JSON.stringify(y2.reverts)}`);
      y2.autosave.close();
    }
    {
      const { local, net } = await gone();
      const y = openOn(net, local, { tab: "y" });
      y.autosave.heard(hashOf(net.file + " ")); // a write: shown again by itself, at once
      await advance(100);
      assert.ok(browser.reloads > 0 && y.autosave.state.reloading, "shown again");
      y.autosave.opened(new Set());
      y.autosave.leave(); // pagehide
      y.autosave.close();
      const y2 = openOn(net, local, { tab: "y" });
      y2.autosave.opened(new Set());
      await advance(5000);
      assert.deepEqual(putBack(y2), [["甲段落，写的是开头。", "甲段落，人改的。"]], `going to be shown again: the next page asks ${JSON.stringify(y2.reverts)}`);
      y2.autosave.close();
    }
    {
      const { local, net } = await gone();
      const y = openOn(net, local, { tab: "y" });
      const shown = await y.autosave.showOwn(async () => {
        y.autosave.opened(new Set()); // heard which tabs are open meanwhile
        return false;
      });
      await advance(5000);
      assert.deepEqual([shown, putBack(y)], [false, [["甲段落，写的是开头。", "甲段落，人改的。"]]], `the reader's write failed: asked then ${JSON.stringify(y.reverts)}`);
      y.autosave.close();
    }
  }

  // A block one tab's page made, deleted by the reader in another tab's page that did not take its journal
  // (open before that tab went away): the reader's own deletion. Nothing is listed when a later page takes
  // that journal.
  {
    const local = storage();
    const net = server(SOURCE);
    browser.reloads = 0;
    const x = openOn(net, local, { tab: "x" });
    const added = newHost(x.document, "paragraph");
    added.textContent = "读者新写的一段";
    x.text("乙段落").after(added);
    x.change(true);
    await advance(3000);
    const y = openOn(net, local, { tab: "y" });
    y.autosave.opened(new Set(["x"]));
    await advance(1000);
    x.autosave.leave();
    x.autosave.close(); // tab x closed
    removeUnit(y.text("读者新写的一段"));
    y.change(true);
    await advance(3000);
    assert.ok(!net.file.includes("读者新写的一段"), "deleted");
    y.autosave.leave(); // F5
    y.autosave.close();
    const y2 = openOn(net, local, { tab: "y" });
    y2.autosave.opened(new Set());
    await advance(5000);
    assert.deepEqual([listedWords(y2), y2.listed, y2.reverts.length], [[], 0, 0], `the reader's own deletion: nothing listed ${JSON.stringify(readLost(local, "demo"))}`);
    y2.autosave.close();
  }

  // The reader's own words on their way as the page goes (the crash buffer, the last try), an undo back to
  // what the text was before the reader's saved edit: the next page, opening on the file that try wrote,
  // does not take it for someone else's (the journal takes the unsent text as committed); nothing held.
  {
    const local = storage();
    const net = server(SOURCE);
    browser.reloads = 0;
    let t = openOn(net, local);
    t.text("甲段落").textContent = "甲段落，人改的。";
    t.change(true);
    await advance(3000);
    t.text("甲段落").textContent = "甲段落，写的是开头。"; // undone, not saved yet
    t.change();
    t.autosave.leave(); // the last try goes
    t.autosave.close();
    await advance(100);
    assert.ok(net.file.includes("甲段落，写的是开头。"), "the last try wrote it");
    t = openOn(net, local);
    t.autosave.opened(new Set());
    await advance(5000);
    assert.deepEqual([t.reverts.length, t.listed], [0, 0], `the reader's own undo: nothing held ${JSON.stringify(t.reverts)}`);
    t.autosave.close();
  }

  // A write the reader asked for (撤回 of the Agent's changes: showOwn), the version it wrote told: the page
  // shown again on it asks nothing; an Agent's write landing before that page is served is asked of there.
  {
    const ownWrite = async () => {
      const local = storage();
      const net = server(SOURCE);
      browser.reloads = 0;
      const t = openOn(net, local);
      t.text("甲段落").textContent = "甲段落，人改的。";
      t.change(true);
      await advance(3000);
      const shown = await t.autosave.showOwn(async () => {
        net.file = net.file.replace("丙段落，在第二章。", "丙段落（撤回后）。");
        return hashOf(net.file);
      });
      assert.ok(shown && browser.reloads === 1, "shown again after the reader's write");
      t.autosave.close();
      return { local, net };
    };
    {
      const { local, net } = await ownWrite();
      const asked = questions(net);
      const t = openOn(net, local);
      t.autosave.opened(new Set());
      await advance(3000);
      assert.equal(questions(net), asked, "on the version it wrote: no question");
      t.autosave.close();
    }
    {
      const { local, net } = await ownWrite();
      net.file = SOURCE.replace("丙段落，在第二章。", "丙段落，在第二章（AI 重写）。");
      const t = openOn(net, local);
      t.autosave.opened(new Set());
      await advance(5000);
      assert.deepEqual(putBack(t), [["甲段落，写的是开头。", "甲段落，人改的。"]], `a write landing before the page shown again: asked of, held ${JSON.stringify(t.reverts)}`);
      t.autosave.close();
    }
  }

  // Typed while a write the reader asked for is on its way (showOwn), the page shown again right after it: in the crash buffer,
  // which the next page sends. Until 0.5.5 the buffer was taken away as the page went, the words with it, nothing said.
  {
    const t = open();
    const shown = await t.autosave.showOwn(async () => {
      t.net.file = t.net.file.replace("丙段落，在第二章。", "丙段落（撤回后）。");
      t.text("乙段落").textContent = "乙段落，撤回还没回来时打的字。";
      t.change();
      return hashOf(t.net.file);
    });
    t.autosave.close(); // a workbench's page stores nothing more once it goes
    assert.ok(shown && browser.reloads === 1, "shown again after the reader's write");
    assert.ok(!t.net.file.includes("打的字"), "not in the file yet");
    const result = await recover({ map: t.map, storage: t.local, keys: [pendingKey("demo", "tab")] });
    assert.ok(result.sent && t.net.file.includes("乙段落，撤回还没回来时打的字。") && t.net.file.includes("丙段落（撤回后）。"), `typed meanwhile: sent by the next page ${JSON.stringify(result)}`);
  }

  // The live-reload channel announces the versions the page's commits wrote, a little later: those
  // are its own. Someone writing the file back to one of them later is someone else's write.
  {
    const t = open();
    t.text("甲段落").textContent = "甲段落（一）。";
    t.change(true);
    await advance(3000);
    const first = hashOf(t.net.file);
    t.text("甲段落").textContent = "甲段落（二）。";
    t.change(true);
    await advance(1000);
    t.autosave.heard(first); // late, for the first commit
    await advance(3000);
    assert.ok(!t.autosave.state.foreign && browser.reloads === 0, "a late word of its own write");
    await advance(10000);
    t.net.file = t.net.file.replace("甲段落（二）。", "甲段落（一）。"); // someone puts the first one back
    t.autosave.heard(hashOf(t.net.file));
    await advance(3000);
    // What the page committed as it was between, held for the reader before the page shows it.
    assert.ok(t.autosave.state.foreign && browser.reloads === 0 && t.reverts.length === 1 && t.reverts[0].theirs === "甲段落（一）。", "written back to an old version of its own: someone else's write, which put the second back");
    await t.autosave.decide(t.reverts[0].key, false);
    await advance(3000);
    assert.equal(browser.reloads, 1, "the file kept, the page shows it");
  }

  // What holds off the page's being shown again for someone else's write (仍然调整 just written over theirs,
  // its undo the reader's to take: editor.mjs keepsOverwrite) does not hold off a showing the page asks for
  // itself (保留 Agent 的, a package changed: reloadSoon), which the reader's writes would wait behind unsaved.
  {
    const t = open(SOURCE, { holding: (asked) => !asked });
    t.autosave.heard("someone-else");
    await advance(10000);
    assert.equal(browser.reloads, 0, "someone else's write: held off");
    t.autosave.reloadSoon();
    await advance(3000);
    assert.equal(browser.reloads, 1, "asked for by the page: shown");
  }

  // Asked again with nothing changed, the page's changes are not looked for again (collect gives the
  // answer it gave), the crash buffer is not written again and a flush builds nothing: a page that is
  // left asked three to five times in a row, each a pass over every block. Whatever changes since is
  // looked for anew: a word typed (stored as the page goes, counted or not), an answer taken in, a
  // decision on a conflict.
  {
    const t = open();
    const host = t.text("甲段落");
    host.textContent = "甲段落（一）。";
    t.change(true);
    await advance(3000);
    assert.ok(t.net.file.includes("甲段落（一）。") && t.autosave.state.waiting === 0);
    const collected = t.commits.collect();
    assert.equal(t.commits.collect(), collected, "nothing changed: the answer it gave");
    let writes = 0; // of the crash buffer (what the page committed goes to its journal as it goes, besides)
    const set = t.local.set.bind(t.local);
    t.local.set = (key, value) => (writes += key.endsWith(":journal") ? 0 : 1, set(key, value));
    let builds = 0;
    const build = t.commits.build;
    t.commits.build = (options) => (builds += 1, build(options));
    // As a page that is left does: the last keystrokes counted, a flush, the buffer; then pagehide.
    t.change();
    assert.equal(await t.autosave.flush(), "nothing");
    t.autosave.store();
    t.autosave.leave();
    assert.deepEqual({ writes, builds, posts: t.net.posts.length }, { writes: 0, builds: 0, posts: 1 }, "nothing stored, built or sent again");
    host.textContent = "甲段落（离开前）。"; // typed as the page goes, not counted yet
    assert.notEqual(t.commits.collect(), collected, "a word typed: looked for anew");
    t.autosave.leave();
    assert.ok(writes > 0 && t.buffer()?.request?.texts?.[0]?.parts[0].html === "甲段落（离开前）。", "stored as the page goes");
    t.change();
    await advance(3000);
    assert.ok(t.net.file.includes("甲段落（离开前）。") && t.buffer() === null && builds > 0, "and committed: the buffer goes");
    const after = t.commits.collect();
    t.commits.resolve("b0", "forget"); // a decision on a conflict: what is held back, the baselines
    assert.notEqual(t.commits.collect(), after, "a decision: looked for anew");
  }

  // Editing a text node changes the collected words. A damaged mark, even in the same
  // batch of mutations, must still be rewritten from the element's identity.
  {
    const t = open();
    const host = t.text("甲段落");
    const id = host.getAttribute("data-ge-block");
    const before = t.commits.collect();
    host.firstChild.appendData("一");
    const typed = t.commits.collect();
    assert.notEqual(typed, before);
    assert.ok(t.commits.build().request.texts[0].parts[0].html.endsWith("一"));
    host.firstChild.appendData("二");
    host.removeAttribute("data-ge-block");
    await Promise.resolve();
    host.firstChild.appendData("三");
    assert.ok(t.commits.build().request.texts[0].parts[0].html.endsWith("一二三"));
    assert.equal(host.getAttribute("data-ge-block"), id);
  }

  // ---------- what a page left ----------
  const left = (build) => {
    const t = open();
    build(t);
    return t.commits.build().request;
  };
  const leave = (local, entry) => local.set(pendingKey("demo", "gone"), JSON.stringify({ v: 2, time: 1, sent: null, request: null, keep: [], ...entry }));
  const map = { slug: "demo", version: hashOf(SOURCE), token: "token" };

  // A large page, and storage that refuses its optional snapshot. A second edit takes
  // only the ordinary recovery path: every word still goes to the buffer and is recovered
  // even if the reply to the first write was lost and the tab disappeared. On a
  // large Markdown page the same recovery must work without making a first copy.
  for (const markdown of [false, true]) {
    const t = markdown ? open(page("<p>甲段落，写的是开头。</p>" + "<p>文字</p>".repeat(1000))) : open();
    if (markdown) t.map.profile = "markdown";
    const key = stateKey("demo", "tab");
    const set = t.local.set.bind(t.local);
    let refused = 0;
    t.local.set = (name, value) => {
      if (name !== key) return set(name, value);
      assert.ok(value.length > 5 * 2 ** 20);
      refused++;
      return false;
    };
    t.map.blocks[0].extra = "x".repeat(5 * 2 ** 20);
    const host = t.text("甲段落");
    t.net.mode = "lose";
    host.firstChild.appendData("先写");
    t.change(true);
    await advance();
    assert.ok(t.net.file.includes("先写") && t.autosave.state.offline);
    t.autosave.store();
    host.firstChild.appendData("再写");
    t.change();
    t.autosave.leave();
    t.autosave.close();
    assert.equal(refused, markdown ? 0 : 1, "no repeated write of a snapshot known to exceed the quota");
    assert.equal(t.local.get(key), null);
    assert.ok(t.buffer().page.some((words) => words.includes("先写再写")));
    t.net.mode = "deliver";
    const result = await recover({ map, storage: t.local, keys: [pendingKey("demo", "tab")] });
    assert.ok(result.sent && !result.lost);
    assert.equal(t.net.file.split("先写再写").length, 2);
  }

  // The server busy (or failing): the buffer stays for the next page.
  {
    const local = storage();
    leave(local, { request: left((t) => { t.text("甲段落").textContent = "甲段落（留下的）。"; }) });
    browser.route = server(SOURCE);
    browser.route.mode = "busy";
    const result = await recover({ map, storage: local, keys: [pendingKey("demo", "gone")] });
    assert.ok(!result.sent && local.get(pendingKey("demo", "gone")) !== null && readLost(local, "demo").length === 0, JSON.stringify(result));
  }

  // A block the file no longer has a place for, and a text both changed: listed (lostKey), with the
  // reader's words, before the buffer goes; what the file took is in.
  {
    const t = open();
    for (const words of ["甲段落", "乙段落", "丙段落"]) t.text(words).textContent = `${words}（一）。`; // the blocks get their ids
    t.change(true);
    await advance(3000);
    list(t.document, t.section("第二章"), ["留下的新列表"]);
    t.text("甲段落").textContent = "甲段落（留下的）。";
    t.text("乙段落").textContent = "乙段落（读者）。";
    const local = storage();
    leave(local, { request: { ...t.commits.build().request, known: null }, keep: [{ why: "draft", text: "没写完的折叠块" }] });
    const file = t.net.file;
    browser.route = server(SOURCE);
    browser.route.file = file.replace("乙段落（一）。", "乙段落（AI）。").replace(SECTION_B, "");
    const result = await recover({ map, storage: local, keys: [pendingKey("demo", "gone")] });
    assert.ok(result.sent && browser.route.file.includes("甲段落（留下的）。"), JSON.stringify(readLost(local, "demo")));
    const lost = readLost(local, "demo");
    assert.deepEqual(lost.map((item) => item.why).sort(), ["changed", "draft", "insert"]);
    assert.ok(lost.some((item) => item.html?.includes("留下的新列表")) && lost.some((item) => item.html?.includes("（读者）")));
    assert.equal(local.get(pendingKey("demo", "gone")), null, "then the buffer goes");
    assert.equal(local.get(lostKey("demo")) !== null, true);
  }

  // A commit whose answer never came, and the reader went on: the first goes again as it went, the
  // rest goes on from what it wrote. A text changed since goes in; so does what was written since in
  // a block it made (an edit of that block), and that block moved since moves. Blocks added into
  // one it made have no start the file knows: listed.
  {
    const t = open();
    const focus = sectionAfter(t.section("第一章")).focus;
    focus.textContent = "新段落A";
    const host = t.text("甲段落");
    host.textContent = "甲段落X。";
    const box = list(t.document, t.section("第二章"), ["新项"]);
    const sent = { ...t.commits.build().request, known: null };
    focus.textContent = "新段落A，又写了B";
    host.textContent = "甲段落XY。";
    t.section("第二章").querySelector(":scope > p").before(box);
    const request = { ...t.commits.build().request, known: null };
    for (const written of [true, false]) {
      const local = storage();
      leave(local, { sent, request });
      browser.route = server(SOURCE);
      if (written) browser.route.file = commitEdits({ current: SOURCE, ...sent, opening: SOURCE, seal }).text;
      const result = await recover({ map, storage: local, keys: [pendingKey("demo", "gone")] });
      assert.ok(result.sent, JSON.stringify(result));
      const file = browser.route.file;
      assert.ok(file.includes("甲段落XY。"), `${written}: the text written since goes in`);
      assert.ok(file.includes(">新段落A，又写了B</p>"), `${written}: and what was written since in the block it made: ${file}`);
      assert.ok(file.indexOf(">新项</li>") < file.indexOf("丙段落"), `${written}: the list it made, moved since, moved`);
      assert.deepEqual(readLost(local, "demo"), [], `${written}: nothing listed`);
    }
    focus.after(focus.cloneNode(false));
    focus.nextSibling.textContent = "后加的一段";
    const more = { ...t.commits.build().request, known: null };
    const local = storage();
    leave(local, { sent, request: more });
    browser.route = server(SOURCE);
    await recover({ map, storage: local, keys: [pendingKey("demo", "gone")] });
    const lost = readLost(local, "demo");
    assert.ok(lost.length === 1 && lost[0].why === "rebase" && lost[0].html.includes("后加的一段"), `a block added into one it made: listed: ${JSON.stringify(lost)}`);
  }

  // A page going away with a commit whose answer it never learned keeps what it knew, and itself:
  // the next page takes that up, takes in the answer and finds the rest as the page would have
  // (recover: rehydrate). Blocks added into a section that commit made, and blocks put in another
  // order, which rebase could only list, go in as they stand; nothing is listed.
  {
    const t = open();
    const focus = sectionAfter(t.section("第一章")).focus;
    focus.textContent = "新段落A";
    t.net.mode = "lose";
    t.change(true);
    await advance();
    assert.ok(t.net.file.includes("新段落A") && t.autosave.state.offline, "written, the answer lost");
    const added = newHost(t.document, "paragraph");
    added.textContent = "后加的一段";
    focus.after(added);
    const second = t.section("第二章");
    second.append(list(t.document, second, ["新项"]));
    second.querySelector(":scope > p").before(second.querySelector(":scope > ul"));
    t.change(true);
    t.autosave.leave();
    t.autosave.close();
    assert.ok(t.local.get(stateKey("demo", "tab")), "what the page knew is kept with the buffer");
    t.net.mode = "deliver";
    const result = await recover({ map, storage: t.local, keys: [pendingKey("demo", "tab")] });
    const file = t.net.file;
    assert.ok(result.sent && result.lost === 0, JSON.stringify(result));
    assert.ok(/>新段落A<\/p>\s*<p[^>]*>后加的一段<\/p>\s*<\/section>/.test(file), `the block added into the section the lost commit made goes in it: ${file}`);
    assert.ok(file.indexOf(">新项</li>") < file.indexOf("丙段落"), "the list put before the paragraph");
    assert.deepEqual(readLost(t.local, "demo"), [], "nothing listed");
    assert.ok(t.local.get(pendingKey("demo", "tab")) === null && t.local.get(stateKey("demo", "tab")) === null, "and nothing left");
  }

  // The same page left as a browser leaves it: pagehide (the last keystrokes counted, leave()), then
  // visibilitychange (counted again, and a flush that sends that commit again, its answer not come
  // when the page is gone). What pagehide kept is still kept with the buffer, and the next page takes
  // it up: it once fell back to rebuilding on the answer, which could only list the block added.
  {
    const t = open();
    const focus = sectionAfter(t.section("第一章")).focus;
    focus.textContent = "新段落A";
    t.net.mode = "lose";
    t.change(true);
    await advance();
    const added = newHost(t.document, "paragraph");
    added.textContent = "后加的一段";
    focus.after(added);
    t.net.gate = new Promise(() => {}); // what is sent from now on is never answered
    t.change();
    t.autosave.leave();
    t.change();
    t.autosave.flush();
    await advance();
    t.autosave.close();
    assert.ok(t.local.get(stateKey("demo", "tab")), "what the page knew is still kept after the flush as it goes");
    t.net.gate = null;
    const result = await recover({ map, storage: t.local, keys: [pendingKey("demo", "tab")] });
    assert.ok(result.sent && result.lost === 0 && /<p[^>]*>新段落A<\/p>\s*<p[^>]*>后加的一段<\/p>/.test(t.net.file), `the block added goes in: ${JSON.stringify(readLost(t.local, "demo"))}`);
  }

  // What the commits know goes as JSON and comes back: Maps, Sets, the elements it names (on the page
  // and off it, in the tree they were in), each with its identity.
  {
    const t = open();
    const gone = t.text("乙段落");
    gone.remove();
    const packed = JSON.parse(JSON.stringify(pack(t.document, { on: t.text("甲段落"), off: gone, map: new Map([[1, new Set(["a"])]]), doc: t.document })));
    const { document, value } = unpack(packed, (html) => new DOMParser().parseFromString(html, "text/html"));
    assert.ok(value.on.isConnected && value.on.textContent.includes("甲段落") && value.on.getAttribute(ELEMENT_ID) === t.text("甲段落").getAttribute(ELEMENT_ID));
    assert.ok(!value.off.isConnected && value.off.textContent.includes("乙段落") && value.off.getAttribute(ELEMENT_ID) === gone.getAttribute(ELEMENT_ID));
    assert.ok(value.map.get(1).has("a") && value.doc === document && !document.querySelector("[data-ge-ref]"));
  }

  // What a page of an earlier Gallery kept, its commits holding the reader's words to make a change anyway
  // and what they gave up as sets: taken up all the same (no such word, all of what was given up), and
  // what followed the commit on its way goes.
  {
    const t = open();
    t.text("甲段落").textContent = "甲段落（在途）。";
    t.net.mode = "lose";
    t.change(true);
    await advance();
    t.section("第二章").append(t.text("乙段落"));
    t.change(true);
    t.autosave.leave();
    t.autosave.close();
    const kept = JSON.parse(t.local.get(stateKey("demo", "tab")));
    const asSets = (node) => {
      for (const [name, value] of Object.entries(node ?? {})) {
        if (["forced", "discarded"].includes(name) && value?.$map) node[name] = { $set: [] };
        else if (value && typeof value === "object") asSets(value);
      }
    };
    asSets(kept);
    t.local.set(stateKey("demo", "tab"), JSON.stringify(kept));
    t.net.mode = "deliver";
    const result = await recover({ map, storage: t.local, keys: [pendingKey("demo", "tab")] });
    assert.ok(result.sent && result.lost === 0 && t.net.file.includes("甲段落（在途）。") && /第二章[\s\S]*丙段落[\s\S]*乙段落/.test(t.net.file), `${JSON.stringify(result)} ${t.net.file}`);
  }

  // A chip's source (an inline formula's TeX) is known only to the page that made it: it goes with
  // what is kept, so that the next page writes the chip back as it was, never as what it shows (a
  // reload with the formula editor open on TeX that does not read once wrote 无效的公式 into the text).
  {
    const t = open();
    const source = `<span class="doc-math-inline">\\(\\frac{\\)</span>`;
    const chip = newAtom(t.document, source, [t.document.createTextNode("无效的公式")]);
    t.text("甲段落").append(chip);
    const key = chip.getAttribute("data-ge-atom");
    const packed = JSON.stringify(pack(t.document, { on: t.text("甲段落") })).replaceAll(key, "gone-page-0"); // as another page's
    const { value } = unpack(JSON.parse(packed), (html) => new DOMParser().parseFromString(html, "text/html"));
    const back = value.on.querySelector("[data-ge-atom]");
    assert.equal(atomSource(back), source, "the chip's source comes with it");
    assert.ok(serializeInner(value.on).includes(source) && !serializeInner(value.on).includes("无效的公式"), serializeInner(value.on));
  }

  // Leaving: the very commit the buffer holds goes (keepalive, its answer never read); the next page
  // sends it again and gets that answer: written once, nothing listed.
  {
    const t = open();
    t.text("丙段落").textContent = "丙段落（离开时）。";
    t.change();
    t.autosave.leave();
    await advance();
    const left = t.buffer();
    assert.ok(left?.request?.request && t.net.posts.length === 1 && t.net.posts[0].body.request === left.request.request, "the buffer's commit, by its id");
    assert.ok(t.net.file.includes("丙段落（离开时）。"));
    const written = t.net.file;
    const result = await recover({ map, storage: t.local, keys: [pendingKey("demo", "tab")] });
    assert.ok(result.sent && result.lost === 0 && t.net.file === written && t.local.get(pendingKey("demo", "tab")) === null, JSON.stringify(result));
  }

  // A buffer of a format this page does not know (an old one, or a damaged one) is not sent: its text is
  // listed for the reader to copy, and it goes.
  {
    const local = storage();
    const unknown = JSON.stringify({ v: 1, time: 1, request: left((t) => { t.text("丙段落").textContent = "丙段落（旧缓冲）。"; }) });
    local.set(pendingKey("demo", "old"), unknown);
    browser.route = server(SOURCE);
    const result = await recover({ map, storage: local, keys: [pendingKey("demo", "old")] });
    assert.ok(!result.sent && result.lost === 1 && !browser.route.file.includes("丙段落（旧缓冲）。") && local.get(pendingKey("demo", "old")) === null, JSON.stringify(result));
    assert.ok(readLost(local, "demo").some((item) => item.why === "unreadable" && item.text.includes("丙段落（旧缓冲）。")), "listed with its words");
  }
  // ---------- the crash buffer kept whole (GPT's cross-check of 2026-12-13, S1) ----------

  // What a tab left that its next page cannot send (the server busy, or unreachable, as the page opens: S1-5a): it stays,
  // and the page writes under an id of its own (editor.mjs start, keptBack), so that leaving with nothing to keep, or
  // typing, never takes it away or writes over it; the next page of the tab sends both. Under the tab's id, the page left
  // clean took the buffer away, the reader's only copy of those words.
  for (const mode of ["busy", "offline"]) {
    const local = storage();
    const own = pendingKey("demo", "tab");
    local.set(own, JSON.stringify({ v: 2, time: 1, sent: null, request: left((t) => { t.text("甲段落").textContent = "甲段落（唯一的草稿）。"; }), keep: [] }));
    const net = server(SOURCE);
    net.mode = mode;
    browser.route = net;
    const result = await recover({ map, storage: local, keys: [own] });
    assert.ok(!result.sent && (result.left || result.offline) && local.get(own) !== null, `${mode}: kept for a later page ${JSON.stringify(result)}`);
    const tab = local.get(own) !== null ? "tab2" : "tab"; // as the editor takes its id once recover() is done
    const t = openOn(net, local, { tab });
    t.autosave.leave();
    assert.ok(local.get(own)?.includes("唯一的草稿"), `${mode}: the page left clean takes nothing away`);
    t.text("乙段落").textContent = "乙段落（这一页写的）。";
    t.change();
    t.autosave.leave();
    t.autosave.close();
    assert.ok(local.get(own)?.includes("唯一的草稿") && local.get(pendingKey("demo", tab))?.includes("这一页写的"), `${mode}: and what it keeps goes beside it, not over it`);
    net.mode = "deliver";
    const mine = await recover({ map, storage: local, keys: [pendingKey("demo", tab)] });
    const theirs = await recover({ map, storage: local, keys: [own] }); // the tab's old id, a tab no longer open
    assert.ok(mine.sent && theirs.sent && net.file.includes("甲段落（唯一的草稿）。") && net.file.includes("乙段落（这一页写的）。") && local.keys().every((key) => !key.includes(":pending:")), `${mode}: the next page sends both ${net.file}`);
  }

  // A page taking up what another left while that page writes it again (the other page alive after all: a tab that did not
  // answer in time, a duplicated tab's original: S1-5b): what the other page wrote while this one waited for its commit's
  // answer stays, this page writing, listing and taking away nothing of it. Its commit went (by its id, once). Before, the
  // buffer was taken away as the answer came, the other page's newer words with it.
  {
    const local = storage();
    const key = pendingKey("demo", "gone");
    leave(local, { request: left((t) => { t.text("甲段落").textContent = "甲段落（v1）。"; }) });
    const v2 = JSON.stringify({ v: 2, time: 2, sent: null, request: left((t) => { t.text("甲段落").textContent = "甲段落（v2）。"; }), keep: [{ why: "draft", text: "那一页的新字" }] });
    const net = server(SOURCE);
    const forward = net.fetch;
    net.fetch = async (url, init) => {
      if (local.get(key) !== v2) local.set(key, v2); // the other page stores as this one's commit goes
      return forward(url, init);
    };
    browser.route = net;
    const result = await recover({ map, storage: local, keys: [key] });
    assert.ok(result.sent && net.file.includes("甲段落（v1）。"), JSON.stringify(result));
    assert.deepEqual([local.get(key), readLost(local, "demo")], [v2, []], "what the other page wrote stays, nothing listed for it");
  }
  // The same while the page is taken up from what it knew (rehydrate), which writes the buffer as it goes: nothing written
  // over the other page's, nor taken away.
  {
    const t = open();
    const focus = sectionAfter(t.section("第一章")).focus;
    focus.textContent = "新段落A";
    t.net.mode = "lose";
    t.change(true);
    await advance();
    const added = newHost(t.document, "paragraph");
    added.textContent = "后加的一段";
    focus.after(added);
    t.change(true);
    t.autosave.leave();
    t.autosave.close();
    t.net.mode = "deliver";
    const key = pendingKey("demo", "tab");
    assert.ok(t.local.get(stateKey("demo", "tab")), "what the page knew is kept");
    const v2 = JSON.stringify({ v: 2, time: 2, sent: null, request: null, keep: [{ why: "draft", text: "那一页的新字" }] });
    const forward = t.net.fetch;
    t.net.fetch = async (url, init) => {
      if (t.local.get(key) !== v2) t.local.set(key, v2);
      return forward(url, init);
    };
    await recover({ map, storage: t.local, keys: [key] });
    assert.equal(t.local.get(key), v2, "what the other page wrote stays");
  }

  // What could not be put back is listed whole (S1-1a): a buffer with 101 texts, or one more beside 100 listed already,
  // lists every one, and recover() counts what it listed. The list once kept the newest 100, the oldest dropped without a
  // word, the buffer taken away all the same. Where the list cannot be written, the buffer stays.
  {
    const local = storage();
    leave(local, { keep: Array.from({ length: 101 }, (_, index) => ({ why: "draft", text: `草稿${index}号。` })) });
    browser.route = server(SOURCE);
    const result = await recover({ map, storage: local, keys: [pendingKey("demo", "gone")] });
    const texts = readLost(local, "demo").map((item) => item.text);
    assert.deepEqual([result.lost, texts.length, texts[0], texts.at(-1), local.get(pendingKey("demo", "gone"))], [101, 101, "草稿0号。", "草稿100号。", null]);
    leave(local, { keep: [{ why: "draft", text: "又一条。" }] });
    await recover({ map, storage: local, keys: [pendingKey("demo", "gone")] });
    assert.ok(readLost(local, "demo").length === 102 && readLost(local, "demo")[0].text === "草稿0号。", "one more beside them: none dropped");
    leave(local, { keep: [{ why: "draft", text: "写不进去的一条。" }] });
    const set = local.set.bind(local);
    local.set = (key, value) => (key === lostKey("demo") ? false : set(key, value));
    const refused = await recover({ map, storage: local, keys: [pendingKey("demo", "gone")] });
    assert.ok(refused.left && local.get(pendingKey("demo", "gone"))?.includes("写不进去的一条。"), `the list not written: the buffer stays ${JSON.stringify(refused)}`);
  }
  // The safety net (checkLeft) looks for every text the page it recovered showed, not the last 2000: a page of 2001 blocks
  // whose first the next page does not show lists it.
  {
    const local = storage();
    const many = Array.from({ length: 2001 }, (_, index) => `第${index}段。`);
    leave(local, { sent: { ...left((t) => { t.text("丙段落").textContent = "丙段落（改）。"; }), known: null }, page: many });
    browser.route = server(SOURCE);
    await recover({ map, storage: local, keys: [pendingKey("demo", "gone")] });
    assert.equal(checkLeft(local, "demo", many.slice(1)), 1);
    assert.deepEqual(readLost(local, "demo").map((item) => item.text), ["第0段。"]);
  }
  // What a page left listed, the texts its page showed not kept for the safety net (the storage refusing them alone: a long
  // page's, the list's item small): the buffer stays with those texts only, its commit answered and what it held listed
  // once. Opened again and again, the next pages listed the same words again and sent the commit again each time (the
  // landing review of 2026-12-13: five openings, five items listed, five commits sent), the list no longer capped.
  {
    const local = storage();
    const key = pendingKey("demo", "gone");
    const pageTexts = Array.from({ length: 50 }, (_, index) => `第${index}段。`);
    leave(local, { sent: { ...left((t) => { t.text("丙段落").textContent = "丙段落（改）。"; }), known: null }, keep: [{ why: "draft", text: "没写完的折叠块里的字" }], page: pageTexts });
    const net = server(SOURCE);
    browser.route = net;
    const set = local.set.bind(local);
    let refuse = true;
    local.set = (name, value) => (refuse && name === "gallery-edit:demo:check" ? false : set(name, value));
    const commitsSent = () => net.posts.filter((post) => !post.url.includes("/reverted")).length;
    const rounds = [];
    for (let round = 0; round < 5; round++) {
      const result = await recover({ map, storage: local, keys: [key] });
      rounds.push([Boolean(result.left), readLost(local, "demo").length, commitsSent()]);
    }
    assert.deepEqual(rounds, Array.from({ length: 5 }, () => [true, 1, 1]), "the buffer stays, listed once, sent once");
    assert.ok(net.file.includes("丙段落（改）。") && local.get(key)?.includes("第49段。"), "the commit went, the page's texts wait in the buffer");
    refuse = false;
    const done = await recover({ map, storage: local, keys: [key] });
    assert.deepEqual([Boolean(done.left), local.get(key), readLost(local, "demo").map((item) => item.text), commitsSent()], [false, null, ["没写完的折叠块里的字"], 1], "written at last: the buffer goes, nothing listed or sent again");
    assert.equal(checkLeft(local, "demo", pageTexts.slice(1)), 1, "and the safety net has them");
  }
  // The buffer not written smaller either: what it listed is taken back off the list (one listed before it stays), the
  // buffer as it was, all of it listed by the page that gets it written.
  {
    const local = storage();
    const key = pendingKey("demo", "gone");
    local.set(lostKey("demo"), JSON.stringify([{ why: "draft", text: "早先的一条", time: 1 }]));
    leave(local, { keep: [{ why: "draft", text: "没写完的字" }], page: ["甲段落，写的是开头。"] });
    const buffer = local.get(key);
    browser.route = server(SOURCE);
    const set = local.set.bind(local);
    local.set = (name, value) => (name === "gallery-edit:demo:check" || name === key ? false : set(name, value));
    const result = await recover({ map, storage: local, keys: [key] });
    assert.deepEqual([Boolean(result.left), result.lost, local.get(key) === buffer, readLost(local, "demo").map((item) => item.text)], [true, 0, true, ["早先的一条"]]);
  }

  // 用文件里的 on a card about words, the reader having written on in the block since (S1-1b): where what the card did not
  // show cannot be listed (the browser's storage refusing it), nothing is given up: the card stays (false), the page says
  // why ("lost"); once the list can be written, given up as ever, those words listed. Before, the change was given up and
  // those words were nowhere.
  {
    const t = open();
    const host = t.text("甲段落");
    host.textContent = "甲段落（读者）。";
    t.net.file = t.net.file.replace("甲段落，写的是开头。", "甲段落（AI）。");
    t.change(true);
    await advance(3000);
    assert.equal(t.conflicts.length, 1);
    const [conflict] = t.conflicts;
    host.textContent = "甲段落（读者）。卡片之后写的。";
    t.change();
    await advance(100);
    const set = t.local.set.bind(t.local);
    let full = true;
    t.local.set = (key, value) => (full && key === lostKey("demo") ? false : set(key, value));
    assert.equal(t.autosave.giveUp(conflict), false, "not settled");
    assert.ok(t.commits.issues.has(conflict.key) && t.warnings.includes("lost") && readLost(t.local, "demo").length === 0, "the card stays, the page says why");
    full = false;
    assert.equal(t.autosave.giveUp(conflict), true, "the list written: given up");
    assert.ok(!t.commits.issues.has(conflict.key) && readLost(t.local, "demo").some((item) => item.html?.includes("卡片之后写的")), JSON.stringify(readLost(t.local, "demo")));
    t.autosave.close();
  }
  // 接受外部的 on a block this load made that someone else's write took out, the reader having written in it since its card
  // (S1-1b, decideAll's `unshown`): the same, the card undecided while those words cannot be listed.
  {
    const t = open(SOURCE, { local: storage() });
    const read = t.net.file;
    const made = newHost(t.document, "paragraph");
    made.textContent = "读者写的第三段。";
    t.text("甲段落").after(made);
    t.change(true);
    await advance(3000);
    t.net.file = read.replace("乙段落，写的是中间。", "乙段落，Agent 改的。"); // written from what was read before it was made
    t.autosave.heard(hashOf(t.net.file));
    await advance(5000);
    assert.deepEqual(t.reverts.map((entry) => [entry.gone, entry.mine]), [[true, "读者写的第三段。"]]);
    made.textContent = "读者写的第三段。卡片之后又写的。";
    t.change();
    await advance(100);
    const set = t.local.set.bind(t.local);
    let full = true;
    t.local.set = (key, value) => (full && key === lostKey("demo") ? false : set(key, value));
    assert.equal(await t.autosave.decide(t.reverts[0].key, false), false, "not decided");
    assert.ok(t.warnings.includes("lost") && readLost(t.local, "demo").length === 0, "the card stays, the page says why");
    full = false;
    assert.equal(await t.autosave.decide(t.reverts[0].key, false), true, "the list written: decided");
    assert.ok(readLost(t.local, "demo").some((item) => item.text?.includes("卡片之后又写的")), JSON.stringify(readLost(t.local, "demo")));
    t.autosave.close();
  }

  // The trailing store (S1-7): the crash buffer follows the last change of a run STORE_EVERY after the store before it,
  // whatever holds commits back. With commits failing (the server unreachable, the next try 30 s off) and the reader typing
  // within a second of the last store, the words were stored only with that next try; with commits stopped (a refusal),
  // not at all until the page went away by pagehide.
  {
    const t = open();
    t.net.mode = "offline";
    const host = t.text("甲段落");
    host.textContent = "甲段落（第一次）。";
    t.change(true);
    for (let index = 0; index < 6; index++) await t.autosave.flush(); // tried again later and later: 30 s now
    await advance(100);
    host.textContent = "甲段落（第二次）。";
    t.change();
    assert.ok(!JSON.stringify(t.buffer()).includes("第二次"), "not at once: at most once a second");
    await advance(1000);
    assert.ok(JSON.stringify(t.buffer()).includes("第二次"), "stored a second after the store before it");
    assert.equal(t.net.posts.length, 6, "no commit for it before its try");
    t.autosave.close();
  }
  {
    const t = open();
    t.net.fetch = async () => ({ status: 409, json: async () => ({ ok: false, reason: "missing" }) });
    const host = t.text("甲段落");
    host.textContent = "甲段落（停下前）。";
    t.change(true);
    await advance(100);
    assert.equal(t.autosave.state.stopped, "missing");
    host.textContent = "甲段落（停下以后）。";
    t.change();
    await advance(1000);
    assert.ok(JSON.stringify(t.buffer()).includes("停下以后"), "stored while commits are stopped");
    t.autosave.close();
  }
  // A crash buffer that cannot be written is said again every 30 s while it cannot, not once only (a word typed takes the
  // notice away).
  {
    const t = open();
    t.local.failing = true;
    t.net.mode = "offline";
    const host = t.text("甲段落");
    for (const [at, words] of [[0, "一"], [5000, "二"], [31000, "三"]]) {
      await advance(at);
      host.textContent = `甲段落（${words}）。`;
      t.change();
      await advance(1500);
    }
    assert.deepEqual(t.warnings, ["storage", "storage"]);
    t.autosave.close();
  }

  // A commit whose answer was never learned and the page went on in that text, kept without what the page knew (S1-4a:
  // rebase): the file merged someone else's words in with that commit; what the page wrote since is merged with them
  // again, from what that commit carried, as a page taking the answer in does. Started from the merge, the page's text
  // (which never had theirs) went over it, theirs gone without a card.
  {
    const t = open();
    t.text("甲段落").textContent = "甲段落（一）。"; // the block gets its id
    t.change(true);
    await advance(3000);
    const host = t.text("甲段落");
    host.textContent = "甲段落（一）。我的";
    const sent = { ...t.commits.build().request, known: null };
    host.textContent = "甲段落（一）。我的，又写的";
    const request = { ...t.commits.build().request, known: null };
    t.autosave.close();
    const local = storage();
    leave(local, { sent, request });
    t.net.file = t.net.file.replace("甲段落（一）。", "外部：甲段落（一）。");
    browser.route = t.net;
    const result = await recover({ map, storage: local, keys: [pendingKey("demo", "gone")] });
    const line = t.net.file.match(/[^\n]*甲段落[^\n]*/)?.[0] ?? "";
    assert.ok(result.sent && line.includes("外部：甲段落（一）。我的，又写的"), `theirs kept, the page's words with them: ${line} ${JSON.stringify(readLost(local, "demo"))}`);
  }
} finally {
  stop();
}

console.log("Checked autosave: a commit whose answer is lost or busy sent again as it went, its id too (no words lost, no conflict with oneself, its answer given again so no write taken for someone else's), the buffer keeping what is on its way and leaving sending nothing more while it is, and otherwise the very commit the buffer holds, a block the file refuses and a block not finished yet holding off the reload and kept in the buffer, the reload check asking again after its wait, versions of its own only for a while, a buffer that cannot be written said, the page asked again with nothing changed looking for nothing again (the same answer, no buffer written, nothing built or sent) and for what changed since anew (a word typed as it goes stored, an answer, a decision), and what a page left: kept while the server is busy, what the file does not take listed before the buffer goes, a commit never answered sent first and the rest going on from it (texts, blocks it made written on or moved; found again exactly from what the page knew when it went, kept through the flush that follows pagehide, blocks added into one it made and put in another order too), what the commits know as JSON and back (what a page of an earlier Gallery kept as sets taken up too), a chip's source with it, the buffer of a page that left answered from its own commit, a buffer of a format it does not know listed instead of sent; and the buffer kept whole (GPT S1): what a tab left and its next page could not send kept beside what that page keeps, never taken away by it, a buffer another page wrote while one waited left to that page, every text listed (none dropped past 100, the safety net past 2000), a card given up only once what it did not show is listed, the buffer stored a second after a change whatever holds commits back (a back-off, a stop) and a storage failure said again, a text rebuilt on a merged answer merged again from what was sent.");
