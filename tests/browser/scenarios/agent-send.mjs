// agentSend: 发送给 Agent… in the workbench's list of 批注 (0.5.2; docs/workbench.md "Annotations", "Sending notes to an Agent"), with the
// fake Agent tool of every test environment (GALLERY_AGENTS=fake, src/server/agents/fake.mjs) described by a file the scenario writes
// (GALLERY_AGENT_FAKE, read again at each call) and logging what it was sent: never a real Claude Code or Codex.
// - A row's ··· has 发送给 Agent… above 复制这一条给 Agent, the list's foot 发送给 Agent… · N 条 above 复制批注.
// - First send of the document: the dialog asks for the tool (Gallery's menu card, no native select; its buttons without a border) and a
//   session: one a row, its title, its folder, when, 正在运行; the one whose working folder holds the document first though another is newer.
//   Chosen, it shows the notes to send, the row's alone checked; 发送: the fake gets that one note's words; the row says 发送中 at once,
//   then where the delivery stands as the list asks every 2 s, at last 这一轮结束了 (never 已完成), and a toast says the turn ended.
// - Second send: the binding used at once (the dialog opens on the notes); the foot's 发送给 Agent… with every open one checked, a lost one
//   flagged (找不到原来的位置, and a line over the list counting it), two left checked: the fake gets those two, the delivery lists them.
// - The document moved since it was bound (agent.json's fileAt another path): said from where to where, the button 仍然发送, which sends.
// - The session's working folder changed (another one in the fake's list): only 重新选择会话, which goes back to the sessions; another
//   chosen (one that loses the first send): the delivery 结果未知 once the service's rounds found none; its ··· 查一下现在的状态 (the tool has
//   none yet, said), 重发 (the tool is idempotent: sent again, the same id, then done), 复制会话 ID (the session's id on the clipboard).
// - 解除绑定: the sessions again, the binding gone on the server.
// - No tool usable: each tool's reason, and 复制批注 (the note's words on the clipboard).
// - Split: a send from the right pane's list goes with the right pane's document and its notes, the left one's untouched.
// GALLERY_AGENT_SEND_SHOTS=<folder>: pictures, light and dark, of the sessions, the notes (a lost one flagged), the move said, the rows'
// states and no tool usable.
import fs from "node:fs/promises";
import path from "node:path";
import { galleryPair } from "./split-view-bound.mjs";
import { move } from "./split-view-nav.mjs";

const say = (value) => JSON.stringify(value);
const SHOTS = process.env.GALLERY_AGENT_SEND_SHOTS ?? "";
async function shoot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const value of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
    await t.sleep(400);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${value}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
}
const AGENTS = "/src/workbench/app/workspace/agents.ts";

