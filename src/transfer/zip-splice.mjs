import zlib from "node:zlib";

// A zip changed in place of its parts (docs/folders.md "Editing a workbook"): some entries packed anew, some put in, some taken out,
// and every other one, its local header and its packed bytes, copied as it lies there. What ./zip.mjs reads and writes whole, this
// says as pieces of the old file and new bytes between them, so that a workbook of 50 MB with one cell changed is not packed again,
// and what is in it that nobody here knows (a chart, a macro, a program's own extension) is the same bytes after as before.
//   - The directory keeps its order, each entry's times, flags, extra fields and comment, and the zip's own comment; an entry copied
//     has only its place written anew. No change at all: one piece, the file itself.
//   - An entry packed anew keeps its local header (name, times, extra fields) with its sizes and checksum in it, deflated; the flag
//     that says they come behind the bytes goes, and so does what came there. One put in goes behind the last, with no time of its own
//     (1980, as Office writes it).
//   - A zip whose parts are not surely told apart is not spliced (ZipSpliceError "zip", its `why`): zip64, an encrypted entry, two
//     entries of one name (the case folded: a package's names are the same in any case), a method but store and deflate, a local header
//     that is not the directory's, entries over one another, bytes between the directory and the end.
// Reads by `read(position, length)` → a Buffer (or a promise of one); writes nothing: the caller plays the pieces (src/server/
// document-writes.mjs rewriteFile takes them as they are: every byte of the old file once, in order).

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const LOCATOR64 = 0x07064b50;
const MAX32 = 0xffffffff;
const UTF8 = 0x0800;
const BEHIND = 0x0008; // the sizes and the checksum come behind the bytes
const ENCRYPTED = 0x0001 | 0x0040 | 0x2000;
const DATE_NONE = 0x21; // 1980-01-01
const EXTRA64 = 0x0001;

/** What an entry packed anew may be larger than it was, at most (bytes, unpacked), and one put in be. */
export const GROWTH_MOST = 64 * 1024 * 1024;

export class ZipSpliceError extends Error {
  constructor(why, detail = "") {
    super(`zip: ${why}${detail ? ` (${detail})` : ""}`);
    this.code = "zip";
    this.why = why;
    this.detail = detail;
  }
}

const utf8 = new TextDecoder("utf-8", { fatal: true });
const nameOf = (bytes) => {
  try {
    return utf8.decode(bytes);
  } catch {
    throw new ZipSpliceError("name", "not UTF-8");
  }
};

// The fields of an extra field: [id, from, to] of each (from: where its id is).
function* fieldsOf(extra) {
  for (let at = 0; at + 4 <= extra.length;) {
    const to = at + 4 + extra.readUInt16LE(at + 2);
    if (to > extra.length) return;
    yield [extra.readUInt16LE(at), at, to];
    at = to;
  }
}

/**
 * The zip of `size` bytes that `read` reads, to be spliced: { size, read, entries ([{ name, method, flags, crc, packedSize, size,
 * local, data (where its bytes begin), next (where the next entry, or the directory, does), record (its line of the directory) }] in
 * the directory's order, folders' entries with them), directory (where that begins), end (the end record with its comment) }.
 */
