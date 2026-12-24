import { openSettingsSection } from "../settings-window.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { asideStudio } from "./fresh-start.mjs";
import { blankMenuPick } from "./menu-tidy.mjs";

// 写作偏好 and 导入 of 5a-E (docs/workbench.md "Writing preferences", docs/folders.md
// "Importing"). The dialog's page is the preference's own .md (src/server/preferences-runtime.mjs: /~fp-gallerywritingpreferencesa/,
// a page of a Markdown file as a local folder's, written as it is typed, no 保存, no review); its big title names the file when the
// tab or the dialog is left. 导入 makes Gallery documents of one .html in a local folder.
// workbenchWritingPreferencesOpen: the dialog in the click's frame (no 保存), the page swapped in once drawn in the workbench's look,
//   loaded once; answered slowly: a quiet line, closed while it waits nothing opened; a failed opening said, the dialog closed.
// writingPreferencesUnsaved: nothing typed or everything written: closed at once (a press outside, Esc once the page has no use for
//   it); a page whose edits cannot be written: asked first (继续编辑, 不保存); 不保存 with every write refused: what was typed
//   left nowhere in the browser, not on the page or in the file when it is opened again.
// writingPreferencesFile: ~/.gallery/preferences/<名字>.md is the page, typed into and written there, an Agent's write
//   shown with no review, the title naming the file, the file opened by itself (gallery open) refused, light and dark
//   (GALLERY_5AE_SHOTS=<folder>: the pictures of the change).
// folderImportDialog: 导入 on a folder's column menu and its folder rows (after 新建文件夹), the dialog's 导入到 [folder ⌄]
//   (a Gallery menu: 我的文档 first, then the others), files chosen made Gallery documents there (gallery:format, a new gallery:id,
//   pictures in assets/), the row listed and opened at once; again: " 2"; 设置 › 导入 importing into 我的文档. A Markdown file is made a
//   document on its page's own view (T5's L4b): its big title marked (data-md-title), its picture drawn from assets/.

const SHOTS = process.env.GALLERY_5AE_SHOTS ?? "";
const shot = async (t, name) => { if (SHOTS) { await fs.mkdir(SHOTS, { recursive: true }); await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } };
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
  return file;
};
const exists = (file) => fs.stat(file).then(() => true, () => false);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const PROJECT = "fp-gallerywritingpreferencesa";

// The visible tab's page (its frame, after the server sent it on to the page of the preference's file), or null.
async function shownFrame(t) {
  const node = await t.page.$(".wp-editor:not([hidden]) iframe.pref-frame");
  const frame = await node?.contentFrame().catch(() => null);
  return frame && frame.url().includes(`/~${PROJECT}/generated/`) ? frame : null;
}
// The dialog opened from 设置 › 写作偏好, its page saved and drawn: the server's answer to instructions.
async function openPreferences(t, { settingsMenu, waitFor }, ready = "main li") {
  const answered = t.page.waitForResponse((response) => response.url().endsWith("/__gallery/workspace/instructions"), { timeout: 30000 });
  await settingsMenu(t, "写作偏好");
  const answer = await (await answered).json().catch(() => null);
  await waitFor(t, async () => {
    const frame = await shownFrame(t);
    return Boolean(frame) && (await frame.evaluate((ready) => document.documentElement.getAttribute("data-ge-save") === "saved" && Boolean(document.querySelector(ready)), ready).catch(() => false));
  }, 20000);
  await t.page.waitForSelector(".wp-editor:not([hidden]) iframe.pref-frame:not([data-pending])", { timeout: 10000 }).catch(() => {});
  return answer;
}
const dialogOpen = (t) => t.page.evaluate(() => Boolean(document.querySelector(".pref-dialog")));
// The caret at the end of the page's list item starting with `words` (the first with none).
const caretAtEnd = (frame, words = "") => frame.evaluate((words) => {
  const node = [...document.querySelectorAll("main li")].find((element) => element.textContent.startsWith(words));
  const target = node.querySelector("[contenteditable='true']") ?? node;
  target.focus();
  getSelection().setBaseAndExtent(target, target.childNodes.length, target, target.childNodes.length);
}, words);
// The page's big title replaced by `title` (typed, as a reader does).
async function retitle(t, frame, title) {
  await frame.evaluate(() => {
    const node = document.querySelector(".doc-title");
    node.focus();
    const range = document.createRange();
    range.selectNodeContents(node);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await t.page.keyboard.type(title);
}
const tabNames = (t) => t.page.evaluate(() => [...document.querySelectorAll(".wp-tab .wp-tab-name")].map((node) => node.textContent));
const quiet = (t, on) => t.page.evaluate((on) => {
  const key = "gallery:preferences";
  localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? "{}"), quietNotices: on }));
}, on);

