import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { addByCommand } from "./folder-sidebar.mjs";

// A local folder's Markdown edited on its page (docs/folders.md "Editing", stage P2a-1): the page is the editor's, its
// autosave writing into the .md through the folder's edit service. folderEdit: words typed with the keyboard and with an
// input method (CDP's imeSetComposition, as the user's Chinese one) land in their paragraph alone, undo and redo write
// the file back and forth, and nothing else of the folder changes; folderEditExternal: a write outside to another
// paragraph taken in where the reader is (stage P3a: its pull, no reload), the reader's unsaved words and caret kept,
// both in the file, and one to the same words the reader changed a card of both changing them; folderEditRun: a run of
// writes outside for 7 s taken in while it goes on (C3), the reader typing in another paragraph all along, no card, both in the
// file; folderEditRunCut: told early, the section the reader types in taken out and put back three writes later, no card, every
// key in the file; folderEditRunBack: a run put back to the very text told early, its page shown the file once quiet; folderEditOldCopy: an old copy over the reader's saved words a card, 恢复我的 putting them back; folderEditEmpty: Enter's empty paragraph
// nothing written and no card, kept through a write outside, written once it has words; folderEditEmptied: a paragraph
// of the file emptied deleted from the file, no card, kept on the page and written where it stood once typed in, one
// holding a footnote's reference alone the same with the reference and its footnote; folderEditEmptiedOldCopy: one emptied,
// the reader's own words typed there and saved, an old copy over them a card, 恢复我的 putting them back; folderEditEmptyPlace:
// an empty paragraph waiting for words kept between its neighbours by a write outside that replaced one of them; folderEditRefused: a change
// Markdown cannot say exactly (a backtick typed in inline code) its own card, nothing written, 撤销这处改动 giving the
// file's words back. The user's feedback of 2026-12-06: folderTasks: a task among plain items (GFM's `- [ ]`) drawn as
// a to-do's box where its bullet would be, ticked by a click (one character of the file), Backspace at its start text
// where it stood (no card), Ctrl+Z the task back in its list, Enter at its end a new task written once it has words;
// folderEditRefusedTogether: a change the writer refuses whole (a Backspace that split a list: the conversion, its move
// and the list of the items after it, answered as Markdown's refusal) one card of the conversion and its move and one of
// the new list, 撤销这处改动 on either settling both, the page shown as the file has it, no new card (the second used to
// say the file had changed outside), the next words saved; folderEditRefusedTogetherTyped: words typed in a paragraph
// refused with it, more typed there after the cards came, 撤销这处改动: listed as not saved (S1-1c); folderMarkdownLooks: a GitHub alert's handle by its title's
// line, its first paragraph's own by its line, a code block of no title drawn so from the first frame (its height the
// same before and after the editor starts), the blocks in a quote and an alert as close as a paragraph's lines.

const BASE = "# 编辑\n\n第一段，原来的字。\n\n第二段有 `code` 在这里。\n\n第三段，留给外面改。\n";

async function fingerprint(folder) {
  const found = {};
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { found[`${path.relative(folder, full)}/`] = "dir"; await walk(full); }
      else found[path.relative(folder, full)] = createHash("sha256").update(await fs.readFile(full)).digest("hex");
    }
  };
  await walk(folder);
  return found;
}

// A folder of notes beside the studio's workspace, registered, its edit.md's page opened on its own (the editor started).
async function openNotes(t, { openHome, workbenchPost }, text = BASE) {
  const root = path.join(t.root, "notes");
  await fs.mkdir(path.join(root, "sub"), { recursive: true });
  await fs.writeFile(path.join(root, "edit.md"), text);
  await fs.writeFile(path.join(root, "sub", "other.md"), "Another note.\n");
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const doc = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "edit.md")?.id ?? null, folder.id);
  t.check(/^[a-z2-7]{26}$/.test(doc ?? ""), "its document's id");
  const before = await fingerprint(root);
  await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
  await t.ready();
  const file = () => fs.readFile(path.join(root, "edit.md"), "utf8");
  return { folder, doc, file, before, root };
}

export async function folderEdit(t, context) {
  const { file, before, root } = await openNotes(t, context);
  t.check((await t.state()) === "saved", "the editor's page, nothing to save", await t.state());

  // Words typed with the keyboard: in that paragraph's words alone.
  await t.caret("第一段", { after: "原来的字" });
  await t.type("很好");
  await t.settle();
  t.check((await file()) === BASE.replace("原来的字", "原来的字很好"), "typed: the .md changed in that paragraph alone", await file());

  // An input method (as the user's Chinese one): composed, then committed.
  await t.caret("第三段", { after: "留给" });
  const client = await t.page.createCDPSession();
  await client.send("Input.imeSetComposition", { text: "w", selectionStart: 1, selectionEnd: 1 });
  await client.send("Input.imeSetComposition", { text: "wai", selectionStart: 3, selectionEnd: 3 });
  await client.send("Input.insertText", { text: "外界" });
  await client.detach();
  await t.settle();
  const typed = BASE.replace("原来的字", "原来的字很好").replace("留给外面改", "留给外界外面改");
  t.check((await file()) === typed, "composed words: in as typed, nothing else", await file());

  // Undo and redo: the file back and forth.
  await t.combo("Control", "z");
  await t.settle();
  t.check((await file()) === BASE.replace("原来的字", "原来的字很好"), "undo: the composed words out of the file", await file());
  await t.combo(["Control", "Shift"], "z");
  await t.settle();
  t.check((await file()) === typed, "redo: back in", await file());

  // A space typed at a paragraph's end and words after it: no merge said, the words where they were typed.
  await t.caret("第一段", { after: "原来的字很好。" });
  await t.type(" end");
  await t.settle();
  t.check((await file()) === typed.replace("原来的字很好。", "原来的字很好。 end"), "a space and a word at the end", await file());
  t.check(!(await t.status()).includes("合并"), "no merge said", await t.status());

  // Nothing of the folder changed but the document edited; nothing of Gallery's in it.
  const after = await fingerprint(root);
  t.check(JSON.stringify(Object.keys(after).sort()) === JSON.stringify(Object.keys(before).sort()), "no file added to the folder", JSON.stringify(Object.keys(after)));
  t.check(Object.keys(after).filter((name) => after[name] !== before[name]).join() === "edit.md", "only the edited .md changed");
}

export async function folderEditExternal(t, context) {
  const { file } = await openNotes(t, context);
  await t.caret("第一段", { after: "原来的字" });
  await t.type("（读者）");
  await t.settle();
  // The reader typing in one paragraph, another written outside meanwhile (stage P3a: the shadow ids matched to the
  // page's, docs/folders.md "Shadow ids"): taken in where the page stands (its pull, no reload), the reader's words
  // not saved yet still theirs, the caret where it was, no card.
  await t.page.evaluate(() => { window.__notReloaded = true; });
  await t.caret("第一段", { after: "（读者）" });
  await t.type("还在打"); // not saved yet as the write comes (the autosave waits for a pause), or saved by the ids the page opened with
  const shown = t.reloaded();
  await fs.writeFile(path.join(t.root, "notes", "edit.md"), (await file()).replace("留给外面改", "外面改过了"));
  await shown;
  t.check(t.lastShown === "pull", "taken in where the page stands, not by a reload", t.lastShown);
  t.check(await t.page.evaluate(() => window.__notReloaded === true), "the page not loaded anew");
  t.check(await t.page.evaluate(() => document.querySelector("main").textContent.includes("外面改过了") && document.querySelector("main").textContent.includes("原来的字（读者）还在打")), "the page shows both: the outside words and the reader's unsaved ones");
  t.check(await t.page.evaluate(() => document.activeElement?.textContent.includes("还在打") ?? false), "the caret still in the reader's paragraph");
  t.check(await t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length === 0), "no card");
  await t.type("再写");
  await t.settle();
  t.check((await file()) === BASE.replace("原来的字", "原来的字（读者）还在打再写").replace("留给外面改", "外面改过了"), "the reader's words and the outside write both in the file", await file());
  t.check(await t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length === 0), "and still no card");

  // The same words changed outside while the reader's change waits: a card of both changing the same place (its block
  // found by its id, not taken for gone), the file's words kept.
  await t.offline();
  await t.caret("第二段", { after: "在" });
  await t.type("读者");
  await fs.writeFile(path.join(t.root, "notes", "edit.md"), (await file()).replace("在这里", "在外面"));
  await t.offline(false);
  await t.combo("Control", "s");
  await t.settle("held");
  const card = await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((node) => node.textContent));
  t.check(card.length === 1 && card[0].includes("读者"), "a card holds the reader's words", JSON.stringify(card));
  t.check(card[0]?.includes("同时改了同一处") && !card[0].includes("删除"), "a card of both changing the same place, not of a block deleted", JSON.stringify(card));
  t.check((await file()).includes("在外面") && !(await file()).includes("在读者"), "the file keeps the outside words", await file());
}

// A run of writes outside (C3, src/server/announce.mjs MOST: an Agent writing as it goes, each write within the quiet of the
// one before, for 7 s), the reader typing in another paragraph all along: the page takes the Agent's paragraphs in while the
// run goes on (2 s after it started at the latest, then every 2 s; until C3 none until it stopped), no card; every key
// typed in the file where it was typed, with the Agent's last paragraph. Each write reads the file and writes it at once (as
// an Edit does, its window between the two as short as can be: an old copy over the reader's saved words is a card of its
// own, folderEditOldCopy).
export async function folderEditRun(t, context) {
  const { waitFor } = context;
  const { file } = await openNotes(t, context);
  const outside = path.join(t.root, "notes", "edit.md");
  const agentCount = () => t.page.evaluate(() => (document.querySelector("main").textContent.match(/Agent 写的第 \d+ 段/g) ?? []).length);
  const cards = () => t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length);
  await t.caret("第一段", { after: "原来的字" });
  const typed = "abcdefghijklmnopqrstuvwxyz";
  const start = Date.now();
  const RUN = 7000;
  let n = 0;
  const shown = [];
  let mostCards = 0;
  const agent = (async () => {
    while (Date.now() - start < RUN) {
      n += 1;
      writeFileSync(outside, readFileSync(outside, "utf8").replace(/\n$/, `\n\nAgent 写的第 ${n} 段。\n`));
      await t.sleep(300);
    }
  })();
  const reader = (async () => {
    for (const key of typed) {
      await t.type(key);
      await t.sleep(250);
    }
  })();
  const watch = (async () => {
    while (Date.now() - start < RUN) {
      shown.push([Date.now() - start, await agentCount().catch(() => null)]);
      mostCards = Math.max(mostCards, await cards().catch(() => 0));
      await t.sleep(200);
    }
  })();
  await Promise.all([agent, reader, watch]);
  const during = shown.filter(([at, count]) => at < RUN - 500 && count > 0);
  t.check(during.length > 0 && during[0][0] < 5000, "the page took the Agent's paragraphs in while it wrote (2 s after the run started at the latest), not once it stopped", JSON.stringify(shown.filter((_, index) => index % 4 === 0)));
  t.check(new Set(during.map(([, count]) => count)).size >= 2, "and again while it went on", JSON.stringify(during));
  await t.settle();
  t.check(await waitFor(t, async () => (await agentCount()) === n, 15000), "then its last paragraph", `${await agentCount()} of ${n}`);
  await t.settle();
  const text = await file();
  // (autoSpace's space between the Chinese and the first letter: typing/spaces.mjs.)
  t.check(text.includes(`第一段，原来的字 ${typed}。`), "every key typed in the file, where it was typed", text.split("\n")[2]);
  t.check(text.includes(`Agent 写的第 ${n} 段。`) && (text.match(/Agent 写的第 \d+ 段。/g) ?? []).length === n, "the Agent's paragraphs, each once", String((text.match(/Agent 写的第 \d+ 段。/g) ?? []).length));
  t.check(mostCards === 0 && (await cards()) === 0, "no card at any time", String(mostCards));
}

// A document's stream heard as a page of it hears it (another listener): `on(message)` for each; returns its stop.
function hearStream(t, folder, doc, on) {
  const origin = new URL(t.home()).origin;
  const controller = new AbortController();
  (async () => {
    const response = await fetch(`${origin}/~${folder.id}/__gallery/events?slug=${doc}`, { headers: { Origin: origin }, signal: controller.signal });
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      for (let cut = buffer.indexOf("\n\n"); cut >= 0; cut = buffer.indexOf("\n\n")) {
        on(buffer.slice(0, cut).replace(/^data: /, ""));
        buffer = buffer.slice(cut + 2);
      }
    }
  })().catch(() => {});
  return () => controller.abort();
}

const RUN_TEXT = "# 一起写\n\n读者在这里打字：开头\n\n## 第二节\n\n第二节里读者打字：开头\n\n第二节的另一段。\n\n## Agent 的一节\n\nAgent 从这里写起。\n";
const RUN_SECTION = /## 第二节\n\n[\s\S]*?第二节的另一段。\n\n/;

