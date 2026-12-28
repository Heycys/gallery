import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { colonLine, foldsBox, markLine, mayHoldBoxes } from "../../src/shared/markdown-forms.mjs";
import { cutText, scanFolds } from "../../src/shared/markdown-folds.mjs";
import { colonBoxes, foldBreaks, parseMarkdown } from "../../src/formats/markdown/parse.mjs";

// The containers between two lines of colons (`::: tip 标题` … `:::`; docs/folders.md "A container's spellings"): what one line says
// (src/shared/markdown-forms.mjs), which opening a closing goes with and what is none (src/shared/markdown-folds.mjs, `boxes`), and that a
// file of thousands of them, closed or not, is read in as many steps as it has lines; and the same of those whose blocks stand four columns in
// under their opening (`!!! note "标题"`, `??? note`). How the page shows them and what an edit writes:
// tests/unit/markdown-containers.mjs.

// ---------- one line ----------
{
  const of = (text) => {
    const says = colonLine(text);
    if (!says) return null;
    if (says.kind !== "open") return says.kind;
    const place = (range) => (range ? text.slice(...range) : null);
    return [says.name, place(says.title), ...(says.brackets ? ["[]"] : []), ...(says.braces ? [place(says.braces)] : []), ...(says.open ? ["open"] : [])];
  };
  for (const [text, expected] of [
    [":::", "close"], [":::::  ", "close"], ["::", null], ["正文 ::: tip", null],
    ["::: tip", ["tip", null]], [":::tip", ["tip", null]], ["::: tip 标题", ["tip", "标题"]], [":::tip 标题  ", ["tip", "标题"]], ["::: TIP 标题", ["tip", "标题"]], ["::::: danger 停", ["danger", "停"]],
    [":::note[标题]", ["note", "标题", "[]"]], [":::note[甲 [乙](b.md) 丙]{.x}", ["note", "甲 [乙](b.md) 丙", "[]", "{.x}"]], [":::note[]", ["note", "", "[]"]], [":::note[ ]", ["note", "", "[]"]], [":::note[ 标 题 ]", ["note", "标 题", "[]"]], [":::note[甲\\]乙]", ["note", "甲\\]乙", "[]"]],
    ["::: details 点我 {open}", ["details", "点我", "{open}", "open"]], [":::spoiler 看 {state=\"open\"}", ["spoiler", "看", "{state=\"open\"}", "open"]], [":::details{open}", ["details", null, "{open}", "open"]], ["::: details {.a open #b}", ["details", null, "{.a open #b}", "open"]],
    ["::: warning 小心 {#id .c k=v}", ["warning", "小心", "{#id .c k=v}"]],
    // (Braces that are no attributes are the author's words, and so are those that would hide a title.)
    ["::: tip 用 {name} 占位", ["tip", "用 {name} 占位"]], ["::: tip 用 {name}", ["tip", "用 {name}"]], ['::: tip {title="藏着"}', ["tip", '{title="藏着"}']], ["::: tip 写 \\{.x}", ["tip", "写 \\{.x}"]],
    // (The place of a title whose words were taken out.)
    ["::: tip ", ["tip", ""]], ["::: tip  ", ["tip", null]], ["::: tip  {.x}", ["tip", "", "{.x}"]], ["::: tip {.x}", ["tip", null, "{.x}"]],
    [":::tips 语雀", ["tip", "语雀"]], ["::: faq", ["faq", null]],
    // Of no name of the list.
    ["::: code-group", [null, null]], ["::: raw", [null, null]], ["::: columns", [null, null]], [":::{note}", [null, null]], ["::: {.class}", [null, null]], ["::: tipping 甲", [null, null]], ["::: tip-box", [null, null]], [":::note标题", [null, null]], [":::note[没关", [null, null]], [":::note[甲] 乙", [null, null]], ["::: 注意", [null, null]],
    // Of one line, or a closing named so: neither opens nor closes any.
    [':::image source="a.png":::', "alone"], [":::row:::", "alone"], [":::row-end:::", "alone"], ["::: moniker-end", "alone"],
  ]) assert.deepEqual(of(text), expected, JSON.stringify(text));
  assert.deepEqual(["details", "spoiler", "tip"].map((name) => foldsBox({ name })), [true, true, false]);
  assert.ok(mayHoldBoxes("甲\n  > :::  note\n"));
  for (const text of ["", "::: code-group\n:::\n", "a::b", "::", ":::", "::: 注意\n:::", "::: notes\n:::"]) assert.ok(!mayHoldBoxes(text), text);
}

