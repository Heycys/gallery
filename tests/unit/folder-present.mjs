import { TOKEN, galleryText, openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";
import { pageId, projectLink, shortFolderLink } from "../../src/shared/page-links.mjs";
import { JSDOM, VirtualConsole } from "jsdom";

// 演示视图 of a registered folder's Gallery document (5a-D; docs/workbench.md "演示视图", docs/folders.md "Links"): the folder's
// runtime's ?present page (5a-B) carries the presentation's links (src/editor/page/present-links.mjs) and no editor; its links
// followed by the folder's addresses (folderPresentation: the folder's resolve, the editing page's), never by slugs:
//   a relative link to another Gallery document of the folder: that document presented in the frame (its page ?present), at its
//   block where the link names one; a Markdown document presented too (a file link the page serves as a file, data-ge-href);
//   a table (CSV) in a tab of its own; a block of this page gone to by the kit's jump; a link to a document not there said by
//   the presentation's notice; a web address in a tab of its own, a same-origin address of a folder's document presented;
//   mailto: left to the browser; a click on a link taken (the event's default prevented) by the module's own listener, one to
//   another document of the folder by the folder's resolve (5a-I).
// The resolve of a link to another Gallery document's block (#<block id>) answers that block (it threw: 500, before 5a-D).
// And a folder's Gallery document's 批注 as gallery notes lists them (as=notes): its engine keeps no title beside it, a promise of
// null that annotations.mjs describe awaits (a plain null it called .catch on: 500, 5a-D's first leg).

const NOTE = "这一段放在第二节里。";
const at = await openFolder({
  files: {
    "甲.html": await galleryText("甲", {
      body: [
        '<p data-block-id="a1">看 <a href="乙.html">乙</a>，<a href="乙.html#b1">乙的第二节</a>，<a href="乙.html#没有">乙里没有的</a>，<a href="没有.html">没有的</a>。</p>',
        '<p data-block-id="a2"><a href="https://example.com/">网页</a>，<a href="mailto:a@example.com">信</a>，<a href="sub/丙.md">丙</a>，<a href="表.csv">表</a>，<a href="甲.html#a2">本页的第二段</a>。</p>',
      ].join("\n"),
    }),
    "乙.html": await galleryText("乙", { body: `<h2 data-block-id="b1">第二节</h2>\n<p data-block-id="b2">${NOTE}</p>\n<p data-block-id="recblock">一个块 id 像多维表格的段落。</p>` }),
    "sub/丙.md": "# 丙\n\n一段。\n",
    "表.csv": "名字,数\n甲,1\n",
  },
});
const saved = new Map();
const setGlobal = (name, value) => {
  if (!saved.has(name)) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
};
try {
  const [A, B, C, T] = ["甲.html", "乙.html", "sub/丙.md", "表.csv"].map((relative) => at.idOf(relative));
  assert.ok(A && B && C && T, "the four documents listed");
  // The runtime's ?present answer reads the file as it is: a Gallery document found as one first (its page served once).
  await at.page(A);
  await at.page(B);

  // The resolve answers a link to a block of another Gallery document with that block.
  const block = await at.get(`/__gallery/folder/resolve?from=${A}&href=${encodeURIComponent("乙.html#b1")}`);
  assert.equal(block.status, 200, JSON.stringify(block.body));
  assert.deepEqual([block.body.kind, block.body.doc?.id, block.body.block], ["doc", B, "b1"], JSON.stringify(block.body));
  const none = await at.get(`/__gallery/folder/resolve?from=${A}&href=${encodeURIComponent("乙.html#没有")}`);
  assert.deepEqual([none.status, none.body.block, none.body.anchor], [200, null, "missing"], JSON.stringify(none.body));
  // A link to a record of a database there (<block id>/<record id>: shared/record-place.mjs): the place whole where that
  // block is (whether the record is, the page that opens it says); none where the block is not.
  const record = await at.get(`/__gallery/folder/resolve?from=${A}&href=${encodeURIComponent("乙.html#recblock/r1")}`);
  assert.deepEqual([record.status, record.body.doc?.id, record.body.block, record.body.anchor], [200, B, "recblock/r1", undefined], JSON.stringify(record.body));
  const noBase = await at.get(`/__gallery/folder/resolve?from=${A}&href=${encodeURIComponent("乙.html#nothere1/r1")}`);
  assert.deepEqual([noBase.body.block, noBase.body.anchor], [null, "missing"], JSON.stringify(noBase.body));

  // Its 批注 listed as gallery notes asks them: none yet, its title its h1.
  const notesListed = await fetch(`${at.origin}/__gallery/edit/annotations?slug=${A}&as=notes`, { headers: { "X-Gallery-Token": TOKEN } });
  const notesAnswer = await notesListed.json();
  assert.equal(notesListed.status, 200, JSON.stringify(notesAnswer));
  assert.deepEqual([notesAnswer.ok, notesAnswer.title, notesAnswer.items?.length], [true, "甲", 0], JSON.stringify(notesAnswer));

  // The page presented: the presentation's links module, no editor.
  const response = await fetch(`${at.origin}/generated/${A}.html?present`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<script type="module" src="\/__gallery\/edit\/v\/[0-9a-f]+\/src\/editor\/page\/present-links\.mjs"/, "the presentation's links");
  assert.ok(!/src\/editor\/page\/editor\.mjs/.test(html) && !/doc-edit-map/.test(html), "no editor");

  // The page in JSDOM at its address under the folder's base, the module's globals its window's.
  const base = `/~${at.id}`;
  const address = `http://127.0.0.1:${new URL(at.origin).port}${base}/generated/${A}.html?present`;
  const virtualConsole = new VirtualConsole(); // JSDOM's "not implemented" (navigation, window.open) said nowhere
  let navigations = 0; // the frame sent elsewhere (location.assign: JSDOM's "not implemented" of a navigation)
  virtualConsole.on("jsdomError", (error) => { if (/navigation/i.test(error.message)) navigations += 1; });
  const { window } = new JSDOM(html, { url: address, virtualConsole });
  for (const name of ["window", "document", "location", "navigator", "CustomEvent", "Element", "HTMLElement", "Node", "MutationObserver", "getSelection"]) setGlobal(name, name === "window" ? window : typeof window[name] === "function" && !/^[A-Z]/.test(name) ? window[name].bind(window) : window[name]);
  const jumps = [];
  setGlobal("addEventListener", window.addEventListener.bind(window));
  setGlobal("dispatchEvent", (event) => {
    if (event.type === "doc-jump-request") jumps.push(event.detail.hash);
    return window.dispatchEvent(event);
  });
  setGlobal("scrollTo", () => {});
  // Its requests as the folder's server takes them (the app's projects.mjs takes the folder's base off: /~fp-…/x is the runtime's /x).
  const nodeFetch = globalThis.fetch;
  const registered = { [at.id]: {} };
  const pages = new Map([A, B, C, T].map((id) => [pageId(id), `~${at.id}/${id}`]));
  const asked = []; // what the page asked of the folder, its path under the folder's base and its query
  setGlobal("fetch", (resource) => {
    const url = new URL(String(resource), address);
    if (url.pathname === "/__gallery/workspace/outline") return Promise.resolve(Response.json({ folders: { list: registered } }));
    if (url.pathname === "/__gallery/workspace/resolve") return Promise.resolve(Response.json({ ok: true, entry: pages.get(url.searchParams.get("page")) ?? null }));
    asked.push(`${url.pathname.slice(base.length)}${url.search}`);
    return nodeFetch(`${at.origin}${url.pathname.slice(base.length)}${url.search}`);
  });
  const { folderPresentation } = await import("../../src/editor/page/present-links.mjs");
  const went = [];
  const opened = [];
  const said = [];
  const follow = folderPresentation({ slug: A, folder: at.id, go: (to) => went.push(to), open: (to) => opened.push(to), say: (text) => said.push(text) });
  const link = (words) => [...window.document.querySelectorAll("a")].find((each) => each.textContent === words);
  const last = (list) => list.at(-1) ?? null;

  await follow(link("乙"));
  assert.equal(last(went), `${base}/generated/${B}.html?present`, "another Gallery document of the folder presented in the frame");
  await follow(link("乙的第二节"));
  assert.equal(last(went), `${base}/generated/${B}.html?present#b1`, "at its block");
  await follow(link("乙里没有的"));
  assert.equal(last(went), `${base}/generated/${B}.html?present`, "a block it does not have: the document, at its top");
  assert.deepEqual(said, ["这个块已经不在了。"], "and said, as the editing page says it (5a-L)");
  await follow(link("丙"));
  assert.equal(last(went), `${base}/generated/${C}.html?present`, "a Markdown document presented too (the page's file link: data-ge-href)");
  assert.equal(went.length, 4);
  await follow(link("表"));
  assert.deepEqual(opened, [`${base}/generated/${T}.html`], "a table in a tab of its own");
  await follow(link("没有的"));
  assert.deepEqual(said.slice(1), ["没有找到这个链接指向的文档。"], "a document not there: said, nothing opened");
  await follow(link("本页的第二段"));
  assert.deepEqual(jumps, ["#a2"], "a block of this page: the kit's jump");
  await follow(link("网页"));
  assert.equal(last(opened), "https://example.com/", "a web address in a tab of its own");
  assert.equal(follow(link("信")), false, "mailto: the browser's");
  const own = window.document.createElement("a");
  own.setAttribute("href", `${address.replace(/\?present$/, "").replace(A, B)}#b2`);
  await follow(own);
  assert.equal(last(went), `${base}/generated/${B}.html?present#b2`, "a same-origin address of a folder's document presented");
  assert.equal(went.length, 5, "nothing else went anywhere");

  // Long addresses still open. Short addresses keep their block and only consult the selected folder's index.
  const long = projectLink(at.id, { slug: B, name: "乙.html" });
  const short = shortFolderLink(long, [at.id]);
  const previous = "乙-" + at.id.slice(3, 11) + pageId(B);
  assert.notEqual(long, short);
  const openedBeforeView = opened.length;
  for (const hash of [long, previous, short]) {
    own.setAttribute("href", `/#${hash}?view=source&line=2`);
    await follow(own);
    assert.equal(last(went), `${base}/generated/${B}.html?present`, "a source link presents the document, never its editor");
  }
  const beforeTable = went.length;
  own.setAttribute("href", `/#${shortFolderLink(projectLink(at.id, { slug: T }), [at.id])}?view=raw&line=2`);
  await follow(own);
  assert.equal(last(said), "这个文件没有演示视图。");
  assert.equal(went.length, beforeTable, "a raw view stays out of the presentation");
  assert.equal(opened.length, openedBeforeView, "no editor opened in a separate tab");
  own.setAttribute("href", `${location.origin}/#${long}/b1`);
  await follow(own);
  assert.equal(last(went), `${base}/generated/${B}.html?present#b1`);
  own.setAttribute("href", `${location.origin}/#${short}/b2`);
  await follow(own);
  assert.equal(last(went), `${base}/generated/${B}.html?present#b2`, "copied short block link stays in the presentation");
  own.setAttribute("href", `/#${short}/recblock/r1`);
  await follow(own);
  assert.equal(last(went), `${base}/generated/${B}.html?present#recblock%2Fr1`, "record place preserved");
  const beforeCollision = went.length;
  pages.delete(pageId(B));
  await follow(own);
  assert.equal(went.length, beforeCollision, "an unknown or ambiguous page id cannot select a file");
  assert.equal(last(said), "没有找到这个页面。");
  registered[at.id.slice(0, -1) + (at.id.endsWith("a") ? "b" : "a")] = {};
  own.setAttribute("href", `/#${previous}`);
  await follow(own);
  assert.equal(went.length, beforeCollision, "an ambiguous prefix cannot select a folder");
  assert.equal(last(said), "没有找到这个页面。");

  // The module's own listener takes a click on a link (its default prevented; a web address's, whose tab opens at once: a document's
  // waits on the folder's answer), leaves mailto: and an anchor alone.
  const click = (element) => {
    const event = new window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(click(link("网页")), true, "a web address taken (its tab opened by the module: window.open)");
  assert.equal(click(link("信")), false, "mailto: left");
  const anchor = window.document.createElement("a");
  anchor.setAttribute("href", "#a1");
  window.document.querySelector("main").append(anchor);
  assert.equal(click(anchor), false, "an anchor left to the kit");
  // A link's own target (5a-Q): the browser's where it opens a tab of its own holding nothing of the page (_blank); any other read
  // as none, the click the presentation's (_top, _parent would take the workbench away, _self or a name the frame).
  const tabs = [];
  const windowOpen = window.open;
  window.open = (...asked) => void tabs.push(asked);
  const targeted = (href, target, rel = null) => {
    const each = window.document.createElement("a");
    each.setAttribute("href", href);
    each.setAttribute("target", target);
    if (rel !== null) each.setAttribute("rel", rel);
    each.textContent = `${target} ${href}`;
    window.document.querySelector("main").append(each);
    return each;
  };
  // A blank around _blank makes it a window's name to the browser (the tab it opens keeps window.opener): read as none too.
  for (const target of ["_top", "_parent", "_self", "  _TOP ", "a-frame", "", " _blank", "_blank ", "\t_blank"]) {
    tabs.length = 0;
    assert.equal(click(targeted("https://example.com/away", target)), true, `target "${target}": taken`);
    assert.deepEqual(tabs, [["https://example.com/away", "_blank", "noopener"]], `target "${target}": a tab of its own, no opener`);
  }
  tabs.length = 0;
  assert.equal(click(targeted("https://example.com/away", "_blank")), false, "_blank: the browser's (no opener)");
  assert.equal(click(targeted("https://example.com/away", "_blank", "noreferrer")), false, "_blank, noreferrer: the browser's");
  assert.equal(click(targeted("https://example.com/away", "_BLANK")), false, "_BLANK (the keyword in any case): the browser's");
  assert.deepEqual(tabs, [], "nothing opened by the module");
  assert.equal(click(targeted("https://example.com/away", "_blank", "opener")), true, "_blank with rel=opener: taken");
  assert.deepEqual(tabs, [["https://example.com/away", "_blank", "noopener"]], "a tab with no opener");
  const jumped = jumps.length;
  assert.equal(click(targeted("#a2", "_top")), true, "a block of this page with a target of the workbench's: taken");
  assert.deepEqual(jumps.slice(jumped), ["#a2"], "the kit's jump");
  assert.equal(click(targeted("mailto:a@example.com", "_top")), false, "mailto: the browser's, as on the editing page");
  // An image map's area is such a link too: _top read as none, _blank the browser's (a real click: pageLinkPresentList).
  const areaOf = (target) => {
    const map = window.document.createElement("map");
    map.setAttribute("name", `m-${target}`);
    const area = window.document.createElement("area");
    area.setAttribute("shape", "rect");
    area.setAttribute("coords", "0,0,40,40");
    area.setAttribute("href", "https://example.com/area");
    area.setAttribute("target", target);
    map.append(area);
    window.document.querySelector("main").append(map);
    return area;
  };
  tabs.length = 0;
  assert.equal(click(areaOf("_top")), true, "an area with target _top: taken");
  assert.deepEqual(tabs, [["https://example.com/area", "_blank", "noopener"]], "a tab of its own, no opener");
  tabs.length = 0;
  assert.equal(click(areaOf("_blank")), false, "an area with target _blank: the browser's");
  assert.deepEqual(tabs, []);
  window.open = windowOpen;
  // A click on a relative link to another document of the folder goes by the folder's resolve, as the page's own follower does
  // (5a-I: the listener's wiring to folderPresentation turned off, the clicks above went as before, by the old addresses).
  const resolving = asked.length;
  const navigated = navigations;
  assert.equal(click(link("乙")), true, "a link to another document of the folder taken");
  const end = Date.now() + 5000;
  while (navigations === navigated) { // the frame sent to it, once the folder answered
    if (Date.now() > end) assert.fail(`the click went nowhere: ${JSON.stringify(asked.slice(resolving))}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(asked.slice(resolving).some((each) => each.startsWith("/__gallery/folder/resolve?") && new URLSearchParams(each.split("?")[1]).get("href") === "乙.html"), `by the folder's resolve: ${JSON.stringify(asked.slice(resolving))}`);
  window.close();
} finally {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
  await at.close();
}

console.log("Checked 演示视图 of a folder's Gallery document: the ?present page with the presentation's links and no editor; another Gallery document presented (at its block, at its top for a block it lacks), a Markdown one presented, a table in a tab, a missing one said, a block of its own by the kit's jump, a web address in a tab, mailto: left, a same-origin folder address presented; the listener taking a link's click; the resolve of another Gallery document's block.");
