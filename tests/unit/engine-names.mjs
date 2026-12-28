import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { COMPONENTS, descriptionOf } from "../../src/editor/components/registry.mjs";
import { componentOf } from "../../src/shared/components/index.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// The engines read a component's definition, they do not know it by name (docs/editor.md, "Component
// definitions"). This counts, in each engine file, the places that name a concrete component:
//
//   a string      any string in the code that is a component's name, wherever it stands: a comparison
//                 of any kind in either order, a case label, a list, a return, a value (those of a
//                 data-ge-* attribute among them). The names are the registry's unit kinds, box kinds,
//                 block types and host kinds, so a new component is counted without a hand list (but
//                 "text" and "label", two host kinds that are everyone's words for a text and a label).
//   an object     each key that is a name, in a literal with two or more such keys (a table by component)
//   a predicate   a use of an isX imported from a component's folder (isCode(node))
//   an import     anything else imported from a component's folder (components/registry.mjs and
//                 components/pages.mjs are no component's: they are how an engine reads the fields)
//   a page object a read of `pages.flowchart`, or a binding of one out of `pages`
//                 (const { columns, sheets: tabs } = pages), by any component's name
//   a selector    a matches, closest, querySelector or classList.contains of a doc-* name, or a
//                 matches, closest or querySelector of the tag of a component's blocks or parts
//   a class       a .doc-* selector in any other string: one held in a const, one in a style sheet
//   an attribute  a data-ge-* attribute that is one component's own, in any string (its folder
//                 sets it, no other folder does and core.mjs does not)
//   a tag         a comparison of a localName, tagName or tag with the tag of a component's blocks
//
// It reads the syntax tree, so comments and import paths are no places, and it counts what the engines
// say and not what they mean: a string that only reads like a name (a "file" that is a media route)
// counts too, which is why the numbers are a measure to bring down and not a list of faults; such a
// line, when it is new, raises its file's number, and its commit says why. A file with no such place
// has no entry in ENGINE_NAMES. src/editor/components is the components themselves,
// page/table/ a component's own tool (page/front-bar/ the front matter bar's), the kit and the starter what the engines serve: none of them is
// an engine.

const EVERYONES_WORDS = ["text", "label"];
const NAMES = [...new Set(COMPONENTS.flatMap((component) => ["units", "boxes", "types", "hosts"].flatMap((part) => Object.keys(component[part] ?? {}))))].filter((name) => !EVERYONES_WORDS.includes(name));
const TAGS = [...new Set(COMPONENTS.flatMap((component) => [
  ...Object.values(component.units ?? {}).flatMap((unit) => (unit.match ?? []).flatMap((rule) => rule.tag ?? [])),
  ...Object.values(component.types ?? {}).map((spec) => spec.tag),
]))].filter((tag) => tag !== "div");
const ROOTS = ["src/editor", "src/transfer", "src/render", "src/cli", "src/server"];
// page/front-bar/ is the front matter bar's own small editor (src/shared/components/markdown.mjs doc-md-front), as page/table/ is
// the table's: every class it names is the bar's own.
// page/data-view/ is the data viewer of a local folder's CSV and JSONL (stage P7: its own page, no document's blocks in it), and
// page/text-view/ the text surface's page of a plain text file (MF-3: CodeMirror's, no document's blocks in it either), and surface/
// its editor and languages (a TeX mode's "math", a BibTeX mode's "field": their own words, no component's); page/sheet-view/ an Excel
// workbook's page (X2 of the Excel work: its sheets' cells, no document's blocks in it either).
const NOT_ENGINES = ["src/editor/components", "src/editor/page/table", "src/editor/page/front-bar", "src/editor/page/data-view", "src/editor/page/text-view", "src/editor/page/sheet-view", "src/editor/surface", "src/render/kit", "src/render/starter"];

// The tags a component's description names for its parts (a disclosure's summary, a caption's
// figcaption), beside those of its blocks.
const PART_TAGS = COMPONENTS.flatMap((component) => Object.values(componentOf(descriptionOf(component))?.parts ?? {}))
  .flatMap((part) => [...part.at.matchAll(/(?:^|[\s>+~,(])([a-z][a-z0-9]*)/g)].map((match) => match[1]))
  .filter((tag) => tag !== "div");

// The data-ge-* attributes that are one component's own: its folder sets them, no other does, and
// core.mjs, where what every block carries is written, does not.
const OWN_ATTRIBUTES = (() => {
  const folders = new Map();
  const walk = (directory, folder) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full, folder ?? entry.name);
      else if (folder && entry.name.endsWith(".mjs")) {
        for (const [, name] of fs.readFileSync(full, "utf8").matchAll(/(?:set|toggle)Attribute\("(data-ge-[a-z-]+)"/g)) folders.set(name, (folders.get(name) ?? new Set()).add(folder));
      }
    }
  };
  walk(path.join(projectRoot, "src/editor/components"), null);
  const core = fs.readFileSync(path.join(projectRoot, "src/editor/page/core.mjs"), "utf8");
  return [...folders].filter(([name, owners]) => owners.size === 1 && !core.includes(name)).map(([name]) => name);
})();

const nameSet = new Set(NAMES);
const tagSet = new Set(TAGS);
const objectNames = new Set([...NAMES, ...COMPONENTS.map((component) => component.name)]);
const SELECTING = new Set(["matches", "closest", "querySelector", "querySelectorAll", "contains"]);
const FINDING = new Set(["matches", "closest", "querySelector", "querySelectorAll"]);
const TAG_SELECTOR = new RegExp(`(?<![\\w.#\\[:-])(?:${[...new Set([...TAGS, ...PART_TAGS])].join("|")})(?![\\w-])`);
const DOC_CLASS = /\.doc-[a-z]/g;
const OWN_ATTRIBUTE = new RegExp(`(?:${OWN_ATTRIBUTES.join("|")})(?![a-z-])`, "g");
const textOf = (node) => (ts.isStringLiteralLike(node) ? node.text : null);
const fromComponent = (spec) => /(?:^|\/)components\/[^/]+\/[^/]+$/.test(spec);
const keyOf = (member) => (ts.isPropertyAssignment(member) || ts.isShorthandPropertyAssignment(member) || ts.isMethodDeclaration(member) ? member.name.text ?? null : null);
const isPages = (node) => /(?:^|\.)pages$/.test(node?.getText() ?? "");
const wordsOf = (node) => (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) ? node.text : null);

// What a module imports from components' folders, by the name it gives each.
const importedOf = (tree) => tree.statements.filter((statement) => ts.isImportDeclaration(statement) && fromComponent(statement.moduleSpecifier.text)).flatMap(({ importClause }) => {
  const bindings = importClause?.namedBindings;
  const named = bindings && ts.isNamedImports(bindings) ? bindings.elements.map((element) => element.name.text) : [];
  return [...(importClause?.name ? [importClause.name.text] : []), ...(bindings && ts.isNamespaceImport(bindings) ? [bindings.name.text] : []), ...named];
});

// Whether a string is what a matches, closest, querySelector or contains looks for, counted there.
const lookedFor = (node) => {
  const call = node.parent;
  return ts.isCallExpression(call) && call.arguments[0] === node && ts.isPropertyAccessExpression(call.expression) && SELECTING.has(call.expression.name.text);
};

