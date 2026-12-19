import { t } from "../../../shared/i18n/index.mjs";
import { onOutlineOpen, outlineOpen, setOutlineOpen } from "../../../shared/preferences.mjs";
import { el } from "../data-view/tree.mjs";

// A YAML file's page on the text surface (docs/folders.md "Plain text"):
// what ./index.mjs adds to it, imported only for a page whose config says it has an outline (a .yaml or .yml).
//   - 大纲: its keys and items, at the page's right (the top bar's 大纲 tool switches it, each file's own, as a document's 目录 is:
//     src/shared/preferences.mjs outlineOpen), a click on a row puts the caret at its key and scrolls it into the middle of the
//     window; a parent's triangle folds it; the row the caret is in marked (the panel scrolled to it when the caret moves to
//     another row, never when an answer comes: the reader may have scrolled the panel elsewhere). An alias is shown as `*name`,
//     never what it names. Its rows are asked only while it is open (`rows`), and drawn again only when they changed.
//   - its syntax problems, marked in the text (CodeMirror's lint: a wavy line, a dot in the gutter, the words on hover: the
//     page gives the gutter before the language chunk comes, src/editor/surface/index.mjs languageBase) and counted on the top
//     bar (语法错误, its badge: a click goes to the next one).
// Both are the server's (POST /__gallery/folder/text-outline: src/formats/yaml/outline.mjs, within its budget) of the file's bytes
// as they are saved: asked once the page's text is the file's (nothing unsent, no batch out) and its hash is not the one last
// taken, taken only if the page's text is still of the bytes they were read from (an answer of an older text is dropped, D: the
// diagnostics out of date never shown), then moved with the reader's edits until the next (CodeMirror maps the diagnostics; the
// rows' places are mapped through the changes since, `moved`). Marks the page can no longer bring up to date are cleared (`stale`:
// a conflict's card, offline, a save that has not gone through for STALL_MS), the top bar counting none, till the next answer.
// A file past the budget shows its outline's reason in the panel (and its problems, when they were looked for).

