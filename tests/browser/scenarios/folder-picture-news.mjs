// A local picture that comes after the words naming it, or is drawn again under its name (docs/folders.md "The pictures of an open page";
// src/editor/page/pictures-live.mjs, assets-live.mjs; src/server/page-pictures.mjs, picture-watch.mjs).
//
// folderPictureNews: an Agent writes the references first and draws the pictures after, in every place a picture may stand (a folder made with
// it, ../, one git leaves out, build/, .fig/, amid words, an <img>, a table's cell, a name of Chinese and spaces; a vault's embeds, by a path,
// by a name alone, in its attachments folder, in a note shown opened): each comes in where its stand-in was, by itself, the page not loaded
// anew; drawn again, taken away and put back, it is shown as it is now. Meanwhile the reader types: no letter lost, no card, the file's
// references as they were, no step of the undo. Drawn in a folder beside and renamed into place with it, the same; a block with its picture
// deleted, the picture drawn again, the block brought back by Ctrl+Z: as it is now. The same of a file opened by its path (.claude/plan.md), of
// one in no folder of Gallery's (whose folder, and the one above, may be renamed while its page is open), of a Gallery document, of 演示视图, of
// a picture half written as the page asked for it. One of the web is asked for once.
// folderPictureLooks: what it costs, and what a look does. Five hundred pictures: one question as the page starts and one at a look; a
// thousand files written beside them: none; all five hundred drawn again: a few. A picture nowhere is not asked for by the clock. With the
// news lost, a look brings it in; a page the workbench kept out of sight has it as it is shown again, the page itself, not loaded anew.
import fs from "node:fs/promises";
import path from "node:path";
import { locateFiles } from "../folder-locate.mjs";
import { addByCommand } from "./folder-sidebar.mjs";
import { png as drawn } from "./folder-web.mjs";
import { shownFrame, sourceFolder } from "./source-view.mjs";

const png = (size) => drawn(size, size, [200, 60, 60]);
const put = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
const ROUTE = "/__gallery/folder/pictures";
// Each picture of the file's on the page: { ref (as written), said: "missing" (its stand-in), "shown <width>", "none" (the browser's own) }.
const pictures = (target) => target.evaluate(() => [...document.querySelectorAll("main img")].filter((image) => /\/__gallery\/|^data:/.test(image.getAttribute("src") ?? "")).map((image) => ({
  ref: image.getAttribute("data-ge-src") || image.getAttribute("src"),
  said: image.getAttribute("data-ge-broken") ?? (image.complete && image.naturalWidth ? `shown ${image.naturalWidth}` : "none"),
})));
const allSay = async (target, word) => {
  const now = await pictures(target).catch(() => []);
  return now.length > 0 && now.every(({ said }) => said === word);
};
const saidNow = async (target) => JSON.stringify(await pictures(target).catch(() => [])).slice(0, 700);
// The questions a page asks (their bodies), and the addresses asked for.
const listening = (t) => {
  const asked = [];
  const urls = [];
  const on = (request) => {
    urls.push(request.url());
    if (request.method() === "POST" && request.url().endsWith(ROUTE)) asked.push(JSON.parse(request.postData() ?? "{}"));
  };
  t.page.on("request", on);
  return { asked, urls, off: () => t.page.off("request", on) };
};

