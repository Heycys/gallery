import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
import { GAP, MOST_TRIES, followPictures, staleOf } from "../../src/editor/page/pictures-live.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { createFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { looseRegistry } from "../../src/server/loose-files.mjs";
import { MOST_ASKED, createPagePictures, gathered, pictureOfKey } from "../../src/server/page-pictures.mjs";
import { MOST_WATCHED, lookAtPictures, watchPictureFolders } from "../../src/server/picture-watch.mjs";
import { stampOfStat } from "../../src/render/media-ref.mjs";
import { nameKey, pictureName } from "../../src/shared/media.mjs";

// The pictures of an open page (docs/folders.md): one that comes after the words naming it, one drawn again under its name.
//   1. whether what a page shows of a picture is its file as it is (staleOf), and the names the news goes by;
//   2. when a page asks, and of which (pictures-live.mjs): as it starts, of one that comes, by the names it is told, at a look, once for all;
//   3. what the server keeps, answers and tells (page-pictures.mjs), its lines gathered;
//   4. the folders watched for them (picture-watch.mjs): which, how many, when let go; the same looked at with nothing held;
//   5. the runtime: only while a page listens, of a file opened by itself (whose folder may be renamed meanwhile) and where each folder has a
//      watch of its own; pictures that come with their folder, renamed into place.
// The browser's side is the scenarios folderPictureNews and folderPictureLooks.
const TOKEN = "page-pictures-token";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (test, what, ms = 8000) => {
  const end = Date.now() + ms;
  while (!(await test())) {
    if (Date.now() > end) throw new assert.AssertionError({ message: `timed out: ${what}` });
    await pause(15);
  }
};
const temporary = removedAtExit(await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "page-pictures-"))));
const PICTURE = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"></svg>');
const write = async (file, data = PICTURE) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};

// ---------- 1. ----------
{
  const picture = (more) => ({ answer: ["bbbb", 50_000], stamps: new Set([""]), broken: false, seen: 100_000, bare: undefined, ...more });
  for (const [more, stale, what] of [
    [{ answer: null }, false, "no file there"], [{ answer: 0 }, false, "being written: told once it is whole"], [{ answer: undefined }, false, "not answered"],
    [{ broken: true }, true, "a stand-in whose file is there"], [{ broken: true, answer: null }, false, "a stand-in whose file is not"],
    [{}, false, "loaded after its file last changed"], [{ answer: ["bbbb", 120_000] }, true, "changed after the page named it"],
    [{ answer: ["bbbb", 99_000] }, true, "changed as the page named it: the clocks' slack"],
    [{ bare: "bbbb", answer: ["bbbb", 120_000] }, false, "what it was known to show"], [{ bare: "aaaa" }, true, "another than it was known to show"],
    [{ stamps: new Set(["bbbb"]), answer: ["bbbb", 120_000] }, false, "its address names it as it is"], [{ stamps: new Set(["aaaa"]) }, true, "an older one"],
    [{ stamps: new Set(["bbbb", "aaaa"]) }, true, "shown twice, once as it was"],
  ]) assert.equal(staleOf(picture(more)), stale, what);
  for (const [src, name] of [["figs/%E5%9B%BE%201.png", "图 1.png"], ["./a/B.PNG?x=1#y", "b.png"], ["a\\b.png", "b.png"], ["100%.png", "100%.png"], ["只有名字.png", "只有名字.png"]]) assert.equal(pictureName(src), name, src);
  assert.equal(nameKey("A#1%20.PNG"), "a#1%20.png", "a file's own name is no address");
  assert.deepEqual(pictureOfKey("d1?src=a%20b.png&wiki=1"), { doc: "d1", src: "a b.png", wiki: true });
  for (const key of [null, 3, "", "d1", "?src=a.png", "d1?wiki=1", `d1?src=${"a".repeat(5000)}`]) assert.equal(pictureOfKey(key), null, String(key).slice(0, 20));
}

