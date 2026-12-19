import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// loose-files (docs/folders.md "The lifecycle", A file Gallery does not know; docs/workbench.md "Trash menu and deletion"), in the
// real browser. folderLooseTrash: a picture no document is, in a column shown as 全部文件, moved by the batch's routes (asked first:
// a document links to it; its link written, its row where it went, no document made of it) and put back by the batch's 撤销;
// then deleted into Gallery's trash (`gallery: true`), its row gone; 设置 › 回收区 listing it with its folder's name and the icon of
// its row in 全部文件 (a picture's, not a Markdown document's); 恢复 putting it back, its row in 全部文件 again.
// GALLERY_LOOSE_SHOTS=<folder> takes the pictures (light and dark).

const SHOTS = process.env.GALLERY_LOOSE_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(400);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
};
const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const exists = (file) => fs.stat(file).then(() => true, () => false);
// A route of the folder's runtime (POST /~fp-<id>/__gallery/folder/<route>), with the workbench's token.
const folderPost = (t, folder, route, body) => t.page.evaluate(async ({ folder, route, body }) => {
  const { token } = await (await fetch("/__gallery/workspace/info")).json();
  const response = await fetch(`/~${folder}/__gallery/folder/${route}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}, { folder, route, body });

export async function folderLooseTrash(t, { openHome, waitFor, workbenchPost, settingsMenu }) {
  const root = path.join(t.root, "loose");
  await openHome(t);
  const png = Buffer.from(await t.page.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 160, height: 100 });
    const context = canvas.getContext("2d");
    context.fillStyle = "#9cc3e6";
    context.fillRect(0, 0, 160, 100);
    return canvas.toDataURL("image/png").split(",")[1];
  }), "base64");
  await write(path.join(root, "notes.md"), "# 笔记\n\n图 ![x](pics/x.png)\n");
  await write(path.join(root, "pics", "x.png"), png);
  await write(path.join(root, "pics", "y.pdf"), "%PDF-1.4\n%%EOF\n");
  await write(path.join(root, "archive", "keep.md"), "# 留着\n");
  const folder = { root, id: null };
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder");
  await openHome(t);
  const section = `.section[data-folder="${folder.id}"]`;
  const row = (relative) => `${section} .row[data-path="${relative}"]`;
  const has = (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);
  t.check(await waitFor(t, () => has(`${section} .row.folder-doc[data-path="notes.md"]`), 10000), "its document's row");
  const docIcon = await t.page.evaluate((selector) => document.querySelector(`${selector} .pg-icon .ic`)?.innerHTML ?? "", `${section} .row.folder-doc[data-path="notes.md"]`);

  // 显示全部文件, from the column's menu.
  const headAt = await t.page.evaluate((id) => { const rect = document.querySelector(`.sec-head[data-column="${id}"]`).getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, folder.id);
  await t.page.mouse.click(headAt.x, headAt.y, { button: "right" });
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await t.page.evaluate(() => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "显示全部文件").click());
  t.check(await waitFor(t, () => has(row("pics")), 8000), "全部文件: the folder of pictures");
  await t.press("Escape");
  await t.page.click(row("pics"));
  t.check(await waitFor(t, () => has(`${section} .row.entry-file[data-path="pics/x.png"]`), 8000), "the picture's row, a file's (no document)");
  const fileIcon = await t.page.evaluate((selector) => document.querySelector(`${selector} .pg-icon .ic`)?.innerHTML ?? "", row("pics/x.png"));
  await shot(t, "1-all-files");

  // Moved by the batch's routes: asked first (notes.md links it), then its link written; its row where it went; 撤销.
  const plan = await folderPost(t, folder.id, "batch-plan", { op: "move", items: [{ file: "pics/x.png" }], to: "archive" });
  t.check(plan.status === 200 && plan.body.items[0].verdict === "ok" && plan.body.ask === "links", "planned: ok, the link asked about", JSON.stringify(plan.body));
  const moved = await folderPost(t, folder.id, "batch-run", { batch: plan.body.batch, links: "update" });
  t.check(moved.status === 200 && moved.body.results[0].state === "done", "moved", JSON.stringify(moved.body));
  t.check(await fs.readFile(path.join(root, "notes.md"), "utf8") === "# 笔记\n\n图 ![x](archive/x.png)\n", "its link written");
  await t.page.click(row("archive"));
  t.check(await waitFor(t, async () => (await has(row("archive/x.png"))) && !(await has(row("pics/x.png"))), 10000), "its row where it went");
  t.check(!(await has(`${section} .row.folder-doc[data-path="archive/x.png"]`)), "no document made of it");
  const back = await folderPost(t, folder.id, "batch-undo", { batch: plan.body.batch });
  t.check(back.status === 200 && back.body.results[0].state === "undone", "撤销", JSON.stringify(back.body));
  t.check(await waitFor(t, async () => (await has(row("pics/x.png"))) && !(await has(row("archive/x.png"))), 10000), "its row back");
  t.check(await fs.readFile(path.join(root, "notes.md"), "utf8") === "# 笔记\n\n图 ![x](pics/x.png)\n", "its link back");

  // Deleted into Gallery's own trash (as where the system's bin cannot take it and the reader said yes).
  const deleting = await folderPost(t, folder.id, "batch-plan", { op: "trash", items: [{ file: "pics/x.png" }] });
  t.check(deleting.body.impact?.files === 1 && deleting.body.impact.links.count === 1, "the delete's impact: one file, one document links it", JSON.stringify(deleting.body));
  const gone = await folderPost(t, folder.id, "batch-run", { batch: deleting.body.batch, gallery: true });
  t.check(gone.status === 200 && gone.body.results[0].where === "gallery" && gone.body.results[0].entry?.kind === "folder-file", "into Gallery's trash, kind folder-file", JSON.stringify(gone.body));
  t.check(!(await exists(path.join(root, "pics", "x.png"))), "out of the folder");
  t.check(await waitFor(t, async () => !(await has(row("pics/x.png"))), 10000), "its row gone");

  // 设置 › 回收区 (the workbench reads its list again as it starts: the delete was the batch's routes', not its own command): listed
  // with its folder's name, the icon of its row in 全部文件.
  await t.page.reload({ waitUntil: "load" });
  t.check(await waitFor(t, () => has(row("pics")), 15000), "reloaded: 全部文件 still");
  await settingsMenu(t, "回收区");
  await t.page.waitForSelector(".trash-item", { timeout: 5000 });
  const listed = await t.page.evaluate(() => [...document.querySelectorAll(".trash-item")].map((item) => ({ title: item.querySelector(".trash-name .t")?.textContent, where: item.querySelector(".trash-where")?.textContent ?? "", tip: item.querySelector(".trash-name")?.getAttribute("data-tip"), icon: item.querySelector(".settings-icon .ic")?.innerHTML ?? "" })));
  // Its title, then its folder's name and its place in grey after it (loose/pics), the whole path under the pointer.
  const entry = listed.find((item) => item.title === "x.png" && item.where === "loose/pics");
  t.check(entry && entry.tip === "pics/x.png", "in 回收区 with its folder's name, its place under the pointer", JSON.stringify(listed.map(({ title, where, tip }) => ({ title, where, tip }))));
  t.check(entry?.icon === fileIcon && entry.icon !== docIcon, "its icon its row's in 全部文件 (a picture's), not a Markdown document's");
  await shot(t, "2-trash-list");
  await t.page.evaluate(() => [...document.querySelectorAll(".trash-item")].find((item) => item.querySelector(".trash-name .t")?.textContent === "x.png").querySelector('.setting-recover').click());
  t.check(await waitFor(t, () => exists(path.join(root, "pics", "x.png")), 8000), "恢复: back where it was");
  await t.press("Escape");
  if (await t.page.evaluate((selector) => document.querySelector(selector)?.getAttribute("aria-expanded") !== "true", row("pics"))) await t.page.click(row("pics"));
  t.check(await waitFor(t, () => has(row("pics/x.png")), 10000), "its row in 全部文件 again");
  t.check((await fs.readFile(path.join(root, "pics", "x.png"))).equals(png), "whole");
  t.check(!(await has(`${section} .row.folder-doc[data-path="pics/x.png"]`)), "still no document");
  await shot(t, "3-restored");
}
