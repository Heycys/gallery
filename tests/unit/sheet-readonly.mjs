import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { EXCEL_DIR, SAMPLES_DIR } from "../fixtures/xlsx/index.mjs";
import { SHEET_ROUTES, WRITE_ROUTES, createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { formatById } from "../../src/shared/format-rows.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// An Excel workbook is written by one route of the server's and by no other (docs/folders.md "Excel workbooks", "Editing a workbook"), each
// layer held here through a real folder runtime over HTTP, once with the switch off (the runtime's `sheetEditing`: nothing writes one) and
// once as it is (the xlsx row's `cells`: true since 0.5.5, the one route writes it):
//   B2  every route a request may write by, as the runtime's own tables list them (WRITE_ROUTES: its own, the edit service's, a
//       page's posts, the transfers, the emoji library), POSTed with a body naming the workbook (`slug` and `doc`): refused (4xx), but
//       the allow-list's (SHEET_ROUTES: the file's own life, what only the data folder keeps of it, and sheet-edit, which writes its cells
//       and refuses all of them while the switch is off) and the two that name no document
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
const runtime = createFolderRuntime({ id: "fp-sr0001", root, state: path.join(temporary, "state"), watch: false, token: TOKEN, logger: quiet, sheetEditing: false });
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
  // The allow-list: the file's own life, what the data folder keeps of it, the one that writes its cells, and nothing more.
  assert.deepEqual([...SHEET_ROUTES].sort(), ["/__gallery/folder/convert", "/__gallery/folder/duplicate", "/__gallery/folder/move", "/__gallery/folder/rename", "/__gallery/folder/sheet-edit", "/__gallery/folder/sheet-freeze", "/__gallery/folder/trash", "/__gallery/workspace/icon"], "the routes a workbook may be named by");
  // That one, the switch off: refused whatever it asks, its bytes as they were, nothing kept of it.
  assert.equal(formatById("xlsx").cells, true, "the switch as it is: on, this test's second half says what it lets through");
  assert.ok(!config.editing, "off: the page is told that it edits nothing");
  const typed = (slug, text = "7") => ({ slug, op: { kind: "cells", request: `edit-${text}-0001`, sheet: "合并冻结", version: config.version, cells: [{ r: 30, c: 1, text }] } });
  for (const op of [typed(book).op, { kind: "ready", sheet: "合并冻结", r: 0, c: 0 }, { kind: "step", step: "s-1" }, { kind: "original" }, null]) {
    const answer = await post("/__gallery/folder/sheet-edit", { slug: book, op });
    assert.deepEqual([answer.status, answer.body.reason, answer.body.message], [400, "format", "这个工作簿只能看，不能改"]);
  }
  assert.equal(await print("报表.xlsx"), before.book);
  assert.ok(config.window.rows.every((row) => row.h === undefined), "no row's mark in its windows: nothing edits it");

  // ---------- the switch on: that one route writes it, and no other ----------
  {
    const second = path.join(temporary, "edited");
    await fs.mkdir(second);
    await fs.copyFile(path.join(root, "报表.xlsx"), path.join(second, "报表.xlsx"));
    await fs.writeFile(path.join(second, "notes.md"), "# 笔记\n");
    const data = path.join(temporary, "data-edited");
    const updated = []; // the documents another program is said to have changed
    const editing = createFolderRuntime({ id: "fp-sr0002", root: second, state: path.join(temporary, "state-edited"), data, watch: true, token: TOKEN, logger: quiet, onUpdated: (docId) => updated.push(docId) });
    await editing.ready;
    const door = http.createServer((request, response) => editing.handle(request, response, () => { response.statusCode = 404; response.end(); }));
    await new Promise((resolve) => door.listen(0, "127.0.0.1", resolve));
    const there = `http://127.0.0.1:${door.address().port}`;
    const ask = (route, body) => fetch(`${there}${route}`, { method: "POST", headers: { Origin: there, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(answerOf);
    try {
      const slug = editing.store().list().find((doc) => doc.path === "报表.xlsx").id;
      const note = editing.store().list().find((doc) => doc.path === "notes.md").id;
      const file = path.join(second, "报表.xlsx");
      const was = await fs.readFile(file);
      for (const route of routes) {
        if (SHEET_ROUTES.has(route)) continue;
        const answer = await ask(route, { slug, doc: slug, op: typed(slug).op, text: "x", value: "x", row: 0, field: "theme", items: [], operations: [], name: "x.xlsx", icon: "📄", action: "versions" });
        if (!NO_DOCUMENT.has(route)) assert.ok(answer.status >= 400 && answer.status < 500, `${route}: refused for a workbook that is edited too (${answer.status})`);
      }
      assert.deepEqual(await fs.readFile(file), was, "no byte of it written by any other route");
      const shown = configOf(await (await fetch(`${there}/generated/${slug}.html`)).text());
      assert.ok(shown.window.rows.every((row) => typeof row.h === "string"), "each row's mark in its windows");
      assert.deepEqual([Boolean(shown.editing), shown.original === true], [true, false], "the page is told that it edits, and that nothing was kept of it yet");
      const body = typed(slug);
      body.op.version = shown.version;
      const written = await ask("/__gallery/folder/sheet-edit", body);
      assert.equal(written.status, 200, JSON.stringify(written.body));
      assert.equal(written.body.cells[0].cell.t, "7");
      assert.notDeepEqual(await fs.readFile(file), was, "written by its own route");
      assert.deepEqual((await ask("/__gallery/folder/sheet-edit", body)).body, { ...written.body, again: true }, "the same request sent again: its answer, nothing written twice");
      const windowOf = async () => (await fetch(`${there}/__gallery/folder/sheet-rows?slug=${slug}&sheet=0&from=0&to=60`)).json();
      await new Promise((resolve) => setTimeout(resolve, 1500)); // (the watcher's news of the write)
      const window = await windowOf();
      assert.equal(window.version, written.body.version, "its own write is no one else's: the workbook is not read again");
      assert.deepEqual(updated, [], "nor said to be changed by another program");
      assert.equal(window.rows.find((row) => row.r === 30).cells.find((cell) => cell.c === 1).t, "7");
      assert.equal((await fs.readdir(path.join(data, "workbooks"))).length, 2, "the workbook as it was, in the data folder");
      assert.equal((await fetch(`${there}/__gallery/folder/sheet-edit`, { method: "POST", headers: { Origin: "http://example.com", "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) })).status, 403, "another site's page writes nothing");
      assert.equal((await ask("/__gallery/folder/sheet-edit", typed(note))).status, 404, "a Markdown file is no workbook");
      const undone = await ask("/__gallery/folder/sheet-edit", { slug, op: { kind: "step", step: written.body.back } });
      assert.equal(undone.status, 200, JSON.stringify(undone.body));
      const original = await ask("/__gallery/folder/sheet-edit", { slug, op: { kind: "original" } });
      assert.deepEqual([original.status, original.body.name], [200, "报表 改之前.xlsx"]);
      assert.deepEqual(await fs.readFile(path.join(second, "报表 改之前.xlsx")), was, "the workbook as it was, beside it");
      assert.equal(configOf(await (await fetch(`${there}/generated/${slug}.html`)).text()).original, true, "the page offers it from then on");
      const words = typed(slug, "=1+");
      assert.deepEqual([(await ask("/__gallery/folder/sheet-edit", words)).body.reason], ["changed"], "a version this workbook never had, and no mark of its row");
      assert.equal((await ask("/__gallery/folder/sheet-edit", { slug, op: { ...words.op, current: true } })).body.reason, "changed", "a page's op may not say the file is as it is (the command's alone)");
      words.op.version = undone.body.version;
      const formula = await ask("/__gallery/folder/sheet-edit", words);
      // Another program's write of it is.
      await fs.writeFile(file, await fs.readFile(path.join(root, "macro.xlsm")));
      for (let left = 100; left > 0 && !updated.length; left -= 1) await new Promise((resolve) => setTimeout(resolve, 50));
      assert.deepEqual([...new Set(updated)], [slug], "another program's write is told");
      assert.deepEqual([formula.status, formula.body.reason], [409, "formula"]);
      assert.equal((await ask("/__gallery/folder/sheet-edit", { slug, op: { kind: "cells" } })).status, 400);
    } finally {
      door.closeAllConnections?.();
      door.close();
      await editing.close();
    }
  }

  // ---------- a folder on its way swapped for a link to one outside, before the watcher says so ----------
  // Nothing of the workbook out there is shown or read for an edit, nothing written into it or put beside it: gone, as a Markdown file there is.
  {
    const third = path.join(temporary, "linked");
    const inner = path.join(third, "子");
    const outer = path.join(temporary, "outside");
    await fs.mkdir(inner, { recursive: true });
    await fs.mkdir(outer);
    for (const name of ["开过.xlsx", "没开过.xlsx"]) {
      await fs.copyFile(path.join(root, "报表.xlsx"), path.join(inner, name));
      await fs.copyFile(path.join(root, "macro.xlsm"), path.join(outer, name));
    }
    await fs.writeFile(path.join(inner, "notes.md"), "# 里面\n");
    await fs.writeFile(path.join(outer, "notes.md"), "# 外面\n");
    const linked = createFolderRuntime({ id: "fp-sr0003", root: third, state: path.join(temporary, "state-linked"), data: path.join(temporary, "data-linked"), watch: false, token: TOKEN, logger: quiet });
    await linked.ready;
    const door = http.createServer((request, response) => linked.handle(request, response, () => { response.statusCode = 404; response.end(); }));
    await new Promise((resolve) => door.listen(0, "127.0.0.1", resolve));
    const there = `http://127.0.0.1:${door.address().port}`;
    const idAt = (relative) => linked.store().list().find((doc) => doc.path === relative).id;
    const page = (slug) => fetch(`${there}/generated/${slug}.html`).then(answerOf);
    const send = (slug, op) => fetch(`${there}/__gallery/folder/sheet-edit`, { method: "POST", headers: { Origin: there, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify({ slug, op }) }).then(answerOf);
    try {
      const [seen, unseen, note] = ["子/开过.xlsx", "子/没开过.xlsx", "子/notes.md"].map(idAt);
      const { version } = configOf((await page(seen)).body);
      const written = await send(seen, { ...typed(seen).op, version });
      assert.equal(written.status, 200, "edited where it is, its original kept in the data folder");
      const outside = async () => Promise.all((await fs.readdir(outer)).sort().map(async (name) => [name, (await fs.readFile(path.join(outer, name))).toString("hex")]));
      const was = await outside();
      await fs.rename(inner, path.join(temporary, "inner-was"));
      await fs.symlink(outer, inner, "junction");
      assert.equal((await page(note)).status, 404, "a Markdown file there");
      const shown = configOf((await page(unseen)).body);
      assert.deepEqual([shown.book, shown.window, shown.problem?.problem], [undefined, undefined, "missing"], "its page: none there");
      assert.equal((await fetch(`${there}/__gallery/folder/sheet-cell?slug=${unseen}&sheet=0&r=0&c=0`)).status, 404);
      for (const op of [{ ...typed(seen, "8").op, version: written.body.version }, { kind: "original" }, { kind: "ready", sheet: "合并冻结", r: 0, c: 0 }]) {
        const answer = await send(seen, op);
        assert.deepEqual([answer.status, answer.body.reason], [404, "missing"], `${op.kind}: ${JSON.stringify(answer.body)}`);
      }
      const again = configOf((await page(seen)).body);
      assert.deepEqual(again.book.sheets.map(({ name }) => name), ["合并冻结", "隐藏边缘"], "the one open before: as it was read, never the one outside");
      assert.deepEqual(await outside(), was, "nothing written outside, nothing put there");
    } finally {
      door.closeAllConnections?.();
      door.close();
      await linked.close();
      await fs.rm(inner, { force: true }).catch(() => fs.rmdir(inner)); // (the link alone)
    }
  }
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

  // 转换为 › CSV (docs/folders.md "Converting"): which sheets asked, files beside it, taken away again; the workbook read alone.
  const which = await post("/__gallery/folder/convert", { slug: book, to: "csv" });
  assert.deepEqual([which.status, which.body.ask, which.body.sheets.some(({ name }) => name === "合并冻结")], [200, "sheets", true], JSON.stringify(which.body));
  const csv = await post("/__gallery/folder/convert", { slug: book, to: "csv", sheets: [which.body.sheets.find(({ name }) => name === "合并冻结").index] });
  assert.deepEqual([csv.status, csv.body.kept, csv.body.docs?.map(({ name, format }) => [name, format])], [200, true, [["报表-合并冻结.csv", "csv"]]], JSON.stringify(csv.body));
  const back = await post("/__gallery/folder/unconvert", { undo: csv.body.undo });
  assert.deepEqual([back.status, back.body.gone, back.body.left], [200, [csv.body.docs[0].id], []], JSON.stringify(back.body));
  assert.equal(await print("报表.xlsx"), before.book, "made a CSV of, its bytes and time as they were");
  const locked = await post("/__gallery/folder/convert", { slug: secret, to: "csv" });
  assert.deepEqual([locked.status, locked.body.reason, locked.body.message], [409, "encrypted", "这个工作簿设了打开密码，Gallery 不能打开它，没有转换"]);

  // ---------- the command's door with the switch off (gallery cells, `agent: true`): its cells and what goes with them, and nothing else ----------
  const agentOp = { kind: "cells", request: "cli-000000000001", current: true, cells: [{ sheet: "合并冻结", r: 30, c: 1, text: "9" }] };
  for (const op of [{ kind: "ready", sheet: "合并冻结", r: 0, c: 0 }, { kind: "step", step: "s-1" }, { kind: "original" }, { kind: "look", sheet: "合并冻结", cells: [{ r: 0, c: 0 }], look: { bold: true } }, { kind: "widths", sheet: "合并冻结", columns: [{ c: 0, px: 90 }] }]) {
    const answer = await post("/__gallery/folder/sheet-edit", { slug: book, op, agent: true });
    assert.deepEqual([answer.status, answer.body.reason], [400, "format"], `${op.kind}: not the command's`);
  }
  for (const agent of [undefined, false, "true", 1]) {
    const answer = await post("/__gallery/folder/sheet-edit", { slug: book, op: agentOp, agent });
    assert.deepEqual([answer.status, answer.body.reason], [400, "format"], `agent ${JSON.stringify(agent)}: a page's, and refused`);
  }
  assert.equal(await print("报表.xlsx"), before.book);
  const told = await post("/__gallery/folder/sheet-edit", { slug: book, op: agentOp, agent: true });
  assert.equal(told.status, 200, JSON.stringify(told.body));
  assert.equal(told.body.cells[0].cell.t, "9");
  assert.notEqual(await print("报表.xlsx"), before.book, "written by the command's door");
  assert.ok(configOf((await get(`/generated/${book}.html`)).body).window.rows.every((row) => row.h === undefined), "and still no row's mark for the pages");
  // Looks, widths and a sheet more in one of the command's ("several"): against the file as it is, whatever it says of that; no page's.
  const more = { kind: "several", request: "cli-000000000002", ops: [{ kind: "add-sheet", name: "小结" }, { kind: "look", sheet: "合并冻结", looks: [{ area: [30, 1, 30, 1], look: { bold: true, code: '0.0"件"' } }] }, { kind: "widths", sheet: "小结", columns: [{ c: 0, characters: 20 }] }] };
  const barred = await post("/__gallery/folder/sheet-edit", { slug: book, op: more });
  assert.deepEqual([barred.status, barred.body.reason], [400, "format"]);
  const did = await post("/__gallery/folder/sheet-edit", { slug: book, op: more, agent: true });
  assert.deepEqual([did.status, did.body.answers?.length, did.body.answers?.[1].cells[0].cell.t], [200, 3, "9.0件"], JSON.stringify(did.body));
  assert.ok(configOf((await get(`/generated/${book}.html`)).body).book.sheets.some(({ name }) => name === "小结"), "the page has the sheet");

  console.log(`sheet-readonly: a workbook's page and windows its sheets', its lock files unlisted; B4 (no history, ?version, ?review, ?isolated, ?present, source or raw view); textOf's guard (no text route reads it); 表格设置's frozen pane in the data folder alone; B2 (${routes.length} write routes, ${new Set(refused).size} refused for it, the allow-list's ${SHEET_ROUTES.size} the file's own life and its one edit; no byte written); its edits' route refuses a page while the switch is off (the command's cells alone pass), and is the only one that writes when it is on.`);
} finally {
  server.closeAllConnections?.();
  server.close();
  await runtime.close();
}