// C3b's review (src/server/announce.mjs, the editor's autosave.mjs heardEarly): the reader types in the second section all
// along while an Agent appends a paragraph every 300 ms; the moment its page is told early (the stream's "other early"),
// the Agent takes that section out, and puts it back three writes later (a section moved in two edits). No card at any
// time; every key in the file where it was typed, the section once. Before, the page committed the reader's words not saved
// yet between the two edits (its pull, the block gone, "busy"), the card 已在外部被删除 held them, the file had none; and with
// words of theirs saved there before, the section put back took new ids (the file read while it was out: its shadow ids,
// editor/formats.mjs `revived`), the reader's next commit met it as deleted, the same card.
export async function folderEditRunCut(t, context) {
  const { waitFor } = context;
  const { folder, doc, file } = await openNotes(t, context, RUN_TEXT);
  const outside = path.join(t.root, "notes", "edit.md");
  const cards = () => t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length);
  await t.caret("第二节里读者打字", { after: "开头" });
  // Words of the reader's saved there before (the paragraph then as the page opened on it no more: found by its id alone).
  await t.type("已存");
  await t.settle();
  t.check((await file()).includes("开头已存\n"), "the reader's words saved before", await file());
  const typed = "abcdefghijklmnopqrstuvwxyz";
  const start = Date.now();
  const RUN = 8000;
  let n = 0;
  let removed = null;
  let backAt = null;
  let cutAt = null;
  const stop = hearStream(t, folder, doc, (message) => {
    if (cutAt !== null || !/^report \S+ other\b/.test(message)) return; // ("other early" now: told while it writes)
    cutAt = Date.now() - start;
    const text = readFileSync(outside, "utf8");
    removed = RUN_SECTION.exec(text)?.[0] ?? null;
    writeFileSync(outside, text.replace(RUN_SECTION, ""));
    backAt = n + 3;
  });
  let mostCards = 0;
  try {
    const agent = (async () => {
      while (Date.now() - start < RUN) {
        n += 1;
        let text = readFileSync(outside, "utf8");
        if (backAt !== null && n >= backAt && removed) {
          text = text.replace("## Agent 的一节", () => `${removed}## Agent 的一节`);
          removed = null;
        }
        writeFileSync(outside, text.replace(/\n$/, `\n\nAgent 写入 ${n}。\n`));
        await t.sleep(300);
      }
    })();
    const reader = (async () => {
      for (const key of typed) {
        await t.type(key);
        await t.sleep(250);
      }
    })();
    const watch = (async () => {
      while (Date.now() - start < RUN) {
        mostCards = Math.max(mostCards, await cards().catch(() => 0));
        await t.sleep(100);
      }
    })();
    await Promise.all([agent, reader, watch]);
  } finally {
    stop();
  }
  t.check(cutAt !== null && removed === null, "told early while the Agent wrote, the section taken out then and put back", String(cutAt));
  t.check(mostCards === 0, "no card while it wrote", String(mostCards));
  // Quiet: the run's last told, taken in, the reader's words saved (a card would hold them: the state "held").
  const settled = await waitFor(t, async () => (await t.state()) === "saved" && (await t.page.evaluate(() => document.querySelector("main").textContent)).includes(`Agent 写入 ${n}。`), 15000);
  t.check(settled, "the page took the Agent's last paragraph in, the reader's words saved", JSON.stringify({ state: await t.state(), cards: await cards() }));
  const text = await file();
  // (autoSpace's space between the Chinese and the first letter: typing/spaces.mjs.)
  t.check(/第二节里读者打字：开头已存 ?abcdefghijklmnopqrstuvwxyz\n/.test(text), "every key typed in the file, where it was typed", text.split("\n").find((line) => line.startsWith("第二节里")) ?? "(no line)");
  t.check((text.match(/## 第二节/g) ?? []).length === 1 && text.includes("第二节的另一段。"), "the section once, back where it was", String((text.match(/## 第二节/g) ?? []).length));
  t.check((await cards()) === 0, "nor after", String(await cards()));
}

// C3b's review: an Agent appends every 600 ms; the moment its page is told early it writes one paragraph more (taken in by
// the page), and 600 ms later the text as it was before that one (an edit undone), then stops: the run ends on the very text
// told early. Once quiet, the page shows the file, that paragraph gone. Before, that telling told the page nothing (`again`:
// the text it had been told), and the page showed the paragraph on, the file without it, a word typed there met as deleted.
export async function folderEditRunBack(t, context) {
  const { waitFor } = context;
  const { folder, doc, file } = await openNotes(t, context, RUN_TEXT);
  const outside = path.join(t.root, "notes", "edit.md");
  const shownNow = () => t.page.evaluate(() => document.querySelector("main").textContent);
  const start = Date.now();
  let n = 0;
  let told = null;
  let lastWritten = readFileSync(outside, "utf8");
  let done = false;
  let extraShown = false;
  const stop = hearStream(t, folder, doc, (message) => {
    if (told !== null || !/^report \S+ other\b/.test(message)) return; // ("other early" now: told while it writes)
    told = Date.now() - start;
    const before = lastWritten;
    writeFileSync(outside, before.replace(/\n$/, "\n\n多出来的一段。\n"));
    setTimeout(() => {
      writeFileSync(outside, before);
      done = true;
    }, 600);
  });
  try {
    while (Date.now() - start < 10000 && told === null) {
      n += 1;
      lastWritten = readFileSync(outside, "utf8").replace(/\n$/, `\n\nAgent 写入 ${n}。\n`);
      writeFileSync(outside, lastWritten);
      await t.sleep(600);
    }
    while (told !== null && !done) {
      if ((await shownNow().catch(() => "")).includes("多出来的一段")) extraShown = true;
      await t.sleep(50);
    }
    if (told === null) return void t.check(false, "told early while the Agent wrote (10 s of writes 600 ms apart)");
    // The run quiet (1.5 s), its last told, the page taking it in.
    t.check(await waitFor(t, async () => !(await shownNow()).includes("多出来的一段") && (await shownNow()).includes(`Agent 写入 ${n}。`), 8000), "once quiet, the page shows the file: the paragraph put back out gone", JSON.stringify({ told, extraShown, page: (await shownNow()).slice(-60) }));
  } finally {
    stop();
  }
  t.check(told !== null, "told early while the Agent wrote", String(told));
  const text = await file();
  t.check(!text.includes("多出来的一段") && text.includes(`Agent 写入 ${n}。`), "the file as the Agent left it", text.slice(-60));
  t.check((await t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length)) === 0, "no card");
}

// C3b's second review (autosave.mjs heardEarly): told early, the reader types in the first paragraph and puts the caret in the
// second section's (nothing typed there); the Agent takes that section out and stops; the reader's commit (Ctrl+S) lands right
// after, within the Agent's quiet, so that the run's last write is the page's own (nothing of anyone else's told after it).
// The page shows the file anew once the reader pauses, as with nothing told early: the section gone, no card, the reader's
// words saved. Before, the page stayed on the section the file no longer had for as long as the caret did (heardEarly never
// cleared: the run's end was a write of its own), and words typed there met it as deleted (已在外部被删除).
export async function folderEditRunHeld(t, context) {
  const { waitFor } = context;
  const { folder, doc, file } = await openNotes(t, context, RUN_TEXT);
  const outside = path.join(t.root, "notes", "edit.md");
  const shownNow = () => t.page.evaluate(() => document.querySelector("main").textContent);
  const cards = () => t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length);
  const said = [];
  const start = Date.now();
  let toldAt = null;
  const stop = hearStream(t, folder, doc, (message) => {
    if (!message.startsWith("report ")) return;
    said.push(`${Date.now() - start} ${message.split(" ").slice(2).join(" ") || "(own)"}`);
    if (toldAt === null && / other early$/.test(message)) toldAt = Date.now() - start;
  });
  let mostCards = 0;
  try {
    for (let n = 1; toldAt === null && Date.now() - start < 10000; n++) {
      writeFileSync(outside, readFileSync(outside, "utf8").replace(/\n$/, `\n\nAgent 写入 ${n}。\n`));
      await t.sleep(300);
    }
    if (toldAt === null) return void t.check(false, "told early while the Agent wrote (10 s of writes 300 ms apart)", JSON.stringify(said));
    t.check(await waitFor(t, async () => (await shownNow()).includes("Agent 写入 1。"), 5000), "the page took the run in while it went on");
    await t.caret("读者在这里打字", { after: "开头" });
    await t.type("abc");
    await t.caret("第二节里读者打字", { after: "开头" });
    // The Agent takes the second section out and stops; the reader's commit right after (no telling between: the quiet not over).
    writeFileSync(outside, readFileSync(outside, "utf8").replace(RUN_SECTION, "").replace(/\n$/, "\n\nAgent 最后写的。\n"));
    await t.sleep(150);
    await t.combo("Control", "s");
    const gone = await waitFor(t, async () => {
      mostCards = Math.max(mostCards, await cards().catch(() => 0));
      return !(await shownNow()).includes("第二节里读者打字");
    }, 12000);
    t.check(gone, "the page shows the file anew once the reader paused: the section the Agent took out gone", JSON.stringify({ said, state: await t.state(), cards: await cards() }));
    const after = said.slice(said.findIndex((each) => each.endsWith(" other early")) + 1);
    t.check(after.some((each) => each.endsWith(" (own)")), "the run's closing telling heard: the page's own version (announce.mjs closing)", JSON.stringify(said));
  } finally {
    stop();
  }
  await t.settle();
  const text = await file();
  // (autoSpace's space between the Chinese and the first letter: typing/spaces.mjs.)
  t.check(/读者在这里打字：开头 ?abc\n/.test(text) && text.includes("Agent 最后写的。") && !text.includes("第二节里读者打字"), "the reader's words and the Agent's write in the file", text.slice(0, 80));
  t.check(mostCards === 0 && (await cards()) === 0, "no card", String(mostCards));
}

// C3b's second review (editor/formats.mjs `revived`, the editor's history.mjs pulled): the reader deletes a paragraph (Esc,
// Backspace), saved; an Agent's old copy of the file writes it back as it was, one paragraph more, taken in; the reader's Ctrl+Z
// puts theirs back too. Two of it on the page, each its own id, saved; words typed in each in the file. Before, the one written
// back took the id the reader's deletion had (`revived` noted it as taken out), the undo put the deleted one back beside it: two
// blocks of one id, the page waiting for good, the words typed in the second never written (nor kept, nor on a card).
export async function folderEditUndoPutBack(t, context) {
  const { waitFor } = context;
  const md = "# 撤销\n\n甲段落，开头的。\n\n乙段落，要删的这一段。\n\n丙段落，在后面。\n";
  const { file } = await openNotes(t, context, md);
  const outside = path.join(t.root, "notes", "edit.md");
  const shownNow = () => t.page.evaluate(() => document.querySelector("main").textContent);
  const blocks = () => t.page.evaluate(() => [...document.querySelectorAll("main [data-block-id]")].map((node) => `${node.getAttribute("data-block-id")}:${node.textContent.slice(0, 6)}`));
  // An Agent's write first (the page takes it in).
  const first = `${md}\nAgent 第一次写的。\n`;
  writeFileSync(outside, first);
  t.check(await waitFor(t, async () => (await shownNow()).includes("Agent 第一次写的"), 10000), "the Agent's write taken in");
  // The reader deletes 乙段落: the caret in it, Esc (the block selected), Backspace.
  await t.caret("乙段落", { where: "end" });
  await t.press("Escape");
  await t.press("Backspace");
  await t.settle();
  t.check(!(await file()).includes("乙段落"), "the reader's deletion saved", await file());
  // The Agent's old copy: the file as it read it before the deletion, one paragraph more.
  writeFileSync(outside, `${first}\nAgent 第二次写的。\n`);
  t.check(await waitFor(t, async () => (await shownNow()).includes("Agent 第二次写的"), 10000), "the old copy taken in", JSON.stringify(await blocks()));
  t.check((await shownNow()).includes("乙段落"), "乙段落 back on the page with it");
  await t.caret("甲段落", { where: "end" });
  await t.combo("Control", "z");
  await t.sleep(300);
  const now = await blocks();
  const ids = now.map((each) => each.split(":")[0]);
  t.check(new Set(ids).size === ids.length, "no id twice on the page", JSON.stringify(now));
  const saved = await waitFor(t, async () => (await t.state()) === "saved", 15000);
  t.check(saved, "the page saved", JSON.stringify({ state: await t.state(), now }));
  // Words typed in each of the 乙段落 on the page (one, or two with the undo): in the file.
  const count = await t.page.evaluate(() => [...document.querySelectorAll("main [data-ge-block]")].filter((node) => node.textContent.includes("乙段落")).length);
  for (let index = 0; index < count; index++) {
    await t.page.evaluate((index) => {
      const host = [...document.querySelectorAll("main [data-ge-block]")].filter((node) => node.textContent.includes("乙段落"))[index];
      host.focus();
      const range = document.createRange();
      range.selectNodeContents(host);
      range.collapse(false);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }, index);
    await t.type(`Q${index + 1}`);
    const written = await waitFor(t, async () => (await t.state()) === "saved" && (await file()).includes(`Q${index + 1}`), 15000);
    t.check(written, `Q${index + 1} typed in 乙段落 #${index + 1}: saved, in the file`, JSON.stringify({ state: await t.state(), file: await file(), now: await blocks() }));
  }
  t.check((await t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length)) === 0, "no card");
}

// An old copy written over the reader's saved words (an Agent writing the whole file from what it read before: stage
// P3a, the revert check with `externalSeesIds` false): 恢复我的 / 用文件里的, and 恢复我的 the reader's words back.
export async function folderEditOldCopy(t, context) {
  const { file } = await openNotes(t, context);
  const old = await file();
  await t.caret("第三段", { after: "外面改" });
  await t.type("（读者刚写的）");
  await t.settle();
  t.check((await file()).includes("外面改（读者刚写的）"), "the reader's words saved", await file());
  // The old copy, with a word of the writer's own elsewhere.
  await fs.writeFile(path.join(t.root, "notes", "edit.md"), old.replace("原来的字", "原来的字（Agent）"));
  await t.page.waitForFunction(() => document.querySelectorAll(".ge-conflict").length > 0, { timeout: 15000 }).catch(() => {});
  const cards = await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((node) => ({ text: node.textContent, buttons: [...node.querySelectorAll("button")].map((button) => button.textContent) })));
  t.check(cards.length === 1 && cards[0].text.includes("改回去了") && cards[0].text.includes("读者刚写的"), "a card: the write put the reader's saved words back", JSON.stringify(cards));
  t.check(cards[0]?.buttons.includes("恢复我的"), "with 恢复我的", JSON.stringify(cards[0]?.buttons));
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict button")].find((button) => button.textContent === "恢复我的").click());
  await t.settle();
  t.check((await file()) === BASE.replace("原来的字", "原来的字（Agent）").replace("外面改", "外面改（读者刚写的）"), "恢复我的: the reader's words back, the writer's own kept", await file());
  t.check(await t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length === 0), "the card gone");
}

// A block made next to one an old copy took out (md-fuzz-108, the Markdown fuzz's seed 109): the reader's new item, saved,
// gone with the old copy, its card standing; Enter at its end makes another item, which goes into the file where the page
// shows it, right after the item before the held one, not at the list's end (it went there, refused for its place, and
// 恢复我的 then showed the page as the file had it: the reader's item moved below the list's last); 恢复我的 puts the
// held one back above it, the file as the page.
export async function folderEditBesideHeld(t, context) {
  const md = "# 计划\n\n前面一段。\n\n1. 第一项\n2. 第二项\n3. 第三项\n\n后面一段。\n";
  const { file } = await openNotes(t, context, md);
  const items = () => t.page.evaluate(() => [...document.querySelectorAll("main ol > li")].map((li) => `${li.textContent.trim()}${li.hasAttribute("data-ge-flag") ? "（卡片）" : ""}`).join("|"));
  await t.caret("第二项", { where: "end" });
  await t.press("Enter");
  await t.type("新的一项");
  await t.settle();
  t.check((await file()) === md.replace("2. 第二项\n", "2. 第二项\n3. 新的一项\n").replace("3. 第三项", "4. 第三项"), "the reader's item saved", await file());
  await fs.writeFile(path.join(t.root, "notes", "edit.md"), md);
  await t.page.waitForFunction(() => document.querySelectorAll(".ge-conflict").length > 0, { timeout: 15000 }).catch(() => {});
  t.check((await items()) === "第一项|第二项|新的一项（卡片）|第三项", "the old copy took it out: held on its card", await items());
  await t.caret("新的一项", { where: "end" });
  await t.press("Enter");
  await t.type("再一项");
  await t.combo("Control", "s");
  await t.settle("held");
  t.check((await items()) === "第一项|第二项|新的一项（卡片）|再一项|第三项", "the page: the item made below the held one", await items());
  t.check((await file()) === md.replace("2. 第二项\n", "2. 第二项\n3. 再一项\n").replace("3. 第三项", "4. 第三项"), "the file: it after the item before the held one, not at the list's end", await file());
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict button")].find((button) => button.textContent === "恢复我的").click());
  await t.settle();
  t.check((await file()) === md.replace("2. 第二项\n", "2. 第二项\n3. 新的一项\n4. 再一项\n").replace("3. 第三项", "5. 第三项"), "恢复我的: the held item back above it", await file());
  t.check((await items()) === "第一项|第二项|新的一项|再一项|第三项", "the page as the file", await items());
  t.check(await t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length === 0), "no card left");
}

