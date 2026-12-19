import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { shownFrame, sourceFolder, toggle as switchFace } from "./source-view.mjs";

// 复制引用给 Agent on the text page (docs/folders.md "Copying a reference"; the text: src/shared/line-reference.mjs, tests/unit/line-reference.mjs):
// textCopyRef: a code file's lines 40-42 selected, Ctrl+Alt+C: the clipboard the reference byte for byte, its version the file's bytes'
//   (as gallery read says it), the toast saying it; a right press in the text and on the line numbers: Gallery's menu card, not the
//   browser's (剪切 复制 粘贴 全选, 复制引用给 Agent, 写一句意见再复制…); Shift with it, and the find bar's field: the browser's own; the
//   menu key and Shift+F10 at the caret; the menu's 复制引用给 Agent as the key; Ctrl+C the words alone; a word typed and copied at once: the editor's
//   draft, no version, then saved: the version of the bytes written; 粘贴 from the menu: the clipboard's words in, saved.
// textCopyRefCard: 写一句意见再复制…'s card: Enter while an input method composes neither copies nor closes it, then copies with the
//   note at the end; Shift+Enter a new line in the note; Esc closes it, nothing copied; the editor's focus and selection back after each.
// textCopyRefLong: 600 lines asked first (只复制位置: the place alone; 仍然复制: every line, nothing cut); a text shown read only with a
//   line cut at 10,000 characters asked first, 复制看得到的部分 saying so under the fence.
// textCopyRefViews: the fence's word of each view of the text page: a Markdown's source view (markdown), a JSON's text (json), a YAML
//   (yaml), a LaTeX source (latex), a Gallery document's source (html), a CSV's raw lines (csv); and the path of each (src/server/ref-path.mjs): its path in
//   the folder, then, a second folder holding a file at the same path: the whole path (from either side), a file opened by itself
//   (in no folder): its whole path.
// GALLERY_COPY_REF_SHOTS=<folder> takes the pictures of the menu (and a read-only page's), and the two cards (light and dark:
// <name>-light.png, <name>-dark.png).

const SHOTS = process.env.GALLERY_COPY_REF_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(450);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
};
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 8);
const FENCE = "```";

const CODE = `${Array.from({ length: 60 }, (_, at) => {
  if (at === 39) return "if (items.length === 0) {";
  if (at === 40) return "  return null;";
  if (at === 41) return "}";
  return `export const row${at + 1} = ${at + 1};`;
}).join("\n")}\n`;

