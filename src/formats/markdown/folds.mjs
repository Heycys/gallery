import { BODY_END, QUOTE_READ, mayHoldFolds as foldsIn, scanFolds as scanAll } from "../../shared/markdown-folds.mjs";

// A Markdown file's folds (`<details>`) in every spelling, and its `<aside>`s, for the tree of its page (parse.mjs foldedTree): the scan
// that finds their tags and where a blank line is read in is src/shared/markdown-folds.mjs's (the header there says how a fold is read);
// here what that scan said is checked against the tree micromark made of the text read, and the tree's ranges put back to the file's. So too the
// containers between two lines of colons (`::: tip 标题` … `:::`: src/shared/markdown-forms.mjs), whose two lines each come out as a paragraph, and
// those whose blocks stand in under their opening (`!!! note "标题"`), which comes out as one, the comment read in at the body's end (BODY_END) as HTML.

export { colonLine, foldsBox, isBoxName, markLine, mayHoldBoxes, mayHoldMarks, openingLine } from "../../shared/markdown-forms.mjs";
export { BODY_END, cutText, headAt, LAYOUT_TAG, layoutAlone, openIn, summaryAt } from "../../shared/markdown-folds.mjs";
/** Whether a file's text may hold a fold or an <aside>, and its scan for them (src/shared/markdown-folds.mjs scanFolds; `asides: false`: for its folds alone). */
export const mayHoldFolds = (md) => foldsIn(md) || /<\/aside\s*>/i.test(md);
export const scanFolds = (md, options) => scanAll(md, { asides: true, ...options });

/**
 * Whether every tag of `scan` (scanFolds') came out of the text read (`cut`, cutText's) as an HTML block of its own in `tree`, and no
 * tag taken for words or code as HTML between blocks: true, or false with `said` and `split` told what is so (scanFolds' options).
 * Each tag's node gets what it is (`node.fold`: { kind, indent, quotes }). And whether the two lines of each container of colons (`scan.boxes`)
 * came out as paragraphs of their own in one box, its title words whole (titleIn): its opening's node gets it (`node.box`: { close (its
 * closing's node), and of its opening line, places in the file: at, end, name, word, nameAt, title, brackets, titleAt, braces, open, openAt; of one
 * whose blocks stand in under it its form, its mark and indent, how many columns }).
 */
export function settle(tree, scan, cut, said, split) {
  const blocks = [];
  const lines = new Map(); // where each line of a container starts in the text read -> { end, node, among }
  const order = scan.boxes?.some((box) => box.close.cut) ? new Map(scan.cuts.map((each, index) => [each, index])) : null;
  // (Where a container's closing is in the text read: a body's end, in what was put in there.)
  const closingAt = (box) => (box.close.cut ? cut.places[order.get(box.close.cut)] + box.close.cut.text.length - BODY_END.length : cut.to(box.close.at));
  for (const box of scan.boxes ?? []) {
    lines.set(cut.to(box.at), { end: cut.to(box.end, true), node: null, among: null });
    lines.set(closingAt(box), box.close.cut ? { end: closingAt(box) + BODY_END.length, html: true, node: null, among: null } : { end: cut.to(box.close.end, true), node: null, among: null });
  }
  const stack = [tree];
  while (stack.length) {
    const node = stack.pop();
    if (node.type === "html") {
      if (node.position) blocks.push(node);
      continue;
    }
    if (!node.children || node.type === "paragraph" || node.type === "heading" || node.type === "table") continue;
    for (let index = node.children.length - 1; index >= 0; index--) {
      const child = node.children[index];
      const line = lines.size && child.position && (child.type === "paragraph" || child.type === "html") ? lines.get(child.position.start.offset) : null;
      if (line && (child.type === "html") === Boolean(line.html) && child.position.end.offset >= line.end && !cut.text.slice(line.end, child.position.end.offset).trim()) [line.node, line.among] = [child, node];
      stack.push(child);
    }
  }
  blocks.sort((a, b) => a.position.start.offset - b.position.start.offset);
  let sound = true;
  for (const each of scan.boxes ?? []) {
    const { at, says, close } = each;
    const [opening, closing] = [lines.get(cut.to(at)), lines.get(closingAt(each))];
    const place = (range) => range && [at + range[0], at + range[1]];
    const box = { close: closing.node, at, end: at + says.end, name: says.name, word: says.word, nameAt: place(says.nameAt), title: place(says.title), brackets: says.brackets, titleAt: at + says.titleAt, braces: place(says.braces), open: says.open, openAt: place(says.openAt) };
    if (says.form) Object.assign(box, { form: says.form, mark: says.mark, indent: each.indent });
    if (opening.node && closing.node && opening.among === closing.among && titleIn(cut.text, opening.node, box, cut.to(at) - at)) {
      opening.node.box = box;
      if (says.form && says.brackets) quotesBack(opening.node, says.title[0] - 1);
    } else {
      for (const line of [at, close.at]) said.set(line, false);
      sound = false;
    }
  }
  let at = 0;
  const holding = (offset) => {
    while (at < blocks.length && blocks[at].position.end.offset <= offset) at++;
    return at < blocks.length && blocks[at].position.start.offset <= offset ? blocks[at] : null;
  };
  for (const tag of scan.tags) {
    const [start, end] = [cut.to(tag.at), cut.to(tag.end, true)];
    const node = holding(start);
    if (!node) {
      said.set(tag.at, false);
      sound = false;
    } else if (cut.text.slice(node.position.start.offset, start).trim()) {
      if (split.has(tag.at)) said.set(tag.at, false);
      split.add(tag.at);
      sound = false;
    } else if (node.position.end.offset < end || cut.text.slice(end, node.position.end.offset).trim()) {
      said.set(tag.at, false);
      sound = false;
    } else node.fold = { kind: tag.kind, indent: tag.indent, quotes: tag.quotes };
  }
  at = 0;
  for (const place of [...scan.passed].sort((a, b) => a - b)) {
    if (said.has(place)) continue;
    const start = cut.to(place);
    const node = holding(start);
    // (One in a comment, a script or another element's HTML stays that HTML's.)
    if (node && !cut.text.slice(node.position.start.offset, start).trim()) {
      said.set(place, true);
      sound = false;
    }
  }
  return sound;
}

