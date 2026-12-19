// A table's calculation row (a table's core: docs/render.md "A table's controls"): under each column what it works out of
// the records shown (./query.mjs calcKinds, calc), chosen by a click on its cell. The drawing lays the row out; these are a
// cell's words and its menu.
import { h, kids } from "./dom.mjs";
import { icon } from "./icons.mjs";
import { item, pop, sep } from "./menu.mjs";
import { calcKinds, calcLabel } from "./query.mjs";
import { say } from "./words.mjs";

/** Whether `kind` works anything out (none, or "none": the cell says 计算). */
export const calcOn = (kind) => Boolean(kind) && kind !== "none";

/** What a calculation cell holds: what it works out (`kind`) and its value, or 计算 where it works out nothing. */
export const calcWords = (kind, value) => (calcOn(kind) ? [h("span", { class: "calc-k" }, calcLabel(kind)), h("span", { class: "num" }, value)] : [h("span", { class: "calc-ph" }, say("计算"), icon("chevronDown", 11))]);

/** The menu of what column `column`'s cell works out, over `anchor` in `layer`: `current` checked, `choose(kind)` as one is picked. */
export function calcMenu(layer, anchor, column, current, choose) {
  pop(layer, anchor, {
    width: 180,
    placement: "top",
    build: (node, api) => {
      calcKinds(column).forEach((group, at) => {
        if (at > 0) node.append(sep());
        node.append(...kids(...group.map((kind) => item({ label: calcLabel(kind), checked: (current() || "none") === kind, onClick: () => { choose(kind); api.close(); } }))));
      });
    },
  });
}