export async function openSplice({ size, read }) {
  const tailLength = Math.min(size, 22 + 0xffff);
  const tail = await read(size - tailLength, tailLength);
  let at = tail.length - 22;
  while (at >= 0 && !(tail.readUInt32LE(at) === END && at + 22 + tail.readUInt16LE(at + 20) === tail.length)) at -= 1;
  if (at < 0) throw new ZipSpliceError("end");
  const end = Buffer.from(tail.subarray(at));
  const endAt = size - tailLength + at;
  const count = end.readUInt16LE(10);
  const length = end.readUInt32LE(12);
  const directory = end.readUInt32LE(16);
  if (count === 0xffff || length === MAX32 || directory === MAX32 || size >= MAX32 || (endAt >= 20 && (await read(endAt - 20, 4)).readUInt32LE(0) === LOCATOR64)) throw new ZipSpliceError("zip64");
  if (end.readUInt16LE(4) !== 0 || end.readUInt16LE(6) !== 0 || end.readUInt16LE(8) !== count) throw new ZipSpliceError("disks");
  if (directory + length !== endAt) throw new ZipSpliceError("directory");
  const lines = await read(directory, length);
  const entries = [];
  const names = new Set();
  let place = 0;
  for (let index = 0; index < count; index += 1) {
    if (place + 46 > lines.length || lines.readUInt32LE(place) !== CENTRAL) throw new ZipSpliceError("directory");
    const [nameLength, extraLength, commentLength] = [28, 30, 32].map((offset) => lines.readUInt16LE(place + offset));
    const record = Buffer.from(lines.subarray(place, place + 46 + nameLength + extraLength + commentLength));
    if (record.length !== 46 + nameLength + extraLength + commentLength) throw new ZipSpliceError("directory");
    place += record.length;
    const nameBytes = record.subarray(46, 46 + nameLength);
    const entry = { name: nameOf(nameBytes), flags: record.readUInt16LE(8), method: record.readUInt16LE(10), crc: record.readUInt32LE(16), packedSize: record.readUInt32LE(20), size: record.readUInt32LE(24), local: record.readUInt32LE(42), data: 0, next: 0, record };
    if (entry.flags & ENCRYPTED || entry.method === 99) throw new ZipSpliceError("encrypted", entry.name);
    if (entry.method !== 0 && entry.method !== 8) throw new ZipSpliceError("method", entry.name);
    if ([entry.packedSize, entry.size, entry.local].includes(MAX32) || record.readUInt16LE(34) !== 0) throw new ZipSpliceError("zip64", entry.name);
    if ([...fieldsOf(record.subarray(46 + nameLength, 46 + nameLength + extraLength))].some(([id]) => id === EXTRA64)) throw new ZipSpliceError("zip64", entry.name);
    const folded = entry.name.toLowerCase();
    if (names.has(folded)) throw new ZipSpliceError("two of one name", entry.name);
    names.add(folded);
    entries.push(entry);
  }
  if (place !== lines.length) throw new ZipSpliceError("directory");
  const byPlace = [...entries].sort((a, b) => a.local - b.local);
  for (const [index, entry] of byPlace.entries()) {
    entry.next = byPlace[index + 1]?.local ?? directory;
    if (entry.local + 30 > entry.next) throw new ZipSpliceError("local", entry.name);
    const head = await read(entry.local, 30);
    const nameLength = entry.record.readUInt16LE(28);
    if (head.readUInt32LE(0) !== LOCAL || head.readUInt16LE(26) !== nameLength || head.readUInt16LE(8) !== entry.method) throw new ZipSpliceError("local", entry.name);
    entry.data = entry.local + 30 + nameLength + head.readUInt16LE(28);
    if (entry.data + entry.packedSize > entry.next) throw new ZipSpliceError("overlap", entry.name);
    if (!(await read(entry.local + 30, nameLength)).equals(entry.record.subarray(46, 46 + nameLength))) throw new ZipSpliceError("local", entry.name);
  }
  return { size, read, entries, directory, end };
}

/** A zip opened for splicing as ../formats/xlsx/package.mjs takes one: { entries (its files), stream(entry) }, each entry held to its size and checksum. */
export function packageZip(zip, { chunk = 1 << 16 } = {}) {
  return {
    entries: zip.entries.filter((entry) => !entry.name.endsWith("/")),
    async *stream(entry) {
      let size = 0;
      let crc = 0;
      const packed = (async function* () {
        for (let at = entry.data; at < entry.data + entry.packedSize; at += chunk) yield await zip.read(at, Math.min(chunk, entry.data + entry.packedSize - at));
      })();
      for await (const block of entry.method === 0 ? packed : through(packed, zlib.createInflateRaw({ chunkSize: Math.max(64, chunk) }))) {
        size += block.length;
        if (size > entry.size) throw Object.assign(new Error(`${entry.name}: larger than it says`), { code: "size" });
        crc = zlib.crc32(block, crc);
        yield block;
      }
      if (size !== entry.size) throw Object.assign(new Error(`${entry.name}: not the size it says`), { code: "size" });
      if (crc !== entry.crc) throw new ZipSpliceError("checksum", entry.name);
    },
  };
}

