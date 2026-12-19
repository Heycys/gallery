import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { makePlace } from "../../src/core/documents/place.mjs";
import { bytesWithUnits, createEditBatches, createFormatRegistry, strictText, textBaseline, unitsBetween } from "../../src/core/formats.mjs";
import { formats as galleryFormats } from "../../src/formats/registry.mjs";
import { createDocumentService } from "../../src/server/document-service.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { openFolderStore } from "../../src/server/folder-store.mjs";

// Reading never changes a byte, and a save is made against its baseline (1c; src/core/formats.mjs textBaseline, bytesWithUnits, createEditBatches): the baseline of a file with a byte-order
// mark, mixed line endings, no last line ending, characters beyond the BMP; places of its text mapped to its bytes and back;
// units put back into its bytes, every byte outside them as it was; an edit surface's batches, a save out while the reader
// goes on typing, its receipt confirming that batch alone. Then the same corpus edited through the DocumentService (a plain
// text format's units plans, a replacement over line endings among them, a file changed under a plan): each write counted as
// written correctly, refused safely (nothing changed) or silently corrupted, the last 0.

const hashOf = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
const BOM = "﻿";
const CORPUS = {
  bom: `${BOM}# 标题\n第一行\n第二行\n`,
  crlf: "第一行\r\n第二行\r\n",
  mixed: "一\r\n二\n三\r四\r\n",
  nolast: "第一行\n最后一行没有换行",
  astral: "表情 😀 和 𠀋 字\n第二行 🎉\n",
  empty: "",
};

// ---------- the baseline ----------
{
  const bom = textBaseline(Buffer.from(CORPUS.bom));
  assert.equal(bom.bom, true);
  assert.equal(bom.text.charCodeAt(0), 0xfeff, "the mark kept in the text: written back as it was");
  assert.deepEqual([bom.byteOf(0), bom.byteOf(1)], [0, 3], "the mark's three bytes");
  assert.equal(textBaseline(Buffer.from(CORPUS.crlf)).eol, "crlf");
  const mixed = textBaseline(Buffer.from(CORPUS.mixed));
  assert.deepEqual([mixed.eol, mixed.lines.crlf, mixed.lines.lf, mixed.lines.cr], ["mixed", 2, 1, 1]);
  assert.equal(textBaseline(Buffer.from(CORPUS.nolast)).finalNewline, false);
  assert.equal(textBaseline(Buffer.from(CORPUS.crlf)).finalNewline, true);
  assert.equal(textBaseline(Buffer.from("")).eol, "none");
  const astral = textBaseline(Buffer.from(CORPUS.astral));
  const smile = astral.text.indexOf("😀");
  assert.equal(astral.byteOf(smile + 2) - astral.byteOf(smile), 4, "a character beyond the BMP: two code units, four bytes");
  assert.throws(() => astral.byteOf(smile + 1), RangeError, "never a place inside it");
  assert.equal(astral.indexOf(astral.byteOf(smile + 2)), smile + 2);
  assert.throws(() => astral.indexOf(astral.byteOf(smile) + 1), RangeError, "never a byte inside a character");
  // Every place's byte, against a count of its own, in a text longer than the baseline's marks.
  const long = `${"字a😀\r\n".repeat(900)}end`;
  const baseline = textBaseline(Buffer.from(long));
  for (let index = 0; index <= long.length; index += 37) {
    if (index > 0 && long.charCodeAt(index) >= 0xdc00 && long.charCodeAt(index) <= 0xdfff) continue;
    assert.equal(baseline.byteOf(index), Buffer.byteLength(long.slice(0, index)), `place ${index}`);
    assert.equal(baseline.indexOf(baseline.byteOf(index)), index);
  }
  assert.throws(() => textBaseline(Buffer.from([0x61, 0xff])), (error) => error.code === "ENCODING", "bytes that are no UTF-8: no baseline, never a text of replacement characters");
  // The end of a text a whole number of the baseline's marks long (1024 code units, 2048): its byte, an edit there (MF-5a's fuzz
  // found byteOf(length) undefined for one).
  for (const length of [1024, 2048]) {
    const exact = "字".repeat(length);
    const marks = textBaseline(Buffer.from(exact));
    assert.equal(marks.byteOf(length), length * 3, `the end of a text of ${length}`);
    assert.equal(marks.indexOf(length * 3), length);
    assert.equal(Buffer.from(bytesWithUnits(marks, [{ start: length, end: length, text: "尾" }])).toString("utf8"), `${exact}尾`);
  }
}

