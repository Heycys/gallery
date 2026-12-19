import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { componentFailures, componentNotes, databaseFixes, databaseReadings } from "../../src/render/component-checks.mjs";
import { FIELDS, databaseWarnings, problemPlaces } from "../../src/render/database-checks.mjs";
import { parseReport } from "../../src/render/report-tree.mjs";
import { databaseProblems, readDatabase, tableMarkup, writeDatabase } from "../../src/shared/database.mjs";
import { hasClass, walk } from "../../src/shared/html-tree.mjs";
import { skillSourceDirectory } from "../../src/shared/paths.mjs";
import { SAMPLE } from "../fixtures/database/sample.mjs";
import { atDay } from "./fixtures/fixed-day.mjs";

// What gallery check notes of a database beyond what makes it read-only (src/render/database-checks.mjs,
// docs/render.md "Databases"): what an Agent writes that the format reads otherwise than meant, each at its
// line and said with how to write it; none on a database as the format writes one (every field a view and a
// column carry, as the page writes them), on the browser scenarios' sample or on the examples of the skill's
// databases.md; and the line of each problem that makes one read-only.

const page = (inner) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>t</title></head><body><main class="doc-page" data-doc-id="t">
<header class="doc-header"><h1 class="doc-title">t</h1></header>
${inner}
</main></body></html>`;
const databasesOf = (html) => {
  const found = [];
  walk(parseReport(html), (node) => { if (node.tagName === "div" && hasClass(node, "doc-database")) found.push(node); });
  return found;
};
const warningsOf = (inner) => databasesOf(page(inner)).flatMap((node) => databaseWarnings(node));
const saidOf = (inner) => warningsOf(inner).map(({ said }) => said);
const lineOf = (warning) => warning.node?.sourceCodeLocation?.startLine ?? null;
const database = (json, rows, header) => `<div class="doc-database">
<script type="application/json">${typeof json === "string" ? json : JSON.stringify(json, null, 2)}</script>
<table>
<thead><tr>${header}</tr></thead>
<tbody>
${rows.join("\n")}
</tbody>
</table>
</div>`;

const COLUMNS = [
  { id: "title", name: "任务", type: "title" },
  { id: "status", name: "状态", type: "select", options: [{ name: "待开始", color: "gray" }, { name: "进行中", color: "blue" }, { name: "已完成", color: "green", done: true }] },
  { id: "tags", name: "标签", type: "multi", options: [{ name: "前端", color: "blue" }, { name: "后端", color: "pink" }] },
  { id: "due", name: "截止", type: "date" },
  { id: "hours", name: "工时", type: "number" },
  { id: "rate", name: "进度", type: "number", numberFormat: { format: "percent" } },
  { id: "done", name: "完成", type: "checkbox" },
  { id: "left", name: "剩余", type: "formula", formula: "{工时} * (1 - {进度})" },
];
const HEADER = COLUMNS.filter((column) => column.type !== "formula").map((column) => `<th data-column="${column.id}">${column.name}</th>`).join("");
const ROWS = ["<tr><td>写方案</td><td>进行中</td><td>前端</td><td>2026-11-12</td><td>3</td><td>0.5</td><td></td></tr>", "<tr><td>评审</td><td>已完成</td><td>前端, 后端</td><td>2026-11-20</td><td>2</td><td>1</td><td>✓</td></tr>"];
const ok = (views, columns = COLUMNS, rows = ROWS, header = HEADER) => database({ columns, views }, rows, header);

// ---------- none where it is written as the format reads it ----------
{
  assert.deepEqual(saidOf(ok([{ id: "all", name: "全部", layout: "table" }])), [], "a database written as the format reads it: nothing to say");
  assert.deepEqual(saidOf(SAMPLE), [], "the browser scenarios' sample: nothing to say");
  // Every field the format writes, of a column and a view, a database read and written back (what the page writes).
  const written = writeDatabase(readDatabase({
    json: JSON.stringify({
      columns: [...COLUMNS.map((column) => ({ ...column, width: 120 })), { id: "hours2", name: "估时", type: "number", align: "right", numberFormat: { format: "cny", decimals: 1, display: "bar" } }, { id: "notes", name: "备注", type: "text", notes: true }],
      views: [
        { id: "v1", name: "表", layout: "table", hidden: ["tags"], filters: [{ id: "f1", prop: "status", op: "is", value: ["进行中"], segments: true }, { prop: "due", op: "before", value: "nextweek" }, { prop: "rate", op: "gte", value: 50 }, { prop: "done", op: "is", value: false }], sorts: [{ prop: "due", dir: "desc" }], groupBy: "status", calc: { hours: "sum", done: "pctChecked", due: "latest" }, showCalc: true, wrap: true, clickEdit: true, open: "center", frozen: 2 },
        { id: "v2", layout: "board", boardBy: "status", cardSize: "l" },
        { id: "v3", layout: "calendar", dateBy: "due" },
        { id: "v4", layout: "chart", chart: { kind: "donut", x: "tags", agg: "avg", y: "hours", color: "green" } },
        { id: "v5", layout: "gallery", cardSize: "s" },
        { id: "v6", layout: "list", filters: [{ prop: "tags", op: "has", value: ["前端"] }, { prop: "left", op: "gt", value: 1 }] },
      ],
    }),
    header: [...COLUMNS, { id: "hours2", name: "估时" }, { id: "notes", name: "备注" }].filter((column) => column.type !== "formula").map((column) => ({ column: column.id, name: column.name })),
    rows: [["写方案", "进行中", "前端", "2026-11-12", "3", "0.5", "", "12", "先写大纲"]],
  }));
  for (const view of written.json.views) for (const key of Object.keys(view)) assert.ok(FIELDS.view.includes(key), `the format writes a view's ${key}: FIELDS.view holds it`);
  for (const column of written.json.columns) for (const key of Object.keys(column)) assert.ok(FIELDS.column.includes(key), `the format writes a column's ${key}: FIELDS.column holds it`);
  const markup = `<div class="doc-database">\n<script type="application/json">${JSON.stringify(written.json, null, 2)}</script>\n<table>${tableMarkup(written)}</table>\n</div>`;
  assert.deepEqual(saidOf(markup), [], "a database as the format writes one, every setting in it: nothing to say");
  // The skill's databases.md: each html example a database as the format reads it, nothing to say of it.
  const guide = fs.readFileSync(path.join(skillSourceDirectory, "references", "databases.md"), "utf8");
  const examples = [...guide.matchAll(/```html\n([\s\S]*?)```/g)].map(([, code]) => code);
  assert.ok(examples.length > 0 && examples.every((code) => code.includes("doc-database")), "databases.md shows a database");
  for (const code of examples) {
    const [node] = databasesOf(page(code));
    assert.deepEqual(databaseProblems(node), [], "databases.md's example is no read-only database");
    assert.deepEqual(databaseWarnings(node).map(({ said }) => said), [], "databases.md's example: nothing to say");
  }
}

