import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// The size tiers of 2026-12-12 in a page (docs/folders.md "The tiers"; src/shared/text-tiers.mjs textAbilities):
//   folderTextFetched      a 3 MB .txt (past 1 MB: its text not in the page's markup, fetched by one read that gives its text,
//                          version, hash and whether it edits): another program writing it while that read is held, the page
//                          shows theirs and edits it (typed and written on top of theirs, every other byte as it was); Ctrl+Z
//                          putting theirs back; the page made again (refresh) showing the file; another program making it past
//                          20 MB: the page made again as the stream's
//   folderTextReadFailed   the read failing (the server away three times): a page that says so with 再读一次 and no editor,
//                          typing writing nothing; 再读一次 once the server answers: the text, editable; a read whose text is
//                          not its hash's: said ("读到的内容和文件对不上"), nothing edits
//   folderTextSimplified   a YAML with a line past 100 KB: edited, shown simplified (the line over the text, no wrapping, no
//                          colors), a word typed and written; another program taking the long line away: shown as ever (colors,
//                          wrapping, no line over the text)
// GALLERY_TIERS_SHOTS=<folder> takes the pictures, light and dark.

const SHOTS = process.env.GALLERY_TIERS_SHOTS ?? "";
async function shot(t, name, frame = null) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(500);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
  void frame;
}
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
const hashOf = async (file) => createHash("sha256").update(await fs.readFile(file)).digest("hex");
const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;

async function tiersFolder(t, { openHome, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  for (const [relative, data] of Object.entries(files)) await write(path.join(root, relative), data);
  const folder = { root, id: null, state: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, Object.keys(files)[0]), { timeout: 10000 });
  return { folder, root };
}
// The frame of `name`'s page once selector `ready` finds something in it; null when none comes in `timeout`.
async function pageFrame(t, waitFor, folder, name, ready, timeout = 30000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const each of t.page.frames()) {
      if (!each.url().includes(`/~${folder.id}/generated/`) || each.isDetached()) continue;
      try {
        if (await each.evaluate((name, ready) => document.title === name && document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(ready)), name, ready)) found = each;
      } catch {} // a frame taken away meanwhile (a page made again)
    }
    return Boolean(found);
  }, timeout);
  return found;
}
const openPage = async (t, waitFor, folder, name, ready = "[data-tv-editor] .cm-content", timeout) => {
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));
  return pageFrame(t, waitFor, folder, name, ready, timeout);
};
const framesSaid = async (t) => JSON.stringify(await Promise.all(t.page.frames().map(async (each) => ({ url: each.url(), body: await each.evaluate(() => document.body?.innerHTML.slice(0, 200) ?? "").catch((error) => String(error)) }))));
const firstLine = (frame) => frame.evaluate(() => document.querySelector(".cm-content .cm-line")?.textContent ?? null).catch(() => null);
const markup = (frame) => frame.evaluate(() => { const config = JSON.parse(document.getElementById("gallery-data").textContent); return { fetch: config.fetch, text: config.text.length, version: config.version, sse: config.sse, editable: config.editable }; });
const caretHome = async (t, frame) => {
  await frame.focus(".cm-content");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("Home");
  await t.page.keyboard.up("Control");
  await t.sleep(60);
};
const undo = async (t) => {
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("z");
  await t.page.keyboard.up("Control");
};
// Requests to the text's read held or answered here (`handle(request)` true: taken), every other let through.
async function intercept(t, handle) {
  const listener = (request) => {
    if (request.isInterceptResolutionHandled?.()) return;
    if (request.url().includes("/__gallery/folder/text-read") && request.method() === "POST" && handle(request)) return;
    request.continue();
  };
  await t.page.setRequestInterception(true);
  t.page.on("request", listener);
  return async () => {
    t.page.off("request", listener);
    await t.page.setRequestInterception(false);
  };
}
const ROW = "这是一行普通的文字，用来把文件撑到 1 MB 以上 abcdefghij。\n";
const bigText = (bytes) => ROW.repeat(Math.ceil(bytes / Buffer.byteLength(ROW)));

