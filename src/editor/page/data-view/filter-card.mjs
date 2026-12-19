// A filter's card (its chip pressed, or a filter just put: 筛选 of the top bar or of a column's menu): its column, how it
// compares (by its column's kind, src/server/folder-data.mjs passes: a number's and a date's by their values, a status's by
// its options), what it compares with — words typed (300 ms quiet), a day picked from the table core's month (its card
// over this one: a press in it leaves this one open), a status's option picked from its pills — and 删除筛选. A filter
// left with nothing to compare with goes as its card closes (the database's way). Moved out of index.mjs (addFilter,
// filterCard) in U6 of the table plan.
import { datePanel } from "../../../shared/grid/editors.mjs";
import { item, pop } from "../../../shared/grid/menu.mjs";
import { friendlyDate, normalizeDate } from "../../../shared/grid/types.mjs";
import { pill } from "../../../shared/grid/values.mjs";
import { optionNamed } from "../../../shared/grid/types.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { closeCard, openCard, openMenu, placeCard } from "./cards.mjs";
import { ICONS } from "./icons.mjs";
import { el } from "./tree.mjs";

/** How a column of kind `type` is compared (src/server/folder-data.mjs OPS, as many as the kind has). */
export function opsOf(type) {
  if (type === "number") return ["is", "is-not", "gt", "lt", "empty", "not-empty"];
  if (type === "date") return ["is", "lt", "gt", "empty", "not-empty"];
  if (type === "select") return ["is", "is-not", "empty", "not-empty"];
  return ["contains", "not-contains", "is", "is-not", "empty", "not-empty", "gt", "lt"];
}
/** A new filter's comparison of a column of kind `type`. */
export const firstOp = (type) => (type === "number" || type === "date" || type === "select" ? "is" : "contains");

/**
 * The cards of the page whose `ctx` gives: host (grid-host.mjs's), spec() (the rows' sort, filters, search), setSpec(spec,
 * how), keepSpec(spec) (taken without asking: a filter not done yet), drawChips(), layout(), chips (their row), columns()
 * (every column), propOf(column), opSaid(op, type), takesValue(op). Returns { add(column), open(chip, at) }.
 */