// A quote deleted outside that held a paragraph of the file's the reader had saved words in and a paragraph the reader made
// and saved (md-fuzz-10: the Markdown fuzz's seed 10, which took the first's words for lost). The made one's card (外部修改删掉了
// 你这次新建的这一块); the file's paragraph none (a text the file no longer has is the writer's choice: commit.mjs textsBack), and
// shown on as it was, unflagged, while the card stands (the page takes no write in until the reader has answered it:
// autosave.mjs tryPull), its words in a version the history keeps. 接受外部的: the write taken in, neither paragraph on the page,
// the page as the file, no card.
export async function folderEditDeletedWhileHeld(t, context) {
  const md = "# 计划\n\n前面一段。\n\n> 引用里的一段。\n\n后面一段。\n";
  const { file, doc } = await openNotes(t, context, md);
  const blocks = () => t.page.evaluate(() => [...document.querySelectorAll("main p")].map((node) => `${node.textContent.trim()}${node.hasAttribute("data-ge-flag") ? "（卡片）" : ""}`).filter(Boolean).join("|"));
  const cards = () => t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((card) => card.firstChild?.textContent ?? ""));
  await t.caret("引用里的一段", { where: "end" });
  await t.type(" 读者的字");
  await t.settle();
  await t.press("Enter");
  await t.type("新的一段");
  await t.settle();
  t.check((await file()) === md.replace("> 引用里的一段。\n", "> 引用里的一段。 读者的字\n>\n> 新的一段\n"), "the reader's words and paragraph saved in the quote", await file());
  const outside = md.replace("> 引用里的一段。\n\n", "");
  await fs.writeFile(path.join(t.root, "notes", "edit.md"), outside);
  await t.page.waitForFunction(() => document.querySelectorAll(".ge-conflict").length > 0, { timeout: 15000 }).catch(() => {});
  await t.sleep(1500); // every card the write raises
  t.check(JSON.stringify(await cards()) === JSON.stringify(["外部修改删掉了你这次新建的这一块。"]), "one card: the paragraph the reader made", JSON.stringify(await cards()));
  t.check((await blocks()) === "前面一段。|引用里的一段。 读者的字|新的一段（卡片）|后面一段。", "the file's paragraph on the page as it was, no card, while the card stands", await blocks());
  const kept = path.join(t.root, "data", "documents", doc, "history");
  const versions = await Promise.all((await fs.readdir(kept).catch(() => [])).map((name) => fs.readFile(path.join(kept, name), "utf8").catch(() => "")));
  t.check(versions.some((text) => text.includes("> 引用里的一段。 读者的字")), "its words in a version the history keeps", JSON.stringify(versions.map((text) => text.slice(0, 80))));
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict button")].find((button) => button.textContent === "接受外部的").click());
  await t.settle();
  await t.page.waitForFunction(() => !document.querySelector("main").textContent.includes("读者的字"), { timeout: 10000 }).catch(() => {});
  t.check((await blocks()) === "前面一段。|后面一段。", "接受外部的: the write taken in, neither paragraph on the page", await blocks());
  t.check((await file()) === outside, "the file as the write left it", await file());
  t.check((await cards()).length === 0 && (await t.state()) === "saved", "no card left, saved", `${JSON.stringify(await cards())} ${await t.state()}`);
}

// A paragraph the reader made and saved, deleted outside by a write after one that emptied the aligned run beside it (the
// Markdown fuzz's seed 6 of 0.5.2, once its notes had 可视化块 in them): the page held by a card (the reader and a write outside
// changing the same words of another paragraph, 同时改了同一处) takes neither write in. The first deletes the run's one
// paragraph and leaves its two tags, `<div align="center">` and `</div>`, which the file's view reads as two HTML blocks the
// page does not show yet; the revert check answers about it, the reader's paragraph standing beside them. The second deletes
// the reader's paragraph: a card, 外部修改删掉了你这次新建的这一块, as for any block the page made that a write outside took out.
// The two blocks stood beside it in the version the page last knew (its `seen`), no blocks that write put in its place
// (source/commit.mjs replacedHere: before the fix they were taken for its replacement, no card, its words on the page alone
// and in neither the file nor a card). 恢复我的: back in the file where it stood; 用文件里的 on the other card: the file's words
// there, no card left, the page as the file.
export async function folderEditDeletedBesideEmptied(t, context) {
  const md = "# 计划\n\n第一段在这里。\n\n## 标题\n\n<div align=\"center\">\n\n居中的一段。\n\n</div>\n\n后面一段。\n";
  const { file, root } = await openNotes(t, context, md);
  const target = path.join(root, "edit.md");
  const cards = () => t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((card) => card.firstChild?.textContent ?? ""));
  const answer = (words, label) => t.page.evaluate(([words, label]) => {
    const card = [...document.querySelectorAll(".ge-conflict")].find((each) => each.textContent.includes(words));
    [...(card?.querySelectorAll("button") ?? [])].find((button) => button.textContent === label)?.click();
  }, [words, label]);
  await t.caret("标题", { where: "end" });
  await t.press("Enter");
  await t.type("读者新的一段");
  await t.settle();
  const saved = md.replace("## 标题\n\n", "## 标题\n\n读者新的一段\n\n");
  t.check((await file()) === saved, "the reader's paragraph saved", await file());
  // The reader and a write outside changing the same words: its card holds the page.
  await t.offline();
  await t.caret("第一段", { after: "在" });
  await t.type("读者");
  const changed = saved.replace("在这里", "在外面");
  await fs.writeFile(target, changed);
  await t.offline(false);
  await t.combo("Control", "s");
  await t.settle("held");
  await t.sleep(1000); // every card the write raises, its checks done
  t.check(JSON.stringify(await cards()) === JSON.stringify(["这一段你和外部修改同时改了同一处。"]), "one card: both changed the same words", JSON.stringify(await cards()));
  // The run emptied: its paragraph deleted outside, its two tags left; the revert check answers about it.
  const emptied = changed.replace("居中的一段。\n\n", "");
  const asked = t.page.waitForResponse((response) => response.url().includes("/__gallery/edit/reverted"), { timeout: 15000 }).catch(() => null);
  await fs.writeFile(target, emptied);
  t.check((await asked) !== null, "the revert check asked of the write");
  await t.sleep(1000);
  t.check((await cards()).length === 1, "no card for the run's paragraph: the file's, the writer's to delete", JSON.stringify(await cards()));
  // The reader's paragraph deleted outside: its card, its words on it.
  const deleted = emptied.replace("读者新的一段\n\n", "");
  await fs.writeFile(target, deleted);
  await t.page.waitForFunction(() => document.querySelectorAll(".ge-conflict").length > 1, { timeout: 15000 }).catch(() => {});
  t.check((await cards()).includes("外部修改删掉了你这次新建的这一块。"), "a card: the paragraph the reader made, deleted outside", JSON.stringify(await cards()));
  t.check(await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].some((card) => card.textContent.includes("读者新的一段"))), "its words on the card");
  // 恢复我的 on it: back where it stood; 用文件里的 on the other.
  await answer("读者新的一段", "恢复我的");
  await t.settle("held");
  t.check((await file()) === deleted.replace("## 标题\n\n", "## 标题\n\n读者新的一段\n\n"), "恢复我的: the reader's paragraph back where it stood", await file());
  await answer("同时改了同一处", "用文件里的");
  await t.settle();
  await t.page.waitForFunction(() => document.querySelectorAll(".ge-conflict").length === 0 && document.querySelectorAll(".doc-md-raw").length === 2, { timeout: 15000 }).catch(() => {});
  t.check((await file()) === deleted.replace("## 标题\n\n", "## 标题\n\n读者新的一段\n\n"), "用文件里的: the file's words kept", await file());
  t.check((await cards()).length === 0, "no card left", JSON.stringify(await cards()));
  const shown = await t.page.evaluate(() => [...document.querySelectorAll("main p, main h2, main .doc-md-raw")].map((node) => node.textContent.trim()).join("|"));
  t.check(shown === "第一段在外面。|标题|读者新的一段|<div align=\"center\">|</div>|后面一段。", "the page as the file: the run's two tags shown", shown);
}

// The two writes of folderEditDeletedBesideEmptied, the page held as there, the reader typing on between them (052-md-align-loss's
// review): two commits after the check of the emptying write, the first going over it (a check answers about its result), the
// second not (the page's `seen` that commit's version, which the server never keeps). The paragraph the reader made is asked of
// with the version the check last answered held it (autosave.mjs `keptWith`), never `seen`: the write from a fresh read that
// deletes it, the reader's typing kept, raises its card (before, a version not kept, the page's place, no card). Then a write that
// changes nothing of the reader's (a paragraph at the end): the card stays (before, the check after the card asked with the
// version without the paragraph, its place the page's again, taken for replaced: the card withdrawn, the words nowhere once the
// other card was answered). 恢复我的: back where it stood, the other write's paragraph kept; 用文件里的 on the other: no card left.
export async function folderEditDeletedBesideEmptiedTyped(t, context) {
  const md = "# 计划\n\n第一段在这里。\n\n## 标题\n\n<div align=\"center\">\n\n居中的一段。\n\n</div>\n\n后面一段。\n";
  const { file, root } = await openNotes(t, context, md);
  const target = path.join(root, "edit.md");
  const cards = () => t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((card) => card.firstChild?.textContent ?? ""));
  const answer = (words, label) => t.page.evaluate(([words, label]) => {
    const card = [...document.querySelectorAll(".ge-conflict")].find((each) => each.textContent.includes(words));
    [...(card?.querySelectorAll("button") ?? [])].find((button) => button.textContent === label)?.click();
  }, [words, label]);
  const checked = () => t.page.waitForResponse((response) => response.url().includes("/__gallery/edit/reverted"), { timeout: 15000 }).catch(() => null);
  await t.caret("标题", { where: "end" });
  await t.press("Enter");
  await t.type("读者新的一段");
  await t.settle();
  const saved = md.replace("## 标题\n\n", "## 标题\n\n读者新的一段\n\n");
  t.check((await file()) === saved, "the reader's paragraph saved", await file());
  await t.offline();
  await t.caret("第一段", { after: "在" });
  await t.type("读者");
  const changed = saved.replace("在这里", "在外面");
  await fs.writeFile(target, changed);
  await t.offline(false);
  await t.combo("Control", "s");
  await t.settle("held");
  await t.sleep(1000);
  t.check(JSON.stringify(await cards()) === JSON.stringify(["这一段你和外部修改同时改了同一处。"]), "one card: both changed the same words", JSON.stringify(await cards()));
  const emptying = checked();
  await fs.writeFile(target, changed.replace("居中的一段。\n\n", ""));
  t.check((await emptying) !== null, "the revert check asked of the emptying write");
  await t.sleep(1000);
  // The reader types on: two commits.
  await t.caret("后面一段", { where: "end" });
  await t.type("甲");
  await t.settle("held");
  await t.sleep(1000);
  await t.type("乙");
  await t.settle("held");
  await t.sleep(1000);
  const typed = await file();
  t.check(typed === changed.replace("居中的一段。\n\n", "").replace("后面一段。", "后面一段。甲乙"), "the reader's typing saved", typed);
  // A write from a fresh read deletes the reader's paragraph: its card.
  const deleted = typed.replace("读者新的一段\n\n", "");
  await fs.writeFile(target, deleted);
  await t.page.waitForFunction(() => document.querySelectorAll(".ge-conflict").length > 1, { timeout: 15000 }).catch(() => {});
  t.check((await cards()).includes("外部修改删掉了你这次新建的这一块。"), "a card: the paragraph the reader made, deleted outside", JSON.stringify(await cards()));
  // A write of nothing of the reader's: the card stays.
  const added = `${deleted}\n末尾新加的一段。\n`;
  const later = checked();
  await fs.writeFile(target, added);
  t.check((await later) !== null, "the revert check asked of the later write");
  await t.sleep(1500);
  t.check((await cards()).includes("外部修改删掉了你这次新建的这一块。"), "the card stays through a write of nothing of the reader's", JSON.stringify(await cards()));
  t.check(await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].some((card) => card.textContent.includes("读者新的一段"))), "its words on the card");
  await answer("读者新的一段", "恢复我的");
  await t.settle("held");
  const back = `${typed}\n末尾新加的一段。\n`;
  t.check((await file()) === back, "恢复我的: the reader's paragraph back where it stood, the later write's paragraph kept", await file());
  await answer("同时改了同一处", "用文件里的");
  await t.settle();
  await t.page.waitForFunction(() => document.querySelectorAll(".ge-conflict").length === 0, { timeout: 15000 }).catch(() => {});
  t.check((await cards()).length === 0, "no card left", JSON.stringify(await cards()));
  t.check((await file()) === back, "用文件里的: the file as it was", await file());
}

// A paragraph the reader makes while the page is held (folderEditDeletedBesideEmptied's card), beside the run a write emptied, after
// that write's check and another commit of the reader's (052-md-align-loss's review): the commit that makes it is not foreign, and
// its version the server never keeps. A block placed while someone else's write is not taken in is asked of at once (autosave.mjs:
// the check after such a commit), so a version a check answered about holds it (`keptWith`): the write from a fresh read that
// deletes it raises its card (before, no card: the run's two tags new to the page where it stood). 恢复我的: back where it stood.
export async function folderEditMadeBesideEmptied(t, context) {
  const md = "# 计划\n\n第一段在这里。\n\n## 标题\n\n<div align=\"center\">\n\n居中的一段。\n\n</div>\n\n后面一段。\n";
  const { file, root } = await openNotes(t, context, md);
  const target = path.join(root, "edit.md");
  const cards = () => t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((card) => card.firstChild?.textContent ?? ""));
  await t.offline();
  await t.caret("第一段", { after: "在" });
  await t.type("读者");
  const changed = md.replace("在这里", "在外面");
  await fs.writeFile(target, changed);
  await t.offline(false);
  await t.combo("Control", "s");
  await t.settle("held");
  await t.sleep(1000);
  t.check(JSON.stringify(await cards()) === JSON.stringify(["这一段你和外部修改同时改了同一处。"]), "one card: both changed the same words", JSON.stringify(await cards()));
  const emptying = t.page.waitForResponse((response) => response.url().includes("/__gallery/edit/reverted"), { timeout: 15000 }).catch(() => null);
  await fs.writeFile(target, changed.replace("居中的一段。\n\n", ""));
  await emptying;
  await t.sleep(1000);
  await t.caret("后面一段", { where: "end" });
  await t.type("甲");
  await t.settle("held");
  await t.sleep(1000);
  await t.caret("标题", { where: "end" });
  await t.press("Enter");
  await t.type("读者新的一段");
  await t.settle("held");
  await t.sleep(1500);
  const made = await file();
  t.check(made === changed.replace("居中的一段。\n\n", "").replace("后面一段。", "后面一段。甲").replace("## 标题\n\n", "## 标题\n\n读者新的一段\n\n"), "the reader's paragraph saved under the heading", made);
  await fs.writeFile(target, made.replace("读者新的一段\n\n", ""));
  await t.page.waitForFunction(() => document.querySelectorAll(".ge-conflict").length > 1, { timeout: 15000 }).catch(() => {});
  t.check((await cards()).includes("外部修改删掉了你这次新建的这一块。"), "a card: the paragraph the reader made, deleted outside", JSON.stringify(await cards()));
  await t.page.evaluate(() => {
    const card = [...document.querySelectorAll(".ge-conflict")].find((each) => each.textContent.includes("读者新的一段"));
    [...(card?.querySelectorAll("button") ?? [])].find((button) => button.textContent === "恢复我的")?.click();
  });
  await t.settle("held");
  t.check((await file()) === made, "恢复我的: the reader's paragraph back where it stood", await file());
}