export async function folderTextFetched(t, { openHome, waitFor, workbenchPost }) {
  const text = bigText(3_000_000);
  const { folder, root } = await tiersFolder(t, { openHome, workbenchPost }, "fetched", { "大.txt": text, "小.txt": "x\n" });
  const file = path.join(root, "大.txt");
  const theirs = `别的程序写的一行\n${text}`;
  // The page's read held while another program writes the file: its read then the file's after that write.
  let held = 0;
  const release = await intercept(t, (request) => {
    if (held++) return false;
    void (async () => {
      await t.sleep(300);
      await fs.writeFile(file, theirs);
      await t.sleep(300);
      request.continue();
    })();
    return true;
  });
  let frame;
  try {
    frame = await openPage(t, waitFor, folder, "大.txt");
  } finally {
    await release();
  }
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  const served = await markup(frame);
  t.check(served.fetch === true && served.text === 0 && served.version === null && served.sse === null && served.editable === false, "its markup holds no text, no version, no hash: nothing edits before its read", JSON.stringify(served));
  t.check(await waitFor(t, async () => (await firstLine(frame)) === "别的程序写的一行", 8000), "the page shows the other program's text (its read after their write)", await firstLine(frame));
  t.check(await frame.evaluate(() => document.querySelector(".cm-content").getAttribute("aria-readonly") !== "true"), "it edits");
  // Typed at its start: written on top of theirs.
  await caretHome(t, frame);
  await t.page.keyboard.type("读者");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8").catch(() => "")) === `读者${theirs}`, 10000), "typed and written on top of theirs, every other byte as it was");
  await t.sleep(600);
  await undo(t);
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8").catch(() => "")) === theirs, 10000), "Ctrl+Z: theirs again");
  // Made again (refresh): the file as it is.
  await frame.evaluate(() => window.__galleryEditReload());
  const again = await pageFrame(t, waitFor, folder, "大.txt", "[data-tv-editor] .cm-content");
  t.check(Boolean(again) && (await firstLine(again)) === "别的程序写的一行", "made again: the file as it is", again ? await firstLine(again) : "");
  // Another program makes it past 20 MB: the page made again as the stream's (no editor, its lines a window at a time).
  await fs.writeFile(file, bigText(21_000_000));
  const streamed = await pageFrame(t, waitFor, folder, "大.txt", ".tvs-row", 30000);
  t.check(Boolean(streamed), "past 20 MB: the stream's page", streamed ? "" : await framesSaid(t));
  if (streamed) t.check(!(await streamed.evaluate(() => Boolean(document.querySelector(".cm-content")))), "no editor");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}

export async function folderTextReadFailed(t, { openHome, waitFor, workbenchPost }) {
  const text = bigText(1_500_000);
  const { folder, root } = await tiersFolder(t, { openHome, workbenchPost }, "read-failed", { "大.txt": text, "错.txt": text });
  const file = path.join(root, "大.txt");
  const before = await hashOf(file);
  // The server away for the read (three tries).
  let aborted = 0;
  let release = await intercept(t, (request) => {
    aborted++;
    request.abort("failed");
    return true;
  });
  let frame;
  try {
    frame = await openPage(t, waitFor, folder, "大.txt", "[data-tv-read-again]");
  } finally {
    await release();
  }
  t.check(Boolean(frame), "its page says the read failed", frame ? "" : await framesSaid(t));
  if (!frame) return;
  const page = await frame.evaluate(() => ({ said: document.querySelector(".tv-problem")?.textContent ?? "", editor: Boolean(document.querySelector(".cm-content")) }));
  t.check(page.said.includes("没能完整读出这个文件（连不上 Gallery）") && page.said.includes("再读一次") && !page.editor, "said, 再读一次, no editor", JSON.stringify(page));
  t.check(aborted === 3, "asked three times", String(aborted));
  await shot(t, "read-failed");
  await t.page.keyboard.type("不该写进去");
  await t.sleep(1500);
  t.check((await hashOf(file)) === before, "typing writes nothing");
  // 再读一次, the server back: the text, editable.
  await frame.click("[data-tv-read-again]");
  const again = await pageFrame(t, waitFor, folder, "大.txt", "[data-tv-editor] .cm-content");
  t.check(Boolean(again) && (await again.evaluate(() => document.querySelector(".cm-content").getAttribute("aria-readonly") !== "true")), "再读一次: its text, editable", again ? "" : await framesSaid(t));
  // A read whose text is not its hash's (cut on the way): said, nothing edits.
  release = await intercept(t, (request) => {
    request.respond({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, text: "半截", version: { source: "h:0000000000000000", interpretation: "i", location: "l", grant: "g" }, sse: "0000000000000000", editable: true, why: null, size: 1_500_000, problem: null, tier: "edit", view: false, tree: false, treeEdit: false, simple: false, opens: "text", encoding: null, cuts: [], cut: 0 }) });
    return true;
  });
  let wrong;
  try {
    wrong = await openPage(t, waitFor, folder, "错.txt", "[data-tv-read-again]");
  } finally {
    await release();
  }
  t.check(Boolean(wrong), "a text not whole: its page says so", wrong ? "" : await framesSaid(t));
  if (wrong) {
    const said = await wrong.evaluate(() => document.querySelector(".tv-problem")?.textContent ?? "");
    t.check(said.includes("读到的内容和文件对不上") && !(await wrong.evaluate(() => Boolean(document.querySelector(".cm-content")))), "said, no editor", said);
  }
  const errors = t.takeErrors().filter((line) => !/ERR_FAILED|Failed to fetch|net::/.test(line));
  t.check(errors.length === 0, "no page error but the reads kept away", errors.join(" | "));
}

