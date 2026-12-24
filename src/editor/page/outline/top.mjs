import { t } from "../../../shared/i18n/index.mjs";
import { svg } from "../../components/icons.mjs";
import { createMenu } from "../menu.mjs";
import { element, textButton } from "../ui.mjs";

// The outline's 目录 button over its list (outline/index.mjs puts it in the dock, or in the strip's card; the
// user's of 2026-12-22): a quiet text button, its word in line with the top level's titles, no line and no
// fill, gray under the pointer, which opens a menu card of what is done to the whole outline: 收起目录 (展开目录
// in the strip's card), 全部折叠, 全部展开 (the outline's rows alone, never the document's own folds). It stands
// over what scrolls, so it stays as the list goes by, and it is there with no heading to list too.
//
// The menu is the editor's (menu.mjs): a second press on the button closes it, so do a press elsewhere, Esc, a
// row chosen, the window left or resized. The button takes no focus from the text when it is pressed (a press on
// it leaves the caret and the selection where they are), so the menu's keys are taken on the window while it is
// open, before the editor's. From the keys: Tab reaches the button, Enter, Space or ↓ opens the menu on its
// first row, ↑ on its last, Esc on the button leaves the outline as Esc in its list does (`escape`).

// 收起目录, 展开目录: a window with a column at its right (the workbench's sidebar icon the other way round).
const SIDE = svg('<rect x="2.75" y="4.25" width="14.5" height="11.5" rx="3"/><path d="M12.1 4.25v11.5"/>');
// 全部折叠, 全部展开: two chevrons coming together, going apart (the code block's 更多 draws its two so).
const FOLD = svg('<path d="M6.5 3.75 10 7.25l3.5-3.5M6.5 16.25 10 12.75l3.5 3.5"/>');
const UNFOLD = svg('<path d="M6.5 7.25 10 3.75l3.5 3.5M6.5 12.75l3.5 3.5 3.5-3.5"/>');

const LEAST = 144; // px: the card at least so wide (its rows are short; the 180px of a menu would stand off the button at the window's edge)
const MODIFIERS = new Set(["Control", "Shift", "Alt", "Meta"]);

/**
 * state(): what the menu says as it opens, { collapsed: the outline is its strip (展开目录), note: why 展开目录 shows
 * nothing now (null: it does), idle: 展开目录 would change nothing at all, foldable: a row has others under it };
 * collapse(on), foldAll(on): its rows' work; escape(): Esc on the button;
 * closed(): the menu gone. Returns { node, button, close(), holds(target), contains(target)
 * (in the menu's card), isOpen }.
 */
export function createTop({ state, collapse, foldAll, escape, closed }) {
  const menu = createMenu();
  const button = textButton(t("目录"), (event) => (menu.isOpen ? menu.close() : open({ keys: event.detail === 0 })), { quiet: true, class: "ge-outline-title", "aria-haspopup": "menu", "aria-expanded": "false" });
  const node = element("div", { class: "ge-outline-top" }, button);

  function open({ keys = false, last = false } = {}) {
    const { collapsed, note, idle, foldable } = state();
    menu.open([
      collapsed
        ? { label: t("展开目录"), icon: SIDE, note, disabled: idle, run: () => collapse(false) }
        : { label: t("收起目录"), icon: SIDE, run: () => collapse(true) },
      { label: t("全部折叠"), icon: FOLD, disabled: !foldable, run: () => foldAll(true) },
      { label: t("全部展开"), icon: UNFOLD, disabled: !foldable, run: () => foldAll(false) },
    ], button.getBoundingClientRect(), {
      label: t("目录"), least: note ? undefined : LEAST, highlight: keys && !last,
      onClose: () => {
        removeEventListener("keydown", onKey, true);
        button.setAttribute("aria-expanded", "false");
        closed?.();
      },
    });
    if (last) menu.move(-1);
    button.setAttribute("aria-expanded", "true");
    addEventListener("keydown", onKey, true);
  }

  // The menu's keys while it is open, before the editor's own (the caret may be in the text): ↑/↓ move in it, Enter (or
  // Space, on the button) runs the row highlighted, or closes it with none, Esc closes it; any other key closes it and goes on.
  function onKey(event) {
    if (!menu.isOpen || event.isComposing || event.keyCode === 229) return;
    if (!menu.arrow(event)) {
      if (event.key === "Enter" || (event.key === " " && document.activeElement === button)) {
        if (!event.repeat && !menu.choose()) menu.close(); // (the key that opened it, held down, chooses nothing)
      } else if (event.key === "Escape") menu.close();
      else {
        if (!MODIFIERS.has(event.key)) menu.close();
        return;
      }
    }
    event.preventDefault();
    event.stopPropagation();
  }
  button.addEventListener("keydown", (event) => {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") open({ keys: true, last: event.key === "ArrowUp" });
    else if (event.key === "Escape") escape();
    else return;
    event.preventDefault();
  });
  document.addEventListener("pointerdown", (event) => {
    if (menu.isOpen && !menu.contains(event.target) && !button.contains(event.target)) menu.close();
  }, true);
  addEventListener("blur", () => menu.close());
  addEventListener("resize", () => menu.close());

  return {
    node,
    button,
    close: () => menu.close(),
    holds: (target) => node.contains(target),
    contains: (target) => menu.contains(target),
    get isOpen() { return menu.isOpen; },
  };
}
