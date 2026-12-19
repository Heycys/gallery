// A table's records by their columns' kinds (a table's core: docs/render.md "A table's core"): the conditions a filter of
// each kind takes and whether a record passes one, the order of records by a column, a search, and a column's totals (its
// foot). A database's view (render/kit/database/data/query.js: "我", its groups, its filter bar's words) goes by these.
import { fileNumber, isDate } from '../database.mjs';
import { todayStr } from './formula.mjs';
import { addDays, displayText, formatNumber, formulaNumber, friendlyDate, getValue, isEmpty, optionOf, valueOf } from './types.mjs';
import { say } from './words.mjs';
const emptyOps = () => [{ op: 'empty', label: say('为空'), chip: say('为空') }, { op: 'nempty', label: say('不为空'), chip: say('不为空') }];
const textOps = () => [
  { op: 'contains', label: say('包含'), chip: say('包含'), needs: 'text' },
  { op: 'ncontains', label: say('不包含'), chip: say('不包含'), needs: 'text' },
  { op: 'eq', label: say('是'), chip: '', needs: 'text' },
  ...emptyOps(),
];
/** The conditions a filter of each type of column takes, in the page's words. */
export const opsOf = (type) => {
  switch (type) {
    case 'title':
    case 'text':
    case 'url': return textOps();
    case 'number': return [
      { op: 'eq', label: '=', needs: 'number' }, { op: 'ne', label: '≠', needs: 'number' },
      { op: 'gt', label: '>', needs: 'number' }, { op: 'lt', label: '<', needs: 'number' },
      { op: 'gte', label: '≥', needs: 'number' }, { op: 'lte', label: '≤', needs: 'number' },
      ...emptyOps(),
    ];
    case 'select': return [{ op: 'is', label: say('是'), chip: '', needs: 'option' }, { op: 'isnot', label: say('不是'), chip: say('不是'), needs: 'option' }, ...emptyOps()];
    case 'multi': return [{ op: 'has', label: say('包含'), chip: '', needs: 'option' }, { op: 'nhas', label: say('不包含'), chip: say('不包含'), needs: 'option' }, ...emptyOps()];
    case 'date': return [
      { op: 'on', label: say('是'), chip: '', needs: 'date' }, { op: 'before', label: say('早于'), chip: say('早于'), needs: 'date' },
      { op: 'after', label: say('晚于'), chip: say('晚于'), needs: 'date' }, { op: 'onbefore', label: say('当日或之前'), chip: say('不晚于'), needs: 'date' },
      { op: 'onafter', label: say('当日或之后'), chip: say('不早于'), needs: 'date' }, { op: 'within', label: say('在时间段内'), chip: '', needs: 'range' }, ...emptyOps(),
    ];
    case 'checkbox': return [{ op: 'is', label: say('是'), chip: '', needs: 'bool' }];
    case 'formula': return [
      { op: 'contains', label: say('包含'), chip: say('包含'), needs: 'text' }, { op: 'gt', label: '>', needs: 'number' }, { op: 'lt', label: '<', needs: 'number' }, ...emptyOps(),
    ];
  }
};
/** The "none" button of a row of option buttons. */
export const NONE = '__none';
export const opDef = (p, op) => opsOf(p.type).find(o => o.op === op);
export const relativeDates = () => [
  { id: 'today', label: say('今天'), offset: 0 },
  { id: 'tomorrow', label: say('明天'), offset: 1 },
  { id: 'yesterday', label: say('昨天'), offset: -1 },
  { id: 'nextweek', label: say('一周后'), offset: 7 },
  { id: 'lastweek', label: say('一周前'), offset: -7 },
];
const RELATIVE = { today: 0, tomorrow: 1, yesterday: -1, nextweek: 7, lastweek: -7 };
export const isRelative = (v) => typeof v === 'string' && v in RELATIVE;
export const resolveDate = (v) => {
  if (!v)
    return null;
  return isRelative(v) ? addDays(todayStr(), RELATIVE[v]) : String(v);
};
export const dateValueLabel = (v) => relativeDates().find(r => r.id === v)?.label ?? (v ? friendlyDate(String(v)) : '');
// ---------- a range of days that moves with today ("在时间段内": this week, last month, the next 7 days) ----------
/** The ranges of a date filter's "within", as the filter's card shows them in rows (a week from Monday to Sunday, a month and a year of the calendar, 7 and 30 days with today in them). */
export const RANGE_ROWS = [
  ['this_week', 'this_month', 'this_year'],
  ['last_week', 'last_month', 'past_7_days', 'past_30_days'],
  ['next_week', 'next_month', 'next_7_days', 'next_30_days'],
];
/** Every range there is, by the id a file writes. */
export const RANGES = RANGE_ROWS.flat();
export const rangeLabels = () => ({
  this_week: say('本周'), this_month: say('本月'), this_year: say('今年'),
  last_week: say('上周'), last_month: say('上月'), past_7_days: say('过去 7 天'), past_30_days: say('过去 30 天'),
  next_week: say('下周'), next_month: say('下月'), next_7_days: say('未来 7 天'), next_30_days: say('未来 30 天'),
});
export const isRange = (v) => typeof v === 'string' && RANGES.includes(v);
const pad = (n, size = 2) => String(n).padStart(size, '0');
/**
 * The first and the last day (both in) of the range `id` as `today` (a day, 2026-12-05; now by default) stands:
 * [from, to] as a file writes a day, or null for a range there is not. A week is Monday to Sunday (a calendar here
 * starts on Monday), a month and a year those of the calendar, "past 7 days" is today and the six before it,
 * "next 7 days" today and the six after (30 the same with 29).
 */
