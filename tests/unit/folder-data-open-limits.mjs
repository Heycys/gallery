import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { OPEN_BYTES, OPEN_MOST, createDataDocs } from "../../src/server/folder-data.mjs";

// The data files kept open (MF-15; docs/folders.md "Data files kept open"):
// limited by what they hold in bytes, and by their number too. The one used longest ago goes first; a small one is put out by
// the count alone; the file being read is never put out; what a put-out file leaves for its next opening is limited as well.

const quiet = { warn() {}, info() {}, error() {}, log() {} };
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-data-open-"));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A docs reading the files of `temporary` (`names`: doc id -> file name), with the limits of the test's.
function docsOf(names, limits) {
  return createDataDocs({
    fileOf: (id) => (names[id] ? path.join(temporary, names[id]) : null),
    recordOf: (id) => (names[id] ? { path: names[id], format: names[id].endsWith(".jsonl") ? "jsonl" : "csv" } : null),
    meta: { read: async () => ({}), change: async () => {} },
    write: async () => true,
    logger: quiet,
    limits,
  });
}
const csvOf = (count) => `id,name,v\n${Array.from({ length: count }, (_, at) => `${at + 1},name${(at * 7919) % count},${at + 1}`).join("\n")}\n`;
const sorted = { sort: { col: 1, desc: false } };
// Document `id`'s sorted view read to its end (its rows are what the entry holds then).
async function sortedAll(docs, id) {
  for (let tries = 0; tries < 200; tries++) {
    const answer = await docs.rows(id, { from: 0, count: 5, view: sorted });
    if (answer && answer.pending === false) return answer;
    await wait(25);
  }
  throw new Error(`the sorted view of ${id} never came`);
}

try {
  assert.ok(OPEN_MOST >= 32 && OPEN_BYTES >= 64 * 1024 * 1024 && OPEN_BYTES <= 512 * 1024 * 1024, "the limits are made for many small files and a few large ones");

  // ---------- the count: the one used longest ago goes first ----------
  {
    const names = {};
    for (let at = 0; at < 6; at++) {
      names[`c${at}`] = `count-${at}.csv`;
      await fs.writeFile(path.join(temporary, names[`c${at}`]), csvOf(5));
    }
    const docs = docsOf(names, { most: 4 });
    for (const id of ["c0", "c1", "c2", "c3"]) await docs.rows(id);
    assert.equal(docs.held().files, 4);
    await docs.rows("c0"); // c0 used again: the newest, c1 the oldest
    await docs.rows("c4"); // a fifth: c1 goes
    assert.equal(docs.entry("c1"), null, "c1, the one used longest ago, put out");
    for (const id of ["c0", "c2", "c3", "c4"]) assert.ok(docs.entry(id), `${id} kept`);
    await docs.rows("c5");
    assert.equal(docs.entry("c2"), null, "then c2");
    assert.ok(docs.entry("c0"), "c0, used after them, still kept");
    assert.equal(docs.held().files, 4);
    docs.close();
  }

  // ---------- the bytes: large entries go, small ones stay ----------
  {
    const names = {};
    for (let at = 0; at < 4; at++) {
      names[`big${at}`] = `big-${at}.csv`;
      await fs.writeFile(path.join(temporary, names[`big${at}`]), csvOf(3000));
    }
    for (let at = 0; at < 20; at++) {
      names[`tiny${at}`] = `tiny-${at}.csv`;
      await fs.writeFile(path.join(temporary, names[`tiny${at}`]), csvOf(3));
    }
    // The weight of one sorted view of 3,000 rows is measured, not guessed: the limit is set from it.
    const probe = docsOf(names, { most: 100, bytes: Number.MAX_SAFE_INTEGER });
    await sortedAll(probe, "big0");
    await probe.rows("tiny0");
    const one = probe.weight("big0");
    const tiny = probe.weight("tiny0");
    probe.close();
    assert.ok(tiny > 0 && tiny < 64 * 1024, `a tiny file's entry weighs less than the small entries' limit: ${tiny}`);
    assert.ok(one > 64 * 1024, `a sorted view of 3,000 rows weighs more than a small entry's limit: ${one}`);
    assert.ok(one < 1024 * 1024, `…and no more than a megabyte: ${one}`);

    const limit = Math.floor(20 * tiny + one * 2.5); // the twenty tiny entries and two and a half large ones
    const docs = docsOf(names, { most: 100, bytes: limit });
    for (let at = 0; at < 20; at++) await docs.rows(`tiny${at}`);
    await sortedAll(docs, "big0");
    await sortedAll(docs, "big1");
    assert.ok(docs.entry("big0") && docs.entry("big1"), "two large entries fit");
    await sortedAll(docs, "big2");
    assert.equal(docs.entry("big0"), null, "a third: the large one used longest ago put out");
    assert.ok(docs.entry("big1") && docs.entry("big2"));
    assert.ok(docs.held().bytes <= limit, `the bytes held kept under the limit: ${docs.held().bytes} of ${limit}`);
    for (let at = 0; at < 20; at++) assert.ok(docs.entry(`tiny${at}`), `tiny${at} kept: a small entry is not put out for the bytes`);
    await sortedAll(docs, "big3");
    assert.equal(docs.entry("big1"), null);
    assert.ok(docs.entry("big2") && docs.entry("big3"));
    // Opened again, a put-out file is read anew and its view made again.
    const again = await sortedAll(docs, "big0");
    assert.equal(again.total, 3000);
    assert.equal(docs.entry("big2"), null, "…which puts out the large one used longest ago");
    docs.close();
  }

  // ---------- the file being read is never put out, whatever it holds ----------
  {
    const names = { alone: "alone.csv", other: "other.csv" };
    await fs.writeFile(path.join(temporary, names.alone), csvOf(3000));
    await fs.writeFile(path.join(temporary, names.other), csvOf(3));
    const docs = docsOf(names, { most: 100, bytes: 1024 });
    await docs.rows("other");
    const answer = await sortedAll(docs, "alone");
    assert.equal(answer.total, 3000, "a file that alone holds more than the limit is read to its end");
    assert.ok(docs.entry("alone"), "…and stays open");
    assert.ok(docs.entry("other"), "the small one beside it stays too");
    await docs.rows("other"); // the other file read: the large one is no longer the one being read
    const next = await sortedAll(docs, "other");
    assert.ok(next.ok);
    assert.equal(docs.entry("alone"), null, "put out once another file is the one read (the bytes over the limit)");
    docs.close();
  }

  // ---------- what a put-out file leaves is limited too ----------
  {
    const names = {};
    for (let at = 0; at < 60; at++) {
      names[`l${at}`] = `left-${at}.csv`;
      await fs.writeFile(path.join(temporary, names[`l${at}`]), csvOf(3));
    }
    const docs = docsOf(names, { most: 2 });
    for (let at = 0; at < 60; at++) await docs.rows(`l${at}`);
    const held = docs.held();
    assert.equal(held.files, 2);
    assert.ok(held.left <= 48, `the files put out kept in a few dozen at most: ${held.left}`);
    assert.ok(held.left >= 40, `…but not forgotten at once: ${held.left}`);
    docs.close();
  }

  console.log("Checked the data files kept open: the count's order, large entries put out by their bytes and small ones kept, the file being read never put out, the files put out kept in a few dozen.");
} finally {
  await fs.rm(temporary, { recursive: true, force: true });
}
