import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { choose, docRow, open, pressIn, viewer } from "./folder-data.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// A block of cells pasted on a CSV's grid (MF-14, docs/folders.md "Pasting a block"; D6 of
// the multi-format work, the user's: "一次粘贴算撤销和重做的一步。全部成功才写，任何一格写不了（编码表示不了、
// 行冲突）就整次不写并标出那些格。上限 10,000 格或新增 4 MiB。"): Ctrl+V on a framed cell, a block of three rows and two
// columns of what Excel copies (a comma in a cell, a quoted line break), its last row past the file's last: one request,
// every other byte as it was (a BOM, CRLF, a quoted cell kept quoted), the row put after the last; Ctrl+Z the whole of it
// back byte for byte, Ctrl+Shift+Z again; one cell pasted as typed (folderDataPaste); a GBK file and a character it has no
// bytes for: nothing written, that cell marked in the error's fill, one line said, Esc takes the mark away; 10,001 cells
// and a block wider than the columns left refused at once, nothing asked of the server (folderDataPasteRefused); sorted,
// the rows the block lands on as they show written in the file's own rows, a block past the last row refused while
// sorted (folderDataPasteSorted); a 1 GB CSV, a longer paste copied with the page's pill telling how far, undone byte for
// byte (folderDataPasteLarge: its own, the file in the run's temp folder, deleted after; the disk's room looked at first).
// GALLERY_TEST_SHOTS=<folder> keeps each look in light and dark.

const SHOTS = process.env.GALLERY_TEST_SHOTS || null;
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
const BOM = String.fromCharCode(0xfeff);
const cellText = (frame, place, col) => frame.evaluate((place, col) => document.querySelector(`.dv-row[data-place="${place}"] .dv-cell[data-col="${col}"]`)?.textContent ?? null, place, col);
const cursorAt = (frame) => frame.evaluate(() => {
  const cell = document.querySelector(".dv-cell[data-cursor]");
  return cell ? `${cell.closest(".dv-row").dataset.place}:${cell.dataset.col}` : null;
});
const rowCount = (frame) => frame.evaluate(() => document.querySelectorAll(".dv-row:not(.wait)").length);
// A cell framed with no field open: pressed (its field), Esc (given up, the cell still framed).
async function frameCell(t, waitFor, frame, place, col) {
  await pressIn(t, frame, `.dv-row[data-place="${place}"] .dv-cell[data-col="${col}"]`, { dx: 12 });
  await waitFor(t, () => frame.evaluate(() => Boolean(document.activeElement?.closest?.(".dv-edit, .dv-card"))), 3000);
  await t.page.keyboard.press("Escape");
  return waitFor(t, async () => (await cursorAt(frame)) === `${place}:${col}` && (await frame.evaluate(() => !document.querySelector(".dv-editor, .dv-card"))), 3000);
}
// Ctrl+V of `text` (the clipboard's text/plain) where the focus is; whether the focus was the table's.
const pasteText = (frame, text) => frame.evaluate((text) => {
  const transfer = new DataTransfer();
  transfer.setData("text/plain", text);
  const target = document.activeElement ?? document.body;
  const inTable = Boolean(target.closest?.(".dv-scroll"));
  target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  return inTable;
}, text);
// The page's requests to the folder's data routes from now on, by route ("data-paste", "data-edit"), and their answers.
function requestsOf(t) {
  const seen = [];
  const listen = (response) => {
    const url = response.url();
    if (response.request().method() !== "POST" || !/\/__gallery\/folder\/data-(paste|edit)\b/.test(url)) return;
    const route = url.includes("data-paste") ? "data-paste" : "data-edit";
    seen.push(response.json().then((answer) => ({ route, ok: Boolean(answer?.ok), reason: answer?.reason ?? null }), () => ({ route, ok: false, reason: `status ${response.status()}` })));
  };
  t.page.on("response", listen);
  return {
    count: () => seen.length,
    answers: () => Promise.all(seen),
    stop: () => t.page.off("response", listen),
  };
}
const toastSays = (t, words) => t.page.evaluate((words) => [...document.querySelectorAll(".toast")].some((node) => node.textContent.includes(words)), words);
const toastText = (t) => t.page.evaluate(() => [...document.querySelectorAll(".toast.show")].map((node) => node.textContent).join(" | "));
const saved = (t) => t.page.evaluate(() => document.querySelector(".topbar .session-badge")?.textContent === "已保存");
async function keys(t, ...names) {
  for (const name of names.slice(0, -1)) await t.page.keyboard.down(name);
  await t.page.keyboard.press(names.at(-1));
  for (const name of names.slice(0, -1).reverse()) await t.page.keyboard.up(name);
}
// The workbench and the viewer in `scheme` (the page's own theme and the system's).
async function scheme(t, frame, value) {
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: value ?? "" }]);
  if (value) {
    await t.page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), value);
    await frame.evaluate((value) => { document.documentElement.dataset.theme = value; }, value);
  } else {
    await t.page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
    await frame.evaluate(() => { delete document.documentElement.dataset.theme; });
  }
  await new Promise((resolve) => setTimeout(resolve, 250));
}
// The workbench's window as a picture into GALLERY_TEST_SHOTS (nothing without it).
async function shot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}
// The pill's words as they came (an observer in the viewer's page: the copy is over in a second).
const recordPill = (frame) => frame.evaluate(() => {
  window.__pastePills = [];
  const note = () => {
    const pill = document.querySelector(".dv-paste-status");
    const text = pill?.textContent ?? "";
    if (text && window.__pastePills.at(-1) !== text) window.__pastePills.push(text);
  };
  new MutationObserver(note).observe(document.body, { childList: true, subtree: true, characterData: true });
});
const pillsOf = (frame) => frame.evaluate(() => window.__pastePills ?? []);