export function dateRange(id, today = todayStr()) {
  if (!isRange(id) || !isDate(today))
    return null;
  const [y, m, d] = today.split('-').map(Number);
  const monthOf = (by) => {
    const at = y * 12 + (m - 1) + by;
    const year = Math.floor(at / 12);
    const month = (at % 12) + 1;
    return [`${pad(year, 4)}-${pad(month)}-01`, `${pad(year, 4)}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}`];
  };
  switch (id) {
    case 'this_week':
    case 'last_week':
    case 'next_week': {
      const monday = addDays(today, (id === 'this_week' ? 0 : id === 'last_week' ? -7 : 7) - ((new Date(y, m - 1, d).getDay() + 6) % 7));
      return [monday, addDays(monday, 6)];
    }
    case 'this_month': return monthOf(0);
    case 'last_month': return monthOf(-1);
    case 'next_month': return monthOf(1);
    case 'this_year': return [`${pad(y, 4)}-01-01`, `${pad(y, 4)}-12-31`];
    case 'past_7_days': return [addDays(today, -6), today];
    case 'past_30_days': return [addDays(today, -29), today];
    case 'next_7_days': return [today, addDays(today, 6)];
    default: return [today, addDays(today, 29)];
  }
}
export function newFilter(p, id) {
  const op = opsOf(p.type)[0].op;
  return { id, prop: p.id, op, value: p.type === 'checkbox' ? true : p.type === 'select' || p.type === 'multi' ? [] : undefined };
}
/** Whether a filter filters (one with no value yet filters nothing). */
export function isActive(f, p) {
  if (!p)
    return false;
  const d = opDef(p, f.op);
  if (!d)
    return false;
  if (!d.needs)
    return true;
  // A range there is not (a word an Agent made up) is no value: the filter filters nothing, as one with none.
  if (d.needs === 'range')
    return isRange(f.value);
  const v = f.value;
  return !(v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0));
}
/**
 * Whether `row` passes filter `f`, its columns `byId`. `me(list, prop)`: a filter's list of options as the caller reads it
 * (a database's "我", the option of the reader's name: render/kit/database/data/me.js withMe); none, the list as it is.
 */
