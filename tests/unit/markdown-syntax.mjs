import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { captureLayout, prepareBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { cjkClass, cjkDelimiterCan } from "../../src/formats/markdown/cjk-emphasis.mjs";
import { delimiterCan } from "../../src/formats/markdown/escape.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";
import { formulaSource } from "../../src/formats/markdown/math-text.mjs";
import { parseTree } from "../../src/formats/markdown/parse.mjs";
import { parseInlineMarkdown } from "../../src/editor/page/clipboard/import/inline.mjs";
import { inlineFormulaAt } from "../../src/shared/inline-formula.mjs";

// The case set of md-syntax (docs/folders.md "Inline formulas" and "Emphasis"): how
// a Markdown file's `$` and `* _ ~` are read, each case with what GitHub and Obsidian make of it (GitHub: its own renderer,
// api.github.com/markdown in gfm mode, asked 2026-12-13; Obsidian: not run here, said where a source says it), and that a
// file of them is written back as it was, and as the reader changed it, by the same rules. The user's word of 2026-12-13:
// “这一行有一个 $0.28 到 $0.20 的价钱，不是公式；这个才是公式：$E=mc^2$……这种$$和****的错误一定要避免”.

// A paragraph's inline structure as a string: ⟦formula⟧, «B:strong», «I:emphasis», «S:strikethrough», `code`, and (read as a vault
// reads it, `syntax` { obsidian: true }) «H:highlight», «H🔴:a red one».
const EMOJI = { red: "🔴", orange: "🟠", yellow: "🟡", green: "🟢", blue: "🔵", purple: "🟣" };
function shape(md, syntax = {}) {
  const show = (node) => {
    if (node.type === "text") return node.value;
    if (node.type === "inlineMath") return `⟦${node.value}⟧`;
    if (node.type === "inlineCode") return `\`${node.value}\``;
    const inner = (node.children ?? []).map(show).join("");
    if (node.type === "strong") return `«B:${inner}»`;
    if (node.type === "emphasis") return `«I:${inner}»`;
    if (node.type === "delete") return `«S:${inner}»`;
    if (node.type === "highlight") return `«H${node.color ? EMOJI[node.color] : ""}:${inner}»`;
    return inner;
  };
  return parseTree(md, null, syntax).children.map((block) => (block.type === "math" ? `[math] ${block.value}` : show(block))).join("\n");
}

// ---------- inline formulas ----------
// [the Markdown, what we read, GitHub's reading, Obsidian's, why]. Ours (src/shared/inline-formula.mjs): Pandoc's rule (an
// opening $ before no space, a closing one after no space and before no digit, the next unescaped $ decides) and a price's (an
// opening $ before a digit whose formula closes is words when the $ after it pair into formulas of fewer CJK characters, one $
// left over either way; the review of md-syntax replaced the first rule tried, a closing $ before no ASCII letter, \, (, [ or {
// after a price's: `$10^3$m` was words). GitHub's own, as its answers show ("没问": not asked): an opening $ only after a space, a
// line's start or ( (not after ：，“ " or a CJK character), a closing one before no letter, digit or _ but after a space too,
// and \$ or &#36; keep nothing from a formula (only <span>$</span> does): not followed, a Chinese line's formulas would be words.
const FORMULAS = [
  ["这一行有一个 $0.28 到 $0.20 的价钱，不是公式；这个才是公式：$E=mc^2$。", "这一行有一个 $0.28 到 $0.20 的价钱，不是公式；这个才是公式：⟦E=mc^2⟧。", "这一行有一个 $0.28 到 $0.20 的价钱，不是公式；这个才是公式：$E=mc^2$。", "没查", "the user's line: the price before the formula stays words (the price's rule)"],
  ["$5 到 $10", "$5 到 $10", "$5 到 $10", "Pandoc 的规则（第三方文章说 Obsidian 照它），没亲自查", "a closing $ after a space"],
  ["价格是$5和$10", "价格是$5和$10", "价格是$5和$10", "没查", "a closing $ before a digit"],
  ["$x$是", "⟦x⟧是", "⟦x⟧是", "没查", ""],
  ["$a$和$b$", "⟦a⟧和⟦b⟧", "⟦a⟧和$b$", "没查", ""],
  ["the $n$th term", "the ⟦n⟧th term", "the $n$th term", "没查", "a closing $ before a letter closes (no price before it)"],
  ["$2x$", "⟦2x⟧", "⟦2x⟧", "没查", "a formula that starts with a digit"],
  ["`$x$` 和 \\$x$", "`$x$` 和 $x$", "`$x$` 和 ⟦x⟧", "没查", "inline code and an escaped $ open nothing"],
  ["inline $$x+1$$ here, $$ y $$", "inline ⟦x+1⟧ here, ⟦y⟧", "inline ⟦x+1⟧ here, $$ y $$", "没查", "$$ amid words: a formula always"],
  ["价格$5，公式$x$", "价格$5，公式⟦x⟧", "价格$5，公式$x$", "没查", "the price's rule"],
  ["价格$5，公式$\\alpha$", "价格$5，公式⟦\\alpha⟧", "价格$5，公式$\\alpha$", "没查", "the price's rule: a \\ starts a formula"],
  ["价格$5，函数$(x+1)^2$", "价格$5，函数⟦(x+1)^2⟧", "价格$5，函数$(x+1)^2$", "没查", "the price's rule: a ( starts a formula"],
  ["To split $100 into halves, we calculate $100/2$", "To split $100 into halves, we calculate ⟦100/2⟧", "To split $100 into halves, we calculate ⟦100/2⟧", "没查", "GitHub's own example (its docs say to escape the first $)"],
  ["$x$1", "$x$1", "$x$1", "没查", "a closing $ before a digit"],
  ["${NAME} 和 ${OTHER}", "${NAME} 和 ${OTHER}", "${NAME} 和 ${OTHER}", "没查", "a template's ${…}"],
  ["$a $b$", "$a ⟦b⟧", "$a ⟦b⟧", "没查", "the next $ decides; the one that could not close opens in turn"],
  ["成本从 $0.28 降到 $0.20，公式是 $x^2$。", "成本从 $0.28 降到 $0.20，公式是 ⟦x^2⟧。", "成本从 $0.28 降到 $0.20，公式是 ⟦x^2⟧。", "没查", ""],
  ["US$5 和 US$10", "US$5 和 US$10", "US$5 和 US$10", "没查", ""],
  ["$5/$10", "$5/$10", "$5/$10", "没查", ""],
  ["$1$", "⟦1⟧", "⟦1⟧", "没查", ""],
  ["面积是 $x^2$，周长 $4x$。", "面积是 ⟦x^2⟧，周长 ⟦4x⟧。", "面积是 ⟦x^2⟧，周长 ⟦4x⟧。", "没查", ""],
  ["$ x$ and $x $", "$ x$ and $x $", "$ x$ and ⟦x⟧", "没查", "no space inside the dollars"],
  ["区间 $[0,1]$ 上", "区间 ⟦[0,1]⟧ 上", "区间 ⟦[0,1]⟧ 上", "没查", ""],
  ["$1$a", "⟦1⟧a", "$1$a", "没查", "a formula of a digit before a letter: no formula after it, Pandoc's reading"],
  ["$5，$E$", "$5，⟦E⟧", "$5，$E$", "没查", "the price's rule"],
  ["$2$-dimensional 和 $2$x", "⟦2⟧-dimensional 和 ⟦2⟧x", "⟦2⟧-dimensional 和 $2$x", "没查", "a formula of a digit before - or a letter"],
  // The review of md-syntax (2026-12-13): the first price's rule made words of a formula of a digit before a unit, a footnote,
  // a link or a parenthesis (R2, RD-1), and missed a formula after a price that starts with - | + or a Greek letter (R3).
  ["增长了 $5\\%$(同比)。", "增长了 ⟦5\\%⟧(同比)。", "没问", "没查", "R2: a formula of a digit before ("],
  ["约为 $10^3$\\,m", "约为 ⟦10^3⟧,m", "没问", "没查", "R2: before \\"],
  ["见 $2^{10}$[^1]", "见 ⟦2^{10}⟧[^1]", "没问", "没查", "R2: before a footnote's reference (one of no definition: words)"],
  ["长度是$10^3$m。", "长度是⟦10^3⟧m。", "没问", "没查", "RD-1: a unit after it"],
  ["电容为$10^{-6}$F，时间$5\\times10^{-3}$s。", "电容为⟦10^{-6}⟧F，时间⟦5\\times10^{-3}⟧s。", "没问", "没查", "RD-1: two of them"],
  ["打印$3$D模型", "打印⟦3⟧D模型", "没问", "没查", "RD-1"],
  ["价格$5，负数$-x$", "价格$5，负数⟦-x⟧", "没问", "没查", "R3: a formula after a price that starts with -"],
  ["成本$5，比值$|x|$", "成本$5，比值⟦|x|⟧", "没问", "没查", "R3: with |"],
  ["价格$5，圆面积$πr^2$", "价格$5，圆面积⟦πr^2⟧", "没问", "没查", "R3: with a Greek letter"],
  ["这一行有一个 $0.28 到 $0.20 的价钱，不是公式；这个才是公式：$-E=mc^2$。", "这一行有一个 $0.28 到 $0.20 的价钱，不是公式；这个才是公式：⟦-E=mc^2⟧。", "没问", "没查", "R3: the user's line, another formula"],
  ["价格$5，公式$x$，另一个$y$", "价格$5，公式⟦x⟧，另一个⟦y⟧", "没问", "没查", "a price before two formulas"],
  ["从$1$到$n$求和", "从⟦1⟧到⟦n⟧求和", "没问", "没查", "every $ paired by Pandoc's reading: no price's reading"],
  ["$1$和$x$", "⟦1⟧和⟦x⟧", "没问", "没查", "the same"],
  ["则$2x+1=5$，所以$x=2$，共$", "则⟦2x+1=5⟧，所以⟦x=2⟧，共$", "没问", "没查", "one $ left over: Pandoc's formulas hold fewer CJK characters"],
  ["单价$5，单位$m", "单价⟦5，单位⟧m", "没问", "没查", "no formula after the price: Pandoc's reading, as Pandoc and Obsidian read it (the writer escapes it typed)"],
  ["$\\sqrt{\\$4}$ 和 $a\\\\$b", "⟦\\sqrt{\\$4}⟧ 和 ⟦a\\\\⟧b", "$\\sqrt{$4}$ 和 $a\\$b", "没查", "in a formula a \\ takes the next character: \\$ closes nothing, \\\\ is a pair"],
  ["$PATH/$HOME", "⟦PATH/⟧HOME", "$PATH/$HOME", "没查", "a formula by every rule (Pandoc's too): write it as code"],
  ["$$\nx+1\n$$", "[math] x+1", "[math] x+1", "没查", "a formula block"],
  // The other spellings (0.5.5; GitHub asked 2026-12-27; its `$$` of a paragraph's own shown as a display formula: written [math] here).
  ["行内 \\(x^2\\) 完", "行内 ⟦x^2⟧ 完", "行内 (x^2) 完", "原字", "LaTeX's inline formula, as AI answers write it"],
  ["\\[ x^2 \\]", "[math] x^2", "[ x^2 ]", "原字", "its display one, on a line"],
  ["\\[\nx^2\n\\]", "[math] x^2", "[\nx^2\n]", "原字", "and on lines of its own"],
  ["$$x^2$$", "[math] x^2", "[math] x^2", "居中的公式", "alone on its line"],
  ["公式：\n$$x^2$$", "公式：\n[math] x^2", "公式：\n⟦x^2⟧", "居中的公式", "under words: a block as well (GitHub: a formula amid words)"],
  ["$$ x^2\n$$\n\n后", "[math] x^2\n后", "[math] x^2\n后", "没查", "TeX beside the opening $$"],
  ["$$\nx^2 $$\n\n后", "[math] x^2\n后", "[math] x^2\n后", "没查", "TeX beside the closing one"],
  ["$$a\nb$$\n\n后", "[math] a\nb\n后", "[math] a\nb\n后", "没查", "beside both"],
  ["$$\nx^2\n\n后", "$$\nx^2\n后", "$$\nx^2\n后", "没查", "no closing $$: words"],
  ["行内 $`x^2`$ 完", "行内 ⟦x^2⟧ 完", "行内 ⟦x^2⟧ 完", "没查", "GitHub's own, the backticks no part of it"],
  ["```math\nx^2\n```", "[math] x^2", "[math] x^2", "没查", "GitHub's fence"],
  ["\\begin{align}\na &= b\n\\end{align}", "[math] \\begin{align}\na &= b\n\\end{align}", "\\begin{align}\na &= b\n\\end{align}", "没查", "a numbered environment by itself"],
  ["见 \\[1\\] 和 \\(注\\)", "见 [1] 和 (注)", "见 [1] 和 (注)", "原字", "escaped brackets and parentheses: words"],
  ["\\[1\\]", "[1]", "[1]", "原字", "alone on a line too"],
  ["正则 \\(foo\\) 和 \\(\\d+\\)", "正则 (foo) 和 (\\d+)", "正则 (foo) 和 (\\d+)", "原字", "an expression's groups"],
  ["\\\\(x^2\\\\)", "\\(x^2\\)", "\\(x^2\\)", "原字", "a backslash of its own before each"],
  ["shell_pid: $$", "shell_pid: $$", "shell_pid: $$", "没查", "a shell's $$"],
];

// ---------- emphasis and strikethrough ----------
// [the Markdown, what we read, GitHub's reading, Obsidian's, why]. Ours: CommonMark's flanking rules with the CJK-friendly
// amendment (cjk-emphasis.mjs) for runs of two and more; a lone * _ ~ by CommonMark's alone (the review of md-syntax, R1).
const EMPHASIS = [
  ["**“引号”**后面", "«B:“引号”»后面", "**“引号”**后面", "没查", "the plan's example: ” then a CJK character"],
  ["**粗体。**接着", "«B:粗体。»接着", "**粗体。**接着", "没查", "the plan's example: 。 is CJK punctuation"],
  ["这是**“重点”**内容", "这是«B:“重点”»内容", "这是**“重点”**内容", "没查", "opens after a CJK character before “"],
  ["**（括号）**里", "«B:（括号）»里", "**（括号）**里", "没查", "full-width parentheses"],
  ["*斜体。*后", "*斜体。*后", "*斜体。*后", "没查", "a lone * by CommonMark's rule (R1): no italic, as GitHub"],
  ["预计耗时：~3 小时，成本：~5 元。", "预计耗时：~3 小时，成本：~5 元。", "没问", "没查", "R1: a lone ~ for \"about\" beside Chinese punctuation, words"],
  ["耗时（~3s），内存（~50MB）", "耗时（~3s），内存（~50MB）", "没问", "没查", "R1"],
  ["价格：*100元，*注释", "价格：*100元，*注释", "没问", "没查", "R1: a lone * as a note's mark"],
  ["样本A*，样本B*，均来自统计局。", "样本A*，样本B*，均来自统计局。", "没问", "没查", "R1"],
  ["~~约3。~~后面和~一~", "«S:约3。»后面和«S:一»", "没问", "没查", "~~ by the amendment, a lone ~ pair by CommonMark's"],
  ["__下划线。__后", "__下划线。__后", "__下划线。__后", "没查", "_ within words never (the amendment keeps CommonMark's rule for _)"],
  ["2*3*4", "2«I:3»4", "2«I:3»4", "没查", "CommonMark's * within words"],
  ["snake_case_name", "snake_case_name", "snake_case_name", "没查", ""],
  ["价格*特价*商品", "价格«I:特价»商品", "价格«I:特价»商品", "没查", ""],
  ["** 不是粗体 **", "** 不是粗体 **", "** 不是粗体 **", "没查", ""],
  ["**加粗：**说明", "«B:加粗：»说明", "**加粗：**说明", "没查", "：the common 注意： form"],
  ["**Note:**说明", "«B:Note:»说明", "**Note:**说明", "没查", "an ASCII : before a CJK character"],
  ["~~删除。~~后面", "«S:删除。»后面", "~~删除。~~后面", "没查", "strikethrough by the same amendment"],
  ["中文**English**中文", "中文«B:English»中文", "中文«B:English»中文", "没查", ""],
  ["这是**粗体**，然后", "这是«B:粗体»，然后", "这是«B:粗体»，然后", "没查", ""],
  ["**注意**：内容", "«B:注意»：内容", "«B:注意»：内容", "没查", ""],
  ["前面**粗体。**后面", "前面«B:粗体。»后面", "前面**粗体。**后面", "没查", ""],
  ["$a*b*c$ 和 \\*不是\\*", "⟦a*b*c⟧ 和 *不是*", "$a«I:b»c$ 和 *不是*", "没查", "* in a formula and escaped"],
  ["a**“b”**c", "a**“b”**c", "a**“b”**c", "没查", "without CJK beside it: CommonMark's"],
  ["**汉字𠀀**后", "«B:汉字𠀀»后", "«B:汉字𠀀»后", "没查", "a plane-2 ideograph beside the run"],
];

// ---------- an Obsidian vault's marks ----------
// [the Markdown, what a vault reads, GitHub's reading, Obsidian's, why, what a plain folder's page reads where it is not GitHub's] (S5 of the Obsidian alignment, ob-marks; src/formats/markdown/
// obsidian-marks.mjs). Obsidian's: its own 1.14 and 1.15 measured (a corpus of its reading view, the Obsidian alignment's audit
// D1–D3, D6, D11–D13), written in the shape's words. GitHub's has no highlight; a plain folder's page reads one by a stricter rule
// than Obsidian's since 0.5.5 (src/shared/highlight-sides.mjs). A vault's formulas and emphasis are the rows above, read alike.
const VAULT = [
  ["==高亮==", "«H:高亮»", "==高亮==", "«H:高亮»", "D1: exactly two = each side", "«H:高亮»"],
  ["===triple===", "«H:=triple»=", "===triple===", "«H:=triple»=", "D2: the corpus's (Inlines.md L7)"],
  ["== spaced ==", "== spaced ==", "== spaced ==", "== spaced ==", "D2: no space just inside"],
  ["=single=", "=single=", "=single=", "=single=", "D2: one = is words"],
  ["`==x==`", "`==x==`", "`==x==`", "`==x==`", "D2, D8: not in code"],
  ["a == b == c", "a == b == c", "a == b == c", "a == b == c", "D2: = around spaces"],
  ["\\==x\\==", "==x==", "==x==", "==x==", "D10: escaped"],
  ["==a **b** c== 和 **==d==**", "«H:a «B:b» c» 和 «B:«H:d»»", "==a «B:b» c== 和 «B:==d==»", "«H:a «B:b» c» 和 «B:«H:d»»", "D1: marks inside and around", "«H:a «B:b» c» 和 «B:«H:d»»"],
  ["==🔴红== ==🟢绿== ==🟣紫==", "«H🔴:红» «H🟢:绿» «H🟣:紫»", "==🔴红== ==🟢绿== ==🟣紫==", "«H🔴:红» «H🟢:绿» «H🟣:紫»", "D11: the emoji after the opening == its colour, hidden", "«H:🔴红» «H:🟢绿» «H:🟣紫»"],
  ["~one~ 和 ~~two~~", "~one~ 和 «S:two»", "«S:one» 和 «S:two»", "~one~ 和 «S:two»", "D6: a single ~ is words in a vault"],
  ["预计耗时：~3 小时，成本：~5 元。", "预计耗时：~3 小时，成本：~5 元。", "预计耗时：~3 小时，成本：~5 元。", "没查", "R1's case: words either way"],
];

for (const [md, ours, , , why] of [...FORMULAS, ...EMPHASIS]) assert.equal(shape(md), ours, `${JSON.stringify(md)}: ${why}`);
for (const [md, ours, github, obsidian, why, plain = github] of VAULT) {
  assert.equal(shape(md, { obsidian: true }), ours, `${JSON.stringify(md)} in a vault: ${why}`);
  assert.equal(shape(md), plain, `${JSON.stringify(md)} in a plain folder`);
  if (obsidian !== "没查") assert.equal(ours, obsidian, `${JSON.stringify(md)}: as Obsidian reads it`);
}
// A vault's: written back unchanged byte for byte, the formulas and emphasis above too; each of them read alike in a vault but for
// a single ~.
{
  const dialect = { obsidian: true, wikilinks: true, breaks: false };
  const file = [...FORMULAS, ...EMPHASIS, ...VAULT].map(([md]) => md).join("\n\n") + "\n";
  for (const md of [file, ...VAULT.map(([text]) => `${text}\n`)]) {
    const first = view(md, { doc: "abcd1234", name: "note.md", dialect });
    assert.equal(put(md, first, first.text).file, md, `${JSON.stringify(md.slice(0, 30))}: a vault's, unchanged, written as it was`);
  }
  for (const [md, ours] of [...FORMULAS, ...EMPHASIS]) if (!/(^|[^~])~(?!~)/.test(md)) assert.equal(shape(md, { obsidian: true }), ours, `${JSON.stringify(md)}: a vault reads it alike`);
}

// A paste of a line of Markdown reads its formulas of one $ each side by the same rule (src/shared/inline-formula.mjs; the page's
// paste had a rule of its own, which read the user's line as the file's reading did before md-syntax): every formula case but
// those of inline code, $$ and a block.
{
  const pasted = (md) => parseInlineMarkdown(md).map(([text, marks]) => {
    const formula = (marks ?? []).find((mark) => mark[0] === "e");
    return formula ? `⟦${formula[1]}⟧` : text;
  }).join("");
  const cases = FORMULAS.filter(([md, ours]) => !/`|\$\$|\n/.test(md) && !ours.includes("[math]") && !md.startsWith("\\\\(")); // (`\\(x\\)` pasted is ChatGPT's copy of a formula)
  assert.ok(cases.length > 30);
  for (const [md, ours] of cases) assert.equal(pasted(md), ours, `${JSON.stringify(md)} pasted`);
}

// Each case alone and all of them in one file: read the same twice, and written back unchanged byte for byte.
{
  const file = [...FORMULAS, ...EMPHASIS].map(([md]) => md).join("\n\n") + "\n";
  for (const md of [file, ...[...FORMULAS, ...EMPHASIS].map(([text]) => `${text}\n`)]) {
    const first = view(md, { doc: "abcd1234", name: "note.md" });
    assert.equal(view(md, { doc: "abcd1234", name: "note.md" }).text, first.text, `${JSON.stringify(md.slice(0, 30))}: the same twice`);
    assert.equal(put(md, first, first.text).file, md, `${JSON.stringify(md.slice(0, 30))}: unchanged, written as it was`);
  }
}

// The writer's two rules: the classes the amendment tells apart, its open and close for the writer, a formula's source.
{
  assert.equal(cjkClass("。".codePointAt(0)), 4096 | 2, "。 CJK punctuation");
  assert.equal(cjkClass("“".codePointAt(0)), 2, "“ punctuation that is not (East Asian Width A)");
  assert.equal(cjkClass("中".codePointAt(0)), 4096);
  assert.equal(cjkClass("𠀀".codePointAt(0)), 4096, "plane 2");
  assert.equal(cjkClass("😀".codePointAt(0)), 2, "an emoji: a symbol, no CJK");
  assert.equal(cjkClass(0x3000), 1, "the ideographic space: white space");
  assert.equal(cjkClass("a".codePointAt(0)), 0);
  assert.deepEqual(cjkDelimiterCan("*", "。", "接"), { open: true, close: true }, "** after 。 before 接 closes");
  assert.deepEqual(delimiterCan("*", "。", "接"), { open: true, close: false }, "it closes not by CommonMark's alone");
  assert.equal(cjkDelimiterCan("*", "”", "后").close, true);
  assert.equal(cjkDelimiterCan("_", "字", "字").open, false, "_ within words: neither");
  assert.equal(cjkDelimiterCan("~", "。", "后").close, true);
  assert.equal(formulaSource("x"), "$x$");
  assert.equal(formulaSource(" x "), "$$ x $$", "spaces at its edges");
  assert.equal(formulaSource("x", "1"), "$$x$$", "a digit after it");
  assert.equal(formulaSource("2", "x"), "$2$", "a digit first, a letter after it: reads back (RD-1: $10^3$m)");
  assert.equal(formulaSource("2", "。"), "$2$");
  assert.equal(formulaSource("x", "a"), "$x$", "no digit first: a letter after it closes");
  assert.equal(formulaSource("a\\"), "$$a\\$$", "an odd backslash at its end would take the $");
  assert.equal(formulaSource("a\\\\"), "$a\\\\$");
  for (const [tex, after] of [["x", ""], [" x ", ""], ["x", "1"], ["2", "x"], ["2x", "\\"], ["2", "("], ["\\$4", ""]]) {
    assert.deepEqual(shape(`前${formulaSource(tex, after)}${after}`).match(/⟦[^⟧]*⟧/g), [`⟦${tex.trim()}⟧`], `${JSON.stringify(tex)} before ${JSON.stringify(after)} reads back`);
  }
}

// ---------- changed on the page, written back ----------

let lastStudio = null;
const seal = (source) => hashOf(`test:${source}`);
function studio(md) {
  lastStudio?.window?.close();
  const state = { md, removed: new Map() };
  lastStudio = state;
  state.view = view(md, { doc: "abcd1234", name: "note.md" });
  const { html, map } = instrument(state.view.text);
  state.window = new JSDOM(html).window;
  const { document } = state.window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  Object.assign(state, { document, map });
  state.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  state.commit = () => {
    const built = state.commits.build();
    assert.ok(built, "something to commit");
    const receipt = commitEdits({ current: state.view.text, ...built.request, opening: state.view.text, seal });
    return { receipt, written: put(state.md, state.view, receipt.text, { removed: state.removed }) };
  };
  state.host = (words) => [...document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes(words));
  return state;
}
// The new file's view is the engine's result, block by block (markdown-put.mjs agrees, its words' part).
function agrees({ written, receipt }) {
  const mine = view(written.file, { ...written.view.options, ids: written.view.ids }).text;
  assert.equal(mine, written.view.text, "put's view is the file's");
  const words = (text) => [...scan(text).blocks].sort((x, y) => x.innerStart - y.innerStart).map((block) => normalForm(text.slice(block.innerStart, block.innerEnd), { trim: true }));
  assert.deepEqual(words(mine), words(receipt.text), "the same words in every block");
}
function change(md, act, expected, label) {
  const s = studio(md);
  act(s);
  const out = s.commit();
  assert.ok(!out.written.refused, `${label}: written (${JSON.stringify(out.written.refused)})`);
  agrees(out);
  assert.equal(out.written.file, expected, label);
  return out.written.file;
}
const textAfter = (host, words) => {
  const walker = host.ownerDocument.createTreeWalker(host, 4);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.data.includes(words) && !node.parentElement.closest("[data-ge-atom], .doc-math-inline")) return node;
  throw new Error(`no text node with ${words}`);
};

{
  const LINE = "这一行有一个 $0.28 到 $0.20 的价钱，不是公式；这个才是公式：$E=mc^2$。\n";
  // A word changed in the user's line: that word alone; the prices words, the formula a formula.
  const edited = change(LINE, (s) => { const node = textAfter(s.host("价钱"), "价钱"); node.data = node.data.replace("价钱", "价格"); }, LINE.replace("价钱", "价格"), "a word of the user's line");
  assert.equal(shape(edited), shape(LINE).replace("价钱", "价格"));
  // Typed words with prices: as typed, no escape (they read as words by the rule).
  change("段落。\n", (s) => { s.host("段落").textContent = "价格是$5和$10，从 $0.28 降到 $0.20"; }, "价格是$5和$10，从 $0.28 降到 $0.20\n", "typed prices: as typed");
  // A typed price's $ that Pandoc's rule would pair with a later $ (WB-1): escaped, so that other readers read it as words too.
  change("段落。\n", (s) => { s.host("段落").textContent = "价格$5，公式$x"; }, "价格\\$5，公式$x\n", "a price and a $ that Pandoc's rule pairs with it: the price's escaped");
  change("段落。\n", (s) => { s.host("段落").textContent = "单价$5，单位$m"; }, "单价\\$5，单位$m\n", "WB-1: 单价$5，单位$m typed");
  // The user's line typed anew before a new formula (WB-1): each price's $ that Pandoc's rule would pair escaped, the last
  // first (with \$0.20 escaped, $0.28 would pair with the formula's $), so that Pandoc's rule alone reads it as Gallery does.
  for (const [typed, tex, written] of [["这一行有一个 $0.28 到 $0.20 的价钱，不是公式；这个才是公式：", "E=mc^2", "这一行有一个 \\$0.28 到 \\$0.20 的价钱，不是公式；这个才是公式：$E=mc^2$。\n"], ["价格$5，公式", "x", "价格\\$5，公式$x$。\n"]]) {
    const before = view("段落。\n", { doc: "abcd1234", name: "note.md" });
    const result = before.text.replace("段落。", `${typed}<span class="doc-math-inline">\\(${tex}\\)</span>。`);
    const out = put("段落。\n", before, result);
    assert.equal(out.file, written, `WB-1: ${typed} typed before a new formula: the prices' $ escaped`);
    assert.equal(shape(out.file), `${typed}⟦${tex}⟧。`);
    const opens = [...out.file.matchAll(/(?<!\\)\$/g)].map((match) => inlineFormulaAt(out.file, match.index, { plain: true })?.tex ?? null);
    assert.deepEqual(opens.filter(Boolean), [tex], "Pandoc's rule alone: the formula, and nothing else");
  }
  // A typed lone ~ or * beside Chinese punctuation (R1): words, as typed.
  change("段落。\n", (s) => { s.host("段落").textContent = "预计耗时：~3 小时，成本：~5 元。"; }, "预计耗时：~3 小时，成本：~5 元。\n", "R1: typed ~ for about: as typed");
  // Typed words that would read as a formula: escaped, read back as typed.
  const typed = change("段落。\n", (s) => { s.host("段落").textContent = "写成 $x$ 就是公式"; }, "写成 \\$x\\$ 就是公式\n", "a typed $x$: escaped");
  assert.equal(shape(typed), "写成 $x$ 就是公式");
  // A formula of the file's that starts with a digit, a letter typed after it: still the formula, as written (RD-1).
  const digit = change("公式 $2$。\n", (s) => { const node = textAfter(s.host("公式"), "。"); node.data = "x。"; }, "公式 $2$x。\n", "a letter typed after $2$");
  assert.equal(shape(digit), "公式 ⟦2⟧x。");
  const one = change("公式 $x$ 后\n", (s) => { const node = textAfter(s.host("公式"), "后"); node.data = "1后"; }, "公式 $$x$$1后\n", "a digit typed after $x$");
  assert.equal(shape(one), "公式 ⟦x⟧1后");
  // A new formula (the engine's result as the page's formula makes it) before a digit, before 。, starting with a digit before a letter.
  for (const [after, tex, expected] of [["2", "x", "面积$$x$$2\n"], ["。", "x", "面积$x$。\n"], ["m", "2", "面积$2$m\n"], ["m", "x", "面积$x$m\n"], ["m", "10^3", "面积$10^3$m\n"]]) {
    const before = view("面积。\n", { doc: "abcd1234", name: "note.md" });
    const result = before.text.replace("面积。", `面积<span class="doc-math-inline">\\(${tex}\\)</span>${after}`);
    const written = put("面积。\n", before, result);
    assert.equal(written.file, expected, `a new formula ${tex} before ${after}`);
    assert.equal(shape(written.file), `面积⟦${tex}⟧${after}`);
  }
}

{
  // A file's bold by the amendment: kept as written when the words beside it change.
  change("**粗体。**接着说\n", (s) => { const node = textAfter(s.host("接着"), "接着"); node.data = "然后说"; }, "**粗体。**然后说\n", "a word after **粗体。** changed");
  change("**“引号”**后面\n", (s) => { const node = textAfter(s.host("引号"), "引号"); node.data = "“引文”"; }, "**“引文”**后面\n", "a word in **“引号”** changed");
  change("前面**粗体。**后面\n", (s) => { s.host("前面").innerHTML = "以前<strong>粗体。</strong>之后"; }, "以前**粗体。**之后\n", "the words on both sides changed: the marks as written");
  // A new bold where CommonMark (GitHub) would not read **: its HTML tags, as ever.
  change("注意请看这里。\n", (s) => { s.host("注意").innerHTML = "<strong>注意：</strong>请看这里。"; }, "<strong>注意：</strong>请看这里。\n", "a new bold beside ：: <strong>");
  change("注意请看这里。\n", (s) => { s.host("注意").innerHTML = "<strong>注意</strong>请看这里。"; }, "**注意**请看这里。\n", "where ** holds by both, **");
  // Typed lone stars beside “”: words by CommonMark's rule (R1), as typed; a typed pair of ** the amendment would read: escaped.
  const stars = change("段落。\n", (s) => { s.host("段落").textContent = "价格*“特价”*后面"; }, "价格*“特价”*后面\n", "typed *“特价”*: as typed");
  assert.equal(shape(stars), "价格*“特价”*后面");
  const doubles = change("段落。\n", (s) => { s.host("段落").textContent = "价格**“特价”**后面"; }, "价格\\*\\*“特价”\\*\\*后面\n", "typed **“特价”**: escaped");
  assert.equal(shape(doubles), "价格**“特价”**后面");
  // A bold of the file's that GitHub reads (CommonMark's rule), a ： or : typed at its end (WB-2): its marks no longer hold by
  // CommonMark's rule, so its HTML tags, as a new bold's; one that held by the amendment alone stays (above).
  for (const [md, typed, expected] of [["**注意**内容在这里\n", "：", "<strong>注意：</strong>内容在这里\n"], ["这是**重点**后面\n", "。", "这是<strong>重点。</strong>后面\n"], ["**Note**说明\n", ":", "<strong>Note:</strong>说明\n"]]) {
    change(md, (s) => { s.host(md.replace(/\*/g, "").slice(0, 2)).querySelector("strong").firstChild.data += typed; }, expected, `WB-2: ${typed} typed at the end of ${md.trim()}`);
  }
  change("**注意**内容\n", (s) => { s.host("注意").querySelector("strong").firstChild.data += "事项"; }, "**注意事项**内容\n", "a word typed in GitHub's bold: ** as written");
  change("段落。\n", (s) => { s.host("段落").textContent = "2 * 3 = 6"; }, "2 * 3 = 6\n", "a star between spaces: as typed");
}

console.log(`Markdown syntax: ${FORMULAS.length} formula cases, ${EMPHASIS.length} emphasis cases and ${VAULT.length} of a vault's marks read as the rules say (a vault's as Obsidian reads them), written back unchanged and as changed.`);
