import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { cellsOf, recordsOf } from "../../src/formats/csv/index.mjs";
import { lineOf } from "../../src/formats/jsonl/index.mjs";
import { OPTION_COLORS } from "../../src/shared/database.mjs";
import { DATE_FORMS, STATUS_COLORS, dateFormFrom, dateInForm, detectColumn, namesCode, wordsWidth } from "../../src/shared/grid/detect.mjs";
import { keysOf, valuesOf } from "../../src/shared/json-tree.mjs";

// A data file's column's kind guessed from its first rows (src/shared/grid/detect.mjs; docs/folders.md "Kinds of a column"):
// each rule in its order, at its edges: nothing filled; a JSONL's objects and arrays; codes that are never numbers (15 digits,
// a leading 0, a leading + of a phone, a JSONL integer past 2^53, integers all of one length of six digits or more, a header
// that names a code); a number, a date and an address at 95%; a status's bounds (2 to 6 names, 20 wide, one line, cells twice
// the names and 6 at least, strings alone); the way dates are written; and the two demo files pinned, a CSV of orders and a
// JSONL service log (tests/fixtures/data-types/).

const csv = (values, name = "") => detectColumn(values, { name, format: "csv" });
const node = (json) => lineOf(`{"v":${json}}`).value[1][0][1];
const jsonl = (jsons, name = "") => detectColumn(jsons.map((each) => (each === undefined ? undefined : node(each))), { name, format: "jsonl" });
const type = (found) => found.type;
const times = (value, count) => Array.from({ length: count }, () => value);

// 1. Nothing filled: words.
assert.deepEqual(csv([]), { type: "text" });
assert.deepEqual(csv(["", "  ", undefined]), { type: "text" }, "white space and a cell a row lacks are empty");
assert.deepEqual(jsonl(["null", undefined, '""']), { type: "text" }, "a JSONL's null and a key it lacks are empty");

// 2. A JSONL's objects and arrays, half or more: a value (fixed).
assert.deepEqual(jsonl(['{"a":1}', "[1]", '"x"', "2"]), { type: "value" }, "half objects and arrays");
assert.notEqual(type(jsonl(['{"a":1}', '"x"', '"y"'])), "value", "a third: not");
assert.notEqual(type(csv(["{…}", "[…]"])), "value", "a CSV's words are never values");

// 3. Codes, never numbers.
const amounts = ["12", "7", "300", "45", "8", "99", "1", "23"];
assert.equal(type(csv(amounts)), "number", "amounts");
assert.notEqual(type(csv([...amounts, "123456789012345"])), "number", "an integer of 15 digits: a code");
assert.equal(type(csv([...amounts, "12345678901234"])), "number", "14 digits among others: still a number");
assert.notEqual(type(csv([...amounts, "007"])), "number", "a leading 0 on more than one digit");
assert.notEqual(type(csv([...amounts, "0123"])), "number");
assert.equal(type(csv([...amounts, "0", "0.5", "0.25"])), "number", "0 alone and 0.5 are numbers");
assert.notEqual(type(csv(["+8613800138000", "+8613900139000", "+8613700137000"])), "number", "a + and a phone's digits");
assert.equal(type(csv([...amounts, "+5", "-3"])), "number", "+5 is an amount (a code with + has 7 digits or more)");
assert.notEqual(type(csv(["13800138000", "13900139000", "13700137000", "15000150000"])), "number", "phones: 11 digits each");
assert.notEqual(type(csv(["100081", "200030", "310000", "510000"])), "number", "postcodes: 6 digits each");
assert.notEqual(type(csv(["138 0013 8000", "139 0013 9000", "137 0013 7000"])), "number", "phones with spaces: the digits counted");
assert.equal(type(csv(["10001", "20002", "30003", "40004", "50005", "60006", "70007"])), "number", "5 digits each: numbers");
assert.equal(type(csv(["123456", "1234567", "100000"])), "number", "of six digits and seven: numbers");
assert.equal(type(csv(["123456.5", "234567.25", "345678.75"])), "number", "same lengths with a point: amounts");
assert.equal(type(csv(["1,234,567", "2,345,678", "3,456,789"])), "number", "thousands' commas: amounts written so");
assert.notEqual(type(jsonl(["9007199254740993", "1", "2"])), "number", "a JSONL integer past 2^53");
assert.equal(type(jsonl(["12345678901234", "1", "2"])), "number", "a JSONL integer of 14 digits: a number");
for (const name of ["电话", "手机号", "邮编", "员工编号", "工号", "身份证号", "id", "ID", "user_id", "userId", "zip code", "order-code", "Tel", "mobile", "TraceID", "zip"]) {
  assert.notEqual(type(csv(amounts, name)), "number", `a header that names a code: ${name}`);
}
for (const name of ["width", "paid", "hotel", "valid", "codes", "telescope", "数量", "金额"]) assert.equal(type(csv(amounts, name)), "number", `no code: ${name}`);
assert.deepEqual([namesCode("user_id"), namesCode("userId"), namesCode("URLCode"), namesCode("hotel"), namesCode("zipcode")], [true, true, true, false, false]);
assert.equal(type(csv(["a", "b", "a", "b", "a", "b"], "编号")), "select", "a code column may still be a status");

