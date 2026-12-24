import { galleryText, openFolder, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

// The routes of a folder's runtime for the pages the workbench keeps out of sight and those it loads before their opening
// (docs/folders.md "Kept pages", "Made ahead"; src/server/folder-runtime.mjs restRoute, restedRoute, aheadRoute, openedRoute):
//   - a page put away (folder/rest) is fresh (folder/rested) while nothing it shows changed, whatever else was written; its file
//     written, its file renamed, a picture its text names written (however the text spells the name), the document a page block of it
//     leads to renamed: not fresh;
//   - refused where the page is not what the file is now, and for a format whose pages do not rest;
//   - its stream naming its rest (events?slug=&rest=) says nothing where nothing changed, "again" where the rest is not known;
//   - a page made ahead (folder/ahead) is the one the opening is served, and is no opening: the file's bytes, its record and what
//     Gallery keeps of it as they were; the same of a page asked for with ?ahead, until folder/opened.

const other = await galleryText("另一页", { nativeId: "3f3f3f3f-0000-4000-8000-0000000000a1" });
const at = await openFolder({
  watch: true,
  files: {
    "笔记.md": "# 笔记\n\n第一段。\n\n![图](图.png)\n",
    "别的.md": "# 别的\n\n一段。\n",
    "图.png": "not a picture yet",
    "另一页.html": other,
    "主页.html": await galleryText("主页", { nativeId: "3f3f3f3f-0000-4000-8000-0000000000a2", body: '<p>见 <a class="doc-link-mention" href="另一页.html">另一页</a>。</p>' }),
    "没开过的页.html": await galleryText("没开过的页", { nativeId: "3f3f3f3f-0000-4000-8000-0000000000a3" }),
    // Names as documents write them: Gallery's own spelling (the space alone escaped: folder-attachments.mjs linkFrom), brackets
    // escaped, another case than the disk's, a character reference, Markdown's backslashes, a name with a % of its own.
    "图多.md": "# 图多\n\n![图](我的%20图.png)\n\n![图](图%281%29.png)\n\n![图](shot.png)\n\n![图](甲&amp;乙.png)\n\n![图](乙\\(2\\).png)\n\n![图](满100%25.png)\n",
    "图多页.html": await galleryText("图多页", { nativeId: "3f3f3f3f-0000-4000-8000-0000000000a4", body: '<figure><img src="我的%20图.png" alt=""></figure>\n<figure><img src="图%281%29.png" alt=""></figure>\n<figure><img src="shot.png" alt=""></figure>\n<figure><img src="甲&amp;乙.png" alt=""></figure>\n<figure><img src="乙(2).png" alt=""></figure>\n<figure><img src="满100%25.png" alt=""></figure>' }),
    ...Object.fromEntries(["我的 图.png", "图(1).png", "Shot.png", "甲&乙.png", "乙(2).png", "满100%.png", "没提到.png"].map((name) => [name, "a picture"])),
    "表.csv": "id,city\n1,上海\n",
    "大.md": `# 大\n\n${"一段话。".repeat(60_000)}\n`,
  },
});
const folder = (route, body) => at.post(`/__gallery/folder/${route}`, body).then((answer) => answer.body ?? answer);
const pageOf = async (id, query = "") => {
  const response = await fetch(`${at.origin}/generated/${id}.html${query}`);
  const html = await response.text();
  assert.ok(html.includes('id="doc-edit-map"'), `${id}${query}: the page has its editor`);
  return { kept: response.headers.get("x-gallery-page"), html };
};
const versionIn = (html) => /kind === "report" && next === "([^"]+)"/.exec(html)[1];
const chipsIn = (html) => JSON.parse(/window\.__galleryChips = ("(?:[^"\\]|\\.)*")/.exec(html)[1]);
const rest = async (id, more = {}) => {
  const { html } = await pageOf(id);
  return folder("rest", { slug: id, version: versionIn(html), chips: chipsIn(html), reads: [], notes: null, ...more });
};
const rested = (id, key) => folder("rested", { slug: id, key });
const [notes, others, home, table, large] = ["笔记.md", "别的.md", "主页.html", "表.csv", "大.md"].map((name) => at.idOf(name));

