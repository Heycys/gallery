// The light: a still one on the ground behind the window, from behind its upper left shoulder and from behind its right edge, over the Agent's window. The window's sidebar and top bar are
// glass before it, and so are the Agent's window and, as the window goes up behind it, the page's bar (../page.css, [data-glass]).
//
// It is one picture, made here for the window as it stands, by a thread of its own, once the first picture of the page is there; it comes in softly, and then nothing of it runs. The window's
// glass is not transparent: through a ground that is, Chrome draws every letter in the window without the sub-pixels of the screen. The same picture lies in the sidebar and in the top bar, at
// the place where it is on the page, under a tint; what does that is a style in the workbench's own page, live or a still. Nothing is laid over the window.
import { calm } from "./move.mjs";
import { drawn } from "./scene.mjs";

const root = document.documentElement;
const COMES = 900; // ms it takes to come in
const RESTED = 120; // ms after the window's size has changed for the last time
const GROUND = "rgb(13 11 10)"; // (--ground of ../page.css)
// Of each: its own colour in Gallery's dark theme, from which it becomes glass, and the glass's tint. The top bar's is nearly that of the page under it.
const GLASS = { sidebar: ["36 36 35", "61 63 62 / .46"], topbar: ["25 25 25", "31 31 32 / .7"] };

/** The light round and behind the window, as the bytes of a picture (BMP) in the screen's own points: `dots` a px; `wide`, `high`: the stage; `frame`, `agent`: the two windows in it
 * ({ x, y, w, h }). { bytes, x, y, w, h }: as much of the stage as the light reaches, in px. Ten levels over 300 px would be ten bands: every point is rounded by chance, up or down, as near as it
 * is to either. (Run in a thread that has nothing but its text: all it needs stands in it.) */
