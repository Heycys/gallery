import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ALERT_LOOKS, CALLOUT_LOOKS, TITLED_TYPES, alertIcon as menuAlertIcon, calloutIcon, titledIcon, titledType } from "../../src/shared/markdown-looks.mjs";
import { CALLOUT_KINDS } from "../../src/shared/components/callout.mjs";
import { CALLOUT_TYPE, calloutName } from "../../src/shared/components/markdown.mjs";

// Obsidian's callouts are drawn twice over: the kit's styles/markdown.css draws the blocks (each type's color and its
// Lucide icon as a mask), src/shared/markdown-looks.mjs the editor's menus (the block menu's 类型, the "/" menu's
// 提示块). The two are written apart; this keeps them one: each of the thirteen types of CALLOUT_LOOKS, with its aliases,
// has one rule of the CSS, of its colors and of its icon (the same elements, the same attributes); any other type, the
// empty one too, a note's color and icon (the first rule, before the types' own: Obsidian 1.14.5 draws `[!custom]` so).
// And the icons Obsidian 1.14.5 draws that Lucide has drawn anew since lucide-static 0.469.0 (flame: tip, hint,
// important; list: example) are its, and the default title is Obsidian's (calloutName).

const css = readFileSync(new URL("../../src/render/kit/styles/markdown.css", import.meta.url), "utf8");

// An icon's elements, each its tag and its attributes in order of name: from a data URI's SVG (its quotes ' or ") or
// from markup.
const elements = (svg) => [...svg.matchAll(/<(path|rect|circle|line|polyline|polygon|ellipse)\b([^>]*?)\/?>/g)].map(([, tag, rest]) => {
  const attributes = [...rest.matchAll(/([\w-]+)=(?:"([^"]*)"|'([^']*)')/g)].map(([, name, a, b]) => `${name}=${a ?? b}`).sort();
  return `${tag} ${attributes.join(" ")}`;
});
const iconOf = (declarations) => {
  const found = /--doc-md-callout-icon:\s*url\("data:image\/svg\+xml,([^"]*)"\)/.exec(declarations);
  return found ? elements(decodeURIComponent(found[1])) : null;
};
const colorsOf = (declarations) => /--doc-md-callout:\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/i.exec(declarations)?.slice(1, 3) ?? null;

