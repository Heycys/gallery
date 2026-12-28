import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addByCommand, openAddFolder } from "./folder-sidebar.mjs";

// Which folders were not read (0.5.5; docs/folders.md "What a read did not reach"), in the real browser: the column's line 有 {0}
// 个文件夹没有权限读取 pressed opens a small card of them. Two folders denied (icacls on Windows, no rights in the mode elsewhere; given
// back at the end whatever happens): a row each, its name, the folder it is in under it, its whole path in the tip; pressed, it asks
// the server to show it in the file manager (which a test starts none of); its ··· copies its whole path. 1,200 more denied: 200 listed
// in a box that scrolls, the rest counted under it. By the keys alone. 添加文件夹…'s card says and lists the same of a folder not added,
// its card open after a press. A read whose end was said before the page's events were open: the line comes all the same. Folders not
// read for other reasons (the level's answer rewritten in the page): why, on each row.
// GALLERY_TEST_SHOTS=<folder>: pictures, light and dark, Chinese and English.

const write = async (file, text) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); };
const user = os.userInfo().username;
const windows = process.platform === "win32";
// Each of `targets` (or, `below`, every folder right in it) may not be listed, or may again.
const shut = async (target, below = false) => {
  if (windows) return void execFileSync("icacls", [below ? path.join(target, "*") : target, "/deny", `${user}:(RD)`, "/q"], { stdio: "ignore" });
  for (const each of below ? (await fs.readdir(target)).map((name) => path.join(target, name)) : [target]) await fs.chmod(each, 0o000);
};
const open = async (target, below = false) => {
  if (windows) return void execFileSync("icacls", [below ? path.join(target, "*") : target, "/remove:d", user, "/q"], { stdio: "ignore" });
  for (const each of below ? (await fs.readdir(target)).map((name) => path.join(target, name)) : [target]) await fs.chmod(each, 0o755);
};

