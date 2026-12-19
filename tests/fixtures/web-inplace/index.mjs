// The samples of a plain page edited where it stands (docs/testing.md "The shift meter"): inplace.html, a quarterly brief of a
// community library written for this repository, one section per case (its data-case), what each case is and which of its
// elements a scenario works on (CASES); a page whose own script runs before Gallery's frame script (script-first.html); a branch
// library's year drawn in layers (layers.html, LAYERS_CASES); a branch library's quarterly brief to pick in (pick.html: hi-pick's
// paragraph, links of the file's and one a script puts in, a picture, a button, a label, a <summary>, words a script writes, a
// count of the Esc presses the page heard, a clock); and,
// made when asked, a long page of 2000 elements (longPage: what a double-click's time is measured on) and one past the 2 MB a plain
// page is edited up to (bigPage). Every word of them is this repository's own.
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
/** The sample of 33 cases, and the page whose script comes before its <meta charset> (so before the frame's script). */
export const INPLACE_FILE = path.join(here, "inplace.html");
export const SCRIPT_FIRST_FILE = path.join(here, "script-first.html");
/**
 * 选取's sample (hi-pick, the plan's 7.5): #lede a paragraph, #borrow-words a paragraph of two links (#borrow-link relative,
 * #outside-link https), #plan-link a link to #plan, #chart a picture (chart.png beside it), #print a button, #mark-label a label,
 * #fold-summary a <summary>, #dynamic words a script writes, #dynamic-link a link a script puts in; its script keeps loadedAt,
 * ticks (every 100 ms), escCount (the Esc presses its document heard), clicks (#print's), toggles (#fold's).
 */
export const PICK_FILE = path.join(here, "pick.html");
/**
 * A report page of what Chrome draws in layers of its own (layers.html: a header that sticks with a z-index of its own, a cover
 * drawn as a group, a timeline of positioned items, a table whose head sticks), and the words edited after each (the hi-inplace
 * check of 2026-12-17: a layer over the caret had the words after them lose their LCD antialiasing). Each { id, name, targets }.
 */
export const LAYERS_FILE = path.join(here, "layers.html");
export const LAYERS_CASES = Object.freeze([
  { id: "L1", name: "封面里的小标题（带 ::before 和等宽的 span）", targets: [".eyebrow"] },
  { id: "L2", name: "封面里的导语", targets: [".intro"] },
  { id: "L3", name: "粘在顶上的页头之后、带编号的小节标题", targets: ["#progress .section-title h2"] },
  { id: "L4", name: "定位了的时间线卡片里的字", targets: [".timeline > div:nth-child(2) p"] },
  { id: "L5", name: "表头粘在顶上的表格之后的段落", targets: ["#next p.plan"] },
].map((each) => Object.freeze({ ...each, targets: Object.freeze(each.targets) })));

