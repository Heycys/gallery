import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { jsonView, jsonViews } from "./source-view.mjs";

// A local folder's .json edited (MF-7 of the multi-format work; docs/folders.md "Plain text"): the
// tree of src/editor/page/text-view/json.mjs beside the text surface (MF-3), each edit one operation the server checks and
// writes as units (src/shared/json-edits.mjs, src/formats/json/plan.mjs).
//   folderJsonTree      a pretty file's tree (its keys a row each, its text by 更多 › 切换为源码视图, no 只读): a value changed, its type
//                       changed by 类型 ›, a key renamed, a key added at the root and its value typed, a key the root has already
//                       refused (said, nothing written), a key deleted, a key added in a nested object by 在下面加一个键; each
//                       written keeping every other byte (indent, key order, line endings); Ctrl+Z twice and Ctrl+Shift+Z; the
//                       text view showing the file's text and the tree again
//   folderJsonConflict  a value typed while another program writes the file: its edit refused (the card, the workbench's 冲突),
//                       the tree the file's now; 再写一次 writing it by its keys into the other program's text; again, 放弃
//                       keeping the reader's text in the browser (the kept card), 找回 showing the text and writing it there (the tree then too): no character lost
//   folderJsonHistory   two edits, 历史版本's 恢复 putting the first version's bytes back and the tree showing it, the toast's 撤销
//                       putting the last back
//   folderJsonBroken    a file with a syntax error opening in its text, the line and column said, 树 refused; 跳到那里 and the
//                       comma taken out, saved, the tree shown; a file nested past the reader's depth said apart (no error)
//   folderJsonLarge     past 10 MB (12 MB, the size tiers of 2026-12-12): the page opens in its text (fetched, edited: a value
//                       typed and written), 树 built when asked, read only and said so (只读, its tip), no field opens
//   folderJsonBig       a root of 100,000 items on one line (a line of 588 KB: its text edits, shown simplified; its tree edits):
//                       the first 100 drawn, 再显示 100 项, a value changed; the page's longest task while it opens printed
//   folderJsonAgain     MF-7's review #0, #8, #13: 再写一次 after another program put an item in or took one out before the reader's
//                       (a value, a delete, a record) or changed the value itself: nothing written over the other program's, said,
//                       the reader's text kept (the kept card); 放弃 leaving the values editable at once
//   folderJsonAgainBroken  review #9: 再写一次 on a file another program broke: said, the card and the edit kept, nothing written;
//                       mended in the text, 再写一次 writing it and showing the tree
//   folderJsonLongLine  review #2, #10, #12, #17: a line past 1 MB: Ctrl+Z and Ctrl+Shift+Z written as the tree's edits, the
//                       text view's 只读 tip naming the tree, a conflict's 放弃 and its kept card (no 找回, 复制全文)
//   folderJsonLongLineByTree  recheck #2, #7: a line past 1 MB made by the tree: 文本 只读 and said so (the edit's answer, no
//                       read), Ctrl+Z putting it back and the text editable, Ctrl+Shift+Z, 删除 of its key editable again
//   folderJsonRaces     review #1, #3, #7, #14, #15: a menu closed by another program's write, a field open while an edit is
//                       refused (its edit put on the card, both written), three writes each taken back at once with no older value
//                       drawn, a CRLF value left as it was (nothing written) and a lone CR's (no field), 加一项 under 12,000 items
//   folderJsonHeldKey   second recheck #2, #3, #0: a key renamed to one its level has while a refused edit's card is up, then 放弃,
//                       再写一次 or another document opened: no field left, the rename never written, the tree the file's and
//                       following another program's write, a value edited; a delete's Ctrl+Z refused on a file whose text edits,
//                       再写一次 putting it back as it was written
// GALLERY_MF7_SHOTS=<folder> takes the pictures of the tree, a row's menu, the conflict card, the broken file, the card before and
// after 再写一次 could not write (5-again-card, 6-again-not-written), its word on a broken file (7-again-broken) and the long line's
// 只读 tip (8-long-line-tip), the text 只读 after the tree made a long line (9-long-line-by-tree).

const SHOTS = process.env.GALLERY_MF7_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;

// The frame of folder `folder`'s page of `name` (its title) once selector `ready` finds something in it; null when it does not in
// `timeout` ms.
async function pageFrame(t, waitFor, folder, name, ready, timeout = 15000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const each of t.page.frames()) {
      if (!each.url().includes(`/~${folder.id}/generated/`) || each.isDetached()) continue;
      if (await each.evaluate((name, ready) => document.title === name && document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(ready)), name, ready).catch(() => false)) found = each;
    }
    return Boolean(found);
  }, timeout);
  return found;
}
const drawn = "[data-tv-editor] .cm-content";
// Folder `name` of these files registered and the workbench opened on it: { folder, root, open(name, ready) }.
async function jsonFolder(t, { openHome, waitFor, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  for (const [relative, text] of Object.entries(files)) await write(path.join(root, relative), text);
  const folder = { root, id: null, state: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, Object.keys(files)[0]), { timeout: 10000 });
  const open = async (relative, ready = drawn, timeout = 15000) => {
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, relative));
    return pageFrame(t, waitFor, folder, path.posix.basename(relative), ready, timeout);
  };
  return { folder, root, open };
}
const framesSaid = async (t) => JSON.stringify(await Promise.all(t.page.frames().map(async (each) => ({ url: each.url(), state: await each.evaluate(() => ({ title: document.title, ready: document.documentElement.hasAttribute("data-doc-ready"), body: document.body?.innerHTML.slice(0, 300) ?? "" })).catch((error) => String(error)) }))));

// ---------- the tree ----------
// Its rows' words (key: value, a holder's count), the tree's own rows alone.
const treeRows = (frame) => frame.evaluate(() => [...document.querySelectorAll("[data-jv-tree] .jv-node .jv-words")].map((words) => words.textContent));
const headSaid = (frame) => frame.evaluate(() => document.querySelector("[data-jv-tree] .jv-head")?.textContent ?? "");
// The element `part` (a selector; none: the row) of the row of key `key`.
async function rowPart(frame, key, part = null) {
  const handle = await frame.evaluateHandle((key, part) => {
    const row = [...document.querySelectorAll("[data-jv-tree] .jv-node")].find((node) => node.querySelector(".jv-k")?.textContent === key);
    return (part ? row?.querySelector(part) : row) ?? null;
  }, key, part);
  return handle.asElement();
}
const selectAll = async (t) => {
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
};
// Key `key`'s value (or its key, `which` "key") clicked, its words replaced by `words`, Enter (or nothing: `enter` false).
async function typeInto(t, frame, key, words, { which = "value", enter = true } = {}) {
  // Its row found again were the tree drawn again between (a write's news): three tries.
  for (let tries = 0; ; tries++) {
    const part = await rowPart(frame, key, which === "key" ? ".jv-k" : "[data-edit='value']");
    if (!part) return false;
    try {
      await part.click();
      break;
    } catch (error) {
      if (tries >= 2 || !/detached/i.test(String(error))) throw error;
      await t.sleep(200);
    }
  }
  await t.sleep(80);
  await selectAll(t);
  await t.page.keyboard.type(words);
  if (enter) await t.page.keyboard.press("Enter");
  return true;
}
// A row of the menu open (its label `label`) clicked.
async function pick(frame, label) {
  const handle = await frame.waitForFunction((label) => [...document.querySelectorAll(".ge-pop-row")].find((row) => row.querySelector(".ge-pop-label")?.textContent === label && row.getBoundingClientRect().width > 0) ?? false, { timeout: 4000 }, label).catch(() => null);
  const element = handle?.asElement();
  if (!element) return false;
  await element.click();
  return true;
}
// Key `key`'s ⋯ menu opened (its row pointed at first: the button shows on the pointer).
async function rowMenu(frame, key) {
  const row = await rowPart(frame, key);
  if (!row) return false;
  await row.hover();
  const button = await rowPart(frame, key, ".jv-menu");
  await button.click();
  return true;
}
// 树 and 文本 (no buttons of the top bar since 2026-12-16: 更多 › 切换为源码视图 for the text, its 源码 × back; ./source-view.mjs).
const views = jsonViews;
const pressView = jsonView;
const toasts = (t) => t.page.evaluate(() => [...document.querySelectorAll(".toast.show")].map((node) => node.textContent).join(" | "));
const editorText = (frame) => frame.evaluate(() => [...document.querySelectorAll(".cm-content .cm-line")].map((line) => line.textContent).join("\n"));
const card = (frame) => frame.evaluate(() => [...document.querySelectorAll(".tv-conflicts .ge-conflict")].map((node) => node.dataset.jvCard ?? node.dataset.tvCard).join(",")).catch(() => "");
const pressCard = (frame, words) => frame.evaluate((words) => [...document.querySelectorAll(".tv-conflicts .ge-btn")].find((node) => node.textContent === words)?.click() ?? false, words);

