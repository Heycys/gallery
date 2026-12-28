import { t } from "../../../shared/i18n/index.mjs";
import { PANEL_STYLE, panelGone, panelShown } from "../panel.mjs";
import { cellAt, countSaid, refusedSaid } from "./model.mjs";
import { el } from "./tree.mjs";

// The data viewer's conflicts (docs/folders.md "Writing a data file"): an edit whose row someone else changed after the
// page read it (the server's `changed`: the row at its place holds other bytes, and none near it holds the ones the page
// saw) is not written; a card says so, in the panel the editor's conflicts stand in (panel.mjs: the same card at the
// bottom left, its head with a red dot, the reader's words and the file's each under its label, the file's whole row
// under them, the editor's buttons). 保留我的 writes the reader's words over the row the card shows (by its hash: the
// record shown, never whatever stands at a number), 用文件里的 shows the file's, 复制我的文字 copies them. A write that did not
// get through (the file held by another program: Excel keeps a CSV it has open so; the server away) is a card too, the
// reader's words kept: 再试一次, 放弃. Words typed for a field that never opened (its row not read in time, gone) are a card
// too: why, the words, 复制我的文字, 放弃. The workbench says how many wait (the session's `conflicts`: 1 处冲突待处理).
// An Excel workbook's (../sheet-view/edit.mjs) stand in the same panel, each worded by the page (`card`): a cell is said by its
// address, and what may be done with it is that page's.

const STYLE = `
  .dv-conflicts .ge-conflict-label { display: flex; gap: 6px; margin: 10px 0 3px; color: var(--ge-tx2); font-size: 12px; }
  .dv-conflicts .ge-version { white-space: pre-wrap; }
  .dv-conflicts .ge-version.empty { color: var(--ge-tx3); }
  .dv-conflicts .ge-version.mono { max-height: 4.6em; overflow: auto; font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace; overflow-wrap: anywhere; }
`;

