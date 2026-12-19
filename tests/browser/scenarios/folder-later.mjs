import fs from "node:fs/promises";
import path from "node:path";
import { markdownOfSize } from "../../fixtures/formats/generate.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// A long Markdown acted on at once, far from where its page opened (docs/editor.md "Preparing later", src/editor/page/later.mjs:
// a long page prepares the text blocks near the window as it starts, the rest while it is idle). Its page is told to prepare
// none but its title and none while it is idle either ("gallery-edit:prepare": "guards"), so that every block it reaches
// waits until what reaches it has it prepared; a build before that prepares them all as it starts, and does the same.
// laterAtOnce, each on the page opened anew: Ctrl+A twice selects every block of the page (every text block prepared, the
// file as it was); words selected far below as the browser's find leaves them, typed over with no key before the words (as
// dictation types; the file has the new words there alone); the window at the page's end, a click in its last paragraph and words typed there (in the file there), undone
// (out again); a click in the middle of a bold word of a paragraph that waits, after the pointer came over it and by a press
// with no move before it, words typed (in the file at the click both times); the last paragraph dragged by its handle above
// the first (moved in the file, nothing else changed).

const FIRST = "这是为了量首屏而生成的文档";
const FOUND = "最后第二段，跳到这里改字。";
const LAST = "最后一段，拖到最前面。";
const LINES = (text) => text.split("\n").filter((line) => line !== LAST).join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();

