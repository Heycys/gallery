// The text surface's find bar (docs/folders.md "Plain text" "The find bar"):
// CodeMirror's search panel drawn Gallery's way, the work behind it CodeMirror's own (its query, its commands, its keys). What the
// reader asked of the stock panel (2026-12-13): 上一个 and 下一个 as icon buttons (an arrow up and an arrow down), no 全部 button (every
// match is marked as strongly as 全部 marked them: src/editor/surface/index.mjs LOOK), 替换为 in the replace field, no blue line
// round the fields. Asked again the same night ("为什么上下箭头按钮，还有什么替换的按钮左右间距要这么大？然后都挤到第二行了"): one row,
// the buttons close together. What to find, with its three switches inside its field the way a code editor's find has them (Aa, ab,
// .*, each named in words for a pointer resting on it and a screen reader), the two arrows side by side, then what to put in its place
// and the two ways to put it; the second group goes under the first only when the pane is too narrow for both. The query is taken from a field as it is typed (an input method's words or a
// paste make no key event: the stock panel waited for the next one), and the arrows are Gallery's own (src/shared/ui-icons.mjs arrowUp
// and arrowDown, the data viewer's sort draws them too, and a database over the whole page drew its way back, arrowLeft, until 2026-12-17: the user's of
// 2026-12-14, one drawing for the three, 箭头的<>设计大一点), 18px in their 28px buttons, a line of 1.25px as the kit's icons show it.
//
// The panel CodeMirror shows is `createPanel` of `search({ top: true })`; `searchPanelOpen`, `openSearchPanel` and `closeSearchPanel`
// work on it as on the stock one (a main field marked `main-field` is where focus goes).

import { closeSearchPanel, findNext, findPrevious, getSearchQuery, replaceAll, replaceNext, SearchQuery, setSearchQuery } from "@codemirror/search";
import { runScopeHandlers } from "@codemirror/view";
import { UI_ICONS } from "../../shared/ui-icons.mjs";

const SVG = "http://www.w3.org/2000/svg";
// The arrows: the way back to the match before and the way on to the one after.
const ARROWS = { previous: "arrowUp", next: "arrowDown" };
const ARROW_SIZE = 18; // px (.cm-search-arrow, the surface's theme)