export async function folderPictureNews(t, { openHome, waitFor, workbenchPost }) {
  const origin = () => new URL(t.home()).origin;
  const folderOf = async (name) => {
    const folder = { root: path.join(t.root, name) };
    await fs.rm(folder.root, { recursive: true, force: true });
    await put(path.join(folder.root, "keep.txt"), "留着\n");
    return { folder, at: (relative) => path.join(folder.root, ...relative.split("/")) };
  };
  const register = async ({ folder }) => t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const open = async (folder, relative, query = "") => {
    const doc = (await locateFiles(new URL(t.home()).port, folder.id, [relative]))[relative];
    await t.page.goto(`${origin()}/~${folder.id}/generated/${doc}.html${query}`, { waitUntil: "load" });
    if (!query) await t.ready();
    await t.page.evaluate(() => { window.__samePage = true; });
  };
  const same = () => t.page.evaluate(() => window.__samePage === true);
  await openHome(t);

  // ---------- the words first, the pictures after, while the reader types ----------
  const plain = await folderOf("picture-news");
  const REFS = [["figs/a.png", "稿/figs/a.png"], ["../b.png", "b.png"], ["ignored/c.png", "稿/ignored/c.png"], ["build/d.png", "稿/build/d.png"], [".fig/e.png", "稿/.fig/e.png"], ["figs/%E5%9B%BE%201.png", "稿/figs/图 1.png"], ["figs/amid.png", "稿/figs/amid.png"], ["figs/html.png", "稿/figs/html.png"], ["figs/cell.png", "稿/figs/cell.png"]];
  const refs = `${REFS.slice(0, 6).map(([ref]) => `![图](${ref})`).join("\n\n")}\n\n字里的图 ![小图](${REFS[6][0]}) 后面还有字。\n\n<img src="${REFS[7][0]}" width="200">\n\n| 甲 | 乙 |\n| --- | --- |\n| ![](${REFS[8][0]}) | 字 |\n`;
  const file = plain.at("稿/late.md");
  await put(plain.at(".gitignore"), "ignored/\n");
  await put(file, "# 晚来的图\n\n读者的一段。\n");
  await register(plain);
  await open(plain.folder, "稿/late.md");
  await fs.writeFile(file, `# 晚来的图\n\n读者的一段。\n\n${refs}`);
  const waited = await waitFor(t, async () => (await pictures(t.page)).length === REFS.length && (await allSay(t.page, "missing")), 12000);
  t.check(waited, "each picture not there yet is its stand-in", await saidNow(t.page));
  await t.page.evaluate(() => { window.__samePage = true; });
  const at = await t.page.evaluate(() => {
    const block = [...document.querySelectorAll("main p")].find((each) => each.textContent.includes("读者的一段"));
    const rect = block.getBoundingClientRect();
    return { x: rect.left + 60, y: rect.top + rect.height / 2 };
  });
  await t.page.mouse.click(at.x, at.y);
  await t.page.keyboard.press("End");
  // (Each frame: no picture blank, none there and then not.)
  await t.page.evaluate(() => {
    window.__blank = [];
    const look = () => {
      for (const image of document.querySelectorAll("main img")) if (!image.hasAttribute("data-ge-broken") && !(image.complete && image.naturalWidth)) window.__blank.push(image.getAttribute("src"));
      window.__looking = requestAnimationFrame(look);
    };
    look();
  });
  const blank = () => t.page.evaluate(() => window.__blank);
  const typed = "abcdefghijklmnopqrstuvwxyz0123456789";
  const drawing = (async () => {
    for (const [, relative] of REFS) {
      await put(plain.at(relative), png(120));
      await t.sleep(120);
    }
  })();
  for (const letter of typed) {
    await t.page.keyboard.type(letter);
    await t.sleep(40);
  }
  await drawing;
  t.check(await waitFor(t, () => allSay(t.page, "shown 120"), 6000), "each comes in by itself once it is drawn", await saidNow(t.page));
  const page = await t.page.evaluate(() => ({
    words: [...document.querySelectorAll("main p")].find((each) => each.textContent.includes("读者的一段"))?.textContent ?? "",
    cards: document.querySelectorAll(".ge-conflict").length, left: document.querySelectorAll("[data-ge-stands-for], [data-ge-broken]").length,
    typing: getSelection().anchorNode?.textContent?.includes("读者的一段") ?? false,
  }));
  t.check(page.words === `读者的一段。${typed}` && page.cards === 0 && page.typing, "no letter typed meanwhile is lost, no card, the caret where it was", JSON.stringify(page));
  t.check(page.left === 0 && (await same()), "nothing of the stand-ins is left, and the page is the same page", JSON.stringify(page));
  const kept = await waitFor(t, async () => (await fs.readFile(file, "utf8")) === `# 晚来的图\n\n读者的一段。${typed}\n\n${refs}`, 6000);
  t.check(kept, "the file has the reader's words, its references as they were written", (await fs.readFile(file, "utf8")).slice(0, 600));
  for (const [, relative] of REFS) await put(plain.at(relative), png(140));
  t.check(await waitFor(t, () => allSay(t.page, "shown 140"), 6000), "drawn again under their names: shown as they are now", await saidNow(t.page));
  t.check((await blank()).length === 0, "the stand-in, then the picture, then the new one: blank in no frame", JSON.stringify((await blank()).slice(0, 3)));
  await t.page.evaluate(() => cancelAnimationFrame(window.__looking));
  await fs.rm(plain.at("稿/figs/a.png"));
  await t.sleep(700);
  t.check(await allSay(t.page, "shown 140"), "one taken away: what was shown stays", await saidNow(t.page));
  for (const [, relative] of REFS) await put(plain.at(relative), png(160));
  t.check(await waitFor(t, () => allSay(t.page, "shown 160"), 6000), "put back: shown again", await saidNow(t.page));
  await t.page.mouse.click(at.x, at.y);
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("z");
  await t.page.keyboard.up("Control");
  const undone = await waitFor(t, () => t.page.evaluate(() => ![...document.querySelectorAll("main p")].some((each) => /读者的一段。.*9$/.test(each.textContent))), 3000);
  t.check(undone && (await allSay(t.page, "shown 160")), "Ctrl+Z takes back the reader's words, none of the pictures", await saidNow(t.page));

  // ---------- drawn beside and renamed into place with their folder; a block brought back ----------
  await put(plain.at("换.md"), "# 换\n\n读者的一段。\n\n![](画/p.png)\n\n![](out/q.png)\n\n末段。\n");
  await open(plain.folder, "换.md");
  t.check(await waitFor(t, async () => (await pictures(t.page)).length === 2 && (await allSay(t.page, "missing")), 8000), "two whose folders are not there yet", await saidNow(t.page));
  for (const size of [120, 140]) {
    await put(plain.at("画的/p.png"), png(size));
    await put(plain.at("tmp/q.png"), png(size));
    await t.sleep(700);
    for (const [from, to] of [["画的", "画"], ["tmp", "out"]]) {
      if (size === 140) await fs.rename(plain.at(to), plain.at(`${to}.old`));
      await fs.rename(plain.at(from), plain.at(to));
    }
    t.check(await waitFor(t, () => allSay(t.page, `shown ${size}`), 6000), size === 120 ? "their folders renamed into place: they come in" : "others put in their place: shown as they are now", await saidNow(t.page));
  }
  const words = await t.page.evaluate(() => {
    const rect = [...document.querySelectorAll("main p")].find((each) => each.textContent.includes("读者的一段")).getBoundingClientRect();
    return { x: rect.left + 40, y: rect.top + rect.height / 2 };
  });
  await t.page.mouse.click(words.x, words.y);
  for (const pressed of ["Escape", "ArrowDown", "Delete"]) {
    await t.sleep(250);
    await t.page.keyboard.press(pressed);
  }
  const without = await waitFor(t, async () => (await pictures(t.page)).length === 1 && !(await fs.readFile(plain.at("换.md"), "utf8")).includes("画/p.png"), 6000);
  t.check(without, "a block deleted with its picture", await saidNow(t.page));
  await put(plain.at("画/p.png"), png(160));
  await put(plain.at("out/q.png"), png(160));
  await waitFor(t, () => allSay(t.page, "shown 160"), 6000);
  await t.sleep(500);
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("z");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await pictures(t.page)).length === 2 && (await allSay(t.page, "shown 160")), 6000), "brought back by Ctrl+Z it is the picture as it was drawn meanwhile", await saidNow(t.page));

  // ---------- a vault's embeds, and the pictures of a note shown opened ----------
  const vault = await folderOf("picture-vault");
  await put(vault.at(".obsidian/app.json"), JSON.stringify({ attachmentFolderPath: "附件" }));
  await put(vault.at("另一篇.md"), "# 另一篇\n\n![](figs/note.png)\n");
  await put(vault.at("库.md"), "# 库\n\n![[figs/path.png]]\n\n![[只有名字.png]]\n\n![[附件里的.png]]\n\n![[另一篇]]\n");
  await register(vault);
  await open(vault.folder, "库.md");
  const VAULT = ["figs/path.png", "深/里面/只有名字.png", "附件/附件里的.png", "figs/note.png"];
  t.check(await waitFor(t, async () => (await pictures(t.page)).length === 4 && (await allSay(t.page, "missing")), 8000), "a vault's four not there yet", await saidNow(t.page));
  for (const size of [120, 140]) {
    for (const relative of VAULT) await put(vault.at(relative), png(size));
    t.check(await waitFor(t, () => allSay(t.page, `shown ${size}`), 6000), `an embed by its path, by its name, of the attachments folder, and one in a note shown opened: ${size === 120 ? "come in" : "shown as they are now"}`, await saidNow(t.page));
  }

  // ---------- a file opened by its path, a Gallery document, 演示视图 ----------
  const NATIVE = "3f3f3f3f-0000-4000-8000-000000005501";
  await put(plain.at(".claude/plan.md"), "# 计划\n\n![](figs/p.png)\n");
  await put(plain.at("页.html"), `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="gallery:format" content="1">\n<meta name="gallery:id" content="${NATIVE}">\n<title>页</title>\n</head>\n<body>\n<main class="doc-page">\n  <header class="doc-header"><h1 class="doc-title">页</h1></header>\n  <figure class="doc-image"><img src="assets/late.png" alt=""></figure>\n  <figure class="doc-image"><img src="build/late.png" alt=""></figure>\n</main>\n</body>\n</html>\n`);
  await put(plain.at("演.md"), "# 演\n\n![](figs/shown.png)\n");
  for (const [relative, query, files, none] of [[".claude/plan.md", "", [".claude/figs/p.png"], "missing"], ["页.html", "", ["assets/late.png", "build/late.png"], "none"], ["演.md", "?present", ["figs/shown.png"], "none"]]) {
    await open(plain.folder, relative, query);
    t.check(await waitFor(t, async () => (await pictures(t.page)).length === files.length && (await allSay(t.page, none)), 8000), `${relative}${query}: not there yet`, await saidNow(t.page));
    await t.sleep(500);
    for (const size of [120, 140]) {
      for (const each of files) await put(plain.at(each), png(size));
      t.check(await waitFor(t, () => allSay(t.page, `shown ${size}`), 6000), `${relative}${query}: ${size === 120 ? "comes in" : "shown as it is now"}`, await saidNow(t.page));
    }
    t.check(await same(), `${relative}${query}: the page not loaded anew`);
  }

  // ---------- one half written as the page asks for it; one of the web ----------
  const whole = png(300);
  const web = listening(t);
  await put(plain.at("figs/half.png"), whole.subarray(0, Math.floor(whole.length / 3)));
  await put(plain.at("半.md"), "# 半\n\n![](figs/half.png)\n\n![](http://127.0.0.1:9/none.png)\n");
  await open(plain.folder, "半.md");
  const swapped = () => t.page.evaluate(() => Number(document.documentElement.getAttribute("data-ge-files-swapped") ?? 0));
  await t.sleep(700);
  await fs.appendFile(plain.at("figs/half.png"), whole.subarray(Math.floor(whole.length / 3)));
  t.check(await waitFor(t, async () => (await swapped()) === 1 && (await pictures(t.page))[0].said === "shown 300", 6000), "one half written is shown whole once it is", `${await saidNow(t.page)} ${await swapped()}`);
  await t.page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await t.sleep(1200);
  t.check(web.urls.filter((url) => url.includes("none.png")).length === 1 && (await pictures(t.page))[1]?.said === "unreachable", "one of the web is asked for once", JSON.stringify(web.urls.filter((url) => url.includes("none.png"))));
  web.off();

  // ---------- a file opened by itself, in no folder of Gallery's ----------
  const above = path.join(t.root, "picture-alone");
  const alone = path.join(above, "里面");
  await put(path.join(alone, "a.md"), "# 单独\n\n![](assets/x.png)\n");
  const loose = await workbenchPost(t, "loose", { path: path.join(alone, "a.md") });
  t.check(loose.status === 200, "the file opened by itself", JSON.stringify(loose.body).slice(0, 200));
  await t.page.goto(`${origin()}/~${loose.body.id}/generated/${loose.body.doc.id}.html`, { waitUntil: "load" });
  await t.ready();
  t.check(await waitFor(t, () => allSay(t.page, "missing"), 6000), "its picture not there yet, nor the folder it goes in", await saidNow(t.page));
  await t.sleep(500);
  // (Nobody's folder to hold: on Windows a watch in it would.)
  const free = async (when) => {
    const held = [];
    for (const folder of [alone, above]) {
      const refused = await fs.rename(folder, `${folder}-2`).then(() => null, (error) => error.code);
      if (refused) held.push(`${path.basename(folder)} ${refused}`);
      else await fs.rename(`${folder}-2`, folder);
    }
    t.check(held.length === 0, `its folder and the one above may be renamed while its page is open, ${when}`, held.join());
  };
  await free("the picture missing");
  for (const size of [120, 140]) {
    await put(path.join(alone, "assets", "x.png"), png(size));
    t.check(await waitFor(t, () => allSay(t.page, `shown ${size}`), 6000), size === 120 ? "it comes in, the folder made with it" : "it is shown as it is now", await saidNow(t.page));
  }
  await free("the picture shown");
  await fs.rm(path.join(alone, "assets"), { recursive: true });
  await t.sleep(400);
  await put(path.join(alone, "assets", "x.png"), png(160));
  t.check(await waitFor(t, () => allSay(t.page, "shown 160"), 6000), "its folder deleted and made again: shown again", await saidNow(t.page));
  t.check(t.takeErrors().length === 0, "no page errors");
}

