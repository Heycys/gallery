import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { KEPT_BYTES, KEPT_PAGES, bytesOf, createPageCache } from "../../src/server/page-cache.mjs";

// The pages the server keeps to serve again (src/server/page-cache.mjs), limited by the bytes they hold (MF-15): the order the
// oldest used go in, the byte total as pages come and go, a page too large for it kept never, a few large pages never filling it
// where small ones still stay many, and the count's own cap.

const text = (bytes, mark = "") => `${mark}${"x".repeat(Math.max(0, bytes - mark.length))}`;

// ---------- what a page weighs ----------
{
  assert.equal(bytesOf("abc"), 3);
  assert.equal(bytesOf("文档"), 6, "UTF-8 bytes: a Chinese character three");
  assert.equal(bytesOf({ html: "<p>a</p>" }), 8, "a page object: its html");
  assert.equal(bytesOf(null), 0);
  assert.equal(bytesOf({ other: "x".repeat(100) }), 0, "no html: none");
  assert.ok(KEPT_BYTES >= 16 * 1024 * 1024 && KEPT_PAGES >= 100, "the limits are made for a few large pages and many small ones");
}

// ---------- a page kept is found by its key and text ----------
{
  const cache = createPageCache({ max: 10, maxBytes: 10_000 });
  cache.set("a", "k1", "the text", "the page");
  assert.equal(cache.get("a", "k1", "the text"), "the page");
  assert.equal(cache.get("a", "k1", "another text"), null, "the text compared whole");
  assert.equal(cache.get("a", "k2", "the text"), null, "another key");
  assert.equal(cache.get("b", "k1", "the text"), null, "another slug");
  assert.equal(cache.bytes, "the text".length + "the page".length);
  cache.set("a", "k1", "the text", "a newer page");
  assert.equal(cache.size, 1, "the same name set again: one");
  assert.equal(cache.bytes, "the text".length + "a newer page".length, "…and its bytes counted once, the newer's");
}

// ---------- the one used longest ago goes first ----------
{
  const cache = createPageCache({ max: 100, maxBytes: 1000 });
  for (const name of ["a", "b", "c", "d"]) cache.set(name, "k", name, text(200 - 1)); // 200 bytes each with its one-letter text
  assert.equal(cache.bytes, 800);
  assert.ok(cache.get("a", "k", "a"), "a used now: the newest");
  cache.set("e", "k", "e", text(199)); // 1000: at the limit, nothing goes
  assert.equal(cache.size, 5);
  cache.set("f", "k", "f", text(199)); // 1200: b (the oldest left unused) goes, then nothing more is needed
  assert.equal(cache.get("b", "k", "b"), null, "b, not used since it was set, put out first");
  for (const name of ["a", "c", "d", "e", "f"]) assert.ok(cache.get(name, "k", name), `${name} kept`);
  assert.equal(cache.size, 5);
  assert.equal(cache.bytes, 1000);
  // A page that takes two places puts out two: the loop above used a, c, d, e, f in that order, a the longest ago.
  cache.set("g", "k", "g", text(399)); // 1400
  assert.equal(cache.get("a", "k", "a"), null);
  assert.equal(cache.get("c", "k", "c"), null);
  assert.ok(cache.get("g", "k", "g") && cache.get("d", "k", "d") && cache.get("e", "k", "e") && cache.get("f", "k", "f"));
  assert.equal(cache.bytes, 1000, "the two oldest put out, no more than needed");
}

// ---------- a page too large is kept never, and what was kept under its name goes ----------
{
  const cache = createPageCache({ max: 100, maxBytes: 1000 });
  cache.set("small", "k", "s", "p");
  cache.set("big", "k", "t", text(100));
  assert.ok(cache.get("big", "k", "t"));
  cache.set("big", "k", "t", text(501)); // more than half of 1000
  assert.equal(cache.get("big", "k", "t"), null, "not kept…");
  assert.ok(cache.get("small", "k", "s"), "…and the others not put out for it");
  assert.equal(cache.bytes, 2, "…the old page of its name gone with its bytes");
  cache.set("half", "k", "h", text(499) + "yy"); // 501 bytes with its text of 501? the limit is half
  assert.equal(cache.get("half", "k", "h"), null, "a text and a page together past half the limit: never kept");
  cache.set("half", "k", "h", text(250)); // 251 bytes
  assert.ok(cache.get("half", "k", "h"));
}

// ---------- a few large pages never fill it; small ones stay many ----------
{
  const cache = createPageCache({ max: 1000, maxBytes: 100_000 });
  for (let at = 0; at < 100; at++) cache.set(`small-${at}`, "k", `t${at}`, text(100)); // some 10,000 bytes of a hundred pages
  assert.equal(cache.size, 100, "a hundred small pages kept (the count is no limit of 20)");
  for (let at = 0; at < 5; at++) cache.set(`large-${at}`, "k", `l${at}`, text(40_000)); // each under the half
  assert.ok(cache.bytes <= 100_000, `the total never past the limit: ${cache.bytes}`);
  const larges = [...Array(5).keys()].filter((at) => cache.get(`large-${at}`, "k", `l${at}`));
  assert.deepEqual(larges, [3, 4], "of five large pages the last two fit (the older put out as the bytes ran out)");
  assert.ok(cache.size <= 3, "…and the small pages, the oldest of all, went before them");
  // Many small ones beside two large: 80,000 bytes of large pages leave room for 20,000 of small.
  const mixed = createPageCache({ max: 1000, maxBytes: 100_000 });
  mixed.set("large-0", "k", "l0", text(40_000));
  mixed.set("large-1", "k", "l1", text(40_000));
  for (let at = 0; at < 150; at++) mixed.set(`small-${at}`, "k", `t${at}`, text(100));
  assert.equal(mixed.bytes <= 100_000, true);
  assert.ok(mixed.get("small-149", "k", "t149") && mixed.size >= 100, `after two large pages 100 or more small ones stay: ${mixed.size}`);
}

// ---------- the count's own cap ----------
{
  const cache = createPageCache({ max: 5, maxBytes: 1_000_000 });
  for (let at = 0; at < 9; at++) cache.set(`p${at}`, "k", `t${at}`, "x");
  assert.equal(cache.size, 5, "no more pages than the cap, the bytes far under");
  assert.equal(cache.get("p3", "k", "t3"), null);
  assert.ok(cache.get("p8", "k", "t8"));
  assert.equal(cache.bytes, 5 * (2 + 1), "bytes follow what is kept");
}

// ---------- forget and clear ----------
{
  const cache = createPageCache({ max: 10, maxBytes: 10_000 });
  cache.set("a", "one", "tt", "pp");
  cache.set("a", "two", "tt", "pp");
  cache.set("b", "one", "tt", "pp");
  assert.equal(cache.bytes, 12);
  cache.forget("a");
  assert.equal(cache.size, 1);
  assert.equal(cache.bytes, 4, "forgetting a report's pages gives their bytes back");
  cache.clear();
  assert.equal(cache.size, 0);
  assert.equal(cache.bytes, 0);
}

console.log("Checked the page cache's limits: UTF-8 bytes, the oldest used first, one page of two places putting out two, a page past half the limit kept never, a few large pages beside many small, the count's cap, forget and clear.");
