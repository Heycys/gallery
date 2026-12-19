import assert from "node:assert/strict";

// The previews (src/shared/format-rows.mjs PREVIEWS; docs/folders.md "Previews"): a picture, a PDF, a sound, a video, the files Gallery
// only looks at, in a second table of the rows' shape that is never one of FORMATS, so that no caller of formatOf takes one for a
// document. Held here:
//   1. the table: four rows, each `binary`, registered never, indexed by its name, opened by the system's own program and by the
//      desktop app; a media type for each extension; their extensions apart from every format's (a .ts is code, never MPEG-TS);
//   2. one judgement: fileKindOf for each extension (a format first, a preview, an unknown one: HEIC, TIFF, PSD), formatOf null for
//      each preview's (its callers unchanged: the registry's names know none of them), previewOf null for a format's;
//   3. looksLike: each kind's first bytes, an ASCII PDF a PDF, a .png holding a page's HTML none, an .svg held to its text;
//      previewLimit: bytes (an SVG's own), pixels;
//   4. the registry's guard: a row of bytes whose adapter has no read of its own refused (BINARY), never decoded as text; every row
//      of FORMATS that says `binary` reads by its own.
//   5. each preview's icon in the workbench's icon table (src/workbench/app/components/icons.ts), the one the sidebar, the quick open,
//      the tabs and the file view draw for its files (src/workbench/app/features/preview/kinds.ts iconOfFile: the row's own).

const { FORMATS, PREVIEWS, extensionOf, fileKindOf, formatOf, looksLike, previewById, previewLimit, previewOf, typeOf } = await import("../../src/shared/format-rows.mjs");
const { formatAdapter, formats } = await import("../../src/formats/registry.mjs");
const { memorySource } = await import("../../src/core/formats.mjs");

