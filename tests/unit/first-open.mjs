import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
import { clickedEarly, editorStartScript } from "../../src/editor/page/early-start.mjs";
import { PAGE_MODULES, buildPageModules } from "../../src/render/editor-build.mjs";
import * as bounded from "../../src/formats/markdown/bounded.mjs";
import { diskFiles, lookingAt, unchangedFiles } from "../../src/shared/disk-files.mjs";

// What makes a document's first opening shorter (0.5.4), without a browser: the files a page was made of written down and
// looked at again (src/shared/disk-files.mjs lookingAt, unchangedFiles), the Markdown worker kept ready while Gallery is open
// (src/formats/markdown/bounded.mjs keepWarm), when the page asks for its editor (src/editor/page/early-start.mjs), and the
// editor's modules as one file for the page (src/render/editor-build.mjs).

// ---------- what a page was made of ----------
{
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-first-open-")));
  const at = (name) => path.join(root, name);
  fs.writeFileSync(at("a.txt"), "a");
  fs.mkdirSync(at("folder"));
  const made = () => lookingAt(() => {
    diskFiles.realpath(at("a.txt"));
    diskFiles.realpath(at("a.txt"));
    diskFiles.realpath(at("folder"));
    return diskFiles.realpath(at("none.txt"));
  });
  const first = made();
  assert.equal(first.result, null, "what the run answers is handed on");
  assert.deepEqual([...first.files.keys()].map((file) => path.basename(file)).sort(), ["a.txt", "folder", "none.txt"], "each path asked about once, one with no file too");
  assert.equal(unchangedFiles(first.files), true);
  fs.writeFileSync(at("a.txt"), "ab");
  assert.equal(unchangedFiles(first.files), false, "a file written");
  const second = made();
  fs.writeFileSync(at("none.txt"), "now");
  assert.equal(unchangedFiles(second.files), false, "one that was not there made");
  const third = made();
  assert.equal(unchangedFiles(third.files), true);
  fs.writeFileSync(at(path.join("folder", "in it.txt")), "x");
  assert.equal(unchangedFiles(third.files), true, "a folder is what it was whatever is in it");
  fs.rmSync(at("a.txt"));
  assert.equal(unchangedFiles(third.files), false, "one taken away");
  diskFiles.realpath(at("folder"));
  assert.equal(third.files.size, 3, "nothing written down once the run is over");
  const outer = lookingAt(() => lookingAt(() => diskFiles.realpath(at("folder"))));
  assert.deepEqual([outer.files.size, outer.result.files.size], [1, 1], "one inside another: both have it");
  assert.throws(() => lookingAt(() => { throw new Error("no"); }), /no/);
  diskFiles.realpath(at("none.txt"));
  fs.rmSync(root, { recursive: true, force: true });
}

// ---------- the Markdown worker kept ready ----------
{
  bounded.boundedState({ reset: true });
  let open = false;
  bounded.keepWarm(() => open);
  assert.equal(bounded.boundedState().running, false, "nobody has Gallery open: none started");
  open = true;
  bounded.keepWarm(() => open);
  bounded.keepWarm(() => open);
  assert.deepEqual([bounded.boundedState().running, bounded.boundedState().started], [true, 1], "one started, once");
  const options = { doc: "x", name: "a.md", lang: "zh-CN", dialect: {} };
  const view = bounded.view("# One\n\nWords.\n", options);
  assert.equal(view.title.text, "One");
  assert.equal(bounded.boundedState().started, 1, "the first file is read by it");
  bounded.boundedState({ reset: true });
  assert.equal(bounded.view("# One\n\nWords.\n", options).text, view.text, "the page a new worker makes is the same");
  open = false;
  bounded.boundedState({ reset: true });
}