export async function workbenchWritingPreferencesOpen(t, { openHome, waitFor, toastText, frameReady }) {
  const KEY = "gallery/workbench:theme";
  await openHome(t);
  await t.page.evaluate((key) => localStorage.setItem(key, JSON.stringify("dark")), KEY);
  await t.page.reload({ waitUntil: "load" });
  // (The rows its folders' columns', the document by its link kept in the address.)
  await t.page.waitForSelector('.row[data-scope="folder"]', { timeout: 20000 });
  await frameReady(t);
  // 写作偏好 clicked, and every frame from then watched: the one the dialog is first in (counted from the click), its header and
  // loading line then; each frame the page's iframe is shown, whether its page is drawn and in which look; its loads.
  const watchOpening = async () => {
    await openSettingsSection(t, "agent");
    return t.page.evaluate(async () => {
    const item = document.querySelector('[data-setting="writing"] button');
      const m = (window.__opening = { frames: 0, dialogAt: null, first: null, shown: [], loads: 0, done: false });
      const loop = () => {
        m.frames += 1;
        const dialog = document.querySelector(".pref-dialog");
        if (dialog && m.dialogAt === null) {
          m.dialogAt = m.frames;
          const line = dialog.querySelector(".pref-loading");
          m.first = {
            title: dialog.querySelector(".pref-head .pref-title")?.textContent ?? null,
            save: Boolean(dialog.querySelector(".pref-save")),
            line: line ? getComputedStyle(line).opacity : null,
            busy: dialog.querySelector(".pref-body")?.getAttribute("aria-busy") ?? null,
          };
        }
        const frame = dialog?.querySelector("iframe");
        if (frame && frame.dataset.watched !== "yes") {
          frame.dataset.watched = "yes";
          frame.addEventListener("load", () => m.loads++);
        }
        if (frame && !frame.hasAttribute("data-pending") && getComputedStyle(frame).opacity === "1") {
          const doc = frame.contentDocument;
          m.shown.push({ drawn: Boolean(doc && doc.URL !== "about:blank" && doc.documentElement.hasAttribute("data-doc-ready")), look: doc?.documentElement.dataset.docTheme ?? null });
        }
        if (m.shown.length >= 3 || m.frames > 1500 || (!dialog && m.dialogAt !== null)) {
          m.done = true;
          return;
        }
        requestAnimationFrame(loop);
      };
      item.click();
      requestAnimationFrame(loop);
    });
  };
  const watched = async () => {
    await t.page.waitForFunction(() => window.__opening?.done, { timeout: 30000 }).catch(() => {});
    return t.page.evaluate(() => window.__opening);
  };
  const dialogGone = () => waitFor(t, () => t.page.evaluate(() => !document.querySelector(".pref-dialog")), 5000);

  await watchOpening();
  let seen = await watched();
  t.check(seen.dialogAt !== null && seen.dialogAt <= 2 && seen.first.title === "写作偏好" && seen.first.save === false && seen.first.line === "0" && seen.first.busy === "true",
    "the dialog in the click's frame: its header (no 保存), its page's place quiet", JSON.stringify(seen.first) + ` frame ${seen.dialogAt}`);
  t.check(seen.shown.length === 3 && seen.shown.every((frame) => frame.drawn && frame.look === "dark"), "the page swapped in once drawn, in the workbench's look: no frame of it shown before", JSON.stringify(seen.shown));
  await waitFor(t, async () => (await (await shownFrame(t))?.evaluate(() => document.documentElement.getAttribute("data-ge-save") === "saved").catch(() => false)) === true, 15000);
  await t.sleep(500);
  seen = await t.page.evaluate(() => window.__opening);
  t.check(seen.loads === 1 && await t.page.evaluate(() => document.querySelector(".pref-body")?.getAttribute("aria-busy") === "false" && !document.querySelector(".pref-loading")), "loaded once (the server's redirect to its page no second load), the loading line gone", `${seen.loads} loads`);
  await t.page.click(".pref-close");
  await dialogGone();

  // Opened again: the dialog at once, the page swapped in once drawn.
  const answered = t.page.waitForResponse((response) => response.url().endsWith("/__gallery/workspace/instructions"), { timeout: 30000 });
  await watchOpening();
  const answer = await (await answered).json().catch(() => null);
  seen = await watched();
  t.check(answer?.ok === true && seen.dialogAt <= 2 && seen.shown.length === 3 && seen.shown.every((frame) => frame.drawn && frame.look === "dark"), "opened again: the dialog at once, the page swapped in once drawn", `${JSON.stringify(answer)} frame ${seen.dialogAt} ${JSON.stringify(seen.shown)}`);
  await t.page.click(".pref-close");
  await dialogGone();

  // The answer held back 1.5 s: the loading line fades in meanwhile; closed while it waits, the answer opens nothing.
  await t.page.evaluate(() => {
    window.__realFetch ??= window.fetch;
    window.fetch = async (url, init) => {
      if (String(url).includes("/__gallery/workspace/instructions")) await new Promise((resolve) => setTimeout(resolve, 1500));
      return window.__realFetch(url, init);
    };
  });
  await watchOpening();
  await t.sleep(700);
  const waiting = await t.page.evaluate(() => ({ line: getComputedStyle(document.querySelector(".pref-loading")).opacity, frame: Boolean(document.querySelector(".pref-dialog iframe")) }));
  t.check(waiting.line === "1" && !waiting.frame, "while the server is asked, a quiet line after 0.3 s, no page loading yet", JSON.stringify(waiting));
  await t.page.click(".pref-close");
  await dialogGone();
  await t.sleep(1500);
  t.check(await t.page.evaluate(() => !document.querySelector(".pref-dialog")), "closed while it waited: the answer does not open it again");

  // An opening that fails (the local service gone): said, and the dialog closed.
  await t.page.evaluate(() => {
    window.fetch = (url, init) => (String(url).includes("/__gallery/workspace/instructions") ? Promise.reject(new TypeError("Failed to fetch")) : window.__realFetch(url, init));
  });
  await watchOpening();
  t.check(await waitFor(t, async () => /没有连上 Gallery 的本地服务/.test(await toastText(t)), 5000) && await dialogGone(), "a failed opening: said, the dialog closed", await toastText(t));
  await t.page.evaluate((key) => {
    window.fetch = window.__realFetch;
    localStorage.removeItem(key);
  }, KEY);
}

