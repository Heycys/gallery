import { t } from "../../../shared/i18n/index.mjs";
import { PAGE_THUMB } from "../../../shared/scrollbar/style.mjs";
import { keepView, leaveView, takeView } from "../../../shared/kept-view.mjs";
import { receiptFor } from "../../../shared/save-receipt.mjs";
import { TEXT_LIMITED_LIMIT } from "../../../shared/text-tiers.mjs";
import { REF_STREAM_MOST, fenceTagOf, linesRanges } from "../../../shared/line-reference.mjs";
import { closeCard, closeMenu, menuOpen, openCard, openMenu, cardNode } from "../data-view/cards.mjs";
import { countSaid, sizeSaid } from "../data-view/model.mjs";
import { createScroller } from "../data-view/scroller.mjs";
import { STYLE as DATA_STYLE } from "../data-view/style.mjs";
import { el } from "../data-view/tree.mjs";
import { onPanels, panelRoom } from "../panel.mjs";
import { connectWorkbench } from "../session.mjs";
import { local } from "../storage.mjs";
import { copyText, createTextCards } from "./cards.mjs";
import { fallbackNote } from "./fallback.mjs";
import { GONE_PREFIX, KEPT_PREFIX, PAGE_LOCK, createKeptStore, openTextPages } from "./kept.mjs";
import { watchLeft } from "./left.mjs";
import { keySaid, takeMenu } from "../own-menu.mjs";
import { referenceCopier } from "./line-ref.mjs";
import { pieceNote, recordLines } from "./raw-record.mjs";
import { createMarkdownOutline } from "./md-outline.mjs";
import { chosenOf, createReading, encodingName, rectOf, streamLine } from "./reading.mjs";
import { streamHost } from "./stream-host.mjs";
import { createStrip } from "./strip.mjs";
import { STYLE } from "./style.mjs";

// The plain text page of a file past 20 MB (docs/folders.md "Plain text";
// served by src/server/folder-text.mjs in the place of ./index.mjs, as a data file's page is: no CodeMirror, none of its bytes
// loaded): a .log or .txt of any size read a window of lines at a time (src/server/text-kinds/stream.mjs: the server's index of
// where its lines start, built while the page is read), never held, never written. As the data viewer draws its rows
// (../data-view/scroller.mjs: millions of lines in one scroller, a window of them drawn), every line one row of 20px in the code's
// font, its number at its left, none wrapped, a line past 10,000 characters cut with its own mark ("…还有 N 字"); 显示 › 字体大小 (T3) its
// lines of the monospace's height at its step (./reading.mjs streamLine: 20px at the default), the top line kept where it was as the size changes:
//   - the top bar's tools: 搜索 (the file searched as a stream, in the file's order, the lines that hold the words listed: a card),
//     跟随末尾 (the file appended to: the lines that come shown, the window kept at the end; the reader scrolling up lets go; a pill
//     says how many came while it was not followed), 显示 (the font, the encoding), the facts at the foot of 更多;
//   - an encoding that is not UTF-8 (found or chosen) said over the lines as a text's is (./reading.mjs);
//   - the reader's words kept in this browser of the file (./kept.mjs: a page of it on the edit tier that left them unwritten, the
//     file since grown past 20 MB) on the kept card (./cards.mjs, read only: 丢掉, 复制全文, 下载成文件), and what the browser
//     took away of them to make room said (GPT's cross-check S4-9c, 2026-12-13: the stream page had no card, its file's kept
//     words found by no page);
//   - 复制引用给 Agent (R3, docs/folders.md "Copying a reference"; below): whole lines by the file's own numbers, Ctrl+Alt+C and
//     the rows' own menu in place of the browser's (复制, 全选, the reference's two rows), the page command's answer copyRefCommand;
//   - a Markdown file past 20 MB shown as its raw text (A6, config.source.fallback): a line on top saying why (./fallback.mjs), the top
//     bar's 大纲 (./md-outline.mjs: its headings by its lines, one scan of the file within a time), the reader's words of its document
//     view kept in this browser on the kept card (./left.mjs).
// The same page is the embed's windowed page (docs/folders.md "A large text in the embed": ../embed-stream.mjs) where a host was set
// before it loaded (./stream-host.mjs): its data, its windows and its session the host's, no stream of the folder's events.

const host = streamHost();
const config = host?.config ?? JSON.parse(document.getElementById("gallery-data")?.textContent ?? "{}");
const slug = config.slug;
// The source view's raw lines of a file past 20 MB (A5, src/server/folder-source.mjs: config.source): its reads through the source
// routes (`source: true`), its own stream, where the reader was kept apart from the document view's (its key's ?view=).
const source = config.source ?? null;
const viewSlug = source ? `${slug}?view=${source.face}` : slug;
// Why the file is shown as its raw text, not as a document (A6): "large" here, a Markdown file past 20 MB; or null.
const fallback = source?.fallback ?? null;
const name = String(config.name ?? "");
const PAGE = 100;
const PAGES_KEPT = 80;
const NO_MODALS = { open: () => [], listen() {}, closeTop: () => false };
const POLL_MS = 350;

