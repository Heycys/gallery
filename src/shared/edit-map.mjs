// The edit map as a page is sent it (docs/editor.md "The map sent packed", md-p7 2026-12-12): the map instrument() makes
// (src/editor/source/instrument.mjs: `blocks`, `units`, `boxes`, each an array of objects whose id is its index) sent as
// columns, what repeats said once. A text block's tag, kind, capabilities and place in its unit (`path`, or `self`) are one of
// few shapes (a table of 1,000 rows has a few dozen: its cells' paths), each block the number of its shape; its unit a step
// from the block's before (the blocks of a unit stand together); a unit's shell one of few; what most do not have (a block's
// atoms, a unit's companion, keep, grid and parts, a box's key) only for those that have it. The words (`inner`) and a unit's
// hash and id stay as they are: what no page can find again (docs/editor.md "The map sent packed"). A column of numbers is
// one string, the numbers apart by spaces, not a JSON array: the kit reads every text of the page's body as it opens, the
// map's too, and its rule for a range of numbers (src/render/kit/runtime/spacing.js RANGE) takes time by the square of a run
// of digits and commas (16,000 numbers 1.5 s), where a space ends the run.
// unpackMap() makes the very objects instrument() made, key for key and in its order (each block, unit and box its own
// object; the arrays of a shape shared by the blocks of that shape, which nothing changes in place); a map not packed (a
// test's, written by hand) is taken as it is.

const PACKED = 1;

// A column of numbers as it is sent (null as "-") and read.
const column = (list) => list.map((value) => (value === null ? "-" : String(value))).join(" ");
const numbers = (text) => (text === "" ? [] : text.split(" ").map((each) => (each === "-" ? null : Number(each))));

/** The map `map` (instrument()'s, with the page's own fields beside) as a page is sent it. */
export function packMap(map) {
  const { blocks, units, boxes, ...rest } = map;
  if (!Array.isArray(blocks) || !Array.isArray(units) || !Array.isArray(boxes)) return map;
  const inOrder = (list) => list.every((entry, index) => entry.id === index);
  if (!inOrder(blocks) || !inOrder(units) || !inOrder(boxes)) return map; // not by their index: sent as they are
  return { ...rest, packed: { v: PACKED, blocks: packBlocks(blocks), units: packUnits(units), boxes: packBoxes(boxes) } };
}

/** The map a page was sent (packMap's, or one not packed) as instrument() made it. */
export function unpackMap(sent) {
  if (!sent?.packed) return sent;
  const { packed, ...rest } = sent;
  if (packed.v !== PACKED) throw new Error(`[gallery] an edit map packed as ${packed.v}, not ${PACKED}`);
  return { ...rest, blocks: unpackBlocks(packed.blocks), units: unpackUnits(packed.units), boxes: unpackBoxes(packed.boxes) };
}

// What repeats, each said once: its index among those said, by its JSON.
function dictionary() {
  const index = new Map();
  const values = [];
  return {
    values,
    of(value) {
      const key = JSON.stringify(value);
      let at = index.get(key);
      if (at === undefined) {
        at = values.length;
        index.set(key, at);
        values.push(value);
      }
      return at;
    },
  };
}

// A block's place in its unit: its path, 1 when it is the unit itself (`self`), 0 for neither (the title, a block outside
// every unit).
const placeOf = (block) => (block.path ? block.path : block.self ? 1 : 0);

function packBlocks(blocks) {
  const shapes = dictionary();
  const shape = [];
  const unit = [];
  const inner = [];
  const atoms = {};
  let last = 0;
  for (const block of blocks) {
    shape.push(shapes.of([block.tag, block.kind, block.caps, placeOf(block)]));
    // The unit as a step from the block's before: 0 for none, its id + 1 otherwise.
    const at = block.unit === null || block.unit === undefined ? 0 : block.unit + 1;
    unit.push(at - last);
    last = at;
    inner.push(block.inner);
    if (block.atoms?.length) atoms[block.id] = block.atoms;
  }
  return { shapes: shapes.values, shape: column(shape), unit: column(unit), inner, atoms };
}

function unpackBlocks({ shapes, shape: shapeText, unit: unitText, inner, atoms }) {
  const shape = numbers(shapeText);
  const unit = numbers(unitText);
  const blocks = new Array(shape.length);
  let at = 0;
  for (let id = 0; id < shape.length; id++) {
    const [tag, kind, caps, place] = shapes[shape[id]];
    at += unit[id];
    const block = { id, tag, kind, caps, inner: inner[id], atoms: atoms[id] ?? [], unit: at === 0 ? null : at - 1 };
    if (Array.isArray(place)) block.path = place;
    else if (place === 1) block.self = true;
    blocks[id] = block;
  }
  return blocks;
}

// What few units have, in instrument()'s order (blockId, which most have, between companion and keep: said apart).
const UNIT_EXTRAS = ["companion", "keep", "grid", "parts"];

function packUnits(units) {
  const kinds = dictionary();
  const shells = dictionary();
  const kind = [];
  const parent = [];
  const hash = [];
  const shell = [];
  const blockId = [];
  const extra = {};
  for (const unit of units) {
    kind.push(kinds.of(unit.kind));
    // The parent as how far back it is (a unit's parent starts before it), 0 for none.
    parent.push(unit.parent === null || unit.parent === undefined ? 0 : unit.id - unit.parent);
    hash.push(unit.hash);
    shell.push(shells.of(unit.shell));
    blockId.push(unit.blockId || ""); // "" for none, not 0: a run of 0s is a run of digits and commas
    const own = Object.fromEntries(UNIT_EXTRAS.filter((key) => key in unit).map((key) => [key, unit[key]]));
    if (Object.keys(own).length > 0) extra[unit.id] = own;
  }
  return { kinds: kinds.values, kind: column(kind), parent: column(parent), hash, shells: shells.values, shell: column(shell), blockId, extra };
}

function unpackUnits({ kinds, kind: kindText, parent: parentText, hash, shells, shell: shellText, blockId, extra }) {
  const kind = numbers(kindText);
  const parent = numbers(parentText);
  const shell = numbers(shellText);
  const units = new Array(kind.length);
  for (let id = 0; id < kind.length; id++) {
    const unit = { id, kind: kinds[kind[id]], parent: parent[id] === 0 ? null : id - parent[id], hash: hash[id], shell: shells[shell[id]] };
    const own = extra[id];
    if (own && "companion" in own) unit.companion = own.companion;
    if (blockId[id]) unit.blockId = blockId[id];
    if (own) for (const key of UNIT_EXTRAS.slice(1)) if (key in own) unit[key] = own[key];
    units[id] = unit;
  }
  return units;
}

function packBoxes(boxes) {
  const kinds = dictionary();
  const kind = [];
  const unit = [];
  const key = {};
  for (const box of boxes) {
    kind.push(kinds.of(box.kind));
    unit.push(box.unit ?? null);
    if ("key" in box) key[box.id] = box.key;
  }
  return { kinds: kinds.values, kind: column(kind), unit: column(unit), key };
}

function unpackBoxes({ kinds, kind: kindText, unit: unitText, key }) {
  const kind = numbers(kindText);
  const unit = numbers(unitText);
  const boxes = new Array(kind.length);
  for (let id = 0; id < kind.length; id++) {
    const box = { id, kind: kinds[kind[id]], unit: unit[id] };
    if (id in key) box.key = key[id];
    boxes[id] = box;
  }
  return boxes;
}
