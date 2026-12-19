// A database's view of its records: filtered ("我" among a filter's options: ./me.js), searched, sorted, grouped, and a
// filter's chip in its bar. The rules by the columns' kinds (a filter's conditions, the order, the totals) are a table's
// core (src/shared/grid/query.mjs), a data file's too.
import { NONE, compareRows, dateValueLabel, isActive, matchFilter as matchKind, matchSearch, opDef, rangeLabels, resolveDate } from '../../../../shared/grid/query.mjs';
import { displayText, friendlyDate, getValue, isEmpty, optionOf } from '../../../../shared/grid/types.mjs';
import { w } from '../words.js';
import { ME, withMe } from './me.js';
/** Whether `row` passes filter `f`, "我" the option of the reader's name. */
export const matchFilter = (row, f, byId) => matchKind(row, f, byId, withMe);
const noneOf = (p) => w('无{0}', p.name);
export function chipParts(f, p) {
  const d = opDef(p, f.op);
  const opText = d?.chip ?? d?.label ?? '';
  let value = '';
  if (d?.needs === 'option')
    value = (f.value || []).map((id) => (id === NONE ? noneOf(p) : id === ME ? w('我') : optionOf(p, id)?.name ?? '')).filter(Boolean).join(w('、'));
  else if (d?.needs === 'bool')
    value = f.value ? w('已勾选') : w('未勾选');
  else if (d?.needs === 'date')
    value = dateValueLabel(f.value);
  else if (d?.needs === 'range')
    value = rangeLabels()[f.value] ?? '';
  else if (d?.needs === 'number')
    value = f.value === undefined || f.value === '' ? '' : String(f.value) + (p.numberFormat?.format === 'percent' ? '%' : '');
  else if (d?.needs)
    value = f.value ?? '';
  return { name: p.name, op: opText, value };
}
export function applyView(rows, props, view, search, skipFilter) {
  const byId = Object.fromEntries(props.map(c => [c.id, c]));
  let out = rows.filter(r => view.filters.every(f => f.id === skipFilter || matchFilter(r, f, byId)) && matchSearch(r, search, props, byId));
  if (view.sorts.length)
    out = [...out].sort((a, b) => compareRows(a, b, view.sorts, byId));
  return out;
}
export function groupKeys(row, p, byId) {
  const v = getValue(row, p, byId);
  if (p.type === 'checkbox')
    return [v === true ? 'yes' : 'no'];
  if (isEmpty(v))
    return [''];
  if (p.type === 'multi')
    return v;
  if (p.type === 'select')
    return [String(v)];
  return [displayText(v, p)];
}
export const canGroupBy = (p) => ['select', 'multi', 'checkbox', 'date', 'text', 'number'].includes(p.type);
export function groupRows(rows, p, byId, keepEmpty = false) {
  const map = new Map();
  const labels = new Map();
  if (p.type === 'select' || p.type === 'multi')
    for (const o of p.options || []) {
      map.set(o.id, []);
      labels.set(o.id, o.name);
    }
  if (p.type === 'checkbox') {
    map.set('yes', []);
    map.set('no', []);
    labels.set('yes', w('已勾选'));
    labels.set('no', w('未勾选'));
  }
  for (const r of rows)
    for (const k of groupKeys(r, p, byId)) {
      if (!map.has(k))
        map.set(k, []);
      map.get(k).push(r);
    }
  let out = [...map.entries()].map(([key, rs]) => ({ key, label: key === '' ? noneOf(p) : p.type === 'date' ? friendlyDate(key) : labels.get(key) ?? key, rows: rs }));
  if (!keepEmpty)
    out = out.filter(g => g.rows.length > 0);
  const fixed = p.type === 'select' || p.type === 'multi' || p.type === 'checkbox';
  out.sort((a, b) => (a.key === '' ? 1 : b.key === '' ? -1 : fixed ? 0 : a.key.localeCompare(b.key, 'zh-CN', { numeric: true })));
  return out;
}
/** A record made in a filtered view takes what the filters say it has, so that it does not vanish as it is made. */
export function defaultsFromFilters(filters, byId) {
  const out = {};
  for (const f of filters) {
    const p = byId[f.prop];
    if (!p || !isActive(f, p))
      continue;
    // "我" is the option of the reader's name, where the column has one.
    const options = f.op === 'is' || f.op === 'has' ? withMe(f.value, p) : null;
    if (f.op === 'is' && p.type === 'select' && f.value.length === 1 && options.length === 1 && options[0] !== NONE)
      out[p.id] = options[0];
    if (f.op === 'is' && p.type === 'checkbox')
      out[p.id] = !!f.value;
    if (f.op === 'has' && options.length && options[0] !== NONE)
      out[p.id] = [options[0]];
    if (f.op === 'on')
      out[p.id] = resolveDate(f.value);
    if (f.op === 'eq' && p.type === 'number')
      out[p.id] = p.numberFormat?.format === 'percent' ? Number(f.value) / 100 : Number(f.value);
  }
  return out;
}
