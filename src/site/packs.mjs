// The window's files as a visit takes them (./build.mjs): in packs, one for what the window starts with and one for what its acts open besides, each a single answer in the order in which
// things are needed. Fetched one by one they are a hundred and fifty answers, the last of them known of only when the one before has been read, a round trip each, and a third larger:
// a static host packs each for itself, with gzip and nothing better. Every file is there by itself all the same: for a browser that keeps no cache, for a later visit that wants one of them.
//
// What is packed: the length of the list (four bytes, the lowest first), the list ([[name, size]], as JSON), then the files, one behind the other. Zstandard, over all of it at once (the
// server and the editor have a good deal in common), read by ./browser/zstd.mjs.
import fs from "node:fs";
import path from "node:path";
import { constants, zstdCompressSync } from "node:zlib";
import { unzstd } from "./browser/zstd.mjs";

/** The files `names` of `folder` as one pack. */
export function packOf(folder, names) {
  const files = names.map((name) => fs.readFileSync(path.join(folder, name)));
  const list = Buffer.from(JSON.stringify(names.map((name, i) => [name, files[i].length])));
  const long = Buffer.alloc(4);
  long.writeUInt32LE(list.length);
  const all = Buffer.concat([long, list, ...files]);
  const pack = zstdCompressSync(all, { pledgedSrcSize: all.length, params: { [constants.ZSTD_c_compressionLevel]: 22, [constants.ZSTD_c_windowLog]: Math.max(10, Math.min(27, Math.ceil(Math.log2(all.length)))), [constants.ZSTD_c_contentSizeFlag]: 1, [constants.ZSTD_c_checksumFlag]: 0 } });
  // (Read once here by what reads it there.)
  const { push, out } = unzstd();
  if (push(pack) !== all.length || Buffer.compare(Buffer.from(out().buffer), all)) throw new Error("a pack is not read back as it was made: src/site/browser/zstd.mjs");
  return pack;
}