// ---------- 1. the table ----------
assert.deepEqual(PREVIEWS.map((row) => row.id), ["image", "pdf", "audio", "video"]);
assert.ok(Object.isFrozen(PREVIEWS) && PREVIEWS.every((row) => Object.isFrozen(row) && Object.isFrozen(row.match) && Object.isFrozen(row.types) && Object.isFrozen(row.most)), "frozen");
for (const row of PREVIEWS) {
  assert.equal(row.group, "preview", `${row.id}: its group`);
  assert.equal(row.binary, true, `${row.id}: bytes, never text`);
  assert.equal(row.register, "never", `${row.id}: no record of the FileRegistry`);
  assert.equal(row.index, "name", `${row.id}: found by its name`);
  assert.deepEqual(row.open, { external: "system", desktop: true, associate: false }, `${row.id}: the system's own program, the desktop app, offered to the system's lists by none`);
  assert.equal(row.viewer, row.id, `${row.id}: its viewer`);
  assert.equal(row.looks, row.id, `${row.id}: its signatures`);
  assert.match(row.icon, /^file[A-Z]\w+$/, `${row.id}: its icon's name`);
  assert.ok(row.match.extensions.length >= 1 && row.match.extensions.every((extension) => /^\.[a-z0-9]+$/.test(extension)), `${row.id}: lower case, with the dot`);
  assert.deepEqual(Object.keys(row.types).sort(), [...row.match.extensions].sort(), `${row.id}: a media type for each extension`);
  for (const extension of row.match.extensions) assert.match(typeOf(row, `x${extension.toUpperCase()}`), /^(image|audio|video|application)\//, `${extension}: its type (any case)`);
}
assert.equal(typeOf(previewById("image"), "a.svg"), "image/svg+xml");
assert.equal(typeOf(previewById("video"), "a.mov"), "video/quicktime");
assert.equal(typeOf(previewById("image"), "a.tiff"), "application/octet-stream", "an extension it has none of");
assert.deepEqual(previewById("image").most, { bytes: 64 * 1024 * 1024, svgBytes: 20 * 1024 * 1024, pixels: 8192 * 8192 }, "the plan's D10");
assert.deepEqual(previewById("pdf").most, { bytes: 512 * 1024 * 1024 });
assert.deepEqual([previewById("audio").most, previewById("video").most], [{}, {}], "a sound and a video: read by range, no limit");
assert.equal(previewById("markdown"), null);
// Apart from every format.
const formatExtensions = new Set(FORMATS.flatMap((row) => row.match.extensions ?? []));
const previewExtensions = PREVIEWS.flatMap((row) => row.match.extensions);
assert.equal(new Set(previewExtensions).size, previewExtensions.length, "each extension once");
for (const extension of previewExtensions) assert.ok(!formatExtensions.has(extension), `${extension}: no format's (a preview never goes through formatOf)`);
const formatNames = new Set(FORMATS.flatMap((row) => (row.match.names ?? []).map((name) => name.toLowerCase())));
for (const extension of previewExtensions) assert.ok(!formatNames.has(`x${extension}`), `${extension}: no whole name of a format`);
assert.ok(!FORMATS.some((row) => PREVIEWS.some((preview) => preview.id === row.id)), "no id of both");
assert.deepEqual(FORMATS.filter((row) => "binary" in row).map((row) => [row.id, row.binary]), [["xlsx", true]], "the one row of FORMATS that says binary: an Excel workbook's, with its own read (registry.mjs BINARY_READS)");

// ---------- 2. one judgement ----------
const expected = {
  image: [".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".ico", ".bmp"],
  pdf: [".pdf"],
  audio: [".mp3", ".wav", ".ogg", ".oga", ".opus", ".m4a", ".aac", ".flac"],
  video: [".mp4", ".m4v", ".webm", ".mov", ".ogv", ".mkv"],
};
for (const [kind, extensions] of Object.entries(expected)) {
  assert.deepEqual([...previewById(kind).match.extensions], extensions, `${kind}: its extensions`);
  for (const extension of extensions) {
    for (const name of [`a${extension}`, `dir/sub/Shot ${extension.slice(1).toUpperCase()}${extension.toUpperCase()}`, `C:\\files\\x${extension}`]) {
      assert.deepEqual(fileKindOf(name), { kind: "preview", row: previewById(kind) }, `${name}: a ${kind}`);
      assert.equal(previewOf(name), previewById(kind));
      assert.equal(formatOf(name), null, `${name}: formatOf answers none (its callers unchanged)`);
      assert.equal(formats.formatOf(name), null, `${name}: the registry knows none`);
      assert.deepEqual(formats.forName(name), [], `${name}: no adapter is for it`);
    }
  }
}
for (const [name, id] of [["notes.md", "markdown"], ["page.HTML", "web-html"], ["a.csv", "csv"], ["src/app.ts", "code"], ["clip.mts", "code"], ["Dockerfile", "code"], ["data.json", "json"]]) {
  assert.deepEqual(fileKindOf(name), { kind: "format", row: formatOf(name) }, `${name}: a format first`);
  assert.equal(fileKindOf(name).row.id, id);
  assert.equal(previewOf(name), null, `${name}: no preview`);
}
for (const name of ["photo.heic", "scan.tiff", "art.psd", "archive.zip", "noext", ".pdf", "x.pdf.part", "a.svgz"]) {
  assert.deepEqual(fileKindOf(name), { kind: "unknown" }, `${name}: of no kind (its information page)`);
}
assert.equal(extensionOf(".pdf"), "", "a dot name has no extension: .pdf is no PDF");

// ---------- 3. looksLike, previewLimit ----------
const text = (value) => new TextEncoder().encode(value);
const bytes = (...values) => new Uint8Array(values.flat());
const image = previewById("image");
const pdf = previewById("pdf");
const audio = previewById("audio");
const video = previewById("video");
const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0]);
const ftyp = (brand) => bytes([0, 0, 0, 20], [..."ftyp"].map((c) => c.charCodeAt(0)), [...brand].map((c) => c.charCodeAt(0)), [0, 0, 0, 0], [...brand].map((c) => c.charCodeAt(0)));
for (const [head, what] of [[PNG, "PNG"], [JPEG, "JPEG"], [text("GIF89a\x01\x00"), "GIF"], [text("RIFF\x00\x00\x00\x00WEBPVP8 "), "WebP"], [bytes([0x42, 0x4d], new Array(30).fill(0)), "BMP"], [bytes([0, 0, 1, 0, 1, 0]), "ICO"], [ftyp("avif"), "AVIF"]]) {
  assert.equal(looksLike(image, head), true, `${what}: a picture`);
}
assert.equal(looksLike(image, ftyp("isom")), false, "an MP4's ftyp is no picture");
assert.equal(looksLike(image, ftyp("heic")), false, "nor a HEIC's");
assert.equal(looksLike(image, text("<!doctype html><html><body>not a picture</body></html>"), "shot.png"), false, "a .png holding a page's HTML");
assert.equal(looksLike(image, text("not really a png"), "pic.png"), false);
assert.equal(looksLike(image, JPEG, "really-a-jpeg.png"), true, "a .png that is a JPEG: a picture all the same (a browser decodes it by its bytes)");
assert.equal(looksLike(image, text('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>'), "a.svg"), true, "an SVG by its text");
assert.equal(looksLike(image, text("\uFEFF<!-- c --><svg>"), "a.svg"), true, "after a byte-order mark and a comment");
assert.equal(looksLike(image, PNG, "a.svg"), false, "an .svg is held to its text");
assert.equal(looksLike(image, text("<svg>"), "a.png"), false, "a .png to a signature");
assert.equal(looksLike(image, text("<svg>")), true, "with no name: either");
assert.equal(looksLike(image, bytes([0x3c, 0x00, 0x73, 0x00]), "u16.svg"), false, "UTF-16 is no SVG here");
assert.equal(looksLike(pdf, text("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer<<>>\n%%EOF\n")), true, "a PDF, all ASCII");
assert.equal(looksLike(pdf, text(`${"x".repeat(500)}%PDF-1.7`)), true, "its %PDF- within the first 1024 bytes (junk before it, as readers allow)");
assert.equal(looksLike(pdf, text(`${"x".repeat(1100)}%PDF-1.7`)), false, "…not past them");
assert.equal(looksLike(pdf, text("PDF but not one")), false);
for (const [head, what] of [[text("ID3\x04\x00"), "MP3 with ID3"], [bytes([0xff, 0xfb, 0x90, 0x00]), "an MPEG frame"], [bytes([0xff, 0xf1, 0x50, 0x80]), "AAC (ADTS)"], [text("RIFF\x00\x00\x00\x00WAVEfmt "), "WAV"], [text("OggS\x00\x02"), "Ogg"], [text("fLaC\x00\x00"), "FLAC"], [ftyp("M4A "), "M4A"]]) {
  assert.equal(looksLike(audio, head), true, `${what}: a sound`);
}
assert.equal(looksLike(audio, text("RIFF\x00\x00\x00\x00AVI LIST")), false, "an AVI's RIFF is no WAV");
for (const [head, what] of [[ftyp("isom"), "MP4"], [ftyp("qt  "), "MOV"], [bytes([0, 0, 0, 8], [..."wide"].map((c) => c.charCodeAt(0))), "an old MOV's first atom"], [bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f]), "WebM, MKV"], [text("OggS\x00\x02"), "Ogg"]]) {
  assert.equal(looksLike(video, head), true, `${what}: a video`);
}
assert.equal(looksLike(video, PNG), false, "a picture is no video");
for (const row of PREVIEWS) {
  assert.equal(looksLike(row, new Uint8Array()), false, `${row.id}: an empty file looks like none`);
  assert.equal(looksLike(row, null), false);
}
assert.equal(looksLike(null, PNG), false, "no row");
assert.equal(looksLike(previewById("pdf"), PNG.buffer), false, "an ArrayBuffer reads too");
// previewLimit
assert.equal(previewLimit(image, { name: "a.png", size: 64 * 1024 * 1024 }), null, "64 MiB shows");
assert.equal(previewLimit(image, { name: "a.png", size: 64 * 1024 * 1024 + 1 }), "bytes");
assert.equal(previewLimit(image, { name: "a.svg", size: 20 * 1024 * 1024 + 1 }), "bytes", "an SVG's own 20 MiB");
assert.equal(previewLimit(image, { name: "a.svg", size: 10, width: 50000, height: 50000 }), null, "an SVG's lengths are no pixels to decode");
assert.equal(previewLimit(image, { name: "a.png", size: 10, width: 8193, height: 8192 }), "pixels");
assert.equal(previewLimit(image, { name: "a.png", size: 10 }), null, "no size known: none said");
assert.equal(previewLimit(pdf, { name: "a.pdf", size: 512 * 1024 * 1024 + 1 }), "bytes");
assert.equal(previewLimit(video, { name: "a.mp4", size: 50 * 1024 ** 3, width: 99999, height: 99999 }), null, "a video: none");