// ---------- 2. ----------
{
  const at = (src, more = "") => `/~fp-abc/__gallery/folder/file/demo?src=${encodeURIComponent(src)}${more}`;
  const key = (src) => `demo?src=${encodeURIComponent(src)}`;
  const page = (body, { live = true, answers = {}, gap = GAP } = {}) => {
    const dom = new JSDOM(`<!doctype html><body>${body}`, { url: "http://127.0.0.1/~fp-abc/generated/demo.html", pretendToBeVisual: true });
    const win = dom.window;
    let focused = true;
    win.document.hasFocus = () => focused;
    if (live) win.__galleryAssets = { stamps: {}, moved: {} };
    const asked = [];
    const heard = [];
    win.addEventListener("doc-files-written", (event) => heard.push(event.detail.files));
    const clock = { now: Date.now() };
    const following = followPictures({ slug: "demo", win, wait: 5, gap, now: () => clock.now, ask: async (body) => {
      asked.push([...body.pictures, ...body.files]);
      if (typeof answers.all === "function") return answers.all(body);
      return { ok: true, pictures: body.pictures.map((each) => answers[each] ?? null), files: body.files.map((each) => answers[each] ?? null) };
    } });
    const look = () => win.document.dispatchEvent(new win.Event("visibilitychange"));
    const front = async () => {
      focused = false;
      win.dispatchEvent(new win.Event("blur"));
      await pause(5);
      focused = true;
      win.dispatchEvent(new win.Event("focus"));
    };
    return { dom, win, doc: win.document, asked, heard, clock, following, answers, look, front, tell: (names) => win.dispatchEvent(new win.CustomEvent("doc-pictures-written", { detail: { names } })), end: () => { following?.stop(); win.close(); } };
  };
  const standIn = (src) => `<img src="data:image/svg+xml,x" data-ge-broken="missing" data-ge-stands-for="${at(src)}">`;

  const one = page(`${standIn("late.png")}<img src="${at("figs/b.png")}"><img src="assets/x.png"><img src="https://example.com/web.png"><img src="data:image/png;base64,AA">`);
  await pause(40);
  assert.deepEqual(one.asked, [[key("late.png"), key("figs/b.png")]], "as it starts, one question for its local pictures; none of the web");
  assert.deepEqual(one.heard, [], "nothing there: nothing taken");
  await pause(200);
  one.clock.now += 60_000;
  assert.equal(one.asked.length, 1, "nothing by the clock");
  // Its file is told: that one asked about, and taken.
  one.answers[key("late.png")] = ["c1c1", one.clock.now];
  one.tell(["late.png"]);
  await pause(40);
  assert.deepEqual([one.asked.at(-1), one.heard], [[key("late.png")], [{ [key("late.png")]: "c1c1" }]]);
  assert.deepEqual([one.win.__galleryAssets.stamps, one.win.__galleryAssets.moved], [{ [key("late.png")]: "c1c1" }, { [key("late.png")]: "c1c1" }], "kept for a page shown anew");
  one.tell(["nobody.png"]);
  await pause(30);
  assert.equal(one.asked.length, 2, "of a name it shows none of: no question");
  // A look: a tab shown and its window in front are one question; the next within GAP none.
  one.look();
  await one.front();
  one.look();
  await pause(40);
  assert.equal(one.asked.length, 3);
  one.look();
  await pause(40);
  assert.equal(one.asked.length, 3, "none right after the last of all");
  one.clock.now += GAP + 1;
  one.win.dispatchEvent(new one.win.Event("focus"));
  await pause(30);
  assert.equal(one.asked.length, 3, "the keys going from the workbench to its page: no look");
  await one.front();
  await pause(40);
  assert.equal(one.asked.length, 4, "back from another program");
  // The write of someone else taken in: asked, at once or once GAP is over.
  one.clock.now += GAP + 1;
  one.following.ask();
  await pause(40);
  assert.equal(one.asked.length, 5);
  // One that comes into the page: that one alone, once.
  one.doc.body.insertAdjacentHTML("beforeend", `<p><img src="${at("typed.png")}"></p>`);
  await pause(40);
  assert.deepEqual([one.asked.length, one.asked.at(-1)], [6, [key("typed.png")]]);
  // Out of sight: asks nothing, and once as it is shown again.
  one.win.dispatchEvent(new one.win.CustomEvent("doc-live-active", { detail: false }));
  one.clock.now += GAP + 1;
  one.look();
  await pause(40);
  assert.equal(one.asked.length, 6, "a page kept out of sight asks nothing");
  one.win.dispatchEvent(new one.win.CustomEvent("doc-live-active", { detail: { rest: "x" } }));
  await pause(40);
  assert.equal(one.asked.length, 7);
  one.following.stop();
  one.clock.now += GAP + 1;
  one.look();
  one.tell(null);
  await pause(40);
  assert.equal(one.asked.length, 7, "stopped");
  one.end();

  // Written again while the server was away: told by the answer against what it showed at first.
  const two = page(`<img src="${at("a.png")}"><img src="${at("b.png", "&amp;v=0000")}"><img src="/__gallery/edit/asset/demo/assets/c.png?v=1111">`, { answers: { [key("a.png")]: ["a1a1", 5000], [key("b.png")]: ["0000", 5000], "assets/c.png": ["1111", 5000] } });
  await pause(40);
  assert.deepEqual([two.asked, two.heard], [[[key("a.png"), key("b.png"), "assets/c.png"]], []], "as they are: nothing taken");
  Object.assign(two.answers, { [key("a.png")]: ["a2a2", 5000], [key("b.png")]: ["b2b2", 5000] });
  two.clock.now += GAP + 1;
  two.tell(null);
  await pause(40);
  assert.deepEqual(two.heard, [{ [key("a.png")]: "a2a2", [key("b.png")]: "b2b2" }], "whatever their times say");
  two.end();

  // The server away, then a document whose pictures nobody follows; a page of no live script; one that shows none.
  const three = page(`<img src="${at("a.png")}">`, { answers: { all: () => null } });
  await pause(40);
  three.clock.now += GAP + 1;
  three.answers.all = () => ({ ok: false, reason: "format" });
  three.look();
  await pause(40);
  three.clock.now += GAP + 1;
  three.look();
  await pause(40);
  assert.equal(three.asked.length, 2, "asked again at a look, and never once it is told no");
  three.end();
  const four = page(`<img src="${at("a.png")}">`, { live: false });
  await pause(30);
  assert.deepEqual([four.following, four.asked], [null, []]);
  four.end();
  // One taken off the page (its block deleted), drawn again meanwhile, then brought back (an undo): asked about as it comes back, once.
  const back = page(`<p><img src="${at("figs/p.png")}"></p><p><img src="${at("figs/q.png")}"></p>`, { answers: { [key("figs/p.png")]: ["p1p1", 5000], [key("figs/q.png")]: ["q1q1", 5000] } });
  await pause(40);
  const block = back.doc.querySelector("p");
  const again = async () => {
    block.remove();
    await pause(20);
    back.doc.body.prepend(block);
    await pause(40);
  };
  await again();
  assert.equal(back.asked.length, 1, "nothing told meanwhile: nothing asked");
  block.remove();
  back.answers[key("figs/p.png")] = ["p2p2", 6000];
  back.tell(["p.png"]);
  await pause(40);
  assert.deepEqual([back.asked.length, back.heard], [1, []], "told of it while it is off the page: no question");
  back.doc.body.prepend(block);
  await pause(40);
  assert.deepEqual([back.asked.slice(1), back.heard], [[[key("figs/p.png")]], [{ [key("figs/p.png")]: "p2p2" }]], "back: that one asked about, and shown as it is now");
  await again();
  assert.equal(back.asked.length, 2, "once");
  // The same where only a look came between (a drive that tells no news).
  block.remove();
  back.clock.now += GAP + 1;
  back.look();
  await pause(40);
  assert.deepEqual(back.asked.at(-1), [key("figs/q.png")]);
  back.doc.body.prepend(block);
  await pause(40);
  assert.deepEqual([back.asked.length, back.asked.at(-1)], [4, [key("figs/p.png")]]);
  back.end();

  // Out of sight and back within GAP of the last question of all: put off, not dropped; what waited as it went out of sight is not asked there.
  const near = page(`<img src="${at("a.png")}">`, { gap: 60 });
  await pause(30);
  const active = (detail) => near.win.dispatchEvent(new near.win.CustomEvent("doc-live-active", { detail }));
  active(false);
  active({ rest: "x" });
  await pause(20);
  assert.equal(near.asked.length, 1, "not yet");
  near.clock.now += 61;
  await pause(100);
  assert.equal(near.asked.length, 2, "once it is over");
  near.clock.now += 61;
  near.look();
  active(false);
  await pause(100);
  assert.equal(near.asked.length, 2, "gone out of sight first: nothing");
  near.end();

  // A file there that the browser shows no picture of: loaded a few times, not at every look; again once it is written again, and mended.
  const bad = page(standIn("bad.png"), { answers: { [key("bad.png")]: ["b1b1", 5000] } });
  await pause(40);
  const looks = async (times) => {
    for (let index = 0; index < times; index++) {
      bad.clock.now += GAP + 1;
      bad.look();
      await pause(25);
    }
  };
  await looks(MOST_TRIES + 3);
  assert.deepEqual([bad.asked.length, bad.heard.length], [MOST_TRIES + 4, MOST_TRIES]);
  bad.answers[key("bad.png")] = ["b2b2", 6000];
  bad.tell(["bad.png"]);
  await pause(40);
  assert.deepEqual(bad.heard.at(-1), { [key("bad.png")]: "b2b2" });
  bad.end();
  const five = page(`<p>字</p>`);
  five.look();
  await pause(40);
  assert.deepEqual(five.asked, []);
  five.end();
}

