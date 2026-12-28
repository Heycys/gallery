import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transform } from "esbuild";
import { newsName } from "../../src/server/asset-news.mjs";
import { saysName } from "../../src/server/folder-relink.mjs";
import { changesPage, createRestingPages } from "../../src/server/page-rest.mjs";

// The pages a workbench keeps out of sight (docs/workbench.md "Kept pages"): what the server does in a page's place while it rests
// (src/server/page-rest.mjs), and how many the workbench keeps (src/workbench/app/features/report/keep.ts). The routes over a folder's
// runtime: tests/unit/kept-pages-routes.mjs; the whole of it in a browser: the scenarios keptPages and openedAhead.

// ---------- which news changes what a page kept shows ----------
{
  const page = { version: "v1", reads: ["documents"], notes: "n1" };
  assert.equal(changesPage("report v1", page), false, "its own version said again");
  assert.equal(changesPage("report v2", page), true);
  assert.equal(changesPage("notes n1", page), false);
  assert.equal(changesPage("notes n2", page), true);
  assert.equal(changesPage("data documents", page), true, "a kind its blocks read");
  assert.equal(changesPage("data files", page), false, "one none of them read");
  for (const line of ["components s1 a,b", "assets", "asset x=1", "look {}", "settings", "something-new"]) assert.equal(changesPage(line, page), true, `${line}: whatever it does not know changes it`);
  assert.equal(changesPage("pictures a.png,b.png", page), false, "its pictures drawn again: the page itself asks as it is shown again");
  // Files written beside the document, said as the news says them (asset-news.mjs newsName of the document's reference).
  const names = saysName('<img src="图/我的%20图.png"> <img src="a%2Cb.png">', { html: true });
  for (const [files, moved] of [["图/我的%20图.png", true], ["别的.png", false], ["a,b.png", true]]) {
    assert.equal(changesPage(`asset new ${newsName(files)}=12ab`, { ...page, names }), moved, files);
  }
  assert.equal(changesPage(`asset now ${newsName("别的.png")}=1,${newsName("我的%20图.png")}=2`, { ...page, names }), true, "one of several");
}

// ---------- a listener in the page's place, for as long as nothing changed ----------
{
  const listeners = new Set();
  const told = [];
  const resting = createRestingPages({ listeners, changed: (slug) => told.push(slug) });
  const page = resting.rest("a", { version: "v1", reads: [], notes: null });
  assert.equal(listeners.size, 1, "the runtime sees a listener of the document, as for a page that is open");
  assert.equal([...listeners][0].slug, "a");
  assert.deepEqual(told, ["a"], "…and is told to look at what it watches");
  [...listeners][0].response.write("data: report v1\n\n");
  assert.equal(page.moved, null, "its own version: nothing changed");
  assert.equal(resting.look(page.key, "b"), null, "a key counts for its own document alone");
  assert.equal(resting.look("nothing", "a"), null);
  [...listeners][0].response.write("data: report v2\n\n");
  assert.equal(page.moved, "report");
  assert.equal(listeners.size, 0, "moved: nothing more to hear for it");
  assert.equal(resting.take(page.key, "a"), false, "a page that moved cannot go on as it stands");
  assert.equal(resting.size, 0);
  assert.equal(resting.take(page.key, "a"), false, "…nor a rest that is not known (the server started again)");
}

// ---------- shown again: once, its listener gone ----------
{
  const listeners = new Set();
  const resting = createRestingPages({ listeners });
  const page = resting.rest("a", { version: "v1" });
  assert.equal(resting.take(page.key, "b"), false, "another document's");
  assert.equal(resting.size, 1);
  assert.equal(resting.take(page.key, "a"), true);
  assert.equal(listeners.size, 0);
  assert.equal(resting.take(page.key, "a"), false, "taken once");
}