export async function folderDataPaste(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "paste");
  const file = path.join(root, "stock.csv");
  const before = `${BOM}名称,数量,备注\r\n苹果,3,\r\n梨,4,"甜, 脆"\r\n桃,5,\r\n`;
  await write(file, before);
  const folder = { root, id: null };
  const frame = await open(t, helpers, folder, "stock.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  t.check(await frameCell(t, waitFor, frame, 1, 1), "梨's 数量 framed, no field open", await cursorAt(frame));
  const requests = requestsOf(t);
  // What Excel copies: rows by CRLF, cells by tabs, a cell of a line break quoted.
  const inTable = await pasteText(frame, '40\t新的, 备注\r\n50\t多\r\n60\t"两\n行"\r\n');
  t.check(inTable, "the focus on the table");
  const pasted = `${BOM}名称,数量,备注\r\n苹果,3,\r\n梨,40,"新的, 备注"\r\n桃,50,多\r\n,60,"两\n行"\r\n`;
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === pasted, 6000), "the block written: the mark, CRLF, the quoted cell kept quoted, the row past the last put after it, its first cell empty", JSON.stringify(await fs.readFile(file, "utf8")));
  await waitFor(t, () => requests.count() >= 1, 3000);
  const answers = await requests.answers();
  t.check(answers.length === 1 && answers[0].route === "data-paste" && answers[0].ok, "one request, the paste's", JSON.stringify(answers));
  t.check(await waitFor(t, async () => (await rowCount(frame)) === 4 && (await cellText(frame, 1, 1)) === "40" && (await cellText(frame, 2, 2)) === "多" && (await cellText(frame, 3, 1)) === "60", 4000), "on the page: the cells pasted, the row put after the last", JSON.stringify([await cellText(frame, 1, 1), await cellText(frame, 3, 1), await rowCount(frame)]));
  t.check(await waitFor(t, () => saved(t), 3000), "the top bar: 已保存");
  for (const value of ["light", "dark"]) {
    await scheme(t, frame, value);
    await shot(t, `paste-success-${value}`);
  }
  await scheme(t, frame, null);
  // Ctrl+Z: the whole paste back in one step, byte for byte; Ctrl+Shift+Z: again.
  await frame.evaluate(() => document.querySelector(".dv-scroll").focus());
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === before, 6000), "Ctrl+Z: the whole paste undone in one step, the file byte for byte as it was", JSON.stringify(await fs.readFile(file, "utf8")));
  t.check(await waitFor(t, async () => (await rowCount(frame)) === 3 && (await cellText(frame, 1, 1)) === "4" && (await cellText(frame, 1, 2)) === "甜, 脆", 4000), "on the page: the row put after the last gone, the cells as they were");
  await keys(t, "Control", "Shift", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === pasted, 6000), "Ctrl+Shift+Z: the paste again", JSON.stringify(await fs.readFile(file, "utf8")));
  t.check(await waitFor(t, async () => (await rowCount(frame)) === 4 && (await cellText(frame, 3, 1)) === "60", 4000), "on the page again");
  // One cell: as if typed there (one edit, one step).
  t.check(await frameCell(t, waitFor, frame, 0, 2), "苹果's 备注 framed");
  const edits = requests.count();
  await pasteText(frame, "七");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === pasted.replace("苹果,3,\r\n", "苹果,3,七\r\n"), 5000), "one cell pasted: written as typed");
  await waitFor(t, () => requests.count() > edits, 3000);
  t.check((await requests.answers()).slice(edits).every((answer) => answer.route === "data-edit" && answer.ok), "one cell goes as an edit");
  await frame.evaluate(() => document.querySelector(".dv-scroll").focus());
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === pasted, 5000), "Ctrl+Z: that cell alone undone");
  requests.stop();
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderDataPasteRefused(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "paste-refused");
  const file = path.join(root, "gbk.csv");
  // 名称,价格 / 苹果,3 / 梨,4 in GBK.
  const before = Buffer.from([0xc3, 0xfb, 0xb3, 0xc6, 0x2c, 0xbc, 0xdb, 0xb8, 0xf1, 0x0d, 0x0a, 0xc6, 0xbb, 0xb9, 0xfb, 0x2c, 0x33, 0x0d, 0x0a, 0xc0, 0xe6, 0x2c, 0x34, 0x0d, 0x0a]);
  await write(file, before);
  const folder = { root, id: null };
  const frame = await open(t, helpers, folder, "gbk.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  t.check((await cellText(frame, 0, 0)) === "苹果", "read as GBK", await cellText(frame, 0, 0));
  t.check(await frameCell(t, waitFor, frame, 0, 0), "苹果 framed");
  const requests = requestsOf(t);
  // A character GBK has no bytes for, in one cell of four: none written, that one marked.
  await pasteText(frame, "香蕉\t6\r\n桃\t😀\r\n");
  t.check(await waitFor(t, () => toastSays(t, "有 1 格写不进文件"), 6000), "said in one line: how many, why", await toastText(t));
  t.check(await toastSays(t, "这次粘贴什么都没有写入"), "and that nothing was written");
  t.check((await fs.readFile(file)).equals(before), "the file byte for byte as it was");
  t.check(await waitFor(t, () => frame.evaluate(() => {
    const marked = [...document.querySelectorAll(".dv-cell[data-paste-bad]")].map((cell) => `${cell.closest(".dv-row").dataset.place}:${cell.dataset.col}`);
    return marked.join() === "1:1";
  }), 3000), "that cell marked, no other", await frame.evaluate(() => [...document.querySelectorAll(".dv-cell[data-paste-bad]")].length));
  const look = await frame.evaluate(() => {
    const bad = document.querySelector('.dv-row[data-place="1"] .dv-cell[data-col="1"]');
    const other = document.querySelector('.dv-row[data-place="1"] .dv-cell[data-col="0"]');
    const style = getComputedStyle(bad);
    return { fill: style.backgroundColor, other: getComputedStyle(other).backgroundColor, border: style.borderTopWidth === getComputedStyle(other).borderTopWidth, shadow: style.boxShadow };
  });
  t.check(look.fill !== look.other && look.fill !== "rgba(0, 0, 0, 0)" && look.border && look.shadow === "none", "marked in the error's fill, flat: no line or ring of its own", JSON.stringify(look));
  t.check((await cellText(frame, 0, 0)) === "苹果" && (await cellText(frame, 1, 0)) === "梨", "the page: nothing drawn as written");
  for (const value of ["light", "dark"]) {
    await scheme(t, frame, value);
    await shot(t, `paste-refused-${value}`);
  }
  await scheme(t, frame, null);
  await frame.evaluate(() => document.querySelector(".dv-scroll").focus());
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-cell[data-paste-bad]")), 2000), "Esc: the mark gone");
  // The same block a character GBK has: written whole.
  await frameCell(t, waitFor, frame, 0, 0);
  await pasteText(frame, "香蕉\t6\r\n桃\t5\r\n");
  t.check(await waitFor(t, async () => (await fs.readFile(file)).equals(Buffer.concat([before.subarray(0, 11), Buffer.from([0xcf, 0xe3, 0xbd, 0xb6, 0x2c, 0x36, 0x0d, 0x0a, 0xcc, 0xd2, 0x2c, 0x35, 0x0d, 0x0a])])), 6000), "a block GBK can spell: written in GBK", (await fs.readFile(file)).toString("hex"));
  const written = await fs.readFile(file);
  // 10,001 cells; a block wider than the columns from here: refused at once, nothing asked of the server.
  const asked = requests.count();
  await frameCell(t, waitFor, frame, 0, 0);
  await pasteText(frame, `${Array.from({ length: 5001 }, (_, at) => `${at}\t${at}`).join("\r\n")}\r\n`);
  t.check(await waitFor(t, () => toastSays(t, "一次最多粘贴"), 4000), "10,002 cells: over the limit, said", await toastText(t));
  await frameCell(t, waitFor, frame, 0, 1);
  await pasteText(frame, "a\tb\r\n");
  t.check(await waitFor(t, () => toastSays(t, "从这一格往右只有"), 4000), "past the last column: said", await toastText(t));
  await new Promise((resolve) => setTimeout(resolve, 400));
  t.check(requests.count() === asked && (await fs.readFile(file)).equals(written), "neither asked the server; the file as it was");
  requests.stop();
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderDataPasteSorted(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "paste-sorted");
  const file = path.join(root, "scores.csv");
  const rows = Array.from({ length: 12 }, (_, at) => [`k${at + 1}`, (at * 5) % 12]);
  const before = `name,score\n${rows.map(([name, score]) => `${name},${score}`).join("\n")}\n`;
  await write(file, before);
  const folder = { root, id: null };
  const frame = await open(t, helpers, folder, "scores.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  await frame.evaluate(() => document.querySelector('.dv-th[data-col="1"]').click());
  await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".ge-pop-row, .popover .menu-item").length > 0), 4000);
  await choose(frame, "降序");
  t.check(await waitFor(t, async () => (await cellText(frame, 0, 1)) === "11" && (await cellText(frame, 1, 1)) === "10", 8000), "sorted by score, descending", await cellText(frame, 0, 1));
  const top = [await cellText(frame, 0, 0), await cellText(frame, 1, 0), await cellText(frame, 2, 0)];
  t.check(await frameCell(t, waitFor, frame, 0, 0), "the first row shown framed");
  await pasteText(frame, "甲\n乙\n丙\n");
  const meant = before.replace(`\n${top[0]},11\n`, "\n甲,11\n").replace(`\n${top[1]},10\n`, "\n乙,10\n").replace(`\n${top[2]},9\n`, "\n丙,9\n");
  t.check(meant !== before && (await waitFor(t, async () => (await fs.readFile(file, "utf8")) === meant, 6000)), "the rows as they show written: each in its own row of the file", JSON.stringify([top, (await fs.readFile(file, "utf8")).split("\n").filter((line) => /[甲乙丙]/.test(line))]));
  t.check(await waitFor(t, async () => (await cellText(frame, 0, 0)) === "甲" && (await cellText(frame, 2, 0)) === "丙", 4000), "on the page, still sorted");
  // Past the last row while sorted: refused, said.
  t.check(await frameCell(t, waitFor, frame, 11, 0), "the last row shown framed");
  await pasteText(frame, "x\ny\n");
  t.check(await waitFor(t, () => toastSays(t, "排序、筛选或搜索时"), 4000), "past the last row while sorted: refused, said", await toastText(t));
  t.check((await fs.readFile(file, "utf8")) === meant, "nothing written");
  await frame.evaluate(() => document.querySelector(".dv-scroll").focus());
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === before, 6000), "Ctrl+Z: the paste undone, byte for byte");
  t.check(t.takeErrors().length === 0, "no page error");
}

