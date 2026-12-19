import { openFolder, galleryText } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { subpageLink, wikiAtom } from "../../src/server/subpage-link.mjs";
import { linkTarget } from "../../src/server/folder-links.mjs";

// Subpages' S4 (docs/folders.md "Subpages", "Made in a page"): a subpage made from inside a page. POST folder/new { under, title }
// names the file by the title (" 2" when taken, a folder of the stem beside it taken too, no draft) and answers `ref`, what that
// page writes to it: a Gallery document's page block its path from the page's folder and the subpage's Native ID; a Markdown
// page's "/" 子页面 a link as its folder writes one (a Markdown link's address, spaces %20; a vault's wikilink by app.json).

const exists = (target) => fs.access(target).then(() => true, () => false);
// Where the page's link `ref` (a Markdown link's href, a wikilink's inside) leads, as the page asks the folder (GET folder/resolve).
const leadsTo = async (at, from, ref) => {
  const asked = ref.wiki === undefined ? `href=${encodeURIComponent(ref.href)}` : `wiki=${encodeURIComponent(ref.wiki)}`;
  const led = await at.get(`/__gallery/folder/resolve?from=${encodeURIComponent(from)}&${asked}`);
  return [led.status, led.body?.doc?.path ?? led.body];
};
const opened = [];

