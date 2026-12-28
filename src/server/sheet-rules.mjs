import { formatValue, serialOfIso } from "../formats/xlsx/display.mjs";
import { createContext } from "../formats/xlsx/formula/context.mjs";
import { isExcels } from "../formats/xlsx/formula/names.mjs";
import { isError } from "../formats/xlsx/formula/values.mjs";
import { KIND, textOf } from "../formats/xlsx/index.mjs";
import { readInput, textWords } from "../formats/xlsx/input.mjs";
import { resultAt } from "../formats/xlsx/patch/index.mjs";
import { areaFor, createChoices, judge, ruleAt, rulesOf, sourceOf, writtenEntries } from "../formats/xlsx/rules.mjs";
import { said, saying } from "../shared/i18n/index.mjs";
import { inTurns } from "./in-turns.mjs";
import { refused } from "./sheet-said.mjs";

// The rules a workbook sets for its cells (data validation), for ./sheet-writes.mjs (docs/folders.md "Editing a workbook", "The rules of
// cells"): every value an edit writes, typed, pasted, filled or an Agent's, held to its cell's rule here and nowhere else; what a chosen
// cell says of its rule before anything is typed; and the entries of a cell's list. The rules themselves and how one is judged:
// src/formats/xlsx/rules.mjs. This brings what they point at: the cells of a list, of this sheet or another (a hidden one too), and the
// cells a limit stands in, as they are once the edit is made (the edit's own cells and the results that follow it over the ones read).
//   check(entry, { edits, list, codes, change, indexOf, holding, warned })   { refusal } (one cell wrong and nothing is written: "rule",
//        `ask` where every rule that holds something back only warns: the page asks, and `warned` lets them through), or { unchecked: { count,
//        cells } } (written with a rule nobody judged), or AGAIN
//   about(entry, edits, index, row, col)   { choices (a list is offered: its name, the same for the cells that share it; null: none),
//        strict (nothing else is taken), hint ({ title, text }) }, or null
//   choices(entry, op, holding)   { kind: "choices", sheet, r, c, order }: { ok, version, sheet, place, items (each its words, or [as it
//        shows, the words to type]), total, strict }

/** The entries of a list an answer carries (Excel's own drop-down has 32,767), and the ones a sentence names. */
const CHOICES_MOST = 50_000;
const NAMED_MOST = 8;
/** The cells a refusal names. */
const SAID_MOST = 100;
/** The rows of a list looked at one by one; a longer one is read down its column. */
const LOOKED_MOST = 4_096;
const COLS = 16_384;
const keyOf = (row, col) => row * COLS + col;

