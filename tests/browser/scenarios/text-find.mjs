import fs from "node:fs/promises";
import path from "node:path";
import { makeData, open } from "./folder-data.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// The plain text page's width and its find bar (find-and-text of the UI polish of 2026-12-13, G; docs/folders.md "Plain text"
// "The reading itself" and "The find bar"; the user's three of 2026-12-13):
//   textFindWidth  a .txt (the text font) and a .log (the code's) open at the window's full width: the line numbers at the left and the
//                  text right after them (no measure centring the text away from its numbers), the text running to the right edge.
//   textFindToggleData  the same press on a CSV's 搜索: its card opens, a second press closes it, a third opens it again, no blue line round its field.
//   textFindBar    the top bar's 查找 opens the find bar and a second press closes it (and a third opens it again); the bar's 上一个 and
//                  下一个 are icon buttons (an arrow each, no words, named for a screen reader), no 全部 button, the replace field says
//                  替换为, the fields have no blue line when focused; everything stands on one row, the arrows side by side, the three switches small buttons inside
//                  the find field (区分大小写 pressed, DEPLOY finds nothing); every match is marked as strongly as the first press of 全部 used to
//                  mark them and the current one stronger; the buttons, Enter and Shift+Enter move between matches, 替换 and 全部替换 write
//                  the file.
// GALLERY_FIND_SHOTS=<folder> takes the pictures (light and dark: <name>-light.png, <name>-dark.png).

const SHOTS = process.env.GALLERY_FIND_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(300);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
};
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;

// Folder `name` of these files registered and the workbench opened on it.
async function findFolder(t, { openHome, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  for (const [relative, data] of Object.entries(files)) await write(path.join(root, relative), data);
  const folder = { root, id: null, state: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, Object.keys(files)[0]), { timeout: 10000 });
  return { folder, root };
}
// The frame of folder `folder`'s text page of `name` (its title), its editor drawn; null when none comes in `timeout`.
async function textFrame(t, waitFor, folder, name, timeout = 20000) {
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
const openText = async (t, waitFor, folder, name) => {
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));
  return textFrame(t, waitFor, folder, name);
};
const framesSaid = async (t) => JSON.stringify(await Promise.all(t.page.frames().map(async (each) => ({ url: each.url(), body: await each.evaluate(() => document.body?.innerHTML.slice(0, 200) ?? "").catch((error) => String(error)) }))));
// The top bar's search button pressed with the pointer (the page behind it loses focus, as it does for the reader).
const SEARCH_TOOL = '.topbar .tb-data-tool[data-tool="search"]';
const pressSearch = (t) => t.page.click(SEARCH_TOOL);
const barShown = (frame) => frame.evaluate(() => Boolean(document.querySelector(".cm-search")));

// Where the line numbers and the text stand in a text page, and how wide the text runs.
const layoutOf = (frame) => frame.evaluate(() => {
  const gutters = document.querySelector(".cm-gutters").getBoundingClientRect();
  const content = document.querySelector(".cm-content").getBoundingClientRect();
  const number = document.querySelector(".cm-lineNumbers .cm-gutterElement:not([style*='height: 0'])")?.getBoundingClientRect() ?? gutters;
  const line = document.querySelector(".cm-line").getBoundingClientRect();
  return { width: innerWidth, gutterLeft: Math.round(gutters.left), gutterRight: Math.round(gutters.right), numberRight: Math.round(number.right), contentLeft: Math.round(content.left), contentRight: Math.round(content.right), strip: parseFloat(getComputedStyle(document.querySelector(".tv")).getPropertyValue("--tv-strip")) || 0, lineLeft: Math.round(line.left), font: document.querySelector(".tv")?.dataset.font ?? "" };
});

