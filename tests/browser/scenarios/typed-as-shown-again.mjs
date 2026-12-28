import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { shownFrame } from "./source-view.mjs";

// What a reader types as a page is shown again is kept (docs/editor.md "Typed as the page is shown again"; 2026-12-28: a reader
// pauses, the page asks to be shown again, and they type on at that very moment; the words went to a page about to go, or to one
// whose blocks could not be edited yet, and were gone with nothing said). The document's answer and the editor's module are held on
// their way (Fetch), so that each stretch is typed in the page meant: the old one, the new one before its editor, the new one after.
// - typedAsShownAgain: a page alone in its tab, a Gallery document and a Markdown one: typed in all three, in the file and on the page
//   in the order typed; Backspace and Enter in the new page before its editor; a press in another paragraph in the old page and in the
//   new one, what follows it going there; nothing left listed or carried. The tab gone elsewhere at that very moment: what was typed
//   is listed as the document is next opened. A document nobody has edited yet (no block of it has an id), a table put in before the
//   paragraph the reader pressed in: the same; and the new page loaded once more just as it starts to edit.
// - typedAsShownAgainBench: the same in the workbench: the old page takes the keys (never inert) till the new one stands in its place,
//   what is typed on as it is swapped in after them; a press in another paragraph meanwhile; the reader gone on to the search
//   meanwhile: the keyboard stays there. A document nobody has edited yet: typed on after the new page stands there.
// - typedAsLinkMoved: typed with saving held back while the file a link leads to is renamed (gallery move; the sidebar's rename), saved,
//   typed again while the document itself is moved into a new folder: every word in the file, in order (the link stands in the
//   paragraph typed in, so the page is shown again at the reader's pause, just as they type on). Typed in another paragraph: the link
//   taken in where it stands, the page never loaded again (the Native ID its first save wrote into the head had it do so).

const say = (value) => JSON.stringify(value);
const HTML = (link, id = null) => `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">${id ? `\n<meta name="gallery:id" content="${id}">` : ""}
<title>页</title>
</head>
<body>
<main class="doc-page"${id ? ` data-doc-id="${id}"` : ""}>
<header><h1 class="doc-title">页</h1></header>
<p>头一段，原来的字，见 <a href="${link}">另一篇</a>。</p>
<p>末一段。</p>
</main>
</body>
</html>
`;
const MD = (link) => `# 页\n\n头一段，原来的字，见 [另一篇](${link})。\n\n末一段。\n`;
const ID = "7d3f7f0e-6f0f-4b7e-9d3a-3c1f7a5b9e20";

// A folder of `files` ({ relative: text }) in the sidebar: its documents' ids by path, its files read.
async function made(t, { openHome, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  for (const [relative, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await fs.writeFile(path.join(root, relative), text);
  }
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `${name}: the folder added`);
  const dirs = new Set(Object.keys(files).map((relative) => path.posix.dirname(relative)).map((dir) => (dir === "." ? "" : dir)));
  const ids = {};
  for (const dir of dirs) {
    const documents = await t.page.evaluate(async (id, dir) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json()).documents, folder.id, dir);
    for (const each of documents) ids[each.path] = each.id;
  }
  const at = (relative) => path.join(root, ...relative.split("/"));
  return { folder, ids, at, read: (relative) => fs.readFile(at(relative), "utf8").catch((error) => `<${error.code}>`), url: (id) => `${new URL(t.home()).origin}/~${folder.id}/generated/${id}.html` };
}

// A document's words, as lines without markup and without spaces (the page puts its own between Chinese and Latin letters).
const bare = (line) => line.replace(/\s+/g, "");
const wordsOf = (text) => text.replace(/^[^]*<main[^>]*>/, "").replace(/<[^>]*>/g, "").replace(/\]\([^)]*\)/g, "").replaceAll("[", "").split("\n").map(bare).filter(Boolean);
// What someone else writes that the page can only show by loading again: a style in the head; of a Markdown file, with the pull off
// (t.pullOff), a paragraph at its end.
let writes = 0;
// (`tabled`: a table before the paragraph the caret is in, as an Agent adds one.)
const tabled = (text) => text.replace("<p>头一段", "<table><tbody><tr><td>新表</td></tr></tbody></table>\n<p>头一段");
const elsewhere = (text) => (text.includes("</head>") ? text.replace("</head>", `<style>.x${++writes} { color: red; }</style>\n</head>`) : `${text}\n外面写的第 ${++writes} 段。\n`);