export async function writingPreferencesUnsaved(t, { openHome, settingsMenu, waitFor }) {
  await openHome(t);
  const helpers = { settingsMenu, waitFor };
  // In the studio's asset folder (~/.gallery/preferences/, its GALLERY_ASSETS_DIR).
  const file = "assets/preferences/通用写作.md";
  const asked = () => t.page.evaluate(() => {
    const box = document.querySelector(".dialog-overlay .dialog");
    return box ? { title: box.querySelector(".dialog-title")?.textContent, message: box.querySelector(".dialog-message")?.textContent, buttons: [...box.querySelectorAll(".dialog-btn")].map((button) => `${button.textContent}${button.classList.contains("danger") ? "!" : ""}`).join("|") } : null;
  });
  const pick = (label) => t.page.evaluate((label) => [...document.querySelectorAll(".dialog-overlay .dialog-btn")].find((button) => button.textContent === label).click(), label);
  const outside = async () => {
    const at = await t.page.evaluate(() => { const box = document.querySelector(".pref-dialog").getBoundingClientRect(); return { x: Math.max(4, box.left / 2), y: Math.max(4, box.top / 2) }; });
    await t.page.mouse.click(at.x, at.y);
  };

  await openPreferences(t, helpers);
  await outside();
  t.check(await waitFor(t, async () => !(await dialogOpen(t)), 3000) && !(await asked()), "nothing typed: a press outside closes it at once, nothing asked");

  // Typed into, then Esc from inside the text: the page takes the first (the block selected) and the next (the selection
  // cleared); the third is the dialog's: closed, what was typed in the file, nothing asked.
  await openPreferences(t, helpers);
  let frame = await shownFrame(t);
  await caretAtEnd(frame);
  await t.page.keyboard.type("Typed before closing.");
  let presses = 0;
  // The third Esc can flush to disk asynchronously. Never send a fourth while it is saving.
  for (; presses < 3 && (await dialogOpen(t)); presses++) {
    await t.page.keyboard.press("Escape");
    if (presses < 2) await t.sleep(300);
  }
  t.check(await waitFor(t, async () => !(await dialogOpen(t)), 5000) && presses === 3 && !(await asked()), "Esc from inside the text, once the page has no use for it: closed, nothing asked", `${presses} presses`);
  t.check(((await t.file(file)) ?? "").includes("Typed before closing."), "what was typed in the file", (await t.file(file))?.slice(0, 200));

  // A page whose edits cannot be written (its flush failing, as with the service gone): asked first, 继续编辑 the default.
  await openPreferences(t, helpers);
  frame = await shownFrame(t);
  await caretAtEnd(frame);
  await t.page.keyboard.type("Kept on the page.");
  await frame.evaluate(() => { window.__keptFlush = window.__galleryEditFlush; window.__galleryEditFlush = async () => "offline"; });
  await t.page.click(".pref-close");
  t.check(await waitFor(t, async () => (await asked())?.title === "写作偏好还没存好", 5000) && await dialogOpen(t), "its edits not written: asked first, still open", JSON.stringify(await asked()));
  t.check(JSON.stringify(await asked()) === JSON.stringify({ title: "写作偏好还没存好", message: "页面上还有修改没存进文件。现在关掉，这些修改就没了。", buttons: "继续编辑|不保存!" }), "its words and answers", JSON.stringify(await asked()));
  await pick("继续编辑");
  t.check(await waitFor(t, async () => !(await asked()), 3000) && await dialogOpen(t), "继续编辑: still open");
  await t.page.click(".pref-close");
  await waitFor(t, async () => Boolean(await asked()), 5000);
  await t.page.mouse.click(4, 4);
  t.check(await waitFor(t, async () => !(await asked()), 3000) && await dialogOpen(t), "a press outside the question: kept open, as 继续编辑");
  await frame.evaluate(() => { window.__galleryEditFlush = window.__keptFlush; });
  await t.page.click(".pref-close");
  t.check(await waitFor(t, async () => !(await dialogOpen(t)), 5000) && ((await t.file(file)) ?? "").includes("Kept on the page."), "written again: closed, what was typed in the file");
  // 不保存 with the service refusing its writes (every commit answered 503): what was typed left neither in the browser (the page's
  // crash buffer and the rest of gallery-edit:<page>:…, which it writes once more as it goes) nor sent when it is opened again.
  await openPreferences(t, helpers);
  frame = await shownFrame(t);
  const refused = (request) => (request.method() === "POST" && request.url().includes("/__gallery/edit/commit")
    ? request.respond({ status: 503, contentType: "application/json", body: JSON.stringify({ ok: false, reason: "closing" }) })
    : request.continue());
  await t.page.setRequestInterception(true);
  t.page.on("request", refused);
  try {
    await caretAtEnd(frame);
    await t.page.keyboard.type("Thrown away.");
    await t.sleep(1500); // its autosave tried, refused
    await t.page.click(".pref-close");
    t.check(await waitFor(t, async () => Boolean(await asked()), 15000), "its writes refused: asked", JSON.stringify(await asked()));
    await pick("不保存");
    t.check(await waitFor(t, async () => !(await dialogOpen(t)), 5000), "不保存 closes it");
    await t.sleep(500);
  } finally {
    t.page.off("request", refused);
    await t.page.setRequestInterception(false);
  }
  const errors = t.takeErrors().filter((text) => !/status of 503/.test(text));
  t.check(errors.length === 0, "no error but the refused writes'", errors.join(" | "));
  const kept = await t.page.evaluate(() => [localStorage, sessionStorage].flatMap((area) => Object.keys(area).filter((key) => /(gallery|report)-edit:/.test(key) && /Thrown/.test(area.getItem(key) ?? ""))));
  t.check(kept.length === 0, "不保存: nothing of what was typed left in the browser", kept.join(", "));
  await openPreferences(t, helpers);
  frame = await shownFrame(t);
  await t.sleep(2500);
  const onPage = await frame.evaluate(() => document.querySelector("main")?.textContent.includes("Thrown away."));
  t.check(!onPage && !((await t.file(file)) ?? "").includes("Thrown away."), "opened again: what 不保存 threw away neither on the page nor in the file", `${onPage} ${(await t.file(file))?.slice(0, 200)}`);
  await t.page.click(".pref-close");
  await waitFor(t, async () => !(await dialogOpen(t)), 5000);
}

