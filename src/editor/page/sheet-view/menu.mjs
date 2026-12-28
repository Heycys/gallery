import { t } from "../../../shared/i18n/index.mjs";
import { openMenu } from "../data-view/cards.mjs";
import { keySaid, takeMenu } from "../own-menu.mjs";
import { lookRows } from "./looks.mjs";
import { colourRows } from "./swatches.mjs";

// The menu of a workbook's cells (docs/folders.md "Editing a workbook"): a right press on the cells, the letters or the numbers, the
// menu key, Shift+F10 (Shift with the right button the browser's own): 剪切, 复制, 粘贴, 清除内容, 加粗, 斜体, 字色, 底色, 对齐, 数字格式 (./looks.mjs),
// Gallery's menu card, each with its key. A workbook that is read only: 复制 alone, nothing gray. A press outside the selection selects what is under it first.
//   `controls` { select(point) (what is under it selected), box() (the cell the keys are at, for the keyboard), editable(), focus(),
//   copy(), cut(), paste(data), clear(), look(change), lookNow() }, `notice(words)`.

// What the clipboard holds, as a paste's DataTransfer gives it (its table and its words); null where the browser does not say.
async function clipboardNow() {
  try {
    const kinds = {};
    for (const item of await navigator.clipboard.read()) {
      for (const type of ["text/plain", "text/html"]) if (item.types.includes(type)) kinds[type] = await (await item.getType(type)).text();
    }
    return { types: Object.keys(kinds), getData: (type) => kinds[type] ?? "" };
  } catch {}
  try {
    const text = await navigator.clipboard.readText();
    return { types: ["text/plain"], getData: (type) => (type === "text/plain" ? text : "") };
  } catch {
    return null;
  }
}

export function createSheetMenu({ element, controls, notice }) {
  async function paste() {
    controls.focus();
    const data = await clipboardNow();
    if (!data) return void notice(t("浏览器没让网页读剪贴板，按 {0} 粘贴", keySaid("mod+v")));
    controls.paste(data);
  }
  takeMenu(element, {
    open: ({ point }) => {
      if (point && !controls.select({ clientX: point.left, clientY: point.top })) return;
      const at = point ?? controls.box();
      if (!at) return;
      const copy = { label: t("复制"), hint: keySaid("mod+c"), run: controls.copy };
      const items = controls.editable() ? [
        { label: t("剪切"), hint: keySaid("mod+x"), run: controls.cut },
        copy,
        { label: t("粘贴"), hint: keySaid("mod+v"), run: () => void paste() },
        { separator: true },
        { label: t("清除内容"), hint: "Del", run: controls.clear },
        { separator: true },
        ...lookRows({ now: controls.lookNow, look: controls.look, colours: colourRows }),
      ] : [copy];
      void openMenu(at, items, { label: t("单元格的菜单"), icons: false, gap: 2 });
    },
  });
}