const PRETTY = '{\n  "name": "gallery",\n  "port": 8080,\n  "tags": [\n    "a",\n    "b"\n  ],\n  "nested": {\n    "ok": true\n  }\n}\n';

export async function folderJsonTree(t, { openHome, waitFor, workbenchPost }) {
  const { root, open } = await jsonFolder(t, { openHome, waitFor, workbenchPost }, "conf", { "config.json": PRETTY, "crlf.json": '{\r\n\t"a": 1\r\n}' });
  const file = path.join(root, "config.json");
  const bytes = () => fs.readFile(file, "utf8");
  const saved = (expected, what, ms = 8000) => waitFor(t, async () => (await bytes()) === expected, ms).then(async (ok) => t.check(ok, what, JSON.stringify(await bytes())));
  const frame = await open("config.json");
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  t.check(await waitFor(t, async () => (await treeRows(frame)).length === 4, 8000), "its tree: a row a key of the root", JSON.stringify(await treeRows(frame)));
  t.check(JSON.stringify(await treeRows(frame)) === JSON.stringify(['name: "gallery"', "port: 8080", "tags: 2 项", "nested: 1 个键"]), "each key, its value or its count", JSON.stringify(await treeRows(frame)));
  t.check((await headSaid(frame)) === "对象 · 4 个键", "the root said above", await headSaid(frame));
  t.check(JSON.stringify(await views(t)) === JSON.stringify([["tree", "true"], ["text", "false"]]), "no 树 or 文本 button in the top bar (the text is the source view), 树 shown", JSON.stringify(await views(t)));
  t.check(!(await t.page.evaluate(() => document.querySelector(".topbar .tb-readonly")?.textContent ?? "")), "no 只读");
  await t.page.mouse.move(5, 600);
  await shot(t, "1-tree");

  // A value: port 8080 → 9090.
  let expected = PRETTY.replace('"port": 8080', '"port": 9090');
  t.check(await typeInto(t, frame, "port", "9090"), "port's value clicked");
  await saved(expected, "a value written in its place, every other byte kept");
  // Its type: 类型 › 字符串, the quotes added.
  t.check(await rowMenu(frame, "port"), "port's menu");
  await t.sleep(150);
  await shot(t, "2-row-menu");
  t.check(await pick(frame, "类型"), "类型 ›");
  t.check(await pick(frame, "字符串"), "字符串");
  expected = expected.replace('"port": 9090', '"port": "9090"');
  await saved(expected, "its type a string: quoted");
  // A key renamed: name → title.
  t.check(await typeInto(t, frame, "name", "title", { which: "key" }), "name's key clicked");
  expected = expected.replace('"name": "gallery"', '"title": "gallery"');
  await saved(expected, "a key renamed, its value and place kept");
  // A key added at the root, its value typed next.
  await (await frame.$("[data-jv-tree] [data-act='add']")).click();
  await t.sleep(100);
  await t.page.keyboard.type("debug");
  await t.page.keyboard.press("Enter");
  expected = expected.replace('    "ok": true\n  }\n}\n', '    "ok": true\n  },\n  "debug": null\n}\n');
  await saved(expected, "加一个键: the key with null, at the end, indented as its neighbours");
  await t.sleep(150);
  await selectAll(t);
  await t.page.keyboard.type("true");
  await t.page.keyboard.press("Enter");
  expected = expected.replace('"debug": null', '"debug": true');
  await saved(expected, "its value typed next: true");
  // A key the root has: refused here, said, the field kept with the words; nothing written.
  await (await frame.$("[data-jv-tree] [data-act='add']")).click();
  await t.sleep(100);
  await t.page.keyboard.type("port");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await toasts(t)).includes("这一层已经有叫「port」的键了"), 4000), "a key twice: said", await toasts(t));
  t.check(await frame.evaluate(() => document.querySelector("[data-jv-tree] .jv-new")?.textContent === "port"), "its field open again with the words");
  await t.page.keyboard.press("Escape");
  await t.sleep(300);
  t.check((await bytes()) === expected, "nothing written");
  // A key deleted: tags, its lines and its comma gone.
  t.check(await rowMenu(frame, "tags"), "tags' menu");
  t.check(await pick(frame, "删除"), "删除");
  expected = expected.replace('  "tags": [\n    "a",\n    "b"\n  ],\n', "");
  await saved(expected, "a key deleted: its lines gone, the rest as it was");
  // A nested object opened, a key added below ok by 在下面加一个键, its value typed.
  await (await rowPart(frame, "nested", ".jv-caret")).click();
  t.check(await waitFor(t, async () => (await treeRows(frame)).includes("ok: true"), 4000), "nested opened: ok shown", JSON.stringify(await treeRows(frame)));
  t.check(await rowMenu(frame, "ok"), "ok's menu");
  t.check(await pick(frame, "在下面加一个键"), "在下面加一个键");
  await t.sleep(100);
  await t.page.keyboard.type("level");
  await t.page.keyboard.press("Enter");
  await t.sleep(200);
  await selectAll(t);
  await t.page.keyboard.type("3");
  await t.page.keyboard.press("Enter");
  const nested = expected.replace('    "ok": true\n', '    "ok": true,\n    "level": 3\n');
  await saved(nested, "a key below another in a nested object, indented as it; its value a number");
  // Ctrl+Z twice: the value, then the key taken back; Ctrl+Shift+Z the key again.
  await t.sleep(300);
  await frame.evaluate(() => document.activeElement?.blur?.());
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("z");
  await t.page.keyboard.up("Control");
  await saved(nested.replace('"level": 3', '"level": null'), "Ctrl+Z: the value taken back");
  await t.sleep(300);
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("z");
  await t.page.keyboard.up("Control");
  await saved(expected, "Ctrl+Z again: the key gone");
  await t.sleep(300);
  await t.page.keyboard.down("Control");
  await t.page.keyboard.down("Shift");
  await t.page.keyboard.press("z");
  await t.page.keyboard.up("Shift");
  await t.page.keyboard.up("Control");
  expected = nested.replace('"level": 3', '"level": null');
  await saved(expected, "Ctrl+Shift+Z: the key again");
  // The text view: the file's text; the tree again.
  await pressView(t, "text");
  t.check(await waitFor(t, async () => JSON.stringify(await views(t)) === JSON.stringify([["tree", "false"], ["text", "true"]]), 5000), "文本 on", JSON.stringify(await views(t)));
  t.check(await waitFor(t, async () => (await editorText(frame)) === expected, 5000), "the editor shows the file's text", JSON.stringify(await editorText(frame)));
  t.check(await frame.evaluate(() => document.querySelector("[data-jv-tree]").hidden && !document.querySelector("[data-tv-editor]").hidden), "the tree hidden, the editor shown");
  await pressView(t, "tree");
  t.check(await waitFor(t, async () => JSON.stringify(await views(t)) === JSON.stringify([["tree", "true"], ["text", "false"]]), 5000), "树 on again", JSON.stringify(await views(t)));
  t.check((await treeRows(frame)).includes('title: "gallery"'), "the tree shown", JSON.stringify(await treeRows(frame)));

  // A tab-indented CRLF file with no final line ending: a key added keeps its tab and CRLF, and still no line ending at the end.
  const crlf = await open("crlf.json");
  t.check(Boolean(crlf), "crlf.json's page");
  if (crlf) {
    t.check(await waitFor(t, async () => (await treeRows(crlf)).length === 1, 8000), "its tree");
    await (await crlf.$("[data-jv-tree] [data-act='add']")).click();
    await t.sleep(100);
    await t.page.keyboard.type("b");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => (await fs.readFile(path.join(root, "crlf.json"), "utf8")) === '{\r\n\t"a": 1,\r\n\t"b": null\r\n}', 8000), "a tab and CRLF, no final line ending added", JSON.stringify(await fs.readFile(path.join(root, "crlf.json"), "utf8")));
    await t.page.keyboard.press("Escape");
  }
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}