// Each case of inplace.html: its number (the section's data-case), what it is, the elements a scenario works on (`targets`, CSS
// selectors in the page; the first the main one), and `edit` whether a double-click on them is meant to edit in place (false:
// what the plan of 2026-12-17 says stays a note, or is refused: a script's words, words of a link or a button outside 选取, an
// SVG's, a canvas's, words the page changes, marks the page changed).
const c = (id, name, targets, edit = true) => Object.freeze({ id, name, targets: Object.freeze(targets.map((selector) => `[data-case="${id}"] ${selector}`)), edit });
export const CASES = Object.freeze([
  c(1, "普通段落", ["p"]),
  c(2, "段落里夹着加粗、斜体、链接、行内代码", ["p", "p b", "p a", "p code"]),
  c(3, "居中、右对齐、两端对齐的折行段落", ["p.justify", "p.center", "p.right"]),
  c(4, "中文、中文两端对齐", ["p.justify", "p:not(.justify)"]),
  c(5, "窄框里的长网址", [".narrow p"]),
  c(6, "源文件里带换行和缩进的段落", ["p.indented"]),
  c(7, "pre 和 white-space: pre-wrap，带尾空格", ["pre", "p.pre-wrap"]),
  c(8, "带子列表的列表项", ["li", "li li"]),
  c(9, "表格格子", ["tbody td", "th"]),
  c(10, "引用", ["blockquote p"]),
  c(11, "页面写了 p:focus { padding-left: 4px }，另一段带 transition", ["p.focus-pad:not(.slow)", "p.slow"]),
  c(12, "页面写了 :focus-visible 的 outline", ["p"]),
  c(13, "页面写了 section:focus-within", ["p"]),
  c(14, "页面写了 [contenteditable] 的样式", ["p"]),
  c(15, "页面写了 span { margin-left: 6px }", ["p", "p span"]),
  c(16, "nowrap 加 text-overflow: ellipsis", ["p.ellipsis"]),
  c(17, "flex、grid 和多栏里的字", [".flex > div", ".grid > div", "p.columns"]),
  c(18, "粘在顶上的标题（sticky）", [".sticky", ".sticky-box p"]),
  c(19, "html { scroll-behavior: smooth }", ["p"]),
  c(20, "上级写了 user-select: none", [".noselect p"]),
  c(21, "带 &nbsp; 和 &copy; 的段落", ["p"]),
  c(22, "页面脚本写的字，同样的字出现两处", ["#dynamic-count", "#sorted-twins a"], false),
  c(23, "链接、按钮、summary、label、SVG 里的字、canvas", ["a", "button", "summary", "label", "svg text", "canvas"], false),
  c(24, "页面在 window 和 document 上都挂了 keydown", ["p"]),
  c(25, "按钮按下 300 毫秒以后改下面一段", ["#rewritten", "#rewrite-later"]),
  c(26, "页面自己的 MutationObserver", ["#observed"]),
  c(27, "Tailwind 式的焦点环", ["p"]),
  c(28, "页面写了 p:focus { background: … }", ["p"]),
  c(29, "普通 div 上的点击切换下面的内容", [".tab", "#tab-panel p"], false),
  c(30, "页面在自己的 MutationObserver 回调里改同一段", ["#echoed"]),
  c(31, "页面每 100 毫秒改一次上级的 style.transform", ["#ticking p"]),
  c(32, "字一样，但页面改了里面一个 <b> 的属性", ["#marked", "#marked b"]),
  c(33, "有批注的段落、有已完成批注的段落", ["#noted", "#noted-done"]),
]);

const PAGE_HEAD = (title) => `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${title}</title>
<style>body { margin: 0; font: 16px/1.7 "Segoe UI", "Microsoft YaHei", system-ui, sans-serif; } main { max-width: 760px; margin: 0 auto; padding: 24px 32px; } @media (prefers-color-scheme: dark) { body { color: #e6e6e6; background: #191919; } }</style>
</head>
<body>
<main>
`;
const PAGE_FOOT = `</main>
<script>document.body.dataset.ready = "1";</script>
</body>
</html>
`;
const BRANCHES = ["东区", "西区", "河畔"];
const MONTHS = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];
// The `index`-th line of a long page's words, each unlike the others (so that none of them is ambiguous).
const lineOf = (index) => `第 ${index + 1} 条：${BRANCHES[index % 3]}分馆${MONTHS[index % 12]}借出 ${100 + ((index * 37) % 900)} 册，归还 ${90 + ((index * 53) % 880)} 册，编号 ${String(index).padStart(5, "0")}。`;

/** A plain page of `count` elements under its <main> (sections of a heading and paragraphs), every element's words its own: the long page a double-click's time is measured on. */
export function longPage(count = 2000) {
  const parts = [];
  for (let index = 0, made = 0; made < count; index++) {
    if (index % 20 === 0) {
      parts.push(`<h2>第 ${index / 20 + 1} 节</h2>`);
      made += 1;
      if (made >= count) break;
    }
    parts.push(`<p>${lineOf(index)}</p>`);
    made += 1;
  }
  return `${PAGE_HEAD("两千个元素的长页")}${parts.join("\n")}\n${PAGE_FOOT}`;
}

/** A plain page of at least `bytes` bytes (UTF-8; 2.2 MB by default: past the 2 MB a plain page is edited up to, so read only). */
export function bigPage(bytes = 2.2 * 1024 * 1024) {
  const parts = [];
  let size = Buffer.byteLength(PAGE_HEAD("超过 2 MB 的页面") + PAGE_FOOT);
  for (let index = 0; size < bytes; index++) {
    const line = `<p>${lineOf(index)}</p>\n`;
    parts.push(line);
    size += Buffer.byteLength(line);
  }
  return `${PAGE_HEAD("超过 2 MB 的页面")}${parts.join("")}${PAGE_FOOT}`;
}
