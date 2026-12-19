import fs from "node:fs/promises";
import path from "node:path";
import { packageFiles } from "../../../src/cli/component-scaffold.mjs";
import { workspaceId, workspaceKey } from "../../../src/migrations/legacy-ids.mjs";
import { REGISTRY_FILE, updateRegistry } from "../../../src/migrations/legacy-registry.mjs";

// The old layout (before 0.5.0) written file by file, as the old runtime left it, for the tests of the migration (no command of
// Gallery's makes it any more; src/migrations/legacy*.mjs read it): an old workspace is a folder with gallery.json (OLD_MARK),
// a folder <slug>/ per document holding doc.html and doc.json, its sidebar's nesting in .gallery/outline.json, custom blocks in
// components/<scope>/<name>/, custom pages in pages/<slug>/ (page.json, page.html), the writing preferences in preferences.md; the
// machine's old workspaces listed in <data>/workspaces.json, the favorites of each one's sidebar in <data>/favorites.json under its
// ws- id. Used by tests/unit/migration-card.mjs and the scenarios of the migration card, the upgrade of an old user and the
// sidebar's places (tests/browser/scenarios/migration-card.mjs, unified-start.mjs, unified-assets.mjs, unified-sidebar.mjs);
// tests/unit/migrate.mjs makes a fuller one for the engine.
// writeOldWorkspace: one with a picture, a user's file, 批注, a nested sidebar, a custom block's pack and the writing preferences;
// `more` adds documents whose names clash (the same title, a name no system takes, case), `extra` a list of [slug, title] besides.
// The rest write one thing each, for an old workspace of a scenario's own.

/** What gallery.json opens with in an old workspace (src/migrations/legacy-ids.mjs markerOf reads it). */
export const OLD_MARK = Object.freeze({ gallery: "workspace", version: 1 });
/** An old workspace's id (ws- and a hash of its path), as the old sidebar, favorites.json and the old addresses name it. */
export const oldWorkspaceId = workspaceId;

const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");

const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

export function oldDocumentHtml(slug, title, body) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
</head>
<body>
  <main class="doc-page" data-doc-id="${slug}">
    <header class="doc-header">
      <h1 class="doc-title">${title}</h1>
    </header>
${body}
  </main>
</body>
</html>
`;
}

/** Old workspace `ws`'s gallery.json: the mark and `settings` (components, pages, …: what 设置 kept there). */
export const writeOldMark = (ws, settings = { components: { hidden: [] } }) => write(path.join(ws, "gallery.json"), json({ ...OLD_MARK, ...settings }));

/** Old document `slug` of `ws`: <slug>/doc.html (`body`: the lines in its main after the header) and doc.json (`meta` besides its title). */
export async function writeOldDocument(ws, slug, title, { body = `    <p>${title}</p>`, meta = {} } = {}) {
  await write(path.join(ws, slug, "doc.html"), oldDocumentHtml(slug, title, body));
  await write(path.join(ws, slug, "doc.json"), json({ title, type: "report", ...meta }));
}

/** Old workspace `ws`'s sidebar (.gallery/outline.json, version 2): `children` by parent slug ("" the top), its column `title`. */
export const writeOldOutline = (ws, children, { title = "文档" } = {}) => write(path.join(ws, ".gallery", "outline.json"), `${JSON.stringify({ version: 2, children, groups: [{ id: "docs", title }], head: null })}\n`);

/** Old custom block `id` (<scope>/<name>) of `ws`: the files gallery block new wrote (components/<scope>/<name>/, no pack.json). */
export async function writeOldBlock(ws, id) {
  for (const [name, text] of Object.entries(packageFiles(id))) await write(path.join(ws, "components", ...id.split("/"), name), text);
}

/** Old custom page `slug` of `ws`: pages/<slug>/page.json ({ title, ...meta }) and page.html (one empty board, then `tail`). */
export async function writeOldPage(ws, slug, title, { meta = {}, tail = "" } = {}) {
  await write(path.join(ws, "pages", slug, "page.json"), json({ title, ...meta }));
  await write(path.join(ws, "pages", slug, "page.html"), `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
</head>
<body>
  <main class="gallery-page" data-page-id="${slug}">
    <div class="gallery-board" data-board-id="main">
    </div>
  </main>