// An item Backspace at its start made a paragraph, the reader's words typed in it with that (one commit: the unit converted
// whole, its words in what replaced it, never sent as a text), saved; an old copy puts the item back with its words of
// before: a card holds the reader's saved words (the commits take a converted unit's text for one committed, commit.mjs
// convertedTexts; fuzz --markdown seed 23, md-fuzz-10). 恢复我的: the words back in the file (in the item the file holds).
export async function folderEditConvertedOldCopy(t, context) {
  const md = "# 计划\n\n前面一段。\n\n1. 第一项\n2. 第二项\n3. 第三项\n\n后面一段。\n";
  const { file } = await openNotes(t, context, md);
  const cards = () => t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((card) => card.firstChild?.textContent ?? ""));
  await t.caret("第三项", { where: "start" });
  await t.page.keyboard.press("Backspace");
  await t.page.keyboard.type("读者的字");
  await t.settle();
  t.check((await file()) === md.replace("3. 第三项\n", "\n读者的字第三项\n"), "the item made a paragraph with the reader's words, saved", await file());
  await fs.writeFile(path.join(t.root, "notes", "edit.md"), md);
  await t.page.waitForFunction(() => document.querySelectorAll(".ge-conflict").length > 0, { timeout: 15000 }).catch(() => {});
  await t.sleep(1500); // every card the write raises
  t.check(JSON.stringify(await cards()) === JSON.stringify(["外部修改把你之前保存的这段修改改回去了。"]), "one card: the reader's saved words the old copy took out", JSON.stringify(await cards()));
  t.check(await t.page.evaluate(() => document.querySelector(".ge-conflict")?.textContent.includes("读者的字第三项") ?? false), "the card holds them");
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict button")].find((button) => button.textContent === "恢复我的")?.click());
  await t.settle();
  t.check(await until(async () => (await file()).includes("读者的字第三项")), "恢复我的: the reader's words in the file again", await file());
  t.check(await cleared(t, cards), "no card left, saved", await quietly(async () => `${JSON.stringify(await cards())} ${await t.state()}`));
}

// Two paragraphs the reader typed in (saved), selected together and turned into one code block (saved: the first converted, its
// words and the second's the code's lines, a text block at a place in the unit, `path`, not one of its own); an old copy puts
// the two paragraphs back with their words of before: one card holds the reader's saved words (the review of md-fuzz-10,
// 2026-12-17: no card, both words gone). 恢复我的: they are in the file again.
export async function folderEditCodeOldCopy(t, context) {
  const md = "# 计划\n\n文字一。\n\n文字二。\n\n后面一段。\n";
  const { file } = await openNotes(t, context, md);
  const cards = () => t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((card) => card.textContent));
  await t.caret("文字一。", { where: "end" });
  await t.type("甲");
  await t.caret("文字二。", { where: "end" });
  await t.type("乙");
  await t.settle();
  t.check((await file()) === md.replace("文字一。", "文字一。甲").replace("文字二。", "文字二。乙"), "the reader's words saved", await file());
  await t.caret("文字一。甲", { where: "end" });
  await t.page.keyboard.press("Escape");
  await t.sleep(80);
  await t.page.keyboard.down("Shift");
  await t.page.keyboard.press("ArrowDown");
  await t.page.keyboard.up("Shift");
  await t.sleep(120);
  const rect = await t.page.evaluate(() => {
    const node = window.__gallerySelected()[0];
    const host = node.matches("[contenteditable='true']") ? node : node.querySelector("[contenteditable='true']");
    host.scrollIntoView({ block: "center" });
    return host.getBoundingClientRect().toJSON();
  });
  await t.page.mouse.move(rect.left + 20, rect.top + Math.min(rect.height / 2, 12));
  await t.sleep(250);
  await (await t.page.waitForSelector(".ge-handle .ge-grip", { visible: true, timeout: 5000 })).click();
  await (await t.page.waitForSelector('.ge-pop .ge-type[aria-label="代码块"]', { visible: true, timeout: 5000 })).click();
  await t.sleep(200);
  await t.page.keyboard.press("Escape");
  await t.page.keyboard.press("Escape");
  await t.settle();
  // (A new code block shows its title row, empty: `title=""`, 0.5.2's notes 6.4.)
  t.check((await file()) === "# 计划\n\n``` title=\"\"\n文字一。甲\n文字二。乙\n```\n\n后面一段。\n", "one code block of the two, saved", await file());
  await fs.writeFile(path.join(t.root, "notes", "edit.md"), md);
  await t.page.waitForFunction(() => document.querySelectorAll(".ge-conflict").length > 0, { timeout: 15000 }).catch(() => {});
  await t.sleep(1500); // every card the write raises
  const shown = await cards();
  t.check(shown.length === 1 && shown[0].includes("改回去了") && shown[0].includes("文字一。甲") && shown[0].includes("文字二。乙"), "one card, holding the reader's saved words", JSON.stringify(shown));
  if (shown.length === 0) return;
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict button")].find((button) => button.textContent === "恢复我的")?.click());
  await t.settle().catch(() => {});
  t.check(await until(async () => (await file()).startsWith("# 计划\n\n文字一。甲 文字二。乙\n\n")), "恢复我的: the reader's words in the file again (the code's lines in the paragraph the file holds, the code block not)", await file());
  t.check(await cleared(t, cards), "no card left, saved", await quietly(async () => `${JSON.stringify(await cards())} ${await t.state()}`));
}

// No card left and the page saved, waited for: 恢复我的 writing a block the page shows as another type, the page loads itself anew
// meanwhile, and a look in the middle of that finds its context gone (a machine under load: md-fuzz-10's second review).
const quietly = (look) => look().catch((error) => String(error?.message ?? error));
const cleared = (t, cards) => until(async () => (await quietly(async () => (await cards()).length === 0 && (await t.state()) === "saved")) === true);

// Until `check()` holds (the file read again every 150 ms), or `timeout` passes.
async function until(check, timeout = 8000) {
  for (const end = Date.now() + timeout; Date.now() < end;) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return false;
}

// folderEditBesideHeld's steps on `md` (md-fuzz-108's review): a block made by Enter at the end of `at`'s, `made` typed and
// saved (`saved`); an old copy (`md`) takes it out, its card; Enter at its end and `next` typed (`fast`: at once, as one
// types on), saved: `written`, the one card still the only one (the new block went as a part of the held one, refused as
// missing: a second card saying it was deleted outside, nothing written, the page held until the reader answered it);
// 恢复我的: `restored`, no card, saved.
async function besideHeld(t, context, { md, at, made, next, fast = false, saved, written, restored }) {
  const { file } = await openNotes(t, context, md);
  const cards = () => t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((card) => card.firstChild?.textContent ?? ""));
  await t.caret(at, { where: "end" });
  await t.press("Enter");
  await t.type(made);
  await t.settle();
  t.check((await file()) === saved, "the reader's block saved", await file());
  await fs.writeFile(path.join(t.root, "notes", "edit.md"), md);
  await t.page.waitForFunction(() => document.querySelectorAll(".ge-conflict").length > 0, { timeout: 15000 }).catch(() => {});
  t.check((await cards()).length === 1, "the old copy took it out: its card", JSON.stringify(await cards()));
  await t.caret(made, { where: "end" });
  if (fast) await t.page.keyboard.type(`\n${next}`);
  else {
    await t.press("Enter");
    await t.type(next);
  }
  await t.combo("Control", "s");
  t.check(await until(async () => (await file()) === written), "the block made beside it written where the page shows it", await file());
  await t.settle("held");
  t.check((await cards()).length === 1, "no second card", JSON.stringify(await cards()));
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict button")].find((button) => button.textContent === "恢复我的").click());
  await t.settle();
  t.check((await file()) === restored, "恢复我的: the held one back above it", await file());
  t.check((await cards()).length === 0, "no card left", JSON.stringify(await cards()));
}

// The same of a paragraph (an empty one waits for words: as it gets them, it would go as a part of the held one).
export async function folderEditBesideHeldParagraph(t, context) {
  const md = "# 计划\n\n前面一段。\n\n第二段。\n\n后面一段。\n";
  await besideHeld(t, context, {
    md, at: "第二段", made: "新的一段", next: "再一段",
    saved: md.replace("第二段。\n", "第二段。\n\n新的一段\n"),
    written: md.replace("第二段。\n", "第二段。\n\n再一段\n"),
    restored: md.replace("第二段。\n", "第二段。\n\n新的一段\n\n再一段\n"),
  });
}

// The same of a task (an empty one waits for words too).
export async function folderEditBesideHeldTask(t, context) {
  const md = "# 计划\n\n- [ ] 第一项\n- [x] 第二项\n- [ ] 第三项\n\n后面一段。\n";
  await besideHeld(t, context, {
    md, at: "第二项", made: "新的一项", next: "再一项",
    saved: md.replace("- [x] 第二项\n", "- [x] 第二项\n- [ ] 新的一项\n"),
    written: md.replace("- [x] 第二项\n", "- [x] 第二项\n- [ ] 再一项\n"),
    restored: md.replace("- [x] 第二项\n", "- [x] 第二项\n- [ ] 新的一项\n- [ ] 再一项\n"),
  });
}

// The same of a plain item, Enter and the words typed at once (the item's first commit has words).
export async function folderEditBesideHeldFast(t, context) {
  const md = "# 计划\n\n前面一段。\n\n1. 第一项\n2. 第二项\n3. 第三项\n\n后面一段。\n";
  await besideHeld(t, context, {
    md, at: "第二项", made: "新的一项", next: "再一项", fast: true,
    saved: md.replace("2. 第二项\n", "2. 第二项\n3. 新的一项\n").replace("3. 第三项", "4. 第三项"),
    written: md.replace("2. 第二项\n", "2. 第二项\n3. 再一项\n").replace("3. 第三项", "4. 第三项"),
    restored: md.replace("2. 第二项\n", "2. 第二项\n3. 新的一项\n4. 再一项\n").replace("3. 第三项", "5. 第三项"),
  });
}

// A list the reader made, saved, an old copy taking all of it out (its card), and an item made in it by Enter (md-fuzz-108's
// review): it waits with the list, nothing written and no card of its own; 恢复我的 writes the list with it. Taken out again
// and an item made in it again, 接受外部的 takes the list off the page with it, the page saved as the file, and the words
// its card did not show are in the list of words not saved. A third time, the page loaded again before the reader answers
// (its second review: the item's words were in no commit and in nothing the page kept, gone from the page, the file and the
// list of words not saved): the list off the page, its words, the item's too, in that list.
export async function folderEditInHeldList(t, context) {
  const md = "# 计划\n\n第一段。\n\n第二段。\n\n第三段。\n";
  const { file, doc } = await openNotes(t, context, md);
  const cards = () => t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((card) => card.firstChild?.textContent ?? ""));
  const oldCopy = async (what) => {
    await fs.writeFile(path.join(t.root, "notes", "edit.md"), md);
    await t.page.waitForFunction(() => document.querySelectorAll(".ge-conflict").length > 0, { timeout: 15000 }).catch(() => {});
    t.check((await cards()).length === 1, `${what}: the old copy took the list out, its card`, JSON.stringify(await cards()));
  };
  await t.caret("第二段", { where: "end" });
  await t.press("Enter");
  await t.type("- 新列表项");
  await t.settle();
  t.check((await file()) === md.replace("第二段。\n", "第二段。\n\n- 新列表项\n"), "the reader's list saved", await file());
  await oldCopy("first");
  await t.caret("新列表项", { where: "end" });
  await t.press("Enter");
  await t.type("再一项");
  await t.combo("Control", "s");
  await new Promise((resolve) => setTimeout(resolve, 2500));
  t.check((await file()) === md && (await cards()).length === 1, "the item made in it waits with it: nothing written, no card of its own", `${JSON.stringify(await file())} ${JSON.stringify(await cards())}`);
  t.check((await t.state()) === "held", "held", await t.state());
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict button")].find((button) => button.textContent === "恢复我的").click());
  await t.settle();
  t.check((await file()) === md.replace("第二段。\n", "第二段。\n\n- 新列表项\n- 再一项\n") && (await cards()).length === 0, "恢复我的: the list written with the item made in it, no card", await file());
  await oldCopy("again");
  await t.caret("再一项", { where: "end" });
  await t.press("Enter");
  await t.type("第三项");
  await t.combo("Control", "s");
  await new Promise((resolve) => setTimeout(resolve, 2500));
  t.check((await file()) === md && (await cards()).length === 1, "again: the item waits with it", `${JSON.stringify(await file())} ${JSON.stringify(await cards())}`);
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict button")].find((button) => button.textContent === "接受外部的").click());
  await t.settle();
  t.check((await file()) === md && (await cards()).length === 0, "接受外部的: the file as it was, no card", `${JSON.stringify(await file())} ${JSON.stringify(await cards())}`);
  t.check(!(await t.page.evaluate(() => document.querySelector("main").textContent.includes("列表项"))), "the list off the page");
  const lost = () => t.page.evaluate(() => Object.keys(localStorage).filter((key) => key.endsWith(":lost")).map((key) => localStorage.getItem(key)).join(" "));
  t.check((await lost()).includes("第三项"), "the words its card did not show listed as not saved", `${doc} ${await lost()}`);
  await t.caret("第二段", { where: "end" });
  await t.press("Enter");
  await t.type("- 又一张单");
  await t.settle();
  t.check((await file()) === md.replace("第二段。\n", "第二段。\n\n- 又一张单\n"), "a third time: the list saved", await file());
  await oldCopy("a third time");
  await t.caret("又一张单", { where: "end" });
  await t.press("Enter");
  await t.type("第四项");
  await t.combo("Control", "s");
  await new Promise((resolve) => setTimeout(resolve, 2500));
  t.check((await file()) === md && (await cards()).length === 1, "a third time: the item waits with it", `${JSON.stringify(await file())} ${JSON.stringify(await cards())}`);
  await t.page.reload({ waitUntil: "load" });
  await t.ready();
  await t.settle();
  t.check((await file()) === md && (await cards()).length === 0 && !(await t.page.evaluate(() => document.querySelector("main").textContent.includes("又一张单"))), "the page loaded again: the file as it was, the list off the page, no card", `${JSON.stringify(await file())} ${JSON.stringify(await cards())}`);
  t.check(/又一张单\\n第四项/.test(await lost()), "the list's words, the item made in it too, listed as not saved", await lost());
}

