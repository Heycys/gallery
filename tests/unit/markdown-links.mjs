import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { captureLayout, mergeWithPrevious, prepareBlock, splitBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";
import { sameWords } from "../../src/formats/markdown/verify.mjs";
import { removeUnit } from "./page-harness.mjs";

// The links of a Markdown write (src/formats/markdown/verify.mjs sameLinks; docs/folders.md "Writing back"): the check
// compares each link of a block the write touched by the words it covers and its address, not the block's words alone.
// A bare address (GFM's autolink literal) runs on into whatever follows it up to a space: a join, words typed or pasted
// against it, give the file an address the page never had, which the words alone do not show (the same words, the link
// over more of them). The check fails such a writing and put writes the address a step further (<…>, or [words](address)
// for www. and e-mail ones); the engine's link is the file's. MF-6's corpus probe found it (@types/d3-axis/README.md: a
// paragraph ending in a bare address and a period, joined to the heading after it).

const options = { doc: "abcd1234", name: "note.md" };
// The sample address; the endings a reader's typing run on to it (- _ x) are joined on to it, so each sample stays an example.com one.
const MAIL = "a@b.example.com";
const seal = (source) => hashOf(`test:${source}`);

// A page on the view of a .md (as tests/unit/markdown-put.mjs has one), its commits written back by put; reopened on
// the file written before another change, as markdown-put's G3 and the corpus probe do.
let lastStudio = null;
function studio(md) {
  lastStudio?.window?.close(); // jsdom keeps every window it made until closed
  const state = { md, removed: new Map() };
  lastStudio = state;
  state.reopen = () => {
    state.view = view(state.md, options);
    const { html, map } = instrument(state.view.text);
    state.window?.close();
    state.window = new JSDOM(html).window;
    const { document } = state.window;
    const baselines = new Map();
    for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
    let layout = captureLayout(document, map);
    state.document = document;
    state.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
    state.opening = state.view.text;
    return state;
  };
  state.commit = () => {
    const built = state.commits.build();
    assert.ok(built, "something to commit");
    const receipt = commitEdits({ current: state.view.text, ...built.request, opening: state.opening, seal });
    const written = put(state.md, state.view, receipt.text, { removed: state.removed });
    if (!written.refused) {
      state.md = written.file;
      state.view = written.view;
    }
    return { receipt, written };
  };
  state.host = (words) => [...state.document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes(words));
  return state.reopen();
}

// Every text block's words with the formats and the link (its address) each is in, as the page would write them.
const blocksOf = (text) => [...scan(text).blocks].sort((x, y) => x.innerStart - y.innerStart)
  .map((block) => normalForm(text.slice(block.innerStart, block.innerEnd), { trim: block.kind !== "code" && block.kind !== "tex" }));
const linksOf = (text) => [...new JSDOM(text).window.document.querySelectorAll("main a")].map((a) => [a.textContent, a.getAttribute("href")]);

// A change through the page written: the file as `expected`, its view the file's, and the new file read again has the
// links the engine has, each over the same words to the same address.
function written(md, act, expected, label) {
  const s = studio(md);
  act(s);
  const { receipt, written } = s.commit();
  assert.ok(!written.refused, `${label}: written (${JSON.stringify(written.refused)})`);
  const reread = view(written.file, { ...options, ids: written.view.ids }).text;
  assert.equal(reread, written.view.text, `${label}: put's view is the file's`);
  assert.deepEqual(blocksOf(reread), blocksOf(receipt.text), `${label}: every link over the words it had, to the address it had`);
  if (expected !== undefined) assert.equal(written.file, expected, label);
  return { s, receipt, written, reread };
}

// The words typed or pasted against a link (outside it, after it): a text node after the <a>.
const after = (s, words, typed) => {
  const link = [...s.host(words).querySelectorAll("a")].find((a) => a.textContent.includes(words));
  link.after(s.document.createTextNode(typed));
};

// ---------- the case the probe found: a join ----------
{
  const URL = "https://example.com/types/d3-axis";
  const md = `Files were exported from ${URL}.\n\n### Additional Details\n`;
  const { written: out, reread } = written(md, (s) => mergeWithPrevious(s.host("Additional Details")), `Files were exported from <${URL}>.Additional Details\n`,
    "a paragraph ending in a bare address and a period joined to the heading after it: the address in <…>, so that it stops where it did");
  assert.deepEqual(linksOf(reread), [[URL, URL]], "the link read back goes where it went, over its words alone");
  assert.equal(out.tier > 0, true, "a step past the first writing");
}

// ---------- the same kind: whatever puts words against a bare address ----------
{
  const URL = "https://a.example/x";
  // Two paragraphs joined, the first ending in a bare address, the second starting with a word.
  written(`See ${URL}\n\nmore words\n`, (s) => mergeWithPrevious(s.host("more words")), `See <${URL}>more words\n`, "two paragraphs joined");
  // Two items joined.
  written(`- see ${URL}\n- more\n`, (s) => mergeWithPrevious(s.host("more")), `- see <${URL}>more\n`, "two items joined");
  // A closing parenthesis after the address: GFM keeps a ) whose ( is in the address and, past it, runs on.
  written(`(see ${URL})\n\nnext\n`, (s) => mergeWithPrevious(s.host("next")), `(see <${URL}>)next\n`, "a parenthesis and words after it");
  // www. and an e-mail address: no scheme of their own, written as links to the address the view has.
  written("Visit www.example.com\n\nnext\n", (s) => mergeWithPrevious(s.host("next")), "Visit [www.example.com](http://www.example.com)next\n", "www.: a link to its http:// address");
  written("Mail a@b.example.com\n\nnext\n", (s) => mergeWithPrevious(s.host("next")), "Mail [a@b.example.com](mailto:a@b.example.com)next\n", "an e-mail address: a link to its mailto: one");
  // An address already in <…>, or a link written [words](address): stops where it is, written as it was.
  written(`See <${URL}>\n\nmore\n`, (s) => mergeWithPrevious(s.host("more")), `See <${URL}>more\n`, "an address in <…>: as it was");
  written(`See [it](${URL})\n\nmore\n`, (s) => mergeWithPrevious(s.host("more")), `See [it](${URL})more\n`, "a link: as it was");
  // A bare address joined after words: the words before it stop GFM finding it (an address of a scheme after a
  // letter is no link), written <…> so that it stays one.
  written(`text\n\n${URL}\n`, (s) => mergeWithPrevious(s.host(URL)), `text<${URL}>\n`, "a bare address joined onto words");
  // Words typed (or pasted: the engine has the same words) right after a bare address, outside its link.
  written(`See ${URL} here.\n`, (s) => after(s, URL, "more"), `See <${URL}>more here.\n`, "words typed against a bare address, outside its link");
  // (The step that writes <…> tries the words typed as they are first, then escaped, as it would anywhere.)
  written(`See ${URL} here.\n`, (s) => after(s, URL, ".Next"), `See <${URL}>.Next here.\n`, "a period and a word pasted after it");
  // So in a heading and a table's cell.
  written(`## See ${URL}\n`, (s) => after(s, URL, "more"), `## See <${URL}>more\n`, "in a heading");
  written(`| a |\n|---|\n| ${URL} |\n`, (s) => after(s, URL, "more"), `| a |\n|---|\n| <${URL}>more |\n`, "in a cell");
  // Split after the address, then (the page reopened on the file written) joined again: the space at the first one's
  // end gone (Markdown keeps none there), the address stops where it did.
  {
    const s = studio(`See ${URL} and more.\n`);
    const host = s.host("and more");
    const node = [...host.childNodes].at(-1);
    const range = s.document.createRange();
    range.setStart(node, node.data.indexOf("and"));
    splitBlock(host, range);
    const first = s.commit();
    assert.ok(!first.written.refused, JSON.stringify(first.written.refused));
    assert.equal(s.md, `See ${URL}\n\nand more.\n`, "split after the address");
    s.reopen();
    mergeWithPrevious(s.host("and more"));
    const { receipt, written: out } = s.commit();
    assert.ok(!out.refused, `split and joined: written (${JSON.stringify(out.refused)})`);
    assert.equal(out.file, `See <${URL}>and more.\n`, "split and joined");
    const reread = view(out.file, { ...options, ids: out.view.ids }).text;
    assert.deepEqual(blocksOf(reread), blocksOf(receipt.text), "split and joined: the link over the words it had");
    assert.deepEqual(linksOf(reread), [[URL, URL]], "split and joined: the address it had");
  }
  // A block deleted between a paragraph ending in a bare address and one with no blank line before it: the line after
  // it would run on into the paragraph (a paragraph's lazy line; the link no matter: a line ending is white space):
  // refused, as before, or written as the engine has it.
  {
    const s = studio(`See ${URL}\n## Head\nnext\n`);
    removeUnit(s.host("Head").closest("[data-ge-unit]"));
    const { receipt, written: out } = s.commit();
    if (!out.refused) assert.deepEqual(blocksOf(view(out.file, { ...options, ids: out.view.ids }).text), blocksOf(receipt.text), "a block deleted between: as the engine has it");
    else assert.ok(out.refused.every((entry) => entry.reason === "verify"), `or refused (${JSON.stringify(out.refused)})`);
  }
}

// ---------- two links to one address side by side ----------
// GFM reads a bare address and a link to the same address right against it (a join, a link pasted before or after it,
// the space between two bare addresses deleted) as one bare address over both words, to where they together spell:
// not the address any of them had. The check takes two links side by side for two (no bare address whose words the
// reader changed), and put writes them one link over both words to the address they had (review of MF-6b, 1).
{
  const URL = "https://a.example/x";
  const DOCS = "https://example.com/docs";
  const pasted = (side, href, words) => (s) => {
    const link = s.document.querySelector("main a");
    const a = s.document.createElement("a");
    a.setAttribute("href", href);
    a.textContent = words;
    link[side](a);
  };
  const cases = [
    [`Docs: ${DOCS}\n\n[more](${DOCS}) end\n`, (s) => mergeWithPrevious(s.host("end")), `Docs: [${DOCS}more](${DOCS}) end\n`, "a bare address joined to a link to it"],
    [`See ${URL}\n\n${URL} end\n`, (s) => mergeWithPrevious(s.host("end")), `See ${URL}<${URL}> end\n`, "two bare addresses of one address joined"],
    [`See ${URL} ${URL} end.\n`, (s) => s.host("end").querySelector("a").nextSibling.remove(), `See [${URL}${URL}](${URL}) end.\n`, "the space between two bare addresses deleted"],
    [`See ${URL} now.\n`, pasted("after", URL, "here"), `See [${URL}here](${URL}) now.\n`, "a link to the address pasted after it"],
    [`See ${URL} now.\n`, pasted("before", URL, "here"), `See [here${URL}](${URL}) now.\n`, "a link to the address pasted before it"],
    [`See <${URL}> now.\n`, pasted("after", URL, "here"), `See [${URL}here](${URL}) now.\n`, "an address in <…>, a link to it pasted after"],
    [`(<${URL}>) now.\n`, pasted("before", URL, "here"), `([here${URL}](${URL})) now.\n`, "an address in <…>, a link to it pasted before"],
    ["See a@b.example.com now.\n", pasted("before", "mailto:a@b.example.com", "zz"), "See [zza@b.example.com](mailto:a@b.example.com) now.\n", "an e-mail address, a link to it pasted before"],
    ["See www.example.com now.\n", pasted("after", "http://www.example.com", "here"), "See [www.example.comhere](http://www.example.com) now.\n", "a www. address, a link to it pasted after"],
    [`| a |\n|---|\n| ${URL} |\n`, pasted("after", URL, "z"), `| a |\n|---|\n| [${URL}z](${URL}) |\n`, "in a cell"],
    [`- See ${URL}\n- [here](${URL}), and more\n`, (s) => mergeWithPrevious(s.host("and more")), `- See [${URL}here](${URL}), and more\n`, "two items joined"],
  ];
  for (const [md, act, expected, label] of cases) {
    const { receipt, reread } = written(md, act, expected, label);
    const href = linksOf(receipt.text)[0][1];
    assert.ok(linksOf(reread).every(([, to]) => to === href), `${label}: every word to the address it had`);
  }
}

// ---------- an address typed right against a link to it ----------
// GFM links an address typed in plain words (stage P2b); typed right after a link to the same address, it is a link of
// its own beside the engine's (the engine's link the very words it had): written as typed (review of MF-6b, 2).
{
  const URL = "https://a.example/x";
  const typedOn = (md, words, typed, href, expected, label) => {
    const s = studio(md);
    after(s, words, typed);
    const { receipt, written: out } = s.commit();
    assert.ok(!out.refused, `${label}: written (${JSON.stringify(out.refused)})`);
    assert.equal(out.file, expected, label);
    const reread = view(out.file, { ...options, ids: out.view.ids }).text;
    assert.equal(reread, out.view.text, `${label}: put's view is the file's`);
    assert.deepEqual(linksOf(reread), [...linksOf(receipt.text), [typed, href]], `${label}: the engine's link as it was, the address typed linked to itself`);
  };
  typedOn(`See [docs](${URL}) now.\n`, "docs", URL, URL, `See [docs](${URL})${URL} now.\n`, "after a link to it");
  typedOn("See [docs](http://www.example.com) now.\n", "docs", "www.example.com", "http://www.example.com", "See [docs](http://www.example.com)www.example.com now.\n", "a www. address after a link to it");
  typedOn("See [mail](mailto:a@b.example.com) now.\n", "mail", "a@b.example.com", "mailto:a@b.example.com", "See [mail](mailto:a@b.example.com)a@b.example.com now.\n", "an e-mail address after a link to it");
  typedOn(`See <${URL}> now.\n`, URL, URL, URL, `See <${URL}>${URL} now.\n`, "after the address in <…>");
  typedOn(`See ${URL} now.\n`, URL, URL, URL, `See <${URL}>${URL} now.\n`, "after the bare address: it in <…>, so that it stops where it did");
}

// ---------- the other addresses of the block, and what <…> and [words](address) hold ----------
// The step that writes a bare address <…> writes only the one that would run on: another of the block, its words and
// what stands around it as they were, stays as written. A bare address holding > (no <…> holds it), or a www. one
// holding ] * ~ (read as syntax between [ and ]): [words](address), its words escaped (review of MF-6b, 3 and 4).
{
  written("See https://a.example/1 and https://a.example/2, www.example.com and a@b.example.com here.\n", (s) => after(s, "/2", "more"),
    "See https://a.example/1 and <https://a.example/2>more, www.example.com and a@b.example.com here.\n", "words typed against one of four bare addresses: the others as they were");
  written("见 https://a.example/1 和 https://a.example/2 和 www.example.com 。\n", (s) => after(s, "/2", "，好"),
    "见 https://a.example/1 和 <https://a.example/2>，好 和 www.example.com 。\n", "a Chinese comma typed against one: the others as they were");
  const joined = [
    ["https://a.example/x>y", "[https://a.example/x>y](<https://a.example/x\\>y>)", "an address holding >"],
    ["https://a.example/q?a>b", "[https://a.example/q?a>b](<https://a.example/q?a\\>b>)", "a query holding >"],
    ["www.a.example/a]b", "[www.a.example/a\\]b](http://www.a.example/a]b)", "a www. address holding ]"],
    ["www.a.example/a*b*c", "[www.a.example/a\\*b\\*c](http://www.a.example/a*b*c)", "a www. address holding paired *"],
    ["www.a.example/a~b~c", "[www.a.example/a\\~b\\~c](http://www.a.example/a~b~c)", "a www. address holding paired ~"],
  ];
  for (const [address, as, label] of joined) {
    const { reread } = written(`See ${address}\n\nmore\n`, (s) => mergeWithPrevious(s.host("more")), `See ${as}more\n`, label);
    assert.deepEqual(linksOf(reread).map(([words]) => words), [address], `${label}: its words`);
  }
  written("| a |\n|---|\n| www.a.example/a*b*c |\n", (s) => after(s, "a.example", "more"), "| a |\n|---|\n| [www.a.example/a\\*b\\*c](http://www.a.example/a*b*c)more |\n", "so in a cell");
  // A backslash GFM keeps in a bare address's words and address (\| in a cell, \_): <…>, where no backslash escapes.
  written("| a |\n|---|\n| https://a.example/q?f=x\\|y |\n", (s) => after(s, "a.example", "more"), "| a |\n|---|\n| <https://a.example/q?f=x\\|y>more |\n", "an address holding \\| in a cell");
  written("See https://a.example/a\\_b now.\n", (s) => after(s, "a.example", "more"), "See <https://a.example/a\\_b>more now.\n", "an address holding \\_");
}

// ---------- what tells a bare address that runs on from the others (review of MF-6b, second round) ----------
{
  const URL = "https://a.example/x";
  const before = (s, words, typed) => {
    const link = [...s.document.querySelectorAll("main a")].find((a) => a.textContent.includes(words));
    link.before(s.document.createTextNode(typed));
  };
  // A letter typed right before one of three: that one alone written anew (the word before it changed: GFM may read
  // it no more), the others and the period after them as they were.
  const three = `See ${URL} and www.c.example and d@e.example.com now.\n`;
  written(three, (s) => before(s, "a.example", "z"), `See z<${URL}> and www.c.example and d@e.example.com now.\n`, "a letter typed before a bare address");
  written(three, (s) => before(s, "www.c", "z"), `See ${URL} and z[www.c.example](http://www.c.example) and d@e.example.com now.\n`, "before a www. one");
  written(three, (s) => before(s, "d@e", "z"), `See ${URL} and www.c.example and z[d@e.example.com](mailto:d@e.example.com) now.\n`, "before an e-mail address");
  // Beside inline code or a formula (the page's pad between, a space of the engine's lined up with it), or an e-mail
  // address with no space after it (Chinese): as it was when another of the block is written <…>.
  written(`See \`c\`https://c.example/z and ${URL} now.\n`, (s) => after(s, URL, "more"), `See \`c\`https://c.example/z and <${URL}>more now.\n`, "an address right after inline code: as it was");
  written(`See $e$https://c.example/z and ${URL} now.\n`, (s) => after(s, URL, "more"), `See $e$https://c.example/z and <${URL}>more now.\n`, "right after a formula");
  written(`Mail a@c.example.com\`c\` and ${URL} now.\n`, (s) => after(s, URL, "more"), `Mail a@c.example.com\`c\` and <${URL}>more now.\n`, "an e-mail address right before inline code");
  written(`Mail a@c.example.com$x$ and ${URL} now.\n`, (s) => after(s, URL, "more"), `Mail a@c.example.com$x$ and <${URL}>more now.\n`, "right before a formula");
  written("邮箱a@b.example.com，网址https://c.example/x 。\n", (s) => after(s, "c.example", "更多"), "邮箱a@b.example.com，网址<https://c.example/x>更多 。\n", "an e-mail address a Chinese comma ends");
  // An address typed right before a link to it: a link of its own, the engine's as it was.
  for (const [md, words, typed, href] of [[`See [docs](${URL}) now.\n`, "docs", URL, URL], ["See [mail](mailto:a@b.example.com) now.\n", "mail", "a@b.example.com", "mailto:a@b.example.com"]]) {
    const s = studio(md);
    before(s, words, typed);
    const { receipt, written: out } = s.commit();
    assert.ok(!out.refused, `typed before a link to it: written (${JSON.stringify(out.refused)})`);
    const reread = view(out.file, { ...options, ids: out.view.ids }).text;
    assert.equal(reread, out.view.text, "typed before a link to it: put's view is the file's");
    assert.deepEqual(linksOf(reread), [[typed, href], ...linksOf(receipt.text)], "typed before a link to it: its own link, the engine's as it was");
  }
  // An address whose words the reader changed goes where GFM reads them, written as the first attempt writes them
  // (bare as they are, in <…> <words>; words.mjs addressRead): written alone (the first attempt) or beside an address
  // that runs on (the angle attempt, <…> for that one), of whatever kind the words now are (a bare https:// one changed
  // to an e-mail address, a www. one to www.c@d.example.com: mailto:). The same address either way for these words, not
  // for all: addressRead reads them alone, at a paragraph's start and unescaped, where in the block what stands before
  // them (`：`, `，`, `[`, `\_`) or the first attempt's escapes may have GFM read them otherwise; there the two may
  // differ, each read back right (docs/folders.md "Not yet").
  const changed = [
    [`See ${URL} now https://b.example/z here.\n`, "c@d.example.com", "mailto:c@d.example.com", "See [c@d.example.com](mailto:c@d.example.com) now <https://b.example/z>more here.\n", "an https:// address changed to an e-mail one"],
    ["See www.a.example now https://b.example/z here.\n", "www.c@d.example.com", "mailto:www.c@d.example.com", "See [www.c@d.example.com](mailto:www.c@d.example.com) now <https://b.example/z>more here.\n", "a www. address changed to www.c@d.example.com"],
    [`See ${URL} now https://b.example/z here.\n`, "www.d.example", "http://www.d.example", "See [www.d.example](http://www.d.example) now <https://b.example/z>more here.\n", "an https:// address changed to a www. one"],
    ["See a@b.example.com now https://b.example/z here.\n", "www.d.example", "http://www.d.example", "See [www.d.example](http://www.d.example) now <https://b.example/z>more here.\n", "an e-mail address changed to a www. one"],
    [`See <${URL}> now https://b.example/z here.\n`, "c@d.example.com", "mailto:c@d.example.com", "See [c@d.example.com](mailto:c@d.example.com) now <https://b.example/z>more here.\n", "an address in <…> changed to an e-mail one"],
    // In <…> a period is the address's (<words> holds it), bare not.
    [`See <${URL}> now https://b.example/z here.\n`, `${URL}.`, `${URL}.`, `See <${URL}.> now <https://b.example/z>more here.\n`, "an address in <…> ending in a period"],
    [`See <${URL}> now https://b.example/z here.\n`, "https://a.example/y", "https://a.example/y", "See <https://a.example/y> now <https://b.example/z>more here.\n", "an address in <…>"],
    [`See ${URL} now https://b.example/z here.\n`, "https://a.example/y", "https://a.example/y", "See <https://a.example/y> now <https://b.example/z>more here.\n", "a bare address"],
    ["See www.a.example now https://b.example/z here.\n", "www.a.example/y", "http://www.a.example/y", "See [www.a.example/y](http://www.a.example/y) now <https://b.example/z>more here.\n", "a www. address"],
    ["See a@b.example.com now https://b.example/z here.\n", "ab@b.example.com", "mailto:ab@b.example.com", "See [ab@b.example.com](mailto:ab@b.example.com) now <https://b.example/z>more here.\n", "an e-mail address"],
    // A backslash at the address's end doubled in (…), else it escapes the ")"; "WWW.a.http:" no scheme the view lets
    // through: a www. address, as GFM reads the words.
    ["See www.a.example/p now https://b.example/z here.\n", "www.a.example/p\\", "http://www.a.example/p\\", "See [www.a.example/p\\\\](http://www.a.example/p\\\\) now <https://b.example/z>more here.\n", "a www. address ending in a backslash"],
    ["See www.a.example now https://b.example/z here.\n", "WWW.a.http://example", "http://WWW.a.http://example", "See [WWW.a.http://example](http://WWW.a.http://example) now <https://b.example/z>more here.\n", "a www. address holding http:"],
  ];
  for (const [md, words, href, expected, label] of changed) {
    for (const also of [false, true]) {
      const s = studio(md);
      s.document.querySelector("main a").textContent = words;
      if (also) after(s, "b.example/z", "more");
      const { written: out } = s.commit();
      assert.ok(!out.refused, `${label}'s words changed: written (${JSON.stringify(out.refused)})`);
      if (also) assert.equal(out.file, expected, `${label}'s words changed, another address run on`);
      const reread = view(out.file, { ...options, ids: out.view.ids }).text;
      assert.equal(reread, out.view.text, `${label}'s words changed: put's view is the file's`);
      assert.deepEqual(linksOf(reread)[0], [words, href], `${label}'s words changed${also ? ", another address run on" : ""}: where its words say`);
    }
  }
  // Words no first writing links whole (a bare address's words ending in a period GFM leaves out, words holding a
  // space): the link keeps its address, alone or beside an address run on.
  // Nor words of a scheme the view does not let through (render.mjs safeAddress): "qhttps:", "javascript:".
  for (const [words, label] of [[`${URL}.`, "a period typed at its end, inside its link"], [`${URL} z`, "a space and a word typed inside its link"], [`q${URL}`, "a letter typed at its start, inside its link"], ["javascript:alert(1)", "its words a javascript: address"]]) {
    for (const also of [false, true]) {
      const s = studio(`See ${URL} now https://b.example/z here.\n`);
      s.document.querySelector("main a").textContent = words;
      if (also) after(s, "b.example/z", "more");
      const { written: out } = s.commit();
      assert.ok(!out.refused, `${label}: written (${JSON.stringify(out.refused)})`);
      assert.equal(out.file, `See [${words}](${URL}) now ${also ? "<https://b.example/z>more" : "https://b.example/z"} here.\n`, `${label}${also ? ", another address run on" : ""}`);
      assert.deepEqual(linksOf(view(out.file, { ...options, ids: out.view.ids }).text)[0], [words, URL], `${label}: its address as it was`);
    }
  }
  // Words GFM reads as no one address keep the address, alone or beside an address run on, never one GFM would not
  // give them: an end it leaves out (], an e-mail address's - and _), a domain it does not take, a footnote's [^1], a
  // scheme in <…> the view does not let through; and in a cell words holding a |, which <…> and (…) would leave bare.
  const T = (first) => `| a | b |\n|---|---|\n| ${first} | https://b.example/z |\n`;
  const kept = [
    [`See ${URL} now https://b.example/z here.\n`, `${URL}]`, URL, `See [${URL}\\]](${URL}) now <https://b.example/z>more here.\n`, "a ] typed at a bare address's end"],
    ["See www.a.example now https://b.example/z here.\n", "www.a.example]", "http://www.a.example", "See [www.a.example\\]](http://www.a.example) now <https://b.example/z>more here.\n", "a ] typed at a www. address's end"],
    ["See a@b.example.com now https://b.example/z here.\n", `${MAIL}-`, `mailto:${MAIL}`, `See [${MAIL}-](mailto:${MAIL}) now <https://b.example/z>more here.\n`, "a - typed at an e-mail address's end"],
    ["See a@b.example.com now https://b.example/z here.\n", `${MAIL}_`, `mailto:${MAIL}`, `See [${MAIL}\\_](mailto:${MAIL}) now <https://b.example/z>more here.\n`, "a _ typed at an e-mail address's end"],
    ["See www.a.example now https://b.example/z here.\n", "www.a_b.c_d", "http://www.a.example", "See [www.a_b.c_d](http://www.a.example) now <https://b.example/z>more here.\n", "a www. domain GFM does not take"],
    ["See www.a.example now https://b.example/z here.\n", "www.a.example/[^1]", "http://www.a.example", "See [www.a.example/\\[^1\\]](http://www.a.example) now <https://b.example/z>more here.\n", "[^1] typed after a www. address"],
    [`See <${URL}> now https://b.example/z here.\n`, "javascript:alert(1)", URL, `See [javascript:alert(1)](${URL}) now <https://b.example/z>more here.\n`, "an address in <…> changed to a javascript: one"],
    [T(URL), `${URL}|y`, URL, `| a | b |\n|---|---|\n| [${URL}\\|y](${URL}) | <https://b.example/z>more |\n`, "a | typed in a bare address in a cell"],
    [T("www.a.example"), "www.a.example/?q=a|b", "http://www.a.example", "| a | b |\n|---|---|\n| [www.a.example/?q=a\\|b](http://www.a.example) | <https://b.example/z>more |\n", "a | typed in a www. address in a cell"],
    [T(`<${URL}>`), `${URL}|y`, URL, `| a | b |\n|---|---|\n| [${URL}\\|y](${URL}) | <https://b.example/z>more |\n`, "a | typed in an address in <…> in a cell"],
  ];
  for (const [md, words, href, expected, label] of kept) {
    for (const also of [false, true]) {
      const s = studio(md);
      s.document.querySelector("main a").textContent = words;
      if (also) after(s, "b.example/z", "more");
      const { written: out } = s.commit();
      assert.ok(!out.refused, `${label}: written (${JSON.stringify(out.refused)})`);
      if (also) assert.equal(out.file, expected, `${label}, another address run on`);
      const reread = view(out.file, { ...options, ids: out.view.ids }).text;
      assert.equal(reread, out.view.text, `${label}: put's view is the file's`);
      assert.deepEqual(linksOf(reread)[0], [words, href], `${label}${also ? ", another address run on" : ""}: its address as it was`);
    }
  }
  // Words the reader changed no more than the scheme of (https:// taken off www.a.example/x or c@d.example.com, bare, in
  // <…> or after Chinese words), its case aside (HTTPS://, Https://; HTTPS:// typed for https://): the address the
  // words spell stays (inline.mjs spells, for the check's sameLinks and the writer alike), never the http:// or
  // mailto: one GFM would read the words as, nor an HTTPS:// address made http://; [words](address), written alone or
  // beside an address run on. (The review of MF-6b's 814b5f316: refused at every attempt; HTTPS:// made http://.)
  const See = (link, tail = "https://b.example/z") => `See ${link} now ${tail} here.\n`;
  const zh = (link, tail = "https://b.example/z") => `请看${link} 吧，见 ${tail} 好。\n`;
  const schemeOff = [
    [See, "https://www.a.example/x", "www.a.example/x", "https://www.a.example/x", "https:// taken off a www. address"],
    [See, "https://c@d.example.com", "c@d.example.com", "https://c@d.example.com", "https:// taken off an e-mail address's words"],
    [See, "http://c@d.example.com", "c@d.example.com", "http://c@d.example.com", "http:// taken off an e-mail address's words"],
    [See, "<https://c@d.example.com>", "c@d.example.com", "https://c@d.example.com", "https:// taken off an address in <…>"],
    [See, "<https://www.a.example/x>", "www.a.example/x", "https://www.a.example/x", "https:// taken off a www. address in <…>"],
    [zh, "https://www.a.example/x", "www.a.example/x", "https://www.a.example/x", "https:// taken off an address after Chinese words"],
    [See, "HTTPS://www.a.example/x", "www.a.example/x", "HTTPS://www.a.example/x", "HTTPS:// taken off a www. address"],
    [See, "Https://www.a.example/x", "www.a.example/x", "Https://www.a.example/x", "Https:// taken off a www. address"],
    [See, "HTTPS://c@d.example.com", "c@d.example.com", "HTTPS://c@d.example.com", "HTTPS:// taken off an e-mail address's words"],
    [See, "<HTTPS://www.a.example/x>", "www.a.example/x", "HTTPS://www.a.example/x", "HTTPS:// taken off an address in <…>"],
    [See, URL, "HTTPS://a.example/x", URL, "https:// typed HTTPS://"],
  ];
  for (const [frame, source, words, href, label] of schemeOff) {
    for (const also of [false, true]) {
      const s = studio(frame(source));
      s.document.querySelector("main a").textContent = words;
      if (also) after(s, "b.example/z", "more");
      const { written: out } = s.commit();
      assert.ok(!out.refused, `${label}: written (${JSON.stringify(out.refused)})`);
      assert.equal(out.file, frame(`[${words}](${href})`, also ? "<https://b.example/z>more" : undefined), `${label}${also ? ", another address run on" : ""}`);
      const reread = view(out.file, { ...options, ids: out.view.ids }).text;
      assert.equal(reread, out.view.text, `${label}: put's view is the file's`);
      assert.deepEqual(linksOf(reread)[0], [words, href], `${label}${also ? ", another address run on" : ""}: its address as it was`);
    }
  }
  // Words GFM reads as an address that, written [words](address), would not read back so alone: a control character
  // (DEL) no (…) or <…> holds. Beside an address run on, the link keeps its address (the first attempt, written alone,
  // leaves the words bare: GFM's own address, as it reads them). An entity (&amp;, &#38;), which (…) would decode, is
  // written with its & escaped (escape.mjs destination), so the link goes where GFM reads the words, as any.
  for (const [md, words, href, label] of [
    ["See www.a.example now https://b.example/z here.\n", "www.a.example/?a=1&amp;b=2", "http://www.a.example/?a=1&amp;b=2", "&amp; typed in a www. address"],
    ["See www.a.example now https://b.example/z here.\n", "www.a.example/?a&#38;b", "http://www.a.example/?a&#38;b", "&#38; typed in a www. address"],
    [`See ${URL} now https://b.example/z here.\n`, `${URL}\u007fy`, URL, "a DEL typed in a bare address"],
  ]) {
    const s = studio(md);
    s.document.querySelector("main a").textContent = words;
    after(s, "b.example/z", "more");
    const { written: out } = s.commit();
    assert.ok(!out.refused, `${label}, another address run on: written (${JSON.stringify(out.refused)})`);
    const reread = view(out.file, { ...options, ids: out.view.ids }).text;
    assert.equal(reread, out.view.text, `${label}: put's view is the file's`);
    assert.deepEqual(linksOf(reread)[0], [words, href], `${label}, another address run on: its address as it was`);
  }
}

// ---------- what stays as it was ----------
{
  const URL = "https://a.example/x";
  // Words typed into a bare address's words: Markdown has no address for it but its words, so its link goes where the
  // words now say (the page is told: the block's view written is the receipt's). Not the write's to keep.
  const typo = studio("See https://exmaple.com now.\n");
  typo.host("exmaple").querySelector("a").textContent = "https://example.com";
  const fixed = typo.commit();
  assert.ok(!fixed.written.refused, JSON.stringify(fixed.written.refused));
  assert.equal(typo.md, "See https://example.com now.\n", "a bare address's words changed: written as they are");
  assert.deepEqual(linksOf(fixed.written.view.text), [["https://example.com", "https://example.com"]], "its link where its words say");
  assert.ok(fixed.written.normalized.length > 0, "the block normalized: the page is told of the address");
  // So too words typed at a bare address's end inside its link (the reader's: the link covers them when committed).
  const inside = studio(`See ${URL} now.\n`);
  inside.host("now").querySelector("a").textContent = `${URL}more`;
  const grown = inside.commit().written;
  assert.ok(!grown.refused, JSON.stringify(grown.refused));
  assert.equal(inside.md, `See ${URL}more now.\n`, "words typed inside a bare address's link: written as they are");
  assert.deepEqual(linksOf(grown.view.text), [[`${URL}more`, `${URL}more`]], "its link where its words say");
  // A bare address split inside: the first half a bare address of its words, the second a link to the address the
  // page has (no bare address of its words).
  const cut = studio(`See ${URL}yz more.\n`);
  const link = cut.document.querySelector("main a");
  const range = cut.document.createRange();
  range.setStart(link.firstChild, link.firstChild.data.length - 2);
  splitBlock(cut.host("See"), range);
  const halves = cut.commit().written;
  assert.ok(!halves.refused, JSON.stringify(halves.refused));
  assert.equal(cut.md, `See ${URL}\n\n[yz](${URL}yz) more.\n`, "a bare address split inside");
  assert.deepEqual(linksOf(halves.view.text), [[URL, URL], ["yz", `${URL}yz`]], "split inside: each half's link");
  // An address typed in plain words: GFM links it (no escape stops it), the check allows it (stage P2b).
  const typed = studio("A plain paragraph here.\n");
  typed.host("A plain").firstChild.data = `A ${URL} here.`;
  const linked = typed.commit().written;
  assert.ok(!linked.refused, `an address typed: written (${JSON.stringify(linked.refused)})`);
  assert.equal(typed.md, `A ${URL} here.\n`, "an address typed: as typed");
  assert.deepEqual(linksOf(linked.view.text), [[URL, URL]], "an address typed: the view links it");
  // A space after a bare address and words: as typed, a bare address.
  written(`See ${URL} here.\n`, (s) => after(s, URL, " more"), `See ${URL} more here.\n`, "words after a space: bare, as it was");
}

// ---------- sameWords: the links compared by the words they cover and where they go ----------
{
  const a = (href, words) => `<a href="${href}">${words}</a>`;
  const URL = "https://a.example/x";
  assert.equal(sameWords(`See ${a(URL, URL)}.Next`, `See ${a(URL, URL)}.Next`), "same");
  assert.equal(sameWords(`See ${a(`${URL}.Next`, `${URL}.Next`)}`, `See ${a(URL, URL)}.Next`), false, "a bare address run on into the words after it");
  assert.equal(sameWords(`See ${a(URL, URL)}`, `See ${URL}`), "normalized", "an address typed: GFM's link of it");
  assert.equal(sameWords(`See ${a("https://evil.example", URL)}`, `See ${URL}`), false, "but a link the view has to an address its words do not make");
  assert.equal(sameWords(`See ${a(URL, URL)} <b>x</b>`, `See ${a(URL, URL)} <strong>x</strong>`), "normalized", "formats aside");
  assert.equal(sameWords(`<strong>${a(URL, "it")}</strong>`, `${a(URL, "<strong>it</strong>")}`), "normalized", "a link and a format nested either way");
  assert.equal(sameWords(`${a(URL, "it")}`, `${a("https://b.example", "it")}`), false, "a link to another address");
  assert.equal(sameWords(`${a(URL, "it")} x`, `${a(URL, "it x")}`), false, "a link over fewer words");
  assert.equal(sameWords(`${a(URL, "i")}${a(URL, "t")}`, `${a(URL, "it")}`), "normalized", "two links to one address side by side: the same words to the same address");
  assert.equal(sameWords(`${a(`${URL}more`, `${URL}more`)}`, `${a(URL, URL)}${a(URL, "more")}`), false, "a bare address and a link to it side by side read as one: no words the reader changed");
  assert.equal(sameWords(`${a(`${URL}${URL}`, `${URL}${URL}`)}`, `${a(URL, URL)}${a(URL, URL)}`), false, "two bare addresses side by side read as one");
  assert.equal(sameWords(`${a(URL, "docs")}${a(URL, URL)}`, `${a(URL, "docs")}${URL}`), "normalized", "an address typed right after a link to it: a link of its own");
  assert.equal(sameWords(`${a(URL, `docs${URL}`)}`, `${a(URL, "docs")}${URL}`), "normalized", "or one link over both: the same address over every word");
  assert.equal(sameWords(`${a(URL, "docs")}${a(`${URL}x`, `${URL}x`)}`, `${a(URL, "docs")}${URL}x`), "normalized", "but an address typed is its own words' address");
  assert.equal(sameWords(`${a(URL, `docs${URL}x`)}`, `${a(URL, "docs")}${URL}x`), false, "not the link's before it");
  assert.equal(sameWords(`${a(URL, "https://a.example/")}${a(URL, "x")}`, `${a("https://b.example", URL)}`), false, "two links of the view spelling a bare address are no bare address whose words the reader changed");
  assert.equal(sameWords(`${a(URL, `x${URL}`)}`, `${a(URL, "x")}${a("https://b.example", URL)}`), false, "nor is a piece of one link the engine's links cut");
  assert.equal(sameWords(`${a("https://b.example", "https://b.example")}`, `${a(URL, "https://b.example")}`), "normalized", "a bare address whose words the reader changed: where its words say");
  assert.equal(sameWords(`${a("http://www.example.com", "www.example.com")}`, `${a("https://www.example.com", "www.example.com")}`), false, "but not http:// for an https:// address the engine's words spell");
  assert.equal(sameWords(`${a("http://www.example.com", "www.example.com")}`, `${a("http://www.example.com", "www.example.com")}`), "same");
  assert.equal(sameWords(`${a("mailto:a@b.example.com", "a@b.example.com")}x`, `${a("mailto:a@b.example.com", "a@b.example.com")}x`), "same");
  assert.equal(sameWords(`${a(`mailto:${MAIL}x`, `${MAIL}x`)}`, `${a("mailto:a@b.example.com", "a@b.example.com")}x`), false, "an e-mail address run on");
}

console.log("Checked Markdown links written back: a bare address's link stops where the engine's did after a join (the probe's case), two paragraphs or items joined, a parenthesis, www. and e-mail addresses, words typed or pasted against it, split and joined, a block deleted between; two links to one address side by side written one link to it; an address typed right after a link to it as typed; the block's other bare addresses as they were; > ] * ~ in an address; as before: an address's words changed or typed on inside its link, an address split inside, an address typed, words after a space; sameWords by each link's words and address.");