// The list's rows: { text, detail } each, and its foot's actions ({ label, kbd }).
const listNow = (t) => t.page.evaluate(() => {
  const list = document.querySelector(".annot-list");
  if (!list) return null;
  return {
    rows: [...list.querySelectorAll(".menu-scroll .menu-item")].map((node) => ({ text: node.querySelector(".mi-line:not(.mi-detail)")?.textContent ?? node.querySelector(".mi-label")?.textContent ?? "", detail: node.querySelector(".mi-detail")?.textContent ?? "" })),
    actions: [...list.querySelectorAll(":scope > .menu-item")].map((node) => ({ label: node.querySelector(".mi-label")?.textContent ?? "", kbd: node.querySelector(".mi-kbd")?.textContent ?? "", off: node.classList.contains("off") })),
  };
});
const detailOf = async (t, words) => (await listNow(t))?.rows.find((row) => row.text.includes(words))?.detail ?? null;
const subLabels = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu-sub .mi-label")].map((node) => node.textContent));
const chooseSub = (t, label) => t.page.evaluate((label) => {
  const node = [...document.querySelectorAll(".menu-sub .menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === label);
  node?.click();
  return Boolean(node);
}, label);
// The dialog: its phase (loading, choose, send), what it shows.
const dialog = (t) => t.page.evaluate(() => {
  const node = document.querySelector(".ag-dialog");
  if (!node) return null;
  return {
    phase: node.dataset.phase,
    tool: node.querySelector(".ag-select")?.textContent ?? "",
    sessions: [...node.querySelectorAll(".ag-session")].map((each) => ({ id: each.dataset.session, title: each.querySelector(".ag-session-title")?.textContent ?? "", path: each.querySelector(".ag-path")?.textContent ?? "", tip: each.querySelector(".ag-path")?.dataset.tip ?? "", when: each.querySelector(".ag-when")?.textContent ?? "", running: Boolean(each.querySelector(".ag-badge")) })),
    bound: node.querySelector(".ag-bound")?.textContent ?? "",
    notes: [...node.querySelectorAll(".ag-note")].map((each) => ({ id: each.dataset.note, on: each.getAttribute("aria-checked") === "true", flag: each.querySelector(".ag-flag")?.textContent ?? "" })),
    notices: [...node.querySelectorAll(".ag-notice")].map((each) => ({ reason: each.dataset.reason ?? "", flagged: each.dataset.flagged ?? "", text: each.textContent })),
    why: [...node.querySelectorAll(".ag-why li")].map((each) => each.textContent),
    buttons: [...node.querySelectorAll(".ag-actions button")].map((each) => each.textContent),
    error: node.querySelector(".ag-error")?.textContent ?? "",
  };
});
// A press on `selector` once it is there.
async function clickWhen(t, selector) {
  await t.page.waitForSelector(selector, { visible: true, timeout: 8000 });
  await t.page.click(selector);
}
const press = (t, selector, words = "") => t.page.evaluate(({ selector, words }) => {
  const node = [...document.querySelectorAll(selector)].find((each) => each.textContent.includes(words));
  node?.click();
  return Boolean(node);
}, { selector, words });
const toasts = (t) => t.page.evaluate(() => [...document.querySelectorAll(".toast")].map((node) => node.textContent).join(" | "));
const catchCopies = (t) => t.page.evaluate(() => {
  window.__copied = null;
  navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType("text/plain")).text(); };
  navigator.clipboard.writeText = async (text) => { window.__copied = text; };
});
const copiedNow = (t) => t.page.evaluate(() => window.__copied);
// What the server keeps of document `fileId` (its binding, its deliveries), asked through the workbench's own client.
const stateOf = (t, fileId) => t.page.evaluate(async (module, fileId) => (await import(module)).agentState(fileId), AGENTS, fileId);
// What the fake was sent: the log's "received" lines.
const receivedIn = async (log) => (await fs.readFile(log, "utf8").catch(() => "")).split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((entry) => entry.event === "received");