// ---------- 4. the registry's guard ----------
const source = memorySource(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff, 0xfe, 0x00, 0x01]));
const binaryRow = Object.freeze({ ...formatOf("a.txt"), id: "workbook-test", binary: true });
await assert.rejects(formatAdapter(binaryRow).read(source), (error) => error.code === "BINARY", "a row of bytes with no read of its own: refused, never decoded as text");
await assert.rejects(formatAdapter({ ...formatOf("a.csv"), id: "bytes-data", binary: true }).read(source), (error) => error.code === "BINARY", "a data row's window too");
for (const row of PREVIEWS) await assert.rejects(formatAdapter(row).read(source), (error) => error.code === "BINARY", `${row.id}: an adapter of it would never read it as text`);
const plain = await formatAdapter(formatOf("a.txt")).read(memorySource("words\n"));
assert.equal(plain.text, "words\n", "a text row reads as before");
for (const row of FORMATS.filter((format) => format.binary)) {
  // A row of bytes in FORMATS (a workbook's) reads by a read of its own: never the guard's refusal.
  await formats.byId(row.id).read(source).catch((error) => assert.notEqual(error.code, "BINARY", `${row.id}: a read of its own (src/formats/registry.mjs BINARY_READS)`));
}
assert.ok(formats.adapters.every((adapter) => !PREVIEWS.some((row) => row.id === adapter.id)), "the registry has no preview's adapter");

// ---------- 5. the icons ----------
const { readFile } = await import("node:fs/promises");
const iconTable = await readFile(new URL("../../src/workbench/app/components/icons.ts", import.meta.url), "utf8");
for (const row of PREVIEWS) assert.match(iconTable, new RegExp(`^  ${row.icon}: '<svg `, "m"), `${row.id}: its icon ${row.icon} drawn in the workbench's icon table`);
const kinds = await readFile(new URL("../../src/workbench/app/features/preview/kinds.ts", import.meta.url), "utf8");
assert.match(kinds, /kind\.row\.icon as IconName/, "the workbench's iconOfFile takes a preview's icon from its row");

console.log(`preview-kinds: ${PREVIEWS.length} previews (${previewExtensions.length} extensions, none a format's), fileKindOf for each and a format first, formatOf and the registry knowing none of them, looksLike's signatures (an ASCII PDF a PDF, a .png of HTML none, an .svg held to its text), previewLimit's bytes and pixels, a binary row's default read refused, and each preview's icon in the workbench's table.`);
