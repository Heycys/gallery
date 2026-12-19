import { CARD, RAIL, TEXT_MOST } from "../../../shared/annotations.mjs";
import { Z } from "../../../shared/layers.mjs";
import { ICONS } from "../menu.mjs";
import { tooltip } from "../tooltip.mjs";
import { MARKS_OUT, element, still, textButton } from "../ui.mjs";
import { t } from "../../../shared/i18n/index.mjs";

// What 批注 draws on the page (docs/editor.md "Annotations"), in a layer of its own at the page's
// origin (it scrolls with the page natively; for a record's body, one in its details: index.mjs
// drawSurfaces), level `note` (shared/layers.mjs): with room, a card of
// each annotation right of the column (data-margin on the layer); with none, the marker of each in the
// column's right gutter and the card of the one shown by its words or blocks; and a block anchor's bar.
// A resolved one (已完成) has none of them, nor a mark on its words, but while it is in front (the list's row: index.mjs tucked;
// the user's 2026-12-17: “都已经完成了还显示这个干嘛？只有用户在右上角的批注列表选项卡里面点击已完成的项后才有这个效果显示”).
// The words an anchor holds are marked by CSS highlights (no DOM change): ge-note, ge-note-hot for the one shown, ge-note-going
// for one whose check was just pressed, fading with its card (GOING); the blocks of the one shown are filled (fills.mjs).

// Our own drawing, on the editor's 20-unit grid: the speech bubble of components/icons.mjs filled, its
// two lines of text cut out: drawn by its fill alone (no stroke over it, which a translucent color
// would paint twice), as far out as the line version's stroke reaches, the cuts a line wide (SOLID_NOTE);
// the top bar's button is the same bubble in line (workbench components/icons.ts annotate).
const SOLID_NOTE = "M10 17.425A7.425 7.425 0 1 0 2.575 10v5.25a2.175 2.175 0 0 0 2.175 2.175zM7.5 8.325h5.5a.675 .675 0 1 1 0 1.35h-5.5a.675 .675 0 1 1 0-1.35zM7.5 11.325h3.5a.675 .675 0 1 1 0 1.35h-3.5a.675 .675 0 1 1 0-1.35z"; // the bubble filled for a 1.35 stroke, its lines cut out
const MARKER_ICON = `<svg viewBox="0 0 20 20" aria-hidden="true"><path fill-rule="evenodd" d="${SOLID_NOTE}"/></svg>`;

export const MARK = "ge-note";
export const HOT = "ge-note-hot";
export const GOING = "ge-note-going";
// What goes as 标为已完成 is pressed fades over this long: as 确认's marks do (ui.mjs MARKS_OUT, 160ms).
export const FADE = MARKS_OUT;