// The quotes around the title of `!!! note "标题"` read as another mark (QUOTE_READ) put back in its line's words: at `index` of the first of them, and the last.
function quotesBack({ children }, index) {
  const [first, last] = [children[0], children.at(-1)];
  if (first.value[index] === QUOTE_READ) first.value = `${first.value.slice(0, index)}"${first.value.slice(index + 1)}`;
  if (last.value.endsWith(QUOTE_READ)) last.value = `${last.value.slice(0, -1)}"`;
}

/** What an opening's node says of its container (settle's `node.box`) with each of its places `delta` further on in the file. */
export function shiftedBox(box, delta) {
  const place = (range) => range && [range[0] + delta, range[1] + delta];
  return { ...box, at: box.at + delta, end: box.end + delta, nameAt: place(box.nameAt), title: place(box.title), titleAt: box.titleAt + delta, braces: place(box.braces), openAt: place(box.openAt) };
}

/**
 * The words of a container's title among the nodes of its opening's paragraph `node` (`box`: settle's; `md` the text the nodes' ranges are in,
 * `over` how much further on a place is there than in the file): its nodes, the first and the last without what stands around them
 * (`::: tip `, `]{.x}`); none for no title; or null where another node runs over their edge (`:::tip[甲]` whose `[甲]` is a link's name, say).
 */
export function titleIn(md, node, box, over = 0) {
  const [start, end] = box.title ?? [box.end, box.end];
  const lead = md.slice(box.at + over, start + over);
  const tail = md.slice(end + over, box.end + over);
  const kids = [...node.children];
  const [first, last] = [kids[0], kids.at(-1)];
  if (start === end) return kids.length === 1 && first.type === "text" && first.value === md.slice(box.at + over, box.end + over) ? [] : null; // (a paragraph's node leaves out the space that keeps its place)
  if (first?.type !== "text" || !first.value.startsWith(lead)) return null;
  if (tail && (last.type !== "text" || !last.value.endsWith(tail))) return null;
  const cutTo = (each, from, to, position) => ({ type: "text", value: each.value.slice(from, to), position });
  if (kids.length === 1) return [cutTo(first, lead.length, first.value.length - tail.length, { start: { offset: start + over }, end: { offset: end + over } })];
  if (first.value.length > lead.length) kids[0] = cutTo(first, lead.length, first.value.length, { start: { offset: start + over }, end: first.position?.end });
  else kids.shift();
  if (tail && last.value.length > tail.length) kids[kids.length - 1] = cutTo(last, 0, last.value.length - tail.length, { start: last.position?.start, end: { offset: end + over } });
  else if (tail) kids.pop();
  return kids;
}

/** The ranges of `tree`'s nodes (read of `cut`'s text) put back to where they are in the file. */
export function placed(tree, cut) {
  const stack = [tree];
  while (stack.length) {
    const node = stack.pop();
    if (node.position) {
      const { start, end } = node.position;
      node.position = { start: { ...start, offset: cut.back(start.offset) }, end: { ...end, offset: cut.back(end.offset, true) } };
      if (node.position.end.offset < node.position.start.offset) node.position.end.offset = node.position.start.offset;
    }
    // (A task whose words are a fold alone, `- [ ] <details>`: its box, which GFM reads only before words of its line.)
    if (node.type === "listItem" && node.checked === null && node.children[1]?.fold?.kind === "open") {
      const box = node.children[0].type === "paragraph" && node.children[0].children.length === 1 ? /^\[([ xX])\]$/.exec(node.children[0].children[0].value ?? "") : null;
      if (box) {
        node.checked = box[1] !== " ";
        node.children.shift();
      }
    }
    if (node.children) for (const child of node.children) stack.push(child);
  }
}