export function matchFilter(row, f, byId, me = null) {
  const p = byId[f.prop];
  if (!p || !isActive(f, p))
    return true;
  const v = getValue(row, p, byId);
  // "我" in a list of options is the option of the reader's name (none where the column has none: no one).
  const fv = f.op === 'is' || f.op === 'isnot' || f.op === 'has' || f.op === 'nhas' ? (me ? me(f.value, p) : f.value) : f.value;
  const list = (x) => (Array.isArray(x) ? x : []);
  switch (f.op) {
    case 'empty': return isEmpty(v) || (p.type === 'checkbox' && v === false);
    case 'nempty': return !isEmpty(v) && !(p.type === 'checkbox' && v === false);
    case 'contains': return displayText(v, p).toLowerCase().includes(String(fv).toLowerCase());
    case 'ncontains': return !displayText(v, p).toLowerCase().includes(String(fv).toLowerCase());
    case 'is':
      if (p.type === 'checkbox')
        return (v === true) === !!fv;
      return list(fv).includes(v) || (isEmpty(v) && list(fv).includes(NONE));
    case 'isnot': return !list(fv).includes(v);
    case 'has': {
      const arr = Array.isArray(v) ? v : [];
      return list(fv).some(x => arr.includes(x)) || (!arr.length && list(fv).includes(NONE));
    }
    case 'nhas': {
      const arr = Array.isArray(v) ? v : [];
      return !list(fv).some(x => arr.includes(x));
    }
    case 'on':
    case 'before':
    case 'after':
    case 'onbefore':
    case 'onafter': {
      const d = resolveDate(fv);
      // A day of the calendar alone (2026-02-30, words kept as written, is none).
      if (!isDate(v) || !d)
        return false;
      return f.op === 'on' ? v === d : f.op === 'before' ? v < d : f.op === 'after' ? v > d : f.op === 'onbefore' ? v <= d : v >= d;
    }
    case 'within': {
      // The range as today stands (the day of the reader's clock), both ends in; a day of the calendar alone counts.
      const range = dateRange(fv);
      return Boolean(range) && isDate(v) && v >= range[0] && v <= range[1];
    }
    default: {
      if (p.type === 'text' || p.type === 'title' || p.type === 'url')
        return displayText(v, p) === String(fv);
      if (typeof v !== 'number')
        return false;
      let n = Number(fv);
      if (isNaN(n))
        return true;
      if (p.numberFormat?.format === 'percent')
        n = n / 100;
      const eps = 1e-9;
      switch (f.op) {
        case 'eq': return Math.abs(v - n) < eps;
        case 'ne': return Math.abs(v - n) >= eps;
        case 'gt': return v > n;
        case 'gte': return v >= n - eps;
        case 'lt': return v < n;
        case 'lte': return v <= n + eps;
      }
      return true;
    }
  }
}
// ---------- sorted (what is empty always last) ----------
function sortKey(v, p) {
  if (isEmpty(v))
    return null;
  if (p.type === 'select') {
    const i = (p.options || []).findIndex(o => o.id === v);
    return i < 0 ? 999 : i;
  }
  if (p.type === 'multi') {
    const i = (p.options || []).findIndex(o => o.id === v[0]);
    return i < 0 ? 999 : i;
  }
  if (p.type === 'checkbox')
    return v === true ? 1 : 0;
  return v;
}
export function compareRows(a, b, rules, byId) {
  for (const r of rules) {
    const p = byId[r.prop];
    if (!p)
      continue;
    const x = sortKey(getValue(a, p, byId), p), y = sortKey(getValue(b, p, byId), p);
    if (x === y)
      continue;
    if (x === null)
      return 1;
    if (y === null)
      return -1;
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'zh-CN', { numeric: true });
    if (c !== 0)
      return r.dir === 'asc' ? c : -c;
  }
  return 0;
}
export function matchSearch(row, q, props, byId) {
  if (!q)
    return true;
  const s = q.toLowerCase();
  return props.some(p => displayText(getValue(row, p, byId), p).toLowerCase().includes(s));
}
// ---------- counted (a column's foot) ----------
export const calcLabel = (kind) => ({
  none: say('不计算'), count: say('计数'), filled: say('已填写'), empty: say('未填写'), unique: say('不同值'), pctFilled: say('填写率'),
  sum: say('求和'), avg: say('平均值'), min: say('最小值'), max: say('最大值'), range: say('范围'),
  checked: say('已勾选'), unchecked: say('未勾选'), pctChecked: say('勾选率'), earliest: say('最早'), latest: say('最晚'),
}[kind] ?? kind);
export function calcKinds(p) {
  const base = ['count', 'filled', 'empty', 'unique', 'pctFilled'];
  if (p.type === 'number' || p.type === 'formula')
    return [['none'], ['count', 'filled', 'empty'], ['sum', 'avg', 'min', 'max', 'range']];
  if (p.type === 'checkbox')
    return [['none'], ['count', 'checked', 'unchecked', 'pctChecked']];
  if (p.type === 'date')
    return [['none'], base, ['earliest', 'latest']];
  return [['none'], base];
}
export function calc(rows, p, kind, byId) {
  if (!kind || kind === 'none')
    return '';
  const vals = rows.map(r => getValue(r, p, byId));
  const nums = vals.filter(v => typeof v === 'number');
  const fmt = (n, extra = 0) => (p.type === 'number' ? formatNumber(n, p.numberFormat, extra) : p.type === 'formula' ? formulaNumber(n, p.numberFormat, extra) : String(Math.round(n * 100) / 100));
  const pct = (a) => (rows.length ? Math.round((a / rows.length) * 100) + '%' : '–');
  const dates = vals.filter(isDate).sort();
  switch (kind) {
    case 'count': return String(rows.length);
    case 'filled': return String(vals.filter(v => !isEmpty(v)).length);
    case 'empty': return String(vals.filter(v => isEmpty(v)).length);
    case 'pctFilled': return pct(vals.filter(v => !isEmpty(v)).length);
    case 'unique': return String(new Set(vals.filter(v => !isEmpty(v)).map(v => displayText(v, p))).size);
    case 'sum': return nums.length ? fmt(nums.reduce((a, b) => a + b, 0)) : '–';
    case 'avg': return nums.length ? fmt(nums.reduce((a, b) => a + b, 0) / nums.length, p.numberFormat?.format === 'percent' ? 0 : 1) : '–';
    case 'min': return nums.length ? fmt(Math.min(...nums)) : '–';
    case 'max': return nums.length ? fmt(Math.max(...nums)) : '–';
    case 'range': return nums.length ? fmt(Math.max(...nums) - Math.min(...nums)) : '–';
    case 'checked': return String(vals.filter(v => v === true).length);
    case 'unchecked': return String(vals.filter(v => v !== true).length);
    case 'pctChecked': return pct(vals.filter(v => v === true).length);
    case 'earliest': return dates.length ? friendlyDate(dates[0]) : '–';
    case 'latest': return dates.length ? friendlyDate(dates[dates.length - 1]) : '–';
  }
  return '';
}
// ---------- a data file's cells (a CSV's, a JSONL's) by their column's kind: their words the truth ----------
// What the server sorts, filters and counts a CSV's or a JSONL's rows by (src/server/folder-data.mjs, folder-calc.mjs;
// docs/folders.md "Kinds of a column"): each cell's words read as its column's kind says (valueOf), never written so.
/** The conditions a data file's filter takes on a column of each kind, by the names the server reads (folder-data.mjs OPS): a date's is that day, gt after it and lt before; a status's is and is-not name an option. */
export const fileOps = (type) => {
  switch (type) {
    case 'number': return ['is', 'is-not', 'gt', 'lt', 'empty', 'not-empty'];
    case 'date': return ['is', 'gt', 'lt', 'empty', 'not-empty'];
    case 'select': return ['is', 'is-not', 'empty', 'not-empty'];
    default: return ['contains', 'not-contains', 'is', 'is-not', 'empty', 'not-empty', 'gt', 'lt'];
  }
};
let fileCollator = null; // (made as it is first used: nothing of these in a page that sorts none)
/** Words compared as a person reads them (2 before 10, Chinese by its pinyin): the order of a data file's words. */
export const compareWords = (a, b) => (fileCollator ??= new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' })).compare(a, b);
const DAY = 86400000;
const PLAIN_NUMBER = /^-?\d{1,15}(?:\.\d+)?$/; // (no sign but a minus, no commas, fewer digits than 2^53's)
const FORMULA_NUMBER = /^-?\d+(?:\.\d+)?$/;
/**
 * Column `column` of table.json (a data file's: { type, options, numberFormat }) made ready to read many cells by: { type,
 * percent (a number's shown as a percent: a filter's 60 is 60%), optionAt(words) (a status's option's place, by its name, else
 * by its name in another case; -1 for none), sig (what its reading depends on: a query of another sig is another query) }.
 */
export function fileColumn(column) {
  const type = column?.type ?? 'text';
  const options = type === 'select' && Array.isArray(column.options) ? column.options.map((option) => String(option?.name ?? '')) : [];
  const exact = new Map();
  const loose = new Map();
  options.forEach((name, at) => {
    if (!exact.has(name)) exact.set(name, at);
    if (!loose.has(name.toLowerCase())) loose.set(name.toLowerCase(), at);
  });
  const percent = type === 'number' && column?.numberFormat?.format === 'percent';
  return {
    type, percent,
    optionAt: (words) => exact.get(words) ?? loose.get(words.toLowerCase()) ?? -1,
    sig: JSON.stringify([type, percent, ...(type === 'select' ? [options] : [])]),
  };
}
/**
 * A data file's cell `words` (a CSV's cell, a JSONL's value as written; null or undefined for none) read as `ready`'s kind
 * says (fileColumn's): { empty } (no words, spaces alone), { number } (a number's, a BigInt past 2^53), { day } (a date's:
 * its days since 1970), { option } (a status's place among its options), or { words } (trimmed: a text's, an address's, and
 * words that read as nothing of the kind, shown gray).
 */
export function fileValue(words, ready) {
  const said = words === null || words === undefined ? '' : String(words).trim();
  if (said === '') return { empty: true };
  switch (ready?.type) {
    case 'number': {
      // (A plain numeral, its thousands' commas aside, most of a column's cells: read at once as valueOf reads it, which
      // takes every comma out too; a million of them sorted 0.2 s sooner.)
      const bare = said.includes(',') ? said.replace(/,/g, '') : said;
      if (PLAIN_NUMBER.test(bare)) return { number: Number(bare) };
      const value = valueOf(said, { type: 'number' });
      return (typeof value === 'number' && Number.isFinite(value)) || typeof value === 'bigint' ? { number: value } : { words: said };
    }
    case 'date': {
      const value = valueOf(said, { type: 'date' });
      return isDate(value) ? { day: Date.UTC(+value.slice(0, 4), +value.slice(5, 7) - 1, +value.slice(8, 10)) / DAY, date: value } : { words: said };
    }
    case 'select': {
      const at = ready.optionAt(said);
      return at >= 0 ? { option: at } : { words: said };
    }
    // A formula's result as the server reads it (./file-formula.mjs formulaWords): a number's digits, else its words.
    case 'formula': return FORMULA_NUMBER.test(said) ? { number: Number(said) } : { words: said };
    default: return { words: said };
  }
}
/**
 * What a data file's cell is sorted by: a number (a number's value, a BigInt's exactly; a date's day; a status's option's
 * place), words (a text's; words that read as nothing of the kind), or null (empty). compareFileKeys orders them.
 */
export function fileSortKey(words, ready) {
  const value = fileValue(words, ready);
  return value.empty ? null : value.number ?? value.day ?? value.option ?? value.words;
}
/**
 * Two of fileSortKey's keys in their order, `desc` the other way: the values of the column's kind (numbers) before words
 * that read as none of it (or a status's not among its options) either way, words as a person reads them, an empty cell
 * last either way (null or undefined); 0 for keys alike (the file's order keeps them).
 */
export function compareFileKeys(x, y, desc = false) {
  if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;
  const [xs, ys] = [typeof x === 'string', typeof y === 'string'];
  if (xs !== ys) return xs ? 1 : -1;
  const compared = xs ? compareWords(x, y) : x < y ? -1 : x > y ? 1 : 0;
  return desc ? -compared : compared;
}
// A filter's words as one value of the column's kind (fileValue's), the way a reader types one: 60 in a percent's column 60%.
function needleOf(words, ready) {
  const value = fileValue(words, ready);
  if (value.number !== undefined && ready?.percent && typeof value.number === 'number' && !/%\s*$/.test(words)) return { number: fileNumber(`${String(words).trim()}%`) ?? value.number / 100 };
  return value;
}
/**
 * Whether a data file's cell `words` passes filter `filter` ({ op, value }, folder-data.mjs OPS) on a column of `ready`'s kind
 * (fileColumn's): a number's is, is-not, gt and lt by value (1,234.5, 60%, ¥12 numbers; an integer past 2^53 exactly), a
 * date's by the day (2026/8/28 and 2026-08-28 one day; gt after it, lt before), a status's is and is-not by its option (its
 * name in another case the same option); where the cell or the filter's words read as nothing of the kind, and with any other
 * kind, by the words: contains ignoring case, is trimmed and exact, gt and lt as a person reads them. Empty: no words (a
 * JSONL's null and a key the line lacks too). A cell with no words is never gt nor lt, and is-not anything.
 */
export function fileFilter(words, filter, ready) {
  const said = words === null || words === undefined ? '' : String(words);
  const needle = String(filter.value ?? '');
  switch (filter.op) {
    case 'empty': return said.trim() === '';
    case 'not-empty': return said.trim() !== '';
    case 'contains': return said.toLowerCase().includes(needle.toLowerCase());
    case 'not-contains': return !said.toLowerCase().includes(needle.toLowerCase());
  }
  const cell = fileValue(said, ready);
  if (cell.empty) return filter.op === 'is-not';
  const wanted = needleOf(needle, ready);
  const key = (value) => value.number ?? value.day ?? value.option;
  const [a, b] = [key(cell), key(wanted)];
  const kinds = a !== undefined && b !== undefined && (cell.number !== undefined) === (wanted.number !== undefined) && (cell.day !== undefined) === (wanted.day !== undefined);
  switch (filter.op) {
    case 'is': return kinds ? !(a < b) && !(a > b) : cell.words !== undefined && wanted.words !== undefined ? cell.words === wanted.words.trim() : false;
    case 'is-not': return kinds ? a < b || a > b : !(cell.words !== undefined && wanted.words !== undefined && cell.words === wanted.words.trim());
    case 'gt':
    case 'lt': {
      // (A formula's: by value where both are numbers, else by the words.)
      if (ready?.type === 'number' || ready?.type === 'date' || (ready?.type === 'formula' && kinds)) {
        if (!kinds) return false;
        return filter.op === 'gt' ? a > b : a < b;
      }
      if (cell.words === undefined || wanted.words === undefined) return false;
      const compared = compareWords(cell.words, wanted.words.trim());
      return filter.op === 'gt' ? compared > 0 : compared < 0;
    }
    default: return true;
  }
}