export async function laterAtOnce(t, { openHome, workbenchPost, dragBlock }) {
  const root = path.join(t.root, "long-notes");
  await fs.mkdir(root, { recursive: true });
  const original = `${markdownOfSize(120 * 1024)}\n${FOUND}\n\n${LAST}\n`;
  const file = path.join(root, "long.md");
  await fs.writeFile(file, original);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const doc = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "long.md")?.id ?? null, folder.id);
  const read = () => fs.readFile(file, "utf8");
  await t.page.evaluate(() => localStorage.setItem("gallery-edit:prepare", "guards"));
  const opened = async () => {
    await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
    await t.ready(30000);
  };
  // The text blocks of the file's not prepared (none on a build before later.mjs), and how many there are.
  const waiting = () => t.page.evaluate(() => [...document.querySelectorAll("main [data-ge-block]")].filter((node) => node.getAttribute("contenteditable") !== "true" && !node.hasAttribute("data-ge-lock") && !node.closest("[data-ge-code]")).length);
  try {
    // Ctrl+A twice from the first paragraph: every block of the page selected.
    await opened();
    const blocks = await t.page.evaluate(() => document.querySelectorAll("main [data-ge-block]").length);
    t.check(blocks > 1000, "a long page", String(blocks));
    await t.caret(FIRST, { where: "start" });
    await t.combo("Control", "a");
    await t.combo("Control", "a");
    const selected = await t.page.evaluate(() => ({ picked: window.__gallerySelected().length, units: document.querySelectorAll("main > [data-ge-unit]").length }));
    t.check(selected.picked > 100 && selected.picked === selected.units, "every block of the page selected", JSON.stringify(selected));
    t.check((await waiting()) === 0, "every text block prepared", String(await waiting()));
    await t.press("Escape");
    await t.sleep(400);
    t.check((await read()) === original, "the file as it was");

    // Words far below selected as the browser's find leaves them (and focused where they can be edited), typed over.
    await opened();
    const shown = await t.page.evaluate((found) => {
      const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent.includes(found));
      host.scrollIntoView({ block: "center" });
      const text = [...host.childNodes].find((node) => node.nodeType === 3 && node.data.includes("跳到这里"));
      const range = document.createRange();
      range.setStart(text, text.data.indexOf("跳到这里"));
      range.setEnd(text, text.data.indexOf("跳到这里") + 4);
      if (host.getAttribute("contenteditable") === "true") host.focus({ preventScroll: true });
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return getSelection().toString();
    }, FOUND);
    t.check(shown === "跳到这里", "the words selected", shown);
    // As a person's next key would, once the page has taken the selection in (its selectionchange: the block prepared, the
    // words typed then going in with no key before them, as dictation's do).
    await t.page.waitForFunction(() => Boolean(getSelection().anchorNode?.parentElement?.closest("[data-ge-block]")?.isContentEditable), { timeout: 5000 });
    await t.type("在此");
    await t.settle();
    const replaced = original.replace("跳到这里", "在此");
    t.check((await read()) === replaced, "typed over: the new words there alone", (await read()).slice(-200));

    // The window at the page's end, a click in its last paragraph, words typed at its end; undone.
    await opened();
    await t.page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await t.sleep(200);
    const end = await t.page.evaluate((last) => {
      const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent.includes(last));
      const rect = host.getBoundingClientRect();
      return { x: rect.right - 2, y: rect.top + rect.height / 2 };
    }, LAST);
    await t.page.mouse.click(end.x, end.y);
    await t.sleep(150);
    await t.press("End");
    await t.type("尾巴");
    await t.settle();
    const tailed = replaced.replace(LAST, `${LAST}尾巴`);
    t.check((await read()) === tailed, "typed at the end: in the file there", (await read()).slice(-120));
    await t.combo("Control", "z");
    await t.settle();
    t.check((await read()) === replaced, "undone: out again", (await read()).slice(-120));

    // A click in the middle of a bold word of a paragraph that waits, letters typed there: once after the pointer came over
    // it (the blocks around it prepared then), once a press with no move before it (prepared by the press itself, which lands
    // where it was: later.mjs pressedAnew). Each in the file at the click, nothing else changed. (Latin letters inside a Latin
    // word: Chinese typed there would take the spaces the typing rule puts beside it, typing/spaces.mjs.)
    await opened();
    let clicked = replaced;
    for (const [at, marker, moved] of [[0.4, "QJX", true], [0.75, "QKX", false]]) {
      const target = await t.page.evaluate((at) => {
        // One that waits where one does (none on a build before later.mjs, nor once a page told "late" by the run, GALLERY_TEST_PREPARE,
        // has prepared every block while it was idle): any other then.
        const word = (node) => /[A-Za-z]{4,}/.exec(node.querySelector(":scope > strong")?.firstChild?.data ?? "");
        const all = [...document.querySelectorAll("main p[data-ge-block]")].filter(word);
        const waiting = all.filter((node) => node.getAttribute("contenteditable") !== "true");
        const blocks = waiting.length > 0 ? waiting : all;
        const block = blocks[Math.floor(blocks.length * at)];
        block.scrollIntoView({ block: "center" });
        const text = block.querySelector(":scope > strong").firstChild;
        const middle = word(block).index + 2;
        const range = document.createRange();
        range.setStart(text, middle);
        range.setEnd(text, middle + 1);
        const rect = range.getBoundingClientRect();
        return { x: rect.left + 1, y: rect.top + rect.height / 2, words: text.data, middle, waits: block.getAttribute("contenteditable") !== "true", guards: localStorage.getItem("gallery-edit:prepare") === "guards" };
      }, at);
      if (target.guards) t.check(target.waits, `the paragraph waits (${marker})`);
      if (moved) await t.page.mouse.click(target.x, target.y);
      else {
        const client = await t.page.createCDPSession();
        await client.send("Input.dispatchMouseEvent", { type: "mousePressed", x: target.x, y: target.y, button: "left", buttons: 1, clickCount: 1 });
        await client.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: target.x, y: target.y, button: "left", buttons: 0, clickCount: 1 });
        await client.detach();
      }
      await t.sleep(150);
      await t.type(marker);
      await t.settle();
      const now = await read();
      const bold = `**${target.words.slice(0, target.middle)}${marker}${target.words.slice(target.middle)}**`;
      t.check(now.includes(bold) && now.replace(marker, "") === clicked, `typed where the bold word was clicked (${moved ? "the pointer over it first" : "a press alone"})`, `${bold} · ${now.slice(Math.max(0, now.indexOf(marker) - 40), now.indexOf(marker) + 20)}`);
      clicked = now;
    }

    // Words typed at the first paragraph's end, their commit not answered (offline) as the page is reloaded: the page that
    // opens sends it and is shown anew, and the one that then opens on the file lists nothing (the texts the page before
    // showed are looked for among every block's, each prepared for it: none of the blocks that wait listed as not put back).
    await opened();
    await t.caret(FIRST, { where: "end" });
    await t.combo("Control", "a"); // every block prepared on the page that goes (its texts all kept to look for)
    await t.press("End");
    t.check((await waiting()) === 0, "every text block prepared before the reload", String(await waiting()));
    await t.offline();
    await t.type("丙丁");
    await t.page.waitForFunction(() => document.documentElement.getAttribute("data-ge-save") === "offline", { timeout: 15000 });
    await t.page.reload({ waitUntil: "load" });
    for (let tries = 0; tries < 150 && !(await read()).includes("丙丁"); tries++) await t.sleep(200);
    await t.ready(30000);
    await t.sleep(1000);
    const sent = await read();
    t.check(sent.includes(`丙丁`) && sent.replace("丙丁", "") === clicked, "the words left on their way: in the file", sent.slice(0, 200));
    const lost = await t.page.evaluate(() => ({ listed: Object.entries(localStorage).filter(([key]) => key.endsWith(":lost")).map(([, value]) => JSON.parse(value)).flat().length, panel: document.querySelector(".ge-panel")?.innerText.slice(0, 80) ?? "" }));
    t.check(lost.listed === 0 && lost.panel === "", "nothing listed as not put back", JSON.stringify(lost));
    clicked = sent;

    // The last paragraph dragged by its handle above the first.
    await opened();
    await t.page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await t.sleep(200);
    await dragBlock(t, LAST, FIRST, "before");
    await t.settle();
    const moved = await read();
    t.check(moved.indexOf(LAST) >= 0 && moved.indexOf(LAST) < moved.indexOf(FIRST), "moved above the first paragraph", moved.slice(0, 200));
    t.check(LINES(moved) === LINES(clicked), "nothing else changed");
  } finally {
    await t.page.evaluate(() => localStorage.removeItem("gallery-edit:prepare")).catch(() => {});
  }
}
