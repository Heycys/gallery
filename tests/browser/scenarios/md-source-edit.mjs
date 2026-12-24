import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { editorText, recordToasts, settledOf, shownFrame, sourceFolder, stamp, storageFullIn, toastsSeen, toggle } from "./source-view.mjs";

// A Markdown's source edited in its source view (B3; docs/folders.md "A Markdown's source edited", docs/editor.md "A write of the Markdown's source"):
// the source page's batches written by the edit engine (POST /__gallery/folder/source-edit, its base checked), while its gate (B2)
// says no document view of the file edits.
// mdSourceEdit      the source view of a Markdown edits once the document view it came from closed (gate edit, no 只读, the switch's
//                   tip): switching alone writes nothing; typed words, a new paragraph by Enter written with the file's own byte order
//                   mark and CRLF; its version "在源码视图里改的", by the reader; CodeMirror's own Ctrl+Z written too; back in the
//                   document view the words shown and every block keeping its id; the document view's Ctrl+Z never takes the source's
//                   words (its own alone); a source write heard by an open document page empties its undo (Q13: nothing of its own
//                   undone over the source's words, nothing written).
// mdSourceConflict  another program's write with nothing unsent: taken in, no card; an append while the reader's words wait (the
//                   server away): both written, no card; a write of the very line the reader changed: the conflict card, the file the
//                   other program's, the reader's words kept on the page; 载入磁盘上的版本: theirs shown, the reader's on the kept card;
//                   找回 puts them back and they are written; the other program's version still in the history.
// mdSourceStoreFull the server away and the browser's storage full: the words only on the page, said on its card (复制全文, 下载成文件);
//                   the switch to the document view refused, said; the server back: written.
// mdSourceSlow      an answer lost after the server wrote (the connection cut): the batch sent again under its request id, the
//                   words in the file once; another program leaving a code fence open at the end (the file held half written): the
//                   reader's words wait (the top bar says so, no card) and are written once the fence closes, both kept.
// mdSourceBroken    Markdown that does not parse as the reader means (an open code fence, an HTML block left open, quotes nested
//                   140 deep) written as typed, the next words too (the service's own write is never held), the document view
//                   showing it (the deep quote its grey line), the fence closed again in the source.

const SHOTS = process.env.GALLERY_MD_SOURCE_SHOTS ?? "";
async function shots(t, name, frame = null) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.mouse.move(5, 5);
  await t.sleep(600);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-light.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await frame?.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))).catch(() => {});
  await t.sleep(500);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-dark.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

const BOM = String.fromCharCode(0xfeff);
const NOTE = `${BOM}# 笔记\r\n\r\n第一段，原来的字。\r\n\r\n第二段。\r\n\r\n- 一项\r\n- 两项\r\n\r\n第三段。\r\n`;
const gateOf = (frame) => frame.evaluate(() => document.documentElement.dataset.editGate ?? null).catch(() => null);
const readOnlyShown = (t) => t.page.evaluate(() => Boolean(document.querySelector(".topbar .tb-readonly")));
const conflictKind = (frame) => frame.evaluate(() => [...document.querySelectorAll(".tv-conflicts .ge-conflict")].map((node) => node.dataset.tvCard).join(",")).catch(() => "");
const pressCard = (frame, words) => frame.evaluate((words) => {
  const button = [...document.querySelectorAll(".tv-conflicts .ge-btn")].find((node) => node.textContent === words);
  button?.click();
  return Boolean(button);
}, words);
const idsOf = (frame) => frame.evaluate(() => [...document.querySelectorAll("[data-block-id]")].map((node) => node.getAttribute("data-block-id"))).catch(() => []);
const hash16 = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
// The caret right after `words` in the source page's editor (CodeMirror's own selection), the editor focused.
const caretAfter = (frame, words) => frame.evaluate((words) => {
  const view = document.querySelector(".cm-content")?.cmTile?.root?.view;
  const at = view ? view.state.doc.toString().indexOf(words) : -1;
  if (at < 0) return false;
  view.focus();
  view.dispatch({ selection: { anchor: at + words.length }, scrollIntoView: true });
  return true;
}, words);
// The source page's writes failing as if the server could not be reached (true), or going through again.
const sourceOffline = (frame, on) => frame.evaluate((on) => {
  window.__realFetch ??= window.fetch;
  window.fetch = on ? (url, init) => (String(url).includes("/__gallery/folder/source-edit") ? Promise.reject(new TypeError("Failed to fetch")) : window.__realFetch(url, init)) : window.__realFetch;
}, on);
const press = async (t, key, { shift = false } = {}) => {
  await t.page.keyboard.down("Control");
  if (shift) await t.page.keyboard.down("Shift");
  await t.page.keyboard.press(key);
  if (shift) await t.page.keyboard.up("Shift");
  await t.page.keyboard.up("Control");
};

