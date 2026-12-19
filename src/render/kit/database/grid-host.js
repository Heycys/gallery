// A database's table as a table's core sees it (src/shared/grid/: docs/render.md "A table's core"): the host its column
// menus, its cells' editors and its names typed read and change it through (src/shared/grid/column-menu.mjs says what
// it gives), made of the database's store and its drawing's `db` (the view shown, its records, its changes). What the
// database keeps besides its columns and records (its views: a new column hidden in a view of cards, a board's hidden
// column of an option deleted, a view's mention of a column deleted) is changed here, with the change itself.
import { convertProp } from "../../../shared/grid/types.mjs";
import { canGroupBy } from "./data/query.js";
import { hideColumn } from "./views/model.js";

/** A database without the column `id`: its values, and every view's mention of it. */
export function deleteProp(d, id) {
  return {
    ...d,
    props: d.props.filter((prop) => prop.id !== id),
    rows: d.rows.map((row) => {
      const values = { ...row.values };
      delete values[id];
      return { ...row, values };
    }),
    views: d.views.map((view) => ({
      ...view,
      hidden: view.hidden.filter((hidden) => hidden !== id),
      filters: view.filters.filter((filter) => filter.prop !== id),
      sorts: view.sorts.filter((sort) => sort.prop !== id),
      groupBy: view.groupBy === id ? null : view.groupBy,
      boardBy: view.boardBy === id ? null : view.boardBy,
      ...(view.boardBy === id && view.boardHidden ? { boardHidden: undefined } : {}),
      dateBy: view.dateBy === id ? null : view.dateBy,
      calc: Object.fromEntries(Object.entries(view.calc || {}).filter(([prop]) => prop !== id)),
      ...(view.chart ? { chart: { ...view.chart, x: view.chart.x === id ? null : view.chart.x, y: view.chart.y === id ? null : view.chart.y } } : {}),
    })),
  };
}

const updateProp = (store, id, patch, merge) => store.commit((d) => ({ ...d, props: d.props.map((prop) => (prop.id === id ? { ...prop, ...(typeof patch === "function" ? patch(prop) : patch) } : prop)) }), merge);

/** The host of the table of `store` drawn by `db` (none where only its columns and records are asked: a board's option). */
export function gridHost(store, db) {
  return {
    get layer() { return store.layer; },
    get byId() { return store.byId; },
    columns: () => store.doc.props,
    rows: () => store.doc.rows,
    row: (id) => store.doc.rows.find((each) => each.id === id),
    shownRows: () => db.rows(),
    setCell: (rowId, propId, value, newOptions, merge) => store.setCell(rowId, propId, value, newOptions, merge),
    hold: (key, run) => store.hold(key, run),
    release: (key) => store.release(key),
    flush: () => store.flush(),
    snack: (words) => store.snack(words),
    setColumn: (id, patch, merge) => updateProp(store, id, patch, merge),
    changeType: (id, type) => store.commit((d) => convertProp(d, id, type)),
    copyColumn: (id, copy) => store.commit((d) => {
      const props = [...d.props];
      props.splice(props.findIndex((each) => each.id === id) + 1, 0, copy);
      return { ...d, props, rows: copy.type === "formula" ? d.rows : d.rows.map((row) => ({ ...row, values: { ...row.values, [copy.id]: structuredClone(row.values[id] ?? null) } })) };
    }),
    deleteColumn: (id) => store.commit((d) => deleteProp(d, id)),
    insertColumn: (prop, at) => {
      const view = db.view();
      store.commit((d) => {
        const props = [...d.props];
        if (at) {
          const of = props.findIndex((each) => each.id === at.of);
          props.splice(at.side === "left" ? Math.max(1, of) : of + 1, 0, prop);
        } else props.push(prop);
        // A view of cards shows its few chosen columns: a new column is hidden there, shown where it was made.
        const views = d.views.map((each) => (each.id !== view.id && each.layout !== "table" ? { ...each, hidden: [...each.hidden, prop.id] } : each));
        return { ...d, props, views };
      });
    },
    deleteOption: (propId, optionId) => store.commit((d) => ({
      ...d,
      props: d.props.map((each) => (each.id === propId ? { ...each, options: (each.options || []).filter((one) => one.id !== optionId) } : each)),
      rows: d.rows.map((row) => {
        const value = row.values[propId];
        if (Array.isArray(value) ? value.includes(optionId) : value === optionId) return { ...row, values: { ...row.values, [propId]: Array.isArray(value) ? value.filter((one) => one !== optionId) : null } };
        return row;
      }),
      // A board that hid the column of the option no longer names it.
      views: d.views.map((view) => (view.boardBy === propId && view.boardHidden?.includes(optionId) ? { ...view, boardHidden: hideColumn(view.boardHidden, optionId, false) } : view)),
    })),
    sort: (rules) => db.sortFromHeader(rules),
    groupable: (prop) => db.view().layout === "table" && canGroupBy(prop),
    grouped: () => db.view().groupBy,
    group: (id) => db.updateView({ groupBy: id }),
    hide: (id) => db.updateView({ hidden: [...db.view().hidden, id] }),
    show: (id) => db.updateView({ hidden: db.view().hidden.filter((each) => each !== id) }),
  };
}
