import { useHost } from "../../../shared/grid/host.mjs";
import { EN as CORE_EN } from "../../../shared/grid/words.mjs";
import { kitLanguage } from "../words.js";
import { EN } from "./words-en.js";

// A database's words (its menus, its buttons, its hints), in Chinese and English: the drawing says each
// in Chinese, w("…"), and reads it in the language the kit speaks on the page (../words.js kitLanguage:
// the UI's while Gallery shows it, else the page's lang). {0}, {1}… are filled in from what follows; an
// English word a count changes is a function of the values (1 record, 2 records). The words a table's core
// says too (src/shared/grid/words.mjs: its menus, its editors, its values) are its English. tests/unit/database.mjs
// holds every word said to have its English, and every English to be said.

/** The language the drawing speaks: "zh" or "en". */
export const language = () => kitLanguage();

// The table's core (src/shared/grid/) speaks as the kit does and shows its tips as the kit's (data-doc-tip, the runtime's).
useHost({
  language,
  tip: (node, words) => {
    if (words === null) node.removeAttribute("data-doc-tip");
    else if (node.getAttribute("data-doc-tip") !== words) node.setAttribute("data-doc-tip", words);
  },
});

/** A word in the page's language, its {0}, {1}… filled with `values`. */
export function w(text, ...values) {
  const english = language() === "en" ? EN[text] ?? CORE_EN[text] : undefined;
  const said = typeof english === "function" ? english(...values) : english ?? text;
  return values.length === 0 ? said : said.replace(/\{(\d+)\}/g, (whole, index) => (index < values.length ? String(values[index]) : whole));
}
