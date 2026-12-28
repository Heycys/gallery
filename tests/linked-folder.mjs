// A made-up folder with every kind of link Gallery follows, for the tests that compare what a question about all of a folder's notes
// answers (./unit/links-asked.mjs): Markdown links from beside and from the root, with "./" and "../", %-escapes, <…>, a query, a
// heading, a reference's definition, pictures, wikilinks and embeds (a bare name, a path, a heading, an alias), links in a value of the
// front matter, in a piece of HTML, in code (none), a name said in a sentence (none), a Gallery document's and a plain page's
// attributes; names with a space, in Chinese, one name in two folders, one beginning with another; and files that do not read as text
// (another encoding, too large). The same `seed` makes the same folder.
//
//   linkedFolder(root, { seed, notes, vault })   written at `root`: resolves to { files, dirs } (posix paths)
//   oneByOne(side, moves, { own })               what the lifecycle's relinkPlan answers, worked out as 0.5.3 did: every document read, one after another
//   wouldWrite(side, plan)                       a plan of relinkPlan's as oneByOne says it: what each entry would write

import fs from "node:fs/promises";
import path from "node:path";
import { beyondRoots, mentionsOf, movesOf, relinkHtml, relinkMarkdown } from "../src/server/folder-relink.mjs";

const gallery = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><meta name="gallery:format" content="1"><title>${title}</title></head><body><main class="doc-page"><h1 class="doc-title">${title}</h1>${body}</main></body></html>`;

export async function linkedFolder(root, { seed = 1, notes = 120, vault = false } = {}) {
  let state = seed * 2654435761 >>> 0;
  const random = (below) => {
    state = (Math.imul(state ^ (state >>> 15), 2246822507) + 0x9e3779b9) >>> 0;
    return ((state ^ (state >>> 13)) >>> 0) % below;
  };
  const any = (list) => list[random(list.length)];
  const dirs = ["", "项目", "项目/二 月", "笔记", "笔记/深", "笔记/深/再深"];
  const words = ["计划", "周报", "a note", "plan", "plan b", "会议 纪要", "README", "50% 完成", "甲&乙", "x_y"];
  const files = [];
  for (let n = 0; n < notes; n++) {
    const kind = n % 10 === 7 ? ".html" : n % 10 === 3 ? ".page.html" : ".md";
    files.push(`${[any(dirs), `${any(words)}${n % 4 === 0 ? "" : ` ${n % 23}`}`].filter(Boolean).join("/")}${kind === ".page.html" ? " 页.html" : kind}`);
  }
  const all = [...new Set(files)];
  const media = ["assets/图 1.png", "笔记/assets/p.png"];
  const relative = (from, to) => path.posix.relative(path.posix.dirname(from), to);
  const encoded = [(value) => encodeURI(value), (value) => value.replaceAll(" ", "%20"), (value) => encodeURI(value).replaceAll("&", "%26")];
  const links = (from) => {
    const to = any([...all, ...media, "没有的.md"]);
    const near = relative(from, to);
    const bare = to.split("/").pop();
    const stem = bare.replace(/\.md$/, "");
    return any([
      () => `见 [那篇](${any(encoded)(near)})。`,
      () => `见 [${stem}](<${near}>) 和 [./](./${any(encoded)(near)}#标题)。`,
      () => `从根起 [那篇](/${any(encoded)(to)}?a=1#b)。`,
      () => `![图](${any(encoded)(near)} "说明")`,
      () => `引用 [那篇][r${random(9)}]。\n\n[r${random(9)}]: ${any(encoded)(near)} "题"`,
      () => `双链 [[${stem}]] 和 [[${to.replace(/\.md$/, "")}|别名]]。`,
      () => `![[${stem}#一节]] ![[${bare}]]`,
      () => `<p><a href="${near.replaceAll("&", "&amp;")}">html</a> <img src='${encodeURI(near)}'></p>`,
      () => `代码 \`[x](${near})\` 不算。\n\n\`\`\`\n[[${stem}]]\n\`\`\``,
      () => `只是说到 ${stem}，没有链接。`,
      () => `转义 [那篇](${near.replaceAll("_", "\\_").replaceAll("(", "\\(").replaceAll(" ", "%20")})。`,
    ])();
  };
  const texts = new Map();
  for (const file of all) {
    const body = Array.from({ length: 1 + random(5) }, () => links(file));
    if (file.endsWith(".md")) {
      const target = any(all).replace(/\.md$/, "");
      const front = any(["", "", `---\nup: "[[${target.split("/").pop()}]]"\nmore:\n  - "[[${target}|甲]]"\nraw: &x "[[${target}]]"\n---\n`]);
      texts.set(file, `${front}# ${file}\n\n${body.join("\n\n")}\n`);
    } else {
      const hrefs = Array.from({ length: 3 }, () => {
        const near = relative(file, any([...all, ...media]));
        return any([`<a href="${near.replaceAll("&", "&amp;")}">那篇</a>`, `<img src="${encodeURI(near)}">`, `<a href='${near.replaceAll(" ", "%20")}#x'>那篇</a>`]);
      }).join(" ");
      texts.set(file, file.endsWith(" 页.html") ? `<!doctype html><title>页</title><p>${hrefs}</p>` : gallery(file, `<p>${hrefs}</p>`));
    }
  }
  const put = async (file, bytes) => {
    const at = path.join(root, ...file.split("/"));
    await fs.mkdir(path.dirname(at), { recursive: true });
    await fs.writeFile(at, bytes);
  };
  for (const [file, text] of texts) await put(file, text);
  for (const file of media) await put(file, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const first = all.find((file) => file.endsWith(".md"));
  await put("别的编码.md", Buffer.concat([Buffer.from("# \xff\xfe", "latin1"), Buffer.from(`[a](${encodeURI(first)})`)]));
  await put("太大.md", `[a](${encodeURI(first)})\n${"很长的一行。".repeat(200_000)}`);
  if (vault) await put(".obsidian/app.json", JSON.stringify({ newLinkFormat: any(["shortest", "relative", "absolute"]) }));
  return { files: all, dirs: dirs.filter(Boolean) };
}