// 4. A number at 95%: a JSONL's JSON numbers alone.
assert.equal(type(csv([...times("3", 19), "n/a"])), "number", "19 of 20");
assert.notEqual(type(csv([...times("3", 18), "n/a", "—"])), "number", "18 of 20");
assert.equal(type(csv(["1,234.5", "60%", "¥12", "$3", "7"])), "number", "fileNumber's forms");
assert.notEqual(type(jsonl(['"1"', '"2"', '"3"'])), "number", "a JSONL's strings of digits are no numbers");
assert.equal(type(jsonl(["1", "2.5", "-3", "1e5"])), "number");

// 5. A date at 95%, its way of writing kept.
assert.deepEqual(csv(["2026-08-28", "2026-09-01", "2026-12-14"]), { type: "date", dateForm: "YYYY-MM-DD" });
assert.deepEqual(csv(["2026/8/28", "2026/9/1", "2026/12/14"]), { type: "date", dateForm: "YYYY/M/D" });
assert.deepEqual(csv(["2026.08.28", "2026.09.01"]), { type: "date", dateForm: "YYYY.MM.DD" });
assert.deepEqual(csv(["2026/12/14", "2026/11/12"]), { type: "date", dateForm: "YYYY/M/D" }, "no month or day below 10: a slash's without zeros");
assert.deepEqual(csv(["2026-12-14", "2026-11-12"]), { type: "date", dateForm: "YYYY-MM-DD" }, "a dash's with them");
assert.deepEqual(csv(["2026-1-02", "2026-1-3", "2026-01-05", "2026-1-8"]), { type: "date", dateForm: "YYYY-M-DD" }, "months mostly without, days mostly with");
assert.equal(type(csv([...times("2026-01-01", 19), "明天"])), "date", "19 of 20");
assert.notEqual(type(csv([...times("2026-01-01", 18), "明天", "后天"])), "date");
assert.notEqual(type(csv(["2026-02-30", "2026-02-31", "2026-13-01"])), "date", "days no calendar has");
assert.notEqual(type(csv(["2026-12-06T08:00:00.000Z", "2026-12-06T08:00:07.300Z"])), "date", "a time stamp is words");
assert.notEqual(type(jsonl(["20261214", "20261213"])), "date");
assert.equal(DATE_FORMS.length, 12);
assert.equal(dateFormFrom(["2026.1.5", "2026.2.5", "2026-01-05"]), "YYYY.M.D", "the separator most use");
assert.deepEqual([dateInForm("2026-08-05", "YYYY/M/D"), dateInForm("2026-08-05", "YYYY.MM.DD"), dateInForm("2026-08-05", "nothing")], ["2026/8/5", "2026.08.05", "2026-08-05"]);

// 6. An address at 95%.
assert.equal(type(csv(["https://example.com/a", "http://example.com/b", "https://example.org"])), "url");
assert.notEqual(type(csv(["javascript:alert(1)", "javascript:alert(2)", "https://example.com"])), "url", "a script's address is none");
assert.notEqual(type(csv(["example.com", "www.example.com"])), "url", "no scheme: words");
assert.equal(type(csv([...times("https://example.com", 19), "none"])), "url");