// ---------- a first start of the scenario's own ----------

// `studio`: fresh-start.mjs asideStudio(t), for a scenario that wants `mine` its 我的文档 as a first start makes it.
const startUnified = async (t, mine, studio = null) => {
  await t.page.goto("about:blank").catch(() => {});
  await t.restart({ env: { GALLERY_DEFAULT_WORKSPACE: mine, GALLERY_FOLDER_PICKER: "cancel" }, between: studio?.aside });
};
const openUnified = async (t) => {
  await t.page.goto(t.home(), { waitUntil: "load" });
  await t.page.waitForSelector(".sec-head[data-folder], .sb-no-folders", { timeout: 20000 });
  await t.sleep(300);
};
const endUnified = async (t, folders, studio = null) => {
  await t.page.goto("about:blank").catch(() => {});
  for (const name of ["data/workspace", "data/settings.json", "data/workbench.json", "data/workbench.lock", "data/hints.json", "data/blocks.json", "data/pages", "data/trash", "assets"]) {
    await fs.rm(path.join(t.root, name), { recursive: true, force: true, maxRetries: 5 });
  }
  for (const folder of folders) await fs.rm(folder, { recursive: true, force: true, maxRetries: 5 });
  await t.restart({
    between: async () => { // no server now: the records of the 写作偏好, open while one ran, can go
      await fs.rm(path.join(t.root, "data", "writing-preferences"), { recursive: true, force: true, maxRetries: 5 });
      await studio?.back();
    },
  });
};
// The workbench's theme picked ("light", "dark"; null: the system's, as the other scenarios have it), the home opened again: the
// pictures in the look they are named by, whatever the system's is.
const THEME = "gallery/workbench:theme";
const setTheme = async (t, theme) => {
  if (!t.page.url().startsWith("http")) await openUnified(t); // its storage the home's
  await t.page.evaluate((key, theme) => { if (theme) localStorage.setItem(key, JSON.stringify(theme)); else localStorage.removeItem(key); }, THEME, theme);
  await openUnified(t);
};
const forgetTheme = (t) => t.page.evaluate((key) => localStorage.removeItem(key), THEME).catch(() => {});