// ---------- 3. ----------
{
  const sent = [];
  const say = gathered((docId, said) => sent.push([docId, [...said.keys()].join()]), { every: 80, soon: 5 });
  for (const name of ["a", "b", "a"]) say("d1", name);
  await pause(30);
  assert.deepEqual(sent, [["d1", "a,b"]], "the first of a while soon, what came with it in one");
  for (let index = 0; index < 200; index++) say("d1", `n${index % 3}`);
  say("d2", "x");
  await pause(30);
  assert.deepEqual(sent.slice(1), [["d2", "x"]], "another document's of its own; this one's waits its turn");
  await pause(90);
  assert.deepEqual(sent.slice(2), [["d1", "n0,n1,n2"]], "all of it in one line");
  say("d2", "y");
  say.forget("d2");
  await pause(100);
  assert.equal(sent.length, 3, "forgotten: not said");
  say.close();

  const root = path.join(temporary, "pictures");
  await write(path.join(root, "a.svg"));
  const told = [];
  const fileNews = [];
  const old = new Date(Date.now() - 600_000);
  const at = (relative) => path.join(root, ...relative.split("/"));
  const inRoot = (relative) => (relative.startsWith("..") ? null : at(relative));
  const pictures = createPagePictures({
    pictureOf: async (doc, src) => { const file = inRoot(src); return file && (await fs.stat(file).catch(() => null)) ? { path: file } : null; },
    placeOf: (doc, src) => inRoot(src), fileOf: (docId, ref) => inRoot(ref), wayTo: (docId, ref) => inRoot(ref),
    tell: (docId, line) => told.push([docId, line]), fileNews: (docId, file, ref) => fileNews.push([docId, ref]), quiet: 30, lostAfter: 40,
  });
  await pictures.ask("m1", { pictures: ["m1?src=a.svg", "m1?src=figs%2Flate.svg", "m1?src=..%2Fout.svg", "x"] });
  await pictures.ask("g1", { files: ["assets/late.svg"] });
  assert.deepEqual([pictures.names("/any/LATE.svg"), pictures.names("/any/other.svg")], [true, false]);
  assert.deepEqual(new Set(pictures.folders(new Set(["m1", "g1"]))), new Set([root, at("figs"), at("assets")]), "where they lie, or would; none out of the folder");
  assert.deepEqual(pictures.folders(new Set(["g1"])), [at("assets")]);
  assert.equal(pictures.folders(new Set(["m1", "g1"]))[0], at("assets"), "the one that asked last first");
  // A thousand files of other names: nothing. One of a name asked about, once; the Gallery document's by its reference.
  for (let index = 0; index < 1000; index++) pictures.written(at(`many/${index}.svg`), { files: true });
  await write(at("figs/late.svg"));
  await write(at("assets/late.svg"));
  for (let index = 0; index < 5; index++) pictures.written(at("figs/late.svg"), { files: true });
  await until(() => told.length > 0, "told");
  await pause(150);
  assert.deepEqual([told, fileNews.length > 0 && fileNews.every(([docId, ref]) => docId === "g1" && ref === "assets/late.svg")], [[["m1", "pictures late.svg"]], true]);
  // Half written as it is asked about: 0, and told once whole.
  told.length = 0;
  const whole = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  await fs.writeFile(at("half.png"), whole);
  assert.deepEqual((await pictures.ask("m1", { pictures: ["m1?src=half.png"] })).pictures, [0]);
  // News with no name: what was asked about looked at once, however often it comes, what changed told.
  await pictures.ask("m1", { pictures: ["m1?src=a.svg", "m1?src=figs%2Flate.svg"] });
  await write(at("a.svg"), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"></svg>'));
  for (let index = 0; index < 50; index++) pictures.lost();
  await until(() => told.some(([, line]) => line.includes("a.svg")), "looked at again");
  await pause(150);
  assert.deepEqual(told.filter(([, line]) => /a\.svg|late/.test(line)), [["m1", "pictures a.svg"]], "the one that changed, once");
  // A folder renamed into place, of which only its own name is news: looked at again, what is another file now told; one whose files alone
  // change is the same folder, told of a thousand times: nothing.
  told.length = 0;
  await fs.rename(at("figs"), at("figs.old"));
  await write(at("figs.new/late.svg"), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="7" height="7"></svg>'));
  await fs.rename(at("figs.new"), at("figs"));
  pictures.moved(at("figs"));
  await until(() => told.length > 0, "the folder put in the other's place");
  assert.deepEqual(told, [["m1", "pictures late.svg"]]);
  const statting = pictures.files(new Set(["m1"]));
  assert.deepEqual([...statting.keys()], [at("figs/late.svg"), at("a.svg")], "those there, by their paths");
  told.length = 0;
  await fs.writeFile(at("figs/late.svg"), PICTURE); // (its own news is not given here: only the folder's is)
  for (let index = 0; index < 1000; index++) pictures.moved(at("figs"));
  pictures.moved(at("many"));
  await pause(200);
  assert.deepEqual(told, [], "the same folder, and one no picture lies in");
  // A folder come where one is missing (an embed of a vault may be in any): what is missing looked for.
  await pictures.ask("m1", { pictures: ["m1?src=a.svg", "m1?src=come%2Fnew.svg"] });
  await write(at("come/new.svg"));
  pictures.came();
  await until(() => told.some(([, line]) => line.includes("new.svg")), "the one that was missing");
  // A page that went: nothing of it kept.
  pictures.left("m1");
  told.length = 0;
  pictures.written(at("a.svg"));
  await pause(120);
  assert.deepEqual([told, pictures.documents], [[], ["g1"]]);
  const many = await pictures.ask("m2", { pictures: Array.from({ length: MOST_ASKED + 10 }, () => "m2?src=none.svg") });
  assert.equal(many.pictures.length, MOST_ASKED, "one question's most");
  await fs.utimes(at("a.svg"), old, old);
  pictures.close();
}

// ---------- 4. ----------
{
  const root = path.join(temporary, "watched");
  const outside = path.join(temporary, "outside");
  await fs.mkdir(path.join(outside, "in"), { recursive: true });
  for (const folder of ["build", "out", "node_modules/x", ".git/y", ".fig"]) await fs.mkdir(path.join(root, folder), { recursive: true });
  const at = (relative) => path.join(root, ...relative.split("/"));
  const names = (watch) => watch.watched.map((folder) => path.relative(root, folder).split(path.sep).join("/")).sort();
  const open = new Map();
  const fake = (folder, options, hear) => {
    assert.ok(!options.recursive, "never what is below it");
    const watcher = Object.assign(new EventEmitter(), { hear, close: () => { if (open.get(folder) === watcher) open.delete(folder); } });
    open.set(folder, watcher);
    return watcher;
  };
  const changed = [];
  const came = [];
  const made = (more = {}) => watchPictureFolders({ root, changed: (file) => changed.push(path.relative(root, file).split(path.sep).join("/")), came: (folder) => came.push(path.relative(root, folder).split(path.sep).join("/")), watch: fake, again: 15, ...more });

  const watch = made();
  watch.set([at("build"), at("node_modules/x"), at(".git/y"), path.join(outside, "in"), at("figs/2026")]);
  assert.deepEqual(names(watch), ["", "build"], "the folder, and for one not there yet the nearest above it; none of node_modules, .git, out of the folder");
  open.get(at("build")).hear("change", "a.png");
  open.get(root).hear("change", "other.txt");
  assert.deepEqual(changed, ["build/a.png"], "the folder above says nothing of its own files");
  await fs.mkdir(at("figs"));
  open.get(root).hear("rename", "figs");
  await until(() => names(watch).includes("figs"), "made a level at a time");
  assert.deepEqual([names(watch), came], [["build", "figs"], []]);
  await fs.mkdir(at("figs/2026"));
  open.get(at("figs")).hear("rename", "2026");
  await until(() => names(watch).includes("figs/2026"), "the folder itself");
  assert.deepEqual([names(watch), came], [["build", "figs/2026"], ["figs/2026"]], "told: what is in it may have come before its watch");
  // Deleted: let go at once (Windows says its whole path without end), watched again from above.
  await fs.rm(at("figs"), { recursive: true });
  const gone = open.get(at("figs/2026"));
  for (let index = 0; index < 50; index++) gone.hear("rename", at("figs/2026"));
  assert.ok(!open.has(at("figs/2026")));
  await until(() => names(watch).includes(""), "from above again");
  // Another folder put in its place: the watch went with the one that went (Linux names it by its own name), a new one is made, and told.
  watch.set([at("build")]);
  came.length = 0;
  const first = open.get(at("build"));
  await fs.rename(at("build"), at("build.old"));
  await fs.mkdir(at("build"));
  first.hear("change", "a.png");
  assert.equal(open.get(at("build")), first, "a file of it: nothing of the folder's");
  first.hear("rename", "build");
  assert.ok(!open.has(at("build")));
  await until(() => open.has(at("build")), "watched again");
  assert.deepEqual([open.get(at("build")) !== first, came], [true, ["build"]]);
  // (One nobody named: found as the page asks next.)
  const second = open.get(at("build"));
  await fs.rm(at("build"), { recursive: true });
  await fs.mkdir(at("other"));
  await fs.rename(at("other"), at("build"));
  watch.set([at("build")]);
  assert.ok(open.has(at("build")) && open.get(at("build")) !== second);
  // Another page's: the ones no page shows any more let go; none: every one.
  watch.set([at("out")]);
  assert.deepEqual(names(watch), ["out"]);
  watch.set([]);
  assert.deepEqual([names(watch), open.size], [[], 0]);
  // The most, those named first.
  await Promise.all(Array.from({ length: MOST_WATCHED + 5 }, (_, index) => fs.mkdir(at(`many/${index}`), { recursive: true })));
  watch.set(Array.from({ length: MOST_WATCHED + 5 }, (_, index) => at(`many/${index}`)));
  assert.equal(watch.watched.length, MOST_WATCHED);
  assert.ok(watch.watched.includes(at("many/0")) && !watch.watched.includes(at(`many/${MOST_WATCHED}`)));
  watch.close();
  assert.equal(open.size, 0, "closed");
  watch.set([at("build")]);
  assert.equal(open.size, 0);
  // A folder that is a link out of the folder: none, nor what is behind it.
  await fs.symlink(outside, at("linked"), "junction");
  const linked = made();
  linked.set([at("linked"), at("linked/in"), at("linked/none")]);
  assert.deepEqual(names(linked), []);
  linked.close();
  // A watch that cannot be had, and one that fails: not tried again and again, nothing thrown.
  let tried = 0;
  const failing = made({ watch: (folder, options, hear) => {
    tried++;
    if (folder === at("build")) throw Object.assign(new Error("no more"), { code: "ENOSPC" });
    return fake(folder, options, hear);
  } });
  failing.set([at("build"), at("out")]);
  assert.deepEqual([names(failing), tried], [["out"], 2]);
  open.get(at("out")).emit("error", new Error("over"));
  await pause(60);
  assert.deepEqual([names(failing), open.size], [[], 0]);
  const before = tried;
  await pause(80);
  assert.equal(tried, before, "left until the folders asked about are others");
  failing.close();
  // The system's own watch.
  changed.length = 0;
  const real = made({ watch: undefined });
  real.set([at("build")]);
  await pause(60);
  await write(at("build/real.svg"));
  await until(() => changed.includes("build/real.svg"), "heard for real");
  real.close();

  // Looked at with nothing held: a folder that is not there yet, one made, a file come, written again, taken away and put back.
  changed.length = came.length = 0;
  const looked = lookAtPictures({ root, every: 20, atOnce: 2, changed: (file) => changed.push(path.relative(root, file).split(path.sep).join("/")), came: (folder) => came.push(path.relative(root, folder).split(path.sep).join("/")) });
  const stamps = async (...names) => new Map(await Promise.all(names.map(async (name) => [at(name), stampOfStat(await fs.stat(at(name)))])));
  looked.set([at("looks/2026"), at("node_modules/x"), path.join(outside, "in"), at("linked")]);
  await pause(80);
  assert.deepEqual([looked.watched, looked.looked, came], [[], [at("looks/2026"), at("linked")], []], "nothing watched; none of node_modules, out of the folder; nothing told of a link out of it");
  await write(at("looks/2026/0.svg"));
  await until(() => came.length > 0, "the folder made with a file");
  for (let index = 1; index < 5; index++) await write(at(`looks/2026/${index}.svg`));
  const all = await stamps(...Array.from({ length: 5 }, (_, index) => `looks/2026/${index}.svg`));
  await write(path.join(outside, "in", "z.svg"));
  looked.set([at("looks/2026")], new Map([...all, [path.join(outside, "in", "z.svg"), "0000"]])); // (one out of the folder: never looked at)
  await pause(200);
  came.length = 0;
  await pause(100);
  assert.deepEqual([came, changed], [[], []], "nothing new: nothing told");
  await fs.writeFile(at("looks/2026/4.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"></svg>');
  await until(() => changed.length > 0, "written again in place, two of them looked at each time");
  await pause(100);
  assert.deepEqual(changed, ["looks/2026/4.svg"], "told once");
  await fs.rename(at("looks"), at("looks-away")); // (nothing holds it)
  await pause(80);
  came.length = 0;
  await fs.rename(at("looks-away"), at("looks"));
  await until(() => came.length > 0, "there again");
  looked.set([], new Map());
  await pause(60);
  came.length = 0;
  await write(at("looks/2026/9.svg"));
  await pause(100);
  assert.deepEqual([looked.looked, came], [[], []], "no page: nothing looked at");
  looked.close();
}

// ---------- 5. ----------
{
  const serving = async (id, root, more) => {
    const data = path.join(temporary, `data-${id}`);
    const runtime = createFolderRuntime({ id, root, state: path.join(data, "folders", id.slice(3)), data, token: TOKEN, logger: { warn() {}, info() {} }, ...more });
    const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
    await runtime.ready;
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const streams = [];
    return {
      runtime, origin,
      watched: () => runtime.pictureFolders.map((folder) => path.relative(root, folder).split(path.sep).join("/")).sort(),
      looked: () => runtime.pictureLooks.map((folder) => path.relative(root, folder).split(path.sep).join("/")).sort(),
      ask: (docId, refs) => fetch(`${origin}/__gallery/folder/pictures`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ slug: docId, pictures: refs.map((ref) => `${docId}?src=${encodeURIComponent(ref)}`) }) }).then((response) => response.json()),
      listen(docId) {
        const said = [];
        const controller = new AbortController();
        streams.push(controller);
        void fetch(`${origin}/__gallery/events?slug=${docId}`, { signal: controller.signal }).then(async (response) => {
          const decoder = new TextDecoder();
          for await (const chunk of response.body) said.push(...decoder.decode(chunk, { stream: true }).split("\n\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)));
        }).catch(() => {});
        return { said, pictures: () => said.filter((line) => line.startsWith("pictures ")), stop: () => controller.abort() };
      },
      async close() {
        for (const each of streams) each.abort();
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        await runtime.close();
      },
    };
  };
  const root = path.join(temporary, "dirs");
  await write(path.join(root, "一.md"), "# 一\n\n![](build/a.svg)\n\n![](figs/b.svg)\n");
  await write(path.join(root, "figs", "keep.txt"), "留着\n");
  await fs.mkdir(path.join(root, "build"), { recursive: true });
  // Where each folder has a watch of its own (Linux), the ones it has none of.
  const dirs = await serving(`fp-${"d".repeat(25)}a`, root, { watch: true, watching: { platform: "linux" } });
  try {
    const docId = dirs.runtime.store().list().find((doc) => doc.path === "一.md").id;
    await until(() => dirs.runtime.pictureFolders !== undefined, "up");
    assert.deepEqual(dirs.watched(), [], "no page: none");
    const page = dirs.listen(docId);
    await until(() => page.said.length > 0, "listening");
    await dirs.ask(docId, ["build/a.svg", "figs/b.svg", "node_modules/p/c.svg", "../d.svg"]);
    assert.deepEqual(dirs.watched(), ["build"], "the one the folder's own watches leave out");
    await write(path.join(root, "build", "a.svg"));
    await until(() => page.pictures().some((line) => line.includes("a.svg")), "told of one in build/");
    page.stop();
    await until(() => dirs.watched().length === 0, "let go as the page goes");
  } finally {
    await dirs.close();
  }
  // Pictures drawn beside and renamed into place with their folder, of which the folder's name alone is news: where they are missing (a folder the
  // scan reads, one it leaves out, one above theirs, an embed's by its name alone), then in the place of others. By the system's own way
  // of watching, and where each folder has a watch of its own.
  const drawnAs = (size) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"></svg>`);
  for (const [name, watching] of [["whole", {}], ["each", { platform: "linux" }]]) {
    const placed = path.join(temporary, `placed-${name}`);
    await write(path.join(placed, ".obsidian", "app.json"), "{}");
    await write(path.join(placed, "图.md"), "# 图\n\n![](figs/a.svg)\n\n![](out/b.svg)\n\n![](deep/er/c.svg)\n\n![[名字.svg]]\n");
    // (A watch of deep/er would hold deep/ on Windows, where only the tests have one.)
    const PLACES = [["figs", "a.svg"], ["out", "b.svg"], ["deep", "er/c.svg"], ["别处", "名字.svg"]].filter(([folder]) => folder !== "deep" || name === "whole" || process.platform !== "win32");
    const side = await serving(`fp-${(name === "whole" ? "e" : "f").repeat(25)}a`, placed, { watch: true, watching });
    try {
      const docId = side.runtime.store().list().find((doc) => doc.path === "图.md").id;
      const page = side.listen(docId);
      await until(() => page.said.length > 0, "listening");
      const keys = PLACES.map(([folder, file]) => (folder === "别处" ? file : `${folder}/${file}`));
      const ask = async () => (await fetch(`${side.origin}/__gallery/folder/pictures`, { method: "POST", headers: { Origin: side.origin, "Content-Type": "application/json" }, body: JSON.stringify({ slug: docId, pictures: keys.map((ref) => `${docId}?src=${encodeURIComponent(ref)}${ref === "名字.svg" ? "&wiki=1" : ""}`) }) })).json();
      assert.deepEqual((await ask()).pictures, keys.map(() => null), "none there");
      for (const size of [5, 6]) {
        // (The embed's outside the folder, so that its name is no news at all.)
        const drawnIn = (folder) => path.join(folder === "别处" ? temporary : placed, `drawn-${folder}`);
        for (const [folder, file] of PLACES) await write(path.join(drawnIn(folder), ...file.split("/")), drawnAs(size));
        await pause(700); // (what is told of the folders they are drawn in is over)
        // (The embed's by itself: the others' news has all that was asked about looked at again.)
        for (const those of [PLACES.filter(([folder]) => folder !== "别处"), PLACES.filter(([folder]) => folder === "别处")]) {
          page.said.length = 0;
          for (const [folder] of those) {
            if (size === 6) await fs.rename(path.join(placed, folder), path.join(temporary, `old-${name}-${folder}`)); // (out of the folder: two of a name are none an embed finds)
            await fs.rename(drawnIn(folder), path.join(placed, folder));
          }
          const said = () => new Set(page.pictures().flatMap((line) => line.slice("pictures ".length).split(",").map(decodeURIComponent)));
          await until(() => those.every(([, file]) => said().has(path.posix.basename(file))), `${name}, ${those.map(([folder]) => folder)}: ${size === 5 ? "come with their folder" : "their folder in another's place"}`);
          await pause(600);
        }
        assert.ok((await ask()).pictures.every(Array.isArray), "there");
      }
      page.stop();
    } finally {
      await side.close();
    }
  }
  // A file opened by itself: its assets folder, made after. On Windows looked at, never held: its folder, and the one that is in, renamed
  // while the page is open; elsewhere watched. Both ways here, whatever the system.
  const quiet = { warn() {}, info() {}, error() {} };
  for (const looks of [true, false]) {
    const above = path.join(temporary, `alone-${looks}`);
    const alone = path.join(above, "in");
    await write(path.join(alone, "a.md"), "# 单独\n\n![](assets/x.svg)\n");
    const data = path.join(temporary, `data-loose-${looks}`);
    const files = createFileRegistry({ data, states: createDocumentStates({ data, logger: quiet }), logger: quiet });
    await files.load();
    const { fileId: docId } = await files.register({ folderId: null, relativePath: path.join(alone, "a.md"), format: "markdown" });
    const single = await serving(`fp-${docId}`, alone, { watch: true, data, registry: looseRegistry(files, docId), single: { fileId: docId, name: "a.md" }, watching: process.platform === "win32" && looks ? {} : { pictures: { looks } } });
    const pageOf = () => (looks ? single.looked() : single.watched());
    const renamed = async (what) => {
      for (const folder of [alone, above]) {
        await fs.rename(folder, `${folder}-2`).catch((error) => assert.fail(`${what}: ${path.basename(folder)} is held (${error.code})`));
        await fs.rename(`${folder}-2`, folder);
      }
    };
    try {
      const page = single.listen(docId);
      await until(() => page.said.length > 0, "listening");
      await single.ask(docId, ["assets/x.svg", "figs/y.svg"]);
      if (looks) await renamed("no assets/ yet");
      assert.deepEqual(pageOf(), [looks ? "assets" : ""], looks ? "assets/ alone looked at, not there yet" : "the folder above, for assets/ to be made");
      await write(path.join(alone, "assets", "x.svg"));
      await until(() => page.pictures().some((line) => line.includes("x.svg")), "told of one in assets/, made with it");
      assert.ok(!page.pictures().some((line) => line.includes("a.md")));
      const [answer] = (await single.ask(docId, ["assets/x.svg"])).pictures;
      assert.ok(Array.isArray(answer));
      if (looks) {
        assert.deepEqual(single.watched(), []);
        await renamed("its picture shown");
      }
      page.said.length = 0;
      await fs.writeFile(path.join(alone, "assets", "x.svg"), drawnAs(9));
      await until(() => page.pictures().some((line) => line.includes("x.svg")), "told of it written again in place");
      page.stop();
      await until(() => pageOf().length === 0, "let go as the page goes");
    } finally {
      await single.close();
    }
  }
}
console.log("page pictures: what is asked again and when, what is told, which folders are watched and let go");
