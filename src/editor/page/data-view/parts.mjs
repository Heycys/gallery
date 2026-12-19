// The table's parts, as index.mjs loadParts sets them up: the page's host of the core (grid-host.mjs), the cells by kind
// (cell-kinds.mjs), the header (column-head.mjs), the calculation row (calc-foot.mjs), 表格设置 (table-settings.mjs), a
// filter's card (filter-card.mjs), the file's structure changed from the table (structure.mjs), the table's controls
// (grid-control.mjs), the formula columns (formula-column.mjs). Put in parts-slot.mjs as they are loaded.
import * as calcs from "./calc-foot.mjs";
import * as kindsOf from "./cell-kinds.mjs";
import * as heads from "./column-head.mjs";
import * as controlsOf from "./grid-control.mjs";
import * as filterCards from "./filter-card.mjs";
import * as formulas from "./formula-column.mjs";
import * as hosts from "./grid-host.mjs";
import { slot } from "./parts-slot.mjs";
import * as structures from "./structure.mjs";
import * as settings from "./table-settings.mjs";

export const PARTS = { hosts, kindsOf, heads, calcs, settings, filterCards, structures, controlsOf, formulas };
slot.parts = PARTS;
