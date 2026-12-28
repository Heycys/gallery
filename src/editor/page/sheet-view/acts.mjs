import { t, told } from "../../../shared/i18n/index.mjs";
import { cellCount } from "../../../shared/grid/select.mjs";
import { CELLS_MOST, WHOLE_BOOK, WHOLE_SHEET } from "./edit.mjs";
import { isFormula } from "./formula-words.mjs";
import { createSheetLooks, lookCopied, lookOfEmpty, lookWith } from "./looks.mjs";
import { MAX_COLS, addressOf, mergeAt } from "./map.mjs";

// What the reader's hands do to a workbook's cells (docs/folders.md "Editing a workbook"), each made a change of ./edit.mjs's: a cell
// typed over or opened with what it holds (./field.mjs), cells emptied, a fill down or right, a block pasted, a cut. The places are the
// page's (rows and columns as shown); the change names the sheet's own, so hidden rows and columns are passed over. Taken as the hand
// does it, before anything is waited for: the version, each row's mark, the words still waiting over the cells a fill or a copy reads.
//   - before a cell is typed into, the server says of it (`ready`, asked as the keys rest on it): whether it may be changed and why not
//     (said at the cell, no field opened), the words it holds as they are typed (12.5%, a date in full, '00123: not the rounded words
//     the cell shows), its format's code;
//   - words that will be refused are said under the open field, which stays, the words in it: more than a cell holds, a cell that turned out
//     locked, a formula with a mistake, which is selected (the server asked of it as Enter is pressed, CHECKED at the most: past that, or as
//     another key comes, the field goes and the write is judged as any). The field left another way (a press, the sheet changed, the page going): the
//     words on a card (edits.keep);
//   - a copy inside the workbook and a fill go by what the cells hold (`words`: a number is the number, whatever the format it goes to
//     reads typed words as), never by the rounded words on the clipboard; formulas go as formulas, their references moved as Excel moves
//     them (`moved`), each with the format of the cell it came from. An array's formula goes nowhere: a fill of one is refused, a copy of
//     one is its result (none yet, Excel's to calculate: not pasted, nor what is copied with it), a cut copies only;
//   - words pasted from elsewhere are what typing them gives, a formula too; one that is none here stays the words it is, and is said;
//   - a sheet given another name meanwhile (`renamed`) is the same sheet: what is open, copied, or being made of its cells goes by that name
//     (./edit.mjs `since`).

/** The characters a cell holds, at most (Excel's). */
const TEXT_MOST = 32_767;
const ROWS_MOST = 1_048_576;
/** ms the keys rest on a cell before the server is asked of it. */
const RESTED = 60;
const READY_KEPT = 300;
/** ms a formula typed waits, its field open, for the server's word on it. */
const CHECKED = 400;
/** The rows whose marks go with a change's own on either side (src/server/sheet-writes.mjs ROUND): where a row moved to is told by them. */
const ROUND = 3;

const gaps = (list) => list.some((at, i) => i > 0 && at !== list[i - 1] + 1);
const roundRows = (rows) => {
  const all = new Set();
  for (const row of rows) for (let each = Math.max(0, row - ROUND); each <= row + ROUND; each += 1) all.add(each);
  return all;
};
const lined = (text) => String(text ?? "").replace(/\r\n?/g, "\n").replace(/\n$/, "");

/**
 * `edits` (./edit.mjs), `field` (./field.mjs), `say(words)` a sentence at the cell, `notice(words, tone)` the workbench's toast,
 * `ask(op)` the server's answer to an op that changes nothing, `order` the reader's date order; `model` (./index.mjs): sheet() ({ index,
 * name }, null), idOf(name) (a sheet's number in the file), version(), reading() (a number: the times the file was read again), editable(), locked(answer, sheet), geometry(), places(), rowsShown(), extentPlaces(), rowNumber(d), cellAt(d, p) (as
 * drawn), groundAt(d, p) (what it stands on, or null), marksOf(rows) ({ r: mark }), heads() (the sheet's: which columns these are), placing() (a function (r, c) → { d, p }, null where the row is not read), readRows(area) (a promise: its rows and cells here, or not), selection(), select(area), reveal(d,
 * p), opened(now), closed(), unlisted(now, words) (the cell's list: choices.mjs), openCard(), hush() (the cell's card away), inked(at, cell) (the open field in the colours of a cell with nothing in it), back() (the focus on the grid), advance(how, move), hushWords() (what is offered under the field away).
 */
