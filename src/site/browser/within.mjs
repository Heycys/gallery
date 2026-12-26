// An element of Gallery's is brought into view in its own page alone. The browser's own way (Element.scrollIntoView) goes on outwards, through every page around it, up to the
// site's: the row of the sidebar that is chosen as a file opens would take the site's page back to the window, wherever its visitor is by then.
//
//   keepWithin(window)    for each of Gallery's pages, before their scripts run (./shim.mjs)

const px = (value) => parseFloat(value) || 0;
/** How far one goes so that a..b stands in from..to. */
const way = (how, a, b, from, to) => {
  if (how === "start") return a - from;
  if (how === "end") return b - to;
  if ((how === "nearest" && a >= from && b <= to) || (a <= from && b >= to)) return 0;
  if (how === "center") return (a + b - from - to) / 2;
  return a < from === b - a <= to - from ? a - from : b - to;
};

export function keepWithin(view) {
  view.Element.prototype.scrollIntoView = function scrollIntoView(how) {
    const { block = how === false ? "end" : "start", inline = "nearest", behavior = "auto" } = (typeof how === "object" && how) || {};
    const root = this.ownerDocument.scrollingElement;
    const own = view.getComputedStyle(this);
    if (!this.isConnected || own.display === "none") return;
    let { top, left, bottom, right } = this.getBoundingClientRect();
    for (let at = this.parentElement ?? this.getRootNode().host; at; at = at.parentElement ?? at.getRootNode().host) {
      const whole = at === root;
      const style = view.getComputedStyle(at);
      if (!whole && !/auto|scroll|hidden/.test(style.overflowX + style.overflowY)) continue;
      const box = whole ? { top: 0, left: 0 } : at.getBoundingClientRect();
      const [y, x] = whole ? [0, 0] : [box.top + at.clientTop, box.left + at.clientLeft];
      const [high, wide] = [at.clientHeight, at.clientWidth];
      const before = [at.scrollTop, at.scrollLeft];
      const goal = [
        Math.max(0, Math.min(at.scrollHeight - high, before[0] + way(block, top - px(own.scrollMarginTop), bottom + px(own.scrollMarginBottom), y + px(style.scrollPaddingTop), y + high - px(style.scrollPaddingBottom)))),
        Math.max(0, Math.min(at.scrollWidth - wide, before[1] + way(inline, left - px(own.scrollMarginLeft), right + px(own.scrollMarginRight), x + px(style.scrollPaddingLeft), x + wide - px(style.scrollPaddingRight)))),
      ];
      if (goal[0] !== before[0] || goal[1] !== before[1]) at.scrollTo({ top: goal[0], left: goal[1], behavior });
      const [dy, dx] = behavior === "smooth" ? [goal[0] - before[0], goal[1] - before[1]] : [at.scrollTop - before[0], at.scrollLeft - before[1]];
      [top, bottom, left, right] = [top - dy, bottom - dy, left - dx, right - dx];
      // Further out the part of it counts that is to be seen in this one.
      const part = { top: Math.max(top, y), bottom: Math.min(bottom, y + high), left: Math.max(left, x), right: Math.min(right, x + wide) };
      if (part.top < part.bottom && part.left < part.right) ({ top, bottom, left, right } = part);
      if (!whole && style.position === "fixed") break;
    }
  };
}
