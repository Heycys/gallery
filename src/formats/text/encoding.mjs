import { TEXT_ENCODINGS } from "../../shared/text-tiers.mjs";

// What a plain text file that is not UTF-8 is read as (docs/folders.md
// "Plain text"): Gallery writes UTF-8 alone, so such a file is only shown (never edited, no versions kept), by the encoding
// found here, which the reader can change (the page's 切换编码). Found, in this order:
//   - a byte-order mark of UTF-16 (FF FE, FE FF): UTF-16 LE or BE, sure;
//   - strict UTF-8 (a byte-order mark of its own or none; ASCII is): UTF-8, as the text surface reads it. A file cut in the middle of a
//     character at its very end (a log being written) is UTF-8 still, its half character left out of what is shown (`partial`);
//   - strict GB18030 (the files of a Chinese Windows: GBK, GB2312): a guess;
//   - else Windows-1252, which every byte is: a guess (a Western Latin-1 log).
// A file with no byte-order mark that is UTF-16 (a NUL between its ASCII) is no business of this: it reads as UTF-8 text, with its
// NULs (src/formats/text/index.mjs, src/server/folder-text.mjs: what is made of a NUL is decided there, not here). Pure.

export { TEXT_ENCODINGS };

/** How many bytes of a byte-order mark of `encoding` `bytes` starts with (0 for none). */
export function bomOf(bytes, encoding) {
  if (encoding === "utf-8" && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 3;
  if (encoding === "utf-16le" && bytes[0] === 0xff && bytes[1] === 0xfe) return 2;
  if (encoding === "utf-16be" && bytes[0] === 0xfe && bytes[1] === 0xff) return 2;
  return 0;
}

/** How many bytes one unit of `encoding` is for where lines end (2 for UTF-16, else 1). */
export const unitOf = (encoding) => (encoding === "utf-16le" || encoding === "utf-16be" ? 2 : 1);

const strict = (encoding, bytes) => {
  try {
    new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
};

// The bytes at the end of `bytes` that are the start of a UTF-8 character with no more of it (1 to 3), or 0.
function partialTail(bytes) {
  for (let length = 1; length <= 3 && length <= bytes.length; length++) {
    const lead = bytes[bytes.length - length];
    if (lead >= 0x80 && lead < 0xc0) continue; // a continuation byte: look further back for its lead
    const wanted = lead >= 0xf0 ? (lead <= 0xf4 ? 4 : 0) : lead >= 0xe0 ? 3 : lead >= 0xc2 ? 2 : 0;
    return wanted > length ? length : 0;
  }
  return 0;
}

/**
 * The encoding of a file whose first bytes are `bytes` (`cut`: the file goes on past them, so a character cut at their end is no
 * fault of it): { encoding (one of TEXT_ENCODINGS), bom (its byte-order mark's bytes), guessed (the file does not say it: the
 * reader may know better), partial (bytes of a half character at the end of a UTF-8 text, left out of what is shown) }.
 */
export function detectTextEncoding(bytes, { cut = false } = {}) {
  if (bomOf(bytes, "utf-16le")) return { encoding: "utf-16le", bom: 2, guessed: false, partial: 0 };
  if (bomOf(bytes, "utf-16be")) return { encoding: "utf-16be", bom: 2, guessed: false, partial: 0 };
  if (strict("utf-8", bytes)) return { encoding: "utf-8", bom: bomOf(bytes, "utf-8"), guessed: false, partial: 0 };
  // UTF-8 cut at its very end: a half character (a file being written, or a sample of a larger one).
  const tail = partialTail(bytes);
  if (tail && strict("utf-8", bytes.subarray(0, bytes.length - tail))) return { encoding: "utf-8", bom: bomOf(bytes, "utf-8"), guessed: false, partial: tail };
  for (let off = 0; off <= (cut ? 3 : 0); off++) {
    if (strict("gb18030", bytes.subarray(0, bytes.length - off))) return { encoding: "gb18030", bom: 0, guessed: true, partial: 0 };
  }
  return { encoding: "windows-1252", bom: 0, guessed: true, partial: 0 };
}

/**
 * The text of `bytes` read as `encoding` (one of TEXT_ENCODINGS; a byte that is none of it a replacement character: this is for
 * showing, never for writing), its byte-order mark taken off, `partial` bytes at its end left out. Pure.
 */
export function decodeText(bytes, encoding, { partial = 0 } = {}) {
  const held = partial > 0 ? bytes.subarray(0, bytes.length - partial) : bytes;
  return new TextDecoder(TEXT_ENCODINGS.includes(encoding) ? encoding : "utf-8", { ignoreBOM: false }).decode(held);
}

/** The choice `given` (a page's) as an encoding of TEXT_ENCODINGS, or null (none: the detected one). */
export const chosenEncoding = (given) => (typeof given === "string" && TEXT_ENCODINGS.includes(given) ? given : null);
