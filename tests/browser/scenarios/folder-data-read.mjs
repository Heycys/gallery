import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { docRow, open } from "./folder-data.mjs";

// MF-10 (docs/folders.md "Reading long words"): a JSONL's long strings and dialogues opened in the reading panel.
// folderDataRead: records of the four kinds (plain words, code, Markdown, a dialogue), each opened from its tree's 展开阅读 button
//   and started the way the guess says (the rule in src/shared/long-text.mjs), switched between 文本, 代码 and Markdown, 复制原文
//   giving the string whole; a record whose strings and roles are markup, scripts, frames, SVG, javascript: links and entities opened in every
//   way: nothing runs (no alert, no dialog, no __pwned), no element of a record's on the page (no script, frame, object, form,
//   handler attribute, no picture from a relative address), links opening a tab of their own; a table cell's button (表格) and a
//   cell's card; the file's bytes the same after all of it.
// GALLERY_MF10_SHOTS=<folder> takes the four pictures (one for each way of reading), on a copy of the demo's log when it is there.

const SHOTS = process.env.GALLERY_MF10_SHOTS ?? "";
// The demo's log is in a folder of the maintainers' checkout that is private (a public checkout has none, and the pictures are then
// taken without it): looked for in this checkout, and in the main one when this is a worktree of it.
const CHECKOUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const DEMO = [CHECKOUT, path.resolve(CHECKOUT, "..", "..", "..")].map((root) => path.join(root, ".proto", "folders-demo", "数据", "服务日志.jsonl"));

const EVIL = '<img src=x onerror="window.__pwned=1"> <script>window.__pwned=1</script> <iframe src="https://evil.example/"></iframe> <svg onload="window.__pwned=1"><script>window.__pwned=1</script></svg> [x](javascript:window.__pwned=1) <a href="javascript:window.__pwned=1">j</a> &lt;script&gt;window.__pwned=1&lt;/script&gt; &#60;img src=x onerror=window.__pwned=1&#62;' +
  // Of MF-10's review: a global named by an id, srcset and ping, MathML's link, <image>, a handler on <details>, a protocol-relative
  // picture, a button's formaction.
  ' <p id="defaultView" name="cards">clobber</p> <img src="x" alt="s" srcset="https://evil.invalid/q 1x"> <a href="https://a.invalid/" ping="https://evil.invalid/">ping</a> <math><a href="javascript:window.__pwned=1">m</a></math> <image src=x onerror="window.__pwned=1"> <details open ontoggle="window.__pwned=1">d</details> <img src="//evil.invalid/beacon.png"> <button formaction="javascript:window.__pwned=1">b</button>';
const PLAIN = "第一行：这是一段普通的话。\n  第二行有缩进，缩进要留着。\n第三行。\n\n（空一行之后）最后一行。";
const CODE = 'import os\n\ndef main(args):\n    if args:\n        return os.getcwd()\n    return None\n\nclass A:\n    def go(self):\n        pass\n';
const MARKDOWN = "# 结论\n\n这里有 **三点**，详见 [文档](https://example.com/docs)：\n\n- 第一点\n- 第二点\n- 第三点\n\n```js\nconst a = 1;\n```\n\n| 名 | 值 |\n| --- | --- |\n| a | 1 |\n";
const MESSAGES = [
  { role: "user", content: "请总结一下这个项目，并给出修改的建议。" },
  { role: "assistant", content: "## 总结\n\n- 结构清楚\n- 测试齐全\n\n**建议**：先补文档。" },
  { role: "tool", content: '{"ok":true,"files":["a.mjs","b.mjs"],"note":"done"}' },
];
const records = [
  { id: 1, title: "纯文本", note: PLAIN },
  { id: 2, title: "代码", patch: CODE },
  { id: 3, title: "Markdown", answer: MARKDOWN },
  { id: 4, title: "对话", messages: MESSAGES },
  { id: 5, title: "恶意", html: EVIL, messages: [{ role: '<img src=x onerror="window.__pwned=1">', content: EVIL }, { role: "x".repeat(300), content: "# 角色很长\n\n" + EVIL }] },
  { id: 6, title: "短", note: "short" },
];