// An opening by its indentation: its mark, its type, its title, whether it is open; where a title of none goes.
{
  const of = (text) => {
    const says = markLine(text);
    return says && [says.mark, says.name, says.title && text.slice(...says.title), text.slice(0, says.titleAt), foldsBox(says), says.open];
  };
  for (const [text, expected] of [
    ["!!! note", ["!!!", "note", null, "!!! note", false, false]], ['!!! Note "标题"  ', ["!!!", "note", "标题", "!!! Note", false, false]], ['!!! note ""', ["!!!", "note", "", "!!! note", false, false]],
    ['!!! info inline end "标 题"', ["!!!", "info", "标 题", "!!! info inline end", false, false]], ["!!! my-type", ["!!!", "my-type", null, "!!! my-type", false, false]], ['!!! note "说"好""', ["!!!", "note", '说"好"', "!!! note", false, false]],
    ["??? note", ["???", "note", null, "??? note", true, false]], ['???+ note "标题"', ["???+", "note", "标题", "???+ note", true, true]], ['??? "标题"', ["???", "", "标题", "??? ", true, false]],
    ['!!! "标题"', null], ["!!!note", null], ["!!! 注意", null], ['!!! note "标题" 后', null], ['!!! note inline "标题" 后', null], ['!!! note "标题', null], ['!!! note "', null], ['!!! note"标题"', null], ["!!! note.", null], ["!!!! note", null], ["???? note", null], ["??? 不会吧", null], ["!!!", null], ["正文 !!! note", null],
    // The quotes forgotten: the words after the type are the title, but for those that say where such a one stands.
    ["!!! note 标题", ["!!!", "note", "标题", "!!! note ", false, false]], ["!!! tip Use this command", ["!!!", "tip", "Use this command", "!!! tip ", false, false]],
    ['??? question  How do I "install" it?  ', ["???", "question", 'How do I "install" it?', "??? question  ", true, false]],
    ["!!! tip inline end Use this", ["!!!", "tip", "Use this", "!!! tip inline end ", false, false]], ["!!! tip annotate Use this", ["!!!", "tip", "Use this", "!!! tip annotate ", false, false]],
    ["!!! tip inline end", ["!!!", "tip", null, "!!! tip inline end", false, false]], ["!!! tip annotate", ["!!!", "tip", null, "!!! tip annotate", false, false]],
    ["!!! tip end of story", ["!!!", "tip", "end of story", "!!! tip ", false, false]], ["!!! tip Inline code", ["!!!", "tip", "Inline code", "!!! tip ", false, false]],
    ['!!! danger highlight blink "标题"', ["!!!", "danger", "标题", "!!! danger highlight blink", false, false]],
    ["???+ How do I install it", ["???+", "", "How do I install it", "???+ ", true, true]], ["??? my-type", ["???", "my-type", null, "??? my-type", true, false]],
  ]) assert.deepEqual(of(text), expected, JSON.stringify(text));
  assert.deepEqual(["!!! note 标题", '!!! note "标题"', "!!! note"].map((text) => markLine(text).brackets), [false, true, false]);
  assert.ok(mayHoldBoxes("甲\n  > ???+  note\n"));
  for (const text of ["真的吗??? 不会吧!!!\n", "!!!\n???\n", "a!!!b"]) assert.ok(!mayHoldBoxes(text), text);
}

