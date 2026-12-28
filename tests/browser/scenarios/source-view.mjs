import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { choose } from "./folder-data.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// The source view (A5; docs/workbench.md "Source view", docs/folders.md "Source view"): a document's file as it is, in the same tab
// as its document view; a Markdown's edits there (B3: ./md-source-edit.mjs), the rest read only.
// sourceViewMarkdown: 更多 › 切换为源码视图 on a Markdown (front matter, CRLF, a byte order mark); its text the file's, editable once
//   the document view it came from closed (its gate edit, no 只读; read only while that view was still open); the
//   address ?view=source, a reload and the back button keeping the view; the place kept both ways (the top block, within a block);
//   the raw bytes (复制内容's route, the clipboard); nothing written (the file's hash and time, its state under the data folder,
//   one never opened before); someone else's write shown; words typed just before the switch shown once in the file; an Agent's
//   write as the reader switches shown, nothing written over it.
// sourceViewWeb: a plain .html's 更多 › 切换为源码视图: its <script> shown as words, never run.
// sourceViewUnwritten: words of the document view not in the file as the reader switches (below).
// sourceViewGallery: a Gallery document's 切换为源码视图, the place kept by its data-block-id blocks; the way back by the top bar's 源码 ×.
// sourceViewData: a CSV's raw lines (更多 › 切换为源码视图), its lines in the file's order; one past 20 MB as the stream's window.
// (Every format goes there by 更多 › 切换为源码视图 and back by the top bar's 源码 ×, shown only in the source view: toggle below; the
// user, 2026-12-16. Each format in and out, the tools there at once, a JSON's text, the JSONL's buttons in place: ./topbar-source.mjs.)

const SHOTS = process.env.GALLERY_SOURCE_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};
// Its light and dark pictures (the colours given a moment: CodeMirror's highlighting goes on after the first frame).
const shots = async (t, name) => {
  if (!SHOTS) return;
  await t.sleep(600);
  await shot(t, `${name}-light`);
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await t.sleep(400);
  await shot(t, `${name}-dark`);
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
};
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const stamp = async (file) => {
  const stat = await fs.stat(file);
  return `${createHash("sha256").update(await fs.readFile(file)).digest("hex")} ${stat.mtimeMs}`;
};
// What is kept of a document under the data folder (documents/<file id>/): each file's path, size and time, or [] for none.
async function stateOf(t, fileId) {
  const root = path.join(t.root, "data", "documents", fileId);
  const out = [];
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else {
        const stat = await fs.stat(full).catch(() => null);
        if (stat) out.push(`${path.relative(root, full)} ${stat.size} ${stat.mtimeMs}`);
      }
    }
  };
  await walk(root);
  return out.sort().join("\n");
}
// The file and its state once neither changed for a second (what the document view keeps as it opens settled first).
async function settledOf(t, file, fileId) {
  let last = null;
  let stable = 0;
  for (let round = 0; round < 30; round += 1) {
    const now = { file: await stamp(file), state: await stateOf(t, fileId) };
    stable = last && now.file === last.file && now.state === last.state ? stable + 1 : 0;
    if (stable >= 2) return now;
    last = now;
    await t.sleep(500);
  }
  return last;
}
// What changed between two of them, for a check's detail.
const changed = (before, after) => JSON.stringify({ file: before.file === after.file ? "same" : [before.file, after.file], state: before.state === after.state ? "same" : [before.state, after.state] });
const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;

