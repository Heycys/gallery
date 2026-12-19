import { galleryText, openFolder, openPage } from "./folder-env.mjs";
import assert from "node:assert/strict";

// A block split off a text a conflict card holds (5a-I, fuzz seed 3 of `--gallery-html`): Enter in the flagged block, and
// words typed in the new one. The commits write it with that text (collectEdits `parts`), so it waits on the card with it,
// whenever it was made; it is flagged with it (commits `heldSplits`, conflicts.mjs `heldWith` and `reflag`), so that its
// words are seen to wait there (before, they stood unflagged and on no card, neither in the file nor held to be seen);
// a click on it shows that card; 保留我的 writes them with the block, and the flag goes with the card.
//   1. the reader writes in a paragraph the Agent rewrote meanwhile: the commit refused (`changed`), a card;
//   2. Enter at its end, words typed in the new paragraph: held with it (not written), flagged with it, its card shown by a
//      click on it; merged back (Backspace at its start) it is flagged no more;
//   3. 保留我的: the block's words and those of the paragraph split off it go into the file; no card, no flag.
//   4. 用文件里的 on another such card: the block, the paragraph split off it and an empty one beside them read-only until
//      the page shows the file's (none of their words would go: once editable, words typed there went nowhere).

const { createConflicts } = await import("../../src/editor/page/conflicts.mjs");
const { newHost } = await import("../../src/editor/page/core.mjs");