export const STYLE = `
  /* The words of one whose check was just pressed fade with its card: their mark the one shown's, times --ge-note-fade (1 to 0 on the
     element holding them alone, fadeGoing: never the whole page's styles worked out again for it). */
  @property --ge-note-fade { syntax: "<number>"; inherits: true; initial-value: 1; }
  ::highlight(${GOING}) { background-color: color-mix(in srgb, var(--ge-note-hot) calc(var(--ge-note-fade) * 100%), transparent); text-decoration: underline 2px color-mix(in srgb, var(--ge-note-hot-line) calc(var(--ge-note-fade) * 100%), transparent); }
  ::highlight(${MARK}) { background-color: var(--ge-note); text-decoration: underline 2px var(--ge-note-line); }
  ::highlight(${HOT}) { background-color: var(--ge-note-hot); text-decoration: underline 2px var(--ge-note-hot-line); }
  .ge-note-layer { position: absolute; left: 0; top: 0; width: 0; height: 0; overflow: visible; z-index: ${Z.note}; pointer-events: none;
    font: 14px/22px ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", Helvetica, Arial, sans-serif; }
  .ge-note-layer > * { position: absolute; left: 0; top: 0; }
  .ge-note-layer svg { display: block; fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; }
  .ge-note-marker { width: ${RAIL.marker}px; height: ${RAIL.marker}px; box-sizing: border-box; margin: 0; padding: 0; border: 0; border-radius: var(--ge-r-small); background: transparent; display: grid; place-items: center; color: var(--ge-ico2); cursor: pointer; pointer-events: auto; }
  .ge-note-marker svg { width: 18px; height: 18px; fill: currentColor; stroke: none; }
  .ge-note-marker[hidden], .ge-note-card[hidden] { display: none; }
  /* Under the workbench's list while it stays open (index.mjs listOver): put away, never half out at its edge. */
  .ge-note-marker[data-under], .ge-note-layer .ge-note-card[data-under] { visibility: hidden; }
  .ge-note-marker[data-hot] { background: var(--ge-hover); color: var(--ge-ico); }
  /* The card, where the format bar would stand: a popover as the bar is, as wide as ${RAIL.card}px or the column. Its face is what shows; the card itself stands still, so a face going left under the pointer keeps it. */
  .ge-note-card { z-index: 1; width: ${RAIL.card}px; box-sizing: border-box; color: var(--ge-tx); pointer-events: auto; cursor: text; }
  /* A card (look.mjs: 14px round, --ge-shadow-card), in the margin as over the text. */
  .ge-note-face { position: relative; box-sizing: border-box; padding: 8px 12px; border-radius: var(--ge-r-card); background: var(--ge-bg); box-shadow: var(--ge-shadow-card); }
  /* In the margin: at rest a hairline on the page's own background, a shade under the pointer, the one in front no line and a shadow. They stand 10px from the column, so none goes left of its place (5px or 20px, from 32px out, would reach the text). They move down once they have been laid out (data-moves), never on the first paint. */
  .ge-note-layer[data-margin] .ge-note-card { z-index: 0; }
  .ge-note-layer[data-margin] .ge-note-card[data-front] { z-index: 1; }
  .ge-note-layer[data-moves] .ge-note-card { transition: top 350ms ease; }
  .ge-note-layer[data-margin] .ge-note-face { padding: 7px 11px; border: 1px solid var(--ge-line); background: var(--doc-bg); box-shadow: none; transition: background-color 200ms ease, box-shadow 200ms ease, opacity 200ms ease; }
  .ge-note-layer[data-margin] .ge-note-card:hover .ge-note-face { background: var(--ge-note-shade); }
  .ge-note-layer[data-margin] .ge-note-card[data-front] .ge-note-face { border-color: transparent; background: var(--ge-bg); box-shadow: var(--ge-shadow-card); }
  .ge-note-layer[data-margin][data-pressed] .ge-note-card { pointer-events: none; }
  /* In the margin a card's delete and check stand only while they can be used: under the pointer, the keys in the card, the card in front; always where nothing hovers.
     The face's 1px line counted, each stands where a card's with none has it (7px in from its right and top, the check 26px further left, or
     22px further down: data-low). */
  .ge-note-layer[data-margin] .ge-note-delete { top: 6px; right: 6px; opacity: 0; transition: opacity 120ms ease; }
  .ge-note-layer[data-margin] .ge-note-tick { top: 6px; right: 32px; opacity: 0; transition: opacity 120ms ease; }
  .ge-note-layer[data-margin] .ge-note-card[data-low] .ge-note-tick { top: 28px; right: 6px; }
  .ge-note-layer[data-margin] .ge-note-card:is(:hover, :focus-within, [data-front]) :is(.ge-note-delete, .ge-note-tick) { opacity: 1; }
  @media (hover: none) { .ge-note-layer[data-margin] :is(.ge-note-delete, .ge-note-tick) { opacity: 1; } }
  .ge-note-layer[data-margin] .ge-note-card[data-last]::after { content: ""; position: absolute; top: 100%; left: 0; width: 1px; height: ${CARD.end}px; pointer-events: none; }
  @media (prefers-reduced-motion: reduce) {
    .ge-note-layer[data-moves] .ge-note-card, .ge-note-layer[data-margin] .ge-note-face, .ge-note-layer[data-margin] :is(.ge-note-delete, .ge-note-tick) { transition: none; }
  }
  .ge-note-card textarea { display: block; width: calc(100% - 28px); height: 22px; min-height: 22px; max-height: 220px; box-sizing: border-box; margin: 0; padding: 0; border: 0; outline: none; resize: none; overflow: hidden;
    background: transparent; color: inherit; font: inherit; line-height: 22px; white-space: pre-wrap; overflow-wrap: anywhere; cursor: text; }
  .ge-note-card textarea::placeholder { color: var(--ge-tx3); opacity: 1; }
  .ge-note-card[data-long] textarea { overflow-y: auto; scrollbar-width: thin; }
  .ge-note-card[data-long] textarea { --top: 0px; --end: 0px; -webkit-mask-image: linear-gradient(transparent, #000 var(--top), #000 calc(100% - var(--end)), transparent); mask-image: linear-gradient(transparent, #000 var(--top), #000 calc(100% - var(--end)), transparent); }
  .ge-note-card[data-long]:not([data-end]) textarea { --end: 28px; }
  .ge-note-card[data-long][data-top] textarea { --top: 28px; }
  /* Its delete button, on the field's first line, in the room the field leaves it. */
  .ge-note-delete { position: absolute; top: 7px; right: 7px; width: 24px; height: 24px; box-sizing: border-box; margin: 0; padding: 0; border: 0; border-radius: 6px; background: transparent; display: grid; place-items: center; color: var(--ge-ico3); cursor: pointer; }
  .ge-note-delete svg { width: 18px; height: 18px; pointer-events: none; }
  .ge-note-bar { width: 2px; border-radius: 1px; background: var(--ge-note-line); }
  /* Where it stands (W6, W7: one card for a plain page's notes and a document's, sayStand): 标为已完成, a check left of the delete,
     while it is open (the field narrower by that much); under the field 已完成 and 恢复为未处理 once resolved, or what the reader
     added sending one back (before 2026-12-16) on an open one. Its words two lines or more at that width (data-low: placeTick),
     the check under the delete, on the field's second line, and the field as wide as with none (the user's 2026-12-17: “如果有两行
     及以上的话就放到删除按钮的下面，这样文字的空间更大”), two lines tall at least: so it stays as the words go on. */
  .ge-note-card[data-tick]:not([data-low]) textarea { width: calc(100% - 54px); }
  .ge-note-card[data-low] textarea { min-height: 44px; }
  .ge-note-card[data-low] .ge-note-tick { top: 29px; right: 7px; }
  /* Its check pressed: it fades as one (fadeOut), under no pointer meanwhile. */
  .ge-note-card[data-going] { pointer-events: none; }
  .ge-note-tick { position: absolute; top: 7px; right: 33px; width: 24px; height: 24px; box-sizing: border-box; margin: 0; padding: 0; border: 0; border-radius: 6px; background: transparent; display: grid; place-items: center; color: var(--ge-ico3); cursor: pointer; }
  .ge-note-tick[hidden], .ge-note-stand[hidden] { display: none; }
  .ge-note-tick svg { display: block; width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
  .ge-note-stand { margin: 8px 0 -2px; color: var(--ge-tx2); font-size: 12px; line-height: 18px; }
  .ge-note-stand-head { display: flex; align-items: center; gap: 6px; color: var(--ge-tx); font-weight: 500; }
  .ge-note-stand-head::before { content: ""; flex: none; width: 6px; height: 6px; border-radius: 3px; background: var(--ge-btn-primary-text); }
  .ge-note-stand[data-status="resolved"] .ge-note-stand-head { color: var(--ge-tx2); }
  .ge-note-stand[data-status="resolved"] .ge-note-stand-head::before { background: var(--ge-diff-add-text); }
  .ge-note-again { margin-top: 2px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .ge-note-acts { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-top: 8px; }
  .ge-note-acts .ge-btn { height: 26px; padding: 0 9px; font-size: 12.5px; }
  .ge-note-acts > .ge-note-stand-head { flex: 1; min-width: 0; }
  /* A document's resolved one (已完成) quiet by its words alone, gray as a plain page's (web-notes.mjs), its face whole: a card over the
     text or over the others is never seen through, and its 恢复为未处理 and delete keep their own colors (until the 2026-12-17
     visual check the face stood at 55%, the page's lines showing through a card over the text). */
  .ge-note-layer .ge-note-card[data-done] textarea { color: var(--ge-tx2); }
  .ge-note-marker[data-done] { color: var(--ge-ico3); opacity: 0.6; }
  .ge-note-bar[data-hot] { background: var(--ge-note-hot-line); }
  @media print {
    .ge-note-layer { display: none; }
    ::highlight(${MARK}), ::highlight(${HOT}), ::highlight(${GOING}) { background-color: transparent; text-decoration: none; }
  }
`;