export async function folderJsonConflict(t, { openHome, waitFor, workbenchPost }) {
  const ORIGINAL = '{\n  "a": 1,\n  "b": 2\n}\n';
  const { root, open } = await jsonFolder(t, { openHome, waitFor, workbenchPost }, "numbers", { "data.json": ORIGINAL });
  const file = path.join(root, "data.json");
  const bytes = () => fs.readFile(file, "utf8");
  const frame = await open("data.json");
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  t.check(await waitFor(t, async () => (await treeRows(frame)).length === 2, 8000), "its tree");
  // b's value typed while another program adds c: Enter after its write is in.
  t.check(await typeInto(t, frame, "b", "20", { enter: false }), "b's value open");
  const theirs = '{\n  "a": 1,\n  "b": 2,\n  "c": 3\n}\n';
  await fs.writeFile(file, theirs);
  await t.sleep(2500); // the watcher's news, the page's stream
  t.check(await frame.evaluate(() => document.querySelector("[data-jv-tree] .dv-editing")?.textContent === "20"), "the field not reset under the reader");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await card(frame)) === "changed", 8000), "its edit refused: the card", await card(frame));
  t.check((await bytes()) === theirs, "the other program's text not written over");
  t.check(await waitFor(t, async () => (await treeRows(frame)).includes("c: 3"), 4000), "the tree the file's now", JSON.stringify(await treeRows(frame)));
  t.check(await frame.evaluate(() => document.querySelector(".tv-conflicts .ge-conflict")?.textContent.includes("b 改成 20")), "the card says what was not written");
  const badge = await t.page.evaluate(() => document.querySelector(".session-badge")?.textContent ?? "");
  t.check(/冲突/.test(badge), "the workbench says a conflict waits", badge);
  await t.page.mouse.move(5, 600);
  await shot(t, "3-conflict-card");
  await pressCard(frame, "再写一次");
  t.check(await waitFor(t, async () => (await bytes()) === '{\n  "a": 1,\n  "b": 20,\n  "c": 3\n}\n', 8000), "再写一次: written by its key into the other program's text", JSON.stringify(await bytes()));
  t.check(await waitFor(t, async () => !(await card(frame)), 4000), "the card gone");
  await t.sleep(500); // the tree drawn again of the write's own news, if at all
  // Again, then 放弃: the reader's text kept in the browser, the kept card; 找回 writes it.
  t.check(await typeInto(t, frame, "a", "10", { enter: false }), "a's value open");
  const theirsAgain = '{\n  "a": 1,\n  "b": 20,\n  "c": 30\n}\n';
  await fs.writeFile(file, theirsAgain);
  await t.sleep(2500);
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await card(frame)) === "changed", 8000), "the card again", await card(frame));
  await pressCard(frame, "放弃");
  t.check(await waitFor(t, async () => (await card(frame)) === "kept", 4000), "放弃: the kept card offers the reader's", await card(frame));
  t.check((await bytes()) === theirsAgain && (await treeRows(frame)).includes("c: 30") && (await treeRows(frame)).includes("a: 1"), "nothing written, the file's shown", JSON.stringify(await treeRows(frame)));
  await pressCard(frame, "找回");
  t.check(await waitFor(t, async () => (await bytes()) === '{\n  "a": 10,\n  "b": 20,\n  "c": 3\n}\n', 8000), "找回: the reader's text written, nothing of what was typed lost", JSON.stringify(await bytes()));
  // 找回 in the tree shows the text first, the words put back there (MF-7's recheck #8: its Ctrl+Z the text's); the tree again
  // shows them.
  t.check(await waitFor(t, async () => JSON.stringify(await views(t)) === JSON.stringify([["tree", "false"], ["text", "true"]]) && (await editorText(frame)).includes('"a": 10'), 6000), "找回: the text shown, the words in it", JSON.stringify([await views(t), (await editorText(frame)).slice(0, 60)]));
  await pressView(t, "tree");
  t.check(await waitFor(t, async () => (await treeRows(frame)).includes("a: 10"), 6000), "the tree shows it", JSON.stringify(await treeRows(frame)));
  t.check(await waitFor(t, async () => !(await card(frame)), 4000), "no card left");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}

export async function folderJsonHistory(t, { openHome, waitFor, workbenchPost, dialogTitle }) {
  const ORIGINAL = '{"v": 1, "note": "第一版"}\n';
  const { root, open } = await jsonFolder(t, { openHome, waitFor, workbenchPost }, "versions", { "h.json": ORIGINAL });
  const file = path.join(root, "h.json");
  const bytes = () => fs.readFile(file, "utf8");
  const frame = await open("h.json");
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  t.check(await waitFor(t, async () => (await treeRows(frame)).length === 2, 8000), "its tree");
  await typeInto(t, frame, "v", "2");
  t.check(await waitFor(t, async () => (await bytes()) === '{"v": 2, "note": "第一版"}\n', 8000), "v 2", await bytes());
  await t.sleep(400);
  await typeInto(t, frame, "v", "3");
  t.check(await waitFor(t, async () => (await bytes()) === '{"v": 3, "note": "第一版"}\n', 8000), "v 3", await bytes());
  await t.sleep(400);
  await t.page.mouse.move(5, 600);
  await t.page.click('.tb-right [aria-label="操作"]');
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  const items = await t.page.evaluate(() => [...document.querySelectorAll(".menu .mi-label")].map((node) => node.textContent));
  t.check(items.includes("历史版本"), "更多 has 历史版本", JSON.stringify(items));
  await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "历史版本").click());
  await t.page.waitForSelector(".hist-dialog .hist-item", { timeout: 10000 });
  await t.sleep(300);
  const listed = await t.page.evaluate(() => [...document.querySelectorAll(".hist-item")].map((node) => ({ id: node.dataset.id, text: node.textContent })));
  t.check(listed.length >= 3, "its versions listed", JSON.stringify(listed.map(({ text }) => text)));
  await t.page.click(`.hist-item[data-id="${listed.at(-1).id}"]`);
  await t.page.click(".hist-restore");
  t.check((await dialogTitle(t)) === "恢复到这一版？", "it asks first", await dialogTitle(t));
  await t.page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-btn")].find((node) => node.textContent === "恢复").click());
  t.check(await waitFor(t, async () => (await bytes()) === ORIGINAL, 8000), "恢复: the first version's bytes", JSON.stringify(await bytes()));
  t.check(await waitFor(t, async () => (await treeRows(frame)).includes("v: 1"), 8000), "the tree shows it", JSON.stringify(await treeRows(frame)));
  t.check(await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".toast.show button")].some((node) => node.textContent === "撤销")), 4000), "the toast with 撤销", await toasts(t));
  await t.page.evaluate(() => [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === "撤销")?.click());
  t.check(await waitFor(t, async () => (await bytes()) === '{"v": 3, "note": "第一版"}\n', 8000), "撤销: the last version back", JSON.stringify(await bytes()));
  t.check(await waitFor(t, async () => (await treeRows(frame)).includes("v: 3"), 8000), "the tree shows it", JSON.stringify(await treeRows(frame)));
  await t.press("Escape");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}

export async function folderJsonBroken(t, { openHome, waitFor, workbenchPost }) {
  const BROKEN = '{\n  "a": 1,\n  "b": [1, 2,]\n}\n';
  const { root, open } = await jsonFolder(t, { openHome, waitFor, workbenchPost }, "broken", { "bad.json": BROKEN, "deep.json": `${"[".repeat(402)}${"]".repeat(402)}\n` });
  const file = path.join(root, "bad.json");
  const bytes = () => fs.readFile(file, "utf8");
  const frame = await open("bad.json");
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  t.check(await waitFor(t, async () => JSON.stringify(await views(t)) === JSON.stringify([["tree", "false"], ["text", "true"]]), 5000), "opened in its text", JSON.stringify(await views(t)));
  const banner = () => frame.evaluate(() => { const node = document.querySelector("[data-jv-banner]"); return node && !node.hidden ? node.textContent : ""; });
  t.check(await waitFor(t, async () => (await banner()).includes("JSON 语法错误：第 3 行第 14 列，这里不该是「]」"), 4000), "its line and column said", await banner());
  t.check(await frame.evaluate(() => document.querySelectorAll(".cm-lintRange-error, .cm-lintRange").length > 0), "marked in the text");
  await t.page.mouse.move(5, 600);
  await shot(t, "4-broken");
  await pressView(t, "tree");
  await t.sleep(400);
  t.check(JSON.stringify(await views(t)) === JSON.stringify([["tree", "false"], ["text", "true"]]), "树 refused: still the text", JSON.stringify(await views(t)));
  t.check((await toasts(t)).includes("JSON 语法错误"), "said why", await toasts(t));
  await frame.evaluate(() => [...document.querySelectorAll("[data-jv-banner] button")].find((node) => node.textContent === "跳到那里")?.click());
  await t.sleep(150);
  await t.page.keyboard.press("Backspace");
  t.check(await waitFor(t, async () => (await bytes()) === '{\n  "a": 1,\n  "b": [1, 2]\n}\n', 8000), "the comma taken out, saved", JSON.stringify(await bytes()));
  t.check(await waitFor(t, async () => !(await banner()), 3000), "nothing said any more", await banner());
  await pressView(t, "tree");
  t.check(await waitFor(t, async () => JSON.stringify(await treeRows(frame)) === JSON.stringify(["a: 1", "b: 2 项", "0: 1", "1: 2"]), 5000), "the tree, opened down to where the caret was", JSON.stringify(await treeRows(frame)));
  // Nested past the reader's depth: no error, said apart; its text editable.
  const deep = await open("deep.json");
  t.check(Boolean(deep), "deep.json's page");
  if (deep) {
    const said = await deep.evaluate(() => { const node = document.querySelector("[data-jv-banner]"); return node && !node.hidden ? { words: node.textContent, quiet: node.classList.contains("quiet") } : null; });
    t.check(said?.words.includes("嵌套超过 400 层") && !said.words.includes("JSON 语法错误") && said.quiet, "its depth said, no syntax error", JSON.stringify(said));
  }
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}

