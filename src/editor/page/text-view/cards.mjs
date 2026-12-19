import { t } from "../../../shared/i18n/index.mjs";
import { PANEL_STYLE, panelGone, panelShown } from "../panel.mjs";
import { el } from "../data-view/tree.mjs";

// The plain text page's cards (MF-3; docs/folders.md "Plain text"), in the panel the editor's conflicts stand in (panel.mjs: at the
// bottom left, its head with a red dot, the editor's buttons), as the data viewer's (data-view/conflicts.mjs):
//   - a conflict: the file changed outside, on lines the reader changed too, while they had words not yet in it (the server
//     refused the page's batch as made of another text, and what the other program changed could not be put under theirs: the
//     saver's merge, ./saving.mjs overOf). It says where both changed (the saver's paused `lines`, as the editor numbers them, and
//     how many more, `more`), and that the other program's changes on those lines go with 保留我的 (lines it could not tell apart
//     one from another are said whole: the review of the merge, 2026-12-15, the card said they stayed and they went).
//     保留我的、再存一次 keeps what the other program changed on every other line and writes the reader's text over those;
//     载入磁盘上的版本 keeps the reader's text in this browser first (the kept card below finds it again), then shows the file's.
//     When the browser would not keep it (`unkept`: its storage full or off) the file's is not shown: the card says so and offers
//     复制全文 and 下载成文件; once the reader has the text so, 载入磁盘上的版本 shows the file's (the page's `secured`).
//   - a refusal of another kind (the text would be larger than 2 MB, the file gone, read only now…): said, 再试一次 (the same
//     changes sent again, never written over another's: the saver's retry) and the file's version.
//   - either card's choice made while the file does not read (an append that stopped inside a character, the server away): said
//     on the card (its `waiting`), the choice made again once it reads (the saver's choose: the recheck's #9).
//   - kept words: what the reader had not got into the file when they left the page (or set aside taking the disk's version), kept
//     in this browser (kept.mjs): 找回 puts it back in the editor as an edit of theirs (Ctrl+Z takes it back), 丢掉 drops it,
//     复制全文, 下载成文件; the page read only (a line past 100 KB, a hard link) or no text shown (a file past 2 MB, not UTF-8):
//     no 找回, said why (MF-3's review #10: the words never dropped for a 找回 that cannot put them back). Its note says what 找回
//     does to the file as it is now (`mode`, saving.mjs keptOver): the file still the text they were of, their text replaces the
//     editor's; that text appended to since, their changes put back over it (the append kept); written otherwise since, their
//     text replaces the file's whole (the recheck's #1).
//   - the words stuck (a conflict, the server away) that the browser would not keep: only on this page, said, with 复制全文 and
//     下载成文件 (`warn`); the page waiting to be made again for what its file is now while they are (`warn`'s `remake`: GPT's
//     cross-check S4-9a), said so, 重新载入 besides (the page made again, the words gone with it).
//   - what this browser took away of the file's kept words to make room (kept.mjs goneNote): said, 知道了 (`gone`).
// The workbench says how many wait (the session's `conflicts`: a conflict and the kept card; the note of what went is not one).

/** What a refusal of the page's batch says (the saver's paused reason, the server's words when it has some). */
function refusalSaid({ reason, message }) {
  if (reason === "large") return t("改完以后这个文件会超过 20 MB，Gallery 没有写进去。删掉一些内容后再试一次。");
  // A Markdown's source (B3): past 2 MB it is shown as its raw text, never edited (src/server/markdown-source-edit.mjs).
  if (reason === "source-large") return t("改完以后这个文件会超过 2 MB，超过 2 MB 的 Markdown 在 Gallery 里只能看，所以没有写进去。删掉一些内容后再试一次。");
  // A data file's raw lines (B4: the 原文 view edits up to 2 MB, src/server/folder-data-source.mjs).
  if (reason === "raw-large") return t("改完以后这个文件会超过 2 MB，原文视图只改 2 MB 以内的文件，Gallery 没有写进去。删掉一些内容后再试一次，或者回到表格视图改。");
  if (reason === "missing") return t("这个文件已经不在了（被删掉或挪走），改动没有写进去。");
  if (reason === "format") return t("这个文件现在不能在 Gallery 里改，改动没有写进去。");
  if (reason === "unfit" || reason === "units") return t("这一处改动没法照原样写回这个文件，Gallery 没有写进去。");
  // The server failed inside (its own words never shown: the page's post, the recheck's second round, its #8).
  if (reason === "write" && !message) return t("Gallery 写这个文件时出了错，改动没有写进去。可以再试一次。");
  return message ? t("改动没有写进文件：{0}", message) : t("改动没有写进文件。");
}

