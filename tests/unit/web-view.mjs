import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { frameScript } from "../../src/server/content-source.mjs";
import { PROBLEM_KINDS, PROBLEM_LIMITS, WIDTHS, cleanProblem, createProblems, cut, placeOf, widthOf } from "../../src/shared/web-view.mjs";

// A plain page's preview (MF-4; docs/folders.md "Plain HTML"): the widths it
// can be previewed at, and what the page reports of itself (a script that threw, a promise nobody caught, a file that did not
// load, a request the policy stopped): the one door the frame's words come in by (cleanProblem), the list the host page keeps
// (createProblems: same one once, a count, at most 50 different ones, a request both failed and stopped one entry), and the
// frame's script itself, run in a page of jsdom with a parent that stands for the host page. The browser's side (the top bar's
// button, its menu and card, the frame's real width, an error of a real page) is tests/browser/scenarios/folder-web.mjs
// folderWebWidth and folderWebProblems.

// ---------- the widths ----------
{
  assert.deepEqual(WIDTHS.map((width) => [width.id, width.px]), [["fit", null], ["desktop", 1280], ["tablet", 768], ["phone", 375]]);
  assert.equal(widthOf("phone").px, 375);
  for (const unknown of ["", "huge", null, undefined, 3, {}, "__proto__"]) assert.equal(widthOf(unknown).id, "fit", `${String(unknown)}: fit`);
}

// ---------- one line of plain text ----------
{
  assert.equal(cut("a b‮c\nd\u0000e﻿", 50), "a b c d e", "line separators, controls and the marks that turn text round: one space each");
  assert.equal(cut("  spaced  ", 50), "spaced");
  assert.equal(cut("x".repeat(400), 300).length, 300);
  assert.ok(cut("x".repeat(400), 300).endsWith("…"));
  const pairs = "😀".repeat(200);
  const shortened = cut(pairs, 51);
  assert.ok(!/[\ud800-\udbff]…$/.test(shortened) && shortened.endsWith("…"), "never between the halves of a pair");
  assert.equal(cut(null, 5), "");
  assert.equal(cut({ toString: () => "o" }, 5), "o");
}

// ---------- what the frame said: one door ----------
{
  for (const bad of [null, undefined, 3, "script", [], { kind: "danger" }, { kind: "__proto__" }, { kind: ["script"] }, { kind: { toString: () => "script" } }, { message: "x" }]) assert.equal(cleanProblem(bad), null, JSON.stringify(bad));
  assert.deepEqual(PROBLEM_KINDS, ["script", "promise", "resource", "csp"]);
  const normal = cleanProblem({ kind: "script", message: "Uncaught Error: boom", uri: "http://127.0.0.1:1/c/x/y/app.js", line: 3, count: 2, gallery: "web-frame", type: "problem" });
  assert.deepEqual(normal, { kind: "script", message: "Uncaught Error: boom", uri: "http://127.0.0.1:1/c/x/y/app.js", line: 3, count: 2 }, "nothing else comes through");
  const markup = cleanProblem({ kind: "script", message: '<img src=x onerror="alert(1)">' });
  assert.equal(markup.message, '<img src=x onerror="alert(1)">', "markup is only text: kept as it is, drawn by textContent");
  const long = cleanProblem({ kind: "csp", message: "m".repeat(5000), uri: "u".repeat(5000) });
  assert.ok(long.message.length <= PROBLEM_LIMITS.message && long.uri.length <= PROBLEM_LIMITS.uri, "cut short");
  for (const count of [0, -4, 1.5, NaN, Infinity, "7", null, {}]) assert.equal(cleanProblem({ kind: "promise", message: "x", count }).count, 1, `count ${String(count)}`);
  assert.equal(cleanProblem({ kind: "promise", message: "x", count: 1e12 }).count, PROBLEM_LIMITS.count, "a count is capped");
  for (const line of [0, -1, 2.5, NaN, "9", {}]) assert.equal(cleanProblem({ kind: "script", message: "x", line }).line, 0, `line ${String(line)}`);
  assert.equal(cleanProblem({ kind: "script", message: "x", line: 1e15 }).line, PROBLEM_LIMITS.line);
  assert.deepEqual(cleanProblem({ kind: "more", count: 7, message: "ignored" }), { kind: "more", message: "", uri: "", line: 0, count: 7 });
}