// Past 10 MB (the size tiers of 2026-12-12): its text fetched and edited, the page opening in it; its tree built when 树 is
// pressed, read only and said so; nothing of the tree written.
export async function folderJsonLarge(t, { openHome, waitFor, workbenchPost }) {
  const record = (at) => `  {"id": ${at}, "name": "第 ${at} 条记录", "note": "${"x".repeat(60)}"}`;
  const count = Math.ceil(12_000_000 / record(100_000).length);
  const text = `[\n${Array.from({ length: count }, (_, at) => record(at)).join(",\n")}\n]\n`;
  const { root, open } = await jsonFolder(t, { openHome, waitFor, workbenchPost }, "large", { "big.json": text });
  const file = path.join(root, "big.json");
  t.check(Buffer.byteLength(text) > 10_000_000, `past 10 MB (${Buffer.byteLength(text)} bytes)`);
  const frame = await open("big.json", ".cm-content", 40000);
  t.check(Boolean(frame), "its page shows its text", frame ? "" : await framesSaid(t));
  if (!frame) return;
  const config = await frame.evaluate(() => { const config = JSON.parse(document.getElementById("gallery-data").textContent); return { fetch: config.fetch, text: config.text.length, tree: config.tree, treeEdit: config.treeEdit, opens: config.opens }; });
  t.check(JSON.stringify(config) === JSON.stringify({ fetch: true, text: 0, tree: true, treeEdit: false, opens: "text" }), "its markup small: its text fetched, the page opening in it", JSON.stringify(config));
  t.check(await waitFor(t, async () => JSON.stringify(await views(t)) === JSON.stringify([["tree", "false"], ["text", "true"]]), 8000), "文本 on, 树 offered", JSON.stringify(await views(t)));
  t.check(await frame.evaluate(() => document.querySelector(".cm-content")?.getAttribute("aria-readonly") !== "true"), "its text edits");
  t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".topbar .tb-readonly")))), "no 只读 in its text");
  // Typed on its second line after "  {" (Ctrl+Home, ArrowDown, three ArrowRight): written, every other byte as it was.
  await frame.focus(".cm-content");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("Home");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.press("ArrowDown");
  for (let at = 0; at < 3; at++) await t.page.keyboard.press("ArrowRight");
  await t.sleep(150);
  await t.page.keyboard.type('"k": 1, ');
  const typed = text.replace('[\n  {"id": 0', '[\n  {"k": 1, "id": 0');
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8").catch(() => "")) === typed, 15000), "typed and written, the rest as it was");
  // 树: built now, read only, said so; no field opens.
  await pressView(t, "tree");
  t.check(await waitFor(t, async () => (await treeRows(frame)).length > 0, 20000), "树: its tree built when asked", String((await treeRows(frame)).length));
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".topbar .tb-readonly")?.dataset.tip ?? ""), 5000), "树: 只读");
  const tip = await t.page.evaluate(() => document.querySelector(".topbar .tb-readonly")?.dataset.tip ?? "");
  t.check(tip === "这个文件超过 10 MB，树只能看；在文本里可以改", "its tip says the text edits", tip);
  // The tip shown (the pointer on 只读), light and dark.
  const badge = await t.page.$(".topbar .tb-readonly");
  if (SHOTS && badge) {
    await badge.hover();
    await t.sleep(900);
    await shot(t, "10-tree-past-10mb");
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    await t.sleep(500);
    await shot(t, "10-tree-past-10mb-dark");
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await t.page.mouse.move(5, 600);
  }
  const fields = await frame.evaluate(() => document.querySelectorAll("[data-jv-tree] [data-edit='value']").length);
  t.check(fields === 0, "no value of the tree edits", String(fields));
  t.check((await fs.readFile(file, "utf8")) === typed, "nothing written by the tree");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}

export async function folderJsonBig(t, { openHome, waitFor, workbenchPost }) {
  const items = Array.from({ length: 100_000 }, (_, at) => at);
  const text = `${JSON.stringify(items)}\n`;
  const { root, folder } = await jsonFolder(t, { openHome, waitFor, workbenchPost }, "big", { "items.json": text });
  const file = path.join(root, "items.json");
  // The page's long tasks from its start (Chrome keeps them buffered for an observer that asks).
  const started = Date.now();
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "items.json"));
  const frame = await pageFrame(t, waitFor, folder, "items.json", "[data-jv-tree] .jv-node", 20000);
  const opened = Date.now() - started;
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  const longest = await frame.evaluate(() => new Promise((resolve) => {
    let most = 0;
    const observer = new PerformanceObserver((list) => { for (const entry of list.getEntries()) most = Math.max(most, entry.duration); });
    observer.observe({ type: "longtask", buffered: true });
    setTimeout(() => { observer.disconnect(); resolve(Math.round(most)); }, 300);
  }));
  console.log(`    100,000 items: the tree drawn in ${opened} ms of the click, the page's longest task ${longest} ms`);
  t.check(longest < 1500, "no task of the page past 1.5 s while it opens", String(longest));
  t.check((await treeRows(frame)).length === 100, "the first 100 drawn", String((await treeRows(frame)).length));
  t.check((await headSaid(frame)) === "数组 · 100,000 项", "the root said", await headSaid(frame));
  const more = await frame.evaluate(() => document.querySelector("[data-jv-tree] [data-act='more']")?.textContent ?? "");
  t.check(more === "再显示 100 项", "再显示 100 项", more);
  const timed = await frame.evaluate(async () => {
    const begun = performance.now();
    document.querySelector("[data-jv-tree] [data-act='more']").click();
    return { ms: Math.round(performance.now() - begun), rows: document.querySelectorAll("[data-jv-tree] .jv-node").length };
  });
  console.log(`    再显示 100 项: ${timed.ms} ms`);
  t.check(timed.rows === 200, "200 drawn", JSON.stringify(timed));
  t.check(await frame.evaluate(() => document.querySelector(".cm-content")?.getAttribute("aria-readonly") !== "true"), "its text edits (a line of 588 KB, under 1 MB)");
  // A value changed through the tree: item 5 → 500, the rest of the line as it was.
  const value = (await frame.evaluateHandle(() => document.querySelectorAll("[data-jv-tree] .jv-node [data-edit='value']")[5])).asElement();
  await value.click();
  await t.sleep(80);
  await selectAll(t);
  await t.page.keyboard.type("500");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === text.replace("[0,1,2,3,4,5,6,", "[0,1,2,3,4,500,6,"), 10000), "item 5 written, the rest of its line as it was");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}

