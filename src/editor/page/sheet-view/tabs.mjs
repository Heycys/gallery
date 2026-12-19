import { t } from "../../../shared/i18n/index.mjs";
import { openMenu } from "../data-view/cards.mjs";

// An Excel workbook's sheets along the bottom (docs/folders.md "Excel workbooks"), where Excel has them: a button of all of them
// first (全部工作表: the editor's menu card, ../menu.mjs through the data viewer's cards.mjs, each sheet shown a row, the one
// shown marked, how many are hidden said in gray at its foot: never their names, the file hides them), then a tab of each sheet
// shown in the file's order (the hidden ones not there). The tabs scroll sideways on their own (the wheel turned over them moves
// them across), their ends fading where more are past them; the one shown kept in sight. Flat: no line round any, a gray under
// the pointer, the one shown a darker gray.
// `sheets()` the workbook's sheets ({ name, state, index }), `shown()` the index of the one shown, `pick(index)` one chosen.

const LIST_ICON = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h12M4 10h12M4 14h12"/></svg>';

export function createSheetTabs({ sheets, shown, pick }) {
  const bar = document.createElement("div");
  bar.className = "sv-tabbar";
  const all = document.createElement("button");
  all.type = "button";
  all.className = "sv-all";
  all.setAttribute("aria-label", t("全部工作表"));
  all.title = t("全部工作表");
  all.setAttribute("aria-haspopup", "menu");
  all.innerHTML = LIST_ICON;
  const tabs = document.createElement("div");
  tabs.className = "sv-tabs";
  tabs.setAttribute("role", "tablist");
  bar.append(all, tabs);

  const visible = () => sheets().filter((sheet) => sheet.state === "visible");
  const fades = () => {
    bar.classList.toggle("more-before", tabs.scrollLeft > 1);
    bar.classList.toggle("more-after", tabs.scrollLeft + tabs.clientWidth < tabs.scrollWidth - 1);
  };
  tabs.addEventListener("scroll", fades, { passive: true });
  // The wheel over the tabs moves them across (a mouse's wheel turns up and down).
  tabs.addEventListener("wheel", (event) => {
    if (tabs.scrollWidth <= tabs.clientWidth || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    event.preventDefault();
    tabs.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
  }, { passive: false });
  new ResizeObserver(fades).observe(tabs);

  all.addEventListener("mousedown", (event) => event.preventDefault()); // the focus stays on the grid
  all.addEventListener("click", () => {
    const list = visible();
    const hidden = sheets().length - list.length;
    const now = shown();
    const items = list.map((sheet) => ({ label: sheet.name, selected: sheet.index === now, run: () => pick(sheet.index) }));
    if (hidden > 0) items.push({ separator: true }, { title: t("另有 {0} 个隐藏的工作表", hidden) });
    void openMenu(all, items, { icons: false });
  });

  function draw() {
    const now = shown();
    const nodes = visible().map((sheet) => {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "sv-tab";
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(sheet.index === now));
      tab.dataset.sheet = String(sheet.index);
      tab.title = sheet.name;
      const name = document.createElement("span");
      name.textContent = sheet.name;
      tab.append(name);
      tab.addEventListener("mousedown", (event) => event.preventDefault());
      tab.addEventListener("click", () => pick(sheet.index));
      return tab;
    });
    tabs.replaceChildren(...nodes);
    all.hidden = !nodes.length;
    reveal();
  }
  // The one shown brought into sight (the least the tabs move that does it).
  function reveal() {
    const tab = tabs.querySelector('[aria-selected="true"]');
    if (tab) {
      const left = tab.offsetLeft - tabs.offsetLeft;
      const right = left + tab.offsetWidth;
      if (left < tabs.scrollLeft) tabs.scrollLeft = Math.max(0, left - 24);
      else if (right > tabs.scrollLeft + tabs.clientWidth) tabs.scrollLeft = right - tabs.clientWidth + 24;
    }
    fades();
  }

  return { element: bar, draw };
}