export async function folderUnread(t, { openHome, waitFor, workbenchPost }) {
  const { page } = t;
  const shots = process.env.GALLERY_TEST_SHOTS;
  const make = async (name) => {
    const root = path.join(t.root, name);
    await write(path.join(root, "说明.md"), "# 说明\n");
    await write(path.join(root, "归档", "2019", "合同", "a.md"), "# a\n");
    await write(path.join(root, "私人", "b.md"), "# b\n");
    await write(path.join(root, "项目", "c.md"), "# c\n");
    return { root, id: null };
  };
  const [library, other, large] = [await make("资料"), await make("还没添加"), await make("很多")];
  const denied = [];
  const close = async (target, below) => { denied.push([target, below]); await shut(target, below); };
  const requests = [];
  const card = () => page.evaluate(() => {
    const menu = document.querySelector(".menu.unread-list");
    const box = menu?.querySelector(".menu-scroll");
    return menu && {
      rows: [...menu.querySelectorAll(".menu-item")].map((row) => ({ name: row.querySelector(".mi-line")?.textContent, at: row.querySelector(".mi-detail")?.textContent, why: row.querySelector(".mi-kbd")?.textContent ?? null, tip: row.dataset.tip })),
      rest: menu.querySelector(".menu-empty")?.textContent ?? null,
      box: { height: Math.round(box.getBoundingClientRect().height), scrolls: box.scrollHeight > box.clientHeight + 1 },
      inside: (({ left, top, right, bottom }) => left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight)(menu.getBoundingClientRect()),
    };
  });
  const line = (id, kind = "denied") => `.section[data-folder="${id}"] button.folder-gaps[data-kind="${kind}"]`;
  const copied = () => page.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, "\n"));
  const picture = async (name) => {
    if (!shots) return;
    await fs.mkdir(shots, { recursive: true });
    for (const scheme of ["light", "dark"]) {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await t.sleep(400);
      await page.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
    }
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await t.sleep(200);
  };
  page.on("request", (request) => { if (request.url().endsWith("/__gallery/workspace/reveal")) requests.push(JSON.parse(request.postData())); });
  await page.browserContext().overridePermissions(new URL(t.home()).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
  try {
    for (const each of [library, other]) { await close(path.join(each.root, "归档", "2019", "合同")); await close(path.join(each.root, "私人")); }
    await openHome(t);
    t.check((await addByCommand(t, workbenchPost, library)).status === 200, "a folder added");
    await openHome(t);
    t.check(await waitFor(t, () => page.evaluate((selector) => document.querySelector(selector)?.textContent === "有 2 个文件夹没有权限读取", line(library.id)), 20000), "有 2 个文件夹没有权限读取, a button");
    const before = await page.evaluate((selector) => getComputedStyle(document.querySelector(selector)).backgroundColor, line(library.id));
    await page.hover(line(library.id));
    await t.sleep(300);
    const hovered = await page.evaluate((selector) => ({ background: getComputedStyle(document.querySelector(selector)).backgroundColor, height: document.querySelector(selector).getBoundingClientRect().height }), line(library.id));
    t.check(before === "rgba(0, 0, 0, 0)" && hovered.background !== before && hovered.height === 20, "no ground of its own, grey under the pointer, one line", JSON.stringify({ before, hovered }));
    await picture("line");

    await page.click(line(library.id));
    await page.waitForSelector(".menu.unread-list", { timeout: 5000 });
    const two = await card();
    t.check(JSON.stringify(two.rows) === JSON.stringify([{ name: "私人", at: "资料", why: null, tip: "私人" }, { name: "合同", at: "归档/2019", why: null, tip: "归档/2019/合同" }]) && two.rest === null && two.inside, "a card of the two: a name, where it is, the whole path in the tip", JSON.stringify(two));
    await page.hover(".menu.unread-list .menu-item:nth-child(2)");
    await t.sleep(200);
    await picture("card");
    await page.click(".menu.unread-list .menu-item:nth-child(2)");
    t.check(await waitFor(t, () => requests.length === 1, 5000) && requests[0].folder === library.id && requests[0].path === "归档/2019/合同", "a row pressed: shown in the file manager", JSON.stringify(requests));
    t.check(await waitFor(t, async () => (await card()) === null, 5000), "and the card closed");
    await page.click(line(library.id));
    await page.waitForSelector(".menu.unread-list", { timeout: 5000 });
    await page.hover(".menu.unread-list .menu-item:nth-child(2)");
    await page.click(".menu.unread-list .menu-item:nth-child(2) .mi-more");
    await page.waitForSelector(".menu-sub .menu-item", { timeout: 5000 });
    const offered = await page.evaluate(() => [...document.querySelectorAll(".menu-sub .mi-label")].map((node) => node.textContent));
    t.check(offered.join() === "复制路径,在文件夹中显示", "its ···", offered.join());
    await page.click(".menu-sub .menu-item");
    t.check(await waitFor(t, async () => (await copied()) === path.join(library.root, "归档", "2019", "合同"), 5000), "复制路径: its whole path", await copied());

    // By the keys alone: Enter on the line, ↓, → opens its ···, Escape closes one after the other.
    await page.focus(line(library.id));
    await t.press("Enter");
    await page.waitForSelector(".menu.unread-list", { timeout: 5000 });
    await t.press("ArrowDown");
    await t.press("ArrowRight");
    t.check(await waitFor(t, () => page.evaluate(() => Boolean(document.querySelector(".menu-sub"))), 5000), "→: its ···");
    await t.press("Escape");
    await t.press("Escape");
    t.check(await waitFor(t, async () => (await card()) === null && (await page.evaluate((selector) => document.activeElement === document.querySelector(selector), line(library.id))), 5000), "Escape: closed, the focus on the line again");

    // 添加文件夹…'s card, of a folder not added: the same list under its line.
    await openAddFolder(t);
    await page.waitForSelector('.folder-form-one input[name="path"]', { timeout: 5000 });
    await page.evaluate(() => { const input = document.querySelector('.folder-form-one input[name="path"]'); input.focus(); input.select(); });
    await page.keyboard.type(other.root);
    const cut = ".folder-form-one .folder-cut";
    t.check(await waitFor(t, () => page.evaluate((selector) => document.querySelector(selector)?.textContent === "有 2 个文件夹没有权限读取，里面的文件没有数进去", cut), 15000), "the add card's line");
    await page.click(cut);
    const unread = () => page.evaluate(() => [...document.querySelectorAll(".folder-form-one .folder-unread .menu-item")].map((row) => [...row.querySelectorAll(".mi-line")].map((node) => node.textContent).join(" @ ")));
    t.check((await waitFor(t, async () => (await unread()).length === 2, 5000)) && (await unread()).join() === "私人 @ 还没添加,合同 @ 归档/2019", "pressed: which, under it", (await unread()).join());
    await page.hover(".folder-unread .menu-item");
    await t.sleep(200);
    await picture("add-card");
    await page.click(".folder-unread .menu-item");
    t.check(await waitFor(t, () => requests.length === 2, 5000) && requests[1].preview === other.root && requests[1].path === "私人" && (await unread()).length === 2, "a row pressed: shown, the card stays", JSON.stringify(requests.at(-1)));
    await page.click(".folder-unread .menu-item:nth-child(2) .mi-more");
    await page.waitForSelector(".menu-sub .menu-item", { timeout: 5000 });
    await page.click(".menu-sub .menu-item");
    t.check(await waitFor(t, async () => (await copied()) === path.join(other.root, "归档", "2019", "合同"), 5000) && (await unread()).length === 2, "复制路径 there, the card stays", await copied());
    await page.click(cut);
    t.check(await waitFor(t, async () => (await unread()).length === 0, 5000), "pressed again: folded");
    await t.press("Escape");

    // More than a card should hold.
    const many = path.join(large.root, "项目", "旧");
    for (let at = 0; at < 1200; at += 100) await Promise.all(Array.from({ length: 100 }, (_, by) => fs.mkdir(path.join(many, `锁-${String(at + by).padStart(4, "0")}`), { recursive: true })));
    await close(many, true);
    t.check((await addByCommand(t, workbenchPost, large)).status === 200, "a folder with 1,200 it may not read");
    await openHome(t);
    t.check(await waitFor(t, () => page.evaluate((selector) => /有 1,200 个文件夹没有权限读取/.test(document.querySelector(selector)?.textContent ?? ""), line(large.id)), 30000), "counted whole", await page.evaluate((id) => document.querySelector(`.section[data-folder="${id}"]`)?.innerText ?? "no column", large.id) + JSON.stringify(await page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).coverage, large.id)).slice(0, 300));
    await page.evaluate((selector) => document.querySelector(selector).scrollIntoView({ block: "center" }), line(large.id));
    await page.click(line(large.id));
    t.check(await waitFor(t, async () => (await card())?.rows.length === 200, 10000), "the first 200 listed");
    const long = await card();
    t.check(long.rest === "还有 1,000 项没有列出" && long.box.height <= 384 && long.box.scrolls && long.inside, "in a box that scrolls, the rest counted under it", JSON.stringify({ ...long, rows: long.rows.length }));
    await picture("many");
    await t.press("Escape");

    // The read done while the page opens: its first answer still "reading", the word of its end said before the page's events were
    // open (held back here): the level is asked again once they are, so the line comes.
    const { identifier } = await page.evaluateOnNewDocument((id) => {
      const { fetch: real, EventSource: Events } = window;
      let first = true;
      window.fetch = async (...asked) => {
        const answer = await real(...asked);
        const url = new URL(String(asked[0]?.url ?? asked[0]), location.href);
        if (!first || url.pathname !== `/~${id}/__gallery/folder/level`) return answer;
        first = false;
        return new Response(JSON.stringify({ ...(await answer.json()), pending: true, coverage: { state: "running", unresolved: 2 } }), { status: 200, headers: { "Content-Type": "application/json" } });
      };
      window.EventSource = function (url) {
        if (!url.includes("?workspace")) return new Events(url);
        let made = null;
        const held = { close: () => made?.close() };
        setTimeout(() => { made = new Events(url); for (const on of ["onopen", "onmessage", "onerror"]) made[on] = held[on]; window.eventsOpen = true; }, 2500);
        return held;
      };
    }, library.id);
    await openHome(t);
    t.check(await page.evaluate((selector) => !document.querySelector(selector) && !window.eventsOpen, line(library.id)), "(a folder still read as the page opens: no line yet)");
    t.check(await waitFor(t, () => page.evaluate((selector) => document.querySelector(selector)?.textContent === "有 2 个文件夹没有权限读取", line(library.id)), 10000), "its read done before the page's events were open: the line comes all the same");
    await page.removeScriptToEvaluateOnNewDocument(identifier);

    // Not read for other reasons, which its rows say; in English too.
    await page.evaluateOnNewDocument((id) => {
      const real = window.fetch;
      window.fetch = async (...asked) => {
        const answer = await real(...asked);
        const url = new URL(String(asked[0]?.url ?? asked[0]), location.href);
        if (url.pathname !== `/~${id}/__gallery/folder/level` || url.searchParams.get("dir")) return answer;
        const body = await answer.json();
        const gaps = [{ path: "私人", reason: "denied" }, { path: "临时", reason: "changed" }, { path: "归档/2019/合同", reason: "io" }, { path: "项目/一个名字特别特别长的文件夹里面还有一个名字特别长的文件夹/照片", reason: "io" }];
        return new Response(JSON.stringify({ ...body, coverage: { state: "partial", cut: false, count: 4, reasons: { denied: 1, changed: 1, io: 2 }, gaps } }), { status: 200, headers: { "Content-Type": "application/json" } });
      };
    }, library.id);
    for (const language of ["zh", "en"]) {
      await page.evaluate((language) => localStorage.setItem("gallery:language", language), language);
      await openHome(t);
      const says = language === "zh" ? "有 3 个文件夹读不出来" : "3 folders unreadable";
      t.check(await waitFor(t, () => page.evaluate((selector) => document.querySelector(selector)?.textContent ?? null, line(library.id, "other")).then((text) => text === says), 20000), says);
      await page.click(line(library.id, "other"));
      await page.waitForSelector(".menu.unread-list", { timeout: 5000 });
      const why = (await card()).rows.map((row) => row.why).join();
      t.check(why === (language === "zh" ? "读的时候不在了,读的时候出错,读的时候出错" : "gone while reading,read error,read error"), "why, on each row", why);
      await page.hover(".menu.unread-list .menu-item:nth-child(3)");
      await t.sleep(200);
      await picture(`other-${language}`);
      await t.press("Escape");
    }
    await page.evaluate(() => localStorage.setItem("gallery:language", "zh"));
  } finally {
    for (const [target, below] of denied) await open(target, below).catch(() => {});
  }
}