// The text copied (navigator.clipboard, else the selection's copy): true when it is on the clipboard.
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
  document.body.append(area);
  area.select();
  let done = false;
  try {
    done = document.execCommand("copy");
  } catch {}
  area.remove();
  return done;
}
const two = (number) => String(number).padStart(2, "0");
// A file of `text` saved by the browser (its downloads), named after the file it is of and the time: true once asked.
function downloadText(text, name) {
  const dot = name.lastIndexOf(".");
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name || "text", ".txt"];
  const now = new Date();
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  link.download = t("{0}（没写进文件的改动 {1}）{2}", stem, stamp, extension);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  return true;
}

/**
 * The cards' panel: { conflict(paused, { unkept }) (null: none), kept(item, { onlyHere, mode }) (null: none; item { key, entry };
 * mode "same", "append" or "changed"), gone(note) (null: none; note { n, at }), warn(on, { remake }) (`remake()`: the page waits to be
 * made again, its 重新载入), redraw(), shown, shownMode, count }.
 * `keepMine()`, `retry()`, `takeTheirs()`, `restore(item)`, `drop(item)`, `dismissGone()`: the page's; `editable()` whether the
 * page edits now; `lockedSaid()` what the kept card says where it does not (null: its own words); `mine()` the editor's whole
 * text now; `warned()` the stuck words the browser would not keep (the editor's, or a JSON tree's: MF-7's recheck #4); `name` the
 * file's (a download's name); `secured(text)` the reader copied or downloaded `text`.
 */