export const layerNode = () => element("div", { class: "ge-note-layer", "data-doc-dev": "" });

export function markerNode(id) {
  return element("button", { type: "button", class: "ge-note-marker ge-icon-btn", "data-note": id, "aria-label": t("批注"), tabindex: "-1", html: MARKER_ICON });
}

/**
 * A card: a plain-text field, the button that deletes what it holds, on its face, and where its note stands (W6, W7: sayStand):
 * 标为已完成, a check left of the delete (`resolve`: its press, the pointer's own), and a part under the field. One card for a
 * plain page's notes (web-notes.mjs) and a document's (index.mjs): the same buttons, place, tooltip and keys.
 */
export function cardNode({ resolve = () => {} } = {}) {
  const field = element("textarea", { rows: "1", spellcheck: "false", maxlength: TEXT_MOST, placeholder: t("写下建议…"), "aria-label": t("批注") });
  const erase = element("button", { type: "button", class: "ge-note-delete ge-icon-btn", "aria-label": t("删除批注"), tabindex: "-1", html: ICONS.trash });
  tooltip(erase, t("删除批注"));
  const tick = element("button", { type: "button", class: "ge-note-tick ge-icon-btn", "aria-label": t("标为已完成"), tabindex: "-1", html: ICONS.check });
  tooltip(tick, t("标为已完成"));
  tick.hidden = true;
  tick.addEventListener("pointerdown", (event) => event.preventDefault()); // the keys stay where they are
  tick.addEventListener("click", (event) => {
    if (event.isTrusted) resolve();
  });
  const stand = element("div", { class: "ge-note-stand" });
  stand.hidden = true;
  return { node: element("div", { class: "ge-note-card", role: "group" }, element("div", { class: "ge-note-face" }, field, erase, tick, stand)), field, erase, tick, stand, stood: null };
}