const folder = await openFolder({
  files: { "周报.html": await galleryText("周报", { body: "<p>第一段原来的字。</p>\n<p>第二段也有字。</p>" }) },
});
try {
  const docId = folder.idOf("周报.html");
  const page = await openPage(folder, docId);
  const { document } = page;
  const saved = globalThis.document;
  globalThis.document = document; // conflicts.mjs reflags in the page's document
  document.defaultView.Element.prototype.scrollIntoView ??= () => {}; // (jsdom has none: show() scrolls its card into view)
  try {
    // ---------- 1. a card ----------
    page.type("第一段原来的字", "，读者加的");
    const before = await folder.file("周报.html");
    await folder.write("周报.html", before.replace("第一段原来的字。", "第一段原来的字，Agent 加的。"));
    const built = page.commits.build();
    const { status, body } = await folder.post("/__gallery/edit/commit", { slug: docId, opening: page.map.version, known: page.known, ...built.request });
    assert.equal(status, 200, JSON.stringify(body));
    page.known = body.version;
    const { conflicts: held } = page.commits.apply(built.pending, body);
    assert.deepEqual(held.map((entry) => [entry.kind, entry.reason]), [["text", "changed"]], "the reader's words refused: the Agent wrote in the same place");
    const host = page.host("读者加的");
    const nodeOf = (entry) => (entry.kind === "text" ? document.querySelector(`[data-ge-block="${entry.block}"]`) : null);
    let broken = false; // what the commits hold not read: their collect throws
    const heldWith = (collected) => {
      if (broken) throw new Error("collect");
      return page.commits.heldSplits(collected);
    };
    const conflicts = createConflicts({ act: async () => true, nodeOf, restorable: () => false, copyBlock: () => true, say() {}, heldWith });
    conflicts.add(held);
    assert.equal(host.getAttribute("data-ge-flag"), "conflict", "the block the card is about is flagged");

    // ---------- 2. Enter in it, words in the new paragraph ----------
    const split = newHost(document, "paragraph", host);
    split.textContent = "回车后新打的字";
    host.after(split);
    assert.deepEqual(page.commits.heldSplits(), [split], "the paragraph split off the text the card holds is held with it");
    conflicts.reflag(page.commits.collect()); // as the editor's checkChanges does after every change
    assert.equal(split.getAttribute("data-ge-flag"), "conflict", "and flagged with it: its words wait on that card");
    assert.equal(page.commits.build(), null, "nothing goes while the card stands: the new paragraph waits with the text");
    assert.equal(conflicts.show(split), true, "a click on it shows the card it waits on");
    assert.ok(page.commits.textNow(held[0].block).mine.includes("回车后新打的字"), "用文件里的 would list its words (autosave giveUp)");
    split.remove();
    conflicts.reflag(page.commits.collect());
    assert.equal(document.querySelectorAll('[data-ge-flag="conflict"]').length, 1, "merged back: the block alone is flagged");
    host.after(split);
    conflicts.reflag(page.commits.collect());
    assert.equal(split.getAttribute("data-ge-flag"), "conflict");
    // What the commits hold not read (the 5a-I review's R6): the blocks flagged as they were, a card drawn all the same.
    broken = true;
    assert.doesNotThrow(() => conflicts.add([]), "the cards drawn");
    assert.doesNotThrow(() => conflicts.reflag(), "the flags left");
    assert.ok(host.getAttribute("data-ge-flag") === "conflict" && split.getAttribute("data-ge-flag") === "conflict", "as they were");
    broken = false;

    // ---------- 3. 保留我的 ----------
    page.commits.resolve(held[0].key, "mine");
    conflicts.remove(held[0].key);
    assert.equal(document.querySelectorAll('[data-ge-flag="conflict"]').length, 0, "the card gone: neither flagged");
    const answer = await page.commit();
    assert.equal(answer?.status, 200, JSON.stringify(answer));
    assert.ok(answer.texts.every((entry) => entry.status !== "conflict"), JSON.stringify(answer.texts));
    const file = await folder.file("周报.html");
    assert.ok(file.includes("读者加的") && file.includes("回车后新打的字"), "the block's words and those split off it are the file's");
    assert.ok(file.indexOf("读者加的") < file.indexOf("回车后新打的字") && file.indexOf("回车后新打的字") < file.indexOf("第二段也有字"), "each in its place");

    // ---------- 4. 用文件里的 (the 5a-I review's R1) ----------
    const locked = (node) => node.getAttribute("data-ge-lock") === "given-up" && node.getAttribute("contenteditable") === "false";
    page.type("第二段也有字", "，读者又加的");
    const second = await folder.file("周报.html");
    await folder.write("周报.html", second.replace("第二段也有字。", "第二段也有字，Agent 又改的。"));
    const built2 = page.commits.build();
    const posted = await folder.post("/__gallery/edit/commit", { slug: docId, opening: page.map.version, known: page.known, ...built2.request });
    assert.equal(posted.status, 200, JSON.stringify(posted.body));
    page.known = posted.body.version;
    const { conflicts: held2 } = page.commits.apply(built2.pending, posted.body);
    assert.deepEqual(held2.map((entry) => [entry.kind, entry.reason]), [["text", "changed"]], "a card on the second paragraph's words");
    const host2 = page.host("读者又加的");
    const split2 = newHost(document, "paragraph", host2);
    split2.textContent = "又分出来的字";
    host2.after(split2);
    const empty = newHost(document, "paragraph", host2); // Enter at the end of the block split off: nothing typed yet
    split2.after(empty);
    const elsewhere = newHost(document, "paragraph", host); // an empty one beside the first paragraph, no card's
    host.after(elsewhere);
    conflicts.add(held2);
    conflicts.reflag(page.commits.collect());
    assert.equal(split2.getAttribute("data-ge-flag"), "conflict", "held with the card");
    assert.ok(page.commits.textNow(held2[0].block).mine.includes("又分出来的字"), "用文件里的 lists them as it is clicked (autosave giveUp)");
    page.commits.resolve(held2[0].key, "discard");
    conflicts.remove(held2[0].key);
    page.commits.collect();
    // The words no commit sends any more, read-only until the page shows the file's: the block's, those of the block split
    // off it (a part of its edit, given up with it), and the empty one beside them (a part of it once typed in). Editable,
    // a word typed there went nowhere: in no commit, the list made as 用文件里的 was clicked, and the page shown anew after.
    assert.ok(locked(host2), "the block given up is read-only");
    assert.ok(locked(split2), "so is the block split off it");
    assert.ok(locked(empty), "and the empty one beside it");
    assert.ok(!elsewhere.hasAttribute("data-ge-lock") && elsewhere.getAttribute("contenteditable") === "true", "an empty one beside words not given up is the reader's");
    const sent = JSON.stringify(page.commits.build()?.request ?? null);
    assert.ok(!sent.includes("又分出来的字") && !sent.includes("读者又加的"), "none of the words given up is sent");
    // Beside words given up no more (a pull showing the file's words in place takes them off: pull.mjs), the reader's again.
    const editable = (node) => !node.hasAttribute("data-ge-lock") && node.getAttribute("contenteditable") === "true";
    host.after(empty);
    page.commits.collect();
    assert.ok(editable(empty), "the empty one beside them no more: the reader's again");
    assert.ok(locked(split2) && locked(host2), "the others still read-only");
    split2.after(empty);
    page.commits.collect();
    assert.ok(locked(empty), "beside them again: read-only again");
    // A commit meanwhile: an empty paragraph goes as a block of its own (as it did before), none of the words given up.
    const third = await page.commit();
    assert.equal(third?.status, 200, JSON.stringify(third));
    const after = await folder.file("周报.html");
    assert.ok(after.includes("Agent 又改的") && !after.includes("读者又加的") && !after.includes("又分出来的字"), "the file's words stand, none of those given up");
    assert.ok(editable(elsewhere) && locked(split2) && locked(host2), "the block given up and the one split off it read-only still");
    assert.ok(!empty.hasAttribute("data-ge-new") && editable(empty), "the empty one written as a block of its own, a part of none any more: the reader's again");
  } finally {
    globalThis.document = saved;
  }
} finally {
  await folder.close();
}
console.log("held-split: ok");