// The blocks of `source` through the zlib stream `stream`, a few at a time.
async function* through(source, stream) {
  let failed = null;
  const fed = (async () => {
    try {
      for await (const block of source) {
        if (stream.destroyed) return;
        if (!stream.write(block)) {
          await new Promise((resolve) => {
            const go = () => {
              stream.off("drain", go);
              stream.off("close", go);
              resolve();
            };
            stream.on("drain", go);
            stream.on("close", go);
          });
        }
      }
      if (!stream.destroyed) stream.end();
    } catch (error) {
      failed = error;
      stream.destroy(error);
    }
  })();
  try {
    yield* stream;
  } catch (error) {
    throw failed ?? error;
  } finally {
    stream.destroy();
    await fed;
  }
}

/** The blocks of an entry (an iterable of Uint8Array, async or not) deflated: { bytes, size, crc }; more than `most` bytes of them are refused. */
async function pack(blocks, most, name, level) {
  let size = 0;
  let crc = 0;
  const counted = (async function* () {
    for await (const block of blocks) {
      size += block.length;
      if (size > most) throw new ZipSpliceError("large", name);
      crc = zlib.crc32(block, crc);
      yield block;
    }
  })();
  const out = [];
  for await (const block of through(counted, zlib.createDeflateRaw({ level, chunkSize: 1 << 17 }))) out.push(block);
  return { bytes: Buffer.concat(out), size, crc };
}

/**
 * The zip `zip` (openSplice) with entries changed: `changed` (Map: name → the entry's new blocks), `added` ([{ name, bytes }]),
 * `removed` ([name]). → { size (the new file's), pieces }: the pieces in order, { from, to, copy: true } a run of the old file kept,
 * { from, to, copy: false } one left out, { bytes } new ones; the runs cover the old file whole, each byte once.
 */