// ---------- MF-7's review ----------
// The next text-edit request of frame `frame` sent `ms` later (the reader's edit on its way while another program writes).
const holdNextEdit = (frame, ms) => frame.evaluate((ms) => {
  window.__realFetch ??= window.fetch;
  window.fetch = (url, init) => {
    if (!String(url).includes("/folder/text-edit")) return window.__realFetch(url, init);
    window.fetch = window.__realFetch;
    return new Promise((resolve) => setTimeout(resolve, ms)).then(() => window.__realFetch(url, init));
  };
}, ms);
// The row whose words hold `shown` (its part `part`: a selector).
async function rowWith(frame, shown, part = null) {
  const handle = await frame.evaluateHandle((shown, part) => {
    const row = [...document.querySelectorAll("[data-jv-tree] .jv-node")].find((node) => node.querySelector(".jv-words")?.textContent.includes(shown));
    return (part ? row?.querySelector(part) : row) ?? null;
  }, shown, part);
  return handle.asElement();
}
// The row whose words begin `start` opened (its arrow).
async function openRow(t, frame, start) {
  const caret = await frame.evaluateHandle((start) => [...document.querySelectorAll("[data-jv-tree] .jv-node")].find((node) => node.querySelector(".jv-words")?.textContent.startsWith(start))?.querySelector(".jv-caret") ?? null, start).then((handle) => handle.asElement());
  if (!caret) return false;
  await caret.click();
  await t.sleep(200);
  return true;
}
// The row holding `shown` deleted by its ⋯ menu.
async function deleteRow(t, frame, shown) {
  const row = await rowWith(frame, shown);
  if (!row) return false;
  await row.hover();
  await (await rowWith(frame, shown, ".jv-menu")).click();
  return pick(frame, "删除");
}
const keptCard = (frame) => frame.evaluate(() => {
  const node = document.querySelector('.tv-conflicts .ge-conflict[data-tv-card="kept"]');
  return node ? { text: node.textContent, buttons: [...node.querySelectorAll(".ge-btn")].map((button) => button.textContent) } : null;
});
const lines = (items) => `{\n  "list": [\n${items.map((item) => `    ${JSON.stringify(item)}`).join(",\n")}\n  ]\n}\n`;

// 再写一次 (review #0, #8): an item put in or taken out before the reader's, in the array on its way, never lets their edit or
// delete land on another item: not written, said, the text they made kept (the kept card). 放弃 draws the tree editable (#13).
export async function folderJsonAgain(t, { openHome, waitFor, workbenchPost }) {
  const ABC = lines(["a", "b", "c"]);
  const RECORDS = lines([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
  const { root, open } = await jsonFolder(t, { openHome, waitFor, workbenchPost }, "again", { "a.json": ABC, "b.json": ABC, "c.json": ABC, "d.json": ABC, "e.json": RECORDS, "f.json": '{\n  "v": "old",\n  "w": 1\n}\n' });
  const bytes = (name) => fs.readFile(path.join(root, name), "utf8");
  // Each case: the file `name` opened, `act` done on it while `theirs` is written; 再写一次 leaves the file theirs, says it, keeps.
  const missed = async (name, theirs, act, what, { picture = null, enter = true } = {}) => {
    const frame = await open(name);
    t.check(Boolean(frame), `${name}: its page`, frame ? "" : await framesSaid(t));
    if (!frame) return null;
    t.check(await waitFor(t, async () => (await treeRows(frame)).length >= 1, 8000), `${name}: its tree`);
    if (name !== "f.json") await openRow(t, frame, "list");
    if (name === "e.json") await openRow(t, frame, "1");
    await act(frame);
    await fs.writeFile(path.join(root, name), theirs);
    if (enter) {
      await t.sleep(2500); // the watcher's news while the field is open
      await t.page.keyboard.press("Enter");
    }
    t.check(await waitFor(t, async () => (await card(frame)).includes("changed"), 10000), `${what}: refused, the card`, await card(frame));
    if (picture) {
      await t.page.mouse.move(5, 600);
      await shot(t, picture);
    }
    await pressCard(frame, "再写一次");
    t.check(await waitFor(t, async () => (await toasts(t)).includes("有 1 处修改没有写进去"), 8000), `${what}: 再写一次 says it was not written`, await toasts(t));
    t.check(await waitFor(t, async () => (await card(frame)) === "kept", 6000), `${what}: the text the reader made kept (the kept card), no conflict card`, await card(frame));
    await t.sleep(600);
    t.check((await bytes(name)) === theirs, `${what}: the other program's items untouched`, JSON.stringify(await bytes(name)));
    return frame;
  };
  // A. b → B, "x" put in front of the list meanwhile.
  let frame = await missed("a.json", lines(["x", "a", "b", "c"]), async (frame) => {
    await (await rowWith(frame, '"b"', "[data-edit='value']")).click();
    await t.sleep(120);
    await selectAll(t);
    await t.page.keyboard.type("B");
  }, "A: an item put in before it", { picture: "5-again-card" });
  if (frame) {
    await t.page.mouse.move(5, 600);
    await shot(t, "6-again-not-written");
    // 放弃's twin: the tree editable again (a value opens).
    t.check(await frame.evaluate(() => document.querySelectorAll("[data-jv-tree] [data-edit='value']").length > 0), "after 再写一次 the tree edits");
  }
  // B. b → B, "a" taken out meanwhile.
  await missed("b.json", lines(["b", "c"]), async (frame) => {
    await (await rowWith(frame, '"b"', "[data-edit='value']")).click();
    await t.sleep(120);
    await selectAll(t);
    await t.page.keyboard.type("B");
  }, "B: an item taken out before it");
  // C. b deleted (its request held), "x" put in front meanwhile.
  await missed("c.json", lines(["x", "a", "b", "c"]), async (frame) => {
    await holdNextEdit(frame, 1500);
    t.check(await deleteRow(t, frame, '"b"'), "C: 删除 picked");
    await t.sleep(100);
  }, "C: a delete, an item put in before it", { enter: false });
  // D. b deleted (held), "a" taken out meanwhile.
  await missed("d.json", lines(["b", "c"]), async (frame) => {
    await holdNextEdit(frame, 1500);
    t.check(await deleteRow(t, frame, '"b"'), "D: 删除 picked");
    await t.sleep(100);
  }, "D: a delete, an item taken out before it", { enter: false });
  // E. records: id 2's name b → B, a record put in front meanwhile.
  await missed("e.json", lines([{ id: 0, name: "z" }, { id: 1, name: "a" }, { id: 2, name: "b" }]), async (frame) => {
    await (await rowWith(frame, '"b"', "[data-edit='value']")).click();
    await t.sleep(120);
    await selectAll(t);
    await t.page.keyboard.type("B");
  }, "E: a record put in before it");
  // F. an object's value another program changed meanwhile: not written over (its value held to the one the page saw).
  await missed("f.json", '{\n  "v": "theirs",\n  "w": 1\n}\n', async (frame) => {
    await (await rowWith(frame, '"old"', "[data-edit='value']")).click();
    await t.sleep(120);
    await selectAll(t);
    await t.page.keyboard.type("mine");
  }, "F: a value changed since");
  // 放弃 (review #13): the tree drawn editable again, a value opens at once.
  const again = await open("a.json");
  if (again) {
    t.check(await waitFor(t, async () => (await treeRows(again)).length >= 1, 8000), "a.json again");
    await openRow(t, again, "list");
    await (await rowWith(again, '"c"', "[data-edit='value']")).click();
    await t.sleep(120);
    await selectAll(t);
    await t.page.keyboard.type("C");
    await fs.writeFile(path.join(root, "a.json"), lines(["x", "a", "b", "c", "d"]));
    await t.sleep(2500);
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => (await card(again)).includes("changed"), 8000), "a card again", await card(again));
    await pressCard(again, "放弃");
    t.check(await waitFor(t, async () => !(await card(again)).includes("changed"), 4000), "放弃: the card gone");
    const value = await rowWith(again, '"d"', "[data-edit='value']");
    t.check(Boolean(value), "放弃: the values editable again");
    if (value) {
      await value.click();
      await t.sleep(150);
      t.check(await again.evaluate(() => Boolean(document.querySelector("[data-jv-tree] .dv-editing"))), "a value's field opens");
      await t.page.keyboard.press("Escape");
    }
  }
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}

