// Usage: node tests/fixtures/xlsx/scrub.mjs --from <folder> --to <folder> [--name <a name to take out>]…
//        node tests/fixtures/xlsx/scrub.mjs --check <file>…
//
// A workbook that Excel or WPS wrote carries the person who wrote it and the machine it was written on: the author and the last editor
// in docProps/core.xml, a company and a manager in app.xml, custom properties, the folder it was saved from (x15ac:absPath in the
// workbook, and the file or folder an external link points at), and in an old .xls and a .xlsb the same names as bytes. The corpus is
// a public repository's: nothing of that may stay. scrub() takes it out of a zip (the author and the editor become "Gallery", the
// saved-from path and the custom properties go, every name given is replaced in the text parts, any drive path in a text part is
// cut, the dates become one fixed day, the zip is written again in the same order with one time stamp); scrubBytes() does the same in
// place, at the same length, in the bytes of anything that is not a zip (an OLE file; a .bin part). leaks() says what is left: no
// names given means the checks that need no names (drive paths, /Users/, absPath, an author that is not Gallery).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readZip } from "../../../src/transfer/zip.mjs";
import { zipBuffer } from "./zipwrite.mjs";

const isZip = (bytes) => bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50;
const REPLACEMENT = "Gallery";
const DAY = "2026-12-15T00:00:00Z";
const DRIVE_TEXT = /(?<![A-Za-z0-9])[A-Za-z]:(?:\\|\/(?!\/))[^"'<>\r\n]*/g;
const DRIVE_ONE = /(?<![A-Za-z0-9])[A-Za-z]:(?:\\|\/(?!\/))/;
const textPart = (name) => /\.(xml|rels|vml|txt)$/i.test(name) || name === "[Content_Types].xml";

const sameLength = (length, codeUnit) => {
  // "Gallery" cut or padded with spaces to `length` characters
  const text = REPLACEMENT.slice(0, length).padEnd(length, " ");
  return codeUnit === 2 ? Buffer.from(text, "utf16le") : Buffer.from(text, "latin1");
};

/** The bytes with every `names` text (as latin1, as UTF-8 and as UTF-16 LE) and every drive path overwritten, same length. */
export function scrubBytes(input, names = []) {
  const bytes = Buffer.from(input);
  for (const name of names.filter(Boolean)) {
    for (const [needle, unit] of [[Buffer.from(name, "latin1"), 1], [Buffer.from(name, "utf8"), 1], [Buffer.from(name, "utf16le"), 2]]) {
      for (let at = bytes.indexOf(needle); at >= 0; at = bytes.indexOf(needle, at + needle.length)) sameLength(needle.length / unit, unit).copy(bytes, at);
    }
  }
  // a drive path: X:\ then characters up to a NUL, a control character or a quote (UTF-16 LE: two bytes each)
  for (let at = 0; at + 2 < bytes.length; at += 1) {
    const letter = bytes[at];
    const alpha = (letter >= 65 && letter <= 90) || (letter >= 97 && letter <= 122);
    const alone = at === 0 || !/[A-Za-z0-9]/.test(String.fromCharCode(bytes[at - 1]));
    if (alpha && alone && bytes[at + 1] === 0x3a && (bytes[at + 2] === 0x5c || (bytes[at + 2] === 0x2f && bytes[at + 3] !== 0x2f))) {
      let end = at;
      while (end < bytes.length && bytes[end] >= 0x20 && bytes[end] < 0x7f && bytes[end] !== 0x22) end += 1;
      bytes.fill(0x78, at, end); // x
      at = end;
    } else if (alpha && bytes[at + 1] === 0 && bytes[at + 2] === 0x3a && bytes[at + 3] === 0 && (bytes[at + 4] === 0x5c || bytes[at + 4] === 0x2f) && bytes[at + 5] === 0) {
      let end = at;
      while (end + 1 < bytes.length && bytes[end + 1] === 0 && bytes[end] >= 0x20 && bytes[end] < 0x7f && bytes[end] !== 0x22) end += 2;
      for (let to = at; to < end; to += 2) bytes[to] = 0x78;
      at = end;
    }
  }
  return bytes;
}

function scrubXml(name, text, names) {
  let out = text;
  if (name === "docProps/core.xml") {
    out = out
      .replace(/(<dc:creator>)[\s\S]*?(<\/dc:creator>)/, `$1${REPLACEMENT}$2`)
      .replace(/(<cp:lastModifiedBy>)[\s\S]*?(<\/cp:lastModifiedBy>)/, `$1${REPLACEMENT}$2`)
      .replace(/(<dcterms:created[^>]*>)[\s\S]*?(<\/dcterms:created>)/, `$1${DAY}$2`)
      .replace(/(<dcterms:modified[^>]*>)[\s\S]*?(<\/dcterms:modified>)/, `$1${DAY}$2`)
      .replace(/<cp:lastPrinted[^>]*>[\s\S]*?<\/cp:lastPrinted>/, "");
  }
  if (name === "docProps/app.xml") out = out.replace(/<(Company|Manager)>[\s\S]*?<\/\1>/g, "<$1></$1>");
  if (name === "xl/workbook.xml") {
    out = out.replace(/<mc:AlternateContent[^>]*>\s*<mc:Choice[^>]*>\s*<x15ac:absPath[^>]*\/>\s*<\/mc:Choice>\s*<\/mc:AlternateContent>/g, "");
    out = out.replace(/<x15ac:absPath[^>]*\/>/g, "");
  }
  if (name.endsWith(".rels")) {
    // where a link points: a file in the folder it was saved from becomes just the file's name
    out = out.replace(/Target="(file:\/\/\/)?([A-Za-z]:[^"]*[\\/])?([^"\\/]+)"(\s+TargetMode="External")/g, (match, scheme, folder, file, mode) => (folder ? `Target="${file}"${mode}` : match));
  }
  for (const each of names.filter(Boolean)) out = out.split(new RegExp(each.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi")).join(REPLACEMENT);
  return out.replace(DRIVE_TEXT, "gallery-scrubbed");
}

/** The zip `buffer` with the person and the machine taken out. */
export function scrubZip(buffer, names = []) {
  let files = readZip(buffer);
  files = files.filter((entry) => entry.name !== "docProps/custom.xml");
  const out = files.map((entry) => {
    if (textPart(entry.name)) {
      let text = scrubXml(entry.name, entry.data.toString("utf8"), names);
      if (entry.name === "[Content_Types].xml") text = text.replace(/<Override PartName="\/docProps\/custom\.xml"[^>]*\/>/, "");
      if (entry.name === "_rels/.rels") text = text.replace(/<Relationship [^>]*Target="docProps\/custom\.xml"[^>]*\/>/, "");
      return { name: entry.name, data: Buffer.from(text, "utf8") };
    }
    return { name: entry.name, data: /\.bin$/i.test(entry.name) ? scrubBytes(entry.data, names) : entry.data };
  });
  return zipBuffer(out);
}

/** A file's bytes scrubbed: a zip as a zip, anything else byte for byte. */
export const scrub = (buffer, names = []) => (isZip(buffer) ? scrubZip(buffer, names) : scrubBytes(buffer, names));

const hasNeedle = (bytes, needle) => needle.length > 0 && bytes.indexOf(needle) >= 0;
const driveInBytes = (bytes) => {
  for (let at = 0; at + 4 < bytes.length; at += 1) {
    const alpha = (bytes[at] >= 65 && bytes[at] <= 90) || (bytes[at] >= 97 && bytes[at] <= 122);
    const alone = at === 0 || !/[A-Za-z0-9]/.test(String.fromCharCode(bytes[at - 1]));
    if (alpha && alone && bytes[at + 1] === 0x3a && (bytes[at + 2] === 0x5c || (bytes[at + 2] === 0x2f && bytes[at + 3] !== 0x2f))) return true;
    if (alpha && bytes[at + 1] === 0 && bytes[at + 2] === 0x3a && bytes[at + 3] === 0 && bytes[at + 4] === 0x5c) return true;
  }
  return false;
};

/** What of a person or a machine is left in `buffer` (a list of sentences; empty: clean). */
export function leaks(buffer, names = []) {
  const found = [];
  const inBytes = (label, bytes) => {
    const lower = Buffer.from(bytes.toString("latin1").toLowerCase(), "latin1");
    for (const name of names.filter(Boolean)) {
      const needles = [Buffer.from(name, "latin1"), Buffer.from(name, "utf8"), Buffer.from(name, "utf16le")].map((needle) => Buffer.from(needle.toString("latin1").toLowerCase(), "latin1"));
      if (needles.some((needle) => hasNeedle(lower, needle))) found.push(`${label}: a name is still in it`);
    }
    if (driveInBytes(bytes)) found.push(`${label}: a drive path (X:\\) is still in it`);
    if (hasNeedle(bytes, Buffer.from("\\Users\\")) || hasNeedle(bytes, Buffer.from("/Users/")) || hasNeedle(bytes, Buffer.from("\\Users\\", "utf16le"))) found.push(`${label}: a user folder path is still in it`);
  };
  if (!isZip(buffer)) {
    inBytes("file", buffer);
    return [...new Set(found)];
  }
  let files;
  try {
    files = readZip(buffer);
  } catch {
    inBytes("file", buffer);
    return [...new Set(found)];
  }
  for (const entry of files) {
    const text = textPart(entry.name) ? entry.data.toString("utf8") : null;
    if (text !== null) {
      for (const name of names.filter(Boolean)) if (text.toLowerCase().includes(name.toLowerCase())) found.push(`${entry.name}: a name is still in it`);
      if (/x15ac:absPath/.test(text)) found.push(`${entry.name}: absPath (the folder it was saved from) is still in it`);
      if (DRIVE_ONE.test(text)) found.push(`${entry.name}: a drive path (X:\\) is still in it`);
      if (/\\Users\\|\/Users\//.test(text)) found.push(`${entry.name}: a user folder path is still in it`);
      if (entry.name === "docProps/core.xml") {
        for (const tag of ["dc:creator", "cp:lastModifiedBy"]) {
          const value = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)?.[1];
          if (value !== undefined && value !== REPLACEMENT) found.push(`${entry.name}: ${tag} is not "${REPLACEMENT}"`);
        }
      }
      if (entry.name === "docProps/app.xml" && /<(Company|Manager)>[^<]+<\//.test(text)) found.push(`${entry.name}: a company or a manager is still in it`);
    } else inBytes(entry.name, entry.data);
    if (entry.name === "docProps/custom.xml") found.push(`${entry.name}: custom properties are still in it`);
  }
  return [...new Set(found)];
}

const flag = (args, name) => args.flatMap((value, at) => (value === name ? [args[at + 1]] : []));

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const names = flag(args, "--name");
  const check = args.indexOf("--check");
  if (check >= 0) {
    let bad = 0;
    const files = args.slice(check + 1);
    for (const file of files.slice(0, files.findIndex((each) => each.startsWith("--")) < 0 ? files.length : files.findIndex((each) => each.startsWith("--")))) {
      const left = leaks(fs.readFileSync(file), names);
      if (left.length) bad += 1;
      console.log(`${file}: ${left.length ? left.join("; ") : "clean"}`);
    }
    process.exitCode = bad ? 1 : 0;
  } else {
    const [from] = flag(args, "--from");
    const [to] = flag(args, "--to");
    if (!from || !to) throw new Error("--from <folder> --to <folder>");
    fs.mkdirSync(to, { recursive: true });
    const skip = new Set(["specs.json", "other-book.xlsx"]);
    for (const name of fs.readdirSync(from).filter((each) => !skip.has(each) && !each.startsWith("~$")).sort()) {
      const source = fs.readFileSync(path.join(from, name));
      const clean = scrub(source, names);
      const left = leaks(clean, names);
      if (left.length) throw new Error(`${name} is not clean after scrubbing: ${left.join("; ")}`);
      fs.writeFileSync(path.join(to, name), clean);
      console.log(`scrubbed ${name} (${source.length} -> ${clean.length} bytes)`);
    }
  }
}
