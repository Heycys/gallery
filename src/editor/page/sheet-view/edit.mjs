import { t, told } from "../../../shared/i18n/index.mjs";
import { sheetNameKey } from "../../../shared/sheet-names.mjs";
import { tsvOf } from "../../../shared/grid/clipboard.mjs";
import { createWriter } from "../data-view/writer.mjs";
import { isFormula, sheetRenamedIn } from "./formula-words.mjs";
import { lookDrawn as drawnOf } from "./looks.mjs";
import { addressOf, lettersOf, quoteSheet } from "./map.mjs";
import { ruled, uncheckedSaid } from "./ruled.mjs";
import { areWidths } from "./widths.mjs";

// The changes the reader makes to a workbook's cells (docs/folders.md "Editing a workbook"): each one (a cell typed, cells emptied, a
// block pasted, a fill) kept here from the moment it is made until it is in the file, drawn over the cells meanwhile (`shown`: the
// page's grid asks it), sent one request at a time (POST /__gallery/folder/sheet-edit, the data viewer's writer: ../data-view/
// writer.mjs, its undo stack with it).
//   - what a change goes by is its `base`, taken as the typing began: { sheet (its name), id (its number in the file, which it keeps as it is
//     renamed: two that changed names meanwhile are told apart by it), version, marks (each row's: the server's
//     windows), heads (the columns': the sheet's facts) }. A version the page has only heard of since is never sent in its place (another program's change would be written
//     over unseen); only the answer of this page's own write moves a base on, and only where that write stood on the very version the
//     base has (`was`). The open field's base is one of these (`track`). An empty row's mark names the row above it that has something,
//     so a row filled moves the marks of the empty ones under it on too (`renewedMarks`);
//   - on a workbook that takes long to write, those that wait go as one write (one step to undo): SLOW, MANY; and the hand is waited
//     for (REST). On a quick one each its own, so that Ctrl+Z takes back one at a time.
//   - refused for a while (the file open in Excel; the server away): the changes stay, drawn as they are, the top bar's mark says why
//     (`held`; mark.mjs), tried again every few seconds till it goes; a request whose answer was lost goes again under its own id (the server
//     gives the answer it gave), nothing else before it. Excel saved the file meanwhile: the first of two changes of one row is judged by
//     the row's mark, and the second goes by the mark the first left (`moveOn`), so that a page is never in conflict with itself;
//   - refused for good: the changes the answer names leave the grid, the others go again. Typed words then stand on a card (../data-view/
//     conflicts.mjs) with why, and what may be done; a clearing's, a paste's, a fill's refusal is said at the cell, for nothing of
//     the reader's is lost by it;
//   - held back by a rule of the workbook's (`rule`: ./ruled.mjs): a card too, one that only warns with 照样写进去;
//   - changed by another program meanwhile (`changed`): a card with both, 保留我的 (sent again over what the card shows) and 用文件里的. The
//     answer says where the row meant stands now: moved, the card says to which row, and 保留我的 writes there (a formula, whose references
//     were written for the row it was typed in, is opened there instead, to be looked at); not found, it says what stands there now, and
//     offers no 保留我的 (it would write into another record). So with its column (`cols`), one put in or taken out before it. Words the file holds already in the very row they were for ask nothing
//     (`is`: an answer lost had written them);
//   - a sheet called another name (`rename-sheet`, no cells): the page goes by the name in the file till it is written (`called` the one to
//     be), then all that names it here goes by the new one (`renamed`): what waits, was sent, taken back or stands on a card, its formulas, where
//     its cells were copied, and what is being made of cells asked for before (`since`);
//   - Ctrl+Z takes back the last change that still waits here, else asks the server for the step; a write that left no step (`back`
//     null) is where it stops, and says so.
// As the page is left, what waits is handed to the server at once (`flush`: the requests outlive the page, and one the page is still there
// to ask again is the same request); where something holds the file, it is kept in this browser (./kept.mjs, `keepable`) and made again as
// the workbook opens next (`restore`). So is what stands on a card, from the moment it does: judged again there, or its card again.

/** ms a write takes from which those that wait are written together, and the hand is waited for. */
const SLOW = 700;
/** The changes waiting from which they are written together all the same. */
const MANY = 8;
/** ms the hand rests before a workbook that takes long is written again. */
const REST = 800;
/** ms between two tries while something holds the file or the server is away. */
const AGAIN = 3000;
/** The tries of a write whose file another program keeps changing or holds for a moment, before a card says so. */
const TRIES = 5;
/** The cells of one write, at most (src/server/sheet-writes.mjs CELLS_MOST). */
export const CELLS_MOST = 10_000;
/** The characters a request may have that outlives its page, all of them together (the browser's bound, 64 KB, and room). */
const OUTLIVES = 60_000;
/** The cells a card or the words given back list, at most. */
const LISTED = 200;

/** Refused for a while, tried again by itself. */
const PASSING = new Set(["again", "unread", "busy"]);
/** Refused for this time: the reader may try it once more. */
const ONCE_MORE = new Set(["busy", "again", "unread", "space", "keep", "check", "time", "large", "failed"]);
/** The workbook, or its sheet, is not edited at all: nothing more is typed into it. */
export const WHOLE_BOOK = new Set(["file-large", "formulas", "signed", "password", "shared-book", "link", "readonly", "format"]);
export const WHOLE_SHEET = new Set(["sheets-large", "partial", "encoding", "markup", "order", "kind", "part", "zip", "no-formula"]);
/** The changes of a sheet's own, with a name and no cells. */
const SHEETS = new Set(["add-sheet", "rename-sheet"]);
/** The steps put back on their stack as they are refused. */
const KEPT_STEP = new Set(["open", "busy", "offline", "again", "unread", "space", "check", "time", "large", "keep", "failed"]);