// What a page's stream is told in `ms`.
const streamOf = (query, ms = 400) => new Promise((resolve, reject) => {
  const request = http.get(`${at.origin}/__gallery/events?${query}`, (response) => {
    let said = "";
    response.on("data", (chunk) => (said += chunk));
    setTimeout(() => { request.destroy(); resolve(said); }, ms);
  });
  request.on("error", (error) => (error.code === "ECONNRESET" ? null : reject(error)));
});

try {
  // ---------- put away, nothing changed ----------
  for (const id of [notes, home]) {
    const answer = await rest(id);
    assert.equal(answer.ok, true, JSON.stringify(answer));
    assert.deepEqual(await rested(id, answer.key), { ok: true, fresh: true });
    await at.write("别的.md", `# 别的\n\n一段。${id}\n`);
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal((await rested(id, answer.key)).fresh, true, "another document written: the page goes on");
    assert.ok(!(await streamOf(`slug=${id}&rest=${answer.key}`)).includes("data: again"), "its stream taken up again: nothing came between");
    assert.equal((await rested(id, answer.key)).fresh, false, "…and its rest is over");
    assert.ok((await streamOf(`slug=${id}&rest=${answer.key}`)).includes("data: again"), "a rest not known any more: the page is shown anew");
  }

  // ---------- its file written ----------
  {
    const { key } = await rest(notes);
    await at.write("笔记.md", "# 笔记\n\n第一段，别人改过。\n\n![图](图.png)\n");
    assert.equal((await rested(notes, key)).fresh, false, "asked the moment after the write, no news of it needed");
    const refused = await folder("rest", { slug: notes, version: "0".repeat(16), chips: "", reads: [], notes: null });
    assert.equal(refused.ok, false, "a page of another version than the file's does not rest");
    assert.equal(at.runtime.resting().size, 0, "…and nothing listens for it");
  }

  // ---------- a picture its text names ----------
  {
    const { key } = await rest(notes);
    await fs.writeFile(path.join(at.root, "图.png"), "another picture, another size");
    await until(async () => (await rested(notes, key)).fresh === false, 8000);
  }

  // ---------- a picture its text names in another spelling ----------
  await new Promise((resolve) => setTimeout(resolve, 900)); // (图.png, written above, is told as written once it is quiet: "我的%20图.png" may be saying it)
  for (const page of ["图多.md", "图多页.html"]) {
    const id = at.idOf(page);
    const wrong = [];
    for (const name of ["我的 图.png", "图(1).png", "Shot.png", "甲&乙.png", "乙(2).png", "满100%.png"]) {
      const { key } = await rest(id);
      await fs.writeFile(path.join(at.root, "没提到.png"), `not named, ${name}`);
      await new Promise((resolve) => setTimeout(resolve, 900)); // told as news of the folder at once, and as a file written once it is quiet
      assert.deepEqual(await rested(id, key), { ok: true, fresh: true }, `${page}: a file it does not name written`);
      await fs.writeFile(path.join(at.root, name), `another picture for ${page}`);
      if (!(await until(async () => (await rested(id, key)).fresh === false, 3000).then(() => true, () => false))) wrong.push(name);
      await folder("rested", { slug: id, key, drop: true });
      await new Promise((resolve) => setTimeout(resolve, 900)); // …and this one's
    }
    assert.deepEqual(wrong, [], `${page}: pictures written that it went on without`);
  }

  // ---------- its file moved ----------
  {
    const { key } = await rest(notes);
    await fs.rename(path.join(at.root, "笔记.md"), path.join(at.root, "新名字.md"));
    assert.equal((await rested(notes, key)).fresh, false, "its file not where it was");
    await until(() => at.runtime.store().list().some((doc) => doc.path === "新名字.md"), 8000);
  }

  // ---------- the document a page block leads to renamed ----------
  {
    assert.notEqual(chipsIn((await pageOf(home)).html), "", "the page says what its page blocks show");
    const { key } = await rest(home);
    await at.write("另一页.html", other.replaceAll("另一页", "换了名字的页"));
    await until(async () => (await rested(home, key)).fresh === false, 8000);
  }

  // ---------- who does not rest ----------
  assert.equal((await folder("rest", { slug: table, version: "x" })).ok, false, "a table's page");
  assert.equal((await folder("rest", { slug: "nothing", version: "x" })).ok, false);
  {
    const { key } = await rest(others);
    await folder("rested", { slug: others, key, drop: true });
    assert.equal(at.runtime.resting().size, 0, "let go as the page is taken away");
  }

  // ---------- made ahead: no opening ----------
  {
    const file = path.join(at.root, "从没打开过.md");
    await at.write("从没打开过.md", "# 从没打开过\n\n一段。\n");
    await until(() => at.idOf("从没打开过.md"), 8000);
    const unopened = at.idOf("从没打开过.md");
    await new Promise((resolve) => setTimeout(resolve, 600));
    // The file, its record, and every file Gallery keeps of the document (its history, its edits' record), but the names of its blocks
    // (ids/, and origin.json, which says where a document with something kept is): any reading of a Markdown document keeps those,
    // a command's or a search's too, and the page made names its blocks by them.
    const kept = path.join(process.env.GALLERY_DATA_DIR, "documents", unopened);
    const now = async () => ({
      bytes: await fs.readFile(file, "utf8"), mtime: (await fs.stat(file)).mtimeMs, record: at.runtime.store().recordOf(unopened),
      kept: (await fs.readdir(kept).catch(() => [])).filter((name) => name !== "ids" && name !== "origin.json").sort(),
    });
    const before = structuredClone(await now());
    assert.deepEqual(await folder("ahead", { slug: unopened }), { ok: true, made: true });
    await pageOf(unopened, "?ahead");
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(await now(), before, "made ahead, then its row pressed: nothing of it is opened");
    assert.equal((await pageOf(unopened)).kept, "kept", "the opening is served the page made");
    // An .html never opened: what it is stands in its record from its opening on, so nothing of it is made before.
    const page = at.idOf("没开过的页.html");
    const record = structuredClone(at.runtime.store().recordOf(page));
    if (record.format !== "gallery-html") {
      assert.equal((await folder("ahead", { slug: page })).ok, false);
      const answer = await (await fetch(`${at.origin}/generated/${page}.html?ahead`)).text();
      assert.ok(!answer.includes("doc-edit-map") && answer.includes("doc-page-opened"), "its row pressed: nothing yet, its page once it is opened");
      assert.deepEqual(at.runtime.store().recordOf(page), record, "its record as it was");
    }
    assert.equal((await folder("ahead", { slug: large })).reason, "large", "a file past the limit is not made ahead");
    assert.equal((await folder("ahead", { slug: table })).reason, "format");
    const both = await Promise.all([folder("ahead", { slug: home }), folder("ahead", { slug: others })]);
    assert.ok(both.some((answer) => answer.reason === "busy") || both.every((answer) => answer.made), "one at a time", JSON.stringify(both));
    assert.equal((await folder("ahead", { slug: home })).made, true, "a Gallery document's page too");
    assert.equal((await pageOf(home)).kept, "kept");
    assert.equal((await folder("opened", { slug: unopened })).ok, true);
    await until(async () => (await now()).kept.length > 0, 8000); // opened: the version its commits name is on disk, as any opening's
  }
  console.log("kept pages' routes: a page put away and asked for again, a page made ahead");
} finally {
  await at.close();
}