// 7. A status: strings alone, 2 to 6 names, 20 wide, one line, cells twice the names and 6 at least; options in the order they come.
const status = csv(["已付款", "待发货", "已付款", "已完成", "待发货", "已付款"]);
assert.deepEqual(status, { type: "select", options: [{ id: "o1", name: "已付款", color: "gray" }, { id: "o2", name: "待发货", color: "orange" }, { id: "o3", name: "已完成", color: "green" }] }, "in first appearance, nextColor's colors");
assert.equal(type(csv(times("同一个", 8))), "text", "one name: words");
assert.equal(type(csv(["a", "b", "a", "b", "a", "b"])), "select", "2 names, 6 cells");
assert.equal(type(csv(["a", "b", "a", "b", "a"])), "text", "5 cells: fewer than 6");
assert.equal(type(csv(["a", "b", "c", "a", "b", "c"])), "select", "3 names in 6 cells");
assert.equal(type(csv(["a", "b", "c", "d", "a", "b", "c"])), "text", "4 names in 7 cells: fewer than twice");
assert.equal(type(csv([..."abcdef", ..."abcdef"])), "select", "6 names in 12");
assert.equal(type(csv([..."abcdefg", ..."abcdefg"])), "text", "7 names: words");
assert.equal(type(csv(["一二三四五六七八九十", "甲", "一二三四五六七八九十", "甲", "甲", "甲"])), "select", "10 Chinese characters: 20 wide");
assert.equal(type(csv(["一二三四五六七八九十十", "甲", "一二三四五六七八九十十", "甲", "甲", "甲"])), "text", "11: too wide");
assert.equal(type(csv(["abcdefghijklmnopqrst", "x", "abcdefghijklmnopqrst", "x", "x", "x"])), "select", "20 letters");
assert.equal(type(csv(["abcdefghijklmnopqrstu", "x", "abcdefghijklmnopqrstu", "x", "x", "x"])), "text", "21 letters");
assert.deepEqual([wordsWidth("ＡＢ"), wordsWidth("ab"), wordsWidth("中a")], [4, 2, 3], "full-width forms count 2");
assert.equal(type(csv(["一行\n两行", "甲", "一行\n两行", "甲", "甲", "甲"])), "text", "a name of two lines");
assert.equal(type(jsonl(["true", "false", "true", "false", "true", "false"])), "text", "booleans are no status");
assert.equal(type(jsonl(['"on"', "true", '"on"', '"off"', '"off"', '"on"'])), "text", "strings alone");
assert.equal(type(jsonl(['"on"', '"off"', '"on"', '"off"', '"on"', '"off"', "null"])), "select", "a JSONL's strings");
assert.equal(type(csv(["1", "2", "1", "2", "1", "2"])), "number", "numbers before a status: a quantity of 1 or 2 is a number");

// 7b. A status's colors: the words it knows (a log's level, a task's state: STATUS_COLORS) take the color they mean, the rest the
// colors in nextColor's order, skipping those the known words hold; a word that would take a color another already holds takes
// the next free one.
const colorsOf = (found) => Object.fromEntries(found.options.map((option) => [option.name, option.color]));
const rows = (names) => [...names, ...names];
assert.deepEqual(colorsOf(csv(rows(["error", "warn", "info", "debug"]))), { error: "red", warn: "orange", info: "blue", debug: "gray" }, "a log's levels");
assert.deepEqual(colorsOf(csv(rows(["完成", "进行中", "未开始"]))), { 完成: "green", 进行中: "blue", 未开始: "gray" }, "a Chinese state");
assert.deepEqual(colorsOf(csv(rows(["ERROR", " Warning ", "In  Progress", "DONE", "Pending"]))), { ERROR: "red", "Warning": "orange", "In  Progress": "blue", DONE: "green", Pending: "yellow" }, "case, the white space around and between words do not count");
{
  // Six names of which fatal and failed both mean red, n/a and 已取消 both gray.
  const taken = csv(rows(["fatal", "failed", "success", "n/a", "已取消", "高"])).options;
  assert.equal(new Set(taken.map((option) => option.color)).size, taken.length, "no two options of one color");
  assert.deepEqual(taken.map((option) => option.color).slice(0, 1), ["red"], "the first to know a color keeps it");
  assert.equal(taken.find((option) => option.name === "success").color, "green");
  assert.equal(taken.find((option) => option.name === "n/a").color, "gray");
  assert.equal(taken.find((option) => option.name === "高").color, "orange");
  assert.notEqual(taken.find((option) => option.name === "failed").color, "red", "the second of one color takes another");
  assert.notEqual(taken.find((option) => option.name === "已取消").color, "gray");
}
const done = csv(rows(["done", "passed", "ok"])).options;
assert.deepEqual(done.map((option) => option.color).slice(0, 1), ["green"], "done, passed and ok all mean green: the first has it");
assert.equal(new Set(done.map((option) => option.color)).size, 3, "the others another each");
assert.deepEqual(colorsOf(csv(rows(["a", "b", "c"]))), { a: "gray", b: "orange", c: "green" }, "words it does not know: nextColor's order, as before");
assert.deepEqual(colorsOf(csv(rows(["alpha", "beta", "gamma", "delta"]))), { alpha: "gray", beta: "orange", gamma: "green", delta: "purple" }, "four it does not know: as before");
{
  const mixed = colorsOf(csv(rows(["error", "foo", "bar", "debug"])));
  assert.equal(mixed.error, "red");
  assert.equal(mixed.debug, "gray");
  assert.equal(new Set(Object.values(mixed)).size, 4, "the words it does not know skip the colors the known hold");
  assert.ok(!["red", "gray"].includes(mixed.foo) && !["red", "gray"].includes(mixed.bar));
  assert.notEqual(mixed.foo, "default");
}
assert.deepEqual(colorsOf(jsonl([...rows(['"error"', '"info"']), '"error"', '"info"'])), { error: "red", info: "blue" }, "a JSONL's strings the same");
assert.deepEqual(csv(rows(["constructor", "__proto__", "toString"])).options.map((option) => option.color), ["gray", "orange", "green"], "names an object has of itself are no known word");
for (const color of Object.values(STATUS_COLORS)) assert.ok(OPTION_COLORS.includes(color) && color !== "default", `${color} is a palette color`);
assert.ok(!Object.values(STATUS_COLORS).includes("purple") && !Object.values(STATUS_COLORS).includes("pink") && !Object.values(STATUS_COLORS).includes("brown"), "purple, pink and brown have no words");

