import { openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";

// A .md in a local folder written outside with only its line endings or its byte order mark changed, no word different
// (MF-6): the reader is to see that it
// changed, never "没有变化" (editor/source/lines.mjs fileLines already told the byte order mark, the line endings and
// the final newline apart from the lines, docs/folders.md "The review").
//
// Two surfaces: 「文件里还有页面上看不到的改动 · 查看」 (the review bar, while the external write is still under review:
// editor/formats.mjs hiddenChanged already answers true on a byte order mark or line-ending change alone, before this
// segment; editor/page/changes/lines.mjs's card says which) — the first half only pins today's behaviour down, nothing
// changed for it; and 历史版本 (the dialog's list, editor/service.mjs listHistory → blocksOf, block-level,
// changedBlocks of the page's view): before this segment it said a version whose blocks did not change "块没有变"
// even where the file's bytes plainly did — blocksOf now adds a `file` field (fileFacts) beside its block counts,
// carrying the same facts, whenever they differ; the second half is the one that would have failed before the fix
// (checked by hand against the code before this file was written: `counts` all zero of that version, no `file` key at
// all).

const NOTE = "# 笔记\n\n第一段，没有改过的字。\n\n第二段，也没有改过的字。\n";

const at = await openFolder({ files: { "eol.md": NOTE, "bom.md": NOTE } });
const ask = async (route, body) => (await at.post(route, body)).body;
try {
  // ---------- only the line endings, outside: LF -> CRLF, no word different ----------
  const eolId = at.idOf("eol.md");
  assert.equal((await at.get(`/generated/${eolId}.html`)).status, 200, "opened once: the engine takes it");
  assert.equal((await ask("/__gallery/edit/changes", { slug: eolId, action: "read" })).pending, false, "first opened: nothing marked yet");
  await at.write("eol.md", NOTE.replace(/\n/g, "\r\n"));

  const eolReview = await ask("/__gallery/edit/changes", { slug: eolId, action: "read" });
  assert.deepEqual([eolReview.pending, eolReview.counts], [true, { added: 0, changed: 0, removed: 0 }], `blocks: none changed, but hidden (${JSON.stringify(eolReview)})`);
  const eolLines = await ask("/__gallery/edit/changes", { slug: eolId, action: "lines" });
  assert.ok(eolLines.ok && !eolLines.none, `「查看」answers rows, not "没有待确认的修改" (${JSON.stringify(eolLines)})`);
  assert.deepEqual(eolLines.file, { eol: ["lf", "crlf"] }, "the review already says which (fileLines' file, unchanged by this segment)");
  assert.equal((eolLines.rows ?? []).length, 0, "no line itself reads differently: every row would have said 没有变 on its own");

  const eolListed = await ask("/__gallery/edit/history", { slug: eolId, action: "versions", all: true });
  assert.ok(eolListed.ok && eolListed.versions.length === 2, JSON.stringify(eolListed).slice(0, 300));
  const eolVersion = eolListed.versions[0]; // newest first
  assert.deepEqual(eolVersion.counts, { added: 0, changed: 0, removed: 0 }, "blocksOf: no block changed");
  assert.deepEqual(eolVersion.file, { eol: ["lf", "crlf"] }, "历史版本's list: the same fact the review gives, now beside the block counts (not 块没有变)");

  // ---------- only a byte order mark, outside: added, no word, no line ending different ----------
  const bomId = at.idOf("bom.md");
  assert.equal((await at.get(`/generated/${bomId}.html`)).status, 200);
  await at.write("bom.md", `﻿${NOTE}`);

  const bomReview = await ask("/__gallery/edit/changes", { slug: bomId, action: "read" });
  assert.deepEqual([bomReview.pending, bomReview.counts], [true, { added: 0, changed: 0, removed: 0 }], "a mark alone: hidden too");
  const bomLines = await ask("/__gallery/edit/changes", { slug: bomId, action: "lines" });
  assert.deepEqual(bomLines.file, { bom: [false, true] }, "the review: a mark added, said so");

  const bomListed = await ask("/__gallery/edit/history", { slug: bomId, action: "versions", all: true });
  assert.equal(bomListed.versions.length, 2, JSON.stringify(bomListed).slice(0, 300));
  const bomVersion = bomListed.versions[0];
  assert.deepEqual(bomVersion.counts, { added: 0, changed: 0, removed: 0 });
  assert.deepEqual(bomVersion.file, { bom: [false, true] }, "历史版本's list: a mark added, said so, not 块没有变");
} finally {
  await at.close();
}
console.log("Checked a local folder's Markdown document written outside with only its line endings or its byte order mark changed, no word different: the review bar's 「查看」 already said which (fileLines), and 历史版本's list now says it too instead of 块没有变 (blocksOf's new file field).");
