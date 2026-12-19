import fs from "node:fs/promises";
import path from "node:path";
import { HOME_CARDS } from "../../../src/shared/pages.mjs";
import { galleryStarter } from "../../../src/server/gallery-starter.mjs";
import { forgetOldWorkspaces, registerOldWorkspaces, writeOldMark, writeOldWorkspace } from "../../fixtures/migration/old-workspace.mjs";
import { openUnifiedHome } from "./unified-sidebar.mjs";

// The global things where they are kept (stage 3a of the unified folders): the studio's server
// started again, the global things in the studio's asset folder (<studio>/assets, GALLERY_ASSETS_DIR) and data folder
// (<studio>/data), an old user's workspace registered beside it (written as the old runtime left it and registered in the data
// folder's workspaces.json: tests/fixtures/migration/old-workspace.mjs) left as it was.
// unifiedFirstStart: a first start a new user's though the old workspace says its home page was made, the home page and its cards,
// a custom page's own script run where it really is in ~/.gallery/pages/, not through a junction out, not of the old pages/.
// unifiedSettings: 设置 › 组件列表's pack switch, 写作偏好, a custom emoji, an extension's column, 收藏, a new page's row in the
// head, each read and written in the asset and data folders, the old workspace's gallery.json and .gallery/ as they were.

// Gallery's own packs and the default home page made at the first start (the harness keeps them off).
const START = { GALLERY_NO_DEFAULT_HOME: "", GALLERY_NO_PACKS: "" };
// The old user's workspace, in the studio.
const OLD = "old-3a";

// The old workspace written in the studio (tests/fixtures/migration/old-workspace.mjs) and registered in its data folder, as the
// old runtime left both: its path.
async function writeOld(t) {
  const old = path.join(t.root, OLD);
  await writeOldWorkspace(old);
  await registerOldWorkspaces(path.join(t.root, "data"), [old]);
  return old;
}

// What the old places hold (the old workspace's gallery.json, .gallery/'s files of the global things, components/, pages/,
// extensions/, preferences/), each file's text by its path, to be found again as it was.
async function oldPlaces(root) {
  const old = path.join(root, OLD);
  const found = {};
  const walk = async (folder) => {
    for (const entry of await fs.readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(full);
      else found[path.relative(old, full)] = await fs.readFile(full, "base64");
    }
  };
  for (const name of ["gallery.json", ".gallery/hints.json", ".gallery/outline.json", ".gallery/blocks.json", ".gallery/keys.json"]) {
    const text = await fs.readFile(path.join(old, name), "base64").catch(() => null);
    if (text !== null) found[name] = text;
  }
  for (const name of ["components", "pages", "extensions", "preferences", ".gallery/emoji-library", ".gallery/pages", ".gallery/extensions", ".gallery/trash"]) await walk(path.join(old, name));
  return found;
}
const changedOf = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((name) => before[name] !== after[name]);

// The studio's server back as the harness starts it, what the scenario put in the asset and data folders taken away, the old
// workspace with its registration.
async function unifiedEnd(t, extra = []) {
  await forgetOldWorkspaces(path.join(t.root, "data"), [path.join(t.root, OLD)]).catch(() => {});
  for (const name of [OLD, "assets", "away", "data/settings.json", "data/made.json", "data/workbench.json", "data/workbench.lock", "data/hints.json", "data/blocks.json", "data/keys.json", "data/pages", "data/trash", "data/extensions", ...extra]) {
    await fs.rm(path.join(t.root, name), { recursive: true, force: true, maxRetries: 5 });
  }
  await t.restart();
}

