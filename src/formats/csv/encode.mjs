// Text written back in a CSV's own encoding (docs/folders.md "Writing a data file"): what a cell typed into becomes as
// bytes of the file. UTF-8 and UTF-16 by the runtime's own encoders; the others (a Chinese Excel's GB18030, Big5,
// Shift_JIS, Windows-1252) by the decoder's own table read backwards: each single byte and each two-byte pair the
// encoding has decoded once, the first sequence of a character kept for it. A character with no such sequence (a GB18030
// four-byte one, an emoji in Big5) cannot be written: null, and the caller refuses the change. Every text encoded is
// decoded again and must come back as it was. Pure (no file, no clock); the tables are built the first time one is asked for.

const tables = new Map(); // encoding -> Map(character -> bytes)

// The single bytes and the two-byte pairs `encoding` decodes, each to one character, read backwards.
function tableOf(encoding) {
  if (tables.has(encoding)) return tables.get(encoding);
  const table = new Map();
  const decoder = new TextDecoder(encoding, { fatal: true });
  const take = (bytes) => {
    let char;
    try {
      char = decoder.decode(bytes);
    } catch {
      return;
    }
    if (char.length === 0 || char === "�" || table.has(char)) return;
    if ([...char].length !== 1) return;
    table.set(char, Buffer.from(bytes));
  };
  for (let byte = 0; byte < 256; byte++) take(Uint8Array.of(byte));
  if (encoding !== "windows-1252") {
    for (let lead = 0x81; lead <= 0xfe; lead++) for (let trail = 0x40; trail <= 0xfe; trail++) if (trail !== 0x7f) take(Uint8Array.of(lead, trail));
  }
  tables.set(encoding, table);
  return table;
}

/**
 * `text` as bytes of `encoding` (TextDecoder's names: utf-8, utf-16le, utf-16be, gb18030, big5, shift_jis,
 * windows-1252), or null when a character of it has no bytes there (or they would not read back as it).
 */
export function encodeText(text, encoding) {
  const words = String(text ?? "");
  let bytes;
  if (encoding === "utf-8") bytes = Buffer.from(words, "utf8");
  else if (encoding === "utf-16le") bytes = Buffer.from(words, "utf16le");
  else if (encoding === "utf-16be") bytes = Buffer.from(words, "utf16le").swap16();
  else {
    const table = tableOf(encoding);
    const parts = [];
    for (const char of words) {
      const own = table.get(char);
      if (!own) return null;
      parts.push(own);
    }
    bytes = Buffer.concat(parts);
  }
  try {
    if (new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes) !== words) return null;
  } catch {
    return null;
  }
  return bytes;
}