// The sha256 of a file, read as a stream.
const hashFile = (file) => new Promise((resolve, reject) => {
  const hash = createHash("sha256");
  createReadStream(file, { highWaterMark: 4 << 20 }).on("data", (chunk) => hash.update(chunk)).on("end", () => resolve(hash.digest("hex"))).on("error", reject);
});
async function headOf(file, bytes = 400) {
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}

export async function folderDataPasteLarge(t, helpers) {
  const { openHome, waitFor, workbenchPost } = helpers;
  const megabytes = Number(process.env.GALLERY_TEST_BIG_MB || 1024);
  const root = path.join(t.root, "paste-big");
  await fs.mkdir(root, { recursive: true });
  // The disk's room first: the file, the copy a write makes, and room to spare.
  const disk = await fs.statfs(root);
  const free = disk.bavail * disk.bsize;
  const needed = (megabytes * 2 + 2048) * 1048576;
  if (free < needed) {
    t.check(false, `room on the disk for a ${megabytes} MB file and its copy: ${Math.floor(free / 1048576)} MB free, ${Math.floor(needed / 1048576)} MB wanted`);
    return;
  }
  const file = path.join(root, "big.csv");
  const header = "id,city,amount,note\n";
  const line = (at) => `${at},${["上海", "北京", "广州"][at % 3]},${(at * 37) % 1000}.5,note ${at}`;
  const hash = createHash("sha256");
  const handle = await fs.open(file, "w");
  try {
    let written = (await handle.write(header)).bytesWritten;
    hash.update(header);
    for (let at = 1; written < megabytes * 1048576; at += 20000) {
      const block = Buffer.from(Array.from({ length: 20000 }, (_, step) => line(at + step)).join("\n") + "\n");
      written += (await handle.write(block)).bytesWritten;
      hash.update(block);
    }
  } finally {
    await handle.close();
  }
  const sum = hash.digest("hex");
  const head = await headOf(file);
  const folder = { root, id: null };
  try {
    await openHome(t);
    t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "registered");
    await openHome(t);
    await t.page.waitForSelector(docRow(folder, "big.csv"), { timeout: 10000 });
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "big.csv"));
    const frame = await viewer(t, waitFor, folder, 20000);
    t.check(Boolean(frame), "opened");
    if (!frame) return;
    const requests = requestsOf(t);
    let pastes = 0;
    for (const value of ["light", "dark"]) {
      await scheme(t, frame, value);
      t.check(await frameCell(t, waitFor, frame, pastes * 2, 3), `${value}: a note framed`);
      await recordPill(frame);
      // Longer words: the file copied whole, its progress on the pill.
      await pasteText(frame, `很长很长的备注 ${value} 甲\n很长很长的备注 ${value} 乙\n`);
      pastes++;
      let shotTaken = false;
      const done = await waitFor(t, async () => {
        if (!shotTaken && SHOTS && (await pillsOf(frame)).some((text) => text.startsWith("正在写入文件"))) {
          shotTaken = true;
          await shot(t, `paste-progress-${value}`);
        }
        return requests.count() >= pastes;
      }, 120000);
      const answers = await requests.answers();
      t.check(done && answers.at(-1)?.ok, `${value}: the paste written`, JSON.stringify(answers));
      const pills = await pillsOf(frame);
      console.log(`  folderDataPasteLarge (${value}): a ${megabytes} MB CSV, the pill said ${JSON.stringify(pills)}`);
      t.check(pills.some((text) => /^正在写入文件… \d+%$/.test(text)), `${value}: the pill told how far the write had gone`, JSON.stringify(pills));
      t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-paste-status")), 4000), `${value}: the pill gone once written`);
    }
    await scheme(t, frame, null);
    const now = await headOf(file);
    t.check(now.includes("\n1,北京,37.5,很长很长的备注 light 甲\n2,广州,74.5,很长很长的备注 light 乙\n3,上海,111.5,很长很长的备注 dark 甲\n4,北京,148.5,很长很长的备注 dark 乙\n"), "both pastes in the file", JSON.stringify(now.slice(0, 220)));
    // Undone, both: the file byte for byte as it was made.
    await frame.evaluate(() => document.querySelector(".dv-scroll").focus());
    await recordPill(frame);
    let slowest = 0; // the longest an undoing took (ms)
    for (let step = 0; step < 2; step++) {
      // The two looks of the pill of an undoing, one each (the last paste, the dark one, is undone first).
      if (SHOTS) {
        await scheme(t, frame, step === 0 ? "dark" : "light");
        await frame.evaluate(() => document.querySelector(".dv-scroll").focus());
      }
      await waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-paste-status")), 4000); // the last undoing's pill gone
      const before = (await pillsOf(frame)).length; // the words of this undoing come after these
      const began = Date.now();
      await keys(t, "Control", "z");
      let shotTaken = false;
      await waitFor(t, async () => {
        if (!shotTaken && SHOTS && (await pillsOf(frame)).slice(before).some((text) => text.startsWith("正在写入文件"))) {
          shotTaken = true;
          await shot(t, `undo-progress-${step === 0 ? "dark" : "light"}`);
        }
        return requests.count() >= pastes + step + 1;
      }, 60000);
      slowest = Math.max(slowest, Date.now() - began);
    }
    if (SHOTS) await scheme(t, frame, null);
    const undone = await requests.answers();
    t.check(undone.slice(-2).every((answer) => answer.ok), "both undone", JSON.stringify(undone));
    // MF-15: 撤销 is a write that copies the file too and tells how far it has gone on the same pill (no paste is in flight).
    const undoPills = await pillsOf(frame);
    console.log(`  folderDataPasteLarge (撤销): the pill said ${JSON.stringify(undoPills)}`);
    // (The pill of a write that is no paste comes after 300 ms of copying: a file of 300 MB is copied in less, of 1 GB in a second or
    // two; a disk that copies it in under a second has no pill to show.)
    if (megabytes >= 1024) t.check(slowest < 1000 || undoPills.some((text) => /^正在写入文件… \d+%$/.test(text)), "撤销: the pill told how far its copy had gone", JSON.stringify({ undoPills, slowest }));
    t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-paste-status")), 4000), "撤销: the pill gone once written");
    t.check((await headOf(file)) === head, "the head as it was", JSON.stringify((await headOf(file)).slice(0, 160)));
    t.check((await hashFile(file)) === sum, "the whole file byte for byte as it was made");
    requests.stop();
    t.check(t.takeErrors().length === 0, "no page error");
  } finally {
    await fs.rm(file, { force: true });
  }
}