export function createTextCards({ keepMine, retry = keepMine, takeTheirs, restore, drop, dismissGone = () => {}, editable = () => false, lockedSaid = () => null, mine = () => "", warned = mine, name = "", secured = () => {} }) {
  const style = document.createElement("style");
  style.textContent = PANEL_STYLE;
  document.head.append(style);
  let panel = null;
  let paused = null;
  let unkept = false;
  let keptItem = null;
  let keptMode = "same";
  let onlyHere = false;
  let warning = false;
  let remakeNow = null; // the page waits to be made again: its 重新载入
  let goneNote = null;

  const button = (words, run, { primary = false, quiet = false, act = null } = {}) => {
    const made = el("button", "ge-btn", words);
    made.type = "button";
    if (primary) made.setAttribute("data-primary", "");
    if (quiet) made.setAttribute("data-quiet", "");
    if (act) made.setAttribute("data-tv-act", act);
    made.addEventListener("click", async () => {
      const all = [...(made.parentElement?.querySelectorAll("button") ?? [])];
      for (const other of all) other.disabled = true;
      try {
        await run(made);
      } finally {
        for (const other of all) other.disabled = false;
      }
    });
    return made;
  };
  // 复制全文 and 下载成文件 of `text()`: the reader has it then (secured).
  const saving = (text) => [
    button(t("复制全文"), async (made) => {
      const words = text();
      if (!(await copyText(words))) return;
      secured(words);
      made.textContent = t("已复制");
      setTimeout(() => { made.textContent = t("复制全文"); }, 1500);
    }, { quiet: true, act: "copy" }),
    button(t("下载成文件"), async () => {
      const words = text();
      if (downloadText(words, name)) secured(words);
    }, { quiet: true, act: "download" }),
  ];

  function conflictCard() {
    const node = el("div", "ge-conflict");
    node.setAttribute("data-tv-card", paused.reason);
    if (unkept) node.setAttribute("data-tv-unkept", "");
    const actions = el("div", "ge-actions");
    if (paused.reason === "changed") {
      node.append(el("p", "", t("这个文件在你改的时候在外部被改过了，你后来的改动还没有写进去。")));
      // Where both changed (the lines as the editor numbers them now): "3、10–12", and what 保留我的 does to them.
      if (paused.lines?.length) {
        const spans = paused.lines.map(([first, last]) => (first === last ? String(first) : `${first}–${last}`)).join(t("、"));
        node.append(el("p", "ge-note tv-lines", paused.more ? t("两边都改了这几行（按你这边的行号）：第 {0} 行，还有 {1} 处。", spans, paused.more) : t("两边都改了这几行（按你这边的行号）：第 {0} 行。", spans)));
        node.append(el("p", "ge-note", t("保留你的：这几行用你的，别的程序在这几行里的改动会被盖掉，它在别的行改的留着。载入磁盘上的：先把你的全文留在这个浏览器里，再显示文件现在的内容。")));
      } else node.append(el("p", "ge-note", t("保留你的：两边都改了的行用你的，别的程序在别处改的留着。载入磁盘上的：先把你的全文留在这个浏览器里，再显示文件现在的内容。")));
      actions.append(button(t("保留我的、再存一次"), keepMine, { primary: true, act: "keep-mine" }), button(t("载入磁盘上的版本"), takeTheirs, { act: "take-theirs" }));
    } else {
      node.append(el("p", "", refusalSaid(paused)));
      actions.append(button(t("再试一次"), retry, { primary: true, act: "retry" }), button(t("载入磁盘上的版本"), takeTheirs, { act: "take-theirs" }));
    }
    if (paused.waiting) {
      node.setAttribute("data-tv-waiting", paused.waiting);
      node.append(el("p", "ge-note tv-waiting", paused.waiting === "offline" ? t("连不上 Gallery 服务，连上以后自动再试。") : t("文件正被写入，稍后自动再试。")));
    }
    if (unkept) {
      node.append(el("p", "ge-note tv-unkept", t("这个浏览器存不下你的全文（存储空间满了，或被禁用），所以没有载入磁盘上的版本：载入会丢掉你的字。先复制全文或下载成文件，再载入；或者保留你的、再存一次。")));
      actions.append(...saving(mine));
    }
    node.append(actions);
    return node;
  }

  function keptCard() {
    const node = el("div", "ge-conflict");
    node.setAttribute("data-tv-card", "kept");
    node.setAttribute("data-tv-key", keptItem.key);
    const on = editable();
    node.setAttribute("data-tv-mode", keptMode);
    node.append(el("p", "", t("这个浏览器里留着一份没有写进文件的改动（{0}）。", new Date(keptItem.entry.at).toLocaleString())));
    node.append(el("p", "ge-note", !on
      ? lockedSaid() ?? t("这个文件现在只能看，找回不了：可以先复制全文，或者下载成文件。")
      : keptMode === "append"
        ? t("文件在那之后被别的程序在末尾追加过。找回：只把你的改动放回编辑器，追加的内容留着，之后照常保存，按 Ctrl+Z 可以撤回。")
        : keptMode === "changed"
          ? t("文件在那之后又被改过，找回会用这份替换现在的全文（之后照常保存，按 Ctrl+Z 可以撤回）。不想覆盖的话，先复制全文或下载成文件。")
          : t("找回：用它替换编辑器里现在的全文，之后照常保存，按 Ctrl+Z 可以撤回。")));
    if (onlyHere) node.append(el("p", "ge-note tv-unkept", t("这份文字已经不在浏览器的存储里了（给更新的改动腾了地方），只在这个页面上：关掉之前先复制全文或下载成文件。")));
    const actions = el("div", "ge-actions");
    const item = keptItem;
    if (on) actions.append(button(t("找回"), () => restore(item), { primary: true, act: "restore" }));
    actions.append(button(t("丢掉"), () => drop(item), { act: "drop" }), ...saving(() => item.entry.text));
    node.append(actions);
    return node;
  }

  function warnCard() {
    const node = el("div", "ge-conflict");
    node.setAttribute("data-tv-card", "unkept");
    const actions = el("div", "ge-actions");
    actions.append(...saving(warned));
    if (remakeNow) {
      node.setAttribute("data-tv-remake", "");
      node.append(el("p", "", t("这个文件变了，这一页要重新载入、换一种方式显示；可这个浏览器存不下你还没写进文件的字（存储空间满了，或被禁用），所以先不重新载入。")));
      node.append(el("p", "ge-note", t("先复制全文或下载成文件，再点重新载入：重新载入以后，这些字就不在这一页上了。")));
      const again = remakeNow;
      actions.append(button(t("重新载入"), () => again(), { act: "reload" }));
    } else {
      node.append(el("p", "", t("这个浏览器存不下你还没写进文件的字（存储空间满了，或被禁用）。")));
      node.append(el("p", "ge-note", t("它们现在只在这个页面上，先不要关掉它：可以复制全文，或者下载成文件。")));
    }
    node.append(actions);
    return node;
  }

  function goneCard() {
    const node = el("div", "ge-conflict");
    node.setAttribute("data-tv-card", "gone");
    node.append(el("p", "", t("为腾地方，浏览器里删掉了 {0} 份更早的没写进文件的改动。", goneNote.n)));
    node.append(el("p", "ge-note", t("浏览器的存储满了，Gallery 先删最旧的、已经关掉的页面留下的（最近一次在 {0}）。它们没有写进这个文件。", new Date(goneNote.at).toLocaleString())));
    const actions = el("div", "ge-actions");
    actions.append(button(t("知道了"), () => dismissGone(), { act: "dismiss" }));
    node.append(actions);
    return node;
  }

  function draw() {
    const cards = [...(paused ? [conflictCard()] : []), ...(warning && (remakeNow || !(paused && unkept)) ? [warnCard()] : []), ...(keptItem ? [keptCard()] : []), ...(goneNote ? [goneCard()] : [])];
    if (!cards.length) {
      if (panel) {
        panelGone(panel);
        panel.remove();
        panel = null;
      }
      return;
    }
    if (!panel) {
      panel = el("div", "ge-conflicts tv-conflicts");
      panel.setAttribute("role", "alert");
      panel.setAttribute("aria-label", t("冲突"));
      document.body.append(panel);
      panelShown(panel);
    }
    const head = el("div", "ge-conflicts-head");
    head.append(el("span", "", paused?.reason === "changed" ? t("{0} 处冲突", 1) : paused ? t("没有保存") : t("没写进文件的改动")));
    panel.replaceChildren(head, ...cards);
  }

  return {
    conflict(next, { unkept: notKept = false } = {}) {
      paused = next;
      unkept = Boolean(next) && notKept;
      draw();
    },
    kept(item, { onlyHere: here = false, mode = "same" } = {}) {
      keptItem = item;
      keptMode = mode;
      onlyHere = Boolean(item) && here;
      draw();
    },
    gone(note) {
      goneNote = note && note.n > 0 ? note : null;
      draw();
    },
    warn(on, { remake = null } = {}) {
      const next = on ? remake : null;
      if (warning === Boolean(on) && remakeNow === next) return;
      warning = Boolean(on);
      remakeNow = next;
      draw();
    },
    redraw: draw,
    /** The entry the kept card shows: { key, entry }, or null. */
    get shown() {
      return keptItem;
    },
    /** What the kept card's note says 找回 does ("same", "append", "changed"). */
    get shownMode() {
      return keptMode;
    },
    get count() {
      return (paused ? 1 : 0) + (keptItem ? 1 : 0);
    },
  };
}
