import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// A YAML on the text surface (MF-8 of the multi-format work; docs/folders.md "Plain text"):
//   - folderYamlEdit: a .yaml with a byte-order mark, CRLF, comments and an anchor edits (no 只读; 查找 and 大纲 on the top bar,
//     历史版本 in 更多), a .txt's page asks for none of the YAML page's module; typed in, saved keeping the mark, every CRLF and
//     comment; 大纲 opens the outline at the right (its keys, `*svc` an alias as a reference), a row clicked puts the caret on its
//     line, the caret's row marked; a space typed before a key: its syntax error marked in the text and the gutter, 1 处语法错误 on
//     the top bar going to it, the words on hover; taken away, all gone; 历史版本's 恢复 putting the first version's bytes back and
//     the toast's 撤销 the restore undone;
//   - folderYamlConflict: another program's write while an input method composes (a key put above the others: an append alone
//     is put into the editor with no card since MF-3's review): the editor not reset, the conflict card,
//     载入磁盘上的版本 (the outline the file's then), the kept card's 找回 (the reader's words back, saved, the outline theirs):
//     no word lost; an outline of bytes the page no longer holds never shown;
//   - folderYamlBudget: a YAML of 60,000 nodes edits, its outline says why there is none and nothing is marked; one nested 120
//     levels the same;
//   - folderYamlTab (MF-8's review): Tab in a YAML's indentation spaces to the next stop of two columns, Shift+Tab two less, Tab
//     with a selection its lines two more, never a tab in the file; a .txt's Tab a tab; the outline the reader scrolled stays
//     where it is when another program writes and the answer comes (rows the same not drawn again; a new row drawn, the panel
//     where it was), the caret moved to a row out of sight scrolls it; 大纲 opened while the first outline (asked without rows) is
//     held on its way: its rows asked again and drawn;
//   - folderYamlKept (MF-8's recheck): the words a page left unsaved put back and saved while its YAML module is held, another
//     program's rewrite and the reader's typing then kept when it comes; the module refused: the page ready, the words put back.
// GALLERY_MF8_SHOTS=<folder> takes the pictures (the outline and a problem, its words on hover, the conflict, the budget, Tab).

const SHOTS = process.env.GALLERY_MF8_SHOTS ?? "";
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
// The frame of folder `folder`'s text page of `name` (its title), its editor drawn; null when none comes in time.
async function textFrame(t, waitFor, folder, name, timeout = 15000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const each of t.page.frames()) {
      if (!each.url().includes(`/~${folder.id}/generated/`) || each.isDetached()) continue;
      if (await each.evaluate((name) => document.title === name && document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector("[data-tv-editor] .cm-content")), name).catch(() => false)) found = each;
    }
    return Boolean(found);
  }, timeout);
  return found;
}
const editorText = (frame) => frame.evaluate(() => [...document.querySelectorAll(".cm-content .cm-line")].map((line) => line.textContent).join("\n"));
// The caret put at line `line`, column `column` (0-based) by the keys: Ctrl+Home, the arrows down (the column stays 0: Home in an
// indented line goes to its indentation first, CodeMirror's), then right.
async function caretAt(t, frame, line, column) {
  await frame.focus(".cm-content");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("Home");
  await t.page.keyboard.up("Control");
  for (let at = 0; at < line; at++) await t.page.keyboard.press("ArrowDown");
  for (let at = 0; at < column; at++) await t.page.keyboard.press("ArrowRight");
  await t.sleep(60);
}
// The line (1-based) the caret is on: the drawn line holding the selection's focus (a file of a screen: every line drawn).
const caretLine = (frame) => frame.evaluate(() => {
  const node = getSelection()?.focusNode;
  const line = (node?.nodeType === 1 ? node : node?.parentElement)?.closest(".cm-line");
  return line ? [...document.querySelectorAll(".cm-content .cm-line")].indexOf(line) + 1 : 0;
});
const conflictKind = (frame) => frame.evaluate(() => [...document.querySelectorAll(".tv-conflicts .ge-conflict")].map((node) => node.dataset.tvCard).join(",")).catch(() => "");
const pressCard = (frame, words) => frame.evaluate((words) => [...document.querySelectorAll(".tv-conflicts .ge-btn")].find((node) => node.textContent === words)?.click() ?? false, words);
const tools = (t) => t.page.evaluate(() => [...document.querySelectorAll(".topbar .tb-data-tool")].map((node) => ({ id: node.dataset.tool, label: node.getAttribute("aria-label"), on: node.classList.contains("on"), badge: node.querySelector(".tb-data-badge")?.textContent ?? null })));
const pressTool = (t, id) => t.page.evaluate((id) => {
  const button = document.querySelector(`.topbar .tb-data-tool[data-tool="${id}"]`);
  button?.click();
  return Boolean(button);
}, id);
// The outline as the page draws it: { shown, head, said, rows: [[depth, words, now]] }.
const outlineOf = (frame) => frame.evaluate(() => {
  const panel = document.querySelector("[data-tv-outline]");
  return {
    shown: Boolean(panel && !panel.hidden && panel.getBoundingClientRect().width > 0),
    said: panel?.querySelector(".tv-ol-said")?.textContent ?? null,
    rows: [...(panel?.querySelectorAll(".tv-ol-row") ?? [])].map((row) => [Number(row.dataset.depth), row.textContent.trim(), row.classList.contains("now")]),
  };
});
const marks = (frame) => frame.evaluate(() => ({ ranges: document.querySelectorAll(".cm-lintRange-error").length, gutter: document.querySelectorAll(".cm-lint-marker-error").length }));

