// The colours a workbook's styles say (docs/folders.md "Excel workbooks", "Colours"), as Excel shows them: a <color> or an <fgColor> as six
// hex digits. Pure. Held to what Excel 16 answers for each way of writing one (tests/fixtures/xlsx/colors.mjs):
//   - of what one says, `auto` goes before `theme`, that before `rgb` (its first byte, how much shows through, means nothing), that
//     before `indexed` (the 64 of the file's own <indexedColors> or Excel's; 64 and 65 the system's words and ground);
//   - `theme` counts the theme's colours with each pair of dark and light the other way round: light 1, dark 1, light 2, dark 2, the six
//     accents, a link, a link followed. A file with no theme part has the one of the Excel that opens it: today's;
//   - `tint` moves the lightness (hue, lightness, saturation) toward white (above 0) or black (below), of any of them.

/** Excel's own 64 (0 to 7 are 8 to 15 again). */
const INDEXED = (
  "000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff 000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff 800000 008000 000080 808000 800080 008080 c0c0c0 808080 " +
  "9999ff 993366 ffffcc ccffff 660066 ff8080 0066cc ccccff 000080 ff00ff ffff00 00ffff 800080 800000 008080 0000ff 00ccff ccffff ccffcc ffff99 99ccff ff99cc cc99ff ffcc99 " +
  "3366ff 33cccc 99cc00 ffcc00 ff9900 ff6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333"
).split(" ");
/** The theme of a file that brings none (Excel's since 2023), in the order `theme` counts. */
const THEME = "ffffff 000000 e8e8e8 0e2841 156082 e97132 196b24 0f9ed5 a02b93 4ea72e 467886 96607d".split(" ");
/** A theme part's names, in that order. */
const NAMES = ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];
const SYSTEM = { window: "ffffff", windowText: "000000" };

const hexOf = (text) => (/^(?:[0-9a-f]{2})?[0-9a-f]{6}$/i.test(text ?? "") ? text.slice(-6).toLowerCase() : null);
const on = (value) => value === "1" || value === "true";

/** What tag `tag` (./xml.mjs) says of a colour: { auto, theme, rgb, indexed, tint }, or null for nothing. */
export function colorSaid(tag) {
  const number = (name) => {
    const value = tag.get(name);
    return value !== null && /^\d{1,4}$/.test(value.trim()) ? Number(value) : null;
  };
  const tint = Number(tag.get("tint") ?? 0);
  const said = { auto: on(tag.get("auto")), theme: number("theme"), rgb: hexOf(tag.get("rgb")), indexed: number("indexed"), tint: Number.isFinite(tint) ? Math.max(-1, Math.min(1, tint)) : 0 };
  return said.auto || said.theme !== null || said.rgb !== null || said.indexed !== null ? said : null;
}

// A tint as Excel works it out: in whole numbers, hue, lightness and saturation each on a scale of 240 (Windows' own of long ago). With
// real numbers most come out one or two of 255 off; so they come out as Excel's (120 of 120 asked of it).
const SCALE = 240;
const SIXTH = SCALE / 6;
/** `hex` with its lightness moved by `tint` (-1 to 1). */
export function tinted(hex, tint) {
  if (!tint) return hex;
  const [r, g, b] = [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  const most = Math.max(r, g, b);
  const span = most - Math.min(r, g, b);
  const sum = 2 * most - span;
  const was = Math.floor((sum * SCALE + 255) / 510);
  const light = Math.floor((tint < 0 ? was * (1 + tint) : was * (1 - tint) + SCALE * tint) + 0.1);
  const byte = (value) => Math.max(0, Math.min(255, Math.floor((value * 255 + SCALE / 2) / SCALE))).toString(16).padStart(2, "0");
  if (span === 0) return byte(light).repeat(3);
  const room = was <= SCALE / 2 ? sum : 510 - sum;
  const depth = Math.floor((span * SCALE + Math.floor(room / 2)) / room);
  const off = (value) => Math.floor(((most - value) * SIXTH + Math.floor(span / 2)) / span);
  const hue = (most === r ? off(b) - off(g) : most === g ? 2 * SIXTH + off(r) - off(b) : 4 * SIXTH + off(g) - off(r)) + SCALE;
  const high = light <= SCALE / 2 ? Math.floor((light * (SCALE + depth) + SCALE / 2) / SCALE) : light + depth - Math.floor((light * depth + SCALE / 2) / SCALE);
  const low = 2 * light - high;
  const part = (at) => {
    const place = at % SCALE;
    if (place < SIXTH) return low + Math.floor(((high - low) * place + SIXTH / 2) / SIXTH);
    if (place < 3 * SIXTH) return high;
    return place < 4 * SIXTH ? low + Math.floor(((high - low) * (4 * SIXTH - place) + SIXTH / 2) / SIXTH) : low;
  };
  return [hue + 2 * SIXTH, hue, hue - 2 * SIXTH].map((at) => byte(part(at))).join("");
}

/**
 * What `said` (colorSaid's) is as six hex digits: null for a colour of its own that it has none of (nothing said, automatic, a theme's or
 * a place in the list there is not). `theme` the theme's twelve or null, `indexed` the file's own list or null; `system` what 64 is.
 */
export function colorOf(said, { theme = null, indexed = null } = {}, system = "000000") {
  if (!said || said.auto) return null;
  const own = said.theme !== null ? (theme ?? THEME)[said.theme] ?? null : said.rgb !== null ? said.rgb : said.indexed === 64 ? system : said.indexed === 65 ? "ffffff" : (indexed ?? INDEXED)[said.indexed] ?? INDEXED[said.indexed] ?? null;
  return own && tinted(own, said.tint);
}

/** The twelve colours of the theme of package `pkg` (./package.mjs), in the order `theme` counts; null: it has none, or one that does not read. */
export async function readTheme(pkg) {
  const main = await pkg.mainPart();
  const relation = (await pkg.relationships(main.name)).find((each) => each.kind === "theme" && each.target && pkg.find(each.target));
  if (!relation) return null;
  const found = new Map();
  let inside = false;
  let name = null;
  await pkg.parse(relation.target, {
    open(tag) {
      if (tag.name === "clrScheme") inside = found.size === 0 && !tag.self;
      else if (!inside) return;
      else if (NAMES.includes(tag.name)) name = tag.self ? null : tag.name;
      else if (name !== null && !found.has(name)) {
        const hex = tag.name === "srgbClr" ? hexOf(tag.get("val")) : tag.name === "sysClr" ? hexOf(tag.get("lastClr")) ?? SYSTEM[tag.get("val")] ?? null : null;
        if (hex) found.set(name, hex);
      }
    },
    close(tag) {
      if (tag === "clrScheme") inside = false;
      else if (tag === name) name = null;
    },
  });
  return found.size ? NAMES.map((each, at) => found.get(each) ?? THEME[at]) : null;
}