function arrow(name) {
  const { box, body } = UI_ICONS[name];
  const svg = document.createElementNS(SVG, "svg");
  for (const [key, value] of Object.entries({ viewBox: `0 0 ${box} ${box}`, fill: "none", stroke: "currentColor", "stroke-width": String((1.25 * box) / ARROW_SIZE), "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: "cm-search-arrow" })) svg.setAttribute(key, value);
  svg.innerHTML = body;
  return svg;
}
// An element of `tag` with `props` (an `on…` one a listener, the rest attributes) and `children`.
function elt(tag, props, children = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (name.startsWith("on")) node.addEventListener(name.slice(2).toLowerCase(), value);
    else if (value === true) node.setAttribute(name, "");
    else if (value !== false && value != null) node.setAttribute(name, String(value));
  }
  node.append(...children);
  return node;
}

class FindPanel {
  constructor(view) {
    this.view = view;
    const phrase = (words) => view.state.phrase(words);
    const query = (this.query = getSearchQuery(view.state));
    this.commit = this.commit.bind(this);
    const field = (name, value, words, main = false) => elt("input", { type: "text", class: "cm-textfield", name, form: "", value, placeholder: phrase(words), "aria-label": phrase(words), autocomplete: "off", spellcheck: "false", "main-field": main ? "true" : null, onchange: this.commit, oninput: (event) => { if (!event.isComposing) this.commit(); }, oncompositionend: this.commit, onkeyup: this.commit });
    // A switch: a small button inside the find field, pressed while it is on (aria-pressed).
    const toggle = (name, checked, words, mark) => elt("button", { type: "button", class: "cm-search-toggle", name, "aria-pressed": String(Boolean(checked)), "aria-label": phrase(words), title: phrase(words), onclick: (event) => { const node = event.currentTarget; node.setAttribute("aria-pressed", String(node.getAttribute("aria-pressed") !== "true")); this.commit(); } }, [elt("span", { class: `cm-search-mark cm-search-mark-${name}`, "aria-hidden": "true" }, [mark])]);
    const button = (name, onclick, content, props = {}) => elt("button", { class: "cm-button", name, onclick, type: "button", ...props }, content);
    const arrowButton = (name, words, icon, run) => button(name, () => run(view), [arrow(icon)], { "aria-label": phrase(words), title: phrase(words) });
    this.searchField = field("search", query.search, "Find", true);
    this.replaceField = field("replace", query.replace, "Replace");
    this.caseField = toggle("case", query.caseSensitive, "match case", "Aa");
    this.wordField = toggle("word", query.wholeWord, "by word", "ab");
    this.reField = toggle("re", query.regexp, "regexp", ".*");
    const groups = [
      elt("div", { class: "cm-search-group" }, [
        elt("div", { class: "cm-search-box" }, [this.searchField, this.caseField, this.wordField, this.reField]),
        elt("div", { class: "cm-search-arrows" }, [
          arrowButton("prev", "previous", ARROWS.previous, findPrevious),
          arrowButton("next", "next", ARROWS.next, findNext),
        ]),
      ]),
    ];
    // A read only text is searched, never replaced in.
    if (!view.state.readOnly) {
      groups.push(elt("div", { class: "cm-search-group" }, [
        this.replaceField,
        button("replace", () => replaceNext(view), [phrase("replace")]),
        button("replaceAll", () => replaceAll(view), [phrase("replace all")]),
      ]));
    }
    this.dom = elt("div", { class: "cm-search", onkeydown: (event) => this.keydown(event) }, [
      elt("div", { class: "cm-search-row" }, groups),
      elt("button", { name: "close", class: "cm-search-close", type: "button", onclick: () => closeSearchPanel(view), "aria-label": phrase("close"), title: phrase("close") }, ["×"]),
    ]);
  }

  /** The query the fields hold, taken into the editor's search state when it is another than the one it has. */
  commit() {
    const on = (node) => node.getAttribute("aria-pressed") === "true";
    const query = new SearchQuery({ search: this.searchField.value, caseSensitive: on(this.caseField), regexp: on(this.reField), wholeWord: on(this.wordField), replace: this.replaceField.value });
    if (query.eq(this.query)) return;
    this.query = query;
    this.view.dispatch({ effects: setSearchQuery.of(query) });
  }

  keydown(event) {
    if (runScopeHandlers(this.view, event, "search-panel")) event.preventDefault();
    else if (event.key === "Enter" && event.target === this.searchField) {
      event.preventDefault();
      (event.shiftKey ? findPrevious : findNext)(this.view);
    } else if (event.key === "Enter" && event.target === this.replaceField) {
      event.preventDefault();
      replaceNext(this.view);
    }
  }

  // A query set from outside (the selected word Ctrl+F opens with, another page of the same search) shown in the fields.
  update(update) {
    for (const transaction of update.transactions) {
      for (const effect of transaction.effects) {
        if (effect.is(setSearchQuery) && !effect.value.eq(this.query)) {
          const query = (this.query = effect.value);
          this.searchField.value = query.search;
          this.replaceField.value = query.replace;
          this.caseField.setAttribute("aria-pressed", String(query.caseSensitive));
          this.reField.setAttribute("aria-pressed", String(query.regexp));
          this.wordField.setAttribute("aria-pressed", String(query.wholeWord));
        }
      }
    }
  }

  mount() {
    this.searchField.focus();
    this.searchField.select();
  }

  get pos() {
    return 80;
  }

  get top() {
    return true;
  }
}

/** `createPanel` of the surface's `search(…)`: the find bar. */
export const createFindPanel = (view) => new FindPanel(view);
