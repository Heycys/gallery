import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { PREFERENCES, PREFERENCES_KEY, preference, setPreference } from "../../src/shared/preferences.mjs";
import { HIGHLIGHT_ICON, keptCalloutType, keptIcon, newCalloutType, newHighlightLook, rememberNewBlock } from "../../src/shared/new-blocks.mjs";
import { captureLayout, prepareBlock } from "../../src/editor/page/core.mjs";
import { convertBlock, convertContainer } from "../../src/editor/page/convert.mjs";
import { dressNew, isFresh, newObsidianCallout, rememberCallout, rememberPanel } from "../../src/editor/page/new-blocks.mjs";
import { setProfile } from "../../src/editor/page/profile.mjs";
import { create as calloutPage } from "../../src/editor/components/callout/page.mjs";
import { create as quotePage } from "../../src/editor/components/quote/page.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument } from "../../src/editor/source.mjs";

// 0.5.2's notes 6.3, new blocks' defaults (src/shared/new-blocks.mjs, src/editor/page/new-blocks.mjs; docs/editor.md "New blocks'
// defaults"): the five preferences and their defaults; what a new callout and highlight block take where they are made (a Gallery
// document, a plain Markdown page, an Obsidian vault); what the reader's picks keep while 自动记忆新建偏好 is on (a callout's 类型,
// any; a highlight block's color and icon while it is new and has no words), and that nothing is kept with it off; the server
// writing a highlight block made so. The settings and a page's picker: scenario newBlockPrefs.

// A localStorage of this test alone (the preferences read it on every call); the process's own put back after.
const kept = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
const memory = new Map();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: { getItem: (key) => (memory.has(key) ? memory.get(key) : null), setItem: (key, value) => memory.set(key, String(value)), removeItem: (key) => memory.delete(key) },
});
const savedDocument = globalThis.document;
const reset = (values = {}) => {
  memory.clear();
  if (Object.keys(values).length) memory.set(PREFERENCES_KEY, JSON.stringify(values));
};
// A page's profile set (null a Gallery document's: everything), as the page sets it as it starts.
const profiled = (document, name, dialect = null) => {
  globalThis.document = document;
  setProfile(name, dialect);
};

