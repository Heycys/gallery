import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
import { editorStartScript } from "../../src/editor/page/early-start.mjs";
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
  const run = async ({ hidden = false, ready = false, act = () => {} } = {}) => {
    const dom = new JSDOM(`<!doctype html><html${ready ? " data-doc-ready" : ""}><body></body></html>`, { runScripts: "outside-only", pretendToBeVisual: true });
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

console.log("Checked a document's first opening: the files a page was made of looked at again, the Markdown worker kept ready while Gallery is open, the page asking for its editor once drawn or pressed.");
