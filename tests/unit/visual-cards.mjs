import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";

// An AI answer's cards pasted (0.5.2, docs/editor.md "Visual cards of an AI answer"): src/shared/visual/cards.mjs's converter on four
// cards of its shapes written for this test (a ring and bars, a list of settings, a receipt of an {#each} above three numbers, a
// quadrant drawn in SVG), what it takes as a card and what not, the cards drawn without what it does not know (0.5.4: a button, a
// field, an expression), the cards it cannot read; its HTML held to the rules a visual
// block's sanitizer keeps (the plan's 4.6, checked here; and by the sanitizer's own report, src/shared/visual/report.mjs visualReport); and a
// paste of an answer through import/read.mjs, toBlocks, and a Markdown page's degrade (tests/unit/fixtures/paste/ai-widgets.md).

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://studio.test/page" });
const saved = { DOMParser: globalThis.DOMParser, Node: globalThis.Node };
globalThis.DOMParser = dom.window.DOMParser;
globalThis.Node = dom.window.Node;

const { speakIn } = await import("../../src/shared/i18n/index.mjs");
speakIn("zh");
const { CARD_LIMITS, badgeOf, cardRegions, convertCard } = await import("../../src/shared/visual/cards.mjs");
const { lucideIcon } = await import("../../src/shared/visual/icons.mjs");
const { readExternal } = await import("../../src/editor/page/clipboard/import/read.mjs");
const { fromMarkdown, fromPastedMarkdown } = await import("../../src/editor/page/clipboard/import/markdown.mjs");
const { toBlocks } = await import("../../src/editor/page/clipboard/import/to-blocks.mjs");
const { checkBlocks } = await import("../../src/editor/page/clipboard/own/blocks.mjs");
const { degradeBlocks } = await import("../../src/shared/degrade.mjs");
const { profileOf } = await import("../../src/shared/profiles.mjs");

const card = (name) => fs.readFileSync(new URL(`./fixtures/visual-cards/${name}.txt`, import.meta.url), "utf8");
const html = (text) => {
  const made = convertCard(text);
  assert.ok(made.html, `converted: ${made.failed}`);
  return made.html;
};
const parse = (markup) => {
  const template = dom.window.document.createElement("template");
  template.innerHTML = markup;
  return template.content;
};

// ---------- what a visual block keeps (the plan's 4.6), checked on everything the converter makes ----------