// Requests of the page held on their way: "document" (a document's page) and "editor" (its editor's module).
async function gates(t) {
  const client = await t.page.createCDPSession();
  await t.page.setCacheEnabled(false); // the editor's module asked for each time, not taken from the browser's memory, which nothing holds
  const held = { document: null, editor: null };
  client.on("Fetch.requestPaused", ({ requestId, request }) => {
    const kind = request.url.includes("/generated/") ? "document" : "editor";
    const go = () => client.send("Fetch.continueRequest", { requestId }).catch(() => {});
    if (held[kind]) held[kind].push(go);
    else void go();
  });
  await client.send("Fetch.enable", { patterns: [{ urlPattern: "*/generated/*", resourceType: "Document" }, { urlPattern: "*/editor/page/editor.mjs*" }] });
  return {
    hold: (...kinds) => { for (const kind of kinds) held[kind] = []; },
    held: (kind) => (held[kind]?.length ?? 0) > 0,
    async release(kind) {
      const waiting = held[kind] ?? [];
      held[kind] = null;
      for (const go of waiting) await go();
    },
    async end() {
      await t.page.setCacheEnabled(true);
      await client.detach().catch(() => {});
    },
  };
}

// The caret in `frame` after `after`, in the paragraph with it.
const caretAfter = (frame, after) => frame.evaluate((after) => {
  const host = [...document.querySelectorAll("main [contenteditable='true']")].find((node) => node.textContent.includes(after));
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    const at = node.data.indexOf(after);
    if (at < 0) continue;
    host.focus();
    getSelection().collapse(node, at + after.length);
    return;
  }
}, after);
// Where a press right after `words` lands in `frame` (a page's own frame, or the workbench's of a document), and that press.
async function pressAfter(t, frame, words) {
  const at = await placeAfter(frame, words);
  if (at) await t.page.mouse.click(at.x, at.y);
  return Boolean(at);
}
const placeAfter = (frame, words) => frame.evaluate((words) => {
    const node = [...document.querySelectorAll("main p")].find((each) => each.textContent.includes(words));
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text; (text = walker.nextNode());) {
      const at = text.data.indexOf(words);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(text, at + words.length - 1);
      range.setEnd(text, at + words.length);
      const box = range.getBoundingClientRect(), outer = window.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 };
      return { x: outer.left + box.right - 1, y: outer.top + box.top + box.height / 2 };
    }
    return null;
  }, words);
// What this browser still keeps of words typed as a page was shown again: the list of what could not be put back, what goes to the next page.
const leftOver = (frame, id) => frame.evaluate((id) => {
  const of = (store, test) => Object.keys(store).filter((key) => key.includes(id) && test.test(key)).map((key) => `${key} ${store.getItem(key)}`);
  return [...of(localStorage, /:lost$/), ...of(sessionStorage, /gallery-split-typed:/)];
}, id);
const saveOf = async (frame) => {
  try {
    return await frame.evaluate(() => document.documentElement.getAttribute("data-ge-save"));
  } catch {
    return null;
  }
};

