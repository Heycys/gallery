// When Gallery's dark tooltips show, one number for all three: the page editor's (editor/page/tooltip.mjs),
// the kit's for documents and cards (render/kit/runtime/tip.js) and the workbench's
// (workbench/app/components/Tooltip.tsx).

// How long (ms) the pointer rests on a control before its tooltip shows. 500 since 2026-11-29: at 150 a
// bubble came almost as soon as the pointer crossed a control, with no rest at all. A workbench control
// that names a wait of its own (data-tip-delay: a column's path, about a second) keeps it.
export const TIP_DELAY = 500;

// How long (ms) after a tooltip went because the pointer left its control the next control's shows at
// once, with no fade (the editor's and the workbench's; the kit's waits every time): along a row of
// tools the label follows the hand.
export const TIP_WARM = 300;