// ---------- the JSON's fields: a field none, a kind none, a layout none ----------
{
  const said = saidOf(database({
    columns: [
      { id: "title", name: "任务", type: "title" },
      { id: "status", name: "状态", type: "status", options: ["待开始", "进行中"] },
      { id: "owner", name: "负责人", type: "select", options: [{ name: "林夏", color: "grey" }, { name: "林夏", color: "blue" }] },
      { id: "hours", name: "工时", type: "number", format: "percent" },
      { name: "无号", type: "text" },
    ],
    views: [{ id: "b", name: "看板", type: "board", boardBy: "status" }, { id: "k", layout: "kanban" }, { id: "b", name: "重复" }],
    rows: [],
  }, [], '<th data-column="title">任务</th><th data-column="status">状态</th><th data-column="owner">负责人</th><th data-column="hours">工时</th><th>无号</th>'));
  const has = (pattern, why) => assert.ok(said.some((each) => pattern.test(each)), `${why}:\n${said.join("\n")}`);
  has(/^its JSON: "rows" is no field .*the records are the rows of its <table>/, "records written into the JSON");
  has(/column 2 状态: "type": "status" is no kind of column and is read as text: write "type": "select"/, "a kind that is none, with the one meant");
  has(/column 2 状态: 2 options are no object/, "options as words, checked as of the kind meant");
  has(/option 林夏: "color": "grey" is none of gray/, "a color that is none");
  has(/two options are named 林夏/, "two options of one name");
  has(/column 4 工时: "format" is no field of a column and is not read: write "numberFormat"/, "a column's field that is none, with the one meant");
  has(/column 5 无号: it has no "id"/, "a column of no id");
  has(/view 看板: "type" is no field of a view and is not read: write "layout"/, "a view's field that is none");
  has(/view 看板: it has no "layout" and shows as a table: write "layout": "board"/, "a board with no layout");
  has(/view k: "layout": "kanban" is no layout and shows as a table: write "board"/, "a layout that is none");
  has(/view 重复: the id "b" is another view's/, "two views of one id");
}

// ---------- a view's columns, filters, sorts, totals and layouts ----------
{
  const said = saidOf(ok([
    { id: "a", name: "甲", layout: "board", boardBy: "状态", hidden: ["工时", "nothing"], sorts: ["due", { prop: "due", dir: "down" }] },
    { id: "b", name: "乙", layout: "list", filters: [{ prop: "status", op: "is", value: "进行中" }, { prop: "status", op: "isnot", value: ["完成"] }, { prop: "due", op: "before", value: "下周" }, { prop: "done", op: "is", value: "yes" }, { prop: "hours", op: "equals", value: 3 }, { prop: "rate", op: "gte", value: 0.5 }, { prop: "title", op: "contains", value: ["写"] }] },
    { id: "c", name: "丙", layout: "table", calc: { hours: "total", done: "sum" }, groupBy: "left" },
    { id: "d", name: "丁", layout: "calendar", dateBy: "hours" },
    { id: "e", name: "戊", layout: "chart", chart: { kind: "pie", x: "left", agg: "sum" } },
    { id: "f", name: "己", layout: "board", boardBy: "tags", boardHidden: ["设计"], cardSize: "xl", open: "right", wrap: "true" },
    { id: "g", name: "庚", layout: "calendar" },
    { id: "h", name: "辛", layout: "chart" },
    { id: "i", name: "壬", layout: "table", frozen: "2" },
    { id: "j", name: "癸", layout: "table", frozen: -1 },
  ]));
  const has = (pattern, why) => assert.ok(said.some((each) => pattern.test(each)), `${why}:\n${said.join("\n")}`);
  has(/view 甲: boardBy "状态" is a column's name: a view names a column by its id, "status"/, "a column named by its name");
  has(/view 甲: hidden names "工时" is a column's name.*"hours"/, "hidden by a name");
  has(/view 甲: hidden names "nothing" names no column \(the ids: title, status/, "hidden naming no column");
  has(/view 甲: the sort "due" is no object and not read: write \{ "prop": "due", "dir": "asc" \}/, "a sort written as words");
  has(/view 甲: a sort's "dir": "down" is asc or desc/, "a sort's direction");
  has(/view 乙: the filter on 状态: the value of "is" is a list of option names, \["进行中"\]: as written it hides every record/, "a select's value as words");
  has(/view 乙: the filter on 状态: "完成" is no option of 状态 \(待开始, 进行中, 已完成\)/, "a filter naming no option");
  has(/view 乙: the filter on 截止: the value of "before" is a date, 2026-11-12, or one of today/, "a date filter's words");
  has(/view 乙: the filter on 完成: the value of "is" for a checkbox column is true or false, not "yes"/, "a checkbox filter's words");
  has(/view 乙: the filter on 工时: "op": "equals" is no condition of a number column \(eq, ne, gt, lt, gte, lte, empty, nempty\)/, "a condition of another kind");
  has(/view 乙: the filter on 进度: a percent column's filter takes the percent as it shows \(60 for 60%\)/, "a percent's filter as a fraction");
  has(/view 乙: the filter on 任务: the value of "contains" is words/, "a text filter's list");
  has(/view 丙: calc "total" for 工时 is none of a number column's totals/, "a total that is none");
  has(/view 丙: calc "sum" for 完成 is none of a checkbox column's totals/, "a total of another kind");
  has(/view 丙: its totals \("calc"\) are hidden: "showCalc": true shows them/, "totals not shown");
  has(/view 丙: "groupBy" "left" is a formula column/, "a group by a formula");
  has(/view 丁: "dateBy" "hours" is a number column: a calendar lays records out by a date column/, "a calendar by a number");
  has(/view 戊: chart "kind": "pie" is column, bar, line or donut/, "a chart's kind");
  has(/view 戊: chart "x" "left" is a formula column/, "a chart's categories of a formula");
  has(/view 戊: chart "agg": "sum" needs "y"/, "a sum of nothing");
  has(/view 己: "boardBy" "tags" is a multi column: a board's columns are the options of a select column/, "a board by a multi");
  assert.ok(!said.some((each) => /boardHidden/.test(each) && /view 己/.test(each)), `a board hides its columns now: boardHidden is no note of "kept and does nothing":\n${said.join("\n")}`);
  has(/view 己: "cardSize" is s, m or l/, "a card size");
  has(/view 己: "open" is side or center/, "where a record opens");
  has(/view 己: "wrap" is true or false/, "a switch written as words");
  has(/view 庚: a calendar needs "dateBy"/, "a calendar of no date");
  has(/view 辛: a chart view draws nothing until its "chart" names "x"/, "a chart of no categories");
  has(/view 壬: "frozen" is how many of the table's first columns stay as it scrolls sideways, a whole number \(0 none\): "2" is read as 1, the first column/, "固定列 written as words");
  has(/view 癸: "frozen" is how many .* -1 is read as 1/, "固定列 less than none");
  // A board's hidden columns (boardHidden): options by id or name and "__none" are read; a name that is no option, a
  // value that is no list and a list with no boardBy are said.
  const hiding = saidOf(ok([
    { id: "h1", name: "隐藏好", layout: "board", boardBy: "status", boardHidden: ["已完成", "__none"] },
    { id: "h2", name: "隐藏错", layout: "board", boardBy: "status", boardHidden: ["已完成", "没有这一项", "归档"] },
    { id: "h3", name: "隐藏词", layout: "board", boardBy: "status", boardHidden: "已完成" },
    { id: "h4", name: "隐藏无", layout: "board", boardHidden: ["已完成"] },
    { id: "h5", name: "隐藏空", layout: "board", boardBy: "status", boardHidden: [] },
  ]));
  const hid = (pattern, why) => assert.ok(hiding.some((each) => pattern.test(each)), `${why}:\n${hiding.join("\n")}`);
  assert.ok(!hiding.some((each) => /view 隐藏(好|空)/.test(each)), `options by name and the column of no value, or none, are no note:\n${hiding.join("\n")}`);
  hid(/view 隐藏错: "boardHidden" "没有这一项", "归档" are no option of 状态 \(待开始, 进行中, 已完成\), left out: the board hides no column for them/, "options that are none");
  hid(/view 隐藏词: "boardHidden" is a list of the options whose columns the board hides: "boardHidden": \["已完成"\].*as written it hides no column/, "boardHidden as words");
  hid(/view 隐藏无: "boardHidden" hides columns of a board, and a board goes by "boardBy".*is not read/, "boardHidden with no boardBy");
  assert.ok(!hiding.some((each) => /kept but the board hides no column/.test(each)), "no more 'kept but hides no column'");
  // A view's note stands at the line of its id in the script.
  const [node] = databasesOf(page(ok([{ id: "all", layout: "table" }, { id: "late", layout: "calendar" }])));
  const [warning] = databaseWarnings(node);
  const script = node.childNodes.find((child) => child.tagName === "script");
  const text = script.childNodes[0].value;
  assert.equal(lineOf(warning), script.sourceCodeLocation.startLine + text.slice(0, text.indexOf('"id": "late"')).split("\n").length - 1, "a view's note at its own line in the script");
}

// ---------- formulas ----------
{
  const said = saidOf(ok([{ id: "all", layout: "table" }], [...COLUMNS, { id: "f1", name: "坏", type: "formula", formula: "{已用} + FOO(1) + IFS(1)" }, { id: "f2", name: "甲", type: "formula", formula: "{乙} + 1" }, { id: "f3", name: "乙", type: "formula", formula: "{甲} * 2" }, { id: "f4", name: "断", type: "formula", formula: "ROUND({工时}" }, { id: "f5", name: "空", type: "formula", formula: "" }]));
  const has = (pattern, why) => assert.ok(said.some((each) => pattern.test(each)), `${why}:\n${said.join("\n")}`);
  has(/坏: its formula names \{已用\}, no column there is/, "a column named that there is not");
  has(/坏: its formula calls FOO\(\), no function of the formula language \(IF, ROUND/, "a function that is none");
  has(/坏: its formula calls IFS\(\)/, "each function that is none");
  has(/column 甲: its formula comes back to itself/, "formulas naming each other round");
  has(/断: its formula does not read; each record shows the error/, "a formula cut short");
  assert.ok(!said.some((each) => each.includes("空")), "a formula column with none written yet is said nothing of (a reader's new one)");
  assert.ok(!said.some((each) => each.includes("剩余")), "a formula naming columns by their names reads");
}

// ---------- the header against the JSON's columns, and the cells against their columns ----------
{
  const header = '<th data-column="title">任务</th><th data-column="state">状态</th><th>工时</th><th>负责</th><th data-column="due">到期</th>';
  const columns = [COLUMNS[0], COLUMNS[1], COLUMNS[3], COLUMNS[4], { id: "done", name: "完成", type: "checkbox" }, { id: "owner", name: "负责人", type: "select", options: [{ name: "林夏", color: "blue" }] }];
  const rows = ["<tr><td>写方案</td><td>进行中</td><td>3天</td><td>林夏</td><td>下周一</td></tr>", "<tr><td>评审</td><td>已完成</td><td>2</td></tr>"];
  const warnings = warningsOf(database({ columns, views: [{ id: "all", layout: "table" }] }, rows, header));
  const said = warnings.map((each) => each.said);
  const has = (pattern, why) => assert.ok(said.some((each) => pattern.test(each)), `${why}:\n${said.join("\n")}`);
  has(/header cell 状态: data-column="state" names no column of the JSON: it is read as a new column of words/, "a header cell naming no column by id");
  has(/header cell 负责 names no column of the JSON \(it has no data-column, and no column is named so\)/, "a header cell naming no column by its words");
  has(/header cell 到期: its column "due" is named 截止 in the JSON, which is the name shown/, "a header cell's words that are not its column's name");
  has(/column 状态 \("status"\) has no header cell, so every record's value of it is empty/, "a column of no header cell");
  has(/column 完成 \("done"\) has no header cell/, "each column of no header cell");
  has(/a row has fewer cells than the header \(row 2, line \d+\)/, "a row of fewer cells");
  has(/column 工时: a cell is no number .*record 写方案, line \d+: "3天"/, "a cell that is no number, its record and line");
  has(/column 截止: a cell is no date .*"下周一"/, "a cell that is no date");
  assert.ok(warnings.find((each) => each.said.startsWith("column 工时: a cell is no number")).node.sourceCodeLocation.startLine === warnings.find((each) => each.said.startsWith("column 截止")).node.sourceCodeLocation.startLine, "a cell's note at its row's line");
  // Options the cells name that the column does not list; two names in a select; a box neither checked nor not.
  const more = saidOf(ok([{ id: "all", layout: "table" }], COLUMNS, ["<tr><td>甲</td><td>完成</td><td>前端, 设计</td><td></td><td></td><td></td><td>是的</td></tr>", "<tr><td>乙</td><td>完成</td><td></td><td></td><td></td><td></td><td></td></tr>", "<tr><td>丙</td><td>待开始, 进行中</td><td></td><td></td><td></td><td></td><td></td></tr>"]));
  const hasMore = (pattern, why) => assert.ok(more.some((each) => pattern.test(each)), `${why}:\n${more.join("\n")}`);
  hasMore(/column 状态: a cell is two options in a single select/, "two names in a single select");
  hasMore(/column 标签: a cell names an option it does not list \(设计\): each shows as a new option .*write one of 前端, 后端/, "an option the cells name and the column does not list");
  hasMore(/column 完成: a cell is neither checked nor not/, "a box neither checked nor not");
  // A table with no JSON: its header names its columns, nothing to say of them.
  assert.deepEqual(saidOf('<div class="doc-database"><table><thead><tr><th>任务</th><th>状态</th></tr></thead><tbody><tr><td>写</td><td>进行中</td></tr></tbody></table></div>'), [], "a table alone: columns of words, nothing to say");
}

// ---------- what the div holds besides its parts ----------
{
  const said = saidOf(`<div class="doc-database"><p>说明</p><script type="text/json">{}</script><div class="doc-table-wrap"><table><tr><th>任务</th></tr></table></div></div>`);
  assert.ok(said.some((each) => each.startsWith("the <p> inside the database is none of it")), said.join("\n"));
  assert.ok(said.some((each) => each.startsWith('its <script type="text/json"> is not read: the columns and views are a <script type="application/json">')), said.join("\n"));
  assert.ok(said.some((each) => each.startsWith("its <table> is not straight inside its div")), said.join("\n"));
}

// ---------- its records' bodies ----------
// Its pages are its own: nothing said of bodies of the records its rows name; a body of no record, one twice, what in
// the pages is no body, two rows of one id, an id that is none and a database in a body each said.
{
  const table = (rows) => `<table><thead><tr><th>任务</th></tr></thead><tbody>${rows}</tbody></table>`;
  assert.deepEqual(saidOf(`<div class="doc-database">${table('<tr data-record="a"><td>甲</td></tr>')}<div class="doc-database-pages"><div data-doc-slot="record:a"><p>正文</p></div></div></div>`), [], "a body of a record its rows name: nothing to say");
  const said = saidOf(`<div class="doc-database">${table('<tr data-record="a"><td>甲</td></tr><tr data-record="a"><td>乙</td></tr><tr data-record="b c"><td>丙</td></tr>')}<div class="doc-database-pages"><div data-doc-slot="record:a"><p>一</p></div><div data-doc-slot="record:a"><p>二</p></div><div data-doc-slot="record:z"><p>三</p></div><p>散</p><div data-doc-slot="record:a2"><div class="doc-database">${table("<tr><td>x</td></tr>")}</div></div></div></div>`);
  for (const start of ['two rows say data-record="a"', 'a row\'s data-record="b c" is no record id', "a second body of record a", "the body record:z is no record's", "the <p> in its div.doc-database-pages is no record's body", "a database in the body record:a2"]) assert.ok(said.some((each) => each.startsWith(start)), `${start}: ${said.join("\n")}`);
  // Its record template: none of a record's (nothing said of no row naming it); a second one not read, a database in it said.
  const templated = `<div class="doc-database">${table('<tr data-record="a"><td>甲</td></tr>')}<div class="doc-database-pages"><div data-doc-slot="template"><h2>目标</h2><p>写下来</p></div><div data-doc-slot="record:a"><p>正文</p></div></div></div>`;
  assert.deepEqual(saidOf(templated), [], "its record template: no record's body, nothing to say");
  const twice = saidOf(`<div class="doc-database">${table('<tr data-record="a"><td>甲</td></tr>')}<div class="doc-database-pages"><div data-doc-slot="template"><p>一</p></div><div data-doc-slot="template"><p>二</p><div class="doc-database">${table("<tr><td>x</td></tr>")}</div></div></div></div>`);
  for (const start of ['a second record template (data-doc-slot="template") is not read', "a database in its record template"]) assert.ok(twice.some((each) => each.startsWith(start)), `${start}: ${twice.join("\n")}`);
  assert.ok(!twice.some((each) => each.includes("no record's: no row")), twice.join("\n"));
  // What of the template the page makes no copy of (新建 copies none of it then): checkboxes left as written (a document
  // whose own style or script uses them keeps them), with how to write a to-do list; a block of the document's own. The
  // kit's to-do list, a callout, a list, a paragraph of a class of its own: nothing to say.
  const holding = (blocks) => saidOf(`<div class="doc-database">${table('<tr data-record="a"><td>甲</td></tr>')}<div class="doc-database-pages"><div data-doc-slot="template"><h2>目标</h2>${blocks}</div></div></div>`);
  const boxes = holding('<ul><li><input type="checkbox"> 问过</li></ul><div class="my-card"><p>自己的</p></div>');
  assert.ok(boxes.some((each) => each.startsWith('its record template holds checkboxes (<input type="checkbox">)') && each.includes("ul.doc-todo › li, li[data-checked]")), boxes.join("\n"));
  assert.ok(boxes.some((each) => each.startsWith('its record template holds <div class="my-card">, a block of the document\'s own (a whole block)')), boxes.join("\n"));
  assert.equal(boxes.length, 2, boxes.join("\n"));
  assert.deepEqual(holding('<ul class="doc-todo"><li data-checked>问过</li></ul><div class="doc-callout"><p>提示</p></div><ul><li>一</li></ul><p class="lead">导语</p><pre class="x"><code>a</code></pre>'), [], "the kit's blocks: nothing to say");
  assert.deepEqual(saidOf(`<div class="doc-database">${table('<tr data-record="a"><td>甲</td></tr>')}<div class="doc-database-pages"><div data-doc-slot="record:a"><ul><li><input type="checkbox"> 问过</li></ul></div></div></div>`), [], "checkboxes in a record's body: no template's to say");
  // gallery check fails no template, and a slot of any other name in the pages still.
  const failing = (inner) => componentFailures(page(inner)).filter((each) => each.includes("data-doc-slot"));
  assert.deepEqual(failing(templated), [], "a template's slot is one a database's pages hold");
  assert.ok(failing(templated.replace('data-doc-slot="template"', 'data-doc-slot="templates"')).some((each) => each.includes("or its record template")), "a slot of no such name fails, the template named among what it may be");
}

// ---------- read-only: where each problem stands ----------
{
  const html = page(`<div class="doc-database">
<script type="application/json">{ "columns": [{ "id": "title", "name": "名称", "type": "title" }, { "id": "n", "name": "数", "type": "number" }] }</script>
<table>
<thead><tr><th data-column="title">名称</th><th data-column="n">数</th></tr></thead>
<tbody>
<tr><td><strong>甲</strong></td><td>1</td></tr>
<tr><td colspan="2">乙</td></tr>
<tr><td>丙</td><td style="color: red">3</td></tr>
<tr><td>丁</td><td><a href="https://example.com">4</a></td></tr>
</tbody>
</table>
</div>`);
  const [node] = databasesOf(html);
  const problems = databaseProblems(node);
  const places = problemPlaces(node, problems);
  const line = (words) => html.split("\n").findIndex((each) => each.includes(words)) + 1;
  assert.equal(places.get("markup:strong"), `line ${line("<strong>甲")}, column 名称`, "a cell's markup at its line and column");
  assert.equal(places.get("span:"), `line ${line('colspan="2"')}, column 名称`, "merged cells");
  assert.equal(places.get("attribute:style"), `line ${line("style=")}, column 数`, "an attribute");
  assert.equal(places.get("link:"), `line ${line("example.com")}, column 数`, "a link outside a url column");
  // gallery check's note to act on first (a fix line): read-only, each problem at its line; the warnings are notes, each at its own line.
  const fixes = databaseFixes(parseReport(html));
  assert.ok(fixes.length === 1 && /^line \d+: database read-only: /.test(fixes[0]) && fixes[0].includes(`a cell holds a <strong> (line ${line("<strong>甲")}, column 名称)`) && fixes[0].includes('databases.md, "Read-only"'), fixes.join("\n"));
  assert.ok(!componentNotes(parseReport(html)).some((note) => note.includes("read-only")), "read-only is a fix line, not a note");
  const mistaken = page(ok([{ id: "board", layout: "board", boardBy: "状态" }]));
  const said = componentNotes(parseReport(mistaken));
  assert.ok(said.some((note) => /^line \d+: database: view board: boardBy "状态" is a column's name/.test(note)), said.join("\n"));
  assert.deepEqual(databaseFixes(parseReport(mistaken)), [], "a database that reads is no fix line");
}

// ---------- what gallery check reads of each database: its records, and what each view shows ----------
{
  const views = [
    { id: "all", name: "全部", layout: "table", showCalc: true, calc: { hours: "sum" } },
    { id: "open", name: "未完成", layout: "list", filters: [{ prop: "status", op: "isnot", value: ["已完成"] }], sorts: [{ prop: "due", dir: "asc" }] },
    { id: "board", name: "看板", layout: "board", boardBy: "status", hidden: ["tags", "due", "rate", "done", "left"] },
    { id: "cal", name: "日历", layout: "calendar", dateBy: "due" },
    { id: "chart", name: "工时", layout: "chart", chart: { kind: "bar", x: "status", agg: "sum", y: "hours" } },
    { id: "nothing", name: "空图", layout: "chart" },
  ];
  const rows = [...ROWS, "<tr><td>上线</td><td>待开始</td><td></td><td></td><td>5</td><td>0</td><td></td></tr>"];
  const [reading] = databaseReadings(parseReport(page(ok(views, COLUMNS, rows))));
  const has = (part, why) => assert.ok(reading.includes(part), `${why}: ${reading}`);
  assert.match(reading, /^line \d+: 3 records, 8 columns, editable; views: /, "its records, columns and whether the page edits it");
  assert.ok(reading.endsWith("; formulas: 剩余: 写方案 1.5 · 评审 0 · 上线 5, none failing"), `each formula's values worked out, every record's where there are 20 or fewer, and none failing said: ${reading}`);
  has("全部 (table, 3 of 3 records shown; totals 工时 sum 10)", "a table's records and its totals, worked out");
  has("未完成 (list, filters 状态 isnot 已完成, sorted by 截止 asc, 2 of 3 records shown: 写方案, 上线; cards show the title and 状态, 标签, 截止, 工时, 进度, 完成, 剩余)", "a filtered view's filters in words, its records sorted, by their titles: those of no date last");
  has("看板 (board by 状态: 待开始 1 · 进行中 1 · 已完成 1; cards show the title and 状态, 工时)", "a board's columns and their counts, what its cards show");
  // A board's hidden columns (boardHidden): left out of what the board shows, said apart with their counts; every one hidden said.
  {
    const hidden = (extra) => databaseReadings(parseReport(page(ok([{ id: "board", name: "看板", layout: "board", boardBy: "status", hidden: ["tags", "due", "rate", "done", "left"], ...extra }], COLUMNS, rows))))[0];
    assert.ok(hidden({ boardHidden: ["已完成"] }).includes("看板 (board by 状态: 待开始 1 · 进行中 1; hidden: 已完成 1; cards show the title and 状态, 工时)"), `one column hidden, said apart with its count: ${hidden({ boardHidden: ["已完成"] })}`);
    assert.ok(hidden({ boardHidden: ["待开始", "进行中", "已完成"] }).includes("看板 (board by 状态: no column shown; hidden: 待开始 1 · 进行中 1 · 已完成 1; cards show"), `every column hidden said: ${hidden({ boardHidden: ["待开始", "进行中", "已完成"] })}`);
    assert.ok(hidden({}).includes("看板 (board by 状态: 待开始 1 · 进行中 1 · 已完成 1; cards show the title and 状态, 工时)"), "none hidden: as before");
  }
  has("日历 (calendar by 截止: 2 dated, 1 undated; cards show the title and 状态, 标签, 工时, 进度, 完成, 剩余)", "a calendar's records with a date and without, what its items show (its date not)");
  has("工时 (bar chart of the sum of 工时 by 状态: 待开始 5 · 进行中 3 · 已完成 2)", "a chart's numbers by category");
  has("空图 (chart of no categories", "a chart of no categories said");
  const [locked] = databaseReadings(parseReport(page('<div class="doc-database"><table><thead><tr><th>任务</th></tr></thead><tfoot><tr><td>合计</td></tr></tfoot><tbody><tr><td>写</td></tr></tbody></table></div>')));
  assert.match(locked, /1 record, 1 column, read-only \(see its fix line\); views: table \(table, 1 of 1 record shown\)/, locked);

  // A grouped table's groups, each with its count and (showCalc) its totals; a card size; a chart's color; numbers drawn
  // as bars and stars; its own width, and the document's; the records that have a body, those keeping notes besides.
  const more = [
    { ...COLUMNS[0] }, COLUMNS[1], { ...COLUMNS[4], numberFormat: { display: "stars" } }, { ...COLUMNS[5], numberFormat: { format: "percent", display: "bar" } }, { id: "notes", name: "备注", type: "text", notes: true },
  ];
  const head = more.map((column) => `<th data-column="${column.id}">${column.name}</th>`).join("");
  const grouped = [
    { id: "by", name: "按状态", layout: "table", groupBy: "status", calc: { hours: "sum" }, showCalc: true },
    { id: "cards", name: "卡片", layout: "gallery", cardSize: "l", hidden: ["hours", "rate"] },
    { id: "pie", name: "占比", layout: "chart", chart: { kind: "donut", x: "status", agg: "sum", y: "hours", color: "green" } },
    { id: "kanban", name: "看板", layout: "board", boardBy: "status", hidden: ["hours", "rate"] },
  ];
  const bodyRows = ['<tr data-record="plan"><td>写方案</td><td>进行中</td><td>3</td><td>0.5</td><td>先列提纲</td></tr>', '<tr data-record="review"><td>评审</td><td>已完成</td><td>2</td><td>1</td><td></td></tr>', "<tr><td>上线</td><td>进行中</td><td>4</td><td>0</td><td></td></tr>"];
  const pages = '<div class="doc-database-pages"><div data-doc-slot="record:plan"><p>先列提纲</p><ul><li><input type="checkbox"> 提纲</li></ul></div><div data-doc-slot="record:review"><figure class="doc-image"></figure></div></div>';
  const withBodies = (wide = "") => `<div class="doc-database"${wide}>\n<script type="application/json">${JSON.stringify({ columns: more, views: grouped })}</script>\n<table><thead><tr>${head}</tr></thead><tbody>${bodyRows.join("")}</tbody></table>\n${pages}\n</div>`;
  const [told] = databaseReadings(parseReport(page(withBodies())));
  const tells = (part, why) => assert.ok(told.includes(part), `${why}: ${told}`);
  assert.ok(!told.includes("grouped by 状态 (待开始"), `a group of no record is not drawn, nor said: ${told}`);
  tells("grouped by 状态 (进行中 2: 工时 sum 7; 已完成 1: 工时 sum 2)", "each group's count and totals, as its heading row shows them");
  tells("cards show the title and 状态; large cards", "what its cards show, the title always, and their size");
  tells("cards show the title with 备注, a body's words under it, and 状态)", "a board's card: the notes and a body's words under its title, said apart");
  tells("donut chart of the sum of 工时 by 状态 in shades of green: ", "a chart's color");
  tells("numbers drawn: 工时 as stars (0 to 5), 进度 as a bar of its percent", "number columns drawn as stars and bars");
  tells("bodies: 2 records (写方案, 评审), 写方案 keeping 备注 too", "the records that have a body, and those keeping their notes beside it");
  assert.ok(!told.includes("record template"), `no template said where it has none: ${told}`);
  const [templated] = databaseReadings(parseReport(page(withBodies().replace('<div class="doc-database-pages">', '<div class="doc-database-pages"><div data-doc-slot="template"><h2>目标</h2><p>写下来</p></div>'))));
  assert.ok(templated.includes("; a record template (2 blocks)"), `its record template and its blocks: ${templated}`);
  const [emptied] = databaseReadings(parseReport(page(withBodies().replace('<div class="doc-database-pages">', '<div class="doc-database-pages"><div data-doc-slot="template"></div>'))));
  assert.ok(emptied.includes("; a record template (0 blocks: records made on the page get no body of it)"), `an empty template: ${emptied}`);
  assert.match(told, /^line \d+: 3 records, 5 columns, editable; views:/, `no width said where neither it nor the document says one: ${told}`);
  assert.match(databaseReadings(parseReport(page(withBodies(' data-doc-wide="on"'))))[0], /editable, wide \(its own data-doc-wide="on"\); views/, "its own wide");
  assert.match(databaseReadings(parseReport(page(withBodies(' data-doc-wide="off"'))), { wideLook: true })[0], /editable, as wide as the text \(its own data-doc-wide="off", over the document's wide look\); views/, "its own narrow over the document's wide look");
  assert.match(databaseReadings(parseReport(page(withBodies())), { wideLook: true })[0], /editable, wide \(the document's look\); views/, "the document's wide look");
  // A body that opens with its record's notes word for word: its details show them twice.
  const repeated = saidOf(withBodies());
  assert.ok(repeated.length === 1 && repeated[0].startsWith("the body record:plan (写方案) opens with its record's 备注 word for word"), repeated.join("\n"));
  assert.deepEqual(saidOf(withBodies().replace("<td>先列提纲</td>", "<td></td>")), [], "notes moved into the body, the cell emptied: nothing to say");
}


// ---------- JSON that does not read: the line it stops at ----------
{
  const { componentFailures } = await import("../../src/render/component-checks.mjs");
  const broken = (json) => page(`<div class="doc-database">\n<script type="application/json">${json}</script>\n<table><thead><tr><th>任务</th></tr></thead><tbody><tr><td>写</td></tr></tbody></table>\n</div>`);
  const lineIn = (html, words) => html.split("\n").findIndex((line) => line.includes(words)) + 1;
  for (const [json, words, why] of [
    ['{\n  "columns": [\n    { "id": "title", "name": "任务", "type": "title" },\n  ],\n  "views": []\n}', '"type": "title" },', "a comma before a closing bracket"],
    ['{\n  "columns": [\n    { "id": "title", "name": "任务", "type": "title" }\n    { "id": "n", "name": "数", "type": "number" }\n  ]\n}', '"id": "n"', "two values with no comma between them"],
    ['{\n  "columns": [],\n  // views\n  "views": []\n}', "// views", "a comment"],
  ]) {
    const html = broken(json);
    const [failure] = componentFailures(html).filter((each) => each.startsWith("database"));
    assert.ok(failure?.includes(`near line ${lineIn(html, words)}`), `${why}: ${failure}`);
  }
}

// ---------- a formula's numberFormat: read as a number's is, said where it draws bars; a link elsewhere says its words ----------
{
  const withFormat = (numberFormat) => COLUMNS.map((column) => (column.id === "left" ? { ...column, numberFormat } : column));
  const views = [{ id: "all", name: "全部", layout: "table" }];
  assert.deepEqual(saidOf(ok(views, withFormat({ format: "percent", decimals: 0, display: "bar" }))), [], "a formula's numberFormat: nothing to say");
  const stray = saidOf(ok(views, withFormat({ format: "money", display: "dots" })));
  assert.ok(stray.some((each) => /column \d+ 剩余: numberFormat "format": "money" is none of number, thousands, percent, cny, usd/.test(each)) && stray.some((each) => /column \d+ 剩余: numberFormat "display": "dots" is none of number, bar, stars/.test(each)), `its fields checked as a number's: ${stray.join("\n")}`);
  const text = saidOf(ok(views, COLUMNS.map((column) => (column.id === "due" ? { ...column, numberFormat: { format: "percent" } } : column))));
  assert.ok(text.some((each) => /column \d+ 截止: "numberFormat" is read for a number or formula column alone/.test(each)), `one of another kind still said: ${text.join("\n")}`);
  const [drawn] = databaseReadings(parseReport(page(ok(views, [...COLUMNS.slice(0, -1), { ...COLUMNS.at(-1), numberFormat: { format: "percent", decimals: 0, display: "bar" } }]))));
  assert.ok(drawn.includes("numbers drawn: 剩余 as a bar of its percent"), `a formula drawn as a bar: ${drawn}`);
  assert.ok(drawn.includes("剩余: 写方案 150% · 评审 0%"), `its values as the page shows them (its percent): ${drawn}`);
  const [plainly] = databaseReadings(parseReport(page(ok(views))));
  assert.ok(!plainly.includes("numbers drawn") && plainly.includes("剩余: 写方案 1.5 · 评审 0"), `one with no format as it was: ${plainly}`);
  // A link in a column that is no url's: the database reads only (said as before), but its words are the cell's value, not the address.
  const linked = (cell) => page(`<div class="doc-database">
<script type="application/json">{ "columns": [{ "id": "title", "name": "任务", "type": "title" }, { "id": "n", "name": "数", "type": "number" }] }</script>
<table>
<thead><tr><th data-column="title">任务</th><th data-column="n">数</th></tr></thead>
<tbody>
<tr><td>丁</td><td>${cell}</td></tr>
</tbody>
</table>
</div>`);
  const numeric = databasesOf(linked('<a href="https://example.com/n">4</a>')).flatMap((node) => databaseWarnings(node));
  assert.deepEqual(numeric, [], "a link whose words are a number: not said to be no number");
  assert.equal(databaseFixes(parseReport(linked('<a href="https://example.com/n">4</a>'))).length, 1, "and still a fix line: it reads only");
  const worded = databasesOf(linked('<a href="https://example.com/n">很多</a>')).flatMap((node) => databaseWarnings(node)).map(({ said }) => said);
  assert.ok(worded.length === 1 && /a cell is no number .*"很多"/.test(worded[0]) && !worded[0].includes("example.com"), `its words said, not its address: ${worded.join("\n")}`);
}

// ---------- a date filter's range (within) and "me" (__me) ----------
{
  const filtering = (filters) => [{ id: "v", name: "筛", layout: "list", filters }];
  const said = (filters, columns = COLUMNS) => saidOf(ok(filtering(filters), columns));
  assert.deepEqual(said([{ prop: "due", op: "within", value: "this_month" }, { prop: "due", op: "within", value: "past_30_days" }]), [], "a range of days, the 11 there are: nothing to say");
  const each = ["this_week", "this_month", "this_year", "last_week", "last_month", "next_week", "next_month", "past_7_days", "past_30_days", "next_7_days", "next_30_days"];
  assert.deepEqual(said(each.map((value) => ({ prop: "due", op: "within", value }))), [], "every one of the 11");
  const odd = said([{ prop: "due", op: "within", value: "this_quarter" }, { prop: "due", op: "within", value: "2026-11-12" }, { prop: "due", op: "within" }]);
  assert.equal(odd.length, 2, `a value that is no range said (not the one with none yet): ${odd.join("\n")}`);
  assert.ok(odd[0].includes('the value of "within" is one of this_week, this_month, this_year, last_week, last_month, past_7_days, past_30_days, next_week, next_month, next_7_days, next_30_days: not "this_quarter"; it filters nothing'), `the 11 listed: ${odd[0]}`);
  const mixed = said([{ prop: "due", op: "before", value: "this_month" }]);
  assert.equal(mixed.length, 1, mixed.join("\n"));
  assert.match(mixed[0], /the filter on 截止: "this_month" is a range of days that moves with today: it goes with "op": "within", not "before"/, "a range written to another condition");
  // "me": on a select's or a multi's filter alone.
  assert.deepEqual(said([{ prop: "status", op: "is", value: ["__me"] }, { prop: "tags", op: "has", value: ["__me", "前端"] }, { prop: "status", op: "isnot", value: ["__me", "__none"] }]), [], "__me on a select and a multi: nothing to say");
  const other = said([{ prop: "title", op: "eq", value: "__me" }, { prop: "hours", op: "eq", value: 3 }]);
  assert.equal(other.length, 1, other.join("\n"));
  assert.match(other[0], /the filter on 任务: "__me" is read on a select's or a multi's filter alone/, "__me on a text column");
  // What gallery check reads of a view: a range as it stands today, "me" as no one.
  const rows = ["<tr><td>写方案</td><td>进行中</td><td>前端</td><td>2026-12-03</td><td>3</td><td>0.5</td><td></td></tr>", "<tr><td>评审</td><td>已完成</td><td>前端, 后端</td><td>2026-11-20</td><td>2</td><td>1</td><td>✓</td></tr>", "<tr><td>上线</td><td>待开始</td><td></td><td></td><td>5</td><td>0</td><td></td></tr>"];
  const read = (filters, day) => atDay(day, () => databaseReadings(parseReport(page(ok(filtering(filters), COLUMNS, rows))))[0]);
  const month = read([{ prop: "due", op: "within", value: "this_month" }], "2026-12-05");
  assert.ok(month.includes("筛 (list, filters 截止 within this_month (2026-12-01 to 2026-12-31 as of today), 1 of 3 records shown: 写方案;"), `the range worked out as of the day of the check, the records it keeps: ${month}`);
  const last = read([{ prop: "due", op: "within", value: "last_month" }], "2026-12-05");
  assert.ok(last.includes("截止 within last_month (2026-11-01 to 2026-11-30 as of today), 1 of 3 records shown: 评审;"), `another day, another month: ${last}`);
  const week = read([{ prop: "due", op: "within", value: "this_week" }], "2026-12-06");
  assert.ok(week.includes("截止 within this_week (2026-11-30 to 2026-12-06 as of today), 1 of 3 records shown: 写方案;"), `a week from Monday to Sunday (the Sunday is in it): ${week}`);
  const me = read([{ prop: "status", op: "is", value: ["__me"] }], "2026-12-05");
  assert.ok(me.includes("状态 is 我 (each reader's own name, set in their browser; the check counts it as no one), 0 of 3 records shown"), `"me" said, as no one: ${me}`);
  const notMe = read([{ prop: "status", op: "isnot", value: ["__me"] }], "2026-12-05");
  assert.ok(notMe.includes("状态 isnot 我 (each reader's own name, set in their browser; the check counts it as no one), 3 of 3 records shown"), `"is not me" keeps every record: ${notMe}`);
}

// ---------- an option's icon: a value of no icon's kind noted, the board's columns' icons said ----------
{
  const columns = COLUMNS.map((column) => (column.id === "status" ? { ...column, options: [{ name: "待开始", color: "gray", icon: "🚀" }, { name: "进行中", color: "blue", icon: "rocket" }, { name: "已完成", color: "green", done: true, icon: "/icons/airplane_blue.svg" }] } : column));
  const inner = ok([{ id: "board", name: "看板", layout: "board", boardBy: "status" }], columns);
  const said = saidOf(inner);
  assert.equal(said.length, 1, `one note, the icon of no icon's kind: ${said.join(" | ")}`);
  assert.match(said[0], /option 进行中: "icon": "rocket" is no icon, and its board column shows the default mark/, "rocket noted");
  const [reading] = databaseReadings(parseReport(page(inner)));
  assert.ok(reading.includes("看板 (board by 状态: 待开始 0 · 进行中 1 · 已完成 1; icons 待开始 🚀 · 已完成 /icons/airplane_blue.svg;"), `a board's columns' icons said, rocket none: ${reading}`);
  assert.deepEqual(saidOf(ok([{ id: "board", name: "看板", layout: "board", boardBy: "status" }], COLUMNS.map((column) => (column.id === "status" ? { ...column, options: column.options.map((option) => ({ ...option, icon: "assets/icon-0123456789ab.png" })) } : column)))), [], "an image of the folder: nothing to say");
}

console.log("Checked what gallery check notes of a database: none on one as the format writes it (every field of a column and a view), the browser scenarios' sample or databases.md's example; a field, a kind, a layout or an id that is none, a view naming a column by its name or naming none, a filter's condition and value of another kind (a range of days that is none or written to another condition, __me on a column that is no select's or multi's), a range and 我 said in a view's line, totals of another kind or hidden, a board, a calendar and a chart of the wrong column or none, a formula naming a column or a function there is not, formulas naming each other round, one that does not read; header cells of no column and columns of no header cell, rows of fewer cells, cells that are no value of their column, options the cells name and the column does not list; what the div holds besides its parts; and the line and column of each problem that makes one read-only, in gallery check's notes; and JSON that does not read failed with the line it stops at (a comma before a closing bracket, two values with no comma, a comment); and the line of information on each database (its records, each view's filters, records shown and their titles, a table's totals, a board's columns, a calendar's days, a chart's numbers and its color, a grouped table's groups with their totals, what a card shows and its size, numbers drawn as bars or stars, how wide it is drawn, the records that have a body) and a body repeating its record's notes.");