// ---------- when the page asks for its editor ----------
{
  const run = async ({ hidden = false, ready = false, body = "", act = () => {} } = {}) => {
    const dom = new JSDOM(`<!doctype html><html${ready ? " data-doc-ready" : ""}><body>${body}</body></html>`, { url: "http://127.0.0.1/generated/a.html", runScripts: "outside-only", pretendToBeVisual: true });
    const { window } = dom;
    if (hidden) Object.defineProperty(window.document, "hidden", { value: true, configurable: true });
    window.loads = 0;
    Object.defineProperty(window.document, "currentScript", { value: { remove() {} }, configurable: true });
    window.eval(editorStartScript('"the editor"').replace("import(", "window.asked("));
    const asked = [];
    window.asked = (address) => asked.push(address);
    if (hidden) return { window, asked };
    await act(window);
    return { window, asked };
  };
  const later = (window, ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  {
    const { window, asked } = await run();
    assert.deepEqual(asked, [], "not while the page is on its way");
    window.document.documentElement.setAttribute("data-doc-ready", "");
    await later(window, 120);
    assert.deepEqual(asked, ["the editor"], "once it is drawn");
    window.dispatchEvent(new window.Event("pointerdown"));
    await later(window, 700);
    assert.deepEqual(asked, ["the editor"], "once alone");
    window.close();
  }
  for (const type of ["pointerdown", "keydown"]) {
    const { window, asked } = await run();
    window.document.body.dispatchEvent(new window.Event(type, { bubbles: true }));
    assert.deepEqual(asked, ["the editor"], `at once as the reader is there first (${type})`);
    window.close();
  }
  {
    const { window, asked } = await run();
    await later(window, 1000);
    assert.deepEqual(asked, ["the editor"], "a page never said drawn: after a while all the same");
    window.close();
  }

  // A link clicked meanwhile (docs/editor.md "Starting after the page is drawn"): kept from the browser and followed once the page edits.
  const body = `<main><p data-ge-block="0">See <a id="other" href="b.md">b</a>, <a id="note" href="/route/a.md?v=1" data-ge-href="a.md"><b>a</b></a>,
    <span id="wiki" data-md-href="c">c</span>, <a id="here" href="#part">part</a>, <a id="gone" href="#none">none</a>, <a id="mail" href="mailto:a@example.com">mail</a>,
    <a id="save" href="d.zip" download>d</a>, <a id="web" href="https://site.invalid/a">web</a>, <a id="blank" href="https://site.invalid/b" target="_blank">web</a>,
    <a id="local" href="http://127.0.0.1:8080/#a">page</a></p><p id="part" data-ge-block="1">words</p></main>`;
  const early = async () => {
    const { window } = await run({ body });
    const $ = (id) => window.document.getElementById(id);
    const seen = [];
    const opened = [];
    window.open = (...args) => void opened.push(args);
    // After the page's own listener: what it left to the browser, which goes nowhere here.
    const last = (event) => {
      seen.push({ id: event.target.closest("[id]").id, kept: event.defaultPrevented, detail: event.detail, ctrlKey: event.ctrlKey });
      event.preventDefault();
    };
    window.addEventListener("click", last);
    window.addEventListener("auxclick", last);
    const press = (node, init = {}) => {
      node.dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
      node.dispatchEvent(new window.MouseEvent(init.button ? "auxclick" : "click", { bubbles: true, cancelable: true, detail: 1, ...init }));
      return seen.pop();
    };
    return { window, $, seen, opened, press };
  };
  {
    const { window, $, seen, press } = await early();
    assert.equal(press($("note").firstChild).kept, true, "a file of the folder: not the browser's to follow");
    const clicked = clickedEarly(window);
    assert.equal(clicked.keyed, false);
    // The page edits: its block's words are new nodes, a link's address as the file has it.
    $("note").closest("p").innerHTML = 'See <a id="other" href="b.md">b</a>, <a id="again" href="a.md" data-ge-src=""><b>a</b></a>';
    assert.equal(clicked.follow(), true);
    assert.deepEqual(seen.splice(0), [{ id: "again", kept: false, detail: 0, ctrlKey: false }], "clicked again where it now stands, the page's rules for a link to say where it goes");
    assert.equal(clickedEarly(window), null, "once alone");
    assert.equal(press($("other")).kept, false, "nothing kept from then on");
    window.close();
  }
  {
    const { window, $, seen, press } = await early();
    press($("note"));
    const clicked = clickedEarly(window);
    $("note").closest("p").innerHTML = '<a href="b.md">b</a>, <a href="e.md">e</a>';
    assert.equal(clicked.follow(), false, "another link in its place meanwhile: not followed");
    assert.deepEqual(seen, []);
    window.close();
  }
  {
    const { window, $, press } = await early();
    assert.equal(press($("wiki")).kept, true, "a wikilink");
    press($("part"));
    assert.equal(clickedEarly(window), null, "the reader pressed elsewhere since");
    window.close();
  }
  for (const init of [{ ctrlKey: true }, { button: 1 }]) {
    const { window, $, seen, press } = await early();
    assert.equal(press($("wiki"), init).kept, true);
    const clicked = clickedEarly(window);
    assert.equal(clicked.keyed, true, "its keys, or its button, told");
    clicked.follow();
    assert.deepEqual(seen, [{ id: "wiki", kept: false, detail: 0, ctrlKey: init.ctrlKey === true }], "clicked again with them");
    window.close();
  }
  {
    const { window, $, opened, press } = await early();
    for (const id of ["here", "mail", "save", "blank"]) assert.equal(press($(id)).kept, false, `the browser's as before: ${id}`);
    assert.equal(press($("web"), { ctrlKey: true }).kept, false, "the browser's as before: a web address with a key held");
    assert.deepEqual(opened, []);
    assert.equal(press($("web")).kept, true);
    assert.deepEqual(opened, [["https://site.invalid/a", "_blank", "noopener"]], "a web address: a tab of its own at once");
    assert.equal(clickedEarly(window), null, "nothing left of it");
    window.close();
  }
  for (const id of ["gone", "local"]) {
    const { window, $, opened, press } = await early();
    assert.equal(press($(id)).kept, true);
    assert.deepEqual(opened, []);
    assert.ok(clickedEarly(window), `the editor's to say: ${id}`);
    window.close();
  }
}

// ---------- the editor as one file for the page ----------
{
  assert.deepEqual(PAGE_MODULES, ["editor/page/editor.mjs"]);
  const { texts, modules } = await buildPageModules();
  assert.deepEqual([...texts.keys()], PAGE_MODULES, "each at its module's own path");
  assert.ok(modules > 300, `the modules it is made of: ${modules}`);
  const text = texts.get("editor/page/editor.mjs");
  assert.ok(!/^import\b|[;}]import["'{*]/m.test(text), "it asks for no other module");
  assert.ok(!/import\.meta\.url(?!\.replace\()/.test(text.replace(/"(?:[^"\\\n]|\\.)*"/g, '""')), "a module's own address is put back");
}

console.log("Checked a document's first opening: the files a page was made of looked at again, the Markdown worker kept ready while Gallery is open, the page asking for its editor once drawn or pressed, a link clicked before it has come followed then.");