// ---------- which goes with which ----------
// Each container read as its opening's line, and its closing's number of line; what is none by its kind and line.
const lineOf = (md, at) => md.slice(0, at).split("\n").length;
const read = (md) => {
  const { boxes, loose } = scanFolds(md, { boxes: true });
  return [...boxes.map((box) => `${lineOf(md, box.at)}-${lineOf(md, box.close.at)}`), ...loose.map((each) => `${each.kind} ${lineOf(md, each.at)}`)].join(", ");
};
{
  for (const [md, expected, why] of [
    ["::: tip\n甲\n:::\n", "1-3", "one"],
    ["前\n::: tip\n甲\n:::\n后\n", "2-4", "right under words and right above them"],
    [":::: tip\n::: note\n甲\n:::\n::::\n", "1-5, 2-4", "more colons around fewer"],
    ["::: tip\n::: note\n甲\n:::\n:::\n", "1-5, 2-4", "as many colons: the nearest first"],
    ["::: tip\n:::: note\n甲\n::::\n:::\n", "1-5, 2-4", "fewer colons around more"],
    ["::: tip\n甲\n:::::\n", "1-3", "a longer closing"],
    [":::: tip\n甲\n:::\n", "unclosed 1, lone 3", "a shorter one closes nothing"],
    ["::: tip\n::: raw\n甲\n:::\n:::\n", "1-5, unknown 2", "a container not read has its own closing"],
    ["::: tip\n甲\n", "unclosed 1", "none closing it"],
    ["甲\n:::\n", "lone 2", "a closing of none"],
    [":::: tip\n::: note\n甲\n::::\n", "1-4, unclosed 2", "one left open in another"],
    ["```md\n::: tip\n:::\n```\n", "", "in code"],
    ["::: tip\n```md\n:::\n```\n:::\n", "1-5", "code in one"],
    ["    ::: tip\n    甲\n    :::\n", "", "in code written by its indentation"],
    ["> ::: tip\n> 甲\n> :::\n", "1-3", "in a quote"],
    ["> ::: tip\n> 甲\n\n:::\n", "unclosed 1, lone 4", "never out of its quote"],
    ["- ::: tip\n  甲\n  :::\n- 乙\n", "1-3", "in an item"],
    ["- ::: tip\n  甲\n- :::\n", "unclosed 1, lone 3", "never from one item to the next"],
    ["::: tip\n- 甲\n- 乙\n:::\n", "1-4", "a list in one, its closing right under it"],
    ["::: tip\n- 甲\n- 乙\n  :::\n", "1-4", "in under the last item, as Prettier writes it"],
    ["::: tip\n1. 甲\n    - 乙\n\n      :::\n", "unclosed 1, lone 5", "not in by more than three"],
    ["::: tip\n- ::: note\n  甲\n  :::\n  :::\n", "1-5, 2-4", "the item's own first"],
    ["::: tip\n- 甲\n- :::\n:::\n", "1-4, lone 3", "never one an item starts with"],
    ["::: tip\n<img src=\"a.png\">\n:::\n", "1-3", "HTML in one, its closing right under it"],
    ["<div>\n::: tip\n甲\n:::\n</div>\n", "", "in a block of HTML"],
    ["<!--\n::: tip\n甲\n:::\n-->\n", "", "in a comment"],
    ["<details>\n<summary>折</summary>\n\n::: tip\n甲\n:::\n\n</details>\n", "4-6", "in a fold"],
    ["::: tip\n<details>\n<summary>折</summary>\n里\n</details>\n:::\n", "1-6", "a fold in one"],
    ["::: tip\n<details><summary>折</summary>\n:::\n</details>\n", "unclosed 1, lone 3", "crossed with a fold: the fold stands"],
    [":::image a.png:::\n::: tip\n:::row:::\n甲\n:::\n", "2-5", "containers of one line between"],
  ]) assert.equal(read(md), expected, why);
  // Twenty deep: sixteen of them containers, those past them the words they are.
  const deep = `${"::: tip\n".repeat(20)}甲\n${":::\n".repeat(20)}`;
  assert.equal(scanFolds(deep, { boxes: true }).boxes.length, 16);
  assert.equal(scanFolds(deep, { boxes: true }).loose.filter((each) => each.kind === "deep").length, 4);
  assert.equal(parseMarkdown(deep).tree.children.filter((node) => node.box).length > 0, true, "read, however deep");
  // Not asked for (Markdown text pasted), none is looked for.
  assert.deepEqual(scanFolds("::: tip\n甲\n:::\n").boxes, []);
}

