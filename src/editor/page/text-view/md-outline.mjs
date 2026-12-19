import { t } from "../../../shared/i18n/index.mjs";
import { onOutlineOpen, outlineOpen, setOutlineOpen } from "../../../shared/preferences.mjs";
import { el } from "../data-view/tree.mjs";

// The headings of a Markdown file shown as its raw text (A6 of the workbench plan; docs/folders.md "A file shown as its text"): what
// the text page (./index.mjs) and the stream page (./stream.mjs) add to such a file. A panel at the page's right (the top bar's 大纲
// tool switches it, each file's own as a document's 目录 and a YAML's 大纲 are: src/shared/preferences.mjs outlineOpen), its rows
// the headings the server read by the file's lines (POST /__gallery/folder/text-outline: src/formats/markdown/outline-lines.mjs, at
// most 2,000 of them, a file past 20 MB read as a stream within a time), a click on one taking the page to its line; the heading the
// window is under marked as the reader scrolls. Asked only while the panel is open, and again as the file's text changes.
// A LaTeX source's page (docs/folders.md "LaTeX") has the same panel of its sections (a .bib's of its entries), read by the page of
// the text as the reader types (`read`: src/shared/latex-outline.mjs), never asked of the server.

const WIDTH = 260;

const STYLE = `
  .tv-outline { position: fixed; top: 0; right: 0; bottom: 0; width: ${WIDTH}px; box-sizing: border-box; overflow: auto; overscroll-behavior: contain; padding: 10px 8px 40px 10px; background: var(--tv-bg); box-shadow: inset 1px 0 0 var(--ge-line); font: 13px/1.4 var(--tv-ui-font); color: var(--tv-text); z-index: 2; }
  .tv-outline[hidden] { display: none; }
  body.tv-outline-on .tv { margin-right: ${WIDTH}px; }
  .tv-ol-head { padding: 4px 8px 8px; color: var(--ge-tx3); font-size: 12px; }
  .tv-ol-said { padding: 4px 8px; color: var(--ge-tx2); font-size: 13px; line-height: 1.6; }
  .tv-ol-row { display: flex; align-items: center; min-height: 26px; padding-right: 6px; border-radius: var(--ge-r-small); cursor: pointer; white-space: nowrap; overflow: hidden; user-select: none; }
  .tv-ol-row:hover { background: var(--ge-hover); }
  .tv-ol-row.now { background: var(--ge-hover-row); }
  .tv-ol-key { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .tv-ol-row[data-level="1"] .tv-ol-key { font-weight: 600; }
  .tv-ol-more { padding: 6px 8px; color: var(--ge-tx3); font-size: 12px; line-height: 1.5; white-space: normal; }
  @media (max-width: 640px) { .tv-outline { display: none; } body.tv-outline-on .tv { margin-right: 0; } }
`;

/**
 * The outline of a page: `slug`, `post(route, body)` (the page's request: it names the file and the source view), `goTo(line)` (the
 * page shown at line `line`, from 1), `topLine()` (the line at the top of the window, for the row to mark), `scrollTarget` (what
 * scrolls: the window, or the stream page's scroller), `ask()` (what more the request needs: the encoding chosen), `changed()`
 * (the top bar told again). `read()`: the outline the page reads itself ({ headings, truncated }), for a text the reader edits: read
 * again `wait()` ms after the text last changed while the panel is open; `empty`: what the panel says of a text with none.
 * Returns { tools(), tool(id) (true when it was its own), refresh() (the file's text changed), stop() }.
 */
