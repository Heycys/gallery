import fs from "node:fs/promises";
import path from "node:path";
import { startMockHost } from "../../fixtures/embed-host/host.mjs";

// A file Gallery opens in a host's panel (docs/folders.md "A file in the embed"; the multi-host plan's 3.4, 3.6 and 3.7, H14): the
// mock host (tests/fixtures/embed-host/host.mjs) grants an absolute path of a file in no registered folder (opened by itself), its
// panel's source view in a raw slot opened in mode edit; its saves the Gallery transport's (the panel's own edit route, the
// DocumentService's commit), nothing of the host's played here but its messages:
//   embedFileEdit        ready in mode edit; typed: saved said (written, of the file, its edits), the words in the file, dirty no
//                        more (written); the panel's picture in the light and the dark (GALLERY_TEST_SHOTS).
//   embedFileAgent       an Agent writes the file while the reader types: a line added at its end merged under the reader's words
//                        (no card, both in the file and on the surface); the line the reader is changing written by the Agent too:
//                        the card, the Agent's words in the file, the reader's on the surface, nothing written over either.
//   embedFileTwoPanels   two panels of the file: the first writes it, the second ready read only with its note (现在由别的窗口编辑…),
//                        its save refused not-writer; the host hands writing over (v2/writer): the second edits and writes, the first
//                        read only, said so (pictures of the note).
//   embedFileHandOverEarly writing handed to the second before the host opens it (its page loaded, its stream open, its editor not
//                        up): opened in mode edit it is ready in mode edit, editable, no note of another window's, and writes the file.
//   embedFileConflict    the reader's line written by the Agent before the batch: the card with both sides' words (你的版本, 文件里的版本),
//                        conflict said of the file's version; 保留我的: the reader's line, the Agent's other line kept; again and 用对方的:
//                        the file's words shown, the reader's kept as the panel's draft (pictures of the card).

const PROTOCOL = "gallery/embed";
const HELLO = { versions: [2], features: ["quote", "save", "actions", "links"], container: { transport: "frame", storage: "session", keys: [], clipboard: true } };
const WORDS = "# 周报\n\n第一段：本周上线了导出。\n\n第二段：下周修冲突卡片。\n\n```js\nconst answer = 42;\n```\n";
const SHOTS = process.env.GALLERY_TEST_SHOTS ?? "";

async function withFile(t, name, words, use) {
  const folder = path.join(t.root, "host-files");
  await fs.mkdir(folder, { recursive: true });
  const file = path.join(folder, `${name}.md`);
  await fs.writeFile(file, words);
  const host = await startMockHost({ gallery: { port: t.port, data: path.join(t.root, "data") } });
  try {
    const v2 = await host.v2(`宿主 ${name}`);
    await t.page.goto(`${host.origin}/`, { waitUntil: "load" });
    const granted = await v2.grant({ workspace: "w", doc: { provider: "file", path: file }, actions: ["view", "quote", "edit"], origin: host.origin });
    if (granted.status !== 201) throw new Error(`a grant: ${granted.status} ${JSON.stringify(granted.json)}`);
    const panel = async (view = "source") => {
      const made = await v2.panel({ grant: granted.json.grant.id, view });
      if (made.status !== 201) throw new Error(`a panel: ${made.status} ${JSON.stringify(made.json)}`);
      return made.json;
    };
    await use({ host, v2, file, grant: granted.json.grant, panel, read: () => fs.readFile(file, "utf8") });
  } finally {
    await host.close();
  }
}
const logLength = (t) => t.page.evaluate(() => window.mockHost.log.length);
const frameOf = async (t, slot) => (await t.page.$(`iframe[title="${slot}"]`))?.contentFrame() ?? null;
const waitRaw = (t, slot, types, since, { timeout = 5000 } = {}) => t.page.evaluate((slot, types, since, timeout) => window.mockHost.waitFor((message) => message.slot === slot && message.raw && types.includes(message.type), { since, timeout }), slot, [types].flat(), since, timeout).then((found) => found?.data ?? null);
const rawSince = (t, slot, since) => t.page.evaluate((slot, since) => window.mockHost.log.slice(since).filter((message) => message.slot === slot && message.raw).map((message) => message.data), slot, since);
const say = (t, slot, type, fields = {}, options = {}) => t.page.evaluate((slot, type, fields, options) => window.mockHost.v2(slot, type, fields, options), slot, type, fields, options);
async function until(t, ready, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await t.sleep(40)) if (await ready()) return true;
  return Boolean(await ready());
}
async function openRaw(t, slot, made, { mode = "edit" } = {}) {
  const since = await logLength(t);
  await t.page.evaluate((slot, made, raw) => window.mockHost.open(slot, made, { raw }), slot, made, { hello: HELLO, port: false, open: { mode } });
  const said = await waitRaw(t, slot, ["ready", "problem"], since, { timeout: 20_000 });
  return { said, frame: await frameOf(t, slot), since };
}
const docOf = (frame) => frame.evaluate(() => [...document.querySelectorAll(".cm-content > .cm-line")].map((line) => line.textContent).join("\n"));
async function caretAfter(t, frame, words) {
  const line = await frame.evaluateHandle((words) => [...document.querySelectorAll(".cm-content > .cm-line")].find((each) => each.textContent.startsWith(words)) ?? null, words);
  const element = line.asElement();
  if (!element) throw new Error(`no line ${words}`);
  await element.click();
  await t.page.keyboard.press("End");
}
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
const noteOf = (frame) => frame.evaluate(() => document.querySelector(".embed-note-text")?.textContent ?? "");
const editable = (frame) => frame.evaluate(() => document.querySelector(".cm-content")?.getAttribute("aria-readonly") === "false");