export async function typedAsShownAgain(t, helpers) {
  const { waitFor } = helpers;
  const files = { "a.html": HTML("sub/o.md", ID), "b.html": HTML("sub/o.md", `${ID.slice(0, -1)}1`), "c.html": HTML("sub/o.md", `${ID.slice(0, -1)}2`), "d.html": HTML("sub/o.md", `${ID.slice(0, -1)}3`), "e.html": HTML("sub/o.md", `${ID.slice(0, -1)}4`), "f.html": HTML("sub/o.md", `${ID.slice(0, -1)}5`), "m.md": MD("sub/o.md"), "sub/o.md": "Another note.\n" };
  const { ids, at, read, url } = await made(t, helpers, "typed-alone", files);
  const main = () => t.page.mainFrame();
  const gate = await gates(t);
  // `name` open alone in the tab, 甲 typed and saved, then written by someone else: the page asks to be shown again, its answer held
  // (nothing is asked of the page from then until the answer goes on: Chrome keeps what a debugger asks of a page about to go). Where
  // the end of its last paragraph is, or null. `fresh`: nothing typed in it first, so that none of its blocks has an id.
  const asked = async (name, { fresh = false } = {}) => {
    await t.page.goto(url(ids[name]), { waitUntil: "load" });
    await t.ready();
    await caretAfter(main(), "原来的字");
    if (!fresh) {
      await t.type("甲");
      t.check(await waitFor(t, async () => (await read(name)).includes("原来的字甲"), 15000), `${name}: saved`);
    }
    const last = await placeAfter(main(), "末一段");
    gate.hold("document", "editor");
    await fs.writeFile(at(name), (fresh ? tabled : elsewhere)(await read(name)));
    const going = await waitFor(t, () => gate.held("document"), 20000);
    t.check(going, `${name}: the page asks to be shown again`);
    return going && last;
  };
  // The new page there, drawn, its editor's module held.
  const drawn = async (name) => {
    await gate.release("document");
    const there = await waitFor(t, async () => gate.held("editor") && await main().evaluate(() => document.readyState !== "loading" && !document.documentElement.hasAttribute("data-ge-editing")), 15000);
    t.check(there, `${name}: the new page drawn, not editable yet`);
  };
  const kept = async (name, wanted, what, before = 0) => {
    const fine = await waitFor(t, async () => say(wordsOf(await read(name)).slice(1 + before, 1 + before + wanted.length)) === say(wanted.map(bare)), 15000);
    t.check(fine, `${name}: ${what}, in the file as typed`, say(wordsOf(await read(name))));
    const shown = await main().evaluate(() => [...document.querySelectorAll("main p")].map((node) => node.textContent));
    t.check(say(shown.slice(0, wanted.length).map(bare)) === say(wanted.map(bare)), `${name}: ${what}, on the page as typed`, say(shown));
    const left = await leftOver(main(), ids[name]);
    t.check(left.length === 0, `${name}: ${what}, nothing left over`, say(left));
  };

  // Typed in the page that goes, in the new one before its editor, and on as it starts.
  const three = async (name) => {
    if (!await asked(name)) return;
    await t.page.keyboard.type("子a丑b", { delay: 30 });
    await drawn(name);
    await t.page.keyboard.type("寅c卯d", { delay: 30 });
    await gate.release("editor");
    await t.page.keyboard.type("0123456789", { delay: 60 });
    await kept(name, ["头一段，原来的字甲子a丑b寅c卯d0123456789，见 另一篇。", "末一段。"], "typed as it is shown again");
  };
  await three("a.html");

  // Nobody has edited it yet, and someone else puts a table in before the paragraph pressed in: the caret is known by its words alone.
  if (await asked("e.html", { fresh: true })) {
    await t.page.keyboard.type("子a", { delay: 30 });
    await drawn("e.html");
    await t.page.keyboard.type("寅c", { delay: 30 });
    await gate.release("editor");
    await t.page.keyboard.type("0123456789", { delay: 60 });
    await kept("e.html", ["头一段，原来的字子a寅c0123456789，见 另一篇。", "末一段。"], "typed as it is shown again, never edited before", 1);
  }

  // Another write heard just as the new page starts to edit, before it stands where it was put back: what the live script does then
  // (src/server/folder-runtime.mjs), done here at that moment. The page after it has the words and the caret.
  const { identifier } = await t.page.evaluateOnNewDocument(() => {
    if (window.top !== window || !location.pathname.includes("/generated/")) return;
    const loads = Number(sessionStorage.getItem("test-loads") ?? 0) + 1;
    sessionStorage.setItem("test-loads", String(loads));
    if (loads !== 2) return;
    new MutationObserver((_, watch) => {
      if (!document.documentElement?.hasAttribute("data-ge-editing")) return;
      watch.disconnect();
      if (window.__galleryEditReload) window.__galleryEditReload();
      else location.reload();
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ["data-ge-editing"] });
  });
  if (await asked("f.html", { fresh: true })) {
    await t.page.keyboard.type("子a", { delay: 30 });
    await drawn("f.html");
    await t.page.keyboard.type("寅c", { delay: 30 });
    await gate.release("editor");
    const there = await waitFor(t, () => main().evaluate(() => Number(sessionStorage.getItem("test-loads")) > 2 && Boolean(window.__galleryComposing) && document.documentElement.getAttribute("data-ge-save") === "saved").catch(() => false), 30000);
    t.check(there, "f.html: loaded once more as it starts, and saved");
    await t.page.keyboard.type("0123456789", { delay: 60 });
    await kept("f.html", ["头一段，原来的字子a寅c0123456789，见 另一篇。", "末一段。"], "loaded once more as it starts", 1);
  }
  await t.page.removeScriptToEvaluateOnNewDocument(identifier);

  // Backspace (one of what was typed there, one of what stood before the caret) and Enter, before the editor.
  if (await asked("b.html")) {
    await drawn("b.html");
    await t.page.keyboard.type("x");
    await t.page.keyboard.press("Backspace");
    await t.page.keyboard.press("Backspace");
    await t.page.keyboard.type("乙");
    await t.page.keyboard.press("Enter");
    await t.page.keyboard.type("new ");
    await gate.release("editor");
    await kept("b.html", ["头一段，原来的字乙", "new ，见 另一篇。", "末一段。"], "Backspace and Enter");
  }

  // A press in another paragraph: in the page that goes, then in the new one.
  const last = await asked("c.html");
  if (last) {
    await t.page.keyboard.type("one");
    await t.page.mouse.click(last.x, last.y);
    await t.page.keyboard.type("two");
    await drawn("c.html");
    await t.page.keyboard.type("three");
    t.check(await pressAfter(t, main(), "头一段"), "pressed in the new page");
    await t.page.keyboard.type("four");
    await gate.release("editor");
    await kept("c.html", ["头一段four，原来的字甲one，见 另一篇。", "末一段twothree。"], "each where it was pressed");
  }

  // The tab gone elsewhere at that moment: said as the document is next opened (another tab: nothing carried there).
  if (await asked("d.html")) {
    await t.page.keyboard.type("gone子");
    await t.page.goto("about:blank");
    await gate.release("document");
    await gate.release("editor");
    const other = await t.page.browserContext().newPage();
    try {
      await other.goto(url(ids["d.html"]), { waitUntil: "load" });
      const said = await other.waitForFunction(() => [...document.querySelectorAll(".ge-version")].find((node) => node.textContent.includes("gone子"))?.parentElement?.textContent ?? null, { timeout: 15000 }).then((handle) => handle.jsonValue(), () => null);
      t.check(said?.includes("页面重新显示时打的") === true, "the tab gone: what was typed is listed as the document is next opened", said ?? await other.evaluate(() => document.body.innerText.slice(-600)));
    } finally {
      await other.close();
    }
  }

  await t.pullOff();
  await three("m.md");
  await gate.end();
}