// The two demo files pinned: a CSV of orders (its header, a quoted cell of two lines) and a JSONL service log.
const sample = (rows) => rows.slice(0, 300);
const ordersText = await fs.readFile(new URL("../fixtures/data-types/orders.csv", import.meta.url), "utf8");
const [head, ...records] = recordsOf(ordersText).map((record) => cellsOf(record.text).cells);
const orders = Object.fromEntries(head.map((name, at) => [name, detectColumn(sample(records).map((cells) => cells[at]), { name, format: "csv" })]));
assert.deepEqual(Object.fromEntries(Object.entries(orders).map(([name, found]) => [name, found.type])), {
  订单号: "text", 日期: "date", 客户: "text", 城市: "text", 商品: "text", 数量: "number", 单价: "number", 金额: "number", 备注: "text",
}, "订单.csv as the plan read it: 17-digit order numbers words, 10 customers and 8 cities words, a remark of two lines words");
assert.equal(orders.日期.dateForm, "YYYY-MM-DD");
const logText = await fs.readFile(new URL("../fixtures/data-types/service-log.jsonl", import.meta.url), "utf8");
const lines = sample(logText.split("\n").filter(Boolean).map((line) => lineOf(line).value));
const keys = [...new Set(lines.flatMap((tree) => keysOf(tree)))];
const log = Object.fromEntries(keys.map((key) => [key, detectColumn(lines.map((tree) => valuesOf(tree, key)[0]), { name: key, format: "jsonl" })]));
assert.deepEqual(Object.fromEntries(Object.entries(log).map(([key, found]) => [key, found.type])), {
  ts: "text", level: "select", msg: "text", order: "value", city: "text", trace_id: "text", ms: "number", request_id: "text", user: "text",
}, "服务日志.jsonl: level a status, ts a time stamp's words, the 19-digit ids words, order a value");
assert.deepEqual(log.level.options, [{ id: "o1", name: "warn", color: "orange" }, { id: "o2", name: "info", color: "blue" }, { id: "o3", name: "error", color: "red" }, { id: "o4", name: "debug", color: "gray" }], "level's four names in the order they come, colored as they read (error red, not green)");

console.log("Checked a data file's column's kind guessed: nothing filled, a JSONL's values, codes never numbers (15 digits, a leading 0, a phone's +, past 2^53, integers of one length, a header naming a code), numbers, dates (their way of writing) and addresses at 95%, a status's bounds (names, width, lines, cells, strings alone) and colors (the words it knows, the rest in order), and the two demo files pinned.");