// Ctrl+V of a clipboard as a spreadsheet leaves it: its text/plain and its text/html (a <table>) both, the real ones Excel
// and Google Sheets wrote (tests/unit/fixtures/paste/spreadsheet-clipboards.json). Its table is read (MF-14's review, its #8,
// #13): quoted words written as they are, ditto marks two cells, Sheets' empty last row kept.
const pasteClipboard = (frame, { plain, html }) => frame.evaluate((plain, html) => {
  const transfer = new DataTransfer();
  transfer.setData("text/plain", plain);
  transfer.setData("text/html", html);
  const target = document.activeElement ?? document.body;
  const inTable = Boolean(target.closest?.(".dv-scroll"));
  target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  return inTable;
}, plain, html);

export async function folderDataPasteExcel(t, helpers) {
  const { waitFor } = helpers;
  const clipboards = JSON.parse(await fs.readFile(new URL("../../unit/fixtures/paste/spreadsheet-clipboards.json", import.meta.url), "utf8"));
  const root = path.join(t.root, "paste-excel");
  const file = path.join(root, "titles.csv");
  const before = "标题,尺寸\r\n甲,1\r\n乙,2\r\n丙,3\r\n";
  await write(file, before);
  const folder = { root, id: null };
  const frame = await open(t, helpers, folder, "titles.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  t.check(await frameCell(t, waitFor, frame, 0, 0), "甲 framed, no field open");
  const requests = requestsOf(t);
  // Excel's "Hello" with its quotes, 5" screen, "a"b: as they are, quoted in the file as RFC 4180 writes them.
  t.check(await pasteClipboard(frame, clipboards.excel["quoted words"]), "the focus on the table");
  const quoted = '标题,尺寸\r\n"""Hello""",x\r\n"5"" screen","""a""b"\r\n丙,3\r\n';
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === quoted, 6000), "Excel's quoted words written as they are", JSON.stringify(await fs.readFile(file, "utf8")));
  t.check(await waitFor(t, async () => (await cellText(frame, 0, 0)) === '"Hello"' && (await cellText(frame, 1, 0)) === '5" screen' && (await cellText(frame, 1, 1)) === '"a"b', 4000), "on the page: the quotes kept", JSON.stringify([await cellText(frame, 0, 0), await cellText(frame, 1, 0), await cellText(frame, 1, 1)]));
  t.check(await waitFor(t, () => saved(t), 3000), "the top bar: 已保存");
  await scheme(t, frame, "light");
  await shot(t, "paste-excel-quoted-light");
  await scheme(t, frame, null);
  // Excel's ditto marks: each " a cell of its own, never two cells read as one.
  t.check(await frameCell(t, waitFor, frame, 0, 0), "甲's row framed again");
  await pasteClipboard(frame, clipboards.excel["ditto mark"]);
  const ditto = '标题,尺寸\r\n"Pen","6"""\r\n"""","8"""\r\n"""","9"""\r\n'; // a quoted cell stays quoted
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === ditto, 6000), "ditto marks: two cells a row", JSON.stringify(await fs.readFile(file, "utf8")));
  // Sheets' block whose last row is empty (its text has no line ending after it, its table three rows): three rows written.
  t.check(await frameCell(t, waitFor, frame, 0, 1), "the 尺寸 of the first row framed");
  await pasteClipboard(frame, clipboards.sheets["A30:A32"]);
  const sheets = '标题,尺寸\r\n"Pen","Thomas"\r\n"""","Will"\r\n"""",""\r\n';
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === sheets, 6000), "Sheets' empty last row kept", JSON.stringify(await fs.readFile(file, "utf8")));
  const answers = await requests.answers();
  t.check(answers.length === 3 && answers.every((answer) => answer.route === "data-paste" && answer.ok), "three pastes, each one request", JSON.stringify(answers));
  // Ctrl+Z three times: the file as it was.
  await frame.evaluate(() => document.querySelector(".dv-scroll").focus());
  for (let at = 0; at < 3; at++) {
    await keys(t, "Control", "z");
    await new Promise((resolve) => setTimeout(resolve, 600));
  }
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === before, 6000), "Ctrl+Z three times: byte for byte as it was", JSON.stringify(await fs.readFile(file, "utf8")));
  requests.stop();
  t.check(t.takeErrors().length === 0, "no page error");
}