export function createSheetRules({ desk, whole, sheetFor, firstOf, formatsOf, AGAIN }) {
  // ---------- what stands in a cell, as a rule reads it ----------
  // undefined: not known (a formula with no result, a text the read did not keep).
  function valueIn(entry, sheet, light) {
    if (!light) return null;
    if (light.formula && (entry.book.fullCalc === true || sheet.fullCalc === true)) return undefined;
    switch (light.kind) {
      case KIND.NUMBER: return light.num;
      case KIND.BOOL: return light.num === 1;
      case KIND.TEXT: return light.text;
      case KIND.ERROR: return { error: light.text };
      case KIND.SHARED: return light.num < entry.book.strings.count ? textOf(entry.book.strings, light.num) : undefined;
      case KIND.ISO: return serialOfIso(light.text) ?? light.text;
      default: return light.formula ? undefined : null;
    }
  }
  // What an edit gives a cell, the same way; a formula's by its result.
  const valueGiven = (cell) => {
    const value = cell.kind === "formula" || cell.kind === "result" ? cell.result : cell;
    if (!value) return undefined;
    if (value.kind === "empty") return null;
    return value.kind === "error" ? { error: value.value } : value.value;
  };

  // The workbook's names, for the rules' formulas (once a reading of the file).
  const contextOf = (entry, edits) => (edits.names ??= createContext({ sheets: entry.book.sheets.map(({ name }) => name), names: entry.book.names ?? [], tables: edits.tables ?? [], builtin: isExcels }));
  // What a rule is made of: a list's { list: source }, a limit's { limits: [source, …] }; each once a rule.
  function madeOf(entry, edits, index, rule) {
    const context = contextOf(entry, edits);
    edits.sources ??= new Map();
    if (!edits.sources.has(rule)) {
      const source = (which) => sourceOf(rule, which, index, context);
      edits.sources.set(rule, rule.type === "list" ? { list: listed(source("f1")) } : rule.type === "custom" || rule.type === "none" ? {} : { limits: rule.op === "between" || rule.op === "notBetween" ? [source("f1"), source("f2")] : [source("f1")] });
    }
    return edits.sources.get(rule);
  }
  // A list is one row or one column of cells, or words; of several columns, what Excel makes of it is not certain.
  const listed = (source) => {
    if (source.kind === "value") return typeof source.value === "string" ? source : { kind: "unclear", why: "list" };
    if (source.kind === "area" && source.r1 !== source.r2 && source.c1 !== source.c2) return { kind: "unclear", why: "columns" };
    return source;
  };

  // ---------- the cells rules point at ----------
  // The cells of the areas asked for, read: { refusal? } … `areas` [{ s, r1, c1, r2, c2 }]; `change` the edit's (its cells stand over the
  // ones read). → a function of an area and fn(value, row, col) (a generator: a list may be a million rows), or AGAIN.
  async function cellsOf(entry, areas, { change = null, indexOf = null, holding }) {
    const sheets = new Map();
    const { edits, serial } = entry;
    for (const { s } of areas) {
      if (sheets.has(s)) continue;
      const sheet = entry.book.sheets[s]?.kind === "worksheet" ? await whole(entry, s, holding) : null;
      if (sheet === AGAIN || entry.edits !== edits || entry.serial !== serial) return AGAIN;
      sheets.set(s, sheet);
    }
    const over = await inTurns(written(change, indexOf, areas));
    if (entry.edits !== edits || entry.serial !== serial) return AGAIN;
    return function* read({ s, r1, c1, r2, c2 }, visit) {
      const sheet = sheets.get(s);
      if (!sheet) return visit(undefined, r1, c1); // (the sheet is not read whole: nothing of it is known)
      const own = over.get(s);
      const { store } = sheet;
      const at = (row, col, light) => {
        const key = keyOf(row, col);
        visit(own?.has(key) ? own.get(key) : valueIn(entry, sheet, light), row, col);
      };
      const last = Math.min(r2, store.extent.rows - 1);
      if (c1 === c2 && last - r1 >= LOOKED_MOST) {
        let next = r1;
        const blanks = (to) => {
          for (; next < to; next += 1) at(next, c1, null);
        };
        const found = [];
        store.column(c1, (row, light) => row >= r1 && row <= last && found.push([row, light]));
        yield;
        for (const [i, [row, light]] of found.entries()) {
          blanks(row);
          at(row, c1, light);
          next = row + 1;
          if (i % 256 === 255) yield;
        }
        blanks(last + 1);
      } else {
        for (let row = r1; row <= last; row += 1) {
          for (let col = c1; col <= c2; col += 1) at(row, col, store.look(row, col));
          if (row % 128 === 127) yield;
        }
      }
      // below the sheet's last row: what the edit puts there, and the rest is empty
      const below = Math.max(last + 1, r1);
      let there = 0;
      for (const [key, value] of own ?? []) {
        const [row, col] = [Math.floor(key / COLS), key % COLS];
        if (row < below || row > r2 || col < c1 || col > c2) continue;
        there += 1;
        visit(value, row, col);
      }
      if (there < (r2 - below + 1) * (c2 - c1 + 1)) visit(null, r2, c1);
    };
  }
  // The cells of `change` that lie where `areas` are: sheet → (cell → what it holds then). A generator.
  function* written(change, indexOf, areas) {
    const out = new Map();
    if (!change || !areas.length) return out;
    const boxes = new Map();
    for (const { s, r1, c1, r2, c2 } of areas) {
      const box = boxes.get(s) ?? [r1, c1, r2, c2];
      boxes.set(s, [Math.min(box[0], r1), Math.min(box[1], c1), Math.max(box[2], r2), Math.max(box[3], c2)]);
    }
    for (const { part, cells, results } of change.sheets) {
      const s = indexOf.get(part);
      const box = boxes.get(s);
      if (!box) continue;
      const own = new Map();
      out.set(s, own);
      const inside = (row, col) => row >= box[0] && row <= box[2] && col >= box[1] && col <= box[3];
      for (const cell of cells) if (cell.kind !== undefined && inside(cell.row, cell.col)) own.set(keyOf(cell.row, cell.col), valueGiven(cell));
      yield;
      for (let i = 0; i < results.rows.length; i += 1) {
        if (inside(results.rows[i], results.cols[i])) own.set(keyOf(results.rows[i], results.cols[i]), valueGiven({ kind: "result", result: resultAt(results, i) }));
        if (i % 1_024 === 1_023) yield;
      }
    }
    return out;
  }

  // ---------- an edit ----------
  async function check(entry, { edits, list, codes, change, indexOf, holding, warned = false }) {
    const { serial } = entry;
    const gone = () => entry.edits !== edits || entry.serial !== serial;
    // The cells with a rule that says something of a mistake; an emptied one is never one.
    const asked = [];
    const unchecked = [];
    const bySheet = new Map();
    for (const one of list) {
      if (one.kind === undefined || one.kind === "empty") continue;
      if (!bySheet.has(one.sheet)) bySheet.set(one.sheet, []);
      bySheet.get(one.sheet).push(one);
    }
    for (const [index, own] of bySheet) {
      const rules = edits.facts.get(index)?.rules;
      if (!rules) continue;
      if (rules.over) {
        unchecked.push(...own.map((one) => ({ one })));
        continue;
      }
      const found = await inTurns(rulesOf(rules, own));
      own.forEach((one, at) => {
        if (found[at]?.checks && found[at].type !== "none") asked.push({ one, rule: found[at], made: madeOf(entry, edits, index, found[at]) });
      });
    }
    if (gone()) return AGAIN;
    if (!asked.length) return unchecked.length ? { unchecked: uncheckedSaid(unchecked) } : {};

    // What their rules point at: each area once, however many cells it is the list of.
    const areas = new Map();
    const areaKey = (source, rule, one) => {
      if (source.kind !== "area") return null;
      const area = areaFor(source, rule, one.row, one.col);
      const key = `${area.s}:${area.r1}:${area.c1}:${area.r2}:${area.c2}`;
      if (!areas.has(key)) areas.set(key, area);
      return key;
    };
    for (const each of asked) {
      each.list = each.made.list ? areaKey(each.made.list, each.rule, each.one) : null;
      each.limits = (each.made.limits ?? []).map((source) => (source.kind === "area" && source.r1 === source.r2 && source.c1 === source.c2 ? areaKey(source, each.rule, each.one) : null));
    }
    const read = await cellsOf(entry, [...areas.values()], { change, indexOf, holding });
    if (read === AGAIN) return AGAIN;
    const results = new Map((change?.sheets ?? []).flatMap(({ part, cells }) => cells.filter(({ kind }) => kind === "formula").map((cell) => [`${indexOf.get(part)}:${keyOf(cell.row, cell.col)}`, cell])));

    const lists = new Map(); // a list's area (and whether an empty cell in it opens it) → its choices
    const cells = new Map(); // a limit's cell → { value }
    const held = [];
    await inTurns((function* judged() {
      for (const each of asked) {
        const { one, rule, made } = each;
        let choices = null;
        if (made.list?.kind === "value") {
          if (!lists.has(rule)) {
            const own = createChoices({ written: true });
            for (const entryText of writtenEntries(made.list.value)) own.add(entryText);
            lists.set(rule, own);
          }
          choices = lists.get(rule);
        } else if (each.list) {
          const open = made.list.named && rule.blank;
          const key = `${each.list}:${open}`;
          if (!lists.has(key)) {
            const own = createChoices({ open });
            yield* read(areas.get(each.list), (value) => own.add(value));
            lists.set(key, own);
          }
          choices = lists.get(key);
        }
        const limits = [];
        for (const [at, source] of (made.limits ?? []).entries()) {
          const key = each.limits[at];
          if (source.kind === "value") limits.push({ value: source.value });
          else if (!key) limits.push(null);
          else {
            if (!cells.has(key)) {
              let found = null;
              yield* read(areas.get(key), (value) => (found ??= value === undefined ? { unknown: true } : { value }));
              cells.set(key, found?.unknown ? null : found ?? { value: null });
            }
            limits.push(cells.get(key));
          }
        }
        const value = one.kind === "formula" ? valueGiven(results.get(`${one.sheet}:${keyOf(one.row, one.col)}`) ?? { kind: "result", result: null }) : valueGiven(one);
        const code = codes.get(one);
        const shown = made.list?.kind === "value" && typeof value === "number" && code ? formatValue(code, value, { date1904: entry.book.date1904 }) : null;
        const stands = value === undefined || value === null ? null : judge(rule, value, { list: choices, limits, shown });
        if (stands === null) unchecked.push({ one, waits: value === undefined && one.kind === "formula" && rule.type !== "custom" });
        else if (!stands && !(warned && rule.style !== "stop")) held.push({ one, rule, limits, ...(one.kind === "formula" ? { came: { value, code } } : {}), list: each.list ? { area: areas.get(each.list) } : made.list ? { words: writtenEntries(made.list.value) } : null });
        yield;
      }
    })());
    if (gone()) return AGAIN;
    if (!held.length) return unchecked.length ? { unchecked: uncheckedSaid(unchecked) } : {};

    // One rule that stops, and those are what is said; else the ones that only warn, as a question.
    const stopped = held.filter(({ rule }) => rule.style === "stop");
    const wrong = (stopped.length ? stopped : held).sort((a, b) => a.one.sheet - b.one.sheet || a.one.row - b.one.row || a.one.col - b.one.col);
    const display = await desk.displayOf(entry);
    const names = new Map();
    const sentences = []; // of each cell: said()'s
    const about = [];
    for (const { one, rule, limits, list: its, came } of wrong.slice(0, SAID_MOST)) {
      const key = its?.area ? Object.values(its.area).join(":") : null;
      if (key && !names.has(key)) names.set(key, await inTurns(namesOf(entry, display, its.area, read)));
      const { first, count } = key ? names.get(key) : { first: its?.words.slice(0, NAMED_MOST) ?? [], count: its?.words.length ?? 0 };
      sentences.push(allowed(entry, rule, limits, { first, count }));
      about.push({ sheet: one.sheet, r: one.row, c: one.col, reason: "rule", ...saying(sentences[sentences.length - 1]), ...(came ? { result: wordsOf(entry, came) } : {}), ...(rule.alert ? { own: rule.alert } : {}), ...(rule.style === "stop" ? {} : { style: rule.style }) });
    }
    if (gone()) return AGAIN;
    const all = stopped.length ? said("有 {0} 格不合这个表里的规则，所以都没有写", wrong.length) : said("有 {0} 格和这个表里的规则不一样", wrong.length);
    return { refusal: refused("rule", {}, { ...saying(wrong.length === 1 ? sentences[0] : all), cells: about, count: wrong.length, ...(stopped.length ? {} : { ask: true }) }) };
  }
  const uncheckedSaid = (list) => ({ count: list.length, cells: list.slice(0, 20).map(({ one: { sheet, row, col }, waits }) => ({ sheet, r: row, c: col, ...(waits ? { waits } : {}) })) });
  // What a formula came to, as its cell would show it.
  const wordsOf = (entry, { value, code }) => (isError(value) ? value.error : typeof value === "boolean" ? String(value).toUpperCase() : typeof value === "number" ? formatValue(code ?? "General", value, { date1904: entry.book.date1904 }) : String(value).slice(0, 100));

  // The first entries of a list of cells as they show, and how many different ones there are.
  function* namesOf(entry, display, area, read) {
    const store = entry.sheets.get(area.s)?.store;
    const seen = new Set();
    const first = [];
    yield* read(area, (value, row, col) => {
      if (value === undefined || value === null || value === "" || isError(value)) return;
      const key = `${typeof value}${value}`;
      if (seen.has(key)) return;
      seen.add(key);
      if (first.length < NAMED_MOST) {
        const cell = typeof value === "number" ? store?.cell(row, col) : null;
        first.push(cell ? display.show(cell).text : typeof value === "boolean" ? (value ? "TRUE" : "FALSE") : String(value));
      }
    });
    return { first, count: seen.size };
  }

  // ---------- what a rule lets stand, in a sentence ----------
  function allowed(entry, rule, limits, { first, count }) {
    if (rule.type === "list") {
      const cut = first.map((each) => (each.length > 40 ? `${each.slice(0, 39)}…` : each)).join(desk.lang() === "en" ? ", " : "、");
      if (!count) return said("这一格只能从清单里选，但清单是空的");
      return count > first.length ? said("只能填清单里有的：{0} 等 {1} 个", cut, count) : said("只能填清单里有的：{0}", cut);
    }
    const [a, b] = limits.map((limit) => limitSaid(entry, rule.type, limit?.value));
    return SAID[rule.type][rule.op](a, b);
  }
  function limitSaid(entry, type, value) {
    if (value === null || value === undefined) return "0";
    if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
    if (typeof value === "string") return value;
    const as = (code) => formatValue(code, value, { date1904: entry.book.date1904 });
    if (type === "date" && value >= 0) return Number.isInteger(value) ? as("yyyy-mm-dd") : as("yyyy-mm-dd hh:mm");
    if (type === "time" && value >= 0 && value < 1) return Math.round(value * 86_400) % 60 ? as("h:mm:ss") : as("h:mm");
    return String(Number(value.toPrecision(15)));
  }

  // ---------- a chosen cell, before anything is typed ----------
  function about(entry, edits, index, row, col) {
    const rules = edits.facts.get(index)?.rules;
    const rule = rules && !rules.over ? ruleAt(rules, row, col) : null;
    if (!rule) return null;
    const { list } = rule.type === "list" && rule.drops ? madeOf(entry, edits, index, rule) : {};
    const choices = !list || list.kind === "unclear" ? null : list.kind === "value" ? `rule-${rules.list.indexOf(rule)}` : Object.values(areaFor(list, rule, row, col)).join("-");
    return choices || rule.hint ? { choices, strict: rule.checks && rule.style === "stop", ...(rule.hint ? { hint: rule.hint } : {}) } : null;
  }

  async function choices(entry, op, holding) {
    if (!Number.isInteger(op.r) || !Number.isInteger(op.c) || op.r < 0 || op.c < 0) return refused("body");
    const { index, sheet, refusal } = await sheetFor(entry, op.sheet, holding);
    if (refusal) return refusal;
    const { edits, serial } = entry;
    const { row, col } = await firstOf(sheet, op.r, op.c);
    const looked = await formatsOf(entry, index, sheet, [{ row, col }]);
    if (looked.refusal) return looked.refusal;
    const display = await desk.displayOf(entry);
    const rules = edits.facts.get(index)?.rules;
    const rule = rules && !rules.over ? ruleAt(rules, row, col) : null;
    const { list = { kind: "unclear" } } = rule?.type === "list" && rule.drops ? madeOf(entry, edits, index, rule) : {};
    const code = display.codeOf(looked.formats[0]);
    const typed = { code, date1904: entry.book.date1904, order: ["ymd", "mdy", "dmy"].includes(op.order) ? op.order : "ymd", lang: desk.lang() };
    const items = [];
    let total = 0;
    let strict = Boolean(rule?.checks && rule.style === "stop");
    const put = (shown, words) => {
      total += 1;
      if (items.length < CHOICES_MOST) items.push(words === shown ? shown : [shown, words]);
    };
    if (list.kind === "value") {
      for (const words of new Set(writtenEntries(list.value))) put(words, entryWords(words, typed));
    } else if (list.kind === "area") {
      const area = areaFor(list, rule, row, col);
      const read = await cellsOf(entry, [area], { holding });
      if (read === AGAIN) return AGAIN;
      const from = entry.sheets.get(area.s)?.store;
      const seen = new Set();
      await inTurns(read(area, (value, r, c) => {
        if (value === undefined || (value === null && list.named && rule.blank)) strict = false; // (the list then says no to nothing, or not for sure)
        if (value === undefined || value === null || value === "" || isError(value)) return;
        const key = `${typeof value}${value}`;
        if (seen.has(key)) return; // (before it is looked up and formatted: a column of 50,000 may hold a hundred)
        const cell = from?.cell(r, c);
        const shown = cell ? display.show(cell).text : String(value);
        if (shown === "") return; // (not seen yet: another cell may show the same value)
        seen.add(key);
        put(shown, cellWords(value, cell ? display.raw(cell) : null, typed));
      }));
    }
    if (entry.edits !== edits || entry.serial !== serial) return AGAIN;
    return { ok: true, version: desk.versionOf(entry), sheet: index, place: { r: row, c: col }, items, total, strict };
  }

  return { check, about, choices };
}