// The address `gallery open` gives the user (the workbench's hash), and the page's id (the Agent's address).
const userHash = (printed) => /http:\/\/127\.0\.0\.1:\d+\/(#~fp-[a-z2-7]{26}\/\S+)/.exec(printed)?.[1] ?? null;
// A file opened as `gallery open` opens it, its page shown (`face`: ?view=, null the document's own): the frame, or null.
async function openFile(t, waitFor, file, face = null) {
  const opened = JSON.parse(t.gallery("open", file, "--json", "--no-browser"));
  const id = /\/generated\/([a-z0-9]+)\.html/.exec(opened.agentAddress)?.[1] ?? null;
  const hash = userHash(t.gallery("open", file, "--no-browser"));
  if (!id || !hash) return { id, frame: null };
  await t.page.evaluate((hash) => { location.hash = hash; }, hash.slice(hash.indexOf("#")));
  return { id, frame: await shownFrame(t, waitFor, id, face, 20000) };
}
const grant = (t) => t.page.browserContext().overridePermissions(new URL(t.home()).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
// The clipboard's text (the system's: Windows hands its line breaks back as CRLF; what was written had LF).
const clip = (frame) => frame.evaluate(() => navigator.clipboard.readText().then((text) => text.replace(/\r\n/g, "\n"), (error) => `!${error.message}`));
const setClip = (frame, text) => frame.evaluate((text) => navigator.clipboard.writeText(text).then(() => true, () => false), text);
// Lines `from` to `to` (from 1) selected in the frame's editor: from the first's start to the last's end (backward: the other way).
const selectLines = (frame, from, to, { backward = false } = {}) => frame.evaluate(({ from, to, backward }) => {
  const view = document.querySelector(".cm-content").cmTile.root.view;
  const start = view.state.doc.line(from).from;
  const end = view.state.doc.line(to).to;
  view.dispatch({ selection: backward ? { anchor: end, head: start } : { anchor: start, head: end }, scrollIntoView: true });
}, { from, to, backward });
const caretAt = (frame, line, where = "end") => frame.evaluate(({ line, where }) => {
  const view = document.querySelector(".cm-content").cmTile.root.view;
  const at = view.state.doc.line(line);
  view.dispatch({ selection: { anchor: where === "end" ? at.to : at.from }, scrollIntoView: true });
}, { line, where });
// The editor's selection (lines from 1) and whether it has the focus.
const selectionOf = (frame) => frame.evaluate(() => {
  const view = document.querySelector(".cm-content").cmTile.root.view;
  const { doc, selection } = view.state;
  return { from: doc.lineAt(selection.main.from).number, to: doc.lineAt(selection.main.to).number, empty: selection.main.empty, focused: view.hasFocus };
});
const copyKey = async (t) => {
  await t.page.keyboard.down("Control");
  await t.page.keyboard.down("Alt");
  await t.page.keyboard.press("c");
  await t.page.keyboard.up("Alt");
  await t.page.keyboard.up("Control");
  await t.sleep(300);
};
// Where the frame stands in the workbench's page (a point of the frame's plus it is the page's).
const frameBox = (t) => t.page.evaluate(() => {
  const box = document.querySelector("iframe.report-frame:not([data-pending])").getBoundingClientRect();
  return { x: box.left, y: box.top };
});
// The page's point of line `line`'s words (`gutter`: its number).
async function pointAt(t, frame, line, { gutter = false } = {}) {
  const box = await frameBox(t);
  const inner = await frame.evaluate(async ({ line, gutter }) => {
    const view = document.querySelector(".cm-content").cmTile.root.view;
    const at = view.state.doc.line(line);
    // In view first (a selection dispatched just before scrolls on CodeMirror's next measure).
    if (!view.coordsAtPos(at.from) || view.coordsAtPos(at.from).top < 0 || view.coordsAtPos(at.from).bottom > innerHeight) view.dispatch({ effects: view.constructor.scrollIntoView(at.from, { y: "center" }) });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const coords = view.coordsAtPos(Math.min(at.from + 2, at.to)) ?? view.coordsAtPos(at.from);
    const y = (coords.top + coords.bottom) / 2;
    if (gutter) {
      const numbers = document.querySelector(".cm-gutters").getBoundingClientRect();
      return { x: numbers.left + numbers.width / 2, y };
    }
    return { x: coords.left + 1, y };
  }, { line, gutter });
  return { x: box.x + inner.x, y: box.y + inner.y };
}
const rightPress = async (t, point, { shift = false } = {}) => {
  if (shift) await t.page.keyboard.down("Shift");
  await t.page.mouse.click(point.x, point.y, { button: "right" });
  if (shift) await t.page.keyboard.up("Shift");
  await t.sleep(300);
};
// What the frame's context menu events were (whether something took them: defaultPrevented), from now.
const watchMenus = (frame) => frame.evaluate(() => {
  window.__menus = [];
  if (window.__menusWatched) return;
  window.__menusWatched = true;
  addEventListener("contextmenu", (event) => window.__menus.push({ prevented: event.defaultPrevented, shift: event.shiftKey, target: event.target.closest?.(".cm-panels") ? "panel" : event.target.closest?.(".cm-gutters") ? "gutter" : "text" }));
});
const menusSeen = (frame) => frame.evaluate(() => window.__menus ?? []);
const menuLabels = (frame) => frame.evaluate(() => [...document.querySelectorAll(".ge-pop .ge-pop-row .ge-pop-label")].map((node) => node.textContent));
const menuRow = (frame, words) => frame.evaluate((words) => {
  const row = [...document.querySelectorAll(".ge-pop .ge-pop-row")].find((node) => node.querySelector(".ge-pop-label")?.textContent === words);
  const note = row?.nextElementSibling?.classList.contains("ge-pop-note") ? row.nextElementSibling.textContent : "";
  return row ? { disabled: Boolean(row.disabled), note } : null;
}, words);
// A row of the menu pressed with the mouse (a press of the reader's: what the browser lets copy and cut).
async function pressRow(t, frame, words) {
  const box = await frameBox(t);
  const inner = await frame.evaluate((words) => {
    const row = [...document.querySelectorAll(".ge-pop .ge-pop-row")].find((node) => node.querySelector(".ge-pop-label")?.textContent === words);
    if (!row) return null;
    const rect = row.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, words);
  if (!inner) return false;
  await t.page.mouse.click(box.x + inner.x, box.y + inner.y);
  await t.sleep(300);
  return true;
}
const cardOf = (frame) => frame.evaluate(() => {
  const card = document.querySelector(".lr-card");
  if (!card) return null;
  return { kind: card.dataset.lrCard, where: card.querySelector(".lr-where")?.textContent ?? "", said: [...card.querySelectorAll(".lr-said")].map((node) => node.textContent), buttons: [...card.querySelectorAll("button")].map((node) => node.textContent), field: card.querySelector(".lr-field")?.value ?? null, focusedField: document.activeElement === card.querySelector(".lr-field") };
});
const pressCard = (t, frame, act) => frame.evaluate((act) => document.querySelector(`.lr-card button[data-lr-act="${act}"]`)?.click(), act);
// What the workbench's toasts said since watchToasts (each one, as it shows; a toast replaced by the next one is kept).
const watchToasts = (t) => t.page.evaluate(() => {
  window.__toastsSaid = [];
  if (window.__toastsWatched) return;
  window.__toastsWatched = true;
  new MutationObserver(() => {
    for (const node of document.querySelectorAll(".toast")) {
      const text = node.textContent;
      if (text && window.__toastsSaid.at(-1) !== text) window.__toastsSaid.push(text);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true });
});
const toasts = (t) => t.page.evaluate(() => (window.__toastsSaid ?? []).join(" | "));
// The session's `ready` messages heard in the workbench's window, by the window that sent them: before the workbench loads.
const hearReadies = (t) => t.page.evaluateOnNewDocument(() => {
  if (window !== window.top) return;
  window.__readies = [];
  addEventListener("message", (event) => {
    if (event.data?.protocol === "gallery/session" && event.data.type === "ready") window.__readies.push({ slug: event.data.slug, source: event.source });
  });
});
// Page command `name` asked of the page in `frame` as the workbench asks it (from its window, the page named as its ready named it): its reply.
async function askPage(frame, name) {
  const element = await frame.frameElement();
  return element.evaluate((iframe, name) => new Promise((resolve) => {
    const target = iframe.contentWindow;
    const slug = window.__readies?.findLast((entry) => entry.source === target)?.slug;
    if (!slug) return resolve({ ok: false, reason: "no ready" });
    const id = `ref-${Math.random().toString(36).slice(2)}`;
    const heard = (event) => {
      if (event.source !== target || event.data?.type !== "reply" || event.data.id !== id) return;
      clearTimeout(timer);
      removeEventListener("message", heard);
      resolve(event.data);
    };
    const timer = setTimeout(() => {
      removeEventListener("message", heard);
      resolve({ ok: false, reason: "no reply" });
    }, 10000);
    addEventListener("message", heard);
    target.postMessage({ protocol: "gallery/session", v: 2, type: "command", id, name, slug }, location.origin);
  }), name);
}
const errorsSeen = (t) => t.takeErrors().filter((each) => !/clipboard/i.test(each));

export async function textCopyRef(t, { openHome, waitFor, workbenchPost }) {
  await hearReadies(t);
  const { root } = await sourceFolder(t, { openHome, workbenchPost }, "引用", { "说明.md": "# 说明\n\n代码在 src 里。\n", "src/app.ts": CODE });
  const file = path.join(root, "src", "app.ts");
  await grant(t);
  await watchToasts(t);
  const { frame } = await openFile(t, waitFor, file);
  t.check(Boolean(frame), "the code file's text page shows");
  if (!frame) return;
  await t.sleep(500);
  const version = sha(await fs.readFile(file));
  const read = t.gallery("read", file);
  t.check(new RegExp(`版本 ${version}\\b`).test(read), "gallery read's 版本: the first 8 of the bytes' sha-256", read.slice(0, 300));
  const expected = `src/app.ts:40-42 · 版本 ${version}\n${FENCE}ts\nif (items.length === 0) {\n  return null;\n}\n${FENCE}`;

  // Ctrl+Alt+C.
  await frame.focus(".cm-content");
  await selectLines(frame, 40, 42);
  await setClip(frame, "(空)");
  await copyKey(t);
  t.check(await waitFor(t, async () => (await clip(frame)) === expected, 4000), "Ctrl+Alt+C: the reference byte for byte", JSON.stringify(await clip(frame)));
  t.check(await waitFor(t, async () => (await toasts(t)).includes("已复制引用：src/app.ts 第 40–42 行"), 3000), "the toast says it", await toasts(t));
  // Backward, and to the next line's start: the same lines.
  await selectLines(frame, 40, 42, { backward: true });
  await setClip(frame, "(空)");
  await copyKey(t);
  t.check(await waitFor(t, async () => (await clip(frame)) === expected, 4000), "a backward selection: the same", JSON.stringify(await clip(frame)));
  await frame.evaluate(() => {
    const view = document.querySelector(".cm-content").cmTile.root.view;
    view.dispatch({ selection: { anchor: view.state.doc.line(40).from, head: view.state.doc.line(43).from } });
  });
  await setClip(frame, "(空)");
  await copyKey(t);
  t.check(await waitFor(t, async () => (await clip(frame)) === expected, 4000), "to line 43's start: ends on 42, no line ending in it", JSON.stringify(await clip(frame)));
  t.check(await frame.evaluate(() => document.activeElement?.classList.contains("cm-content")), "the editor keeps its focus");
  // The page command copy-ref (the top bar's 更多 asks it): the same text, for the workbench to write; nothing on the clipboard.
  await selectLines(frame, 40, 42);
  await setClip(frame, "(空)");
  const answered = await askPage(frame, "copy-ref");
  t.check(answered.ok === true && answered.text === expected && answered.said === "已复制引用：src/app.ts 第 40–42 行" && (await clip(frame)) === "(空)", "the page command copy-ref: the text and what to say, the clipboard the workbench's to write", JSON.stringify(answered));

  // The menu: a right press in the text (for its picture, once the toast before it is gone).
  if (SHOTS) await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".toast.show")), 10000);
  await selectLines(frame, 40, 42);
  await watchMenus(frame);
  await rightPress(t, await pointAt(t, frame, 41));
  const labels = await menuLabels(frame);
  t.check(JSON.stringify(labels) === JSON.stringify(["剪切", "复制", "粘贴", "全选", "复制引用给 Agent", "写一句意见再复制…"]), "a right press: Gallery's menu card, its rows", JSON.stringify(labels));
  const seen = await menusSeen(frame);
  t.check(seen.length === 1 && seen[0].prevented, "the browser's own menu not shown (the event taken)", JSON.stringify(seen));
  t.check((await selectionOf(frame)).from === 40 && (await selectionOf(frame)).to === 42, "a right press inside the selection keeps it", JSON.stringify(await selectionOf(frame)));
  await shot(t, "menu");
  await pressRow(t, frame, "复制引用给 Agent");
  t.check(await waitFor(t, async () => (await clip(frame)) === expected, 4000), "the menu's 复制引用给 Agent: what the key copies", JSON.stringify(await clip(frame)));
  t.check(!(await frame.evaluate(() => Boolean(document.querySelector(".ge-pop")))), "the menu closed");
  // On the line numbers.
  await watchMenus(frame);
  await rightPress(t, await pointAt(t, frame, 20, { gutter: true }));
  t.check((await menuLabels(frame)).includes("复制引用给 Agent") && (await menusSeen(frame))[0]?.target === "gutter", "on the line numbers: the same menu", JSON.stringify({ labels: await menuLabels(frame), seen: await menusSeen(frame) }));
  await t.press("Escape");
  t.check(!(await frame.evaluate(() => Boolean(document.querySelector(".ge-pop")))), "Esc closes it");
  // Shift with it: the browser's own.
  await watchMenus(frame);
  await rightPress(t, await pointAt(t, frame, 41), { shift: true });
  const shifted = await menusSeen(frame);
  t.check(shifted.length === 1 && shifted[0].shift && !shifted[0].prevented && !(await frame.evaluate(() => Boolean(document.querySelector(".ge-pop")))), "Shift and the right button: not taken", JSON.stringify(shifted));
  await t.press("Escape");
  // The menu key: at the caret.
  await frame.focus(".cm-content");
  await caretAt(frame, 30);
  await t.press("ContextMenu");
  await t.sleep(300);
  t.check((await menuLabels(frame)).includes("写一句意见再复制…"), "the menu key: the menu", JSON.stringify(await menuLabels(frame)));
  const empty = { cut: await menuRow(frame, "剪切"), copy: await menuRow(frame, "复制") };
  t.check(empty.cut?.disabled && empty.copy?.disabled, "nothing selected: 剪切 and 复制 grey", JSON.stringify(empty));
  await t.press("Escape");
  // Shift+F10: the same menu (Shift here is the keyboard's, not Shift with the right button).
  await frame.focus(".cm-content");
  await caretAt(frame, 30);
  await watchMenus(frame);
  await t.combo("Shift", "F10");
  await t.sleep(300);
  const f10 = { labels: await menuLabels(frame), seen: await menusSeen(frame) };
  t.check(f10.labels.includes("复制引用给 Agent") && f10.seen[0]?.prevented === true, "Shift+F10: the menu, the event taken", JSON.stringify(f10));
  await t.press("Escape");
  // The find bar's field: the browser's own menu.
  await frame.focus(".cm-content");
  await t.combo("Control", "f");
  const finding = await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.cm-search input[name="search"]'))), 4000);
  t.check(finding, "Ctrl+F: the find bar");
  if (finding) {
    await watchMenus(frame);
    const box = await frameBox(t);
    const field = await frame.evaluate(() => {
      const rect = document.querySelector('.cm-search input[name="search"]').getBoundingClientRect();
      return { x: rect.left + 20, y: rect.top + rect.height / 2 };
    });
    await rightPress(t, { x: box.x + field.x, y: box.y + field.y });
    const inField = await menusSeen(frame);
    t.check(inField.length === 1 && inField[0].target === "panel" && !inField[0].prevented && !(await frame.evaluate(() => Boolean(document.querySelector(".ge-pop")))), "a right press in the find bar's field: not taken", JSON.stringify(inField));
    await t.press("Escape");
    await t.press("Escape");
  }

  // Ctrl+C: the words alone.
  await frame.focus(".cm-content");
  await selectLines(frame, 40, 42);
  await setClip(frame, "(空)");
  await t.combo("Control", "c");
  t.check(await waitFor(t, async () => (await clip(frame)) === "if (items.length === 0) {\n  return null;\n}", 4000), "Ctrl+C: the words alone, no path and no fence", JSON.stringify(await clip(frame)));

  // A word typed and copied at once: the editor's draft; saved: the version written.
  await caretAt(frame, 41);
  await t.type("X");
  await copyKey(t);
  const draft = await clip(frame);
  t.check(draft === `src/app.ts:41 · 编辑器草稿（还没保存）\n${FENCE}ts\n  return null;X\n${FENCE}`, "typed and copied before it is written: the editor's draft, no version", JSON.stringify(draft));
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("  return null;X\n"), 8000), "the word saved");
  const after = sha(await fs.readFile(file));
  let copied = "";
  t.check(await waitFor(t, async () => {
    await copyKey(t);
    copied = await clip(frame);
    return copied === `src/app.ts:41 · 版本 ${after}\n${FENCE}ts\n  return null;X\n${FENCE}`;
  }, 8000), "saved: the version of the bytes written", JSON.stringify({ copied, after }));
  t.check((await toasts(t)).includes("（编辑器草稿）"), "the draft's toast says so", await toasts(t));

  // 粘贴 from the menu: the clipboard's words in place of the selection, saved.
  await selectLines(frame, 1, 1);
  await setClip(frame, "粘贴的字");
  await rightPress(t, await pointAt(t, frame, 1));
  t.check(await pressRow(t, frame, "粘贴"), "粘贴 in the menu");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).startsWith("粘贴的字\nexport const row2"), 8000), "粘贴: the clipboard's words in, written", JSON.stringify((await fs.readFile(file, "utf8")).slice(0, 60)));
  // 全选 and 复制 from the menu.
  await rightPress(t, await pointAt(t, frame, 5));
  await pressRow(t, frame, "全选");
  const all = await selectionOf(frame);
  t.check(all.from === 1 && all.to === 61, "全选: every line", JSON.stringify(all));
  await setClip(frame, "(空)");
  await rightPress(t, await pointAt(t, frame, 5));
  await pressRow(t, frame, "复制");
  t.check(await waitFor(t, async () => (await clip(frame)) === (await fs.readFile(file, "utf8")), 4000), "复制: the words selected (every line)", JSON.stringify((await clip(frame)).slice(0, 60)));
  const errors = errorsSeen(t);
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