// The windows of rows the page asks for held until released, the page's own fetch (folder-data-nav.mjs's): a row not read
// yet stays a gray bar.
const holdRows = (frame) => frame.evaluate(() => {
  if (!window.__realFetch) {
    window.__realFetch = window.fetch.bind(window);
    window.__held = [];
    window.fetch = (url, options) => (window.__hold && String(url).includes("/__gallery/folder/rows")
      ? new Promise((resolve) => window.__held.push(() => resolve(window.__realFetch(url, options))))
      : window.__realFetch(url, options));
  }
  window.__hold = true;
});
const releaseRows = (frame) => frame.evaluate(() => {
  window.__hold = false;
  for (const go of window.__held.splice(0)) go();
});
const heldCount = (frame) => frame.evaluate(() => window.__held?.length ?? 0);
// The viewer loaded again (folder-data-nav.mjs's): its first rows alone read.
async function reloadViewer(t, frame) {
  await frame.evaluate(() => {
    window.__hold = false;
    for (const go of window.__held?.splice(0) ?? []) go();
    const scroll = document.querySelector(".dv-scroll");
    scroll.scrollTop = 0;
    scroll.scrollLeft = 0;
  });
  await new Promise((resolve) => setTimeout(resolve, 400));
  await frame.evaluate(() => { window.__gone = true; window.__galleryEditReload(); });
  for (let tries = 0; tries < 80; tries++) {
    for (const found of t.page.frames().filter((each) => each.url().includes("/generated/") && !each.isDetached())) {
      const ready = await found.evaluate(() => !window.__gone && document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector('.dv-row[data-place="2"]:not(.wait)'))).catch(() => false);
      if (ready) return found;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return null;
}

// A paste onto rows not read yet (MF-13's gray rows, after MF-13 was merged in): a block whose rows are not read waits for
// them and is written once they come, in one request, never half; one cell on a gray row the same; a field waiting for its
// row (the keys typed kept for it) left as it is, the paste not taken, said why (folderDataPasteWait).
export async function folderDataPasteWait(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "paste-wait");
  const file = path.join(root, "rows.csv");
  const text = `编号,名称,城市\r\n${Array.from({ length: 1500 }, (_, at) => `${at + 1},名${at + 1},城${at + 1}`).join("\r\n")}\r\n`;
  await write(file, text);
  let frame = await open(t, helpers, { root, id: null }, "rows.csv");
  t.check(Boolean(frame), "opened: 1,500 rows");
  if (!frame) return;
  t.check(await frameCell(t, waitFor, frame, 1, 1), "row 2's 名称 framed");
  const requests = requestsOf(t);

  // A block of two rows and two columns on rows not read yet: nothing written while their window is held, then the block.
  await holdRows(frame);
  await keys(t, "Control", "ArrowDown");
  await keys(t, "ArrowUp");
  await keys(t, "ArrowUp");
  await keys(t, "ArrowUp");
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === "1496:1", 3000), "Ctrl+↓ and ↑ three times: row 1,497, not read (held)", await cursorAt(frame));
  t.check(await frame.evaluate(() => Boolean(document.querySelector('.dv-row.wait[data-place="1496"]'))), "its row a gray bar");
  await pasteText(frame, "甲\t乙\r\n丙\t丁\r\n");
  await waitFor(t, async () => (await heldCount(frame)) > 0, 2000);
  await new Promise((resolve) => setTimeout(resolve, 600));
  t.check((await fs.readFile(file, "utf8")) === text && requests.count() === 0, "its rows not read: nothing written, nothing sent yet", String(requests.count()));
  await releaseRows(frame);
  const block = text.replace("\r\n1497,名1497,城1497\r\n1498,名1498,城1498\r\n", "\r\n1497,甲,乙\r\n1498,丙,丁\r\n");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === block, 8000), "its rows came: the block written into rows 1,497 and 1,498", (await fs.readFile(file, "utf8")).split("\r\n").slice(1497, 1499).join(" | "));
  await waitFor(t, () => requests.count() >= 1, 3000);
  const first = await requests.answers();
  t.check(first.length === 1 && first[0].route === "data-paste" && first[0].ok, "one request, the paste's", JSON.stringify(first));
  t.check(await waitFor(t, async () => (await cellText(frame, 1496, 1)) === "甲" && (await cellText(frame, 1497, 2)) === "丁", 4000), "on the page: the block");

  // One cell on a gray row: written once its row comes.
  frame = await reloadViewer(t, frame);
  t.check(Boolean(frame), "the page loaded again: its first rows alone");
  if (!frame) return;
  t.check(await frameCell(t, waitFor, frame, 1, 1), "row 2's 名称 framed again");
  await holdRows(frame);
  await keys(t, "Control", "ArrowDown");
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-row.wait[data-place="1499"] .dv-cell[data-col="2"][data-cursor], .dv-row.wait[data-place="1499"] .dv-cell[data-col="1"][data-cursor]'))), 4000), "Ctrl+↓: the last row, not read", await cursorAt(frame));
  const col = Number((await cursorAt(frame))?.split(":")[1] ?? 1);
  const sent = requests.count();
  await pasteText(frame, "戊");
  await waitFor(t, async () => (await heldCount(frame)) > 0, 2000);
  await new Promise((resolve) => setTimeout(resolve, 600));
  t.check((await fs.readFile(file, "utf8")) === block && requests.count() === sent, "its row not read: nothing written yet");
  // It waits as a field opened there does (the review of MF-14's fixes, its #8): the words pasted on the cell, 等待中.
  const waitingCell = await frame.evaluate(() => {
    const cell = document.querySelector('.dv-row.wait[data-place="1499"] .dv-cell[data-cursor]');
    return cell ? { typed: cell.querySelector(".dv-typed")?.textContent ?? null, mark: cell.querySelector(".dv-wait-mark")?.textContent ?? null } : null;
  });
  t.check(waitingCell?.typed === "戊" && waitingCell.mark === "等待中", "the cell shows the words pasted and 等待中", JSON.stringify(waitingCell));
  await releaseRows(frame);
  const one = col === 1 ? block.replace("\r\n1500,名1500,", "\r\n1500,戊,") : block.replace("\r\n1500,名1500,城1500\r\n", "\r\n1500,名1500,戊\r\n");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === one, 8000), "its row came: the cell written as typed", (await fs.readFile(file, "utf8")).split("\r\n").at(-2));
  await waitFor(t, () => requests.count() > sent, 3000);
  t.check((await requests.answers()).slice(sent).every((answer) => answer.route === "data-edit" && answer.ok), "one cell goes as an edit");

  // One cell pasted on a gray row, another cell pressed before its row came (the review of MF-14's fixes, its #8): given up,
  // the words on a card, nothing written once the row comes.
  frame = await reloadViewer(t, frame);
  t.check(Boolean(frame), "the page loaded again");
  if (!frame) return;
  t.check(await frameCell(t, waitFor, frame, 1, 1), "row 2's 名称 framed again");
  await holdRows(frame);
  await keys(t, "Control", "ArrowDown");
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-row.wait[data-place="1499"] .dv-cell[data-cursor]'))), 4000), "Ctrl+↓: the last row, not read");
  const leftSent = requests.count();
  await pasteText(frame, "己");
  await waitFor(t, async () => (await heldCount(frame)) > 0, 2000);
  await frame.evaluate(() => { document.querySelector(".dv-scroll").scrollTop = 0; });
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-row[data-place="1"]:not(.wait) .dv-cell[data-col="1"]'))), 3000);
  await pressIn(t, frame, '.dv-row[data-place="1"] .dv-cell[data-col="1"]', { dx: 12 });
  const lostCards = () => frame.evaluate(() => [...document.querySelectorAll(".dv-conflicts .ge-conflict")].map((card) => card.textContent));
  t.check(await waitFor(t, async () => (await lostCards()).some((card) => card.includes("光标在那一行读进来之前移走了") && card.includes("己")), 3000), "moved away before the row came: a card with the words pasted and why", JSON.stringify(await lostCards()));
  await releaseRows(frame);
  await new Promise((resolve) => setTimeout(resolve, 800));
  t.check((await fs.readFile(file, "utf8")) === one && requests.count() === leftSent, "the row came after: nothing written");
  await keys(t, "Escape");
  await frame.evaluate(() => [...document.querySelectorAll(".dv-conflicts .ge-btn")].find((button) => button.textContent === "放弃")?.click());
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".dv-conflicts")), 2000), "放弃: the card gone");

  // A field waiting for its row, words typed: the paste not taken, said; the words the field's still.
  frame = await reloadViewer(t, frame);
  t.check(Boolean(frame), "the page loaded again");
  if (!frame) return;
  t.check(await frameCell(t, waitFor, frame, 1, 1), "row 2's 名称 framed again");
  await holdRows(frame);
  await keys(t, "Control", "ArrowDown");
  await keys(t, "ArrowUp");
  t.check(await waitFor(t, async () => (await cursorAt(frame))?.startsWith("1498:"), 3000), "row 1,499, not read", await cursorAt(frame));
  await t.page.keyboard.type("ab");
  const before = requests.count();
  await pasteText(frame, "x\ty\r\nz\tw\r\n");
  t.check(await waitFor(t, () => toastSays(t, "这一格还在等它那一行读进来"), 4000), "the paste while a field waits: said why", await toastText(t));
  t.check(await frame.evaluate(() => document.querySelector('.dv-row.wait[data-place="1498"] .dv-typed')?.textContent ?? null) === "ab", "the words typed still waiting in the cell");
  await releaseRows(frame);
  await new Promise((resolve) => setTimeout(resolve, 800));
  t.check((await fs.readFile(file, "utf8")) === one && requests.count() === before, "nothing pasted, nothing written (the field open on the words, no Enter yet)");
  await t.page.keyboard.press("Escape");
  requests.stop();
  t.check(t.takeErrors().length === 0, "no page error");
}