// Two blocks the reader made, a list and a paragraph, saved, an old copy taking both out (two cards); 接受外部的 on the
// list's card alone: the other card keeps the page, so the list stays on it until the page shows the file, its items
// read-only from then on (md-fuzz-108's second review: an item made in it by Enter meanwhile, its words typed, was sent
// nowhere, kept nowhere, listed nowhere, and the page shown anew took it off). Enter and words at its item's end change
// nothing; 恢复我的 on the paragraph's card: the file with the paragraph, the list off the page, no card.
export async function folderEditInHeldListTheirs(t, context) {
  const md = "# 计划\n\n第一段。\n\n第二段。\n\n第三段。\n";
  const { file } = await openNotes(t, context, md);
  const cards = () => t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((card) => card.textContent));
  const press = (words, label) => t.page.evaluate(([words, label]) => [...[...document.querySelectorAll(".ge-conflict")].find((card) => card.textContent.includes(words)).querySelectorAll("button")].find((button) => button.textContent === label).click(), [words, label]);
  await t.caret("第二段", { where: "end" });
  await t.press("Enter");
  await t.type("- 新列表项");
  await t.caret("第三段", { where: "end" });
  await t.press("Enter");
  await t.type("新的段落");
  await t.settle();
  t.check((await file()) === md.replace("第二段。\n", "第二段。\n\n- 新列表项\n").replace("第三段。\n", "第三段。\n\n新的段落\n"), "the reader's list and paragraph saved", await file());
  await fs.writeFile(path.join(t.root, "notes", "edit.md"), md);
  await t.page.waitForFunction(() => document.querySelectorAll(".ge-conflict").length > 1, { timeout: 15000 }).catch(() => {});
  t.check((await cards()).length === 2, "the old copy took both out: two cards", JSON.stringify(await cards()));
  await press("新列表项", "接受外部的");
  await t.sleep(600);
  const item = () => t.page.evaluate(() => {
    const node = [...document.querySelectorAll("main li")].find((each) => each.textContent.includes("新列表项"));
    return node ? `${node.getAttribute("contenteditable")} ${node.getAttribute("data-ge-lock")}` : "none";
  });
  t.check((await cards()).length === 1 && (await item()) === "false given-up", "接受外部的 on the list's card: one card left, the list still shown, its item read-only", `${await item()} ${JSON.stringify(await cards())}`);
  await t.caret("新列表项", { where: "end" }).catch(() => {});
  await t.press("Enter");
  await t.page.keyboard.type("丢字");
  await t.combo("Control", "s");
  await t.sleep(1500);
  const shown = () => t.page.evaluate(() => [...document.querySelectorAll("main li")].map((li) => li.textContent.trim()).join("|"));
  t.check((await shown()) === "新列表项" && !(await t.page.evaluate(() => document.querySelector("main").textContent.includes("丢字"))), "Enter and words at its end: nothing changed in it", await shown());
  await press("新的段落", "恢复我的");
  await t.settle();
  t.check((await file()) === md.replace("第三段。\n", "第三段。\n\n新的段落\n"), "恢复我的 on the paragraph's card: it written back, the list not", await file());
  // The last decision reloads the file without the list. A saved file can precede that navigation.
  // Read the paragraph, list and cards from one live document, never from the blank between loads.
  let seen;
  const restored = await context.waitFor(t, async () => {
    seen = await t.page.evaluate(() => ({
      text: document.querySelector("html[data-ge-editing] main")?.textContent ?? "",
      cards: document.querySelectorAll(".ge-conflict").length,
    }));
    return seen.cards === 0 && seen.text.includes("新的段落") && !seen.text.includes("新列表项") && !seen.text.includes("丢字");
  });
  t.check(restored, "the paragraph back on screen, no card and no list", JSON.stringify(seen));
}

// Words typed straight into a block an old copy took out, its card standing (held-rematch; md-fuzz-108's review, its case
// `typedIn`): they wait with that card, nothing written and no card of their own (they went as a change of a block the file
// has none of, refused as missing: a second card saying it was deleted outside, the page held until the reader answered it,
// 恢复我的 on the first leaving the second); 恢复我的 writes the block with them, no card, saved. Taken out again and typed in
// again, 接受外部的: the file as it was, no card, and the words its card did not show in the list of words not saved. A third
// time, the page loaded again while the card stands: the file as it was, no card, the words typed in the block after its
// card came listed as not saved (what the crash buffer makes of them: offfile-scope, 2026-12-13).
export async function folderEditTypedInHeld(t, context) {
  const md = "# 计划\n\n前面一段。\n\n1. 第一项\n2. 第二项\n3. 第三项\n\n后面一段。\n";
  const { file } = await openNotes(t, context, md);
  const cards = () => t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((card) => card.firstChild?.textContent ?? ""));
  const oldCopy = async (what) => {
    await fs.writeFile(path.join(t.root, "notes", "edit.md"), md);
    await t.page.waitForFunction(() => document.querySelectorAll(".ge-conflict").length > 0, { timeout: 15000 }).catch(() => {});
    t.check((await cards()).length === 1, `${what}: the old copy took the item out, its card`, JSON.stringify(await cards()));
  };
  await t.caret("第二项", { where: "end" });
  await t.press("Enter");
  await t.type("新的一项");
  await t.settle();
  t.check((await file()) === md.replace("2. 第二项\n", "2. 第二项\n3. 新的一项\n").replace("3. 第三项", "4. 第三项"), "the reader's item saved", await file());
  await oldCopy("first");
  await t.caret("新的一项", { where: "end" });
  await t.type("加字");
  await t.combo("Control", "s");
  await new Promise((resolve) => setTimeout(resolve, 2500));
  t.check((await file()) === md && (await cards()).length === 1, "the words typed in it wait with it: nothing written, no card of their own", `${JSON.stringify(await file())} ${JSON.stringify(await cards())}`);
  t.check((await t.state()) === "held", "held", await t.state());
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict button")].find((button) => button.textContent === "恢复我的").click());
  await t.settle();
  t.check((await file()) === md.replace("2. 第二项\n", "2. 第二项\n3. 新的一项加字\n").replace("3. 第三项", "4. 第三项") && (await cards()).length === 0, "恢复我的: the item written with the words typed in it, no card", `${JSON.stringify(await file())} ${JSON.stringify(await cards())}`);
  await oldCopy("again");
  await t.caret("新的一项加字", { where: "end" });
  await t.type("再加");
  await t.combo("Control", "s");
  await new Promise((resolve) => setTimeout(resolve, 2500));
  t.check((await file()) === md && (await cards()).length === 1, "again: the words wait with it", `${JSON.stringify(await file())} ${JSON.stringify(await cards())}`);
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict button")].find((button) => button.textContent === "接受外部的").click());
  await t.settle();
  t.check((await file()) === md && (await cards()).length === 0, "接受外部的: the file as it was, no card", `${JSON.stringify(await file())} ${JSON.stringify(await cards())}`);
  t.check(!(await t.page.evaluate(() => document.querySelector("main").textContent.includes("新的一项"))), "the item off the page");
  const lost = () => t.page.evaluate(() => Object.keys(localStorage).filter((key) => key.endsWith(":lost")).map((key) => localStorage.getItem(key)).join(" "));
  t.check((await lost()).includes("新的一项加字再加"), "the words its card did not show listed as not saved", await lost());
  // A third time, the page loaded again while the card stands (offfile-scope: what the crash buffer makes of the words
  // typed in it after its card came): the file as it was, no card, those words listed as not saved.
  await t.caret("第二项", { where: "end" });
  await t.press("Enter");
  await t.type("第三回的项");
  await t.settle();
  t.check((await file()) === md.replace("2. 第二项\n", "2. 第二项\n3. 第三回的项\n").replace("3. 第三项", "4. 第三项"), "a third time: the item saved", await file());
  await oldCopy("a third time");
  await t.caret("第三回的项", { where: "end" });
  await t.type("又打的字");
  await t.combo("Control", "s");
  await new Promise((resolve) => setTimeout(resolve, 2500));
  t.check((await file()) === md && (await cards()).length === 1, "a third time: the words wait with it", `${JSON.stringify(await file())} ${JSON.stringify(await cards())}`);
  await t.page.reload({ waitUntil: "load" });
  await t.ready();
  await t.settle();
  t.check((await file()) === md && (await cards()).length === 0 && !(await t.page.evaluate(() => document.querySelector("main").textContent.includes("第三回的项"))), "the page loaded again: the file as it was, the item off the page, no card", `${JSON.stringify(await file())} ${JSON.stringify(await cards())}`);
  t.check((await lost()).includes("第三回的项又打的字"), "the words typed in it after its card came listed as not saved", await lost());
}

// Enter at a paragraph's end (stage P3a): the empty paragraph it leaves is no change Markdown can hold, so nothing is
// written and no card shows; the page keeps it, and its words are written once typed. A write outside meanwhile is
// taken in where the page stands, the empty paragraph kept.
export async function folderEditEmpty(t, context) {
  const { file } = await openNotes(t, context);
  const before = await file();
  await t.caret("第一段", { where: "end" });
  await t.press("Enter");
  await t.combo("Control", "s");
  await t.settle();
  t.check(await t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length === 0 && document.querySelectorAll("main p[data-ge-new]").length === 1), "an empty paragraph on the page, no card");
  t.check((await file()) === before, "nothing written", await file());
  t.check(!(await t.status()).includes("没有保存"), "nothing said of it", await t.status());
  // Written outside meanwhile: taken in, the empty paragraph and the caret in it kept.
  const shown = t.reloaded();
  await fs.writeFile(path.join(t.root, "notes", "edit.md"), before.replace("留给外面改", "外面改过了"));
  await shown;
  t.check(t.lastShown === "pull", "taken in where the page stands", t.lastShown);
  t.check(await t.page.evaluate(() => document.querySelectorAll("main p[data-ge-new]").length === 1 && document.activeElement?.matches?.("p[data-ge-new]")), "the empty paragraph and the caret in it kept");
  await t.type("回车后的新段落");
  await t.settle();
  t.check((await file()) === before.replace("第一段，原来的字。\n", "第一段，原来的字。\n\n回车后的新段落\n").replace("留给外面改", "外面改过了"), "its words written once typed", await file());
  t.check(await t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length === 0), "no card");
}

// A paragraph of the file emptied (2026-12-13, md-empty-para): Markdown holds no
// empty paragraph, so it is deleted from the file (its lines and one blank line beside them), no card, nothing held, the
// empty paragraph and the caret kept on the page; what is typed there written where it stood. One holding a footnote's
// reference alone, Backspace right after it: the reference, its footnote (its last reference) and the paragraph out of
// the file, no card (main had one card for the first, three for the second). Reloaded, the emptied paragraph is gone.
export async function folderEditEmptied(t, context) {
  const TEXT = "# 删空\n\n前一段。\n\n字\n\n后一段。\n\n[^1]\n\n最后一段。\n\n[^1]: 脚注的字。\n";
  const { file } = await openNotes(t, context, TEXT);
  const cards = () => t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length);
  // (Saved or held: main held it, a card of it.)
  const done = async () => { await t.sleep(150); await t.page.waitForFunction(() => ["saved", "held"].includes(document.documentElement.getAttribute("data-ge-save")), { timeout: 15000 }); await t.sleep(100); };
  await t.caret("字", { where: "end" });
  await t.press("Backspace");
  await done();
  t.check((await cards()) === 0, "a paragraph emptied: no card");
  t.check((await file()) === TEXT.replace("字\n\n", ""), "deleted from the file, one blank line with it", JSON.stringify(await file()));
  const kept = await t.page.evaluate(() => {
    const p = document.activeElement;
    return { empty: p?.matches?.("main p") && p.textContent === "", before: p?.previousElementSibling?.textContent, after: p?.nextElementSibling?.textContent };
  });
  t.check(kept.empty && kept.before === "前一段。" && kept.after === "后一段。", "the empty paragraph and the caret kept where it stood", JSON.stringify(kept));
  t.check(!/没有保存|存不下/.test(await t.status()), "nothing said of it", await t.status());
  await t.type("新的字");
  await t.settle();
  t.check((await file()) === TEXT.replace("字\n", "新的字\n"), "what is typed there written where it stood", JSON.stringify(await file()));
  // A paragraph holding a reference alone: End (after the reference), Backspace takes it and its footnote, the paragraph
  // left empty deleted with them.
  await t.page.evaluate(() => {
    const ref = document.querySelector('main .doc-md-atom[data-md-fn="1"]');
    const host = ref.closest("[contenteditable='true']");
    host.scrollIntoView({ block: "center" });
    host.focus();
    const range = document.createRange();
    range.setStartAfter(ref);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await t.press("End");
  await t.sleep(200);
  await t.press("Backspace");
  await done();
  t.check((await cards()) === 0, "the reference's paragraph emptied with it: no card");
  t.check((await file()) === "# 删空\n\n前一段。\n\n新的字\n\n后一段。\n\n最后一段。\n", "the reference, its footnote and the paragraph out of the file", JSON.stringify(await file()));
  await t.page.reload({ waitUntil: "load" });
  await t.ready();
  const words = await t.page.evaluate(() => [...document.querySelectorAll("main > p")].map((p) => p.textContent));
  t.check(JSON.stringify(words) === JSON.stringify(["前一段。", "新的字", "后一段。", "最后一段。"]), "reloaded: no empty paragraph left", JSON.stringify(words));
}

// A paragraph of the file emptied, saved, then the reader's own words typed there and saved, an old copy of the file over
// them (an Agent writing back what it read before: the paragraph as it was): a card of the reader's block, 恢复我的 putting
// it back, nothing lost (md-empty-para's review, 2026-12-13: the block written anew under the id of the paragraph it
// replaced, the old copy's paragraph matched to that id hid it, no card, the page showing the old words).
export async function folderEditEmptiedOldCopy(t, context) {
  const TEXT = "# 删空\n\n前一段。\n\n字和词\n\n后一段。\n";
  const { file, root } = await openNotes(t, context, TEXT);
  const done = async () => { await t.sleep(150); await t.page.waitForFunction(() => ["saved", "held"].includes(document.documentElement.getAttribute("data-ge-save")), { timeout: 15000 }); await t.sleep(100); };
  const cards = () => t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((node) => node.textContent));
  await t.caret("字和词", { where: "all" });
  await t.press("Backspace");
  await done();
  t.check((await file()) === TEXT.replace("字和词\n\n", ""), "emptied: deleted from the file", JSON.stringify(await file()));
  await t.type("读者新写的");
  await done();
  t.check((await file()) === TEXT.replace("字和词", "读者新写的"), "typed: written where it stood", JSON.stringify(await file()));
  await fs.writeFile(path.join(root, "edit.md"), TEXT);
  await t.page.waitForFunction(() => document.querySelectorAll(".ge-conflict").length > 0, { timeout: 15000 }).catch(() => {});
  const shown = await cards();
  t.check(shown.length === 1 && shown[0].includes("读者新写的") && shown[0].includes("恢复我的"), "the old copy over the reader's words: a card of them", JSON.stringify(shown));
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict button")].find((button) => button.textContent === "恢复我的")?.click());
  await done();
  t.check((await file()).includes("\n读者新写的\n"), "恢复我的: the reader's words back in the file", JSON.stringify(await file()));
  t.check((await cards()).length === 0, "the card gone", JSON.stringify(await cards()));
}