// The folder with 笔记.md, its document view open, then its source view once that may write (gate edit).
async function sourceOpen(t, { openHome, waitFor, workbenchPost }, name, text = NOTE) {
  const made = await sourceFolder(t, { openHome, workbenchPost }, name, { "笔记.md": text });
  const file = path.join(made.root, "笔记.md");
  await made.click("笔记.md");
  const id = await made.idOf("笔记.md");
  let doc = await shownFrame(t, waitFor, id);
  t.check(Boolean(doc), "the document view shows");
  if (!doc) return null;
  await t.sleep(1500); // what the document page keeps as it opens, settled
  doc = await shownFrame(t, waitFor, id);
  if (!doc) return void t.check(false, "the document view still shows");
  const ids = await idsOf(doc);
  const before = await settledOf(t, file, id);
  t.check(await toggle(t, "source", false), "the top bar's 源码 pressed");
  const source = await shownFrame(t, waitFor, id, "source");
  t.check(Boolean(source), "the source view shows");
  if (!source) return null;
  t.check(await waitFor(t, async () => (await gateOf(source)) === "edit", 8000), "the document view closed: its gate edit", String(await gateOf(source)));
  t.check((await t.page.$$(`iframe.report-frame[data-warm][src*="${id}"]`)).length === 0, "the document view not kept beside it");
  const bytes = () => fs.readFile(file, "utf8");
  return { ...made, file, id, ids, before, source, bytes, inFile: async (words) => (await bytes()).includes(words) };
}
// The document's versions (newest first), through its folder's route.
const versionsOf = (t, folder, slug) => t.page.evaluate(async ({ folder, slug }) => {
  const { token } = await (await fetch("/__gallery/workspace/info")).json();
  const response = await fetch(`/~${folder}/__gallery/edit/history`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug, action: "versions", all: true }) });
  return (await response.json()).versions ?? [];
}, { folder: folder.id, slug });

