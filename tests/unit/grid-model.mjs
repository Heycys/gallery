import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { servedModule } from "../../src/server/app-routes.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { tip, useHost } from "../../src/shared/grid/host.mjs";
import { GRID_STYLE_PARTS, gridStyle } from "../../src/shared/grid/style.mjs";
import { valueOf } from "../../src/shared/grid/types.mjs";
import { EN, say } from "../../src/shared/grid/words.mjs";

// A table's core (src/shared/grid/: docs/render.md "A table's core"), what a database's drawing and a data file's page
// share: a data file's cell read as its column's kind says, its words the truth (valueOf: a number with its thousands,
// a percent, a currency's mark, a date written three ways, an option by its name, an integer past 2^53 kept whole); the
// core's words in the language its host speaks and its tips as the host shows them; its look under any scope; and every
// module of it one the editor's route serves as it is (a data file's page imports them so, never bundled).

// ---------- valueOf: a cell's words read by its column's kind ----------
{
  const number = { id: "n", name: "金额", type: "number" };
  const date = { id: "d", name: "日期", type: "date" };
  const status = { id: "s", name: "状态", type: "select", options: [{ id: "o1", name: "进行中" }, { id: "o2", name: "Done" }] };
  const cases = [
    ["1,234", number, 1234],
    ["1，234", number, 1234],
    ["12,345.5", number, 12345.5],
    ["60%", number, 0.6],
    ["12.5%", number, 0.125],
    ["¥1,200.50", number, 1200.5],
    ["$12", number, 12],
    ["+5", number, 5],
    ["  3.5 ", number, 3.5],
    ["-7", number, -7],
    ["很多", number, "很多"],
    ["12345678901234567890", number, 12345678901234567890n],
    ["12,345,678,901,234,567,890", number, 12345678901234567890n],
    ["-9007199254740993", number, -9007199254740993n],
    ["9007199254740991", number, 9007199254740991],
    ["2026-03-04", date, "2026-03-04"],
    ["2026/3/4", date, "2026-03-04"],
    ["2026年3月4日", date, "2026-03-04"],
    ["2026-02-30", date, "2026-02-30"],
    ["明天", date, "明天"],
    ["进行中", status, "o1"],
    [" 进行中 ", status, "o1"],
    ["done", status, "o2"],
    ["已完成", status, "已完成"],
    ["  见设计稿 ", { id: "t", name: "说明", type: "text" }, "见设计稿"],
    ["", number, null],
    ["   ", date, null],
    [null, status, null],
  ];
  for (const [words, column, value] of cases) assert.deepEqual(valueOf(words, column), value, `${JSON.stringify(words)} in a ${column.type} column`);
  assert.equal(typeof valueOf("12345678901234567890", number), "bigint", "an integer of 20 digits a BigInt, every digit kept");
}

// ---------- the host: its language and its tips ----------
// (Told as a database's drawing tells it where a module of the kit is loaded first: each told again as it was after.)
{
  const before = useHost({ language: () => "zh" });
  try {
    assert.equal(say("删除属性"), "删除属性", "Chinese where the host speaks it");
    assert.equal(say("已删除属性「{0}」", "估时"), "已删除属性「估时」", "its {0} filled");
    useHost({ language: () => "en" });
    assert.equal(say("删除属性"), EN["删除属性"], "English where the host speaks it");
    assert.equal(say("{0} 星", 1), "1 star", "a count's English");
    assert.equal(say("一句没有英文的话"), "一句没有英文的话", "a word with no English as it is");
    useHost({ language: () => "fr" });
    assert.equal(say("删除属性"), "删除属性", "any other language: Chinese");
    // A tip as the host shows them (a title: what the core does until a host says).
    const node = { attributes: new Map(), setAttribute(name, value) { this.attributes.set(name, value); }, removeAttribute(name) { this.attributes.delete(name); } };
    useHost({ tip: (each, words) => (words === null ? each.removeAttribute("title") : each.setAttribute("title", words)) });
    assert.equal(tip(node, "说明"), node, "the node given back");
    assert.equal(node.attributes.get("title"), "说明");
    tip(node, null);
    assert.equal(node.attributes.has("title"), false, "none: taken off");
    const shown = [];
    useHost({ tip: (each, words) => shown.push(words) });
    tip(node, "");
    tip(node, false);
    tip(node, undefined);
    tip(node, 3);
    assert.deepEqual(shown, ["", null, null, "3"], "empty words a tip, false and undefined none, a number its words");
  } finally {
    useHost(before);
  }
}

// ---------- its look: every part under the scope it is given ----------
{
  assert.deepEqual(GRID_STYLE_PARTS.slice(0, 3), ["base", "controls", "menus"]);
  const css = gridStyle(".dv-grid");
  assert.ok(!css.includes(".doc-database-app"), "no database's scope in the core's look");
  assert.equal(GRID_STYLE_PARTS.map((name) => gridStyle(".dv-grid", name)).join("\n"), css, "the whole, its parts in their order");
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes [\w-]+ \{[^{}]*\{[^{}]*\}[^{}]*\}/g, "");
  const selectors = [...rules.matchAll(/(?:^|[{}])\s*([^{}@]+)\{/g)].map((found) => found[1].trim()).filter((selector) => !/^(from|to|\d+%)/.test(selector));
  const loose = selectors.flatMap((selector) => selector.split(/,(?![^(]*\))/)).map((part) => part.trim()).filter((part) => part && !part.startsWith(".dv-grid"));
  assert.deepEqual(loose, [], "every rule under the scope");
  assert.ok(selectors.length > 150, `its rules read: ${selectors.length}`);
  assert.throws(() => gridStyle(".dv-grid", "nothing"), /no part "nothing"/);
}

// ---------- every module served as it is ----------
// A data file's page imports the core by the editor's route (/__gallery/edit/src/shared/grid/…): each module there and each
// it imports, to the last, is one the route serves, by a relative path.
{
  const grid = path.join(projectRoot, "src", "shared", "grid");
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    assert.ok(servedModule(file), `${path.relative(projectRoot, file)}: the editor's route serves it`);
    const text = fs.readFileSync(file, "utf8");
    for (const found of text.matchAll(/^\s*import\s[^"';]*?from\s*["']([^"']+)["']|^\s*import\s*["']([^"']+)["']/gm)) {
      const spec = found[1] ?? found[2];
      assert.ok(spec.startsWith("."), `${path.relative(projectRoot, file)} imports ${spec}: only a relative path resolves on the route`);
      visit(path.resolve(path.dirname(file), spec));
    }
  };
  for (const name of fs.readdirSync(grid).filter((each) => each.endsWith(".mjs"))) visit(path.join(grid, name));
  visit(path.join(projectRoot, "src", "editor", "page", "data-view", "paste.mjs"));
  assert.ok(seen.size > 20, `the modules walked: ${seen.size}`);
}

console.log("Checked a table's core: a data file's cell read by its column's kind (thousands, a percent, a currency, three ways of a date, an option by its name, an integer past 2^53 whole, words that are none kept), its words in its host's language and its tips as its host shows them, its look under any scope, and every module of it (and a data file's paste over it) one the editor's route serves by relative paths.");