// An empty paragraph waiting for words (one a paragraph of the file emptied left, one Enter made) while a write outside
// changes the paragraph after it or the one before it, so that the pull takes that one out and puts the file's in (its
// shadow id matched by no words, `missing`): the empty paragraph stays between its two neighbours, the caret in it, and
// what is typed there is written where it stands (pull-empty-place, 2026-12-14: main left it at the end of its box, or at
// its top, the caret with it, the words written there).
export async function folderEditEmptyPlace(t, context) {
  const TEXT = "# 删空\n\n前一段。\n\n字和词\n\n后一段。\n";
  // Each case in a note of its own (written before the folder is added, so its tree lists them all), its page opened afresh.
  await fs.mkdir(path.join(t.root, "notes"), { recursive: true });
  for (const name of ["before.md", "enter.md", "enter-own.md"]) await fs.writeFile(path.join(t.root, "notes", name), TEXT);
  await fs.writeFile(path.join(t.root, "notes", "tasks.md"), TASKS_PLACE);
  const { folder, file, root } = await openNotes(t, context, TEXT);
  const origin = new URL(t.home()).origin;
  const done = async () => { await t.sleep(150); await t.page.waitForFunction(() => ["saved", "held"].includes(document.documentElement.getAttribute("data-ge-save")), { timeout: 15000 }); await t.sleep(100); };
  const words = () => t.page.evaluate(() => [...document.querySelectorAll("main > p")].map((p) => p.textContent));
  const caretEmpty = () => t.page.evaluate(() => {
    const p = document.activeElement;
    const anchor = getSelection().anchorNode;
    return Boolean(p?.matches?.("main > p") && p.textContent === "" && anchor && p.contains(anchor));
  });
  const cards = () => t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length);
  const open = async (name) => {
    const doc = await t.page.evaluate(async ({ id, name }) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === name)?.id ?? null, { id: folder.id, name });
    t.check(/^[a-z2-7]{26}$/.test(doc ?? ""), `${name}: its document's id`);
    await t.page.goto(`${origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
    await t.ready();
    return () => fs.readFile(path.join(root, name), "utf8");
  };
  const outside = async (read, name, from, to) => {
    const shown = t.reloaded();
    await fs.writeFile(path.join(root, name), (await read()).replace(from, to));
    await shown;
    t.check(t.lastShown === "pull", `${name}: taken in where the page stands`, t.lastShown);
  };
  const cases = [
    { name: "edit.md", how: "emptied", from: "后一段。", to: "后一段，Agent 改的。", page: ["前一段。", "", "后一段，Agent 改的。"], written: "# 删空\n\n前一段。\n\n新的字\n\n后一段，Agent 改的。\n" },
    { name: "before.md", how: "emptied", from: "前一段。", to: "前一段，Agent 改的。", page: ["前一段，Agent 改的。", "", "后一段。"], written: "# 删空\n\n前一段，Agent 改的。\n\n新的字\n\n后一段。\n" },
    { name: "enter.md", how: "enter", from: "后一段。", to: "后一段，Agent 改的。", page: ["前一段。", "字和词", "", "后一段，Agent 改的。"], written: "# 删空\n\n前一段。\n\n字和词\n\n新的字\n\n后一段，Agent 改的。\n" },
    { name: "enter-own.md", how: "enter", from: "字和词", to: "字和词，Agent 改的。", page: ["前一段。", "字和词，Agent 改的。", "", "后一段。"], written: "# 删空\n\n前一段。\n\n字和词，Agent 改的。\n\n新的字\n\n后一段。\n" },
  ];
  for (const each of cases) {
    const read = each.name === "edit.md" ? file : await open(each.name);
    if (each.how === "emptied") {
      await t.caret("字和词", { where: "all" });
      await t.press("Backspace");
      await done();
      t.check((await read()) === TEXT.replace("字和词\n\n", ""), `${each.name}: emptied, deleted from the file`, JSON.stringify(await read()));
    } else {
      await t.caret("字和词", { where: "end" });
      await t.press("Enter");
      await t.combo("Control", "s");
      await done();
      t.check((await read()) === TEXT, `${each.name}: Enter's empty paragraph, nothing written`, JSON.stringify(await read()));
    }
    t.check(await caretEmpty(), `${each.name}: the caret in the empty paragraph`);
    await outside(read, each.name, each.from, each.to);
    const shown = await words();
    t.check(JSON.stringify(shown) === JSON.stringify(each.page), `${each.name}: the empty paragraph between its neighbours`, JSON.stringify(shown));
    t.check(await caretEmpty(), `${each.name}: the caret still in it`);
    if (each.name === "enter.md") {
      // The reader's Enter undone and redone after the write: their empty paragraph out and back where it stood, the
      // Agent's heading staying (history.mjs pulled: the paragraph moved back by the pull is in its step's lists there).
      await t.combo("Control", "z");
      await t.sleep(300);
      t.check(JSON.stringify(await words()) === JSON.stringify(each.page.filter((line) => line !== "")), `${each.name}: Ctrl+Z takes the empty paragraph out`, JSON.stringify(await words()));
      await t.combo("Control", "y");
      await t.sleep(300);
      t.check(JSON.stringify(await words()) === JSON.stringify(each.page), `${each.name}: Ctrl+Y puts it back between its neighbours`, JSON.stringify(await words()));
      t.check(await caretEmpty(), `${each.name}: the caret in it again`);
    }
    await t.type("新的字");
    await done();
    t.check((await read()) === each.written, `${each.name}: what is typed there written where it stands`, JSON.stringify(await read()));
    t.check((await cards()) === 0, `${each.name}: no card`);
  }
  // In a list: Enter's empty task waits for words among the items, the item after it changed outside.
  const read = await open("tasks.md");
  await t.caret("第一项", { where: "end" });
  await t.press("Enter");
  await t.combo("Control", "s");
  await done();
  t.check((await read()) === TASKS_PLACE, "tasks.md: Enter's empty task, nothing written", JSON.stringify(await read()));
  await outside(read, "tasks.md", "第二项", "第二项，Agent 改的");
  const items = await t.page.evaluate(() => [...document.querySelectorAll("main li")].map((li) => li.textContent));
  t.check(JSON.stringify(items) === JSON.stringify(["第一项", "", "第二项，Agent 改的", "第三项"]), "tasks.md: the empty task between its neighbours", JSON.stringify(items));
  t.check(await t.page.evaluate(() => { const anchor = getSelection().anchorNode; const item = (anchor?.nodeType === 1 ? anchor : anchor?.parentElement)?.closest("li"); return Boolean(item && item.textContent === ""); }), "tasks.md: the caret still in it");
  await t.type("新的项");
  await done();
  t.check((await read()) === "# 清单\n\n- [ ] 第一项\n- [ ] 新的项\n- [ ] 第二项，Agent 改的\n- [ ] 第三项\n", "tasks.md: what is typed there written where it stands", JSON.stringify(await read()));
  t.check((await cards()) === 0, "tasks.md: no card");
}
const TASKS_PLACE = "# 清单\n\n- [ ] 第一项\n- [ ] 第二项\n- [ ] 第三项\n";

export async function folderEditRefused(t, context) {
  const { file } = await openNotes(t, context);
  const before = await file();
  // A backtick typed in inline code: Markdown cannot say it there (put.mjs refuses it), nothing written.
  await t.caret("第二段", { after: "co" });
  await t.page.evaluate(() => document.execCommand("insertText", false, "`"));
  await t.combo("Control", "s");
  await t.settle("held");
  t.check((await file()) === before, "nothing written", await file());
  const card = await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((node) => ({ text: node.textContent, buttons: [...node.querySelectorAll("button")].map((button) => button.textContent) })));
  t.check(card.length === 1 && card[0].text.includes("这处改动没法用 Markdown 准确表示，没有保存"), "a card says Markdown cannot say it", JSON.stringify(card));
  t.check(card[0]?.buttons.includes("撤销这处改动") && card[0].buttons.includes("复制内容"), "撤销这处改动 and 复制内容", JSON.stringify(card[0]?.buttons));
  t.check((await t.status()).includes("存不下"), "the page says what could not be saved", await t.status());
  // 撤销这处改动: the file's words back, the card gone, nothing held.
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict button")].find((button) => button.textContent === "撤销这处改动").click());
  await t.settle("saved");
  t.check(await t.page.evaluate(() => !document.querySelector(".ge-conflict") && [...document.querySelectorAll("main code")].some((node) => node.textContent === "code")), "the card gone, the file's words on the page");
  t.check((await file()) === before, "the file as it was");
  // The next edit saves as ever.
  await t.caret("第三段", { after: "外面改" });
  await t.type("好");
  await t.settle();
  t.check((await file()) === before.replace("外面改", "外面改好"), "and the next words saved", await file());
}

// A task among plain items, as the demo's 项目计划.md has it.
const TASKS = "# 计划\n\n- 第一项\n- 第二项，带 **粗体** 和 `行内代码`\n  - 嵌套的一项\n\n- [x] 已经做完的事\n- [ ] 还没做的事\n\n后面一段。\n";

export async function folderTasks(t, context) {
  const { page } = t;
  const { file } = await openNotes(t, context, TASKS);
  const cards = () => page.evaluate(() => document.querySelectorAll(".ge-conflict").length);
  const looks = await page.evaluate(() => {
    const items = [...document.querySelectorAll("main li")];
    const of = (words) => items.find((node) => node.firstChild?.textContent?.startsWith(words));
    const box = (item) => { const style = getComputedStyle(item, "::before"); return { width: style.width, radius: style.borderTopLeftRadius, border: style.borderTopWidth, background: style.backgroundColor, image: style.backgroundImage !== "none" }; };
    return { done: of("已经做完的事") && box(of("已经做完的事")), open: of("还没做的事") && box(of("还没做的事")), plain: of("第一项") && box(of("第一项")), atoms: document.querySelectorAll("main .doc-md-atom").length, marked: document.querySelectorAll("main li[data-md-task]").length };
  });
  t.check(looks.atoms === 0 && looks.marked === 2, "the tasks are items marked tasks, no box among their words", JSON.stringify(looks));
  t.check(looks.open?.width === "16px" && looks.open.radius === "5px" && !looks.open.image && looks.done?.image, "each a to-do's box where its bullet would be, the done one checked", JSON.stringify(looks));
  t.check(looks.plain?.width !== "16px", "a plain item keeps its bullet", JSON.stringify(looks.plain));
  // A click on the open one's box ticks it: its one character.
  const spot = await page.evaluate(() => {
    const item = [...document.querySelectorAll("main li")].find((node) => node.textContent.startsWith("还没做的事"));
    const rect = item.getBoundingClientRect();
    return { x: rect.left - 14, y: rect.top + 13 };
  });
  await page.mouse.click(spot.x, spot.y);
  await t.settle();
  t.check((await file()) === TASKS.replace("- [ ] 还没", "- [x] 还没"), "a click on its box: [x], nothing else", await file());
  await t.combo("Control", "z");
  await t.settle();
  t.check((await file()) === TASKS, "undone: [ ] again", await file());
  // Backspace at the start of the done one: text where it stood, the task after it a to-do list of its own, no card.
  await t.caret("已经做完的事", { where: "start" });
  await t.press("Backspace");
  await t.settle();
  t.check((await file()) === TASKS.replace("\n- [x] 已经做完的事\n- [ ] 还没做的事\n", "\n已经做完的事\n\n- [ ] 还没做的事\n"), "Backspace: text where it stood, written as Markdown", await file());
  t.check((await cards()) === 0, "no card");
  await t.combo("Control", "z");
  await t.settle();
  t.check((await file()).includes("- [x] 已经做完的事\n- [ ] 还没做的事\n") && !(await file()).includes("\n已经做完的事\n"), "Ctrl+Z: the task back in its list, ticked", await file());
  t.check((await cards()) === 0, "no card");
  // Enter at the end of a task: a task, written once it has words.
  await t.caret("还没做的事", { where: "end" });
  await t.press("Enter");
  await t.settle();
  t.check(!(await file()).includes("[ ]\n") && (await cards()) === 0, "an empty task: nothing written yet, no card", await file());
  await t.type("新的一项");
  await t.settle();
  t.check((await file()).includes("- [ ] 还没做的事\n- [ ] 新的一项\n"), "its words: a new task", await file());
  t.check((await cards()) === 0, "no card");
}

// What the writer refuses whole: the commit sent with nothing of it, each of its changes answered as Markdown's refusal
// (`markdown`), the file as it was. (Since Gallery writes a task's Backspace, nothing the page makes is refused so; the
// page's side is what this asks of.)
async function refuseWhole(page) {
  await page.evaluate(() => {
    const real = window.fetch;
    window.__refuse = true;
    window.fetch = async (url, init) => {
      if (!String(url).endsWith("/edit/commit") || !window.__refuse) return real(url, init);
      const body = JSON.parse(init.body);
      const units = (body.units ?? []).map((unit) => unit.key);
      const texts = (body.texts ?? []).map((text) => text.key);
      const answer = await (await real(url, { ...init, body: JSON.stringify({ ...body, units: [], texts: [], request: null }) })).json();
      answer.units = [...(answer.units ?? []), ...units.map((key) => ({ key, status: "conflict", reason: "markdown" }))];
      answer.texts = [...(answer.texts ?? []), ...texts.map((key) => ({ key, status: "conflict", reason: "markdown" }))];
      return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
    };
  });
}

export async function folderEditRefusedTogether(t, context) {
  const { page } = t;
  const md = "# 计划\n\n- 第一项\n- 第二项\n\n- [x] 已经做完的事\n- [ ] 还没做的事\n\n后面一段。\n";
  const { file } = await openNotes(t, context, md);
  const cards = () => page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((node) => node.textContent));
  await refuseWhole(page);
  await t.caret("已经做完的事", { where: "start" });
  await t.press("Backspace");
  await t.combo("Control", "s");
  await t.settle("held");
  const held = await cards();
  t.check(held.length === 2 && held.every((text) => text.includes("这处改动没法用 Markdown 准确表示")), "two cards: the conversion with its move, and the new list", JSON.stringify(held));
  t.check((await file()) === md, "nothing written");
  await page.evaluate(() => { window.__refuse = false; });
  // 撤销这处改动 on one: both settled, the page shown as the file has it.
  const shown = t.reloaded();
  await page.evaluate(() => [...document.querySelectorAll(".ge-conflict button")].find((button) => button.textContent === "撤销这处改动").click());
  await shown;
  await t.sleep(500);
  t.check((await cards()).length === 0, "no card left, none new", JSON.stringify(await cards()));
  t.check(await page.evaluate(() => [...document.querySelectorAll("main > ul > li")].map((node) => node.textContent.trim()).join("|") === "第一项|第二项|已经做完的事|还没做的事"), "the page as the file: the list whole");
  t.check((await file()) === md, "the file as it was", await file());
  await t.caret("后面一段", { where: "end" });
  await t.type("好");
  await t.settle();
  t.check((await file()) === md.replace("后面一段。", "后面一段。好"), "the next words saved", await file());
  t.check((await cards()).length === 0, "and no card");
}