/** How many places of a module's text name a component. */
const placesIn = (text) => {
  const tree = ts.createSourceFile("module.mjs", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const imported = importedOf(tree);
  const predicates = new Set(imported.filter((name) => /^is[A-Z]/.test(name)));
  let places = imported.length - predicates.size;
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isStringLiteralLike(node) && nameSet.has(node.text)) places++;
    const words = wordsOf(node);
    if (words !== null) {
      if (!lookedFor(node)) places += words.match(DOC_CLASS)?.length ?? 0;
      places += words.match(OWN_ATTRIBUTE)?.length ?? 0;
    }
    if (ts.isPropertyAccessExpression(node) && isPages(node.expression) && objectNames.has(node.name.text)) places++;
    if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && isPages(node.initializer)) {
      places += node.name.elements.filter((element) => objectNames.has((element.propertyName ?? element.name).getText())).length;
    }
    if (ts.isObjectLiteralExpression(node)) {
      const named = node.properties.filter((member) => nameSet.has(keyOf(member))).length;
      if (named >= 2) places += named;
    }
    if (ts.isIdentifier(node) && predicates.has(node.text)) places++;
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && SELECTING.has(node.expression.name.text) && node.arguments[0]) {
      const [looked] = node.arguments;
      if (/\bdoc-/.test(looked.getText())) places++;
      else if (FINDING.has(node.expression.name.text) && (ts.isStringLiteralLike(looked) || ts.isTemplateExpression(looked)) && TAG_SELECTOR.test(looked.getText())) places++;
    }
    if (ts.isBinaryExpression(node) && /^[!=]==$/.test(node.operatorToken.getText())) {
      const [side, other] = textOf(node.left) === null ? [node.left, node.right] : [node.right, node.left];
      if (tagSet.has(textOf(other)?.toLowerCase()) && /(?:localName|tagName|tag)$/.test(side.getText())) places++;
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return places;
};

// What it counts, in terms of whatever the first names are, since a component may come and go.
const [one, two] = NAMES;
const line = (code) => placesIn(`const value = ${code};`);
assert.equal(line(`kind === "${one}"`), 1, "a comparison");
assert.equal(line(`kind === '${one}'`), 1, "in either quote");
assert.equal(line(`"${one}" === kind`), 1, "in either order");
assert.equal(line(`node.getAttribute("data-ge-unit-kind") === "${one}"`), 1, "of an attribute's value");
assert.equal(line(`typeOf(node) !== "${one}"`), 1, "of a call's result");
assert.equal(line(`new Set(["${one}"]).has(kind)`), 1, "in a list of one");
assert.equal(line(`["${one}", other]`), 1, "in a list beside anything else");
assert.equal(line(`["${one}", "${two}"]`), 2, "each name of a list");
assert.equal(line(`text === "---" ? "${one}" : null`), 1, "as a value");
assert.equal(placesIn(`function f() { return "${one}"; }`), 1, "returned");
assert.equal(placesIn(`switch (role) { case "${one}": break; case "nobody": break; }`), 1, "a case label");
assert.equal(line(`{ ${one}: 1, ${two}: () => 2 }`), 2, "each key of an object with two names for keys");
assert.equal(line(`{ ${one}: 1, other: 2 }`), 0, "not with one");
assert.equal(placesIn(`import { isCode, plain } from "../components/code/index.mjs";\nconst a = isCode(node) && plain(node); list.filter(isCode);`), 3, "the uses of a component's predicate, not its import, and anything else it gives once");
assert.equal(placesIn(`import { isHost } from "./core.mjs";\nconst a = isHost(node);`), 0, "no predicate of an engine's");
assert.equal(placesIn(`import { tabOf, iconOf } from "../components/sheets/index.mjs";\nimport * as code from "../components/code/page.mjs";\nimport { pageOf } from "../page-objects.mjs";`), 3, "whatever a component's folder gives an engine, once each");
assert.equal(placesIn(`import { BLOCK_TYPES } from "../components/registry.mjs";\nimport { createPages } from "../components/pages.mjs";`), 0, "not what reads the fields");
assert.equal(line(`pages.flowchart.rows`), 1, "a page object read by name");
assert.equal(line(`ctx.pages.list`), 1, "from ctx too");
assert.equal(line(`pages.length`), 0, "not anything else of `pages`");
assert.equal(placesIn(`const { section: sections, columns, other } = pages;`), 2, "a page object bound by name");
assert.equal(placesIn(`const { section } = options;`), 0, "not out of anything else");
assert.equal(line(`node.closest("summary") || node.matches("dialog[open]")`), 2, "a tag of a component's part or block in a selector");
assert.equal(line(`node.closest(".ge-summary") || node.matches("[data-summary]") || node.closest("[data-ge-box]")`), 0, "not a class or an attribute that reads like one");
assert.equal(line(`node.contains(summary)`), 0, "not a variable called so");
assert.equal(placesIn(`const EDGED = "code, a.doc-dialog-trigger";`), 1, "a selector held in a const");
assert.equal(placesIn("const STYLE = `.doc-sheet-tab:focus { outline: 0 } .doc-link-mention { color: red }`;"), 2, "each class of a style sheet");
assert.equal(line(`node.classList.add("ge-doc-item")`), 0, "not a word with doc in it");
assert.equal(placesIn(`const a = "[${OWN_ATTRIBUTES[0]}]"; node.getAttribute("${OWN_ATTRIBUTES[0]}");`), 2, "a component's own attribute, in a selector or not");
assert.equal(line(`node.closest("[data-ge-unit]")`), 0, "not what every block carries");
assert.equal(line(`node.matches(".doc-code") || node.closest(".doc-table-wrap") || node.classList.contains("doc-note")`), 3, "a kit's class looked for");
assert.equal(line(`node.closest(".ge-menu")`), 0, "not the editor's own");
assert.equal(line(`node.localName === "${TAGS[0]}" || node.tagName !== "${TAGS[0].toUpperCase()}" || tag === "${TAGS[0]}"`), 3, "a tag compared");
assert.equal(line(`node.localName === "nobody"`), 0, "not one no component has");
assert.equal(placesIn(`// kind === "${one}"\nconst a = 1; // "${one}"\n/* ["${one}", "${two}"] */ typeof kind === "string"; blockType === "nobody";`), 0, "comments and other comparisons are no places");

const engineFiles = (entry) => {
  const full = path.join(projectRoot, entry);
  if (NOT_ENGINES.includes(entry)) return [];
  if (fs.statSync(full).isDirectory()) return fs.readdirSync(full).flatMap((name) => engineFiles(`${entry}/${name}`));
  return entry.endsWith(".mjs") ? [entry] : [];
};

