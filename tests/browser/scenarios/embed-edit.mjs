import fs from "node:fs/promises";
import path from "node:path";
import { bundleOf, sha256, startMockHost } from "../../fixtures/embed-host/host.mjs";
import { createMemoryHost } from "../../fixtures/embed-host/memory-host.mjs";
import { typePinyin } from "../ime-keys.mjs";

// A host's buffer edited in its panel (docs/folders.md "Editing in the embed"; the multi-host plan's 3.7, H13): the mock host's
// file in its memory (tests/fixtures/embed-host/memory-host.mjs) handed in as a buffer, a grant of it that edits, its panel's
// source view in a raw slot (v2 原始消息) opened in mode edit; the host's side of the second protocol played here (serve below:
// each `save` of the page applied to the memory's words when its base is their hash, handed to Gallery again as another version,
// answered by its receipt; each `read` answered by the words; a save held, refused, or met with another write as a test asks).
//   embedBufferEdit       ready in mode edit with its keys (save, find, undo, redo), its policy fetching of its own origin alone, the
//                         text surface editable; typed: dirty said, the save's units applied, saved said (its edits, the buffer),
//                         dirty no more; Ctrl+S a save at once; Ctrl+Z and Ctrl+Y the surface's, each saved; Ctrl+F its find; a
//                         grant that edits nothing: ready read only, nothing editable; a snapshot's source: the text surface
//                         read only, colored as its language (light and dark pictures, GALLERY_TEST_SHOTS).
//   embedBufferConflict   the reader's line written by the host while the batch was out: the receipt a conflict, the page reads
//                         the host's words, its card with both sides' words, conflict and dirty said (conflict), nothing of the
//                         reader's over the host's; 保留我的: the reader's line, the host's other lines kept; again and 用对方的:
//                         the reader's whole text kept first as the panel's draft, the host's words shown.
//   embedTypeWhileSaving  typed while the batch is out: its receipt confirms it alone (saved of its edits, dirty still), the rest
//                         a batch after it; every word in the buffer once; a receipt again of a batch confirmed, or of no request,
//                         changes nothing.
//   embedBufferIme        an input method composing: nothing sent, the host's change of another line not put in under it; once
//                         it ends, the words saved; composing as the host asks to close: the composition ended first, closeReady
//                         of what the buffer holds.
//   embedCloseDirty       the host not answering as it asks to close: the batch given its time, the words written as the panel's
//                         draft, closeReady draft (canClose); the panel's page loaded again: the draft put back over the host's
//                         words (they are still the ones it was typed over), saved, the draft taken away.
//   embedReopenDraft      the reader's words stuck (the host refusing the save; the host not answering it, its time out) and kept
//                         as the panel's draft; the host opens the panel again (its open of the page as it is, a place): the
//                         draft kept, the reader's words once in the editor; asked to close: the draft still there, or the panel
//                         not to close and its receipt holding the words.

const PROTOCOL = "gallery/embed";
const HELLO = { versions: [2], features: ["quote", "save", "actions", "links"], container: { transport: "frame", storage: "session", keys: [], clipboard: true } };
const DOC = "docs/notes.md";
const WORDS = "# 周报\n\n第一段：本周上线了导出。\n\n第二段：下周修冲突卡片。\n\n```js\nconst answer = 42;\n```\n";
const SHOTS = process.env.GALLERY_TEST_SHOTS ?? "";

// ---------- the mock host ----------

