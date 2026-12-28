import { t, told } from "../../../shared/i18n/index.mjs";
import { freeSheetName, sheetNameProblem, sheetNameSaid } from "../../../shared/sheet-names.mjs";
import { imeKey } from "../../../shared/type-catch.mjs";
import { createSaid } from "./field.mjs";

// A sheet put into the workbook from its tabs, or called another name there (docs/folders.md "Editing a workbook", "A sheet more", "A
// sheet's name"; ./tabs.mjs draws them): a plus after the last tab. Pressed, a tab stands there with a free name in it, all of it selected, to be typed over:
//   - Enter makes it (`make`, the sheet shown once it is there), Esc nothing. The focus gone elsewhere: a name nobody touched is let go
//     of, for another one a sheet is made and the reader stays where they went (the window gone from alone: it waits);
//   - a name Excel takes none of is said why, over the tab, and the field stays: at once as a letter no name has is typed, else at Enter;
//   - refused by the server later, the name comes back here to be changed (`open(name, why)`): it is never lost.
// Between Enter and the file it is a gray tab (`adding`), the top bar's mark saying what holds it where something does.
// A sheet's own tab (`rename`: pressed twice, 重命名) is typed over the same way where it stands: its words are the field's, to the pixel, and
// it is as wide as it was till they are others; a name nobody changed is let go of. A workbook whose sheets keep their names: why, over the tab.

const PLUS_ICON = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M10 4.5v11M4.5 10h11"/></svg>';
/** Said as they are typed; the others (none yet, one there is) come and go as a name grows. */
const AT_ONCE = new Set(["characters", "long"]);

/**
 * `root` where its sentence is put; `sheets()` the workbook's sheets, the hidden ones too, each { name (the file's), called (what it is to
 * be) }; `adding()` the names of those on their way to the file; `may()` whether one may be put in, `fixed()` why none may be renamed, or
 * null; `make(name, { shown })` (whether it is gone to); `call(sheet, name)` that sheet called so; `tab(index)` a sheet's tab; `opening()` as the
 * field opens, `closed()` as it is done by a key (the focus is the caller's again); `drawn()` the tabs to be drawn anew.
 */
export function createNewTab({ root, sheets, adding, may, fixed, make, call, tab, opening, closed, drawn }) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "sv-add";
  button.setAttribute("aria-label", t("新建工作表"));
  button.title = t("新建工作表");
  button.innerHTML = PLUS_ICON;
  let naming = null; // { node, field, given (the words it opened with), proposed, of (the sheet it is the name of, or null: one more) }
  let under = -1; // the tab a sentence is said over, where none is being named
  const indexOf = (name) => sheets().findIndex((sheet) => sheet.name === name);
  let said = null; // the sentence over it, made as the first is said
  const say = (words) => {
    said ??= createSaid({ root, areaNow: () => ({ top: 0, bottom: 0 }), boxNow: () => (naming?.node ?? tab(under))?.getBoundingClientRect() ?? null });
    said.say(words);
  };
  const taken = () => [...sheets().filter(({ name }) => name !== naming?.of).map(({ called }) => called), ...adding()];
  const sentenceOf = (problem, name) => told(sheetNameSaid(problem, name, taken()));

  /** Sheet `index`'s name to be typed over. */
  function rename(index, words = null, why = null) {
    const { name, called } = sheets()[index] ?? {};
    const its = tab(index);
    if (!its) return;
    if (naming?.of !== name) leave();
    if (!naming && fixed()) {
      under = index;
      return void say(fixed());
    }
    open(words ?? called, why, { of: name, called, its });
  }
  function open(words = null, why = null, { of = null, called = null, its = null } = {}) {
    if (naming) return void naming.field.focus();
    opening();
    const node = document.createElement("span");
    node.className = "sv-tab sv-naming";
    if (its) {
      node.style.width = `${its.getBoundingClientRect().width}px`; // (till its words are others)
      node.classList.toggle("shown", its.getAttribute("aria-selected") === "true");
    }
    node.addEventListener("contextmenu", (event) => event.stopPropagation()); // (the field's own: the browser's, its 粘贴 in it)
    const field = document.createElement("input");
    field.type = "text";
    field.spellcheck = false;
    field.maxLength = 255;
    field.setAttribute("aria-label", of === null ? t("新工作表的名字") : t("工作表的名字"));
    for (const name of ["autocomplete", "autocapitalize", "autocorrect"]) field.setAttribute(name, "off");
    node.append(field);
    field.value = words ?? freeSheetName(taken());
    naming = { node, field, given: called ?? field.value, proposed: words === null, of };
    const wide = () => (node.dataset.words = field.value || " ");
    wide();
    field.addEventListener("input", (event) => {
      node.style.width = "";
      wide();
      said?.hide();
      if (event.isComposing) return;
      const problem = sheetNameProblem(field.value.trim(), taken());
      if (AT_ONCE.has(problem)) say(sentenceOf(problem, field.value));
    });
    field.addEventListener("keydown", (event) => {
      if (imeKey(event) || (event.key !== "Enter" && event.key !== "Escape")) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Enter" && !(of !== null && same()) && !done(true)) return;
      close();
      closed();
    });
    field.addEventListener("blur", () => {
      if (naming?.field === field && document.hasFocus()) leave();
    });
    if (its) its.replaceWith(node); // (in its very place: nothing beside it moves)
    drawn();
    field.focus({ preventScroll: true });
    field.select();
    field.scrollLeft = 0;
    if (why) say(why);
  }
  const same = () => naming.field.value.trim() === naming.given.trim();
  // The reader goes elsewhere: a name that is another is taken.
  function leave() {
    if (naming && (same() ? naming.proposed || naming.of !== null : done(false))) close();
  }
  // The name taken: whether it is one (else why not is said).
  function done(shown) {
    const name = naming.field.value.trim();
    const problem = sheetNameProblem(name, taken());
    if (problem) {
      say(sentenceOf(problem, name));
      return false;
    }
    const { of } = naming;
    close();
    if (of === null) make(name, { shown });
    else call(of, name);
    return true;
  }
  function close() {
    if (!naming) return;
    const { node } = naming;
    naming = null;
    node.remove();
    said?.hide();
    drawn();
  }

  button.addEventListener("mousedown", (event) => event.preventDefault()); // the focus stays on the grid
  button.addEventListener("click", () => {
    leave();
    open();
  });
  return {
    button,
    /** The tab being named, or null. */
    get naming() {
      return naming?.node ?? null;
    },
    /** The sheet it is the name of (its place), or -1: one more. */
    get index() {
      return naming && naming.of !== null ? indexOf(naming.of) : -1;
    },
    may,
    open,
    rename,
    leave,
    /** Sheet `from` is called `to` in the file. */
    renamed(from, to) {
      if (naming?.of === from) naming.of = to;
    },
    /** The gray tabs of the names on their way. */
    tabs: () => adding().map((name) => {
      const tab = document.createElement("span");
      tab.className = "sv-tab sv-coming";
      tab.title = name;
      const words = document.createElement("span");
      words.textContent = name;
      tab.append(words);
      return tab;
    }),
    place: () => said?.place(),
  };
}