// The problems' words, by their kind (the code the server gives: the `yaml` package's, FLOW_UNCLOSED for a flow collection left
// open, ALIAS_UNDEFINED of the outline's own).
const PROBLEM_SAID = {
  BAD_INDENT: () => t("缩进不对：同一层的项要从同一列开始"),
  FLOW_UNCLOSED: () => t("方括号或花括号没有闭合：补上 ] 或 }，或者把续行缩进到比键更靠右"),
  TAB_AS_INDENT: () => t("缩进里有 Tab：YAML 只认空格缩进"),
  DUPLICATE_KEY: () => t("这个键在同一层已经有了：同一层的键不能重复"),
  MISSING_CHAR: () => t("少了字符：冒号后的空格、引号、逗号之类"),
  MULTILINE_IMPLICIT_KEY: () => t("键要写在一行里"),
  BLOCK_AS_IMPLICIT_KEY: () => t("这里不能用列表或嵌套的键值当键"),
  UNEXPECTED_TOKEN: () => t("这里有读不懂的内容"),
  BAD_SCALAR_START: () => t("值不能以这个字符开头：给它加上引号"),
  BAD_DQ_ESCAPE: () => t("双引号里的转义写错了"),
  BAD_ALIAS: () => t("锚点或别名的名字不对"),
  ALIAS_UNDEFINED: () => t("找不到这个别名的锚点：&名字 要写在 *名字 前面"),
  ALIAS_PROPS: () => t("别名前面不能有标签或锚点"),
  MULTIPLE_ANCHORS: () => t("一个值只能有一个锚点"),
  MULTIPLE_TAGS: () => t("一个值只能有一个标签"),
  BAD_PROP_ORDER: () => t("锚点和标签要写在 - 或 ? 后面"),
  BLOCK_IN_FLOW: () => t("方括号、花括号里不能有缩进写法的列表或键值"),
  BAD_DIRECTIVE: () => t("这条 % 开头的指令读不懂"),
  TAG_RESOLVE_FAILED: () => t("不认识的标签：Gallery 照原样留着它"),
  BAD_COLLECTION_TYPE: () => t("标签和它标的内容对不上"),
  KEY_OVER_1024_CHARS: () => t("键超过 1024 个字：要写成 ? 开头的键"),
  NON_STRING_KEY: () => t("键不是字符串"),
  RESOURCE_EXHAUSTION: () => t("从这里往下嵌套太深，Gallery 没有读完（多半是上面的缩进写错了）"),
};
const problemSaid = (kind) => (PROBLEM_SAID[kind] ?? (() => t("这里的 YAML 读不通")))();
// Why a file has no outline (the server's `over`), its syntax not checked either.
const OVER_SAID = {
  // Past the outline's bytes (20 MB, its budget: src/formats/yaml/outline.mjs YAML_BUDGET), its nodes: the outline alone closed, the text edited as ever.
  bytes: () => t("大纲太大：这个文件超过 20 MB，不列大纲"),
  nodes: () => t("大纲太大：这个文件的内容超过 5 万个节点，不列大纲，也不检查语法"),
  lexemes: () => t("这个文件的行和符号太多，不列大纲，也不检查语法"),
  documents: () => t("这个文件里的文档太多（超过 1000 个），不列大纲，也不检查语法"),
  depth: () => t("这个文件嵌套超过 100 层，不列大纲，也不检查语法"),
  // Nested so deep by indents written wrong (the package nests a level each as it recovers): too deep for it to read safely.
  nesting: () => t("这个文件缩进写错的行太多，读出的结构嵌套超过 400 层，不列大纲，也不检查语法"),
  // The %TAG and %YAML lines, which the package copies into each document after them (MF-8's recheck).
  directives: () => t("这个文件 % 开头的指令（%TAG、%YAML）太多，或者其后的文档太多，不列大纲，也不检查语法"),
  time: () => t("读这个文件的结构用时太久，不列大纲，也不检查语法"),
  // The server's worker ran out of its heap reading it, or the reading failed (src/server/text-kinds/yaml.mjs).
  memory: () => t("读这个文件的结构要用的内存太多，不列大纲，也不检查语法"),
  failed: () => t("Gallery 读这个文件的结构时出了错，不列大纲，也不检查语法"),
};
// Why a file has no outline though its syntax was checked (its problems marked in the text).
const LISTED_SAID = {
  nodes: () => t("大纲太大：这个文件的内容超过 5 万个节点，不列大纲"),
  depth: () => t("这个文件嵌套超过 100 层，不列大纲"),
  // Nested so by the errors (an indent written wrong on a hundred lines nests a level each, as the package reads it).
  wrong: () => t("这个文件有语法错误，读出的结构嵌套太深，不列大纲：改好错误后再看"),
  // Stopped at 1,000 strays at the top (the composer never ran): those marked are the first strays alone (MF-8's recheck).
  errors: () => t("这个文件的语法错误太多（超过 1000 处），不列大纲：只标出了先找到的 100 处多出来的符号（像没有配对的 ] 或 }），前面可能还有别的错误，改好这些再看"),
};
const WIDTH = 260;
const SHOWN_MOST = 5000; // rows drawn at once (the rest said in one line)
const OPEN_ALL = 300; // an outline of no more rows than this opens whole; a larger one shows its first two levels
const STALL_MS = 5000; // a save that has not gone through this long: the marks no longer of the text (cleared)
const TIME_AGAIN = 30_000; // an outline past the server's clock (its safety net) asked again after this