try {
  // ---------- the link's rule, pure ----------
  {
    const at = { pagePath: "笔记.md", subPath: "笔记/会议 记录.md" };
    assert.deepEqual(subpageLink(at), { href: "笔记/会议%20记录.md" }, "a Markdown link: the path from the page's folder, a space %20");
    assert.deepEqual(subpageLink({ pagePath: "a/笔记.md", subPath: "a/笔记/100% 完成.md" }), { href: "笔记/100%25%20完成.md" }, "a % written %25, a page in a folder");
    assert.deepEqual(subpageLink({ ...at, vault: true, format: "absolute", inner: "库/子" }), { href: "库/子/笔记/会议%20记录.md" }, "a vault of Markdown links, absolute: from the vault's root");
    assert.deepEqual(subpageLink({ ...at, vault: true, format: "shortest" }), { href: "笔记/会议%20记录.md" }, "a vault of Markdown links, shortest: the relative path");
    assert.deepEqual(subpageLink({ ...at, vault: true, wikilinks: true, resolves: (inside) => inside === "会议 记录" }), { wiki: "会议 记录" }, "a vault's wikilink: the name alone where it finds that one");
    assert.deepEqual(subpageLink({ ...at, vault: true, wikilinks: true, resolves: () => false }), { wiki: "笔记/会议 记录" }, "another of that name: its path from the vault's root");
    assert.deepEqual(subpageLink({ ...at, vault: true, wikilinks: true, inner: "库", resolves: () => false }), { wiki: "库/笔记/会议 记录" }, "a folder of a vault added alone: its path in the vault before it");
    assert.deepEqual(subpageLink({ pagePath: "a/笔记.md", subPath: "a/笔记/x.md", vault: true, wikilinks: true, format: "relative" }), { wiki: "笔记/x" }, "relative: from the page's folder");
    assert.deepEqual(subpageLink({ pagePath: "a/笔记.md", subPath: "a/笔记/x.md", vault: true, wikilinks: true, format: "absolute" }), { wiki: "a/笔记/x" }, "absolute: from the vault's root");
    assert.deepEqual(subpageLink({ pagePath: "C#.md", subPath: "C#/入门.md", vault: true, wikilinks: true, resolves: () => false }), { href: "C%23/入门.md" }, "a path a wikilink would read otherwise (a # its heading): a Markdown link, its # written %23");
    assert.deepEqual(subpageLink({ pagePath: "C#.md", subPath: "C#/入门.md", vault: true, wikilinks: true, resolves: () => true }), { wiki: "入门" }, "the name alone holds none of it: a wikilink");
    assert.deepEqual(subpageLink({ pagePath: "Issue #12.md", subPath: "Issue #12/复现.md" }), { href: "Issue%20%2312/复现.md" }, "a # in a page's name: %23 (else the rest reads as a heading)");
    assert.deepEqual(subpageLink({ pagePath: "x/a?b.md", subPath: "x/a?b/c.md", vault: true, format: "absolute" }), { href: "x/a%3Fb/c.md" }, "a ? %3F (else the rest reads as a query), the absolute path too");

    // Each address leads back to the note it was made for, as the folder reads a link (folder-links.mjs linkTarget: the path, no
    // heading, no query): a plain folder's and a vault's of Markdown links (absolute ones from the vault's root).
    const cases = [
      [{ pagePath: "笔记.md", subPath: "笔记/会议 记录.md" }],
      [{ pagePath: "a/笔记.md", subPath: "a/笔记/100% 完成.md" }],
      [{ pagePath: "C#.md", subPath: "C#/入门.md", vault: true, wikilinks: true }],
      [{ pagePath: "Issue #12.md", subPath: "Issue #12/复现.md" }],
      [{ pagePath: "a/F# 50%?.md", subPath: "a/F# 50%?/#1 ?x %41.md" }],
      [{ pagePath: "a/F#.md", subPath: "a/F#/x.md", vault: true, format: "absolute", inner: "库/C#" }, { root: true, inner: "库/C#" }],
      [{ pagePath: "a/F#.md", subPath: "a/F#/x.md", vault: true, wikilinks: true, format: "absolute" }, { root: true }],
    ];
    for (const [asked, read = {}] of cases) {
      const { href } = subpageLink(asked);
      assert.ok(href, `${asked.subPath}: a Markdown link`);
      assert.deepEqual(linkTarget(asked.pagePath, href, read), { kind: "path", path: asked.subPath, anchor: "" }, `${href} leads to ${asked.subPath}`);
    }
  }

  // ---------- a Gallery document's page block (S4a) ----------
  {
    const at = await openFolder({ files: { "方案/资料/旧.md": "# 旧\n" } });
    opened.push(at);
    await fs.writeFile(path.join(at.root, "方案.html"), await galleryText("方案"));
    await fs.writeFile(path.join(at.root, "单.html"), await galleryText("单"));
    await at.runtime.refresh();
    const plan = at.idOf("方案.html");
    assert.ok(plan, "the page listed");

    const made = await at.post("/__gallery/folder/new", { under: plan, format: "gallery-html", title: "  调研   一 " });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.equal(made.body.doc.path, "方案/调研 一.html", "named by its title (its spaces one)");
    assert.equal(made.body.madeDir, undefined, "the folder there already");
    const text = await at.file("方案/调研 一.html");
    assert.match(text, /调研 一/, "its title written in it");
    const native = /<meta name="gallery:id" content="([^"]+)"/.exec(text)?.[1];
    assert.ok(native, "a Native ID in its head");
    assert.deepEqual(made.body.ref, { href: "方案/调研 一.html", target: native }, "the page block's reference: its path from the page's folder and its Native ID");
    assert.equal(at.runtime.store().placeholder(made.body.doc.id), false, "no draft: its first title renames nothing");

    const again = await at.post("/__gallery/folder/new", { under: plan, format: "gallery-html", title: "调研 一" });
    assert.equal(again.body.doc.path, "方案/调研 一 2.html", "the name taken: \" 2\"");
    const folder = await at.post("/__gallery/folder/new", { under: plan, format: "gallery-html", title: "资料" });
    assert.equal(folder.body.doc.path, "方案/资料 2.html", "a folder of the stem there: taken too (同名文件夹也算被占)");
    const odd = await at.post("/__gallery/folder/new", { under: plan, format: "gallery-html", title: "a/b: c?" });
    assert.equal(odd.body.doc.path, "方案/a b c.html", "what a file name cannot hold taken out");
    assert.equal(odd.body.ref.href, "方案/a b c.html");

    const level = (await at.get("/__gallery/folder/tree?dir=%E6%96%B9%E6%A1%88")).body;
    assert.deepEqual(level.documents.map((doc) => doc.name), ["调研 一.html", "调研 一 2.html", "资料 2.html", "a b c.html"], "each at the folder's end (新的子页面写在最后)");

    // The folder made first where it is not there.
    const lone = at.idOf("单.html");
    const first = await at.post("/__gallery/folder/new", { under: lone, format: "gallery-html", title: "第一篇" });
    assert.deepEqual([first.body.doc.path, first.body.madeDir, first.body.ref.href], ["单/第一篇.html", "单", "单/第一篇.html"], "the folder made, the page in it");
    assert.equal((await at.get("/__gallery/folder/tree?dir=")).body.documents.find((doc) => doc.id === lone).kids?.dir, "单", "the tree pairs them");

    // No title: 新建's draft as before (the sidebar's ＋), no ref.
    const draft = await at.post("/__gallery/folder/new", { under: lone, format: "gallery-html" });
    assert.equal(draft.body.doc.name, "未命名.html");
    assert.equal(draft.body.ref, undefined, "no ref without a title");
    assert.equal(at.runtime.store().placeholder(draft.body.doc.id), true, "a draft");

    // The setting off: refused, nothing made.
    const off = await at.post("/__gallery/folder/settings", { subpages: false });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    const refused = await at.post("/__gallery/folder/new", { under: plan, format: "gallery-html", title: "关着" });
    assert.equal(refused.body.reason, "off", JSON.stringify(refused.body));
    assert.ok(!(await exists(path.join(at.root, "方案", "关着.html"))), "nothing made");
  }

  // ---------- a Markdown page's "/" 子页面 (S4b) ----------
  {
    const at = await openFolder({ files: { "笔记.md": "# 笔记\n\n正文\n" } });
    opened.push(at);
    const note = at.idOf("笔记.md");
    const made = await at.post("/__gallery/folder/new", { under: note, format: "markdown", title: "会议 记录" });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.deepEqual([made.body.doc.path, made.body.madeDir], ["笔记/会议 记录.md", "笔记"]);
    assert.equal(await at.file("笔记/会议 记录.md"), "# 会议 记录\n", "its title its heading");
    assert.deepEqual(made.body.ref, { href: "笔记/会议%20记录.md" }, "a Markdown link's address");
    const percent = await at.post("/__gallery/folder/new", { under: note, format: "markdown", title: "100% (草稿)" });
    assert.deepEqual(percent.body.ref, { href: "笔记/100%25%20(草稿).md" }, "a % and the spaces escaped, the rest as it is");
    const nothing = await at.post("/__gallery/folder/new", { under: note, format: "markdown", title: "???" });
    assert.deepEqual([nothing.body.doc?.path, nothing.body.ref], ["笔记/未命名.md", { href: "笔记/未命名.md" }], "a title no file name can hold: 未命名, a ref all the same");
    assert.equal(at.runtime.store().placeholder(nothing.body.doc.id), false, "no draft either");
    assert.equal(await at.file("笔记/未命名.md"), "# ???\n", "its title as typed");
    assert.equal(await at.file("笔记.md"), "# 笔记\n\n正文\n", "the page's own file untouched by the server");
    for (const each of [made, percent, nothing]) assert.deepEqual(await leadsTo(at, note, each.body.ref), [200, each.body.doc.path], `${each.body.ref.href} leads to it`);

    // A # in the page's name (and so in its folder's): %23, the link leads there (not to "Issue " and a heading).
    await fs.writeFile(path.join(at.root, "Issue #12.md"), "# Issue #12\n");
    await at.runtime.refresh();
    const issue = at.idOf("Issue #12.md");
    const hashed = await at.post("/__gallery/folder/new", { under: issue, format: "markdown", title: "复现" });
    assert.equal(hashed.status, 200, JSON.stringify(hashed.body));
    assert.deepEqual([hashed.body.doc.path, hashed.body.ref], ["Issue #12/复现.md", { href: "Issue%20%2312/复现.md" }], "its # %23");
    assert.deepEqual(await leadsTo(at, issue, hashed.body.ref), [200, "Issue #12/复现.md"], "the link leads to the note");
  }

  // ---------- in a vault: the vault's way ----------
  {
    const at = await openFolder({ files: { ".obsidian/app.json": "{}", "笔记.md": "# 笔记\n", "别处/重名.md": "# 重名\n" } });
    opened.push(at);
    const note = at.idOf("笔记.md");
    const wiki = await at.post("/__gallery/folder/new", { under: note, format: "markdown", title: "会议 记录" });
    assert.deepEqual(wiki.body.ref, { wiki: "会议 记录", atom: wikiAtom("会议 记录") }, "a wikilink, the name alone (Obsidian's shortest), the view's atom of it");
    const twice = await at.post("/__gallery/folder/new", { under: note, format: "markdown", title: "重名" });
    assert.deepEqual(twice.body.ref, { wiki: "笔记/重名", atom: wikiAtom("笔记/重名") }, "another note of that name in the vault: its path");
    for (const each of [wiki, twice]) assert.deepEqual(await leadsTo(at, note, each.body.ref), [200, each.body.doc.path], `[[${each.body.ref.wiki}]] leads to it`);
    // A page C#.md: [[C#/复现]] would read a heading, so a Markdown link, its # %23, which leads there.
    await fs.writeFile(path.join(at.root, "C#.md"), "# C#\n");
    await fs.mkdir(path.join(at.root, "别处"), { recursive: true });
    await fs.writeFile(path.join(at.root, "别处", "复现.md"), "# 复现\n");
    await at.runtime.refresh();
    const sharp = at.idOf("C#.md");
    const fell = await at.post("/__gallery/folder/new", { under: sharp, format: "markdown", title: "复现" });
    assert.deepEqual([fell.body.doc?.path, fell.body.ref], ["C#/复现.md", { href: "C%23/复现.md" }], "a Markdown link, its # %23");
    assert.deepEqual(await leadsTo(at, sharp, fell.body.ref), [200, "C#/复现.md"], "the link leads to the note");
    await fs.writeFile(path.join(at.root, ".obsidian", "app.json"), JSON.stringify({ useMarkdownLinks: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const markdown = await at.post("/__gallery/folder/new", { under: note, format: "markdown", title: "链接 写法" });
    assert.deepEqual(markdown.body.ref, { href: "笔记/链接%20写法.md" }, "a vault of Markdown links: a Markdown link");
    assert.deepEqual(await leadsTo(at, note, markdown.body.ref), [200, "笔记/链接 写法.md"], "it leads to it");
    await fs.writeFile(path.join(at.root, ".obsidian", "app.json"), JSON.stringify({ newLinkFormat: "relative" }));
    const relative = await at.post("/__gallery/folder/new", { under: note, format: "markdown", title: "相对" });
    assert.deepEqual(relative.body.ref, { wiki: "笔记/相对", atom: wikiAtom("笔记/相对") }, "newLinkFormat relative: from the page's folder");
    assert.deepEqual(await leadsTo(at, note, relative.body.ref), [200, "笔记/相对.md"], "it leads to it");
    await fs.writeFile(path.join(at.root, ".obsidian", "app.json"), JSON.stringify({ useMarkdownLinks: true, newLinkFormat: "absolute" }));
    const absolute = await at.post("/__gallery/folder/new", { under: sharp, format: "markdown", title: "绝对 路径" });
    assert.deepEqual(absolute.body.ref, { href: "C%23/绝对%20路径.md" }, "Markdown links, absolute: from the vault's root, # and space escaped");
    assert.deepEqual(await leadsTo(at, sharp, absolute.body.ref), [200, "C#/绝对 路径.md"], "it leads to it");
  }
  console.log("subpages-in-page: ok");
} finally {
  for (const at of opened) await at.close().catch(() => {});
}