// A change the writer refuses whole together with words typed in a paragraph (the cards a group: S1-1c of the cross-check of
// 2026-12-13): more words typed in that paragraph after the cards came, nothing written; 撤销这处改动 on its card: the
// page shown as the file has it, the file as it was, and the words its card did not show listed as not saved (they went
// with the page shown anew without a word).
export async function folderEditRefusedTogetherTyped(t, context) {
  const { page } = t;
  const md = "# 计划\n\n- 第一项\n- 第二项\n\n- [x] 已经做完的事\n- [ ] 还没做的事\n\n后面一段。\n";
  const { file } = await openNotes(t, context, md);
  const cards = () => page.evaluate(() => [...document.querySelectorAll(".ge-conflict")].map((node) => node.textContent));
  await refuseWhole(page);
  await t.offline();
  await t.caret("后面一段", { where: "end" });
  await t.type("先打的字");
  await t.caret("已经做完的事", { where: "start" });
  await t.press("Backspace");
  await t.offline(false);
  await t.combo("Control", "s");
  await t.settle("held");
  const held = await cards();
  t.check(held.length === 3 && held.every((text) => text.includes("这处改动没法用 Markdown 准确表示")) && held.some((text) => text.includes("先打的字")), "three cards, one change: the words, the conversion with its move, the new list", JSON.stringify(held));
  await t.caret("先打的字", { where: "end" });
  await t.type("卡片之后补的字");
  await new Promise((resolve) => setTimeout(resolve, 2500));
  t.check((await file()) === md && (await cards()).length === 3, "words typed after: nothing written, the cards stand", `${JSON.stringify(await file())} ${JSON.stringify(await cards())}`);
  await page.evaluate(() => { window.__refuse = false; });
  const shown = t.reloaded();
  await page.evaluate(() => [...[...document.querySelectorAll(".ge-conflict")].find((card) => card.textContent.includes("先打的字")).querySelectorAll("button")].find((button) => button.textContent === "撤销这处改动").click());
  await shown;
  await t.sleep(500);
  t.check((await cards()).length === 0, "no card left, none new", JSON.stringify(await cards()));
  t.check((await file()) === md, "the file as it was", await file());
  t.check(!(await page.evaluate(() => document.querySelector("main").textContent.includes("先打的字"))), "the page as the file");
  const lost = await page.evaluate(() => Object.keys(localStorage).filter((key) => key.endsWith(":lost")).map((key) => localStorage.getItem(key)).join(" "));
  t.check(lost.includes("先打的字卡片之后补的字"), "the words its card did not show listed as not saved", lost);
}

