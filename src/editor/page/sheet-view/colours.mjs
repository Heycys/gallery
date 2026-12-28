// The colours of a workbook's cells on its page (docs/folders.md "Excel workbooks", "Colours"): the grounds its windows carry (each row's `g`: runs of
// columns on one colour, cells with nothing in them among them; ./index.mjs) as they are drawn under the cells, and the words on them, a
// file's own colours and the page's, so that they read. Pure but for the nodes it makes (groundNode, tint).
//   - A light page has a ground as the file says it. A dark one has its hue taken down (dimmed), as Gallery's own colours are: white is the page,
//     a pale tint a dark one, a strong one stronger than a pale one still, a dark one as it is. (As the file has them the pale grounds of a
//     budget are bright boards on a dark page.)
//   - Words with no colour of their own take the page's, light or dark as reads on their ground; words with one keep it where it reads
//     (READS: 4.5 to 1), else its lightness alone is moved, turned over first where a light ground went dark under it.

const READS = 4.5;
/** The page behind the cells ([light, dark]: ./style.mjs PAGE_BG), and its words (../look.mjs --ge-tx). */
const PAGE = ["ffffff", "181818"];
const WORDS = ["2c2c2b", "f0efed"];
/** What a cell says by the page's own colours, on a ground: an error's, a formula not calculated. */
const SAID = { error: ["c4403c", "ff9a90"], faint: ["7d7a75", "ada9a3"] };
/** The colours the addresses of a formula being typed take in turn (./formula.mjs: in its words, and round the cells they say). */
export const TONES = [["8a5cb8", "bb9ae2"], ["38835a", "6cbf8f"], ["c06a12", "eea658"], ["1d8590", "5fc3ce"], ["b5487d", "ea90bb"], ["8c6248", "cda385"]];

