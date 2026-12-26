// Zstandard (RFC 8878) unpacked as it comes in, for the window's files (./unpack.mjs): a static host packs with gzip and nothing better, and the browsers unpack no more than that
// themselves (DecompressionStream). Only what the build makes (../packs.mjs): one frame that says its size, no dictionary, no checksum looked at. All of what is unpacked lies in one
// piece of memory, which is the window a copy looks back into.
//
//   const { push, out } = unzstd()     push(bytes) takes the next bytes and says how many of `out()` are there by now; it throws where they are no such frame

const LL = [[...Array(16).keys(), 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536], [...Array(16).fill(0), 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]];
const ML = [[...Array.from({ length: 32 }, (_, i) => i + 3), 35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539], [...Array(32).fill(0), 1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]];
const wrong = (what) => { throw new Error(`zstd: ${what}`); };

/** An FSE table of the counts `norm` (-1: less than one), 2^log states: what each says, how many bits lead on from it, and from where. */
function table(norm, log) {
  const size = 1 << log;
  const [says, bits, base] = [new Uint8Array(size), new Uint8Array(size), new Uint16Array(size)];
  const next = norm.map((n) => (n === -1 ? 1 : n));
  let high = size - 1;
  norm.forEach((n, s) => { if (n === -1) says[high--] = s; });
  const step = (size >> 1) + (size >> 3) + 3;
  let at = 0;
  norm.forEach((n, s) => { for (let i = 0; i < n; i++) { says[at] = s; do at = (at + step) & (size - 1); while (at > high); } });
  if (at) wrong("a table that does not close");
  for (let i = 0; i < size; i++) { const n = next[says[i]]++; bits[i] = log - (31 - Math.clz32(n)); base[i] = (n << bits[i]) - size; }
  return { says, bits, base, log };
}
const only = (symbol) => ({ says: new Uint8Array([symbol]), bits: new Uint8Array(1), base: new Uint16Array(1), log: 0 });
const GIVEN = [
  table([4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1], 6),
  table([1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1], 5),
  table([1, 4, 3, 2, 2, 2, 2, 2, 2, ...Array(37).fill(1), -1, -1, -1, -1, -1, -1, -1], 6),
];

/** The counts written at `from` of `b`: { norm, log, to }. */
function counts(b, from, most) {
  let at = from * 8;
  const peek = (n) => ((b[at >> 3] | (b[(at >> 3) + 1] << 8) | (b[(at >> 3) + 2] << 16)) >>> (at & 7)) & ((1 << n) - 1);
  const log = peek(4) + 5;
  if (log > most) wrong("a table too large");
  at += 4;
  const norm = [];
  let left = (1 << log) + 1;
  let [edge, wide] = [1 << log, log + 1];
  while (left > 1) {
    const max = 2 * edge - 1 - left;
    let n = peek(wide - 1);
    if (n < max) at += wide - 1; else { n = peek(wide); if (n >= edge) n -= max; at += wide; }
    n -= 1;
    left -= Math.abs(n);
    norm.push(n);
    if (n === 0) for (;;) { const more = peek(2); at += 2; for (let i = 0; i < more; i++) norm.push(0); if (more < 3) break; }
    while (left < edge && edge > 1) { edge >>= 1; wide -= 1; }
  }
  if (left !== 1) wrong("counts that do not add up");
  return { norm, log, to: (at + 7) >> 3 };
}

/** Bits read from the last byte back to the first: where they begin, under the highest one that is set. */
const last = (b, end) => (b[end - 1] ? end * 8 - 8 + (31 - Math.clz32(b[end - 1])) : wrong("bits without an end"));