// ---------- units put back into the bytes ----------
{
  const base = textBaseline(Buffer.from(CORPUS.mixed));
  const out = bytesWithUnits(base, [{ start: 0, end: 1, text: "壹" }, { start: base.text.indexOf("三"), end: base.text.indexOf("三") + 1, text: "叁" }]);
  assert.equal(Buffer.from(out).toString("utf8"), "壹\r\n二\n叁\r四\r\n", "the line endings between the edits as they were");
  const across = bytesWithUnits(base, [{ start: base.text.indexOf("二"), end: base.text.indexOf("四"), text: "合并" }]);
  assert.equal(Buffer.from(across).toString("utf8"), "一\r\n合并四\r\n", "a replacement over line endings: exactly that range");
  const marked = textBaseline(Buffer.from(CORPUS.bom));
  assert.deepEqual([...bytesWithUnits(marked, [{ start: marked.text.length, end: marked.text.length, text: "尾\n" }]).subarray(0, 3)], [0xef, 0xbb, 0xbf], "the mark kept");
  assert.deepEqual(unitsBetween("abc😀d", "abc🙂d"), [{ start: 3, end: 5, text: "🙂" }], "never a pair cut in two");
  assert.deepEqual(unitsBetween("same", "same"), []);
  assert.throws(() => bytesWithUnits(marked, [{ start: 1, end: 1, text: "a\ud800b" }]), RangeError, "half of a pair in an edit's text: refused, never written as a replacement character");
}

// ---------- an edit surface's batches: a save out while the reader types on ----------
{
  const batches = createEditBatches("第一行\n第二行\n");
  batches.edit({ start: 3, end: 3, text: "（甲）" });
  const out = batches.take();
  assert.deepEqual(out.units, [{ start: 3, end: 3, text: "（甲）" }]);
  assert.equal(batches.take(), null, "one batch out at a time");
  batches.edit({ start: batches.current.length, end: batches.current.length, text: "第三行\n" }); // typed while the save is out
  assert.deepEqual(batches.pending(), [{ start: "第一行（甲）\n第二行\n".length, end: "第一行（甲）\n第二行\n".length, text: "第三行\n" }], "what was typed since: apart from the batch out");
  const left = batches.confirm(out);
  assert.equal(batches.base, "第一行（甲）\n第二行\n", "the receipt confirms its batch alone");
  assert.deepEqual(left, [{ start: "第一行（甲）\n第二行\n".length, end: "第一行（甲）\n第二行\n".length, text: "第三行\n" }], "the rest still to send, against the new baseline");
  const next = batches.take();
  batches.refuse(next);
  assert.deepEqual(batches.pending(), next.units, "a batch refused: still to send");
  assert.throws(() => batches.confirm(next), /batch that is out/);
}

