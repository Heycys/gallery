// A minimal OLE compound file (the container of an old .xls and of a password-protected .xlsx) holding the named streams, for the
// samples that must be those without a copy of Excel: version 3 (512-byte sectors), every stream at least 4096 bytes (no mini stream),
// the directory a plain chain of right siblings. Enough for a reader that lists the directory and the names in it; not a file
// Excel would open. Nothing here is read by the product.
const SECTOR = 512;
const FREE = 0xffffffff;
const END_OF_CHAIN = 0xfffffffe;
const FAT_SECTOR = 0xfffffffd;
const NO_STREAM = 0xffffffff;

function entry(name, type, { child = NO_STREAM, right = NO_STREAM, start = END_OF_CHAIN, size = 0 } = {}) {
  const bytes = Buffer.alloc(128);
  const text = Buffer.from(name, "utf16le");
  if (text.length > 62) throw new Error(`a name of the directory is at most 31 characters: ${name}`);
  text.copy(bytes, 0);
  bytes.writeUInt16LE(text.length + 2, 64);
  bytes.writeUInt8(type, 66);
  bytes.writeUInt8(1, 67); // black
  bytes.writeUInt32LE(NO_STREAM, 68); // left sibling
  bytes.writeUInt32LE(right, 72);
  bytes.writeUInt32LE(child, 76);
  bytes.writeUInt32LE(start, 116);
  bytes.writeUInt32LE(size, 120);
  return bytes;
}

/** The compound file with `streams` ([{ name, data }]) as a Buffer. */
export function oleFile(streams) {
  const padded = streams.map((stream) => {
    const data = Buffer.from(stream.data);
    const length = Math.max(4096, Math.ceil(data.length / SECTOR) * SECTOR);
    const bytes = Buffer.alloc(length);
    data.copy(bytes);
    return { name: stream.name, bytes, size: Math.max(4096, data.length) };
  });
  const directorySectors = Math.ceil((1 + padded.length) / 4);
  const dataSectors = padded.map((stream) => stream.bytes.length / SECTOR);
  const total = 1 + directorySectors + dataSectors.reduce((sum, count) => sum + count, 0); // the one FAT sector, the directory, the streams
  if (total > 128) throw new Error("one FAT sector holds 128 entries: too many streams for the minimal writer");
  const fat = Buffer.alloc(SECTOR, 0xff);
  const chain = (first, count) => {
    for (let at = 0; at < count; at += 1) fat.writeUInt32LE(at === count - 1 ? END_OF_CHAIN : first + at + 1, (first + at) * 4);
  };
  fat.writeUInt32LE(FAT_SECTOR, 0);
  chain(1, directorySectors);
  let next = 1 + directorySectors;
  const starts = [];
  dataSectors.forEach((count) => {
    starts.push(next);
    chain(next, count);
    next += count;
  });
  const entries = [entry("Root Entry", 5, { child: padded.length ? 1 : NO_STREAM })];
  padded.forEach((stream, at) => entries.push(entry(stream.name, 2, { right: at + 1 < padded.length ? at + 2 : NO_STREAM, start: starts[at], size: stream.size })));
  while (entries.length < directorySectors * 4) entries.push(Buffer.alloc(128));
  const header = Buffer.alloc(SECTOR, 0);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0);
  header.writeUInt16LE(0x003e, 24);
  header.writeUInt16LE(3, 26);
  header.writeUInt16LE(0xfffe, 28);
  header.writeUInt16LE(9, 30);
  header.writeUInt16LE(6, 32);
  header.writeUInt32LE(1, 44); // FAT sectors
  header.writeUInt32LE(1, 48); // the first directory sector
  header.writeUInt32LE(4096, 56); // the mini stream cutoff
  header.writeUInt32LE(END_OF_CHAIN, 60); // no mini FAT
  header.writeUInt32LE(END_OF_CHAIN, 68); // no DIFAT sectors
  for (let at = 0; at < 109; at += 1) header.writeUInt32LE(at === 0 ? 0 : FREE, 76 + at * 4);
  return Buffer.concat([header, fat, ...entries, ...padded.map((stream) => stream.bytes)]);
}