export async function folderPictureLooks(t, { openHome, waitFor, workbenchPost }) {
  const MANY = 500;
  const made = await sourceFolder(t, { openHome, workbenchPost }, "picture-looks", {
    "多.md": `# 多\n\n${Array.from({ length: MANY }, (_, index) => `![](many/${index}.png)`).join("\n\n")}\n`,
    "没有.md": "# 没有\n\n读者的一段。\n\n![](figs/nowhere.png)\n",
    "留着.md": "# 留着\n\n一段。\n\n![](build/kept.png)\n",
    "别的.md": "# 别的\n\n另一段。\n",
    // (All there before the folder is added: no news of them is on its way as the page asks.)
    ...Object.fromEntries(Array.from({ length: MANY }, (_, index) => [`many/${index}.png`, png(8)])),
  });
  const at = (relative) => path.join(made.root, ...relative.split("/"));
  await put(at("build/kept.png"), png(20));
  const ids = {};
  for (const name of ["多.md", "没有.md", "留着.md", "别的.md"]) await waitFor(t, async () => (ids[name] = await made.idOf(name)), 8000);
  const heard = listening(t);
  const go = async (name) => {
    await made.click(name);
    const frame = await shownFrame(t, waitFor, ids[name]);
    t.check(Boolean(frame), `${name} shown`);
    await waitFor(t, () => frame.evaluate(() => document.documentElement.hasAttribute("data-ge-editing")).catch(() => false), 15000);
    return frame;
  };
  const of = (name) => heard.asked.filter((body) => body.slug === ids[name]);
  const look = (frame) => frame.evaluate(() => { window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); window.top.dispatchEvent(new Event("focus")); });

  // ---------- one question for five hundred ----------
  const many = await go("多.md");
  await waitFor(t, () => of("多.md").length > 0, 15000);
  await t.sleep(1500);
  t.check(of("多.md").length === 1 && of("多.md")[0].pictures.length === MANY, "one question as the page starts, of all its pictures", of("多.md").map((body) => body.pictures.length).join());
  await look(many);
  await t.sleep(1500);
  t.check(of("多.md").length === 2 && of("多.md")[1].pictures.length === MANY, "one at a look, whatever told of it", of("多.md").map((body) => body.pictures.length).join());
  await Promise.all(Array.from({ length: 1000 }, (_, index) => put(at(`many/other-${index}.png`), png(4))));
  await t.sleep(2500);
  t.check(of("多.md").length === 2, "a thousand files written beside them: none", String(of("多.md").length));
  await Promise.all(Array.from({ length: MANY }, (_, index) => put(at(`many/${index}.png`), png(12))));
  const again = await waitFor(t, () => many.evaluate((most) => [...document.querySelectorAll("main img")].filter((image) => image.naturalWidth === 12).length === most, MANY), 30000);
  t.check(again && of("多.md").length < 40, "all of them drawn again: shown as they are, for a few questions", `${of("多.md").length} questions, ${await many.evaluate(() => [...document.querySelectorAll("main img")].filter((image) => image.naturalWidth === 12).length)} shown`);

  // ---------- one that is nowhere, then news lost ----------
  const nowhere = await go("没有.md");
  await waitFor(t, () => of("没有.md").length > 0, 15000);
  await t.sleep(1000);
  const before = [of("没有.md").length, heard.urls.filter((url) => url.includes("nowhere.png")).length];
  await t.sleep(5000);
  t.check(before[0] === 1 && of("没有.md").length === 1 && heard.urls.filter((url) => url.includes("nowhere.png")).length === before[1], "one that is nowhere is not asked for by the clock", `${before} ${of("没有.md").length}`);
  // (The news taken away before the page's own listener hears it, as a drive that tells none.)
  await nowhere.evaluate(() => { const own = EventTarget.prototype.dispatchEvent; window.dispatchEvent = function (event) { return event.type === "doc-pictures-written" ? true : own.call(this, event); }; });
  await put(at("figs/nowhere.png"), png(30));
  await t.sleep(1500);
  t.check(await allSay(nowhere, "missing"), "with the news lost it is not there yet", await saidNow(nowhere));
  await look(nowhere);
  t.check(await waitFor(t, () => allSay(nowhere, "shown 30"), 4000), "a look brings it in", await saidNow(nowhere));

  // ---------- a page kept out of sight ----------
  const kept = await go("留着.md");
  t.check(await waitFor(t, () => allSay(kept, "shown 20"), 5000), "the page to be kept shows its picture", await saidNow(kept));
  await waitFor(t, () => of("留着.md").length > 0, 8000);
  await kept.evaluate(() => { window.__samePage = true; });
  await go("别的.md");
  const rests = await waitFor(t, () => kept.evaluate(() => document.documentElement.hasAttribute("data-doc-resting")).catch(() => false), 8000);
  t.check(rests, "it is kept out of sight");
  const asked = of("留着.md").length;
  await put(at("build/kept.png"), png(40));
  await t.sleep(1200);
  t.check(of("留着.md").length === asked, "it asks nothing while it is kept", String(of("留着.md").length));
  const back = await go("留着.md");
  t.check(await waitFor(t, () => allSay(back, "shown 40"), 5000), "shown again, its picture is as it was drawn meanwhile", await saidNow(back));
  t.check(await back.evaluate(() => window.__samePage === true), "the page itself, not loaded anew");
  heard.off();
  t.check(t.takeErrors().length === 0, "no page errors");
}
