// What a file that is named a workbook is, from its first bytes (docs/folders.md "Excel workbooks"), before it is read as one:
//  - "zip": a zip (PK\3\4): a modern workbook, or a binary one (.xlsb) or not a workbook at all, which the package tells
//    (./package.mjs mainPart);
//  - "encrypted": an OLE compound file (D0 CF 11 E0 A1 B1 1A E1) with an EncryptedPackage stream: a workbook with an open password
//    (Office keeps the encrypted package in that container);
//  - "xls": an OLE compound file with a Workbook (or Book) stream: an old .xls, under any name;
//  - "empty" (no bytes), "html" (a web page, an old Excel's HTML export), "text" (text: a CSV, a TSV), "not-a-workbook" (anything
//    else: an owner file Excel leaves beside an open workbook, another OLE file, bytes of no format).
// The OLE file's directory is read as its header says (the sector size, the FAT, the directory's chain), each step bounded (the
// sectors read, the chain's length, every sector inside the file); a directory that cannot be followed is looked for by its streams'
// names in the file's first bytes. `read(position, length)` is the caller's: the bytes there (a Uint8Array, shorter at the end).

const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const FREE = 0xffffffff;
const END_OF_CHAIN = 0xfffffffe;
/** How much of an OLE file is read for its directory at most (its FAT and directory sectors). */
const OLE_READ_MOST = 16 * 1024 * 1024;
const OLE_ENTRIES_MOST = 16_384;

const u16 = (bytes, at) => bytes[at] | (bytes[at + 1] << 8);
const u32 = (bytes, at) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;

/** The names of the streams and storages of the OLE file read by `read` (`size` bytes), or null when its directory cannot be read. */
export function oleNames(read, size) {
  const header = read(0, 512);
  if (header.length < 512 || !OLE.every((byte, at) => header[at] === byte)) return null;
  const shift = u16(header, 0x1e);
  if (shift !== 9 && shift !== 12) return null;
  const sector = 1 << shift;
  const fatCount = u32(header, 0x2c);
  const firstDirectory = u32(header, 0x30);
  let difat = u32(header, 0x44);
  const difatCount = u32(header, 0x48);
  const sectors = Math.floor((size - sector) / sector);
  if (fatCount === 0 || fatCount * sector > OLE_READ_MOST || sectors <= 0) return null;
  let budget = OLE_READ_MOST;
  const sectorBytes = (number) => {
    if (number >= sectors) return null;
    budget -= sector;
    if (budget < 0) return null;
    const bytes = read((number + 1) * sector, sector);
    return bytes.length === sector ? bytes : null;
  };
  // the FAT's sectors: the first 109 in the header, the rest in DIFAT sectors
  const fatSectors = [];
  for (let at = 0; at < 109 && fatSectors.length < fatCount; at += 1) {
    const number = u32(header, 0x4c + at * 4);
    if (number === FREE) break;
    fatSectors.push(number);
  }
  for (let hops = 0; fatSectors.length < fatCount && difat !== END_OF_CHAIN && difat !== FREE && hops < difatCount + 1; hops += 1) {
    const bytes = sectorBytes(difat);
    if (!bytes) return null;
    const per = sector / 4 - 1;
    for (let at = 0; at < per && fatSectors.length < fatCount; at += 1) {
      const number = u32(bytes, at * 4);
      if (number !== FREE) fatSectors.push(number);
    }
    difat = u32(bytes, per * 4);
  }
  const fat = new Uint32Array(fatSectors.length * (sector / 4));
  fatSectors.forEach((number, index) => {
    const bytes = sectorBytes(number);
    if (!bytes) return;
    for (let at = 0; at < sector / 4; at += 1) fat[index * (sector / 4) + at] = u32(bytes, at * 4);
  });
  // the directory: 128 bytes an entry, along its chain
  const names = [];
  const seen = new Set();
  for (let number = firstDirectory; number !== END_OF_CHAIN && number < fat.length && !seen.has(number) && names.length < OLE_ENTRIES_MOST; number = fat[number]) {
    seen.add(number);
    const bytes = sectorBytes(number);
    if (!bytes) break;
    for (let at = 0; at + 128 <= sector; at += 128) {
      const length = u16(bytes, at + 0x40);
      const type = bytes[at + 0x42];
      if (type === 0 || length < 2 || length > 64) continue;
      let name = "";
      for (let char = 0; char + 2 < length; char += 2) name += String.fromCharCode(u16(bytes, at + char));
      names.push(name);
    }
  }
  return names.length ? names : null;
}

// The streams' names looked for in the bytes themselves (UTF-16LE), when the directory cannot be followed.
const utf16 = (text) => Array.from(text).flatMap((char) => [char.charCodeAt(0), 0]);
const NEEDLES = { encrypted: utf16("EncryptedPackage"), workbook: utf16("Workbook") };
const holds = (bytes, needle) => {
  outer: for (let at = 0; at + needle.length <= bytes.length; at += 1) {
    for (let index = 0; index < needle.length; index += 1) if (bytes[at + index] !== needle[index]) continue outer;
    return true;
  }
  return false;
};

/** What an OLE compound file is: "encrypted", "xls" or "not-a-workbook". */
export function sniffOle(read, size) {
  const names = oleNames(read, size);
  if (names) {
    const folded = names.map((name) => name.toLowerCase());
    if (folded.includes("encryptedpackage")) return "encrypted";
    if (folded.includes("workbook") || folded.includes("book")) return "xls";
    return "not-a-workbook";
  }
  const start = read(0, Math.min(size, 256 * 1024));
  if (holds(start, NEEDLES.encrypted)) return "encrypted";
  if (holds(start, NEEDLES.workbook)) return "xls";
  return "not-a-workbook";
}

const HTML = /^(<!doctype html|<html|<head|<body|<table|<meta|<style|<!--)/i;

/** What the first bytes `head` of a file (a Uint8Array) say it is, if not a zip or an OLE file: "empty", "html", "text" or null. */
export function sniffText(head) {
  if (head.length === 0) return "empty";
  let bytes = head;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bytes = bytes.subarray(3);
  else if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return "text";
  // a byte 0 is no text's (an owner file, a binary of any kind); text of any encoding has none (UTF-16 said by its mark above)
  if (bytes.includes(0)) return null;
  const text = new TextDecoder("utf-8").decode(bytes.length > 4096 ? bytes.subarray(0, 4096) : bytes);
  const start = text.replace(/^\s+/, "");
  // a web page, or an old Excel's HTML export (its namespaces in an <html>); an XML spreadsheet of Excel 2003 is text
  if (HTML.test(start) || /<html[\s>]/i.test(start.slice(0, 2048))) return "html";
  return "text";
}

/**
 * What the file read by `read` (`size` bytes) is before it is read as a workbook: "zip", "encrypted", "xls", "empty", "html",
 * "text" or "not-a-workbook".
 */
export function sniffWorkbook(read, size) {
  if (size === 0) return "empty";
  const head = read(0, Math.min(size, 8192));
  if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return "zip";
  if (head.length >= 8 && OLE.every((byte, at) => head[at] === byte)) return sniffOle(read, size);
  return sniffText(head) ?? "not-a-workbook";
}
