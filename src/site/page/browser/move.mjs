// Movement: springs that can be turned back at any moment. Critically damped, so a thing arrives once, without swinging; whoever interrupts it takes over its place and
// its speed. All that moves on the page moves by these.
export const calm = matchMedia("(prefers-reduced-motion: reduce)");

/** From, to, and in what time it looks done (in seconds). */
const spring = (from, to, time, speed = 0) => {
  const w = (2 * Math.PI) / (1.2 * time);
  const [a, b] = [from - to, speed + w * (from - to)];
  return { to, at: (t) => to + (a + b * t) * Math.exp(-w * t), speed: (t) => (b - w * (a + b * t)) * Math.exp(-w * t), rest: 9.3 / w };
};
const REST = { y: 0, o: 1 }; // what a thing is that nothing moves (h, a height, has none: `to` and `from` say it)
const under = new WeakMap(); // element -> { it: Animation, springs, wait }
const place = (el) => {
  const mine = under.get(el);
  if (!mine) return {};
  const t = Math.max(0, (mine.it.currentTime ?? 0) / 1000 - mine.wait);
  return Object.fromEntries(Object.entries(mine.springs).map(([name, each]) => [name, [each.at(t), each.speed(t)]]));
};

/** To y (px), o (opacity), h (height in px), from where it is now, unless `from` says otherwise; `by`: its place in the page has just been changed by so much. At the end the page's
 * own style holds again. A promise, true once it has arrived. */
export function move(el, to, { time = 0.4, times = {}, wait = 0, from = {}, by = {} } = {}) {
  const here = place(el);
  const springs = {};
  for (const name of new Set([...Object.keys(to), ...Object.keys(here)])) {
    const [value, speed] = name in from ? [from[name], 0] : here[name] ?? [name === "o" ? +getComputedStyle(el).opacity : name === "h" ? el.offsetHeight : 0, 0];
    springs[name] = spring(value + (by[name] ?? 0), to[name] ?? REST[name], times[name] ?? time, speed);
  }
  const length = Math.max(...Object.values(springs).map((each) => each.rest));
  const n = Math.ceil(length * 60);
  const frames = Array.from({ length: n + 1 }, (_, i) => {
    const t = (length * i) / n;
    return { ...(springs.y && { transform: `translateY(${springs.y.at(t).toFixed(3)}px)` }), ...(springs.o && { opacity: Math.max(0, Math.min(1, springs.o.at(t))).toFixed(4) }), ...(springs.h && { height: `${springs.h.at(t).toFixed(2)}px` }) };
  });
  const before = under.get(el)?.it;
  const it = el.animate(frames, { duration: length * 1000, delay: wait * 1000, fill: "both" });
  under.set(el, { it, springs, wait });
  before?.cancel();
  return it.finished.then(() => { if (under.get(el)?.it !== it) return false; under.delete(el); it.cancel(); return true; }, () => false);
}
export const settled = (el) => !under.has(el);
/** Nothing moves it any more: it is what the page's style says. */
export const still = (el) => { under.get(el)?.it.cancel(); under.delete(el); };