/**
 * Where a card's note stands, said on it (W6, W7; the card of cardNode): `status` "open" (标为已完成 beside the delete; `again`,
 * what the reader added sending it back before 2026-12-16, under the field), "resolved" (已完成 and 恢复为未处理, `reopen` its press),
 * or null (one the server does not hold yet: neither). Made again only when that changed: true then (its height may have).
 */
export function sayStand(card, { status = null, again = "", resolvedAt = "", reopen = () => {} } = {}) {
  card.tick.hidden = status !== "open";
  card.node.toggleAttribute("data-tick", status === "open");
  const said = JSON.stringify([status, again, resolvedAt]);
  if (said === card.stood) return false;
  card.stood = said;
  card.stand.replaceChildren();
  card.stand.hidden = !status || (status === "open" && !again);
  if (status) card.stand.dataset.status = status;
  else delete card.stand.dataset.status;
  if (card.stand.hidden) return true;
  if (status === "open") card.stand.append(element("div", { class: "ge-note-again", text: t("你上次补充：{0}", again) }));
  else card.stand.append(element("div", { class: "ge-note-acts" }, element("div", { class: "ge-note-stand-head", text: t("已完成") }), textButton(t("恢复为未处理"), () => reopen(), { quiet: true })));
  return true;
}

export const barNode = () => element("div", { class: "ge-note-bar" });

