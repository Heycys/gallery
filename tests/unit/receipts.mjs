import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { htmlFormat } from "../../src/editor/formats.mjs";
import { commitEdits, frameOf, hashOf, learn } from "../../src/editor/source.mjs";
import { withNeededKitTags } from "../../src/render/assets.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// The receipts of HTML commits, the same field by field as before the edit service learnt formats (stage P2a-1):
// tests/fixtures/receipts/golden.json.gz holds 122 commits recorded on
// 2026-12-06 from the unit tests that commit (commit, pull, autosave, write-back, tables, block-ids, installed, changes) as
// commitEdits answered them at 8d933b81, before its tail became learn(): two of each kind of answer (the statuses and
// reasons of its texts and units, what it removed, made, gave up, keyed, relinked, retitled, its outside texts, its file
// facts' grids, parts and atoms), the smallest of each, those alone that replay the same outside the test that made them
// (a commit of a component package's block reads the catalog of that test's workspace). Each is replayed with the ids it
// gave and the seals it made, in order, and its answer must be what it was, every field. (Their frames were worked out anew on
// 2026-12-29, when a document's Native ID stopped being a part of one, identitySpans: 115 of them, each what it was by the rule of
// before, every other field as recorded.)

const golden = JSON.parse(gunzipSync(fs.readFileSync(path.join(projectRoot, "tests", "fixtures", "receipts", "golden.json.gz"))).toString("utf8"));
assert.ok(golden.length >= 100, "the golden commits are there");

// A commit as it was recorded: its ids given in the same order, its seals the same.
const replay = ({ input }) => {
  const ids = input.ids === false ? false : (() => {
    let next = 0;
    return () => {
      assert.ok(next < input.ids.length, "no more ids asked than were given");
      return input.ids[next++];
    };
  })();
  const seal = input.seal ? (source) => input.seal[source] ?? assert.fail("a seal asked of a source the recording never sealed") : null;
  return JSON.parse(JSON.stringify(commitEdits({ ...input, ids, seal })));
};

const sameFields = (got, wanted, label) => {
  for (const key of new Set([...Object.keys(wanted), ...Object.keys(got)])) assert.deepEqual(got[key], wanted[key], `${label}: its ${key}`);
};

let index = 0;
let finished = 0;
for (const record of golden) {
  const got = replay(record);
  sameFields(got, record.output, `golden commit ${index}`);
  // learn() of the answer's own text: the answer, field by field (what commitEdits works out is learn's).
  const { input } = record;
  const ids = input.ids === false ? false : (() => { let next = 0; return () => input.ids[next++]; })();
  const seal = input.seal ? (source) => input.seal[source] : null;
  const answer = commitEdits({ ...input, ids, seal });
  sameFields(JSON.parse(JSON.stringify(learn(answer, answer.text))), record.output, `golden commit ${index} learnt of its own text`);
  // The edit service's HTML path (editor/formats.mjs htmlFormat, service.mjs handleCommit): the text `finish`ed (the kit's
  // tags it needs, in the head) gives the answer the version and the frame of the text written, the rest as it was, as
  // before formats were (not learn(): its file facts would say where each reference stands in the finished text, `keep.at`).
  if (answer.text !== input.current) {
    const html = htmlFormat({ finish: withNeededKitTags });
    for (const finish of [withNeededKitTags, (text) => text.replace("</head>", () => '<script src="/kit/sheets.js"></script>\n</head>')]) {
      const text = finish(answer.text);
      if (text === answer.text) continue;
      sameFields(JSON.parse(JSON.stringify(html.receipt(answer, text))), { ...record.output, version: hashOf(text), frame: frameOf(text) }, `golden commit ${index} finished`);
      finished++;
    }
  }
  index++;
}
assert.ok(finished >= 50, "most golden commits are given the version of a finished text");

// learn() of a text whose words of a block the commit wrote are other than it wrote (a format normalizing them): that
// text block merged, with the file's words and its shape (`own`: the commit wrote it as sent, no one else's words in it; and
// where its atoms are in them, where it holds any: a vault's #tag the file read of the page's words, S6), the rest as the commit said.
{
  const page = (body) => `<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><title>报告</title></head><body>\n<main class="doc-page" data-doc-id="demo">\n  <header class="doc-header"><h1 class="doc-title">报告</h1></header>\n${body}</main>\n</body></html>\n`;
  const current = page(`  <p data-block-id="para0001">甲段落</p>\n  <p data-block-id="para0002">乙段落</p>\n`);
  const answer = commitEdits({
    current,
    texts: [
      { key: 0, block: { unit: { key: 0, id: "para0001" }, self: true, before: "甲段落" }, parts: [{ keep: true, html: "甲段落 " }] },
      { key: 1, block: { unit: { key: 1, id: "para0002" }, self: true, before: "乙段落" }, parts: [{ keep: true, html: "乙段落，改了" }] },
    ],
    ids: false,
  });
  assert.deepEqual(answer.texts.map((entry) => entry.status), ["applied", "applied"]);
  const written = answer.text.replace("甲段落 </p>", "甲段落</p>");
  const learnt = learn(answer, written);
  assert.deepEqual(learnt.texts, [{ key: 0, status: "merged", html: "甲段落", shape: "p", own: true }, answer.texts[1]], "the block the file holds otherwise is merged, with its words, its own");
  // Its words read with an atom of the document's own among them: where it is in them, as the file's facts give a block's.
  const atom = '<span class="unknown">改</span>';
  const withAtom = learn(answer, answer.text.replace("乙段落，改了</p>", `乙段落，${atom}了</p>`));
  assert.deepEqual(withAtom.texts[1], { key: 1, status: "merged", html: `乙段落，${atom}了`, shape: "p", own: true, atoms: [[4, 4 + atom.length]] }, "an atom read in it: where it is");
  assert.equal(learnt.version, hashOf(written));
  assert.equal(learnt.text, written);
  assert.deepEqual(learnt.file.para0001.blocks[0].inner, "甲段落", "the file's facts are the text's");
  assert.deepEqual(learnt.ids, answer.ids);
  assert.deepEqual(learn(learnt, written), learnt, "learnt again of the same text: the same");
  assert.throws(() => learn({ ...answer }, written), /no commit's answer/, "only an answer commitEdits made");
}

console.log(`receipts: ${golden.length} golden commits answered as before, ${finished} given the version of a finished text`);
