import fs from "node:fs/promises";
import path from "node:path";
import { pageLink } from "../../../src/shared/page-links.mjs";
import { writeOldBlock, writeOldDocument, writeOldFavorites, writeOldMark, writeOldOutline, writeOldPage } from "../../fixtures/migration/old-workspace.mjs";
import { asideStudio } from "./fresh-start.mjs";

// Stage 4b of the unified folders (docs/folders.md "One entry"): a first start, a new user's and an old
// user's after upgrading, the studio's server started again with a default folder of the scenario's.
// unifiedStartNewUser: a new user's first start: a data folder, an asset folder and a documents folder of their own, none there:
//   server.json written in its data folder, the sidebar's one column is 我的文档 with its starter document, which opens; nothing of
//   a workspace (gallery.json, .gallery/) made outside the data folder.
// unifiedStartOldUser: an old user's first start after upgrading, then `gallery migrate`, then the second start: an old workspace
//   (two documents, one under the other, a favorite, a custom block of the user's in one, a custom page, its home page changed,
//   gallery-soft turned on, a block hidden), written as the old runtime left it (tests/fixtures/migration/old-workspace.mjs), as the
//   default folder; started as a first start is (Gallery's own packs and home page made, not kept off as the harness keeps them): a
//   new user's defaults made where the global things go (data/made.json notes them), no <data>/workspace (G9); the old workspace is
//   not opened: 我的文档 a section of its own holding the small card (开始迁移), none of its documents listed, its old addresses
//   (/~ws-…/generated/<slug>.html and the root's /generated/<slug>.html) the page that says so (410, none of its words), the
//   workbench's old link opening nothing; migrated (plan, then --run, while no server runs); started again: the documents single
//   .html files of 我的文档, the nesting a collection, the favorite there, the custom block drawn, the custom page in the asset
//   folder, the old home page and switches in place of the defaults the first start made (docs/folders.md "Migration": Gallery's
//   own, unchanged, give way), a document whole (the words written before the upgrade) edited and saved by its path.

const exists = (file) => fs.stat(file).then(() => true, () => false);
// The studio's server again with `env`; the page left first.
async function startDefault(t, env, between = null) {
  await t.page.goto("about:blank").catch(() => {});
  await t.restart({ env, between });
}
// The studio's server back as the harness starts it, what the scenario left in the data and asset folders taken away.
// `studio`: fresh-start.mjs asideStudio(t) where the scenario put the studio's registration aside.
async function endDefault(t, folders, favorites, studio = null) {
  await t.page.goto("about:blank").catch(() => {});
  if (favorites === null) await fs.rm(path.join(t.root, "data", "favorites.json"), { force: true });
  else await fs.writeFile(path.join(t.root, "data", "favorites.json"), favorites);
  for (const name of ["data/workspace", "data/settings.json", "data/made.json", "data/workbench.json", "data/workbench.lock", "data/hints.json", "data/blocks.json", "data/keys.json", "data/pages", "data/trash", "data/migrations", "data/backups", "assets"]) {
    await fs.rm(path.join(t.root, name), { recursive: true, force: true, maxRetries: 5 });
  }
  for (const folder of folders) await fs.rm(folder, { recursive: true, force: true, maxRetries: 5 });
  await t.restart({ between: studio?.back });
}
async function openWorkbench(t, hash = "") {
  await t.page.goto(`${t.home()}${hash}`, { waitUntil: "load" });
  await t.page.waitForSelector(".section, .sb-no-folders", { timeout: 20000 });
  await t.sleep(300);
}
const columnsOf = (t) => t.page.evaluate(() => [...document.querySelectorAll(".section[data-column]")].map((section) => ({ id: section.dataset.column, folder: section.dataset.folder ?? null, label: section.querySelector(".sec-label")?.textContent ?? null })));
// The document frame drawn whose title holds `title`, or null.
async function frameTitled(t, waitFor, title) {
  let found = null;
  await waitFor(t, async () => {
    for (const frame of t.page.frames()) {
      if (frame === t.page.mainFrame() || frame.isDetached()) continue;
      const ok = await frame.evaluate((words) => Boolean(document.querySelector("html[data-doc-drawn]")) && (document.querySelector("h1")?.textContent ?? "").includes(words), title).catch(() => false);
      if (ok) found = frame;
    }
    return Boolean(found);
  }, 20000);
  return found;
}
// Words typed at the start of the frame's first paragraph, and whether `file` holds them within 15 s. The paragraph waited for
// until it is editable (the editor set up, later with Gallery's packs installed than without), then clicked until it holds the caret.
async function typeAndSave(t, waitFor, frame, words, file) {
  const ready = await waitFor(t, () => frame.evaluate(() => document.querySelector("main p:not(:empty)")?.isContentEditable === true).catch(() => false), 15000);
  const paragraph = ready ? await frame.$("main p:not(:empty)") : null;
  if (!paragraph) return false;
  for (let tries = 0; tries < 3; tries += 1) {
    await paragraph.click();
    await t.sleep(600);
    const holds = await frame.evaluate(() => {
      const active = document.activeElement;
      return Boolean(active) && active !== document.body && Boolean(document.querySelector("main")?.contains(active));
    }).catch(() => false);
    if (holds) break;
  }
  await t.page.keyboard.press("Home");
  await t.page.keyboard.type(words);
  return waitFor(t, async () => ((await fs.readFile(file, "utf8").catch(() => "")).includes(words)), 15000);
}