export async function sourceFolder(t, { openHome, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  for (const [relative, text] of Object.entries(files)) await write(path.join(root, relative), text);
  const folder = { root, id: null, state: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  const added = await addByCommand(t, workbenchPost, folder);
  t.check(added.status === 200, "the folder registered", JSON.stringify(added).slice(0, 300));
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, Object.keys(files)[0]), { timeout: 10000 });
  const click = (relative) => t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, relative));
  // Its doc id (the row's entry is ~fp-<folder>/<doc id>).
  const idOf = (relative) => t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id?.split("/").pop() ?? null, docRow(folder, relative));
  return { folder, root, click, idOf };
}
// The frame of doc `id` shown in the report area (not one loading behind it, nor the one leaving) once its page is ready: of face
// `face` (?view=) or the document view (null); null when none in `timeout` ms.
export async function shownFrame(t, waitFor, id, face = null, timeout = 15000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    const src = await t.page.evaluate(() => document.querySelector("iframe.report-frame:not([data-pending])")?.src.replace("?ahead", "") ?? "");
    if (!src || (face ? !src.endsWith(`?view=${face}`) : src.includes("?view="))) return false;
    if (!src.includes(`/generated/${id}.html`)) return false;
    const frame = t.page.frames().find((each) => !each.isDetached() && each.url() === src);
    if (!frame) return false;
    const ready = await frame.evaluate((face) => document.documentElement.hasAttribute("data-doc-ready") && (face ? Boolean(document.querySelector(".cm-content, .tvs-scroll")) : true), face).catch(() => false);
    if (ready) found = frame;
    return ready;
  }, timeout);
  return found;
}
export const editorText = (frame) => frame.evaluate(() => {
  const content = document.querySelector(".cm-content");
  const view = content?.cmTile?.root?.view ?? null; // CodeMirror's own (EditorView.findFromDOM)
  return view ? view.state.doc.toString() : null;
});
// Line `line` of the source page put at the top of its window (CodeMirror's own heights), then where the page says it is.
const sourceAtLine = (frame, line) => frame.evaluate(async (line) => {
  const view = document.querySelector(".cm-content").cmTile.root.view;
  // Again until it stays: the editor guesses the height of lines not drawn yet, and this file's wrap beside the preview strip.
  for (let tries = 0; tries < 6; tries++) {
    const top = Math.round(view.lineBlockAt(view.state.doc.line(line).from).top + view.documentTop + scrollY);
    if (Math.abs(top - scrollY) < 1) break;
    scrollTo(0, top);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }
  return window.__galleryViewNow();
}, line);
// The text of the first block whose top is in the window (the document page's), its id with it.
const topBlock = (frame) => frame.evaluate(() => {
  for (const node of document.querySelectorAll("[data-block-id]")) {
    const box = node.getBoundingClientRect();
    if (box.height > 0 && box.top >= -2) return { id: node.getAttribute("data-block-id"), text: node.textContent.trim().slice(0, 40) };
  }
  return null;
});
// The way into the source view and out of it (the user, 2026-12-16: no switch in the top bar): `on` false, 更多 › 切换为源码视图 (none
// while a handover is under way: the item off); true, the top bar's 源码 × (data-face its face: source, raw; text, a JSON's text),
// shown only in the source view, pressed. True when pressed.
const toggle = (t, face, on) => t.page.evaluate(async ({ face, on }) => {
  if (on) {
    const chip = document.querySelector(`.topbar button.tb-source-chip[data-face="${face}"][aria-pressed="true"]`);
    window.__pressedAt = performance.now();
    chip?.click();
    return Boolean(chip);
  }
  const said = (why) => { window.__toggleSaid = why; return false; };
  if (document.querySelector('.topbar button.tb-source-chip[aria-pressed="true"]')) return said("a 源码 × pressed already");
  const more = [...document.querySelectorAll('.topbar .tb-right button[aria-haspopup="menu"]')].pop();
  if (!more) return said("no 更多");
  more.click();
  for (let round = 0; round < 60; round += 1) {
    const item = [...document.querySelectorAll('[role="menuitem"]')].find((node) => node.textContent.trim().startsWith("切换为源码视图"));
    if (item && item.getAttribute("aria-disabled") !== "true") {
      window.__pressedAt = performance.now(); // when it was pressed (./topbar-source.mjs times the top bar from it)
      item.click();
      return true;
    }
    if (item) break;
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  const rows = [...document.querySelectorAll('[role="menuitem"]')].map((node) => `${node.textContent.trim()}${node.getAttribute("aria-disabled") === "true" ? " (off)" : ""}`);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  return said(`更多: ${rows.join(" | ") || "(none)"}`);
}, { face, on });
// A JSON's 树 and 文本 (MF-7) are no buttons of the top bar now (the user, 2026-12-16): its text is its source view, gone to by 更多 ›
// 切换为源码视图 and left by the top bar's 源码 × (data-face text). jsonViews says them as the buttons were said: [["tree", "true"],
// ["text", "false"]] in the tree, the other way in the text; [["old", n]] while a button of them still stands in the bar. jsonView
// shows one of them ("tree", "text") the new way.
const jsonViews = (t) => t.page.evaluate(() => {
  const old = document.querySelectorAll('.topbar .tb-data-view[data-tool="tree"], .topbar .tb-data-view[data-tool="text"]').length;
  if (old) return [["old", String(old)]];
  const text = Boolean(document.querySelector('.topbar .tb-source-chip[data-face="text"][aria-pressed="true"]'));
  return [["tree", String(!text)], ["text", String(text)]];
});
const jsonView = (t, tool) => toggle(t, "text", tool === "tree");
const menuItem = (t, words) => t.page.evaluate((words) => {
  const item = [...document.querySelectorAll('[role="menuitem"]')].find((node) => node.textContent.trim().startsWith(words));
  item?.click();
  return Boolean(item);
}, words);
const openMore = (t) => t.page.evaluate(() => document.querySelector('.topbar .tb-right button[aria-haspopup="menu"]')?.click());

const BOM = String.fromCharCode(0xfeff);
const paragraphs = (count) => Array.from({ length: count }, (_, index) => `段落 ${index + 1}：${"这一段有足够多的字，好让页面滚得动。".repeat(3)}`);
const MARKDOWN = `${BOM}---\r\ntitle: 长文\r\ntags: [源码]\r\n---\r\n\r\n# 长文\r\n\r\n${paragraphs(60).join("\r\n\r\n")}\r\n`;
const lineOfWords = (text, words) => text.replace(BOM, "").split(/\r\n|\n|\r/).findIndex((line) => line.includes(words)) + 1;

export async function sourceViewMarkdown(t, { openHome, waitFor, workbenchPost }) {
  const { folder, root, click, idOf } = await sourceFolder(t, { openHome, workbenchPost }, "notes", { "长文.md": MARKDOWN, "没开过.md": "# 没开过\r\n\r\n一段。\r\n" });
  const file = path.join(root, "长文.md");
  await click("长文.md");
  const fileId = await idOf("长文.md");
  let doc = await shownFrame(t, waitFor, fileId);
  t.check(Boolean(doc), "the document view shows");
  if (!doc) return;
  // First opening a document can schedule FileRegistry's 5 s evidence flush.
  // Wait for the initial origin entry if one is due. The comparison below still
  // checks every saved file, including origin.json, across the view switch.
  await waitFor(t, async () => (await stateOf(t, fileId)).includes("origin.json "), 6500);
  doc = await shownFrame(t, waitFor, fileId);
  if (!doc) return void t.check(false, "the document view still shows");
  // The document scrolled to 段落 30: the source view opens with its line at the top.
  await doc.evaluate(() => [...document.querySelectorAll("[data-block-id]")].find((node) => node.textContent.includes("段落 30："))?.scrollIntoView({ block: "start" }));
  await t.sleep(300);
  const before = await settledOf(t, file, fileId);
  t.check(await toggle(t, "source", false), "更多 › 切换为源码视图");
  const source = await shownFrame(t, waitFor, fileId, "source");
  t.check(Boolean(source), "the source view shows");
  if (!source) return;
  t.check((await t.page.evaluate(() => location.hash)).endsWith("?view=source"), "the address says the view", await t.page.evaluate(() => location.hash));
  t.check(await t.page.evaluate(() => document.querySelector('.topbar button[data-face="source"]')?.getAttribute("aria-pressed") === "true"), "源码 × in the top bar");
  // A Markdown's source edits (B3) once the document view it came from closed (its gate: edit), no 只读 beside it then.
  t.check(await waitFor(t, () => source.evaluate(() => document.documentElement.dataset.editGate === "edit").catch(() => false), 8000), "its gate: edit");
  t.check(await waitFor(t, async () => !(await t.page.evaluate(() => Boolean(document.querySelector(".topbar .tb-readonly")))), 5000), "no 只读 beside it");
  t.check(await t.page.evaluate(() => !document.querySelector(".topbar .crumb[data-current]")?.textContent.includes(".md")), "the document's title kept in the top bar");
  const shown = await editorText(source);
  t.check(shown === MARKDOWN.slice(1).replace(/\r\n/g, "\n"), "its text the file's (the mark and CRLF the page's own way of showing them)", JSON.stringify(shown?.slice(0, 80)));
  const editable = await source.evaluate(() => document.querySelector(".cm-content").getAttribute("aria-readonly"));
  t.check(editable !== "true", "it edits (B3)", String(editable));
  const at30 = lineOfWords(MARKDOWN, "段落 30：");
  t.check(await waitFor(t, async () => Math.abs((await source.evaluate(() => window.__galleryViewNow().line)) - at30) <= 2, 4000), "the document's top block's line at its top", JSON.stringify({ at30, now: await source.evaluate(() => window.__galleryViewNow()) }));
  // Nothing written: the file, what Gallery keeps of it.
  t.check((await stamp(file)) === before.file, "the file's bytes and time unchanged");
  t.check((await stateOf(t, fileId)) === before.state, "nothing kept of it changed (versions, ids, receipts)", JSON.stringify({ before: before.state, after: await stateOf(t, fileId) }));
  // The raw bytes (复制内容's and 保存一份副本…'s route): the file's own, its mark and CRLF.
  const raw = await t.page.evaluate(async (fileId) => {
    const src = document.querySelector("iframe.report-frame:not([data-pending])").src;
    const answer = await fetch(src.replace(/generated\/.*$/, `__gallery/folder/source-raw?slug=${fileId}`));
    return { status: answer.status, url: answer.url, bytes: [...new Uint8Array(await answer.arrayBuffer())] };
  }, fileId);
  t.check(raw.status === 200 && Buffer.from(raw.bytes).equals(await fs.readFile(file)), "the raw route: the file's very bytes", `${raw.status} ${raw.url} ${source.url()} ${Buffer.from(raw.bytes).toString().slice(0, 120)}`);
  await t.page.browserContext().overridePermissions(new URL(t.home()).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
  await openMore(t);
  t.check(await menuItem(t, "复制内容"), "更多 › 复制内容");
  t.check(await waitFor(t, async () => [MARKDOWN, MARKDOWN.slice(1)].includes(await t.page.evaluate(() => navigator.clipboard.readText().catch(() => ""))), 5000), "the clipboard: the file's text as it is (its CRLF; the byte order mark the system clipboard's own to keep)", JSON.stringify((await t.page.evaluate(() => navigator.clipboard.readText().catch(() => ""))).slice(0, 40)));
  await shot(t, "markdown-source-light");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await t.sleep(400);
  await shot(t, "markdown-source-dark");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  // Someone else writes: shown.
  await fs.writeFile(file, MARKDOWN.replace("段落 2：", "段落 2（外面改的）："));
  t.check(await waitFor(t, async () => (await editorText(source))?.includes("段落 2（外面改的）："), 8000), "someone else's write shown");
  // A reload: the source view again; the back button: the document view.
  await t.page.reload();
  t.check(Boolean(await shownFrame(t, waitFor, fileId, "source")), "reloaded: the source view again");
  await t.page.goBack();
  const back = await shownFrame(t, waitFor, fileId);
  t.check(Boolean(back), "back: the document view");
  await t.page.goForward();
  const again = await shownFrame(t, waitFor, fileId, "source");
  t.check(Boolean(again), "forward: the source view");
  if (!again) return;
  // The source at 段落 50 back to the document: that block at the top (within a block).
  const at50 = lineOfWords(await fs.readFile(file, "utf8"), "段落 50：");
  const place = await sourceAtLine(again, at50);
  t.check(place.line === at50 && typeof place.block === "string", "the source's top line and its block", JSON.stringify(place));
  t.check(await toggle(t, "source", true), "源码 pressed again");
  const returned = await shownFrame(t, waitFor, fileId);
  t.check(Boolean(returned), "the document view again");
  if (returned) {
    t.check(await waitFor(t, async () => /段落 (49|50|51)：/.test((await topBlock(returned))?.text ?? ""), 5000), "its top block the source's (within one)", JSON.stringify(await topBlock(returned)));
    // Words typed just before the switch: in the file, then in the source view.
    // The kit can paint the right paragraph before the editor has made it editable.
    t.check(await waitFor(t, () => caretAtEnd(returned, "段落 50：")), "paragraph 50 can take the keys");
    await t.page.keyboard.type("刚打的字");
    t.check(await toggle(t, "source", false), "switched immediately after typing");
    const after = await shownFrame(t, waitFor, fileId, "source");
    const line = paragraphs(50).at(-1);
    const expected = MARKDOWN.replace("段落 2：", "段落 2（外面改的）：").replace(line, line + "刚打的字");
    t.check(Boolean(after) && (await waitFor(t, async () => (await editorText(after))?.includes(line + "刚打的字"), 10000)), "the words typed before the switch shown in the right paragraph");
    t.check((await fs.readFile(file, "utf8")) === expected, "only paragraph 50 edited, earlier outside edit and original line breaks intact");
    // An Agent's write as the reader switches: shown in the source view, nothing of Gallery's written over it.
    t.check(await toggle(t, "source", true), "源码 pressed: the document view");
    if (await shownFrame(t, waitFor, fileId)) {
      await t.sleep(800);
      const agent = `${await fs.readFile(file, "utf8")}\r\nAgent 写的一段。\r\n`;
      await fs.writeFile(file, agent);
      t.check(await toggle(t, "source", false), "源码 pressed as the Agent writes");
      const during = await shownFrame(t, waitFor, fileId, "source");
      t.check(Boolean(during) && (await waitFor(t, async () => (await editorText(during))?.includes("Agent 写的一段。"), 10000)), "the Agent's write shown in the source view");
      await t.sleep(1500);
      t.check((await fs.readFile(file, "utf8")) === agent, "the file the Agent's bytes, nothing written over them");
    } else t.check(false, "the document view again, before the Agent's write");
  }
  // One never opened: its source by its address, nothing of it kept.
  const otherId = await idOf("没开过.md");
  const otherFile = path.join(root, "没开过.md");
  const otherBefore = await stamp(otherFile);
  if (otherId) {
    await t.page.evaluate(({ folder, id }) => { location.hash = `#~${folder}/${id}?view=source`; }, { folder: folder.id, id: otherId });
    const other = await shownFrame(t, waitFor, otherId, "source");
    t.check(Boolean(other) && (await editorText(other)) === "# 没开过\n\n一段。\n", "a document never opened: its source by its address", JSON.stringify({ id: otherId, text: other ? await editorText(other) : null, hash: await t.page.evaluate(() => location.hash) }));
    t.check((await stamp(otherFile)) === otherBefore && (await stateOf(t, otherId)) === "", "nothing written of it, nothing kept", await stateOf(t, otherId));
  } else t.check(false, "its row's id");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

// The frame's commits failing as if the server could not be reached (true), or going through again (save-receipt.mjs's).
const offlineIn = (frame, on) => frame.evaluate((on) => {
  window.__realFetch ??= window.fetch;
  window.fetch = on ? (url, init) => (String(url).includes("/__gallery/edit/commit") ? Promise.reject(new TypeError("Failed to fetch")) : window.__realFetch(url, init)) : window.__realFetch;
}, on);
// The frame's localStorage refusing every write (full: save-receipt.mjs's).
const storageFullIn = (frame) => frame.evaluate(() => {
  Storage.prototype.setItem = function setItem() { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); };
});
// The workbench's toasts as they show (one at a time, each taking the last's place): their words, in order, from now on.
const recordToasts = (t) => t.page.evaluate(() => {
  window.__toastsSeen = [];
  let last = "";
  setInterval(() => {
    const now = document.querySelector(".toast.show")?.textContent ?? "";
    if (now && now !== last) window.__toastsSeen.push(now);
    last = now;
  }, 50);
});
const toastsSeen = (t) => t.page.evaluate(() => window.__toastsSeen ?? []);
// The source page's line over the text saying the document view's words are not in the file, or null.
const unwrittenSaid = (frame) => frame.evaluate(() => document.querySelector("[data-tv-unwritten]")?.textContent ?? null).catch(() => null);
// The caret at the end of the document page's block holding `words`.
const caretAtEnd = (frame, words) => frame.evaluate((words) => {
  const node = [...document.querySelectorAll("[data-block-id]")].find((each) => each.textContent.includes(words));
  const host = node?.closest('[contenteditable="true"]');
  if (!host) return false;
  host.focus();
  const range = document.createRange();
  range.selectNodeContents(node);
  range.collapse(false);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  return document.hasFocus() && document.activeElement === host && node.contains(getSelection().anchorNode);
}, words);

// sourceViewUnwritten: words typed in the document view that are not in the file as the reader goes to the source view (the server
// away: the receipt `stored`, the words in the editor's crash buffer): the source page says so on a line over its text for as long
// as they are left (whichever way it was reached: the top bar's switch, a reload of its address), never promising to refresh by
// itself; 复制内容 says what it copied is the file as it is; the document view again writes them, and the line is gone; the
// document page answering late (busy past the workbench's 1.5 s), the line all the same; the browser's storage refusing them too,
// the switch says they were kept nowhere.
export async function sourceViewUnwritten(t, { openHome, waitFor, workbenchPost }) {
  const text = `# 长文\n\n${Array.from({ length: 12 }, (_, index) => `段落 ${index + 1}：一些字。`).join("\n\n")}\n`;
  const { root, click, idOf } = await sourceFolder(t, { openHome, workbenchPost }, "unwritten", { "长文.md": text });
  const file = path.join(root, "长文.md");
  const inFile = async (words) => (await fs.readFile(file, "utf8")).includes(words);
  await click("长文.md");
  const fileId = await idOf("长文.md");
  let doc = await shownFrame(t, waitFor, fileId);
  t.check(Boolean(doc), "the document view shows");
  if (!doc) return;
  await t.sleep(1500);
  doc = await shownFrame(t, waitFor, fileId);
  if (!doc) return void t.check(false, "the document view still shows");
  await recordToasts(t);
  // The server away for the document page: what the reader types stays in its crash buffer.
  await offlineIn(doc, true);
  t.check(await caretAtEnd(doc, "段落 5："), "the caret at the end of 段落 5");
  await t.page.keyboard.type("读者刚打的字");
  await t.sleep(400);
  t.check(await toggle(t, "source", false), "the top bar's 源码 pressed");
  const source = await shownFrame(t, waitFor, fileId, "source");
  t.check(Boolean(source), "the source view shows");
  if (!source) return;
  t.check(!(await editorText(source)).includes("读者刚打的字") && !(await inFile("读者刚打的字")), "the words neither in the source nor in the file");
  t.check(await waitFor(t, async () => /回到文档视图/.test((await unwrittenSaid(source)) ?? ""), 8000), "a line over the source says the document view's words are not in the file, and how they get there", String(await unwrittenSaid(source)));
  t.check(!(await toastsSeen(t)).some((words) => /自己刷新/.test(words)), "no toast promising the source refreshes by itself", JSON.stringify(await toastsSeen(t)));
  await shots(t, "markdown-unwritten");
  await t.sleep(10000);
  t.check(/回到文档视图/.test((await unwrittenSaid(source)) ?? ""), "the line still there 10 s on (the words still not in the file)", String(await unwrittenSaid(source)));
  // 复制内容: the file as it is, said so.
  await t.page.browserContext().overridePermissions(new URL(t.home()).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
  await openMore(t);
  t.check(await menuItem(t, "复制内容"), "更多 › 复制内容");
  t.check(await waitFor(t, async () => (await toastsSeen(t)).some((words) => /复制/.test(words) && /不在里面/.test(words)), 5000), "复制内容's toast: the file as it is now, the document view's words not in it", JSON.stringify(await toastsSeen(t)));
  // A reload of its address (not through the top bar's switch): said again.
  await t.page.reload();
  const reloaded = await shownFrame(t, waitFor, fileId, "source");
  t.check(Boolean(reloaded) && (await waitFor(t, async () => /回到文档视图/.test((await unwrittenSaid(reloaded)) ?? ""), 8000)), "reloaded: the line again", reloaded ? String(await unwrittenSaid(reloaded)) : "no source view");
  await recordToasts(t); // (the workbench loaded again: its recorder too)
  // The document view again: the words written from the crash buffer; the source then with them and no line.
  t.check(await toggle(t, "source", true), "源码 pressed: the document view");
  const back = await shownFrame(t, waitFor, fileId);
  t.check(Boolean(back) && (await waitFor(t, () => inFile("读者刚打的字"), 15000)), "the document view wrote them into the file");
  if (!back) return;
  await t.sleep(800);
  t.check(await toggle(t, "source", false), "源码 pressed again");
  const after = await shownFrame(t, waitFor, fileId, "source");
  t.check(Boolean(after) && (await waitFor(t, async () => (await editorText(after))?.includes("读者刚打的字"), 8000)), "the source with the words");
  if (after) {
    await t.sleep(2500);
    t.check((await unwrittenSaid(after)) === null, "no line once they are in the file", String(await unwrittenSaid(after)));
  }
  // The document page busy as it is asked (a long page): its answer past the workbench's 1.5 s (a receipt `unstored`, `timeout`),
  // its buffer kept as it goes all the same: the source page says so.
  t.check(await toggle(t, "source", true), "源码 pressed: the document view");
  const busy = await shownFrame(t, waitFor, fileId);
  if (!busy) return void t.check(false, "the document view, to be busy");
  await t.sleep(800);
  await offlineIn(busy, true);
  t.check(await caretAtEnd(busy, "段落 6："), "the caret at the end of 段落 6");
  await t.page.keyboard.type("忙的时候打的字");
  await t.sleep(400);
  await busy.evaluate(() => setTimeout(() => { const end = Date.now() + 2500; while (Date.now() < end); }, 30));
  await t.sleep(10);
  t.check(await toggle(t, "source", false), "源码 pressed as the document page is busy");
  const late = await shownFrame(t, waitFor, fileId, "source");
  t.check(Boolean(late) && (await waitFor(t, async () => /回到文档视图/.test((await unwrittenSaid(late)) ?? ""), 10000)), "its answer late: the line all the same", late ? String(await unwrittenSaid(late)) : "no source view");
  t.check(await toggle(t, "source", true), "源码 pressed: back, the words written");
  t.check(Boolean(await shownFrame(t, waitFor, fileId)) && (await waitFor(t, () => inFile("忙的时候打的字"), 15000)), "the busy page's words in the file once the document view opened");
  // The browser refusing to keep them too (its storage full) and the server away: the switch says they were kept nowhere.
  const last = await shownFrame(t, waitFor, fileId);
  if (!last) return void t.check(false, "the document view once more");
  await t.sleep(800);
  await offlineIn(last, true);
  await storageFullIn(last);
  t.check(await caretAtEnd(last, "段落 7："), "the caret at the end of 段落 7");
  await t.page.keyboard.type("存不下的字");
  await t.sleep(400);
  t.check(await toggle(t, "source", false), "源码 pressed with the storage full");
  t.check(await waitFor(t, async () => (await toastsSeen(t)).some((words) => /没能留下/.test(words)), 6000), "the switch says the words were kept nowhere", JSON.stringify(await toastsSeen(t)));
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

const WEB = `<!doctype html>\n<html><head><meta charset="utf-8"><title>普通网页</title></head>\n<body>\n<h1>普通网页</h1>\n<p>正文。</p>\n<script>document.title = "ran"; document.documentElement.dataset.ran = "1";</script>\n</body></html>\n`;

export async function sourceViewWeb(t, { openHome, waitFor, workbenchPost }) {
  const { root, click, idOf } = await sourceFolder(t, { openHome, workbenchPost }, "web", { "页面.html": WEB });
  await click("页面.html");
  const id = await idOf("页面.html");
  t.check(await waitFor(t, async () => (await t.page.evaluate(() => document.querySelector("iframe.report-frame:not([data-pending])")?.src ?? "")).includes(`/generated/${id}.html`), 10000), "the plain page shows");
  await t.sleep(800);
  const before = await stamp(path.join(root, "页面.html"));
  await openMore(t);
  t.check(await menuItem(t, "切换为源码视图"), "更多 › 切换为源码视图");
  const source = await shownFrame(t, waitFor, id, "source");
  t.check(Boolean(source), "its source shows");
  if (!source) return;
  t.check((await editorText(source)) === WEB, "its text the file's, the script as words");
  const ran = await source.evaluate(() => ({ title: document.title, ran: document.documentElement.dataset.ran ?? null, scripts: [...document.scripts].filter((script) => ["", "module", "text/javascript"].includes(script.type) && script.textContent.includes("dataset.ran")).length }));
  t.check(ran.title !== "ran" && ran.ran === null && ran.scripts === 0, "the script not run there, nor put in as one", JSON.stringify(ran));
  t.check((await stamp(path.join(root, "页面.html"))) === before, "the file unchanged");
  await shots(t, "web-source");
  t.check(await toggle(t, "source", true), "源码 in the top bar, pressed: back");
  t.check(Boolean(await waitFor(t, async () => !(await t.page.evaluate(() => document.querySelector("iframe.report-frame:not([data-pending])")?.src ?? "")).includes("?view="), 10000)), "the page again");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

const GALLERY = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>实验分析</title>
</head>
<body>
<main class="doc-page" data-doc-id="draft">
  <header class="doc-header"><h1 class="doc-title">实验分析</h1></header>
${paragraphs(40).map((words, index) => `  <p data-block-id="p${index + 1}">${words}</p>`).join("\n")}
</main>
</body>
</html>
`;

export async function sourceViewGallery(t, { openHome, waitFor, workbenchPost }) {
  const { root, click, idOf } = await sourceFolder(t, { openHome, workbenchPost }, "gallery", { "实验.html": GALLERY });
  const file = path.join(root, "实验.html");
  await click("实验.html");
  const id = await idOf("实验.html");
  let doc = await shownFrame(t, waitFor, id);
  t.check(Boolean(doc), "the Gallery document shows");
  if (!doc) return;
  await t.sleep(1500);
  doc = await shownFrame(t, waitFor, id);
  if (!doc) return void t.check(false, "the document view still shows");
  await doc.evaluate(() => document.querySelector('[data-block-id="p20"]')?.scrollIntoView({ block: "start" }));
  await t.sleep(300);
  const before = await settledOf(t, file, id);
  await openMore(t);
  t.check(await menuItem(t, "切换为源码视图"), "更多 › 切换为源码视图");
  const source = await shownFrame(t, waitFor, id, "source");
  t.check(Boolean(source), "its source shows");
  if (!source) return;
  const at20 = lineOfWords(GALLERY, 'data-block-id="p20"');
  t.check(await waitFor(t, async () => Math.abs((await source.evaluate(() => window.__galleryViewNow().line)) - at20) <= 1, 4000), "p20's line at the top (within a block: the document's top one the one its window's top crosses)", JSON.stringify(await source.evaluate(() => window.__galleryViewNow())));
  const now = { file: await stamp(file), state: await stateOf(t, id) };
  t.check(now.file === before.file && now.state === before.state, "nothing written", changed(before, now));
  await shots(t, "gallery-source");
  const at30 = lineOfWords(GALLERY, 'data-block-id="p30"');
  t.check((await sourceAtLine(source, at30)).block === "p30", "line of p30: its block");
  t.check(await toggle(t, "source", true), "源码 pressed: back");
  const back = await shownFrame(t, waitFor, id);
  t.check(Boolean(back) && (await waitFor(t, async () => ["p29", "p30", "p31"].includes((await topBlock(back))?.id), 5000)), "p30 at the document's top", JSON.stringify(back ? await topBlock(back) : null));
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

export async function sourceViewData(t, { openHome, waitFor, workbenchPost }) {
  const csv = `名字,数量\r\n乙,2\r\n甲,1\r\n丙,3\r\n`;
  const big = `id,words\n${Array.from({ length: 330_000 }, (_, index) => `${index},${"字".repeat(20)}`).join("\n")}\n`;
  const { root, click, idOf } = await sourceFolder(t, { openHome, workbenchPost }, "表格", { "清单.csv": csv, "大表.csv": big });
  await click("清单.csv");
  const id = await idOf("清单.csv");
  t.check(await waitFor(t, async () => t.page.evaluate(() => Boolean(document.querySelector('.topbar .tb-data [data-tool="filter"]')) && !document.querySelector(".topbar button[data-face]")), 10000), "the viewer's tools, no switch among them (更多 › 切换为源码视图)");
  // Sorted by 数量, descending (the viewer's own order, the file's untouched).
  const table = await shownFrame(t, waitFor, id);
  const firstCell = () => table.evaluate(() => document.querySelector('.dv-row[data-place="0"] .dv-cell[data-col="0"]')?.textContent ?? null);
  if (table) {
    await table.evaluate(() => document.querySelector('.dv-th[data-col="1"]')?.click());
    await waitFor(t, () => table.evaluate(() => document.querySelectorAll(".ge-pop-row").length > 0), 4000);
    await choose(table, "降序");
    t.check(await waitFor(t, async () => (await firstCell()) === "丙", 8000), "the table sorted: 丙 first", String(await firstCell()));
    await table.evaluate(() => document.activeElement?.blur?.());
  } else t.check(false, "the viewer shows");
  const before = await stamp(path.join(root, "清单.csv"));
  t.check(await toggle(t, "raw", false), "原文 pressed");
  const raw = await shownFrame(t, waitFor, id, "raw");
  t.check(Boolean(raw) && (await editorText(raw)) === csv.replace(/\r\n/g, "\n"), "its lines in the file's order, not the table's");
  t.check((await t.page.evaluate(() => location.hash)).endsWith("?view=raw"), "the address says it");
  t.check((await stamp(path.join(root, "清单.csv"))) === before, "the file unchanged");
  await shot(t, "csv-raw-light");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await t.sleep(400);
  await shot(t, "csv-raw-dark");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  t.check(await toggle(t, "raw", true), "原文 pressed again: the table");
  t.check(Boolean(await shownFrame(t, waitFor, id)), "the viewer again");
  // Past 20 MB: the stream's window of lines.
  await click("大表.csv");
  const bigId = await idOf("大表.csv");
  t.check(await waitFor(t, async () => t.page.evaluate(() => Boolean(document.querySelector('.topbar .tb-data [data-tool="filter"]'))), 15000), "the large one's viewer too");
  await t.sleep(500);
  t.check(await toggle(t, "raw", false), "原文 pressed");
  const stream = await shownFrame(t, waitFor, bigId, "raw", 30000);
  t.check(Boolean(stream) && (await stream.evaluate(() => Boolean(document.querySelector(".tvs-scroll")))), "past 20 MB: the stream's page");
  if (stream) t.check(await waitFor(t, async () => stream.evaluate(() => document.body.textContent.includes("0,字字")), 10000), "its first lines shown");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

// The helpers of the handover scenarios (B2: ./handoff.mjs).
export { caretAtEnd, jsonView, jsonViews, offlineIn, recordToasts, settledOf, stamp, stateOf, storageFullIn, toastsSeen, toggle, unwrittenSaid };