export function createMarkdownOutline({ slug, post, goTo, topLine = () => 1, scrollTarget = window, ask = () => ({}), changed = () => {}, read = null, wait = () => 300, empty = null }) {
  const style = document.createElement("style");
  style.textContent = STYLE;
  document.head.append(style);
  const panel = el("aside", "tv-outline");
  panel.setAttribute("data-tv-outline", "");
  panel.setAttribute("aria-label", t("大纲"));
  document.body.append(panel);

  let open = outlineOpen(slug);
  let answer = null; // the server's: { headings, truncated, partial, over } of `taken`
  let asking = 0; // the ask in flight (its number)
  let current = -1; // the heading the window is under
  let drawn = null; // what the panel shows (draw's key)
  let said = "";
  let later = 0; // a read of the page's own text waiting for the typing to pause

  function draw() {
    panel.hidden = !open;
    document.body.classList.toggle("tv-outline-on", open);
    if (!open) return;
    // Every heading's place, level and words (a title typed changes its row; a heading moved down a line its place).
    const key = JSON.stringify([answer ? [answer.truncated, answer.partial, answer.over ?? null, answer.headings.map((heading) => [heading.line, heading.level, heading.text])] : null, said]);
    if (key === drawn) return void markNow();
    drawn = key;
    panel.replaceChildren(el("div", "tv-ol-head", t("大纲")));
    if (said) return void panel.append(el("div", "tv-ol-said", said));
    if (!answer) return void panel.append(el("div", "tv-ol-said", t("正在读…")));
    if (answer.over === "binary") return void panel.append(el("div", "tv-ol-said", t("这个文件里有空字符，不列大纲")));
    if (!answer.headings.length) return void panel.append(el("div", "tv-ol-said", empty ?? t("这个文件里没有标题")));
    const list = el("div", "tv-ol-list");
    list.setAttribute("role", "list");
    answer.headings.forEach((heading, at) => {
      const row = el("div", "tv-ol-row");
      row.setAttribute("role", "listitem");
      row.dataset.line = String(heading.line);
      row.dataset.level = String(heading.level);
      row.dataset.index = String(at);
      row.style.paddingLeft = `${(heading.level - 1) * 14 + 8}px`;
      row.title = heading.text;
      row.append(el("span", "tv-ol-key", heading.text));
      list.append(row);
    });
    panel.append(list);
    if (answer.partial) panel.append(el("div", "tv-ol-more", t("文件太大，只读了前面一部分，大纲只列到这里")));
    else if (answer.truncated) panel.append(el("div", "tv-ol-more", t("标题太多，只列了前 {0} 个", answer.headings.length)));
    current = -1;
    markNow();
  }
  panel.addEventListener("mousedown", (event) => event.preventDefault()); // the page keeps its focus
  panel.addEventListener("click", (event) => {
    const row = event.target.closest?.(".tv-ol-row");
    if (!row) return;
    goTo(Number(row.dataset.line));
    mark(Number(row.dataset.index), false);
  });

  // The heading the window is under: the last whose line is at or above the window's top line.
  function headingAt(line) {
    const list = answer?.headings ?? [];
    let low = 0;
    let high = list.length - 1;
    let found = -1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (list[middle].line <= line) {
        found = middle;
        low = middle + 1;
      } else high = middle - 1;
    }
    return found;
  }
  function mark(at, reveal) {
    if (at === current) return;
    current = at;
    panel.querySelector(".tv-ol-row.now")?.classList.remove("now");
    const row = panel.querySelector(`.tv-ol-row[data-index="${at}"]`);
    row?.classList.add("now");
    if (row && reveal) {
      const box = row.getBoundingClientRect();
      if (box.top < 40 || box.bottom > innerHeight - 20) row.scrollIntoView({ block: "nearest" });
    }
  }
  function markNow() {
    if (!open || !answer?.headings.length) return;
    mark(headingAt(topLine()), true);
  }
  let marking = 0;
  const markLater = () => {
    if (marking || !open) return;
    marking = requestAnimationFrame(() => {
      marking = 0;
      markNow();
    });
  };
  scrollTarget.addEventListener("scroll", markLater, { passive: true });

  // ---------- asked of the server (or read by the page) ----------
  async function load() {
    const mine = ++asking;
    let got;
    try {
      got = read ? { ok: true, partial: false, ...read() } : await post("/__gallery/folder/text-outline", ask());
    } catch {
      got = null; // never expected: a read of the page's own text
    }
    if (mine !== asking) return;
    if (got?.ok) {
      answer = got;
      said = "";
    } else if (!answer) said = got?.reason === "offline" ? t("连不上 Gallery") : t("没能读出大纲");
    draw();
    changed();
  }
  const opened = () => {
    if (open && !answer) void load();
  };

  onOutlineOpen(() => {
    const next = outlineOpen(slug);
    if (next === open) return;
    open = next;
    draw();
    opened();
    changed();
  });
  draw();
  opened();

  return {
    /** The top bar's tool of the page: 大纲 (on while it shows). */
    tools: () => [{ id: "outline", label: t("大纲"), icon: "outline", on: open }],
    /** A tool of the top bar pressed: true when it was this one. */
    tool(id) {
      if (id !== "outline") return false;
      open = !open;
      setOutlineOpen(slug, open);
      draw();
      opened();
      changed();
      return true;
    },
    /** The file's text changed (another program wrote it, an encoding was chosen): the headings read again, the panel as it is meanwhile. */
    refresh() {
      clearTimeout(later);
      if (!open) answer = null;
      else if (read) later = setTimeout(() => void load(), wait());
      else void load();
    },
    stop() {
      clearTimeout(later);
      scrollTarget.removeEventListener("scroll", markLater);
      panel.remove();
      style.remove();
      document.body.classList.remove("tv-outline-on");
    },
  };
}
