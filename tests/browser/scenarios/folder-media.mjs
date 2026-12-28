import fs from "node:fs/promises";
import path from "node:path";
import { MEDIA_DIR } from "../../fixtures/media/index.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// The pictures, PDFs, sounds and videos of a folder in 文档 (0.5.5; docs/folders.md "Which formats show"). folderMedia: 添加文件夹…'s card counts
// them after the documents (two workbooks as tables). The folder added: they are listed after each level's documents, their kind's icon and
// their extension on them, a folder of pictures alone among the folders, none of assets/; a click opens the file's own view, its row marked, no
// record made of it; the search finds one by its name. 文件夹设置… has PDF, 图片 and 音视频 after LaTeX, ticked, their extensions in their tips;
// 音视频 unticked takes sounds and videos away and writes both, ticked brings both back; 图片 unticked takes the folder of pictures too.
// GALLERY_MEDIA_SHOTS=<folder>: pictures (light and dark, 1536 by 864 at 125 %).

const SHOTS = process.env.GALLERY_MEDIA_SHOTS ?? "";
const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const fixture = (relative) => fs.readFile(path.join(MEDIA_DIR, ...relative.split("/")));

export async function folderMedia(t, { openHome, waitFor, workbenchPost, sideColumnMenu }) {
  if (SHOTS) await t.page.setViewport({ width: 1536, height: 864, deviceScaleFactor: 1.25 });
  const shot = async (name) => {
    if (!SHOTS) return;
    await fs.mkdir(SHOTS, { recursive: true });
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await t.sleep(400);
      await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`), captureBeyondViewport: false });
    }
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  };
  const folder = { root: path.join(t.root, "folder-media", "装修"), id: null, state: null };
  const files = {
    "预算.md": "# 预算\n\n![](assets/贴进来的.png)\n", "进度.md": "# 进度\n",
    "assets/贴进来的.png": await fixture("image/alpha.png"),
    "合同.pdf": await fixture("pdf/outline-3pages.pdf"), "平面图.png": await fixture("image/photo.jpg"),
    "报价录音.mp3": await fixture("audio/tone.mp3"), "现场.mp4": await fixture("video/h264-aac-faststart.mp4"),
    "现场照片/厨房.jpg": await fixture("image/photo.jpg"), "现场照片/客厅.jpg": await fixture("image/photo.jpg"),
    "报价/甲.xlsx": "PK", "报价/乙.xlsx": "PK",
  };
  for (const [relative, data] of Object.entries(files)) await write(path.join(folder.root, ...relative.split("/")), data);
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);

  // ---------- 添加文件夹…: what is there ----------
  await t.page.click(".sb-new");
  await t.page.waitForSelector(".menu-item.active", { timeout: 5000 });
  await t.press("End");
  await t.press("Enter");
  await t.page.waitForSelector(".folder-form-one .folder-path input", { timeout: 5000 });
  await t.page.type(".folder-form-one .folder-path input", folder.root);
  const counted = () => t.page.evaluate(() => document.querySelector(".folder-form-one .folder-preview")?.textContent ?? "");
  t.check(await waitFor(t, async () => (await counted()) === "2 篇 Markdown、2 个表格，另有 3 张图片、1 个 PDF、2 个音视频", 8000), "the documents by what they are, then the rest; none of assets/", await counted());
  await shot("add-card");
  await t.press("Escape");

  // ---------- the column ----------
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  const section = `.section[data-folder="${folder.id}"]`;
  const rows = () => t.page.evaluate((section) => [...document.querySelectorAll(`${section} .row[data-path]`)].map((node) => `${node.classList.contains("entry-file") ? "file" : node.classList.contains("folder-dir") ? "dir" : "doc"}:${node.dataset.path}`), section);
  const are = async (wanted, says) => t.check(await waitFor(t, async () => JSON.stringify(await rows()) === JSON.stringify(wanted), 12000), says, JSON.stringify(await rows()));
  const all = ["dir:报价", "dir:现场照片", "doc:进度.md", "doc:预算.md", "file:报价录音.mp3", "file:合同.pdf", "file:平面图.png", "file:现场.mp4"];
  await are(all, "after the documents; the folder of photos a folder; assets/ none");
  const row = (relative) => `${section} .row[data-path="${relative}"]`;
  await t.page.click(row("现场照片"));
  await are([all[0], all[1], "file:现场照片/厨房.jpg", "file:现场照片/客厅.jpg", ...all.slice(2)], "the photos in their folder");
  const looks = await t.page.evaluate((section) => [...document.querySelectorAll(`${section} .row.entry-file`)].map((node) => [node.querySelector(".row-ext")?.textContent, Boolean(node.querySelector("svg"))]), section);
  t.check(JSON.stringify(looks.map(([ext]) => ext)) === JSON.stringify([".jpg", ".jpg", ".mp3", ".pdf", ".png", ".mp4"]) && looks.every(([, icon]) => icon), "an icon and the extension on each", JSON.stringify(looks));
  await t.page.click(row("平面图.png"));
  t.check(await waitFor(t, () => t.page.evaluate((at) => document.querySelector(at)?.classList.contains("selected"), row("平面图.png")), 10000), "its row marked");
  t.check((await t.page.evaluate(() => decodeURIComponent(location.hash))).includes("file=平面图.png"), "the file's own view", await t.page.evaluate(() => location.hash));
  await t.sleep(800);
  await are([all[0], all[1], "file:现场照片/厨房.jpg", "file:现场照片/客厅.jpg", ...all.slice(2)], "still a file row: no record of it");
  await t.page.mouse.move(900, 500);
  await shot("column");

  // ---------- the search ----------
  await t.page.click(".sb-search");
  await t.page.waitForSelector(".search-bar input", { timeout: 5000 });
  await t.page.type(".search-bar input", "厨房");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".search-item")?.dataset.path === "现场照片/厨房.jpg"), 8000), "the search finds a photo by its name");
  await t.press("Escape");
  await t.sleep(300);

  // ---------- the settings ----------
  await sideColumnMenu(t, folder.id, "文件夹设置…");
  await t.page.waitForSelector(".folder-settings-formats .folder-format", { timeout: 8000 });
  const boxes = () => t.page.evaluate(() => [...document.querySelectorAll(".folder-settings-formats .folder-format")].map((node) => [node.textContent, node.getAttribute("aria-checked"), node.dataset.tip]));
  const last = (await boxes()).slice(-3);
  t.check(JSON.stringify(last.map(([name, on]) => [name, on])) === JSON.stringify([["PDF", "true"], ["图片", "true"], ["音视频", "true"]]) && last[1][2].startsWith(".png、.jpg") && last[2][2].includes(".mp4"), "PDF, 图片, 音视频, ticked", JSON.stringify(last));
  await t.page.mouse.move(2, 2);
  await shot("settings");
  const flip = (name) => t.page.evaluate((name) => [...document.querySelectorAll(".folder-settings-formats .folder-format")].find((node) => node.textContent === name).click(), name);
  const stored = async () => JSON.stringify(JSON.parse(await fs.readFile(path.join(folder.state, "settings.json"), "utf8").catch(() => "{}")).hidden ?? null);
  const open = (list) => list.flatMap((each) => (each === "dir:现场照片" ? [each, "file:现场照片/厨房.jpg", "file:现场照片/客厅.jpg"] : [each]));
  await flip("音视频");
  await are(open(all.filter((each) => !/\.mp[34]$/.test(each))), "音视频 unticked: no sound, no video");
  t.check((await stored()) === '["audio","video"]', "both written", await stored());
  await flip("图片");
  await are(["dir:报价", "doc:进度.md", "doc:预算.md", "file:合同.pdf"], "图片 unticked: the folder of photos gone too");
  await shot("settings-off");
  await flip("音视频");
  await flip("图片");
  await are(open(all), "ticked again: all back");
  t.check((await stored()) === "[]", "none hidden", await stored());
  await t.press("Escape");
  t.check(t.takeErrors().length === 0, "no page error");
}
