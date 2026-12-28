import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { GROWTH_MOST, ZipSpliceError, openSplice, packageZip, spliceZip, splicedSource } from "../../src/transfer/zip-splice.mjs";
import { createZip, readZip } from "../../src/transfer/zip.mjs";
import { rngOf } from "../fixtures/xlsx/generate.mjs";
import { entriesOf, played, sourceOf } from "../fixtures/xlsx/patched.mjs";
import { STAMP, writersZip as zipOf } from "../fixtures/xlsx/zipwrite.mjs";

// A zip changed in place of its parts (src/transfer/zip-splice.mjs; docs/folders.md "Editing a workbook"): what is not changed is the
// same bytes after as before (header, packed bytes, what a writer put behind them), the directory says so in the same order, and a zip
// whose parts are not surely told apart is refused with what it is.

const field = (id, ...bytes) => {
  const head = Buffer.alloc(4);
  head.writeUInt16LE(id, 0);
  head.writeUInt16LE(bytes.length, 2);
  return Buffer.concat([head, Buffer.from(bytes)]);
};
async function spliced(bytes, change) {
  const zip = await openSplice(sourceOf(bytes));
  const done = await spliceZip(zip, change);
  const out = played(bytes, done.pieces);
  assert.equal(out.length, done.size, "the size it says");
  return { out, zip, done };
}
const whyOf = async (work) => {
  try {
    await work();
  } catch (error) {
    assert.ok(error instanceof ZipSpliceError && error.code === "zip", String(error.stack));
    return error.why;
  }
  return null;
};
const lineOf = (entry) => entry.record;

// ---------- one entry changed: every other the same bytes ----------
const GROWTH_HINT = field(0xa220, 1, 2, 3, 4, 5, 6); // what Excel leaves room with
const FILES = [
  { name: "[Content_Types].xml", data: "<Types/>", localExtra: GROWTH_HINT },
  { name: "xl/", data: "", method: 0 },
  { name: "xl/a.xml", data: "a".repeat(5000), behind: true, comment: "said of a" },
  { name: "xl/图.xml", data: "<图/>", flags: 0x0800, extra: field(0x5455, 1, 2, 3, 4, 5), localExtra: field(0x5455, 9, 9, 9, 9, 9), after: "??" },
  { name: "xl/b.bin", data: "stored as it is", method: 0 },
  { name: "xl/last.xml", data: "<last/>", behind: true },
];
const original = zipOf(FILES, { comment: "the zip's own words", before: "#!stub\n" });
{
  const { out, done } = await spliced(original, {});
  assert.deepEqual(done.pieces, [{ from: 0, to: original.length, copy: true }], "nothing to change: the file itself");
  assert.ok(out.equals(original));
}
for (const name of FILES.filter((file) => !file.name.endsWith("/")).map((file) => file.name)) {
  const words = `<new of="${name}">${"新的内容 ".repeat(300)}</new>`;
  const blocks = [Buffer.from(words.slice(0, 11)), Buffer.from(words.slice(11))];
  const { out } = await spliced(original, { changed: new Map([[name, blocks]]) });
  const before = await entriesOf(original);
  const after = await entriesOf(out);
  assert.deepEqual([...after.keys()], [...before.keys()], "the directory in its order");
  for (const [each, { entry, span, packed, local }] of before) {
    const now = after.get(each);
    if (each !== name) {
      assert.ok(now.span.equals(span), `${each} the same bytes with ${name} changed`);
      const line = Buffer.from(lineOf(entry));
      line.writeUInt32LE(now.entry.local, 42);
      assert.ok(line.equals(lineOf(now.entry)), `${each}'s line but for its place`);
      continue;
    }
    assert.ok(!now.packed.equals(packed));
    assert.equal(await now.text(), words);
    assert.equal(now.entry.method, 8);
    assert.equal(now.entry.flags & 8, 0, "its sizes are in its header now");
    assert.equal(now.span.length, now.local.length + now.packed.length, "nothing behind its bytes");
    assert.equal(now.local.subarray(30).toString("hex"), local.subarray(30).toString("hex"), "its name and extra fields kept");
    assert.deepEqual([now.local.readUInt16LE(10), now.local.readUInt16LE(12)], [STAMP.time, STAMP.date], "and its time");
    assert.deepEqual([now.local.readUInt32LE(14), now.local.readUInt32LE(18), now.local.readUInt32LE(22)], [now.entry.crc, now.entry.packedSize, now.entry.size]);
    assert.equal(now.entry.record.subarray(46).toString("hex"), entry.record.subarray(46).toString("hex"), "its line's name, extra fields and comment");
  }
  assert.equal(out.subarray(0, 7).toString(), "#!stub\n");
  assert.ok(out.toString("latin1").endsWith("the zip's own words"));
  assert.deepEqual(readZip(out).filter((entry) => !entry.name.endsWith("/")).map((entry) => entry.name), FILES.filter((file) => !file.name.endsWith("/")).map((file) => file.name), "read by the product's own reader");
}

