// A zip writer for the xlsx corpus, apart from src/transfer/zip.mjs on purpose: the files made here must come out the same every time
// (a fixed time stamp, a fixed order, one deflate level), may lie about their sizes (the zip-bomb sample), and the big ones are
// written a chunk at a time with the CRC counted as it goes (generate.mjs). Nothing here is read by the product.
import fs from "node:fs";
import zlib from "node:zlib";

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const UTF8 = 0x0800;
/** 2026-01-01 00:00:00 as DOS writes it. */
export const DOS_TIME = 0;
export const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
const MAX32 = 0xffffffff;

function localHeader(name, method, crc, packed, size) {
  const head = Buffer.alloc(30);
  head.writeUInt32LE(LOCAL, 0);
  head.writeUInt16LE(20, 4);
  head.writeUInt16LE(UTF8, 6);
  head.writeUInt16LE(method, 8);
  head.writeUInt16LE(DOS_TIME, 10);
  head.writeUInt16LE(DOS_DATE, 12);
  head.writeUInt32LE(crc >>> 0, 14);
  head.writeUInt32LE(packed, 18);
  head.writeUInt32LE(size, 22);
  head.writeUInt16LE(Buffer.byteLength(name), 26);
  head.writeUInt16LE(0, 28);
  return head;
}

function centralEntry(name, method, crc, packed, size, offset) {
  const entry = Buffer.alloc(46);
  entry.writeUInt32LE(CENTRAL, 0);
  entry.writeUInt16LE(20, 4);
  entry.writeUInt16LE(20, 6);
  entry.writeUInt16LE(UTF8, 8);
  entry.writeUInt16LE(method, 10);
  entry.writeUInt16LE(DOS_TIME, 12);
  entry.writeUInt16LE(DOS_DATE, 14);
  entry.writeUInt32LE(crc >>> 0, 16);
  entry.writeUInt32LE(packed, 20);
  entry.writeUInt32LE(size, 24);
  entry.writeUInt16LE(Buffer.byteLength(name), 28);
  entry.writeUInt32LE(offset, 42);
  return entry;
}

function endRecord(count, directorySize, directoryAt) {
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(directoryAt, 16);
  return end;
}

/**
 * A zip of `files` as a Buffer. Each file is { name, data (Buffer or string), method? ("deflate", the default, or "store"),
 * lieSize? (the uncompressed size the headers say, when it is not the real one) }. Same input, same bytes (one zlib: a
 * different Node may deflate differently, so the check compares the entries' contents, not the zip's bytes).
 */
export function zipBuffer(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const file of files) {
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data ?? "", "utf8");
    const stored = file.method === "store" || data.length === 0;
    const packed = stored ? data : zlib.deflateRawSync(data, { level: 9 });
    const method = stored ? 0 : 8;
    const crc = zlib.crc32(data);
    const size = file.lieSize ?? data.length;
    const head = localHeader(file.name, method, crc, packed.length, size);
    const name = Buffer.from(file.name, "utf8");
    locals.push(head, name, packed);
    centrals.push(centralEntry(file.name, method, crc, packed.length, size, offset), name);
    offset += head.length + name.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  return Buffer.concat([...locals, directory, endRecord(files.length, directory.length, offset)]);
}

/**
 * A zip written to disk a chunk at a time: add(name, chunks) takes an (async) iterable of Buffers and deflates them as they come
 * (the CRC and the sizes counted on the way, the local header written again when they are known); finish() writes the directory.
 * One entry may not pass 4 GiB (no zip64), and the whole zip may not either.
 */
export class ZipFileWriter {
  constructor(file) {
    this.file = file;
    this.fd = fs.openSync(file, "w");
    this.offset = 0;
    this.centrals = [];
    this.count = 0;
  }

  write(buffer, at = null) {
    for (let done = 0; done < buffer.length;) done += fs.writeSync(this.fd, buffer, done, buffer.length - done, at === null ? null : at + done);
  }

  async add(name, chunks, { method = "deflate" } = {}) {
    const start = this.offset;
    const nameBytes = Buffer.from(name, "utf8");
    this.write(localHeader(name, method === "store" ? 0 : 8, 0, 0, 0), start);
    this.write(nameBytes, start + 30);
    let at = start + 30 + nameBytes.length;
    let crc = 0;
    let size = 0;
    let packed = 0;
    const out = (buffer) => {
      this.write(buffer, at);
      at += buffer.length;
      packed += buffer.length;
    };
    const deflate = method === "store" ? null : zlib.createDeflateRaw({ level: 6 });
    const pending = [];
    if (deflate) deflate.on("data", (buffer) => pending.push(buffer));
    for await (const chunk of chunks) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
      crc = zlib.crc32(buffer, crc);
      size += buffer.length;
      if (!deflate) out(buffer);
      else {
        if (!deflate.write(buffer)) await new Promise((resolve) => deflate.once("drain", resolve));
        while (pending.length) out(pending.shift());
      }
    }
    if (deflate) {
      const ended = new Promise((resolve, reject) => {
        deflate.once("end", resolve);
        deflate.once("error", reject);
      });
      deflate.end();
      await ended;
      while (pending.length) out(pending.shift());
    }
    if (size >= MAX32 || at >= MAX32) throw new Error("a zip past 4 GiB needs zip64");
    this.write(localHeader(name, method === "store" ? 0 : 8, crc, packed, size), start);
    this.centrals.push(centralEntry(name, method === "store" ? 0 : 8, crc, packed, size, start), nameBytes);
    this.offset = at;
    this.count += 1;
  }

  finish() {
    const directory = Buffer.concat(this.centrals);
    this.write(directory, this.offset);
    this.write(endRecord(this.count, directory.length, this.offset), this.offset + directory.length);
    fs.closeSync(this.fd);
  }
}
