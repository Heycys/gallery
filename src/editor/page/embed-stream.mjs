import { selectionQuote } from "../../shared/host-quote.mjs";
import { speakIn } from "../../shared/i18n/index.mjs";
import { lineStarts } from "../../shared/text-lines.mjs";
import { setStreamHost } from "./text-view/stream-host.mjs";

// The embed's windowed page (docs/folders.md "A large text in the embed"; the multi-host plan's H17, 3.8): a panel's page of a text
// past 2 MB and up to 20 MB (its data's `windowed`, src/server/embed-source.mjs), read only, a window of its lines at a time. Built
// as one ES module of its own (kit/embed-stream.js: src/render/embed-build.mjs), which the page's script (./embed-page.mjs) imports on
// such a page alone, in the place of the text surface: no CodeMirror, no renderer, no language colored. What it is:
//   - the folders' stream page (./text-view/stream.mjs: one row a line, its number beside it, a line past 10,000 characters cut with
//     its mark, a window of rows drawn of millions), its host this page (./text-view/stream-host.mjs): its lines asked of
//     /e/<capability>/window (from, count, the version shown: src/server/embed-window.mjs), never of a folder; no stream of events
//     (a snapshot never changes; a buffer's change comes as the host's `changed`, the version taken in by ./embed-page/v2.mjs's
//     follow: showFresh below); no search of the file (Ctrl+F the browser's, of the rows drawn); its words in the panel's language;
//   - where the reader is (placeNow: the top row's line, how far its top is above the window's), the reader put at a line (goTo), a
//     line marked, as ./embed-page/view.mjs asks of a surface (useSurface); the rows' cache let go but the window's as the page is
//     hidden (forget);
//   - what the reader selected: its two ends kept by line and character (a row scrolled out keeps its end), said as a selection's
//     lines and characters (selectionSaid), quoted of whole lines asked of the window with enough lines around them for the quote's
//     words before and after (quote: host-quote's selectionQuote of that part, its lines and offsets the text's own); a selection
//     longer than a window of whole lines gives, no quote (too-large);
//   - a reveal of a line, of an offset (its line asked of the window), of a quote of this version (its lines); a heading's, none (no
//     outline is made of it), a quote of another version not found again here (lost: the page's note says why).

const CONTEXT_LINES = 8; // lines around a quote's, at first
const CONTEXT_CHARS = 256; // the characters around a quote its words before and after are read of (host-quote's webExcerpt's)
const WINDOW_MOST = 400; // a window's lines at most (src/server/embed-window.mjs)
const NOTICE_SHOWN = 2400;
const ENDINGS = ["", "\n", "\r\n", "\r"];

/**
 * The windowed page of a panel's page (above): `config` (the page's data), `view` (./embed-page/view.mjs). Resolves its controller,
 * or null for a page that is not windowed: { windowed: true, canEdit(), setMode(), keys(), showFresh(), selectionSaid(), quote(ask,
 * { doc }), reveal(message, { ofThisVersion }), putBack(), hasWords(), copyMine(), revoked(), late(), dispose() }.
 */
