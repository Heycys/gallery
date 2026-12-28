import { PatchError } from "./tags.mjs";

// A change of a part as splices, in order: `cut` the bytes taken out at `at` (from the part's start, as it was) and `put` the bytes put
// in their place. What a patch makes, what undoing it needs (the same list turned round: the bytes that were there go back) and what is
// held against the part while it is written again, so that a splice worked out from other bytes than the ones it meets is never made
// (PatchError "changed").
//
// There may be a million of them (a formula filled down a column, its one input changed), so a list is two runs, plain data that cross
// to a worker and are kept as they are: { places (of each its `at`, the length cut and the length put), bytes (of each what the one side
// has and then what the other has: what was cut first, or, `turned`, what is put first), turned }. createSplices makes one, undoSplices
// turns it (the bytes the same ones, not a copy), splicesOf gives a short one as [{ at, cut, put }]. Pure: no Node, no I/O.

const same = (a, aFrom, b, bFrom, length) => {
  for (let index = 0; index < length; index += 1) if (a[aFrom + index] !== b[bFrom + index]) return false;
  return true;
};
const room = (list, needed) => {
  if (needed <= list.length) return list;
  const out = new list.constructor(Math.max(needed, list.length * 2));
  out.set(list);
  return out;
};

/** A list of splices being made: add(at, cut, put) in the order of the part (one that changes nothing is left out), done() the list. */
export function createSplices() {
  let places = new Uint32Array(48);
  let bytes = new Uint8Array(1_024);
  let [count, length, last] = [0, 0, 0];
  return {
    add(at, cut, put) {
      if (at < last) throw new Error(`a splice at ${at}, after one that ends at ${last}`);
      last = at + cut.length;
      if (cut.length === put.length && same(cut, 0, put, 0, cut.length)) return;
      places = room(places, count + 3);
      bytes = room(bytes, length + cut.length + put.length);
      places[count] = at;
      places[count + 1] = cut.length;
      places[count + 2] = put.length;
      bytes.set(cut, length);
      bytes.set(put, length + cut.length);
      count += 3;
      length += cut.length + put.length;
    },
    done: () => ({ places: places.slice(0, count), bytes: bytes.slice(0, length), turned: false }),
  };
}

/** How many splices a list has. */
export const countOf = ({ places }) => places.length / 3;
/** A list as [{ at, cut, put }], views of its bytes: for a short one. */
export function splicesOf({ places, bytes, turned }) {
  const out = [];
  let from = 0;
  for (let index = 0; index < places.length; index += 3) {
    const [at, cut, put] = [places[index], places[index + 1], places[index + 2]];
    const middle = from + (turned ? put : cut);
    const [first, second] = [bytes.subarray(from, middle), bytes.subarray(middle, from + cut + put)];
    out.push(turned ? { at, cut: second, put: first } : { at, cut: first, put: second });
    from += cut + put;
  }
  return out;
}
/** A list of `splices` ([{ at, cut, put }], in any order: those of one place as they are given). */
export function splicesFrom(splices) {
  const list = createSplices();
  for (const { at, cut, put } of [...splices].sort((a, b) => a.at - b.at)) list.add(at, cut, put);
  return list.done();
}
/** The splices of two lists over the same part as one. */
export const joinedSplices = (a, b) => splicesFrom([...splicesOf(a), ...splicesOf(b)]);

/** How many bytes longer a part is after `splices` (shorter: below 0). */
export function growthOf({ places }) {
  let sum = 0;
  for (let index = 0; index < places.length; index += 3) sum += places[index + 2] - places[index + 1];
  return sum;
}

/** The splices that undo `splices`: on the part as they left it, to the bytes there were. */
export function undoSplices({ places, bytes, turned }) {
  const out = new Uint32Array(places.length);
  let moved = 0;
  for (let index = 0; index < places.length; index += 3) {
    const [at, cut, put] = [places[index], places[index + 1], places[index + 2]];
    out[index] = at + moved;
    out[index + 1] = put;
    out[index + 2] = cut;
    moved += put - cut;
  }
  return { places: out, bytes, turned: !turned };
}

/** The blocks of a part (an iterable of Uint8Array, async or not) with `splices` made in it, in blocks of `size` or more. */
export async function* splicedBlocks(blocks, { places, bytes: held, turned }, size = 1 << 16) {
  let index = 0;
  let own = 0; // where the bytes of splice `index` are in `held`
  let place = 0; // the part's bytes that went by
  let cut = 0; // of the splice under way: how many of its bytes went by
  let out = new Uint8Array(size);
  let kept = 0;
  const ready = [];
  const flush = () => {
    if (kept === 0) return;
    ready.push(out.subarray(0, kept));
    out = new Uint8Array(size);
    kept = 0;
  };
  const put = (bytes, from, to) => {
    const length = to - from;
    if (length === 0) return;
    if (length >= size) {
      flush();
      ready.push(bytes.subarray(from, to));
      return;
    }
    if (kept + length > size) flush();
    if (length > 64) out.set(bytes.subarray(from, to), kept);
    else for (let at = 0; at < length; at += 1) out[kept + at] = bytes[from + at];
    kept += length;
  };
  for await (const block of blocks) {
    let from = 0;
    while (index < places.length && places[index] < place + block.length) {
      const [cutLength, putLength] = [places[index + 1], places[index + 2]];
      if (cut === 0) {
        put(block, from, places[index] - place);
        from = places[index] - place;
        const at = turned ? own : own + cutLength;
        put(held, at, at + putLength);
      }
      const length = Math.min(cutLength - cut, block.length - from);
      if (!same(held, (turned ? own + putLength : own) + cut, block, from, length)) throw new PatchError("changed");
      cut += length;
      from += length;
      if (cut < cutLength) break; // the rest of it is in the next block
      cut = 0;
      own += cutLength + putLength;
      index += 3;
    }
    put(block, from, block.length);
    place += block.length;
    while (ready.length) yield ready.shift();
  }
  for (; index < places.length; index += 3) {
    if (cut !== 0 || places[index] !== place || places[index + 1] !== 0) throw new PatchError("changed");
    put(held, own, own + places[index + 2]);
    own += places[index + 2];
  }
  flush();
  while (ready.length) yield ready.shift();
}

/** A part held whole with `splices` made in it. */
export function spliceBytes(bytes, splices) {
  const out = new Uint8Array(bytes.length + growthOf(splices));
  let from = 0;
  let to = 0;
  for (const { at, cut, put } of splicesOf(splices)) {
    if (at < from || at + cut.length > bytes.length || !same(cut, 0, bytes, at, cut.length)) throw new PatchError("changed");
    out.set(bytes.subarray(from, at), to);
    to += at - from;
    out.set(put, to);
    to += put.length;
    from = at + cut.length;
  }
  out.set(bytes.subarray(from), to);
  return out;
}