export function unzstd() {
  let out = null;
  let done = 0; // of `out`
  let kept = new Uint8Array(0); // what came in and is not used yet
  let over = false;
  let huff = null; // { says, bits, log }
  let tables = [null, null, null]; // of lengths of letters, of ways back, of lengths of copies
  let [r1, r2, r3] = [1, 4, 8]; // the last three ways back
  const letters = new Uint8Array((1 << 17) + 32);

  function head(b) {
    if (b.length < 14) return 0;
    if (b[0] !== 0x28 || b[1] !== 0xb5 || b[2] !== 0x2f || b[3] !== 0xfd) wrong("no such frame");
    const about = b[4];
    if (about & 3) wrong("a dictionary");
    let at = 5 + (about & 32 ? 0 : 1);
    const wide = [about & 32 ? 1 : 0, 2, 4, 8][about >> 6];
    if (!wide) wrong("no size said");
    let size = wide === 2 ? 256 : 0;
    for (let i = 0; i < wide; i++) size += b[at + i] * 2 ** (8 * i);
    at += wide;
    out = new Uint8Array(size);
    return at;
  }

  /** The table for letters written at `from`; says where it ends. */
  function letterTable(b, from) {
    const n = b[from];
    const weights = [];
    let to;
    if (n >= 128) {
      to = from + 1 + ((n - 127 + 1) >> 1);
      for (let i = 0; i < n - 127; i++) weights.push(i & 1 ? b[from + 1 + (i >> 1)] & 15 : b[from + 1 + (i >> 1)] >> 4);
    } else {
      to = from + 1 + n;
      const { norm, log, to: begins } = counts(b, from + 1, 6);
      const t = table(norm, log);
      let at = last(b, to);
      const end = begins * 8;
      const read = (n) => { at -= n; let value = 0; for (let i = n - 1; i >= 0; i--) { const bit = at + i; value = (value << 1) | (bit >= end ? (b[bit >> 3] >> (bit & 7)) & 1 : 0); } return value; };
      const states = [read(log), read(log)];
      for (let turn = 0; ; turn ^= 1) {
        const s = states[turn];
        weights.push(t.says[s]);
        states[turn] = t.base[s] + read(t.bits[s]);
        if (at < end) { weights.push(t.says[states[turn ^ 1]]); break; }
        if (weights.length > 255) wrong("too many letters");
      }
    }
    let sum = 0;
    for (const w of weights) if (w) sum += 1 << (w - 1);
    const log = 32 - Math.clz32(sum);
    const rest = (1 << log) - sum;
    if (rest & (rest - 1) || log > 12) wrong("letters that do not add up");
    weights.push(32 - Math.clz32(rest));
    const [says, bits] = [new Uint8Array(1 << log), new Uint8Array(1 << log)];
    let at = 0;
    for (let w = 1; w <= log; w++) weights.forEach((each, s) => { if (each === w) { const wide = 1 << (w - 1); says.fill(s, at, at + wide); bits.fill(log + 1 - w, at, at + wide); at += wide; } });
    huff = { says, bits, log };
    return to;
  }
  function stream(b, from, to, into, count) {
    const { says, bits, log } = huff;
    const mask = (1 << log) - 1;
    const first = from * 8;
    let at = last(b, to);
    for (let i = 0; i < count; i++) {
      const low = at - log;
      let seen;
      if (low >= first) { const y = low >> 3; seen = ((b[y] | (b[y + 1] << 8) | (b[y + 2] << 16)) >>> (low & 7)) & mask; }
      else { const y = from; seen = (((b[y] | (b[y + 1] << 8) | (b[y + 2] << 16)) & ((1 << (at - first)) - 1)) << (first - low)) & mask; }
      letters[into + i] = says[seen];
      at -= bits[seen];
    }
    if (at !== first) wrong("letters that do not end");
  }

  function block(b, from, to) {
    // The letters.
    const kind = b[from] & 3;
    const form = (b[from] >> 2) & 3;
    let count;
    let at;
    if (kind < 2) {
      if (!(form & 1)) { count = b[from] >> 3; at = from + 1; } else if (form === 1) { count = (b[from] >> 4) + (b[from + 1] << 4); at = from + 2; } else { count = (b[from] >> 4) + (b[from + 1] << 4) + (b[from + 2] << 12); at = from + 3; }
      if (kind === 0) { letters.set(b.subarray(at, at + count)); at += count; } else letters.fill(b[at++], 0, count);
    } else {
      const wide = [10, 10, 14, 18][form];
      const long = [3, 3, 4, 5][form];
      let all = 0;
      for (let i = long - 1; i >= 0; i--) all = all * 256 + b[from + i];
      count = Math.floor(all / 16) % (1 << wide);
      const size = Math.floor(all / 16 / (1 << wide));
      at = from + long;
      const end = at + size;
      if (kind === 2) at = letterTable(b, at); else if (!huff) wrong("no letters before");
      if (form === 0) stream(b, at, end, 0, count);
      else {
        const part = (count + 3) >> 2;
        let begins = at + 6;
        for (let i = 0; i < 4; i++) {
          const ends = i < 3 ? begins + b[at + 2 * i] + (b[at + 2 * i + 1] << 8) : end;
          stream(b, begins, ends, part * i, i < 3 ? part : count - 3 * part);
          begins = ends;
        }
      }
      at = end;
    }
    // The copies between them.
    let copies = b[at++];
    if (copies === 255) { copies = b[at] + (b[at + 1] << 8) + 0x7f00; at += 2; } else if (copies >= 128) copies = ((copies - 128) << 8) + b[at++];
    let used = 0; // of the letters
    let d = done;
    if (copies) {
      const modes = b[at++];
      for (let i = 0; i < 3; i++) {
        const mode = (modes >> (6 - 2 * i)) & 3;
        if (mode === 0) tables[i] = GIVEN[i];
        else if (mode === 1) tables[i] = only(b[at++]);
        else if (mode === 2) { const { norm, log, to: ends } = counts(b, at, [9, 8, 9][i]); tables[i] = table(norm, log); at = ends; }
        else if (!tables[i]) wrong("no table before");
      }
      const [ll, of, ml] = tables;
      let bit = last(b, to);
      const first = at * 8;
      const read = (n) => { // (n: 24 at most)
        bit -= n;
        const y = bit >> 3;
        return ((b[y] | (b[y + 1] << 8) | (b[y + 2] << 16) | (b[y + 3] << 24)) >>> (bit & 7)) & ((1 << n) - 1);
      };
      let l = read(ll.log);
      let o = read(of.log);
      let m = read(ml.log);
      const [llBase, llMore] = LL;
      const [mlBase, mlMore] = ML;
      for (let i = 0; ; ) {
        const code = of.says[o];
        const way = code > 24 ? 2 ** code + read(code - 24) * 2 ** 24 + read(24) : (1 << code) + read(code);
        const mc = ml.says[m];
        const long = mlBase[mc] + read(mlMore[mc]);
        const lc = ll.says[l];
        const some = llBase[lc] + read(llMore[lc]);
        let back;
        if (way > 3) { back = way - 3; r3 = r2; r2 = r1; r1 = back; }
        else {
          const which = some ? way : way + 1;
          if (which === 1) back = r1;
          else if (which === 2) { back = r2; r2 = r1; r1 = back; }
          else { back = which === 3 ? r3 : r1 - 1; r3 = r2; r2 = r1; r1 = back; }
        }
        if (some < 24) for (let k = 0; k < some; k++) out[d + k] = letters[used + k]; else out.set(letters.subarray(used, used + some), d);
        used += some;
        d += some;
        const s = d - back;
        if (s < 0 || d + long > out.length) wrong("a copy of what is not there");
        if (long > 24 && back >= long) out.copyWithin(d, s, s + long); else for (let k = 0; k < long; k++) out[d + k] = out[s + k];
        d += long;
        if (++i === copies) break;
        l = ll.base[l] + read(ll.bits[l]);
        m = ml.base[m] + read(ml.bits[m]);
        o = of.base[o] + read(of.bits[o]);
      }
      if (bit !== first) wrong("copies that do not end");
    }
    out.set(letters.subarray(used, count), d);
    done = d + count - used;
  }

  return {
    out: () => out,
    push(bytes) {
      if (kept.length) { const both = new Uint8Array(kept.length + bytes.length); both.set(kept); both.set(bytes, kept.length); kept = both; } else kept = bytes;
      let at = 0;
      if (!out) { at = head(kept); if (!at) return 0; }
      while (!over && kept.length >= at + 3) {
        const about = kept[at] | (kept[at + 1] << 8) | (kept[at + 2] << 16);
        const [kind, size] = [(about >> 1) & 3, about >> 3];
        const to = at + 3 + (kind === 1 ? 1 : size);
        if (kept.length < to) break;
        if (kind === 0) { out.set(kept.subarray(at + 3, to), done); done += size; }
        else if (kind === 1) { out.fill(kept[at + 3], done, done + size); done += size; }
        else if (kind === 2) block(kept, at + 3, to);
        else wrong("a block of no kind");
        over = Boolean(about & 1);
        at = to;
      }
      kept = kept.slice(at);
      if (over && done !== out.length) wrong("less than was said");
      return done;
    },
  };
}