export async function typedAsShownAgainBench(t, helpers) {
  const { waitFor } = helpers;
  const files = { "a.html": HTML("sub/o.md", ID), "e.html": HTML("sub/o.md", `${ID.slice(0, -1)}4`), "m.md": MD("sub/o.md"), "sub/o.md": "Another note.\n" };
  const { folder, ids, at, read } = await made(t, helpers, "typed-bench", files);
  const gate = await gates(t);
  const frames = () => t.page.evaluate(() => [...document.querySelectorAll("iframe.report-frame")].map((frame) => ({ pending: frame.hasAttribute("data-pending"), inert: frame.inert })));
  const shown = (name) => shownFrame(t, waitFor, ids[name]);
  // The document shown asked to be shown again by someone else's write, the next page's answer held: the page shown, going.
  const going = async (name, frame, write = elsewhere) => {
    gate.hold("document");
    await fs.writeFile(at(name), write(await read(name)));
    const asked = await waitFor(t, async () => await saveOf(frame) === "reloading" && gate.held("document"), 20000);
    const now = await frames();
    t.check(asked && now.length === 2 && now.every((one) => one.pending || !one.inert), `${name}: asks to be shown again, usable meanwhile`, say([await saveOf(frame), now]));
    return asked;
  };
  const swapped = (name) => waitFor(t, async () => (await frames()).length === 1 && await saveOf(await shown(name)) === "saved", 20000);
  const lines = async (name, wanted, what, before = 0) => {
    const fine = await waitFor(t, async () => say(wordsOf(await read(name)).slice(1 + before, 1 + before + wanted.length)) === say(wanted.map(bare)), 15000);
    t.check(fine, `${name}: ${what}, in the file as typed`, say(wordsOf(await read(name))));
    await waitFor(t, async () => await saveOf(await shown(name)) === "saved", 10000); // at rest: gone on from while it saves, the page would ask first
    const left = await leftOver(await shown(name), ids[name]);
    t.check(left.length === 0, `${name}: ${what}, nothing left over`, say(left));
  };
  const opened = async (name) => {
    await t.blank();
    await t.page.goto(`${t.home()}#~${folder.id}/${ids[name]}`, { waitUntil: "load" });
    const frame = await shown(name);
    await waitFor(t, async () => await saveOf(frame) === "saved", 15000);
    return frame;
  };

  // nobody has edited it yet: pressed in, then a table put in before that paragraph; typed on only once the new page stands there
  const fresh = await opened("e.html");
  await caretAfter(fresh, "原来的字");
  if (await going("e.html", fresh, tabled)) {
    await gate.release("document");
    t.check(await waitFor(t, async () => (await frames()).length === 1, 20000), "e.html: the new page in its place");
    await t.page.keyboard.type("子a丑b", { delay: 30 });
    await lines("e.html", ["头一段，原来的字子a丑b，见 另一篇。", "末一段。"], "typed on after it was shown again, never edited before", 1);
  }

  for (const name of ["a.html", "m.md"]) {
    if (name === "m.md") await t.pullOff();
    // typed in the old page, on and on as the new one takes its place
    let frame = await opened(name);
    await caretAfter(frame, "原来的字");
    if (await going(name, frame)) {
      await t.page.keyboard.type("子a丑b", { delay: 30 });
      await gate.release("document");
      await t.page.keyboard.type("0123456789abcdefghijklmnopqrstuvwxyz", { delay: 60 });
      t.check(await swapped(name), `${name}: the new page in its place`);
      await lines(name, ["头一段，原来的字子a丑b0123456789abcdefghijklmnopqrstuvwxyz，见 另一篇。", "末一段。"], "typed as it is shown again");
    }
    if (name === "m.md") break;

    // a press in another paragraph meanwhile
    frame = await shown(name);
    await caretAfter(frame, "头一段");
    if (await going(name, frame)) {
      await t.page.keyboard.type("one");
      t.check(await pressAfter(t, frame, "末一段"), "pressed in the page that goes");
      await t.page.keyboard.type("two");
      await gate.release("document");
      t.check(await swapped(name), `${name}: the new page in its place, pressed elsewhere`);
      await t.page.keyboard.type("three");
      await lines(name, ["头一段one，原来的字子a丑b0123456789abcdefghijklmnopqrstuvwxyz，见 另一篇。", "末一段twothree。"], "each where it was pressed");
    }

    // the reader in the search meanwhile: the keyboard left there
    frame = await shown(name);
    await caretAfter(frame, "one");
    if (await going(name, frame)) {
      await t.page.keyboard.type("Z");
      await t.page.evaluate(() => window.focus());
      await t.page.keyboard.down("Control");
      await t.page.keyboard.press("k");
      await t.page.keyboard.up("Control");
      const field = await waitFor(t, () => t.page.evaluate(() => document.activeElement?.matches?.("input, textarea") === true), 5000);
      t.check(field, "the search open, the keyboard in it");
      await t.page.keyboard.type("find");
      await gate.release("document");
      t.check(await swapped(name), `${name}: the new page in its place, the search open`);
      await t.sleep(600);
      const inField = await t.page.evaluate(() => ({ field: document.activeElement?.matches?.("input, textarea") === true, value: document.activeElement?.value ?? null }));
      t.check(inField.field && inField.value === "find", "the keyboard stays in the search", say(inField));
      await t.page.keyboard.press("Escape");
      await lines(name, ["头一段oneZ，原来的字子a丑b0123456789abcdefghijklmnopqrstuvwxyz，见 另一篇。"], "typed before the search");
    }
  }
  await gate.end();
}