// The words that typed give a cell an entry of a written list: the entry itself where the cell then says it (3, 10%, 2026/1/1), else the
// entry as a text (001, 1-2: a number and a date to a hand).
function entryWords(entry, typed) {
  const read = readInput(entry, typed);
  if (read.kind === "text" && read.value === entry) return entry;
  if (read.kind === "bool" && entry === (read.value ? "TRUE" : "FALSE")) return entry;
  if (read.kind === "number") {
    const general = String(Number(read.value.toPrecision(15)));
    if (general === entry || formatValue(read.format ?? typed.code, read.value, { date1904: typed.date1904 }) === entry) return entry;
  }
  return `'${entry}`;
}
// The same of an entry that is a cell's value: a text stays one, a number is the number the cell has.
function cellWords(value, raw, typed) {
  if (typeof value === "string") return textWords(value, typed);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  const gives = (words) => {
    const read = readInput(words, typed);
    return read.kind === "number" && Math.abs(read.value - value) <= Math.abs(value) * 1e-14;
  };
  const plain = String(Number(value.toPrecision(15)));
  const percent = `${Number((value * 100).toPrecision(15))}%`;
  return [raw, plain, percent].find((words) => typeof words === "string" && gives(words)) ?? plain;
}

const SAID = {
  whole: {
    between: (a, b) => said("只能填 {0} 到 {1} 的整数", a, b), notBetween: (a, b) => said("只能填 {0} 到 {1} 以外的整数", a, b),
    equal: (a) => said("只能填 {0}", a), notEqual: (a) => said("只能填 {0} 以外的整数", a), greaterThan: (a) => said("只能填大于 {0} 的整数", a), lessThan: (a) => said("只能填小于 {0} 的整数", a),
    greaterThanOrEqual: (a) => said("只能填不小于 {0} 的整数", a), lessThanOrEqual: (a) => said("只能填不大于 {0} 的整数", a),
  },
  decimal: {
    between: (a, b) => said("只能填 {0} 到 {1} 的数", a, b), notBetween: (a, b) => said("只能填 {0} 到 {1} 以外的数", a, b),
    equal: (a) => said("只能填 {0}", a), notEqual: (a) => said("只能填 {0} 以外的数", a), greaterThan: (a) => said("只能填大于 {0} 的数", a), lessThan: (a) => said("只能填小于 {0} 的数", a),
    greaterThanOrEqual: (a) => said("只能填不小于 {0} 的数", a), lessThanOrEqual: (a) => said("只能填不大于 {0} 的数", a),
  },
  date: {
    between: (a, b) => said("只能填 {0} 到 {1} 的日期", a, b), notBetween: (a, b) => said("只能填 {0} 到 {1} 以外的日期", a, b),
    equal: (a) => said("只能填 {0}", a), notEqual: (a) => said("只能填 {0} 以外的日期", a), greaterThan: (a) => said("只能填 {0} 以后的日期", a), lessThan: (a) => said("只能填 {0} 以前的日期", a),
    greaterThanOrEqual: (a) => said("只能填不早于 {0} 的日期", a), lessThanOrEqual: (a) => said("只能填不晚于 {0} 的日期", a),
  },
  time: {
    between: (a, b) => said("只能填 {0} 到 {1} 的时间", a, b), notBetween: (a, b) => said("只能填 {0} 到 {1} 以外的时间", a, b),
    equal: (a) => said("只能填 {0}", a), notEqual: (a) => said("只能填 {0} 以外的时间", a), greaterThan: (a) => said("只能填 {0} 以后的时间", a), lessThan: (a) => said("只能填 {0} 以前的时间", a),
    greaterThanOrEqual: (a) => said("只能填不早于 {0} 的时间", a), lessThanOrEqual: (a) => said("只能填不晚于 {0} 的时间", a),
  },
  textLength: {
    between: (a, b) => said("字数要在 {0} 到 {1} 之间", a, b), notBetween: (a, b) => said("字数不能在 {0} 到 {1} 之间", a, b),
    equal: (a) => said("字数要正好是 {0}", a), notEqual: (a) => said("字数不能是 {0}", a), greaterThan: (a) => said("字数要多于 {0}", a), lessThan: (a) => said("字数要少于 {0}", a),
    greaterThanOrEqual: (a) => said("字数至少 {0}", a), lessThanOrEqual: (a) => said("字数最多 {0}", a),
  },
};