// ---------- put in, taken out, both at once ----------
{
  const added = [{ name: "xl/新.xml", bytes: Buffer.from("<新/>") }, { name: "xl/plain.xml", bytes: Buffer.from("p".repeat(100)) }];
  const { out, done } = await spliced(original, { added, removed: ["xl/a.xml"], changed: new Map([["xl/last.xml", [Buffer.from("<l/>")]]]) });
  const after = await entriesOf(out);
  assert.deepEqual([...after.keys()], ["[Content_Types].xml", "xl/", "xl/图.xml", "xl/b.bin", "xl/last.xml", "xl/新.xml", "xl/plain.xml"]);
  assert.equal(await after.get("xl/新.xml").text(), "<新/>");
  assert.deepEqual([after.get("xl/新.xml").entry.flags, after.get("xl/plain.xml").entry.flags], [0x0800, 0], "a name beyond ASCII says it is UTF-8");
  assert.equal(await after.get("xl/last.xml").text(), "<l/>");
  assert.equal(out.readUInt16LE(out.length - "the zip's own words".length - 22 + 10), 7, "counted");
  // the same file read before it is written
  const source = splicedSource(await openSplice(sourceOf(original)), done);
  assert.equal(source.size, out.length);
  const random = rngOf(3);
  for (let at = 0; at < 400; at += 1) {
    const from = Math.floor(random() * out.length);
    const length = Math.floor(random() * (out.length - from + 1));
    assert.ok((await source.read(from, length)).equals(out.subarray(from, from + length)), `${length} bytes at ${from}`);
  }
  assert.equal(await whyOf(() => source.read(out.length - 3, 4)), "end");
  // and put back: the parts that were there read as they did
  const old = (await entriesOf(original)).get("xl/a.xml");
  const { out: back } = await spliced(out, { removed: added.map((each) => each.name), added: [{ name: "xl/a.xml", bytes: Buffer.from(await old.text()) }], changed: new Map([["xl/last.xml", [Buffer.from("<last/>")]]]) });
  const restored = await entriesOf(back);
  for (const file of FILES) assert.equal(await restored.get(file.name).text(), file.data, file.name);
}
{
  // a zip of the product's own writer; a stored entry that grows is deflated; every entry gone and one put in
  const own = createZip([{ name: "a.txt", data: Buffer.from("a") }, { name: "b.txt", data: Buffer.from("b") }]);
  const { out } = await spliced(own, { changed: new Map([["a.txt", [Buffer.from("x".repeat(9999))]]]) });
  assert.deepEqual(readZip(out).map((entry) => [entry.name, entry.data.length]), [["a.txt", 9999], ["b.txt", 1]]);
  const { out: other } = await spliced(own, { removed: ["a.txt", "b.txt"], added: [{ name: "c", bytes: Buffer.alloc(0) }] });
  assert.deepEqual(readZip(other).map((entry) => [entry.name, entry.data.length]), [["c", 0]]);
  // blocks come as they are made: never all at once
  async function* many() {
    for (let at = 0; at < 200; at += 1) yield Buffer.alloc(20_000, at);
  }
  const { out: large } = await spliced(own, { changed: new Map([["b.txt", many()]]) });
  assert.equal((await entriesOf(large)).get("b.txt").entry.size, 4_000_000);
}
{
  // a zip64 field some writers leave in the local header though no size needs it: read, and gone where the sizes are written anew
  const spare = Buffer.concat([field(0x0001, ...Array(16).fill(0)), GROWTH_HINT]);
  const bytes = zipOf([{ name: "a", data: "aa", localExtra: spare }, { name: "b", data: "bb", localExtra: spare }]);
  const { out } = await spliced(bytes, { changed: new Map([["a", [Buffer.from("new")]]]) });
  const after = await entriesOf(out);
  assert.equal(after.get("a").local.subarray(31).toString("hex"), GROWTH_HINT.toString("hex"));
  assert.equal(after.get("b").local.subarray(31).toString("hex"), spare.toString("hex"));
}

