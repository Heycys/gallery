import fs from "node:fs";
import path from "node:path";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfm } from "micromark-extension-gfm";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { toHast } from "mdast-util-to-hast";
import { toHtml } from "hast-util-to-html";
import { projectRoot } from "../../src/shared/paths.mjs";

// Natural HTML samples (tests/fixtures/gallery-html/ holds what it made) (what an Agent writing "an ordinary web page" produces), for the measurement: the
// Markdown fixtures as GitHub renders them (p, h2–h4, ul/ol, GFM task lists with checkboxes, tables with thead,
// pre › code.language-x, blockquote, hr), each in the starter's skeleton; and one written by hand with the rules of
// skills/gallery/references/writing-html.md (bare sections, a table with a caption, details, aside, a figure, a
// formula, a bookmark, a dialog, loose words in main).
const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });
const skeleton = (title, body) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>${title}</title>
</head>
<body>
<main class="doc-page" data-doc-id="sample">
  <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
${body}
</main>
</body>
</html>
`;
const FIXTURES = path.join(projectRoot, "tests", "fixtures", "markdown");
for (const name of fs.readdirSync(FIXTURES).filter((n) => n.endsWith(".md"))) {
  const md = fs.readFileSync(FIXTURES + "/" + name, "utf8").replace(/^---[\s\S]*?---\n/, "");
  const tree = fromMarkdown(md, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  // Its first heading 1 the title.
  let title = name.replace(/\.md$/, "");
  const first = tree.children.findIndex((node) => node.type === "heading" && node.depth === 1);
  if (first >= 0) {
    title = tree.children[first].children.map((c) => c.value ?? "").join("") || title;
    tree.children.splice(first, 1);
  }
  const html = toHtml(toHast(tree, { allowDangerousHtml: true }), { allowDangerousHtml: true });
  fs.writeFileSync(path.join(out, `md-${name.replace(/\.md$/, "")}.html`), skeleton(title, html));
}

fs.writeFileSync(path.join(out, "hand-natural.html"), skeleton("季度复盘", `
  这一页是 Agent 按普通网页写的，没有用 kit 的类名。

  <section>
    <h2>概况</h2>
    <p>本季度收入同比增长 <mark>18%</mark>，其中线上渠道贡献了大部分增量。公式 \\(r = \\frac{\\Delta R}{R_0}\\) 给出增长率。</p>
    <p style="text-align: center">居中的一段说明文字。</p>
    <ul>
      <li>线上渠道：增长 32%</li>
      <li>线下渠道：持平<ul><li>华东略降</li><li>华南略升</li></ul></li>
      <li>海外：新开两个市场</li>
    </ul>
    <ol>
      <li>第一步：清理数据</li>
      <li>第二步：建模</li>
      <li>第三步：复核</li>
    </ol>
  </section>

  <section>
    <h2>数据</h2>
    <table>
      <caption>各渠道收入（万元）</caption>
      <thead><tr><th>渠道</th><th>上季度</th><th>本季度</th></tr></thead>
      <tbody>
        <tr><td>线上</td><td>120</td><td>158</td></tr>
        <tr><td>线下</td><td>200</td><td>201</td></tr>
        <tr><td>海外</td><td>30</td><td>41</td></tr>
      </tbody>
    </table>
    <p>\\[ R = \\sum_i r_i \\]</p>
    <pre data-title="计算脚本"><code class="language-python">rows = load("q3.csv")
print(sum(r.amount for r in rows))
</code></pre>
    <figure>
      <img src="assets/chart.png" alt="趋势" width="480">
      <figcaption>收入趋势</figcaption>
    </figure>
  </section>

  <section>
    <h2>风险和待办</h2>
    <aside>注意：海外市场的汇率波动会影响下季度的数字。</aside>
    <ul>
      <li><input type="checkbox" checked> 发出季度报告</li>
      <li><input type="checkbox"> 约见海外团队</li>
      <li><input type="checkbox"> 复核线下数据</li>
    </ul>
    <details>
      <summary>口径说明</summary>
      <p>收入按确认时点计，不含税。</p>
      <p>线上渠道包括自营和平台。</p>
    </details>
    <blockquote><p>“稳住线下，放开线上。”</p></blockquote>
    <p>详见<a href="#method">方法说明</a>。</p>
    <p><a class="doc-bookmark" href="https://example.com/report">完整报告</a></p>
    <hr>
    <p>结尾一段。</p>
  </section>

  <dialog id="method"><h3>方法说明</h3><p>按渠道分别建模，再加总。</p></dialog>
`));
console.log(fs.readdirSync(out).join("\n"));