// ---------- embedFileEdit ----------

export async function embedFileEdit(t) {
  await withFile(t, "embedFileEdit", WORDS, async ({ panel, read }) => {
    const made = await panel();
    const policy = (await fetch(made.address)).headers.get("content-security-policy") ?? "";
    t.check(/connect-src 'self'/.test(policy), "a file's panel: its policy fetches of its own origin", policy);
    const { said, frame } = await openRaw(t, "f", made);
    t.check(said?.type === "ready" && said.mode === "edit" && said.actions?.edit === true && said.doc?.provider === "file" && /^h:[0-9a-f]{16}$/.test(said.doc?.version ?? ""), "ready in mode edit, its doc the file's, its version the DocumentService's", JSON.stringify(said));
    const since = await logLength(t);
    await caretAfter(t, frame, "第一段");
    await t.page.keyboard.type("还加了分屏。");
    const saved = await waitRaw(t, "f", "saved", since, { timeout: 10_000 });
    t.check(saved?.state === "written" && saved.where === "file" && /^h:[0-9a-f]{16}$/.test(saved.version ?? "") && saved.editGen >= 1, "saved said: written, of the file", JSON.stringify(saved));
    t.check(await until(t, async () => (await read()).includes("第一段：本周上线了导出。还加了分屏。")), "the words in the file", (await read()).slice(0, 60));
    const clean = await until(t, async () => (await rawSince(t, "f", since)).filter((message) => message.type === "dirty").at(-1)?.dirty === false, 5000);
    const last = (await rawSince(t, "f", since)).filter((message) => message.type === "dirty").at(-1);
    t.check(clean && last.state === "written", "dirty no more once written", JSON.stringify(last));
    t.check((await docOf(frame)) === (await read()).replace(/\n$/, "").split("\n").join("\n") || (await docOf(frame)) === (await read()), "the surface the file's words", JSON.stringify(await docOf(frame)).slice(0, 80));
    await shots(t, "f", "embed-file-edit");
  });
}

// ---------- embedFileAgent ----------