const HTML_TAGS = new Set("div span p br hr b strong i em s u del ins mark small sub sup code kbd pre blockquote ul ol li dl dt dd h1 h2 h3 h4 h5 h6 table thead tbody tfoot tr th td caption colgroup col figure figcaption section article header footer aside details summary a img abbr time".split(" "));
const SVG_TAGS = new Set("svg g path line rect circle ellipse polyline polygon text tspan defs lineargradient radialgradient stop clippath mask marker pattern".split(" "));
const SVG_ATTRIBUTES = new Set(`alignment-baseline baseline-shift clip clip-path clip-rule color display dominant-baseline fill fill-opacity fill-rule
font-size font-style font-variant font-weight letter-spacing marker-end marker-mid marker-start mask opacity overflow paint-order
shape-rendering stop-color stop-opacity stroke stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity
stroke-width text-anchor text-decoration text-rendering transform transform-origin vector-effect visibility word-spacing writing-mode
id class style lang role width height x y x1 x2 y1 y2 cx cy r rx ry fx fy fr d points viewbox preserveaspectratio pathlength dx dy rotate textlength
lengthadjust offset gradientunits gradienttransform spreadmethod patternunits patterncontentunits patterntransform markerwidth markerheight refx refy
orient markerunits clippathunits maskunits maskcontentunits`.split(/\s+/));
const PROPERTY = /^(?:display|flex(?:-[a-z]+)?|grid(?:-[a-z]+)?|gap|row-gap|column-gap|align-[a-z]+|justify-[a-z]+|place-[a-z]+|order|box-sizing|width|height|min-(?:width|height)|max-(?:width|height)|aspect-ratio|object-(?:fit|position)|margin(?:-[a-z]+)?|padding(?:-[a-z]+)?|overflow(?:-[a-z]+)?|position|top|right|bottom|left|inset|z-index|color|background|background-color|border(?:-[a-z]+)*|outline(?:-[a-z]+)?|box-shadow|opacity|transform|transform-origin|visibility|font-size|font-weight|font-style|font-variant-numeric|line-height|letter-spacing|text-align|text-decoration(?:-[a-z]+)?|text-transform|white-space|word-break|overflow-wrap|text-overflow|vertical-align|list-style-type|list-style-position|border-collapse|border-spacing|table-layout|fill(?:-[a-z]+)?|stroke(?:-[a-z]+)?|stop-[a-z]+|text-anchor|dominant-baseline|--[\w-]+)$/;
const VALUE = /^[A-Za-z0-9\s#%.,()\-+*/!]*$/;
const FUNCTIONS = /^(?:var|calc|min|max|clamp|rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix|light-dark|(?:repeating-)?(?:linear|radial|conic)-gradient|repeat|minmax|fit-content|translate[XYZ3d]*|rotate[XYZ3d]*|scale[XYZ3d]*|skew[XY]?|matrix(?:3d)?)$/i;
const declarationsOk = (text, where) => {
  for (const declaration of text.split(";").map((each) => each.trim()).filter(Boolean)) {
    const colon = declaration.indexOf(":");
    const property = declaration.slice(0, colon).trim();
    const value = declaration.slice(colon + 1).trim();
    assert.match(property, PROPERTY, `${where}: the property ${property}`);
    assert.match(value, VALUE, `${where}: the value of ${property}`);
    for (const [, name] of value.matchAll(/([A-Za-z-]+)\(/g)) assert.match(name, FUNCTIONS, `${where}: ${name}() in ${property}`);
    if (property === "position") assert.match(value, /^(?:static|relative|absolute)$/, where);
  }
};
function keptWhole(markup, what) {
  const root = parse(markup);
  const styles = root.querySelectorAll("style");
  for (const style of styles) {
    for (const [, selector, body] of style.textContent.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      assert.match(selector.trim(), /^[\w\s\-_.#>+~:*,()[\]="'^$|]+$/, `${what}: the selector ${selector.trim()}`);
      declarationsOk(body, `${what} <style>`);
    }
  }
  for (const element of root.querySelectorAll("*")) {
    const tag = element.localName.toLowerCase();
    const svg = element.namespaceURI === "http://www.w3.org/2000/svg";
    if (tag === "style") continue;
    assert.ok(svg ? SVG_TAGS.has(tag) : HTML_TAGS.has(tag), `${what}: <${tag}> is kept`);
    for (const attribute of element.attributes) {
      const name = attribute.name.toLowerCase();
      if (name === "style") declarationsOk(attribute.value, `${what} <${tag} style>`);
      else if (svg) {
        assert.ok(SVG_ATTRIBUTES.has(name) || /^aria-[a-z-]+$/.test(name), `${what}: <${tag} ${name}> is kept`);
        assert.ok(!/url\(|expression\(|javascript:|\\/i.test(attribute.value.replace(/url\(\s*(["']?)#[\w.:-]+\1\s*\)/gi, "")), `${what}: <${tag} ${name}> goes nowhere`);
      } else if (name === "href") {
        assert.equal(tag, "a", what);
        assert.match(attribute.value, /^(?:https?:|mailto:)/, `${what}: a link's address`);
      } else if (tag === "img" && ["src", "alt"].includes(name)) continue; // (the sanitizer's to keep: safe.mjs picture())
      else assert.ok(["class", "id", "title", "lang", "dir", "role", "width", "height"].includes(name) || /^aria-[a-z-]+$/.test(name), `${what}: <${tag} ${name}> is kept`);
      if (name === "class") assert.ok(attribute.value.split(/\s+/).every((each) => !/^(?:doc|ge|gallery|report)-|^katex/.test(each)), `${what}: no class of Gallery's`);
    }
  }
  assert.ok(Buffer.byteLength(markup) < 256 * 1024, `${what}: within the source's bound`);
  assert.ok(root.querySelectorAll("*").length <= 5000, `${what}: within the elements' bound`);
  return root;
}
// The visual block's own sanitizer (052-visual-safe), as `gallery check` asks it (its parse5 report: src/shared/visual/report.mjs,
// safe.mjs being the page's): nothing it takes out.
const { visualReport } = await import("../../src/shared/visual/report.mjs");
const reported = [];
const keptBySanitizer = (markup, what) => {
  const report = visualReport(markup);
  assert.deepEqual(report.dropped, [], `${what}: the sanitizer drops nothing`);
  assert.equal(report.limited, null, `${what}: within the sanitizer's bounds`);
  reported.push(what);
};
const checked = (name) => {
  const markup = html(card(name));
  keptBySanitizer(markup, name);
  return { markup, root: keptWhole(markup, name) };
};

// ---------- the four cards ----------

// A ring and two bars: the card's column, its title, a row of the ring's SVG (camelCase hyphenated, the root's width kept) and a
// box of words, the bars' tracks (surface-tertiary a tint of the text's color, clip overflow hidden) and fills (success a variable).
{
  const { markup, root } = checked("ring");
  const top = root.querySelector("div.card");
  assert.ok(top && top.parentNode === root, "a card's root a div.card");
  assert.equal(top.getAttribute("style"), "gap: 12px", "gap={3} twelve pixels");
  assert.match(markup, /^<style>\n\.card \{ display: flex; flex-direction: column;/, "the vocabulary's rules first, in a <style>");
  assert.deepEqual([...root.querySelector("style").textContent.matchAll(/^\.([a-z]+) \{/gm)].map((m) => m[1]), ["card", "row", "box", "text", "title", "caption", "divider", "spacer"], "the rules of the classes it uses alone, in one order");
  assert.equal(top.children[0].outerHTML, '<div class="title" style="font-size: 18px">本季读书会进度</div>', "a title of size md");
  const ring = root.querySelector("svg");
  assert.equal(ring.getAttribute("viewBox"), "0 0 100 100", "SVG's own camelCase kept");
  assert.equal(ring.getAttribute("width"), "96px");
  assert.equal(ring.getAttribute("style"), "flex: none; max-width: 100%; height: auto", "an SVG kept within its card");
  const arc = ring.querySelectorAll("circle")[1];
  assert.deepEqual(["stroke-width", "stroke-dasharray", "stroke-linecap", "transform"].map((name) => arc.getAttribute(name)), ["10", "181 251.3", "round", "rotate(-90 50 50)"], "JSX's camelCase written with hyphens, numbers as written");
  assert.equal(ring.querySelector("text").outerHTML, '<text x="50" y="56" font-size="20" font-weight="600" text-anchor="middle" fill="currentColor">72%</text>');
  assert.equal(ring.parentElement.getAttribute("style"), "gap: 16px; align-items: center", "a row's align and gap");
  assert.equal(ring.nextElementSibling.getAttribute("style"), "gap: 4px; flex: 1 1 0; min-width: 0", "flex={1}");
  assert.equal(ring.nextElementSibling.children[0].getAttribute("style"), "font-weight: 600", "weight semibold");
  assert.ok(markup.includes('<div class="text" style="color: var(--doc-success)"><strong>九成</strong></div>'), "a theme word a variable, Markdown's bold kept");
  assert.ok(markup.includes('<div class="box" style="height: 8px; background: color-mix(in srgb, var(--doc-text) 8%, transparent); border-radius: 9999px; overflow: hidden">'), "a bar's track");
  assert.ok(markup.includes('<div class="box" style="width: 90%; height: 8px; background: var(--doc-success); border-radius: 9999px"></div>'), "a bar's fill (a tag closing itself an empty box)");
  assert.ok(markup.includes("background: #E2A03F"), "a color as #hex");
  assert.equal(root.querySelectorAll(".divider").length, 1);
  assert.ok(!/\n\s*\n/.test(markup), "no empty line in its HTML (a Markdown fence's content reads whole)");
}

// A list of settings: icons Lucide's (a name it does not have a dot), badges of their colors, outline, the default one muted;
// dividers between rows a line across (in a column).
{
  const { markup, root } = checked("settings");
  const top = root.querySelector(".card");
  assert.equal(top.getAttribute("style"), "gap: 0; padding: 0");
  const rows = top.querySelectorAll(":scope > .row");
  assert.equal(rows.length, 3);
  assert.equal(rows[0].getAttribute("style"), "gap: 12px; align-items: center; padding: 12px 16px 12px 16px", "padding {x, y} as steps");
  const bell = rows[0].querySelector("svg.icon");
  assert.equal(bell.getAttribute("aria-label"), "bell");
  assert.equal(bell.getAttribute("width"), "20", "an icon of size lg");
  assert.equal(bell.getAttribute("style"), "color: var(--doc-info)");
  assert.ok(bell.querySelector("path"), "the bell drawn");
  const unknown = rows[2].querySelector("svg.icon");
  assert.equal(unknown.getAttribute("aria-label"), "no-such-picture", "an icon it does not have its name its label");
  assert.equal(unknown.children.length, 1);
  assert.equal(unknown.children[0].localName, "circle", "a dot");
  assert.equal(rows[1].querySelector(".icon").getAttribute("style"), "color: var(--doc-muted)", "secondary muted");
  assert.deepEqual([...root.querySelectorAll("span.badge")].map((badge) => [badge.textContent, badge.getAttribute("style")]), [
    ["已开启", "color: var(--doc-success)"],
    ["未设置", null],
    ["试用中", "color: var(--doc-series-4); background: transparent; box-shadow: inset 0 0 0 1px currentColor"],
  ], "badges: a color's, the default the rule's muted, outline");
  assert.equal(top.querySelectorAll(":scope > .divider").length, 2);
  assert.ok(!top.querySelector(":scope > .divider").getAttribute("style"), "a divider in a column its rule's line across");
  assert.ok(markup.includes(".badge { display: inline-block; width: fit-content;"), "the badge's rule");
}

// A receipt: {#each} written out an item at a time, its values escaped where they stand (< and & as text), three numbers in a row.
{
  const { markup, root } = checked("receipt");
  const lines = [...root.querySelectorAll(".card > .row")].slice(1, 4);
  assert.deepEqual(lines.map((row) => row.children[0].textContent), ["全麦吐司 × 2", "肉桂卷 <限定> × 3", "海盐可颂 & 黄油 × 4"], "each item's row, its values in place");
  assert.ok(markup.includes("肉桂卷 &lt;限定&gt; × 3") && markup.includes("海盐可颂 &amp; 黄油"), "values escaped");
  assert.ok(!markup.includes("{item") && !markup.includes("#each"), "no expression left");
  assert.deepEqual(lines.map((row) => row.children[2].textContent), ["¥36", "¥45", "¥52"]);
  const numbers = root.querySelectorAll(".card > .row")[4];
  assert.equal(numbers.getAttribute("style"), "gap: 8px");
  assert.deepEqual([...numbers.children].map((box) => box.getAttribute("style")), Array(3).fill("gap: 4px; flex: 1 1 0; min-width: 0; padding: 12px; background: color-mix(in srgb, var(--doc-text) 4%, transparent); border-radius: 10px"), "three boxes of a row: flex, padding, radius md, surface-secondary");
  assert.equal(numbers.children[2].children[1].outerHTML, '<div class="title" style="font-size: 20px; color: var(--doc-success)">¥121</div>');
  assert.equal(root.querySelector(".caption").textContent, "#A-0417");
}

// A quadrant: a gradient (url(#id) to the same drawing kept), the SVG's <title> left out with its words, {#each} in an SVG.
{
  const { markup, root } = checked("quadrant");
  const svg = root.querySelector("svg");
  assert.equal(svg.getAttribute("width"), "100%");
  assert.ok(svg.querySelector("linearGradient"), "a gradient as SVG writes it");
  assert.deepEqual([...svg.querySelectorAll("stop")].map((stop) => [stop.getAttribute("stop-color"), stop.getAttribute("stop-opacity")]), [["#2F80ED", "0.18"], ["#2F80ED", "0"]]);
  assert.equal(svg.querySelector("rect").getAttribute("fill"), "url(#fade)");
  assert.ok(!svg.querySelector("title") && !markup.includes("四象限"), "an SVG's title left out with its words");
  assert.deepEqual([...svg.querySelectorAll("circle")].map((dot) => `${dot.getAttribute("cx")},${dot.getAttribute("cy")}`), ["170,60", "70,170"], "{#each} in an SVG, its values in attributes");
  assert.deepEqual([...svg.querySelectorAll("text")].map((text) => text.textContent), ["先做", "排期", "搜索", "主题"]);
  assert.deepEqual([...svg.querySelectorAll("line")].map((line) => line.getAttribute("stroke-dasharray")), ["4 4", "4 4"]);
  assert.equal(root.querySelector(".card > .caption").textContent, "横轴是影响，纵轴是投入。");
}

// ---------- words between tags, the vocabulary's details ----------

{
  const between = html("<card>\n**本周摘要**\n第一行\n第二行\n\nsecond paragraph,\njoined *softly* with `code`, a [link](https://example.com/a?b=1&c=2) and [another](sandbox:/mnt/x.md)\n<text>正文</text>\n</card>");
  keptWhole(between, "words between tags");
  const root = parse(between);
  assert.deepEqual([...root.querySelectorAll(".card > .text")].map((each) => each.innerHTML), [
    "<strong>本周摘要</strong>第一行第二行",
    'second paragraph, joined <em>softly</em> with <code>code</code>, a <a href="https://example.com/a?b=1&amp;c=2">link</a> and another',
    "正文",
  ], "Markdown's words between tags paragraphs (East Asian lines joined with nothing between), bold, italic, code and links an http(s) address's");
  const inline = html('<card><text>先 <badge color="danger">高</badge> 后 <icon name="check"/></text><caption>说明 <text weight="bold">加粗</text></caption></card>');
  keptWhole(inline, "inline");
  const words = parse(inline);
  assert.equal(words.querySelector(".card > .text").children[0].outerHTML, '<span class="badge" style="color: var(--doc-danger)">高</span>', "a badge amid words a span");
  assert.ok(words.querySelector(".card > .text svg.icon"), "an icon amid words");
  assert.equal(words.querySelector(".caption span.text").outerHTML, '<span class="text" style="font-weight: 700">加粗</span>', "a text in a caption a span");
  // A divider in a row upright; a row's justify and wrap; border bare, a number, an object; radius named; spacer of a size.
  const details = html('<card border={{size: 2, color: "danger", style: "dashed"}} radius="lg"><row justify="between" wrap><box border>一</box><divider/><box border={2} width={120}>二</box><spacer size={2}/></row><col align="end" background="info" color="primary">三</col></card>');
  keptWhole(details, "details");
  const parts = parse(details);
  assert.equal(parts.querySelector(".card").getAttribute("style"), "border: 2px dashed var(--doc-danger); border-radius: 14px");
  assert.equal(parts.querySelector(".row").getAttribute("style"), "justify-content: space-between; flex-wrap: wrap");
  assert.deepEqual([...parts.querySelector(".row").children].map((each) => each.getAttribute("style")), ["border: 1px solid var(--doc-border)", "width: 1px; height: auto; align-self: stretch", "width: 120px; border: 2px solid var(--doc-border)", "flex: 0 0 8px"]);
  assert.equal(parts.querySelector(".card > .box").getAttribute("style"), "align-items: flex-end; background: var(--doc-info); color: var(--doc-text)", "col a box");
  // An attribute the vocabulary has no use for left out; a value no color is no color.
  const ignored = html('<card key="a1" id="x" background="url(https://example.com/a.png)" color="red;position:fixed"><text size="sm" weight="heavy">x</text></card>');
  assert.equal(parse(ignored).querySelector(".card").getAttribute("style"), null, "nothing of an attribute it cannot read");
  assert.equal(parse(ignored).querySelector(".text").getAttribute("style"), "font-size: 14px");
  keptWhole(ignored, "ignored");
  // A < amid words a word (escaped), as HTML reads one.
  assert.ok(html("<card><text>少于 <1% 的会话，a < b</text></card>").includes('<div class="text">少于 &lt;1% 的会话，a &lt; b</div>'), "a < amid words");
  // A one-line card; a card's text with CRLF.
  assert.ok(html("<card><text>one line</text></card>").includes('<div class="text">one line</div>'));
  assert.equal(html("<card>\r\n  <text>甲</text>\r\n</card>"), html("<card>\n  <text>甲</text>\n</card>"));
}

// ---------- what it does not know: the card drawn, that alone degraded and said (0.5.4) ----------

// The card without its <style>, its lines trimmed and joined; what it says is left out; both held to a visual block's rules.
const degraded = (text, phrases, what = text.slice(0, 60)) => {
  const made = convertCard(text);
  assert.ok(made.html, `drawn all the same: ${what}: ${made.failed}`);
  assert.deepEqual(made.dropped, phrases, `what it says of ${what}`);
  keptWhole(made.html, what);
  keptBySanitizer(made.html, what);
  return made.html.slice(made.html.indexOf("</style>") + 9).split("\n").map((line) => line.trim()).join("");
};
const inCard = (text, phrases, what) => /^<div class="card">([\s\S]*)<\/div>$/.exec(degraded(`<card>${text}</card>`, phrases, what))[1];
// The review's three (2026-12-22): a button, an expression, and a picture each cost the whole card, title and words with them.
{
  const card = degraded('<card><title>报名情况</title><text>还差两位志愿者</text><Button label="报名"/></card>', ["<Button> 的动作"]);
  assert.equal(card, '<div class="card"><div class="title">报名情况</div><div class="text">还差两位志愿者</div><span class="button">报名</span></div>', "a button drawn as one no press answers, the rest as ever");
  assert.equal(inCard('<text>{done ? "完成" : "进行中"}</text>', ['{done ? "完成" : "进行中"} 的结果']), '<div class="text">{done ? "完成" : "进行中"}</div>', "an expression as it is written");
  assert.equal(inCard('<Image src="pics/a.png" alt="合影" size={48} fit="cover" radius="full"/><img src="https://example.com/b.png" aspectRatio="16/9">', []),
    '<img class="image" style="width: 48px; height: 48px; border-radius: 9999px; object-fit: cover" src="pics/a.png" alt="合影"><img class="image" style="aspect-ratio: 16 / 9" src="https://example.com/b.png" alt="">', "pictures, their addresses the sanitizer's to keep");
}
// Buttons: what one holds, its icons (Lucide's alone), primary in the accent's color, whole width, a pill; its action none.
assert.equal(inCard('<Button style="primary" iconStart="check" iconEnd="no-such-picture" pill block onClickAction={() => go("}")}>去<badge>新</badge></Button>', ["<Button> 的动作"]).replace(/<svg [^>]*aria-label="check">[\s\S]*?<\/svg>/, "[check]"),
  '<span class="button" style="width: 100%; border-radius: 9999px; color: var(--doc-accent)">[check]去 <span class="badge">新</span></span>');
// Any other tag taken off: what it holds kept, its label where it holds nothing; the vocabulary in any case.
assert.equal(inCard('<Form onSubmitAction={{type: "go"}}><Checkbox label="带*雨伞*"/><Select options={[1, 2]} placeholder="选场地"/><Text value="正文"/><Row><Col>一</Col></Row></Form><Spinner/>', ["<Form>", "onSubmitAction", "<Checkbox>", "<Select>", "<Spinner>"]),
  '<div class="text">带*雨伞*</div><div class="text">选场地</div><div class="text">正文</div><div class="row"><div class="box"><div class="text">一</div></div></div>');
assert.equal(inCard("<text>甲<br>乙</text><Card><text>套一张</text></Card>", []), '<div class="text">甲乙</div><div class="card"><div class="text">套一张</div></div>');
// Expressions: a string or a number its value, a name no {#each} gives and an {#each} of no list as written, {#if}'s marks too; in
// code and bold words; one of an attribute leaves the attribute out; braces amid words words; comments nothing.
assert.equal(inCard('<text>{"字*面*"}{" "}{3}{null} `{a*b}` **{x}** 半个 } 和 { {/* 注释 { */}<!-- 注释 --></text>', ["{a*b} 的结果", "{x} 的结果"]), '<div class="text">字*面* 3 <code>{a*b}</code> <strong>{x}</strong> 半个 } 和 {</div>');
assert.equal(inCard("{#if ready}<text>好</text>{:else}<text>再等等</text>{/if}", ["{#if ready} 的结果"]), '<div class="text">{#if ready}</div><div class="text">好</div><div class="text">{:else}</div><div class="text">再等等</div><div class="text">{/if}</div>');
assert.equal(inCard("{#each rows as row}<badge>{row.name}</badge>{/each}", ["{#each rows as row} 的结果", "{row.name} 的结果"]), '<div class="text">{#each rows as row}</div><span class="badge">{row.name}</span><div class="text">{/each}</div>');
assert.equal(inCard("{#each load() as row}<divider/>{/each}", ["{#each load() as row} 的结果"]), '<div class="text">{#each load() as row}</div><div class="divider"></div><div class="text">{/each}</div>');
assert.equal(inCard("<box width={w * 2} padding={2} {...rest}><Button label={ok ? 1 : 2}/></box>", ["{w * 2} 的结果", "{...rest}", "{ok ? 1 : 2} 的结果", "<Button> 的动作"]), '<div class="box" style="padding: 8px"><span class="button">{ok ? 1 : 2}</span></div>');
assert.equal(inCard("<text>{it's}</text>", ["{it's} 的结果"]), `<div class="text">{it's}</div>`, "an apostrophe opens no string");
// Actions, scripts, and what SVG may not hold: out, what they hold with them where it is no words; nothing of them runs or loads.
assert.equal(inCard('<row onClickAction={{type: "open"}}><box onclick="run()">x</box></row><script>if (a < b) { alert("</div>") }</script><iframe src="https://example.com"><text onclick="y">里面</text></iframe>', ["onClickAction", "onclick", "<script>", "<iframe>"]), '<div class="row"><div class="box"><div class="text">x</div></div></div>');
for (const name of ["foreignObject", "image", "use", "animate", "set", "filter", "script"]) assert.equal(inCard(`<svg><${name}><text>里面</text></${name}><circle r="2"/></svg>`, [`<${name}>`]), '<svg style="flex: none; max-width: 100%; height: auto"><circle r="2"/></svg>', `SVG's ${name}`);
assert.equal(inCard('<svg><a xlinkHref="https://example.com"><rect xlinkHref="#a" fill="url(https://example.com/x)" stroke="url(#b)"/><text>{n + 1}*</text></a></svg>', ["<a>", "{n + 1} 的结果", "xlinkHref", "fill 的值"]),
  '<svg style="flex: none; max-width: 100%; height: auto"><rect stroke="url(#b)"/><text>{n + 1}*</text></svg>', "SVG's addresses out, a link's drawing kept, its words as written");
assert.deepEqual(convertCard("<card>\u00010\u0002<text>{x + 1}</text></card>").html.match(/<div class="text">.*?<\/div>/g), ['<div class="text">0</div>', '<div class="text">{x + 1}</div>'], "its own marks for words set apart are never the text's");
{
  // What is said: each once, a hundred at most, a long one cut short; in English on an English page, as the kit puts it in English.
  const many = convertCard(`<card>${Array.from({ length: 150 }, (_, i) => `<X${i}/>`).join("")}${`<text>{a + ${"b".repeat(80)}}</text>`.repeat(3)}</card>`).dropped;
  assert.ok(many.length === 101 && many.at(-1) === "…");
  const { dropped: [long] } = convertCard(`<card><text>{a + ${"b".repeat(80)}}</text></card>`);
  assert.equal(long, `{a + ${"b".repeat(34)}… 的结果`);
  const said = '<card><Select/><Button onClick={go}/><text>{n 的 m}</text><svg><rect fill="url(x)"/></svg></card>';
  const chinese = convertCard(said).dropped;
  speakIn("en");
  assert.deepEqual(convertCard(said).dropped, ["<Select>", "<Button>'s action", "the result of {n 的 m}", "fill value"]);
  speakIn("zh");
  const { droppedInEnglish } = await import("../../src/shared/visual/safe.mjs");
  assert.deepEqual(chinese.map(droppedInEnglish), ["<Select>", "<Button>'s action", "the result of {n 的 m}", "fill value"]);
}

// ---------- a badge alone: a card of its own (the acceptance of 0.5.4: six of the ten blocks of the user's example) ----------

for (const [text, drawn] of [
  ['<badge color="danger">必须修改</badge>', '<span class="badge" style="color: var(--doc-danger)">必须修改</span>'],
  ["\n<Badge>普通</Badge>\n", '<span class="badge">普通</span>'],
]) {
  const made = convertCard(text);
  assert.deepEqual(made.dropped, [], text);
  assert.ok(made.html?.includes(".badge { display: inline-block;") && made.html.trim().endsWith(drawn), `a badge alone drawn as a card's: ${JSON.stringify(made)}`);
}
assert.match(convertCard('<badge>一</badge>\n<badge>二</badge>').failed, /不是一张卡片/, "two badges are no card");
assert.match(convertCard("<text>一段</text>").failed, /不是一张卡片/, "nor is another tag alone");

// ---------- what it cannot read: the whole card kept as written ----------

const failed = (text) => {
  const made = convertCard(text);
  assert.ok(!made.html && typeof made.failed === "string" && made.failed, `not converted: ${text.slice(0, 60)}`);
  return made.failed;
};
assert.equal(failed("<card><box><text>x</text></card>"), "<box> 没有闭合", "a tag not closed");
assert.equal(failed("<card><text>x</box></text></card>"), "<text> 没有闭合", "closed out of turn");
assert.equal(failed("<card>{#each [1, 2] as n}<text>{n}</text></card>"), "{#each} 没有闭合");
assert.match(failed("<card><text>x</text></card>\n<card></card>"), /不是一张卡片/, "two cards are no card");
assert.match(failed('<card><text title="no end>x</text></card>'), /引号没有结束/);
assert.equal(failed("<card>\n<text a=>x</text></card>"), "第 2 行认不出：>x</text></card>", "a tag that is none, where");
assert.equal(failed("<card><Foo><text>x</text></card>"), "<Foo> 没有闭合", "of a tag outside the vocabulary too");
assert.equal(failed("<card></text></card>"), "<card> 没有闭合");
assert.equal(failed("<card>{/each}</card>"), "<card> 没有闭合");
assert.equal(failed("<card><script>x</card>"), "<script> 没有闭合");
assert.equal(failed(`<card>${"<box>".repeat(CARD_LIMITS.depth)}${"</box>".repeat(CARD_LIMITS.depth)}</card>`), "嵌套超过 32 层", "deeper than its bound");
assert.ok(convertCard(`<card>${"<box>".repeat(CARD_LIMITS.depth - 1)}${"</box>".repeat(CARD_LIMITS.depth - 1)}</card>`).html, "as deep as its bound");
assert.equal(failed(`<card>{#each [${Array.from({ length: 201 }, (_, i) => i).join(",")}] as n}<text>{n}</text>{/each}</card>`), "{#each} 超过 200 项");
const many = `[${Array.from({ length: 100 }, (_, i) => i).join(",")}]`;
assert.equal(failed(`<card>{#each ${many} as a}{#each ${many} as b}<divider/>{/each}{/each}</card>`), "展开后超过 5000 个元素", "more elements than its bound once written out");
// A small text that would write out without end: its items counted whatever they hold, its words and values by their length; a
// value nested deeper than a card is none; marks that never end read in one pass. (A page with such a card draws it as it opens.)
{
  const items = `[${Array.from({ length: 200 }, (_, i) => i % 10).join(",")}]`;
  const nested = (inner, levels) => Array.from({ length: levels }).reduce((held) => `{#each ${items} as a}${held}{/each}`, inner);
  const at = performance.now();
  for (const inner of ["", " ", "x", "<Foo/>", "{a}"]) assert.equal(failed(`<card>${nested(inner, 20)}</card>`), "展开后超过 5000 个元素", `twenty {#each} of 200 around ${JSON.stringify(inner)}`);
  assert.equal(failed(`<card>${nested(`<text>${"字 ".repeat(5000)}</text>`, 1)}</card>`), "展开后超过 256 KB");
  assert.equal(failed(`<card>${nested(`<text>{${"n+".repeat(5000)}1}</text>`, 1)}</card>`), "展开后超过 256 KB", "an expression as written counted too");
  const deep = convertCard(`<card gap={${"[".repeat(40000)}${"]".repeat(40000)}}><text>x</text></card>`);
  assert.ok(deep.html && deep.dropped.length === 1, "a value nested without end is an expression, not an error");
  for (const mark of ["[", "`", "**a ", "*a ", "_a ", "{", "{'", "{\"a", "{/*", "<!--", "{x's "]) assert.ok(convertCard(`<card><text>${mark.repeat(Math.floor(60000 / mark.length))}</text></card>`).html, `marks that never end: ${mark}`);
  assert.ok(performance.now() - at < 20000, `read in ${Math.round(performance.now() - at)} ms`);
}
assert.equal(failed(`<card>\n${"<divider/>\n".repeat(CARD_LIMITS.lines)}</card>`), "卡片超过 400 行或 100 KB");
assert.equal(failed(`<card><text>${"字".repeat(40 * 1024)}</text></card>`), "卡片超过 400 行或 100 KB");
speakIn("en");
assert.equal(failed('<card>\n  <Button label="go>\n</card>'), "a quote not closed on line 2", "said in English too");
speakIn("zh");

// ---------- where cards are: cardRegions ----------

const kinds = (text) => cardRegions(text).map((region) => `${region.kind}:${text.slice(region.start, region.end)}`);
assert.deepEqual(kinds("前\n<card>\n  <text>x</text>\n</card>\n后"), ["card:<card>\n  <text>x</text>\n</card>"], "a card at a line's start to its close");
assert.deepEqual(kinds('<badge color="danger">高</badge>\r\n<card><card></card></card>\r\n'), ['badge:<badge color="danger">高</badge>', "card:<card><card></card></card>"], "a badge alone on its line; nested cards one region; CRLF lines");
assert.deepEqual(kinds("<card>\n<text>甲</text>\n</card>\n\n<card>\n<text>乙</text>\n</card>").length, 2);
for (const [text, what] of [
  ["Use List<string> for that.", "List<string>"],
  ["a < b and c > d", "comparisons"],
  ["<div>\n  <p>x</p>\n</div>", "HTML"],
  ["正文里说 `<card>` 元素，\n用 </card> 结束。", "a card named in prose"],
  ["```\n<card>\n</card>\n```", "a card in a fenced code block"],
  ["~~~~md\n<card></card>\n~~~~", "in a fence of tildes"],
  ["  <card>\n  </card>", "an indented card"],
  ['状态：<badge color="danger">高</badge> 其余', "a badge amid words"],
  ["<badge>   </badge>", "a badge of no words"],
  ["<Card>\n</Card>", "<Card>"],
  ["<cards>\n</cards>", "<cards>"],
  ["<card>\n  <text>never closed</text>", "a card never closed"],
  ["<card><text>x</text></card> and words after", "words after its close"],
  ["</card>\n<card>", "a close before an open"],
  [`<card>\n${"<divider/>\n".repeat(CARD_LIMITS.lines)}</card>`, "over 400 lines"],
]) assert.deepEqual(cardRegions(text), [], `none: ${what}`);
assert.deepEqual(kinds("```\n<card></card>\n```\n<card></card>"), ["card:<card></card>"], "after a fence closes");

// ---------- badgeOf ----------

assert.deepEqual(badgeOf('<badge color="danger">先处理</badge>'), { words: "先处理", color: "red" });
assert.deepEqual(badgeOf('  <badge color={"warning"} size="sm">稍后</badge>  '), { words: "稍后", color: "orange" });
assert.deepEqual(["success", "info", "discovery", "secondary", "primary", "none", "SUCCESS"].map((color) => badgeOf(`<badge color="${color}">x</badge>`).color), ["green", "blue", "purple", "gray", "gray", "gray", "green"]);
assert.deepEqual(badgeOf("<badge>普通</badge>"), { words: "普通", color: "gray" });
for (const line of ["<badge>a</badge> b", "<badge><b>a</b></badge>", "<badge onClick={x}>a</badge>", "<badge>{item}</badge>", "<badge></badge>", "<badges>a</badges>"]) assert.equal(badgeOf(line), null, line);

// ---------- icons ----------

assert.ok(lucideIcon("shield-check") && lucideIcon("triangle-alert") && lucideIcon("alert-triangle") === lucideIcon("triangle-alert"), "Lucide's names, an old name its new one's");
assert.equal(lucideIcon("no-such-picture"), null);
assert.equal(lucideIcon("__proto__"), null);

// ---------- a paste of an answer (tests/unit/fixtures/paste/ai-widgets.md) ----------

const answer = fs.readFileSync(new URL("./fixtures/paste/ai-widgets.md", import.meta.url), "utf8");
const clipboard = (types) => ({ types: Object.keys(types), getData: (type) => types[type] ?? "" });
const pasted = (types) => {
  const read = readExternal(clipboard(types), { base: "https://studio.test/page" });
  assert.equal(read.kind, "blocks");
  const blocks = toBlocks(read.specs);
  assert.deepEqual(checkBlocks(blocks), blocks, "blocks the clipboard's own check takes too");
  return { read, blocks };
};
const brief = (blocks) => blocks.map((b) => b.type + (b.type === "code" ? `(${b.language})` : "") + (b.blocks ? `[${brief(b.blocks)}]` : b.lists?.length ? `[${brief(b.lists)}]` : "")).join(" ");
const expected = "heading2 paragraph code(gallery) table paragraph bullets[item item] code(gallery-card) numbers[item item] paragraph";
{
  const { read, blocks } = pasted({ "text/plain": answer });
  assert.equal(brief(blocks), expected, "a paragraph, a card a visual block, the table, a badge, the lists, a card of a button, a citation's line");
  assert.equal(read.failedCards, undefined, "both drawn: nothing for the paste to say");
  const [visual, kept] = blocks.filter((block) => block.type === "code");
  assert.ok(visual.text.startsWith("<style>\n.card {") && visual.text.includes("报名情况"), "the card's HTML");
  assert.equal(visual.showTitle, false, "no title row (a Markdown page writes a bare ```gallery)");
  keptWhole(visual.text, "the pasted card");
  keptBySanitizer(visual.text, "the pasted card");
  assert.equal(kept.text, answer.slice(answer.indexOf("<card>\n  <Button"), answer.indexOf("</card>", answer.indexOf("<Button")) + 7), "a card whose HTML would not hold all of it kept as written, to the character");
  assert.equal(kept.showTitle, false);
  assert.match(convertCard(kept.text).html, /<span class="button">立即报名<\/span>/, "which the page draws");
  // One whose tags do not pair: an html code block of its text as written, which the paste says.
  const broken = "<card>\n  <row>\n  <text>一</text>\n</card>";
  const { read: unread, blocks: [code] } = pasted({ "text/plain": `${broken}\n\n正文` });
  assert.deepEqual([unread.failedCards, code.language, code.text], [1, "html", broken]);
  assert.equal(blocks[4].html, '<strong><span class="doc-text-orange">待确认</span></strong>', "a badge on its line its words bold in its color");
  assert.equal(blocks[3].rows.length, 3, "the table as it is");
  assert.deepEqual(blocks[5].blocks.map((item) => item.html), ["场地钥匙找前台拿", "结束后记得关灯"], "the list after it as it is");
  assert.equal(blocks.at(-1).html, "细节见 活动说明.md 第二页。", "a citation taken out, its link's words alone");
  // Its HTML beside it (ChatGPT's nested divs): the text read all the same.
  const nested = `<div><div><p>周末活动安排</p></div><div><div><div>报名情况</div><div>手作课</div></div></div></div>`;
  assert.equal(brief(pasted({ "text/html": nested, "text/plain": answer }).blocks), expected, "text/html beside it: the text read");
  // CRLF, U+2028 between lines: the same blocks.
  assert.equal(brief(pasted({ "text/plain": answer.replace(/\n/g, "\r\n") }).blocks), expected, "CRLF");
  assert.equal(brief(pasted({ "text/plain": answer.replace(/\n/g, "\u2028") }).blocks), expected, "U+2028");
  // A Markdown page's blocks (its profile's degrade): the visual block a code block of language gallery, the badge's color kept.
  const { blocks: kept2, dropped } = degradeBlocks(blocks, profileOf("markdown"));
  assert.equal(dropped, 0, "nothing left out on a Markdown page");
  assert.equal(brief(kept2), expected);
  assert.equal(kept2[4].html, blocks[4].html, "the badge's color on a Markdown page (its profile has colors)");
}
// No card: the HTML read as before; a badge on its line alone (no HTML) colored bold; a citation in one line taken out.
{
  const read = readExternal(clipboard({ "text/html": "<div><div><p>甲</p><p>一</p></div><div><p>乙</p><p>二</p></div></div>", "text/plain": "甲\n一\n乙\n二" }), {});
  const shape = (blocks) => blocks.map((b) => b.type === "columns" ? `columns(${b.columns.map((c) => shape(c.blocks)).join(" | ")})` : b.type + (b.blocks ? `[${shape(b.blocks)}]` : "")).join(" ");
  assert.equal(shape(toBlocks(read.specs)), "columns(highlight[paragraph paragraph] | highlight[paragraph paragraph])", "HTML without a card read as HTML (ChatGPT's bare divs as before)");
  assert.equal(read.failedCards, undefined);
  const badge = readExternal(clipboard({ "text/plain": '<badge color="success">完成</badge>' }), {});
  assert.deepEqual(badge, { kind: "rich", title: [["完成", [["b"], ["h", "green"]]]] }, "a badge alone: colored bold words");
  const cited = readExternal(clipboard({ "text/plain": "见附件 :contentReference[oaicite:3]{index=3}" }), {});
  assert.deepEqual(cited, { kind: "plain", text: "见附件" }, "a citation of one line taken out");
  assert.deepEqual(readExternal(clipboard({ "text/plain": "a < b" }), {}), { kind: "plain", text: "a < b" });
}
// Pasted Markdown's ```gallery and ```gallery-card keep their language (a whole document's import always did).
{
  const specs = fromMarkdown("```gallery\n<div>x</div>\n```\n\n```gallery-card\n<card></card>\n```\n\n```Gallery\n<p>y</p>\n```");
  assert.deepEqual(toBlocks(specs).map((block) => [block.type, block.language, block.text]), [["code", "gallery", "<div>x</div>"], ["code", "gallery-card", "<card></card>"], ["code", "gallery", "<p>y</p>"]]);
  assert.deepEqual(toBlocks(fromMarkdown("```unknownlang\nx\n```")).map((block) => block.language), [undefined], "another language the kit does not know as before");
  // A card in a list item's fenced code, or in an indented one, stays code; one after it converted.
  const { specs: inList, cards } = fromPastedMarkdown("- 例子：\n\n  ```\n  <card></card>\n  ```\n\n<card><text>真的</text></card>");
  assert.equal(cards, 1);
  assert.deepEqual(toBlocks(inList).flatMap((block) => [block, ...(block.blocks ?? [])]).filter((block) => block.type === "code").map((block) => [block.language, block.text.startsWith("<style>") ? "html" : block.text]), [[undefined, "<card></card>"], ["gallery", "html"]], "the fence's card its code as it is");
  // A paste's text with no card at all: fromMarkdown's specs.
  const plain = "# 标题\n\n- 一\n- 二\n\n| a | b |\n| - | - |\n| 1 | 2 |";
  assert.deepEqual(fromPastedMarkdown(plain).specs, fromMarkdown(plain), "no card: as fromMarkdown reads it");
  // A placeholder's private mark the text already holds: another mark.
  const marked = fromPastedMarkdown("\uE0000\uE001 已有\n<card><text>x</text></card>");
  assert.deepEqual(toBlocks(marked.specs).map((block) => [block.type, block.language ?? block.html]), [["paragraph", "\uE0000\uE001 已有"], ["code", "gallery"]]);
}

// ---------- served to the page ----------
// The editor's paste imports the converter by the editor's route (/__gallery/edit/src/shared/visual/…, src/server/app-routes.mjs
// browserModule): it and each module it imports, to the last, one the route serves, by a relative path.
{
  const { servedModule } = await import("../../src/server/app-routes.mjs");
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    assert.ok(servedModule(file), `${file}: the editor's route serves it`);
    for (const found of fs.readFileSync(file, "utf8").matchAll(/^\s*import\s[^"';]*?from\s*["']([^"']+)["']|^\s*import\s*["']([^"']+)["']/gm)) {
      const spec = found[1] ?? found[2];
      assert.ok(spec.startsWith("."), `${file} imports ${spec}: only a relative path resolves on the route`);
      visit(fileURLToPath(new URL(spec, pathToFileURL(file))));
    }
  };
  visit(fileURLToPath(new URL("../../src/shared/visual/cards.mjs", import.meta.url)));
  assert.ok(seen.size >= 4, "cards.mjs, its icons, escape and i18n");
}

globalThis.DOMParser = saved.DOMParser;
globalThis.Node = saved.Node;
console.log(`Checked an AI answer's cards pasted (src/shared/visual/cards.mjs): four cards of its shapes (a ring and bars, settings, a receipt of an {#each}, a quadrant in SVG) as HTML of the vocabulary's rules and Gallery's variables, words between tags, inline badges and icons, every attribute of the vocabulary, the plan's 4.6 rules on all and the sanitizer's own report empty on ${reported.length}, buttons, pictures, fields, expressions, actions and scripts degraded alone and said, the cards it cannot read kept whole (one said in English), texts that would write out without end, 16 texts no card, badges' colors, Lucide's icons, the route serving them to the page, and a paste of an answer (a visual block, a gallery-card block, a badge colored, a citation out; with HTML beside it, CRLF, U+2028, on a Markdown page), pasted Markdown's gallery fences.`);