const hashOf = async (file) => `${createHash("sha256").update(await fs.readFile(file)).digest("hex")}`;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function folderDataRead(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "reading");
  await fs.mkdir(root, { recursive: true });
  const file = path.join(root, "trace.jsonl");
  let text = `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;
  if (SHOTS) {
    // The demo's log under the records (a copy: the demo's own file is not touched).
    let demo = "";
    for (const candidate of DEMO) {
      demo = await fs.readFile(candidate, "utf8").catch(() => "");
      if (demo) break;
    }
    text += demo.split("\n").filter(Boolean).slice(0, 60).join("\n") + (demo ? "\n" : "");
  }
  await fs.writeFile(file, text);
  await fs.writeFile(path.join(root, "notes.md"), "# 笔记\n");
  const before = await hashOf(file);
  const folder = { root, id: null };
  const frame = await open(t, helpers, folder, "trace.jsonl");
  t.check(Boolean(frame), "opened: its records");
  if (!frame) return;
  const dialogs = [];
  t.page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    dialog.dismiss().catch(() => {});
  });
  const opened = [];
  await frame.evaluate(() => {
    window.__pwned = undefined;
    window.__alerts = [];
    window.alert = (words) => window.__alerts.push(String(words));
    window.__copied = null;
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (words) => { window.__copied = words; } }, configurable: true });
    window.__opened = [];
    const original = window.open;
    window.open = (...args) => { window.__opened.push(args); return null; };
    window.__original = original;
  });
  const frames = await frame.evaluate(() => document.querySelectorAll("iframe").length);
  const shot = async (name) => {
    if (!SHOTS) return;
    await fs.mkdir(SHOTS, { recursive: true });
    await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  };

  // What no panel may leave on the page (a record's markup alive), and nothing run.
  const clean = async (where) => {
    const state = await frame.evaluate(() => {
      const reader = document.querySelector(".dv-reader");
      const bad = reader ? [...reader.querySelectorAll("script, iframe, object, embed, form, style, link, meta, base, input, textarea, select, video, audio, svg, math, details, image")].filter((node) => !node.closest("button")).map((node) => node.localName) : [];
      // What the Markdown drew: the page's own elements of HTML, their attributes of its own list alone (no id, name, srcset, ping…).
      const own = ["href", "target", "rel", "src", "alt", "referrerpolicy", "loading", "decoding", "start"];
      const drawn = reader ? [...reader.querySelectorAll(".dv-read-md *")].filter((node) => !String(node.getAttribute("class") ?? "").startsWith("dv-")) : [];
      for (const node of drawn) {
        if (node.namespaceURI !== "http://www.w3.org/1999/xhtml") bad.push(`${node.localName} (${node.namespaceURI})`);
        for (const attribute of node.attributes) if (!own.includes(attribute.name)) bad.push(`${node.localName}@${attribute.name}`);
      }
      const handlers = reader ? [...reader.querySelectorAll("*")].filter((node) => [...node.attributes].some((attribute) => attribute.name.startsWith("on") || attribute.name === "style" && /url\(|expression/i.test(attribute.value))).map((node) => node.localName) : [];
      const pictures = reader ? [...reader.querySelectorAll("img")].filter((node) => !/^https?:\/\//i.test(node.getAttribute("src") ?? "")).length : 0;
      const links = reader ? [...reader.querySelectorAll("a")].filter((node) => node.hasAttribute("href") ? !/^(?:https?:|mailto:)/i.test(node.getAttribute("href")) || node.getAttribute("rel") !== "noopener noreferrer" || node.getAttribute("target") !== "_blank" : node.attributes.length > 0).length : 0;
      return { bad, handlers, pictures, links, pwned: window.__pwned ?? null, alerts: window.__alerts.length, frames: document.querySelectorAll("iframe").length };
    });
    t.check(state.bad.length === 0 && state.handlers.length === 0 && state.pictures === 0 && state.links === 0, `${where}: no live element, no handler, no picture from a relative address, links in a tab of their own`, JSON.stringify(state));
    t.check(state.pwned === null && state.alerts === 0 && dialogs.length === 0, `${where}: nothing ran`, JSON.stringify([state.pwned, state.alerts, dialogs]));
    t.check(state.frames === frames, `${where}: no frame added to the page`, JSON.stringify(state));
  };
  const panel = (selector) => frame.evaluate((selector) => document.querySelector(selector)?.textContent ?? null, selector);
  const pressedKind = () => frame.evaluate(() => [...document.querySelectorAll(".dv-seg-b")].find((button) => button.getAttribute("aria-pressed") === "true")?.dataset.kind ?? null);
  const press = (kind) => frame.evaluate((kind) => document.querySelector(`.dv-seg-b[data-kind="${kind}"]`)?.click(), kind);
  const shut = async () => {
    await t.page.keyboard.press("Escape");
    return waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-reader")), 3000);
  };
  // A record's tree opened, then the 展开阅读 button beside the value at `key` (or the dialogue's array), pressed.
  const readFrom = async (place, key) => {
    await frame.evaluate((place) => {
      const record = document.querySelector(`.dv-rec[data-place="${place}"]`);
      if (!record.querySelector(".dv-tree")) record.querySelector(".dv-rec-line").click();
    }, place);
    const shown = await waitFor(t, () => frame.evaluate((place) => Boolean(document.querySelector(`.dv-rec[data-place="${place}"] .dv-tree .dv-read`)), place), 4000);
    if (!shown) return false;
    const found = await frame.evaluate(({ place, key }) => {
      const lines = [...document.querySelectorAll(`.dv-rec[data-place="${place}"] .dv-tree .dv-node-line`)];
      const line = lines.find((node) => node.querySelector(".dv-k")?.textContent === key && node.querySelector(".dv-read"));
      const button = line?.querySelector(".dv-read");
      button?.click();
      return Boolean(button);
    }, { place, key });
    return found && waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-reader"))), 3000);
  };

  // ---- the guess: each kind starts as it reads ----
  t.check(await readFrom(0, "note"), "plain words: 展开阅读 opens the panel");
  t.check((await pressedKind()) === "text", "plain words start as 文本", String(await pressedKind()));
  t.check((await panel(".dv-read-text")) === PLAIN, "their line breaks and spaces as the file has them", String(await panel(".dv-read-text")));
  t.check(await frame.evaluate(() => getComputedStyle(document.querySelector(".dv-read-text")).whiteSpace.startsWith("pre")), "white space kept");
  await shot("1-text");
  // Switched: as code, as Markdown (asked of the server), back.
  await press("code");
  t.check(await frame.evaluate(() => document.querySelector(".dv-reader-body")?.dataset.kind === "code" && getComputedStyle(document.querySelector(".dv-read-code")).fontFamily.toLowerCase().includes("mono")), "切到代码: monospace");
  t.check((await panel(".dv-read-code")) === PLAIN, "the same words");
  await press("markdown");
  const rendered = await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-read-md p")) && !document.querySelector(".dv-read-md.loading")), 6000);
  t.check(rendered, "切到 Markdown: the server's answer drawn");
  await press("text");
  t.check((await pressedKind()) === "text" && (await panel(".dv-read-text")) === PLAIN, "back to 文本");
  // 复制原文: the string whole.
  await frame.evaluate(() => document.querySelector(".dv-reader-copy").click());
  t.check(await waitFor(t, () => frame.evaluate(() => window.__copied !== null), 3000) && (await frame.evaluate(() => window.__copied)) === PLAIN, "复制原文 copied the string whole", String(await frame.evaluate(() => window.__copied)));
  t.check(await shut(), "Esc shut it");

  t.check(await readFrom(1, "patch"), "code: 展开阅读 opens the panel");
  t.check((await pressedKind()) === "code", "code starts as 代码", String(await pressedKind()));
  t.check((await panel(".dv-read-code")) === CODE, "its indentation as the file has it");
  await shot("2-code");
  t.check(await shut(), "shut");

  t.check(await readFrom(2, "answer"), "Markdown: 展开阅读 opens the panel");
  t.check((await pressedKind()) === "markdown", "Markdown starts as Markdown", String(await pressedKind()));
  const drawn = await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-read-md h1")) && document.querySelectorAll(".dv-read-md li").length === 3 && Boolean(document.querySelector(".dv-read-md table td")) && Boolean(document.querySelector(".dv-read-md pre code"))), 6000);
  t.check(drawn, "its heading, list, table and code drawn", await frame.evaluate(() => document.querySelector(".dv-reader-body")?.innerText.slice(0, 200)));
  const link = await frame.evaluate(() => {
    const anchor = document.querySelector('.dv-read-md a[href^="https://example.com/"]');
    return anchor ? { rel: anchor.getAttribute("rel"), target: anchor.getAttribute("target") } : null;
  });
  t.check(link?.rel === "noopener noreferrer" && link.target === "_blank", "its link opens a tab of its own, taking nothing", JSON.stringify(link));
  await frame.evaluate(() => document.querySelector('.dv-read-md a[href^="https://example.com/"]').click());
  t.check(JSON.stringify(await frame.evaluate(() => window.__opened)) === JSON.stringify([["https://example.com/docs", "_blank", "noopener,noreferrer"]]), "a press on it opens that address in a new tab, the page stays", JSON.stringify(await frame.evaluate(() => window.__opened)));
  t.check(await frame.evaluate(() => location.href.includes("/generated/")), "the viewer was not navigated away");
  await frame.evaluate(() => { window.__opened.length = 0; });
  await shot("3-markdown");
  await frame.evaluate(() => document.querySelector(".dv-reader-copy").click());
  t.check(await waitFor(t, () => frame.evaluate(() => window.__copied === null ? false : true), 3000) && (await frame.evaluate(() => window.__copied)) === MARKDOWN, "复制原文 gives the Markdown source, not what is drawn");
  t.check(await shut(), "shut");

  t.check(await readFrom(3, "messages"), "a dialogue: 展开阅读 opens the panel");
  t.check((await pressedKind()) === "auto", "a dialogue starts as 自动", String(await pressedKind()));
  const dialogue = await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".dv-msg").length === 3 && Boolean(document.querySelector(".dv-msg .dv-read-md h2"))), 6000);
  t.check(dialogue, "a bubble for each message, the assistant's Markdown drawn");
  const roles = await frame.evaluate(() => [...document.querySelectorAll(".dv-msg")].map((node) => `${node.dataset.role}:${node.querySelector(".dv-msg-role")?.textContent}`));
  t.check(roles.join("|") === "user:user|assistant:assistant|tool:tool", "each message's role", roles.join("|"));
  t.check(await frame.evaluate(() => Boolean(document.querySelector(".dv-msg .dv-read-code"))), "the tool's JSON as code");
  await shot("4-dialogue");
  await press("text");
  t.check(await frame.evaluate(() => [...document.querySelectorAll(".dv-msg .dv-read-text")].length === 3 && document.querySelectorAll(".dv-msg .dv-read-md").length === 0), "all as text now");
  await frame.evaluate(() => document.querySelector(".dv-reader-copy").click());
  t.check(await waitFor(t, () => frame.evaluate(() => (window.__copied ?? "").startsWith('[{"role":"user"')), 3000), "复制原文 of a dialogue: its JSON");
  t.check(await shut(), "shut");

  // ---- the malicious record, in every way ----
  t.check(await readFrom(4, "html"), "markup in a string: 展开阅读 opens");
  t.check((await panel(".dv-read-text")) === EVIL || (await pressedKind()) !== "text", "its words (the markup as words)");
  for (const kind of ["text", "code", "markdown"]) {
    await press(kind);
    if (kind === "markdown") await waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-read-md.loading")), 6000);
    await pause(150);
    await clean(`markup as ${kind}`);
  }
  t.check(await frame.evaluate(() => document.querySelector(".dv-reader-body")?.dataset.kind === "markdown"), "as Markdown");
  t.check(await shut(), "shut");
  t.check(await readFrom(4, "messages"), "a dialogue of markup: opens");
  for (const kind of ["auto", "text", "code", "markdown"]) {
    await press(kind);
    await waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-read-md.loading")), 6000);
    await pause(150);
    await clean(`a dialogue of markup as ${kind}`);
  }
  const strange = await frame.evaluate(() => [...document.querySelectorAll(".dv-msg")].map((node) => ({ role: node.querySelector(".dv-msg-role")?.textContent ?? "", kind: node.dataset.role, children: node.querySelector(".dv-msg-role")?.children.length ?? -1 })));
  t.check(strange.length === 2 && strange.every((each) => each.kind === "other" && each.children === 0), "a role of markup or past 40 characters: a fixed look, its words as text", JSON.stringify(strange));
  t.check(strange[1]?.role.length <= 41, "a long role shortened", String(strange[1]?.role.length));
  t.check(await shut(), "shut");

  // ---- the table: a cell's button, a long value in a card ----
  await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="grid"]').click());
  const grid = await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-row .dv-cell"))), 6000);
  t.check(grid, "表格");
  const cellOpened = await frame.evaluate(() => {
    const cell = [...document.querySelectorAll('.dv-row[data-place="0"] .dv-cell')].find((node) => node.textContent.includes("第一行"));
    const button = cell?.querySelector(".dv-read");
    button?.click();
    return Boolean(button);
  });
  t.check(cellOpened && (await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-reader"))), 3000)), "a long cell's own 展开阅读");
  t.check((await panel(".dv-read-text")) === PLAIN, "its words");
  t.check(await shut(), "shut");
  t.check(await frame.evaluate(() => ![...document.querySelectorAll('.dv-row[data-place="5"] .dv-read')].length), "a short value offers none");
  t.check((await hashOf(file)) === before, "the file untouched, byte for byte");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}