export async function embedFileAgent(t) {
  await withFile(t, "embedFileAgent", WORDS, async ({ panel, read, file }) => {
    const { said, frame } = await openRaw(t, "a", await panel());
    t.check(said?.mode === "edit", "ready in mode edit", JSON.stringify(said));
    // The Agent appends while the reader types: merged, no card.
    await caretAfter(t, frame, "第一段");
    await t.page.keyboard.type("读者");
    await fs.appendFile(file, "\nAgent 追加的一行。\n");
    await t.page.keyboard.type("在打字。");
    const merged = await until(t, async () => {
      const now = await read();
      return now.includes("第一段：本周上线了导出。读者在打字。") && now.includes("Agent 追加的一行。");
    }, 15_000);
    const shown = await docOf(frame);
    const card = await frame.evaluate(() => Boolean(document.querySelector(".embed-text-cards")));
    t.check(merged && shown.includes("Agent 追加的一行。") && shown.includes("读者在打字。") && !card, "an append while the reader types: both in the file and on the surface, no card", JSON.stringify({ merged, file: (await read()).slice(-60), card }));
    t.check(((await read()).match(/读者在打字。/g) ?? []).length === 1 && ((await read()).match(/Agent 追加的一行。/g) ?? []).length === 1, "each once");

    // The Agent changes the line the reader is changing, the reader's batch not written yet: the card, nothing written over.
    await caretAfter(t, frame, "第二段");
    const now = await read();
    await t.page.keyboard.type("读者改第二段");
    await fs.writeFile(file, now.replace("第二段：下周修冲突卡片。", "第二段：Agent 改了这一行。"));
    const carded = await until(t, () => frame.evaluate(() => Boolean(document.querySelector('[data-et-card="changed"]'))), 15_000);
    const after = await read();
    t.check(carded, "the same line changed by both: the card", await frame.evaluate(() => document.querySelector(".embed-text-cards")?.innerText ?? "none"));
    t.check(after.includes("第二段：Agent 改了这一行。") && !after.includes("读者改第二段") && (await docOf(frame)).includes("读者改第二段"), "nothing written over: the Agent's words in the file, the reader's on the surface", JSON.stringify({ after: after.slice(-80) }));
  });
}

// ---------- embedFileTwoPanels ----------