export function createSheetActs({ edits, field, say, notice, ask, order, model }) {
  let now = null; // the field's: { sheet, r, c, d, p, base, typed, start, known, look (an empty cell's), asked, untrack }
  let clip = null; // what was copied here last: { text, words: wordsNow's promise }
  const kept = new Map(); // `${version}:${sheet}:${r}:${c}` → the server's word of the cell
  const coming = new Set(); // what waits for an answer before it is a change
  const during = (work) => {
    const waited = work.catch((error) => console.error(error)).finally(() => coming.delete(waited));
    coming.add(waited);
    return waited;
  };

  // ---------- a cell, as the server says ----------
  const keyOf = (sheet, r, c) => `${model.version()}:${sheet}:${r}:${c}`;
  function readyOf(at) {
    const known = kept.get(keyOf(at.sheet, at.r, at.c));
    return known?.answer ?? null;
  }
  function askReady(at) {
    const key = keyOf(at.sheet, at.r, at.c);
    const known = kept.get(key);
    if (known) return known.promise;
    const entry = { answer: null, promise: null };
    entry.promise = ask({ kind: "ready", sheet: at.sheet, id: model.idOf(at.sheet), version: model.version(), r: at.r, c: at.c, order }).then((answer) => {
      if (answer?.ok) entry.answer = answer;
      else {
        kept.delete(key);
        if (answer && (WHOLE_BOOK.has(answer.reason) || WHOLE_SHEET.has(answer.reason))) model.locked(answer, at.sheet);
      }
      return answer;
    });
    kept.set(key, entry);
    if (kept.size > READY_KEPT) kept.delete(kept.keys().next().value);
    return entry.promise;
  }
  // The cell at place `d`, `p`: the sheet's own row and column (a merged area's first), null where its row is not read yet.
  function ownAt(d, p) {
    const sheet = model.sheet();
    if (!sheet) return null;
    const place = mergeAt(model.places(), d, p);
    if (place) return { sheet: sheet.name, r: place.area[0], c: place.area[1], d: place.top, p: place.left, merged: true };
    const r = model.rowNumber(d);
    const c = columnAt(p);
    return r === null || c >= MAX_COLS ? null : { sheet: sheet.name, r, c, d, p, merged: false };
  }
  // The sheet's own column of place `p`, past those laid out too (a block pasted at the view's edge).
  function columnAt(p) {
    const { list } = model.geometry();
    return p < list.length ? list[p] : (list.at(-1) ?? -1) + (p - list.length + 1);
  }
  let resting = 0;
  /** The keys came to rest on place `d`, `p`: the server asked of the cell there, before it is typed into. */
  function rested(d, p) {
    clearTimeout(resting);
    if (!model.editable() || now) return;
    resting = setTimeout(() => {
      const at = model.editable() ? ownAt(d, p) : null;
      if (at) void askReady(at);
    }, RESTED);
  }

  // ---------- a cell opened ----------
  // Why words cannot go into the cell as they are, or null. (The server says the same: this only says it before they are gone.)
  function refusedHere(mine, words) {
    if (mine.known?.why) return told(mine.known.why);
    if (words.length > TEXT_MOST) return t("一格最多放 32,767 个字符");
    return model.unlisted?.(mine, words) ?? null;
  }
  // The cell's type and place, kept while it is open (the server says 1 for what is so: src/server/folder-sheets.mjs cellOf).
  const lookOf = (cell, { merged }) => ({ align: ["right", "center"].includes(cell?.a) ? cell.a : "left", valign: cell?.v ? (cell.v === "center" ? "center" : "top") : "bottom", wrap: merged || Boolean(cell?.w), bold: Boolean(cell?.b), italic: Boolean(cell?.i) });
  // How a cell looks, an empty one too, which the grid has nothing of: as the server says (`known`), with what it was just given and is not in the file yet.
  const lookNowOf = ({ sheet, r, c }, known) => lookWith(known?.look, edits.looks(sheet)?.get(`${r}:${c}`));
  // The open field of an empty cell as `known` (the server's) has the cell now.
  function restyled(mine, known) {
    mine.look = lookNowOf(mine, known);
    if (!mine.look) return;
    field.restyle(mine.look);
    model.inked(mine, lookOfEmpty(mine.look));
  }
  // A cell whose row is not read yet (a letter pressed far down a long sheet: its first cell) opens once it is, with all that was typed.
  let opening = null; // { sheet, d, p, words, wrong }
  function openRead(d, p, words, wrong) {
    const sheet = model.sheet();
    if (!sheet) return;
    if (opening?.sheet === sheet.name && opening.d === d && opening.p === p) return void (opening.words = words === null ? opening.words : `${opening.words ?? ""}${words}`);
    const mine = (opening = { sheet: sheet.name, d, p, words, wrong });
    model.reveal(d, p);
    void during(model.readRows({ top: d, left: p, bottom: d, right: p }).then((read) => {
      if (opening !== mine) return;
      opening = null;
      if (read && model.sheet()?.name === mine.sheet && ownAt(d, p)) {
        open(d, p, mine.words, mine.wrong);
        const sel = model.selection();
        if (sel && (sel.r1 !== d || sel.c1 !== p)) leave(); // (the keys went on meanwhile: Enter)
        return;
      }
      say(t("没能读到这些格子，稍后再试"));
    }));
  }
  /** The cell at place `d`, `p` opened: with `words` (typed: it starts anew; `wrong`: given back, where the mistake in them is), else with what it holds. */
  function open(d, p, words = null, wrong = null) {
    if (now) leave();
    const at = ownAt(d, p);
    if (!at) return openRead(d, p, words);
    opening = null;
    const known = readyOf(at);
    if (known?.why && (words === null || [...words].length === 1)) {
      if (words === null) model.openCard();
      return void say(told(known.why));
    }
    const base = { sheet: at.sheet, id: model.idOf(at.sheet), version: model.version(), marks: model.marksOf(roundRows([at.r])), heads: model.heads() };
    // (The marks no window gave, as the server says them of this very version. The change made meanwhile goes by the same base.)
    const marked = (answer) => {
      if (answer.version !== base.version) return;
      base.marks = { ...answer.marks, ...base.marks };
      base.heads ??= answer.heads;
    };
    if (known) marked(known);
    const cell = model.cellAt(at.d, at.p);
    const waiting = edits.shown(at.sheet)?.get(`${at.r}:${at.c}`);
    const mine = { ...at, base, typed: words !== null, start: null, known, look: lookNowOf(at, known), asked: null, untrack: edits.track(base), called: edits.since() };
    now = mine;
    model.hush();
    model.reveal(at.d, at.p);
    const look = lookOf(cell ?? lookOfEmpty(mine.look), at);
    if (!cell) model.inked(at, lookOfEmpty(mine.look));
    if (words !== null) {
      field.show(words, { typed: wrong === null, look });
      if (wrong) mark(words, wrong);
    }
    else if (waiting || known) {
      mine.start = waiting ? waiting.text : known.raw ?? "";
      field.show(mine.start, { look });
    } else field.show("", { expecting: true, placeholder: cell?.s ? "" : cell?.t ?? "", look });
    if (!known) mine.asked = askReady(at);
    model.opened?.(mine);
    // (An empty cell given a look a moment ago, Ctrl+I and typed on: whether that was on or off is the server's word once it is written.)
    if (!cell) void edits.lookWritten(at.sheet, at.r, at.c)?.then(() => askReady(at)).then((answer) => {
      if (now === mine && answer?.ok) restyled(mine, answer);
    });
    if (known) return;
    void mine.asked.then((answer) => {
      if (answer?.ok) marked(answer);
      if (now !== mine) return;
      if (!answer?.ok) {
        const never = answer && (WHOLE_BOOK.has(answer.reason) || WHOLE_SHEET.has(answer.reason));
        if (!field.waiting) {
          if (never) say(told((mine.known = { why: answer }).why)); // the words stay in the field
          return;
        }
        // What the cell holds is not known: nothing to edit.
        const typed = field.words;
        const why = told(answer) ?? t("连不上 Gallery，稍后再试");
        close();
        return void (typed ? edits.keep({ sheet: mine.sheet, r: at.r, c: at.c, words: typed, why }) : say(why));
      }
      mine.known = answer;
      if (cell) mine.look = lookNowOf(at, { look: answer.look ?? mine.look });
      else restyled(mine, { look: answer.look ?? mine.look }); // (an empty cell made bold, or red: known by the server alone)
      if (field.waiting) {
        mine.start = answer.raw ?? "";
        field.setWords(mine.start);
      }
      if (answer.why) say(told(answer.why));
    });
  }
  function close() {
    clearTimeout(now?.checking?.timer);
    now?.untrack();
    now = null;
    field.hide();
    model.closed?.();
  }
  // A mistake of formula `words` shown in the field: { at (from its "="), what }: what it is about selected, else the caret there.
  function mark(words, { at = null, what = "" }) {
    if (!Number.isInteger(at)) return;
    const own = what && words.slice(at, at + what.length).toLowerCase() === what.toLowerCase() ? what.length : 0;
    field.select(at, at + own);
  }
  // The sheets not in the file yet (Excel has it open): a formula may name them, it is written after them.
  function onTheirWay() {
    const sheets = edits.coming();
    return sheets.length ? { coming: sheets } : {};
  }
  // Formula `words` of the open field asked of the server; `go()` where it is well, or where its word is long in coming.
  function check(mine, words, go) {
    const own = (mine.checking = {
      timer: 0,
      go: () => {
        clearTimeout(own.timer);
        mine.checking = null;
        if (now === mine && !field.composing() && field.words === words) go(); // (typed on in it: it stays open)
      },
    });
    own.timer = setTimeout(() => own.go(), CHECKED);
    model.hushWords?.();
    void ask({ kind: "formula", sheet: mine.sheet, r: mine.r, c: mine.c, text: words, order, ...onTheirWay() }).then((answer) => {
      if (now !== mine || mine.checking !== own) return;
      if (answer?.reason !== "formula") return own.go();
      clearTimeout(own.timer);
      mine.checking = null;
      mark(words, answer);
      say(told(answer));
    });
  }
  /** Another key while a formula is asked about: the field is done, and the key is the sheet's. */
  function pressed() {
    if (!now?.checking) return false;
    now.checking.go();
    return true;
  }
  /** The field's words done: `how` "enter", "tab", "arrow" (the keys go on by `move`) or "leave" (the field goes whatever its words). */
  function done(how, move) {
    const mine = now;
    if (!mine) return;
    const words = field.words;
    if (mine.checking) {
      clearTimeout(mine.checking.timer);
      mine.checking = null;
    }
    const goOn = () => {
      close();
      if (how === "leave") return;
      model.back();
      if (move) model.advance(how, move);
    };
    if (field.waiting) {
      // Typed on before the cell's own words came: they go before these.
      if (words) {
        void during(mine.asked.then((answer) => {
          if (!answer?.ok) return edits.keep(mine.called({ sheet: mine.sheet, r: mine.r, c: mine.c, words, why: told(answer) ?? t("连不上 Gallery，稍后再试") }));
          mine.known = answer;
          write(mine, `${answer.raw ?? ""}${words}`);
        }));
      }
      return goOn();
    }
    if (!mine.typed && words === mine.start) return goOn();
    const why = refusedHere(mine, words);
    if (why && how !== "leave") return void say(why);
    const finish = () => {
      goOn();
      write(mine, words);
    };
    if (how !== "leave" && !why && isFormula(words) && mine.known?.code !== "@") return check(mine, words, finish);
    finish();
  }
  function write(mine, words) {
    const why = refusedHere(mine, words);
    if (why) return void edits.keep(mine.called({ sheet: mine.sheet, r: mine.r, c: mine.c, words, why, again: !mine.known?.why }));
    // (in a cell of text "=…" is its words: drawn as such, and none to be filled as a formula)
    edits.add(mine.called({ kind: "typed", base: mine.base, cells: [{ r: mine.r, c: mine.c, text: words, ...(mine.known?.code === "@" ? { plain: true } : {}) }], look: mine.look }));
  }
  const leave = () => done("leave", null);

  // ---------- several cells ----------
  const room = (cells) => {
    if (cells <= CELLS_MOST) return true;
    say(t("一次最多改 {0} 格，这里有 {1} 格，没有改", CELLS_MOST.toLocaleString(), cells.toLocaleString()));
    return false;
  };
  // The part of `area` (places) that has the sheet's cells in it, null for none.
  function within(area) {
    const bottom = Math.min(area.bottom, model.rowsShown() - 1);
    const right = Math.min(area.right, model.extentPlaces() - 1);
    return bottom < area.top || right < area.left ? null : { top: area.top, left: area.left, bottom, right };
  }
  // The cells of `area` a merged area covers are none of their own (its first one is).
  const coveredAt = (places, d, p) => {
    const place = mergeAt(places, d, p);
    return Boolean(place) && (place.top !== d || place.left !== p);
  };
  // What a change of `area` goes by: the version, the marks of its rows and the sheet's heads, once they are here (read where they are not); null, and
  // said, where they do not read, or the file was read again since `seen` (model.reading()): what the hand was at is not there now.
  async function baseOf(sheet, area, seen) {
    const read = await model.readRows(area);
    if (model.reading() !== seen || model.sheet()?.index !== sheet.index) return void say(t("文件刚刚变了，这一下没有做，请再试一次"));
    if (!read) return void say(t("没能读到这些格子，稍后再试"));
    const rows = [];
    for (let d = area.top; d <= area.bottom; d++) {
      const r = model.rowNumber(d);
      if (r !== null) rows.push(r);
    }
    for (const place of model.places()) if (place.bottom >= area.top && place.top <= area.bottom) rows.push(place.area[0]);
    return { sheet: model.sheet().name, id: model.idOf(model.sheet().name), version: model.version(), marks: model.marksOf(roundRows(rows)), heads: model.heads() }; // (its name now: it may have been given another)
  }
  // The marks of the rows a change writes and of those round them, and none besides.
  const baseFor = (base, cells) => {
    const marks = {};
    for (const r of roundRows(cells.map(({ r }) => r))) if (Object.hasOwn(base.marks, r)) marks[r] = base.marks[r];
    return { ...base, marks };
  };

  /** The cells of `area` (what is selected: map.mjs heldBy) emptied, their formats kept. */
  async function clear(area) {
    const sheet = model.sheet();
    const seen = model.reading();
    if (!sheet) return;
    // (Past the sheet's cells there is nothing but what was typed there and is not in the file yet.)
    let own = within(area);
    const placeOf = model.placing();
    for (const [key, { text }] of edits.shown(sheet.name) ?? []) {
      const at = text === "" ? null : placeOf(...key.split(":").map(Number));
      if (!at || at.d < area.top || at.d > area.bottom || at.p < area.left || at.p > area.right) continue;
      own = own ? { top: Math.min(own.top, at.d), left: Math.min(own.left, at.p), bottom: Math.max(own.bottom, at.d), right: Math.max(own.right, at.p) } : { top: at.d, left: at.p, bottom: at.d, right: at.p };
    }
    if (!own || !room(cellCount(own))) return;
    const base = await baseOf(sheet, own, seen);
    if (!base) return;
    const places = model.places();
    const cells = [];
    for (let d = own.top; d <= own.bottom; d++) {
      for (let p = own.left; p <= own.right; p++) {
        if (coveredAt(places, d, p) || !model.cellAt(d, p)) continue;
        const at = ownAt(d, p);
        if (at) cells.push({ r: at.r, c: at.c, text: "" });
      }
    }
    if (cells.length) edits.add({ kind: "clear", base: baseFor(base, cells), cells });
  }

  const looks = createSheetLooks({ edits, say, model, lent: { room, baseOf, baseFor, coveredAt, ownAt } });

  // What the cells of `area` (places) hold, as a change gives it to others: words as they are typed, a number, a boolean; those still waiting
  // as they were typed, the rest the server's. → { rows, cols (the sheet's own), block, own ([{ i, j, file | text, format }]:
  // those that go as formulas), formulas (how many more hold one: an array's), lost (the first of those whose value is not known, "C5", or
  // null), like (the base they were seen on: ./edit.mjs), looks (rows of { look, shows }: how each is drawn) }, or null. `like` moves on with
  // this page's writes till `untrack()`; `called` has `own` go by the names sheets were given since.
  function wordsNow(area) {
    const sheet = model.sheet();
    if (!sheet) return Promise.resolve(null);
    const waiting = new Map(edits.shown(sheet.name) ?? []);
    const places = model.places();
    const rows = [];
    for (let d = area.top; d <= area.bottom; d++) rows.push(model.rowNumber(d));
    const cols = [];
    for (let p = area.left; p <= area.right; p++) cols.push(columnAt(p));
    if (rows.includes(null)) return Promise.resolve(null);
    const covered = rows.map((_, i) => cols.map((__, j) => coveredAt(places, area.top + i, area.left + j)));
    const looks = rows.map((_, i) => cols.map((__, j) => {
      const [d, p] = [area.top + i, area.left + j];
      const cell = covered[i][j] ? null : model.cellAt(d, p);
      return { look: lookCopied(cell, model.groundAt(d, p)), shows: cell?.t };
    }));
    const like = { sheet: sheet.name, id: model.idOf(sheet.name), version: model.version(), marks: model.marksOf(rows), heads: model.heads() };
    const untrack = edits.track(like);
    const called = edits.since();
    return ask({ kind: "words", sheet: sheet.name, id: like.id, version: like.version, heads: like.heads, rows, cols, order }).then((answer) => {
      if (!answer?.ok) return null;
      let lost = null;
      const given = new Map((answer.own ?? []).map((each) => [`${each.i}:${each.j}`, each]));
      const own = [];
      let formulas = answer.formulas - given.size;
      const block = rows.map((r, i) => cols.map((c, j) => {
        if (covered[i][j]) return "";
        const typed = waiting.get(`${r}:${c}`);
        const formula = typed ? (isFormula(typed.text) && typed.text.length > 1 && !typed.plain ? { i, j, ...(typed.file === undefined ? { text: typed.text } : { file: typed.file, format: typed.format }) } : null) : given.get(`${i}:${j}`);
        if (formula) own.push(formula);
        // (a text that begins with "=" still waiting: the ' keeps it one where it goes)
        const words = typed ? typed.value ?? (typed.plain && isFormula(typed.text) ? `'${typed.text}` : typed.text) : answer.words[i][j];
        if (words === null && !formula) lost ??= addressOf(r, c);
        return words ?? "";
      }));
      formulas = Math.max(0, formulas);
      return { rows, cols, block, own, formulas, lost, like, looks, untrack, called };
    }, () => null).then((said) => {
      if (!said) untrack();
      return said;
    });
  }
  // What cell `i`, `j` of `said` (wordsNow's) brings to one that takes it beside its words: the look it has there.
  const lookFrom = (said, i, j) => ({ like: [said.rows[i], said.cols[j]], look: said.looks[i][j].look });
  const likeFrom = ({ like }) => ({ ...like, marks: { ...like.marks } });

  // The formulas `said` holds (wordsNow's) as they read in `rows` and `cols` of sheet `name`, over them as often as they go: a Map "i:j" →
  // { text, file, format }; null, and said, where they cannot be moved.
  async function movedTo(said, { name, rows, cols, cut = false }) {
    if (!said.own.length) return new Map();
    said.called({ cells: said.own });
    const answer = await ask({
      kind: "moved", from: { sheet: said.like.sheet, rows: said.rows, cols: said.cols }, to: { sheet: name, rows, cols }, ...(cut ? { cut } : {}), ...onTheirWay(),
      cells: said.own.map(({ i, j, file, text }) => (file === undefined ? { i, j, text } : { i, j, file })),
    });
    if (!answer?.ok) return void say(told(answer) ?? t("连不上 Gallery，稍后再试"));
    const formats = new Map(said.own.map(({ i, j, format }) => [`${i}:${j}`, format]));
    return new Map(answer.cells.map(({ i, j, text, file }) => {
      const format = formats.get(`${i % said.rows.length}:${j % said.cols.length}`);
      return [`${i}:${j}`, { text, file, ...(format === undefined ? {} : { format }) }];
    }));
  }
  // A cell given `what` (wordsNow's): words as typed, or the value itself, its words, and how it `shows` till the answer is here.
  const cellGiven = (r, c, what, shows) => (typeof what === "string" ? { r, c, text: what } : { r, c, text: typeof what === "boolean" ? String(what).toUpperCase() : String(what), value: what, ...(shows === undefined ? {} : { shows }) });

  /** The first row of `area` (`down`; a row alone: the one above it) or its first column put in the rest of it. */
  async function fill(area, down) {
    const sheet = model.sheet();
    const seen = model.reading();
    const called = edits.since();
    if (!sheet) return;
    const to = { ...area };
    let from;
    if (down) {
      if (to.top === to.bottom) from = to.top - 1;
      else from = to.top++;
    } else if (to.left === to.right) from = to.left - 1;
    else from = to.left++;
    if (from < 0 || !room(cellCount(to))) return;
    const source = down ? { top: from, bottom: from, left: to.left, right: to.right } : { top: to.top, bottom: to.bottom, left: from, right: from };
    const base = await baseOf(sheet, { top: Math.min(source.top, to.top), bottom: to.bottom, left: Math.min(source.left, to.left), right: to.right }, seen);
    if (!base) return;
    const said = await wordsNow(source);
    said?.untrack();
    if (said?.formulas) return void say(t("数组公式不能填充，要用 Excel"));
    if (!said || said.lost) return void say(t("没能读到这些格子，稍后再试"));
    const lineOf = (from, to, at) => Array.from({ length: to - from + 1 }, (_, i) => at(from + i));
    const [rows, cols] = [lineOf(to.top, to.bottom, (d) => model.rowNumber(d)), lineOf(to.left, to.right, columnAt)];
    const formulas = rows.includes(null) ? null : await movedTo(said, { name: base.sheet, rows, cols });
    if (!formulas) return rows.includes(null) ? void say(t("没能读到这些格子，稍后再试")) : undefined;
    if (model.reading() !== seen || model.sheet()?.index !== sheet.index) return void say(t("文件刚刚变了，这一下没有做，请再试一次"));
    const places = model.places();
    const cells = [];
    for (let d = to.top; d <= to.bottom; d++) {
      for (let p = to.left; p <= to.right; p++) {
        const at = coveredAt(places, d, p) ? null : ownAt(d, p);
        if (!at) continue;
        const formula = formulas.get(`${d - to.top}:${p - to.left}`);
        const [i, j] = down ? [0, p - to.left] : [d - to.top, 0];
        cells.push({ ...(formula ? { r: at.r, c: at.c, ...formula } : cellGiven(at.r, at.c, said.block[i][j], said.looks[i][j].shows)), ...lookFrom(said, i, j) });
      }
    }
    if (!cells.length) return;
    const lines = down ? to.bottom - to.top + 1 : to.right - to.left + 1;
    edits.add(called({ kind: "fill", base: baseFor(base, cells), like: likeFrom(said), cells, done: () => notice(down ? t("已向下填充 {0} 行", lines) : t("已向右填充 {0} 列", lines)) }));
  }

  const pastedSaid = (count, { results, asText }) => {
    const cells = count.toLocaleString();
    if (asText) return t("已粘贴 {0} 格，其中 {1} 格的公式这里用不了，按文字放着", cells, asText.toLocaleString());
    return results ? t("已粘贴 {0} 格，数组公式贴成了算出来的数", cells) : t("已粘贴 {0} 格", cells);
  };
  /** `block` (rows of words; `text` the clipboard's) put in from the top left of `area`; over the whole of it where it goes into it evenly. */
  async function paste(block, text, area) {
    const sheet = model.sheet();
    const seen = model.reading();
    const called = edits.since();
    if (!sheet) return;
    let said = null; // the cells copied here, where it is they that are pasted
    if (clip && text !== null && lined(text) === lined(clip.text)) {
      // Copied here: what the cells hold, never the words on the clipboard, which are rounded as shown. Not known of one of them: none.
      said = await clip.words;
      if (!said || (said.lost && !said.formulas)) return void say(t("没能读到这些格子，稍后再试"));
      if (said.lost) return void say(t("复制的格子里，{0} 的公式还没有算出数来，没有粘贴，要用 Excel", said.lost));
      ({ block } = said);
    }
    if (!block?.length) return;
    const tall = block.length;
    const wide = Math.max(...block.map((line) => line.length));
    const [high, across] = [area.bottom - area.top + 1, area.right - area.left + 1];
    const tiled = high % tall === 0 && across % wide === 0;
    const to = { top: area.top, left: area.left, bottom: area.top + (tiled ? high : tall) - 1, right: area.left + (tiled ? across : wide) - 1 };
    const count = cellCount(to);
    if (count > CELLS_MOST) return void say(t("一次最多粘贴 {0} 格，这里有 {1} 格，没有粘贴", CELLS_MOST.toLocaleString(), count.toLocaleString()));
    const base = await baseOf(sheet, to, seen);
    if (!base) return;
    const rows = [];
    for (let d = to.top; d <= to.bottom; d++) rows.push(model.rowNumber(d));
    const cols = [];
    for (let p = to.left; p <= to.right; p++) cols.push(columnAt(p));
    const past = rows.some((r) => r === null || r >= ROWS_MOST) || cols.some((c) => c >= MAX_COLS);
    if (past) return void say(t("工作表的边上放不下这么多格，没有粘贴"));
    const cut = Boolean(said?.own.length) && clip?.cut === true;
    if (cut && [said.rows, said.cols, rows, cols].some(gaps)) return void say(t("剪切的公式放不到隔着隐藏行列的地方，可以改用复制"));
    const formulas = said ? await movedTo(said, { name: base.sheet, rows, cols, cut }) : new Map();
    if (!formulas) return;
    if (model.reading() !== seen || model.sheet()?.index !== sheet.index) return void say(t("文件刚刚变了，这一下没有做，请再试一次"));
    const places = model.places();
    const cells = [];
    for (let d = to.top; d <= to.bottom; d++) {
      for (let p = to.left; p <= to.right; p++) {
        const [r, c] = [rows[d - to.top], cols[p - to.left]];
        const formula = formulas.get(`${d - to.top}:${p - to.left}`);
        const [i, j] = [(d - to.top) % tall, (p - to.left) % wide];
        const words = block[i][j];
        if (words === undefined) continue;
        if (coveredAt(places, d, p)) {
          // (Words for a covered cell go to its area's first; where that is not among those pasted over, nobody would see it written.)
          const { top, left, area: [top0, left0, bottom0, right0] } = mergeAt(places, d, p);
          if (words === "" && !formula) continue;
          if (top < to.top || left < to.left) return void say(t("{0} 是合并的一格，它的左上角不在要粘贴的这一块里，没有粘贴", `${addressOf(top0, left0)}:${addressOf(bottom0, right0)}`));
        }
        cells.push({ ...(formula ? { r, c, ...formula } : cellGiven(r, c, words, said?.looks[i][j].shows)), ...(said ? lookFrom(said, i, j) : isFormula(words) ? { pasted: true } : {}) });
      }
    }
    if (!cells.length) return;
    edits.add(called({
      kind: "paste", base: baseFor(base, cells), ...(said ? { like: likeFrom(said) } : {}), cells,
      done: (answer) => notice(pastedSaid(cells.length, { results: said?.formulas ?? 0, asText: answer?.asText ?? 0 })),
    }));
    model.select(to);
  }

  /** Cells copied (`text` what went to the clipboard): their whole values kept for a paste in this workbook. */
  function copied(area, text) {
    void clip?.words.then((said) => said?.untrack());
    clip = model.editable() ? { text, words: wordsNow(area) } : null;
  }
  /** Cells cut: copied by now, emptied unless one of them is an array's (it would be pasted as its result). */
  async function cut(area) {
    const said = await clip?.words;
    if (!said || (said.lost && !said.formulas)) return void say(t("没能读到这些格子，只复制了，没有剪切"));
    if (said.formulas) return void say(t("选中的格子里有数组公式，只复制了，没有剪切"));
    if (clip) clip.cut = true;
    await clear(area);
  }

  return {
    open, done, leave, close, rested, copied, askReady, pressed,
    clear: (area) => during(clear(area)),
    /** How the cells of `area` look changed (./looks.mjs). */
    look: (area, change) => during(looks.look(area, change)),
    /** How the cells of `area` look, the keys at place `d`, `p` of it (./looks.mjs now). */
    lookNow: (area, d, p) => {
      const at = ownAt(d, p);
      const known = at ? readyOf(at) : null;
      if (at && !known) void askReady(at); // (of a range nothing was asked: here by the time a row of the menu is opened)
      return looks.now(area, at ? lookNowOf(at, known) : null);
    },
    fill: (area, down) => during(fill(area, down)),
    paste: (block, text, area) => during(paste(block, text, area)),
    cut: (area) => during(cut(area)),
    /** Whether something the hand did waits for an answer before it is a change (its cells not read yet). */
    get busy() {
      return coming.size > 0;
    },
    settled: (within) => Promise.race([Promise.all([...coming]), new Promise((resolve) => setTimeout(resolve, within))]),
    /** The field's cell ({ sheet, r, c, d, p }), or null. */
    get now() {
      return now;
    },
    /** Whether the open field holds words of the reader's that are written nowhere. */
    get typing() {
      return Boolean(now) && (field.waiting ? field.words !== "" : now.typed || field.words !== now.start);
    },
    /** The field's place made again (the sheet read anew: its rows may stand elsewhere); null: its row is not shown. */
    moved(d, p) {
      if (now) Object.assign(now, { d, p });
    },
    /** What the server said of cells is of an older file now. */
    forget: () => kept.clear(),
    /** Sheet `from` is called `to` now: the cell open, or on its way to be, is that one's. */
    renamed(from, to) {
      for (const each of [now, opening]) if (each?.sheet === from) each.sheet = to;
    },
  };
}