export function paint({ wide, high, dots, frame, agent }) {
  const [LAMP, SIDE, EDGE] = [16, 15, 30]; // levels: behind the shoulder, behind the right edge, on the window's upper left edge
  const [RED, BLUE] = [0.98, 0.975]; // of the green: nearly no colour
  const right = frame.x + frame.w;
  const room = Math.min(frame.x, 320); // px beside the window
  const shoulder = frame.y + 74;
  const hang = agent.y + 4;
  const step = (v, from, to) => { const s = Math.max(0, Math.min(1, (v - from) / (to - from))); return s * s * (3 - 2 * s); };
  // Steep first, then a long thin tail, and nothing at all at the end of its reach.
  const fall = (d, r, reach) => (1 - step(d, 0, reach)) / (1 + d / r) ** 2;
  const wane = (d, r, reach) => (1 - step(d, 0, reach)) / (1 + (d / r) ** 2) ** 1.2;
  const light = (x, y) => {
    const [out, up, dx] = [Math.max(0, frame.x - x), Math.max(0, frame.y - y), Math.max(0, x - frame.x)];
    const along = wane(dx, frame.w * (out || up ? 0.27 : 0.4), frame.w * 0.95);
    const down = wane(Math.max(0, y - shoulder), 175, 470);
    const lamp = out || up
      ? along * down * fall(Math.hypot(out, up), (74 - 50 * step(dx, 40, 190)) * 1.15, room * 1.12) // round the corner; over the words it is a thin rim
      : Math.hypot(down * fall(dx, 118, frame.w), along * fall(y - frame.y, 100, 400)) * 0.84; // behind the glass
    const side = wane(Math.abs(y - hang), y < hang ? 170 : 200, y < hang ? 440 : 470) * (x > right ? fall(x - right, 71.3, room * 1.02) : fall(right - x, 90, 300));
    return (LAMP * lamp + SIDE * side) * step(y, 50, 150); // (nothing of it reaches the bar)
  };
  const CELL = 8; // points: it is reckoned at every eighth, and drawn out between them
  const [X, Y] = [frame.x - room * 1.12, 48].map((from) => Math.floor((Math.max(0, from) * dots) / CELL) * CELL);
  const W = Math.min(Math.round(wide * dots), Math.ceil((right + room * 1.02) * dots)) - X;
  const H = Math.min(Math.round(high * dots), Math.ceil((Math.max(shoulder, hang) + 470) * dots)) - Y;

  // A level of the light is three colours of the palette: all three so much over the ground, or the blue, or the red too, one less.
  const row = (W + 3) & ~3;
  const start = 54 + 256 * 4;
  const bytes = new Uint8Array(start + row * H).fill(3, start); // (3: the ground itself)
  const head = new DataView(bytes.buffer);
  bytes.set([66, 77]);
  for (const [at, value] of [[2, bytes.length], [10, start], [14, 40], [18, W], [22, H], [46, 256]]) head.setUint32(at, value, true);
  head.setUint16(26, 1, true);
  head.setUint16(28, 8, true);
  for (let i = 0; i < 256; i++) { const [level, less] = [Math.floor(i / 3) - 1, i % 3]; bytes.set([10 + level - (less > 0), 11 + level, 13 + level - (less > 1)], 54 + 4 * i); }
  const place = (x, y) => start + (H - 1 - y) * row + x; // (its rows stand in it from the last one up)

  const across = Math.ceil(W / CELL) + 1;
  const line = (j) => Float32Array.from({ length: across }, (_, i) => light((X + i * CELL) / dots, (Y + j * CELL) / dots));
  let seed = 9;
  const chance = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  let [over, under] = [null, line(0)];
  for (let y = 0; y < H; y++) {
    const v = (y % CELL) / CELL;
    if (!v) [over, under] = [under, line(y / CELL + 1)];
    for (let i = 0; i < across - 1; i++) {
      const [from, to] = [over[i] + (under[i] - over[i]) * v, over[i + 1] + (under[i + 1] - over[i + 1]) * v];
      if (from < 0.02 && to < 0.02) continue;
      for (let x = i * CELL, end = Math.min(x + CELL, W), at = place(x, y), l = from; x < end; x++, at++, l += (to - from) / CELL) {
        const by = chance() + (chance() - 0.5) * Math.min(1, l);
        const level = Math.floor(l + by);
        bytes[at] = 3 * level + 3 + (level - Math.floor(l * RED + by)) + (level - Math.floor(l * BLUE + by));
      }
    }
  }

  // The window's edge catches it, most at the upper left: one point round the window's box, under the window's own line.
  const hair = Math.max(1, Math.floor(dots));
  const [left, top] = [Math.round(frame.x * dots) - X, Math.round(frame.y * dots) - Y];
  const [far, round] = [left + Math.round(frame.w * dots), 12 * dots];
  for (let y = top - hair; y < Math.min(H, top + 480 * dots); y++) for (let x = left - hair; x < (y > top + round ? left : far + hair); x++) {
    const from = Math.hypot(Math.max(left + round - x - 0.5, x + 0.5 - far + round, 0), Math.max(top + round - y - 0.5, 0)) - round; // from the box, outwards
    const [dx, dy] = [Math.max(0, x - left) / dots, Math.max(0, y - top) / dots];
    const lit = EDGE * Math.max(0, Math.min(1, from + 0.5)) * Math.max(0, Math.min(1, hair + 0.5 - from)) * (dy < 13 ? wane(dx, frame.w * 0.3, frame.w * 0.92) : wane(dy, 150, 480));
    if (lit > 0 && x >= 0 && x < W) bytes[place(x, y)] += 3 * Math.floor(lit);
  }
  return { bytes, x: X / dots, y: Y / dots, w: W / dots, h: H / dots };
}
const THREAD = `const paint = ${paint}; onmessage = ({ data }) => { const { bytes, ...where } = paint(data); postMessage({ ...where, picture: new Blob([bytes], { type: "image/bmp" }) }); };`;