</body>
</html>
${tail}`);
}

/** The favorites of old workspace `ws`'s sidebar (its documents' slugs), in data folder `data`'s favorites.json beside what is there. */
export async function writeOldFavorites(data, ws, slugs) {
  const file = path.join(data, "favorites.json");
  const value = JSON.parse(await fs.readFile(file, "utf8").catch(() => "null")) ?? { version: 1, workspaces: {} };
  value.workspaces = { ...value.workspaces, [workspaceId(ws)]: slugs };
  await write(file, json(value));
}

/** Old workspaces `roots` listed in data folder `data`'s registry (workspaces.json), as the old runtime registered each it opened. */
export function registerOldWorkspaces(data, roots, seen = new Date().toISOString()) {
  const keys = new Set(roots.map((root) => workspaceKey(root)));
  return updateRegistry((current) => ({ workspaces: [...current.workspaces.filter((entry) => !keys.has(workspaceKey(entry.root))), ...roots.map((root) => ({ root: path.resolve(root), seen }))] }), { file: path.join(data, REGISTRY_FILE) });
}

/** Old workspaces `roots` taken out of data folder `data`'s registry (nothing written where none of them is there). */
export function forgetOldWorkspaces(data, roots) {
  const keys = new Set(roots.map((root) => workspaceKey(root)));
  return updateRegistry((current) => (current.workspaces.some((entry) => keys.has(workspaceKey(entry.root))) ? { workspaces: current.workspaces.filter((entry) => !keys.has(workspaceKey(entry.root))) } : null), { file: path.join(data, REGISTRY_FILE) });
}

/** Old workspace `ws` written: resolves to its documents' slugs. */
export async function writeOldWorkspace(ws, { more = false, extra = [] } = {}) {
  await writeOldMark(ws);
  const docs = [
    ["report", "季度经营报告", `    <p data-block-id="p1aaaaaa">三季度收入 1,086 万，见 <a href="../appendix/doc.html">附录</a>。</p>\n    <p data-block-id="i1iiiiii"><img src="assets/chart.png" alt="图"></p>`, { icon: "📊" }],
    ["appendix", "三季度数据附录", `    <p data-block-id="b1bbbbbb">附录的数据</p>`, { icon: "📈" }],
    ["weekly", "周会纪要", `    <p data-block-id="w1wwwwww">周会</p>`, { icon: "📝" }],
  ];
  if (more) docs.push(
    ["weekly-2", "周会纪要", `    <p>第二篇周会纪要</p>`, { icon: "📝" }],
    ["interview", "客户 A: 访谈", `    <p>访谈记录</p>`, { icon: "💬" }],
    ["roadmap-a", "Roadmap", `    <p>大写</p>`, { icon: "🗺️" }],
    ["roadmap-b", "roadmap", `    <p>小写</p>`, { icon: "🗺️" }],
  );
  for (const [slug, title] of extra) docs.push([slug, title, `    <p>${title}</p>`, {}]);
  for (const [slug, title, body, meta] of docs) await writeOldDocument(ws, slug, title, { body, meta });
  await write(path.join(ws, "report", "assets", "chart.png"), PNG);
  await write(path.join(ws, "report", "notes.txt"), "用户自己放的文件");
  await write(path.join(ws, "report", "annotations.json"), `${JSON.stringify({ version: 1, notes: [{ id: "n1", block: "p1aaaaaa", quote: "三季度", text: "看一下" }] })}\n`);
  await writeOldOutline(ws, { "": ["report", "weekly"], report: ["appendix"] }, { title: "报告" });
  await write(path.join(ws, "components", "mine", "pack.json"), `${JSON.stringify({ id: "mine", name: "我的" })}\n`);
  await write(path.join(ws, "components", "mine", "card", "component.json"), `${JSON.stringify({ id: "mine/card", name: "卡片" })}\n`);
  await write(path.join(ws, "preferences.md"), "# 写作偏好\n\n短句。\n");
  return docs.map(([slug]) => slug);
}

/** A folder holding old documents (no gallery.json): `<folder>/<slug>/doc.html` and doc.json for each [slug, title]. */
export async function writeOldDocuments(folder, list) {
  for (const [slug, title] of list) await writeOldDocument(folder, slug, title);
}