export async function folderTextSimplified(t, { openHome, waitFor, workbenchPost }) {
  const long = `notes: ${"x".repeat(120_000)}\n`;
  const text = `name: gallery\nport: 8080\n${long}tags:\n  - a\n  - b\n`;
  const { folder, root } = await tiersFolder(t, { openHome, workbenchPost }, "simplified", { "conf.yaml": text });
  const file = path.join(root, "conf.yaml");
  const frame = await openPage(t, waitFor, folder, "conf.yaml");
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  const look = () => frame.evaluate(() => ({
    note: document.querySelector("[data-tv-note] .tv-note-words")?.textContent ?? "",
    wrapping: document.querySelector(".cm-content").classList.contains("cm-lineWrapping"),
    colored: document.querySelectorAll(".cm-content .cm-line span[class]").length,
    readonly: document.querySelector(".cm-content").getAttribute("aria-readonly"),
  }));
  let now = await look();
  t.check(now.note.includes("长行用了简化显示") && !now.wrapping && now.colored === 0 && now.readonly !== "true", "simplified: the line over the text, no wrapping, no colors, editable", JSON.stringify(now));
  await shot(t, "simplified");
  // Typed at its start: written.
  await caretHome(t, frame);
  await t.page.keyboard.type("# 注释\n");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8").catch(() => "")) === `# 注释\n${text}`, 10000), "typed and written");
  // Another program takes the long line away: shown as ever.
  await t.sleep(600);
  await fs.writeFile(file, `# 注释\nname: gallery\nport: 8080\ntags:\n  - a\n  - b\n`);
  t.check(await waitFor(t, async () => { now = await look(); return !now.note.includes("长行用了简化显示") && now.wrapping && now.colored > 0; }, 10000), "the long line gone: colors, wrapping, no line over the text", JSON.stringify(now));
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}