// Folder `name` of these files registered and the workbench opened on it: { folder, root, open(name) }.
async function textFolder(t, { openHome, waitFor, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  for (const [relative, text] of Object.entries(files)) await write(path.join(root, relative), text);
  const folder = { root, id: null, state: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, Object.keys(files)[0]), { timeout: 10000 });
  const open = async (relative) => {
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, relative));
    return textFrame(t, waitFor, folder, path.posix.basename(relative));
  };
  return { folder, root, open };
}

const BOM = String.fromCharCode(0xfeff);
const LINES = ["# 服务配置", "service: &svc", "  name: checkout   # 名字", "  ports:", "    - 8080", "    - 8443", "env:", "  LOG_LEVEL: info", "copy: *svc", ""];
const ORIGINAL = BOM + LINES.join("\r\n");

export async function folderYamlEdit(t, { openHome, waitFor, workbenchPost, dialogTitle }) {
  const { root, open } = await textFolder(t, { openHome, waitFor, workbenchPost }, "conf", { "app.yaml": ORIGINAL, "说明.txt": "一行\n" });
  const file = path.join(root, "app.yaml");
  const bytes = () => fs.readFile(file, "utf8");
  const saved = (expected, what, ms = 8000) => waitFor(t, async () => (await bytes()) === expected, ms).then(async (ok) => t.check(ok, what, JSON.stringify(await bytes())));
  const asked = [];
  const listen = (request) => asked.push(new URL(request.url()).pathname);
  t.page.on("request", listen);
  t.check(Boolean(await open("说明.txt")), "the .txt's page");
  await t.sleep(400);
  t.check(!asked.some((pathname) => pathname.endsWith("/text-view/yaml.mjs") || pathname.includes("lang-yaml")), "a .txt's page asks for nothing of a YAML's", JSON.stringify(asked.filter((each) => /yaml/.test(each))));
  const frame = await open("app.yaml");
  t.check(Boolean(frame), "its page shows");
  if (!frame) return;
  t.check(await waitFor(t, () => asked.some((pathname) => pathname.endsWith("/text-view/yaml.mjs")), 8000), "a YAML's page: its module");
  t.page.off("request", listen);
  t.check((await editorText(frame)) === LINES.join("\n"), "its text without the mark, a line each", await editorText(frame));
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".cm-content .cm-line span[class]").length > 0 && Boolean(document.querySelector(".cm-gutter-lint"))), 8000), "read as YAML (its marks), the gutter of problems");
  t.check((await frame.evaluate(() => document.querySelector(".cm-content").getAttribute("aria-readonly"))) !== "true", "it edits");
  const bar = await t.page.evaluate(() => ({ readonly: document.querySelector(".topbar .tb-readonly")?.textContent ?? "" }));
  t.check(!bar.readonly, "no 只读", JSON.stringify(bar));
  t.check(await waitFor(t, async () => JSON.stringify((await tools(t)).map(({ id }) => id)) === JSON.stringify(["search", "view", "outline"]), 6000), "查找, 显示 (MF-9) and 大纲 on the top bar, no problem", JSON.stringify(await tools(t)));
  await t.page.click('.tb-right [aria-label="操作"]');
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  const items = await t.page.evaluate(() => [...document.querySelectorAll(".menu .mi-label")].map((node) => node.textContent));
  t.check(items.join() === "复制内容,复制路径,复制引用给 Agent,历史版本,在文件夹中显示,在外部编辑器中打开,转换为", "YAML actions: copy, reference, history, file, conversion and external editor", JSON.stringify(items));
  await t.press("Escape");

  // Typed at a value: saved, the mark, every CRLF and every comment kept.
  await caretAt(t, frame, 2, 16);
  await t.page.keyboard.type("-v2");
  const typed = [...LINES];
  typed[2] = "  name: checkout-v2   # 名字";
  await saved(BOM + typed.join("\r\n"), "typed: saved, the mark, CRLF and the comments kept");

  // 大纲: the outline at the right, its keys; a row clicked, the caret on its line; the caret's row marked.
  t.check(await pressTool(t, "outline"), "大纲 pressed");
  t.check(await waitFor(t, async () => (await outlineOf(frame)).rows.length === 8, 8000), "the outline shown, a row a key and an item", JSON.stringify(await outlineOf(frame)));
  const outline = await outlineOf(frame);
  t.check(outline.shown && JSON.stringify(outline.rows.map(([depth, words]) => [depth, words])) === JSON.stringify([[0, "service&svc"], [1, "namecheckout-v2"], [1, "ports"], [2, "-8080"], [2, "-8443"], [0, "env"], [1, "LOG_LEVELinfo"], [0, "copy*svc"]]), "keys and items, &svc an anchor, *svc a reference", JSON.stringify(outline));
  t.check((await tools(t)).find(({ id }) => id === "outline")?.on === true, "大纲 on");
  await frame.evaluate(() => [...document.querySelectorAll(".tv-ol-row")].find((row) => row.textContent.trim() === "env").click());
  t.check(await waitFor(t, async () => (await caretLine(frame)) === 7, 4000), "env clicked: the caret on its line", String(await caretLine(frame)));
  t.check(await waitFor(t, async () => (await outlineOf(frame)).rows.find(([, , now]) => now)?.[1] === "env", 4000), "its row marked", JSON.stringify(await outlineOf(frame)));
  await t.page.keyboard.press("ArrowUp");
  await t.page.keyboard.press("ArrowUp");
  t.check(await waitFor(t, async () => (await outlineOf(frame)).rows.find(([, , now]) => now)?.[1] === "-8080", 4000), "the caret moved up two lines, to the start of an item's line: that item marked", JSON.stringify(await outlineOf(frame)));

  // A space before env: its syntax error marked, 1 处语法错误 going to it; taken away, all gone.
  await caretAt(t, frame, 6, 0);
  await t.page.keyboard.type(" ");
  const broken = [...typed];
  broken[6] = " env:";
  await saved(BOM + broken.join("\r\n"), "the space saved");
  t.check(await waitFor(t, async () => (await marks(frame)).ranges > 0 && (await marks(frame)).gutter > 0, 8000), "its error marked in the text and the gutter", JSON.stringify(await marks(frame)));
  const problems = (await tools(t)).find(({ id }) => id === "problems");
  t.check(problems?.label === "1 处语法错误" && problems?.badge === "1", "1 处语法错误 on the top bar", JSON.stringify(await tools(t)));
  await caretAt(t, frame, 0, 0);
  await pressTool(t, "problems");
  t.check(await waitFor(t, async () => (await caretLine(frame)) === 7, 4000), "pressed: the caret at the error", String(await caretLine(frame)));
  const range = await frame.evaluate(() => {
    const box = document.querySelector(".cm-lintRange-error")?.getBoundingClientRect();
    return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
  });
  const frameBox = await (await frame.frameElement()).boundingBox();
  if (range && frameBox) {
    await t.page.mouse.move(frameBox.x + range.x, frameBox.y + range.y);
    t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".cm-tooltip-hover .tv-problem-said, .cm-tooltip-lint .tv-problem-said")?.textContent ?? "").then((words) => words.includes("缩进不对")), 4000), "its words on hover");
    const where = await frame.evaluate(() => ({ text: document.querySelector(".tv-problem-where")?.textContent ?? "", tip: document.querySelector(".tv-problem-where")?.title ?? "" }));
    t.check(where.text === "第 7 行，第 1 列 · BAD_INDENT", "where it is and its code, the package's English not beside them (MF-8's review)", JSON.stringify(where));
    t.check(/[a-z]/i.test(where.tip) && !/\p{Script=Han}/u.test(where.tip), "the package's English in the line's tip", JSON.stringify(where));
    await shot(t, "1-yaml-outline-problem");
  } else t.check(false, "its error drawn where the pointer can go", JSON.stringify({ range, frameBox }));
  await t.page.mouse.move(5, 600);
  await caretAt(t, frame, 6, 1);
  await t.page.keyboard.press("Backspace");
  await saved(BOM + typed.join("\r\n"), "taken away: saved");
  t.check(await waitFor(t, async () => (await marks(frame)).ranges === 0 && (await marks(frame)).gutter === 0 && !(await tools(t)).some(({ id }) => id === "problems"), 8000), "no mark, no 语法错误", JSON.stringify({ marks: await marks(frame), tools: await tools(t) }));

  // 历史版本's 恢复: the first version's bytes back, the editor and the outline showing it; the toast's 撤销: the restore undone.
  await t.sleep(400);
  await t.page.click('.tb-right [aria-label="操作"]');
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "历史版本").click());
  await t.page.waitForSelector(".hist-dialog .hist-item", { timeout: 10000 });
  await t.sleep(300);
  const listed = await t.page.evaluate(() => [...document.querySelectorAll(".hist-item")].map((node) => node.dataset.id));
  t.check(listed.length >= 3, "its versions listed", String(listed.length));
  await t.page.click(`.hist-item[data-id="${listed.at(-1)}"]`);
  await t.page.click(".hist-restore");
  t.check((await dialogTitle(t)) === "恢复到这一版？", "it asks first", await dialogTitle(t));
  await t.page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-btn")].find((node) => node.textContent === "恢复").click());
  await saved(ORIGINAL, "恢复: the first version's bytes, byte for byte");
  t.check(await waitFor(t, async () => (await editorText(frame)) === LINES.join("\n"), 10000), "the editor shows it", await editorText(frame));
  t.check(await waitFor(t, async () => (await outlineOf(frame)).rows.some(([, words]) => words === "namecheckout"), 8000), "the outline the restored text's", JSON.stringify(await outlineOf(frame)));
  t.check(await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".toast button")].some((node) => node.textContent === "撤销")), 6000), "the toast offers 撤销");
  await t.page.evaluate(() => [...document.querySelectorAll(".toast button")].find((node) => node.textContent === "撤销").click());
  await saved(BOM + typed.join("\r\n"), "撤销: the text before the restore back");
  t.check(await waitFor(t, async () => (await editorText(frame)) === typed.join("\n"), 10000), "the editor shows it", await editorText(frame));
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderYamlConflict(t, { openHome, waitFor, workbenchPost }) {
  const { root, open } = await textFolder(t, { openHome, waitFor, workbenchPost }, "deploy", { "部署.yaml": "name: web\nsteps:\n  - build\n" });
  const file = path.join(root, "部署.yaml");
  const bytes = () => fs.readFile(file, "utf8");
  const frame = await open("部署.yaml");
  t.check(Boolean(frame), "its page shows");
  if (!frame) return;
  await pressTool(t, "outline");
  t.check(await waitFor(t, async () => (await outlineOf(frame)).rows.length === 3, 8000), "its outline", JSON.stringify(await outlineOf(frame)));
  const client = await t.page.createCDPSession();
  // An input method composing at the item's end while another program adds a key above the others and changes that item too (an
  // append alone is merged into the editor, no card, since MF-3's review; a write of lines the reader did not change too, since the
  // LaTeX acceptance's merge by lines): the editor not reset (D11).
  await caretAt(t, frame, 2, 9);
  await client.send("Input.imeSetComposition", { text: "z", selectionStart: 1, selectionEnd: 1 });
  await client.send("Input.imeSetComposition", { text: "zhong", selectionStart: 5, selectionEnd: 5 });
  await fs.writeFile(file, "owner: 外部\nname: web\nsteps:\n  - build2\n");
  await t.sleep(2500);
  t.check((await editorText(frame)) === "name: web\nsteps:\n  - buildzhong\n", "composing: not reset", await editorText(frame));
  t.check(!(await outlineOf(frame)).rows.some(([, words]) => words.startsWith("owner")), "the outline of the file's new bytes not shown under unsent words", JSON.stringify(await outlineOf(frame)));
  await client.send("Input.insertText", { text: "中" });
  t.check(await waitFor(t, async () => (await conflictKind(frame)) === "changed", 8000), "the conflict card", await conflictKind(frame));
  t.check((await editorText(frame)) === "name: web\nsteps:\n  - build中\n", "the reader's word kept", await editorText(frame));
  t.check((await bytes()) === "owner: 外部\nname: web\nsteps:\n  - build2\n", "the file the other program's");
  await t.page.mouse.move(5, 5);
  await shot(t, "2-yaml-conflict");
  await pressCard(frame, "载入磁盘上的版本");
  t.check(await waitFor(t, async () => (await editorText(frame)) === "owner: 外部\nname: web\nsteps:\n  - build2\n", 8000), "载入磁盘上的版本: the file's text", await editorText(frame));
  t.check(await waitFor(t, async () => (await outlineOf(frame)).rows.some(([, words]) => words === "owner外部"), 8000), "the outline the file's now", JSON.stringify(await outlineOf(frame)));
  t.check(await waitFor(t, async () => (await conflictKind(frame)) === "kept", 4000), "the kept card offers the reader's", await conflictKind(frame));
  await pressCard(frame, "找回");
  t.check(await waitFor(t, async () => (await bytes()) === "name: web\nsteps:\n  - build中\n", 8000), "找回: the reader's words back, saved", JSON.stringify(await bytes()));
  t.check(await waitFor(t, async () => JSON.stringify((await outlineOf(frame)).rows.map(([, words]) => words)) === JSON.stringify(["nameweb", "steps", "-build中"]), 8000), "the outline the reader's text's", JSON.stringify(await outlineOf(frame)));
  await client.detach();
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderYamlBudget(t, { openHome, waitFor, workbenchPost }) {
  const many = Array.from({ length: 30_000 }, (_, at) => `key${at}: value ${at}`).join("\n") + "\n";
  const deep = Array.from({ length: 120 }, (_, at) => `${" ".repeat(at)}k${at}:`).join("\n") + " end\n";
  const { root, open } = await textFolder(t, { openHome, waitFor, workbenchPost }, "big", { "many.yaml": many, "deep.yaml": deep });
  let asks = 0;
  const listen = (request) => {
    if (request.url().includes("/__gallery/folder/text-outline")) asks++;
  };
  t.page.on("request", listen);
  const frame = await open("many.yaml");
  t.check(Boolean(frame), "a YAML of 60,000 nodes shows");
  if (!frame) return;
  await pressTool(t, "outline");
  t.check(await waitFor(t, async () => /超过 5 万个节点/.test((await outlineOf(frame)).said ?? ""), 10000), "its outline says why there is none", JSON.stringify(await outlineOf(frame)));
  t.check((await marks(frame)).ranges === 0 && !(await tools(t)).some(({ id }) => id === "problems"), "nothing marked");
  await shot(t, "3-yaml-budget");
  await caretAt(t, frame, 0, 0);
  await t.page.keyboard.type("# 头\n");
  t.check(await waitFor(t, async () => (await fs.readFile(path.join(root, "many.yaml"), "utf8")).startsWith("# 头\nkey0: value 0\n"), 8000), "it edits all the same");
  await t.sleep(2500);
  t.check(asks <= 4, "the outline asked once for each saved text, no loop of asks", String(asks));
  t.page.off("request", listen);
  const deepFrame = await open("deep.yaml");
  t.check(Boolean(deepFrame), "one nested 120 levels shows");
  if (deepFrame) {
    t.check(await waitFor(t, async () => (await tools(t)).some(({ id, on }) => id === "outline" && !on), 6000), "its outline closed: the outline is opened per file", JSON.stringify(await tools(t)));
    await pressTool(t, "outline");
    t.check(await waitFor(t, async () => /嵌套超过 100 层/.test((await outlineOf(deepFrame)).said ?? ""), 10000), "opened: it says why there is none", JSON.stringify(await outlineOf(deepFrame)));
  }
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderYamlTab(t, { openHome, waitFor, workbenchPost }) {
  const keys = Array.from({ length: 200 }, (_, at) => `k${String(at).padStart(3, "0")}: v${at}`).join("\n") + "\n";
  const { root, open } = await textFolder(t, { openHome, waitFor, workbenchPost }, "tabs", { "tab.yaml": "a:\n b: 1\n", "keys.yaml": keys, "说明.txt": "一行\n", "late.yaml": "x: 1\ny: 2\n" });
  const read = (name) => fs.readFile(path.join(root, name), "utf8");
  const saved = (name, expected, what, ms = 8000) => waitFor(t, async () => (await read(name)) === expected, ms).then(async (ok) => t.check(ok, what, JSON.stringify(await read(name))));

  // Tab in a YAML's indentation: spaces up to the next stop of two columns, never a tab (MF-8's review: one Tab wrote broken YAML).
  const frame = await open("tab.yaml");
  t.check(Boolean(frame), "its page shows");
  if (!frame) return;
  await caretAt(t, frame, 1, 1);
  await t.page.keyboard.press("Tab");
  await saved("tab.yaml", "a:\n  b: 1\n", "Tab at column 1: one space, to the stop at 2");
  await t.page.keyboard.press("Tab");
  await saved("tab.yaml", "a:\n    b: 1\n", "Tab again: two more");
  await t.page.keyboard.down("Shift");
  await t.page.keyboard.press("Tab");
  await t.page.keyboard.up("Shift");
  await saved("tab.yaml", "a:\n  b: 1\n", "Shift+Tab: the line two less");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.press("Tab");
  await saved("tab.yaml", "  a:\n    b: 1\n", "a selection: its lines indented two spaces each");
  t.check(!(await read("tab.yaml")).includes("\t"), "no tab in the file");
  t.check((await frame.evaluate(() => document.querySelectorAll(".cm-lintRange-error").length)) === 0, "nothing marked");
  if (SHOTS) {
    // The picture: the caret after b's value, the outline open (a, and b under it: the spaces read as YAML's indentation).
    await caretAt(t, frame, 1, 8);
    await pressTool(t, "outline");
    await waitFor(t, async () => (await outlineOf(frame)).rows.length === 2, 6000);
    await t.page.mouse.move(5, 600);
    await shot(t, "4-yaml-tab");
  }

  // A .txt keeps its tab.
  const txt = await open("说明.txt");
  t.check(Boolean(txt), "the .txt's page");
  if (txt) {
    await caretAt(t, txt, 0, 0);
    await t.page.keyboard.press("Tab");
    await saved("说明.txt", "\t一行\n", "a .txt: Tab a tab");
  }

  // The outline the reader scrolled stays where it is when another program writes and its answer comes (MF-8's review: the answer
  // marked the caret's row again and scrolled the panel back to it); rows the same are not drawn again.
  const outlines = [];
  const heard = (response) => {
    if (response.url().includes("/__gallery/folder/text-outline")) outlines.push(response.request().postData() ?? "");
  };
  t.page.on("response", heard);
  const keysFrame = await open("keys.yaml");
  t.check(Boolean(keysFrame), "a YAML of 200 keys");
  if (!keysFrame) return;
  if (!(await tools(t)).find(({ id }) => id === "outline")?.on) await pressTool(t, "outline");
  t.check(await waitFor(t, async () => (await outlineOf(keysFrame)).rows.length === 200, 8000), "its outline, 200 rows", JSON.stringify((await outlineOf(keysFrame)).rows.length));
  t.check(outlines.some((body) => body.includes('"rows":true')), "the rows asked while it is open", JSON.stringify(outlines));
  await caretAt(t, keysFrame, 0, 0);
  t.check(await waitFor(t, async () => (await outlineOf(keysFrame)).rows[0]?.[2] === true, 4000), "the caret's row marked");
  const top = await keysFrame.evaluate(() => {
    const panel = document.querySelector("[data-tv-outline]");
    panel.scrollTop = 2000;
    panel.querySelector(".tv-ol-row").dataset.probe = "kept";
    return panel.scrollTop;
  });
  t.check(top > 1000, "the panel scrolled", String(top));
  // A comment written at the end: the same rows (not drawn again), the panel where it was.
  let before = outlines.length;
  await fs.writeFile(path.join(root, "keys.yaml"), `${keys}# 尾注\n`);
  // (The editor draws only the lines in sight: the write is known taken in by the outline asked of its bytes.)
  t.check(await waitFor(t, () => outlines.length > before, 8000), "the write taken in, its outline asked again");
  await t.sleep(400);
  const same = await keysFrame.evaluate(() => {
    const panel = document.querySelector("[data-tv-outline]");
    return { top: panel.scrollTop, probe: panel.querySelector(".tv-ol-row")?.dataset.probe ?? null };
  });
  t.check(same.probe === "kept", "the same rows: not drawn again", JSON.stringify(same));
  t.check(Math.abs(same.top - top) <= 1, "the panel where the reader left it", JSON.stringify({ top, after: same.top }));
  // A key written at the end: the rows drawn again, the panel still where it was, the caret's row marked.
  before = outlines.length;
  await fs.writeFile(path.join(root, "keys.yaml"), `${keys}# 尾注\nk200: v200\n`);
  t.check(await waitFor(t, async () => (await outlineOf(keysFrame)).rows.length === 201, 8000), "the new key's row", String((await outlineOf(keysFrame)).rows.length));
  await t.sleep(400);
  const after = await keysFrame.evaluate(() => document.querySelector("[data-tv-outline]").scrollTop);
  t.check(Math.abs(after - top) <= 1, "drawn again: the panel where the reader left it", JSON.stringify({ top, after }));
  t.check((await outlineOf(keysFrame)).rows[0]?.[2] === true, "the caret's row still marked");
  // The caret moved to a row out of sight: the panel scrolled to it.
  await caretAt(t, keysFrame, 0, 0);
  await t.page.keyboard.press("ArrowDown");
  t.check(await waitFor(t, async () => (await keysFrame.evaluate(() => document.querySelector("[data-tv-outline]").scrollTop)) < 100, 4000), "the caret's row out of sight: the panel scrolled to it");
  t.page.off("response", heard);

  // 大纲 opened while the first outline, asked without its rows (the outline closed), is on its way: its rows asked again.
  const client = await t.page.createCDPSession();
  await client.send("Fetch.enable", { patterns: [{ urlPattern: "*text-outline*", requestStage: "Response" }] });
  const held = [];
  client.on("Fetch.requestPaused", (event) => held.push(event));
  const lateOpening = open("late.yaml");
  await waitFor(t, () => held.length > 0, 8000);
  const lateFrame = await lateOpening;
  t.check(held.some((event) => (event.request.postData ?? "").includes('"rows":false')), "its outline closed: asked without rows", JSON.stringify(held.map((event) => event.request.postData)));
  await pressTool(t, "outline");
  await t.sleep(300);
  for (const event of held.splice(0)) await client.send("Fetch.continueRequest", { requestId: event.requestId }).catch(() => {});
  client.on("Fetch.requestPaused", (event) => client.send("Fetch.continueRequest", { requestId: event.requestId }).catch(() => {}));
  t.check(Boolean(lateFrame) && await waitFor(t, async () => (await outlineOf(lateFrame)).rows.length === 2, 8000), "opened meanwhile: its rows asked again and drawn", JSON.stringify(lateFrame ? await outlineOf(lateFrame) : null));
  await client.send("Fetch.disable").catch(() => {});
  await client.detach().catch(() => {});
  t.check(t.takeErrors().length === 0, "no page error");
}

// A CDP hold on the requests matching `pattern` (the browser's cache off, so that a module the page had is asked again):
// { held, release(), fail(), stop() }; once released or failed, the later ones pass or fail at once.
async function holdRequests(t, pattern, { stage = "Request" } = {}) {
  const client = await t.page.createCDPSession();
  await client.send("Network.enable").catch(() => {});
  await client.send("Network.setCacheDisabled", { cacheDisabled: true }).catch(() => {});
  await client.send("Fetch.enable", { patterns: [{ urlPattern: pattern, requestStage: stage }] });
  const held = [];
  let mode = "hold";
  const go = (event) => (mode === "fail" ? client.send("Fetch.failRequest", { requestId: event.requestId, errorReason: "Failed" }) : client.send("Fetch.continueRequest", { requestId: event.requestId })).catch(() => {});
  client.on("Fetch.requestPaused", (event) => (mode === "hold" ? held.push(event) : void go(event)));
  const settle = async (next) => {
    mode = next;
    for (const event of held.splice(0)) await go(event);
  };
  return {
    held,
    release: () => settle("pass"),
    fail: () => settle("fail"),
    async stop() {
      await client.send("Fetch.disable").catch(() => {});
      await client.send("Network.setCacheDisabled", { cacheDisabled: false }).catch(() => {});
      await client.detach().catch(() => {});
    },
  };
}
// The frame of a text page whose editor is drawn, ready or not (its YAML module held: not ready yet).
async function editorFrame(t, waitFor, folder, name, timeout = 15000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const each of t.page.frames()) {
      if (!each.url().includes(`/~${folder.id}/generated/`) || each.isDetached()) continue;
      if (await each.evaluate((name) => document.title === name && Boolean(document.querySelector("[data-tv-editor] .cm-content")), name).catch(() => false)) found = each;
    }
    return Boolean(found);
  }, timeout);
  return found;
}
const isReady = (frame) => frame.evaluate(() => document.documentElement.hasAttribute("data-doc-ready")).catch(() => false);
// Errors a scenario causes on purpose (a request failed or refused by the hold) set apart from any other.
const unexpected = (errors) => errors.filter((text) => !/net::ERR_FAILED|Failed to fetch|Failed to load|dynamically imported module|Importing a module script failed/i.test(text));