async function withMemory(t, name, files, use) {
  const host = await startMockHost({ gallery: { port: t.port, data: path.join(t.root, "data") } });
  try {
    const v2 = await host.v2(`宿主 ${name}`);
    const memory = createMemoryHost(v2, { files, origin: host.origin });
    await t.page.goto(`${host.origin}/`, { waitUntil: "load" });
    await use({ host, v2, memory });
  } finally {
    await host.close();
  }
}
const logLength = (t) => t.page.evaluate(() => window.mockHost.log.length);
const frameOf = async (t, slot) => (await t.page.$(`iframe[title="${slot}"]`))?.contentFrame() ?? null;
const waitRaw = (t, slot, types, since, { re = null, timeout = 5000, match = null } = {}) => t.page.evaluate((slot, types, since, re, timeout, match) => {
  const test = match ? new Function("data", `return (${match})(data);`) : () => true;
  return window.mockHost.waitFor((message) => message.slot === slot && message.raw && types.includes(message.type) && (re === null || message.data?.re === re) && test(message.data), { since, timeout });
}, slot, [types].flat(), since, re, timeout, match ? String(match) : null).then((found) => found?.data ?? null);
const rawSince = (t, slot, since) => t.page.evaluate((slot, since) => window.mockHost.log.slice(since).filter((message) => message.slot === slot && message.raw).map((message) => message.data), slot, since);
const say = (t, slot, type, fields = {}, options = {}) => t.page.evaluate((slot, type, fields, options) => window.mockHost.v2(slot, type, fields, options), slot, type, fields, options);
async function until(t, ready, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await t.sleep(40)) if (await ready()) return true;
  return Boolean(await ready());
}
// Panel `made` in raw slot `slot`, opened in `mode`: { said (ready or problem), frame, since }.
async function openRaw(t, slot, made, { mode = "edit" } = {}) {
  const since = await logLength(t);
  await t.page.evaluate((slot, made, raw) => window.mockHost.open(slot, made, { raw }), slot, made, { hello: HELLO, port: false, open: { mode } });
  const said = await waitRaw(t, slot, ["ready", "problem"], since, { timeout: 20_000 });
  return { said, frame: await frameOf(t, slot), since };
}
const sameList = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// A buffer's units (UTF-16 offsets of the words they were made of) applied.
const applied = (text, edits) => [...edits].sort((a, b) => b.start - a.start).reduce((out, { start, end, text: put }) => out.slice(0, start) + put + out.slice(end), text);

/**
 * The host's side of slot `slot`'s saves and reads, for the memory's `doc`: each save applied (its base the hash of the words now)
 * and handed to Gallery again (memory.write: another version), answered by its receipt (a save of an id answered before: the same
 * receipt); a read answered by the words. `hold` (a save kept unanswered until release()), `refuse` (a reason: refused), `quiet`
 * (no `changed` said after a write). { saves, reads, receipts, held, release(), stop() }.
 */
function serve(t, slot, memory, doc, options = {}) {
  const state = { saves: [], reads: [], receipts: new Map(), held: [], hold: false, refuse: null, quiet: false, stopped: false, ...options };
  let since = 0;
  const answer = async (message) => {
    if (state.receipts.has(message.id)) return say(t, slot, "receipt", { re: message.id, ...state.receipts.get(message.id) }, { gen: message.gen });
    const words = memory.files.get(doc);
    let receipt;
    if (state.refuse) receipt = { state: "refused", reason: state.refuse };
    else if (message.plan?.base !== sha256(Buffer.from(words, "utf8"))) receipt = { state: "conflict", version: memory.version(doc), sha256: sha256(Buffer.from(words, "utf8")) };
    else {
      const next = applied(words, message.plan.edits);
      const wrote = await memory.write(doc, next);
      receipt = { state: "applied", version: wrote.version, sha256: sha256(Buffer.from(next, "utf8")) };
    }
    state.receipts.set(message.id, receipt);
    await say(t, slot, "receipt", { re: message.id, ...receipt }, { gen: message.gen });
    if (receipt.state === "applied" && !state.quiet) await say(t, slot, "changed", { version: receipt.version, sha256: receipt.sha256 }, { gen: message.gen });
  };
  const loop = (async () => {
    while (!state.stopped) {
      const taken = await t.page.evaluate((slot, since) => {
        const log = window.mockHost.log;
        return { length: log.length, items: log.slice(since).filter((message) => message.slot === slot && message.raw && (message.type === "save" || message.type === "read")).map((message) => message.data) };
      }, slot, since).catch(() => ({ length: since, items: [] }));
      since = taken.length;
      for (const message of taken.items) {
        if (message.type === "read") {
          state.reads.push(message);
          const words = memory.files.get(doc);
          await say(t, slot, "content", { re: message.id, text: words, version: memory.version(doc), sha256: sha256(Buffer.from(words, "utf8")) }, { gen: message.gen });
          continue;
        }
        state.saves.push(message);
        if (state.hold) state.held.push(message);
        else await answer(message);
      }
      await t.sleep(20);
    }
  })();
  return Object.assign(state, {
    async release() {
      state.hold = false;
      for (const message of state.held.splice(0)) await answer(message);
    },
    async stop() {
      state.stopped = true;
      await loop;
    },
  });
}

