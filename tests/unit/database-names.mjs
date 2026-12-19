import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { databaseNames } from "../../src/shared/database.mjs";
import { inLanguage } from "../../src/shared/i18n/index.mjs";

// The names the workbench's sidebar lists a page's databases under (shared/database.mjs databaseNames: the rule, and
// editor/page/database-full.mjs databaseList: the page read, in jsdom).

// ---------- the rule ----------
{
  const names = (list, fallback) => databaseNames(list, fallback);
  assert.deepEqual(names([{ heading: "里程碑", firstView: "全部任务" }]), ["里程碑"], "a heading before it: its words, not its view's");
  assert.deepEqual(names([{ heading: "", firstView: "总览" }]), ["总览"], "no heading: its first view's name");
  assert.deepEqual(names([{ heading: "", firstView: "" }]), ["多维表格"], "neither: 多维表格");
  assert.deepEqual(names([{ heading: "", firstView: "" }], "Database"), ["Database"], "the fallback the caller says (the reader's language)");
  assert.deepEqual(names([{}, { heading: null, firstView: undefined }]), ["多维表格", "多维表格 2"], "no words at all: the fallback, numbered like any");
  assert.deepEqual(names([{ heading: "里程碑" }, { heading: "里程碑" }, { heading: "里程碑" }]), ["里程碑", "里程碑 2", "里程碑 3"], "the same name: the first keeps its own, the next numbered from 2");
  assert.deepEqual(names([{ heading: "甲" }, { heading: "乙" }, { heading: "甲" }, { heading: "乙" }]), ["甲", "乙", "甲 2", "乙 2"], "each name counted on its own");
  assert.deepEqual(names([{ heading: "甲" }, { heading: "甲" }, { heading: "甲 2" }]), ["甲", "甲 2", "甲 2 2"], "a name that a number made already is another's: the next goes on from it");
  assert.deepEqual(names([{ heading: "甲 2" }, { heading: "甲" }, { heading: "甲" }]), ["甲 2", "甲", "甲 3"], "one that was already so named keeps it; the number of the one after skips it");
  assert.deepEqual(names([{ heading: "  多\n  行   标题 " }]), ["多 行 标题"], "a heading's white space collapsed, its ends trimmed");
  assert.deepEqual(names([{ heading: "   ", firstView: " 视图 " }]), ["视图"], "a heading of white space alone is none; the view's name trimmed too");
  const long = names([{ heading: "字".repeat(300) }])[0];
  assert.equal([...long].length, 121, "a long heading cut to 120 characters and an ellipsis");
  assert.ok(long.endsWith("…") && long.startsWith("字字字"), "…cut at its end");
  assert.deepEqual(names([]), [], "none of them: none");
}
console.log("Checked the names a page's databases are listed under: a heading's words, else the first view's, else 多维表格, the same names numbered, white space and length.");

