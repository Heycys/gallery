import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { markdownFormat } from "../../src/editor/formats.mjs";
import { hashOf } from "../../src/editor/source.mjs";
import * as adapter from "../../src/formats/markdown/bounded.mjs";
import { view } from "../../src/formats/markdown/index.mjs";
import { textFacts } from "../../src/workbench/index.mjs";

// Card reads of unopened Markdown: the same HTML, task references and word counts as a
// page. Let unrelated work run and share just one worker even with a synchronous read.
const doc = "abcd1234";
const options = { doc, name: "工作.md", dialect: { wikilinks: true } };
const source = "# 工作\n\n## 项目\n\n- [ ] 去看 [[文档]]\n- [x] 复核\n";
const directory = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-peek-"));
const limit = process.env.GALLERY_MARKDOWN_LIMIT;
const most = process.env.GALLERY_MARKDOWN_PAGE;
adapter.boundedState({ reset: true });
try {
  const samples = [source, "# 第二份\n\n**重点**。\n", "# 第三份\r\n\r\n- [ ] 另一个\r\n"];
  const pending = samples.map((text) => adapter.peekText(text, options));
  const foreground = "# 打开\n\n前台\n";
  assert.equal(adapter.view(foreground, options).text, view(foreground, options).text);
  assert.deepEqual(await Promise.all(pending), samples.map((text) => view(text, options).text));
  assert.equal(adapter.boundedState().started, 1);

  // A long one is read apart: a page opened meanwhile waits for none of it (its answer not taken over by the page's own read), nor does a save.
  {
    const long = "# 很长\n\n" + "一段字，**重点**和 [链接](https://example.com/a)。\n\n".repeat(6000);
    let read = false;
    const card = adapter.peekText(long, options).then((html) => ((read = true), html));
    await new Promise((resolve) => setImmediate(resolve));
    const before = view(foreground, options);
    assert.equal(adapter.view(foreground + "又一段\n", options).text, view(foreground + "又一段\n", options).text);
    assert.equal((await adapter.putLater(foreground, before, before.text.replace("前台", "前台的字"), { removed: new Map() })).file, foreground.replace("前台", "前台的字"));
    for (let i = 0; i < 20; i++) await null;
    assert.equal(read, false, "the page and the save were answered before it");
    assert.equal(await card, view(long, options).text);
    const { started, apart } = adapter.boundedState();
    assert.deepEqual({ started, apart }, { started: 2, apart: true });
  }

  const order = [];
  const card = adapter.peekText(source, options).then(() => order.push("card"));
  await Promise.resolve();
  order.push("tick");
  await card;
  assert.deepEqual(order, ["tick", "card"]);

  // A table of ids with no version source (today persist() keeps the last version's source, which
  // sends a card to view(); a table without one is the case left): a card uses those ids, without
  // changing their table. After a page takes the file it owns the matching.
  const ids = view(source, options).ids.map((_, i) => `aaaaaaaa${i}`.slice(-8));
  const table = JSON.stringify({ versions: [{ hash: hashOf(source), ids }] });
  const file = path.join(directory, doc + ".json");
  await fs.writeFile(file, table);
  let writes = 0;
  const format = markdownFormat({ adapter, optionsOf: () => options, idsDirectory: directory, write: async () => { writes++; } });
  const html = await format.peekText(source, doc);
  const expected = view(source, { ...options, ids }).text;
  assert.notEqual(expected, view(source, options).text);
  assert.equal(html, expected);
  assert.deepEqual(textFacts(source, html), textFacts(source, expected));
  assert.equal(writes, 0);
  assert.equal(await fs.readFile(file, "utf8"), table);
  assert.equal(format.view(source, doc, { file: true }).text, html);
  await format.kept(doc);
  assert.equal(format.peekText(source + "新增\n", doc), null);

  process.env.GALLERY_MARKDOWN_PAGE = "1";
  const large = source + "超过页面上限\n";
  assert.equal(await adapter.peekText(large, options), adapter.view(large, options).text);
  assert.match(await adapter.peekText(large, options), /data-folder-banner="md-large"/);
  delete process.env.GALLERY_MARKDOWN_PAGE;
  process.env.GALLERY_MARKDOWN_LIMIT = "1";
  const slow = source + "- item\n".repeat(3000);
  assert.match(await adapter.peekText(slow, options), /data-folder-banner="md-costly"/);
  assert.equal(adapter.boundedState().ended, 1);
  delete process.env.GALLERY_MARKDOWN_LIMIT;
  assert.equal(await adapter.peekText(source, options), view(source, options).text);
} finally {
  if (limit === undefined) delete process.env.GALLERY_MARKDOWN_LIMIT;
  else process.env.GALLERY_MARKDOWN_LIMIT = limit;
  if (most === undefined) delete process.env.GALLERY_MARKDOWN_PAGE;
  else process.env.GALLERY_MARKDOWN_PAGE = most;
  adapter.boundedState({ reset: true });
  await fs.rm(directory, { recursive: true, force: true });
}
console.log("Markdown card reads passed");