// ---------- where a file is ----------
{
  const origin = "http://127.0.0.1:5555";
  assert.equal(placeOf(`${origin}/c/CAP/fp-aaa/look/style.css`, origin), "look/style.css", "a file of the folder by its path in it, the capability and the folder's id gone");
  assert.equal(placeOf(`${origin}/c/CAP/fp-aaa/a%20b/%E7%AC%94.png?x=1#y`, origin), "a b/笔.png", "decoded, no query or fragment");
  assert.equal(placeOf(`${origin}/c/CAP/fp-aaa/%E0%A4%A.png`, origin), "%E0%A4%A.png", "undecodable: as written");
  assert.equal(placeOf("https://cdn.example.com/lib.js", origin), "https://cdn.example.com/lib.js", "another address as it is");
  assert.equal(placeOf("inline", origin), "inline");
  assert.equal(placeOf("", origin), "");
  assert.equal(placeOf(undefined, origin), "");
}

// ---------- the list the host page keeps ----------
{
  const list = createProblems();
  assert.equal(list.total, 0);
  assert.equal(list.add({ kind: "script", message: "boom", uri: "app.js", line: 3 }), true);
  assert.equal(list.add({ kind: "script", message: "boom", uri: "app.js", line: 3 }), false, "the same one again with the same count: nothing changed");
  assert.equal(list.add({ kind: "script", message: "boom", uri: "app.js", line: 3, count: 5 }), true);
  assert.equal(list.add({ kind: "script", message: "boom", uri: "app.js", line: 3, count: 2 }), false, "the count is the largest said (the frame says its running total)");
  assert.equal(list.list.length, 1);
  assert.equal(list.list[0].count, 5);
  assert.equal(list.add({ kind: "script", message: "boom", uri: "app.js", line: 4 }), true, "another line: another one");
  assert.equal(list.total, 2);
  assert.equal(list.add({ kind: "danger" }), false);
  assert.equal(list.add(null), false);
  list.clear();
  assert.equal(list.total, 0);
  assert.deepEqual(list.list, []);

  // A request that failed and was stopped by the policy is one problem, the policy's.
  const net = createProblems();
  net.add({ kind: "resource", message: "img", uri: "https://cdn.example.com/a.png?v=1" });
  net.add({ kind: "csp", message: "img-src", uri: "https://cdn.example.com/a.png" });
  assert.equal(net.list.length, 1);
  assert.equal(net.list[0].kind, "csp");
  assert.equal(net.list[0].message, "img-src");
  const other = createProblems();
  other.add({ kind: "csp", message: "img-src", uri: "https://cdn.example.com/a.png" });
  other.add({ kind: "resource", message: "img", uri: "https://cdn.example.com/a.png" });
  assert.deepEqual(other.list.map((each) => [each.kind, each.message]), [["csp", "img-src"]], "either order");
  net.add({ kind: "resource", message: "img", uri: "https://cdn.example.com/b.png" });
  assert.equal(net.total, 2, "another address: another one");

  // At most 50 different ones kept, the rest counted once each; the frame's own word of how many it left out.
  const many = createProblems();
  for (let at = 0; at < 80; at++) many.add({ kind: "script", message: `e${at}` });
  assert.equal(many.list.length, 50);
  assert.equal(many.total, 80);
  for (let at = 50; at < 80; at++) many.add({ kind: "script", message: `e${at}`, count: 9 });
  assert.equal(many.total, 80, "one past the limit said again is not counted again");
  many.add({ kind: "more", count: 12 });
  assert.equal(many.total, 92);
  many.add({ kind: "more", count: 5 });
  assert.equal(many.total, 92, "the frame's count of those it left out only grows");
  many.clear();
  assert.equal(many.total, 0);
  const flood = createProblems();
  for (let at = 0; at < 5000; at++) flood.add({ kind: "script", message: `e${at}` });
  assert.ok(flood.total <= 50 + 50 * 20, "what is remembered of those past the limit is bounded");
}

