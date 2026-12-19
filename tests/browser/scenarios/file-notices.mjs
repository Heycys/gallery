import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { MEDIA_DIR } from "../../fixtures/media/index.mjs";
import { writeBigPdf } from "../../fixtures/media/build.mjs";
import { fakeDesktop, move, shots, state } from "./split-view-nav.mjs";

// A file view's one-line notices on the workbench's toast (the user's 2026-12-16: 文件已更新 · 刷新 at the bottom, with the other
// notices; docs/workbench.md "File views"), in the desktop app's window split in two:
// fileNoticesSplit: a Markdown file in the left pane, a PDF opened to its side and the focus given back to the left. The PDF replaced on
// the disk: 文件已更新 · 刷新 standing on the toast under the right pane (the pane of the view, not the focused one), 24 px from the
// window's bottom, nothing over its pages; another notice meanwhile takes the toast and goes, and 文件已更新 stands again; 刷新 opens the
// new version and the notice goes; replaced again and the side closed: the notice goes with its view.
// GALLERY_TEST_SHOTS=<folder>: pictures of the notice under the right pane, light and dark (`after-split-update-<scheme>.png`), and in
// English after the checks (`after-split-update-en-<scheme>.png`).

const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const say = (value) => JSON.stringify(value);
// A file put in another's place, as an editor saves (on Windows the old one may be held open a moment).
const replace = async (from, to) => {
  for (let tries = 0; ; tries++) {
    try { return await fs.rename(from, to); } catch (error) { if (error.code !== "EPERM" || tries >= 20) throw error; await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
};
const STANDING = ".toast.show[data-standing]";

export async function fileNoticesSplit(t, { openHome, waitFor, workbenchPost }) {
  const pictures = process.env.GALLERY_TEST_SHOTS || null;
  await fakeDesktop(t); // the desktop app's window: the split is its (the browser has no tabs)
  await t.page.setViewport({ width: 1400, height: 820, deviceScaleFactor: pictures ? 2 : 1 });
  const root = path.join(t.root, "notices");
  await write(path.join(root, "README.md"), "# 说明\n\n一个放着 PDF 的文件夹。\n");
  const pdf = path.join(root, "report.pdf");
  await write(pdf, await fs.readFile(path.join(MEDIA_DIR, "pdf", "outline-3pages.pdf")));
  await openHome(t);
  const folder = { root, id: null };
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder");
  await openHome(t);
  const has = (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);
  const readme = `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="README.md"]`;
  t.check(await waitFor(t, () => has(readme), 15000), "its rows");
  await t.page.click(readme);
  t.check(await waitFor(t, () => has('.report-pane[data-pane="a"] iframe.report-frame:not([data-pending])'), 15000), "README.md in the pane");

  t.check(await move(t, "openToSide", { kind: "file", slug: `~${folder.id}/report.pdf` }), "report.pdf opened to its side");
  const pdfIn = async (pane) => t.page.evaluate((pane) => Number(document.querySelector(`.report-pane[data-pane="${pane}"] .file-view[data-file="report.pdf"] .pdf-view`)?.dataset.pages ?? 0), pane);
  // The PDF in the slot it opened in (the focused one, right after openToSide); the Markdown in the other
  const side = (await state(t)).focus;
  t.check(await waitFor(t, async () => (await pdfIn(side)) === 3, 20000), "…its three pages beside the Markdown", say({ side, state: await state(t) }));
  const other = side === "a" ? "b" : "a";
  await move(t, "focusPane", other);
  t.check(await waitFor(t, async () => (await state(t)).focus === other, 3000), "the focus given back to the Markdown's pane", say(await state(t)));

  // Where the toast stands: its words, its middle, its distance from the window's bottom; each pane's middle.
  const where = () => t.page.evaluate(async (panes) => {
    const node = document.querySelector(".toast.show");
    // it rises 10 px as it shows (.18 s): measured where it ends
    for (let frames = 0; frames < 60 && node && getComputedStyle(node).transform !== "none"; frames++) await new Promise((resolve) => requestAnimationFrame(resolve));
    const box = node?.getBoundingClientRect();
    const middle = (pane) => { const rect = document.querySelector(`.report-pane[data-pane="${pane}"]`)?.getBoundingClientRect(); return rect ? Math.round(rect.left + rect.width / 2) : null; }; // a pane closed: none
    return { text: node?.textContent ?? null, standing: node?.hasAttribute("data-standing") ?? false, x: box?.width ? Math.round(box.left + box.width / 2) : null, bottom: box ? Math.round(innerHeight - box.bottom) : null, view: middle(panes[0]), focused: middle(panes[1]) };
  }, [side, other]);

  await writeBigPdf(`${pdf}.next`, { pages: 5, bytes: 64 * 1024 });
  await replace(`${pdf}.next`, pdf);
  t.check(await waitFor(t, () => has(STANDING), 15000), "replaced on the disk: 文件已更新 on the toast");
  const first = await where();
  t.check(first.text === "文件已更新刷新" && Math.abs(first.x - first.view) <= 40 && Math.abs(first.x - first.focused) > 40 && first.bottom === 24, "…under the PDF's pane (not the focused one), 24 px from the bottom, 刷新 beside it", say(first));
  t.check(!(await has(".pdf-update, .media-update")) && (await pdfIn(side)) === 3, "…nothing over the pages, the old version still read");
  await shots(t, "after-split-update");
  // Another notice takes the toast a moment; once it goes, 文件已更新 stands again.
  await t.page.evaluate(async () => (await import("/src/workbench/app/components/Toast.tsx")).toast("已复制"));
  t.check(await waitFor(t, async () => (await where()).text === "已复制", 2000), "another notice meanwhile: it takes the toast", say(await where()));
  t.check(await waitFor(t, async () => (await where()).standing, 6000), "…and goes: 文件已更新 stands again", say(await where()));
  t.check((await where()).text === "文件已更新刷新", "…its words and its button", say(await where()));
  await t.page.click(`${STANDING} button`);
  t.check(await waitFor(t, async () => (await pdfIn(side)) === 5, 15000), "刷新: the new version in its pane", String(await pdfIn(side)));
  t.check(await waitFor(t, async () => !(await has(STANDING)), 5000), "…the notice gone");
  // Replaced again, then the side closed: the notice goes with its view.
  await write(pdf, await fs.readFile(path.join(MEDIA_DIR, "pdf", "outline-3pages.pdf")));
  t.check(await waitFor(t, () => has(STANDING), 15000), "replaced again: the notice");
  await move(t, "closeSide", side);
  t.check(await waitFor(t, async () => !(await has(STANDING)) && !(await has(".pdf-view")), 8000), "the PDF's side closed: the notice gone with it", say(await where()));
  if (!pictures) return;
  // The pictures only: the same in English (设置's language reloads the workbench), the PDF opened to the side again and replaced.
  await t.page.evaluate(async () => (await import("/src/workbench/app/workspace/commands.ts")).switchLanguage("en")).catch(() => {});
  t.check(await waitFor(t, () => t.page.evaluate(() => document.documentElement.lang === "en" && Boolean(document.querySelector(".report-pane iframe.report-frame:not([data-pending])"))).catch(() => false), 20000), "pictures in English: the workbench again");
  await move(t, "openToSide", { kind: "file", slug: `~${folder.id}/report.pdf` });
  const again = (await state(t)).focus;
  t.check(await waitFor(t, async () => (await pdfIn(again)) > 0, 20000), "…the PDF beside the Markdown", say(await state(t)));
  await move(t, "focusPane", again === "a" ? "b" : "a");
  await writeBigPdf(`${pdf}.next`, { pages: 5, bytes: 64 * 1024 });
  await replace(`${pdf}.next`, pdf);
  t.check(await waitFor(t, async () => (await t.page.evaluate((selector) => document.querySelector(selector)?.textContent ?? "", STANDING)) === "File updatedRefresh", 15000), "…replaced: File updated · Refresh on the toast");
  await shots(t, "after-split-update-en");
}