// GPT's cross-check S4-9a (2026-12-13): a batch written whose text no longer edits here (a line made past 1 MB: the limited tier, a
// page of its own) while the reader typed on after it, the browser's storage full of what may not go. Main made the page again at
// once: the words typed after the batch went with it (in neither the file nor the browser). Now the page is not made again while
// they are on it alone: it stays, read only, its words on it, the card saying it waits to be made again (复制全文, 下载成文件,
// 重新载入); 下载成文件 gives them whole; 重新载入 makes it the limited tier's page.
export async function folderTextTierUnkept(t, { openHome, waitFor, workbenchPost }) {
  const { folder, root } = await tiersFolder(t, { openHome, workbenchPost }, "tier-unkept", { "长行.txt": "a".repeat(1_000_000) });
  const file = path.join(root, "长行.txt");
  let frame = await openPage(t, waitFor, folder, "长行.txt");
  t.check(Boolean(frame), "its page shows (a line of 1,000,000 bytes: edited)", frame ? "" : await framesSaid(t));
  if (!frame) return;
  t.check(await frame.evaluate(() => document.querySelector(".cm-content").getAttribute("aria-readonly") !== "true"), "it edits");
  // The browser's storage full of what may not go (keys of the editor's crash buffer), in chunks halved down to one character.
  await frame.evaluate(() => {
    let made = 0;
    for (let chunk = 1_000_000; chunk >= 1; ) {
      try {
        localStorage.setItem(`gallery-edit:fill-${made}:pending:x`, "f".repeat(chunk));
        made++;
      } catch {
        chunk = Math.floor(chunk / 2);
      }
    }
  });
  // The first batch's request held until the reader typed on; every other let through.
  let held = null;
  const listener = (request) => {
    if (request.isInterceptResolutionHandled?.()) return;
    if (!held && request.method() === "POST" && request.url().includes("/__gallery/folder/text-edit")) {
      held = request;
      return;
    }
    request.continue();
  };
  await t.page.setRequestInterception(true);
  t.page.on("request", listener);
  const editorEnd = (each) => each.evaluate(() => {
    const lines = [...document.querySelectorAll(".cm-content .cm-line")];
    return lines.length ? lines.at(-1).textContent.slice(-8) : null;
  }).catch(() => null);
  try {
    await frame.focus(".cm-content");
    await t.page.keyboard.down("Control");
    await t.page.keyboard.press("End");
    await t.page.keyboard.up("Control");
    await t.page.keyboard.type("x");
    t.check(await waitFor(t, () => Boolean(held), 8000), "the batch of x sent (held)");
    if (!held) return;
    await t.page.keyboard.type("TAIL");
    t.check(await waitFor(t, async () => (await editorEnd(frame)) === "aaaxTAIL", 4000), "TAIL typed after it", await editorEnd(frame));
    held.continue();
    t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).endsWith("ax"), 8000), "the batch written: the line past 1 MB");
    // The answer taken (read only now, the limited tier), the words typed after it on this page alone.
    await t.sleep(2500);
  } finally {
    t.page.off("request", listener);
    await t.page.setRequestInterception(false).catch(() => {});
  }
  const kept = async (each) => each.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("gallery-text-kept:")).some((key) => (localStorage.getItem(key) ?? "").includes("TAIL"))).catch(() => false);
  const stays = !frame.isDetached() && (await editorEnd(frame)) === "aaaxTAIL";
  const inFile = (await fs.readFile(file, "utf8")).endsWith("TAIL");
  t.check(stays || inFile || (!frame.isDetached() && (await kept(frame))), "TAIL not lost: the page stays with it (the browser would not keep it)", JSON.stringify({ detached: frame.isDetached(), end: frame.isDetached() ? null : await editorEnd(frame), inFile }));
  if (!stays) return;
  const state = await frame.evaluate(() => ({
    readonly: document.querySelector(".cm-content").getAttribute("aria-readonly"),
    acts: [...document.querySelectorAll('.tv-conflicts [data-tv-card="unkept"] [data-tv-act]')].map((node) => node.dataset.tvAct).join(","),
    said: document.querySelector('.tv-conflicts [data-tv-card="unkept"]')?.textContent ?? "",
  }));
  t.check(state.readonly === "true", "read only meanwhile", JSON.stringify(state));
  t.check(state.acts === "copy,download,reload" && state.said.includes("重新载入"), "its card: it waits to be made again, 复制全文, 下载成文件, 重新载入", JSON.stringify(state));
  await shot(t, "tier-unkept");
  // 下载成文件: the words whole (the file's line, x, TAIL).
  await frame.click('.tv-conflicts [data-tv-card="unkept"] [data-tv-act="download"]');
  const folderOf = path.join(t.root, "downloads");
  let saved = null;
  await waitFor(t, async () => {
    const name = (await fs.readdir(folderOf).catch(() => [])).find((each) => each.includes("长行") && !each.endsWith(".crdownload"));
    saved = name ? await fs.readFile(path.join(folderOf, name), "utf8") : null;
    return Boolean(saved);
  }, 8000);
  t.check(saved === `${"a".repeat(1_000_000)}xTAIL`, "下载成文件: the words whole", saved === null ? "none" : `${saved.length} ${saved.slice(-8)}`);
  // 重新载入: the limited tier's page.
  await frame.click('.tv-conflicts [data-tv-card="unkept"] [data-tv-act="reload"]');
  let tier = null;
  t.check(await waitFor(t, async () => {
    for (const each of t.page.frames()) {
      if (each === frame || each.isDetached() || !each.url().includes(`/~${folder.id}/generated/`)) continue;
      tier = await each.evaluate(() => (document.documentElement.hasAttribute("data-doc-ready") ? JSON.parse(document.getElementById("gallery-data").textContent).tier : null)).catch(() => null);
      if (tier) return tier === "limited";
    }
    return false;
  }, 15000), "重新载入: the limited tier's page", String(tier));
  // The storage the workbench's (one origin): emptied of the filling.
  await t.page.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith("gallery-edit:fill-")) localStorage.removeItem(key);
  });
  // TAIL's batch, sent after the page went read only, refused by the server (400 `format`, the line past 1 MB): the browser logs it.
  const errors = t.takeErrors().filter((line) => !/status of 400/.test(line));
  t.check(errors.length === 0, "no page error but TAIL's batch refused", errors.join(" | "));
}

