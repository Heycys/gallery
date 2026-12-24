import { galleryText, openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

// 0.5.2 双链's backlinks (docs/folders.md "The backlinks' index"; src/server/folder-backlinks.mjs): which documents of a folder link to
// a file of it, read by regular expressions alone (linkKeysOf: a Markdown file's links, pictures, definitions, with a vault's dialect
// its wikilinks and embeds, its front matter's too; a Gallery document's href and src and a page block's data-doc-target; code,
// comments, scripts and styles left out), kept by key (p: a path of the folder, a: one out of it, n: a name, i: a Native ID) and
// asked through GET /__gallery/folder/backlinks?doc=|path=. Made at the first ask once the first read is done, never before; kept up
// by docChanged and docsChanged (a source written, gone, come, moved: its keys again; a target renamed: nothing read); a name checked
// as a click finds it (several of that name: none); another open folder asked by its `a:` and `i:` keys; a file past the read limit and
// a cloud drive's placeholder not read (partial); 2,000,000 keys at most (here a few: partial); kept in cache/links/<folder id>.json and
// read again at the next start with no file read, one of another version made again.

const { linkKeysOf, linksOf, stemOf } = await import("../../src/server/folder-backlinks.mjs");
const { createDocumentLibrary } = await import("../../src/server/document-library.mjs");
const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
const { newNativeId } = await import("../../src/core/ids.mjs");
const DATA = process.env.GALLERY_DATA_DIR;

// ---------- the keys (pure) ----------
{
  const md = [
    "---", 'up: "[[Front]]"', "---", "# 标题", "",
    "[a](b.md) ![p](img/图.png \"说明\") [w](https://x.y) [m](mailto:a@b.c) [d](data:text/plain,x) [s](#小节) [o](../out/x.md) [r](/root.md)",
    "[q](sub/q.md?x=1#h) [e](a%20b.md) [esc](c\\_d.md) [angle](<有 空格.md>) [amp](x&amp;y.md)",
    "[def]: <def path.md>",
    "```", "[no](fence.md) [[nofence]]", "```",
    "~~~~", "[no](tilde.md)", "~~~~",
    "`[no](span.md)` ``[[nospan]]`` [[wiki|别名]] ![[embed#小节]] \\[[escaped]] [[sub/Note.md#x]] [[资料.pdf]] [[#只是小节]]",
    "<!-- [no](comment.md) --> <!-- gallery:mention --> <a href=\"h%20a.md\">x</a> <img src='pic.png'>",
    "| [[cell\\|别名]] |", "<script>var s = '<a href=\"script.md\">';</script>", "[f](file:///D:/elsewhere/z.md)",
  ].join("\n");
  const found = linksOf(md, "markdown", { wikilinks: true });
  const hrefs = found.hrefs.map((each) => each.value);
  for (const want of ["b.md", "img/图.png", "../out/x.md", "/root.md", "sub/q.md?x=1#h", "a%20b.md", "c_d.md", "有 空格.md", "x&y.md", "def path.md", "h%20a.md", "pic.png"]) assert.ok(hrefs.includes(want), `${want} among ${JSON.stringify(hrefs)}`);
  for (const none of ["fence.md", "tilde.md", "span.md", "comment.md", "script.md"]) assert.ok(!hrefs.includes(none), `${none}: code, a comment, a script`);
  assert.deepEqual(found.wiki.sort(), ["Front", "embed#小节", "sub/Note.md#x", "wiki|别名", "资料.pdf", "#只是小节", "cell\\|别名"].sort(), "wikilinks and embeds (front matter's too), none in code or after a backslash");
  assert.deepEqual(linksOf(md, "markdown").wiki, [], "no wikilinks where the dialect has none");

  const vault = linkKeysOf(md, "markdown", { from: "x/s.md", root: path.resolve("/v"), dialect: { wikilinks: true, obsidian: true }, platform: "win32" });
  for (const key of ["p:x/b.md", "p:x/img/图.png", "p:out/x.md", "p:root.md", "p:x/sub/q.md", "p:x/a b.md", "p:x/c_d.md", "p:x/有 空格.md", "p:x/x&y.md", "p:x/def path.md", "p:x/h a.md", "p:x/pic.png"]) assert.ok(vault.includes(key), `${key} among ${JSON.stringify(vault)}`);
  for (const key of ["n:front", "n:wiki", "n:embed", "n:note\tsub/Note.md", "n:资料.pdf", "n:cell", "n:b", "n:图.png\timg/图.png", "n:root\t/root.md"]) assert.ok(vault.includes(key), `${key} among ${JSON.stringify(vault)}`);
  assert.ok(vault.some((key) => key.startsWith("a:") && key.endsWith("/elsewhere/z.md")), "a file: address out of the folder: its absolute path");
  assert.ok(!vault.some((key) => /https|mailto|data:|小节|span|fence|comment|script/.test(key)), `no web address, anchor alone or code: ${JSON.stringify(vault)}`);
  const plain = linkKeysOf(md, "markdown", { from: "x/s.md", root: path.resolve("/v"), dialect: {}, platform: "win32" });
  assert.ok(!plain.some((key) => key.startsWith("n:")), "a plain folder: no names (no wikilinks, no Markdown link by name)");
  assert.ok(plain.includes("p:x/b.md"));
  // A link out of the folder: its absolute path (another folder's runtime asks by it).
  const out = linkKeysOf("[o](../../其他/t.md)", "markdown", { from: "x/s.md", root: path.resolve("/工作/甲"), platform: "linux" });
  assert.deepEqual(out, [`a:${path.resolve("/工作/其他/t.md").replaceAll("\\", "/")}`]);
  // Names compared as the file system does: any case on Windows and macOS, NFC.
  assert.deepEqual(linkKeysOf("[a](Sub/A.md)", "markdown", { from: "s.md", platform: "darwin" }), ["p:sub/a.md"]);
  assert.deepEqual(linkKeysOf("[a](Sub/A.md)", "markdown", { from: "s.md", platform: "linux" }), ["p:Sub/A.md"]);
  assert.deepEqual(linkKeysOf("[a](cafe\u0301.md)", "markdown", { from: "s.md", platform: "linux" }), ["p:caf\u00e9.md"]);

  const html = [
    '<head><link rel="stylesheet" href="style.css"><script src="kit.js"></script><style>a{background:url(x.png)}</style></head>',
    '<main><p><a class="doc-link-mention" href="计划.html#b-1" data-doc-target="ABC-1"><span class="doc-link-mention-icon"></span>计划</a></p>',
    '<a href="#b-2">本页</a><a href="https://x.y">网</a><iframe src="e.html"></iframe><object data="o.pdf"></object><img src="p.png" alt="">',
    '<video src="v.mp4"></video><!-- <a href="comment.html">x</a> --><pre><code>&lt;a href="code.html"&gt;</code></pre><a href=\'n&amp;m.md\'>x</a></main>',
  ].join("");
  const keys = linkKeysOf(html, "gallery-html", { from: "s.html", root: path.resolve("/v"), platform: "linux" });
  assert.deepEqual(keys.sort(), ["i:abc-1", "p:e.html", "p:n&m.md", "p:o.pdf", "p:p.png", "p:v.mp4", "p:计划.html"].sort(), `a Gallery document's: ${JSON.stringify(keys)}`);
  // In a vault its links (an a's href) are found by name too, as a vault's Markdown link is (Obsidian's rule, the runtime's resolve).
  const inVault = linkKeysOf(html, "gallery-html", { from: "s.html", root: path.resolve("/v"), platform: "linux", dialect: { wikilinks: true, obsidian: true } });
  assert.deepEqual(inVault.filter((key) => key.startsWith("n:")).sort(), ["n:n&m", "n:计划.html"]);
  assert.equal(linkKeysOf("[[a]]".repeat(600).replace(/a/g, () => String(Math.random())), "markdown", { dialect: { wikilinks: true } }).length, 500, "500 keys a source at most");
  assert.equal(stemOf("Sub/Note.MD"), "note");
  assert.equal(stemOf("资料.PDF"), "资料.pdf");
}

const PAGE = { "Sec-Fetch-Site": "same-origin" };
const backlinksOf = (at) => at.runtime.linkModules().backlinks;
const ask = async (at, query) => {
  const answer = await fetch(`${at.origin}/__gallery/folder/backlinks?${query}`, { headers: PAGE });
  return { status: answer.status, body: await answer.json().catch(() => null) };
};
// The answer once the index has nothing left to read.
async function settled(at, query) {
  let answer = await ask(at, query);
  for (let tries = 0; tries < 100 && answer.body?.pending; tries++) {
    await backlinksOf(at).idle();
    answer = await ask(at, query);
  }
  assert.equal(answer.body?.pending, false, `${query}: settled ${JSON.stringify(answer)}`);
  return answer;
}
const names = (answer) => answer.body.items.map((item) => (item.dir ? `${item.dir}/${item.name}` : item.name)).sort();
const ago = async (at, relative, seconds) => {
  const when = new Date(Date.now() - seconds * 1000);
  await fs.utimes(path.join(at.root, ...relative.split("/")), when, when);
};

// ---------- a plain folder: Markdown links, pictures, a Gallery document's page blocks ----------
{
  const Q = newNativeId();
  const at = await openFolder({
    files: {
      "a.md": "# A\n\n[去 b](b.md) ![图](pics/p.png) [[b]]\n",
      "sub/c.md": "# C\n\n[b](../b.md)\n\n```\n[不算](d.md)\n```\n",
      "b.md": "# B\n\n[自己](b.md) [#小节](#小节)\n",
      "d.md": "# D\n",
      "p.html": await galleryText("页面", { body: `<p><a class="doc-link-mention" href="b.md" data-doc-target="x"><span class="doc-link-mention-icon"></span>B</a> <a class="doc-link-mention" href="旧的/q.html" data-doc-target="${Q}"><span class="doc-link-mention-icon"></span>Q</a></p>` }),
      "q.html": await galleryText("Q", { nativeId: Q }),
      "assets/附件.md": "# 附件\n\n[b](../b.md)\n",
      "pics/p.png": "not really a picture",
      "图.csv": "a,b\n1,2\n",
    },
  });
  try {
    const [aId, bId, cId, dId, pId, qId] = ["a.md", "b.md", "sub/c.md", "d.md", "p.html", "q.html"].map((relative) => at.idOf(relative));
    await at.page(pId);
    await at.page(qId);
    const module = backlinksOf(at);
    // Never made before an ask: a document written meanwhile is remembered, no file read.
    await at.write("d.md", "# D\n\n[b](b.md)\n");
    assert.equal(module.reads, 0, "nothing read before the first ask");
    assert.equal(module.progress().built, false);
    await ago(at, "a.md", 300);
    await ago(at, "sub/c.md", 200);
    await ago(at, "d.md", 100);

    const first = await ask(at, `doc=${bId}`);
    assert.equal(first.status, 200);
    const b = await settled(at, `doc=${bId}`);
    assert.deepEqual(names(b), ["a.md", "d.md", "p.html", "sub/c.md"].sort(), `b's: ${JSON.stringify(b.body)}`);
    assert.equal(b.body.count, 4, "its own link not counted, nor code, nor an assets/ folder's document");
    assert.deepEqual(b.body.items.map((item) => item.slug), [pId, dId, cId, aId], "the newest first");
    assert.deepEqual(Object.keys(b.body.items[0]).sort(), ["dir", "folder", "format", "mtime", "name", "slug"]);
    assert.equal(b.body.items[0].folder, at.id);
    assert.equal(b.body.items.find((item) => item.slug === cId).dir, "sub");
    assert.deepEqual([b.body.more, b.body.partial], [0, false]);
    // A file of no record by its path; a Gallery document by its Native ID (its page block's href says another place); none.
    assert.deepEqual(names(await settled(at, "path=pics/p.png")), ["a.md"]);
    assert.deepEqual(names(await settled(at, `doc=${qId}`)), ["p.html"], "a page block by its data-doc-target");
    assert.deepEqual((await settled(at, `doc=${dId}`)).body.count, 0);
    assert.deepEqual((await ask(at, "path=pics/none.png")).body, { ok: false, reason: "missing" });
    assert.equal((await ask(at, "path=pics")).status, 404, "a folder is no file");
    const readsAfterBuild = module.reads;

    // Changed: a link taken away, a source gone, a new one.
    await at.write("a.md", "# A\n\n没有链接了 ![图](pics/p.png)\n");
    await fs.rm(path.join(at.root, "sub", "c.md"));
    await at.runtime.noticed(["sub/c.md"]);
    await at.write("e.md", "# E\n\n见 [b](./b.md#小节)\n");
    assert.deepEqual(names(await settled(at, `doc=${bId}`)), ["d.md", "e.md", "p.html"].sort());
    assert.equal(module.reads, readsAfterBuild + 2, "the two written read again, nothing else");

    // A source moved: its relative links read from its new place (b.md from deep/ is deep/b.md).
    await fs.mkdir(path.join(at.root, "deep"), { recursive: true });
    await fs.rename(path.join(at.root, "e.md"), path.join(at.root, "deep", "e.md"));
    await at.runtime.noticed(["e.md", "deep/e.md"]);
    assert.deepEqual(names(await settled(at, `doc=${bId}`)), ["d.md", "p.html"].sort(), "a moved source's link leads elsewhere now");
    await at.write("deep/b.md", "# 深处的 B\n");
    assert.deepEqual(names(await settled(at, `doc=${at.idOf("deep/b.md")}`)), ["deep/e.md"]);

    // A target renamed: no source read again (an ask takes the target as it is now); a Gallery document by its Native ID still.
    const before = module.reads;
    await fs.rename(path.join(at.root, "q.html"), path.join(at.root, "新的 Q.html"));
    await at.runtime.noticed(["q.html", "新的 Q.html"]);
    assert.equal(at.idOf("新的 Q.html"), qId, "followed by its id");
    assert.deepEqual(names(await settled(at, `doc=${qId}`)), ["p.html"], "the page block found it by its Native ID");
    assert.ok(module.reads <= before + 1, `a target renamed reads no source (${module.reads - before}: itself at most)`);

    // The formats shown: Markdown hidden, its sources no longer count; shown again, read where they changed.
    assert.equal((await at.post("/__gallery/folder/settings", { hidden: ["markdown"] })).status, 200);
    assert.deepEqual(names(await settled(at, `doc=${bId}`)), ["p.html"], "a hidden format's sources none");
    assert.equal((await at.post("/__gallery/folder/settings", { hidden: [] })).status, 200);
    assert.deepEqual(names(await settled(at, `doc=${bId}`)), ["d.md", "p.html"].sort());

    // A source in the trash: none.
    assert.equal((await at.post("/__gallery/folder/trash", { slug: dId })).status, 200);
    assert.deepEqual(names(await settled(at, `doc=${bId}`)), ["p.html"], "a source in the trash none");

    // A document of another folder, of no record: 404.
    assert.deepEqual((await ask(at, `doc=${"a".repeat(26)}`)).body?.reason, "missing");
  } finally {
    await at.close();
  }
}

// ---------- a vault: wikilinks and embeds by name, checked as a click finds them ----------
{
  const at = await openFolder({
    files: {
      ".obsidian/app.json": "{}",
      "Target.md": "# Target\n\n## 小节\n",
      "n1.md": "[[Target]]\n",
      "n2.md": "前面 [[target|别名]] 后面\n",
      "n3.md": "![[Target#小节]]\n",
      "n4.md": "[[sub/Target]]\n",
      "n5.md": "[t](Target.md)\n",
      "n6.md": "[[Same]]\n",
      "n7.md": "![[图.png]] [[资料.pdf]]\n",
      "n8.md": "---\nup: \"[[Target]]\"\n---\n# n8\n",
      "n9.md": "```\n[[Target]]\n```\n`[[Target]]`\n",
      "deep/n10.md": "[t](Target.md)\n",
      "dup/x/Same.md": "# x\n",
      "dup/y/Same.md": "# y\n",
      "att/图.png": "png",
      "资料.pdf": "pdf",
    },
  });
  try {
    const target = at.idOf("Target.md");
    assert.deepEqual(names(await settled(at, `doc=${target}`)), ["deep/n10.md", "n1.md", "n2.md", "n3.md", "n5.md", "n8.md"].sort(), "a wikilink, an alias, an embed, a Markdown link by its path and by its name (Obsidian's), front matter's; none of a path not there, none in code");
    assert.equal((await settled(at, `doc=${at.idOf("dup/x/Same.md")}`)).body.count, 0, "a name several documents have: none");
    assert.deepEqual(names(await settled(at, "path=att/图.png")), ["n7.md"], "an embed of a picture by its name");
    assert.deepEqual(names(await settled(at, "path=资料.pdf")), ["n7.md"]);
    // A document named so made: [[sub/Target]] leads there now, no source read for it.
    await at.write("sub/Target.md", "# 另一个\n");
    assert.deepEqual(names(await settled(at, `doc=${at.idOf("sub/Target.md")}`)), ["n4.md"]);
    // One of the two of a name gone: the other's name is its alone now.
    await fs.rm(path.join(at.root, "dup", "y", "Same.md"));
    await at.runtime.noticed(["dup/y/Same.md"]);
    assert.deepEqual(names(await settled(at, `doc=${at.idOf("dup/x/Same.md")}`)), ["n6.md"]);
  } finally {
    await at.close();
  }
}

// ---------- a plain folder's [[x]]: no link ----------
{
  const at = await openFolder({ files: { "x.md": "# X\n", "y.md": "[[x]] ![[x]]\n" } });
  try {
    assert.equal((await settled(at, `doc=${at.idOf("x.md")}`)).body.count, 0, "no wikilinks in a folder of no vault");
  } finally {
    await at.close();
  }
}

// ---------- a file too large, a cloud drive's placeholder, the keys' limit: partial ----------
{
  const at = await openFolder({ files: { "t.md": "# T\n", "big.md": `${"[t](t.md)\n"}${"字".repeat(200)}\n`, "cloud.md": "[t](t.md)\n", "fine.md": "[t](t.md)\n" } });
  try {
    const module = backlinksOf(at);
    const t = at.idOf("t.md");
    module.tune({ readLimit: 300 });
    let answer = await settled(at, `doc=${t}`);
    assert.deepEqual(names(answer), ["cloud.md", "fine.md"], "one past the read limit not read");
    assert.equal(answer.body.partial, true);
    assert.equal(module.progress().unread, 1);
    // The placeholder: what it held before kept, not read again; partial.
    module.tune({ readLimit: 2_000_000, placeholder: (stat, doc) => doc.path === "cloud.md" });
    const reads = module.reads;
    await at.write("cloud.md", "[t](t.md) 改过了\n");
    answer = await settled(at, `doc=${t}`);
    assert.deepEqual(names(answer), ["cloud.md", "fine.md"], "a placeholder's links as read before");
    assert.equal(module.reads, reads, "a placeholder not read");
    assert.equal(answer.body.partial, true);
    // The big one read once the limit allows it, at the next whole pass.
    module.tune({ placeholder: () => false });
    module.touchAll();
    answer = await settled(at, `doc=${t}`);
    assert.deepEqual(names(answer), ["big.md", "cloud.md", "fine.md"]);
    assert.equal(answer.body.partial, false);
  } finally {
    await at.close();
  }
}
{
  const at = await openFolder({ files: { "t.md": "# T\n", "a.md": "[t](t.md) [x](x.md) [y](y.md)\n", "b.md": "[t](t.md) [x](x.md) [y](y.md)\n", "c.md": "[t](t.md)\n" } });
  try {
    backlinksOf(at).tune({ keysMost: 4 });
    const answer = await settled(at, `doc=${at.idOf("t.md")}`);
    assert.equal(answer.body.partial, true, "past the keys' limit: partial");
    assert.ok(answer.body.count >= 1 && answer.body.count < 3, `some sources not taken: ${answer.body.count}`);
    assert.ok(backlinksOf(at).progress().entries <= 4);
  } finally {
    await at.close();
  }
}

// ---------- kept in the cache: the next start reads no file; another version made again ----------
{
  const root = path.join(DATA, "folders-of-tests", "kept");
  const files = { "t.md": "# T\n", "a.md": "[t](t.md)\n", "b.md": "[t](t.md)\n", "c.md": "无\n" };
  let at = await openFolder({ root, files });
  const id = at.id;
  const t = at.idOf("t.md");
  const c = at.idOf("c.md");
  const cache = path.join(DATA, "cache", "links", `${id.slice(3)}.json`);
  try {
    assert.equal((await settled(at, `doc=${t}`)).body.count, 2);
  } finally {
    await at.close();
  }
  const kept = JSON.parse(await fs.readFile(cache, "utf8"));
  assert.equal(kept.version, 2);
  assert.equal(Object.keys(kept.docs).length, 4, "every source kept, one of no link by its time alone");
  assert.equal(kept.docs[c].length, 1, "a source of no link: its time alone");
  at = await openFolder({ root, id });
  try {
    assert.equal((await settled(at, `doc=${t}`)).body.count, 2, "read back");
    assert.equal(backlinksOf(at).reads, 0, "no file read again");
  } finally {
    await at.close();
  }
  await fs.writeFile(cache, JSON.stringify({ ...kept, version: 0 }));
  at = await openFolder({ root, id });
  try {
    assert.equal((await settled(at, `doc=${t}`)).body.count, 2);
    assert.equal(backlinksOf(at).reads, 4, "another version: made again");
  } finally {
    await at.close();
  }
}

// ---------- across folders: another folder open now, by the absolute path and the Native ID ----------
{
  const runtimes = new Map();
  const library = createDocumentLibrary({ folderIds: () => [...runtimes.keys()], runtimeOf: async (project) => runtimes.get(project) ?? null, openOf: (project) => runtimes.get(project) ?? null, files: sharedFileRegistry(), logger: { warn() {} } });
  const PLAN = newNativeId();
  const base = path.join(DATA, "folders-of-tests", "across");
  const work = await openFolder({ root: path.join(base, "工作"), library, files: { "t.md": "# T\n", "计划.html": await galleryText("计划", { nativeId: PLAN }), "own.md": "[t](t.md)\n" } });
  runtimes.set(work.id, work.runtime);
  const home = await openFolder({
    root: path.join(base, "家"),
    library,
    files: {
      "out.md": "[t](../工作/t.md)\n",
      "页.html": await galleryText("页", { body: `<p><a class="doc-link-mention" href="../工作/旧名.html" data-doc-target="${PLAN}"><span class="doc-link-mention-icon"></span>计划</a></p>` }),
    },
  });
  runtimes.set(home.id, home.runtime);
  try {
    await work.page(work.idOf("计划.html"));
    await home.page(home.idOf("页.html"));
    await backlinksOf(home).build();
    const t = await settled(work, `doc=${work.idOf("t.md")}`);
    assert.deepEqual(t.body.items.map((item) => [item.folder, item.name]).sort(), [[home.id, "out.md"], [work.id, "own.md"]].sort(), `across: ${JSON.stringify(t.body)}`);
    const plan = await settled(work, `doc=${work.idOf("计划.html")}`);
    assert.deepEqual(plan.body.items.map((item) => [item.folder, item.name]), [[home.id, "页.html"]], "another folder's page block by its Native ID");
  } finally {
    await home.close();
    await work.close();
  }
}

console.log("folder-backlinks: the keys of each kind of link, made at the first ask, kept up as sources change, names checked as a click finds them, partial, the cache, across folders: ok");
