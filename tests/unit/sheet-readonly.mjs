import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { EXCEL_DIR, SAMPLES_DIR } from "../fixtures/xlsx/index.mjs";
import { SHEET_ROUTES, WRITE_ROUTES, createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// An Excel workbook is read only on the server's side (docs/folders.md "Excel workbooks"), each layer held here through a real folder
// runtime over HTTP:
//   B2  every route a request may write by, as the runtime's own tables list them (WRITE_ROUTES: its own, the edit service's, a
//       page's posts, the transfers, the emoji library), POSTed with a body naming the workbook (`slug` and `doc`): refused (4xx), but
//       the allow-list's (SHEET_ROUTES: the file's own life, what only the data folder keeps of it) and the two that name no document
//       (the "/" menu, the emoji library); the workbook's bytes and time as they were after every one;
//   B3  (the DocumentService a write of it reaches anyway, refused under the file's lock: tests/unit/document-service.mjs);
//   B4  no history (the history route 404, ?version, ?review), no 隔离预览, no 演示视图, no source or raw view of it (404 each);
//   and textOf's guard: the GETs that read a document as text (a data file's rows, a Markdown page's properties, the source view's
//   raw bytes) answer nothing of it; its page is the sheets' (its catalog, its first window), Excel's lock file (~$, .~) never listed.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-readonly-")));
const TOKEN = "d".repeat(32);
const quiet = { warn() {}, info() {}, error() {} };
const root = path.join(temporary, "books");
await fs.mkdir(root, { recursive: true });
await fs.copyFile(path.join(EXCEL_DIR, "merges-hidden-frozen.xlsx"), path.join(root, "报表.xlsx"));
await fs.copyFile(path.join(SAMPLES_DIR, "ole-encrypted.xlsx"), path.join(root, "secret.xlsx"));
await fs.copyFile(path.join(SAMPLES_DIR, "macro-stub.xlsm"), path.join(root, "macro.xlsm"));
await fs.writeFile(path.join(root, "~$报表.xlsx"), "owner");
await fs.writeFile(path.join(root, ".~lock.xlsm"), "owner");
await fs.writeFile(path.join(root, "notes.md"), "# 笔记\n");
const runtime = createFolderRuntime({ id: "fp-sr0001", root, state: path.join(temporary, "state"), watch: false, token: TOKEN, logger: quiet });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, () => { response.statusCode = 404; response.end(); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
server.keepAliveTimeout = 60000;
const origin = `http://127.0.0.1:${server.address().port}`;
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const answerOf = async (response) => ({ status: response.status, body: response.headers.get("content-type")?.includes("json") ? await response.json() : await response.text() });
const get = (route, headers = {}) => fetch(`${origin}${route}`, { headers }).then(answerOf);
const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(answerOf);
const configOf = (html) => JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([^<]*)<\/script>/.exec(html)[1]);
const print = async (relative) => {
  const file = path.join(root, relative);
  const stat = await fs.stat(file);
  return `${createHash("sha256").update(await fs.readFile(file)).digest("hex")} ${stat.size} ${stat.mtimeMs}`;
};

try {
  // ---------- listed, its lock files not ----------
  const listed = runtime.store().list().map((doc) => [doc.path, doc.format]).sort();
  assert.deepEqual(listed, [["macro.xlsm", "xlsx"], ["notes.md", "markdown"], ["secret.xlsx", "xlsx"], ["报表.xlsx", "xlsx"]], "the workbooks listed as Excel's, Excel's and LibreOffice's lock files not at all");
  const book = idOf("报表.xlsx");
  const secret = idOf("secret.xlsx");
  const macro = idOf("macro.xlsm");
  const before = { book: await print("报表.xlsx"), secret: await print("secret.xlsx"), macro: await print("macro.xlsm") };

  // ---------- its page: the sheets' ----------
  const page = await get(`/generated/${book}.html`);
  assert.equal(page.status, 200);
  assert.match(page.body, /src\/editor\/page\/sheet-view\/index\.mjs/, "the sheet view's module");
  const config = configOf(page.body);
  assert.deepEqual(config.book.sheets.map((sheet) => sheet.name), ["合并冻结", "隐藏边缘"], "the catalog in the page");
  assert.equal(config.sheet, 0);
  assert.equal(config.window.rows[0].cells[0].t, "季度报表", "its first window in the page as served");
  assert.ok(config.window.rows.every((row) => row.cells.every((cell) => cell.c !== 3)), "a hidden column's cells never sent");
  assert.ok(typeof config.view === "string" && config.view.length >= 16, "the page's view token");
  assert.equal(config.version.length, 16);
  const second = await get(`/__gallery/folder/sheet-rows?slug=${book}&sheet=1&from=0&to=40&view=${config.view}`);
  assert.equal(second.status, 200);
  assert.ok(second.body.ok && second.body.rows.length > 0, "its second sheet's window");
  assert.equal((await get(`/__gallery/folder/sheet-rows?slug=${book}&sheet=7&from=0&to=4`)).status, 404, "no sheet 7");
  assert.equal((await get(`/__gallery/folder/sheet-rows?slug=${book}&sheet=0&from=0&to=4`, { "Sec-Fetch-Site": "cross-site" })).status, 403, "another site's page asks nothing");
  assert.equal((await get(`/__gallery/folder/sheet-rows?slug=${idOf("notes.md")}&sheet=0&from=0&to=4`)).status, 404, "a Markdown file is no workbook");
  const cell = await get(`/__gallery/folder/sheet-cell?slug=${book}&sheet=0&r=0&c=0`);
  assert.equal(cell.body.text, "季度报表");
  const encrypted = configOf((await get(`/generated/${secret}.html`)).body);
  assert.equal(encrypted.problem.problem, "encrypted", "a workbook with an open password: its page says why");
  assert.equal(encrypted.book, undefined);

  // ---------- B4: no history, no review, no other view of it ----------
  for (const query of ["?version=abc", "?review=1", "?isolated=1", "?present=1", "?view=source", "?view=raw"]) {
    const answer = await get(`/generated/${book}.html${query}`);
    assert.equal(answer.status, 404, `${query}: 404`);
  }
  assert.match((await get(`/generated/${book}.html?version=abc`)).body.message, /这种文件不保留历史版本/);
  assert.equal((await post("/__gallery/edit/history", { slug: book, action: "versions" })).status, 404, "the history route: none of it");
  assert.equal((await post("/__gallery/edit/history", { slug: book, action: "restore", version: "x" })).status, 404, "nothing restored");
  assert.equal((await get(`/__gallery/folder/source-raw?slug=${book}`)).status, 404, "no raw bytes of the source view");
  assert.equal((await post("/__gallery/edit/isolated-key", { slug: book })).status, 404, "no key of 隔离预览");

  // ---------- textOf's guard: what reads a document as text reads none of it ----------
  for (const route of [`/__gallery/folder/rows?doc=${book}&from=0&count=5`, `/__gallery/md/properties?doc=${book}`]) {
    const answer = await get(route);
    assert.ok(answer.status >= 400, `${route}: refused (${answer.status})`);
  }
  for (const route of ["/__gallery/folder/text-read", "/__gallery/folder/text-window", "/__gallery/folder/text-search", "/__gallery/folder/source-lines", "/__gallery/folder/export-snapshot", "/__gallery/folder/export-chips", "/__gallery/transfer/export", "/__gallery/transfer/markdown"]) {
    const answer = await post(route, { slug: book, doc: book, from: 0, to: 10, q: "季度" });
    assert.ok(answer.status >= 400, `${route}: refused (${answer.status})`);
    assert.ok(!JSON.stringify(answer.body).includes("PK"), `${route}: none of its bytes in the answer`);
  }

  // ---------- B2: every write route ----------
  const NO_DOCUMENT = new Set(["/__gallery/edit/menu", "/__gallery/edit/emoji-library"]); // they name no document: a body's slug is not theirs
  const routes = [...WRITE_ROUTES.own, ...WRITE_ROUTES.edit, ...WRITE_ROUTES.page, ...WRITE_ROUTES.transfer, WRITE_ROUTES.library];
  assert.ok(routes.length >= 60, `the runtime's tables (${routes.length} routes)`);
  const refused = [];
  for (const route of routes) {
    if (SHEET_ROUTES.has(route)) continue; // the file's own life: below
    for (const target of [book, macro]) {
      const answer = await post(route, { slug: target, doc: target, text: "x", value: "x", row: 0, field: "theme", items: [], operations: [], name: "x.xlsx", icon: "📄", action: "versions" });
      if (NO_DOCUMENT.has(route)) continue;
      assert.ok(answer.status >= 400 && answer.status < 500, `${route}: refused for a workbook (${answer.status} ${JSON.stringify(answer.body).slice(0, 120)})`);
      // The runtime's own routes refuse it by the allow-list itself (refuseUnwritten), before anything of it is read or held.
      if (WRITE_ROUTES.own.has(route)) assert.equal(answer.body.reason, "format", `${route}: by the allow-list`);
      refused.push(route);
    }
  }
  assert.deepEqual({ book: await print("报表.xlsx"), secret: await print("secret.xlsx"), macro: await print("macro.xlsm") }, before, "no byte of a workbook written, nor its time touched, by any route");
  // The allow-list: the file's own life and what the data folder keeps of it, and nothing more.
  assert.deepEqual([...SHEET_ROUTES].sort(), ["/__gallery/folder/duplicate", "/__gallery/folder/move", "/__gallery/folder/rename", "/__gallery/folder/sheet-freeze", "/__gallery/folder/trash", "/__gallery/workspace/icon"], "the routes a workbook may be named by");
  const icon = await post("/__gallery/workspace/icon", { slug: book, icon: "📊" });
  assert.equal(icon.status, 200, "its icon: the data folder's alone");
  assert.equal(await print("报表.xlsx"), before.book, "its icon set, its bytes as they were");
  // 表格设置 › 固定行, 固定列 (the user's 2026-12-17 item 28): meta.json's sheet.freeze by the sheet's name, the page's config
  // after; null the file's own again; nothing but a workbook, nothing but counts.
  const frozen = await post("/__gallery/folder/sheet-freeze", { slug: book, sheet: "合并冻结", rows: 0, cols: 2 });
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
  assert.deepEqual(frozen.body.freeze, { 合并冻结: { rows: 0, cols: 2 } }, "the sheet's frozen rows and columns as chosen");
  assert.deepEqual(configOf((await get(`/generated/${book}.html`)).body).freeze, { 合并冻结: { rows: 0, cols: 2 } }, "in the page's config as it loads again");
  assert.ok(typeof configOf((await get(`/generated/${book}.html`)).body).token === "string", "the page's token (its one post)");
  assert.equal(await print("报表.xlsx"), before.book, "the frozen pane chosen, its bytes as they were");
  const half = await post("/__gallery/folder/sheet-freeze", { slug: book, sheet: "合并冻结", rows: null, cols: 2 });
  assert.deepEqual(half.body.freeze, { 合并冻结: { rows: null, cols: 2 } }, "the file's rows, the reader's columns");
  const none = await post("/__gallery/folder/sheet-freeze", { slug: book, sheet: "合并冻结", rows: null, cols: null });
  assert.deepEqual(none.body.freeze, {}, "both the file's: nothing kept of it");
  assert.equal(configOf((await get(`/generated/${book}.html`)).body).freeze && Object.keys(configOf((await get(`/generated/${book}.html`)).body).freeze).length, 0, "none in the page's config");
  for (const [body, why] of [[{ slug: book, sheet: "合并冻结", rows: -1, cols: 0 }, "a count below none"], [{ slug: book, sheet: "合并冻结", rows: 1.5 }, "a count not whole"], [{ slug: book, sheet: "合并冻结", rows: "2" }, "a count as words"], [{ slug: book, sheet: "", rows: 1 }, "no sheet"], [{ slug: book, sheet: "x".repeat(300), rows: 1 }, "a name too long"], [{ slug: book, sheet: 3, rows: 1 }, "a sheet that is no name"], [{ slug: idOf("notes.md"), sheet: "a", rows: 1 }, "a Markdown file"], [{ slug: "nope", sheet: "a", rows: 1 }, "no such document"]]) {
    const answer = await post("/__gallery/folder/sheet-freeze", body);
    assert.ok(answer.status >= 400 && answer.status < 500, `sheet-freeze: ${why} refused (${answer.status})`);
  }
  assert.equal(await print("报表.xlsx"), before.book, "refused, its bytes as they were");
  assert.ok((await post("/__gallery/folder/duplicate", { slug: book })).status >= 400, "a copy of it is not made (no format but a document's is copied)");

  console.log(`sheet-readonly: a workbook's page and windows its sheets', its lock files unlisted; B4 (no history, ?version, ?review, ?isolated, ?present, source or raw view); textOf's guard (no text route reads it); 表格设置's frozen pane in the data folder alone; B2 (${routes.length} write routes, ${new Set(refused).size} refused for it, the allow-list's ${SHEET_ROUTES.size} the file's own life; no byte written).`);
} finally {
  server.closeAllConnections?.();
  server.close();
  await runtime.close();
}
