// A data file's columns of Gallery's own (a CSV's, a JSONL's 公式 column: docs/folders.md "A formula column"): kept in its
// table.json ({ id, virtual: true, type: "formula", formula, name, after, numberFormat, align, width, hidden }), never
// written into the file. What the page and the server both read of them, with nothing to load (the data viewer's first
// module list imports it): the key a page names one by (a sort's, a filter's column, a header's `data-col`: a CSV's columns
// are numbers, a JSONL's its keys, this one neither in practice), where each stands among the file's columns (`after`: the
// id of the column it follows; "", the first; none, past the last; one gone, past the last), the ids a formula names, a
// loop of formulas naming one another, and what a formula's results depend on (its sig). Worked out by ./file-formula.mjs.

/** A formula column's formula is this long at most (characters). */
export const FORMULA_MOST = 2000;
const OWN = "=ƒ";
/** The key a page and a query name column `id` of Gallery's own by. */
export const ownKey = (id) => `${OWN}${id}`;
/** The id of the column of Gallery's own key `key` names, or null (a CSV's place, a JSONL's key). */
export const ownId = (key) => (typeof key === "string" && key.startsWith(OWN) && key.length > OWN.length ? key.slice(OWN.length) : null);
/** Whether table.json's column `column` is Gallery's own (a formula's). */
export const isOwn = (column) => column?.virtual === true;
/** The column ids formula `formula` names ({c3}), in order, each once. */
export function refsOf(formula) {
  const out = [];
  for (const found of String(formula ?? "").matchAll(/\{([^}]+)\}/g)) {
    const id = found[1].trim();
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/** The id of a formula column of `columns` (table.json's) whose formula comes back to itself through others, or null. */
export function loopOf(columns) {
  const own = new Map((columns ?? []).filter(isOwn).map((column) => [column.id, column]));
  const state = new Map(); // id -> 1 being followed, 2 done
  const follow = (id) => {
    if (state.get(id) === 2) return null;
    if (state.get(id) === 1) return id;
    state.set(id, 1);
    for (const ref of refsOf(own.get(id).formula)) {
      if (!own.has(ref)) continue;
      const found = follow(ref);
      if (found) return found;
    }
    state.set(id, 2);
    return null;
  };
  for (const id of own.keys()) {
    const found = follow(id);
    if (found) return found;
  }
  return null;
}

/** The id of a column of Gallery's own of `columns` whose `after` comes back to itself, or null. */
export function afterLoopOf(columns) {
  const own = new Map((columns ?? []).filter(isOwn).map((column) => [column.id, column]));
  for (const start of own.keys()) {
    const seen = new Set();
    let at = start;
    while (own.has(at)) {
      if (seen.has(at)) return start;
      seen.add(at);
      at = own.get(at).after;
    }
  }
  return null;
}

/**
 * The columns `list` (the file's, in their order; `idOf(column)` its id in table.json, or null) with table `table`'s columns
 * of Gallery's own among them, each where its `after` puts it (several after one column in table.json's order; one after
 * another of Gallery's own after that one; one whose column is not there, past the last), as { key: ownKey(id), name, own:
 * id }. `named(column)`: its name where it has none.
 */
export function withOwn(list, table, idOf, named = () => "") {
  const own = (table?.columns ?? []).filter((column) => isOwn(column) && !column.gone);
  if (!own.length) return list;
  const out = list.map((column) => ({ column, id: idOf(column) }));
  const made = (column) => ({ column: { key: ownKey(column.id), name: String(column.name ?? "") || named(column), own: column.id }, id: column.id });
  const count = new Map(); // the column put after -> how many put after it so far
  let pending = own.filter((column) => column.after !== undefined);
  const last = own.filter((column) => column.after === undefined);
  for (let moved = true; moved && pending.length;) {
    moved = false;
    const still = [];
    for (const column of pending) {
      const anchor = column.after === "" ? -1 : out.findIndex((each) => each.id === column.after);
      if (anchor < 0 && column.after !== "") {
        still.push(column);
        continue;
      }
      const at = anchor + 1 + (count.get(column.after) ?? 0);
      count.set(column.after, (count.get(column.after) ?? 0) + 1);
      out.splice(at, 0, made(column));
      moved = true;
    }
    pending = still;
  }
  for (const column of own) if (last.includes(column) || pending.includes(column)) out.push(made(column));
  return out.map((each) => each.column);
}

/**
 * What the results of formula column `id` of `columns` (table.json's, as shown: a file's column { id, type, at | key,
 * options, … }) depend on: its formula, and each column it reads (through the formulas it names too) by its place
 * (`placeOf(column)`) and its kind, a status's options, a percent; a name of no column so. A query or a calculation of
 * another sig reads otherwise.
 */
export function ownSig(columns, id, placeOf) {
  const byId = new Map((columns ?? []).filter((column) => !column.gone).map((column) => [column.id, column]));
  const parts = [];
  const seen = new Set();
  const visit = (at) => {
    if (seen.has(at)) return;
    seen.add(at);
    const column = byId.get(at);
    if (!column) return void parts.push([at, null]);
    if (isOwn(column)) {
      parts.push([at, "formula", String(column.formula ?? "")]);
      for (const ref of refsOf(column.formula)) visit(ref);
      return;
    }
    parts.push([at, placeOf(column) ?? null, column.type ?? "text", column.numberFormat?.format === "percent", column.type === "select" ? (column.options ?? []).map((option) => option.name) : null]);
  };
  visit(id);
  return JSON.stringify(parts);
}