// ---------- the page ----------

// What the surface holds (run in the frame: its lines, every one drawn in a text this short).
const docOf = (frame) => frame.evaluate(() => [...document.querySelectorAll(".cm-content > .cm-line")].map((line) => line.textContent).join("\n"));
// The caret at the end of the line whose words start with `words`.
async function caretAfter(t, frame, words) {
  const line = await frame.evaluateHandle((words) => [...document.querySelectorAll(".cm-content > .cm-line")].find((each) => each.textContent.startsWith(words)) ?? null, words);
  const element = line.asElement();
  if (!element) throw new Error(`no line ${words}`);
  await element.click();
  await t.page.keyboard.press("End");
}
const mod = process.platform === "darwin" ? "Meta" : "Control";
async function chord(t, key) {
  await t.page.keyboard.down(mod);
  await t.page.keyboard.press(key);
  await t.page.keyboard.up(mod);
}
// The slot's picture in the light and the dark (GALLERY_TEST_SHOTS).
async function shots(t, slot, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  const box = await (await t.page.$(`iframe[title="${slot}"]`)).boundingBox();
  for (const theme of ["light", "dark"]) {
    await say(t, slot, "look", { theme });
    await t.sleep(350);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${theme}.png`), clip: { x: box.x, y: box.y, width: box.width, height: box.height } });
  }
  await say(t, slot, "look", { theme: "light" });
}
async function bufferPanel(memory, { actions = ["view", "quote", "edit"], view = "source", doc = DOC } = {}) {
  const made = await memory.panel(doc, { actions, view });
  if (made.status !== 201) throw new Error(`a panel: ${made.status} ${JSON.stringify(made.json)}`);
  return made.json;
}
const draftOf = async (made) => {
  const answer = await fetch(`${made.address}draft`);
  return answer.status === 200 ? (await answer.json()).draft : null;
};

// ---------- embedBufferEdit ----------

export async function embedBufferEdit(t) {
  await withMemory(t, "embedBufferEdit", { [DOC]: WORDS }, async ({ host, v2, memory }) => {
    await memory.put(DOC);
    const made = await bufferPanel(memory);
    const page = await fetch(made.address);
    const policy = page.headers.get("content-security-policy") ?? "";
    t.check(/connect-src 'self'/.test(policy) && /script-src 'self'(;|$)/.test(policy) && page.headers.get("x-content-type-options") === "nosniff", "a panel that edits: its policy fetches of its own origin, its scripts its own", policy);
    const { said, frame } = await openRaw(t, "e", made);
    t.check(said?.type === "ready" && said.mode === "edit" && sameList(said.keys, ["save", "find", "undo", "redo"]) && said.actions?.edit === true && said.view === "source", "ready in mode edit, its keys the page's", JSON.stringify(said));
    const surface = await frame.evaluate(() => ({ editor: Boolean(document.querySelector(".cm-editor")), rows: document.querySelectorAll("main.web-source > .ln").length, readonly: document.querySelector(".cm-content")?.getAttribute("aria-readonly") }));
    t.check(surface.editor && surface.rows === 0 && surface.readonly === "false", "the text surface in place of the rows, editable", JSON.stringify(surface));
    const host2 = serve(t, "e", memory, DOC);
    try {
      // Typed: dirty, the save, saved, clean.
      let since = await logLength(t);
      await caretAfter(t, frame, "第一段");
      await t.page.keyboard.type("还加了分屏。");
      const saved = await waitRaw(t, "e", "saved", since, { timeout: 10_000 });
      const said1 = await rawSince(t, "e", since);
      const dirty = said1.filter((message) => message.type === "dirty");
      t.check(memory.files.get(DOC).includes("第一段：本周上线了导出。还加了分屏。") && saved?.state === "applied" && saved.where === "buffer" && saved.editGen >= 1, "typed: the save applied to the buffer, saved said of its edits", JSON.stringify({ saved, words: memory.files.get(DOC).slice(0, 40) }));
      t.check(dirty.some((message) => message.dirty === true), "dirty said while the words were the page's alone", JSON.stringify(dirty));
      const clean = await until(t, async () => (await rawSince(t, "e", since)).filter((message) => message.type === "dirty").at(-1)?.dirty === false, 5000);
      const last = (await rawSince(t, "e", since)).filter((message) => message.type === "dirty").at(-1);
      t.check(clean && last.state === "applied", "dirty no more once applied", JSON.stringify(last));
      await shots(t, "e", "embed-edit-buffer");
      // Ctrl+S: at once.
      since = await logLength(t);
      await t.page.keyboard.type("！");
      const pressed = Date.now();
      await chord(t, "s");
      const save = await waitRaw(t, "e", "save", since, { timeout: 5000 });
      t.check(save !== null && Date.now() - pressed < 2000 && save.plan?.kind === "units", "Ctrl+S: the save at once", JSON.stringify({ ms: Date.now() - pressed, save: save?.plan?.kind }));
      await until(t, () => memory.files.get(DOC).includes("分屏。！"));
      // Ctrl+Z, Ctrl+Y: the surface's own, each saved.
      await chord(t, "z");
      const undone = await until(t, () => !memory.files.get(DOC).includes("分屏。！"));
      await chord(t, "y");
      const redone = await until(t, () => memory.files.get(DOC).includes("分屏。！"));
      t.check(undone && redone && (await docOf(frame)) === memory.files.get(DOC), "undo and redo the surface's, each saved", JSON.stringify({ undone, redone }));
      // Ctrl+F: its find.
      await chord(t, "f");
      const find = await until(t, () => frame.evaluate(() => Boolean(document.querySelector(".cm-search"))), 3000);
      t.check(find, "Ctrl+F: the surface's find");
      await t.page.keyboard.press("Escape");
      t.check(!(await rawSince(t, "e", 0)).some((message) => message.type === "key" || message.type === "keydown"), "no key said to the host");
    } finally {
      await host2.stop();
    }

    // A grant that edits nothing: read only, nothing editable, no save.
    const viewer = await bufferPanel(memory, { actions: ["view", "quote"] });
    const read = await openRaw(t, "r", viewer);
    const readSurface = await read.frame.evaluate(() => ({ editor: Boolean(document.querySelector(".cm-editor")), readonly: document.querySelector(".cm-content")?.getAttribute("aria-readonly") }));
    t.check(read.said?.mode === "read" && sameList(read.said.keys, ["find"]) && read.said.actions?.edit?.no === "grant" && readSurface.editor && readSurface.readonly === "true", "a grant that edits nothing: read only, find its key", JSON.stringify({ said: read.said, readSurface }));
    const viewerPolicy = (await fetch(viewer.address)).headers.get("content-security-policy") ?? "";
    t.check(/connect-src 'self'/.test(viewerPolicy), "a buffer's page follows its words: its own origin", viewerPolicy);

    // A snapshot's source: the text surface read only, colored as its language.
    const pushed = await v2.push(bundleOf({ id: "s-1", path: DOC, source: Buffer.from(WORDS, "utf8") }));
    const granted = await v2.grant({ workspace: "w", doc: { provider: "snapshot", id: pushed.json.snapshot }, actions: ["view", "quote"], origin: host.origin });
    const snapshotPanel = await v2.panel({ grant: granted.json.grant.id, view: "source" });
    const snapshotPolicy = (await fetch(snapshotPanel.json.address)).headers.get("content-security-policy") ?? "";
    const snap = await openRaw(t, "s", snapshotPanel.json, { mode: "read" });
    const colored = await until(t, () => snap.frame.evaluate(() => {
      const content = document.querySelector(".cm-content");
      if (!content) return false;
      const spans = [...content.querySelectorAll(".cm-line span")];
      return spans.some((span) => getComputedStyle(span).color !== getComputedStyle(content).color);
    }), 8000);
    const snapState = await snap.frame.evaluate(() => ({ readonly: document.querySelector(".cm-content")?.getAttribute("aria-readonly"), lines: document.querySelectorAll(".cm-content > .cm-line").length, numbers: document.querySelectorAll(".cm-lineNumbers .cm-gutterElement").length }));
    t.check(snap.said?.mode === "read" && sameList(snap.said.keys, ["find"]) && snapState.readonly === "true" && colored && /connect-src 'none'/.test(snapshotPolicy), "a snapshot's source: the text surface read only, colored, fetching nothing", JSON.stringify({ said: snap.said?.mode, snapState, colored, snapshotPolicy }));
    await shots(t, "s", "embed-snapshot-source");
  });
}

// ---------- embedBufferConflict ----------

export async function embedBufferConflict(t) {
  await withMemory(t, "embedBufferConflict", { [DOC]: WORDS }, async ({ memory }) => {
    await memory.put(DOC);
    const made = await bufferPanel(memory);
    const { said, frame } = await openRaw(t, "c", made);
    t.check(said?.mode === "edit", "ready in mode edit", JSON.stringify(said));
    const host = serve(t, "c", memory, DOC, { hold: true });
    try {
      let since = await logLength(t);
      await caretAfter(t, frame, "第一段");
      await t.page.keyboard.type("读者加的。");
      t.check(await until(t, () => host.held.length === 1), "the batch out, held");
      // The host writes the same line meanwhile.
      const theirs = WORDS.replace("第一段：本周上线了导出。", "第一段：本周上线了导出和打印。");
      const wrote = await memory.write(DOC, theirs);
      await host.release();
      const conflict = await waitRaw(t, "c", "conflict", since, { timeout: 10_000 });
      t.check(conflict?.theirs?.version === wrote.version && conflict.theirs.sha256 === sha256(Buffer.from(theirs, "utf8")) && sameList(conflict.actions, ["keep-mine", "take-theirs", "copy-mine"]), "the conflict said, of the host's version", JSON.stringify(conflict));
      const card = await until(t, () => frame.evaluate(() => Boolean(document.querySelector('[data-et-card="changed"]'))), 5000);
      const cardWords = await frame.evaluate(() => document.querySelector(".embed-text-cards")?.innerText ?? "");
      t.check(card && cardWords.includes("第一段：本周上线了导出。读者加的。") && cardWords.includes("第一段：本周上线了导出和打印。"), "its card: both sides' words", cardWords);
      const dirty = (await rawSince(t, "c", since)).filter((message) => message.type === "dirty").at(-1);
      t.check(dirty?.dirty === true && dirty.state === "conflict", "dirty: the conflict", JSON.stringify(dirty));
      t.check(memory.files.get(DOC) === theirs && (await docOf(frame)).includes("读者加的。"), "nothing of the reader's over the host's, the reader's words in the editor");
      await shots(t, "c", "embed-edit-conflict");
      // 保留我的: the reader's line written, the host's other lines kept.
      const otherLine = theirs.replace("第二段：下周修冲突卡片。", "第二段：下周修冲突卡片和草稿。");
      await memory.write(DOC, otherLine);
      since = await logLength(t);
      await frame.click('[data-et-act="keep-mine"]');
      const kept = await until(t, () => memory.files.get(DOC).includes("读者加的。"), 8000);
      const now = memory.files.get(DOC);
      t.check(kept && now.includes("第一段：本周上线了导出。读者加的。") && now.includes("第二段：下周修冲突卡片和草稿。") && !now.includes("导出和打印"), "保留我的: the reader's line, the host's other line kept", now);
      t.check(await until(t, () => frame.evaluate(() => !document.querySelector(".embed-text-cards")), 4000), "the card gone");

      // Again, and 用对方的: the reader's whole text kept as the draft first, the host's words shown.
      host.hold = true;
      await caretAfter(t, frame, "第二段");
      await t.page.keyboard.type("再改一次。");
      t.check(await until(t, () => host.held.length === 1), "the next batch out, held");
      const third = memory.files.get(DOC).replace("第二段：下周修冲突卡片和草稿。", "第二段：宿主又改了这一行。");
      await memory.write(DOC, third);
      await host.release();
      await until(t, () => frame.evaluate(() => Boolean(document.querySelector('[data-et-card="changed"]'))), 8000);
      await frame.click('[data-et-act="take-theirs"]');
      const taken = await until(t, async () => (await docOf(frame)).includes("宿主又改了这一行") && !(await docOf(frame)).includes("再改一次"), 8000);
      const draft = await draftOf(made);
      t.check(taken && memory.files.get(DOC) === third && draft?.text?.includes("第二段：下周修冲突卡片和草稿。再改一次。"), "用对方的: the host's words shown, the reader's kept as the panel's draft", JSON.stringify({ taken, draft: draft?.text?.slice(0, 80) }));
    } finally {
      await host.stop();
    }
  });
}

// ---------- embedTypeWhileSaving ----------

export async function embedTypeWhileSaving(t) {
  await withMemory(t, "embedTypeWhileSaving", { [DOC]: WORDS }, async ({ memory }) => {
    await memory.put(DOC);
    const made = await bufferPanel(memory);
    const { frame } = await openRaw(t, "w", made);
    const host = serve(t, "w", memory, DOC, { hold: true });
    try {
      const since = await logLength(t);
      await caretAfter(t, frame, "第一段");
      await t.page.keyboard.type("甲");
      t.check(await until(t, () => host.held.length === 1), "the first batch out, held");
      const first = host.held[0];
      await t.page.keyboard.type("乙丙");
      await t.sleep(700);
      t.check(host.saves.length === 1, "one batch out at a time", JSON.stringify(host.saves.length));
      host.hold = false;
      await host.release();
      const all = await until(t, () => memory.files.get(DOC).includes("导出。甲乙丙"), 10_000);
      // (The words are in the memory before the last batch's receipt is said: its `saved` comes after.)
      await until(t, async () => (await rawSince(t, "w", since)).some((message) => message.type === "saved" && message.editGen === host.saves.at(-1).editGen), 10_000);
      const said = await rawSince(t, "w", since);
      const saved = said.filter((message) => message.type === "saved");
      const firstSaved = saved[0];
      const between = said.slice(said.indexOf(firstSaved) + 1).find((message) => message.type === "dirty");
      t.check(all && saved.length >= 2 && firstSaved.editGen < saved.at(-1).editGen && between?.dirty !== false, "the first receipt confirms its batch alone: saved of its edits, dirty still, the rest a batch after", JSON.stringify(saved));
      const count = (memory.files.get(DOC).match(/甲/g) ?? []).length + (memory.files.get(DOC).match(/乙丙/g) ?? []).length;
      t.check(count === 2 && (await docOf(frame)) === memory.files.get(DOC), "every word in the buffer once", memory.files.get(DOC).slice(0, 40));
      // A receipt again of a batch confirmed, one of no request: nothing.
      const before = memory.files.get(DOC);
      await say(t, "w", "receipt", { re: first.id, ...host.receipts.get(first.id) });
      await say(t, "w", "receipt", { re: "no-such-request", state: "applied", version: "m-99", sha256: sha256(Buffer.from("x")) });
      await t.sleep(600);
      const quiet = (await rawSince(t, "w", since)).filter((message) => message.type === "saved").length === saved.length;
      t.check(quiet && memory.files.get(DOC) === before && (await docOf(frame)) === before, "a receipt again, or of no request: nothing", JSON.stringify({ quiet }));
    } finally {
      await host.stop();
    }
  });
}

// ---------- embedBufferIme ----------

export async function embedBufferIme(t) {
  await withMemory(t, "embedBufferIme", { [DOC]: WORDS }, async ({ memory }) => {
    await memory.put(DOC);
    const made = await bufferPanel(memory);
    const { frame } = await openRaw(t, "i", made);
    const host = serve(t, "i", memory, DOC);
    try {
      await caretAfter(t, frame, "第一段");
      let sentWhile = 0;
      let hostWrote = null;
      await typePinyin(t.page, "nihao", "你好", {
        frame,
        during: async (composed) => {
          if (composed.length === 3) {
            // The host writes another line meanwhile, and says so.
            const next = memory.files.get(DOC).replace("第二段：下周修冲突卡片。", "第二段：宿主在组字时改的。");
            hostWrote = await memory.write(DOC, next);
            await say(t, "i", "changed", { version: hostWrote.version, sha256: sha256(Buffer.from(next, "utf8")) });
            await t.sleep(900);
            sentWhile = host.saves.length;
            const shown = await docOf(frame);
            t.check(!shown.includes("宿主在组字时改的"), "composing: the host's change not put in under it", shown.slice(0, 60));
          }
        },
      });
      t.check(sentWhile === 0, "composing: nothing sent", JSON.stringify(sentWhile));
      const saved = await until(t, () => memory.files.get(DOC).includes("导出。你好") && memory.files.get(DOC).includes("宿主在组字时改的"), 10_000);
      t.check(saved && (await docOf(frame)) === memory.files.get(DOC), "the composition ended: the words saved over the host's change", memory.files.get(DOC).slice(0, 60));

      // Composing as the host asks to close: the composition ended first, closeReady of what the buffer holds.
      const client = await t.page.createCDPSession();
      try {
        await client.send("Input.imeSetComposition", { text: "zai", selectionStart: 3, selectionEnd: 3 });
        await t.sleep(200);
        const since = await logLength(t);
        await say(t, "i", "prepareClose", { reason: "close" }, { id: "c1" });
        const ready = await waitRaw(t, "i", "closeReady", since, { re: "c1", timeout: 8000 });
        await t.sleep(500);
        const shown = await docOf(frame);
        const held = memory.files.get(DOC);
        const consistent = ready?.canClose ? held === shown || ready.state === "draft" : ["unconfirmed", "unsaved", "conflict"].includes(ready?.state);
        t.check(ready !== null && consistent && ready.receipt?.ok !== undefined, "composing as it closes: the composition ended, closeReady of what the buffer holds", JSON.stringify({ ready, same: held === shown, shown: shown.slice(0, 40), held: held.slice(0, 40) }));
      } finally {
        await client.detach();
      }
    } finally {
      await host.stop();
    }
  });
}

// ---------- embedCloseDirty ----------

export async function embedCloseDirty(t) {
  await withMemory(t, "embedCloseDirty", { [DOC]: WORDS }, async ({ memory }) => {
    await memory.put(DOC);
    const made = await bufferPanel(memory);
    const { frame } = await openRaw(t, "d", made);
    const host = serve(t, "d", memory, DOC, { hold: true });
    try {
      await caretAfter(t, frame, "第二段");
      await t.page.keyboard.type("关之前打的字。");
      t.check(await until(t, () => host.held.length === 1), "the batch out, the host not answering");
      const since = await logLength(t);
      const asked = Date.now();
      await say(t, "d", "prepareClose", { reason: "close" }, { id: "close-1" });
      const ready = await waitRaw(t, "d", "closeReady", since, { re: "close-1", timeout: 8000 });
      const took = Date.now() - asked;
      t.check(ready?.state === "draft" && ready.canClose === true && ready.receipt?.stored === true && took < 4000, "closeReady: the words in the panel's draft, it may close", JSON.stringify({ ready, took }));
      const draft = await draftOf(made);
      t.check(draft?.text?.includes("第二段：下周修冲突卡片。关之前打的字。") && draft.base === sha256(Buffer.from(WORDS, "utf8")), "the draft: the reader's words over the host's words they were typed over", JSON.stringify(draft));
      t.check(memory.files.get(DOC) === WORDS, "nothing in the buffer");
      // The held batch dropped (the frame gone); the panel's page loaded again: the draft put back, saved, taken away.
      host.held.splice(0);
      host.hold = false;
      const sinceReload = await logLength(t);
      await t.page.evaluate(() => window.mockHost.reload("d"));
      const again = await waitRaw(t, "d", ["ready", "problem"], sinceReload, { timeout: 20_000 });
      const back = await until(t, () => memory.files.get(DOC).includes("关之前打的字。"), 10_000);
      const reframe = await frameOf(t, "d");
      const note = await reframe.evaluate(() => document.querySelector(".embed-note")?.innerText ?? "");
      const gone = await until(t, async () => (await draftOf(made)) === null, 6000);
      t.check(again?.type === "ready" && back && (memory.files.get(DOC).match(/关之前打的字。/g) ?? []).length === 1 && note.length > 0 && gone, "loaded again: the draft put back once, saved, said, the draft taken away", JSON.stringify({ back, note, gone }));
      // Nothing left: closeReady applied, it may close.
      const sinceClose = await logLength(t);
      await say(t, "d", "prepareClose", { reason: "close" }, { id: "close-2" });
      const done = await waitRaw(t, "d", "closeReady", sinceClose, { re: "close-2", timeout: 8000 });
      t.check(done?.canClose === true && ["applied", "nothing"].includes(done.state), "nothing left: it may close", JSON.stringify(done));
    } finally {
      await host.stop();
    }
  });
}

// ---------- embedReopenDraft ----------

const OTHER = "docs/other.md";
export async function embedReopenDraft(t) {
  await withMemory(t, "embedReopenDraft", { [DOC]: WORDS, [OTHER]: WORDS }, async ({ memory }) => {
    // The host refusing the save: the card, the draft.
    await reopenKeeps(t, memory, { slot: "f", doc: DOC, serving: { refuse: "busy-host" }, words: "宿主拒收时打的字。" });
    // The host not answering it: its time out (SAVE_TIMEOUT), sent again and again, the draft.
    await reopenKeeps(t, memory, { slot: "h", doc: OTHER, serving: { hold: true }, words: "宿主不回音时打的字。", wait: 45_000 });
  });
}
// Doc `doc`'s panel in slot `slot`, its saves served as `serving` says (serve's options), `words` typed and kept as the draft; the
// host's open again, then its prepareClose: the words never nowhere.
async function reopenKeeps(t, memory, { slot, doc, serving, words, wait = 8000 }) {
  await memory.put(doc);
  const made = await bufferPanel(memory, { doc });
  const { frame } = await openRaw(t, slot, made);
  const host = serve(t, slot, memory, doc, serving);
  try {
    await caretAfter(t, frame, "第二段");
    await t.page.keyboard.type(words);
    const drafted = await until(t, async () => Boolean((await draftOf(made))?.text?.includes(words)), wait);
    t.check(drafted, `${slot}: stuck, the reader's words in the panel's draft`);
    let since = await logLength(t);
    await say(t, slot, "open", { mode: "edit", place: { view: "source", line: 1, top: 0 } }, { id: `${slot}-again` });
    const again = await waitRaw(t, slot, ["ready", "problem"], since, { re: `${slot}-again`, timeout: 8000 });
    await t.sleep(1200);
    const kept = await draftOf(made);
    const shown = await docOf(frame);
    t.check(again?.type === "ready" && Boolean(kept?.text?.includes(words)) && shown.split(words).length === 2, `${slot}: opened again, the draft kept, the reader's words once in the editor`, JSON.stringify({ again: again?.type, kept: Boolean(kept), shown: shown.slice(0, 60) }));
    since = await logLength(t);
    await say(t, slot, "prepareClose", { reason: "close" }, { id: `${slot}-close` });
    const ready = await waitRaw(t, slot, "closeReady", since, { re: `${slot}-close`, timeout: 8000 });
    const draft = await draftOf(made);
    const inDraft = Boolean(draft?.text?.includes(words));
    const handed = ready?.canClose === false && typeof ready.receipt?.text === "string" && ready.receipt.text.includes(words);
    t.check(ready !== null && (inDraft || handed) && (!ready.canClose || inDraft) && !memory.files.get(doc).includes(words), `${slot}: asked to close, the words in the draft or handed back, never nowhere`, JSON.stringify({ state: ready?.state, canClose: ready?.canClose, stored: ready?.receipt?.stored, text: Boolean(ready?.receipt?.text), inDraft }));
  } finally {
    await host.stop();
  }
}

export const EMBED_EDIT_PROTOCOL = PROTOCOL;