export async function textCopyRefCard(t, { openHome, waitFor, workbenchPost }) {
  const { root } = await sourceFolder(t, { openHome, workbenchPost }, "意见", { "说明.md": "# 说明\n", "src/app.ts": CODE });
  const file = path.join(root, "src", "app.ts");
  await grant(t);
  await watchToasts(t);
  const { frame } = await openFile(t, waitFor, file);
  t.check(Boolean(frame), "the code file's text page shows");
  if (!frame) return;
  await t.sleep(500);
  const version = sha(await fs.readFile(file));
  const head = `src/app.ts:40-42 · 版本 ${version}\n${FENCE}ts\nif (items.length === 0) {\n  return null;\n}\n${FENCE}`;
  const openNote = async () => {
    await frame.focus(".cm-content");
    await selectLines(frame, 40, 42);
    await rightPress(t, await pointAt(t, frame, 41));
    await pressRow(t, frame, "写一句意见再复制…");
    await waitFor(t, async () => (await cardOf(frame))?.focusedField === true, 3000);
    return cardOf(frame);
  };
  const back = async (what) => {
    const now = await selectionOf(frame);
    t.check(now.focused && now.from === 40 && now.to === 42 && !now.empty, `${what}: the editor's focus back, its selection as it was`, JSON.stringify(now));
  };

  let card = await openNote();
  t.check(card?.kind === "note" && card.where === "src/app.ts:40-42" && card.focusedField && card.buttons.includes("复制"), "写一句意见再复制…: the card, its place, the field focused, 复制", JSON.stringify(card));
  await t.page.keyboard.type("建议为空状态补一条提示");
  await shot(t, "note-card");
  // An input method composing: Enter takes its word, nothing copied.
  await frame.evaluate(() => { document.querySelector(".lr-field").value = ""; });
  await setClip(frame, "(空)");
  const client = await t.page.createCDPSession();
  const key = (type, key, code, keyCode) => client.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
  await key("rawKeyDown", "Process", "KeyY", 229);
  await client.send("Input.imeSetComposition", { text: "yi", selectionStart: 2, selectionEnd: 2 });
  await key("keyUp", "y", "KeyY", 89);
  await t.sleep(150);
  await key("rawKeyDown", "Process", "Enter", 229);
  await client.send("Input.insertText", { text: "意见" });
  await key("keyUp", "Enter", "Enter", 13);
  await t.sleep(300);
  card = await cardOf(frame);
  t.check(card?.field === "意见" && (await clip(frame)) === "(空)", "Enter while composing: the word put in, the card open, nothing copied", JSON.stringify({ card, clip: await clip(frame) }));
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await clip(frame)) === `${head}\n意见`, 4000), "Enter after it: the reference copied, the note at its end", JSON.stringify(await clip(frame)));
  t.check(!(await cardOf(frame)), "the card closed");
  await back("copied");
  t.check(await waitFor(t, async () => (await toasts(t)).includes("已复制引用：src/app.ts 第 40–42 行"), 3000), "the toast says it", await toasts(t));
  await client.detach().catch(() => {});

  // Shift+Enter: a new line of the note.
  card = await openNote();
  await t.page.keyboard.type("第一行");
  await t.combo("Shift", "Enter");
  await t.page.keyboard.type("第二行");
  card = await cardOf(frame);
  t.check(card?.field === "第一行\n第二行", "Shift+Enter: a new line in the note, the card open", JSON.stringify(card));
  await setClip(frame, "(空)");
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await clip(frame)) === `${head}\n第一行\n第二行`, 4000), "the note of two lines at the end", JSON.stringify(await clip(frame)));
  await back("copied with two lines");

  // Esc: closed, nothing copied.
  card = await openNote();
  await t.page.keyboard.type("不要了");
  await setClip(frame, "(空)");
  await t.press("Escape");
  await t.sleep(300);
  t.check(!(await cardOf(frame)) && (await clip(frame)) === "(空)", "Esc: the card closed, nothing copied", JSON.stringify(await clip(frame)));
  await back("Esc");
  const errors = errorsSeen(t);
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