// The numbers only ever go down. A number that fell is written down here (a file that came to none
// leaves the table); one that rose is a component's knowledge gone into an engine, which belongs in a
// field of its definition. An entry with a comment keeps its places on purpose, the comment says why:
// what the component system (2026-10-30) leaves in the engines on purpose (the file format's structure,
// other programs' formats, the ways resize drags), and strings that only read like a name, and a
// comment that counts them keeps that many, the rest of its number being left to bring down. An
// entry with none is what is left to bring down.
const ENGINE_NAMES = {
  "src/editor/page/check-repair.mjs": 2, // the preview's data-doc-dev note and its lists of diagnostics, never document blocks
  "src/cli/component-look.mjs": 1, // no component: the controls (button, input, select, textarea) a custom block draws in its own markup, which gallery block check asks the export for (controlsShown)
  "src/cli/block-picture.mjs": 1, // no component: page, the place of a custom page in a manifest's places (a card is pictured on a board)
  "src/cli/component-check.mjs": 2, // what "/" cannot make in a template's slot (unmadeInSlots): a card and a table's caption, which the HTML importer, no component, makes into something else
  "src/cli/import-icons.mjs": 8, // no component: the icons' names, with their Chinese
  "src/cli/gallery.mjs": 3, // no component: block, the command gallery block (its module, its other name component); and doctor/serve/startup, the commands that end with no 需要处理 line (NO_NOTICE)
  "src/cli/doctor.mjs": 3, // no component: node, the word of its check of the Node it runs on (an id in its JSON), and the checks' other words that only read like a name
  "src/cli/emoji.mjs": 1, // no component: list, the subcommand gallery emoji list
  "src/cli/icon-theme.mjs": 1, // no component: list, the subcommand gallery icon-theme list
  "src/cli/host.mjs": 2, // no component: list, the subcommand gallery host list (its word, and the action it asks a server for)
  "src/cli/extension.mjs": 3, // no component: list, the subcommand gallery extension list; column and columns, the keys of gallery extension list --json (an extension's sidebar.json column and its columns/ ones)
  "src/cli/extension-template.mjs": 1, // no component: node, the executable for an extension's backend
  "src/cli/preferences.mjs": 2, // no component: list, the default and matched preferences subcommand
  "src/cli/cells.mjs": 6, // no component: gallery cells --width, an Excel sheet's columns (its usage's words, a refusal's reason, the keys of its --json)
  "src/cli/sheet-docs.mjs": 9, // no component: X5, gallery read and check of an Excel workbook: note, the word of a check's advice line (as plain-docs.mjs; eight of them), and file, the key of gallery read --json's document (as read.mjs has it)
  "src/cli/gallery-file.mjs": 1, // no component: X5, gallery open --cell: cell, the `by` of its place in the json (as locate.mjs's block and heading)
  "src/cli/read.mjs": 2, // no component: icon and file, the keys of gallery read --json's document (as gallery list --json has them); every kind is read through its definition's `read`
  "src/cli/folder-settings.mjs": 2, // no component: image, a format of files a folder's column shows (pictures), its word and its id
  "src/cli/folder.mjs": 2, // no component: list, the subcommand gallery folder list
  "src/cli/markdown-read.mjs": 2, // no component: file and icon, the keys of gallery read --json's document of a .md (as of a Gallery document's)
  "src/cli/markdown-docs.mjs": 2, // no component: file and block, the keys of a local folder's document as the commands find it (its .md, an address's block)
  "src/cli/markdown-check.mjs": 22, // no component: note, the word of a check's advice line (fix and note, as gallery check prints them; two more, md-parse-bound: a file too costly to read, one too large to edit; two more, S2's check: several files of a wikilink's name, several of a vault's Markdown link's; four more, K2 of the Obsidian alignment: a [[link]] and an embed a folder of a vault added alone does not hold, a picture's and a link's path from the vault's root outside it; one more, the two merged: a vault above's Markdown link read as Obsidian reads it and found nowhere in the folder; one more, S9: a vault's #^id of no block), and embed and image, the kinds of a Markdown file's references (Obsidian's ![[…]], a picture: src/formats/markdown/check.mjs referencesOf)
  "src/cli/plain-docs.mjs": 4, // no component: a check's levels (fail, fix, note), gallery read and check of plain pages and data files (3d); A9: code, the format id of a code file (read numbers its lines)
  "src/cli/locate.mjs": 12, // no component: A9, gallery open --line, --heading and --block: block and heading, the kinds of a place (the `by` of its json and of a place asked), and code, the format id of a code file (a text file with lines)
  "src/cli/page.mjs": 3, // no component: gallery page list --json's page (its slug, title, icon and file, words a component's definition has too) and list, the subcommand gallery page list
  "src/cli/usage-sections.mjs": 3, // no component: block and page, the commands whose usage it keeps by subcommand, and list, the subcommand of each
  "src/cli/page-check.mjs": 4, // no component: a custom page's own markup as gallery page check reads it (its main.gallery-page, a script it may not hold, a picture that does not load, and the <embed> among the elements that show a file of assets/ in a frame)
  "src/cli/qa-baseline.mjs": 6, // what gallery qa looks at in the reading view, the kit's markup
  "src/cli/qa.mjs": 84, // what gallery qa looks at in the reading view, the kit's markup (its summary counts the databases: 2)
  "src/cli/release-build.mjs": 6, // no component: esbuild's platform (the embed SDK's Node side's too, H11), and embed, the SDK's folder of the package (its types' path out of tsc, its line said)
  "src/cli/sandbox.mjs": 2, // "list" is the sandbox subcommand, not the document list block
  "src/cli/set.mjs": 2, // 3d: gallery set of a file, its fields by their names (icon) and an icon's kind (image), which only read like blocks' names
  "src/cli/ui-commands.mjs": 1, // no component: the workbench's menu items as the table names them (文档; the menus' files read as text by tests/unit/ui-commands.mjs)
  "src/cli/usage.mjs": 7, // no component: the command list, and block, the command gallery block (its usage, its other name component), and gallery set's usage, which says the header it writes: div.doc-icon and h1.doc-title; and gallery doctor's, which names its checks (node, skill, data, documents, browser) in its --json fields
  "src/editor/annotations.mjs": 1,
  "src/editor/annotations-review.mjs": 1, // no component: block, the unit 待你确认's 对比 of a Gallery document's note is by (else line, the file's)
  "src/editor/formats.mjs": 4, // no component: the kinds of a Markdown view's text blocks as its map names them (code, tex: src/formats/markdown/render.mjs), whose spaces at the edges are their own; where a view's big title comes from (its title's source "heading": the review's outsideOf; "file": renamed, whose shown text names the file only then)
  "src/editor/media-store.mjs": 7,
  "src/editor/page-service.mjs": 2, // no component: the reason a request is refused for, block (the card's block is not one the page runs), written twice
  "src/editor/page/after/index.mjs": 4, // the paragraph it makes after a block or in its place, the editor's default block, as insert/'s (a box of no kind of its own a flow)
  "src/editor/page/annotate/anchors.mjs": 5,
  "src/editor/page/annotate/card.mjs": 2,
  "src/editor/page/annotate/index.mjs": 10,
  "src/editor/page/page-drop/index.mjs": 1, // the kind of block a page of the sidebar dropped makes (a paragraph holding its page block, since 2026-12-17 placed between blocks as one dragged there), named once
  "src/editor/page/at-menu/index.mjs": 1, // no component: inline code and a link, in which no "@" opens (a picture in the text, which leaves no room for its hint: typed-field.mjs)
  "src/editor/page/block-info.mjs": 1,
  "src/editor/page/block-menu/colors.mjs": 2,
  "src/editor/page/block-menu/index.mjs": 15, // 1 of them the page's profile asked for columns (page/profile.mjs allows("columns"))
  "src/editor/page/board/hint.mjs": 1, // no component: an ARIA role, note
  "src/editor/page/board/index.mjs": 2, // no component: the grid's cell and step beside its rect, words that only read like a table's cell and a flowchart's step (the card's instance, a custom block's, is read through components/instances.mjs: the host's own mark, never a selector of the board's)
  "src/editor/page/board/settings.mjs": 2, // no component: an ARIA role, dialog, and the form's own controls (input, select, button)
  "src/editor/page/caret.mjs": 6,
  "src/editor/page/changes/before.mjs": 3, // no component among them: the kit's page (.doc-page) the frame shows, told from the server's answer, and the page's own body (main), whose blocks are under the frame
  "src/editor/page/changes/index.mjs": 4, // no component among them: the page's own title and body (main), where the server names a block by them, and a table's scope line (data-ge-lead), whose words are its table's as the server reads them
  "src/editor/page/clipboard/carry.mjs": 1, // no component: a reference's purpose ("file", shared/resource-rules.mjs) a copied file of a folder's document is read for (2a)
  "src/editor/page/clipboard/import/cards.mjs": 4, // an AI answer's cards: the tags of its HTML (a paragraph, the lists, the blocks no card holds) and the column attributes they map to (2026-11-20)
  "src/editor/page/clipboard/import/html.mjs": 69, // another program's formats and what they map to, kept in one place on purpose; a cell's pictures and its table alone (tableRows, 2026-11-09)
  "src/editor/page/clipboard/import/markdown.mjs": 39, // (0.5.5: a fence of `math` alone a formula block; a container of colons or by its indentation the toggle it is) another program's formats and what they map to, kept in one place on purpose; an AI answer's card a code block of language gallery (fromPastedMarkdown, 0.5.2)
  "src/editor/page/clipboard/import/math.mjs": 3, // another program's formats and what they map to, kept in one place on purpose
  "src/editor/page/clipboard/import/office.mjs": 18, // Word's formats (its paragraphs, list paragraphs, tables, pictures) and the HTML tags the importer reads for them (2026-11-21); "image", Word's list format for a picture bullet, a bullet (2026-11-21)
  "src/editor/page/clipboard/import/read.mjs": 4, // another program's formats and what they map to, kept in one place on purpose
  "src/editor/page/clipboard/import/to-blocks.mjs": 69, // (0.5.5: a callout with a title one of its type, titled_callout) another program's formats and what they map to, kept in one place on purpose
  "src/editor/page/clipboard/import/yuque.mjs": 43, // Yuque's formats (its node and card names) and what they map to, kept in one place on purpose
  "src/editor/page/clipboard/index.mjs": 32, // 2 of them a notice's kind ("note") that only reads like small text's type
  "src/editor/page/clipboard/own/blocks.mjs": 4, // 3 of them heading5 and heading6, a Markdown page's deep headings turned into heading4 where they are not offered (2026-12-19)
  "src/editor/page/clipboard/own/chart-keys.mjs": 1,
  "src/editor/page/clipboard/own/describe.mjs": 1,
  "src/editor/page/clipboard/own/export.mjs": 12, // no block among them: what a line of text holds, written for other programs: a link (a chip's words as the page shows them, a document's whole address), inline code, a formula in a line, a cell's list; a footnote's blocks' list (its definition written after the copy: T5's L5)
  "src/editor/page/clipboard/own/selection.mjs": 6, // 复制为富文本's whole block (wordsBlock): the addresses of its pictures (img)
  "src/editor/page/clipboard/rich.mjs": 1, // no component: the status line's kind of message "note"
  "src/editor/page/clipboard/own/writers.mjs": 20, // the table's keys, the kinds' own vocabulary (paragraph, heading, todo, quote, code, table, tabs, image, bookmark, icon, item, node, section; highlight and callout since md-highlight, each written its own Markdown where both were an <aside>), and the two kinds of file a page export names; a task among a plain list's items, which a to-do list's are not (T5's L5); 复制为富文本's rich face: an ordered list's start (ol), a chart card's tables written as a table's (table)
  "src/editor/page/columns/index.mjs": 22, // 1 of them the status line's kind of message "note" (the shares said while a line is dragged), which only reads like the paragraph's type of that name
  "src/editor/page/commit.mjs": 7,
  "src/editor/page/conflicts.mjs": 2,
  "src/editor/page/convert.mjs": 97,
  "src/editor/page/core.mjs": 62, // (S5 of the Obsidian alignment: a pasted highlight kept on a page of highlights and no colors, allows("highlight"))
  "src/editor/page/custom-page.mjs": 1, // no component: any link of a custom page (a[href]), whose click opens it as a tab of the workbench or of its own, as present-links.mjs does for 演示视图
  "src/editor/page/database-full.mjs": 2, // no component: the kit's drawing of a database over the whole page as it stands when the page's editor starts (its app marked is-full, the kit's full.js), read once, so that one pressed before the page listened is told (db-fullpage-bar's check of 2026-12-17)
  "src/editor/page/drag/drop.mjs": 20, // 6 of them a place among a box's blocks named `slot` beside `box` and `nest` in an object, which only reads like the box kind of an instance's slots
  "src/editor/page/drag/index.mjs": 24, // 1 of them the page's profile asked for columns (allows("columns")); 2 of them a place among a box's blocks named `slot` beside `box` in an object, which only reads like the box kind of an instance's slots
  "src/editor/page/drag/preview.mjs": 4,
  "src/editor/page/editor.mjs": 22, // no component among them: the repair outcome shown as a "note" if typing resumed, the formats of a subpage made in the page (S4: a Gallery document's under a Gallery document, a note under a Markdown page), the status line's kind "note", a link's rel="icon" and the page's tab icon, the media routes, a paragraph (the default block), the page's own title and header, the kit's export button, a folder's Gallery page's main (data-doc-file: 2b's first-title rename); the root's class while a database stands over the whole page (doc-database-full, the kit's full.js), under which the page is no group of its own
  "src/editor/page/emoji-picker/emoji-tab.mjs": 4, // no component: a category of emoji, and an ARIA role
  "src/editor/page/emoji-picker/grid.mjs": 1, // no component: the picker's own pictures
  "src/editor/page/emoji-picker/index.mjs": 1, // no component: the picker's tab
  "src/editor/page/emoji-picker/support.mjs": 1, // no component: the upload of an icon
  "src/editor/page/emoji-picker/upload.mjs": 7, // no component: a picture picked, and an input's type
  "src/editor/page/export-report.mjs": 2, // no component: the status line's kind of message "note", said by both exports (an old workspace's, a local folder's document's downloaded: 5a-N)
  "src/editor/page/format-bar/bar.mjs": 10, // no component: the inline mark `code`, the text's highlight (and since S5 of the Obsidian alignment a vault's 高亮 button, its icon and its mark), ARIA roles; the root's class while a database stands over the whole page (doc-database-full, the kit's full.js), under which the bar of the page's text stays hidden
  "src/editor/page/format-bar/brush.mjs": 5, // no component: the text's highlight, a family of colors (a vault's six: S5 of the Obsidian alignment)
  "src/editor/page/format-bar/colors.mjs": 2, // no component: the same family
  "src/editor/page/format-bar/index.mjs": 31, // no component: the inline mark `code`, the text's highlight (a vault's 高亮 toggle and the page's feature of it: S5 of the Obsidian alignment)
  "src/editor/page/format-bar/order.mjs": 3, // no component: the inline mark `code`, a button of the bar's (its id, the data-tool) in each kind's order (a vault's 高亮 among a Markdown page's)
  "src/editor/page/formula/index.mjs": 5,
  "src/editor/page/formula/panel.mjs": 1, // no component: an ARIA role
  "src/editor/page/frame.mjs": 1,
  "src/editor/page/geometry.mjs": 14,
  "src/editor/page/handle/index.mjs": 8,
  "src/editor/page/hints/index.mjs": 5,
  "src/editor/page/insert/index.mjs": 15,
  "src/editor/page/kept.mjs": 1,
  "src/editor/page/links/address.mjs": 1, // no component: the format row "code" (shared/format-rows.mjs), whose kind of file a name alone ends in (Node.js, Vue.js) is read as words, not a path typed in the link card (0.5.2 link-address typedPath)
  "src/editor/page/links/index.mjs": 13, // one of them no component: a reference's purpose ("file", shared/document-refs.mjs) a link to a file of the folder is followed for (2a); another none: 0.5.2 双链's link a peek is brought by (peekTarget: main a[href], any link of the page)
  "src/editor/page/links/peek.mjs": 14, // no component: 0.5.2 双链's peek, a card of what a link of a folder's page leads to: its ARIA role (dialog) and a page's dialog standing open (dialog[open]: no card then); the icons of a file by its kind (page, table, code: shared/file-kinds.mjs's kinds, no block's); the kinds of a Gallery document's lines the runtime answers ({ t, text }: h1–h3, p, li, quote, code) drawn as their tags (blockquote, pre, li); a picture's figure; a Markdown note's code drawn as an embed's is (.doc-code, folder-embeds.mjs); the card's own sheet sizing the note's flow (.doc-column); any link of the page or of the card (main a[href], a, [data-md-href], area)
  "src/editor/page/links/views.mjs": 17,
  "src/editor/page/links/pages.mjs": 3, // no component: GET link-for's parameters (heading, embed, cell: the folder's words for a heading, an embed and a table's cell, 0.5.2's link menu)
  "src/editor/page/links/subpage.mjs": 4, // no component: the folder's answer made a node (a page block's icon and block, pageChip's own fields; a vault's atom, the Markdown view's doc-md-atom of kind wikilink or embed)
  "src/editor/page/margin.mjs": 2,
  "src/editor/page/markdown/index.mjs": 3, // the inline mark `code`, no block's
  "src/editor/page/markdown/rules.mjs": 1, // the same mark
  "src/editor/page/marks.mjs": 6, // one of them the inline mark `code`, no block's: kept one piece under another mark (keepingCode)
  "src/editor/page/media-menu/index.mjs": 3, // no component: an input's type, an ARIA role, a button's action
  "src/editor/page/new-blocks.mjs": 4, // the reader's defaults for new blocks (0.5.2's notes 6.3): the two blocks that have them, a highlight block (its icon and background) and a callout (its type), kept in one place on purpose, as 设置 › 组件列表 shows them
  "src/editor/page/notices.mjs": 2, // no component: the status line's kind of message "note"
  "src/editor/page/outline/index.mjs": 4,
  "src/editor/page/outline/list.mjs": 5,
  "src/editor/page/outline/read.mjs": 7,
  "src/editor/page/outline/top.mjs": 2, // no component: a menu row's icon and its note (why 展开目录 shows nothing)
  "src/editor/page/outline/tree.mjs": 6,
  "src/editor/page/overlay-layer.mjs": 2,
  "src/editor/page/own.mjs": 2, // small text's end part, of the default block, and the inline mark `code`
  "src/editor/page/folder-embeds.mjs": 7, // no component: a vault's embed of a note (the read-only atom of kind embed, the box the kit's obsidian.css draws around it) and what it shows (the note's view made safe by the runtime, its formulas and code drawn as the kit draws them: DocMath, DocCode), none of it the file's
  "src/editor/page/folder-links.mjs": 4, // no component: any link of a local folder's page (a[href]), a web address opened in a tab of its own, as custom-page.mjs does (its read-only page's and, from stage P2a-1, the edited one's); a vault's internal links as the kit's obsidian.css finds them (a wikilink's atom, a Markdown link not of an HTML block's preview, a badge's or a picture's), those that lead to nothing drawn paler (paintFolderLinks)
  "src/editor/page/folder-pictures.mjs": 1, // no component: a picture (img) of a read-only atom of a local folder's Markdown page, pointed at the folder's media route as the server points it
  "src/editor/page/folder-doc.mjs": 1, // no component: the big title (the header's h1) of a local folder's Markdown page, whose first title renames a new document's file (stage P2c)
  "src/editor/page/folder-page.mjs": 2, // no component: the big title of a local folder's read-only page, given its file's name when it has no words (stage P2c); an old Gallery document's line on top (data-folder-legacy, 2b)
  "src/editor/page/web-page.mjs": 1, // no component: the stream's "icon" news, a plain page's own icon changed from the sidebar (stage P5)
  "src/server/default-folder.mjs": 1, // no component: "file", the reason the default folder (我的文档) is refused when a file stands at its path (stage 3c)
  "src/server/folder-entries.mjs": 1, // no component: the kind of entry the workbench's file information page says ("file", beside "dir" and "link"; A4's all files)
  "src/server/folder-drop.mjs": 2, // no component: a dropped thing's kind ("file", beside "dir"; tree-drop, the files of the system dropped into the sidebar)
  "src/server/folder-batch.mjs": 1, // no component: the kind of a batch's item (LOOSE, "file": a file no document is, beside "doc" and "dir"; batch-core, loose-files), as folder-entries.mjs says one
  "src/server/folder-batch-across.mjs": 2, // no component: the kind of a batch's item ("file", as folder-batch.mjs says it; batch-across) and "step", why a request of no step it knows is refused
  "src/server/search-worker.mjs": 2, // no component: what the search knows of a document (the keys `file` and `title` of its entry; lf-index)
  "src/server/folder-meta.mjs": 1, // no component: meta.json's field "icon" (a document's icon kept beside its file, stage P2c)
  "src/server/formula-said.mjs": 2, // no component: why an Excel formula was not written (XE6), the pieces of it a sentence is about: a table's name, a column's (the keys `table`, `column`)
  "src/server/folder-sheets.mjs": 3, // no component: an Excel workbook's cells served (X2): a window's cell refused (its reason "cell"), and a workbook's entry keeping its file and its sheets (the keys `file`, `sheets`)
  "src/server/folder-runtime.mjs": 29, // a workbook's sheets asked about before they become CSV files (0.5.5: "sheets", an answer's word), no component; ④ of the 0.5.2 file tree: a level's row of a file no document is (FILE_ROW, its kind "file", beside "dir" and "doc": selection.mjs's keys), no component; (052-md-links: a Markdown page's upload of kind "file" or "embed", cardUpload, and the purpose its link is checked for: an upload's kinds, no component, three more) tree-drop: a dropped thing's kind ("file", beside "dir": the drop route's answer and a lone file's missing upload), no component; X2: an Excel workbook's page config (its `file` and `icon`, as a data file's page config has them); W5: 换图's upload in a plain page's live preview (webUpload's live path) and its write (webEditLive's one picture's address: the attribute operation's kind "image"); 3e: a reference read as a file: URL (readReference's kind "file") and the icon route's `tab` (the workbench's tab icon), no component; 3d: gallery set's route (folder/set) saying the fields it wrote (icon); no component: an upload's kinds (icon, image, file, embed) and meta.json's fields (and 2a's look of a Gallery document), which only read like blocks' names (stage P2c); a folder's icon refused (its reason "icon", 2026-12-06); an old Gallery document's line on top (data-folder-legacy, 2b); a plain page's picture uploaded and its address checked (webUpload: the upload's kind "image", its address's, MF-11); a plain page's paragraph written from its live preview (W4b: put.mjs's operation "paragraph", its shape checked and its conflict's key, no block)
  "src/server/document-library.mjs": 1, // no component: a reference read as a file: URL (src/core/documents/references.mjs readReference's kind "file", 3e)
  "src/server/gallery-export.mjs": 1, // no component: a link to another document written as a file: URL (readReference's kind "file", 3e), its words kept as the others'
  "src/server/collections.mjs": 3, // no component: 3b's collections, findItem's answer ({ list, item }: an item of a collection and the list that holds it); nest, the op putting a collection into another as its sub-collection (2026-12-13)
  "src/server/document-lifecycle.mjs": 9, // a workbook made CSV files (0.5.5: the worker's job's file and sheets, the question "sheets"), no component; tree-drop: dropIn's kind of a dropped thing ("file", beside "dir"), no component; no component: the folder of a Gallery trash entry holding what it took (TRASH_ITEM, "item": stage P4b, moved here by 3p with the lifecycle; a folder-page entry's two since S2b of the subpages); the kind of a moveMany item that is a file no document is (LOOSE, "file": loose-files)
  "src/server/folder-relink.mjs": 7, // no component: the kinds of reference a Markdown file holds (check.mjs referencesOf: a definition, an embed of Obsidian's, and since 052-md-image a picture, kind image, whose change a crop's line of the note follows), not blocks (stage P4b); ob-relink: an embed of a vault's front matter; S8's check: the embeds whose note lines of a side follow them; 052-across-links: an embed moved across folders, a note's left as written and a picture's written as a Markdown picture
  "src/server/folder-embeds.mjs": 14, // no component: a vault's embed of a note as its view gives it (the atom of kind embed and its data-md-href, a picture's img and its wikilink mark, the view's main, its big title's header, its footnotes' section, its HTML comment's block and the atoms its text blocks map none of: what Obsidian's reading view shows none of left out), read again to show the note opened in its page's box (052-peek-server: a peek's part of a note no block of it names, its answer's `missing: "block"`, one more)
  "src/server/folder-peek.mjs": 36, // no component: 0.5.2 双链's peek, a Gallery document's words read as a reader reads them by HTML's own tags (what shows none: a script, a drawing, a frame, a dialog but one a link names; what stands as a block; a list's items, a quote, a table's rows, a disclosure's summary), its lines' kinds (t "code" and "quote") and its answers' (kind "file": a file's facts alone), and a link's part found nowhere (missing "block")
  "src/server/folder-view.mjs": 1, // no component: the big title (h1.doc-title) a served page's empty title says its file's name on (stage P2c)
  "src/server/folder-web.mjs": 1, // no component: .doc-page, the root 历史版本 waits for on a plain page's version (stage P5)
  "src/server/content-source.mjs": 1, // no component: "embed", a Sec-Fetch-Dest the content source never answers (stage P5's security review)
  "src/server/embed-source.mjs": 3, // no component: "embed", a Sec-Fetch-Dest the embed source never answers; "image", the Sec-Fetch-Dest of a snapshot's picture its page asks for (H2), and the view of a picture's page its address names (H9)
  "src/server/host-grants.mjs": 2, // no component: "quote", what a grant lets a panel do (quote its lines); "file", where a grant's document comes from
  "src/server/host-routes.mjs": 9, // no component: "panel", an embed's, what two of the hosts' requests are called in the log; "file", where a grant's document comes from (a file a host names by its path, its grant, its panel: H14)
  "src/server/embed-file.mjs": 6, // no component: "file", where a granted document comes from and its content source's kind (H14); "picture", the ResourceResolver's purpose of a reference a file's page shows
  "src/editor/page/embed-text.mjs": 2, // no component: "file", where a written save is said to be (saved's and closeReady's `where`: a file Gallery opens, H14)
  "src/editor/page/embed-page/view.mjs": 2, // no component: the header of a snapshot's page (.doc-header, .doc-md-front), whose selection quotes the title's and the front matter's lines (H2; the page's parts since H10)
  "src/editor/page/embed-page/v1.mjs": 2, // no component: "quote", the first protocol's message of a selection (H2), and the feature without which it says none (H10)
  "src/editor/page/embed-page/v2.mjs": 7, // no component: "quote", the second protocol's feature and messages of a selection (selectionChanged, quoteRequest, quote) and "image", a quote's view of a picture, never one this page relocates (H10), the view of a picture's page, quoted whole (H9)
  "src/server/snapshot-page.mjs": 5, // no component: "image", the view of a picture's snapshot (the preview row's viewer) and its page's; "table", the family of a data file's row, whose view is its raw lines (H9)
  "src/server/embed-apply.mjs": 2, // no component: "file", where the grant 应用到工作区 writes to has its document from (H15)
  "src/editor/page/embed-apply.mjs": 2, // no component: "dialog", the ARIA role of 应用到工作区's card, and the <code> its path is shown in (H15)
  "src/server/embed-service.mjs": 1, // no component: "panel", the hosts' v2 request of a panel the in-process service asks (H11)
  "src/server/request-guard.mjs": 1, // no component: "embed", a Sec-Fetch-Dest of a frame Gallery's origin refuses another origin (stage P5's security review)
  "src/server/preview-grants.mjs": 4, // no component: "file", a preview grant's route (/__gallery/preview/<id>/file), the kind its facts say (as folder-entries.mjs's) and the reason a folder named x.png is refused (the media plan's P7)
  "src/editor/page/pictures-live.mjs": 1, // no component: every picture of the page (img), whatever block holds it, whose file the server is asked about
  "src/editor/page/present-links.mjs": 2, // no component: any link of a page read in 演示视图, one in a drawing too; a page block's data-doc-target, which a folder's presentation hands its resolve as the editing page does (5a-D, links/index.mjs follow)
  "src/editor/page/pull/apply.mjs": 2, // no component: the kit's tags the page served asks for (data-doc-kit, data-doc-vendor: kitMissing, whose page side is kit.mjs's since 5a-Y), the render's marks of a file to load, which only read like a kit's class; the server's map (script#doc-edit-map, the one of the answer's nonce)
  "src/editor/page/kit.mjs": 3, // no component (5a-Y): the kit's tags on the page (data-doc-kit, data-doc-vendor: what it holds, where a new one goes after them), the render's marks of a file to load, which only read like a kit's class; the editor's own layer (data-doc-dev), where nothing is a block of the document's
  "src/editor/page/resize/index.mjs": 33, // the three ways a block is dragged, a real difference of algorithm, left here on purpose; `resizable` and `sizes` say which blocks
  "src/editor/page/resting.mjs": 3, // the frames of a chart, the one kind a page kept out of sight may hold (its kit's own: nothing in them runs unasked), and its videos and sounds stopped, by their tags whatever block holds them
  "src/editor/page/select-all/index.mjs": 6,
  "src/editor/page/selection/delete.mjs": 2,
  "src/editor/page/selection/marquee.mjs": 2,
  "src/editor/page/sync-state.mjs": 5,
  "src/editor/page/text-select/index.mjs": 3,
  "src/editor/page/typed-field.mjs": 1, // a picture in the text after what is typed, which leaves no room for the "@" and "/" menus' hint (from at-menu/)
  "src/editor/page/typing/code-edges.mjs": 1, // the inline mark `code`, no block's
  "src/editor/page/typing/index.mjs": 1, // the status line's kind of message "note"
  "src/editor/page/typing/leave.mjs": 3,
  "src/editor/service.mjs": 1,
  "src/editor/source/apply.mjs": 34, // 10 of them the divider's and the tab's specials, the file format's structure, left here on purpose
  "src/editor/source/blocks.mjs": 36, // h5 and h6 since a Markdown page's deep headings are blocks of their own (2026-12-19); 14 of them the scan's flow(), the file format's structure, left here on purpose
  "src/editor/source/changes.mjs": 5, // the ghost of deleted blocks the page draws: an item's marker, its list's tag (ul or ol) and its number among the li
  "src/editor/source/checks.mjs": 16, // h5 and h6 among the text units since the deep headings (2026-12-19)
  "src/editor/source/commit.mjs": 1,
  "src/editor/source/natural.mjs": 105, // the file format's structure, left here on purpose: a new block says its parts, it does not come in here; 9 of them BECAME's, what each rule of the conversion made, said to the Agent in changeLines (the rules are this file's); the plain section's rule (2026-12-04) is five of the places
  "src/editor/source/report-units.mjs": 8, // reportUnits, moved from annotations.mjs (md-notes-bound): the headings, tabs and disclosures a 批注 says it is under
  "src/editor/source/table.mjs": 8,
  "src/editor/source/text.mjs": 2,
  "src/editor/source/units.mjs": 40, // 12 of them boxKind, the file format's structure, left here on purpose (ob-callout-shell: an Obsidian callout, a quote of its type, its own box kind mdCallout)
  "src/editor/source/whole.mjs": 7, // no component: HTML's tags, those written in pairs and those that hold no markup
  "src/editor/unfurl.mjs": 1, // no component: a link's rel
  "src/render/asset-references.mjs": 19, // what the build and the checks read of the reading view, the kit's markup as the shared descriptions say it, no editor component's
  "src/render/assets.mjs": 4, // the kit's scripts by id, the code block's, the Sheet area's, the formulas' and the database's among them, which stay with the others: the component system moves none of them by default
  "src/render/chart-declarations.mjs": 14, // what the build and the checks read of the reading view, the kit's markup as the shared descriptions say it, no editor component's
  "src/render/component-checks.mjs": 11, // what the build and the checks read of the reading view, the kit's markup as the shared descriptions say it, no editor component's
  "src/render/database-checks.mjs": 38, // what gallery check notes and reads of a database: its records' bodies (its pages, a slot each, no database in one), what of its record template the page copies none of (checkboxes left as written, the kit's to-do list said instead; a whole block, no text block or figure), its own table's tags (table, tr, th, td, script), its kinds of column (title, text, date…) and its layouts, the format's words (an option's field "icon" among them), no editor component's
  "src/render/database-icons.mjs": 1, // a database's option icons as the build shows them: the kind of an icon's value (an image of the folder), no editor component's
  "src/render/component-runtime.mjs": 1, // no component: esbuild's platform
  "src/render/embeds.mjs": 3, // what the build and the checks read of the reading view, the kit's markup as the shared descriptions say it, no editor component's
  "src/render/emoji.mjs": 5, // the page's icon as the build shows it: the kit's markup, the kind of its value, and data-ge-icon, which the preview writes for the icon's editor to read it back
  "src/render/footnotes.mjs": 4, // what an export and a frozen page number of the footnotes (the markup src/shared/components/footnote.mjs describes, the Markdown page's and a Gallery document's alike) and what gallery check says of where they stand: the reference's span, the area's section, a footnote's last paragraph, a link it is already in; no editor component's
  "src/render/files.mjs": 3, // what the build and the checks read of the reading view, the kit's markup as the shared descriptions say it, no editor component's
  "src/render/identity-checks.mjs": 2, // no component: the li and p of a list item and its paragraph, whose ids gallery check holds to the place Gallery writes them (an id stays on the item)
  "src/render/images.mjs": 7, // what the build and the checks read of the reading view, the kit's markup as the shared descriptions say it, no editor component's
  "src/render/layout-notes.mjs": 4, // what the build and the checks read of the reading view, the kit's markup as the shared descriptions say it, no editor component's
  "src/render/local-paths.mjs": 1, // no component: the element <code>
  "src/render/pipeline.mjs": 11, // what the build and the checks read of the reading view, the kit's markup as the shared descriptions say it, no editor component's
  "src/render/report-html.mjs": 2, // what the build reads of the reading view: a card's figure.doc-figure (the page a whole page's charts are pictured on holds the files of its cards alone), no editor component's
  "src/render/preview-checks.mjs": 15, // no component: the preview note's own classes, .doc-checks and its parts, in its style sheet and its script
  "src/server/media-route.mjs": 1, // no component: the media routes
  "src/server/folder-data-structure.mjs": 2, // no component: a data file's structure changed (docs/folders.md "Changing a data file's structure"), a cell or a column's name refused as "quote" (a dialect of no quote cannot write a delimiter or a line break), as folder-data.mjs's paste refuses one
  "src/server/sheet-rules.mjs": 10, // no component: the rules an Excel workbook sets for its cells (XE7): "list", the kind of rule that gives a list to choose from, and the key it is kept under
  "src/server/sheet-writes.mjs": 3, // no component: an Excel cell's answer before it is typed into (XE7), its format's code and its rule beside each other (the keys `code`, `rule`); columns, an edit of their widths as the header tells the kinds of edits
  "src/server/folder-table.mjs": 1, // no component: a data file's columns' settings (table.json), a change naming no column of the file refused as "column"
  "src/server/folder-data.mjs": 18, // no component: a local folder's CSV and JSONL written a cell at a time (docs/folders.md "Writing a data file"): the kinds of its edits (cell, key, line, insert, delete, column), of a journal's steps and of what is refused (value, header…), and which of them a row changed in place takes (cell, key); a pasted cell's refusal (quote: MF-14's paste)
  "src/server/app-routes.mjs": 1, // no component: the live script of the custom pages it serves, the same one routes.mjs counts (moved here by 5a-A with those pages)
  "src/server/web-notes.mjs": 5, // no component: a plain page's 批注 (MF-12), its quote and the column of its line in the file; item, the reason a put's note (and a repoint's anchor, W2) that does not read is refused
  "src/editor/page/web-inplace.mjs": 17, // no component: a plain page's words edited where they stand (hi-inplace), the frame's tree of a paragraph read as web-run reads a file's (its kinds text, element, other; its base's tag), the writes' kinds (paragraph, text, image: 换图 of a picture picked; link: 改链接 of a link picked, hi-pick; and, since the check of 2026-12-17, the kind a write already done is held to, and Ctrl+Z's undo of the save just made) and the <button>s and the file <input> of its notice and 换图
  "src/editor/page/web-notes.mjs": 12, // no component: a plain page's 批注 card (MF-12), its node and its field (annotate/card.mjs's parts); 选取 (W5): the words of the kinds of element of an author's page (image, link, heading, list, table, code, quote… of src/shared/web-notes.mjs WEB_ELEMENT_KINDS, the frame's words, not Gallery's blocks); the pill's offer of 改链接 for a link picked (hi-pick)
  "src/server/web-pick-frame.mjs": 18, // no component: 选取 in a plain page's frame (W5), the kinds it tells an author's elements by (an <img>, a <video>, an <a>, an <h1>–<h6>, a <ul>, a <table>, a <pre>, a <blockquote>…: WEB_ELEMENT_KINDS's), a script of the author's page, never Gallery's blocks
  "src/server/chart-sandbox.mjs": 1, // no component: the chart frame's files, by their assets' ids (d3, chart-frame)
  "src/server/trusted-page.mjs": 3, // no component: the trusted page's own (stage 1e): the note that a document's handlers run nowhere (.doc-scripts-note), the chart frames' config (#doc-chart-frames); an embed block of the web (doc-embed: webFramed, whether the page's policy lets frames of the web in)
  "src/server/folder-news.mjs": 3, // no component: "file", what a name of a level of the disk is (beside "directory", "symlink" and "other")
  "src/server/page-rest.mjs": 1, // no component: "file", why a page kept has changed (a file its text names was written)
  "src/server/page-pipeline.mjs": 1, // no component: a presented page's display button hidden (.doc-display), moved here from routes.mjs with the page's pipeline
  "src/server/extensions.mjs": 1, // HTTP MIME types for extension files, not document blocks
  "src/server/extension-install.mjs": 1, // "installed" is the package installation result, not the installed block host
  "src/server/icon-themes.mjs": 1, // "installed": what an import of a file icon theme did (as a pack's install says it), no block host
  "src/transfer/browser.mjs": 9, // a card pictured of what it draws alone (the figure's cardDrawnBox, read from its index.mjs)
  "src/transfer/dom.mjs": 2,
  "src/transfer/import.mjs": 85, // another program's formats and what they map to, kept in one place on purpose; a table cell's pictures as an image's files (tablePictures, 2026-11-09); a picture not brought in an empty image block (import-pictures' check, 2026-12-17: its mark and its node)
  "src/transfer/markdown.mjs": 38, // (052-md-links: a page block written as a Markdown page's, its link and <!-- gallery:mention -->, by the rule of src/shared/markdown-cards.mjs, two more) (052-md-image: a picture's caption, crop and embed read by the image's clipboard field `written`, three fewer) T5's L5 (a Gallery document into Markdown): the big title's marks (data-md-title's heading, file), the headings a link's anchor counts, a detail card a link goes to, a picture's caption, embed and img, a whole block of the document's own HTML (kind block) and what keeps it from being written as it is (pre, textarea), a table's looks (kind table); T5's L6a (the round trip's gate): a paragraph and a heading of the document's own HTML written as its source (kinds paragraph and heading, p, the header's big title not), a table of no header row written as HTML (table, th), a picture and a link of an attribute Markdown cannot write (img, a), a lone line break (p), the blocks of one HTML block written together (a picture's, a source's); 052-md-table-cells: a list in a table's cell written as HTML's list (ul, ol, li), as a Markdown page writes one
  "src/transfer/carry.mjs": 1, // embed, the kind of file own-report.mjs fileKindOf gives an embed's frame: the files an export of embeds written as links leaves out, which it carries for its import
  "src/transfer/own-report.mjs": 8, // an export of this Gallery's taken back: the kinds of file it keeps, the page's tab icon, a Sheet tab's button
  "src/transfer/worker.mjs": 2,
  "src/transfer/convert/documents.mjs": 85, // (0.5.5's ==…== outside a vault: the Markdown tree's node named highlight counted and compared, two more) (0.5.5: a link's words told, whose last ] stays escaped) (052-md-links: an embed written as a Markdown page's no loss, its frame's address by embedTakes, two more) (052-md-image: a picture read by the image's clipboard field `written`, two fewer) md-highlight: a highlight block kept (PANEL, its kind named once: its icon of no emoji, its looks but one background and a vault's callout counted); T5's L5: the blocks the Markdown now keeps (details, the footnotes), the highlight said as a callout, a picture and a whole block of HTML written as such, the links to a place of the page (a dialog's), a bare <kbd> kept, mdast's leaves; MF-18a 转换为 ›: what each kind of block becomes in Markdown and in plain text (kept, a part of another, said lost by its view's `lost`), counted to say what a conversion loses; kept in one place as the importer's table is; the review of 2026-12-11 added the elements whose words Markdown reads as written (code, a formula: never escaped) and where a <br> is a hard break; T5's L6a: an anchor of no address after one (a[name], a[id]); 0.5.2's notes 6.4: mdast's code node, its fence's title="…" counted among the words a conversion reads back
  "src/transfer/convert/markdown-gallery.mjs": 60, // (0.5.5's ==…== outside a vault: that node put back to its characters for readVault, one more) (052-md-links: the embed block's own frame let stand by the last guard, cards.mjs ownFrame, and an embed's link's words none dropped, two more) T5's L4, Markdown into a Gallery document on the Markdown page's view: the markup the plan fixed for each Markdown block (doc-md-* atoms, raw blocks and footnotes, callouts as doc-details, doc-align-*, a highlight's doc-highlight-yellow, the title's h1.doc-title, a <kbd> kept as the file has it) and the skeleton the structure check compares, kept in one place as the importer's table is; T5's L6a: a linked picture's side and share kept on its paragraph (doc-image--left, doc-image--right, its img)
  "src/transfer/convert/markdown-roundtrip.mjs": 14, // (0.5.5's ==…== outside a vault: that node no words of a vault's, one more) T5's L6a, the round trip's comparison: the view's markup read as a reader is shown (doc-md-atom of kinds html, link and image, doc-md-raw and doc-md-html, doc-md-words, the footnotes, figure.doc-image, a task's box), kept in one place as the structure check's is
  "src/transfer/convert/markdown-import.mjs": 4, // T5's L4b, one Markdown file's import: the pictures a document shows (img) kept as its own in assets/, found by the tag; import-pictures: a picture atom of the Markdown page's (data-md-kind "image", one written by a full path) said as never read; a picture not brought in its figure.doc-image made the empty image block the editor writes (import-pictures' check, 2026-12-17: the figure found by its class, the block written)
  "src/transfer/disk-pictures.mjs": 1, // import-pictures: a picture of the disk told by its bytes as an upload's is (media-store.mjs keptName, its kind "image": a media kind, no block's)
  "src/transfer/folder-import.mjs": 1, // T5's L4b: a converted document's big title (h1.doc-title) rewritten where the import was given another title
  // 复制为富文本 and Word's portable HTML: other programs' editors' vocabulary, kept in one place as the importer's is (the
  // whitelist's tags, those it renames or makes a paragraph, a div or a picture to come, the text's marks of a list, a quote, a
  // table and a picture), and a block a selection copies as itself (copy)
  "src/transfer/rich/normalize.mjs": 35,
  "src/transfer/rich/plain.mjs": 19,
  "src/transfer/rich/page.mjs": 14, // what a page reading writes beside the writers: the properties' table, a picture's and a chart's place, the footnotes' list
  "src/transfer/rich/described.mjs": 2,
  "src/transfer/rich/dialect.mjs": 29, // the tags of the portable HTML it gives a few styles (table, th, pre, code, blockquote, hr…), the kinds of picture to come (image, chart, formula); the footnotes' area Word reads as its notes (a section holding their list, ol); a list's to-dos made paragraphs (ul, li), the block after a table (a heading not), two framed blocks kept apart (none in a cell: td, th)
  "src/transfer/rich/materialize.mjs": 3, // the kinds of picture to come (image, chart)
  "src/transfer/rich/docx.mjs": 6, // Word's own names, no component's: its paragraph styles (title, heading1…) and docx/html's notes ("footnotes")
  "src/transfer/rich/word.mjs": 1, // a picture to come (image), the document's own, which 文件和图片除外 leaves out
  "src/transfer/rich/job.mjs": 5, // a picture to come (image), whose file the job names; what a page sent of a selection held to its shape: a copy, a whole block's words, the footnotes' area and its footnotes (described.mjs's)
  "src/transfer/convert/losses.mjs": 12, // MF-18a: the words of each kind of loss, by its key (a callout, columns, a database…), the converters' one table of them
};

