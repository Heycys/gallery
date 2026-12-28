import assert from "node:assert/strict";
import { listOf, narrowed, surelyNot } from "../../src/editor/page/sheet-view/choices.mjs";
import { ruled, uncheckedSaid } from "../../src/editor/page/sheet-view/ruled.mjs";

// The page's half of a cell's rules without a browser (docs/folders.md "The choices of a cell"; the scenario: folderSheetChoices):
//   - what typed words narrow a list to and which entry Enter would take (src/editor/page/sheet-view/choices.mjs): the very words, else the
//     first that begins with them, else that has them; a number never another one; nothing lit where the list lets others stand;
//   - which words are surely on no list, so that the page says so at once; whatever is not sure goes to the server;
//   - 10,000 entries looked through for each letter;
//   - what is said of a change a rule held back or nobody judged (ruled.mjs).

const list = (items, more = {}) => listOf({ version: "v", strict: true, total: items.length, items, ...more });
const shownOf = (own, typed) => narrowed(own, typed).rows.map((at) => own.shown[at]);
const litOf = (own, typed) => {
  const { rows, lit } = narrowed(own, typed);
  return lit < 0 ? null : own.shown[rows[lit]];
};
{
  const costs = list(["市内交通", "交通", "住宿", "餐饮", "Travel", "travel abroad", ["001", "'001"]]);
  assert.deepEqual(costs.words.slice(-2), ["travel abroad", "'001"]);
  assert.equal(shownOf(costs, "").length, 7);
  assert.equal(litOf(costs, ""), null, "nothing typed: nothing lit");
  assert.deepEqual([shownOf(costs, "交"), litOf(costs, "交")], [["市内交通", "交通"], "交通"], "the first that begins with it");
  assert.equal(litOf(costs, "通"), "市内交通", "else the first that has it");
  assert.equal(litOf(costs, " TRAVEL "), "Travel", "the very words whatever their case");
  assert.deepEqual([shownOf(costs, "飞机"), litOf(costs, "飞机")], [[], null]);
  const sizes = list(["15", "5", "50%"]);
  assert.deepEqual([litOf(sizes, "5"), litOf(sizes, "1"), litOf(sizes, "50"), litOf(sizes, "50%")], ["5", null, null, "50%"], "a number is never another one");
  const open = list(["是", "否"], { strict: false });
  assert.deepEqual([litOf(open, "是"), litOf(open, "不"), shownOf(list(["是的"], { strict: false }), "是").length, litOf(list(["是的"], { strict: false }), "是")], ["是", null, 1, null], "words of one's own may stand: nothing is taken for them");

  assert.equal(surelyNot(costs, "飞机"), true);
  for (const typed of ["交通", " 交通 ", "TRAVEL", "", "  ", "5", "'飞机", "=A1", "TRUE", "#N/A", "2026年"]) assert.equal(surelyNot(costs, typed), false, `${typed}: the server's to say`);
  assert.equal(surelyNot(open, "也许"), false);
  assert.equal(surelyNot(list(["a"], { total: 2 }), "b"), false, "a list not here whole");
  assert.equal(surelyNot(null, "b"), false);
}
{
  const long = list(Array.from({ length: 10_000 }, (_, at) => `条目 ${at + 1} ${at % 7 ? "华东" : "华北"}`));
  const start = performance.now();
  for (let round = 0; round < 20; round += 1) assert.equal(narrowed(long, "华北").rows.length, Math.ceil(10_000 / 7));
  const each = (performance.now() - start) / 20;
  assert.ok(each < 60, `a letter in ${each.toFixed(1)} ms`);
}
// ---------- what is said ----------
{
  const said = { reason: "rule", message: "只能填 1 到 100 的整数", text: "只能填 {0} 到 {1} 的整数", values: ["1", "100"] };
  const cell = (r, c, more = {}) => ({ sheet: 0, r, c, ...said, ...more });
  const runs = [];
  const given = { place: "销售!B14", mine: "101", send: () => runs.push("send"), edit: () => runs.push("edit") };
  const typed = { kind: "typed", cells: [{ r: 13, c: 1, text: "101" }] };
  let out = ruled(typed, { ...said, cells: [cell(13, 1, { own: { title: "数量", text: "一次最多一百" } })] }, given);
  assert.equal(out.card.said, "销售!B14 没有存进文件：只能填 1 到 100 的整数。工作簿里的提示：「数量：一次最多一百」");
  assert.deepEqual([out.card.mine, out.card.actions.map(({ label }) => label)], ["101", ["接着改", "放弃"]]);
  out = ruled(typed, { ...said, ask: true, cells: [cell(13, 1, { style: "warning" })] }, given);
  assert.equal(out.card.said, "销售!B14 还没有写进文件：只能填 1 到 100 的整数。这条规则只是提醒");
  assert.deepEqual(out.card.actions.map(({ label }) => label), ["照样写进去", "接着改", "放弃"]);
  for (const { run } of out.card.actions) run?.();
  assert.deepEqual(runs, ["send", "edit"]);
  out = ruled(typed, { ...said, cells: [cell(13, 1, { result: "8650", own: { title: "", text: "一次最多一百" } })] }, { ...given, mine: "=B2*100" });
  assert.equal(out.card.said, "销售!B14 没有存进文件：只能填 1 到 100 的整数。这个公式算出来是「8650」。工作簿里的提示：「一次最多一百」", "a formula: what it comes to, for its words do not say");
  const block = { kind: "paste", cells: Array.from({ length: 6 }, (_, at) => ({ r: at, c: 1, text: "x" })) };
  const other = { message: "只能填清单里有的：甲", text: "只能填清单里有的：{0}", values: ["甲"] };
  out = ruled(block, { reason: "rule", cells: [...Array.from({ length: 5 }, (_, at) => cell(at, 1)), cell(5, 1, other), cell(40, 9)] }, { ...given, place: "销售!B1:B6" });
  assert.equal(out.say, "没有粘贴。B1、B2、B3 等 5 格：只能填 1 到 100 的整数；B6：只能填清单里有的：甲", "the first cells and why; not another change's");
  assert.equal(ruled({ ...block, kind: "fill" }, { cells: [cell(0, 1)] }, given).say, "没有写进去。B1：只能填 1 到 100 的整数");
  out = ruled(block, { ask: true, cells: [cell(0, 1)] }, { ...given, place: "销售!B1:B6" });
  assert.deepEqual([out.card.said, out.card.actions.map(({ label }) => label)], ["销售!B1:B6 还没有写进文件，有几格和表里的规则不一样（B1：只能填 1 到 100 的整数）。这些规则只是提醒", ["照样写进去", "放弃"]]);

  const known = new Set();
  const answer = (cells, count = cells.length) => ({ unchecked: { count, cells: cells.map(([r, c, waits]) => ({ sheet: 0, r, c, ...(waits ? { waits } : {}) })) } });
  assert.equal(uncheckedSaid({}, [typed], known), null);
  assert.equal(uncheckedSaid(answer([[1, 3]]), [typed], known), "写进去了，但这里的规则 Gallery 判断不了，没有核对：D2");
  assert.equal(uncheckedSaid(answer([[2, 3]]), [typed], known), null, "once a column as it is typed down");
  assert.equal(uncheckedSaid(answer([[2, 4]]), [typed], known), "写进去了，但这里的规则 Gallery 判断不了，没有核对：E3");
  assert.equal(uncheckedSaid(answer([[2, 3], [3, 3], [4, 3], [5, 3]], 30), [block], known), "写进去了，但这里的规则 Gallery 判断不了，没有核对：D3、D4、D5 等 30 格");
  assert.equal(uncheckedSaid(answer([[1, 3, true]]), [typed], known), "写进去了，但公式的结果还没算出来，没有核对它合不合这里的规则：D2", "another reason: said though the column's rule was");
  assert.equal(uncheckedSaid(answer([[2, 3, true]]), [typed], known), null);
  assert.match(uncheckedSaid(answer([[2, 3, true], [2, 5]]), [block], known), /Gallery 判断不了/, "both");
}
console.log("Checked a cell's choices on the page: what typed words narrow a list to and what Enter takes, what is surely on no list, 10,000 entries, and what is said of a rule.");