// ---------- through the DocumentService: correct, refused, corrupt ----------
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-document-bytes-"));
const plainText = Object.freeze({
  id: "plain-text",
  capabilities: () => ({ edit: true }),
  read: async (source) => ({ text: await source.text() }),
  planEdit: async ({ view }, operations) => ({ kind: "units", base: hashOf(view.text), edits: operations.edits(view.text) }),
});
const formats = createFormatRegistry([...galleryFormats.adapters, plainText], { "plain-text": (name) => /\.txt$/i.test(name) });
const root = path.join(temporary, "folder");
await fs.mkdir(root, { recursive: true });
for (const [name, text] of Object.entries(CORPUS)) await fs.writeFile(path.join(root, `${name}.txt`), text);
const states = createDocumentStates();
const store = await openFolderStore({ id: "fp-bytes1", root, state: path.join(temporary, "state"), states });
await store.reconcile(new Map(Object.keys(CORPUS).map((name) => [`${name}.txt`, "plain-text"])));
const service = createDocumentService({ data: states.data, formats, logger: { warn() {}, info() {} } });
let hook = null;
service.mount({
  id: store.folderId,
  kind: "folder",
  placeOf: (docId) => {
    const file = store.fileOf(docId);
    const record = file ? store.registry.get(docId) : null;
    return record ? makePlace({ fileId: docId, folderId: store.folderId, sourcePath: file, baseDir: path.dirname(file), resourceRoot: root, locationRevision: String(record.revision), relativePath: record.relativePath }) : null;
  },
  allowed: (file) => store.allowed(file) && store.isSource(file),
  tmp: store.tmp,
  writeText: async (file, text, options) => {
    if (hook) {
      const run = hook;
      hook = null;
      await run(file);
    }
    const { writeWhole } = await import("../../src/server/document-writes.mjs");
    return writeWhole(file, text, { ...options, tmp: store.tmp });
  },
  written: (docId, evidence) => store.written(docId, evidence),
  formatOf: () => "plain-text",
  states,
});
const counts = { correct: 0, refused: 0, corrupt: 0 };
// Each edit: what the file must hold after it (`expect(text)`), from the text read; or, when another write lands under the
// plan (`under`), the file unchanged by Gallery (its fence) or written with that write kept.
const EDITS = [
  ["a word at the start", (text) => [{ start: text.charCodeAt(0) === 0xfeff ? 1 : 0, end: text.charCodeAt(0) === 0xfeff ? 1 : 0, text: "前" }]],
  ["a word at the end", (text) => [{ start: text.length, end: text.length, text: "后" }]],
  ["over a line ending", (text) => {
    const at = text.search(/\r\n|\n|\r/);
    return at < 0 ? [{ start: 0, end: text.length, text: "全部" }] : [{ start: Math.max(0, at - 1), end: at + (text.slice(at, at + 2) === "\r\n" ? 3 : 2), text: "跨" }];
  }],
  ["beside a character beyond the BMP", (text) => {
    const at = text.search(/\p{Extended_Pictographic}/u);
    return at < 0 ? [] : [{ start: at, end: at + 2, text: "🙂" }];
  }],
];
for (const name of Object.keys(CORPUS)) {
  const id = store.list().find((doc) => doc.path === `${name}.txt`).id;
  for (const [label, editsOf] of EDITS) {
    const before = await fs.readFile(path.join(root, `${name}.txt`));
    const text = strictText(before);
    const edits = editsOf(text);
    if (!edits.length) continue;
    const opened = await service.open(id);
    const answer = await service.commit({ fileId: id, version: opened.version, requestId: null, operations: { edits: () => edits } });
    const after = await fs.readFile(path.join(root, `${name}.txt`));
    const wanted = Buffer.from(bytesWithUnits(textBaseline(before), edits));
    if (answer.ok && answer.wrote && after.equals(wanted)) counts.correct += 1;
    else if (!answer.wrote && after.equals(before)) counts.refused += 1;
    else counts.corrupt += 1;
    assert.ok(after.equals(wanted), `${name}: ${label}`);
  }
  // A write of another program's lands between the plan and the rename: never written over (the fence), planned again.
  const before = await fs.readFile(path.join(root, `${name}.txt`));
  hook = async (file) => fs.writeFile(file, Buffer.concat([before, Buffer.from("外")]));
  const opened = await service.open(id);
  const answer = await service.commit({ fileId: id, version: opened.version, requestId: null, operations: { edits: (text) => [{ start: text.length, end: text.length, text: "我" }] } });
  const after = await fs.readFile(path.join(root, `${name}.txt`));
  const theirs = Buffer.concat([before, Buffer.from("外")]);
  if (answer.ok && after.equals(Buffer.concat([theirs, Buffer.from("我")]))) counts.correct += 1;
  else if (after.equals(theirs)) counts.refused += 1;
  else counts.corrupt += 1;
  assert.ok(after.subarray(0, theirs.length).equals(theirs), `${name}: the other program's write kept`);
}
assert.equal(counts.corrupt, 0, "silent corruption: none");
await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
console.log(`  正确写回 ${counts.correct} | 安全拒绝 ${counts.refused} | 静默损坏 ${counts.corrupt}`);
console.log("Checked the bytes: a baseline's mark, line endings (crlf, mixed), last line ending and places of characters beyond the BMP mapped to bytes and back; units put back with every byte outside them as it was (a replacement over line endings among them); an edit surface's batches, a save out while typing goes on, its receipt confirming that batch alone; the corpus edited through the DocumentService, another program's write under a plan never written over, silent corruption 0.");