// By its indentation: its body the lines four columns in under it, to the last of them.
{
  for (const [md, expected, why] of [
    ["!!! note\n    甲\n乙\n", "1-2", "one, words right under it"],
    ["!!! note\n\n    甲\n\n    乙\n\n丙\n", "1-5", "blank lines in it, none after it its own"],
    ["!!! note\n    甲\n   乙\n", "1-2", "three columns are not in it"],
    ["  !!! note\n    甲\n", "1-2", "in a little itself: four from its container do"],
    ["!!! note\n甲\n", "flat 1", "no line in under it"],
    ["!!! note\n", "flat 1", "nor any line"],
    ["!!! wow\n甲\n", "", "a word of no type: said nothing of"],
    ['!!! wow "标"\n甲\n', "flat 1", "but one with a title"],
    ["!!! note\n    ??? tip\n        甲\n    乙\n", "1-4, 2-3", "one in another"],
    ["!!! note\n    ??? tip\n    甲\n", "1-3, flat 2", "one in another of no body"],
    ["!!! note\n    甲\n!!! note\n    乙\n", "1-2, 3-4", "one right after another"],
    ["- 甲\n\n    !!! note\n        乙\n- 丙\n", "3-4", "in an item: from where it stands"],
    ["- !!! note\n      甲\n- 乙\n", "1-2", "an item's first"],
    ["> !!! note\n>     甲\n>\n> 乙\n", "1-2", "in a quote"],
    ["```\n!!! note\n    甲\n```\n", "", "in code"],
    ["!!! note\n    ```\n    甲\n乙\n```\n", "1-3", "code in one ends with it"],
    ["::: tip\n!!! note\n    甲\n:::\n", "1-4, 2-3", "in one of colons"],
    ["!!! note\n    ::: tip\n    甲\n    :::\n", "1-4, 2-4", "and round one"],
    ["!!! note\n    ::: tip\n    甲\n:::\n", "1-3, unclosed 2, lone 4", "crossed with one: the indentation says"],
    ["<details><summary>折</summary>\n!!! note\n    甲\n    </details>\n", "2-3", "a fold's closing in as far as it ends it"],
  ]) assert.equal(read(md), expected, why);
  const deep = Array.from({ length: 20 }, (_, at) => `${"    ".repeat(at)}!!! tip\n`).join("") + `${"    ".repeat(20)}甲\n`;
  assert.equal(scanFolds(deep, { boxes: true }).boxes.length, 16);
  // The text read: the columns of its lines off, blank lines of code too, what a tab spans past them spaces, a comment where it ends.
  for (const [md, expected] of [
    ["前\n!!! note\n    甲\n    - 乙\n- 后\n", "前\n\n!!! note\n\n甲\n- 乙\n\n<!---->\n- 后\n"],
    ["!!! note\n\t甲\n\n\t\t码\n", "!!! note\n\n甲\n\n\t码\n\n<!---->\n"],
    ["- 甲\n\n  !!! note\n\t\t乙\n", "- 甲\n\n  !!! note\n\n    乙\n\n  <!---->\n"],
    ["> !!! note\r\n>     ```\r\n>     甲\r\n>         \r\n>     ```\r\n", "> !!! note\r\n>\r\n> ```\r\n> 甲\r\n>     \r\n> ```\r\n>\r\n> <!---->\r\n"],
    ["!!! note\n    ??? tip\n        甲\n    乙\n", "!!! note\n\n\n??? tip\n\n甲\n\n<!---->\n乙\n\n<!---->\n"],
  ]) assert.equal(cutText(md, scanFolds(md, { boxes: true, eol: md.includes("\r\n") ? "\r\n" : "\n" }).cuts).text, expected, md);
  // A fold in one that an edit gives its blank lines: with the columns of its lines.
  const compact = "!!! note\n    <details><summary>折</summary>甲</details>\n";
  assert.deepEqual(foldBreaks(compact).map((cut) => cut.text), ["\n\n    ", "\n\n    "]);
}