// 再写一次 on a file another program left broken (review #9): nothing written, nothing dropped, the card stays and says to mend the
// text first; mended in the text view, 再写一次 writes the reader's value and shows the tree.
export async function folderJsonAgainBroken(t, { openHome, waitFor, workbenchPost }) {
  const ORIGINAL = '{\n  "a": 1,\n  "b": [1, 2]\n}\n';
  const BROKEN = '{\n  "a": 1,\n  "b": [1, 2,]\n}\n';
  const { root, open } = await jsonFolder(t, { openHome, waitFor, workbenchPost }, "mend", { "m.json": ORIGINAL });
  const file = path.join(root, "m.json");
  const bytes = () => fs.readFile(file, "utf8");
  const frame = await open("m.json");
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  t.check(await waitFor(t, async () => (await treeRows(frame)).length === 2, 8000), "its tree");
  t.check(await typeInto(t, frame, "a", "读者打的一段话", { enter: false }), "a's value open");
  await fs.writeFile(file, BROKEN);
  await t.sleep(2500);
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await card(frame)).includes("changed"), 8000), "refused: the card", await card(frame));
  t.check(await waitFor(t, async () => JSON.stringify(await views(t)) === JSON.stringify([["tree", "false"], ["text", "true"]]), 5000), "the file does not read: its text shown", JSON.stringify(await views(t)));
  await pressCard(frame, "再写一次");
  t.check(await waitFor(t, async () => (await toasts(t)).includes("文件现在读不成 JSON，先在文本里修好再写一次"), 6000), "再写一次 on a broken file: said, nothing done", await toasts(t));
  t.check((await card(frame)).includes("changed"), "the card stays", await card(frame));
  t.check((await bytes()) === BROKEN, "nothing written");
  t.check(await frame.evaluate(() => document.querySelector(".jv-conflicts")?.textContent.includes("读者打的一段话")), "the reader's edit still on the card");
  await t.page.mouse.move(5, 600);
  await shot(t, "7-again-broken");
  // Mended in the text: 跳到那里, Backspace, saved; then 再写一次.
  await frame.evaluate(() => [...document.querySelectorAll("[data-jv-banner] button")].find((node) => node.textContent === "跳到那里")?.click());
  await t.sleep(150);
  await t.page.keyboard.press("Backspace");
  t.check(await waitFor(t, async () => (await bytes()) === ORIGINAL, 8000), "mended in the text, saved", JSON.stringify(await bytes()));
  await pressCard(frame, "再写一次");
  t.check(await waitFor(t, async () => (await bytes()) === '{\n  "a": "读者打的一段话",\n  "b": [1, 2]\n}\n', 8000), "再写一次 once it reads: the reader's value written", JSON.stringify(await bytes()));
  t.check(await waitFor(t, async () => JSON.stringify(await views(t)) === JSON.stringify([["tree", "true"], ["text", "false"]]), 5000), "the tree shown", JSON.stringify(await views(t)));
  t.check(await waitFor(t, async () => !(await card(frame)), 4000), "no card left", await card(frame));
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}

// A file with a line past 1 MB (its text read only, its tree edits): the top bar's tip (review #17), Ctrl+Z and Ctrl+Shift+Z as
// tree edits (review #2, #12), a conflict's 放弃 and its kept card (no 找回, copy: review #10).
export async function folderJsonLongLine(t, { openHome, waitFor, workbenchPost }) {
  const items = Array.from({ length: 180_000 }, (_, at) => at); // a line of 1.1 MB
  const text = `${JSON.stringify(items)}\n`;
  const { root, open } = await jsonFolder(t, { openHome, waitFor, workbenchPost }, "long", { "long.json": text });
  const file = path.join(root, "long.json");
  const bytes = () => fs.readFile(file, "utf8");
  const frame = await open("long.json", "[data-jv-tree] .jv-node", 20000);
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  const valueAt = async (at) => (await frame.evaluateHandle((at) => document.querySelectorAll("[data-jv-tree] .jv-node [data-edit='value']")[at] ?? null, at)).asElement();
  const set = async (at, words) => {
    await (await valueAt(at)).click();
    await t.sleep(100);
    await selectAll(t);
    await t.page.keyboard.type(words);
  };
  await set(5, "500");
  await t.page.keyboard.press("Enter");
  const five = text.replace("[0,1,2,3,4,5,6,", "[0,1,2,3,4,500,6,");
  t.check(await waitFor(t, async () => (await bytes()) === five, 10000), "item 5 written");
  const key = async (keys) => {
    await t.page.keyboard.down("Control");
    if (keys === "redo") await t.page.keyboard.down("Shift");
    await t.page.keyboard.press("z");
    if (keys === "redo") await t.page.keyboard.up("Shift");
    await t.page.keyboard.up("Control");
  };
  await t.sleep(300);
  await key("undo");
  t.check(await waitFor(t, async () => (await bytes()) === text, 10000), "Ctrl+Z: its line as it was (an edit of the tree's, the text read only)", (await bytes()).slice(0, 40));
  t.check(!(await card(frame)), "no card", await card(frame));
  await t.sleep(300);
  await key("redo");
  t.check(await waitFor(t, async () => (await bytes()) === five, 10000), "Ctrl+Shift+Z: item 5 again");
  t.check(!(await card(frame)), "no card", await card(frame));
  // The text view: read only, said so (the tip of 只读).
  await pressView(t, "text");
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".topbar .tb-readonly"))), 5000), "文本: 只读");
  const tip = await t.page.evaluate(() => document.querySelector(".topbar .tb-readonly")?.dataset.tip ?? "");
  t.check(tip === "这个文件有一行超过 1 MB，文本视图只能看；在树里可以改", "its tip says the tree edits", tip);
  await t.page.hover(".topbar .tb-readonly");
  await t.sleep(900);
  await shot(t, "8-long-line-tip");
  await pressView(t, "tree");
  t.check(await waitFor(t, async () => JSON.stringify(await views(t)) === JSON.stringify([["tree", "true"], ["text", "false"]]), 5000), "the tree again");
  t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".topbar .tb-readonly")))), "no 只读 in the tree");
  // A conflict, 放弃: the kept card copies, offers no 找回.
  await set(6, "600");
  const theirs = five.replace("[0,1,", "[9,1,");
  await fs.writeFile(file, theirs);
  await t.sleep(2500);
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await card(frame)).includes("changed"), 8000), "refused: the card", await card(frame));
  await pressCard(frame, "放弃");
  t.check(await waitFor(t, async () => Boolean(await keptCard(frame)), 5000), "放弃: the kept card");
  const kept = await keptCard(frame);
  t.check(kept && !kept.buttons.includes("找回") && kept.buttons.includes("复制全文") && kept.text.includes("在树里照着改"), "no 找回 (its text read only); copy, and said to make it in the tree", JSON.stringify(kept));
  t.check((await bytes()) === theirs, "nothing written");
  t.check(await frame.evaluate(() => document.querySelectorAll("[data-jv-tree] [data-edit='value']").length > 0), "the tree edits again");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}

// A line past 1 MB made by the tree and taken away (MF-7's recheck #2, #7): the edit's answer says the text no longer edits (no
// read), 文本 then 只读 and said so, Ctrl+Z (a tree edit) putting the file back and the text editable again; Ctrl+Shift+Z making it
// once more, 删除 of its key making the text editable again.
export async function folderJsonLongLineByTree(t, { openHome, waitFor, workbenchPost }) {
  const text = '{\n  "name": "gallery",\n  "port": 8080\n}\n';
  const long = "x".repeat(1_100_000);
  const made = text.replace('"gallery"', `"${long}"`);
  const { root, open } = await jsonFolder(t, { openHome, waitFor, workbenchPost }, "long-by-tree", { "grow.json": text });
  const file = path.join(root, "grow.json");
  // Read as Gallery may be writing it (Windows: EBUSY for a moment): "" then, asked again.
  const bytes = () => fs.readFile(file, "utf8").catch((error) => (error?.code === "EBUSY" ? "" : Promise.reject(error)));
  const frame = await open("grow.json", "[data-jv-tree] .jv-node", 20000);
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  const readOnlyBar = () => t.page.evaluate(() => document.querySelector(".topbar .tb-readonly")?.dataset.tip ?? null);
  const editorEdits = () => frame.evaluate(() => document.querySelector(".cm-content")?.getAttribute("aria-readonly") !== "true");
  // 文本 shown: whether the bar says 只读 (its tip) and the editor edits, as `edits` says; the tree again after.
  const textIs = async (edits, what) => {
    await pressView(t, "text");
    const settled = await waitFor(t, async () => JSON.stringify(await views(t)) === JSON.stringify([["tree", "false"], ["text", "true"]]) && (edits ? (await readOnlyBar()) === null : (await readOnlyBar()) !== null) && (await editorEdits()) === edits, 8000);
    const tip = await readOnlyBar();
    t.check(settled, `${what}: 文本 ${edits ? "edits, no 只读" : "只读, the editor read only"}`, JSON.stringify({ tip, edits: await editorEdits(), views: await views(t) }));
    if (!edits) t.check(tip === "这个文件有一行超过 1 MB，文本视图只能看；在树里可以改", "its tip names the tree", tip);
    return tip;
  };
  const toTree = async () => {
    await pressView(t, "tree");
    t.check(await waitFor(t, async () => JSON.stringify(await views(t)) === JSON.stringify([["tree", "true"], ["text", "false"]]), 5000), "the tree again");
    await (await frame.$("[data-jv-tree] .jv-head")).click();
    await t.sleep(150);
  };
  const key = async (keys) => {
    await t.page.keyboard.down("Control");
    if (keys === "redo") await t.page.keyboard.down("Shift");
    await t.page.keyboard.press("z");
    if (keys === "redo") await t.page.keyboard.up("Shift");
    await t.page.keyboard.up("Control");
  };
  await textIs(true, "as it opened");
  await toTree();
  // The value made 1,100,000 characters (put in the field at once: typing them would take minutes), Enter.
  t.check(await typeInto(t, frame, "name", "y", { enter: false }), "name's field open");
  await frame.evaluate((words) => {
    document.activeElement.textContent = words;
  }, long);
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await bytes()) === made, 10000), "the long value written");
  // The tree took its own write in without reading it (adoptKnown): no read of the file since.
  t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".topbar .tb-readonly")))), "no 只读 in the tree");
  await textIs(false, "a line past 1 MB made by the tree");
  await shot(t, "9-long-line-by-tree");
  await toTree();
  await key("undo");
  t.check(await waitFor(t, async () => (await bytes()) === text, 10000), "Ctrl+Z: the value as it was (a tree edit)", (await bytes()).slice(0, 60));
  t.check(!(await card(frame)), "no card", await card(frame));
  await textIs(true, "taken back");
  await toTree();
  await key("redo");
  t.check(await waitFor(t, async () => (await bytes()) === made, 10000), "Ctrl+Shift+Z: the long value again");
  await textIs(false, "made again");
  await toTree();
  t.check(await deleteRow(t, frame, "name"), "删除 picked");
  t.check(await waitFor(t, async () => (await bytes()) === '{\n  "port": 8080\n}\n', 10000), "its key deleted", (await bytes()).slice(0, 60));
  await textIs(true, "its key deleted");
  t.check(!(await card(frame)), "no card", await card(frame));
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}