// The rules of a callout's type: { types (the data-md-callout values of its selector), declarations }.
const rules = [...css.matchAll(/^((?:blockquote\[data-md-callout="[^"]*"\](?:,\s*)?)+)\s*\{([^}]*)\}/gm)].map(([, selector, declarations]) => ({
  types: [...selector.matchAll(/data-md-callout="([^"]*)"/g)].map((match) => match[1]),
  declarations,
}));
assert.equal(rules.length, CALLOUT_LOOKS.length, `one rule for each of the ${CALLOUT_LOOKS.length} types (${rules.map((rule) => rule.types[0]).join(", ")})`);
for (const [type, aliases, [light, dark], markup] of CALLOUT_LOOKS) {
  const rule = rules.find((each) => each.types[0] === type);
  assert.ok(rule, `${type}: a rule`);
  assert.deepEqual(rule.types, [type, ...aliases], `${type}: its aliases, in the menu's order`);
  assert.deepEqual(colorsOf(rule.declarations), [light, dark], `${type}: its colors, light and dark`);
  assert.deepEqual(iconOf(rule.declarations), elements(markup), `${type}: its icon, element for element`);
}

// Any other type (`[!custom]`, `[!note|wide]`'s type is note, `[! ]` the empty one): the rule of every callout, before
// the types' own (the same weight: the later wins), a note's color and its icon.
const [note] = CALLOUT_LOOKS;
const bases = [...css.matchAll(/^blockquote\[data-md-callout\]\s*\{([^}]*)\}/gm)].map((match) => ({ at: match.index, declarations: match[1] }));
const colored = bases.find((rule) => colorsOf(rule.declarations));
const iconed = bases.find((rule) => iconOf(rule.declarations));
assert.ok(colored && iconed, "the rule of every callout gives a color and an icon");
assert.deepEqual(colorsOf(colored.declarations), note[2], "any other type: a note's colors");
assert.deepEqual(iconOf(iconed.declarations), elements(note[3]), "any other type: a note's icon (a pencil), no square of color");
const firstType = css.search(/^blockquote\[data-md-callout="/m);
assert.ok(colored.at < firstType && iconed.at < firstType, "before the types' own rules");

// The icons Obsidian 1.14.5 draws where Lucide's drawings changed (its callouts' and its panes' svg.lucide-flame and
// svg.lucide-list): Lucide's of now.
const OBSIDIAN_FLAME = ["path d=M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4"];
const OBSIDIAN_LIST = ["path d=M3 5h.01", "path d=M3 12h.01", "path d=M3 19h.01", "path d=M8 5h13", "path d=M8 12h13", "path d=M8 19h13"];
assert.deepEqual(elements(CALLOUT_LOOKS.find(([type]) => type === "tip")[3]), OBSIDIAN_FLAME, "tip, hint, important: the flame Obsidian draws");
assert.deepEqual(elements(CALLOUT_LOOKS.find(([type]) => type === "example")[3]), OBSIDIAN_LIST, "example: the list Obsidian draws");

// The default title (Obsidian 1.14.4) and the type's form.
assert.deepEqual(["note", "bad-type-two", "note-x", "bad_type", "faq", "summary", "my-type", ""].map(calloutName), ["Note", "Bad type two", "Note x", "Bad_type", "Faq", "Summary", "My type", ""]);
assert.ok(CALLOUT_TYPE.test("") && CALLOUT_TYPE.test("my-type") && !CALLOUT_TYPE.test("note|wide") && !CALLOUT_TYPE.test("a b") && !CALLOUT_TYPE.test('a"b'), "a type: no `|`, no space, no quote; the empty one too");

// GitHub's alerts (0.5.2's notes 6.2): the editor's callout of a type (`.doc-callout[data-callout]`) shares every rule the old
// `blockquote[data-md-alert]` has, the base, its title row (::before), its icon (::after) and each type's colors, icon and name,
// GitHub's five of ALERT_LOOKS, the types the callout takes (CALLOUT_KINDS); callout.css takes its fill off. The base rules
// match those five values alone (`TYPED`): a callout of another value (an Agent's `info`, `WARNING`) is one of none to the
// editor and the export (calloutKindOf), and is drawn so, its fill, no line of an undefined color, no empty title row.
assert.deepEqual(ALERT_LOOKS.map(([type]) => type), CALLOUT_KINDS, "the menu's five, the callout's types");
const TYPED = `.doc-callout:is(${CALLOUT_KINDS.map((type) => `[data-callout="${type}"]`).join(", ")})`;
const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
for (const pseudo of ["", "::before", "::after"]) {
  assert.match(css, new RegExp(`^blockquote\\[data-md-alert\\]${pseudo}, ${literal(TYPED)}${pseudo} \\{`, "m"), `the base rule${pseudo} shared, the five alone`);
}
assert.doesNotMatch(css, /\.doc-callout\[data-callout\]\s*[{,:]/, "no rule for any value of data-callout");
const alertIcon = (declarations) => {
  const found = /--doc-md-alert-icon:\s*url\("data:image\/svg\+xml,([^"]*)"\)/.exec(declarations);
  return found ? decodeURIComponent(found[1]).match(/ d='([^']*)'/)?.[1] ?? null : null;
};
// A callout with a title outside a vault (0.5.5: `main[data-md-page]` of no `obsidian`) has the colors and icon of its type's alert, the
// note's where it is none's (below).
const PLAIN = ':where(main[data-md-page]:not([data-md-page="obsidian"]))';
const plainNames = { note: null, tip: ["tip", "hint"], important: ["important"], warning: ["warning", "attention"], caution: ["caution"] };
const plainOf = (type) => `${PLAIN} blockquote${plainNames[type] ? `:is(${plainNames[type].map((name) => `[data-md-callout="${name}"]`).join(", ")})` : "[data-md-callout]"}`;
for (const [type, name, [light], path] of ALERT_LOOKS) {
  const rule = new RegExp(`^blockquote\\[data-md-alert="${type}"\\], \\.doc-callout\\[data-callout="${type}"\\], ${literal(plainOf(type))} \\{([^}]*)\\}`, "m").exec(css);
  assert.ok(rule, `${type}: one rule for the old quote, the callout and a plain folder's callout with a title`);
  assert.ok(rule[1].includes(`light-dark(${light},`), `${type}: its color (${light})`);
  assert.equal(alertIcon(rule[1]), path, `${type}: its Octicon`);
  assert.match(css, new RegExp(`^blockquote\\[data-md-alert="${type}"\\]::before, \\.doc-callout\\[data-callout="${type}"\\]::before \\{ content: "${name}"; \\}`, "m"), `${type}: its name, ${name}`);
}
// Outside a vault: every type but the ten Obsidian alone has, with their aliases, takes the alert's color, line and icon (GitHub's
// five, their aliases, and any name neither has, `[!注意]`), in a rule after the thirteen's; what the block menu calls each the same
// (titledType, titledIcon); the box a line at its left, no fill, square.
const OTHERS = CALLOUT_LOOKS.filter(([type]) => !CALLOUT_KINDS.includes(type)).flatMap(([type, aliases]) => [type, ...aliases]);
const mapped = css.lastIndexOf(`${PLAIN} blockquote[data-md-callout]:not(${OTHERS.map((name) => `[data-md-callout="${name}"]`).join(", ")}) { --doc-md-callout: var(--doc-md-alert); --doc-md-callout-line: var(--doc-md-alert-line); --doc-md-callout-icon: var(--doc-md-alert-icon); }`);
assert.ok(mapped > css.lastIndexOf('blockquote[data-md-callout="quote"]'), "outside a vault: GitHub's look for all but Obsidian's own types, after their rules");
assert.deepEqual(TITLED_TYPES, [...CALLOUT_KINDS, "abstract", "info", "todo", "success", "question", "failure", "danger", "bug", "example", "quote"], "the menu's rows there: GitHub's five, then Obsidian's others");
assert.deepEqual(["important", "caution", "hint", "attention", "tldr", "faq", "注意", ""].map(titledType), ["important", "caution", "tip", "warning", "abstract", "question", "note", "note"], "what each is drawn as");
assert.deepEqual(["warning", "attention", "bug", "注意"].map(titledIcon), [menuAlertIcon("warning"), menuAlertIcon("warning"), calloutIcon("bug"), menuAlertIcon("note")], "and its icon in the menu");
assert.match(css, new RegExp(`^${literal(PLAIN)} blockquote\\[data-md-callout\\] \\{[^}]*border-left:\\s*\\.25em solid var\\(--doc-md-callout-line, var\\(--doc-md-callout\\)\\);\\s*border-radius:\\s*0;\\s*background:\\s*none;`, "m"), "a line at its left, no fill");
const calloutCss = readFileSync(new URL("../../src/render/kit/styles/callout.css", import.meta.url), "utf8");
assert.match(calloutCss, new RegExp(`^${literal(TYPED)} \\{[^}]*background:\\s*none`, "m"), "a callout of a type: no fill (callout.css), the five alone");
assert.doesNotMatch(calloutCss, /\.doc-callout\[data-callout\]\s*[{,:]/, "no fill taken off another value's");

console.log("callout-looks: ok");
