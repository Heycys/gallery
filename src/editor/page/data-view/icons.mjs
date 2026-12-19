import { UI_ICONS } from "../../../shared/ui-icons.mjs";

// The data viewer's own line drawings (docs/editor.md "Icons": plain svgs of 20 units, no size or color of their own;
// whoever shows one sets them). Its tools (筛选, 排序, 文件格式, 记录, 表格), a plus, the ⋯ of a row and a rename are the shared
// ones (shared/ui-icons.mjs), which the workbench's top bar draws too, where the viewer hands it its tools.

const svg = (body) => `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const shared = (name) => {
  const { box, body, fill } = UI_ICONS[name];
  return `<svg viewBox="0 0 ${box} ${box}" fill="${fill ? "currentColor" : "none"}" stroke="${fill ? "none" : "currentColor"}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
};

export const ICONS = {
  // 搜索: a lens and its handle
  search: svg('<circle cx="8.75" cy="8.75" r="5"/><path d="m12.4 12.4 3.85 3.85"/>'),
  filter: shared("filter"),
  sort: shared("sort"),
  // an arrow up and one down (a sort's direction; the find bar's 上一个 and 下一个 draw the same: src/editor/surface/find.mjs)
  up: shared("arrowUp"),
  down: shared("arrowDown"),
  caret: svg('<path d="m7.75 5.25 4.5 4.75-4.5 4.75"/>'),
  open: svg('<path d="m5.5 8 4.5 4.5L14.5 8"/>'),
  format: shared("sliders"),
  records: shared("listRows"),
  table: shared("table"),
  // a column of words, of numbers, of values (an object or an array), as a header shows it (its kind: src/server/folder-table.mjs)
  text: svg('<path d="M4 15.25 7.5 5h1l3.5 10.25M5.2 11.75h5.6M13.75 10.25c.5-.85 1.3-1.25 2.2-1.15 1 .1 1.55.8 1.55 1.8v4.35M17.5 12.75c-2.6-.2-4.05.45-4.05 1.45 0 .75.65 1.2 1.55 1.15 1.25-.05 2.15-.9 2.5-1.9"/>'),
  number: svg('<path d="M8 3.75 6.5 16.25M13.5 3.75l-1.5 12.5M4 7.5h12.5M3.5 12.5H16"/>'),
  value: svg('<path d="M7 4c-1.75 0-2.5.75-2.5 2.25v1.5c0 1.25-.75 2.25-2 2.25 1.25 0 2 1 2 2.25v1.5C4.5 15.25 5.25 16 7 16M13 4c1.75 0 2.5.75 2.5 2.25v1.5c0 1.25.75 2.25 2 2.25-1.25 0-2 1-2 2.25v1.5c0 1.5-.75 2.25-2.5 2.25"/>'),
  // a status (a circle and the caret of its menu), a date (a calendar's page), an address (a link), as a database's header draws them
  status: svg('<circle cx="10" cy="10" r="6.75"/><path d="m7.25 8.75 2.75 2.75 2.75-2.75"/>'),
  date: svg('<rect x="3.5" y="4.25" width="13" height="12.25" rx="2"/><path d="M3.5 8.25h13M7.25 2.75v3M12.75 2.75v3"/>'),
  url: shared("link"),
  trash: shared("trash"),
  copy: shared("copy"),
  close: svg('<path d="m6 6 8 8M14 6l-8 8"/>'),
  newer: shared("arrowDown"),
  plus: shared("plus"),
  more: shared("more"),
  rename: shared("rename"),
  // 展开阅读: a long string's panel (long-text.mjs)
  expand: shared("arrowsDiagonal"),
  // 固定到这一列, 取消固定 (a column's menu): a pin, and the pin struck through (Notion's pin, pinSlash)
  pin: svg('<path d="M6.75 3.25h6.5M8 3.25v4.1L5.5 10.25v1.5h9v-1.5L12 7.35v-4.1M10 11.75v5"/>'),
  unpin: svg('<path d="M6.75 3.25h6.5M8 3.25v4.1L5.5 10.25v1.5h9v-1.5L12 7.35v-4.1M10 11.75v5M3.5 3.5l13 13"/>'),
};