export function createFilterCard(ctx) {
  const typeOf = (key) => {
    const column = ctx.columns().find((each) => String(each.key) === String(key));
    return column ? ctx.propOf(column) : null;
  };

  function add(column) {
    const prop = ctx.propOf(column);
    const filters = [...ctx.spec().filters, { col: column.key, op: firstOp(prop.type === "value" ? "text" : prop.type), value: "" }];
    ctx.keepSpec({ ...ctx.spec(), filters });
    ctx.drawChips();
    ctx.layout();
    const chip = ctx.chips.querySelectorAll('[data-chip="filter"]')[filters.length - 1];
    if (chip) open(chip, filters.length - 1);
  }

  function open(chip, at) {
    const filter = ctx.spec().filters[at];
    if (!filter) return;
    const all = ctx.columns();
    let timer = 0;
    let picker = null; // the core's card over this one (a day, a status's options)
    const now = () => ctx.spec().filters[at];
    const change = (next, soon = false) => {
      const filters = ctx.spec().filters.slice();
      filters[at] = { ...filters[at], ...next };
      clearTimeout(timer);
      const run = () => ctx.setSpec({ ...ctx.spec(), filters }, { card: at });
      ctx.keepSpec({ ...ctx.spec(), filters });
      if (soon) run();
      else timer = setTimeout(run, 300);
    };
    openCard(chip, (card) => {
      const row = el("div", "dv-card-row");
      const columnPick = el("button", "dv-pick");
      columnPick.type = "button";
      const columnWords = el("span", "", all.find((column) => String(column.key) === String(filter.col))?.name ?? "");
      columnPick.append(columnWords);
      columnPick.insertAdjacentHTML("beforeend", ICONS.open);
      const opPick = el("button", "dv-pick");
      opPick.type = "button";
      const opWords = el("span", "");
      opPick.append(opWords);
      opPick.insertAdjacentHTML("beforeend", ICONS.open);
      row.append(columnPick, opPick);
      const value = el("div", "dv-filter-value");
      const foot = el("div", "dv-card-foot");
      const remove = el("button", "dv-remove");
      remove.type = "button";
      remove.insertAdjacentHTML("afterbegin", ICONS.trash);
      remove.append(document.createTextNode(t("删除筛选")));
      foot.append(remove);
      card.append(row, value, foot);

      // What it compares with, as its column's kind takes it.
      let field = null;
      const drawValue = (focus = false) => {
        picker?.close("replaced");
        const prop = typeOf(now().col);
        const type = prop?.type ?? "text";
        opWords.textContent = ctx.opSaid(now().op, type);
        value.replaceChildren();
        field = null;
        value.hidden = !ctx.takesValue(now().op);
        if (value.hidden) return;
        if (type === "date" || type === "select") {
          const pick = el("button", "dv-pick dv-value-pick dv-core");
          pick.type = "button";
          const words = el("span", "dv-pick-words");
          const said = () => {
            const given = now().value;
            words.replaceChildren();
            if (!given) words.append(el("span", "dv-pick-none", type === "date" ? t("选择日期…") : t("选择选项…")));
            else if (type === "date") words.textContent = friendlyDate(normalizeDate(given) ?? given);
            else words.append(pill(optionNamed(prop.options ?? [], given) ?? null, given));
          };
          said();
          pick.append(words);
          pick.insertAdjacentHTML("beforeend", ICONS.open);
          value.append(pick);
          pick.addEventListener("click", () => {
            if (picker) return void picker.close("toggle");
            pick.setAttribute("aria-expanded", "true");
            picker = pop(ctx.host.layer, pick, {
              width: type === "date" ? 252 : 220,
              cls: type === "date" ? "dv-filter-date" : "",
              onClose: () => {
                picker = null;
                pick.removeAttribute("aria-expanded");
              },
              build: (node, api) => {
                if (type === "date") {
                  const panel = datePanel({
                    value: normalizeDate(now().value ?? "") ?? null,
                    raw: now().value ? friendlyDate(normalizeDate(now().value) ?? now().value) : "",
                    allowClear: true,
                    onPick: (day) => {
                      change({ value: day ?? "" }, true);
                      said();
                      api.close("picked");
                    },
                  });
                  node.append(panel.element);
                  requestAnimationFrame(() => panel.focus?.());
                } else {
                  const options = prop.options ?? [];
                  if (!options.length) node.append(el("div", "menu-empty", t("这一列还没有选项")));
                  for (const option of options) {
                    node.append(item({
                      label: pill(option),
                      checked: now().value === option.name,
                      onClick: () => {
                        change({ value: option.name }, true);
                        said();
                        api.close("picked");
                      },
                    }));
                  }
                }
              },
            });
          });
          if (focus) requestAnimationFrame(() => pick.click());
          return;
        }
        field = el("input", "dv-field");
        field.value = now().value;
        field.placeholder = t("输入值…");
        value.append(field);
        field.addEventListener("input", () => change({ value: field.value }));
        field.addEventListener("keydown", (event) => {
          event.stopPropagation();
          if (event.key === "Enter") {
            change({ value: field.value }, true);
            closeCard();
          } else if (event.key === "Escape") {
            event.preventDefault();
            closeCard();
          }
        });
        if (focus) requestAnimationFrame(() => field?.focus());
      };
      drawValue(true);

      columnPick.addEventListener("click", () => openMenu(columnPick, all.map((column) => ({
        label: column.name, current: String(column.key) === String(now()?.col),
        run: () => {
          columnWords.textContent = column.name;
          const before = typeOf(now().col)?.type ?? "text";
          const type = ctx.propOf(column).type;
          // Another kind: its comparisons and its values are others (one it has kept, else its first).
          const keep = type === before || (type !== "date" && type !== "select" && before !== "date" && before !== "select");
          const op = opsOf(type).includes(now().op) ? now().op : firstOp(type);
          change({ col: column.key, op, ...(keep ? {} : { value: "" }) }, true);
          drawValue(true);
          placeCard();
        },
      })), { label: t("选择列") }));
      opPick.addEventListener("click", () => {
        const type = typeOf(now().col)?.type ?? "text";
        openMenu(opPick, opsOf(type).map((op) => ({
          label: ctx.opSaid(op, type), current: op === now()?.op,
          run: () => {
            change({ op }, true);
            drawValue(true);
            placeCard();
          },
        })), { label: t("条件") });
      });
      remove.addEventListener("click", () => {
        clearTimeout(timer);
        closeCard();
        ctx.setSpec({ ...ctx.spec(), filters: ctx.spec().filters.filter((_, index) => index !== at) });
      });
    }, {
      onClose: () => {
        clearTimeout(timer);
        picker?.close("outside");
        // A filter left with no value filters nothing: it goes (the database's way); what it holds is asked for.
        const filters = ctx.spec().filters.filter((each) => !ctx.takesValue(each.op) || each.value !== "");
        ctx.setSpec({ ...ctx.spec(), filters });
      },
    });
  }

  return { add, open };
}