// relinkPlan as 0.5.3 had it: each document read after the one before it.
const nameOf = (relative) => relative.slice(relative.lastIndexOf("/") + 1);
export async function oneByOne(side, moves, { own = null } = {}) {
  const moved = movesOf(moves);
  const before = side.store.list();
  const after = before.map((doc) => ({ ...doc, path: moved(doc.path) ?? doc.path }));
  const there = new Set(await fs.readdir(side.root, { recursive: true }).then((names) => names.map((name) => name.split(path.sep).join("/").toLowerCase())));
  const on = (relative) => relative === "" || there.has(path.posix.normalize(relative).toLowerCase());
  const exists = (relative) => on(relative) || Boolean(moved(relative) && on(moved(relative)));
  const linking = side.linking();
  const beyond = beyondRoots(side.root, []);
  const mentioned = mentionsOf(moves.map(({ from }) => nameOf(from).replace(/\.(?:md|markdown)$/i, "")));
  const plan = [];
  for (const doc of before) {
    const page = doc.format === "web-html";
    if (doc.format !== "markdown" && doc.format !== "gallery-html" && !page) continue;
    const mine = Boolean(own?.has(doc.id));
    if (page && (mine || moved(doc.path) !== null)) continue;
    const got = await side.textOf(doc.id);
    if (!got || got.problem) continue;
    if (!mine && !mentioned(got.text, { html: doc.format !== "markdown" })) continue;
    const to = moved(doc.path) ?? doc.path;
    const out = doc.format !== "markdown"
      ? relinkHtml(got.text, { from: doc.path, to, moved, beyond })
      : relinkMarkdown(got.text, { from: doc.path, to, moved, dialect: linking, docsBefore: before, docsAfter: after, exists, beyond, html: true });
    const left = out.kept?.length ?? 0;
    if (out.changes.length || left) plan.push({ docId: doc.id, from: doc.path, to, own: mine, page, left, leftOnly: Boolean(left && !out.changes.length), text: out.changes.length ? out.text : null });
  }
  return plan;
}
export const wouldWrite = async (side, plan) => Promise.all(plan.map(async (entry) => ({
  docId: entry.docId, from: entry.from, to: entry.to, own: entry.own, page: Boolean(entry.page), left: entry.left ?? 0, leftOnly: Boolean(entry.leftOnly),
  text: entry.change((await side.textOf(entry.docId)).text)?.file ?? null,
})));