// ---------- a file its text names, written ----------
{
  const resting = createRestingPages({ listeners: new Set() });
  const rest = (text) => resting.rest("a", { version: "v1", names: saysName(text, { html: true }) });
  const plain = rest("没有图");
  // However the text spells it: as Gallery and Typora write a name (the space alone escaped), whole, not at all, brackets, another
  // case, a character reference, a letter and its accent apart, a "%" of the name's own, one escape that reads as nothing beside it.
  for (const [src, name] of [
    ["图/照片%201.png", "照片 1.png"], [encodeURI("照片 1.png"), "照片 1.png"], ["照片 1.png", "照片 1.png"], ["图%281%29.png", "图(1).png"], ["shot.png", "Shot.PNG"],
    ["a&amp;b.png", "a&b.png"], ["caf\u00e9.png", "cafe\u0301.png"], ["满100%25.png", "满100%.png"], ["满100%.png", "满100%.png"], ["%ff/照片%201.png", "照片 1.png"],
  ]) {
    const page = rest(`<p>一段</p><img src="${src}">`);
    resting.wrote("别的.png");
    assert.equal(page.moved, null, `${src}: another file`);
    resting.wrote(name);
    assert.equal(page.moved, "file", `${src} is ${name}`);
  }
  assert.equal(plain.moved, null);
  resting.wrote("");
  assert.equal(plain.moved, null, "no name: no page");
}

// ---------- the time, the number, the runtime's end ----------
{
  const listeners = new Set();
  const resting = createRestingPages({ listeners, restFor: 20, most: 2 });
  const [first, second, third] = ["a", "b", "c"].map((slug) => resting.rest(slug, { version: "v1" }));
  assert.equal(resting.size, 2, "the oldest let go past the most");
  assert.equal(resting.look(first.key, "a"), null);
  assert.ok(resting.look(second.key, "b") && resting.look(third.key, "c"));
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(resting.size, 0, "let go after its time");
  assert.equal(listeners.size, 0);
  resting.rest("d", { version: "v1" });
  resting.close();
  assert.equal(resting.size + listeners.size, 0, "the runtime closed: none");
}

// ---------- how many the workbench keeps ----------
const { HEAVY, HEAVY_FOR, KEEP_FOR, KEEP_ELEMENTS, KEEP_MOST, keepFor, overRoom, roomFor } = await import(
  `data:text/javascript;base64,${Buffer.from((await transform(readFileSync(new URL("../../src/workbench/app/features/report/keep.ts", import.meta.url), "utf8"), { loader: "ts", format: "esm" })).code).toString("base64")}`);
{
  const kept = (...counts) => counts.map((count, at) => ({ name: at, count }));
  const over = (counts, room = roomFor()) => overRoom(kept(...counts), room).map((page) => page.name);
  assert.deepEqual(over([900, 900, 900, 900, 900]), [], "five light ones stay");
  assert.deepEqual(over([900, 900, 900, 900, 900, 900]), [0], "a sixth: the one left first goes");
  assert.deepEqual(over([15_000, 15_000, 15_000]), [0], "together past the elements: the one left first");
  assert.deepEqual(over([HEAVY, HEAVY]), [0], "one heavy page at most");
  assert.deepEqual(over([900, HEAVY + 30_000, 900]), [], "a heavy one beside light ones: it takes none of their room");
  assert.deepEqual(over([HEAVY * 6]), [], "the page left last always stays");
  assert.deepEqual(over([900, 900], { most: 0, elements: KEEP_ELEMENTS }), [1, 0], "none in a split window");
  assert.deepEqual(roomFor(), { most: KEEP_MOST, elements: KEEP_ELEMENTS }, "a browser that says nothing: as a machine with room");
  assert.deepEqual(roomFor({ memory: 8 }), { most: KEEP_MOST, elements: KEEP_ELEMENTS });
  assert.deepEqual(roomFor({ memory: 4 }), { most: 2, elements: KEEP_ELEMENTS / 2 });
  assert.equal(roomFor({ memory: 8, used: 3, limit: 4 }).most, 1, "its heap more than half full: one");
  assert.equal(keepFor(900, true, 1000), KEEP_FOR);
  assert.equal(keepFor(900, false, 1000), 1000, "in no tab: for as long as coming back goes back to its place");
  assert.equal(keepFor(HEAVY, true, 1000), HEAVY_FOR);
}

console.log("kept pages: what changes one, the server's listener in its place, how many are kept");