const STYLE = `
  .tv-outline { position: fixed; top: 0; right: 0; bottom: 0; width: ${WIDTH}px; box-sizing: border-box; overflow: auto; overscroll-behavior: contain; padding: 10px 8px 40px 10px; background: var(--tv-bg); box-shadow: inset 1px 0 0 var(--ge-line); font: 13px/1.4 var(--tv-ui-font); color: var(--tv-text); z-index: 2; }
  .tv-outline[hidden] { display: none; }
  .tv-outline-on .tv-editor { margin-right: ${WIDTH}px; }
  .tv-ol-head { padding: 4px 8px 8px; color: var(--ge-tx3); font-size: 12px; }
  .tv-ol-said { padding: 4px 8px; color: var(--ge-tx2); font-size: 13px; line-height: 1.6; }
  .tv-ol-row { display: flex; align-items: center; gap: 4px; min-height: 26px; padding-right: 6px; border-radius: var(--ge-r-small); cursor: pointer; white-space: nowrap; overflow: hidden; user-select: none; }
  .tv-ol-row:hover { background: var(--ge-hover); }
  .tv-ol-row.now { background: var(--ge-hover-row); }
  .tv-ol-twisty { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border: none; padding: 0; border-radius: 4px; background: transparent; color: var(--ge-ico3); cursor: pointer; }
  .tv-ol-twisty:hover { background: var(--ge-press); color: var(--ge-ico); }
  .tv-ol-twisty svg { width: 10px; height: 10px; transition: transform .12s ease; }
  .tv-ol-row[aria-expanded="false"] .tv-ol-twisty svg { transform: rotate(-90deg); }
  .tv-ol-gap { flex: none; width: 18px; }
  .tv-ol-key { flex: none; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
  .tv-ol-row[data-depth="0"] .tv-ol-key { font-weight: 600; }
  .tv-ol-mark { flex: none; color: var(--ge-tx3); }
  .tv-ol-value { min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--ge-tx2); }
  .tv-ol-anchor { flex: none; color: var(--ge-tx3); font-family: var(--tv-font); font-size: 12px; }
  .tv-ol-alias { flex: none; color: var(--tv-token-link); font-family: var(--tv-font); font-size: 12px; }
  .tv-ol-more { padding: 6px 8px; color: var(--ge-tx3); font-size: 12px; }
  @media (max-width: 640px) { .tv-outline { display: none; } .tv-outline-on .tv-editor { margin-right: 0; } }
  /* The problems' words on hover (CodeMirror's lint tooltip): what is wrong, then where and its code (the package's own words
     in the line's tip). */
  .tv-problem-said { font: 13px/1.5 var(--tv-ui-font); color: var(--tv-text); }
  .tv-problem-where { margin-top: 2px; font: 12px/1.5 var(--tv-ui-font); color: var(--ge-tx3); }
`;

const twistySvg = () => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 10 10");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M2 3.5 5 6.5 8 3.5");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.5");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
};

/**
 * The YAML parts of a text page: `surface` (createTextSurface's), `surfaceModule` (its module: setDiagnostics, forEachDiagnostic,
 * EditorSelection, EditorView), `slug`, `post(route, body)` (the page's request), `saved()` ({ hash, pending, paused, offline }:
 * the saver's, the hash of the bytes its text is of, whether something of the reader's is not in them, its conflict, whether the
 * server is away), `changed()` (the bar told again). Returns { tools(), tool(id) (true when it was one of its own),
 * update(viewUpdate), sync() }.
 */