export async function typedAsLinkMoved(t, helpers) {
  const { waitFor } = helpers;
  const cases = [["p0.html", "move"], ["p1.html", "rename"], ["p2.md", "move"], ["p3.md", "rename"], ["p4.html", "move"]];
  const files = Object.fromEntries(cases.flatMap(([name], i) => [[name, name.endsWith(".md") ? MD(`sub/o${i}.md`) : HTML(`sub/o${i}.md`)], [`sub/o${i}.md`, "Another note.\n"]]));
  const { folder, ids, at, read, url } = await made(t, helpers, "typed-moved", files);
  // (A page that loads itself again at that very moment breaks off what is asked of it.)
  const again = async (act) => {
    for (let left = 8; ; left--) {
      try {
        return await act();
      } catch (error) {
        if (!left || !/context|navigat|detached|ERR_ABORTED/i.test(error.message)) throw error;
        await t.sleep(400);
      }
    }
  };
  for (const [i, [name, how]] of cases.entries()) {
    await again(() => t.page.goto(url(ids[name]), { waitUntil: "load" }));
    await t.ready();
    const apart = name === "p4.html";
    let loads = 0;
    const seen = (frame) => { if (frame === t.page.mainFrame()) loads++; };
    t.page.on("framenavigated", seen);
    await t.offline(true);
    await caretAfter(t.page.mainFrame(), apart ? "末一段" : "原来的字");
    await t.type("没存的甲");
    await t.sleep(600);
    if (how === "move") t.gallery("move", at(`sub/o${i}.md`), at(`sub/新 ${i}.md`));
    else {
      const status = await t.page.evaluate(async (id, slug, name) => {
        const { token } = await (await fetch("/__gallery/workspace/info")).json();
        return (await fetch(`/~${id}/__gallery/folder/rename`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug, name, links: "update" }) })).status;
      }, folder.id, ids[`sub/o${i}.md`], `新 ${i}.md`);
      t.check(status === 200, `${name}: the note its link leads to renamed`, String(status));
    }
    await t.offline(false);
    await t.type("乙");
    const saved = await waitFor(t, async () => (await read(name)).includes("没存的甲乙") && !(await read(name)).includes(`sub/o${i}.md`), 20000);
    t.check(saved, `${name}, ${how}: saved, its link rewritten`, await read(name));
    if (apart) {
      await t.sleep(4000);
      t.check(loads === 0, "typed in another paragraph: the page never loaded again", String(loads));
      const link = await t.page.evaluate(() => {
        const a = document.querySelector("main p a");
        return decodeURIComponent(a?.getAttribute("data-ge-href") ?? a?.getAttribute("href") ?? "");
      });
      t.check(link.endsWith(`新 ${i}.md`), "its link taken in where it stands", link);
      t.page.off("framenavigated", seen);
      continue;
    }
    // Typed again right after that save, as the document itself is moved.
    await again(() => t.offline(true));
    await t.type("改名前");
    await t.sleep(600);
    const next = `归档${i}/换名${i}${path.extname(name)}`;
    t.gallery("move", at(name), at(next));
    await again(() => t.offline(false));
    await t.type("改名后");
    const line = "头一段，原来的字没存的甲乙改名前改名后，见 另一篇。";
    const kept = await waitFor(t, async () => wordsOf(await read(next)).includes(bare(line)), 15000);
    t.check(kept, `${name}, ${how}: every word typed is in the file, in order`, say([loads, wordsOf(await read(next))]));
    t.page.off("framenavigated", seen);
  }
}