// ---------- the text read: a blank line on either side of the two lines, none ever written ----------
{
  const md = "前\n::: tip 标\n甲\n:::\n后\n";
  assert.equal(cutText(md, scanFolds(md, { boxes: true }).cuts).text, "前\n\n::: tip 标\n\n甲\n\n:::\n\n后\n");
  assert.deepEqual(foldBreaks(md), [], "no blank line an edit would write");
  const quoted = "> 前\r\n> ::: tip\r\n> 甲\r\n> :::\r\n";
  assert.equal(cutText(quoted, scanFolds(quoted, { boxes: true, eol: "\r\n" }).cuts).text, "> 前\r\n>\r\n> ::: tip\r\n>\r\n> 甲\r\n>\r\n> :::\r\n");
  const { boxes, loose } = colonBoxes("::: raw\n甲\n:::\n");
  assert.deepEqual([boxes, loose.map(({ kind, word }) => [kind, word])], [[], [["unknown", "raw"]]], "of names not read alone, for the check of a file");
}

// ---------- as many steps as lines ----------
// (No clock: how much of the text the reading of one line looks at, counted by the characters taken out of it.)
{
  const taken = (text) => {
    let count = 0;
    const own = String.prototype.slice;
    String.prototype.slice = function slice(...args) {
      const out = own.apply(this, args);
      if (this.length === text.length) count += out.length;
      return out;
    };
    try {
      scanFolds(text, { boxes: true });
    } finally {
      String.prototype.slice = own;
    }
    return count;
  };
  for (const [label, make] of [
    ["openings never closed", (n) => "::: tip 标题\n".repeat(n)],
    ["closings of none", (n) => ":::\n".repeat(n)],
    ["openings, then closings", (n) => "::: tip\n".repeat(n) + ":::\n".repeat(n)],
    ["containers side by side", (n) => "::: tip\n甲\n:::\n".repeat(n)],
    ["one line of colons", (n) => `${":".repeat(n * 8)}\n`],
    ["openings of no body", (n) => "!!! tip\n".repeat(n)],
    ["openings of no body, blank lines after each", (n) => "!!! tip\n\n\n".repeat(n)],
    ["bodies side by side", (n) => "!!! tip\n    甲\n".repeat(n)],
    ["one long body", (n) => `!!! tip\n${"    甲\n".repeat(n)}`],
    ["sixteen in each other, over and over", (n) => (Array.from({ length: 16 }, (_, at) => `${"    ".repeat(at)}!!! tip\n`).join("") + `${"    ".repeat(16)}甲\n`).repeat(n / 100)],
  ]) {
    const [one, two] = [taken(make(5000)), taken(make(10_000))];
    assert.ok(two <= one * 2.2 + 100, `${label}: ${one} characters looked at in 5,000 lines, ${two} in 10,000`);
  }
  const many = scanFolds("::: tip\n".repeat(10_000), { boxes: true });
  assert.deepEqual([many.boxes.length, many.loose.length], [0, 10_000], "ten thousand of no closing: each the words it is");
}
console.log("markdown regions tests passed");