export async function folderMarkdownLooks(t, context) {
  const { page } = t;
  const md = "# 样子\n\n> [!NOTE]\n> 说明的第一段。\n>\n> 第二段。\n\n> 引用的第一段。\n>\n> 引用的第二段。\n\n```js\nconst a = 1;\n```\n\n后面一段。\n";
  const { doc, folder } = await openNotes(t, context, md);
  // A code block of no title, from the first frame: its height the same before and after the editor starts.
  const watch = await page.evaluateOnNewDocument(() => {
    window.__codeHeights = [];
    const look = () => {
      const code = document.querySelector(".doc-code");
      if (code) window.__codeHeights.push(Math.round(code.getBoundingClientRect().height));
      if (performance.now() < 4000) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
  await t.ready();
  await t.sleep(300);
  const heights = [...new Set(await page.evaluate(() => window.__codeHeights))];
  await page.removeScriptToEvaluateOnNewDocument(watch.identifier);
  t.check(heights.length === 1, "the code block's height never changes as the page opens", JSON.stringify(heights));
  const code = await page.evaluate(() => {
    const block = document.querySelector(".doc-code");
    const first = block.querySelector("pre").getBoundingClientRect();
    // Its title element there, hidden (doc-code--notitle: a fence of no title, 0.5.2's notes 6.4).
    const title = block.querySelector(".doc-code-title");
    return { title: Boolean(title) && getComputedStyle(title).display !== "none", gap: Math.round(first.top - block.getBoundingClientRect().top) };
  });
  t.check(!code.title && code.gap === 0, "no title: its code from its top edge", JSON.stringify(code));
  // A GitHub alert (a 提示块 of its type, 0.5.2): its handle by its title's line; its first paragraph's own by that paragraph.
  const alert = await page.evaluate(() => { const node = document.querySelector(".doc-callout[data-callout]"); const rect = node.getBoundingClientRect(); const first = node.querySelector("p").getBoundingClientRect(); return { left: rect.left, top: rect.top, title: rect.top + 8 + 8, paragraph: (first.top + first.bottom) / 2 }; });
  const grip = () => page.evaluate(() => { const rect = document.querySelector(".ge-grip")?.getBoundingClientRect(); return rect?.height ? (rect.top + rect.bottom) / 2 : null; });
  await page.mouse.move(alert.left + 40, alert.top + 6);
  await t.sleep(300);
  const onTitle = await grip();
  t.check(onTitle !== null && Math.abs(onTitle - alert.title) <= 2, "the alert's handle by its title's line", JSON.stringify({ onTitle, alert }));
  await page.mouse.move(alert.left + 40, alert.paragraph);
  await t.sleep(300);
  const onParagraph = await grip();
  t.check(onParagraph !== null && Math.abs(onParagraph - alert.paragraph) <= 2, "its first paragraph's own handle by that paragraph", JSON.stringify({ onParagraph, alert }));
  // What a quote and an alert hold: as close as a paragraph's lines (--doc-quote-gap: 4px), the title's line too.
  const gaps = await page.evaluate(() => {
    const [alertNode, quote] = document.querySelectorAll("main > .doc-callout, main > blockquote");
    const between = (block) => { const [a, b] = block.querySelectorAll(":scope > p"); return Math.round(b.getBoundingClientRect().top - a.getBoundingClientRect().bottom); };
    return { alert: between(alertNode), quote: between(quote), title: getComputedStyle(alertNode, "::before").marginBottom };
  });
  t.check(gaps.alert === 4 && gaps.quote === 4 && gaps.title === "9px", "a quote's and an alert's paragraphs 4px apart, the alert's title 9px over them", JSON.stringify(gaps));
}

// md-blocks (2026-12-13; docs/folders.md "Pictures"; the user's word: md里面的图片怎么是不能编辑的，也不能放大…和gallery尽可能
// 一样): a README's centred picture of a width (`<p align="center"><img … width="240"></p>`) is an image block of the page,
// its tools a Gallery image's but its caption (对齐方式, 展开, 更多) and its four grips; put at the right, the one line of
// its wrapper changed; a corner dragged, its width in whole pixels, the page's share the one the file reads back as;
// opened large by a double-click; a picture of the web that does not load a grey pill of its words, one of the folder that
// is not there a box saying so, its address kept, neither opened large; nothing but the note written.
export async function folderMarkdownPictures(t, context) {
  const { page } = t;
  const root = path.join(t.root, "notes");
  await fs.mkdir(path.join(root, "assets"), { recursive: true });
  await fs.writeFile(path.join(root, "assets", "pic.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300"><rect width="480" height="300" fill="#4a90d9"/><circle cx="240" cy="150" r="90" fill="#f5c542"/></svg>');
  const md = '# 图片\n\n<p align="center">\n  <img src="assets/pic.svg" width="240" alt="图">\n</p>\n\n段落 ![坏的徽章](http://127.0.0.1:9/x.svg) 接着写。\n\n![没有的图](assets/nope.png)\n';
  const { file, before } = await openNotes(t, context, md);
  await page.waitForFunction(() => document.querySelector("main figure.doc-image img")?.naturalWidth > 0, { timeout: 10000, polling: 50 });
  const figure = () => page.evaluate(() => {
    const node = document.querySelector('main figure.doc-image img[data-ge-src="assets/pic.svg"]')?.closest("figure");
    return node && { classes: node.className, span: node.style.getPropertyValue("--doc-span").trim(), raw: Boolean(node.closest(".doc-md-raw")) };
  });
  const shown = await figure();
  t.check(shown && !shown.raw && shown.classes === "doc-image" && shown.span === "0.337", "the HTML picture: an image block, centred, 240 of 712", JSON.stringify(shown));

  const rectOf = () => page.evaluate(() => {
    const img = document.querySelector('main img[data-ge-src="assets/pic.svg"]');
    img.scrollIntoView({ block: "center" });
    return img.getBoundingClientRect().toJSON();
  });
  const select = async () => {
    const rect = await rectOf();
    await page.mouse.move(rect.left + rect.width / 2, rect.top + rect.height / 2);
    await t.sleep(150);
    await page.mouse.click(rect.left + rect.width / 2, rect.top + rect.height / 2);
    await t.sleep(250);
    return rect;
  };
  await select();
  const tools = await page.evaluate(() => [...document.querySelectorAll(".ge-media-bar .ge-media-tool")].filter((tool) => tool.style.display !== "none").map((tool) => tool.getAttribute("aria-label")));
  t.check(JSON.stringify(tools) === JSON.stringify(["对齐方式", "标题", "展开", "更多"]) && (await page.$$(".ge-image-grip")).length === 4, "a click on it: a Gallery image's toolbar (its caption since 052-md-image), and four grips", JSON.stringify(tools));

  // 对齐方式: at the right, its wrapper's align alone changed.
  await page.evaluate(() => document.querySelector('.ge-media-tool[aria-label="对齐方式"]').click());
  await t.sleep(250);
  await page.evaluate(() => document.querySelector('.ge-image-align [data-side="right"]').click());
  await t.settle();
  const right = md.replace('<p align="center">', '<p align="right">');
  t.check((await file()) === right, "at the right: the one line of its wrapper changed", await file());

  // A corner dragged: wider, its width in whole pixels, the page's share the one the file reads back as.
  await select();
  const grip = await page.evaluate(() => document.querySelector('.ge-image-grip[data-corner="sw"]').getBoundingClientRect().toJSON());
  await page.mouse.move(grip.left + grip.width / 2, grip.top + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.left + grip.width / 2 - 40, grip.top + grip.height / 2 + 5, { steps: 4 });
  await page.mouse.move(grip.left + grip.width / 2 - 80, grip.top + grip.height / 2 + 10, { steps: 4 });
  await page.mouse.up();
  await t.settle();
  const text = await file();
  const width = Number(/<img src="assets\/pic\.svg" alt="图" width="(\d+)">/.exec(text)?.[1]);
  const sized = await figure();
  t.check(width > 260 && width < 712 && text === right.replace('<img src="assets/pic.svg" width="240" alt="图">', `<img src="assets/pic.svg" alt="图" width="${width}">`) && sized.span === String(Math.round((width / 712) * 1000) / 1000) && sized.classes.includes("doc-image--right"), "a corner dragged: wider, its width in whole pixels, the page's share the file's", JSON.stringify({ width, sized, text }));

  // Opened large by a double-click; Esc closes it.
  const rect = await rectOf();
  await page.mouse.click(rect.left + rect.width / 2, rect.top + rect.height / 2, { count: 2 });
  await t.sleep(400);
  t.check(Boolean(await page.$(".ge-image-viewer")), "a double-click: the picture opened large");
  await page.keyboard.press("Escape");
  await t.sleep(300);

  // Pictures that do not show: a pill of its words amid them, a box saying so for a block; their addresses kept.
  await page.waitForFunction(() => document.querySelectorAll("main img[data-ge-broken]").length === 2, { timeout: 10000, polling: 100 }).catch(() => {});
  const broken = await page.evaluate(() => [...document.querySelectorAll("main img[data-ge-broken]")].map((img) => ({ why: img.getAttribute("data-ge-broken"), src: img.getAttribute("data-ge-src"), stand: img.getAttribute("src").startsWith("data:image/svg+xml,"), height: Math.round(img.getBoundingClientRect().height), atom: Boolean(img.closest(".doc-md-atom")) })));
  t.check(JSON.stringify(broken) === JSON.stringify([{ why: "unreachable", src: "http://127.0.0.1:9/x.svg", stand: true, height: 20, atom: true }, { why: "missing", src: "assets/nope.png", stand: true, height: 100, atom: false }]), "a web picture that did not load a pill of its words, a file not there a box, their addresses kept", JSON.stringify(broken));
  const box = await page.evaluate(() => { const img = document.querySelector('main img[data-ge-broken="missing"]'); img.scrollIntoView({ block: "center" }); return img.getBoundingClientRect().toJSON(); });
  await page.mouse.click(box.left + box.width / 2, box.top + box.height / 2, { count: 2 });
  await t.sleep(400);
  t.check(!(await page.$(".ge-image-viewer")), "a stand-in: never opened large");
  await page.keyboard.press("Escape");
  await t.settle();
  t.check((await file()) === text, "the stand-ins: nothing of them written", await file());
  const after = await fingerprint(root);
  t.check(Object.keys(after).filter((name) => after[name] !== before[name]).join() === "edit.md", "nothing but the note written", JSON.stringify(Object.keys(after).filter((name) => after[name] !== before[name])));
}

// folderMarkdownCards (052-md-links; docs/folders.md "Files, bookmarks, embeds and page blocks"): a Markdown page's file block,
// bookmark, embed and page block, each a link with <!-- gallery:file|bookmark|embed|mention --> right after it, shown as the
// blocks they are (the file's link and the embed's frame by the media routes, the embed's frame of an HTML file's sandbox and its
// page served), a link of javascript: none of them; a word typed in the paragraph beside them written there alone, every card's
// line byte for byte; the embed shows no corners to drag. A web link's 显示为 (linkViews): 书签视图 writes the link with the page's
// title as its words, its description the link's title and <!-- gallery:bookmark --> after it, alone in its paragraph; 图标视图 of a
// link in words the link and <!-- gallery:mention -->, no icon kept in the folder.
export async function folderMarkdownCards(t, context) {
  const { page } = t;
  const server = http.createServer((request, response) => {
    if (request.url === "/page") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return response.end('<html><head><title>备用标题</title><meta property="og:title" content="一份测试网页"><meta name="description" content="网页上的说明"><link rel="icon" href="/icon.png"></head><body></body></html>');
    }
    if (request.url === "/icon.png") {
      response.writeHead(200, { "Content-Type": "image/png" });
      return response.end(pngOf(16, 16));
    }
    response.writeHead(404, { "Content-Type": "text/plain" });
    response.end("missing");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await cardsOn(t, context, `http://127.0.0.1:${server.address().port}/page`);
  } finally {
    server.close();
  }
}

async function cardsOn(t, context, web) {
  const { page } = t;
  const root = path.join(t.root, "notes");
  await fs.rm(path.join(root, "assets"), { recursive: true, force: true }); // (scenarios of one run share the folder: folderMarkdownFigures leaves its pictures there, and the last check lists what the folder keeps)
  await fs.mkdir(path.join(root, "assets"), { recursive: true });
  await fs.writeFile(path.join(root, "assets", "报告.pdf"), "%PDF-1.4\n%%EOF\n");
  await fs.writeFile(path.join(root, "assets", "演示.html"), "<!doctype html>\n<p id=\"inside\">嵌入的页</p>\n");
  // (The page block written as no page writes one, its words bold and its link of a title: typed beside, its bytes as they were.)
  const md = `# 卡片\n\n见[**其他**](sub/other.md "另一篇")<!-- gallery:mention -->，第一段。\n\n[报告.pdf](assets/报告.pdf)<!-- gallery:file -->\n\n[示例网站](https://example.com "网页的说明")<!-- gallery:bookmark -->\n\n[演示.html](assets/演示.html)<!-- gallery:embed -->\n\n[坏](javascript:alert(1))<!-- gallery:embed -->\n\n结尾。\n\n[${web}](${web})\n\n前文 [${web}](${web}) 后文\n`;
  // Opened and read (the review of 052-md-links): no commit, the folder byte for byte as it was.
  const commits = [];
  const listen = (request) => { if (request.url().includes("/__gallery/edit/commit")) commits.push(request.url()); };
  page.on("request", listen);
  const { file, before } = await openNotes(t, context, md);
  await t.settle();
  await t.sleep(1500);
  page.off("request", listen);
  t.check(commits.length === 0 && (await t.state()) === "saved" && JSON.stringify(await fingerprint(root)) === JSON.stringify(before), "opened: nothing committed, nothing of the folder written", JSON.stringify({ commits, state: await t.state() }));
  const shown = await page.evaluate(() => ({
    mention: document.querySelector("main a.doc-link-mention")?.textContent ?? null,
    file: document.querySelector("main figure.doc-file a.doc-file-link")?.getAttribute("data-ge-href") ?? null,
    fileHref: document.querySelector("main figure.doc-file a.doc-file-link")?.getAttribute("href") ?? "",
    bookmark: [document.querySelector("main figure.doc-bookmark .doc-bookmark-title")?.textContent, document.querySelector("main figure.doc-bookmark .doc-bookmark-description")?.textContent],
    frames: [...document.querySelectorAll("main figure.doc-embed iframe")].map((frame) => ({ src: frame.getAttribute("src"), was: frame.getAttribute("data-ge-src"), sandbox: frame.getAttribute("sandbox") })),
    embeds: document.querySelectorAll("main figure.doc-embed").length,
  }));
  t.check(shown.mention === "其他" && shown.file === "assets/报告.pdf" && /\/__gallery\/edit\/file\//.test(shown.fileHref) && shown.bookmark.join("|") === "示例网站|网页的说明", "the page block, the file block by the file route, the bookmark", JSON.stringify(shown));
  t.check(shown.embeds === 1 && shown.frames.length === 1 && shown.frames[0].was === "assets/演示.html" && /\/__gallery\/edit\/embed\//.test(shown.frames[0].src) && shown.frames[0].sandbox === "allow-scripts allow-popups allow-forms allow-modals", "one embed (javascript: none), its HTML file by the embed route under a file's sandbox", JSON.stringify(shown));
  const served = await page.evaluate(async (src) => {
    const response = await fetch(src);
    return { status: response.status, policy: response.headers.get("content-security-policy") ?? "" };
  }, shown.frames[0]?.src ?? "/none");
  t.check(served.status === 200 && /^sandbox /.test(served.policy), "the embed's page served under the embed route's sandbox", JSON.stringify(served));

  // A word typed beside them: written there alone.
  await t.caret("第一段", { after: "第一段" });
  await t.type("改");
  await t.settle();
  t.check((await file()) === md.replace("第一段。", "第一段改。"), "a word typed beside the cards: that word alone written", await file());

  // No corners on the embed (the profile has no `sizes`).
  const frame = await page.evaluate(() => {
    const node = document.querySelector("main figure.doc-embed iframe");
    node.scrollIntoView({ block: "center" });
    return node.getBoundingClientRect().toJSON();
  });
  await page.mouse.move(frame.left + 20, frame.top + 10);
  await t.sleep(300);
  t.check(await page.evaluate(() => document.querySelectorAll(".ge-embed-corner").length === 0 || [...document.querySelectorAll(".ge-embed-corner")].every((corner) => !corner.isConnected || corner.getBoundingClientRect().width === 0)), "no corners to drag an embed's size", "");

  // 显示为 on a web link: 书签视图 (alone in its paragraph), then 图标视图 (in words).
  const viewAs = async (which, row) => {
    const at = await page.evaluate((which) => {
      const link = [...document.querySelectorAll("main p a[href^='http://127.0.0.1']")][which];
      link.scrollIntoView({ block: "center" });
      const rect = link.getBoundingClientRect();
      return { x: rect.left + Math.min(rect.width / 2, 40), y: rect.top + rect.height / 2 };
    }, which);
    await page.mouse.move(8, 8);
    await page.mouse.move(at.x, at.y, { steps: 3 });
    await page.waitForSelector(".ge-link .ge-link-view", { visible: true, timeout: 5000 });
    const box = await page.$eval(".ge-link .ge-link-view", (node) => node.getBoundingClientRect().toJSON());
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForSelector(".ge-pop-row", { visible: true, timeout: 3000 });
    await page.evaluate((label) => [...document.querySelectorAll(".ge-pop-row")].find((node) => node.getClientRects().length > 0 && node.textContent.startsWith(label)).click(), row);
  };
  const typed = md.replace("第一段。", "第一段改。");
  await viewAs(0, "书签视图");
  await page.waitForFunction(() => document.querySelectorAll("main figure.doc-bookmark").length === 2, { timeout: 15000, polling: 100 });
  await t.settle();
  const marked = typed.replace(`\n\n[${web}](${web})\n\n`, `\n\n[一份测试网页](${web} "网页上的说明")<!-- gallery:bookmark -->\n\n`);
  t.check((await file()) === marked, "书签视图: the link, its title and <!-- gallery:bookmark -->, nothing else", await file());
  await viewAs(0, "图标视图");
  await page.waitForSelector("main p .doc-link-mention[href^='http']", { timeout: 15000 });
  await t.settle();
  const chipped = marked.replace(`前文 [${web}](${web}) 后文`, `前文 [一份测试网页](${web})<!-- gallery:mention --> 后文`);
  t.check((await file()) === chipped, "图标视图: the link and <!-- gallery:mention -->, nothing else", await file());
  const kept = (await fs.readdir(path.join(root, "assets"))).sort();
  t.check(JSON.stringify(kept) === JSON.stringify(["报告.pdf", "演示.html"]), "no icon or cover kept in the folder", JSON.stringify(kept));
}

// folderMarkdownFigures (052-md-image; docs/folders.md "Pictures", "Captions and crops"): a Markdown page's picture given a
// caption by its 标题 tool is written as HTML's figure, its words plain and escaped as HTML needs (Ctrl+B in it nothing); a
// figure of the file's an image block of its caption, a word typed in it written in place; 裁剪图片 the cropped picture's
// Markdown and its line in the file's note, 裁剪图片 again on the original with the box, the whole picture kept the original back
// and the note gone; undo the crop again.
export async function folderMarkdownFigures(t, context) {
  const { page } = t;
  const root = path.join(t.root, "notes");
  await fs.mkdir(path.join(root, "assets"), { recursive: true });
  await fs.writeFile(path.join(root, "assets", "pic.png"), pngOf(400, 200));
  const md = '# 图片\n\n段落一。\n\n![图](assets/pic.png)\n\n<figure>\n  <img src="assets/pic.png" alt="二">\n  <figcaption>原来的图注</figcaption>\n</figure>\n\n结尾。\n';
  const { file, before } = await openNotes(t, context, md);
  await page.waitForFunction(() => [...document.querySelectorAll("main figure.doc-image img")].filter((img) => img.naturalWidth > 0).length === 2, { timeout: 10000, polling: 50 });
  const figures = () => page.evaluate(() => [...document.querySelectorAll("main figure.doc-image")].map((node) => ({ caption: node.querySelector("figcaption")?.textContent ?? null, caps: node.querySelector("figcaption")?.getAttribute("data-ge-caps") ?? null, raw: Boolean(node.closest(".doc-md-raw")), crop: node.querySelector("img")?.getAttribute("data-crop") ?? null })));
  const shown = await figures();
  t.check(shown.length === 2 && shown[1].caption === "原来的图注" && !shown[1].raw && /\bplain\b/.test(shown[1].caps ?? ""), "the file's figure: an image block, its caption plain words", JSON.stringify(shown));

  const select = async (index) => {
    const rect = await page.evaluate((index) => {
      const img = document.querySelectorAll("main figure.doc-image img")[index];
      img.scrollIntoView({ block: "center" });
      return img.getBoundingClientRect().toJSON();
    }, index);
    await page.mouse.move(rect.left + rect.width / 2, rect.top + rect.height / 2);
    await t.sleep(150);
    await page.mouse.click(rect.left + rect.width / 2, rect.top + rect.height / 2);
    await t.sleep(250);
  };
  await select(0);
  const tools = await page.evaluate(() => [...document.querySelectorAll(".ge-media-bar .ge-media-tool")].filter((tool) => tool.style.display !== "none").map((tool) => tool.getAttribute("aria-label")));
  t.check(JSON.stringify(tools) === JSON.stringify(["对齐方式", "标题", "展开", "更多"]), "a Markdown picture's toolbar: its caption too", JSON.stringify(tools));

  // 标题: typed into, the figure written, its words escaped as HTML needs.
  await page.evaluate(() => document.querySelector('.ge-media-bar .ge-media-tool[aria-label="标题"]').click());
  await t.sleep(150);
  await t.type("新的图注 & <说明>");
  await t.settle();
  const captioned = md.replace("![图](assets/pic.png)", '<figure>\n  <img src="assets/pic.png" alt="图">\n  <figcaption>新的图注 &amp; &lt;说明></figcaption>\n</figure>');
  t.check((await file()) === captioned, "标题: the figure written in its place, nothing else", await file());
  // Plain words: Ctrl+B over them changes nothing.
  await page.keyboard.down("Shift");
  await page.keyboard.press("Home");
  await page.keyboard.up("Shift");
  await t.combo("Control", "b");
  await t.sleep(300);
  await t.settle();
  t.check((await file()) === captioned && !(await page.evaluate(() => Boolean(document.querySelector("main figure.doc-image figcaption strong, main figure.doc-image figcaption b")))), "Ctrl+B in a caption: nothing bold, nothing written", await file());

  // The file's figure: a word typed at the end of its caption, that word alone written.
  await page.evaluate(() => {
    const caption = [...document.querySelectorAll("main figure.doc-image figcaption")].find((node) => node.textContent === "原来的图注");
    caption.scrollIntoView({ block: "center" });
    caption.focus();
    const range = document.createRange();
    range.selectNodeContents(caption);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await t.type("改");
  await t.settle();
  const typed = captioned.replace("原来的图注", "原来的图注改");
  t.check((await file()) === typed, "a word typed in the file's caption: written there alone", await file());

  // 裁剪图片 (更多): 1:1 of a 400 × 200 picture, the cropped picture's address in the figure, the original and the box the note's.
  await page.keyboard.press("Escape");
  await select(0);
  await page.evaluate(() => document.querySelector('.ge-media-bar .ge-media-tool[aria-label="更多"]').click());
  await t.sleep(300);
  const rows = await page.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].filter((row) => row.getClientRects().length > 0).map((row) => row.textContent));
  t.check(rows.some((row) => row.startsWith("裁剪图片")), "更多 offers 裁剪图片", JSON.stringify(rows));
  await page.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].find((row) => row.getClientRects().length > 0 && row.textContent.startsWith("裁剪图片")).click());
  await page.waitForFunction(() => { const img = document.querySelector(".ge-crop-stage > img"); return img?.complete && img.naturalWidth > 0 && document.querySelector(".ge-crop-box")?.style.width; }, { polling: 50, timeout: 5000 });
  await page.evaluate(() => [...document.querySelectorAll(".ge-crop-shape")].find((button) => button.textContent === "1:1").click());
  await page.evaluate(() => document.querySelector(".ge-crop-save").click());
  await page.waitForFunction(() => { const img = document.querySelector("main figure.doc-image img"); return img && img.getAttribute("data-crop") && img.naturalWidth > 0; }, { timeout: 10000, polling: 50 });
  await t.settle();
  let text = await file();
  // (Its alt the page's new picture's, none: written as no alt, as the HTML of a picture of no alt is.)
  const kept = /<img src="(assets\/image-[a-f0-9]{12}\.png)">/.exec(text)?.[1];
  t.check(Boolean(kept) && text === `${typed.replace('<img src="assets/pic.png" alt="图">', `<img src="${kept}">`)}\n<!-- gallery\n{"image":1,"src":"${kept}","original":"assets/pic.png","crop":"0 0 50 100"}\n-->\n` && Boolean(await fs.stat(path.join(root, ...kept.split("/"))).catch(() => null)), "裁剪图片: the cropped picture in the figure, its original and box in the file's note", text);
  const cropped = await page.evaluate(() => { const img = document.querySelector("main figure.doc-image img"); return { width: img.naturalWidth, height: img.naturalHeight, original: img.getAttribute("data-original"), crop: img.getAttribute("data-crop"), caption: img.closest("figure").querySelector("figcaption")?.textContent }; });
  t.check(cropped.width === 200 && cropped.height === 200 && cropped.original === "assets/pic.png" && cropped.crop === "0 0 50 100" && cropped.caption === "新的图注 & <说明>", "the page: a square picture, its crop said, its caption kept", JSON.stringify(cropped));

  // 裁剪图片 again: the original with the box kept; the whole picture kept: the original back, the note gone.
  await page.keyboard.press("Escape");
  await select(0);
  await page.evaluate(() => document.querySelector('.ge-media-bar .ge-media-tool[aria-label="更多"]').click());
  await t.sleep(300);
  await page.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].find((row) => row.getClientRects().length > 0 && row.textContent.startsWith("裁剪图片")).click());
  await page.waitForFunction(() => { const img = document.querySelector(".ge-crop-stage > img"); return img?.complete && img.naturalWidth > 0 && document.querySelector(".ge-crop-box")?.style.width; }, { polling: 50, timeout: 5000 });
  const again = await page.evaluate(() => {
    const stage = document.querySelector(".ge-crop-stage > img");
    const box = document.querySelector(".ge-crop-box").getBoundingClientRect();
    return { natural: stage.naturalWidth, share: Math.round((box.width / stage.clientWidth) * 100), tall: Math.round((box.height / stage.clientHeight) * 100) };
  });
  t.check(again.natural === 400 && again.share === 50 && again.tall === 100, "裁剪图片 again: the original, the box kept then", JSON.stringify(again));
  await page.evaluate(() => [...document.querySelectorAll(".ge-crop-shape")].find((button) => button.textContent === "自由").click());
  const corner = await page.evaluate(() => { const r = document.querySelector('.ge-crop-corner[data-at="se"]').getBoundingClientRect(); const stage = document.querySelector(".ge-crop-stage").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, right: stage.right, bottom: stage.bottom }; });
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(corner.right + 30, corner.bottom + 30, { steps: 8 });
  await page.mouse.up();
  await page.evaluate(() => document.querySelector(".ge-crop-save").click());
  await t.sleep(300);
  await t.settle();
  t.check((await file()) === typed.replace('<img src="assets/pic.png" alt="图">', '<img src="assets/pic.png">'), "the whole picture kept: the original back, the note taken away", await file());

  // Undo: the cropped picture and its note again.
  await page.keyboard.press("Escape");
  await t.combo("Control", "z");
  await t.settle();
  text = await file();
  t.check(text.includes(`<img src="${kept}">`) && text.includes(`{"image":1,"src":"${kept}","original":"assets/pic.png","crop":"0 0 50 100"}`), "undo: the cropped picture and its line again", text);
  const after = await fingerprint(root);
  t.check(Object.keys(after).filter((name) => after[name] !== before[name]).sort().join() === [kept.replace("/", path.sep), "edit.md"].sort().join(), "the .md and the cropped picture written, nothing else", JSON.stringify(Object.keys(after).filter((name) => after[name] !== before[name])));
}

// A PNG of width × height: a gradient (the crop's canvas reads its pixels).
function pngOf(width, height) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type), data])));
    return Buffer.concat([head, Buffer.from(type), data, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * (width * 3 + 1) + 1 + x * 3;
      raw[at] = (x * 255) / width;
      raw[at + 1] = (y * 255) / height;
      raw[at + 2] = 180;
    }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