export async function unifiedStartNewUser(t, { waitFor }) {
  const base = path.join(t.root, "new-user-4b");
  const mine = path.join(base, "Documents", "Gallery");
  const fresh = { GALLERY_DATA_DIR: path.join(base, "data"), GALLERY_ASSETS_DIR: path.join(base, "assets"), GALLERY_SYSTEM_TRASH: path.join(base, "trash"), GALLERY_DEFAULT_WORKSPACE: mine };
  try {
    await startDefault(t, fresh);
    let announced = {};
    await waitFor(t, async () => {
      try {
        announced = JSON.parse(await fs.readFile(path.join(base, "data", "server.json"), "utf8"));
        return true;
      } catch {
        return false; // not written yet, or half way
      }
    }, 10000);
    t.check(Number.isInteger(announced.port) && announced.port > 0, "server.json written in its own data folder", JSON.stringify(announced));
    t.check(JSON.stringify(await fs.readdir(mine)) === JSON.stringify(["开始使用 Gallery.html"]), "我的文档 made with its starter document alone", JSON.stringify(await fs.readdir(mine).catch(() => null)));
    await openWorkbench(t);
    const columns = await columnsOf(t);
    t.check(columns.length === 1 && columns[0].folder && columns[0].label === "我的文档", "the sidebar: 我的文档 alone", JSON.stringify(columns));
    const row = `.section[data-folder="${columns[0]?.folder}"] .row.folder-doc[data-path="开始使用 Gallery.html"]`;
    await t.page.waitForSelector(row, { timeout: 10000 });
    await t.page.click(row);
    t.check(Boolean(await frameTitled(t, waitFor, "开始使用 Gallery")), "the starter document opens");
    // Nothing of a workspace outside the data folder.
    const things = [];
    const walk = async (folder) => {
      for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
        const full = path.join(folder, entry.name);
        if (full === path.join(base, "data")) continue;
        if (entry.name === "gallery.json" || entry.name === ".gallery") things.push(full);
        else if (entry.isDirectory()) await walk(full);
      }
    };
    await walk(base);
    t.check(things.length === 0, "no gallery.json nor .gallery/ but in the data folder", JSON.stringify(things));
  } finally {
    await t.page.goto("about:blank").catch(() => {});
    await t.restart();
    await fs.rm(base, { recursive: true, force: true, maxRetries: 5 });
  }
}