export async function unifiedFirstStart(t, { waitFor, pageReady }) {
  const assets = path.join(t.root, "assets");
  try {
    // An old user's workspace: its home page made (gallery.json says so, pages/home is there), a page of its own with a script.
    const old = await writeOld(t);
    await writeOldMark(old, { components: { hidden: [] }, pages: { homeMade: true } });
    for (const [slug, title] of [["home", "旧首页"], ["old-page", "旧页"]]) {
      await fs.mkdir(path.join(old, "pages", slug), { recursive: true });
      await fs.writeFile(path.join(old, "pages", slug, "page.html"), `<!doctype html><html><head><title>${title}</title></head><body><main class="gallery-page" data-page-id="${slug}"></main><script>document.documentElement.setAttribute("data-own", "old")</script></body></html>`);
      await fs.writeFile(path.join(old, "pages", slug, "page.json"), JSON.stringify({ title }));
    }
    const before = await oldPlaces(t.root);
    await t.restart({ env: START });

    // A new user's first start, in the asset folder: Gallery's packs, the home page with its default cards.
    const html = (await t.file("assets/pages/home/page.html")) ?? "";
    const blocks = [...html.matchAll(/data-doc-component="([^"]+)"/g)].map((found) => found[1]);
    t.check(JSON.stringify(blocks) === JSON.stringify(HOME_CARDS) && JSON.parse((await t.file("assets/pages/home/page.json")) ?? "{}").title === "首页",
      "a first start makes the home page in ~/.gallery/pages/home, its default cards, though the old workspace's gallery.json says one was made", JSON.stringify(blocks));
    const settings = JSON.parse((await t.file("data/settings.json")) ?? "{}");
    t.check(settings.gallery === "settings" && settings.pages?.homeMade === true && settings.components?.packs?.["gallery-soft"]?.enabled === false,
      "said made, and the soft pack off at first, in the data folder's settings.json", JSON.stringify(settings));
    t.check(Boolean(await t.file("assets/components/gallery/today/component.json")) && Boolean(await t.file("assets/components/gallery-soft/pack.json")) && Object.keys(JSON.parse((await t.file("data/blocks.json")) ?? "{}")).includes("gallery/today"),
      "Gallery's packs in ~/.gallery/components/, their record in the data folder's blocks.json");
    t.check(Boolean(await t.file("data/pages/home/writes.jsonl")) && Boolean(await t.file("data/workbench.json")), "the page service's record of its writes and the sidebar's head in the data folder");

    // The workbench opens it, every card running; the old pages listed nowhere.
    await t.page.goto(t.home(), { waitUntil: "load" });
    await pageReady(t, "home");
    const shown = () => t.page.evaluate(() => {
      const frame = document.querySelector("iframe.report-frame:not([data-pending])");
      return { hash: location.hash, rows: [...document.querySelectorAll(".sb-page")].map((row) => `${row.dataset.page}:${row.textContent.trim()}`), live: frame?.contentWindow?.DocKit?.stats().live ?? {}, own: frame?.contentDocument?.documentElement.getAttribute("data-own") ?? null };
    });
    let now = await shown();
    t.check(await waitFor(t, async () => { now = await shown(); return now.hash === "#@home" && HOME_CARDS.filter((id) => id !== "gallery/static").every((id) => now.live[id] === 1); }, 15000) && JSON.stringify(now.rows) === '["home:首页"]' && now.own === null,
      "the workbench opens ~/.gallery's home page, every card running, the old home and page in no row", JSON.stringify(now));
    const oldPage = await fetch(`${t.home()}pages/old-page`);
    t.check(oldPage.status === 404, "the old workspace's pages/ is served as none of Gallery's pages", String(oldPage.status));

    // A page of its own in ~/.gallery/pages/ (as gallery page new or an Agent writes it): listed as it is written, its own script run.
    const page = (slug, title) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><main class="gallery-page" data-page-id="${slug}"><p id="said">${title}</p></main><script>document.documentElement.setAttribute("data-own", "ran"); window.addEventListener("load", () => { document.getElementById("said").textContent += " ran"; });</script></body></html>`;
    await fs.mkdir(path.join(assets, "pages", "scripted"), { recursive: true });
    await fs.writeFile(path.join(assets, "pages", "scripted", "page.html"), page("scripted", "自有脚本"));
    await fs.writeFile(path.join(assets, "pages", "scripted", "page.json"), JSON.stringify({ title: "自有脚本" }));
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector('.sb-page[data-page="scripted"]'))), 10000), "a page written into ~/.gallery/pages/ shows in the sidebar's head (the asset folder watched)");
    await t.page.evaluate(() => document.querySelector('.sb-page[data-page="scripted"]').click());
    await pageReady(t, "scripted");
    t.check(await waitFor(t, async () => (await shown()).own === "ran", 8000), "its own script runs: its file really in ~/.gallery/pages/ (trusted)", JSON.stringify(await shown()));

    // The same page in a folder elsewhere, named in pages/ through a junction: shown, its script not run.
    const away = path.join(t.root, "away", "linked");
    await fs.mkdir(away, { recursive: true });
    await fs.writeFile(path.join(away, "page.html"), page("linked", "联接的页"));
    await fs.writeFile(path.join(away, "page.json"), JSON.stringify({ title: "联接的页" }));
    await fs.symlink(away, path.join(assets, "pages", "linked"), "junction");
    await t.sleep(1500);
    t.check(await t.page.evaluate(() => !document.querySelector('.sb-page[data-page="linked"]')), "a link in pages/ is listed as no page (shared/pages.mjs listPages)");
    // Its address opened alone: shown, its own script run nowhere, a placeholder in its place.
    await t.page.goto(`${t.home()}pages/linked`, { waitUntil: "load" });
    await t.page.waitForFunction(() => document.documentElement.hasAttribute("data-doc-ready"), { timeout: 15000 }).catch(() => {});
    await t.sleep(800);
    const linked = await t.page.evaluate(() => ({ own: document.documentElement.getAttribute("data-own"), placeholders: document.querySelectorAll("[data-doc-script]").length, said: document.getElementById("said")?.textContent ?? null }));
    t.check(linked.own === null && linked.said === "联接的页" && linked.placeholders >= 1, "a page whose file is really elsewhere (a junction out of ~/.gallery/pages/): its script runs nowhere, a placeholder in its place (not trusted)", JSON.stringify(linked));
    await t.page.goto(`${t.home()}pages/scripted`, { waitUntil: "load" });
    await t.page.waitForFunction(() => document.documentElement.getAttribute("data-own") === "ran", { timeout: 10000 }).catch(() => {});
    t.check(await t.page.evaluate(() => document.documentElement.getAttribute("data-own") === "ran" && document.querySelectorAll("[data-doc-script]").length === 0), "the same page really in ~/.gallery/pages/, opened alone: its script runs, no placeholder");

    // Nothing of the old workspace written.
    const changed = changedOf(before, await oldPlaces(t.root));
    t.check(changed.length === 0, "the old workspace's gallery.json, pages/, components/, extensions/, preferences/ and .gallery/'s files as they were", changed.join(", "));
  } finally {
    await unifiedEnd(t);
  }
}

export async function unifiedSettings(t, { waitFor, settingsMenu, compPack }) {
  const openHome = openUnifiedHome; // no documents' tree to wait for
  const { page } = t;
  const assets = path.join(t.root, "assets");
  const favoritesBefore = await t.file("data/favorites.json");
  const starred = path.join(t.root, "u3a-收藏夹");
  try {
    await writeOld(t);
    const before = await oldPlaces(t.root);
    await t.restart({ env: { GALLERY_NO_PACKS: "" } });
    await openHome(t);

    // 设置 › 组件列表: the soft pack switched on, written to the data folder's settings.json.
    await settingsMenu(t, "组件列表");
    await page.waitForSelector('.comp-pack[data-pack="gallery-soft"] [role="switch"]', { timeout: 8000 });
    // Compare the drawing inside each viewBox. Equal 16px boxes used to hide a much smaller plug.
    const [blocks, plug] = await page.evaluate(() => ["components", "extensions"].map(id => {
      const svg = document.querySelector(`[data-settings-tab="${id}"] .settings-icon svg`);
      const drawing = svg.getBBox(), box = svg.viewBox.baseVal, size = svg.getBoundingClientRect();
      return { width: drawing.width * size.width / box.width, height: drawing.height * size.height / box.height };
    }));
    t.check(blocks.width > 0 && Math.abs(blocks.width - plug.width) <= 1 && Math.abs(blocks.height - plug.height) <= 1,
      "the extensions plug fills the same space as the component grid", JSON.stringify({ blocks, plug }));
    await compPack(t, "built-in");
    const soft = '.comp-pack[data-pack="gallery-soft"] [role="switch"]';
    t.check((await page.$eval(soft, (node) => node.getAttribute("aria-checked"))) === "false", "the soft pack off, as a new user's");
    await page.click(soft);
    t.check(await waitFor(t, async () => JSON.parse((await t.file("data/settings.json")) ?? "{}").components?.packs?.["gallery-soft"]?.enabled === true, 8000)
      && await waitFor(t, () => page.$eval(soft, (node) => node.getAttribute("aria-checked") === "true"), 5000), "设置's pack switch written to the data folder's settings.json", await t.file("data/settings.json"));
    // A command's switch (gallery block menu) heard by the open workbench: settings.json watched.
    t.gallery("block", "pack", "off", "gallery-soft");
    t.check(await waitFor(t, () => page.$eval(soft, (node) => node.getAttribute("aria-checked") === "false"), 8000), "a command's write of settings.json shows in the open 设置 (the data folder's settings watched)");
    await page.keyboard.press("Escape");
    await t.sleep(300);

    // 写作偏好 (5a-E): the default made in ~/.gallery/preferences/, the dialog's page the .md itself (no .pages/), what is typed
    // written there as it is typed.
    const answered = page.waitForResponse((response) => response.url().endsWith("/__gallery/workspace/instructions"), { timeout: 30000 });
    await settingsMenu(t, "写作偏好");
    const answer = await (await answered).json().catch(() => null);
    const solo = () => page.frames().find((frame) => frame.url().includes("/~fp-gallerywritingpreferencesa/generated/") && frame.url().includes("?solo"));
    t.check(answer?.ok === true && answer.preference === "preferences/通用写作.md" && answer.url.startsWith("/~fp-gallerywritingpreferencesa/preference?id=") && Boolean(await t.file("assets/preferences/通用写作.md")),
      "写作偏好 opens the default made in ~/.gallery/preferences/, by its own page", JSON.stringify(answer));
    t.check(!(await fs.stat(path.join(assets, "preferences", ".pages")).catch(() => null)), "no page of its own beside it (.pages/)");
    await waitFor(t, async () => Boolean(solo()) && await solo().evaluate(() => document.documentElement.getAttribute("data-ge-save") === "saved").catch(() => false), 15000);
    await solo().evaluate(() => {
      const node = [...document.querySelectorAll("main li[data-ge-unit]")].find((element) => element.textContent.startsWith("一个小节只讲一件事"));
      node.focus();
      getSelection().setBaseAndExtent(node, node.childNodes.length, node, node.childNodes.length);
    });
    await page.keyboard.type("先写结论。");
    t.check(await waitFor(t, async () => /先写结论。\n/.test((await t.file("assets/preferences/通用写作.md")) ?? ""), 15000), "what is typed written to ~/.gallery/preferences/通用写作.md, no 保存");
    t.check(JSON.parse((await t.file("data/settings.json")) ?? "{}").preferences?.order?.[0] === "preferences/通用写作.md", "its order in settings.json");
    await page.click(".pref-close");
    await t.sleep(300);

    // A custom emoji (gallery emoji add): ~/.gallery/emoji-library/, the workbench's picker reads it.
    const png = path.join(t.root, "face.png");
    await fs.writeFile(png, Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc0f01f0005000201c8a3f0ad0000000049454e44ae426082", "hex"));
    t.gallery("emoji", "add", "u3a-face", png);
    const library = await (await fetch(`${t.home()}__gallery/edit/emoji-library`)).json();
    const entry = library.list?.find((item) => item.name === "u3a-face");
    t.check(Boolean(entry) && (await fetch(`${t.home().replace(/\/$/, "")}${entry.url}`)).status === 200 && Boolean(await t.file(`assets/emoji-library/${entry.url.split("/").pop()}`)), "a custom emoji in ~/.gallery/emoji-library/, listed and served", JSON.stringify(library));

    // An extension's column (gallery extension new): ~/.gallery/extensions/, shown in the sidebar as it is made.
    t.gallery("extension", "new", "u3a-ext", "统一栏目");
    t.check(Boolean(await t.file("assets/extensions/u3a-ext/sidebar.json")), "the extension in ~/.gallery/extensions/");
    t.check(await waitFor(t, () => page.evaluate(() => [...document.querySelectorAll(".sec-label")].some((node) => node.textContent.trim() === "统一栏目")), 10000), "its column in the sidebar (the asset folder's extensions/ watched)");

    // 收藏: the data folder's favorites.json, under the sidebar's lock in the data folder. Since 5a-C gallery favorite takes a
    // folder's document by its path (no slug): a Gallery document of a folder added for it, its entry ~fp-<folder id>/<file id>.
    await fs.mkdir(starred, { recursive: true });
    await fs.writeFile(path.join(starred, "u3a-收藏.html"), await galleryStarter({ title: "收藏的文档", lang: "zh-CN", language: "zh" }));
    t.gallery("folder", "add", starred);
    const docRow = '.row.folder-doc[data-path="u3a-收藏.html"]';
    t.check(await waitFor(t, () => page.evaluate((row) => Boolean(document.querySelector(row)), docRow), 10000), "the folder's column with the document");
    const starredEntry = await page.evaluate((row) => document.querySelector(row).dataset.id, docRow);
    t.gallery("favorite", path.join(starred, "u3a-收藏.html"));
    t.check(/^~fp-[a-z2-7]{26}\/[a-z0-9]+$/.test(starredEntry ?? "") && await waitFor(t, () => page.evaluate((starredEntry) => Boolean(document.querySelector(`.section[data-section="fav"] .row.fav-file[data-id="${starredEntry}"]`)), starredEntry), 8000), "a favorite a command set shows in 收藏", starredEntry);
    t.check(Object.values(JSON.parse((await t.file("data/favorites.json")) ?? "{}").workspaces ?? {}).flat().includes(starredEntry), "kept in the data folder's favorites.json", await t.file("data/favorites.json"));

    // A new page's row in the head: workbench.json of the data folder.
    t.gallery("page", "new", "u3a-page", "统一页面");
    t.check(Boolean(await t.file("assets/pages/u3a-page/page.html")) && JSON.parse((await t.file("data/workbench.json")) ?? "{}").head?.includes("@u3a-page"), "gallery page new: the page in ~/.gallery/pages/, its row in the data folder's workbench.json", await t.file("data/workbench.json"));
    t.check(await waitFor(t, () => page.evaluate(() => Boolean(document.querySelector('.sb-page[data-page="u3a-page"]'))), 10000), "and in the sidebar's head");

    const changed = changedOf(before, await oldPlaces(t.root));
    t.check(changed.length === 0, "the old workspace's gallery.json and .gallery/'s files of these things as they were", changed.join(", "));
  } finally {
    if (favoritesBefore === null) await fs.rm(path.join(t.root, "data", "favorites.json"), { force: true });
    else await fs.writeFile(path.join(t.root, "data", "favorites.json"), favoritesBefore);
    try {
      t.gallery("folder", "remove", starred);
    } catch {}
    await unifiedEnd(t, ["face.png", "u3a-收藏夹"]);
  }
}