// ---------- the frame's script, in a page with a host page for a parent ----------
const HOST = "http://127.0.0.1:8080";
function pageWithHost() {
  const dom = new JSDOM("<!doctype html><body></body>", { url: "http://127.0.0.1:5555/c/cap/fp-aaa/page.html", runScripts: "outside-only", pretendToBeVisual: true });
  const sent = [];
  const host = { location: { origin: HOST }, postMessage: (message, target) => sent.push({ ...message, target }) };
  Object.defineProperty(dom.window, "parent", { value: host, configurable: true });
  dom.window.eval(frameScript(HOST));
  return { dom, window: dom.window, sent, problems: () => sent.filter((message) => message.type === "problem") };
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
{
  const { window, sent, problems, dom } = pageWithHost();
  assert.equal(sent[0].type, "hello");
  assert.ok(sent.every((message) => message.target === HOST && message.gallery === "web-frame"), "told to the host page's origin alone, as the frame's");
  window.dispatchEvent(new window.ErrorEvent("error", { message: "Uncaught Error: boom", filename: `${window.location.origin}/c/cap/fp-aaa/app.js`, lineno: 3 }));
  const img = window.document.createElement("img");
  img.src = `${window.location.origin}/c/cap/fp-aaa/missing.png`;
  window.document.body.append(img);
  img.dispatchEvent(new window.Event("error"));
  const link = window.document.createElement("link");
  link.rel = "stylesheet";
  link.href = `${window.location.origin}/c/cap/fp-aaa/missing.css`;
  window.document.head.append(link);
  link.dispatchEvent(new window.Event("error"));
  const rejection = new window.Event("unhandledrejection");
  rejection.reason = new window.Error("never caught");
  window.dispatchEvent(rejection);
  const plain = new window.Event("unhandledrejection");
  plain.reason = "a plain word";
  window.dispatchEvent(plain);
  const violation = new window.Event("securitypolicyviolation");
  Object.assign(violation, { blockedURI: "https://cdn.example.com/x.js", effectiveDirective: "script-src" });
  window.dispatchEvent(violation);
  window.dispatchEvent(violation); // the event and the ReportingObserver's report of it: one problem
  const strange = new window.Event("unhandledrejection");
  strange.reason = { get message() { throw new Error("a getter that throws"); } };
  window.dispatchEvent(strange);
  const said = problems().map((message) => [message.kind, message.message, message.uri.replace(window.location.origin, ""), message.line, message.count]);
  assert.deepEqual(said.slice(0, 6), [
    ["script", "Uncaught Error: boom", "/c/cap/fp-aaa/app.js", 3, 1],
    ["resource", "img", "/c/cap/fp-aaa/missing.png", 0, 1],
    ["resource", "link", "/c/cap/fp-aaa/missing.css", 0, 1],
    ["promise", "Error: never caught", "", 0, 1],
    ["promise", "a plain word", "", 0, 1],
    ["csp", "script-src", "https://cdn.example.com/x.js", 0, 1],
  ], "each different one told as it comes, with what it is and where");
  assert.equal(said.length, 7, "a rejection whose reason cannot be read is told too");
  assert.deepEqual(said[6].slice(0, 2), ["promise", "?"]);

  // A file's error event that is not a file (a <div> the page dispatched one on, an element no file is of): not a problem.
  const before = problems().length;
  const div = window.document.createElement("div");
  window.document.body.append(div);
  div.dispatchEvent(new window.Event("error"));
  assert.equal(problems().length, before, "an element that loads nothing is not a file that did not load");

  // The same one again: counted, told again after a pause (800 ms), not at once, never more than once a pause.
  for (let at = 0; at < 40; at++) window.dispatchEvent(new window.ErrorEvent("error", { message: "Uncaught Error: boom", filename: `${window.location.origin}/c/cap/fp-aaa/app.js`, lineno: 3 }));
  assert.equal(problems().filter((message) => message.message === "Uncaught Error: boom").length, 1, "not told at once");
  await wait(1100);
  const boom = problems().filter((message) => message.message === "Uncaught Error: boom");
  assert.equal(boom.length, 2);
  assert.equal(boom[1].count, 41, "its running total");
  dom.window.close();
}
{
  // A page that never stops (a different message each time): the first 50 told, the rest only counted ("more", up to 1000), what is told is bounded.
  const { window, problems, dom } = pageWithHost();
  for (let at = 0; at < 3000; at++) window.dispatchEvent(new window.ErrorEvent("error", { message: `e${at}`, filename: "x.js", lineno: 1 }));
  assert.equal(problems().filter((message) => message.kind === "script").length, PROBLEM_LIMITS.entries, "at most as many different ones as the host keeps");
  await wait(1100);
  const more = problems().filter((message) => message.kind === "more");
  assert.equal(more.length, 1);
  assert.equal(more[0].count, PROBLEM_LIMITS.entries * 20, "those it left out, counted up to a bound (what it remembers of them is bounded)");
  assert.ok(problems().length < 120, `bounded: ${problems().length} messages`);
  dom.window.close();
}
{
  // Its words cut at the source, whatever the page throws.
  const { window, problems, dom } = pageWithHost();
  window.dispatchEvent(new window.ErrorEvent("error", { message: "x".repeat(100000), filename: "f".repeat(100000), lineno: 2 }));
  const [one] = problems();
  assert.ok(one.message.length <= PROBLEM_LIMITS.message && one.uri.length <= PROBLEM_LIMITS.uri, "cut where it is said");
  dom.window.close();
}
{
  // No parent of another origin (the page opened by itself, or a frame of the content source in a frame of it alone): it says nothing.
  const dom = new JSDOM("<!doctype html><body></body>", { url: "http://127.0.0.1:5555/c/cap/fp-aaa/page.html", runScripts: "outside-only" });
  dom.window.eval(frameScript(HOST));
  dom.window.dispatchEvent(new dom.window.ErrorEvent("error", { message: "boom" }));
  dom.window.close();
}

console.log("web-view: ok");