// MF-8's recheck (#4, #5, #6): the page's kept words are taken before its YAML module is awaited, of the file as the saver has it.
//   - A: the reader's words left unsaved as the page went (a batch written, its answer lost, more typed); the file opened again
//     with its YAML module held: the words put back and saved at once (before the module comes); another program's rewrite then
//     taken into the editor and the reader typing; the module let through: the page ready, every word in the file (the other
//     program's, the kept, the typed), no card, the outline the file's. (Before: the words put back after the module came, as
//     the bytes the page was served with were the entry's, over the other program's write and the reader's typing.)
//   - B: the YAML module refused: the page ready all the same, the kept words put back and saved, typing saved; no outline.
export async function folderYamlKept(t, { openHome, waitFor, workbenchPost }) {
  const { folder, root, open } = await textFolder(t, { openHome, waitFor, workbenchPost }, "kept", { "k.yaml": "a: 1\nb: 2\n", "f.yaml": "c: 1\n", "z.txt": "x\n" });
  const file = path.join(root, "k.yaml");
  const bytes = (name = "k.yaml") => fs.readFile(path.join(root, name), "utf8");
  const click = (name) => t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));

  // A: words left as the page goes (a batch written whose answer is held, then more typed).
  let frame = await open("k.yaml");
  t.check(Boolean(frame), "its page shows");
  if (!frame) return;
  const answers = await holdRequests(t, "*folder/text-edit*", { stage: "Response" });
  await caretAt(t, frame, 1, 4);
  await t.page.keyboard.type("留下");
  t.check(await waitFor(t, async () => answers.held.length > 0, 6000), "a batch out, its answer held");
  await t.page.keyboard.type("再");
  await t.sleep(200);
  await t.blank();
  await answers.stop();
  t.check(/^a: 1\nb: 2留下?\n$/.test(await bytes()), "the batch written, the rest not", JSON.stringify(await bytes()));
  const chunk = await holdRequests(t, "*text-view/yaml.mjs*");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, "k.yaml"), { timeout: 10000 });
  await click("k.yaml");
  frame = await editorFrame(t, waitFor, folder, "k.yaml");
  t.check(Boolean(frame), "opened again: its editor, its YAML module held");
  if (!frame) return;
  t.check(await waitFor(t, () => chunk.held.length > 0, 8000), "the module asked and held");
  t.check(await waitFor(t, async () => (await bytes()) === "a: 1\nb: 2留下再\n", 8000), "the kept words put back and saved before the module came", JSON.stringify(await bytes()));
  t.check(!(await isReady(frame)), "not ready yet (the module held)");
  // Another program's rewrite (not an append) taken in, then the reader types at the end of its line.
  await t.sleep(600);
  await fs.writeFile(file, "外部: 改写\na: 1\nb: 2留下再\n");
  t.check(await waitFor(t, async () => (await editorText(frame)).startsWith("外部: 改写"), 8000), "the other program's write taken into the editor", await editorText(frame));
  await caretAt(t, frame, 2, 0);
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("Z");
  await chunk.release();
  t.check(await waitFor(t, () => isReady(frame), 10000), "the module come: the page ready");
  const all = "外部: 改写\na: 1\nb: 2留下再Z\n";
  t.check(await waitFor(t, async () => (await bytes()) === all, 8000), "every word in the file: the other program's, the kept, the typed", JSON.stringify(await bytes()));
  await t.sleep(1500);
  t.check((await bytes()) === all && (await editorText(frame)) === all, "nothing put back over them after the module", JSON.stringify({ file: await bytes(), editor: await editorText(frame) }));
  t.check(!(await conflictKind(frame)), "no card", await conflictKind(frame));
  await pressTool(t, "outline");
  t.check(await waitFor(t, async () => JSON.stringify((await outlineOf(frame)).rows.map(([, words]) => words)) === JSON.stringify(["外部改写", "a1", "b2留下再Z"]), 8000), "the outline the file's", JSON.stringify(await outlineOf(frame)));
  await pressTool(t, "outline");
  await chunk.stop();
  t.check(unexpected(t.takeErrors()).length === 0, "no page error");

  // B: words left while the server refuses the writes; the file opened again with its YAML module refused.
  frame = await open("f.yaml");
  t.check(Boolean(frame), "f.yaml's page");
  if (!frame) return;
  const edits = await holdRequests(t, "*folder/text-edit*");
  await edits.fail();
  await caretAt(t, frame, 0, 4);
  await t.page.keyboard.type("留");
  await t.sleep(2500);
  await t.blank();
  await edits.stop();
  t.check((await bytes("f.yaml")) === "c: 1\n", "the words not written", JSON.stringify(await bytes("f.yaml")));
  const refused = await holdRequests(t, "*text-view/yaml.mjs*");
  await refused.fail();
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, "f.yaml"), { timeout: 10000 });
  await click("f.yaml");
  frame = await editorFrame(t, waitFor, folder, "f.yaml");
  t.check(Boolean(frame), "opened again: its editor");
  if (!frame) return;
  t.check(await waitFor(t, () => isReady(frame), 10000), "its YAML module refused: the page ready all the same");
  t.check(await waitFor(t, async () => (await bytes("f.yaml")) === "c: 1留\n", 8000), "the kept words put back and saved", JSON.stringify(await bytes("f.yaml")));
  t.check(!(await frame.evaluate(() => Boolean(document.querySelector("[data-tv-outline]")))), "no outline panel");
  await caretAt(t, frame, 0, 0);
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("x");
  t.check(await waitFor(t, async () => (await bytes("f.yaml")) === "c: 1留x\n", 8000), "typing saved", JSON.stringify(await bytes("f.yaml")));
  await refused.stop();
  t.check(unexpected(t.takeErrors()).length === 0, "no page error but the refusals");
}