// ---------- the page read ----------
{
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.CustomEvent = dom.window.CustomEvent;
  const { databaseByKey, databaseKey, databaseList } = await import("../../src/editor/page/database-full.mjs");
  const json = (views) => `<script type="application/json">${JSON.stringify({ columns: [{ id: "title", name: "任务", type: "title" }], views })}</script>`;
  const database = (id, views, extra = "") => `<div class="doc-database"${id ? ` data-block-id="${id}"` : ""}>${json(views)}<table><thead><tr><th data-column="title">任务</th></tr></thead><tbody><tr><td>甲</td></tr></tbody></table>${extra}</div>`;
  const heading = (tag, text, extra = "") => `<${tag} data-ge-unit-kind="heading"${extra}>${text}</${tag}>`;
  const page = (body) => { document.body.innerHTML = `<main class="doc-page"><header class="doc-header"><h1 class="doc-title" data-ge-unit-kind="heading">文档的标题</h1></header>${body}</main>`; };
  const said = () => inLanguage("zh", () => databaseList().map(({ name }) => name));

  page("<p>没有多维表格。</p>");
  assert.deepEqual(databaseList(), [], "a page with none: an empty list");
  const inZh = () => inLanguage("zh", () => databaseList());

  page([
    database("dbaaaaaa", [{ id: "v1", name: "" }]),
    database("dbbbbbbb", [{ id: "v1", name: "总览" }, { id: "v2", name: "看板" }]),
    heading("h2", "里程碑"),
    database("dbcccccc", [{ id: "v1", name: "全部任务" }]),
    "<p>一段话</p>",
    database(null, [{ id: "v1", name: "" }]),
    heading("h3", "<em>风险</em> 与 <strong>对策</strong>"),
    database(null, [{ id: "v1", name: "" }]),
  ].join(""));
  assert.deepEqual(inZh(), [
    { key: "dbaaaaaa", name: "多维表格" },
    { key: "dbbbbbbb", name: "总览" },
    { key: "dbcccccc", name: "里程碑" },
    { key: "#4", name: "里程碑 2" },
    { key: "#5", name: "风险 与 对策" },
  ], "listed in order: the heading before each (not the document's title), else the first view, else 多维表格; a block with no id by its place");
  assert.equal(databaseKey(databaseByKey("#4")), "#4", "a key of a place finds the database again");
  assert.equal(databaseByKey("dbcccccc"), document.querySelectorAll(".doc-database")[2], "a key of a block id finds it");
  assert.equal(databaseByKey("#9"), null, "a place that is no database's: none");

  // What is no heading of the page: the title, a heading in a table, a list, a figure, a database's own record details (its pages).
  page([
    heading("h2", "正文的标题"),
    `<table><tbody><tr><td>${heading("h3", "表格里的")}</td></tr></tbody></table>`,
    `<ul><li>${heading("h3", "列表里的")}</li></ul>`,
    `<figure>${heading("h3", "图里的")}</figure>`,
    database("dbdddddd", [{ id: "v1", name: "视图" }], `<div class="doc-database-pages"><div data-doc-slot="record:ra">${heading("h2", "记录里的")}</div></div>`),
  ].join(""));
  assert.deepEqual(said(), ["正文的标题"], "a heading in a table, a list, a figure or a record's body names nothing");
  page(`${database(null, [{ id: "v1", name: "" }])}${heading("h2", "后面的标题")}`);
  assert.deepEqual(said(), ["多维表格"], "a heading after the database names nothing of its");
  page(`<p>开头</p>${heading("h5", "五级标题")}${database(null, [{ id: "v1", name: "视图名" }])}`);
  assert.deepEqual(said(), ["视图名"], "only h1 to h4 the editor knows as headings are the outline's");

  // The first view's name read from its JSON again as the JSON changes; one that does not read has none.
  page(database("dbeeeeee", [{ id: "v1", name: "旧名字" }]));
  assert.deepEqual(said(), ["旧名字"], "the first view's name");
  document.querySelector("script").textContent = JSON.stringify({ columns: [], views: [{ id: "v1", name: "新名字" }] });
  assert.deepEqual(said(), ["新名字"], "renamed: the name follows");
  document.querySelector("script").textContent = "{ not json";
  assert.deepEqual(said(), ["多维表格"], "JSON that does not read: no view's name");
  page("<div class=\"doc-database\" data-block-id=\"dbffffff\"><table><thead><tr><th>a</th></tr></thead></table></div>");
  assert.deepEqual(said(), ["多维表格"], "a database with no JSON: no view's name");

  // The fallback in English where the reader's language is.
  page(database(null, [{ id: "v1", name: "" }]));
  assert.deepEqual(inLanguage("en", () => databaseList().map(({ name }) => name)), ["Database"], "the fallback in the reader's language");
}
console.log("Checked the page read: the order, the heading before each (not the title, nor one in a table, a list, a figure or a record's body), the first view's name as its JSON changes, the keys of ids and of places, the fallback in English.");
