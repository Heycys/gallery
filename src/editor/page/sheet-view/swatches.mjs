import { RINGS } from "../../../shared/colors.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { SHEET_COLORS } from "../../../shared/sheet-colors.mjs";
import { closeMenu } from "../data-view/cards.mjs";
import { tooltip } from "../tooltip.mjs";
import { addStyle, element } from "../ui.mjs";
import { groundColour, inkColour } from "./colours.mjs";

// 字色 › and 底色 › of the menu of a workbook's cells (./looks.mjs; docs/folders.md "Editing a workbook", "A look"): none of its own (自动,
// 无) as a row, then the eight there are to choose from (src/shared/sheet-colors.mjs) as swatches four to a line, drawn as Gallery's
// colour pickers draw theirs (block-menu/colors.mjs) and each as the page will show it: a ground dark on a dark page, the words of one that
// reads there. The cell's own is ringed; a colour the file has that is none of the eight leaves none ringed. Each says its name in a tooltip.

const COLUMNS = 4;
const STYLE = `
  .ge-pop .sv-swatches { display: grid; grid-template-columns: repeat(${COLUMNS}, 30px); gap: 4px; padding: 4px 6px; }
  .ge-pop .sv-swatch { display: block; width: 30px; height: 30px; padding: 2px; border: 0; border-radius: var(--ge-r-ctl); background: transparent; color: inherit; font: inherit; cursor: pointer; }
  .ge-pop .sv-swatch > span { display: flex; align-items: center; justify-content: center; box-sizing: border-box; width: 26px; height: 26px; border-radius: 6px;
    font-size: 16px; font-weight: 500; line-height: 1; box-shadow: inset 0 0 0 1px var(--sv-swatch-ring); }
  .ge-pop .sv-swatch:hover > span, .ge-pop .sv-swatch[data-active] > span { box-shadow: inset 0 0 0 2px var(--sv-swatch-ring); }
  .ge-pop .sv-swatch[aria-current="true"] > span { box-shadow: inset 0 0 0 2px var(--sv-swatch-strong); }
`;

/** The two rows: `now()` how the cells selected look ({ ink, ground }: six hex digits, "auto" or "none", null: another), `look(change)` that changed. */
export function colourRows({ now, look }) {
  // `name` "ink" or "ground", `none` what is said for none of them and how it is called.
  const row = (label, name, [none, words]) => ({
    label,
    icons: false,
    compact: true,
    submenu: () => {
      addStyle(STYLE);
      const own = now()[name];
      const cells = SHEET_COLORS.map((color) => {
        const current = own === color[name];
        const called = t(color.label);
        const [light, dark, strong, strongDark] = RINGS[color.name];
        const swatch = element("span", { text: name === "ink" ? "A" : "" });
        if (name === "ink") swatch.style.color = inkColour(null, color.ink);
        else swatch.style.background = groundColour(color.ground);
        const cell = element("button", { type: "button", class: "sv-swatch", "aria-label": called, "aria-current": String(current) }, swatch);
        cell.style.setProperty("--sv-swatch-ring", `light-dark(${light}, ${dark})`);
        cell.style.setProperty("--sv-swatch-strong", `light-dark(${strong}, ${strongDark})`);
        cell.addEventListener("mousedown", (event) => event.preventDefault()); // (the keys stay the cells')
        cell.addEventListener("click", () => {
          closeMenu();
          look({ [name]: color.name });
        });
        tooltip(cell, current ? t("{0}（当前）", called) : called);
        return cell;
      });
      return [
        { label: words, selected: own === none, run: () => look({ [name]: none }) },
        { node: element("div", { class: "sv-swatches", role: "group", "aria-label": label }, ...cells), cells, columns: COLUMNS },
      ];
    },
  });
  return [row(t("字色"), "ink", ["auto", t("自动")]), row(t("底色"), "ground", ["none", t("无")])];
}