export async function textCopyRefLong(t, { openHome, waitFor, workbenchPost }) {
  const long = `${Array.from({ length: 700 }, (_, at) => `export const value${at + 1} = "${"字".repeat(at % 7)}";`).join("\n")}\n`;
  const cutText = `${Array.from({ length: 30 }, (_, at) => (at === 11 ? "长".repeat(350_000) : `第 ${at + 1} 行`)).join("\n")}\n`;
  const { root } = await sourceFolder(t, { openHome, workbenchPost }, "长", { "说明.md": "# 说明\n", "big.ts": long, "宽.txt": cutText });
  await grant(t);
  await watchToasts(t);
  const big = path.join(root, "big.ts");
  const { frame } = await openFile(t, waitFor, big);
  t.check(Boolean(frame), "the long code file's page shows");
  if (!frame) return;
  await t.sleep(500);
  const version = sha(await fs.readFile(big));
  const lines = long.split("\n").slice(0, 600).join("\n");
  await frame.focus(".cm-content");
  await selectLines(frame, 1, 600);
  await setClip(frame, "(空)");
  await copyKey(t);
  let card = await cardOf(frame);
  const about = Math.round(lines.length / 1000) * 1000; // past 10,000 characters, said to the thousand
  t.check(card?.kind === "ask" && card.said[0] === `选中了 600 行（约 ${about.toLocaleString("en-US")} 字），整段给 Agent 会很长。` && JSON.stringify(card.buttons) === JSON.stringify(["仍然复制", "只复制位置"]), "600 lines: asked first, its lines and characters", JSON.stringify(card));
  t.check((await clip(frame)) === "(空)", "nothing copied yet");
  await shot(t, "long-card");
  await pressCard(t, frame, "places");
  t.check(await waitFor(t, async () => (await clip(frame)) === `big.ts:1-600 · 版本 ${version}\n（没带代码：选中了 600 行）`, 4000), "只复制位置: the place alone", JSON.stringify(await clip(frame)));
  t.check(!(await cardOf(frame)) && (await selectionOf(frame)).focused, "the card gone, the editor's focus back", JSON.stringify(await selectionOf(frame)));
  await copyKey(t);
  t.check((await cardOf(frame))?.kind === "ask", "asked again");
  await pressCard(t, frame, "whole");
  t.check(await waitFor(t, async () => (await clip(frame)) === `big.ts:1-600 · 版本 ${version}\n${FENCE}ts\n${lines}\n${FENCE}`, 4000), "仍然复制: all 600 lines, not a character cut", String((await clip(frame)).length));
  // Esc on the question: nothing.
  await setClip(frame, "(空)");
  await copyKey(t);
  await t.press("Escape");
  await t.sleep(200);
  t.check(!(await cardOf(frame)) && (await clip(frame)) === "(空)", "Esc on the question: nothing copied");

  // A text shown read only, its line 12 cut at 10,000 characters.
  const wide = path.join(root, "宽.txt");
  const shown = await openFile(t, waitFor, wide);
  t.check(Boolean(shown.frame), "the text with a line past 1 MB shows");
  if (!shown.frame) return;
  const page = shown.frame;
  await t.sleep(500);
  t.check((await page.evaluate(() => document.querySelector(".cm-content").getAttribute("aria-readonly"))) === "true", "read only");
  const wideVersion = sha(await fs.readFile(wide));
  await page.focus(".cm-content");
  await selectLines(page, 11, 13);
  await setClip(page, "(空)");
  await copyKey(t);
  card = await cardOf(page);
  t.check(card?.kind === "ask" && card.said.join("") === "第 12 行在这页只显示了前 10000 字，引用里这一行不完整。" && JSON.stringify(card.buttons) === JSON.stringify(["复制看得到的部分", "只复制位置"]), "a line cut: asked first", JSON.stringify(card));
  await pressCard(t, page, "whole");
  const visible = `宽.txt:11-13 · 版本 ${wideVersion}\n${FENCE}text\n第 11 行\n${"长".repeat(10_000)}\n第 13 行\n${FENCE}\n（第 12 行只复制了前 10000 字）`;
  t.check(await waitFor(t, async () => (await clip(page)) === visible, 4000), "复制看得到的部分: the lines shown, the cut said under the fence", JSON.stringify((await clip(page)).slice(-80)));
  // The read-only menu: 剪切 and 粘贴 grey, why said.
  await rightPress(t, await pointAt(t, page, 5));
  const paste = await menuRow(page, "粘贴");
  t.check(paste?.disabled && paste.note.length > 0 && (await menuRow(page, "剪切"))?.disabled, "read only: 剪切 and 粘贴 grey, why said under 粘贴", JSON.stringify(paste));
  await shot(t, "menu-readonly");
  await t.press("Escape");
  const errors = errorsSeen(t);
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

const GALLERY = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>实验</title>
</head>
<body>
<main class="doc-page" data-doc-id="draft">
  <header class="doc-header"><h1 class="doc-title">实验</h1></header>
  <p data-block-id="p1">第一段。</p>
</main>
</body>
</html>
`;
// Into the source view: 更多 › 切换为源码视图 (./source-view.mjs toggle; a JSON's text is its source view too).
const toggle = (t, face) => switchFace(t, face, false);

export async function textCopyRefViews(t, { openHome, waitFor, workbenchPost }) {
  const files = {
    "说明.md": "# 说明\n\n第一段。\n\n第二段。\n",
    "config.json": '{\n  "name": "gallery",\n  "port": 8080\n}\n',
    "deploy.yaml": "name: gallery\nport: 8080\n",
    "论文.tex": "\\documentclass{article}\n\\begin{document}\n\\section{引言}\n\\end{document}\n",
    "实验.html": GALLERY,
    "表.csv": "名字,数量\n甲,1\n乙,2\n",
    "only.yaml": "key: 1\nname: only here\n",
  };
  const { root } = await sourceFolder(t, { openHome, workbenchPost }, "视图", files);
  await grant(t);
  await watchToasts(t);
  // Line 2 of the frame's editor copied: the reference's first two lines.
  const copied = async (frame) => {
    await frame.focus(".cm-content");
    await selectLines(frame, 2, 2);
    await setClip(frame, "(空)");
    await copyKey(t);
    let text = "";
    await waitFor(t, async () => (text = await clip(frame)) !== "(空)", 4000);
    return text.split("\n").slice(0, 2);
  };
  const versionOf = async (name) => sha(await fs.readFile(path.join(root, name)));

  // A Markdown's source view.
  let opened = await openFile(t, waitFor, path.join(root, "说明.md"));
  t.check(Boolean(opened.frame), "the Markdown shows");
  t.check(await toggle(t, "source"), "源码 pressed");
  let frame = await shownFrame(t, waitFor, opened.id, "source");
  t.check(Boolean(frame), "its source view");
  if (frame) {
    await t.sleep(400);
    const got = await copied(frame);
    t.check(got[0] === `说明.md:2 · 版本 ${await versionOf("说明.md")}` && got[1] === `${FENCE}markdown`, "a Markdown's source: its .md path, the fence markdown", JSON.stringify(got));
  }
  // A JSON's text.
  opened = await openFile(t, waitFor, path.join(root, "config.json"));
  t.check(Boolean(opened.frame), "the JSON shows");
  if (opened.frame) {
    t.check(await toggle(t, "text"), "更多 › 切换为源码视图: its text");
    t.check(await waitFor(t, () => opened.frame.evaluate(() => Boolean(document.querySelector("[data-tv-editor] .cm-content")?.offsetParent)), 6000), "文本: its text");
    const got = await copied(opened.frame);
    t.check(got[0].startsWith("config.json:2 · ") && got[1] === `${FENCE}json`, "a JSON's text: the fence json", JSON.stringify(got));
  }
  // A YAML.
  opened = await openFile(t, waitFor, path.join(root, "deploy.yaml"));
  t.check(Boolean(opened.frame), "the YAML shows");
  if (opened.frame) {
    await t.sleep(300);
    const got = await copied(opened.frame);
    t.check(got[0] === `deploy.yaml:2 · 版本 ${await versionOf("deploy.yaml")}` && got[1] === `${FENCE}yaml`, "a YAML: the fence yaml", JSON.stringify(got));
  }
  // A LaTeX source: its text page, the fence latex.
  opened = await openFile(t, waitFor, path.join(root, "论文.tex"));
  t.check(Boolean(opened.frame), "the LaTeX source shows");
  if (opened.frame) {
    await t.sleep(300);
    const got = await copied(opened.frame);
    t.check(got[0] === `论文.tex:2 · 版本 ${await versionOf("论文.tex")}` && got[1] === `${FENCE}latex`, "a LaTeX source: the fence latex", JSON.stringify(got));
  }
  // A Gallery document's source (更多 › 切换为源码视图).
  opened = await openFile(t, waitFor, path.join(root, "实验.html"));
  t.check(Boolean(opened.frame), "the Gallery document shows");
  if (opened.frame) {
    await t.sleep(1200);
    t.check(await toggle(t, "source"), "更多 › 切换为源码视图");
    frame = await shownFrame(t, waitFor, opened.id, "source");
    t.check(Boolean(frame), "its source");
    if (frame) {
      await t.sleep(300);
      const got = await copied(frame);
      t.check(got[0].startsWith("实验.html:2 · ") && got[1] === `${FENCE}html`, "a Gallery document's source: the fence html", JSON.stringify(got));
    }
  }
  // A CSV's raw lines.
  opened = await openFile(t, waitFor, path.join(root, "表.csv"));
  t.check(await waitFor(t, async () => t.page.evaluate(() => Boolean(document.querySelector('.topbar .tb-data [data-tool="filter"]'))), 10000), "the CSV's tools");
  t.check(await toggle(t, "raw"), "更多 › 切换为源码视图 (its raw lines)");
  frame = await shownFrame(t, waitFor, opened.id, "raw");
  t.check(Boolean(frame), "its raw lines");
  if (frame) {
    await t.sleep(300);
    const got = await copied(frame);
    t.check(got[0] === `表.csv:2 · 版本 ${await versionOf("表.csv")}` && got[1] === `${FENCE}csv`, "a CSV's raw lines: the fence csv", JSON.stringify(got));
  }

  // The path (src/server/ref-path.mjs): a file opened by itself, its whole path.
  const isPath = async (line, file) => {
    const given = line.slice(0, line.lastIndexOf(":2 · "));
    const spellings = [file, await fs.realpath(file).catch(() => file)];
    return spellings.some((each) => (process.platform === "win32" ? each.toLowerCase() === given.toLowerCase() : each === given));
  };
  const alone = path.join(t.root, "单独", "loose.ts");
  await fs.mkdir(path.dirname(alone), { recursive: true });
  await fs.writeFile(alone, "export const one = 1;\nexport const two = 2;\nexport const three = 3;\n");
  opened = await openFile(t, waitFor, alone);
  t.check(Boolean(opened.frame), "the file opened by itself shows");
  if (opened.frame) {
    await t.sleep(300);
    const got = await copied(opened.frame);
    t.check(await isPath(got[0], alone) && got[0].endsWith(` · 版本 ${sha(await fs.readFile(alone))}`) && got[1] === `${FENCE}ts`, "a file opened by itself: its whole path", JSON.stringify(got));
  }
  // Another folder with a file at the same path (deploy.yaml), the page made after it is registered: both folders' file by its whole
  // path; a file only the first has (only.yaml): its path in the folder still.
  const second = await sourceFolder(t, { openHome, workbenchPost }, "视图二", { "extra.md": "# 二\n", "deploy.yaml": "name: second\nport: 9090\n" });
  for (const [folder, name] of [[root, "deploy.yaml"], [second.root, "deploy.yaml"]]) {
    opened = await openFile(t, waitFor, path.join(folder, name));
    t.check(Boolean(opened.frame), `${path.basename(folder)}/${name} shows`);
    if (!opened.frame) continue;
    await t.sleep(300);
    const got = await copied(opened.frame);
    t.check(await isPath(got[0], path.join(folder, name)) && got[0].endsWith(` · 版本 ${sha(await fs.readFile(path.join(folder, name)))}`) && got[1] === `${FENCE}yaml`, `${path.basename(folder)}/${name}: the same path in another folder: its whole path`, JSON.stringify(got));
  }
  opened = await openFile(t, waitFor, path.join(root, "only.yaml"));
  t.check(Boolean(opened.frame), "only.yaml shows");
  if (opened.frame) {
    await t.sleep(300);
    const got = await copied(opened.frame);
    t.check(got[0] === `only.yaml:2 · 版本 ${await versionOf("only.yaml")}`, "a path only this folder has: its path in the folder, / between its parts", JSON.stringify(got));
  }
  const errors = errorsSeen(t);
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

// ---------- R4: the top bar's 更多 ----------
// The clipboard read and written from the window that has the focus: after a press in the top bar the workbench's own document has it, not
// the page's frame (the Clipboard API refuses a document that is not focused); after a press on the page's card, the frame.
const clipAny = async (t, frame) => {
  const read = (where) => where.evaluate(() => navigator.clipboard.readText().then((text) => text.replace(/\r\n/g, "\n"), (error) => `!${error.message}`));
  const top = await read(t.page);
  return top.startsWith("!") ? read(frame) : top;
};
const setClipAny = async (t, frame, text) => {
  const write = (where) => where.evaluate((text) => navigator.clipboard.writeText(text).then(() => true, () => false), text);
  return (await write(t.page)) || write(frame);
};
// A button of the page's card pressed with the mouse (the focus goes to the page, as a reader's press does).
async function pressCardReal(t, frame, act) {
  const box = await frameBox(t);
  const inner = await frame.evaluate((act) => {
    const button = document.querySelector(`.lr-card button[data-lr-act="${act}"]`);
    if (!button) return null;
    const rect = button.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, act);
  if (!inner) return false;
  await t.page.mouse.click(box.x + inner.x, box.y + inner.y);
  await t.sleep(300);
  return true;
}
// The top bar's 更多 menu is open (the pointer taken off the top bar first, as a reader's is after the click).
const openMore = async (t) => {
  await t.page.mouse.move(5, 600);
  await t.page.click('.tb-right [aria-label="操作"]');
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
};
const moreRows = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].map((node) => ({ label: node.querySelector(".mi-label")?.textContent ?? "", kbd: node.querySelector(".mi-kbd")?.textContent ?? "", tip: node.getAttribute("data-tip") ?? "" })));
const rowCentre = (t, words) => t.page.evaluate((words) => {
  const row = [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === words);
  if (!row) return null;
  const rect = row.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}, words);
// A row of the top bar's menu pressed with the mouse (a press of the reader's: what the workbench's clipboard write waits for).
async function pressMore(t, words) {
  const at = await rowCentre(t, words);
  if (!at) return false;
  await t.page.mouse.click(at.x, at.y);
  await t.sleep(300);
  return true;
}
const closeMore = async (t) => {
  await t.press("Escape");
  await t.sleep(150);
};
// The menu's picture, with the new row as it is and as the menu was without it (the row taken out of the page: the menu is the rest).
async function moreShots(t, name, row) {
  if (!SHOTS) return;
  const at = await rowCentre(t, row);
  if (at) await t.page.mouse.move(at.x, at.y);
  await t.sleep(900); // its tip
  await shot(t, `${name}-after`);
  await t.page.mouse.move(5, 600);
  await t.page.evaluate((row) => {
    const node = [...document.querySelectorAll(".menu .menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === row);
    if (node) node.remove();
  }, row);
  await t.sleep(300);
  await shot(t, `${name}-before`);
  await closeMore(t);
  await openMore(t);
}

export async function textCopyRefTopbar(t, { openHome, waitFor, workbenchPost }) {
  const long = `${Array.from({ length: 700 }, (_, at) => `export const value${at + 1} = "${"字".repeat(at % 7)}";`).join("\n")}\n`;
  const { root } = await sourceFolder(t, { openHome, workbenchPost }, "顶栏", {
    "说明.md": "# 说明\n\n第一段。\n\n第二段。\n",
    "src/app.ts": CODE,
    "big.ts": long,
    "config.json": '{\n  "name": "gallery",\n  "port": 8080\n}\n',
    "实验.html": GALLERY,
    "表.csv": "名字,数量\n甲,1\n乙,2\n",
  });
  await grant(t);
  await watchToasts(t);
  const file = path.join(root, "src", "app.ts");
  const opened = await openFile(t, waitFor, file);
  const frame = opened.frame;
  t.check(Boolean(frame), "the code file's text page shows");
  if (!frame) return;
  await t.sleep(500);
  const version = sha(await fs.readFile(file));
  const expected = `src/app.ts:40-42 · 版本 ${version}\n${FENCE}ts\nif (items.length === 0) {\n  return null;\n}\n${FENCE}`;

  // The row: in 更多, above the path rows, its key beside it, its tip.
  await frame.focus(".cm-content");
  await selectLines(frame, 40, 42);
  await openMore(t);
  let rows = await moreRows(t);
  const labels = rows.map((row) => row.label);
  const own = rows.find((row) => row.label === "复制引用给 Agent");
  t.check(Boolean(own) && labels.slice(0, 5).join() === "复制内容,复制路径,复制引用给 Agent,历史版本,在文件夹中显示", "a code file's 更多 groups the reference with copy path before history", JSON.stringify(labels));
  t.check(own?.kbd === "Ctrl+Alt+C" && own.tip === "选中的几行连同路径和行号，贴给 Agent", "its key and its tip", JSON.stringify(own));
  await moreShots(t, "topbar-more", "复制引用给 Agent");

  // Pressed: the clipboard has what Ctrl+Alt+C copies, the toast the page's words, the selection and the menu as they were left.
  await setClipAny(t, frame, "(空)");
  t.check(await pressMore(t, "复制引用给 Agent"), "复制引用给 Agent pressed");
  t.check(await waitFor(t, async () => (await clipAny(t, frame)) === expected, 4000), "the clipboard: the reference byte for byte, as Ctrl+Alt+C copies it", JSON.stringify(await clipAny(t, frame)));
  t.check(await waitFor(t, async () => (await toasts(t)).includes("已复制引用：src/app.ts 第 40–42 行"), 3000), "the toast: the page's words (the file and the lines)", await toasts(t));
  t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".menu .menu-item")))), "the menu closed");
  const kept = await selectionOf(frame);
  t.check(kept.from === 40 && kept.to === 42 && !kept.empty, "the selection stays as it was", JSON.stringify(kept));
  await frame.focus(".cm-content");
  await setClipAny(t, frame, "(空)");
  await copyKey(t);
  t.check(await waitFor(t, async () => (await clipAny(t, frame)) === expected, 4000), "Ctrl+Alt+C after it: the same text");

  // Nothing selected: the caret's line, as the key's.
  await caretAt(frame, 41);
  await openMore(t);
  await setClipAny(t, frame, "(空)");
  await pressMore(t, "复制引用给 Agent");
  t.check(await waitFor(t, async () => (await clipAny(t, frame)) === `src/app.ts:41 · 版本 ${version}\n${FENCE}ts\n  return null;\n${FENCE}`, 4000), "nothing selected: the caret's line", JSON.stringify(await clipAny(t, frame)));

  // A long selection: the page asks (its card), the workbench writes and says nothing; the page's answer writes it.
  const big = await openFile(t, waitFor, path.join(root, "big.ts"));
  t.check(Boolean(big.frame), "the long file shows");
  if (big.frame) {
    await t.sleep(500);
    const bigVersion = sha(await fs.readFile(path.join(root, "big.ts")));
    await big.frame.focus(".cm-content");
    await selectLines(big.frame, 1, 600);
    await setClipAny(t, big.frame, "(空)");
    await openMore(t);
    await t.page.evaluate(() => { window.__toastsSaid = []; });
    await pressMore(t, "复制引用给 Agent");
    t.check(await waitFor(t, async () => (await cardOf(big.frame))?.kind === "ask", 4000), "600 lines: the page asks (its card)", JSON.stringify(await cardOf(big.frame)));
    await t.sleep(400);
    t.check((await clipAny(t, big.frame)) === "(空)" && !(await toasts(t)).includes("没有复制"), "nothing written yet, no word of failure", JSON.stringify({ clip: (await clipAny(t, big.frame)).slice(0, 40), toasts: await toasts(t) }));
    t.check(await pressCardReal(t, big.frame, "places"), "只复制位置 pressed");
    t.check(await waitFor(t, async () => (await clipAny(t, big.frame)) === `big.ts:1-600 · 版本 ${bigVersion}\n（没带代码：选中了 600 行）`, 4000), "只复制位置 on the card: the place alone", JSON.stringify(await clipAny(t, big.frame)));
  }

  // Which pages have the row: a Markdown's source (the face's menu, after 保存一份副本…), not its document view; a JSON's text, not its tree;
  // not a Gallery document, a webpage's document view or a CSV's table.
  const md = await openFile(t, waitFor, path.join(root, "说明.md"));
  t.check(Boolean(md.frame), "the Markdown shows");
  await openMore(t);
  rows = await moreRows(t);
  t.check(!rows.some((row) => row.label === "复制引用给 Agent"), "a Markdown's document view: no 复制引用给 Agent", JSON.stringify(rows.map((row) => row.label)));
  await closeMore(t);
  await toggle(t, "source");
  const source = await shownFrame(t, waitFor, md.id, "source");
  t.check(Boolean(source), "its source view");
  if (source) {
    await t.sleep(400);
    await source.focus(".cm-content");
    await selectLines(source, 3, 3);
    await openMore(t);
    rows = await moreRows(t);
    const names = rows.map((row) => row.label);
    t.check(names.slice(0, 5).join() === "复制内容,复制路径,复制引用给 Agent,历史版本,在文件夹中显示" && names.indexOf("保存一份副本…") > 4, "its source view's 更多 groups three copy actions before history and save a copy", JSON.stringify(names));
    await setClipAny(t, source, "(空)");
    await pressMore(t, "复制引用给 Agent");
    t.check(await waitFor(t, async () => (await clipAny(t, source)) === `说明.md:3 · 版本 ${sha(await fs.readFile(path.join(root, "说明.md")))}\n${FENCE}markdown\n第一段。\n${FENCE}`, 4000), "the source view: its path, the fence markdown", JSON.stringify(await clipAny(t, source)));
  }
  const json = await openFile(t, waitFor, path.join(root, "config.json"));
  t.check(Boolean(json.frame), "the JSON shows (its tree)");
  if (json.frame) {
    await openMore(t);
    rows = await moreRows(t);
    t.check(!rows.some((row) => row.label === "复制引用给 Agent"), "a JSON's tree: no 复制引用给 Agent", JSON.stringify(rows.map((row) => row.label)));
    await closeMore(t);
    await toggle(t, "text");
    t.check(await waitFor(t, () => json.frame.evaluate(() => Boolean(document.querySelector("[data-tv-editor] .cm-content")?.offsetParent)), 6000), "文本: its text");
    await openMore(t);
    rows = await moreRows(t);
    t.check(rows.some((row) => row.label === "复制引用给 Agent"), "a JSON's text: 复制引用给 Agent", JSON.stringify(rows.map((row) => row.label)));
    await closeMore(t);
  }
  for (const [name, why] of [["实验.html", "a Gallery document"], ["表.csv", "a CSV's table"]]) {
    const other = await openFile(t, waitFor, path.join(root, name));
    t.check(Boolean(other.frame), `${why} shows`);
    if (!other.frame) continue;
    await t.sleep(600);
    await openMore(t);
    rows = await moreRows(t);
    t.check(rows.length > 0 && !rows.some((row) => row.label === "复制引用给 Agent"), `${why}: no 复制引用给 Agent`, JSON.stringify(rows.map((row) => row.label)));
    await closeMore(t);
  }
  const errors = errorsSeen(t);
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

// ---------- R3: a JSON's tree and a file past 20 MB ----------
// textCopyRefTree: a .json's tree, its row's ⋯ menu: 复制引用给 Agent after 复制, the node's lines in the file's text (an array's
//   item from its first character, its line's indentation with it; an object's member from its key), its path after them
//   ($.servers[0], $.servers, $["a b"].ok), the version of the bytes; a right press on a row the same menu; after an edit of the
//   tree, the version of the bytes it wrote.
// textCopyRefStream: a .log past 20 MB (the stream page): scrolled to line 100,000, three lines selected: the file's own numbers
//   (100001-100003), never the window's; part of one line: its whole line; a line cut at 10,000 characters asked first and said
//   under the fence; 600 lines selected across lines the page never fetched: asked first, every line (fetched by windows of the
//   file); 2,601 lines: the place alone, nothing else offered; a right press on a row: Gallery's menu (复制, 全选, the two rows of
//   the reference), the row under the pointer, Shift with it the browser's; Shift+F10; 全选 the lines drawn; 写一句意见再复制…;
//   the file written anew meanwhile: 文件刚变了，重新选一次, nothing copied.

const TREE_JSON = '{\n  "name": "gallery",\n  "servers": [\n    {\n      "host": "a.example",\n      "port": 8080\n    },\n    {\n      "host": "b.example",\n      "port": 9090\n    }\n  ],\n  "a b": {\n    "ok": true\n  }\n}\n';
// The tree's row of key `key` (or of index `index` under it: its arrow pressed open first) in the frame.
const treeRow = (frame, { key = null, index = null } = {}) => frame.evaluateHandle(({ key, index }) => [...document.querySelectorAll("[data-jv-tree] .jv-node")].find((node) => (key !== null ? node.querySelector(".jv-k")?.textContent === key : node.querySelector(".jv-i")?.textContent === String(index))) ?? null, { key, index }).then((handle) => handle.asElement());
async function treeMenu(t, frame, which) {
  const row = await treeRow(frame, which);
  if (!row) return false;
  await row.hover();
  await (await row.$(".jv-menu"))?.click();
  await t.sleep(250);
  return true;
}
const popLabels = (frame) => frame.evaluate(() => [...document.querySelectorAll(".ge-pop .ge-pop-row")].filter((row) => row.getBoundingClientRect().width > 0).map((row) => row.querySelector(".ge-pop-label")?.textContent ?? ""));

export async function textCopyRefTree(t, { openHome, waitFor, workbenchPost }) {
  const { root } = await sourceFolder(t, { openHome, workbenchPost }, "树", { "说明.md": "# 说明\n", "config.json": TREE_JSON });
  const file = path.join(root, "config.json");
  await grant(t);
  await watchToasts(t);
  const { frame } = await openFile(t, waitFor, file);
  t.check(Boolean(frame), "the JSON's page shows");
  if (!frame) return;
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelectorAll("[data-jv-tree] .jv-node").length === 3), 8000), "its tree: a row a key of the root");
  const version = sha(await fs.readFile(file));
  // servers opened: its two items.
  const servers = await treeRow(frame, { key: "servers" });
  await (await servers?.$(".jv-caret"))?.click();
  t.check(await waitFor(t, async () => Boolean(await treeRow(frame, { index: 0 })), 4000), "servers opened");
  t.check(await treeMenu(t, frame, { index: 0 }), "servers[0]'s ⋯ menu");
  const labels = await popLabels(frame);
  const copyAt = labels.indexOf("复制");
  t.check(copyAt >= 0 && labels[copyAt + 1] === "复制引用给 Agent", "复制引用给 Agent right after 复制", JSON.stringify(labels));
  if (SHOTS) await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".toast.show")), 10000);
  await shot(t, "tree-menu");
  await setClip(frame, "(空)");
  await pressRow(t, frame, "复制引用给 Agent");
  const item = `config.json:4-7 · $.servers[0] · 版本 ${version}\n${FENCE}json\n    {\n      "host": "a.example",\n      "port": 8080\n    }\n${FENCE}`;
  t.check(await waitFor(t, async () => (await clip(frame)) === item, 4000), "an array's item: its lines in the text, its indentation, its path", JSON.stringify(await clip(frame)));
  t.check(await waitFor(t, async () => (await toasts(t)).includes("已复制引用：config.json 第 4–7 行"), 3000), "the toast says it", await toasts(t));
  // A member: from its key.
  await treeMenu(t, frame, { key: "servers" });
  await setClip(frame, "(空)");
  await pressRow(t, frame, "复制引用给 Agent");
  const member = await clip(frame);
  t.check(member.startsWith(`config.json:3-12 · $.servers · 版本 ${version}\n${FENCE}json\n  "servers": [\n    {`) && member.endsWith(`    }\n  ]\n${FENCE}`), "an object's member: from its key, to its value's end", JSON.stringify(member));
  // A key that is no name: $["a b"]; under it, a right press on its row.
  const spaced = await treeRow(frame, { key: "a b" });
  await (await spaced?.$(".jv-caret"))?.click();
  t.check(await waitFor(t, async () => Boolean(await treeRow(frame, { key: "ok" })), 4000), "\"a b\" opened");
  const ok = await treeRow(frame, { key: "ok" });
  const box = await ok.boundingBox();
  await t.page.mouse.click(box.x + 40, box.y + box.height / 2, { button: "right" });
  await t.sleep(250);
  t.check((await popLabels(frame)).includes("复制引用给 Agent"), "a right press on a row: the same menu", JSON.stringify(await popLabels(frame)));
  await setClip(frame, "(空)");
  await pressRow(t, frame, "复制引用给 Agent");
  t.check(await waitFor(t, async () => (await clip(frame)) === `config.json:14 · $["a b"].ok · 版本 ${version}\n${FENCE}json\n    "ok": true\n${FENCE}`, 4000), "a key with a space written $[\"a b\"]", JSON.stringify(await clip(frame)));
  // An edit of the tree written: the version of the bytes it wrote (servers[0] opened: its port).
  await (await (await treeRow(frame, { index: 0 }))?.$(".jv-caret"))?.click();
  await waitFor(t, async () => Boolean(await treeRow(frame, { key: "port" })), 4000);
  const port = await treeRow(frame, { key: "port" });
  t.check(Boolean(port), "servers[0].port shown");
  if (port) {
    await (await port.$("[data-edit='value']"))?.click();
    await t.sleep(80);
    await t.page.keyboard.down("Control");
    await t.page.keyboard.press("a");
    await t.page.keyboard.up("Control");
    await t.page.keyboard.type("8081");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes('"port": 8081'), 8000), "the edit written");
    const after = sha(await fs.readFile(file));
    let copied = "";
    t.check(await waitFor(t, async () => {
      await treeMenu(t, frame, { key: "port" });
      await setClip(frame, "(空)");
      await pressRow(t, frame, "复制引用给 Agent");
      copied = await clip(frame);
      return copied === `config.json:6 · $.servers[0].port · 版本 ${after}\n${FENCE}json\n      "port": 8081\n${FENCE}`;
    }, 8000), "after the edit: the version of the bytes written", JSON.stringify({ copied, after }));
  }
  const errors = errorsSeen(t);
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

const STREAM_LINES = 330_000;
const STREAM_CUT = 100_010;
const logLine = (n, day) => (n === STREAM_CUT ? `2026-12-${day} 10:00:00 WARN 第 ${n} 条：${"长".repeat(12_000)}` : `2026-12-${day} 10:00:00 INFO 第 ${n} 条：一行日志 abcdefghij ${"x".repeat(n % 7)}`);
async function streamLog(file, day = "15") {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const handle = await fs.open(file, "w");
  try {
    for (let from = 1; from <= STREAM_LINES; from += 20_000) {
      const parts = [];
      for (let n = from; n < from + 20_000 && n <= STREAM_LINES; n++) parts.push(logLine(n, day));
      await handle.write(`${parts.join("\n")}\n`);
    }
  } finally {
    await handle.close();
  }
}
// The words of the stream page's row of line `line` (from 1) once its line came, else null.
const rowWords = (frame, line) => frame.evaluate((line) => {
  const row = document.querySelector(`.tvs-row[data-line="${line}"]`);
  return row?.dataset.state === "line" ? row.querySelector(".tvs-text")?.firstChild?.textContent ?? "" : null;
}, line);
const toLine = (frame, line) => frame.evaluate((line) => {
  const height = parseFloat(getComputedStyle(document.querySelector(".tvs-root")).getPropertyValue("--tvs-line")) || 20;
  document.querySelector(".tvs-scroll").scrollTop = (line - 1) * height;
}, line);
// Rows `from` to `to` selected by the DOM's selection (from `fromAt` of the first's words to `toAt` of the last's, its end: null).
const selectRows = (frame, from, to, { fromAt = 0, toAt = null } = {}) => frame.evaluate(({ from, to, fromAt, toAt }) => {
  const words = (line) => document.querySelector(`.tvs-row[data-line="${line}"] .tvs-text`)?.firstChild ?? null;
  const a = words(from);
  const b = words(to);
  if (!a || !b) return false;
  getSelection().setBaseAndExtent(a, Math.min(fromAt, a.length), b, toAt === null ? b.length : Math.min(toAt, b.length));
  return true;
}, { from, to, fromAt, toAt });
const extendTo = (frame, line) => frame.evaluate((line) => {
  const node = document.querySelector(`.tvs-row[data-line="${line}"] .tvs-text`)?.firstChild ?? null;
  if (!node) return false;
  getSelection().extend(node, node.length);
  return true;
}, line);
async function rowPoint(t, frame, line) {
  const box = await frameBox(t);
  const inner = await frame.evaluate((line) => {
    const rect = document.querySelector(`.tvs-row[data-line="${line}"] .tvs-text`)?.getBoundingClientRect();
    return rect ? { x: rect.left + 30, y: rect.top + rect.height / 2 } : null;
  }, line);
  return inner ? { x: box.x + inner.x, y: box.y + inner.y } : null;
}

export async function textCopyRefStream(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "流");
  const file = path.join(root, "大日志.log");
  await streamLog(file);
  t.check((await fs.stat(file)).size > 20_000_000, "the log is past 20 MB");
  await sourceFolder(t, { openHome, workbenchPost }, "流", { "说明.md": "# 说明\n" });
  await grant(t);
  await watchToasts(t);
  const { frame } = await openFile(t, waitFor, file);
  t.check(Boolean(frame), "the stream page shows");
  if (!frame) return;
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".tvs-scroll .tvs-row"))), 15000), "its rows drawn");
  t.check(await waitFor(t, () => frame.evaluate((lines) => document.querySelector(".tvs-status")?.hidden === true && document.querySelector(".tvs-scroll").scrollHeight > lines * 20 - 10, STREAM_LINES), 40000), "the index reads the whole file");
  const lines = (from, to) => Array.from({ length: to - from + 1 }, (_, at) => logLine(from + at, "15"));
  const head = (from, to) => `大日志.log:${from === to ? from : `${from}-${to}`}`;
  const fenced = (from, to) => `${head(from, to)}\n${FENCE}text\n${lines(from, to).join("\n")}\n${FENCE}`;
  const copiedIs = async (expected, what) => t.check(await waitFor(t, async () => (await clip(frame)) === expected, 6000), what, JSON.stringify((await clip(frame)).slice(0, 300)));

  // Line 100,000 at the top: three lines selected, the file's own numbers.
  await toLine(frame, 100_001);
  t.check(await waitFor(t, async () => (await rowWords(frame, 100_003)) !== null, 10000), "scrolled to line 100,000: its rows drawn");
  await frame.focus(".tvs-scroll");
  t.check(await selectRows(frame, 100_001, 100_003), "lines 100,001 to 100,003 selected");
  await setClip(frame, "(空)");
  await copyKey(t);
  await copiedIs(fenced(100_001, 100_003), "Ctrl+Alt+C: the file's line numbers, never the window's, its words whole");
  t.check(await waitFor(t, async () => (await toasts(t)).includes("已复制引用：大日志.log 第 100001–100003 行"), 3000), "the toast says it", await toasts(t));
  // The top bar's 更多 (R4's row, there since the page answers copy-ref): the same text, the file's own numbers, written by the workbench.
  await openMore(t);
  const more = (await moreRows(t)).map((row) => row.label);
  t.check(more.includes("复制引用给 Agent"), "the stream page's 更多: 复制引用给 Agent", JSON.stringify(more));
  await setClipAny(t, frame, "(空)");
  t.check(await pressMore(t, "复制引用给 Agent"), "更多 › 复制引用给 Agent pressed");
  t.check(await waitFor(t, async () => (await clipAny(t, frame)) === fenced(100_001, 100_003), 6000), "更多: the file's line numbers, as Ctrl+Alt+C copies them", JSON.stringify((await clipAny(t, frame)).slice(0, 200)));
  await frame.focus(".tvs-scroll");
  // Part of one line: its whole line.
  await selectRows(frame, 100_005, 100_005, { fromAt: 12, toAt: 20 });
  await setClip(frame, "(空)");
  await copyKey(t);
  await copiedIs(fenced(100_005, 100_005), "part of a line: the whole line");
  // A line cut at 10,000 characters: asked first, said under the fence.
  await toLine(frame, 100_005);
  t.check(await waitFor(t, async () => (await rowWords(frame, 100_011)) !== null, 10000), "the cut line drawn");
  await selectRows(frame, 100_009, 100_011);
  await setClip(frame, "(空)");
  await copyKey(t);
  let card = null;
  t.check(await waitFor(t, async () => (card = await cardOf(frame))?.kind === "ask", 4000), "a cut line: asked first", JSON.stringify(card));
  t.check(card?.said.join("") === "第 100010 行在这页只显示了前 10000 字，引用里这一行不完整。" && JSON.stringify(card.buttons) === JSON.stringify(["复制看得到的部分", "只复制位置"]), "what it says, its two buttons", JSON.stringify(card));
  await pressCard(t, frame, "whole");
  const shown = lines(100_009, 100_011).map((line) => (line.length > 10_000 ? line.slice(0, 10_000) : line));
  await copiedIs(`${head(100_009, 100_011)}\n${FENCE}text\n${shown.join("\n")}\n${FENCE}\n（第 100010 行只复制了前 10000 字）`, "复制看得到的部分: the cut said under the fence");

  // 600 lines, most of them never fetched by the page: asked first, every line.
  await toLine(frame, 100_001);
  await waitFor(t, async () => (await rowWords(frame, 100_001)) !== null, 10000);
  await selectRows(frame, 100_001, 100_001);
  await toLine(frame, 100_590);
  t.check(await waitFor(t, async () => (await rowWords(frame, 100_600)) !== null, 10000), "scrolled on to line 100,600");
  t.check(await extendTo(frame, 100_600), "the selection drawn on to it");
  await setClip(frame, "(空)");
  await copyKey(t);
  t.check(await waitFor(t, async () => (card = await cardOf(frame))?.kind === "ask", 8000), "600 lines: asked first", JSON.stringify(card));
  t.check(/^选中了 600 行（约 [\d,]+ 字），整段给 Agent 会很长。/.test(card?.said[0] ?? "") && card.said.join("").includes("第 100010 行"), "its lines and characters, and the cut line", JSON.stringify(card));
  await pressCard(t, frame, "whole");
  const all = lines(100_001, 100_600).map((line) => (line.length > 10_000 ? line.slice(0, 10_000) : line));
  await copiedIs(`${head(100_001, 100_600)}\n${FENCE}text\n${all.join("\n")}\n${FENCE}\n（第 100010 行只复制了前 10000 字）`, "复制看得到的部分: all 600 lines, fetched by windows of the file");
  // 2,601 lines: the place alone.
  await toLine(frame, 100_001);
  await waitFor(t, async () => (await rowWords(frame, 100_001)) !== null, 10000);
  await selectRows(frame, 100_001, 100_001);
  await toLine(frame, 102_590);
  t.check(await waitFor(t, async () => (await rowWords(frame, 102_601)) !== null, 10000), "scrolled on to line 102,601");
  await extendTo(frame, 102_601);
  await setClip(frame, "(空)");
  await copyKey(t);
  t.check(await waitFor(t, async () => (card = await cardOf(frame))?.kind === "ask", 4000), "2,601 lines: asked first", JSON.stringify(card));
  t.check(JSON.stringify(card?.buttons) === JSON.stringify(["只复制位置"]) && (card?.said[0] ?? "").includes("2,601"), "only 只复制位置 offered", JSON.stringify(card));
  if (SHOTS) await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".toast.show")), 10000);
  await shot(t, "stream-ask");
  await pressCard(t, frame, "places");
  await copiedIs(`${head(100_001, 102_601)}\n（没带代码：选中了 2,601 行）`, "只复制位置: the place alone");

  // The menu: a right press on a row, nothing selected: the row under the pointer.
  await frame.evaluate(() => getSelection().removeAllRanges());
  await watchMenus(frame);
  await rightPress(t, await rowPoint(t, frame, 102_595));
  t.check(JSON.stringify(await popLabels(frame)) === JSON.stringify(["复制", "全选", "复制引用给 Agent", "写一句意见再复制…"]), "a right press on a row: Gallery's menu card, its rows", JSON.stringify(await popLabels(frame)));
  t.check((await menusSeen(frame))[0]?.prevented === true, "the browser's own not shown", JSON.stringify(await menusSeen(frame)));
  t.check((await menuRow(frame, "复制"))?.disabled === true, "nothing selected: 复制 grey");
  if (SHOTS) await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".toast.show")), 10000);
  await shot(t, "stream-menu");
  await setClip(frame, "(空)");
  await pressRow(t, frame, "复制引用给 Agent");
  await copiedIs(fenced(102_595, 102_595), "复制引用给 Agent: the line under the pointer");
  // Shift with it: the browser's own.
  await watchMenus(frame);
  await rightPress(t, await rowPoint(t, frame, 102_595), { shift: true });
  const shifted = await menusSeen(frame);
  t.check(shifted.length === 1 && !shifted[0].prevented && !(await popLabels(frame)).length, "Shift and the right button: not taken", JSON.stringify(shifted));
  await t.press("Escape");
  // Shift+F10 on the rows: the menu; its 全选 the lines drawn, their reference from the first drawn to the last.
  await frame.focus(".tvs-scroll");
  await t.combo("Shift", "F10");
  await t.sleep(300);
  t.check((await popLabels(frame)).includes("全选"), "Shift+F10: the menu", JSON.stringify(await popLabels(frame)));
  await pressRow(t, frame, "全选");
  const drawn = await frame.evaluate(() => [...document.querySelectorAll(".tvs-row")].map((row) => Number(row.dataset.line)));
  const [low, high] = [Math.min(...drawn), Math.max(...drawn)];
  t.check(await frame.evaluate(() => !getSelection().isCollapsed), "全选: the drawn lines selected");
  await setClip(frame, "(空)");
  await copyKey(t);
  await waitFor(t, async () => (await clip(frame)) !== "(空)" || Boolean(await cardOf(frame)), 4000);
  const selectedAll = await clip(frame);
  t.check(selectedAll.split("\n")[0] === head(low, high), "its reference: from the first line drawn to the last", JSON.stringify({ head: selectedAll.split("\n")[0], low, high }));
  // 写一句意见再复制…: the note at the end.
  await selectRows(frame, 102_596, 102_597);
  await rightPress(t, await rowPoint(t, frame, 102_596));
  await pressRow(t, frame, "写一句意见再复制…");
  t.check(await waitFor(t, async () => (await cardOf(frame))?.focusedField === true, 3000), "the note's card, its field focused");
  await t.page.keyboard.type("这两行为什么报错");
  await setClip(frame, "(空)");
  await t.press("Enter");
  await copiedIs(`${fenced(102_596, 102_597)}\n这两行为什么报错`, "the note at the end");
  t.check(await frame.evaluate(() => document.activeElement === document.querySelector(".tvs-scroll")), "the rows' focus back");

  // The file written anew (another day's lines): a selection of the old is not copied.
  await selectRows(frame, 102_596, 102_597);
  await streamLog(file, "16");
  let refused = false;
  for (let tries = 0; tries < 30 && !refused; tries++) {
    await setClip(frame, "(空)");
    await frame.focus(".tvs-scroll");
    await copyKey(t);
    await t.sleep(300);
    refused = (await toasts(t)).includes("文件刚变了，重新选一次");
    if (refused) t.check((await clip(frame)) === "(空)", "nothing copied", JSON.stringify((await clip(frame)).slice(0, 200)));
  }
  t.check(refused, "the file written anew: 文件刚变了，重新选一次", await toasts(t));
  const errors = errorsSeen(t);
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}