/**
 * Where the workbench's list of notes stands open over the page, as a row of it brings one (its `cover`, the page's window
 * coordinates: the list stays open since the user's 2026-12-17): { left, top, right, bottom }, or null for anything else.
 */
export const coverOf = (cover) => (cover && ["left", "top", "right", "bottom"].every((key) => Number.isFinite(cover[key])) && cover.right > cover.left && cover.bottom > cover.top
  ? { left: cover.left, top: cover.top, right: cover.right, bottom: cover.bottom } : null);

/**
 * What goes as 标为已完成 is pressed (the user's 2026-12-17: “点击已完成就直接淡出消失就好”): `nodes` (its card, its marker, its bar, its
 * blocks' fill) and its words' mark (GOING, by --ge-note-fade on `words`, the element holding them) fade out together over FADE, each
 * left at 0 until its owner takes it away; at once where nothing may move (still). Returns a function that brings them back.
 */
export function fadeGoing(nodes, { words = null } = {}) {
  const motion = still() ? { duration: 0, fill: "forwards" } : { duration: FADE, easing: "ease-out", fill: "forwards" };
  const runs = nodes.filter(Boolean).map((node) => node.animate([{ opacity: 1 }, { opacity: 0 }], motion));
  if (words) runs.push(words.animate([{ "--ge-note-fade": 1 }, { "--ge-note-fade": 0 }], motion));
  return () => { for (const run of runs) run.cancel(); };
}

/**
 * Where an open one's check stands (58 of the user's 2026-12-17): left of the delete while its words are one line at the width that
 * leaves it there, else under the delete (data-low), the field as wide as with none. Measured at that width always (so the field
 * gone wider never brings it back while the words are two lines there: it never goes to and fro as they are typed), and only
 * where the field is the face's first thing shown (a plain page's card saying where its words are has the check beside that; its
 * part saying so hidden, the field is first as on a document's card: by what shows before it, never by the field's offset, which
 * a card's own padding or line changes: until the 2026-12-17 visual check a plain page's hidden part kept its 6px and its card's
 * check never went down); at once, nothing painted between (the words stand where they stood: only their line breaks follow the width).
 */
const firstShown = (field) => {
  for (let node = field.previousElementSibling; node; node = node.previousElementSibling) if (node.getClientRects().length > 0) return false;
  return true;
};
function placeTick(card, field) {
  const low = card.hasAttribute("data-tick") && firstShown(field) && (() => {
    card.removeAttribute("data-low");
    field.style.height = "22px";
    return field.scrollHeight > 33;
  })();
  card.toggleAttribute("data-low", low);
}

/** The field as tall as its text (ten lines at most; then it scrolls, fading at its foot until its end and at its top once scrolled), its check placed (placeTick). Returns its height. */
export function fitField(card, field) {
  const scrolled = field.scrollTop;
  placeTick(card, field);
  field.style.height = "22px";
  const height = Math.min(field.scrollHeight, 220);
  field.style.height = `${Math.max(22, height)}px`;
  field.scrollTop = scrolled;
  const long = field.scrollHeight > 222;
  card.toggleAttribute("data-long", long);
  card.toggleAttribute("data-end", !long || field.scrollTop + field.clientHeight >= field.scrollHeight - 2);
  card.toggleAttribute("data-top", long && field.scrollTop > 2);
  return Math.max(22, height);
}
