import fs from "node:fs/promises";
import path from "node:path";
import { folderKey, foldersOf } from "../../../src/shared/folders.mjs";

// Local folders in the sidebar (docs/folders.md, stage P1a): a folder's column, its real tree read a level at a time
// (folderTree); the folder added as 添加文件夹… adds it (addByCommand), which the other scenarios of the folders use. The studio's
// data folder is <studio>/data (tests/browser/harness.mjs).

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};

/** A folder of Markdown notes in the studio: two at its root, one in a folder, one in a folder of that, and what no column lists. */
export async function makeLibrary(t, name = "library") {
  const root = path.join(t.root, name);
  await write(path.join(root, "2-plan.md"), "# Plan\n\nThe plan's first words.\n");
  await write(path.join(root, "10-later.md"), "Later words.\n");
  await write(path.join(root, "projects", "beta.md"), "Beta.\n");
  await write(path.join(root, "projects", "alpha", "notes.md"), "Alpha notes.\n");
  await write(path.join(root, "pictures", "assets", "a.png"), "a document's attachment");
  await write(path.join(root, "node_modules", "pkg", "README.md"), "a package's");
  await write(path.join(root, ".gitignore"), "drafts/\n");
  await write(path.join(root, "drafts", "skipped.md"), "ignored");
  return { root, id: null }; // its id the registry's, given as it is added (addByCommand, registeredFolder)
}

/**
 * A registered folder's project id and data folder as the studio's registry has them (stage 1b: an id is random, given as
 * the folder is registered): { id, state }, each null for a folder not registered.
 */
export async function registeredFolder(t, root) {
  const registry = foldersOf(await fs.readFile(path.join(t.root, "data", "folders.json"), "utf8").catch(() => ""));
  const real = await fs.realpath(root).catch(() => root);
  const entry = registry.folders.find((each) => folderKey(each.root) === folderKey(real));
  return entry ? { id: `fp-${entry.id}`, state: path.join(t.root, "data", "folders", entry.id) } : { id: null, state: null };
}

/**
 * Register `folder` by the workbench's command (as 添加文件夹… does), after column `after`: its `id` and `state` (its data
 * folder) set from the answer. The workbench's answer.
 */
export async function addByCommand(t, workbenchPost, folder, after = "docs") {
  const answer = await workbenchPost(t, "folder-add", { path: folder.root, after });
  if (answer.status === 200 && answer.body?.id) Object.assign(folder, { id: answer.body.id, state: path.join(t.root, "data", "folders", answer.body.id.slice(3)) });
  return answer;
}

/** 添加文件夹…'s card, opened as a reader does: 新建文档 at the sidebar's head, its last entry (`label`: another language's words). Whether the entry was there. */
export async function openAddFolder(t, label = "添加文件夹…") {
  await t.page.click(".sb-new");
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  const found = await t.page.evaluate((label) => {
    const item = [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label);
    item?.click();
    return Boolean(item);
  }, label);
  await t.page.waitForSelector(".folder-form-one input[name=path]", { timeout: 5000 });
  return found;
}

export async function folderTree(t, { openHome, waitFor, workbenchPost }) {
  const library = await makeLibrary(t);
  await openHome(t);
  const added = await addByCommand(t, workbenchPost, library);
  t.check(added.status === 200, "registered", JSON.stringify(added));
  await openHome(t);
  const section = `.section[data-folder="${library.id}"]`;
  t.check(await waitFor(t, () => t.page.evaluate((section) => document.querySelectorAll(`${section} .row[data-scope="folder"]`).length >= 3, section), 10000), "its rows");
  const rows = () => t.page.evaluate((section) => [...document.querySelectorAll(`${section} .row[data-scope="folder"]`)].map((row) => ({ kind: row.classList.contains("folder-dir") ? "dir" : "doc", title: row.querySelector(".row-title")?.textContent, ext: row.querySelector(".row-ext")?.textContent ?? null, depth: row.dataset.depth })), section);
  const top = await rows();
  t.check(JSON.stringify(top.map(({ kind, title }) => `${kind}:${title}`)) === JSON.stringify(["dir:projects", "doc:2-plan.md", "doc:10-later.md"]), "folders first, then documents, 2- before 10-; nothing but documents and the folders holding them", JSON.stringify(top));
  t.check(top.filter(({ kind }) => kind === "doc").every(({ ext }) => ext === ".md"), "the extension apart (dimmer)");
  const dim = await t.page.evaluate((section) => {
    const row = document.querySelector(`${section} .row.folder-doc`);
    return { ext: getComputedStyle(row.querySelector(".row-ext")).color, title: getComputedStyle(row.querySelector(".row-title")).color };
  }, section);
  t.check(dim.ext !== dim.title, "the extension a lighter colour than the name", JSON.stringify(dim));
  const acts = await t.page.evaluate((section) => ({
    head: [...document.querySelectorAll(`${section} .sec-head .row-act`)].map((button) => button.getAttribute("aria-label")),
    dir: [...document.querySelectorAll(`${section} .row.folder-dir[data-path="projects"] .row-act`)].map((button) => button.getAttribute("aria-label")),
    doc: [...document.querySelectorAll(`${section} .row.folder-doc`)][0] ? [...[...document.querySelectorAll(`${section} .row.folder-doc`)][0].querySelectorAll(".row-act")].map((button) => button.getAttribute("aria-label")) : [],
  }), section);
  t.check(JSON.stringify(acts) === JSON.stringify({ head: ["在这个文件夹里新建文档", "这一栏的操作"], dir: ["在这个文件夹里新建文档", "更多操作"], doc: ["新建子页面", "更多操作"] }), "the folder heading, folder and document each offer their own plus and more actions", JSON.stringify(acts));

  // A folder opens by a click, read then; open still after a reload (kept in this browser).
  await t.page.evaluate((section) => document.querySelector(`${section} .row.folder-dir[data-path="projects"]`).click(), section);
  t.check(await waitFor(t, async () => (await rows()).some(({ title, depth }) => title === "beta.md" && depth === "1"), 8000), "projects opened: its document a level down");
  t.check((await rows()).map(({ kind, title }) => `${kind}:${title}`).join() === "dir:projects,dir:alpha,doc:beta.md,doc:2-plan.md,doc:10-later.md", "its folder before its document", JSON.stringify(await rows()));
  await openHome(t);
  t.check(await waitFor(t, async () => (await rows()).some(({ title }) => title === "beta.md"), 10000), "still open after a reload");

  // A file made outside: the column follows.
  await write(path.join(library.root, "3-new.md"), "made by someone else");
  t.check(await waitFor(t, async () => (await rows()).some(({ title }) => title === "3-new.md"), 10000), "a file made outside comes into the column");
  await fs.rm(path.join(library.root, "3-new.md"));
  t.check(await waitFor(t, async () => !(await rows()).some(({ title }) => title === "3-new.md"), 10000), "and goes when it is taken away");
}