export async function mdSourceEdit(t, { openHome, waitFor, workbenchPost }) {
  const at = await sourceOpen(t, { openHome, waitFor, workbenchPost }, "md-edit");
  if (!at) return;
  const { file, id, folder, source, bytes, inFile } = at;
  t.check((await stamp(file)) === at.before.file, "switching alone wrote nothing");
  const readonly = await source.evaluate(() => ({ aria: document.querySelector(".cm-content").getAttribute("aria-readonly"), editable: document.querySelector(".cm-content").getAttribute("contenteditable") }));
  t.check(readonly.aria !== "true" && readonly.editable === "true", "its editor edits", JSON.stringify(readonly));
  t.check(await waitFor(t, async () => !(await readOnlyShown(t)), 5000), "no 只读 in the top bar");
  const tip = await t.page.evaluate(() => document.querySelector('.topbar button[data-face="source"]')?.getAttribute("data-tip") ?? null);
  t.check(tip === "退出源码视图", "源码 ×'s tip", String(tip));
  // Typed at a line's end, then a new paragraph by Enter: written with the file's mark and CRLF.
  t.check(await caretAfter(source, "第一段，原来的字。"), "the caret after 第一段");
  await t.page.keyboard.type("源码里加的字");
  const typed = NOTE.replace("第一段，原来的字。", "第一段，原来的字。源码里加的字");
  t.check(await waitFor(t, async () => (await bytes()) === typed, 10000), "typed: written, the mark and CRLF kept", JSON.stringify(await bytes()));
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.type("源码新写的一段。");
  const paragraph = typed.replace("源码里加的字\r\n", "源码里加的字\r\n\r\n源码新写的一段。\r\n");
  t.check(await waitFor(t, async () => (await bytes()) === paragraph, 10000), "a new paragraph: its lines ending in CRLF as the file's", JSON.stringify(await bytes()));
  await shots(t, "md-source-edit", source);
  // Its version: the reader's, made in the source view.
  const versions = await versionsOf(t, folder, id);
  t.check(versions[0]?.by === "reader" && versions[0]?.kind === "source", "its version: the reader's, of the source view", JSON.stringify(versions.slice(0, 3).map(({ by, kind }) => ({ by, kind }))));
  // CodeMirror's own Ctrl+Z: the paragraph out, written too.
  await press(t, "KeyZ");
  t.check(await waitFor(t, async () => !(await inFile("源码新写的一段。")) && (await inFile("源码里加的字")), 10000), "Ctrl+Z in the source: the new paragraph taken out of the file", JSON.stringify(await bytes()));
  const undone = await bytes();
  // Back to the document view: the words shown, every block keeping its id.
  t.check(await toggle(t, "source", true), "源码 pressed: the document view");
  const doc = await shownFrame(t, waitFor, id);
  t.check(Boolean(doc), "the document view again");
  if (!doc) return;
  t.check(await waitFor(t, () => doc.evaluate(() => document.body.textContent.includes("源码里加的字")).catch(() => false), 8000), "the document view shows the source's words");
  const ids = await idsOf(doc);
  t.check(at.ids.length > 0 && at.ids.every((each) => ids.includes(each)), "every block kept its id", JSON.stringify({ before: at.ids, after: ids }));
  // The document view's Ctrl+Z: its own words alone, never the source's.
  await t.sleep(800);
  const focused = await doc.evaluate(() => {
    const node = [...document.querySelectorAll("[data-block-id]")].find((each) => each.textContent.includes("第二段"));
    if (!node) return false;
    const range = document.createRange();
    range.selectNodeContents(node);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    node.closest("[contenteditable]")?.focus();
    return true;
  });
  t.check(focused, "the caret at the end of 第二段");
  await press(t, "KeyZ");
  await t.sleep(1500);
  t.check((await bytes()) === undone, "Ctrl+Z with nothing of its own: nothing written, the source's words stay", JSON.stringify(await bytes()));
  await t.page.keyboard.type("文档里打的");
  t.check(await waitFor(t, () => inFile("第二段。文档里打的"), 10000), "typed in the document view: written");
  // A source write heard by this open page (a source view in another window that wrote before its gate closed): its undo emptied,
  // Ctrl+Z then undoing nothing over the source's words.
  const now = await bytes();
  const third = now.indexOf("第三段");
  const answer = await t.page.evaluate(async ({ folder, slug, base, units }) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(`/~${folder}/__gallery/folder/source-edit`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug, source: true, request: `q13-${Date.now()}`, base, units }) });
    return { status: response.status, body: await response.json() };
  }, { folder: folder.id, slug: id, base: hash16(now), units: [{ start: third, end: third + 3, text: "第三段（另一个窗口的源码）" }] });
  t.check(answer.status === 200 && answer.body.wrote === true, "the other source view's write", JSON.stringify(answer));
  t.check(await waitFor(t, () => doc.evaluate(() => document.body.textContent.includes("另一个窗口的源码")).catch(() => false), 10000), "the document page took it in");
  const heard = await bytes();
  await doc.evaluate(() => {
    const node = [...document.querySelectorAll("[data-block-id]")].find((each) => each.textContent.includes("文档里打的"));
    const range = document.createRange();
    range.selectNodeContents(node);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    node.closest("[contenteditable]")?.focus();
  });
  await press(t, "KeyZ");
  await press(t, "KeyZ");
  await t.sleep(2000);
  t.check((await bytes()) === heard, "Ctrl+Z after a source write: its undo emptied, nothing written", JSON.stringify(await bytes()));
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