// Races of the tree (review #3, #7, #15) and its fields (#1, #14): a menu open while another program writes is closed; a field
// open while an earlier edit is refused keeps its words, its edit put with the card's; edits written one after another, each
// taken back at once, with no older value drawn between; a value left as it was writes nothing (its CRLF kept), one with a lone
// CR opens no field; 加一项 at the end of a long level draws no more rows.
export async function folderJsonRaces(t, { openHome, waitFor, workbenchPost }) {
  const OBJECT = '{\n  "a": 1,\n  "b": 2\n}\n';
  const CR = '{\n  "crlf": "one\\r\\ntwo",\n  "lone": "one\\rtwo"\n}\n';
  const LONG = `${JSON.stringify(Array.from({ length: 12_000 }, (_, at) => at), null, 2)}\n`;
  const { root, open } = await jsonFolder(t, { openHome, waitFor, workbenchPost }, "races", { "menu.json": OBJECT, "field.json": OBJECT, "quick.json": OBJECT, "cr.json": CR, "long.json": LONG });
  const bytes = (name) => fs.readFile(path.join(root, name), "utf8");
  // A menu open, another program's write: the menu closed (its 删除 never lands on the row now there).
  let frame = await open("menu.json");
  if (frame) {
    t.check(await waitFor(t, async () => (await treeRows(frame)).length === 2, 8000), "menu.json's tree");
    t.check(await rowMenu(frame, "b"), "b's menu open");
    await fs.writeFile(path.join(root, "menu.json"), '{\n  "x": 0,\n  "a": 1,\n  "b": 2\n}\n');
    t.check(await waitFor(t, async () => (await treeRows(frame)).includes("x: 0"), 8000), "the file's tree drawn", JSON.stringify(await treeRows(frame)));
    t.check(await frame.evaluate(() => ![...document.querySelectorAll(".ge-pop-row")].some((row) => row.getBoundingClientRect().width > 0)), "the menu closed");
    t.check((await bytes("menu.json")).includes('"x": 0'), "nothing written");
  }
  // An edit refused while another field is open (review #15): its words kept, its edit on the card, both written by 再写一次.
  frame = await open("field.json");
  if (frame) {
    t.check(await waitFor(t, async () => (await treeRows(frame)).length === 2, 8000), "field.json's tree");
    await holdNextEdit(frame, 2000);
    await typeInto(t, frame, "a", "10");
    await fs.writeFile(path.join(root, "field.json"), '{\n  "a": 1,\n  "b": 2,\n  "c": 3\n}\n');
    await t.sleep(300);
    t.check(await typeInto(t, frame, "b", "20", { enter: false }), "b's field open while a's edit is on its way");
    t.check(await waitFor(t, async () => (await card(frame)).includes("changed"), 8000), "a's edit refused: the card", await card(frame));
    t.check(await frame.evaluate(() => document.querySelector("[data-jv-tree] .dv-editing")?.textContent === "20"), "b's field kept, its words in it");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".jv-conflicts")?.textContent.includes("2 处修改没有写进文件")), 4000), "b's edit put with a's on the card", await frame.evaluate(() => document.querySelector(".jv-conflicts")?.textContent ?? ""));
    await pressCard(frame, "再写一次");
    t.check(await waitFor(t, async () => (await bytes("field.json")) === '{\n  "a": 10,\n  "b": 20,\n  "c": 3\n}\n', 8000), "再写一次: both written by their keys", JSON.stringify(await bytes("field.json")));
  }
  // Three edits, each written, then Ctrl+Z three times at once (review #3, #11): every step taken back; no older value drawn
  // between a write and the next (the saver's text never taken back).
  frame = await open("quick.json");
  if (frame) {
    t.check(await waitFor(t, async () => (await treeRows(frame)).length === 2, 8000), "quick.json's tree");
    await frame.evaluate(() => {
      window.__seen = [];
      new MutationObserver(() => window.__seen.push([...document.querySelectorAll("[data-jv-tree] .jv-node .jv-words")].map((node) => node.textContent).join("|"))).observe(document.querySelector("[data-jv-tree]"), { childList: true, subtree: true, characterData: true });
    });
    for (const [words, expected] of [["2", '"a": 2'], ["3", '"a": 3'], ["4", '"a": 4']]) {
      await typeInto(t, frame, "a", words);
      t.check(await waitFor(t, async () => (await bytes("quick.json")).includes(expected), 8000), `a ${words} written`);
    }
    await t.sleep(2500); // the stream's news of the writes
    const seen = await frame.evaluate(() => window.__seen);
    const after = seen.slice(seen.findIndex((rows) => rows.startsWith("a: 4")));
    t.check(after.length > 0 && after.every((rows) => rows.startsWith("a: 4")), "no older value drawn after the last write", JSON.stringify(seen));
    await frame.evaluate(() => document.activeElement?.blur?.());
    // Each Ctrl+Z the moment the last is written (before the stream's news of it).
    for (const expected of [OBJECT.replace('"a": 1', '"a": 3'), OBJECT.replace('"a": 1', '"a": 2'), OBJECT]) {
      await t.page.keyboard.down("Control");
      await t.page.keyboard.press("z");
      await t.page.keyboard.up("Control");
      t.check(await waitFor(t, async () => (await bytes("quick.json")) === expected, 8000), `Ctrl+Z at once: ${JSON.stringify(expected)}`, JSON.stringify(await bytes("quick.json")));
      await t.sleep(30);
    }
    t.check(!(await toasts(t)).includes("撤销不了"), "none refused", await toasts(t));
  }
  // A CRLF value left as it was: nothing written; one with a lone CR: no field, said (review #1).
  frame = await open("cr.json");
  if (frame) {
    t.check(await waitFor(t, async () => (await treeRows(frame)).length === 2, 8000), "cr.json's tree");
    await (await rowPart(frame, "crlf", "[data-edit='value']")).click();
    await t.sleep(150);
    await t.page.keyboard.press("Enter");
    await t.sleep(1200);
    t.check((await bytes("cr.json")) === CR, "a CRLF value opened and left: nothing written", JSON.stringify(await bytes("cr.json")));
    await (await rowPart(frame, "lone", "[data-edit='value']")).click();
    await t.sleep(200);
    t.check(await frame.evaluate(() => !document.querySelector("[data-jv-tree] .dv-editing")), "a lone CR: no field");
    t.check((await toasts(t)).includes("请在文本里改"), "said why", await toasts(t));
  }
  // 加一项 under a level of 12,000 items (100 shown): its row after the rows shown, nothing more drawn; written at the end.
  frame = await open("long.json", "[data-jv-tree] .jv-node", 20000);
  if (frame) {
    const rowsNow = () => frame.evaluate(() => document.querySelectorAll("[data-jv-tree] .jv-row").length);
    const before = await rowsNow();
    await (await frame.$("[data-jv-tree] [data-act='add']")).click();
    await t.sleep(200);
    const drawn = await frame.evaluate(() => ({ rows: document.querySelectorAll("[data-jv-tree] .jv-row").length, end: document.querySelector("[data-jv-tree] .jv-adding .jv-note")?.textContent ?? "" }));
    t.check(drawn.rows <= before + 1 && drawn.end === "（加在最后）", "加一项: one row more (加在最后), no more drawn", JSON.stringify({ before, ...drawn }));
    await t.page.keyboard.type("12000");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => (await bytes("long.json")).endsWith("  11999,\n  12000\n]\n"), 8000), "written at the end", JSON.stringify((await bytes("long.json")).slice(-30)));
    t.check((await rowsNow()) <= before + 1, "still the rows shown", String(await rowsNow()));
  }
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}