// ---------- what is refused ----------
const two = [{ name: "a", data: "aaaa" }, { name: "b", data: "bbbb" }];
const REFUSED = [
  ["end", zipOf(two, { tail: "\0" }), "bytes behind the end"],
  ["end", Buffer.from("not a zip at all, only words"), "not a zip"],
  ["end", Buffer.alloc(0), "nothing"],
  ["end", original.subarray(0, original.length - 30), "cut off"],
  ["directory", zipOf(two, { gap: "signature" }), "bytes between the directory and the end"],
  ["directory", zipOf(two, { count: 1 }), "a directory with more than it counts"],
  ["directory", zipOf(two, { count: 3 }), "and with less"],
  ["disks", zipOf(two, { disk: 1 }), "a part of a zip of several files"],
  ["zip64", zipOf(two, { count: 0xffff }), "more entries than the plain record counts"],
  ["zip64", zipOf([two[0], { ...two[1], said: { local: 0xffffffff } }]), "a place that is elsewhere"],
  ["zip64", zipOf([two[0], { ...two[1], extra: field(0x0001, ...Array(8).fill(0)) }]), "a zip64 field in the directory"],
  ["zip64", withLocator(zipOf(two)), "a zip64 locator"],
  ["encrypted", zipOf([{ ...two[0], flags: 1 }, two[1]]), "an encrypted entry"],
  ["encrypted", zipOf([{ ...two[0], flags: 0x2000 }, two[1]]), "an encrypted directory"],
  ["encrypted", zipOf([{ ...two[0], method: 99 }, two[1]]), "AES"],
  ["method", zipOf([{ ...two[0], method: 12 }, two[1]]), "another way of packing"],
  ["two of one name", zipOf([two[0], { name: "A", data: "x" }]), "two entries of one name"],
  ["name", zipOf([{ name: "a", data: "x", said: { name: Buffer.from([0xff]) } }]), "a name that is not UTF-8"],
  ["local", zipOf([two[0], { ...two[1], said: { name: Buffer.from("c") } }]), "another name in the local header"],
  ["local", zipOf([two[0], { ...two[1], said: { method: 0 } }]), "another method"],
  ["local", zipOf([two[0], { ...two[1], said: { local: 3 } }]), "no local header there"],
  ["overlap", zipOf([{ ...two[0], said: { packed: 400 } }, two[1]]), "an entry that reaches into the next"],
];
function withLocator(bytes) {
  const at = bytes.length - 22;
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50, 0);
  const end = Buffer.from(bytes.subarray(at));
  end.writeUInt32LE(end.readUInt32LE(12) + 20, 12);
  return Buffer.concat([bytes.subarray(0, at), locator, end]);
}
for (const [why, bytes, about] of REFUSED) assert.equal(await whyOf(() => openSplice(sourceOf(bytes))), why, about);
{
  const zip = await openSplice(sourceOf(original));
  assert.equal(await whyOf(() => spliceZip(zip, { removed: ["xl/none.xml"] })), "missing");
  assert.equal(await whyOf(() => spliceZip(zip, { changed: new Map([["xl/A.xml", []]]) })), "missing", "a name is the entry's own");
  assert.equal(await whyOf(() => spliceZip(zip, { added: [{ name: "XL/a.xml", bytes: Buffer.alloc(1) }] })), "two of one name");
  assert.equal(await whyOf(() => spliceZip(zip, { added: [{ name: "n", bytes: Buffer.alloc(1) }, { name: "N", bytes: Buffer.alloc(1) }] })), "two of one name");
  function* endless() {
    const block = Buffer.alloc(1 << 20);
    for (let at = 0; at <= (GROWTH_MOST >> 20) + 1; at += 1) yield block;
  }
  assert.equal(await whyOf(() => spliceZip(zip, { changed: new Map([["xl/a.xml", endless()]]) })), "large", "more than its old size and 64 MB");
  // what fails while the new bytes are read comes out as it was thrown
  await assert.rejects(spliceZip(zip, { changed: new Map([["xl/a.xml", (async function* () { yield Buffer.from("x"); throw new RangeError("mine"); })()]]) }), RangeError);
}
{
  // read as a package: an entry held to its size and checksum, whichever way its bytes are cut
  const readAll = async (bytes, chunk) => {
    const zip = packageZip(await openSplice(sourceOf(bytes)), { chunk });
    const out = [];
    for (const entry of zip.entries) {
      const blocks = [];
      for await (const block of zip.stream(entry)) blocks.push(block);
      out.push([entry.name, Buffer.concat(blocks).toString()]);
    }
    return out;
  };
  const words = FILES.filter((file) => !file.name.endsWith("/")).map((file) => [file.name, file.data]);
  for (const chunk of [1, 7, 1 << 16]) assert.deepEqual(await readAll(original, chunk), words);
  assert.equal(await whyOf(() => readAll(zipOf([{ ...two[0], said: { crc: 7 } }]))), "checksum");
  for (const size of [3, 5]) await assert.rejects(readAll(zipOf([{ ...two[0], said: { size } }])), { code: "size" });
  const broken = zipOf([{ name: "a", data: "a".repeat(500) }]);
  broken.fill(0xff, 31, 36);
  await assert.rejects(readAll(broken));
}
console.log("Zip splice checks passed: one entry changed and every other the same bytes with its line, entries put in and taken out, the new file read before it is written, and what is refused.");