export async function mdSourceConflict(t, { openHome, waitFor, workbenchPost }) {
  const at = await sourceOpen(t, { openHome, waitFor, workbenchPost }, "md-conflict");
  if (!at) return;
  const { file, id, folder, source, bytes } = at;
  // Another program's write, nothing unsent: taken in, no card.
  await fs.writeFile(file, NOTE.replace("第三段。", "第三段，外面改的。"));
  t.check(await waitFor(t, async () => (await editorText(source))?.includes("第三段，外面改的。"), 10000), "another program's write shown");
  t.check(!(await conflictKind(source)), "no card");
  // An append while the reader's words wait (the server away): both written, no card.
  await t.sleep(600);
  await sourceOffline(source, true);
  t.check(await caretAfter(source, "第一段，原来的字。"), "the caret after 第一段");
  await t.page.keyboard.type("等着的字");
  await t.sleep(800);
  const appended = `${await bytes()}\r\n外面追加的一段。\r\n`;
  await fs.writeFile(file, appended);
  await t.sleep(2500);
  await sourceOffline(source, false);
  await press(t, "KeyS");
  t.check(await waitFor(t, async () => {
    const text = await bytes();
    return text.includes("第一段，原来的字。等着的字") && text.includes("外面追加的一段。");
  }, 15000), "the reader's words and the append both in the file", JSON.stringify(await bytes()));
  t.check(!(await conflictKind(source)), "no card");
  // The very line the reader changed written by another program: the card, the file theirs, the reader's words on the page.
  await t.sleep(600);
  await sourceOffline(source, true);
  t.check(await caretAfter(source, "第二段。"), "the caret after 第二段");
  await t.page.keyboard.type("读者的字");
  await t.sleep(800);
  const theirs = (await bytes()).replace("第二段。", "第二段，Agent 改了。");
  await fs.writeFile(file, theirs);
  await t.sleep(2500);
  await sourceOffline(source, false);
  await press(t, "KeyS");
  t.check(await waitFor(t, async () => (await conflictKind(source)) === "changed", 15000), "the conflict card", await conflictKind(source));
  await t.sleep(1000);
  t.check((await bytes()) === theirs, "the file the other program's: nothing written over it", JSON.stringify(await bytes()));
  t.check((await editorText(source))?.includes("第二段。读者的字"), "the reader's words still on the page");
  await shots(t, "md-source-conflict", source);
  // 载入磁盘上的版本: theirs shown, the reader's words on the kept card; 找回: back, and written.
  t.check(await pressCard(source, "载入磁盘上的版本"), "载入磁盘上的版本");
  t.check(await waitFor(t, async () => (await conflictKind(source)) === "kept", 6000), "the reader's text set aside on the kept card", await conflictKind(source));
  t.check((await editorText(source))?.includes("第二段，Agent 改了。"), "theirs shown");
  t.check(await pressCard(source, "找回"), "找回");
  t.check(await waitFor(t, async () => (await bytes()).includes("第二段。读者的字"), 10000), "找回: the reader's words written", JSON.stringify(await bytes()));
  // The other program's version is in the history, to be restored.
  const versions = await versionsOf(t, folder, id);
  t.check(versions.some(({ by }) => by === "agent" || by === "external" || by === "other"), "the other program's write among the versions", JSON.stringify(versions.map(({ by, kind }) => `${by}/${kind}`)));
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

export async function mdSourceStoreFull(t, { openHome, waitFor, workbenchPost }) {
  const at = await sourceOpen(t, { openHome, waitFor, workbenchPost }, "md-full");
  if (!at) return;
  const { id, source, inFile } = at;
  await recordToasts(t);
  await sourceOffline(source, true);
  await storageFullIn(source);
  t.check(await caretAfter(source, "第一段，原来的字。"), "the caret after 第一段");
  await t.page.keyboard.type("存不下的字");
  await t.sleep(600);
  await press(t, "KeyS");
  t.check(await waitFor(t, async () => (await conflictKind(source)).includes("unkept"), 10000), "the card: the words are only on this page", await conflictKind(source));
  t.check(!(await inFile("存不下的字")), "not in the file");
  await shots(t, "md-source-full", source);
  // The switch to the document view: refused, said; the source view stays.
  t.check(await toggle(t, "source", true), "源码 pressed with the words kept nowhere");
  t.check(await waitFor(t, async () => (await toastsSeen(t)).some((words) => /存不下|没能留下/.test(words)), 10000), "said: the words are kept nowhere", JSON.stringify(await toastsSeen(t)));
  await t.sleep(1500);
  const still = await shownFrame(t, waitFor, id, "source", 3000);
  t.check(Boolean(still) && (await editorText(still))?.includes("存不下的字"), "the source view still there, the words with it");
  // The server back: written.
  if (still) {
    await sourceOffline(still, false);
    await still.evaluate(() => document.querySelector(".cm-content")?.focus());
    await press(t, "KeyS");
    t.check(await waitFor(t, () => inFile("第一段，原来的字。存不下的字"), 15000), "the server back: written");
  }
  const errors = t.takeErrors().filter((each) => !/quota|QuotaExceeded/i.test(each));
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

export async function mdSourceSlow(t, { openHome, waitFor, workbenchPost }) {
  const at = await sourceOpen(t, { openHome, waitFor, workbenchPost }, "md-slow");
  if (!at) return;
  const { file, source, bytes } = at;
  // The answer lost after the server wrote: sent again under its request id, written once.
  await source.evaluate(() => {
    window.__realFetch ??= window.fetch;
    window.__sent = [];
    let cut = 1;
    window.fetch = async (url, init) => {
      if (!String(url).includes("/__gallery/folder/source-edit")) return window.__realFetch(url, init);
      window.__sent.push(JSON.parse(init.body).request);
      const answer = await window.__realFetch(url, init);
      if (cut-- > 0) throw new TypeError("Failed to fetch");
      return answer;
    };
  });
  t.check(await caretAfter(source, "第一段，原来的字。"), "the caret after 第一段");
  await t.page.keyboard.type("只写一次");
  t.check(await waitFor(t, async () => source.evaluate(() => window.__sent.length >= 2), 15000), "sent again", JSON.stringify(await source.evaluate(() => window.__sent)));
  const sent = await source.evaluate(() => window.__sent);
  t.check(sent[0] === sent[1], "under the same request id", JSON.stringify(sent));
  await t.sleep(1500);
  const once = await bytes();
  t.check(once.split("只写一次").length === 2, "the words in the file once", JSON.stringify(once));
  t.check(!(await conflictKind(source)), "no card");
  await source.evaluate(() => { window.fetch = window.__realFetch; });
  // Another program leaving a code fence open at the end: the file held half written; the reader's words wait, then go once it closes.
  await t.sleep(600);
  await fs.writeFile(file, `${once}\r\n\`\`\`js\r\nconst a = 1;\r\n`);
  await t.sleep(400);
  t.check(await caretAfter(source, "第二段。"), "the caret after 第二段");
  await t.page.keyboard.type("等它写完");
  await t.sleep(5000);
  t.check(!(await bytes()).includes("等它写完"), "held: the reader's words wait");
  t.check(!(await conflictKind(source)), "no card while it waits", await conflictKind(source));
  await fs.writeFile(file, `${once}\r\n\`\`\`js\r\nconst a = 1;\r\n\`\`\`\r\n`);
  t.check(await waitFor(t, async () => {
    const text = await bytes();
    return text.includes("第二段。等它写完") && text.includes("const a = 1;\r\n```\r\n");
  }, 20000), "the fence closed: the reader's words written, the other program's kept", JSON.stringify(await bytes()));
  t.check(!(await conflictKind(source)), "no card", await conflictKind(source));
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

export async function mdSourceBroken(t, { openHome, waitFor, workbenchPost }) {
  const at = await sourceOpen(t, { openHome, waitFor, workbenchPost }, "md-broken");
  if (!at) return;
  const { id, source, bytes, inFile } = at;
  // An open code fence typed after 第二段, then words under it: written as typed (never held: the service's own write).
  t.check(await caretAfter(source, "第二段。"), "the caret after 第二段");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.type("```js");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.type("const open = true;");
  t.check(await waitFor(t, () => inFile("第二段。\r\n```js\r\nconst open = true;\r\n"), 10000), "an open fence written as typed", JSON.stringify(await bytes()));
  // An HTML block left open, at the end.
  const end = await source.evaluate(() => {
    const view = document.querySelector(".cm-content").cmTile.root.view;
    view.focus();
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    return view.state.doc.length;
  });
  t.check(end > 0, "the caret at the end");
  await t.page.keyboard.type("<div>没关的块");
  t.check(await waitFor(t, () => inFile("<div>没关的块"), 10000), "an open HTML block written as typed", JSON.stringify(await bytes()));
  // Quotes nested past the bound of the syntax read (140 levels, before 第一段): written as typed, the document view's grey line.
  t.check(await caretAfter(source, "# 笔记"), "the caret after the title");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.press("Enter");
  const deep = `${">".repeat(140)} 很深的引用`;
  await source.evaluate((deep) => {
    const view = document.querySelector(".cm-content").cmTile.root.view;
    view.dispatch(view.state.replaceSelection(deep));
  }, deep);
  t.check(await waitFor(t, () => inFile(`\r\n${deep}\r\n`), 10000), "quotes 140 deep written as typed", JSON.stringify((await bytes()).slice(0, 200)));
  t.check(!(await conflictKind(source)), "no card", await conflictKind(source));
  // The document view shows it (the rest of the file in the fence, the deep quote a grey line).
  t.check(await toggle(t, "source", true), "源码 pressed: the document view");
  const doc = await shownFrame(t, waitFor, id);
  t.check(Boolean(doc) && (await waitFor(t, () => doc.evaluate(() => document.body.textContent.includes("const open = true;")).catch(() => false), 8000)), "the document view shows the open fence");
  t.check(Boolean(doc) && (await doc.evaluate(() => Boolean(document.querySelector(".doc-md-limit"))).catch(() => false)), "the deep quote a grey line (doc-md-limit), its source untouched");
  // Closed again in the source.
  t.check(await toggle(t, "source", false), "源码 pressed again");
  const again = await shownFrame(t, waitFor, id, "source");
  if (!again) return void t.check(false, "the source view again");
  t.check(await waitFor(t, async () => (await gateOf(again)) === "edit", 8000), "it edits again", String(await gateOf(again)));
  t.check(await caretAfter(again, "const open = true;"), "the caret after the fence's line");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.type("```");
  t.check(await waitFor(t, () => inFile("const open = true;\r\n```\r\n"), 10000), "the fence closed", JSON.stringify(await bytes()));
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}