// GPT's cross-check S4-9c, its other half (the review of text-tiers, 2026-12-13): a Markdown file grown past 2 MB answers the
// editor's commit 409 `large` (S4-8), the reader's words kept in the page's crash buffer (gallery-edit:<doc>:pending:<tab>); the
// page opened again is the read-only one (folder-page.mjs), which read no crash buffer on main: the words were found by no page
// until the file came back within 2 MB. Now the read-only page shows them on the kept card (丢掉, 复制全文, 下载成文件), those of
// an editor page still open excepted (its own: they are still on it); the file back within 2 MB, its editor puts them back (as the
// card says); 丢掉 takes them away. (Since A6 the page of a Markdown file past 2 MB is the text page's raw view, which shows them on the
// same card by text-view/left.mjs: its line saying why, [data-tv-fallback="large"], is what is waited for.)
export async function folderMarkdownLargeLeft(t, { openHome, waitFor, workbenchPost }) {
  const TEXT = "# 笔记\n\n第一段，原来的字。\n\n第二段。\n";
  const WORDS = "留在浏览器里的字";
  const { folder, root } = await tiersFolder(t, { openHome, workbenchPost }, "md-left", { "笔记.md": TEXT });
  const file = path.join(root, "笔记.md");
  const doc = await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id.split("/")[1] ?? null, docRow(folder, "笔记.md"));
  const url = `${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`;
  const reader = t.page;
  // The editor's page in another tab of the same browser (one storage).
  const editor = await reader.browserContext().newPage();
  await editor.setViewport({ width: 1280, height: 900 });
  await editor.goto(url, { waitUntil: "load" });
  await editor.waitForSelector("html[data-ge-editing][data-ge-save]", { timeout: 20000 });
  await t.sleep(300);
  // Its commits answered as the server answers them once the file is past 2 MB (S4-8's words), the file left as it is.
  await editor.evaluate(() => {
    const real = window.fetch;
    window.fetch = (input, init) => (String(input?.url ?? input).includes("/__gallery/edit/commit")
      ? Promise.resolve(new Response(JSON.stringify({ ok: false, reason: "large", message: "这个 Markdown 文件超过了 2 MB，Gallery 不再修改它，这次的修改没有存下" }), { status: 409, headers: { "Content-Type": "application/json" } }))
      : real(input, init));
  });
  const placed = await editor.evaluate(() => {
    const host = [...document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes("第一段"));
    if (!host) return false;
    host.focus();
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const at = node.data.indexOf("原来的");
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at + 3);
      range.collapse(true);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return true;
    }
    return false;
  });
  t.check(placed, "the caret in the first paragraph");
  if (!placed) return;
  await editor.keyboard.type(WORDS);
  const buffered = () => reader.evaluate((words) => Object.keys(localStorage).filter((key) => /gallery-edit:[^:]+:pending:/.test(key) && (localStorage.getItem(key) ?? "").includes(words)), WORDS).catch(() => []);
  t.check(await waitFor(t, async () => (await buffered()).length === 1 && (await editor.evaluate(() => document.documentElement.getAttribute("data-ge-save"))) === "stopped", 15000), "refused as large: the words in the editor's crash buffer, saving stopped", JSON.stringify(await buffered()));
  const [bufferKey] = await buffered();
  const raw = bufferKey ? await reader.evaluate((key) => localStorage.getItem(key), bufferKey) : null;
  t.check((await fs.readFile(file, "utf8")) === TEXT, "nothing of them in the file");
  // The file past 2 MB now; the reader opens it in another tab: the read-only page, the editor's tab still open.
  const big = `${TEXT}${"x".repeat(2_000_001 - Buffer.byteLength(TEXT))}`;
  await fs.writeFile(file, big);
  await reader.goto(url, { waitUntil: "load" });
  await reader.waitForSelector('[data-tv-fallback="large"]', { timeout: 20000 });
  const acts = () => reader.evaluate(() => [...document.querySelectorAll('.tv-conflicts [data-tv-card="kept"] [data-tv-act]')].map((node) => node.dataset.tvAct).join(",")).catch(() => "");
  await t.sleep(1500);
  const editorOpen = await editor.evaluate(() => document.documentElement.hasAttribute("data-ge-editing")).catch(() => false);
  if (editorOpen) t.check((await acts()) === "", "the editor's tab still open: its words are its own, no card", await acts());
  // The editor's tab closed: its words on the read-only page's kept card.
  await editor.close();
  t.check(await waitFor(t, async () => (await acts()) === "drop,copy,download", 10000), "the words kept in this browser: the kept card on the read-only page (丢掉, 复制全文, 下载成文件)", await acts());
  const said = await reader.evaluate(() => document.querySelector(".tv-conflicts")?.textContent ?? "");
  t.check(said.includes("这个浏览器里留着一份没有写进文件的改动") && said.includes("自动放回"), "it says what they are, and that its editor puts them back once the file edits here again", said);
  await shot(t, "md-left");
  // 复制全文: the words.
  await reader.evaluate(() => {
    window.__copied = null;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => { window.__copied = text; } } });
  });
  await reader.click('.tv-conflicts [data-tv-card="kept"] [data-tv-act="copy"]');
  const copied = await waitFor(t, () => reader.evaluate((words) => String(window.__copied ?? "").includes(words), WORDS), 4000);
  t.check(copied, "复制全文: the words", String(await reader.evaluate(() => window.__copied)));
  // 下载成文件: the words in a file of the downloads.
  const downloads = path.join(t.root, "downloads");
  const before = new Set(await fs.readdir(downloads).catch(() => []));
  await reader.click('.tv-conflicts [data-tv-card="kept"] [data-tv-act="download"]');
  let saved = null;
  await waitFor(t, async () => {
    const name = (await fs.readdir(downloads).catch(() => [])).find((each) => !before.has(each) && each.includes("没写进文件的改动") && !each.endsWith(".crdownload"));
    saved = name ? { name, text: await fs.readFile(path.join(downloads, name), "utf8") } : null;
    return Boolean(saved?.text.includes(WORDS));
  }, 8000);
  t.check(Boolean(saved?.text.includes(WORDS)), "下载成文件: the words", JSON.stringify(saved));
  // Opened again: the card as it opens.
  await reader.goto(url, { waitUntil: "load" });
  await reader.waitForSelector('[data-tv-fallback="large"]', { timeout: 20000 });
  t.check(await waitFor(t, async () => (await acts()) === "drop,copy,download", 8000), "opened again: the card", await acts());
  t.check(await reader.evaluate((key) => localStorage.getItem(key) !== null, bufferKey), "the crash buffer as it was");
  // The file back within 2 MB: its editor puts the words back into the file (as the card says).
  await fs.writeFile(file, TEXT);
  await reader.goto(url, { waitUntil: "load" });
  await t.ready(20000);
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes(`原来的${WORDS}字`), 15000), "back within 2 MB: the editor put them back into the file", await fs.readFile(file, "utf8"));
  t.check(await waitFor(t, () => reader.evaluate((key) => localStorage.getItem(key) === null, bufferKey), 8000), "the crash buffer gone once they are in the file");
  // Past 2 MB again, a crash buffer of a tab long closed: 丢掉 takes it away (and its card).
  await fs.writeFile(file, big);
  const goneKey = bufferKey.replace(/:pending:[^:]+$/, ":pending:gone1");
  await reader.goto(url, { waitUntil: "load" });
  await reader.waitForSelector('[data-tv-fallback="large"]', { timeout: 20000 });
  await reader.evaluate((key, value) => localStorage.setItem(key, value), goneKey, raw);
  await reader.goto(url, { waitUntil: "load" });
  await reader.waitForSelector('[data-tv-fallback="large"]', { timeout: 20000 });
  t.check(await waitFor(t, async () => (await acts()) === "drop,copy,download", 8000), "a tab long closed: its card", await acts());
  await reader.click('.tv-conflicts [data-tv-card="kept"] [data-tv-act="drop"]');
  t.check(await waitFor(t, async () => !(await reader.evaluate((key) => localStorage.getItem(key) !== null, goneKey)) && !(await reader.evaluate(() => Boolean(document.querySelector(".tv-conflicts")))), 6000), "丢掉: the crash buffer and the card gone");
  // The commit refused (409) is the editor tab's, closed; the reader's own page logs nothing.
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}