// ---------- the arithmetic ----------
const parts = (hex) => [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255);
const hexOf = (rgb) => rgb.map((part) => Math.round(Math.max(0, Math.min(1, part)) * 255).toString(16).padStart(2, "0")).join("");
const linear = (part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
const curved = (part) => (part <= 0.0031308 ? part * 12.92 : 1.055 * part ** (1 / 2.4) - 0.055);
const light = (hex) => {
  const [r, g, b] = parts(hex).map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** How far apart two colours are (WCAG: 1 to 21). */
export function contrast(a, b) {
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}
// Colour `hex` with its lightness (HSL's) as `change` makes it, its hue and saturation left.
function relit(hex, change) {
  const [r, g, b] = parts(hex);
  const most = Math.max(r, g, b);
  const least = Math.min(r, g, b);
  const was = (most + least) / 2;
  const span = most - least;
  const depth = span === 0 ? 0 : span / (1 - Math.abs(2 * was - 1));
  const now = change(was);
  const reach = (1 - Math.abs(2 * now - 1)) * depth;
  return hexOf([r, g, b].map((part) => (span === 0 ? now : now + ((part - was) / span) * reach)));
}
/** `ink` where it reads on `ground`; else its lightness moved as little as makes it (`turned`: turned over first, where that does). */
export function legible(ink, ground, { turned = false } = {}) {
  if (contrast(ink, ground) >= READS) return ink;
  if (turned) {
    const over = relit(ink, (was) => 1 - was);
    if (contrast(over, ground) >= READS) return over;
  }
  let best = null;
  for (const end of [0, 1]) {
    if (contrast(relit(ink, () => end), ground) < READS) continue;
    let [near, far] = [0, 1]; // of the way to black, or to white
    for (let step = 0; step < 12; step += 1) {
      const mid = (near + far) / 2;
      if (contrast(relit(ink, (was) => was + (end - was) * mid), ground) >= READS) far = mid;
      else near = mid;
    }
    const made = relit(ink, (was) => was + (end - was) * far);
    const moved = Math.abs(light(made) - light(ink));
    if (!best || moved < best.moved) best = { made, moved };
  }
  return best?.made ?? ink;
}

// A colour in OKLab ([lightness, a, b]) and back (null: no colour a screen has).
function labOf(hex) {
  const [r, g, b] = parts(hex).map(linear);
  const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function hexOfLab([lightness, a, b]) {
  const [l, m, s] = [lightness + 0.3963377774 * a + 0.2158037573 * b, lightness - 0.1055613458 * a - 0.0638541728 * b, lightness - 0.0894841775 * a - 1.291485548 * b].map((part) => part ** 3);
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return rgb.some((part) => part < -0.0005 || part > 1.0005) ? null : hexOf(rgb.map((part) => curved(Math.max(0, part))));
}
/**
 * Ground `hex` on a dark page: its hue, dark enough for light words, as Gallery's own pairs of a light ground and a dark one go
 * (src/shared/colors.mjs COLORS): the paler it is, the nearer to the page, a pale tint's colour drawn out so that it is still seen, and a
 * yellow a little to the amber (a dark one of its own hue is olive).
 */
export function dimmed(hex) {
  const [lightness, a, b] = labOf(hex);
  const color = Math.hypot(a, b);
  const drawn = Math.min(color * 2.6, 0.062 * (1 - Math.exp(-color / 0.018)) + 0.3 * Math.max(0, color - 0.05));
  const down = Math.min(lightness, 0.48, 0.21 + 1.35 * (1 - lightness) + 1.4 * drawn + 0.4 * Math.max(0, color - 0.08));
  if (down === lightness) return hex;
  let hue = (Math.atan2(b, a) * 180) / Math.PI;
  if (hue > 75 && hue < 135) hue = hue < 110 ? hue - 0.4 * (hue - 75) : 135 - 1.56 * (135 - hue);
  const [across, up] = [Math.cos((hue * Math.PI) / 180), Math.sin((hue * Math.PI) / 180)];
  for (let strong = drawn; strong > 0.002; strong *= 0.94) {
    const made = hexOfLab([down, across * strong, up * strong]);
    if (made) return made;
  }
  return hexOfLab([down, 0, 0]) ?? hex;
}

// ---------- what a cell has ----------
const css = ([lit, dark]) => (lit === dark ? `#${lit}` : `light-dark(#${lit}, #${dark})`);
const grounds = new Map(); // a ground → [light, dark]
const inks = new Map(); // "ground|said|ink" → the words' colour; "ground|tones" → a formula's
const kept = (map, key, make) => {
  if (!map.has(key)) {
    if (map.size > 4096) map.clear(); // (a file made of thousands of colours)
    map.set(key, make());
  }
  return map.get(key);
};
const onPage = (ground) => (ground ? kept(grounds, ground, () => [ground, dimmed(ground)]) : PAGE);
/** Ground `ground` (six hex digits) as the page draws it, light and dark. */
export const groundColour = (ground) => css(onPage(ground));
/**
 * The colour of the words of a cell on `ground` (null: the page), light and dark: `ink` the file's own (null: none), `said` "error" or
 * "faint" for what the page says of it in its own colours. Null: as it is with neither.
 */
export function inkColour(ground, ink = null, said = null) {
  if (!ground && (!ink || said)) return null;
  return kept(inks, `${ground}|${said}|${said ? null : ink}`, () => {
    const under = onPage(ground);
    if (said) return css(under.map((each, at) => legible(SAID[said][at], each)));
    if (ink) return css(under.map((each, at) => legible(ink, each, { turned: at === 1 && each !== (ground ?? PAGE[0]) })));
    // The page's words, or the other page's where they read better.
    const own = under.map((each, at) => (contrast(WORDS[at], each) >= READS || contrast(WORDS[at], each) >= contrast(WORDS[1 - at], each) ? legible(WORDS[at], each) : legible(WORDS[1 - at], each)));
    return own[0] === WORDS[0] && own[1] === WORDS[1] ? null : css(own);
  });
}
/** What of cell `cell` (a window's) the page says in its own colours: "error", "faint", or null. */
export const saidOf = (cell) => (cell?.s ? "faint" : cell?.y === "error" ? "error" : null);

// ---------- the grounds the windows carry ----------
/** Row `d`'s grounds `runs` (a window's `g`) in `block`, whose columns are `left` to `right`: what is not said there has none. */
export function keepGrounds(block, d, runs, left, right) {
  const own = [];
  for (let at = 0; at + 2 < (runs?.length ?? 0); at += 3) {
    if (runs[at] <= right && runs[at + 1] >= left) own.push([Math.max(runs[at], left), Math.min(runs[at + 1], right), runs[at + 2]]);
  }
  (block.grounds ??= new Map()).set(d, own);
}
/** The ground of column `col` of row `d` in `block`: null for none, undefined for a row it knows nothing of. */
export function groundIn(block, d, col) {
  const runs = block?.grounds?.get(d);
  return runs && (runs.find(([first, last]) => col >= first && col <= last)?.[2] ?? null);
}
/** One cell's ground as an edit's answer says it (`ground` undefined: none), over what `block` has; of a row it knows nothing of, over its columns' own (`cols`: the head's). */
export function putGround(block, d, col, ground, cols) {
  const now = ground ?? null;
  const said = groundIn(block, d, col);
  if ((said === undefined ? columnGround(cols, col) : said) === now) return;
  const runs = block.grounds?.get(d) ?? (cols ?? []).map((each) => [each.min, each.max, each.ground ?? null]).reverse(); // (the last that says it, as in columnGround)
  const rest = runs.flatMap(([first, last, each]) => (col < first || col > last ? [[first, last, each]] : [[first, col - 1, each], [col + 1, last, each]].filter(([from, to]) => to >= from)));
  if (now) rest.push([col, col, now]);
  (block.grounds ??= new Map()).set(d, rest);
}
/** The ground of column `col` by itself (`cols`: the head's): under a row no window has said, and the rows past the sheet's. */
export function columnGround(cols, col) {
  let ground = null;
  for (const each of cols ?? []) if (col >= each.min && col <= each.max) ground = each.ground ?? null;
  return ground;
}

// ---------- drawn ----------
/** A ground's node, over `box` ({ top, left, width, height }: px in its pane); `ground` null: the page's own colour (a merged area over cells that have one). */
export function groundNode({ top, left, width, height }, ground) {
  const node = document.createElement("div");
  node.className = "sv-ground";
  node.style.cssText = `top:${top}px;left:${left}px;width:${width}px;height:${height}px;background:${ground ? groundColour(ground) : "var(--sv-page)"}`;
  return node;
}
/** The tones of a formula's addresses as words on `ground`, each its tone where that reads (null: the page). */
export const tonesOn = (ground) => (ground ? kept(inks, `${ground}|tones`, () => TONES.map((tone) => css(onPage(ground).map((each, at) => legible(tone[at], each))))) : null);
/** The field of the cell the keys are at stands on its ground, its words in its colour, a formula's in tones that read there (./style.mjs --sv-under, --sv-ink, ./formula.mjs --sv-u0 …, on `root`). */
export function tint(root, ground, cell) {
  const tones = tonesOn(ground);
  const own = { under: ground ? groundColour(ground) : null, ink: inkColour(ground, cell?.s || cell?.y === "error" ? null : cell?.k ?? null), ...Object.fromEntries(TONES.map((_, at) => [`u${at}`, tones?.[at] ?? null])) };
  for (const [name, colour] of Object.entries(own)) {
    if (colour) root.style.setProperty(`--sv-${name}`, colour);
    else root.style.removeProperty(`--sv-${name}`);
  }
}