export async function mountText({ config, view }) {
  const facts = config.windowed;
  if (!facts || typeof facts !== "object") return null;
  speakIn(config.lang);
  const shownView = config.view === "raw" ? "raw" : "source";
  const docPath = String(config.doc?.path ?? "");
  const name = docPath.split("/").at(-1) ?? "";
  let disposed = false;

  // ---------- the window ----------
  async function windowOf(query) {
    if (disposed) return { ok: false, reason: "gone" };
    const params = new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value)]));
    if (typeof config.doc?.sha256 === "string") params.set("v", config.doc.sha256);
    try {
      const response = await fetch(`${config.base}window?${params}`, { cache: "no-store", credentials: "omit", redirect: "error" });
      const answer = await response.json().catch(() => null);
      if (!answer || typeof answer !== "object") return { ok: false, reason: "failed" };
      // (No longer a text a window of lines shows: its page made again.)
      if (answer.reason === "reload") location.reload();
      return answer;
    } catch {
      return { ok: false, reason: "offline" };
    }
  }
  const asStream = (answer) => (answer.ok ? { ok: true, gen: answer.gen, size: answer.size, total: answer.total, done: true, progress: 1, encoding: "utf-8", guessed: false, chosen: false, bom: Boolean(config.windowed?.bom), from: answer.from, lines: answer.lines } : answer);

  // ---------- notices (a reference copied) ----------
  let notice = null;
  let noticeTimer = 0;
  const say = ({ text } = {}) => {
    if (!text) return;
    notice?.remove();
    window.clearTimeout(noticeTimer);
    notice = document.createElement("div");
    notice.className = "embed-note";
    notice.setAttribute("role", "status");
    const words = document.createElement("span");
    words.className = "embed-note-text";
    words.textContent = text;
    notice.append(words);
    document.body.append(notice);
    noticeTimer = window.setTimeout(() => notice?.remove(), NOTICE_SHOWN);
  };

  // ---------- the stream page, this page its host ----------
  let api = null;
  const mounted = new Promise((resolve) => {
    setStreamHost({
      config: {
        slug: `embed:${config.panel}`, name, path: docPath, ref: { path: docPath, full: false }, format: config.doc?.format ?? null,
        size: facts.size, encoding: null, look: null, sse: null, base: "", token: null,
        stream: { gen: facts.gen, total: facts.total, done: true, progress: 1, lines: Array.isArray(facts.lines) ? facts.lines : [] },
      },
      whole: 0,
      search: false,
      post: async (route, body) => (route === "/__gallery/folder/text-window" ? asStream(await windowOf({ from: body.from, count: Math.min(WINDOW_MOST, Math.max(1, body.count)) })) : { ok: false, reason: "unsupported" }),
      connect: () => ({ notice: say, update() {}, noticeRoom() {}, reload: () => location.reload() }),
      mounted: (made) => resolve(made),
    });
  });
  // (The lines page the page was sent with goes: the stream's rows in its place.)
  document.querySelector("body > main")?.remove();
  document.body.classList.add("tv-body", "embed-window");
  try {
    await import("./text-view/stream.mjs");
  } catch {
    return null;
  }
  api = await mounted;
  const { scroller, scroll, stage } = api;

  // ---------- where the reader is ----------
  const placeNow = () => {
    if (!scroller.count) return null;
    const row = scroller.topRow();
    return { view: shownView, line: row + 1, top: Math.round(scroller.topOf(row) - scroller.at) };
  };
  const goTo = (line, top = 0) => {
    const row = Math.max(0, Math.min(Math.round(line) - 1, Math.max(0, scroller.count - 1)));
    scroller.scrollToAt(Math.max(0, scroller.topOf(row) - top));
    return api.rowOf(row);
  };
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  // Line `line` put `top` px below the window's top and marked once its row is drawn.
  async function show(line, top = 48) {
    goTo(line, top);
    api.redraw();
    for (let tries = 0; tries < 20; tries++) {
      await frame();
      const row = api.rowOf(line - 1);
      if (row) {
        view.mark(row);
        return true;
      }
    }
    return false;
  }

  // ---------- what the reader selected ----------
  const rowOf = (node) => (node?.nodeType === 1 ? node : node?.parentElement)?.closest?.(".tvs-row") ?? null;
  const onStage = (node) => Boolean(node) && stage.contains(node);
  // Point (node, offset) of the selection as { line (from 1), at (its character in the line, UTF-16) }, or null (not in a row).
  function pointOf(node, offset) {
    const row = rowOf(node);
    if (!row || !onStage(row)) return null;
    const line = Number(row.dataset.line);
    const text = row.querySelector(".tvs-text");
    const read = api.lineAt(line - 1);
    const shown = read ? read.t.length : 0;
    const whole = read ? read.t.length + (read.m ?? 0) : 0;
    if (!text) return { line, at: 0 };
    // (In the cut's mark: the line's end, past the characters shown.)
    if ((node.nodeType === 1 ? node : node.parentElement)?.closest(".tv-cut")) return { line, at: whole };
    if (!text.contains(node)) {
      const after = node === row ? offset > [...row.childNodes].indexOf(text) : false;
      return { line, at: after ? shown : 0 };
    }
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(node, offset);
    return { line, at: Math.min(range.toString().length, shown) };
  }
  let ends = null; // { anchor, focus }
  const tracked = () => {
    const selection = getSelection();
    if (!selection?.rangeCount) {
      ends = null;
      return;
    }
    // (Collapsed on the stage, out of every row: the rows of its two ends gone as they scrolled out, the selection kept; in a row: a
    // caret, nothing selected.)
    if (selection.isCollapsed) {
      if (rowOf(selection.anchorNode) || !onStage(selection.anchorNode)) ends = null;
      return;
    }
    const anchor = pointOf(selection.anchorNode, selection.anchorOffset);
    const focus = pointOf(selection.focusNode, selection.focusOffset);
    // (An end whose row scrolled out stays where it was: the selection kept as it was made.)
    const kept = (point, before, node) => point ?? (onStage(node) ? before : null);
    const next = { anchor: kept(anchor, ends?.anchor ?? null, selection.anchorNode), focus: kept(focus, ends?.focus ?? null, selection.focusNode) };
    ends = next.anchor && next.focus ? next : null;
  };
  document.addEventListener("selectionchange", tracked);
  const ordered = () => {
    if (!ends) return null;
    const { anchor, focus } = ends;
    const [start, end] = anchor.line < focus.line || (anchor.line === focus.line && anchor.at <= focus.at) ? [anchor, focus] : [focus, anchor];
    return start.line === end.line && start.at === end.at ? null : { start, end };
  };
  // The selection's lines and its characters (of the lines read; those not read count none): selectionChanged's.
  const selectionSaid = () => {
    const span = ordered();
    if (!span) return null;
    let chars = 0;
    for (let line = span.start.line; line <= span.end.line; line++) {
      const read = api.lineAt(line - 1);
      const length = read ? read.t.length + (read.m ?? 0) : 0;
      const from = line === span.start.line ? span.start.at : 0;
      const to = line === span.end.line ? span.end.at : length + 1;
      chars += Math.max(0, to - from);
    }
    return { view: shownView, lines: { start: span.start.line, end: span.end.line }, chars, kind: "text" };
  };

  // Whole lines `from` to `to` (from 1) of the version shown, of the generation its rows are (the server's per panel: one more as its
  // words change, an undo's too): { ok, at (the first's offset), lines } or { ok: false, reason } ("changed": another generation).
  async function wholeLines(from, to) {
    const lines = [];
    let at = null;
    for (let line = from; line <= to;) {
      const count = Math.min(WINDOW_MOST, to - line + 1);
      const answer = await windowOf({ from: line - 1, count, whole: 1 });
      if (!answer.ok || !Array.isArray(answer.lines) || !answer.lines.length) return { ok: false, reason: answer.reason ?? "failed" };
      // (Lines of another generation than the rows shown, a newer version not taken in yet: not the words on the screen.)
      if (answer.gen !== api.state.gen) return { ok: false, reason: "changed" };
      if (at === null) at = answer.at;
      lines.push(...answer.lines);
      line += answer.lines.length;
      // (Fewer lines than asked: their words past what a window of whole lines holds.)
      if (answer.lines.length < count && line <= to) return { ok: false, reason: "too-large" };
    }
    return { ok: true, at, lines };
  }
  const joined = (lines) => lines.map((line) => line.t + ENDINGS[line.e ?? 1]).join("");

  /**
   * The reader's selection as a quote (host-quote's), asked as `asked` says (context, most, unit), its document `doc`: { quote } or
   * { quote: null, problem } (too-large: more than a window of whole lines; internal: its lines not read).
   */
  async function quote(asked = {}, { doc = null } = {}) {
    const span = ordered();
    if (!span) return { quote: null };
    const total = Math.max(1, scroller.count);
    let from = Math.max(1, span.start.line - CONTEXT_LINES);
    let to = Math.min(total, span.end.line + CONTEXT_LINES);
    let read = await wholeLines(from, to);
    // (More lines around it where those are too short for the words before and after a quote reads.)
    for (let tries = 0; read.ok && tries < 3; tries++) {
      const before = read.lines.slice(0, span.start.line - from).reduce((sum, line) => sum + line.t.length + 2, 0) + span.start.at;
      const after = read.lines.slice(span.end.line - from).reduce((sum, line) => sum + line.t.length + 2, 0) - span.end.at;
      const more = { from: before < CONTEXT_CHARS && from > 1 ? Math.max(1, from - 64) : from, to: after < CONTEXT_CHARS && to < total ? Math.min(total, to + 64) : to };
      if (more.from === from && more.to === to) break;
      [from, to] = [more.from, more.to];
      read = await wholeLines(from, to);
    }
    if (!read.ok) return { quote: null, problem: read.reason === "too-large" ? "too-large" : "internal" };
    // (A line of the selection cut in the window: its words are not all here.)
    if (read.lines.slice(span.start.line - from, span.end.line - from + 1).some((line) => line.m)) return { quote: null, problem: "too-large" };
    const part = joined(read.lines);
    const starts = lineStarts(part);
    const offset = (point) => Math.min(starts[point.line - from] + Math.min(point.at, read.lines[point.line - from].t.length), part.length);
    const made = selectionQuote(part, { start: offset(span.start), end: offset(span.end) }, { doc, view: shownView, context: asked.context ?? "none", unit: asked.unit ?? "cp", starts, ...(asked.most ? { most: asked.most } : {}) });
    if (!made) return { quote: null };
    // Its lines and its offsets the text's own (the part starts at line `from`, at offset read.at).
    const lines = (span) => ({ start: span.start + from - 1, end: span.end + from - 1 });
    const shifted = { ...made, lines: lines(made.lines) };
    if (made.context?.lines) shifted.context = { ...made.context, lines: lines(made.context.lines) };
    if (made.source) shifted.source = { ...made.source, start: made.source.start + read.at, end: made.source.end + read.at };
    if (made.locate) shifted.locate = { ...made.locate, start: made.locate.start + read.at, end: made.locate.end + read.at };
    const index = shownView === "raw" ? view.recordOf(shifted.lines) : null;
    if (!index) return { quote: shifted };
    const { locate, ...rest } = shifted;
    return { quote: { ...rest, record: { index }, locate } };
  }

  /**
   * A reveal (the second protocol's: a line, an offset, a heading, a quote; `ofThisVersion(quote)` v2's): the reader put there and the
   * line marked. Resolves { found? } (none: put there; lost: not found), `large` where a quote of another version is not found again
   * here (its words never read whole).
   */
  async function reveal(message, { ofThisVersion = () => false } = {}) {
    let line = null;
    let found;
    if (message.quote) {
      const { quote: asked } = message;
      // (A quote of this version's lines, of whichever text view: a picture's has none.)
      if (!ofThisVersion(asked) || !Number.isSafeInteger(asked.lines?.start)) return { found: { state: "lost" }, large: true };
      line = asked.lines.start;
      found = { state: "exact", lines: { start: asked.lines.start, end: asked.lines.end ?? asked.lines.start } };
    } else if (Number.isSafeInteger(message.line)) line = message.line;
    else if (Number.isSafeInteger(message.offset)) {
      const answer = await windowOf({ offset: Math.max(0, message.offset) });
      line = answer.ok ? answer.line : null;
    }
    if (line === null || line < 1 || line > scroller.count) return { found: { state: "lost" } };
    await show(line);
    return found ? { found } : {};
  }

  view.useSurface({
    md: () => "",
    starts: () => [0],
    placeNow,
    goTo,
    selection: () => null,
    sourceParts: () => null,
    forget: () => api.release(),
    destroy: () => document.removeEventListener("selectionchange", tracked),
  });
  // Where the address or the panel put the reader first (the page's script asked the view before this page stood).
  const hash = new URLSearchParams(location.hash.slice(1));
  const first = hash.has("line") ? { line: Number(hash.get("line")), top: Number(hash.get("top")) || 0 } : config.place;
  if (first && Number.isInteger(first.line) && first.line > 1) goTo(first.line, first.top ?? 0);

  return {
    windowed: true,
    saves: false,
    editing: false,
    canEdit: () => false,
    setMode() {},
    keys: () => [],
    // A newer version taken in (./embed-page/v2.mjs's follow: config.doc and config.windowed its): its lines read anew.
    showFresh() {
      ends = null;
      void api.refresh();
    },
    selectionSaid,
    quote,
    reveal,
    putBack: async () => {},
    hasWords: () => false,
    copyMine: async () => false,
    revoked() {},
    late() {},
    dispose() {
      disposed = true;
      document.removeEventListener("selectionchange", tracked);
      notice?.remove();
    },
  };
}