// MF-7's second recheck #2, #3: a key renamed to one its level has while a refused edit's card is up (its field held, refused as a
// duplicate); then 放弃, 再写一次 or another document opened: no field left (ended, never opened again), the rename never written,
// the file and the tree alike, the tree following another program's write, a value then edited. And #0 on a file whose text edits:
// a delete's Ctrl+Z refused (the file written meanwhile), 再写一次 putting the key back, the other program's write kept.
export async function folderJsonHeldKey(t, { openHome, waitFor, workbenchPost }) {
  const THREE = '{\n  "a": 1,\n  "b": 2,\n  "c": 3\n}\n';
  const THEIRS = '{\n  "a": 1,\n  "b": 2,\n  "c": 30\n}\n';
  const { root, open } = await jsonFolder(t, { openHome, waitFor, workbenchPost }, "held-key", { "drop.json": THREE, "again.json": THREE, "away.json": THREE, "other.json": '{\n  "x": 1\n}\n', "undo.json": THREE });
  const bytes = (name) => fs.readFile(path.join(root, name), "utf8");
  const fieldNow = (frame) => frame.evaluate(() => document.querySelector(".dv-value-field")?.textContent ?? null).catch(() => "gone");
  // The tree's rows as the file's entries are (a flat object: "key: value").
  const rowsOfFile = async (name) => {
    try {
      return Object.entries(JSON.parse(await bytes(name))).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
    } catch {
      return null;
    }
  };
  const alike = async (frame, name) => JSON.stringify(await treeRows(frame)) === JSON.stringify(await rowsOfFile(name));
  // A card's button pressed with the mouse (the field loses the focus first, as the reader's click does).
  const mouseCard = async (frame, words) => {
    const at = await frame.evaluate((words) => {
      const button = [...document.querySelectorAll(".tv-conflicts .ge-btn")].find((node) => node.textContent === words);
      if (!button) return null;
      const box = button.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }, words);
    if (!at) return false;
    const offset = await t.page.evaluate(() => {
      const box = (document.querySelector("iframe.report-frame:not([data-pending])") ?? document.querySelector("iframe.report-frame:not([data-warm])")).getBoundingClientRect();
      return { x: box.x, y: box.y };
    });
    await t.page.mouse.click(offset.x + at.x, offset.y + at.y);
    return true;
  };
  // a's value typed (no Enter) while another program writes c: 30; Enter, b's key opened before the refusal is back and "c" (a
  // key its level has) typed: the card up, then Enter on the key, refused as a duplicate while paused.
  const held = async (name) => {
    const frame = await open(name);
    t.check(Boolean(frame), `${name}: its page`, frame ? "" : await framesSaid(t));
    if (!frame) return null;
    t.check(await waitFor(t, async () => (await treeRows(frame)).length === 3, 8000), `${name}: its tree`);
    await typeInto(t, frame, "a", "10", { enter: false });
    await fs.writeFile(path.join(root, name), THEIRS);
    await t.sleep(2500);
    await frame.evaluate(() => {
      document.querySelector(".dv-value-field").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      [...document.querySelectorAll("[data-jv-tree] .jv-node .jv-k")].find((node) => node.textContent === "b").click();
      document.querySelector(".dv-value-field").textContent = "c";
    });
    t.check(await waitFor(t, async () => (await card(frame)).includes("changed"), 8000), `${name}: a's edit refused, the card`, await card(frame));
    await t.sleep(400);
    await frame.evaluate(() => document.querySelector(".dv-value-field")?.focus());
    await t.page.keyboard.press("End");
    await t.page.keyboard.press("Enter");
    await t.sleep(700);
    return frame;
  };
  // After: no field, the rename never written, the tree the file's; another program's write followed; a value then edited.
  const after = async (frame, name, what, file) => {
    await t.sleep(1500);
    t.check((await fieldNow(frame)) === null, `${what}: no field left`, JSON.stringify(await fieldNow(frame)));
    t.check(!(await bytes(name)).includes('"c": 2'), `${what}: the rename refused as a duplicate never written`, JSON.stringify(await bytes(name)));
    if (file) t.check((await bytes(name)) === file, `${what}: the file`, JSON.stringify(await bytes(name)));
    t.check(await waitFor(t, () => alike(frame, name), 6000), `${what}: the tree the file's`, JSON.stringify([await treeRows(frame), await bytes(name)]));
    await t.sleep(2600);
    t.check(!(await bytes(name)).includes('"c": 2') && (await fieldNow(frame)) === null, `${what}: 3 s later, nothing written, no field`, JSON.stringify([await bytes(name), await fieldNow(frame)]));
    await fs.writeFile(path.join(root, name), '{\n  "a": 1,\n  "b": 2,\n  "c": 99\n}\n');
    t.check(await waitFor(t, async () => (await treeRows(frame)).includes("c: 99"), 8000), `${what}: the tree follows another program's write`, JSON.stringify(await treeRows(frame)));
    t.check(await typeInto(t, frame, "a", "77"), `${what}: a's value clicked`);
    t.check(await waitFor(t, async () => (await bytes(name)).includes('"a": 77'), 8000), `${what}: the tree edits`, JSON.stringify(await bytes(name)));
  };

  let frame = await held("drop.json");
  if (frame) {
    t.check(await mouseCard(frame, "放弃"), "放弃 pressed");
    await after(frame, "drop.json", "放弃", THEIRS);
  }
  frame = await held("again.json");
  if (frame) {
    t.check(await mouseCard(frame, "再写一次"), "再写一次 pressed");
    await after(frame, "again.json", "再写一次", THEIRS.replace('"a": 1', '"a": 10'));
  }
  frame = await held("away.json");
  if (frame) {
    t.check(Boolean(await open("other.json", "[data-jv-tree] .jv-node")), "another document opened");
    await t.sleep(1000);
    t.check(!(await bytes("away.json")).includes('"c": 2'), "away: the rename never written", JSON.stringify(await bytes("away.json")));
    frame = await open("away.json", "[data-jv-tree] .jv-node");
    t.check(Boolean(frame), "away.json again", frame ? "" : await framesSaid(t));
    if (frame) await after(frame, "away.json", "another document, then back", THEIRS);
  }

  // #0 on a file whose text edits: b deleted, its Ctrl+Z held on its way while another program writes c: 30: refused, the card;
  // 再写一次 putting b back where it was, as it was written, their c kept.
  frame = await open("undo.json");
  if (frame) {
    t.check(await waitFor(t, async () => (await treeRows(frame)).length === 3, 8000), "undo.json's tree");
    t.check(await deleteRow(t, frame, "b: 2"), "b's 删除");
    t.check(await waitFor(t, async () => (await bytes("undo.json")) === '{\n  "a": 1,\n  "c": 3\n}\n', 8000), "b deleted", JSON.stringify(await bytes("undo.json")));
    await t.sleep(1500);
    await frame.evaluate(() => document.activeElement?.blur?.());
    await holdNextEdit(frame, 2000);
    await t.page.keyboard.down("Control");
    await t.page.keyboard.press("z");
    await t.page.keyboard.up("Control");
    await t.sleep(200);
    await fs.writeFile(path.join(root, "undo.json"), '{\n  "a": 1,\n  "c": 30\n}\n');
    t.check(await waitFor(t, async () => (await card(frame)).includes("changed"), 8000), "the undo refused: the card", await card(frame));
    await pressCard(frame, "再写一次");
    t.check(await waitFor(t, async () => (await bytes("undo.json")) === THEIRS, 8000), "再写一次: b put back where it was, their c kept", JSON.stringify(await bytes("undo.json")));
    t.check(await waitFor(t, () => alike(frame, "undo.json"), 6000), "the tree the file's", JSON.stringify(await treeRows(frame)));
  }
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}