const style = document.createElement("style");
style.textContent = `${STYLE}\n${DATA_STYLE}\n${`
  .tvs-root { display: flex; flex-direction: column; height: 100vh; box-sizing: border-box; }
  /* Its scrollbar the Gallery document's (the user's 2026-12-18 item 87: the system's own bar, the page's thumb on no track). */
  .tvs-scroll { position: relative; flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; scrollbar-width: auto; scrollbar-color: ${PAGE_THUMB} transparent; outline: none; }
  .tvs-row { position: absolute; left: 0; top: 0; display: flex; height: var(--tvs-line, 20px); width: max-content; min-width: 100%; font: var(--tv-size) / var(--tvs-line, 20px) var(--tv-font); color: var(--tv-text); white-space: pre; }
  .tvs-row:hover { background: var(--ge-hover); }
  .tvs-num { position: sticky; left: 0; flex: none; box-sizing: border-box; width: calc(var(--tvs-digits, 6) * 1ch + 28px); padding: 0 14px 0 12px; text-align: right; color: var(--tv-number); font-size: var(--tv-number-size); font-variant-numeric: tabular-nums; font-family: var(--tv-mono); background: var(--tv-bg); user-select: none; }
  .tvs-text { flex: none; padding: 0 calc(24px + var(--tv-strip, 0px)) 0 4px; } /* the widest line's end scrolled out from under the preview strip */
  .tvs-hit { background: var(--tv-match-now); border-radius: 2px; }
  .tvs-row[data-hit] { background: var(--tv-match); }
  .tvs-row[data-picked] { background: var(--tv-select); }
  .tvs-status { position: absolute; left: 16px; bottom: 12px; padding: 4px 10px; border-radius: 12px; background: var(--ge-fill); color: var(--ge-tx2); font: 12.5px/1.4 var(--tv-ui-font); pointer-events: none; }
  .tvs-status[hidden] { display: none; }
  .tvs-pill { position: absolute; right: calc(24px + var(--tv-strip, 0px)); bottom: 16px; height: 28px; padding: 0 12px; border: 0; border-radius: 14px; background: var(--ge-btn-primary); color: var(--ge-btn-primary-text); font: 13px/28px var(--tv-ui-font); cursor: pointer; }
  .tvs-pill:hover { background: var(--ge-btn-primary-hover); }
  .tvs-pill[hidden] { display: none; }
  .tvs-search { display: flex; flex-direction: column; gap: 6px; width: min(520px, calc(100vw - 32px)); padding: 6px; }
  .tvs-search-row { display: flex; align-items: center; gap: 6px; }
  .tvs-field { flex: 1 1 auto; min-width: 0; height: 30px; padding: 0 10px; border: 0; border-radius: var(--ge-r-ctl); outline: 0; background: var(--ge-field); color: var(--ge-tx); font: inherit; font-size: 14px; }
  .tvs-field:focus { box-shadow: 0 0 0 2px var(--ge-focus); }
  .tvs-toggle { flex: none; height: 30px; padding: 0 8px; border: 0; border-radius: var(--ge-r-ctl); background: transparent; color: var(--ge-tx2); font: inherit; font-size: 13px; cursor: pointer; }
  .tvs-toggle:hover { background: var(--ge-hover); }
  .tvs-toggle[aria-pressed="true"] { background: var(--ge-btn-primary); color: var(--ge-btn-primary-text); }
  .tvs-results { max-height: 320px; overflow: auto; overscroll-behavior: contain; margin: 0 -6px; scrollbar-width: thin; }
  .tvs-result { display: flex; gap: 10px; width: 100%; padding: 4px 12px; border: 0; background: transparent; color: var(--ge-tx); font: inherit; font-size: 13px; line-height: 1.5; text-align: left; cursor: pointer; }
  .tvs-result:hover, .tvs-result[aria-selected="true"] { background: var(--ge-hover); }
  .tvs-result-n { flex: none; min-width: 5.5em; color: var(--ge-tx3); font-variant-numeric: tabular-nums; }
  .tvs-result-text { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: pre; font-family: var(--tv-mono); font-size: 12.5px; }
  .tvs-result-text mark { background: var(--tv-match-now); color: inherit; border-radius: 2px; }
  .tvs-search-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 28px; padding: 0 2px; color: var(--ge-tx2); font-size: 12.5px; }
  .tvs-more { height: 26px; padding: 0 8px; border: 0; border-radius: var(--ge-r-ctl); background: transparent; color: var(--ge-tx); font: inherit; font-size: 12.5px; cursor: pointer; }
  .tvs-more:hover { background: var(--ge-hover); }
`}`;
document.head.append(style);
document.documentElement.style.setProperty("--tv-mono", 'var(--tv-font-code, "SFMono-Regular", Menlo, Consolas, "PT Mono", "Liberation Mono", Courier, monospace)');

const root = el("div", "tv tvs-root");
const scroll = el("div", "tvs-scroll");
scroll.setAttribute("data-gallery-scroll-root", "");
scroll.tabIndex = 0;
scroll.setAttribute("role", "log");
scroll.setAttribute("aria-label", name);
const stage = el("div", "dv-stage");
const spacer = el("div", "dv-spacer");
scroll.append(stage, spacer);
const status = el("div", "tvs-status");
status.hidden = true;
const pill = el("button", "tvs-pill");
pill.type = "button";
pill.hidden = true;
root.append(scroll, status, pill);
document.body.append(root);

// ---------- what the page knows of its file ----------
const state = {
  gen: config.stream?.gen ?? 0,
  total: config.stream?.total ?? 0,
  done: Boolean(config.stream?.done),
  size: Number(config.size) || 0,
  progress: config.stream?.progress ?? 0,
  chosen: null, // the encoding the reader chose (or null: the file's own)
};
let following = false;
let came = 0; // lines that came while the page was not at the end
const pages = new Map(); // page number -> { lines, at }
const asking = new Set(); // page numbers asked and not answered yet

const encodingOf = (facts) => (facts.encoding === "utf-8" && !facts.chosen && !facts.guessed ? null : { id: facts.encoding, guessed: facts.guessed, chosen: facts.chosen, partial: 0, bom: facts.bom });
config.encoding = config.encoding ?? null;
const digits = () => String(Math.max(1, state.total)).length;