const files = ROOTS.flatMap(engineFiles);
// The page's engines read a package through the host's fields: the marks of one, in the shared
// description of the host, are the host's folder's to read.
assert.deepEqual(files.filter((file) => file.startsWith("src/editor/page/") && /shared\/components\/installed\.mjs/.test(fs.readFileSync(path.join(projectRoot, file), "utf8"))), [], "no page engine knows what a package's marks are");
// Nor does one spell an instance's attribute: a card's instance is read through components/instances.mjs, the host's own rule (a div or section), so that a board's copy cannot drift from the server's.
assert.deepEqual(files.filter((file) => file.startsWith("src/editor/page/") && fs.readFileSync(path.join(projectRoot, file), "utf8").includes("data-doc-component")), [], "no page engine spells an instance's attribute");
const counts = Object.fromEntries(files.map((file) => [file, placesIn(fs.readFileSync(path.join(projectRoot, file), "utf8"))]).filter(([, count]) => count > 0));
const problems = [];
for (const [file, count] of Object.entries(counts)) {
  const entry = ENGINE_NAMES[file];
  if (entry === undefined) problems.push(`${file}: ${count} named places and no entry in ENGINE_NAMES: an engine reads a definition, so add a field to the component's definition (docs/editor.md, "Component definitions") instead of naming it here`);
  else if (count > entry) problems.push(`${file}: ${count} named places, more than its ${entry}: that is a component's knowledge gone into an engine, so add a field to the component's definition (docs/editor.md, "Component definitions") instead`);
  else if (count < entry) problems.push(`${file}: ${count} named places, fewer than its ${entry}: write ${count} down in ENGINE_NAMES`);
}
for (const file of Object.keys(ENGINE_NAMES)) {
  if (!counts[file]) problems.push(`${file}: no named place any more, or the file is gone: take it out of ENGINE_NAMES`);
}
assert.deepEqual(problems, [], problems.join("\n"));

const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
console.log(`Checked the engines' names: ${files.length} engine files, ${total} places in ${Object.keys(counts).length} of them naming one of ${NAMES.length} component names, each file at its number in ENGINE_NAMES.`);