export async function textFindWidth(t, { openHome, waitFor, workbenchPost }) {
  const log = Array.from({ length: 40 }, (_, at) => `2026-12-11 10:${String(at).padStart(2, "0")}:00 INFO 第 ${at} 条：服务正常`).join("\n");
  const prose = "一篇普通的文字。\n它用比例字体，所以这一行故意写得很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长，看它能不能一直排到窗口的右边。\n".repeat(20);
  const { folder } = await findFolder(t, { openHome, workbenchPost }, "find-width", { "文章.txt": prose, "运行.log": `${log}\n` });
  const text = await openText(t, waitFor, folder, "文章.txt");
  t.check(Boolean(text), "the .txt's page shows", text ? "" : await framesSaid(t));
  if (!text) return;
  const seen = await layoutOf(text);
  // The numbers at the window's left edge, the text right after them (a gap of the numbers' own padding, never the page's margin), and on to the right edge.
  t.check(seen.font === "sans" && seen.gutterLeft <= 16 && seen.lineLeft - seen.numberRight <= 40, "the .txt: its line numbers at the left edge, its text right after them", JSON.stringify(seen));
  t.check(seen.contentRight + seen.strip >= seen.width - 24, "the .txt: its text runs to the window's right edge (to the preview strip's), no measure", JSON.stringify(seen));
  await shot(t, "1-txt-width");
  const code = await openText(t, waitFor, folder, "运行.log");
  t.check(Boolean(code), "the .log's page shows", code ? "" : await framesSaid(t));
  if (!code) return;
  const mono = await layoutOf(code);
  t.check(mono.font === "mono" && mono.gutterLeft <= 16 && mono.lineLeft - mono.numberRight <= 40 && mono.contentRight >= mono.width - 24, "the .log: the same, full width", JSON.stringify(mono));
  t.check(Math.abs(mono.lineLeft - seen.lineLeft) <= 2, "the .txt and the .log start their text at the same place", JSON.stringify({ txt: seen, log: mono }));
  await shot(t, "2-log-width");
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function textFindBar(t, { openHome, waitFor, workbenchPost }) {
  const lines = Array.from({ length: 40 }, (_, at) => (at % 7 === 0 ? `第 ${at} 行：deploy done, deploy logged` : `第 ${at} 行：服务正常`));
  const { folder, root } = await findFolder(t, { openHome, workbenchPost }, "find-bar", { "deploy.txt": `${lines.join("\n")}\n` });
  const file = path.join(root, "deploy.txt");
  const frame = await openText(t, waitFor, folder, "deploy.txt");
  t.check(Boolean(frame), "the page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;

  // 查找 opens the bar, a second press closes it, a third opens it again.
  await pressSearch(t);
  t.check(await waitFor(t, () => barShown(frame), 5000), "查找 opens the find bar");
  await t.sleep(250);
  await shot(t, "3-find-open");
  await pressSearch(t);
  t.check(await waitFor(t, async () => !(await barShown(frame)), 5000), "a second press of 查找 closes it");
  await pressSearch(t);
  t.check(await waitFor(t, () => barShown(frame), 5000), "and a third opens it again");
  await t.sleep(250);

  // The bar itself: arrows for 上一个 and 下一个, no 全部, 替换为 in the replace field, no blue line round a focused field.
  const bar = await frame.evaluate(() => {
    const named = (name) => document.querySelector(`.cm-search input[name="${name}"], .cm-search button[name="${name}"]`);
    const button = (name) => {
      const node = named(name);
      return node ? { text: node.textContent.trim(), svg: node.querySelectorAll("svg").length, label: node.getAttribute("aria-label") ?? "", tag: node.tagName } : null;
    };
    const field = named("search");
    return {
      next: button("next"), prev: button("prev"), select: Boolean(named("select")),
      find: field?.getAttribute("placeholder") ?? null, replace: document.querySelector(".cm-search input[name=\"replace\"]")?.getAttribute("placeholder") ?? null,
      buttons: [...document.querySelectorAll(".cm-search button")].map((node) => node.textContent.trim() || node.getAttribute("aria-label")),
      focused: document.activeElement === field,
      ring: field ? getComputedStyle(field).boxShadow : null, outline: field ? getComputedStyle(field).outlineStyle : null,
    };
  });
  t.check(bar.next?.svg === 1 && bar.next.text === "" && bar.next.label === "下一个" && bar.prev?.svg === 1 && bar.prev.text === "" && bar.prev.label === "上一个", "上一个 and 下一个 are icon buttons, named for a screen reader", JSON.stringify(bar));
  t.check(!bar.select && !bar.buttons.includes("全部"), "no 全部 button", JSON.stringify(bar));
  t.check(bar.find === "查找" && bar.replace === "替换为", "the fields say 查找 and 替换为", JSON.stringify(bar));
  t.check(bar.focused && (bar.ring === "none" || bar.ring === "") && bar.outline === "none", "the focused field has no blue line round it", JSON.stringify(bar));
  // One row, the buttons close together (the reader, the same night: "为什么上下箭头按钮，还有什么替换的按钮左右间距要这么大？然后都挤到第二行了").
  const row = await frame.evaluate(() => {
    const box = (selector) => document.querySelector(selector)?.getBoundingClientRect() ?? null;
    const find = box('.cm-search input[name="search"]'), replace = box('.cm-search input[name="replace"]'), prev = box('.cm-search button[name="prev"]'), next = box('.cm-search button[name="next"]'), one = box('.cm-search button[name="replace"]'), all = box('.cm-search button[name="replaceAll"]');
    const middle = (rect) => rect ? Math.round(rect.top + rect.height / 2) : null;
    return {
      middles: [find, prev, next, replace, one, all].map(middle), arrows: prev && next ? Math.round(next.left - prev.right) : null, buttons: one && all ? Math.round(all.left - one.right) : null,
      toggles: [...document.querySelectorAll(".cm-search-box .cm-search-toggle")].map((node) => node.getAttribute("aria-label")),
      checkboxes: document.querySelectorAll('.cm-search input[type="checkbox"]').length, width: document.querySelector(".cm-search")?.getBoundingClientRect().width ?? 0,
    };
  });
  t.check(row.middles.every((value) => value !== null && Math.abs(value - row.middles[0]) <= 1), "查找, the arrows, 替换为 and its two buttons stand on one row", JSON.stringify(row));
  t.check(row.arrows <= 2 && row.buttons <= 6, "the two arrows side by side and 替换, 全部替换 close together", JSON.stringify(row));
  t.check(JSON.stringify(row.toggles) === JSON.stringify(["区分大小写", "全词匹配", "正则表达式"]) && row.checkboxes === 0, "the three switches sit inside the find field as small buttons, named in words", JSON.stringify(row));

  // Typed words: every match marked at the strength 全部 gave, the current one stronger.
  await t.page.keyboard.type("deploy");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".cm-searchMatch").length >= 4), 5000), "the matches are marked");
  const heads = [];
  const headNow = () => frame.evaluate(() => window.__galleryViewNow().head);
  await t.page.keyboard.press("Enter");
  await t.sleep(150);
  heads.push(await headNow());
  const marks = await frame.evaluate(() => {
    const colour = (node) => getComputedStyle(node).backgroundColor;
    const others = [...document.querySelectorAll(".cm-searchMatch:not(.cm-searchMatch-selected)")];
    const now = document.querySelector(".cm-searchMatch-selected");
    const alpha = (value) => { const found = /rgba?\(([^)]+)\)/.exec(value ?? ""); const parts = found ? found[1].split(/[ ,/]+/).filter(Boolean) : []; return parts.length > 3 ? Number(parts[3]) : 1; };
    return { others: others.length, other: others[0] ? colour(others[0]) : null, otherAlpha: others[0] ? alpha(colour(others[0])) : 0, otherRing: others[0] ? getComputedStyle(others[0]).outlineStyle : null, now: now ? colour(now) : null, nowRing: now ? getComputedStyle(now).outlineStyle : null };
  });
  t.check(marks.others >= 3 && marks.otherAlpha >= 0.4 && marks.now === marks.other && marks.otherRing === "none" && marks.nowRing === "solid", "every match is marked as strongly as 全部 marked them, the current one with a ring round it", JSON.stringify(marks));
  await shot(t, "4-find-matches");
  // Enter, the 下一个 button, the 上一个 button and Shift+Enter move from match to match.
  await t.page.keyboard.press("Enter");
  await t.sleep(150);
  heads.push(await headNow());
  await frame.evaluate(() => document.querySelector('.cm-search [name="next"]')?.click());
  await t.sleep(150);
  heads.push(await headNow());
  await frame.evaluate(() => document.querySelector('.cm-search [name="prev"]')?.click());
  await t.sleep(150);
  heads.push(await headNow());
  await frame.evaluate(() => document.querySelector('.cm-search [name="search"]')?.focus());
  await t.page.keyboard.down("Shift");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.up("Shift");
  await t.sleep(150);
  heads.push(await headNow());
  // matches in order: [a1, a2, b1, b2 ...]: Enter (first), Enter (second), 下一个 (third), 上一个 (second), Shift+Enter (first).
  t.check(heads[1] > heads[0] && heads[2] > heads[1] && heads[3] === heads[1] && heads[4] === heads[0], "Enter and 下一个 go on, 上一个 and Shift+Enter go back", JSON.stringify(heads));

  // Words typed by an input method or pasted (an input event, no key event) are searched at once.
  await frame.evaluate(() => document.querySelector(".cm-search input[name=\"search\"]")?.focus());
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.type("服务");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".cm-searchMatch").length >= 10), 5000), "words typed with no key event are searched at once");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.type("deploy");
  t.check(await waitFor(t, () => frame.evaluate(() => { const marked = [...document.querySelectorAll(".cm-searchMatch")]; return marked.length >= 4 && marked.every((node) => node.textContent === "deploy"); }), 5000), "and the query changed, the new matches marked");

  // The switch 区分大小写: pressed, "DEPLOY" finds nothing in a file that has it in small letters; pressed again, it finds them.
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.type("DEPLOY");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".cm-searchMatch").length >= 4), 5000), "DEPLOY finds deploy while 区分大小写 is off");
  const caseOn = await frame.evaluate(() => { const node = document.querySelector('.cm-search button[name="case"]'); node?.click(); return node?.getAttribute("aria-pressed"); });
  t.check(caseOn === "true" && await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".cm-searchMatch").length === 0), 5000), "pressed, 区分大小写 is on and DEPLOY finds nothing", String(caseOn));
  const caseOff = await frame.evaluate(() => { const node = document.querySelector('.cm-search button[name="case"]'); node?.click(); return node?.getAttribute("aria-pressed"); });
  t.check(caseOff === "false" && await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".cm-searchMatch").length >= 4), 5000), "pressed again, it is off and the matches are back", String(caseOff));
  await frame.evaluate(() => document.querySelector('.cm-search input[name="search"]')?.focus());
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.type("deploy");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".cm-searchMatch").length >= 4), 5000), "deploy searched again");

  // 替换 and 全部替换 write the file.
  await frame.evaluate(() => document.querySelector('.cm-search input[name="replace"]')?.focus());
  await t.page.keyboard.type("release");
  const buttons = await frame.evaluate(() => ({ one: document.querySelector('.cm-search [name="replaceAll"]')?.previousElementSibling?.textContent ?? null, all: document.querySelector('.cm-search [name="replaceAll"]')?.textContent ?? null }));
  t.check(buttons.one === "替换" && buttons.all === "全部替换", "the replace buttons: 替换 and 全部替换", JSON.stringify(buttons));
  await frame.evaluate(() => document.querySelector('.cm-search button[name="replace"]')?.click());
  await frame.evaluate(() => document.querySelector('.cm-search [name="replaceAll"]')?.click());
  t.check(await waitFor(t, async () => {
    const text = await fs.readFile(file, "utf8");
    return !text.includes("deploy") && text.split("release").length === 13;
  }, 10000), "替换 and 全部替换 wrote all twelve matches into the file", (await fs.readFile(file, "utf8")).slice(0, 200));

  // Esc closes the bar; the page took no error.
  await frame.evaluate(() => document.querySelector('.cm-search [name="search"]')?.focus());
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, async () => !(await barShown(frame)), 5000), "Esc closes the bar");
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function textFindToggleData(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t, "find-data");
  const frame = await open(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "the CSV's viewer shows");
  if (!frame) return;
  const field = () => t.page.evaluate(() => Boolean(document.querySelector(".topbar .tb-find input")));
  await t.page.click(SEARCH_TOOL);
  t.check(await waitFor(t, field, 6000), "搜索 opens its field in the top bar");
  await t.sleep(300);
  const ring = await t.page.evaluate(() => { const field = document.querySelector(".topbar .tb-find input"); return { focused: document.activeElement === field, shadow: getComputedStyle(field).boxShadow, outline: getComputedStyle(field).outlineStyle }; });
  t.check(ring.focused && ring.shadow === "none" && ring.outline === "none", "focused, no blue line round it", JSON.stringify(ring));
  await shot(t, "5-data-search");
  await t.page.click(SEARCH_TOOL);
  t.check(await waitFor(t, async () => !(await field()), 6000), "a second press closes it");
  await t.sleep(300);
  await t.page.click(SEARCH_TOOL);
  t.check(await waitFor(t, field, 6000), "and a third opens it again");
  t.check(t.takeErrors().length === 0, "no page error");
}