async function post(route, body) {
  if (host?.post) return host.post(route, body);
  try {
    const response = await fetch(`${config.base}${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Gallery-Token": config.token },
      body: JSON.stringify({ slug, ...(source ? { source: true } : {}), ...body }),
    });
    return await response.json().catch(() => ({ ok: false, reason: response.status >= 500 ? "busy" : "failed" }));
  } catch {
    return { ok: false, reason: "offline" };
  }
}
const encodingParam = () => (state.chosen ? { encoding: state.chosen } : {});

// ---------- the reading (font, encodings) ----------
const lineNow = () => streamLine(reading.size, reading.basis);
// The lines in tiny at the right edge (./strip.mjs; its text below, "the preview strip"): none in an embed.
const strip = host ? null : createStrip({ root });
const reading = createReading({
  config,
  root,
  name,
  slug,
  post,
  notice: (text, tone) => session?.notice({ text, tone }),
  // The font or its size changed: the rows as tall as a line of that size, the line at the top kept there.
  onFont: () => {
    root.style.setProperty("--tvs-line", `${lineNow()}px`);
    const top = scroller.topRow();
    scroller.set({ rowHeight: lineNow() });
    scroller.scrollToRow(top);
    scroller.redraw();
  },
  onEncoding(id) {
    state.chosen = id;
    forget();
    reading.showNote(root);
    void ask(0);
    tellBar();
  },
  // Its 显示 card opened or closed: the top bar told (its button grey while it is open).
  onMenu: () => tellBar(),
  strip,
});

// ---------- the lines ----------
const drawn = new Map(); // line (from 0) -> its row's node
let hit = null; // { row, words, matchCase }: the line a search result took the reader to
// The lines (from 0) of the record a CSV's or JSONL's table handed as the reader switched to 原文, its row picked there (A7: marked), and the
// line it is put at the top at once the index has read that far (null: none, or the reader scrolled meanwhile).
let picked = null; // { first, last }
// 复制引用给 Agent's rows (R3, below): the reader's selection, { anchor, focus, caret, gen }, lines from 1 (caret: a press's alone).
let selectedRows = null;
let pending = null; // target row while the background index catches up
let awaitingRecord = false;
function cancelJump() {
  pending = null;
  awaitingRecord = false;
}
let wide = 0; // the widest row drawn so far, px (the scroll's width)
const lineAt = (at) => pages.get(Math.floor(at / PAGE))?.lines[at % PAGE] ?? null;

function forget() {
  pages.clear();
  asking.clear();
  for (const node of drawn.values()) node.remove();
  drawn.clear();
}

// The words of a line, the first match of the search's words marked (the line a result took the reader to), a cut line's mark after.
function wordsOf(line, at) {
  const text = el("span", "tvs-text");
  const words = line.t;
  const found = hit && hit.row === at ? (hit.matchCase ? words : words.toLowerCase()).indexOf(hit.matchCase ? hit.words : hit.words.toLowerCase()) : -1;
  if (found >= 0) text.append(document.createTextNode(words.slice(0, found)), el("span", "tvs-hit", words.slice(found, found + hit.words.length)), document.createTextNode(words.slice(found + hit.words.length)));
  else text.append(document.createTextNode(words));
  if (line.m) text.append(el("span", "tv-cut", line.a ? t("…还有约 {0} 字", Number(line.m).toLocaleString("en-US")) : t("…还有 {0} 字", Number(line.m).toLocaleString("en-US"))));
  return text;
}
function fill(node, at) {
  const line = lineAt(at);
  node.dataset.state = line ? "line" : "wait";
  node.toggleAttribute("data-hit", Boolean(hit && hit.row === at));
  node.toggleAttribute("data-picked", Boolean(picked && at >= picked.first && at <= picked.last));
  const number = el("span", "tvs-num", String(at + 1));
  node.replaceChildren(number, ...(line ? [wordsOf(line, at)] : []));
}

function paint({ first, last, topOf }) {
  for (const [at, node] of drawn) {
    if (at < first || at > last) {
      node.remove();
      drawn.delete(at);
    }
  }
  const fresh = [];
  // The rows in the order of their lines on the stage (a row drawn is put before the next one below it), so that a selection from
  // one row to another holds the rows between (R3: 复制引用给 Agent, and the browser's own copy).
  const below = [...drawn.keys()].sort((a, b) => a - b);
  let next = 0;
  for (let at = first; at <= last; at++) {
    let node = drawn.get(at);
    const line = lineAt(at);
    if (!node) {
      node = el("div", "tvs-row");
      node.dataset.line = String(at + 1);
      node.setAttribute("role", "row");
      drawn.set(at, node);
      while (next < below.length && below[next] < at) next++;
      stage.insertBefore(node, next < below.length ? drawn.get(below[next]) : null);
      fresh.push(node);
      fill(node, at);
    } else if ((node.dataset.state === "line") !== Boolean(line)) {
      fill(node, at); // its page came
      fresh.push(node);
    }
    node.style.transform = `translateY(${Math.round(topOf(at))}px)`;
  }
  root.style.setProperty("--tvs-digits", String(digits()));
  // The scroll as wide as the widest line seen (a row is as wide as its words).
  let grew = false;
  for (const node of fresh) {
    const width = node.offsetWidth;
    if (width > wide) {
      wide = width;
      grew = true;
    }
  }
  if (grew) {
    spacer.style.width = `${wide}px`;
    stage.style.width = `${wide}px`;
  }
  want(first, last);
  strip?.changed();
}

root.style.setProperty("--tvs-line", `${lineNow()}px`);
const scroller = createScroller(scroll, { rowHeight: lineNow(), head: 0, draw: paint });

// ---------- reading windows ----------
// Page `page` asked of the file unless all its lines are here, or on their way.
function askMissing(page) {
  const have = pages.get(page);
  if (have && have.lines.length >= Math.min(PAGE, state.total - page * PAGE)) return;
  if (!asking.has(page)) void ask(page);
}
function want(first, last) {
  const from = Math.floor(Math.max(0, first - PAGE) / PAGE);
  const to = Math.floor(Math.min(Math.max(0, state.total - 1), last + 2 * PAGE) / PAGE);
  // The pages the window holds first, then those around it.
  const order = [];
  for (let page = Math.floor(first / PAGE); page <= Math.floor(last / PAGE); page++) order.push(page);
  for (let page = from; page <= to; page++) if (!order.includes(page)) order.push(page);
  for (const page of order) {
    if (page < 0 || page * PAGE >= Math.max(1, state.total)) continue;
    askMissing(page);
  }
  // The pages far from the window go (the least recently drawn first).
  if (pages.size > PAGES_KEPT) {
    const keep = Math.floor(first / PAGE);
    for (const key of [...pages.keys()].sort((a, b) => Math.abs(b - keep) - Math.abs(a - keep))) {
      if (pages.size <= PAGES_KEPT) break;
      pages.delete(key);
    }
  }
}
// The facts of an answer taken in: another generation (the file written anew, an encoding chosen) forgets what was read.
// Returns false for an answer of a generation older than the one the page has (it came late: nothing of it taken).
let whole = state.done; // the index has read the whole file once: more lines are lines appended
function took(answer) {
  if (answer.gen < state.gen) return false;
  if (answer.gen !== state.gen) {
    state.gen = answer.gen;
    forget();
  }
  state.size = answer.size;
  state.done = answer.done;
  state.progress = answer.progress;
  const next = answer.total;
  if (next !== state.total) {
    const before = state.total;
    state.total = next;
    totalChanged(before, next);
    strip?.changed("text");
  } else if (answer.done) goPending();
  if (answer.done) whole = true;
  config.encoding = encodingOf(answer);
  return true;
}
async function ask(page) {
  asking.add(page);
  const answer = await post("/__gallery/folder/text-window", { from: page * PAGE, count: PAGE, ...encodingParam() });
  asking.delete(page);
  if (!answer.ok) return;
  const was = state.gen;
  if (!took(answer)) return;
  if (state.gen !== was) reading.showNote(root);
  const have = pages.get(page);
  if (!have || answer.lines.length >= have.lines.length) pages.set(page, { lines: answer.lines, at: Date.now() });
  scroller.redraw();
  strip?.changed("text");
  tellBar();
}
// The index still reading, or the file just written: the facts again, now and then, till it is done.
let pollTimer = 0;
function poll() {
  if (pollTimer || state.done) return;
  pollTimer = setTimeout(async () => {
    pollTimer = 0;
    await facts();
    poll();
  }, POLL_MS);
}
async function facts() {
  const answer = await post("/__gallery/folder/text-window", { from: 0, count: 1, ...encodingParam() });
  if (!answer.ok) return;
  if (answer.size <= (host ? host.whole ?? 0 : TEXT_LIMITED_LIMIT)) return window.__galleryEditReload(); // not a text to stream any more: its page is made again
  const was = state.gen;
  if (!took(answer)) return;
  if (state.gen !== was) {
    reading.showNote(root);
    scroller.redraw();
  }
  status.hidden = state.done;
  if (!state.done) status.textContent = t("已读 {0} 行…", countSaid(state.total));
  tellBar();
}

// ---------- the preview strip (./strip.mjs) ----------
// Of the lines read so far, one row each. Its lines not here are asked of the file once the reader rests (a page of them comes: drawn
// again), so that a drag down a long file asks for nothing on its way. Marked: the matches found, the record picked, the rows selected.
const LINE_PLACES = 100_000; // a line's places in the strip's text (a line is cut at 10,000 characters: no two lines share one)
let wanting = 0;
strip?.start({
  watch: scroll,
  scroller: scroll,
  frame() {
    const box = scroll.getBoundingClientRect();
    const line = lineNow();
    const whole = state.total * line;
    return {
      top: box.top,
      bottom: box.top + scroll.clientHeight,
      right: box.left + scroll.clientWidth,
      width: box.width,
      line,
      wrap: 0,
      start: box.top - scroller.at,
      fits: whole <= scroll.clientHeight,
      at: scroller.at,
      most: whole - scroll.clientHeight,
    };
  },
  count: () => state.total,
  line: (number) => ({ from: number * LINE_PLACES, words: lineAt(number - 1)?.t ?? null }),
  topLine() {
    const row = scroller.topRow();
    return { line: row + 1, share: (scroller.at - scroller.topOf(row)) / lineNow() };
  },
  marks(from, to, put) {
    const lines = (kind, first, last) => {
      const start = Math.max(from, first * LINE_PLACES);
      const end = Math.min(to, (last + 1) * LINE_PLACES - 1);
      if (start <= end) put(kind, start, end);
    };
    if (picked) lines("select", picked.first + 1, picked.last + 1);
    if (selectedRows && !selectedRows.caret) lines("select", Math.min(selectedRows.anchor, selectedRows.focus), Math.max(selectedRows.anchor, selectedRows.focus));
    const cased = (words) => (search.matchCase ? words : words.toLowerCase());
    for (const { n } of search.found) {
      const at = n * LINE_PLACES >= from && n * LINE_PLACES <= to ? cased(lineAt(n - 1)?.t ?? "").indexOf(cased(search.words)) : -1;
      if (at >= 0) put("find", n * LINE_PLACES + at, n * LINE_PLACES + at + search.words.length);
    }
  },
  want(first, last) {
    clearTimeout(wanting);
    wanting = setTimeout(() => {
      for (let page = Math.floor((first - 1) / PAGE); page * PAGE < last; page++) askMissing(page);
    }, 200);
  },
  goTo(line, share) {
    cancelJump();
    scroller.scrollToAt((line - 1 + share) * lineNow() - scroll.clientHeight / 2);
  },
  scrollTo(at) {
    cancelJump();
    scroller.scrollToAt(at);
  },
  wheel(event) {
    if (event.ctrlKey) return;
    cancelJump();
    const step = event.deltaMode === 1 ? lineNow() : event.deltaMode === 2 ? scroll.clientHeight : 1;
    scroller.scrollToAt(scroller.at + event.deltaY * step);
    scroll.scrollLeft += event.deltaX * step;
  },
});
if (strip) document.addEventListener("selectionchange", () => strip.changed("marks"));

// ---------- following ----------
// The line count changed (the index read further, the file was appended to): the window is where it was, or the end when followed.
function totalChanged(before, now) {
  scroller.set({ count: now });
  goPending();
  if (following) goEnd();
  else if (whole && before > 0 && now > before) {
    came += now - before;
    pill.hidden = false;
    pill.textContent = t("有 {0} 行新内容@line", countSaid(came));
  }
  scroller.redraw();
}
// The window put at the end by the page itself (the scroll that follows goes down or nowhere: only a scroll up is the reader's).
const goEnd = () => scroller.scrollToEnd();
function follow(on) {
  if (on) cancelJump();
  if (following === on) return;
  following = on;
  if (on) {
    came = 0;
    pill.hidden = true;
    goEnd();
  }
  tellBar();
}
pill.addEventListener("click", () => follow(true));
// The reader at the end follows; scrolling up lets go.
let lastTop = 0;
scroll.addEventListener("scroll", () => {
  const up = scroll.scrollTop < lastTop - 1;
  lastTop = scroll.scrollTop;
  if (scroller.count === 0) return;
  if (scroller.atEnd()) {
    if (!following && state.done) {
      following = true;
      came = 0;
      pill.hidden = true;
      tellBar();
    }
  } else if (following && up) {
    following = false;
    tellBar();
  }
}, { passive: true });

// ---------- searching the file ----------
let search = { words: "", matchCase: false, found: [], next: 0, done: true, running: false, gen: 0, picked: -1 };
const searchRun = { token: 0 };
function jump(result) {
  const row = result.n - 1;
  hit = { row, words: search.words, matchCase: search.matchCase };
  selectedRows = null; // the line a result took the reader to is the one a reference is of now (R3)
  seekRow(row - 3);
  for (const node of drawn.values()) node.toggleAttribute("data-hit", false);
  const node = drawn.get(row);
  if (node) fill(node, row);
  scroller.redraw();
}
async function searchMore(card, fresh) {
  if (search.running) return;
  if (fresh) search = { ...search, found: [], next: 0, done: false, gen: state.gen, picked: -1 };
  if (!search.words) return void drawResults(card);
  search.running = true;
  const token = ++searchRun.token;
  drawResults(card);
  const answer = await post("/__gallery/folder/text-search", { q: search.words, from: search.next, matchCase: search.matchCase, gen: search.gen, ...encodingParam() });
  search.running = false;
  if (token !== searchRun.token) return;
  if (!answer.ok) {
    // The file was written anew meanwhile: its lines are others; the search starts again.
    if (answer.reason === "changed") {
      state.gen = answer.gen;
      return void searchMore(card, true);
    }
    search.done = true;
    return void drawResults(card);
  }
  search.found.push(...answer.found);
  search.next = answer.next;
  search.done = answer.done;
  drawResults(card);
  // Not enough yet and the file goes on: the scan goes on (a few calls, each within the server's time budget).
  if (!search.done && search.found.length === 0) void searchMore(card, false);
}
let resultsNode = null;
let footNode = null;
function drawResults(card) {
  strip?.changed("marks");
  if (!resultsNode?.isConnected) return;
  resultsNode.replaceChildren();
  search.found.forEach((result, at) => {
    const row = el("button", "tvs-result");
    row.type = "button";
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(at === search.picked));
    row.append(el("span", "tvs-result-n", t("第 {0} 行@text", countSaid(result.n))));
    const text = el("span", "tvs-result-text");
    const lower = search.matchCase ? result.t : result.t.toLowerCase();
    const needle = search.matchCase ? search.words : search.words.toLowerCase();
    const found = lower.indexOf(needle);
    if (result.head) text.append(document.createTextNode("…"));
    if (found >= 0) {
      text.append(document.createTextNode(result.t.slice(0, found)), el("mark", "", result.t.slice(found, found + needle.length)), document.createTextNode(result.t.slice(found + needle.length)));
    } else text.append(document.createTextNode(result.t));
    if (result.tail) text.append(document.createTextNode("…"));
    row.append(text);
    row.addEventListener("click", () => {
      search.picked = at;
      jump(result);
      drawResults(card);
    });
    resultsNode.append(row);
  });
  footNode.replaceChildren();
  const said = search.running ? t("正在搜索…")
    : !search.words ? ""
    : search.found.length === 0 ? (search.done ? t("没有找到") : t("正在搜索…"))
    : t("找到 {0} 处{1}", countSaid(search.found.length), search.done ? "" : t("，还没搜完"));
  footNode.append(el("span", "", said));
  if (!search.done && !search.running && search.words && search.found.length) {
    const more = el("button", "tvs-more", t("继续往下搜"));
    more.type = "button";
    more.addEventListener("click", () => void searchMore(card, false));
    footNode.append(more);
  }
}
function searchCard(anchor, done) {
  openCard(anchor, (card) => {
    card.classList.add("dv-search-card");
    const box = el("div", "tvs-search");
    const row = el("div", "tvs-search-row");
    const field = el("input", "tvs-field");
    field.type = "search";
    field.placeholder = t("搜索整个文件…");
    field.setAttribute("aria-label", t("搜索整个文件"));
    field.value = search.words;
    const matchCase = el("button", "tvs-toggle", "Aa");
    matchCase.type = "button";
    matchCase.setAttribute("aria-pressed", String(search.matchCase));
    matchCase.setAttribute("aria-label", t("区分大小写"));
    matchCase.dataset.tip = t("区分大小写");
    row.append(field, matchCase);
    resultsNode = el("div", "tvs-results");
    resultsNode.setAttribute("role", "listbox");
    footNode = el("div", "tvs-search-foot");
    box.append(row, resultsNode, footNode);
    card.append(box);
    let timer = 0;
    const run = () => {
      clearTimeout(timer);
      searchRun.token++;
      search.running = false;
      search.words = field.value;
      void searchMore(card, true);
    };
    field.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(run, 400);
    });
    field.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Escape") {
        closeCard();
      } else if (event.key === "Enter") {
        event.preventDefault();
        if (search.words !== field.value) return run();
        // Enter again: the next result (the first one not yet seen), the search going on when it ran out.
        const next = search.picked + 1;
        if (next < search.found.length) {
          search.picked = next;
          jump(search.found[next]);
          drawResults(card);
        } else if (!search.done) void searchMore(card, false);
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const next = Math.max(0, Math.min(search.found.length - 1, search.picked + (event.key === "ArrowDown" ? 1 : -1)));
        if (search.found[next]) {
          search.picked = next;
          jump(search.found[next]);
          drawResults(card);
          resultsNode.children[next]?.scrollIntoView({ block: "nearest" });
        }
      }
    });
    matchCase.addEventListener("click", () => {
      search.matchCase = !search.matchCase;
      matchCase.setAttribute("aria-pressed", String(search.matchCase));
      run();
    });
    drawResults(card);
    queueMicrotask(() => field.focus());
  }, { onClose: done });
}

// ---------- the top bar ----------
// Its first lines (as read in the encoding shown now) holding U+0000: a UTF-16 file with no byte-order mark, or no text at all, said
// as the edited page says it (why "binary", src/server/folder-text.mjs streamState: the file is never read whole, those lines tell).
const nulFirst = () => (pages.get(0)?.lines ?? config.stream?.lines ?? []).some((line) => String(line?.t ?? "").includes("\u0000"));
const lockedSaid = () => (nulFirst() ? t("这个文件里有空字符（U+0000），可能是不带 BOM 的 UTF-16 或二进制文件，Gallery 只能看、不改它")
  : config.encoding ? t("这个文件不是 UTF-8 编码，Gallery 只能看、不改它") : t("这个文件超过 20 MB，Gallery 只能看、不改它"));
const SOURCE_KINDS = { markdown: "Markdown", "gallery-html": "HTML", "web-html": "HTML", csv: "CSV", jsonl: "JSONL" };
function factsOf() {
  const lines = state.done ? t("{0} 行@line", countSaid(state.total)) : t("已读 {0} 行@line", countSaid(state.total));
  const kind = source ? SOURCE_KINDS[config.format] ?? "" : /\.log$/i.test(name) ? "LOG" : "TXT";
  const encoding = config.encoding ? encodingName(config.encoding.id) : "UTF-8";
  return [[kind, lines, sizeSaid(state.size)].join(" · "), encoding];
}
const barOf = () => ({
  views: [],
  tools: [
    // 搜索 on (blue, the user's of 2026-12-16) while its card is open; 显示 open (grey) while its card is.
    { id: "search", label: t("搜索"), icon: "search", on: openTool === "search" && Boolean(cardNode()) },
    { id: "follow", label: t("跟随末尾"), icon: "follow", on: following },
    { id: "view", label: t("显示"), icon: "font", open: reading.menuOpen },
    ...(mdOutline?.tools() ?? []),
  ],
  facts: factsOf(),
  readOnly: lockedSaid(),
  ...(fallback ? { fallback } : {}),
  ...(source && !fallback ? { face: source.face } : {}), // which view it is, as ./index.mjs says it
});
let session = null;
let mdOutline = null; // a Markdown file shown as its raw text: its headings by its lines (./md-outline.mjs, A6)
let left = null; // and the reader's words of its document view kept in this browser (./left.mjs)
let keptCards = null; // the kept card (below)
const flags = () => ({ editing: false, pending: false, saving: false, offline: false, conflicts: keptCards?.count ?? 0, unfit: 0, changed: false });
let said = "";
function tellBar() {
  const next = JSON.stringify([flags(), barOf()]);
  if (next === said) return;
  said = next;
  session?.update();
}
let openTool = null;
function useTool(tool, anchor) {
  if (mdOutline?.tool(tool)) return;
  if (tool === "follow") return follow(!following);
  const rect = rectOf(anchor);
  if (openTool === tool && (menuOpen() || cardNode())) {
    closeMenu();
    closeCard();
    openTool = null;
    return;
  }
  window.focus();
  openTool = tool;
  const done = () => {
    if (openTool === tool) openTool = null;
    tellBar();
  };
  if (tool === "search") searchCard(rect, done);
  else if (tool === "view") reading.menu(anchor, done);
  else openTool = null;
  tellBar();
}
// Ctrl+F (⌘F): the file's search, not the browser's (which finds in the few lines drawn).
addEventListener("keydown", (event) => {
  if (host && !host.search) return;
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "f") {
    event.preventDefault();
    if (!cardNode()) useTool("search", null);
  }
});
// Search words opened here (搜索文档's hit): the first line that holds them.
async function reveal({ text: words }) {
  const query = String(words ?? "").replace(/\s+/g, " ").trim();
  if (!query) return { ok: false, reason: "missing" };
  const answer = await post("/__gallery/folder/text-search", { q: query, from: 0, limit: 1, ...encodingParam() });
  const [first] = answer.ok ? answer.found : [];
  if (!first) return { ok: false, reason: "missing" };
  search = { ...search, words: query, matchCase: false };
  jump(first);
  return { ok: true };
}

// ---------- 复制引用给 Agent (R3; docs/folders.md "Copying a reference") ----------
// The lines a reference is of are whole lines by the file's own numbers (each row's data-line, never its place in the window): the
// reader's selection of rows (from the row its anchor is in to the row its focus is in, either way round; kept as it was while those
// rows scroll out of what is drawn and the selection's ends fall onto the stage, so that a selection extended far down holds from
// where it began), else, a right press, the row under the pointer, else the row a press put the caret in, the record a table handed
// (A7: picked), the line a search result took the reader to, the top line. Their words from the pages the page holds, the rest asked
// of the file a window at a time; past REF_STREAM_MOST lines the place alone, said first. No version (the page has no hash of the
// file's bytes) and no draft (it never writes). Its ways in: Ctrl+Alt+C (⌘⌥C), the rows' own menu (../own-menu.mjs takeMenu: a right
// press, the menu key, Shift+F10) with 复制, 全选 and the reference's two rows, and copyRefCommand (the page command copy-ref's answer).
const REF_WINDOW = 400; // the most lines a text-window gives (src/server/text-kinds/stream.mjs WINDOW_MOST)
const refNotice = (text, tone) => session?.notice({ text, tone, room: panelRoom() });
const refCopier = referenceCopier({ name, notice: refNotice });
const refFence = fenceTagOf(config.path ?? name);
let refMenu = false; // the menu open is the rows' (a scroll closes it)
const rowOf = (node) => (node?.nodeType === 1 ? node : node?.parentElement)?.closest?.(".tvs-row") ?? null;
const rowLine = (row) => Number(row.dataset.line);
const onStage = (node) => Boolean(node) && stage.contains(node);
document.addEventListener("selectionchange", () => {
  const selection = getSelection();
  if (!selection?.rangeCount) return void (selectedRows = null);
  const anchor = rowOf(selection.anchorNode);
  const focus = rowOf(selection.focusNode);
  if (selection.isCollapsed) {
    if (anchor && onStage(anchor)) selectedRows = { anchor: rowLine(anchor), focus: rowLine(anchor), caret: true, gen: state.gen };
    else if (!(selectedRows && !selectedRows.caret && onStage(selection.anchorNode))) selectedRows = null; // a selection whose rows went is kept
    return;
  }
  const a = anchor && onStage(anchor) ? rowLine(anchor) : onStage(selection.anchorNode) && selectedRows ? selectedRows.anchor : null;
  const f = focus && onStage(focus) ? rowLine(focus) : onStage(selection.focusNode) && selectedRows ? selectedRows.focus : null;
  if (a === null && f === null) return void (selectedRows = null);
  selectedRows = { anchor: a ?? f, focus: f ?? a, caret: false, gen: anchor && focus ? state.gen : selectedRows?.gen ?? state.gen };
});
const liveSelection = () => {
  const selection = getSelection();
  return Boolean(selection?.rangeCount) && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(stage);
};
// The lines a reference is of now (above): { first, last, gen, point }, or null (no line yet).
function refLines(point = null) {
  const span = (from, to, gen = state.gen) => {
    const most = Math.max(1, state.total);
    const first = Math.min(Math.max(1, Math.min(from, to)), most);
    return { first, last: Math.min(Math.max(first, Math.max(from, to)), most), gen, point };
  };
  if (selectedRows && !selectedRows.caret && (liveSelection() || !point)) return span(selectedRows.anchor, selectedRows.focus, selectedRows.gen);
  const under = point ? rowOf(document.elementFromPoint(point.left, point.top)) : null;
  if (under && onStage(under)) return span(rowLine(under), rowLine(under));
  if (selectedRows?.caret) return span(selectedRows.anchor, selectedRows.anchor, selectedRows.gen);
  if (picked) return span(picked.first + 1, picked.last + 1);
  if (hit && drawn.has(hit.row)) return span(hit.row + 1, hit.row + 1);
  if (!state.total) return null;
  const top = scroller.topRow() + 1;
  return span(top, top);
}
// Where a card of lines `span` stands: under the rows of them drawn (above them when there is no room below), at the pointer's
// point for a right press, else near the window's top.
function refRect(span) {
  if (span.point) return span.point;
  const view = scroll.getBoundingClientRect();
  const left = view.left + 72;
  const boxes = [...drawn.entries()].filter(([at]) => at + 1 >= span.first && at + 1 <= span.last).map(([, node]) => node.getBoundingClientRect());
  if (!boxes.length) return { left, right: left, top: view.top + 40, bottom: view.top + 40 };
  const top = Math.max(view.top, Math.min(...boxes.map((box) => box.top)));
  const bottom = Math.min(view.bottom, Math.max(...boxes.map((box) => box.bottom)));
  return { left, right: left, top, bottom: Math.max(top, bottom) };
}
// The rows' focus back once a card goes, and the selection as it was where its rows are still drawn.
function refBack(saved) {
  return () => {
    if (!document.hasFocus()) return;
    scroll.focus({ preventScroll: true });
    if (!saved || !rowOf(saved.startContainer)?.isConnected || !rowOf(saved.endContainer)?.isConnected) return;
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(saved);
  };
}
const savedRange = () => (liveSelection() ? getSelection().getRangeAt(0).cloneRange() : null);
// The words of lines `first` to `last` (from 1) of generation `gen`: those of the pages held, the rest asked a window at a time.
// { ok, lines } ({ t, m } each), or { ok: false, reason } ("changed": the file written anew meanwhile, its lines others now).
async function refWords(first, last, gen) {
  const out = Array.from({ length: last - first + 1 }, (_, at) => lineAt(first - 1 + at));
  for (let at = 0; at < out.length;) {
    if (out[at]) {
      at++;
      continue;
    }
    let count = 1;
    while (at + count < out.length && !out[at + count] && count < REF_WINDOW) count++;
    const answer = await post("/__gallery/folder/text-window", { from: first - 1 + at, count, ...encodingParam() });
    if (!answer.ok) return { ok: false, reason: answer.reason ?? "failed" };
    if (answer.gen !== gen || state.gen !== gen || !answer.lines?.length) return { ok: false, reason: "changed" };
    answer.lines.slice(0, count).forEach((line, index) => {
      out[at + index] = line;
    });
    at += Math.min(count, answer.lines.length);
  }
  return { ok: true, lines: out };
}
/**
 * Copy the reference of lines `lines` (refLines'; none: the reader's now, `point` a right press's) with note `note`: { ok, text }
 * once on the clipboard; { ok: false, reason: "asking" } while a card asks (long, a line cut, past REF_STREAM_MOST lines), "changed"
 * (said: the file was written anew since they were selected), "missing"; `answer` (the page command's): its text given back.
 */
async function copyRef({ note = "", answer = false, point = null, lines = null, saved = savedRange() } = {}) {
  const span = lines ?? refLines(point);
  if (!span) return { ok: false, reason: "missing" };
  const changed = () => {
    refNotice(t("文件刚变了，重新选一次"), "info");
    return { ok: false, reason: "changed" };
  };
  if (span.gen !== state.gen) return changed();
  let ranges;
  if (span.last - span.first + 1 > REF_STREAM_MOST) ranges = [{ startLine: span.first, endLine: span.last, excerpt: null, cut: [] }];
  else {
    const words = await refWords(span.first, span.last, span.gen);
    if (!words.ok && words.reason === "changed") return changed();
    if (!words.ok) {
      refNotice(t("没能读到这几行，稍后再复制"), "error");
      return { ok: false, reason: words.reason };
    }
    ranges = linesRanges(words.lines, span.first);
  }
  const ref = { path: config.ref?.path ?? config.path ?? name, full: Boolean(config.ref?.full), ranges, language: refFence, version: null, draft: null, extra: null, note };
  return refCopier.copy(ref, { at: () => refRect(span), back: refBack(saved), answer, most: REF_STREAM_MOST });
}
/**
 * The page command copy-ref's answer (the top bar's 更多, R4's row: `commands` below; its being answered is what shows the row): { ok:
 * true, text, said } for the workbench to write, nothing written here; { ok: false, reason } else ("asking": this page's card asks
 * and writes it; "changed", "missing").
 */
export const copyRefCommand = () => copyRef({ answer: true });

// The rows' menu: 复制 and 全选 (the browser's, of the rows drawn), then the reference's two rows, at the pointer or the lines.
async function openRefMenu(point) {
  const span = refLines(point);
  const saved = savedRange();
  const back = refBack(saved);
  const copyWords = async () => {
    back();
    let done = false;
    try {
      done = document.execCommand("copy");
    } catch {}
    if (!done) await copyText(getSelection().toString());
  };
  const selectDrawn = () => {
    const rows = [...drawn.entries()].sort((a, b) => a[0] - b[0]).map(([, node]) => node);
    if (!rows.length) return;
    scroll.focus({ preventScroll: true });
    const start = rows[0].querySelector(".tvs-text") ?? rows[0];
    const end = rows.at(-1).querySelector(".tvs-text") ?? rows.at(-1);
    getSelection().setBaseAndExtent(start, 0, end, end.childNodes.length);
  };
  const shown = (span) => ({ path: config.ref?.path ?? config.path ?? name, ranges: [{ startLine: span.first, endLine: span.last }] });
  const items = [
    { label: t("复制"), hint: keySaid("mod+c"), disabled: !saved, run: () => void copyWords() },
    { label: t("全选"), hint: keySaid("mod+a"), run: selectDrawn },
    { separator: true },
    { label: t("复制引用给 Agent"), hint: keySaid("mod+alt+c"), disabled: !span, run: () => void copyRef({ lines: span, saved }) },
    { label: t("写一句意见再复制…"), disabled: !span, run: () => refCopier.noteCard(shown(span), { at: () => refRect(span), back, done: (note) => copyRef({ note, lines: span, saved }) }) },
  ];
  refMenu = true;
  const label = t("文本的菜单");
  await openMenu(point ?? (span ? refRect(span) : scroll.getBoundingClientRect()), items, { label, icons: false, least: 240, gap: 2, onClose: () => {
    refMenu = false;
  } });
  document.querySelector(`.ge-pop[aria-label="${CSS.escape(label)}"]`)?.setAttribute("data-lr-menu", ""); // line-ref.mjs's look
}
takeMenu(scroll, { open: ({ point }) => void openRefMenu(point) });
scroll.addEventListener("scroll", () => {
  if (refMenu && menuOpen()) closeMenu();
}, { passive: true });
// Ctrl+Alt+C (⌘⌥C): at once, no note (never in a field: the search's, a note's).
addEventListener("keydown", (event) => {
  if (!(event.ctrlKey || event.metaKey) || !event.altKey || event.shiftKey) return;
  if (event.code !== "KeyC" && event.key.toLowerCase() !== "c") return;
  if (event.target?.closest?.("input, textarea, [contenteditable]")) return;
  event.preventDefault();
  void copyRef();
});

function ready() {
  requestAnimationFrame(() => {
    document.documentElement.setAttribute("data-doc-ready", "");
    document.documentElement.dataset.firstScreen = String(Math.round(performance.now()));
    session = (host?.connect ?? connectWorkbench)({
      slug,
      snapshot: () => ({ title: name, icon: null, state: flags(), bar: barOf() }),
      commands: {
        // Nothing to hand in: `held` while its card shows words this browser keeps already (an earlier page's: kept here, stored),
        // else `nothing`; no version it stands by (shared/save-receipt.mjs; session/guard.ts closeReport).
        "prepare-close": async () => receiptFor({ left: flags().conflicts > 0, cards: flags().conflicts > 0 }, null),
        "data-tool": async ({ tool, anchor = null }) => {
          if (typeof tool !== "string") return { ok: false, reason: "tool" };
          useTool(tool, anchor);
          return { ok: true };
        },
        reveal: async (message) => reveal(message),
        // 复制引用给 Agent of the top bar's 更多 (R4's row, R3's lines: copyRefCommand above): the text for the workbench to write.
        "copy-ref": async () => copyRefCommand(),
        // Line `line` (from 1) at the top of the window (gallery open --line: the workbench's address ?line=); the window holds no editor,
        // so no line is selected.
        "reveal-line": async ({ line } = {}) => {
          if (!Number.isFinite(Number(line))) return { ok: false, reason: "missing" };
          seekRow(Math.round(Number(line)) - 1);
          return { ok: true };
        },
      },
      modals: NO_MODALS,
    });
    toldRoom = panelRoom();
    session?.noticeRoom(toldRoom);
  });
}

// ---------- the reader's words kept in this browser (./kept.mjs; GPT's cross-check S4-9c) ----------
// This page as long as it lives, its Web Lock held as the text page's is (it keeps nothing itself: another page knows it open).
const PAGE_ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const locks = globalThis.navigator?.locks ?? null;
try {
  locks?.request(`${PAGE_LOCK}${PAGE_ID}`, () => new Promise(() => {})).catch(() => {});
} catch {}
const store = createKeptStore({ storage: local, slug, page: PAGE_ID, liveness: () => openTextPages(locks) });
// The card of the newest entry kept by a page no longer open: read only (nothing of a stream is edited): 丢掉, 复制全文, 下载成文件.
keptCards = createTextCards({
  keepMine: () => {},
  takeTheirs: () => {},
  restore: () => {},
  drop: (item) => {
    if (item.key === "left" && left) return left.drop();
    store.drop(item.key);
    return showKept();
  },
  dismissGone: () => {
    store.dismissGone();
    keptCards.gone(null);
  },
  // A Markdown file shown as its raw text: its kept words are the editor's, put back once the file edits again (A6).
  lockedSaid: () => (fallback ? t("这个文件现在只能看，这些改动放不回去。等它又能在 Gallery 里编辑时，打开它会自动放回去（放不回的会列出来）；也可以先复制全文，或者下载成文件。") : null),
  name,
});
let showing = 0;
async function showKept() {
  const mine = ++showing;
  await store.refreshAlive();
  if (mine !== showing) return;
  watchKeepers();
  keptCards.kept(left?.item() ?? store.visible()[0] ?? null);
  tellBar();
}
const showGone = () => keptCards.gone(store.goneNote());
// Another open page that kept words of this file: when it closes, its words this page's to show (the lock it held, given).
const watched = new Set();
function watchKeepers() {
  if (!locks) return;
  for (const other of store.openKeepers()) {
    if (watched.has(other)) continue;
    watched.add(other);
    locks.request(`${PAGE_LOCK}${other}`, { mode: "shared" }, () => {
      watched.delete(other);
      void showKept();
    }).catch(() => watched.delete(other));
  }
}
addEventListener("storage", (event) => {
  if (event.key === null || event.key.startsWith(`${KEPT_PREFIX}${slug}:`)) void showKept();
  if (event.key === null || event.key === `${GONE_PREFIX}${slug}`) showGone();
});
// The workbench's toasts stand above the cards (panel.mjs panelRoom), as the text page's.
let toldRoom = 0;
onPanels(() => queueMicrotask(() => {
  const room = panelRoom();
  if (room === toldRoom) return;
  toldRoom = room;
  session?.noticeRoom(room);
}));

// ---------- where the reader was ----------
const handed = takeView(viewSlug);
window.__galleryViewNow = () => ({ x: scroll.scrollLeft, y: scroller.at, top: null, row: scroller.topRow() });
addEventListener("pagehide", () => leaveView(viewSlug, window.__galleryViewNow()));
window.__galleryEditReload = () => {
  keepView(viewSlug, window.__galleryViewNow());
  if (session) session.reload();
  else location.reload();
};

// ---------- the look ----------
addEventListener("doc-theme-request", (event) => {
  const theme = event.detail?.theme;
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
});

// ---------- the stream: the file changed ----------
const events = host ? { close() {} } : new EventSource(`${config.base}/__gallery/events?slug=${encodeURIComponent(slug)}${source ? `&view=${source.face}` : ""}`);
events.onmessage = (event) => {
  const text = String(event.data);
  // 字体大小 (T3): another tab of this file chose one, or the default of every text page changed.
  if (text.startsWith("text-look ")) return void reading.toldSize(text.slice(10).trim());
  // (The source view's own stream says "source <hash>": src/server/folder-source.mjs.)
  if (!text.startsWith(source ? "source " : "report ")) return;
  const hash = text.slice(7).split(" ")[0];
  if (hash === config.sse) return;
  config.sse = hash;
  state.done = false; // the index goes on from the last line: asked again till it is done
  mdOutline?.refresh();
  void facts().then(poll);
};
addEventListener("pagehide", () => events.close(), { once: true });

// ---------- first ----------
const first = config.stream?.lines ?? [];
if (first.length >= Math.min(PAGE, state.total)) pages.set(0, { lines: first.slice(0, PAGE), at: Date.now() });
scroller.set({ count: state.total });
reading.showNote(root);
// A Markdown file shown as its raw text (A6): why, on a line over the lines; its headings; the reader's words of its document view.
if (fallback) {
  const why = fallbackNote(config);
  if (why) root.prepend(why);
  mdOutline = createMarkdownOutline({
    slug,
    post,
    goTo: (line) => seekRow(line - 1),
    topLine: () => scroller.topRow() + 1,
    scrollTarget: scroll,
    ask: () => encodingParam(),
    changed: () => tellBar(),
  });
  left = watchLeft({ slug, onChange: () => void showKept() });
}
if (handed && Number.isFinite(handed.row)) seekRow(handed.row);
// The source view of a file past 20 MB holds a piece of it at a time: said on a line over its lines (A7). A record its table handed
// (./raw-record.mjs): its lines at the top once the index has read that far, all of them marked where the reader had picked its row.
if (source && !fallback) root.prepend(pieceNote());
// An outline or search can return before the stream knows that many lines.
// Keep only the latest destination. A reader scrolling away takes precedence.
function seekRow(row) {
  awaitingRecord = false;
  follow(false);
  pending = Math.max(0, row);
  goPending();
}
function goPending() {
  if (pending === null || (pending >= state.total && !state.done)) return;
  scroller.scrollToRow(Math.min(pending, Math.max(0, state.total - 1)));
  if (state.done || scroller.topRow() >= pending - 1) pending = null;
  if (picked) for (const [at, node] of drawn) fill(node, at);
  scroller.redraw();
}
for (const kind of ["wheel", "pointerdown", "keydown"]) scroll.addEventListener(kind, cancelJump, { passive: true });
if (source && handed?.from === "document" && handed.record) {
  awaitingRecord = true;
  void recordLines(post, handed.record, { wait: 60000 }).then((place) => {
    if (!place || !awaitingRecord) return;
    if (place.picked) picked = { first: place.line - 1, last: place.endLine - 1 };
    seekRow(place.line - 1);
    poll();
  });
}
status.hidden = state.done;
if (!state.done) status.textContent = t("已读 {0} 行…", countSaid(state.total));
const chosen = chosenOf(slug);
if (chosen && chosen !== config.encoding?.id) {
  state.chosen = chosen;
  forget();
  void ask(0);
}
poll();
store.sweep();
showGone();
void showKept();
ready();
// A host's page (./stream-host.mjs): what it reads and moves of this one.
host?.mounted?.({
  root, scroll, stage, scroller, state,
  /** Line `at` (from 0) as read ({ t, m?, e? }), or null. */
  lineAt,
  /** Line `at`'s row as drawn, or null. */
  rowOf: (at) => drawn.get(at) ?? null,
  /** The words of lines `first` to `last` (from 1) of generation `gen` (refWords above). */
  refWords,
  /** The facts asked again (another version of the text): another generation's lines read anew. */
  refresh: () => facts(),
  /** What was read let go but the pages of the rows drawn (a page hidden). */
  release() {
    const kept = new Set([...drawn.keys()].map((at) => Math.floor(at / PAGE)));
    for (const page of [...pages.keys()]) if (!kept.has(page)) pages.delete(page);
  },
  redraw: () => scroller.redraw(),
});
