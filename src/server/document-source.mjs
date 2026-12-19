import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { SOURCE_FENCE_BYTES, SOURCE_HASH_LIMIT, fencedSource, sourcePart } from "../core/documents/service.mjs";
import { strictText } from "../core/formats.mjs";

// A file's bytes as a format reads them (src/core/formats.mjs SourceHandle; docs/internals.md "Core contracts"): whole, by range, or as a stream, through one handle opened first, so that a
// large data file is never read as one string; text() by the strict rule (a byte-order mark kept, bytes that are no UTF-8
// an error: never a replacement character). And the `source` part of a file's version (src/core/documents/service.mjs
// sourcePart): the hash of its bytes up to SOURCE_HASH_LIMIT, its size, time and edges beyond.

const CHUNK = 64 * 1024;
const digestOf = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

/**
 * The SourceHandle of the file at `file` as it is now: { size, mtimeMs, text(), bytes(start, end), stream(start), close() }.
 * Its size and time are the handle's (fstat), what every read of it is held to: a file replaced after it was opened is read
 * as the one opened (the handle holds it). Resolves to null for a file that is not there; throws for one that cannot be read.
 */
export async function diskSource(file) {
  let handle;
  try {
    handle = await fs.open(file, "r");
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
  const stat = await handle.stat();
  if (!stat.isFile()) {
    await handle.close();
    return null;
  }
  const size = stat.size;
  const range = async (start, end) => {
    const from = Math.max(0, Math.min(size, start));
    const to = Math.max(from, Math.min(size, end));
    const out = Buffer.alloc(to - from);
    let done = 0;
    while (done < out.length) {
      const { bytesRead } = await handle.read(out, done, out.length - done, from + done);
      if (!bytesRead) break;
      done += bytesRead;
    }
    return new Uint8Array(out.buffer, out.byteOffset, done);
  };
  return Object.freeze({
    size,
    mtimeMs: stat.mtimeMs,
    text: async () => strictText(await range(0, size)),
    bytes: range,
    async *stream(start = 0) {
      for (let at = start; at < size; at += CHUNK) yield await range(at, Math.min(size, at + CHUNK));
    },
    close: () => handle.close().catch(() => {}),
  });
}

/**
 * The `source` part of the version of the file at `file` now (sourcePart: the hash of its bytes, or for one larger than
 * SOURCE_HASH_LIMIT its size, time and the hash of its first and last SOURCE_FENCE_BYTES, never read whole), or null for none.
 * `bytes`: its bytes as just read (a small file's: not read again). `limit`: the size hashed whole (SOURCE_HASH_LIMIT; a plain
 * text file's, the size it edits up to: src/server/document-service.mjs hashLimit).
 */
export async function sourceVersionOf(file, { bytes = null, limit = SOURCE_HASH_LIMIT } = {}) {
  if (bytes && !fencedSource(bytes.length, limit)) return sourcePart({ size: bytes.length, digest: digestOf(bytes), limit });
  const source = await diskSource(file);
  if (!source) return null;
  try {
    if (!fencedSource(source.size, limit)) return sourcePart({ size: source.size, digest: digestOf(await source.bytes(0, source.size)), limit });
    const head = await source.bytes(0, SOURCE_FENCE_BYTES);
    const tail = await source.bytes(source.size - SOURCE_FENCE_BYTES, source.size);
    return sourcePart({ size: source.size, mtimeMs: source.mtimeMs, edges: digestOf(Buffer.concat([head, tail])), limit });
  } finally {
    await source.close();
  }
}

/** The `source` part of a text written (its UTF-8 bytes: a file Gallery just wrote whole), without reading the file again. */
export const sourceVersionOfText = (text) => {
  const bytes = Buffer.from(text);
  return fencedSource(bytes.length) ? null : sourcePart({ size: bytes.length, digest: digestOf(bytes) });
};