/** `wear(document)`: the workbench's page in the window, a still of it or the live one: its sidebar and its top bar are glass from here on. */
export function createLight() {
  const [stage, frame, agent] = [".stage", ".stage > .window", ".stage > .agent"].map((each) => document.querySelector(each));
  const box = frame.querySelector(".box");
  const light = Object.assign(document.createElement("div"), { className: "light" });
  stage.prepend(light);
  let of = ""; // what the picture was asked for: the window as it stood
  let there = null; // and that of the one that is shown
  let thread = null; // that makes one
  let address = null; // of the one that is shown
  let rules = ""; // for the workbench's page
  let since = -Infinity; // when the first one came
  let timer = 0;

  function wear(page) {
    let style = page?.querySelector("style[data-site-light]");
    if (!page?.documentElement || (!style && !rules)) return;
    if (!style) { style = page.createElement("style"); style.dataset.siteLight = ""; page.documentElement.append(style); }
    if (style.textContent !== rules) style.textContent = rules;
    // While the light comes in on the page it does so in the window, in every page of it at the same pace. (In as many steps as there are levels: each is drawn by the page's thread.)
    const gone = performance.now() - since;
    if (gone < COMES && !calm.matches) for (const each of page.querySelectorAll(".sidebar, .topbar")) each.animate([{ "--site-light": 0 }, { "--site-light": 1 }], { duration: COMES, easing: "steps(12)" }).currentTime = gone;
  }
  const pages = () => [...box.querySelectorAll(":scope > iframe")].map((each) => each.contentDocument);
  const free = () => { if (address) URL.revokeObjectURL(address); address = null; };

  async function show({ picture, x, y, w, h }, asked) {
    free(); // (what shows the one before has it)
    const next = URL.createObjectURL(picture);
    const image = new Image();
    image.src = next;
    await image.decode().catch(() => {});
    // (With the window's first picture, not before it.)
    for (const from = performance.now(); performance.now() - from < 5000 && !pages().some((page) => page?.readyState === "complete" && page.querySelector(".sidebar")); ) await new Promise((resolve) => setTimeout(resolve, 60));
    if (asked !== of) return URL.revokeObjectURL(next);
    [address, there] = [next, asked];
    const at = (left, top, scale) => `url(${address}) ${left / scale}px ${top / scale}px / ${w / scale}px ${h / scale}px no-repeat`;
    light.style.background = at(x, y, 1);
    // The window is drawn smaller than it is laid out. The sidebar begins in its corner; the top bar, of which there may be two, anywhere: there the picture stands still in the window
    // (`fixed`, which Safari on an iPad has not).
    const seen = at(x - frame.offsetLeft, y - frame.offsetTop, drawn(box));
    const glass = ([own, tint], more = "") => `background: linear-gradient(rgb(${own} / calc(1 - var(--site-light, 1))) 0 0), linear-gradient(rgb(${tint}) 0 0), ${seen}${more}, ${GROUND} !important;`;
    if (!rules) since = performance.now(); // (for another size the window's glass has another picture, and is none anew)
    rules = `@property --site-light { syntax: "<number>"; inherits: false; initial-value: 1; }
      :root[data-theme="dark"] .sidebar:not(.peek, .mobile) { ${glass(GLASS.sidebar)} }
      @supports not (-webkit-touch-callout: none) { :root[data-theme="dark"] .topbar:not(.tb-full) { ${glass(GLASS.topbar, " fixed")} } }`;
    pages().forEach(wear);
    for (const each of ["data-come", "data-lit"]) light.toggleAttribute(each, true); // (come: once and for all, the Agent's window is glass from there on; lit: it is seen)
  }

  /** The picture for the window as it stands; none where there is no window to stand, or no glass. */
  function look() {
    if (document.fullscreenElement || (root.hasAttribute("data-glass") && !frame.offsetWidth)) return; // (it comes back as it was)
    const place = ({ offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h }) => ({ x, y, w, h });
    const now = root.hasAttribute("data-glass") ? { wide: stage.clientWidth, high: stage.clientHeight, dots: devicePixelRatio || 1, frame: place(frame), agent: place(agent) } : null;
    if (JSON.stringify(now) === of) return void light.toggleAttribute("data-lit", of === there);
    of = JSON.stringify(now);
    thread?.terminate();
    thread = null;
    if (!now) { free(); light.removeAttribute("data-come"); light.style.background = rules = ""; return pages().forEach(wear); }
    const text = URL.createObjectURL(new Blob([THREAD], { type: "text/javascript" }));
    const [mine, asked] = [(thread = new Worker(text)), of];
    const end = () => { mine.terminate(); URL.revokeObjectURL(text); if (thread === mine) thread = null; };
    mine.onmessage = ({ data }) => { end(); void show(data, asked); };
    mine.onerror = end; // (then there is no light)
    mine.postMessage(now);
  }
  const changed = () => { if (of) light.removeAttribute("data-lit"); clearTimeout(timer); timer = setTimeout(look, of ? RESTED : 0); }; // (its line lies on the window's edge: while that moves it is not seen)
  function begin() {
    const sizes = new ResizeObserver(changed);
    sizes.observe(stage);
    sizes.observe(frame);
    addEventListener("resize", changed); // (another screen, with other points)
    new MutationObserver(changed).observe(root, { attributes: true, attributeFilter: ["data-glass"] });
  }
  // Not before the first picture of the page is on the screen: a thread that starts beside that one holds it up, by some 70 ms.
  new PerformanceObserver((seen, all) => { if (seen.getEntriesByName("first-contentful-paint").length) { all.disconnect(); begin(); } }).observe({ type: "paint", buffered: true });
  return { wear };
}