export async function embedFileTwoPanels(t) {
  await withFile(t, "embedFileTwoPanels", WORDS, async ({ v2, panel, read }) => {
    const first = await panel();
    const second = await panel();
    const a = await openRaw(t, "a", first);
    const b = await openRaw(t, "b", second);
    t.check(a.said?.mode === "edit" && b.said?.mode === "read", "the first panel writes, the second ready read only", JSON.stringify({ a: a.said?.mode, b: b.said?.mode }));
    t.check(await until(t, async () => (await noteOf(b.frame)).includes("别的窗口"), 5000) && !(await editable(b.frame)), "the second says so, its surface read only", await noteOf(b.frame));
    await shots(t, "b", "embed-file-not-writer");
    // Its save asked all the same (a page of the host's that types into it): refused, not-writer.
    const refused = await b.frame.evaluate(async () => {
      const config = JSON.parse(document.getElementById("gallery-embed").textContent);
      const answer = await fetch(`${config.base}edit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: config.gallery.version, request: "two-panels-1", base: "0".repeat(16), units: [{ start: 0, end: 0, text: "x" }] }) });
      return { status: answer.status, json: await answer.json() };
    });
    t.check(refused.status === 409 && refused.json.reason === "not-writer", "a save of the second refused: not-writer", JSON.stringify(refused));
    let since = await logLength(t);
    await caretAfter(t, a.frame, "第一段");
    await t.page.keyboard.type("甲写的。");
    t.check((await waitRaw(t, "a", "saved", since, { timeout: 10_000 }))?.state === "written", "the first writes");
    // Handed over: the second writes, the first reads.
    const handed = await v2.ask("writer", { panel: second.panel });
    t.check(handed.status === 200 && handed.json.writer === second.panel && handed.json.was === first.panel, "writing handed to the second", JSON.stringify(handed.json));
    t.check(await until(t, () => editable(b.frame), 5000), "the second editable now");
    t.check(await until(t, async () => !(await noteOf(b.frame)).includes("别的窗口"), 5000), "its note of another window's writing gone", await noteOf(b.frame));
    t.check(await until(t, async () => !(await editable(a.frame)) && (await noteOf(a.frame)).includes("别的窗口"), 5000), "the first read only, said so", await noteOf(a.frame));
    since = await logLength(t);
    await until(t, async () => (await docOf(b.frame)).includes("甲写的。"), 8000);
    await caretAfter(t, b.frame, "第二段");
    await t.page.keyboard.type("乙写的。");
    t.check((await waitRaw(t, "b", "saved", since, { timeout: 10_000 }))?.state === "written" && (await until(t, async () => (await read()).includes("乙写的。"))), "the second writes the file", (await read()).slice(0, 80));
    t.check(((await read()).match(/甲写的。/g) ?? []).length === 1, "the first's words once");
    await shots(t, "a", "embed-file-handed");
  });
}

// ---------- embedFileHandOverEarly ----------

export async function embedFileHandOverEarly(t) {
  await withFile(t, "embedFileHandOverEarly", WORDS, async ({ v2, panel, read }) => {
    const first = await panel();
    const second = await panel();
    const a = await openRaw(t, "a", first);
    t.check(a.said?.mode === "edit", "the first panel writes", JSON.stringify(a.said));
    // The second's page loaded (served as not the writer, its hello said, its stream open), the host not opening it yet.
    let since = await logLength(t);
    await t.page.evaluate((made, raw) => window.mockHost.open("b", made, { raw }), second, { hello: HELLO, port: false, open: null });
    t.check(Boolean(await waitRaw(t, "b", "hello", since, { timeout: 20_000 })), "the second's page said hello");
    await t.sleep(1200);
    // Writing handed to it before it is opened (an SDK's 在这里编辑 of a new view), then opened in mode edit.
    const handed = await v2.ask("writer", { panel: second.panel });
    t.check(handed.status === 200 && handed.json.writer === second.panel, "writing handed to the second", JSON.stringify(handed.json));
    t.check(await until(t, async () => !(await editable(a.frame)), 5000), "the first read only");
    await t.sleep(500);
    since = await logLength(t);
    await say(t, "b", "open", { mode: "edit" }, { id: "o-b" });
    const said = await waitRaw(t, "b", ["ready", "problem"], since, { timeout: 20_000 });
    const b = await frameOf(t, "b");
    t.check(said?.type === "ready" && said.mode === "edit", "the second ready in mode edit: the writing handed to it before its editor was up kept", JSON.stringify(said));
    t.check(await until(t, () => editable(b), 5000), "the second editable");
    t.check(!(await noteOf(b)).includes("别的窗口"), "no note of another window's writing on the second", await noteOf(b));
    since = await logLength(t);
    await caretAfter(t, b, "第二段");
    await t.page.keyboard.type("乙先写的。");
    t.check((await waitRaw(t, "b", "saved", since, { timeout: 10_000 }))?.state === "written" && (await until(t, async () => (await read()).includes("乙先写的。"))), "the second writes the file", (await read()).slice(0, 80));
  });
}

// ---------- embedFileConflict ----------

export async function embedFileConflict(t) {
  await withFile(t, "embedFileConflict", WORDS, async ({ panel, read, file }) => {
    const made = await panel();
    const { said, frame } = await openRaw(t, "c", made);
    t.check(said?.mode === "edit", "ready in mode edit", JSON.stringify(said));
    let since = await logLength(t);
    await caretAfter(t, frame, "第一段");
    // The Agent's write of the same line first, the reader's typing a moment after (its batch of the version before).
    const theirs = WORDS.replace("第一段：本周上线了导出。", "第一段：本周上线了导出和打印。");
    await t.page.keyboard.type("读者加的。");
    await fs.writeFile(file, theirs);
    const conflict = await waitRaw(t, "c", "conflict", since, { timeout: 15_000 });
    t.check(/^h:[0-9a-f]{16}$/.test(conflict?.theirs?.version ?? "") && Array.isArray(conflict?.actions), "the conflict said, of the file's version", JSON.stringify(conflict));
    const cardWords = await frame.evaluate(() => document.querySelector(".embed-text-cards")?.innerText ?? "");
    t.check(cardWords.includes("第一段：本周上线了导出。读者加的。") && cardWords.includes("第一段：本周上线了导出和打印。") && cardWords.includes("文件里的版本"), "its card: both sides' words, the file's named so", cardWords);
    t.check((await read()) === theirs && (await docOf(frame)).includes("读者加的。"), "nothing of the reader's over the Agent's, the reader's words in the editor");
    const dirty = (await rawSince(t, "c", since)).filter((message) => message.type === "dirty").at(-1);
    t.check(dirty?.dirty === true && dirty.state === "conflict", "dirty: the conflict", JSON.stringify(dirty));
    await shots(t, "c", "embed-file-conflict");
    // 保留我的: the reader's line, the Agent's other line kept.
    const other = theirs.replace("第二段：下周修冲突卡片。", "第二段：下周修冲突卡片和草稿。");
    await fs.writeFile(file, other);
    await t.sleep(400);
    await frame.click('[data-et-act="keep-mine"]');
    const kept = await until(t, async () => (await read()).includes("读者加的。"), 10_000);
    const now = await read();
    t.check(kept && now.includes("第一段：本周上线了导出。读者加的。") && now.includes("第二段：下周修冲突卡片和草稿。") && !now.includes("导出和打印"), "保留我的: the reader's line, the Agent's other line kept", now);
    // Again, and 用对方的: the file's words shown, the reader's kept as the panel's draft.
    since = await logLength(t);
    await caretAfter(t, frame, "第二段");
    await t.page.keyboard.type("再改一次。");
    await fs.writeFile(file, now.replace("第二段：下周修冲突卡片和草稿。", "第二段：Agent 又改了这一行。"));
    t.check(await until(t, () => frame.evaluate(() => Boolean(document.querySelector('[data-et-card="changed"]'))), 15_000), "the card again");
    await frame.click('[data-et-act="take-theirs"]');
    const taken = await until(t, async () => (await docOf(frame)).includes("Agent 又改了这一行") && !(await docOf(frame)).includes("再改一次"), 8000);
    const draft = await (await fetch(`${made.address}draft`)).json().catch(() => null);
    t.check(taken && (await read()).includes("Agent 又改了这一行") && String(draft?.draft?.text ?? "").includes("再改一次。"), "用对方的: the file's words shown, the reader's kept as the draft", JSON.stringify({ taken, draft: String(draft?.draft?.text ?? "").slice(0, 80) }));
  });
}

// ---------- embedApplyCopy ----------

// 编辑副本 and 应用到工作区 on a snapshot's page (docs/folders.md "Applying a snapshot"; the multi-host plan's 3.4, D21, H15): the mock
// host's snapshot of a document in a raw slot, read only, the bar of its two ways; 编辑副本: the action said, the host's copy a
// buffer of the snapshot's words (the SDK's copyToBuffer) edited in a panel of its own, its save the buffer's, the snapshot's bytes
// as they were; 应用到工作区: the action said, the host binds a file of its own (applyToFile) and loads the panel's page of the card,
// the file's path and the line diff on it; the file written by an Agent meanwhile: 应用 writes nothing, the card shows the diff
// of the file's words now and asks again; 应用 again: saved versioned (of the workspace), the file the snapshot's words, its
// version before among the file's history, the snapshot's bytes as they were.
export async function embedApplyCopy(t) {
  const { createHostClient } = await import("../../../src/embed/host.mjs");
  const { bundleOf } = await import("../../fixtures/embed-host/host.mjs");
  const folder = path.join(t.root, "host-files");
  await fs.mkdir(folder, { recursive: true });
  const file = path.join(folder, "report.md");
  const FILE = "# 周报\n\n第一段：本周上线了导出。\n\n第二段：下周修冲突卡片。\n\n第三段：别的事。\n";
  const SNAP = "# 周报\n\n第一段：本周上线了导出和分屏。\n\n新加的一段：交付给评审。\n\n第二段：下周修冲突卡片。\n\n第三段：别的事。\n";
  const AGENT = "Agent 刚追加的一行。";
  await fs.writeFile(file, FILE);
  const host = await startMockHost({ gallery: { port: t.port, data: path.join(t.root, "data") } });
  try {
    const v2 = await host.v2("宿主 embedApplyCopy");
    const client = createHostClient({ url: `http://127.0.0.1:${t.port}`, key: v2.key });
    await t.page.goto(`${host.origin}/`, { waitUntil: "load" });
    const bundle = bundleOf({ id: "delivered-1", path: "docs/report.md", source: SNAP });
    const kept = await v2.push(bundle);
    t.check(kept.status === 201, "the snapshot handed in", JSON.stringify(kept.json));
    const snapshot = kept.json.snapshot;
    const granted = await v2.grant({ workspace: "w", doc: { provider: "snapshot", id: snapshot }, actions: ["view", "quote"], origin: host.origin });
    const made = (await v2.panel({ grant: granted.json.grant.id, view: "rendered" })).json;
    const { said, frame } = await openRaw(t, "s", made, { mode: "read" });
    t.check(said?.type === "ready" && said.mode === "read" && said.actions?.edit?.no === "read-only-source" && JSON.stringify(said.actions.edit.actions) === JSON.stringify(["copy", "apply"]), "a snapshot: read only, its ways copy and apply", JSON.stringify(said?.actions?.edit));
    const barOf = (frame) => frame.evaluate(() => [...document.querySelectorAll(".embed-bar .embed-way")].map((button) => button.textContent));
    t.check(await until(t, async () => JSON.stringify(await barOf(frame)) === JSON.stringify(["编辑副本", "应用到工作区"])), "the bar of the two on the snapshot's page", JSON.stringify(await barOf(frame)));
    await shots(t, "s", "embed-apply-bar");

    // 编辑副本: the action; the host's copy a buffer of the snapshot's words, edited in a panel of its own.
    let since = await logLength(t);
    await frame.click('.embed-bar [data-way="copy"]');
    const copyAsked = await waitRaw(t, "s", "action", since);
    t.check(copyAsked?.name === "copy" && copyAsked.doc?.provider === "snapshot" && copyAsked.doc.id === snapshot, "编辑副本: the action copy of the snapshot", JSON.stringify(copyAsked));
    const copy = await client.copyToBuffer({ snapshot, id: "copy-1", path: "docs/report.md", text: SNAP, version: "copy-v1", workspace: "w", origin: host.origin });
    t.check(copy.ok === true && copy.buffer === "copy-1" && typeof copy.address === "string", "copyToBuffer: a buffer, its grant and its panel", JSON.stringify(copy));
    const opened = await openRaw(t, "c", copy, { mode: "edit" });
    t.check(opened.said?.type === "ready" && opened.said.mode === "edit" && opened.said.doc?.provider === "buffer", "the copy: a buffer's panel, editing", JSON.stringify(opened.said));
    since = await logLength(t);
    await caretAfter(t, opened.frame, "第三段");
    await t.page.keyboard.type("副本里的改动。");
    const save = await waitRaw(t, "c", "save", since, { timeout: 10_000 });
    t.check(save?.plan?.kind === "units" && save.plan.edits.some((edit) => edit.text.includes("副本里的改动")), "the copy's save: the buffer's, of its edits", JSON.stringify(save?.plan));
    const edited = [...save.plan.edits].sort((a, b) => b.start - a.start).reduce((out, { start, end, text }) => out.slice(0, start) + text + out.slice(end), SNAP);
    const put = await client.buffer({ action: "update", id: "copy-1", path: "docs/report.md", version: "copy-v2", text: edited, resourcesFrom: snapshot });
    await say(t, "c", "receipt", { re: save.id, state: "applied", version: put.version ?? "copy-v2", sha256: put.sha256 }, { gen: save.gen });
    const fresh = async () => {
      const again = (await v2.panel({ grant: granted.json.grant.id, view: "source" })).json;
      const page = await (await fetch(again.address)).text();
      const data = JSON.parse(/<script type="application\/json" id="gallery-embed">([\s\S]*?)<\/script>/.exec(page)[1]);
      await v2.dispose(again.panel);
      return data;
    };
    let shown = await fresh();
    t.check(shown.md === SNAP && shown.doc.sha256 === bundle.artifact.sha256 && (await read(file)) === FILE, "the copy edited: the snapshot's bytes as they were, the file untouched", JSON.stringify({ sha: shown.doc.sha256 }));

    // 应用到工作区: the action; the host binds its file and loads the card.
    since = await logLength(t);
    await frame.click('.embed-bar [data-way="apply"]');
    const applyAsked = await waitRaw(t, "s", "action", since);
    t.check(applyAsked?.name === "apply" && applyAsked.doc?.id === snapshot, "应用到工作区: the action apply", JSON.stringify(applyAsked));
    const bound = await client.applyToFile({ panel: made.panel, path: file, workspace: "w", origin: host.origin });
    t.check(bound.ok === true && /\/apply$/.test(bound.address ?? "") && bound.path === "report.md" && bound.format === "markdown", "applyToFile: the file granted (view, commit) and bound, the card's address", JSON.stringify(bound));
    const card = await openRaw(t, "s", { ...made, address: bound.address }, { mode: "read" });
    const cardOf = (frame) => frame.evaluate(() => {
      const root = document.querySelector(".embed-apply");
      return root ? { path: root.querySelector(".embed-apply-path code")?.textContent ?? "", rows: [...root.querySelectorAll(".embed-apply-row")].map((row) => [row.dataset.kind, row.querySelector(".embed-apply-text")?.textContent ?? row.textContent]), said: root.querySelector(".embed-apply-said")?.textContent ?? "", buttons: [...root.querySelectorAll(".embed-apply-foot button")].map((button) => button.textContent) } : null;
    });
    t.check(await until(t, async () => Boolean(await cardOf(card.frame))), "the card on the panel's page");
    let shownCard = await cardOf(card.frame);
    const kinds = (rows, kind) => rows.filter((row) => row[0] === kind).map((row) => row[1]);
    t.check(shownCard.path === "report.md" && JSON.stringify(kinds(shownCard.rows, "del")) === JSON.stringify(["第一段：本周上线了导出。"]) && JSON.stringify(kinds(shownCard.rows, "add")) === JSON.stringify(["第一段：本周上线了导出和分屏。", " ", "新加的一段：交付给评审。"]) && JSON.stringify(shownCard.buttons) === JSON.stringify(["取消", "应用"]), "the card: the file's path, the line diff, 取消 and 应用", JSON.stringify(shownCard));
    await shots(t, "s", "embed-apply-card");
    t.check((await read(file)) === FILE, "nothing written before the reader confirms");

    // An Agent writes the file meanwhile: 应用 writes nothing, the card shows the diff again.
    await fs.writeFile(file, `${FILE}\n${AGENT}\n`);
    await card.frame.click('.embed-apply [data-apply-act="apply"]');
    t.check(await until(t, async () => /又改过/.test((await cardOf(card.frame))?.said ?? "")), "changed since the card showed it: said so", JSON.stringify(await cardOf(card.frame)));
    shownCard = await cardOf(card.frame);
    t.check(kinds(shownCard.rows, "del").includes(AGENT) && (await read(file)) === `${FILE}\n${AGENT}\n`, "the diff of the file's words now, nothing written over the Agent's", JSON.stringify(kinds(shownCard.rows, "del")));
    await shots(t, "s", "embed-apply-changed");

    // 应用 again: saved versioned, the file the snapshot's words, its version before in its history, the snapshot as it was.
    since = await logLength(t);
    await card.frame.click('.embed-apply [data-apply-act="apply"]');
    const saved = await waitRaw(t, "s", "saved", since, { timeout: 10_000 });
    t.check(saved?.state === "versioned" && saved.where === "workspace" && /^h:[0-9a-f]{16}$/.test(saved.version ?? ""), "saved: versioned, of the workspace, its version the DocumentService's", JSON.stringify(saved));
    t.check((await read(file)) === SNAP, "the file is the snapshot's words", (await read(file)).slice(0, 80));
    t.check(await until(t, async () => !(await cardOf(card.frame))), "the card gone");
    t.check(await until(t, async () => /已写进/.test(await noteOf(card.frame))), "its note: where it was written", await noteOf(card.frame));
    const history = await historyHolding(path.join(t.root, "data"), AGENT);
    t.check(history.length > 0, "the file's version before among its history (the Agent's line in it)", JSON.stringify(history.slice(0, 3)));
    shown = await fresh();
    t.check(shown.md === SNAP && shown.doc.sha256 === bundle.artifact.sha256 && (await v2.push(bundle)).json.added === false, "the snapshot's bytes as they were", JSON.stringify({ sha: shown.doc.sha256 }));
  } finally {
    await host.close();
  }
}
const read = (file) => fs.readFile(file, "utf8");
// The files under `root` whose words hold `words` (a version kept in a document's history).
async function historyHolding(root, words) {
  const found = [];
  const walk = async (folder) => {
    for (const entry of await fs.readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const at = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(at);
      else if (entry.isFile() && /histor|version/i.test(at) && (await fs.readFile(at, "utf8").catch(() => "")).includes(words)) found.push(path.relative(root, at));
    }
  };
  await walk(root);
  return found;
}