const requestId = () => (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
const keyOf = (r, c) => `${r}:${c}`;
/** A cell of a change as the server is told it: a value itself, or words; a copied formula as the file has it (`file`, its number `format`), words pasted from elsewhere; the cell it is to look like (`like`). */
const asSent = ({ r, c, text, value, file, format, pasted, like }) => (value === undefined ? { r, c, text, file, format, pasted, like } : { r, c, value, like });
/** The same as this browser keeps it, with what the page draws it by. */
const asKept = ({ r, c, text, value, file, format, pasted, plain, like, look, shows }) => Object.fromEntries(Object.entries({ r, c, text, value, file, format, pasted, plain, like, look, shows }).filter(([, each]) => each !== undefined));
/** The look of a cell copied (`look` of one that takes it: what of it is not a plain cell's) over all of the look a cell has. */
const PLAIN = { b: false, i: false, a: "auto", k: null, g: null };
const isBase = (base) => typeof base?.sheet === "string" && typeof base.version === "string" && Boolean(base.marks);
/** A base as this browser keeps it. */
const baseKept = ({ sheet, id, version, marks, heads }) => ({ sheet, ...(id === undefined ? {} : { id }), version, marks, ...(heads === undefined ? {} : { heads }) });
/** Whether two bases of one version are two sheets', whatever they are called. */
const apart = (one, other) => one.id !== undefined && other.id !== undefined && one.id !== other.id;
/** The requests a page left, asked again by the next (`restore`). */
const KINDS = new Set(["cells", "look", "widths", ...SHEETS]);

const UNDER = /^-(-?\d+)\./; // (an empty row's mark: src/server/sheet-marks.mjs)
/**
 * The marks of a sheet's rows once some of them were written: `given` ({ row: its mark now }, what the write's answer says), a function
 * (row, its mark before) → its mark now. An empty row under one of them is named by it from now on, unless one nearer stands between.
 */
export function renewedMarks(given) {
  const rows = Object.keys(given).map(Number).sort((a, b) => a - b);
  return (row, mark) => {
    if (Object.hasOwn(given, row)) return given[row];
    const named = typeof mark === "string" ? UNDER.exec(mark) : null;
    if (!named) return mark;
    let [low, high] = [0, rows.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (rows[mid] < row) low = mid + 1;
      else high = mid;
    }
    const last = rows[low - 1];
    if (last === undefined || last < Number(named[1])) return mark;
    return typeof given[last] !== "string" || UNDER.test(given[last]) ? given[last] : `-${last}.${given[last]}`;
  };
}

/**
 * Sheet `from` is called `to`: what `change` (a change, words kept on a card) names by it says so: the sheet it goes to, the one its cells were
 * copied from, its formulas. `typed`: the formulas typed too (false: they mean another sheet by that name, one on its way), not only
 * those the server gave, which go by the file's names.
 */
function calledIn(change, { from, to }, typed = true) {
  for (const each of [change, change.base, change.like]) if (each?.sheet === from) each.sheet = to;
  if (typed && isFormula(change.words ?? "")) change.words = sheetRenamedIn(change.words, from, to);
  for (const cell of change.cells ?? []) {
    const given = cell.file !== undefined;
    if (given) cell.file = sheetRenamedIn(`=${cell.file}`, from, to).slice(1);
    if ((typed || given) && cell.value === undefined && !cell.plain && isFormula(cell.text ?? "")) cell.text = sheetRenamedIn(cell.text, from, to);
  }
}
/** The cells of `changes`, the later one of two in one place standing: a Map "r:c" → the cell. */
const cellsIn = (changes) => new Map(changes.flatMap(({ cells }) => cells).map((cell) => [keyOf(cell.r, cell.c), cell]));

/** The rows and columns of `cells` ([{ r, c, text }]) as a block of words (what a paste of them reads), its gaps empty. */
function blockOf(cells) {
  const rows = [...new Set(cells.map(({ r }) => r))].sort((a, b) => a - b);
  const cols = [...new Set(cells.map(({ c }) => c))].sort((a, b) => a - b);
  const at = new Map(cells.map(({ r, c, text }) => [keyOf(r, c), text]));
  return rows.map((r) => cols.map((c) => at.get(keyOf(r, c)) ?? ""));
}

/**
 * The changes of workbook `slug`: `view` this page's token, `order` the reader's date order, `version()` the page's version now;
 * `written(answer, { own, way, changes })` an answer taken into the grid (`own`: it stands on the page's version, its cells may be
 * put in; else the file is read again), a promise where that takes a while; `named(index)` a sheet's name; `locked(answer, sheet)` the workbook or its sheet not
 * edited at all; `say(words)` a sentence at the cell; `unmade(name, words, of)` a sheet that was not put in, or `of` not called so, and why (`name` null: widths that were not); `goTo({ sheet, r, c })`
 * (no cell: a sheet's own change); `edit({ sheet, r, c, words, wrong })` a cell opened again with words (`wrong`: { at, what } the mistake
 * in them); `cards` (../data-view/conflicts.mjs); `onChange(drawn)` as what waits, holds or shows changes (`drawn`: the words over the cells did).
 */
export function createSheetEdits({ base, slug, token, view, order, version, written, named = () => null, locked, say, unmade = (name, words) => say(words), goTo, edit, cards, onChange = () => {} }) {
  // { kind, base, cells: [{ r, c, text, value }] (`value`: a number or a boolean itself, `text` its words), done, alone, tries, ask (a request
  // of its own: a look's, its cells without words), look (what an empty cell typed into looks like), warned (the reader's word against a rule
  // that only warns), asked (a request with it went and its answer was lost: it may be in the file), earlier (an earlier page's) }
  let waiting = [];
  let going = null; // { op, changes }: sent, not answered
  let lost = null; // the same, its answer lost: sent again as it was
  let made = []; // [{ op, changes }] handed to the server as the page seemed to go: asked again in their turn
  let settling = []; // written, the grid not read again yet
  let undone = []; // taken back here before they went
  let held = null; // { why: "open" | "offline" | "busy", lock, message }
  let anyway = false;
  let slow = 0;
  let timer = 0; // the next try
  let rest = 0; // the hand waited for
  let drawn = new Map(); // sheet's name → Map("r:c" → { text, value, file …, change })
  let looked = new Map(); // sheet's name → Map("r:c" → { b, i, a, k, g }): the looks given, not in the file yet (./looks.mjs lookDrawn)
  let recalled = 0; // Ctrl+Z pressed while the changes that were held are tried again: how many of them are not to wait on, once refused again
  const bases = new Set();
  const unchecked = new Set(); // the columns whose rule was said not to be checked
  const renames = []; // { from, to }: the names sheets were given since the page opened, in their order

  // Every change that is not in the file yet, in their order.
  const underWay = () => [...((going ?? lost)?.changes ?? []), ...made.flatMap(({ changes }) => changes), ...waiting];

  // `changes` in their order, and the requests `sent` with some of them, go by the name a sheet was given. (A formula typed after another
  // sheet of the old name was asked for means that one: 数据 called 旧数据 and a new 数据 put in, both waiting for Excel to close.)
  function calledNow(changes, sent, renamed) {
    let typed = true;
    for (const change of changes) {
      calledIn(change, renamed, typed);
      if (SHEETS.has(change.ask?.kind) && sheetNameKey(change.ask.name) === sheetNameKey(renamed.from)) typed = false;
    }
    for (const { op, changes: own } of sent.filter((each) => each?.op)) {
      for (const each of [op, op.like]) if (each?.sheet === renamed.from) each.sheet = renamed.to;
      op.cells = [...cellsIn(own).values()].map(asSent);
    }
  }

  // ---------- what is drawn over the cells ----------
  function draw() {
    drawn = new Map();
    looked = new Map();
    for (const change of [...settling, ...underWay()]) {
      if (change.ask) {
        lookDrawn(change);
        continue;
      }
      let sheet = drawn.get(change.base.sheet);
      if (!sheet) drawn.set(change.base.sheet, (sheet = new Map()));
      for (const { r, c, look, ...own } of change.cells) {
        sheet.set(keyOf(r, c), { ...own, change });
        if (look) lookedIn(change.base.sheet).set(keyOf(r, c), { ...PLAIN, ...look });
      }
    }
    onChange(true);
  }

  const lookedIn = (sheet) => {
    if (!looked.has(sheet)) looked.set(sheet, new Map());
    return looked.get(sheet);
  };
  // What a look draws at once over its cells (./looks.mjs lookOver).
  function lookDrawn({ base: { sheet }, cells, ask }) {
    const own = drawnOf(ask.look);
    if (!own) return;
    const at = lookedIn(sheet);
    for (const { r, c } of cells) at.set(keyOf(r, c), { ...at.get(keyOf(r, c)), ...own });
  }

  // ---------- the queue ----------
  async function post(body) {
    const op = body.op ?? { kind: "step", request: body.request, step: body.step, view, ...(anyway ? { anyway: true } : {}) };
    const started = performance.now();
    const response = await fetch(`${base}/__gallery/folder/sheet-edit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Gallery-Token": token },
      body: JSON.stringify({ slug, op }),
    });
    const answer = await response.json().catch(() => null);
    slow = performance.now() - started;
    if (answer && typeof answer.ok === "boolean" && (answer.ok || answer.reason)) return answer;
    return { ok: false, reason: "failed", message: answer?.message ?? null, ...(answer?.text ? { text: answer.text, values: answer.values } : {}) };
  }

  const writer = createWriter({
    base, slug, token, post, keptStep: KEPT_STEP, unbacked: true,
    onAnswer: (answer, task) => {
      if (answer.dropped) return;
      const { changes } = task.way ? { changes: [] } : going;
      going = null;
      lost = null;
      if (held) release();
      if (!task.way) for (let steps = recalled && Math.max(1, recalled - changes.length + 1); steps; steps -= 1) writer.undo(); // (written: one step, all of them)
      if (!task.way) recalled = 0;
      if (!answer.same) {
        for (const each of new Set([...[...waiting, ...undone].flatMap(({ base: own, like }) => (like ? [own, like] : [own])), ...bases])) moveOn(each, answer, changes);
        const put = written(answer, { own: answer.was === undefined || answer.was === version(), way: task.way ?? null, changes });
        if (put?.then) {
          settling.push(...changes);
          void put.catch(() => {}).then(() => {
            settling = settling.filter((change) => !changes.includes(change));
            draw();
          });
        }
      }
      for (const change of changes) change.done?.(answer);
      const notChecked = uncheckedSaid(answer, changes, unchecked);
      if (notChecked) say(notChecked);
      if (!answer.same && !answer.back && !task.way) say(t("已经存进文件。这一步改动太大，撤销不了"));
      draw();
      if (!writer.pending && (made.length || waiting.length) && !timer && !rest) kick();
    },
    onRefused: (answer, task) => {
      if (task.way) return stepRefused(answer, task.way);
      const { op, changes } = going;
      going = null;
      if (answer.reason === "offline") {
        for (const change of changes) change.asked = true;
        lost = { op, changes };
        if (recalled) say(t("连不上 Gallery，稍后再试"));
        recalled = 0;
        return hold("offline");
      }
      lost = null;
      if (answer.reason === "open") {
        againWaits(changes);
        return hold("open", { lock: answer.lock === true });
      }
      if (PASSING.has(answer.reason) && changes.every((change) => (change.tries = (change.tries ?? 0) + 1) < TRIES)) {
        const after = 400 * changes[0].tries;
        againWaits(changes);
        return hold("busy", { message: told(answer), after });
      }
      if (held) release();
      recalled = 0;
      refused(changes, answer);
      draw();
      if (made.length || waiting.length) kick();
    },
    onState: () => onChange(false),
  });

  // This page's own write moved a base on where it stood on the version that base has: that version is the file's no more, and the rows
  // it wrote have the marks the answer gives (those of its own sheet). Written over another program's version (the rows it wrote were still
  // as `changes` saw them), a base of the version those were typed on keeps it, and has the new marks of those very rows, and of the
  // empty ones under them, alone.
  function moveOn(each, answer, changes) {
    const marks = answer.marks ?? {};
    const sheet = changes[0]?.base.sheet ?? named(answer.sheet);
    const own = each.version === answer.was && each.id !== undefined && answer.id !== undefined ? each.id === answer.id : sheet === null || sheet === each.sheet;
    let given = {};
    if (answer.was !== undefined && each.version === answer.was) {
      each.version = answer.version;
      if (own) given = marks;
      if (own && answer.facts?.heads !== undefined) each.heads = answer.facts.heads;
    } else if (own) {
      for (const { base: from, cells } of changes) {
        if (from === each || from.version !== each.version || apart(from, each)) continue;
        for (const { r } of cells) if (typeof marks[r] === "string" && (!Object.hasOwn(each.marks, r) || each.marks[r] === from.marks[r])) given[r] = marks[r];
      }
    }
    const now = renewedMarks(given);
    for (const [row, mark] of Object.entries(each.marks)) each.marks[row] = now(Number(row), mark);
  }

  // The next write, made as its turn comes: the one whose answer was lost as it was; else the first that waits, with those after it that
  // stand on the same version of the same sheet where the workbook takes long (or many wait).
  function take() {
    rest = 0;
    if (held && timer) return null; // the next try is the timer's
    if (lost) {
      going = lost;
      if (anyway) going.op.anyway = true;
      return { op: going.op, where: null };
    }
    if (made.length) {
      going = made.shift();
      return { op: going.op, where: null };
    }
    if (!waiting.length) return null;
    going = batch(slow > SLOW || waiting.length >= MANY);
    return { op: going.op, where: null };
  }
  // The first change that waits, with those after it where `together`, as one request.
  function batch(together) {
    const changes = [waiting.shift()];
    const [first] = changes;
    const cells = new Map(first.cells.map((cell) => [keyOf(cell.r, cell.c), cell]));
    if (together && !first.alone && !first.ask && !first.like) {
      while (waiting.length) {
        const [next] = waiting;
        if (next.alone || next.ask || next.like || next.base.sheet !== first.base.sheet || next.base.version !== first.base.version) break;
        const fresh = next.cells.filter(({ r, c }) => !cells.has(keyOf(r, c))).length;
        if (cells.size + fresh > CELLS_MOST) break;
        changes.push(waiting.shift());
        for (const cell of next.cells) cells.set(keyOf(cell.r, cell.c), cell);
      }
    }
    const marks = {};
    for (const change of changes) Object.assign(marks, change.base.marks);
    const op = {
      kind: "cells", request: requestId(), sheet: first.base.sheet, id: first.base.id, version: first.base.version, marks, heads: first.base.heads, order, view, ...(anyway ? { anyway: true } : {}), ...(first.warned ? { warned: true } : {}),
      cells: [...cells.values()].map(asSent), ...(first.like ? { like: first.like } : {}),
      ...first.ask,
    };
    return { op, changes };
  }
  function kick() {
    clearTimeout(rest);
    rest = 0;
    if (lost || made.length || waiting.length) writer.later(async () => take());
  }
  function schedule() {
    if (held && timer) return; // (its own timer tries)
    clearTimeout(rest);
    rest = 0;
    if (slow > SLOW) rest = setTimeout(kick, REST);
    else kick();
  }
  // Refused for a while: they wait again, before all others, but for those a Ctrl+Z was pressed on meanwhile.
  function againWaits(changes) {
    const back = changes.splice(Math.max(0, changes.length - recalled), recalled).reverse();
    recalled = 0;
    waiting.unshift(...changes);
    if (!back.length) return;
    undone.push(...back);
    goTo({ sheet: back.at(-1).base.sheet, ...back.at(-1).cells[0] });
  }
  function hold(why, { lock = false, message = null, after = AGAIN } = {}) {
    clearTimeout(timer);
    timer = 0;
    held = why === "offline" || made.length || waiting.length ? { why, lock, message } : null;
    if (!held) return draw();
    timer = setTimeout(() => {
      timer = 0;
      if (lost || made.length || waiting.length) return kick();
      release(); // (taken back meanwhile: nothing to try, and whether something holds the file still is not known)
      draw();
    }, after);
    draw();
  }
  function release() {
    held = null;
    clearTimeout(timer);
    timer = 0;
  }

  // ---------- a refusal ----------
  const placeOf = (sheet, cells) => {
    const rows = cells.map(({ r }) => r);
    const cols = cells.map(({ c }) => c);
    const least = (list) => list.reduce((a, b) => Math.min(a, b));
    const most = (list) => list.reduce((a, b) => Math.max(a, b));
    const [first, last] = [addressOf(least(rows), least(cols)), addressOf(most(rows), most(cols))];
    return `${quoteSheet(sheet)}!${first}${first === last ? "" : `:${last}`}`;
  };
  // The changes an answer names (their cells) are refused, the others go again; where it names none, each is asked alone.
  function refused(changes, answer) {
    const named = new Set((answer.cells ?? []).map(({ r, c }) => keyOf(r, c)));
    const hit = named.size ? changes.filter((change) => change.cells.some(({ r, c }) => named.has(keyOf(r, c)))) : [];
    if (WHOLE_BOOK.has(answer.reason) || WHOLE_SHEET.has(answer.reason)) {
      locked(answer, changes[0].base.sheet);
      for (const change of [...changes, ...waiting.filter((each) => WHOLE_BOOK.has(answer.reason) || each.base.sheet === changes[0].base.sheet)]) refuse(change, answer);
      waiting = waiting.filter((each) => !WHOLE_BOOK.has(answer.reason) && each.base.sheet !== changes[0].base.sheet);
      return;
    }
    if (!hit.length && changes.length > 1) {
      for (const change of changes) change.alone = true;
      waiting.unshift(...changes);
      return;
    }
    const gone = hit.length ? hit : changes;
    waiting.unshift(...changes.filter((change) => !gone.includes(change)));
    for (const change of gone) refuse(change, answer);
  }
  function refuse(change, answer) {
    if (change.ask && change.ask.kind !== "look") return void unmade(change.ask.name ?? null, told(answer) ?? t("没有写进文件"), change.ask.kind === "rename-sheet" ? change.base.sheet : null);
    if (change.ask) return void say(told(answer) ?? t("没有写进文件")); // (nothing typed is in it)
    if (answer.reason === "changed" && typeof answer.name === "string") change.base.sheet = answer.name; // (another program gave its name to another sheet)
    const { sheet } = change.base;
    const place = placeOf(sheet, change.cells);
    const one = change.cells.length === 1;
    const mine = one ? change.cells[0].text : tsvOf(blockOf(change.cells).slice(0, LISTED));
    // (What a card's button does goes by the change as it is by then: its sheet may have been renamed.)
    const send = (to = null, warned = change.warned === true) => () => {
      waiting.push({ ...change, ...to?.(), alone: warned, tries: 0, ...(warned ? { warned } : {}) });
      schedule();
      draw();
    };
    const opened = (r = change.cells[0].r, wrong = null, c = change.cells[0].c) => () => edit({ sheet: change.base.sheet, r, c, words: change.cells[0].text, ...(wrong ? { wrong } : {}) });
    if (answer.reason === "changed") return void conflict(change, answer, { place, one, mine, send, opened });
    if (answer.reason === "rule") {
      if (answer.ask) for (const each of [change.base, change.like]) if (each) bases.add(each); // (the question may wait while the page writes on in that row)
      const out = ruled(change, answer, { place, mine, send: send(null, true), edit: opened() });
      return void (out.card ? cards.add({ place, cell: one ? { sheet, ...change.cells[0] } : null, change, card: out.card }) : say(out.say));
    }
    const why = told(answer) ?? t("没有写进文件");
    // (One kept from an earlier page: said beside a cell the reader is not at, it would pass by unseen.)
    if (change.kind !== "typed" && !change.earlier && !ONCE_MORE.has(answer.reason) && answer.reason !== "sheet" && answer.reason !== "sheet-unsure") {
      const [first] = answer.cells ?? [];
      const what = change.cells.length > 1 && first ? t("{0}：{1}", addressOf(first.r, first.c), told(first) ?? why) : why;
      return void say(change.kind === "paste" ? t("没有粘贴。{0}", what) : what);
    }
    cards.add({
      place, cell: one ? { sheet, ...change.cells[0] } : null, change,
      card: {
        said: t("{0} 没有存进文件：{1}", place, why),
        mine,
        actions: [
          ...(ONCE_MORE.has(answer.reason) ? [{ label: t("再试一次"), primary: true, run: send() }] : []),
          ...(answer.reason !== "sheet" && one && change.kind === "typed" && !ONCE_MORE.has(answer.reason) && !WHOLE_BOOK.has(answer.reason) && !WHOLE_SHEET.has(answer.reason)
            ? [{ label: t("接着改"), primary: true, run: opened(change.cells[0].r, answer.reason === "formula" ? answer : null) }] : []),
          { label: t("放弃"), run: null },
        ],
      },
    });
  }
  // Another program changed the rows meanwhile, or the columns: what a card says of it, by where the answer says each of them stands now
  // (`rows`; `cols`: those that are not in their places).
  function conflict(change, answer, { place, one, mine, send, opened }) {
    const there = (answer.cells ?? []).filter(({ r, c }) => change.cells.some((cell) => cell.r === r && cell.c === c));
    const stands = (r) => (answer.rows && Object.hasOwn(answer.rows, r) ? answer.rows[r].at : r);
    const across = (c) => (answer.cols && Object.hasOwn(answer.cols, c) ? answer.cols[c].at : c);
    const found = ({ r, c }) => stands(r) !== null && across(c) !== null;
    const nowAt = ({ r, c }) => addressOf(stands(r) ?? r, across(c) ?? c);
    // In the file already, in the very rows meant (an answer lost had written it, the server started again since; another page typed the
    // same): nothing to ask of that, and the rest of it, if any, goes again.
    if (there.length && there.every((each) => each.is === true && (change.asked || found(each)))) {
      const cells = change.cells.filter(({ r, c }) => !there.some((each) => each.r === r && each.c === c));
      if (cells.length) waiting.unshift({ ...change, cells });
      return;
    }
    const many = [change.cells.length.toLocaleString(), there.length.toLocaleString()];
    const file = (now) => now?.formulaText ?? now?.raw ?? now?.cell?.t ?? "";
    const some = (list, words) => list.slice(0, 5).map(words).join("\n") + (list.length > 5 ? "\n…" : "");
    const cells = change.cells.map((cell) => ({ ...cell, r: stands(cell.r), c: across(cell.c) }));
    const gone = cells.some(({ r, c }) => r === null || c === null) || new Set(cells.map(({ r, c }) => keyOf(r, c))).size < cells.length;
    const turned = there.find(({ c }) => across(c) !== c); // (a column of theirs is not where it was)
    const moved = turned ?? there.find(({ r }) => stands(r) !== r);
    const card = { mine, file: one ? file(there[0]?.now) : some(there, (each) => `${nowAt(each)}：${file(each.now)}`) };
    if (gone) {
      const rows = [...new Set(there.filter(({ r }) => stands(r) === null).map(({ r }) => r))];
      const cols = [...new Set(there.filter(({ c }) => across(c) === null).map(({ c }) => c))];
      card.said = turned ? (one ? t("{0} 所在的那一列在你改的时候被别的程序删掉或者挪了位置，Gallery 找不到这一格了，这一处没有保存。", place)
        : t("你在 {0} 改的 {1} 格里，有 {2} 格所在的列被别的程序删掉或者挪了位置，Gallery 找不到它们了，所以都没有保存。", place, ...many))
        : one ? t("{0} 所在的那一行在你改的时候被别的程序改过、删掉或者挪了位置，Gallery 找不到它了，这一处没有保存。", place)
        : t("你在 {0} 改的 {1} 格里，有 {2} 格所在的行被别的程序改过、删掉或者挪了位置，Gallery 找不到它们了，所以都没有保存。", place, ...many);
      card.file = [
        ...(rows.length ? [some(rows, (r) => (answer.rows[r].words?.length ? t("第 {0} 行现在是：{1}", r + 1, answer.rows[r].words.join(" | ")) : t("第 {0} 行现在是空的", r + 1)))] : []),
        ...(cols.length ? [some(cols, (c) => (answer.cols[c].words ? t("{0} 列现在是：{1}", lettersOf(c), answer.cols[c].words) : t("{0} 列现在是空的", lettersOf(c))))] : []),
      ].join("\n");
      card.actions = [{ label: t("用文件里的"), primary: true, run: null }];
    } else {
      const [from, to] = moved ? [moved.r + 1, stands(moved.r) + 1] : [];
      const formula = Boolean(moved) && change.cells.some(({ text, plain }) => isFormula(text) && !plain);
      card.said = turned ? (formula ? (one ? t("{0} 所在的那一列在你改的时候被别的程序挪了位置，这一格现在是 {1}，这个公式没有保存。它是照原来的位置写的，点「接着改」会在 {1} 打开，看一眼它用到的格子再存。", place, nowAt(turned))
          : t("你在 {0} 改的 {1} 格里，有 {2} 格所在的列被别的程序挪了位置（{3} 列到了 {4} 列），所以都没有保存。里面的公式是照原来的位置写的，请在现在的位置重新粘贴或者填充。", place, ...many, lettersOf(turned.c), lettersOf(across(turned.c))))
          : one ? t("{0} 所在的那一列在你改的时候被别的程序挪了位置，这一格现在是 {1}，这一处没有保存。保留你的改动会写进 {1}。", place, nowAt(turned))
          : t("你在 {0} 改的 {1} 格里，有 {2} 格所在的列被别的程序挪了位置（{3} 列到了 {4} 列），所以都没有保存。保留你的改动会写进这些列现在的位置。", place, ...many, lettersOf(turned.c), lettersOf(across(turned.c))))
        : formula ? (one ? t("{0} 所在的那一行在你改的时候被别的程序挪到了第 {1} 行，这个公式没有保存。它是照原来那一行写的，点「接着改」会在 {2} 打开，看一眼它用到的格子再存。", place, to, addressOf(to - 1, change.cells[0].c))
          : t("你在 {0} 改的 {1} 格里，有 {2} 格所在的行被别的程序挪了位置（第 {3} 行到了第 {4} 行），所以都没有保存。里面的公式是照原来的行写的，请在现在的位置重新粘贴或者填充。", place, ...many, from, to))
        : one ? (moved ? t("{0} 所在的那一行在你改的时候被别的程序挪到了第 {1} 行，这一处没有保存。保留你的改动会写进 {2}。", place, to, addressOf(to - 1, change.cells[0].c)) : t("{0} 所在的那一行在你改的时候被别的程序改过，这一处没有保存。", place))
        : moved ? t("你在 {0} 改的 {1} 格里，有 {2} 格所在的行被别的程序挪了位置（第 {3} 行到了第 {4} 行），所以都没有保存。保留你的改动会写进这些行现在的位置。", place, ...many, from, to)
        : t("你在 {0} 改的 {1} 格里，有 {2} 格在这期间被别的程序改过，所以都没有保存。", place, ...many);
      // (what a formula names was said from the row it was typed in: written into another row it would read other cells, and nobody be told)
      card.actions = [
        ...(formula ? (one ? [{ label: t("接着改"), primary: true, run: opened(cells[0].r, null, cells[0].c) }] : [])
          : [{ label: t("保留我的"), primary: true, run: send(() => ({ cells: change.cells.map((cell, i) => ({ ...cell, r: cells[i].r, c: cells[i].c })), base: { ...baseKept({ ...change.base, id: answer.id ?? change.base.id, heads: answer.heads }), version: answer.version, marks: { ...answer.marks } }, asked: false })) }]),
        { label: t("用文件里的"), run: null, ...(formula && !one ? { primary: true } : {}) },
      ];
    }
    cards.add({ place, cell: one ? { sheet: change.base.sheet, ...change.cells[0] } : null, change, card });
  }
  function stepRefused(answer, way) {
    if (answer.reason === "nothing") return;
    if (answer.reason === "no-back") return void say(t("上一步改动太大，撤销不了"));
    if (answer.reason === "moved-on") writer.forget(); // the ones before it are of a file that is gone too
    if (answer.reason === "open") return void say(way === "undo" ? t("Excel 正开着这个文件，关掉以后再撤销") : t("Excel 正开着这个文件，关掉以后再重做"));
    if (answer.reason === "offline") return void say(t("连不上 Gallery，稍后再试"));
    say(told(answer) ?? t("没有写进文件"));
  }

  return {
    /**
     * A change made: `kind` ("typed", "clear", "paste", "fill", "look"; "add-sheet", "rename-sheet", "widths": no cells), `base` (above), `cells`
     * [{ r, c, text, value, file, format, pasted, plain }] (the sheet's own rows and columns; `value` where it is a number or a boolean itself,
     * whatever the cell reads words as; `asSent`), `done(answer)` once it is written; `ask` what is asked of the server for its cells in
     * place of words, `look` how an empty cell typed into looks. Copied cells bring their look: `like` where they were copied (a base: the
     * sheet, the version, the marks of their rows), each cell's `like` its place there, `look` what is drawn of it meanwhile (what of { b, i,
     * a, k, g } is not a plain cell's), `shows` how its value shows there.
     */
    add({ kind, base: from, cells, done = null, ask = null, look = null, like = null }) {
      undone = [];
      // A card of that one cell asked what this answers; a block's has more on it than what is typed over one of its cells.
      if (!ask && cells.length === 1) {
        const [{ r, c }] = cells;
        cards.drop(({ cell }) => cell && cell.sheet === from.sheet && cell.r === r && cell.c === c);
      }
      waiting.push({ kind, base: from, cells, done, ...(ask ? { ask } : {}), ...(look ? { look } : {}), ...(like ? { like } : {}) });
      schedule();
      draw();
    },
    /** Words typed that go nowhere as they are (a formula, the cell locked): kept on a card, `why` a sentence. */
    keep({ sheet, r, c, words, why, again = true }) {
      const place = placeOf(sheet, [{ r, c }]);
      const own = { sheet, r, c, words, why, again };
      cards.add({
        place, cell: { sheet, r, c }, words: own,
        card: { said: t("{0} 没有存进文件：{1}", place, why), mine: words, actions: [...(again ? [{ label: t("接着改"), primary: true, run: () => edit({ sheet: own.sheet, r, c, words: own.words }) }] : []), { label: t("放弃"), run: null }] },
      });
    },
    /** A base that moves on with this page's writes (an open field's); untracked by the function given back. */
    track(each) {
      bases.add(each);
      return () => bases.delete(each);
    },
    /** The words drawn over the cells of sheet `name` ("r:c" → { text, value, file … }), or null. */
    shown: (name) => drawn.get(name) ?? null,
    /** The names of the sheets on their way to the file (./newtab.mjs), and those that sheets in it are to have (a formula may say them). */
    adding: () => underWay().filter(({ kind }) => kind === "add-sheet").map(({ ask }) => ask.name),
    coming: () => underWay().filter(({ ask }) => SHEETS.has(ask?.kind)).map(({ ask }) => ask.name),
    /** What sheet `name` is called once what waits is written. */
    called: (name) => [...settling, ...underWay()].filter((change) => change.kind === "rename-sheet" && change.base.sheet === name).at(-1)?.ask.name ?? name,
    /** Sheet `from` is called `to` in the file: what waits goes by that. */
    renamed(from, to) {
      renames.push({ from, to });
      calledNow([...settling, ...underWay(), ...[...undone].reverse()], [going, lost, ...made], { from, to });
      for (const each of bases) if (each.sheet === from) each.sheet = to;
      for (const { cell, change, words } of cards.list) for (const each of [cell, change, words]) if (each) calledIn(each, { from, to });
      draw();
    },
    /** For what is being made while others are written: a function (change) that has it go by the names sheets were given since it was asked last. */
    since() {
      let seen = renames.length;
      return (change) => {
        for (const each of renames.slice(seen)) calledIn(change, each);
        seen = renames.length;
        return change;
      };
    },
    /** Once the last look on its way to cell `r`, `c` of sheet `name` is in the file (a promise); null: none is. */
    lookWritten(name, r, c) {
      const last = underWay().filter(({ ask, base: from, cells }) => ask?.kind === "look" && from.sheet === name && cells.some((cell) => cell.r === r && cell.c === c)).at(-1);
      if (!last) return null;
      return new Promise((resolve) => {
        const { done } = last;
        last.done = (answer) => {
          done?.(answer);
          resolve();
        };
      });
    },
    /** The columns of sheet `name` drawn wider or narrower, not in the file yet (./widths.mjs): [{ c, px }], the later one of two standing. */
    widths: (name) => [...settling, ...underWay()].flatMap(({ ask, base: { sheet } }) => (ask?.kind === "widths" && sheet === name ? ask.columns : [])),
    /** The bold and italic drawn over the cells of sheet `name` ("r:c" → { b, i }), or null. */
    looks: (name) => looked.get(name) ?? null,
    undo() {
      if (waiting.length) {
        const change = waiting.pop();
        undone.push(change);
        if (held && !(waiting.length || going || lost || made.length)) release(); // (nothing is held any more: what is typed next goes at once)
        draw();
        return void goTo({ sheet: change.base.sheet, ...change.cells[0] });
      }
      if (lost || made.length) return void say(t("连不上 Gallery，稍后再试"));
      if (held && going) return void (recalled += 1);
      writer.undo();
    },
    redo() {
      if (recalled) return void (recalled -= 1);
      if (!undone.length || writer.canRedo) return void writer.redo();
      const change = undone.pop();
      waiting.push(change);
      schedule();
      draw();
      goTo({ sheet: change.base.sheet, ...change.cells[0] });
    },
    /** The reader's word against a lock file (「仍然写进去」): written all the same, now and from now on in this page. */
    anyway() {
      anyway = true;
      release();
      kick();
      draw();
    },
    /** What holds the changes back ({ why, lock, message }), or null. */
    get held() {
      return held;
    },
    get pending() {
      return Boolean(waiting.length || made.length || lost || going || writer.pending);
    },
    get saving() {
      return writer.saving && !held;
    },
    /** Resolves once nothing waits, something holds what does, or `within` ms are over. */
    async settle(within) {
      const until = Date.now() + within;
      if (rest) kick();
      while ((waiting.length || made.length || lost || writer.pending) && Date.now() < until) {
        if (held && !writer.pending) return;
        await Promise.race([writer.pending ? writer.settled() : null, new Promise((resolve) => setTimeout(resolve, 40))].filter(Boolean));
      }
    },
    /** The page may go now: what waits handed to the server, but where something holds the file or the server is away. */
    flush() {
      if (held || lost) return;
      let room = OUTLIVES;
      while (waiting.length) {
        const next = batch(true);
        for (const change of next.changes) change.asked = true;
        made.push(next);
        const body = JSON.stringify({ slug, op: next.op });
        const keepalive = (room -= body.length * 3) > 0;
        void fetch(`${base}/__gallery/folder/sheet-edit`, { method: "POST", keepalive, headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body }).catch(() => {});
      }
      if (made.length && !writer.pending) kick();
    },
    /**
     * What is in no file, to be kept as the page goes (./kept.mjs): each a change, or a request that went and was not answered with its
     * changes; and what stands on the cards: its change, or its words and why they went nowhere.
     */
    keepable() {
      const plain = ({ kind, base: own, cells, ask, look, like, warned, asked }) => ({
        kind, base: baseKept(own), cells: cells.map(asKept), ...(like ? { like: baseKept(like) } : {}),
        ...(ask ? { ask } : {}), ...(look ? { look } : {}), ...(warned ? { warned, alone: true } : {}), ...(asked ? { asked } : {}),
      });
      const sent = [...[lost ?? going].filter((each) => each?.op), ...made].map(({ op, changes }) => ({ op, changes: changes.map(plain) }));
      const stood = cards.list.map(({ change, words }) => (change ? { changes: [plain(change)] } : words ? { words } : null)).filter(Boolean);
      return [...stood, ...sent, ...waiting.map((change) => ({ changes: [plain(change)] }))];
    },
    /** What an earlier page kept (`keepable`), made again here; `{ sheets }` before it, the sheets as that page had them: `renamedSince(sheets)` [{ from, to }]. */
    restore(list, { renamedSince = () => [] } = {}) {
      let [since, own] = [[], []]; // (of the one page whose changes are being gone through: several may have ended)
      const cellFit = ({ r, c, text, value }, ask) => Number.isInteger(r) && Number.isInteger(c)
        && (ask ? ask.kind === "look" : typeof text === "string" && (value === undefined || typeof value === "boolean" || Number.isFinite(value)));
      // (a sheet's own change: no cell)
      const askFit = (ask, cells) => (SHEETS.has(ask?.kind) ? typeof ask.name === "string" && !cells.length : ask?.kind === "widths" ? areWidths(ask.columns) && !cells.length : cells.length > 0);
      const fit = ({ op, changes }) => Array.isArray(changes) && changes.length > 0 && (op === undefined || (KINDS.has(op?.kind) && typeof op.request === "string"))
        && changes.every((change) => isBase(change?.base) && (change.like === undefined || isBase(change.like)) && Array.isArray(change.cells)
          && askFit(change.ask, change.cells) && change.cells.every((cell) => cellFit(cell, change.ask)));
      const make = () => {
        for (const renamed of since) calledNow(own.flatMap(({ changes }) => changes), own, renamed);
        for (const { op, changes: were } of own) {
          const changes = were.map((change) => ({ ...change, earlier: true, ...(op ? { asked: true } : {}) }));
          if (op) made.push({ op: { ...op, view }, changes });
          else waiting.push(...changes);
        }
        own = [];
      };
      for (const each of list.filter((one) => one && typeof one === "object")) {
        const { words } = each;
        if (Array.isArray(each.sheets)) {
          make();
          since = renamedSince(each.sheets);
          continue;
        }
        if (words && typeof words.sheet === "string" && Number.isInteger(words.r) && Number.isInteger(words.c) && typeof words.words === "string") {
          for (const renamed of since) calledIn(words, renamed);
          this.keep({ ...words, why: String(words.why ?? "") });
          continue;
        }
        if (fit(each)) own.push(each);
      }
      make();
      if (!made.length && !waiting.length) return;
      kick();
      draw();
    },
    /** What is not in the file, as the page goes: [{ place, words }], the cells one by one, LISTED of them at most. */
    left() {
      const out = [];
      for (const change of underWay()) {
        for (const { r, c, text } of change.cells) if (out.length < LISTED && !change.ask && (text !== "" || change.kind === "typed")) out.push({ place: `${quoteSheet(change.base.sheet)}!${addressOf(r, c)}`, words: text });
      }
      return out;
    },
  };
}