export async function spliceZip(zip, { changed = new Map(), added = [], removed = [] }, { level = 6 } = {}) {
  const byName = new Map(zip.entries.map((entry) => [entry.name, entry]));
  const gone = new Set(removed);
  for (const name of [...changed.keys(), ...gone]) if (!byName.has(name)) throw new ZipSpliceError("missing", name);
  const folded = new Set(zip.entries.filter((entry) => !gone.has(entry.name)).map((entry) => entry.name.toLowerCase()));
  for (const { name } of added) {
    if (folded.has(name.toLowerCase())) throw new ZipSpliceError("two of one name", name);
    folded.add(name.toLowerCase());
  }
  if (changed.size + added.length + gone.size === 0) return { size: zip.size, pieces: [{ from: 0, to: zip.size, copy: true }] };

  const pieces = [];
  let at = 0; // of the new file
  const old = (from, to, copy) => {
    if (from === to) return;
    const last = pieces[pieces.length - 1];
    if (last && last.to === from && last.copy === copy) last.to = to;
    else pieces.push({ from, to, copy });
    if (copy) at += to - from;
  };
  const put = (bytes) => {
    pieces.push({ bytes });
    at += bytes.length;
  };
  const records = new Map();
  const place = (entry, local, packed = null) => {
    const record = Buffer.from(entry.record);
    if (packed) sized(record, 8, 10, 16, packed);
    record.writeUInt32LE(local, 42);
    records.set(entry.name, record);
  };
  // The flags, the method, the checksum and the sizes of a header (a local one's or a line's of the directory).
  const sized = (head, flags, method, crc, packed) => {
    head.writeUInt16LE(head.readUInt16LE(flags) & ~BEHIND, flags);
    head.writeUInt16LE(Math.max(20, head.readUInt16LE(flags - 2)), flags - 2);
    head.writeUInt16LE(8, method);
    head.writeUInt32LE(packed.crc, crc);
    head.writeUInt32LE(packed.bytes.length, crc + 4);
    head.writeUInt32LE(packed.size, crc + 8);
  };

  const byPlace = [...zip.entries].sort((a, b) => a.local - b.local);
  old(0, byPlace[0]?.local ?? zip.directory, true); // what a program put before the first entry
  for (const entry of byPlace) {
    if (gone.has(entry.name)) {
      old(entry.local, entry.next, false);
      continue;
    }
    if (!changed.has(entry.name)) {
      place(entry, at);
      old(entry.local, entry.next, true);
      continue;
    }
    const packed = await pack(changed.get(entry.name), entry.size + GROWTH_MOST, entry.name, level);
    const head = withoutZip64(await zip.read(entry.local, entry.data - entry.local));
    sized(head, 6, 8, 14, packed);
    place(entry, at, packed);
    old(entry.local, entry.next, false);
    put(head);
    put(packed.bytes);
  }
  const news = [];
  for (const { name, bytes } of added) {
    const packed = await pack([bytes], GROWTH_MOST, name, level);
    const nameBytes = Buffer.from(name, "utf8");
    const flags = /^[\u0000-\u007f]*$/.test(name) ? 0 : UTF8; // eslint-disable-line no-control-regex
    const head = Buffer.alloc(30 + nameBytes.length);
    head.writeUInt32LE(LOCAL, 0);
    head.writeUInt16LE(flags, 6);
    head.writeUInt16LE(DATE_NONE, 12);
    head.writeUInt16LE(nameBytes.length, 26);
    nameBytes.copy(head, 30);
    sized(head, 6, 8, 14, packed);
    const record = Buffer.alloc(46 + nameBytes.length);
    record.writeUInt32LE(CENTRAL, 0);
    record.writeUInt16LE(20, 4);
    record.writeUInt16LE(flags, 8);
    record.writeUInt16LE(DATE_NONE, 14);
    record.writeUInt16LE(nameBytes.length, 28);
    nameBytes.copy(record, 46);
    sized(record, 8, 10, 16, packed);
    record.writeUInt32LE(at, 42);
    news.push(record);
    put(head);
    put(packed.bytes);
  }
  const lines = Buffer.concat([...zip.entries.filter((entry) => records.has(entry.name)).map((entry) => records.get(entry.name)), ...news]);
  const count = zip.entries.length - gone.size + added.length;
  if (count >= 0xffff || at + lines.length >= MAX32) throw new ZipSpliceError("zip64");
  const end = Buffer.from(zip.end);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(lines.length, 12);
  end.writeUInt32LE(at, 16);
  old(zip.directory, zip.size, false);
  put(Buffer.concat([lines, end]));
  return { size: at, pieces };
}

// A local header without a zip64 field some programs leave in it though the sizes need none: it would say the old ones.
function withoutZip64(head) {
  const from = 30 + head.readUInt16LE(26);
  const field = [...fieldsOf(head.subarray(from))].find(([id]) => id === EXTRA64);
  if (!field) return Buffer.from(head);
  const out = Buffer.concat([head.subarray(0, from + field[1]), head.subarray(from + field[2])]);
  out.writeUInt16LE(out.length - from, 28);
  return out;
}

/** The new file as `spliceZip` says it, read before it is written (to open it again and hold it to what was asked): { size, read }. */
export function splicedSource(zip, { size, pieces }) {
  const kept = [];
  let at = 0;
  for (const piece of pieces) {
    if (piece.copy === false) continue;
    const length = piece.bytes ? piece.bytes.length : piece.to - piece.from;
    kept.push({ at, length, piece });
    at += length;
  }
  return {
    size,
    async read(position, length) {
      if (position < 0 || position + length > size) throw new ZipSpliceError("end");
      let low = 0;
      let high = kept.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (kept[mid].at + kept[mid].length <= position) low = mid + 1;
        else high = mid;
      }
      const out = [];
      for (let from = position; from < position + length; low += 1) {
        const each = kept[low];
        const inside = from - each.at;
        const take = Math.min(each.length - inside, position + length - from);
        out.push(each.piece.bytes ? each.piece.bytes.subarray(inside, inside + take) : await zip.read(each.piece.from + inside, take));
        from += take;
      }
      return out.length === 1 ? out[0] : Buffer.concat(out);
    },
  };
}