export function createYamlParts({ surface, surfaceModule, slug, post, saved, changed }) {
  const { EditorSelection, EditorView, forEachDiagnostic, setDiagnostics } = surfaceModule;
  const view = surface.view;
  const style = document.createElement("style");
  style.textContent = STYLE;
  document.head.append(style);
  const panel = el("aside", "tv-outline");
  panel.setAttribute("data-tv-outline", "");
  panel.setAttribute("aria-label", t("大纲"));
  document.body.append(panel);

  let rows = null; // the server's, of `applied` (null: none asked, or none made)
  let over = null;
  let checked = false; // whether the problems were looked for
  let problems = [];
  let errorCount = 0; // the errors in all (more than those listed when there are many)
  let least = false; // the server stopped counting: at least errorCount
  let applied = null; // the hash of the bytes the rows and problems are of
  let asking = null; // the hash asked of, its answer not in
  let retry = null; // the timer asking again after a refusal or an answer of bytes the page does not show yet
  let moved = null; // CodeMirror's changes since the rows were taken (their places mapped through it)
  let stale = false; // the marks cleared: the page's text is no longer what it can save (a conflict, offline, a save stalled)
  let stall = null; // { hash, timer }: pending since that hash, the timer making the marks stale
  let open = outlineOpen(slug);
  const folded = new Set(); // rows' paths folded
  let foldedOnce = false;
  let current = -1;
  let drawn = null; // what the panel shows (draw's key): drawn again only when it changes

  // ---------- the rows ----------
  const posOf = (row) => Math.min(view.state.doc.length, moved ? moved.mapPos(row.from, 1) : row.from);
  // Each row's path (its labels and indexes from the top), so that a fold stays on the same key as the outline is read again.
  function pathsOf(list) {
    const trail = [];
    const counts = [];
    return list.map((row) => {
      trail.length = row.depth;
      counts.length = row.depth + 1;
      counts[row.depth] = (counts[row.depth] ?? -1) + 1;
      const name = row.kind === "item" ? `#${counts[row.depth]}` : row.kind === "doc" ? `doc${row.label}` : `k${row.label}`;
      trail[row.depth] = name;
      return trail.join("\u0000");
    });
  }
  let paths = [];
  let shape = ""; // the rows' words, each row's place left out (a save that moves rows down a line draws nothing again)
  const shapeOf = (list) => list.map((row) => `${row.depth}\u0001${row.kind}\u0001${row.label}\u0001${row.value ?? ""}\u0001${row.anchor ?? ""}\u0001${row.alias ?? ""}\u0001${row.container ?? ""}`).join("\u0000");
  // Why there is no outline, in words: checked (its problems marked) or not.
  function overSaid() {
    if (!checked) return (OVER_SAID[over] ?? OVER_SAID.time)();
    if (over === "depth" && errorCount) return LISTED_SAID.wrong();
    return (LISTED_SAID[over] ?? OVER_SAID.time)();
  }
  function draw() {
    panel.hidden = !open;
    document.body.classList.toggle("tv-outline-on", open);
    if (!open) return;
    const key = JSON.stringify([over, checked, errorCount > 0, rows ? shape : null, [...folded]]);
    if (key === drawn) {
      // The same rows: only the caret's row marked again.
      panel.querySelector(".tv-ol-row.now")?.classList.remove("now");
      panel.querySelector(`.tv-ol-row[data-index="${current}"]`)?.classList.add("now");
      return;
    }
    drawn = key;
    panel.replaceChildren();
    panel.append(el("div", "tv-ol-head", t("大纲")));
    if (over) return void panel.append(el("div", "tv-ol-said", overSaid()));
    if (!rows) return void panel.append(el("div", "tv-ol-said", t("正在读…")));
    if (!rows.length) return void panel.append(el("div", "tv-ol-said", t("这个文件还没有键")));
    if (!foldedOnce) {
      foldedOnce = true;
      if (rows.length > OPEN_ALL) rows.forEach((row, at) => row.depth >= 1 && rows[at + 1]?.depth > row.depth && folded.add(paths[at]));
      drawn = JSON.stringify([over, checked, errorCount > 0, shape, [...folded]]);
    }
    const list = el("div", "tv-ol-list");
    list.setAttribute("role", "tree");
    let shown = 0;
    let hiddenUnder = Infinity; // rows deeper than this are under a folded one
    for (let at = 0; at < rows.length; at++) {
      const row = rows[at];
      if (row.depth > hiddenUnder) continue;
      hiddenUnder = Infinity;
      if (shown === SHOWN_MOST) {
        list.append(el("div", "tv-ol-more", t("还有更多项没有列出")));
        break;
      }
      shown++;
      const parent = rows[at + 1]?.depth > row.depth;
      const isFolded = parent && folded.has(paths[at]);
      if (isFolded) hiddenUnder = row.depth;
      const item = el("div", "tv-ol-row");
      item.setAttribute("role", "treeitem");
      item.dataset.index = String(at);
      item.dataset.depth = String(row.depth);
      if (parent) item.setAttribute("aria-expanded", String(!isFolded));
      item.style.paddingLeft = `${row.depth * 14}px`;
      if (parent) {
        const twisty = el("button", "tv-ol-twisty");
        twisty.type = "button";
        twisty.tabIndex = -1;
        twisty.setAttribute("aria-label", isFolded ? t("展开") : t("折叠"));
        twisty.append(twistySvg());
        item.append(twisty);
      } else item.append(el("span", "tv-ol-gap"));
      if (row.kind === "doc") item.append(el("span", "tv-ol-key", t("文档 {0}", row.label)));
      else if (row.kind === "item") item.append(el("span", "tv-ol-mark", "-"));
      else item.append(el("span", "tv-ol-key", row.label === "" ? t("（空的键）") : row.label));
      if (row.anchor) item.append(el("span", "tv-ol-anchor", `&${row.anchor}`));
      if (row.alias) item.append(el("span", "tv-ol-alias", `*${row.alias}`));
      if (row.value !== null && row.value !== undefined) item.append(el("span", "tv-ol-value", row.value));
      if (at === current) item.classList.add("now");
      list.append(item);
    }
    panel.append(list);
  }
  panel.addEventListener("mousedown", (event) => event.preventDefault()); // the editor keeps its focus
  panel.addEventListener("click", (event) => {
    const item = event.target.closest?.(".tv-ol-row");
    if (!item || !rows) return;
    const at = Number(item.dataset.index);
    if (event.target.closest(".tv-ol-twisty")) {
      if (folded.has(paths[at])) folded.delete(paths[at]);
      else folded.add(paths[at]);
      return draw();
    }
    const place = posOf(rows[at]);
    view.dispatch({ selection: EditorSelection.cursor(place), effects: EditorView.scrollIntoView(place, { y: "center" }) });
    view.focus();
    mark(at, true);
  });
  // The row the caret is in: the last whose line starts at or before it (a caret anywhere on an item's line, its indentation
  // too, is that item's; the places only grow: a binary search), and of several on the caret's line (a flow collection's) the
  // last that starts at or before it, else the line's first.
  function caretRow() {
    if (!rows?.length) return -1;
    const { doc, selection } = view.state;
    const head = selection.main.head;
    const lineFrom = (row) => doc.lineAt(posOf(row)).from;
    let low = 0;
    let high = rows.length - 1;
    let found = -1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (lineFrom(rows[middle]) <= head) {
        found = middle;
        low = middle + 1;
      } else high = middle - 1;
    }
    if (found < 0 || lineFrom(rows[found]) !== doc.lineAt(head).from) return found;
    const line = lineFrom(rows[found]);
    while (found > 0 && posOf(rows[found]) > head && lineFrom(rows[found - 1]) === line) found--;
    return found;
  }
  // Row `at` marked as the caret's; `reveal`: the panel scrolled to it when it is out of sight (the caret moved to it, a row
  // clicked; never an answer's marking again: MF-8's review, the panel the reader scrolled stays where it is).
  function mark(at, reveal) {
    if (at === current) return;
    current = at;
    if (!open) return;
    panel.querySelector(".tv-ol-row.now")?.classList.remove("now");
    const item = panel.querySelector(`.tv-ol-row[data-index="${at}"]`);
    item?.classList.add("now");
    if (item && reveal) {
      const box = item.getBoundingClientRect();
      if (box.top < 40 || box.bottom > innerHeight - 20) item.scrollIntoView({ block: "nearest" });
    }
  }
  let marking = 0;
  const markLater = () => {
    if (marking || !open) return;
    marking = requestAnimationFrame(() => {
      marking = 0;
      mark(caretRow(), true);
    });
  };

  // ---------- the problems ----------
  // Where diagnostic `diagnostic` is now (CodeMirror maps its marks through the reader's edits; its own from is the answer's):
  // { line, column } of the editor's text, read when its words are shown.
  function whereNow(diagnostic, problem) {
    let from = null;
    forEachDiagnostic?.(view.state, (each, at) => {
      if (from === null && each === diagnostic) from = at;
    });
    if (from === null) from = moved ? moved.mapPos(problem.from, 1) : problem.from;
    const line = view.state.doc.lineAt(Math.min(view.state.doc.length, Math.max(0, from)));
    return { line: line.number, column: from - line.from + 1 };
  }
  function diagnostics() {
    const length = view.state.doc.length;
    return problems.map((problem) => {
      const from = Math.min(length, Math.max(0, problem.from));
      const to = Math.min(length, Math.max(from, problem.to));
      const said = problemSaid(problem.kind ?? problem.code);
      const diagnostic = {
        from, to, severity: problem.severity === "warning" ? "warning" : "error", message: said, source: "YAML",
        renderMessage() {
          const box = el("div");
          box.append(el("div", "tv-problem-said", said));
          const { line, column } = whereNow(diagnostic, problem);
          const where = el("div", "tv-problem-where", `${t("第 {0} 行，第 {1} 列", line, column)} · ${problem.code}`);
          // The package's own words (English) in the line's tip, never beside the reader's (MF-8's review).
          if (problem.message) where.title = problem.message;
          box.append(where);
          return box;
        },
      };
      return diagnostic;
    });
  }
  // 语法错误's click: the caret to the next problem after it (from the first again past the last), where its mark is now.
  function nextProblem() {
    if (!problems.length || stale) return;
    const head = view.state.selection.main.head;
    const places = [];
    forEachDiagnostic?.(view.state, (_each, from) => places.push(from));
    if (!places.length) places.push(...problems.map((problem) => (moved ? moved.mapPos(problem.from, 1) : problem.from)));
    places.sort((a, b) => a - b);
    const next = places.find((place) => place > head) ?? places[0];
    const place = Math.min(view.state.doc.length, next);
    view.dispatch({ selection: EditorSelection.cursor(place), effects: EditorView.scrollIntoView(place, { y: "center" }) });
    view.focus();
  }
  // The marks of a text the page can no longer save cleared (a conflict's card, offline, a save stalled): drawn again with the
  // next answer, which the page asks for once its text is saved again (whatever hash it had: `applied` forgotten).
  // (Cleared a moment later: a saver's change can be told from inside an editor update, where no dispatch may run.)
  function goStale() {
    if (stale) return;
    stale = true;
    applied = null;
    if (problems.length) queueMicrotask(() => stale && view.dispatch(setDiagnostics(view.state, [])));
  }
  function watchStale(now) {
    if (now.paused || now.offline) {
      clearTimeout(stall?.timer);
      stall = null;
      return goStale();
    }
    if (!now.pending) {
      clearTimeout(stall?.timer);
      stall = null;
      return;
    }
    // Pending: a save goes at least every 2 s while the reader types on (the saver's SAVE_LONGEST), each a new hash; the same
    // hash pending STALL_MS, nothing goes through.
    if (stall?.hash === now.hash) return;
    clearTimeout(stall?.timer);
    stall = {
      hash: now.hash,
      timer: setTimeout(() => {
        const then = saved();
        if (!then.pending || then.hash !== now.hash) return;
        goStale();
        changed();
      }, STALL_MS),
    };
  }

  // ---------- asked of the server ----------
  async function ask(hash) {
    clearTimeout(retry);
    asking = hash;
    const withRows = open; // the rows asked only while the outline shows
    const answer = await post("/__gallery/folder/text-outline", { rows: withRows });
    if (asking !== hash) return;
    asking = null;
    const now = saved();
    // Refused or lost (offline, busy, the page going): asked again in 2 s, never at once (no loop of requests).
    if (!answer?.ok) return void later(2000);
    // Of bytes the page's text is no longer of: dropped. Typed since (or a batch out): the next sync asks of the new text (at once,
    // or when its saving ends: `tell`). The file written by someone else, the page not yet showing it: asked again in 1 s (the
    // page's taking it calls sync before).
    if (answer.sse !== now.hash || now.pending || now.paused) return void (now.hash !== hash || now.pending || now.paused ? sync() : later(1000));
    applied = answer.sse;
    stale = false;
    rows = Array.isArray(answer.rows) ? answer.rows : null;
    over = answer.over ?? null;
    checked = answer.checked === true;
    problems = Array.isArray(answer.problems) ? answer.problems : [];
    errorCount = Number.isFinite(answer.errors) ? answer.errors : problems.filter((problem) => problem.severity !== "warning").length;
    least = answer.least === true;
    paths = rows ? pathsOf(rows) : [];
    shape = rows ? shapeOf(rows) : "";
    moved = null;
    // The caret's row marked quietly (no scroll: the panel stays where the reader left it).
    current = open ? caretRow() : -1;
    view.dispatch(setDiagnostics(view.state, diagnostics()));
    draw();
    // Past the clock (the server's safety net, never a count of the text's): asked again in a while.
    if (over === "time") retry = setTimeout(() => {
      retry = null;
      if (applied === hash) applied = null;
      sync();
    }, TIME_AGAIN);
    changed();
    // The outline opened while this was asked without its rows: asked again with them (else it would say 正在读… till a save).
    if (open && !withRows && !over) {
      applied = null;
      sync();
    }
  }
  /** Asked again when the page's text is the file's and of bytes whose outline it does not hold. */
  function later(ms) {
    clearTimeout(retry);
    retry = setTimeout(() => {
      retry = null;
      sync();
    }, ms);
  }
  function sync() {
    const now = saved();
    watchStale(now);
    if (!now.hash || now.pending || now.paused || now.hash === applied || now.hash === asking) return;
    void ask(now.hash);
  }
  // The outline opened: its rows asked when the answer held none (asked while it was closed).
  function opened() {
    if (open && applied && !rows && !over) {
      applied = null;
      sync();
    }
  }

  onOutlineOpen(() => {
    const next = outlineOpen(slug);
    if (next === open) return;
    open = next;
    draw();
    opened();
    markLater();
    changed();
  });
  draw();

  return {
    /** The top bar's tools of a YAML page: 大纲 (on while it shows), 语法错误 while there are some (its count the badge). */
    tools() {
      const count = stale ? 0 : errorCount;
      return [
        { id: "outline", label: t("大纲"), icon: "outline", on: open },
        ...(count ? [{ id: "problems", label: least ? t("至少 {0} 处语法错误", count) : t("{0} 处语法错误", count), icon: "warn", badge: least ? `${count}+` : String(count) }] : []),
      ];
    },
    /** A tool of the top bar pressed: true when it was one of these. */
    tool(id) {
      if (id === "outline") {
        open = !open;
        setOutlineOpen(slug, open);
        draw();
        opened();
        markLater();
        changed();
        return true;
      }
      if (id === "problems") {
        nextProblem();
        return true;
      }
      return false;
    },
    /** Every view update of the editor: the rows' places follow the reader's changes, the caret's row marked. */
    update(update) {
      if (update.docChanged && (rows || problems.length)) moved = moved ? moved.compose(update.changes) : update.changes;
      if (update.docChanged || update.selectionSet) markLater();
    },
    sync,
  };
}
