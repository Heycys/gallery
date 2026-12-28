// Many cells asked by area (docs/folders.md "Editing a workbook"): a sheet may say an array formula, a merged area or a run of unlocked
// cells a hundred thousand times over, and an edit change ten thousand cells, or a million results; each area goes to the cells it has
// without passing the ones it has not, nor the ones that are answered already.
//   createPlaces(rows, cols)   cells by their numbers (0 …), in the order of the rows and in a row of the columns, each place once
//     .meet(area, visit)       visit(number) for each cell of `area` ([top, left, bottom, right]) still there; one it answers true for is
//                              taken out: no later area comes by it
//     .left                    how many are there still
// The cells lie in strips of rows, those of a strip by their columns, under a tree of what each run of them spans and how many of it
// are left: an area that has none of them is found out in about the square root of their number, whatever lies round it. Pure.

const LEAF = 8;
const COLS = 16_384;

/** The numbers of an area's four sides in `list`, runs of `width` numbers one after another, at `index`. */
export const areaAt = (list, index, width = 4) => [list[index * width], list[index * width + 1], list[index * width + 2], list[index * width + 3]];

export function createPlaces(rows, cols) {
  const count = rows.length;
  const strips = Math.max(1, Math.round(Math.sqrt(count / LEAF)));
  const size = Math.max(1, Math.ceil(count / strips));
  const order = new Uint32Array(count); // the cells by strip, then column, then row
  for (let from = 0; from < count; from += size) {
    const until = Math.min(count, from + size);
    const keys = new Float64Array(until - from);
    for (let at = from; at < until; at += 1) keys[at - from] = cols[at] * count + at;
    keys.sort();
    for (let at = from; at < until; at += 1) order[at] = keys[at - from] % count;
  }
  let leaves = 1;
  while (leaves * LEAF < count) leaves *= 2;
  const left = new Uint32Array(leaves * 2); // a node's cells still there: 1 the root, i's children 2i and 2i + 1
  const top = new Int32Array(leaves * 2).fill(0x7fffffff);
  const bottom = new Int32Array(leaves * 2).fill(-1);
  const west = new Int32Array(leaves * 2).fill(COLS);
  const east = new Int32Array(leaves * 2).fill(-1);
  for (let at = 0; at < count; at += 1) {
    const node = leaves + Math.floor(at / LEAF);
    const [row, col] = [rows[order[at]], cols[order[at]]];
    left[node] += 1;
    if (row < top[node]) top[node] = row;
    if (row > bottom[node]) bottom[node] = row;
    if (col < west[node]) west[node] = col;
    if (col > east[node]) east[node] = col;
  }
  for (let node = leaves - 1; node > 0; node -= 1) {
    left[node] = left[2 * node] + left[2 * node + 1];
    top[node] = Math.min(top[2 * node], top[2 * node + 1]);
    bottom[node] = Math.max(bottom[2 * node], bottom[2 * node + 1]);
    west[node] = Math.min(west[2 * node], west[2 * node + 1]);
    east[node] = Math.max(east[2 * node], east[2 * node + 1]);
  }
  const gone = new Uint8Array(count);
  let looked = 0;

  return {
    get left() {
      return left[1] ?? 0;
    },
    /** The runs of cells and the cells looked at so far (the tests': what an area costs). */
    get looked() {
      return looked;
    },
    meet([t, l, b, r], visit) {
      const go = (node) => {
        looked += 1;
        if (left[node] === 0 || top[node] > b || bottom[node] < t || west[node] > r || east[node] < l) return;
        if (node < leaves) {
          go(2 * node);
          go(2 * node + 1);
          left[node] = left[2 * node] + left[2 * node + 1];
          return;
        }
        const from = (node - leaves) * LEAF;
        for (let at = from; at < Math.min(count, from + LEAF); at += 1) {
          const cell = order[at];
          looked += 1;
          if (gone[cell] || rows[cell] < t || rows[cell] > b || cols[cell] < l || cols[cell] > r || visit(cell) !== true) continue;
          gone[cell] = 1;
          left[node] -= 1;
        }
      };
      if (count > 0) go(1);
    },
  };
}

/**
 * The cells at `rows` and `cols` (typed arrays) by their places: { order (their numbers as they were given, in the order createPlaces
 * takes them), rows, cols (in that order), twice (the first one given two times, its place in the order, or -1) }. Sorted by counting,
 * a digit at a time: a million of them in some hundredths of a second.
 */
export function inPlaces(rows, cols) {
  const { length } = rows;
  let order = new Uint32Array(length);
  let sorted = true;
  for (let at = 0; at < length; at += 1) {
    order[at] = at;
    sorted &&= at === 0 || rows[at] > rows[at - 1] || (rows[at] === rows[at - 1] && cols[at] >= cols[at - 1]);
  }
  if (!sorted) {
    let other = new Uint32Array(length);
    for (const [list, shift, size] of [[cols, 0, 1 << 14], [rows, 0, 1 << 10], [rows, 10, 1 << 10]]) {
      const from = new Uint32Array(size + 1);
      for (let at = 0; at < length; at += 1) from[((list[at] >> shift) & (size - 1)) + 1] += 1;
      for (let digit = 0; digit < size; digit += 1) from[digit + 1] += from[digit];
      for (let at = 0; at < length; at += 1) other[from[(list[order[at]] >> shift) & (size - 1)]++] = order[at];
      [order, other] = [other, order];
    }
  }
  const out = { order, rows: new Uint32Array(length), cols: new Uint16Array(length), twice: -1 };
  for (let at = 0; at < length; at += 1) {
    out.rows[at] = rows[order[at]];
    out.cols[at] = cols[order[at]];
    if (out.twice < 0 && at > 0 && out.rows[at] === out.rows[at - 1] && out.cols[at] === out.cols[at - 1]) out.twice = at;
  }
  return out;
}

/** The same of `cells` ([{ row, col }]). */
export const placesInOrder = (cells) => inPlaces(Uint32Array.from(cells, ({ row }) => row), Uint16Array.from(cells, ({ col }) => col));

/** A growing run of whole numbers: add(…numbers), set(at, number), length (how many), done() → a Uint32Array of just them. */
export function createNumbers() {
  let list = new Uint32Array(64);
  let length = 0;
  return {
    get length() {
      return length;
    },
    add(...numbers) {
      if (length + numbers.length > list.length) {
        const grown = new Uint32Array(list.length * 2);
        grown.set(list);
        list = grown;
      }
      for (const each of numbers) list[length++] = each;
    },
    set(at, number) {
      list[at] = number;
    },
    done: () => list.slice(0, length),
  };
}
