// Line icons shared by Gallery's menus and controls wherever they stand: the editor's menu card
// (src/editor/page/menu.mjs ICONS), the workbench's (src/workbench/app/components/icons.ts) and the kit's
// database (src/shared/grid/icons.mjs). Each is its drawing on a grid of `box` (20, or 16 for
// a menu's check and arrows), stroked in currentColor with round caps and joins (`fill`: drawn in
// dots, filled), so that one meaning has one drawing. Pure data: each side wraps it in its own <svg>.

export const UI_ICONS = {
  plus: { box: 20, body: '<path d="M10 4.25v11.5M4.25 10h11.5"/>' },
  copy: { box: 20, body: '<rect x="7.25" y="7.25" width="9.5" height="9.5" rx="2"/><path d="M12.75 7.25V5.5a2 2 0 0 0-2-2h-5.5a2 2 0 0 0-2 2V11a2 2 0 0 0 2 2h2"/>' },
  duplicate: { box: 20, body: '<rect x="6.75" y="6.75" width="10" height="10" rx="2.5"/><path d="M13.25 4.6a2.25 2.25 0 0 0-2-1.35H5.5A2.25 2.25 0 0 0 3.25 5.5v5.75c0 .9.55 1.7 1.35 2"/><path d="M11.75 9.5v4.5M9.5 11.75H14"/>' },
  trash: { box: 20, body: '<path d="M3.75 5.75h12.5M8 5.75V4.5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.25M5.25 5.75l.7 9.6a1.5 1.5 0 0 0 1.5 1.4h5.1a1.5 1.5 0 0 0 1.5-1.4l.7-9.6"/>' },
  rename: { box: 20, body: '<path d="M11.75 4.75l3.5 3.5"/><path d="M13.25 3.25a1.5 1.5 0 0 1 2.12 0l1.38 1.38a1.5 1.5 0 0 1 0 2.12L7.5 16H4v-3.5z"/>' },
  check: { box: 16, body: '<path d="m3.5 8.5 3 3 6-7"/>' },
  // 标为已完成 (a 批注's card, the list's row): an empty rounded square, the check drawn in it once it is pressed (mark-done.mjs).
  markDone: { box: 20, body: '<rect x="3.75" y="3.75" width="12.5" height="12.5" rx="3"/>' },
  chevron: { box: 16, body: '<path d="m6.25 4.25 3.75 3.75-3.75 3.75"/>' },
  chevronLeft: { box: 16, body: '<path d="m9.75 4.25-3.75 3.75 3.75 3.75"/>' },
  chevronDown: { box: 16, body: '<path d="m4.25 6.25 3.75 3.75 3.75-3.75"/>' },
  chevronUp: { box: 16, body: '<path d="m4.25 9.75 3.75-3.75 3.75 3.75"/>' },
  // Two chevrons to the right (a record's details at the side put away) and two arrows apart along a
  // diagonal (the details moved between the side and the middle).
  chevronsRight: { box: 16, body: '<path d="m3.75 4.25 3.75 3.75-3.75 3.75M8.5 4.25l3.75 3.75-3.75 3.75"/>' },
  arrowsDiagonal: { box: 16, body: '<path d="M9.5 3.25h3.25V6.5M6.5 12.75H3.25V9.5M12.5 3.5 9 7M3.5 12.5 7 9"/>' },
  // Four corners pointing out (a database shown over the whole of the page: 整页打开) and pointing in (back in the document).
  expand: { box: 20, body: '<path d="M3.75 7.75v-2.5a1.5 1.5 0 0 1 1.5-1.5h2.5M12.25 3.75h2.5a1.5 1.5 0 0 1 1.5 1.5v2.5M16.25 12.25v2.5a1.5 1.5 0 0 1-1.5 1.5h-2.5M7.75 16.25h-2.5a1.5 1.5 0 0 1-1.5-1.5v-2.5"/>' },
  shrink: { box: 20, body: '<path d="M7.75 3.75v2.5a1.5 1.5 0 0 1-1.5 1.5h-2.5M12.25 3.75v2.5a1.5 1.5 0 0 0 1.5 1.5h2.5M16.25 12.25h-2.5a1.5 1.5 0 0 0-1.5 1.5v2.5M3.75 12.25h2.5a1.5 1.5 0 0 1 1.5 1.5v2.5"/>' },
  more: { box: 20, fill: true, body: '<circle cx="4.5" cy="10" r="1.4"/><circle cx="10" cy="10" r="1.4"/><circle cx="15.5" cy="10" r="1.4"/>' },
  handle: { box: 20, fill: true, body: '<circle cx="7.5" cy="4" r="1.25"/><circle cx="12.5" cy="4" r="1.25"/><circle cx="7.5" cy="10" r="1.25"/><circle cx="12.5" cy="10" r="1.25"/><circle cx="7.5" cy="16" r="1.25"/><circle cx="12.5" cy="16" r="1.25"/>' },
  close: { box: 20, body: '<path d="m5.5 5.5 9 9M14.5 5.5l-9 9"/>' },
  // An arrow: a line 12.5 long and a head of two strokes 6 long at right angles (Lucide's proportions), one drawing wherever
  // Gallery points a way with one (the user's 2026-12-14: 箭头的<>设计大一点; the heads were 4.25 on a line of 11.25): back to
  // the document from a database over the whole page, a menu's page back, the find bar's 上一个 and 下一个, a sort's direction,
  // the workbench's back and forward in the desktop app's window and a migration's source to its new file.
  arrowLeft: { box: 20, body: '<path d="M16.25 10H3.75M9.75 4 3.75 10l6 6"/>' },
  arrowRight: { box: 20, body: '<path d="M3.75 10h12.5M10.25 4l6 6-6 6"/>' },
  arrowUp: { box: 20, body: '<path d="M10 16.25V3.75M4 9.75l6-6 6 6"/>' },
  arrowDown: { box: 20, body: '<path d="M10 3.75v12.5M4 10.25l6 6 6-6"/>' },
  external: { box: 20, body: '<path d="M11.5 3.75h4.75V8.5M16 4 9.5 10.5"/><path d="M14.25 11.5v3a1.75 1.75 0 0 1-1.75 1.75h-7A1.75 1.75 0 0 1 3.75 14.5v-7A1.75 1.75 0 0 1 5.5 5.75h3"/>' },
  link: { box: 20, body: '<g transform="rotate(45 10 10)"><path d="M7 8.5V6a3 3 0 0 1 6 0v2.5M7 11.5V14a3 3 0 0 0 6 0v-2.5M10 7.5v5"/></g>' },
  download: { box: 20, body: '<path d="M10 3.75v9M6.25 9.25 10 13l3.75-3.75"/><path d="M3.75 13.5v1.25c0 .83.67 1.5 1.5 1.5h9.5c.83 0 1.5-.67 1.5-1.5V13.5"/>' },
  // Lucide's (lucide-react 1.67.0, ISC: src/shared/emoji/data/LICENSE-lucide.txt), on its 24 grid.
  search: { box: 24, lucide: true, body: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>' },
  // A pointer, its four corners rounded and its notch wide (the presentation view's, a click on a cell's).
  pointer: { box: 20, body: '<path d="M5.2 5c-.15-.95.75-1.55 1.55-1.1l7.95 4.65c.85.5.65 1.75-.3 1.95l-2.65.55c-.75.15-1.35.65-1.65 1.35l-1.15 2.6c-.4.9-1.7.8-1.9-.15z"/>' },
  text: { box: 20, body: '<path d="M5 5h10M10 5v10.5"/>' },
  // A local folder's CSV and JSONL (docs/folders.md "CSV and JSONL"): the viewer's tools, drawn in its page and in the
  // workbench's top bar where the viewer hands them (筛选: three lines each shorter; 排序: an arrow up beside one down;
  // 文件格式: two sliders; 记录: rows of a list, a dot before each; 表格: a box ruled into cells).
  filter: { box: 20, body: '<path d="M3.5 5.75h13M6 10h8M8.5 14.25h3"/>' },
  sort: { box: 20, body: '<path d="M6.5 15.5v-11M3.75 7.25 6.5 4.5l2.75 2.75M13.5 4.5v11M10.75 12.75l2.75 2.75 2.75-2.75"/>' },
  sliders: { box: 20, body: '<path d="M3.5 6.5h5.25M12.75 6.5h3.75M3.5 13.5h2.25M9.75 13.5h6.75"/><circle cx="10.75" cy="6.5" r="2"/><circle cx="7.75" cy="13.5" r="2"/>' },
  listRows: { box: 20, body: '<path d="M7.75 5.5h8.75M7.75 10h8.75M7.75 14.5h8.75"/><circle cx="4" cy="5.5" r=".6" fill="currentColor"/><circle cx="4" cy="10" r=".6" fill="currentColor"/><circle cx="4" cy="14.5" r=".6" fill="currentColor"/>' },
  table: { box: 20, body: '<rect x="3" y="4" width="14" height="12" rx="2.25"/><path d="M3 8.5h14M3 12.25h14M8.25 8.5V16"/>' },
  // 选取 on a plain page (the workbench's top bar, W5): a box's corners drawn apart, a pointer at its lower right.
  pick: { box: 20, body: '<path d="M3.75 7.25v-2a1.5 1.5 0 0 1 1.5-1.5h2M10.25 3.75h1M14.25 3.75h.5a1.5 1.5 0 0 1 1.5 1.5v2M3.75 10.25v1M3.75 14.25v.5a1.5 1.5 0 0 0 1.5 1.5h2"/><path d="M10.2 10.15c-.12-.7.55-1.15 1.15-.8l5.05 2.95c.62.36.47 1.3-.23 1.44l-1.6.32c-.5.1-.92.43-1.13.9l-.72 1.62c-.29.64-1.23.56-1.39-.13z"/>' },
  // A plain page's preview width (the workbench's top bar, MF-4): two bars with an arrow each way between them.
  previewWidth: { box: 20, body: '<path d="M3.75 4.5v11M16.25 4.5v11M6.75 10h6.5M8.75 7.75 6.5 10l2.25 2.25M11.25 7.75 13.5 10l-2.25 2.25"/>' },
};

/** An icon as <svg> markup, as the workbench writes its own: its grid as its viewBox, `class` given where it has one ("fill" for one drawn in dots). */
export const svgOf = (name, { className = UI_ICONS[name].fill ? "fill" : UI_ICONS[name].lucide ? "lu" : null } = {}) => {
  const { box, body } = UI_ICONS[name];
  return `<svg viewBox="0 0 ${box} ${box}"${className ? ` class="${className}"` : ""}>${body}</svg>`;
};