try {
  // ---------- the preferences ----------
  {
    reset();
    assert.equal(PREFERENCES.rememberNewBlocks, true, "自动记忆新建偏好 on by default");
    assert.equal(PREFERENCES.newCallout, "", "a new callout of no type by default");
    assert.equal(PREFERENCES.newHighlightColor, "", "a new highlight block's background the default");
    assert.equal(PREFERENCES.newHighlightIcon, "💡", "and its icon 💡");
    assert.equal(PREFERENCES.newCodeTitle, true, "a new code block shows its title");
    setPreference("newHighlightIcon", "");
    assert.equal(preference("newHighlightIcon"), "", "none is a value kept, not the default");
    setPreference("newCodeTitle", false);
    assert.equal(preference("newCodeTitle"), false);
  }

  // ---------- where a new callout is made: its type ----------
  {
    assert.equal(newCalloutType("gallery", ""), "", "none: none in a Gallery document or a plain Markdown page");
    assert.equal(newCalloutType("gallery", "warning"), "warning", "one of GitHub's five as it is");
    assert.equal(newCalloutType("gallery", "bug"), "", "a vault's type of its own: none outside a vault");
    assert.equal(newCalloutType("gallery", "danger"), "", "an alias of Obsidian's (its error): none outside a vault");
    assert.equal(newCalloutType("obsidian", ""), "note", "none in a vault: a note (Obsidian's default)");
    assert.equal(newCalloutType("obsidian", "bug"), "bug", "a vault's type in a vault");
    assert.equal(newCalloutType("obsidian", "warning"), "warning", "GitHub's warning: Obsidian's warning");
    assert.equal(newCalloutType("obsidian", "important"), "important", "GitHub's important: a word Obsidian reads (its tip)");
    assert.equal(newCalloutType("gallery", "<script>"), "", "anything else: none");
    assert.equal(newCalloutType("obsidian", "<script>"), "note");
    assert.ok(keptCalloutType("") && keptCalloutType("caution") && keptCalloutType("faq") && !keptCalloutType("x y") && !keptCalloutType(null));
  }

  // ---------- where a new highlight block is made: its color and icon ----------
  {
    const stored = (color, icon) => ({ color, icon });
    assert.deepEqual(newHighlightLook({}, stored("", "💡")), { color: null, icon: "💡" }, "the defaults: no color, 💡");
    assert.deepEqual(newHighlightLook({}, stored("blue", "")), { color: "blue", icon: null }, "blue and no icon");
    assert.deepEqual(newHighlightLook({ pictures: false }, stored("blue", "")), { color: "blue", icon: null }, "on a Markdown page as well");
    assert.deepEqual(newHighlightLook({}, stored("red", "/icons/airplane_blue.svg")), { color: "red", icon: "/icons/airplane_blue.svg" }, "an icon of the 图标 tab in a Gallery document");
    assert.deepEqual(newHighlightLook({ pictures: false }, stored("red", "/icons/airplane_blue.svg")), { color: "red", icon: HIGHLIGHT_ICON }, "on a Markdown page (one emoji alone): 💡");
    assert.deepEqual(newHighlightLook({ pictures: false }, stored("", "🔥")), { color: null, icon: "🔥" }, "an emoji on a Markdown page");
    assert.deepEqual(newHighlightLook({ colors: false }, stored("blue", "🔥")), { color: null, icon: "🔥" }, "where no color is written (a vault's): none");
    assert.deepEqual(newHighlightLook({}, stored("teal", "assets/a.png")), { color: null, icon: HIGHLIGHT_ICON }, "a color or icon it cannot keep: the defaults");
    assert.ok(keptIcon("") && keptIcon("🔥") && keptIcon("/icons/airplane_blue.svg") && !keptIcon("assets/a.png") && !keptIcon("x"), "none, an emoji or an icon of the set; never a picture");
  }

  // ---------- what the reader's picks keep ----------
  {
    reset();
    assert.equal(rememberNewBlock("newCallout", "warning"), true, "on (the default): a pick kept");
    assert.equal(preference("newCallout"), "warning");
    assert.equal(rememberNewBlock("newCallout", ""), true, "无类型 kept too");
    assert.equal(preference("newCallout"), "");
    assert.equal(rememberNewBlock("newHighlightIcon", "assets/x.png"), false, "a picture never");
    assert.equal(preference("newHighlightIcon"), "💡");
    assert.equal(rememberNewBlock("newCodeTitle", false), false, "a code block's title: 设置 alone");
    assert.equal(rememberNewBlock("rememberNewBlocks", false), false, "nor the switch itself");
    setPreference("rememberNewBlocks", false);
    assert.equal(rememberNewBlock("newCallout", "tip"), false, "off: nothing a page does keeps a pick");
    assert.equal(preference("newCallout"), "", "the default as it was");
    setPreference("newCallout", "tip");
    assert.equal(preference("newCallout"), "tip", "设置 sets it, on or off");
  }

  // ---------- a callout's 类型 picked ----------
  {
    reset();
    const { document } = new JSDOM(`<main class="doc-page"><div class="doc-callout" id="c"><p>字</p></div><blockquote data-md-callout="tip" id="q"><div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Tip"></span></div><p>库里</p></blockquote></main>`).window;
    const looks = [];
    const look = (target, change) => (looks.push([target.id, change]), true);
    const run = (page, id, label) => page.menuItems(document.getElementById(id))[0].submenu().find((row) => row.label === label).run();
    const callout = calloutPage({ look });
    run(callout, "c", "Warning");
    assert.equal(preference("newCallout"), "warning", "Warning picked: the next new callout's");
    run(callout, "c", "无类型");
    assert.equal(preference("newCallout"), "", "无类型 picked: none is the next one's (the callout itself already of none: no change to it)");
    assert.deepEqual(looks, [["c", { attributes: { "data-callout": "warning" } }]], "the callout changed where its type did alone");
    const quote = quotePage({ look, struct: () => {}, say: () => {}, limitText: () => "" });
    run(quote, "q", "Bug");
    assert.equal(preference("newCallout"), "bug", "a vault's Bug picked: kept as it is");
    run(quote, "q", "Tip");
    assert.equal(preference("newCallout"), "tip", "its own type picked again: kept as well");
    setPreference("rememberNewBlocks", false);
    run(callout, "c", "Caution");
    assert.equal(preference("newCallout"), "tip", "自动记忆 off: a pick changes the block alone");
    assert.equal(rememberCallout(null), false);
  }

  // ---------- made on a page ----------
  {
    // (Its text blocks the page's editable ones, as they are while it is edited.)
    const page = (body) => new JSDOM(`<main class="doc-page">${body.replace(/<(p|li)( |>)/g, '<$1 contenteditable="true" data-ge-new=""$2')}</main>`).window.document;
    // A Gallery document: blue, no icon.
    reset({ newHighlightColor: "blue", newHighlightIcon: "", newCallout: "warning" });
    let document = page(`<p id="a">一</p><p id="b"></p><p id="c">三</p><ul><li id="item">项</li></ul>`);
    profiled(document, null);
    convertBlock(document.getElementById("b"), "highlight", { fresh: true });
    let panel = document.querySelector(".doc-panel");
    assert.ok(panel.classList.contains("doc-highlight-blue") && !panel.querySelector(".doc-icon"), `a new highlight block: blue, no icon (${panel.outerHTML})`);
    assert.equal(isFresh(panel), true, "new, no words: its color and icon are the next one's");
    assert.equal(rememberPanel(panel, { color: "red" }), true);
    assert.equal(preference("newHighlightColor"), "red");
    assert.equal(rememberPanel(panel, { icon: "🔥" }), true);
    assert.equal(preference("newHighlightIcon"), "🔥");
    panel.querySelector("p").textContent = "有字了";
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(isFresh(panel), false, "words typed: no new one any more");
    panel.querySelector("p").textContent = "";
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(isFresh(panel), false, "emptied again: still none");
    assert.equal(rememberPanel(panel, { color: "green" }), false, "its color changed now: the next one's as it was");
    assert.equal(preference("newHighlightColor"), "red");
    // One made of a block with words in it: what is done to it is its own.
    convertBlock(document.getElementById("c"), "highlight");
    const worded = [...document.querySelectorAll(".doc-panel")].find((each) => each.textContent.includes("三"));
    assert.ok(worded.classList.contains("doc-highlight-red") && worded.querySelector(".doc-icon")?.textContent === "🔥", "turned into one: the defaults as well");
    assert.equal(isFresh(worded), false, "but with words: not a new one");
    // A callout: its type; in a list item (GitHub reads no alert there) none.
    convertBlock(document.getElementById("a"), "callout", { fresh: true });
    assert.equal(document.querySelector(".doc-callout").getAttribute("data-callout"), "warning", "a new callout: Warning");
    const nested = document.createElement("div");
    nested.className = "doc-callout";
    document.getElementById("item").append(nested);
    dressNew(nested, "callout");
    assert.equal(nested.hasAttribute("data-callout"), false, "one made in a list item: of none");
    nested.remove();
    // A highlight block turned into a callout and back.
    convertContainer(document.querySelector(".doc-callout"), "highlight");
    const back = [...document.querySelectorAll(".doc-panel")].at(-1);
    assert.ok(back.classList.contains("doc-highlight-red") && back.querySelector(".doc-icon"), "a callout turned into a highlight block: the defaults");

    // A plain Markdown page: an icon of the set is 💡; a vault's type none; its color kept.
    reset({ newHighlightColor: "blue", newHighlightIcon: "/icons/airplane_blue.svg", newCallout: "bug" });
    document = page(`<p id="a"></p><p id="b"></p>`);
    profiled(document, "markdown");
    convertBlock(document.getElementById("a"), "highlight", { fresh: true });
    panel = document.querySelector(".doc-panel");
    assert.ok(panel.classList.contains("doc-highlight-blue") && panel.querySelector(".doc-icon")?.textContent === "💡", `a Markdown page: blue, 💡 for an icon it cannot write (${panel.outerHTML})`);
    convertBlock(document.getElementById("b"), "callout", { fresh: true });
    assert.equal(document.querySelector(".doc-callout").hasAttribute("data-callout"), false, "Bug, a vault's: none on a plain Markdown page");

    // An Obsidian vault: none is a note; a vault's type as it is.
    profiled(page(""), "markdown", { obsidian: true });
    reset({ newCallout: "" });
    assert.equal(newObsidianCallout(), "note", "none in a vault: a note");
    reset({ newCallout: "bug" });
    assert.equal(newObsidianCallout(), "bug");
  }

  // ---------- the server writes one made so ----------
  {
    reset({ newHighlightColor: "blue", newHighlightIcon: "" });
    profiled(new JSDOM("").window.document, null);
    const source = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="gallery:format" content="1"><meta name="gallery:id" content="11111111-2222-4333-8444-555555555555"><title>文档</title></head><body>
<main class="doc-page" data-doc-id="11111111-2222-4333-8444-555555555555">
  <header class="doc-header"><h1 class="doc-title">文档</h1></header>
  <p>一</p>
  <p>重点</p>
</main>
</body></html>
`;
    const { html, map } = instrument(source);
    const { document } = new JSDOM(html).window;
    const baselines = new Map();
    for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
    let layout = captureLayout(document, map);
    const commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
    convertBlock([...document.querySelectorAll("main > p")].at(-1), "highlight");
    const built = commits.build();
    const receipt = commitEdits({ current: source, ...built.request, opening: source, seal: hashOf(`test:${source}`) });
    assert.deepEqual([...(receipt.units ?? []), ...(receipt.texts ?? [])].filter((entry) => entry.status !== "applied"), [], "every change applied");
    assert.match(receipt.text, /<div class="doc-panel doc-highlight-blue"[^>]*>\s*<p[^>]*>重点<\/p>\s*<\/div>/, `written blue, no icon: ${receipt.text}`);
  }
} finally {
  if (globalThis.document) setProfile(null);
  globalThis.document = savedDocument;
  if (kept) Object.defineProperty(globalThis, "localStorage", kept);
  else delete globalThis.localStorage;
}
console.log("new-block-prefs: ok");
