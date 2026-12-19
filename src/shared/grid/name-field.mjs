// A column's name typed (a table's core: docs/render.md "A table's core"): where its header or its label in a record's
// details stands (headNameInput), or in a field of a menu (nameField). `grid`, the table's host (./column-menu.mjs says
// what it gives): its columns read by byId and columns(), the name written by setColumn(id, patch, merge), flush().
import { composing, h } from "./dom.mjs";
import { tip } from "./host.mjs";
import { typeIcon } from "./icons.mjs";
import { field } from "./menu.mjs";
import { wordsField } from "./words-field.mjs";
import { say } from "./words.mjs";

/**
 * A column's name typed where its header (or its label in a record's details) stands: its own words made
 * editable (./words-field.mjs), so neither the words nor what follows them move as it opens. `typed` (a database's): written a
 * character at a time (one step of undo), and left empty, or with another column's name, it goes back to the name it had as it
 * opened. Not `typed` (a data file's, whose every write is one to its file): written once, as Enter ends it or it is left
 * (`end()`), nothing where it is empty, another column's name or the name it had, and nothing at all where it is given up
 * (`end({ keep: false })`: Esc). `onEnter()` when Enter ends it. Returns { element, input, end({ keep }) }.
 */
export function headNameInput(grid, prop, { onEnter, typed = true }) {
  const orig = prop.name;
  const { element, input } = wordsField(orig, { label: say("属性名称") });
  const merge = `rename-${prop.id}`;
  const taken = (name) => grid.columns().some((each) => each.name === name && each.id !== prop.id);
  const markTaken = () => {
    const name = input.value.trim();
    const bad = Boolean(name) && taken(name);
    input.classList.toggle("bad", bad);
    tip(input, bad ? say("已经有一个叫“{0}”的属性了", name) : null);
  };
  const rename = () => {
    const name = input.value.trim();
    const now = grid.byId[prop.id];
    if (name && now && name !== now.name && !taken(name)) grid.setColumn(prop.id, { name }, merge);
  };
  // Written once (not `typed`): what the field holds where it is a name of its own and not the one it had.
  let written = false;
  const writeOnce = () => {
    if (written) return;
    written = true;
    const name = input.value.trim();
    if (name && name !== orig && !taken(name) && grid.byId[prop.id]) grid.setColumn(prop.id, { name });
  };
  input.addEventListener("input", (event) => {
    // Written a character at a time; what an input method is still composing, once it is chosen (and left as the
    // input method has it until then).
    markTaken();
    if (typed && !event.isComposing) rename();
  });
  input.addEventListener("compositionend", () => {
    markTaken();
    if (typed) rename();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !composing(event)) {
      event.preventDefault();
      if (!typed) writeOnce();
      onEnter?.();
    }
  });
  let ended = false;
  return {
    element,
    input,
    end({ keep = true } = {}) {
      if (ended) return;
      ended = true;
      if (!typed) {
        if (keep) writeOnce();
        written = true;
        grid.flush();
        return;
      }
      const name = input.value.trim();
      if ((!name || taken(name)) && grid.byId[prop.id]?.name !== orig) grid.setColumn(prop.id, { name: orig }, merge);
      grid.flush();
    },
  };
}

/** A column's name in a field of a menu: saved as the field is left or Enter pressed (one step); left empty or as another column's name, nothing is written. */
export function nameField(grid, prop, { onEnter, focus = true } = {}) {
  const { wrap, input } = field({ icon: typeIcon(prop.type, 16), value: prop.name, placeholder: say("属性名称") });
  input.dataset.field = "name";
  const error = h("div", { class: "input-error", hidden: true });
  const taken = () => {
    const name = input.value.trim();
    return name !== prop.name && grid.columns().some((each) => each.name === name && each.id !== prop.id);
  };
  const save = () => {
    const name = input.value.trim();
    const now = grid.byId[prop.id];
    if (!name || !now || name === now.name || taken()) return;
    grid.setColumn(prop.id, { name });
  };
  input.addEventListener("input", () => {
    error.hidden = !taken();
    error.textContent = say("已经有一个叫“{0}”的属性了", input.value.trim());
  });
  input.addEventListener("blur", save);
  input.addEventListener("focus", () => input.select());
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !composing(event)) {
      save();
      onEnter?.();
    }
  });
  if (focus) input.focus({ preventScroll: true });
  return h("div", null, h("div", { class: "menu-pad" }, wrap), error);
}