/** The conflicts' panel: keepMine(entry), useTheirs(entry) and retry(entry) (what the buttons do), onChange() (how many changed). */
export function createConflicts({ keepMine = () => {}, useTheirs = () => {}, retry = () => {}, onChange = () => {} } = {}) {
  const style = document.createElement("style");
  style.textContent = `${PANEL_STYLE}${STYLE}`;
  document.head.append(style);
  const entries = [];
  let panel = null;

  function draw() {
    if (!entries.length) {
      if (panel) {
        panelGone(panel);
        panel.remove();
        panel = null;
      }
      onChange();
      return;
    }
    if (!panel) {
      panel = el("div", "ge-conflicts dv-conflicts");
      panel.setAttribute("role", "alert");
      panel.setAttribute("aria-label", t("冲突"));
      document.body.append(panel);
      panelShown(panel);
    }
    const head = el("div", "ge-conflicts-head");
    // (A workbook's: some are no conflict, the words refused.)
    head.append(el("span", "", entries.some((entry) => entry.card && entry.card.file === undefined) ? t("{0} 处没有存进文件", entries.length) : t("{0} 处冲突", entries.length)));
    panel.replaceChildren(head, ...entries.map(card));
    onChange();
  }

  function card(entry) {
    const node = el("div", "ge-conflict");
    const { op, theirs, column } = entry;
    const mine = entry.card ? entry.card.mine : op.words === undefined ? null : String(op.words);
    const actions = el("div", "ge-actions");
    const button = (words, run, { primary = false, quiet = false } = {}) => {
      const made = el("button", "ge-btn", words);
      made.type = "button";
      if (primary) made.setAttribute("data-primary", "");
      if (quiet) made.setAttribute("data-quiet", "");
      made.addEventListener("click", run);
      return made;
    };
    const drop = () => {
      const at = entries.indexOf(entry);
      if (at >= 0) entries.splice(at, 1);
      draw();
    };
    const copyMine = () => button(t("复制我的文字"), async () => {
      try {
        await navigator.clipboard.writeText(mine ?? "");
      } catch {}
    }, { quiet: true });
    const yours = () => {
      node.append(el("div", "ge-conflict-label", t("你的版本")));
      node.append(el("div", `ge-version${mine === "" ? " empty" : ""}`, mine === "" ? t("（空）") : mine));
    };
    if (entry.card) {
      // One the page words itself (a workbook's): why, the reader's words, the file's where they are said, its own buttons.
      const { said, file = null, actions: own = [], copy = true } = entry.card;
      node.append(el("p", "", said));
      if (mine !== null) yours();
      if (file !== null) {
        node.append(el("div", "ge-conflict-label", t("文件里的（外部修改）")));
        node.append(el("div", `ge-version${file === "" ? " empty" : ""}`, file === "" ? t("（空）") : file));
      }
      for (const { label, run, primary = false } of own) {
        actions.append(button(label, () => {
          drop();
          run?.();
        }, { primary }));
      }
      if (copy && mine !== null) actions.append(copyMine());
      node.append(actions);
      return node;
    }
    if (entry.kind === "lost") {
      // Words typed for a field that never opened (its row not read before the cell moved away, never come, gone, one that
      // cannot be written: index.mjs pendingOpen): said why, the words kept to copy; nothing to try again (no record named).
      node.append(el("p", "", entry.said));
      yours();
      actions.append(copyMine());
      actions.append(button(t("放弃"), drop, { primary: true }));
      node.append(actions);
      return node;
    }
    if (entry.kind === "retry") {
      // A write that did not get through (the file held by another program, the server away): the reader's words kept.
      // A read-only file: said, nothing to try again.
      // 撤销 or 重做 refused so (`way`: its step put back on its stack, index.mjs): said as the step's.
      const step = entry.way === "undo" ? t("撤销") : entry.way === "redo" ? t("重做") : null;
      // A write that failed half way and could not be put back (`broken`): said as it is, never "not written" (part of it may be).
      const said = entry.reason === "broken" ? refusedSaid(entry.reason, { range: entry.range })
        : step ? (entry.reason === "held" ? t("{0}没有写进文件：这个文件正被别的程序打开着，或者刚刚还在被写入（例如一直在往里追加的日志）。等那个程序不再写这个文件后再试一次，或者再按一次。", step) : t("{0}没有写进文件：{1}", step, refusedSaid(entry.reason, { range: entry.range })))
        : entry.reason === "locked" ? t("这个文件被别的程序占着（例如 Excel 开着它），这一处没有写进文件。")
        : entry.reason === "held" ? t("这个文件正被别的程序打开着，或者刚刚还在被写入（例如 Excel 开着它，或者一直在往里追加的日志）。这一处会改变文件的长度，现在写进去会丢掉那个程序之后写的内容，所以没有写进文件；等那个程序不再写这个文件后再试一次。")
        : entry.reason === "readonly" ? t("这个文件是只读的，这一处没有写进文件。")
        : entry.reason === "torn" ? t("写的时候这个文件被别的程序同时改写了，这一处可能没写完整，请打开文件看一下。")
        : t("这一处没有写进文件：{0}", refusedSaid(entry.reason, { range: entry.range }));
      node.append(el("p", "", said));
      if (mine !== null) yours();
      // Read-only, or written half while another program rewrote the file (torn: never written again over what is torn), or a
      // write that failed half way and could not be put back (broken, Astra's review's High 3: its bytes to look at first).
      const final = entry.reason === "readonly" || entry.reason === "torn" || entry.reason === "broken";
      if (!final) {
        actions.append(button(t("再试一次"), () => {
          drop();
          retry(entry);
        }, { primary: true }));
      }
      actions.append(button(t("放弃"), () => {
        drop();
        useTheirs(entry);
      }, final ? { primary: true } : {}));
      if (mine !== null) actions.append(copyMine());
      node.append(actions);
      return node;
    }
    const gone = !theirs;
    // Gone: the record not found (taken out, or moved and changed, or one of rows alike): no 保留我的 (it would write into
    // another record), the reader's words to copy.
    node.append(el("p", "", gone ? t("第 {0} 行那条记录在你改的时候在外部被删掉、改过或挪了位置，Gallery 找不到它了，这一处没有保存。", countSaid(op.n)) : t("第 {0} 行在你改的时候在外部改过了，这一处没有保存。", countSaid(op.n))));
    yours();
    if (!gone && entry.theirsText !== undefined) {
      // A JSONL's value or key (where its keys lead in the line now): the file's words there now, or nothing standing there.
      const there = entry.theirsText;
      node.append(el("div", "ge-conflict-label", t("文件里的（外部修改）")));
      node.append(el("div", `ge-version${there === null || there === "" ? " empty" : ""}`, there === null ? t("（这一处已经不在了）") : there === "" ? t("（空）") : there));
    } else if (!gone && column) {
      const value = cellAt(theirs, column, theirs.cells ? "csv" : "jsonl");
      node.append(el("div", "ge-conflict-label", t("文件里的（外部修改）")));
      node.append(el("div", `ge-version${value.missing || value.text === "" ? " empty" : ""}`, value.missing ? t("（这一行没有这一格）") : value.text === "" ? t("（空）") : value.text));
    }
    // The file's whole row now (which record 保留我的 writes into: it may be another one at that number).
    if (!gone && typeof entry.line === "string") {
      node.append(el("div", "ge-conflict-label", t("文件里这一行")));
      node.append(el("div", "ge-version mono", entry.line === "" ? t("（空）") : entry.line));
    }
    if (!gone) actions.append(button(t("保留我的"), () => {
      drop();
      keepMine(entry);
    }, { primary: true }));
    actions.append(button(t("用文件里的"), () => {
      drop();
      useTheirs(entry);
    }, { primary: gone }));
    if (mine !== null) actions.append(copyMine());
    node.append(actions);
    return node;
  }

  return {
    /**
     * A conflict: { op (the edit refused), where, theirs (the row as the file holds it now, or null: gone), line (its words),
     * column (a cell's), theirsText (a JSONL value's or key's words in the file now, null for none there) }; or a write that
     * did not get through: { kind: "retry", reason, op, where }; or words typed that were never written: { kind: "lost",
     * said (why), op: { words } }; or one the page words itself: { place (its cell's address), card: { said, mine (its words, or
     * null), file (the file's words, or null: not said), actions: [{ label, run, primary }] (each takes the card away), copy } }.
     */
    add(entry) {
      entries.push(entry);
      draw();
    },
    get count() {
      return entries.length;
    },
    /** What stands on the cards, as it was given (add). */
    get list() {
      return [...entries];
    },
    /** Those of a workbook's that are no conflict: words refused. */
    get refused() {
      return entries.filter((entry) => entry.card && entry.card.file === undefined).length;
    },
    /** The cards that go now for `gone(entry)` (the reader wrote that cell again: what the card asked is answered). */
    drop(gone) {
      const kept = entries.filter((entry) => !gone(entry));
      if (kept.length === entries.length) return;
      entries.splice(0, entries.length, ...kept);
      draw();
    },
    /**
     * What the cards hold of the reader's that is in no file (nor in this browser: the page keeps nothing of them), as the page
     * goes: { n (the row, null for none), words, place (a workbook's cell) } of each card that has words (a row put in or taken out, an
     * undo, has none).
     */
    held() {
      if (entries.some((entry) => entry.card)) return entries.filter((entry) => entry.card && entry.card.mine !== null).map((entry) => ({ n: null, place: entry.place, words: String(entry.card.mine) }));
      return entries.filter((entry) => entry.op?.words !== undefined).map((entry) => ({ n: Number.isInteger(entry.op.n) ? entry.op.n : Number.isInteger(entry.where?.n) ? entry.where.n : null, words: String(entry.op.words) }));
    },
  };
}