export async function writingPreferencesFile(t, { settingsMenu, waitFor, toastText }) {
  const mine = path.join(t.root, "mydocs-5ae-prefs");
  const helpers = { settingsMenu, waitFor };
  try {
    await startUnified(t, mine);
    await setTheme(t, "light");
    const answer = await openPreferences(t, helpers);
    const file = "assets/preferences/通用写作.md";
    t.check(answer?.url?.startsWith(`/~${PROJECT}/preference?id=`) && Boolean(await t.file(file)) && !(await exists(path.join(t.root, "assets", "preferences", ".pages"))),
      "the page of ~/.gallery/preferences/通用写作.md, no .pages/ beside it", JSON.stringify(answer));
    let frame = await shownFrame(t);
    await t.sleep(400);
    await shot(t, "preferences-before-light");
    await caretAtEnd(frame, "一个小节只讲一件事");
    await t.page.keyboard.type("先写结论，再写依据。");
    t.check(await waitFor(t, async () => /就不要写成长段落。先写结论，再写依据。\n/.test((await t.file(file)) ?? ""), 15000), "typed into: ~/.gallery/preferences/通用写作.md written as it is typed");
    await t.sleep(300);
    await shot(t, "preferences-after-light");
    t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".pref-save")))) && !(await toastText(t)), "no 保存, nothing said");
    // An Agent's write while it is open: shown, no review.
    const agentWrote = (await t.file(file)).replace("## 句子", "## 句子\n\n- Agent 加的一条：数字写全称。");
    await fs.writeFile(path.join(t.root, file), agentWrote);
    t.check(await waitFor(t, () => frame.evaluate(() => document.body.textContent.includes("Agent 加的一条：数字写全称。")).catch(() => false), 15000) && !(await frame.evaluate(() => Boolean(document.querySelector(".ge-panel, .ge-review, [data-ge-review]")))),
      "an Agent's write shown as it comes, no review");
    // The title names the file once the tab is left: a new tab, then back.
    await retitle(t, frame, "团队写作");
    await waitFor(t, async () => (await tabNames(t)).includes("团队写作"), 5000);
    await t.page.click(".pref-close");
    t.check(await waitFor(t, async () => Boolean(await t.file("assets/preferences/团队写作.md")) && !(await t.file(file)), 8000), "closed: ~/.gallery/preferences/团队写作.md, the same file renamed", JSON.stringify(await fs.readdir(path.join(t.root, "assets", "preferences"))));
    // Written once the file is renamed (its runtime told, its heading written): waited for.
    const ordered = async () => JSON.parse((await t.file("data/settings.json")) ?? "{}").preferences?.order?.[0] === "preferences/团队写作.md";
    t.check(await waitFor(t, ordered, 5000), "its order in the data folder's settings.json follows", await t.file("data/settings.json"));
    const list = JSON.parse(t.gallery("preferences", "list", "--json"));
    t.check(list.length === 1 && list[0].id === "preferences/团队写作.md" && list[0].name === "团队写作", "gallery preferences list says it", JSON.stringify(list));
    // Opened by itself (gallery open, 单独打开文件…): refused, the dialog named (no runtime of its own beside the dialog's).
    let alone = "";
    try { alone = t.gallery("open", path.join(t.root, "assets", "preferences", "团队写作.md"), "--no-browser"); } catch (error) { alone = String(error.message); }
    t.check(alone.includes("这是写作偏好的文件") && !alone.includes("/generated/"), "a preference's file opened by itself: refused, the dialog named", alone);
    // Dark: the dialog and its page.
    await setTheme(t, "dark");
    await openPreferences(t, helpers);
    frame = await shownFrame(t);
    t.check(await waitFor(t, () => frame.evaluate(() => document.documentElement.dataset.docTheme === "dark"), 5000), "the page in the workbench's look (dark)");
    await t.sleep(400);
    await shot(t, "preferences-dark");
    await t.page.click(".pref-close");
  } finally {
    await forgetTheme(t);
    await endUnified(t, [mine]);
  }
}