export async function agentSend(t, { openHome, waitFor, clickAt, noteRowMore, noteListRow, writeNotes, copyDocument, entryOf }) {
  const source = await t.read();
  const first = /<p data-block-id="([a-z0-9]{8})">这份页面集中展示/.exec(source)?.[1];
  const second = /<p data-block-id="([a-z0-9]{8})">Agent 先理解/.exec(source)?.[1];
  t.check(Boolean(first && second), "the sample's two paragraphs");
  if (!first || !second) return;
  const when = "2026-12-20T10:00:00.000Z";
  const note = (id, block, quote, text) => ({ id, created: when, updated: when, text, status: "open", anchor: { kind: "text", blocks: [block], quote, prefix: "", suffix: "" } });
  await writeNotes(t, { v: 1, items: [
    note("agnt0001", first, "这份页面集中展示", "第一条"),
    note("agnt0002", second, "再选择能够准确表达关系的组件", "第二条"),
    note("agnt0003", second, "Agent 先理解材料", "第三条"),
    note("agnt0004", first, "这几个字从来不在文档里", "第四条"),
  ] });
  const fileId = await t.fileId("sample");
  const elsewhere = path.join(t.root, "elsewhere");
  await fs.mkdir(elsewhere, { recursive: true });
  const fake = path.join(t.root, "agent-fake.json");
  const log = path.join(t.root, "agent-fake.log");
  const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
  const sessions = (nearCwd = t.studio) => [
    { id: "sess-near", title: "改方案的会话", cwd: nearCwd, updatedAt: ago(30), active: true, behavior: { steps: [["accepted", 1500], ["running", 1500], ["done", 1500]] } },
    { id: "sess-far", title: "别的项目", cwd: elsewhere, updatedAt: ago(2), active: false },
    { id: "sess-lose", title: "丢了第一次的会话", cwd: t.studio, updatedAt: ago(60), active: false, behavior: "lose" },
  ];
  const writeFake = (more = {}) => fs.writeFile(fake, JSON.stringify({ listsSessions: true, reportsCwd: true, receipts: "query", idempotent: true, log, sessions: sessions(), ...more }));
  await writeFake();
  const doneOf = (id) => waitFor(t, async () => (await stateOf(t, fileId)).deliveries?.find((each) => each.id === id)?.state === "done", 15000);
  const openList = async () => {
    if (!(await t.page.$(".annot-list"))) await clickAt(t, ".annot-btn");
    return waitFor(t, async () => (await listNow(t))?.rows.length === 4, 5000);
  };
  const closeList = async () => {
    if (await t.page.$(".annot-list")) await t.page.evaluate(() => document.querySelector(".annot-btn")?.click());
    await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".annot-list")), 3000);
  };
  // A row's ··· › 发送给 Agent…: the dialog, past its loading.
  const sendFromRow = async (words) => {
    await openList();
    await noteRowMore(t, words);
    t.check(await waitFor(t, async () => (await subLabels(t)).includes("发送给 Agent…"), 3000) && await chooseSub(t, "发送给 Agent…"), `${words}: its ··· has 发送给 Agent…`, say(await subLabels(t)));
    return waitFor(t, async () => ["choose", "send"].includes((await dialog(t))?.phase), 8000);
  };

  try {
    await t.restart({ env: { GALLERY_AGENT_FAKE: fake, GALLERY_TEST_AGENT_WAIT: "700" } });
    await t.page.setViewport({ width: 1280, height: 900 });
    await openHome(t);
    await catchCopies(t);

    // The entries: the foot's 发送给 Agent… counting the open ones, above 复制批注; a row's ··· with it above 复制这一条给 Agent.
    t.check(await openList(), "the list's four rows", say(await listNow(t)));
    const foot = (await listNow(t)).actions.map((each) => `${each.label}${each.kbd ? ` · ${each.kbd}` : ""}`).join(" | ");
    t.check(foot === "发送给 Agent… · 4 条 | 复制批注 · 4 条 | 全部删除", "the foot: 发送给 Agent… · 4 条, 复制批注 · 4 条, 全部删除", foot);
    await noteRowMore(t, "第一条");
    t.check(await waitFor(t, async () => say(await subLabels(t)) === say(["标为已完成", "发送给 Agent…", "复制这一条给 Agent", "删除这条批注"]), 3000), "a row's ···: 标为已完成, 发送给 Agent…, 复制这一条给 Agent, 删除这条批注", say(await subLabels(t)));
    await chooseSub(t, "发送给 Agent…");

    // First send: the tool and the sessions.
    t.check(await waitFor(t, async () => (await dialog(t))?.phase === "choose" && (await dialog(t)).sessions.length === 3, 8000), "unbound: the dialog asks for a session, three listed", say(await dialog(t)));
    t.check(!(await t.page.$(".annot-list")), "the list closed under it");
    let shown = await dialog(t);
    t.check(shown.tool.trim() === "Fake Agent", "the tool: the fake one", shown.tool);
    t.check(shown.sessions[0].id === "sess-near" && shown.sessions[1].id === "sess-lose" && shown.sessions[2].id === "sess-far", "the sessions whose folder holds the document first (the newer one elsewhere last)", say(shown.sessions));
    const near = shown.sessions[0];
    t.check(near.title === "改方案的会话" && near.tip === t.studio && near.path.length > 0 && /今天|昨天/.test(near.when) && near.running, "a session's row: its title, its folder (whole in the tip), when, 正在运行", say(near));
    t.check(!shown.sessions[2].running, "a session not running: no badge");
    await shoot(t, "1-sessions");
    const flat = await t.page.evaluate(() => ({
      selects: document.querySelectorAll(".ag-dialog select").length,
      borders: [...document.querySelectorAll(".ag-dialog button, .ag-select")].map((node) => getComputedStyle(node).borderTopWidth).filter((width) => width !== "0px"),
    }));
    t.check(flat.selects === 0 && flat.borders.length === 0, "no native select, no button with a border", say(flat));
    // The tool's menu: Gallery's own card, over the dialog.
    await clickWhen(t, ".ag-select");
    const menu = await waitFor(t, () => t.page.evaluate(() => {
      const item = [...document.querySelectorAll(".menu.ag-menu .menu-item")].find((node) => node.textContent.includes("Fake Agent"));
      if (!item) return false;
      const box = item.getBoundingClientRect();
      return item.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    }), 3000);
    t.check(menu, "the tool's menu: a menu card over the dialog, Fake Agent in it");
    await press(t, ".menu.ag-menu .menu-item", "Fake Agent");
    await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".menu.ag-menu")), 2000);
    t.check(Boolean(await dialog(t)), "the dialog still open after the menu");
    await clickWhen(t, '.ag-session[data-session="sess-near"]');
    t.check(await waitFor(t, async () => (await dialog(t))?.phase === "send", 5000), "chosen: the notes to send", say(await dialog(t)));
    shown = await dialog(t);
    t.check(shown.bound.includes("Fake Agent") && shown.bound.includes("改方案的会话") && shown.bound.includes("换一个") && shown.bound.includes("解除绑定"), "the session bound: the tool, its title, 换一个, 解除绑定", shown.bound);
    t.check(shown.notes.map((each) => each.id).sort().join() === "agnt0001,agnt0002,agnt0003,agnt0004" && say(shown.notes.filter((each) => each.on).map((each) => each.id)) === say(["agnt0001"]), "the open notes listed, the row's alone checked", say(shown.notes));
    t.check(shown.notes.find((each) => each.id === "agnt0004")?.flag === "找不到原来的位置" && !shown.notices.some((each) => each.flagged), "the lost one flagged on its row; unchecked, no line over the list", say(shown));
    t.check(say(shown.buttons) === say(["复制", "取消", "发送"]), "the buttons: 复制, 取消, 发送", say(shown.buttons));
    t.check((await stateOf(t, fileId)).binding?.sessionId === "sess-near", "the server keeps the binding");
    await clickWhen(t, ".ag-send");
    t.check(await waitFor(t, async () => !(await dialog(t)), 6000), "发送: the dialog closes", say(await dialog(t)));
    t.check(await waitFor(t, async () => (await receivedIn(log)).length === 1, 6000), "the fake got one send");
    let got = await receivedIn(log);
    t.check(got[0].sessionId === "sess-near" && got[0].text.includes("第一条") && !got[0].text.includes("第二条"), "to the session chosen, that note's words alone", say(got[0]).slice(0, 400));
    // Where it stands, in the row's small line.
    await openList();
    const seen = [];
    await waitFor(t, async () => {
      const detail = (await detailOf(t, "第一条")) ?? "";
      const word = detail.split(" · ")[0];
      if (word && seen.at(-1) !== word) seen.push(word);
      return word === "这一轮结束了";
    }, 15000);
    t.check(seen[0] === "发送中" && seen.at(-1) === "这一轮结束了" && seen.some((word) => word === "已送达" || word === "处理中"), "the row: 发送中, then where it stands, at last 这一轮结束了", say(seen));
    t.check(!seen.includes("已完成"), "never 已完成", say(seen));
    t.check(await waitFor(t, async () => (await toasts(t)).includes("Agent 这一轮结束了"), 4000), "a toast: the turn ended", await toasts(t));
    t.check(!(await detailOf(t, "第二条")).startsWith("发送中"), "a note not sent: no state", await detailOf(t, "第二条"));
    await closeList();

    // Second send: the binding at once.
    t.check(await sendFromRow("第二条"), "the dialog again");
    shown = await dialog(t);
    t.check(shown.phase === "send" && shown.bound.includes("改方案的会话"), "bound: straight to the notes", say(shown));
    t.check(say(shown.notes.filter((each) => each.on).map((each) => each.id)) === say(["agnt0002"]), "that row's alone checked", say(shown.notes));
    await clickWhen(t, ".ag-send");
    t.check(await waitFor(t, async () => (await receivedIn(log)).length === 2, 6000), "the fake got a second send");
    got = await receivedIn(log);
    t.check(got[1].text.includes("第二条") && !got[1].text.includes("第一条"), "that note's words", got[1].text.slice(0, 300));
    let deliveries = (await stateOf(t, fileId)).deliveries;
    t.check(await doneOf(deliveries.at(-1).id), "its turn ended");

    // The foot's 发送给 Agent…: every open one checked, the lost one flagged and counted; two left checked.
    await openList();
    await noteListRow(t, "发送给 Agent…");
    t.check(await waitFor(t, async () => (await dialog(t))?.phase === "send", 8000), "the foot's: the dialog on the notes");
    shown = await dialog(t);
    t.check(shown.notes.length === 4 && shown.notes.every((each) => each.on), "every open one checked", say(shown.notes));
    t.check(shown.notices.some((each) => each.flagged === "1" && each.text.includes("有 1 条的原文改过")), "a line over the list: one changed, check it", say(shown.notices));
    await shoot(t, "2-notes");
    await clickWhen(t, '.ag-note[data-note="agnt0003"]');
    await clickWhen(t, '.ag-note[data-note="agnt0004"]');
    t.check(await waitFor(t, async () => { const now = await dialog(t); return now.notes.filter((each) => each.on).length === 2 && !now.notices.some((each) => each.flagged); }, 2000), "two unchecked: the lost one's line gone", say(await dialog(t)));
    await clickWhen(t, ".ag-send");
    t.check(await waitFor(t, async () => (await receivedIn(log)).length === 3, 6000), "the fake got a third send");
    got = await receivedIn(log);
    t.check(got[2].text.includes("第一条") && got[2].text.includes("第二条") && !got[2].text.includes("第三条") && !got[2].text.includes("第四条"), "the two checked, nothing else", got[2].text.slice(0, 500));
    deliveries = (await stateOf(t, fileId)).deliveries;
    t.check(say(deliveries.at(-1).notes) === say(["agnt0001", "agnt0002"]), "the delivery lists those two", say(deliveries.at(-1).notes));
    t.check(await doneOf(deliveries.at(-1).id), "its turn ended");

    // The document moved since it was bound: said, 仍然发送.
    const agentFile = t.statePath("agent", "sample");
    const kept = JSON.parse(await fs.readFile(agentFile, "utf8"));
    const was = kept.binding.fileAt.relativePath;
    await fs.writeFile(agentFile, JSON.stringify({ ...kept, binding: { ...kept.binding, fileAt: { ...kept.binding.fileAt, relativePath: `旧的位置/${was}` } } }));
    t.check(await sendFromRow("第一条"), "the dialog after the move");
    t.check(await waitFor(t, async () => (await dialog(t))?.notices.some((each) => each.reason === "moved"), 5000), "the move said", say(await dialog(t)));
    shown = await dialog(t);
    const moved = shown.notices.find((each) => each.reason === "moved").text;
    t.check(moved.includes("挪到了") && moved.includes("旧的位置") && moved.includes(was.split("/").at(-1)), "from where to where", moved);
    t.check(shown.buttons.at(-1) === "仍然发送", "the button: 仍然发送", say(shown.buttons));
    await shoot(t, "3-moved");
    await clickWhen(t, ".ag-send");
    t.check(await waitFor(t, async () => (await receivedIn(log)).length === 4 && !(await dialog(t)), 6000), "仍然发送: sent, the dialog closed", say(await dialog(t)));
    deliveries = (await stateOf(t, fileId)).deliveries;
    t.check(await doneOf(deliveries.at(-1).id), "its turn ended");

    // The session's folder another: only 重新选择会话.
    await fs.writeFile(fake, JSON.stringify({ listsSessions: true, reportsCwd: true, receipts: "query", idempotent: true, log, sessions: sessions(elsewhere) }));
    t.check(await sendFromRow("第一条"), "the dialog with the session's folder changed");
    t.check(await waitFor(t, async () => (await dialog(t))?.notices.some((each) => each.reason === "session"), 5000), "said: the session is not there or its folder changed", say(await dialog(t)));
    shown = await dialog(t);
    t.check(shown.buttons.at(-1) === "重新选择会话" && !(await t.page.$(".ag-send")), "no 发送: 重新选择会话", say(shown.buttons));
    // (the fake's file written back before the sessions are asked for: never read half written)
    await writeFake();
    await press(t, ".ag-actions button", "重新选择会话");
    t.check(await waitFor(t, async () => (await dialog(t))?.phase === "choose", 3000), "back to the sessions", say(await dialog(t)));
    t.check(await waitFor(t, async () => (await dialog(t))?.sessions.length === 3, 5000), "the sessions listed again", say(await dialog(t)));
    await clickWhen(t, '.ag-session[data-session="sess-lose"]');
    t.check(await waitFor(t, async () => (await dialog(t))?.phase === "send" && (await dialog(t)).bound.includes("丢了第一次的会话"), 5000), "another session bound", say(await dialog(t)));
    await clickWhen(t, ".ag-send");
    t.check(await waitFor(t, async () => !(await dialog(t)), 6000), "sent");
    deliveries = (await stateOf(t, fileId)).deliveries;
    const lost = deliveries.at(-1);
    t.check(lost.sessionId === "sess-lose", "to that session", say(lost));
    // The send lost: the service's rounds find none, 结果未知.
    await openList();
    t.check(await waitFor(t, async () => ((await detailOf(t, "第一条")) ?? "").startsWith("结果未知"), 15000), "the row: 结果未知", await detailOf(t, "第一条"));
    await shoot(t, "4-rows");
    await noteRowMore(t, "第一条");
    t.check(await waitFor(t, async () => say(await subLabels(t)) === say(["标为已完成", "发送给 Agent…", "复制这一条给 Agent", "查一下现在的状态", "重发", "复制会话 ID", "删除这条批注"]), 3000), "its ···: 查一下现在的状态, 重发, 复制会话 ID", say(await subLabels(t)));
    await chooseSub(t, "查一下现在的状态");
    t.check(await waitFor(t, async () => (await toasts(t)).includes("工具那边还没有这次投递：现在是“结果未知”"), 5000), "查一下现在的状态: the tool has none yet, said", await toasts(t));
    await openList();
    await noteRowMore(t, "第一条");
    await waitFor(t, async () => (await subLabels(t)).includes("重发"), 3000);
    await chooseSub(t, "重发");
    t.check(await waitFor(t, async () => (await receivedIn(log)).some((entry) => entry.delivery === lost.id && entry.attempt === 2), 6000), "重发: the same delivery sent again", say(await receivedIn(log)).slice(-300));
    t.check(await doneOf(lost.id), "and its turn ended");
    t.check((await receivedIn(log)).filter((entry) => entry.delivery === lost.id).length === 1 && (await receivedIn(log)).find((entry) => entry.delivery === lost.id).text.includes("第一条"), "the words the first send had (that one lost, never arrived)");
    await openList();
    await noteRowMore(t, "第一条");
    await waitFor(t, async () => (await subLabels(t)).includes("复制会话 ID"), 3000);
    await catchCopies(t);
    await chooseSub(t, "复制会话 ID");
    t.check(await waitFor(t, async () => (await copiedNow(t)) === "sess-lose", 3000), "复制会话 ID: the session's id", String(await copiedNow(t)));

    // 解除绑定: the sessions again, nothing bound.
    t.check(await sendFromRow("第二条"), "the dialog to unbind");
    await press(t, ".ag-bound button", "解除绑定");
    t.check(await waitFor(t, async () => (await dialog(t))?.phase === "choose", 3000), "解除绑定: the sessions", say(await dialog(t)));
    t.check((await stateOf(t, fileId)).binding === null, "nothing bound on the server");
    await t.page.keyboard.press("Escape");
    t.check(await waitFor(t, async () => !(await dialog(t)), 3000), "Esc closes the dialog");

    // No tool usable: the reason, 复制批注.
    await writeFake({ available: false });
    t.check(await sendFromRow("第三条"), "the dialog with no tool usable");
    t.check(await waitFor(t, async () => (await dialog(t))?.why.length === 1, 5000), "each tool's reason", say(await dialog(t)));
    shown = await dialog(t);
    t.check(shown.why[0].includes("Fake Agent") && shown.why[0].includes("测试用的假 Agent 设成了不可用"), "the fake's reason", shown.why[0]);
    t.check(say(shown.buttons) === say(["取消", "复制批注"]), "取消, 复制批注", say(shown.buttons));
    await shoot(t, "5-no-tool");
    await catchCopies(t);
    await press(t, ".ag-actions button", "复制批注");
    t.check(await waitFor(t, async () => ((await copiedNow(t)) ?? "").includes("第三条") && !(await dialog(t)), 5000), "复制批注: that note's words copied, the dialog closed", String(await copiedNow(t)).slice(0, 300));
    t.check(!(await copiedNow(t)).includes("第一条"), "only that one");

    // Split: the right pane's send, its document's notes.
    await writeFake();
    const sentBefore = (await stateOf(t, fileId)).deliveries.length;
    const pair = await galleryPair(t, { openHome, waitFor, copyDocument, entryOf });
    if (!pair) return;
    await writeNotes(t, { v: 1, items: [note("right001", first, "这份页面集中展示", "右边的那一条")] }, "other");
    await move(t, "focusPane", "b");
    await t.sleep(300);
    await clickAt(t, '.report-pane[data-pane="b"] .annot-btn');
    t.check(await waitFor(t, async () => (await listNow(t))?.rows.some((row) => row.text === "右边的那一条"), 6000), "the right pane's list", say(await listNow(t)));
    await noteRowMore(t, "右边的那一条");
    await waitFor(t, async () => (await subLabels(t)).includes("发送给 Agent…"), 3000);
    await chooseSub(t, "发送给 Agent…");
    t.check(await waitFor(t, async () => (await dialog(t))?.phase === "choose" && (await dialog(t)).sessions.length === 3, 8000), "its document unbound: the sessions", say(await dialog(t)));
    await clickWhen(t, '.ag-session[data-session="sess-near"]');
    await waitFor(t, async () => (await dialog(t))?.phase === "send", 5000);
    t.check(say((await dialog(t)).notes.map((each) => each.id)) === say(["right001"]), "the right document's note", say(await dialog(t)));
    const count = (await receivedIn(log)).length;
    await clickWhen(t, ".ag-send");
    t.check(await waitFor(t, async () => (await receivedIn(log)).length === count + 1, 6000), "sent");
    const right = (await receivedIn(log)).at(-1);
    t.check(right.text.includes("右边的那一条") && !right.text.includes("第一条"), "the right document's words", right.text.slice(0, 300));
    const other = await stateOf(t, pair.ids.other);
    t.check(other.deliveries?.length === 1 && say(other.deliveries[0].notes) === say(["right001"]), "the delivery kept with the right document", say(other.deliveries));
    t.check((await stateOf(t, fileId)).deliveries.length === sentBefore, "the left document's as they were");
  } finally {
    await t.restart();
  }
}