export async function unifiedStartOldUser(t, { waitFor }) {
  const mine = path.join(t.root, "old-user-4b");
  // Gallery's own packs and the default home page made (GALLERY_NO_PACKS, GALLERY_NO_DEFAULT_HOME taken away, which the harness
  // sets): by the first start after upgrading, where the global things go.
  const made = { GALLERY_NO_PACKS: undefined, GALLERY_NO_DEFAULT_HOME: undefined };
  const on = { ...made, GALLERY_DEFAULT_WORKSPACE: mine };
  const favorites = await t.file("data/favorites.json"); // the studio's, put back at the end
  // The studio's registration put aside for the upgrade: `mine` the default folder, an old user's.
  const studio = asideStudio(t);
  try {
    // ---------- an old user's workspace, written as the old runtime left it while no server runs ----------
    await startDefault(t, on, async () => {
      await studio.aside();
      // gallery-soft turned on and a block of the pack gallery hidden (设置 › 组件列表); its home page made, as the old runtime noted.
      await writeOldMark(mine, { components: { hidden: ["gallery/chart-view"], packs: { "gallery-soft": { enabled: true } } }, pages: { homeMade: true } });
      await writeOldDocument(mine, "plan", "计划", { body: `    <p>计划的第一段。</p>\n    <p>旧版写的一段。</p>\n    <div data-doc-component="local/old-banner"><p>旧版自定义块</p></div>`, meta: { description: "旧版的文档" } });
      await writeOldDocument(mine, "child", "子页", { body: "    <p>子页的一段。</p>", meta: { description: "旧版的子页" } });
      await writeOldOutline(mine, { "": ["plan"], plan: ["child"] });
      await writeOldFavorites(path.join(t.root, "data"), mine, ["plan"]);
      await writeOldBlock(mine, "local/old-banner");
      await writeOldPage(mine, "desk", "桌面");
      // The home page the old runtime made, changed.
      await writeOldPage(mine, "home", "首页", { meta: { defaultCards: true, hint: true }, tail: "\n<!-- 旧版改过的主页 -->\n" });
    });
    t.check(await exists(path.join(mine, "gallery.json")) && await exists(path.join(mine, "components", "local", "old-banner")) && await exists(path.join(mine, "pages", "desk", "page.html")), "the old workspace: its documents, a custom block and a custom page of its own");
    // What the first start made as a new user's, before the old workspace is migrated: the home page, gallery-soft off.
    const firstSettings = JSON.parse((await t.file("data/settings.json")) ?? "{}");
    const firstMade = JSON.parse((await t.file("data/made.json")) ?? "{}");
    t.check(await exists(path.join(t.root, "assets", "pages", "home", "page.html")) && firstSettings.components?.packs?.["gallery-soft"]?.enabled === false && Boolean(firstMade.pages?.home) && firstMade.settings?.components?.packs?.["gallery-soft"]?.enabled === false,
      "the first start made a new user's defaults (a home page, gallery-soft off), data/made.json noting them", JSON.stringify({ settings: firstSettings, made: firstMade }).slice(0, 400));

    // ---------- the first start after upgrading: the old workspace not opened (5a-A, 5a-B), the card to migrate ----------
    t.check(!(await exists(path.join(t.root, "data", "workspace"))), "no <data>/workspace (G9): the app host opens no workspace");
    await openWorkbench(t);
    const hint = await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".sidebar *, aside *")].some((node) => node.children.length === 0 && /迁移/.test(node.textContent ?? ""))), 10000);
    t.check(hint, "the sidebar says the old documents can be migrated");
    const mineCard = await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".section.mig-mine .mig-note.mine .mig-start"))), 10000);
    const mineSection = await t.page.evaluate(() => { const section = document.querySelector(".section.mig-mine"); return { label: section?.querySelector(".sec-label")?.textContent ?? null, rows: section?.querySelectorAll(".row").length ?? -1, home: document.querySelector(".home-mig .mig-note")?.textContent ?? "" }; });
    t.check(mineCard && mineSection.label === "我的文档" && mineSection.rows === 0, "我的文档 (an old workspace): a section of its own, the small card with 开始迁移, none of its documents listed", JSON.stringify(mineSection));
    // Its old addresses: the page that says it is an old workspace's (410), none of its words, nothing to type into; its workspace id
    // as the migration card's survey says it (the default one's).
    const ws = await t.page.evaluate(async () => (await (await fetch("/__gallery/workspace/migration")).json()).found?.workspaces?.find((each) => each.default)?.ws ?? null);
    // (Asked from here, not the page: a 410 the page fetched would be a console error of its own.)
    const origin = new URL(t.page.url()).origin;
    const answered = await Promise.all([`/~${ws}/generated/plan.html`, "/generated/plan.html"].map(async (address) => {
      const response = await fetch(`${origin}${address}`, { cache: "no-store" });
      const text = await response.text();
      return { address, status: response.status, said: text.includes("这是旧版工作区的地址"), words: text.includes("旧版写的一段") || text.includes("旧版的文档"), editable: /contenteditable/i.test(text) };
    }));
    t.check(Boolean(ws) && answered.every((each) => each.status === 410 && each.said && !each.words && !each.editable), "its old addresses: the page that says it is an old workspace's (410), none of its words", JSON.stringify({ ws, answered }));
    // The old document's link as the old sidebar made it (shared/page-links.mjs pageLink: its title's words, then its slug's page
    // id): the workbench opens nothing of it (5a-B: an old address dropped without a word).
    const link = pageLink({ slug: "plan", title: "计划" });
    await openWorkbench(t, `#${link}`);
    await t.sleep(1500);
    const framesNow = await Promise.all(t.page.frames().filter((frame) => frame !== t.page.mainFrame() && !frame.isDetached()).map(async (frame) => ({ url: frame.url(), title: await frame.evaluate(() => document.querySelector("h1")?.textContent ?? "").catch(() => "") })));
    t.check(!framesNow.some((frame) => frame.url.includes("/~ws-") || frame.url.includes("/generated/plan") || frame.title.includes("计划")), "its old link opens nothing of it", JSON.stringify(framesNow));

    // ---------- gallery migrate (plan, then run), while no server runs; then the second start ----------
    let planned = "";
    await startDefault(t, on, async () => {
      planned = t.galleryWith(on, "migrate", mine);
      const id = /迁移计划 (m-[0-9a-z-]+)/.exec(planned)?.[1];
      if (id) t.galleryWith(on, "migrate", "--run", id);
    });
    t.check(/迁移计划 m-/.test(planned), "gallery migrate plans it", planned.slice(0, 300));
    const files = (await fs.readdir(mine)).sort();
    t.check(files.includes("计划.html") && !files.includes("子页.html") && !files.includes("gallery.json") && !files.includes("plan"), "migrated: single .html files, nothing of the workspace left", JSON.stringify(files));
    t.check(await exists(path.join(mine, "计划", "子页.html")), "the nesting kept: 子页 a subpage of 计划, in the folder beside it of its name", JSON.stringify(files));
    await openWorkbench(t);
    // The migration the command ran: its card pops up done once (docs/workbench.md "The migration card"), closed with 完成.
    const doneCard = await waitFor(t, () => t.page.evaluate(() => document.querySelector(".mig-card")?.dataset.status === "done"), 10000);
    t.check(doneCard, "the second start: the migration's card pops up done", await t.page.evaluate(() => document.querySelector(".mig-card")?.outerHTML?.slice(0, 200) ?? "no card"));
    if (doneCard) {
      await t.page.click(".mig-card .mig-collapse");
      t.check(await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".mig-card")), 5000), "and closes with 完成");
    }
    const columns = await columnsOf(t);
    const folder = columns.find((column) => column.folder)?.folder;
    t.check(columns.some((column) => column.folder && column.label === "我的文档"), "the second start: 我的文档 a folder's column", JSON.stringify(columns));
    const workbench = JSON.parse((await t.file("data/workbench.json")) ?? "{}");
    t.check(!(workbench.collections?.list ?? []).length, "no collection made of the nesting", JSON.stringify(workbench.collections ?? null).slice(0, 400));
    const order = JSON.parse((await t.file(`data/folders/${folder.replace(/^fp-/, "")}/order.json`)) ?? "{}");
    const kids = JSON.parse(t.galleryWith(on, "list", "--folder", folder, "--json")).folders?.[0]?.documents ?? [];
    const sub = kids.find((each) => each.path === "计划/子页.html");
    t.check(Boolean(sub) && order.dirs?.["计划"]?.docs?.[0] === sub.doc, "the old sidebar's order kept (order.json, by the file's id)", JSON.stringify({ order, sub }));
    const favorites = JSON.stringify(JSON.parse((await t.file("data/favorites.json")) ?? "{}"));
    t.check(favorites.includes(`~${folder}/`), "the favorite is the migrated file's", favorites);
    t.check(await exists(path.join(t.root, "assets", "components", "local", "old-banner")) && await exists(path.join(t.root, "assets", "pages", "desk", "page.html")), "the custom block and the custom page in the asset folder");
    // The old user's home page and switches won over the defaults the first start made.
    const homeNow = await fs.readFile(path.join(t.root, "assets", "pages", "home", "page.html"), "utf8").catch(() => "");
    t.check(homeNow.includes("旧版改过的主页"), "the home page is the old user's changed one, not the first start's", homeNow.slice(-200));
    const settingsNow = JSON.parse((await t.file("data/settings.json")) ?? "{}");
    t.check(settingsNow.components?.packs?.["gallery-soft"]?.enabled === true && (settingsNow.components?.hidden ?? []).includes("gallery/chart-view"), "the old user's switches: gallery-soft on, gallery/chart-view hidden", JSON.stringify(settingsNow.components ?? null));
    const listed = JSON.parse(t.galleryWith(on, "list", "--folder", folder, "--json")).folders?.[0]?.documents ?? [];
    const planned2 = listed.find((each) => each.path === "计划.html");
    await openWorkbench(t, `#~${folder}/${planned2?.doc}`);
    const after = await frameTitled(t, waitFor, "计划");
    t.check(Boolean(after), "the migrated document opens");
    t.check(after ? await after.evaluate(() => Boolean(document.querySelector('[data-doc-component="local/old-banner"]')) && !document.body.textContent.includes("不在 Gallery 里")) : false, "its custom block drawn (found in the asset folder)");
    t.check(after ? await after.evaluate(() => document.body.textContent.includes("旧版写的一段。")) : false, "whole: the words written before the upgrade");
    t.check(after ? await typeAndSave(t, waitFor, after, "迁移后改", path.join(mine, "计划.html")) : false, "edited and saved into its .html");
    const read = t.galleryWith(on, "read", path.join(mine, "计划.html"));
    t.check(read.includes("迁移后改") && read.includes("旧版写的一段"), "gallery read <its path> has the old words and the edit");
  } finally {
    await endDefault(t, [mine], favorites, studio);
    const errors = t.takeErrors().filter((line) => !line.includes("Blocked attempt to show multiple 'beforeunload' confirmation panels"));
    t.check(errors.length === 0, "no other page errors", errors.join(" | ").slice(0, 400));
  }
}