export async function folderImportDialog(t, { waitFor, sideColumnMenu, toastText, workbenchPost }) {
  const mine = path.join(t.root, "mydocs-5ae-import");
  const other = path.join(t.root, "notes-5ae-import");
  const sources = path.join(t.root, "sources-5ae-import");
  await write(path.join(other, "a.md"), "# A\n");
  await write(path.join(other, "项目", "计划.md"), "# 计划\n");
  const notes = await write(path.join(sources, "周报.md"), "# 周报\n\n先写结论。\n\n![dot.png](dot.png)\n\n- 第一项\n- 第二项\n");
  const dot = await write(path.join(sources, "dot.png"), PNG);
  const studio = asideStudio(t); // the studio's registration put aside: `mine` its 我的文档, as a first start makes it
  try {
    await startUnified(t, mine, studio);
    await setTheme(t, "light");
    const mineId = JSON.parse((await t.file("data/settings.json")) ?? "{}").defaultFolder?.id;
    const added = { root: other, id: null };
    t.check((await addByCommand(t, workbenchPost, added, mineId)).status === 200, "the folder added");
    const otherId = added.id;
    await openUnified(t);
    t.check(Boolean(mineId) && Boolean(otherId) && await waitFor(t, () => t.page.evaluate((otherId) => Boolean(document.querySelector(`.sec-head[data-folder="${otherId}"]`)), otherId), 10000), "我的文档 and the folder added, each a column", `${mineId} ${otherId}`);

    // The column's ＋ menu (MF-17: 新建 and 导入 are its, not the ···'s): 导入 after 新建文件夹. A real click (not a
    // synthetic .click()): a document open elsewhere may still hold focus in its iframe, and Escape's window
    // listener never sees the key unless a real click first takes focus back to the top document.
    const plusMenu = async (selector, label = null) => {
      await t.page.hover(selector);
      await t.page.click(`${selector} .row-act[aria-label="在这个文件夹里新建文档"]`);
      await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
      const labels = await t.page.evaluate(() => [...document.querySelectorAll(".menu .mi-label")].map((node) => node.textContent));
      if (label) await t.page.evaluate((label) => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label).click(), label);
      else await t.press("Escape");
      await t.sleep(250);
      return labels;
    };
    const head = `.sec-head[data-folder="${otherId}"]`;
    const labels = await plusMenu(head);
    t.check(labels.indexOf("导入为 Gallery 文档…") === labels.indexOf("新建文件夹") + 1, "the column's ＋ menu: 导入为 Gallery 文档… after 新建文件夹", JSON.stringify(labels));
    t.check(!(await sideColumnMenu(t, otherId)).some((label) => /导入|新建/.test(label)), "the column's ··· menu: no 导入, no 新建");
    await plusMenu(head, "导入为 Gallery 文档…");
    await t.page.waitForSelector(".xf-import", { timeout: 5000 });
    const dialog = () => t.page.evaluate(() => {
      const box = document.querySelector(".xf-import");
      const pick = box?.querySelector(".xf-where");
      return box ? {
        where: box.querySelector(".xf-where-pick")?.innerText.replace(/\s+/g, "") ?? null, folder: pick?.dataset.folder ?? null,
        note: box.querySelector(".xf-import-note")?.textContent ?? null,
        lines: [...box.querySelectorAll("[role=button]")].filter((node) => getComputedStyle(node).borderTopWidth !== "0px" && !node.classList.contains("xf-drop")).length,
        select: Boolean(box.querySelector("select")),
      } : null;
    });
    let now = await dialog();
    t.check(now?.where === "导入到notes-5ae-import" && now.folder === otherId && /Gallery 文档/.test(now.note) && now.lines === 0 && !now.select, "导入到 the folder, a Gallery document each, no border, no browser dropdown", JSON.stringify(now));
    await t.sleep(300);
    await shot(t, "import-dialog-light");
    // 导入到's menu: a Gallery menu, 我的文档 first, then the others; picking one changes where.
    await t.page.click(".xf-where");
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    const places = await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item .mi-label")].map((node) => node.textContent));
    t.check(JSON.stringify(places) === JSON.stringify(["我的文档", "notes-5ae-import"]), "导入到's menu: 我的文档 first, then the others", JSON.stringify(places));
    await shot(t, "import-dialog-menu-light");
    await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "我的文档").click());
    t.check(await waitFor(t, async () => (await dialog())?.folder === mineId, 3000), "picked: 导入到 我的文档", JSON.stringify(await dialog()));
    await t.page.click(".xf-where");
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "notes-5ae-import").click());
    await waitFor(t, async () => (await dialog())?.folder === otherId, 3000);

    // The files chosen (a Markdown file and its picture): a Gallery document of one .html in the folder, its picture beside it.
    const [chooser] = await Promise.all([t.page.waitForFileChooser({ timeout: 5000 }), t.page.evaluate(() => document.querySelector(".xf-choose").click())]);
    await chooser.accept([notes, dot]);
    const made = path.join(other, "周报.html");
    t.check(await waitFor(t, () => exists(made), 30000), "made: 周报.html in the folder");
    const text = (await fs.readFile(made, "utf8").catch(() => "")) ?? "";
    t.check(/<meta name="gallery:format" content="1">/.test(text) && /<meta name="gallery:id" content="[0-9a-f-]{36}">/.test(text) && /<meta name="description" content="导入自 周报\.md">/.test(text), "a Gallery document: gallery:format, a new gallery:id, 导入自", text.slice(0, 400));
    // (The document is made first, its pictures copied after it, before the route answers.)
    await waitFor(t, async () => (await fs.readdir(path.join(other, "assets")).catch(() => [])).length > 0, 15000);
    const [picture] = await fs.readdir(path.join(other, "assets")).catch(() => []);
    t.check(Boolean(picture) && text.includes(`src="assets/${picture}"`), "its picture in assets/ beside it", String(picture));
    const row = `.section[data-folder="${otherId}"] .row.folder-doc[data-path="周报.html"]`;
    t.check(await waitFor(t, () => t.page.evaluate((row) => document.querySelector(row)?.getAttribute("aria-current") === "page", row), 15000), "its row listed in the folder's column and opened");
    t.check(await waitFor(t, async () => /已成功导入/.test(await toastText(t)), 10000), "said", await toastText(t));
    // (A Markdown file is made a document on its page's own view: its big title marked where its words came from, its picture the
    // document's own, drawn from assets/.)
    t.check(/<h1 class="doc-title" data-md-title="heading">周报<\/h1>/.test(text), "its big title marked as the heading's words", text.slice(text.indexOf("<main"), text.indexOf("<main") + 300));
    t.check(await waitFor(t, async () => {
      for (const frame of t.page.frames()) {
        const shown = await frame.evaluate(() => {
          const image = document.querySelector("main img");
          return Boolean(image) && image.complete && image.naturalWidth > 0 && /assets\//.test(image.currentSrc);
        }).catch(() => false);
        if (shown) return true;
      }
      return false;
    }, 15000), "its page draws the picture from assets/");
    if (SHOTS) { // its page drawn first
      await waitFor(t, async () => {
        for (const frame of t.page.frames()) if (await frame.evaluate(() => Boolean(document.body?.textContent.includes("先写结论。"))).catch(() => false)) return true;
        return false;
      }, 15000);
      await t.sleep(400);
    }
    await shot(t, "import-after-sidebar-light");

    // A folder row's menu: 导入为 Gallery 文档… after 新建文件夹, into that folder; again the same file: " 2".
    const folderRow = `.section[data-folder="${otherId}"] .row.folder-dir[data-path="项目"]`;
    await t.page.waitForSelector(folderRow, { timeout: 10000 });
    const at = await t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; }, folderRow);
    const rowLabels = await plusMenu(folderRow);
    t.check(rowLabels.indexOf("导入为 Gallery 文档…") === rowLabels.indexOf("新建文件夹") + 1, "a folder row's ＋ menu: 导入为 Gallery 文档… after 新建文件夹", JSON.stringify(rowLabels));
    await plusMenu(folderRow, "导入为 Gallery 文档…");
    await t.page.waitForSelector(".xf-import", { timeout: 5000 });
    now = await dialog();
    t.check(now?.where === "导入到notes-5ae-import/项目" && now.folder === otherId, "导入到 that folder", JSON.stringify(now));
    for (let round = 0; round < 2; round++) {
      if (round) {
        await plusMenu(folderRow, "导入为 Gallery 文档…");
        await t.page.waitForSelector(".xf-import", { timeout: 5000 });
      }
      const [again] = await Promise.all([t.page.waitForFileChooser({ timeout: 5000 }), t.page.evaluate(() => document.querySelector(".xf-choose").click())]);
      await again.accept([notes]);
      await waitFor(t, () => exists(path.join(other, "项目", round ? "周报 2.html" : "周报.html")), 30000);
    }
    t.check(JSON.stringify((await fs.readdir(path.join(other, "项目"))).sort()) === JSON.stringify(["周报 2.html", "周报.html", "计划.md"]), "in that folder; the name taken: 周报 2.html", JSON.stringify(await fs.readdir(path.join(other, "项目"))));
    t.check(await waitFor(t, () => t.page.evaluate((otherId) => Boolean(document.querySelector(`.section[data-folder="${otherId}"] .row.folder-doc[data-path="项目/周报 2.html"]`)), otherId), 15000), "listed under it, opened");

    // The sidebar's blank right-clicked › 导入为 Gallery 文档… (设置 › 导入 until 2026-12-17): into 我的文档.
    t.check(await blankMenuPick(t, "导入为 Gallery 文档…"), "the sidebar's blank: 导入为 Gallery 文档…");
    await t.page.waitForSelector(".xf-import", { timeout: 5000 });
    now = await dialog();
    t.check(now?.where === "导入到我的文档" && now.folder === mineId, "the blank's 导入为 Gallery 文档…: 导入到 我的文档", JSON.stringify(now));
    const [home] = await Promise.all([t.page.waitForFileChooser({ timeout: 5000 }), t.page.evaluate(() => document.querySelector(".xf-choose").click())]);
    await home.accept([notes]);
    t.check(await waitFor(t, () => exists(path.join(mine, "周报.html")), 30000), "made in 我的文档");

    // Dark: the dialog.
    await setTheme(t, "dark");
    await plusMenu(head, "导入为 Gallery 文档…");
    await t.page.waitForSelector(".xf-import", { timeout: 5000 });
    await t.sleep(300);
    await shot(t, "import-dialog-dark");
    await t.press("Escape");
  } finally {
    await forgetTheme(t);
    await endUnified(t, [mine, other, sources], studio);
  }
}
