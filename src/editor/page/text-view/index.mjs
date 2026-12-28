import { lineOfBlock, unitAtLine } from "../../../shared/block-lines.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { keepView, leaveView, takeView } from "../../../shared/kept-view.mjs";
import { createBibOutlineScanner, createLatexOutlineScanner } from "../../../shared/latex-outline.mjs";
import { receiptFor } from "../../../shared/save-receipt.mjs";
import { gateMark } from "../../../shared/handover.mjs";
import { textLayout } from "../../../shared/text-units.mjs";
import { countSaid, sizeSaid } from "../data-view/model.mjs";
import { el } from "../data-view/tree.mjs";
import { connectWorkbench } from "../session.mjs";
import { local } from "../storage.mjs";
import { onPanels, panelRoom } from "../panel.mjs";
import { pageNonce } from "../ui.mjs";
import { createTextCards } from "./cards.mjs";
import { GONE_PREFIX, KEPT_PREFIX, PAGE_LOCK, createKeptStore, openTextPages } from "./kept.mjs";
import { fallbackNote } from "./fallback.mjs";
import { watchLeft } from "./left.mjs";
import { createMarkdownOutline } from "./md-outline.mjs";
import { recordLines } from "./raw-record.mjs";
import { cutSaid, createReading, encodingName, loadText } from "./reading.mjs";
import { createTextSaver, followChanges, keptOver, linewise, withChanges } from "./saving.mjs";
import { createStrip, editorText } from "./strip.mjs";
import { STYLE } from "./style.mjs";
import { watchPlace } from "./place.mjs";
import { watchUnwritten } from "./unwritten.mjs";
import { handGiven, watchGate } from "./gate.mjs";
import { createFollow, placeAfter, roleGiven } from "../split-follow.mjs";
import { createLineRef } from "./line-ref.mjs";
import { createSourceNotes } from "./notes.mjs";

// The plain text page (MF-3; docs/folders.md "Plain text"; served by
// src/server/folder-text.mjs at /~fp-<id>/generated/<doc id>.html): a local folder's .txt, .log, .json or YAML edited (a .json in its tree
// too, MF-7: ./json.mjs, the top bar's 树 and 文本; a YAML with its outline, MF-8: ./yaml.mjs),
// in the text surface (CodeMirror 6: src/editor/surface/, imported from the stamped address the page's config gives, the only
// page that loads it). The editor is the page (no big title: its file's name is the top bar's), scrolled with the window, at its full
// width (line numbers at the left edge); its find bar (Ctrl+F, or the top bar's 查找, which a second press closes: src/editor/surface/
// find.mjs) CodeMirror's work in the UI's words.
//   - its edits saved as the reader types (./saving.mjs: one batch at a time, units of the file's own text, its byte-order mark
//     and its line endings as they were), Ctrl+S at once; the workbench told whether some wait (the session's state);
//   - another program's write taken into the editor where the reader has nothing unsent and no input method composes, else
//     never (D11): their next batch meets it as a conflict, the card (./cards.mjs) theirs or the file's;
//   - what is not in the file when the page goes (the workbench's prepare-close gives a batch out up to 1.4 s), or while it is
//     stuck (a conflict, a refusal, the server away, a log appended to faster than a round trip), kept in this browser
//     (./kept.mjs: localStorage, an entry a key, this page's own taken away once its words are in the file), found again when the
//     page opens: the file as it was then, or that text appended to since (their changes put over the append: saving.mjs
//     keptOver), put back and saved; another write since, the kept card (找回, 丢掉, 复制全文, 下载成文件; its note saying what
//     找回 does to the file now); the reader's text set aside before the file's is shown (载入磁盘上的版本), never shown when the
//     browser would not keep it; the browser refusing, said; what it took away of this file's to make room, said when it opens;
//   - a file Gallery does not show (a .txt, .log, JSON or YAML whose append stopped inside a character for a moment, the problem
//     "cut"; a text past 1 MB whose read failed or was not whole, "read": the problem page) shown once its stream tells of bytes
//     it shows again (a log's append that stopped inside a character, completed: the recheck's #2), the "cut" one asked again
//     every 3 s;
//   - a .txt, .log, JSON or YAML shown, never edited (MF-9, config.view: a line past 1 MB, not UTF-8; ./reading.mjs; a YAML so
//     with no outline, a JSON with no tree): no saver, no conflict card, read again as its stream tells of a write (at most once
//     a second); past 20 MB, ./stream.mjs's page (the size tiers of 2026-12-12: src/shared/text-tiers.mjs textAbilities);
//   - a JSON's or YAML's line past 100 KB: its text shown simplified (config.simple: no syntax colors, no wrapping), edited, a line
//     over the text saying so; it changes as the text does (a long line typed, pasted or taken away: took);
//   - 历史版本's 恢复 (restore-version) once nothing waits, then the file's text read again (the reader's undo starting there);
//   - the file's facts (its lines, size, line endings, encoding) at the foot of the top bar's 更多 (the session's bar), and why it
//     is read only when it is (the top bar's 只读 says so);
//   - a YAML's outline and syntax problems (MF-8: ./yaml.mjs, imported only for a page whose config says `outline`), their tools
//     on the top bar beside 查找;
//   - the source view (A5, config.source: src/server/folder-source.mjs; docs/workbench.md "Source view"): a Markdown's, a Gallery
//     document's or a plain .html's source, a CSV's or JSONL's raw lines, shown as a text shown never edited is (no saver, no
//     card, no version kept), read through the source routes (`source: true`), told of the file's changes by its own stream
//     ("source <hash>"), where the reader was kept under its own key (the slug's ?view=); its top line and the block it lands on
//     (its blocks by their lines, source-lines) in its place for the workbench, which hands the document view that block as the
//     reader changes view, and the document's top block to it the other way (`from: "document"`); reveal-line shows a line; words of
//     the document view kept in this browser only (a crash buffer whose tab is gone: ./unwritten.mjs) said on a line over its text
//     while they are there, the session told (`unwritten`);
//   - a Markdown's source edited (B3, config.editable on a source page: src/server/folder-source.mjs source-edit, written through
//     the edit engine by ./markdown-source-edit.mjs's writer): its saver's batches sent to source-edit (the same units, the same
//     conflict card for a write of someone else's), edited only while its gate says so (B2's, ./gate.mjs: no editor tab of the file
//     open, here or in another window, and none that left words not written; a hand of "read" from the view the window left) and
//     read only otherwise, its words on their way still written; the first answer of the gate awaited before its kept words are
//     put back; its blocks by their lines asked again once what it shows is written (source-lines); a CSV's or JSONL's raw lines of 2 MB
//     at most the same (B4, config.source.face "raw": src/server/folder-data-source.mjs rawSourceEditor's writer, the table read anew),
//     its other view the table, whose words wait in no editor tab of this browser;
//   - a Markdown file Gallery does not read as a document (A6, config.source.fallback: past 2 MB, not UTF-8, too costly to read, too
//     large to edit; src/server/folder-runtime.mjs markdownRaw) shown as this very page, with no document view to go back to: a line
//     on top saying why (./fallback.mjs), the headings by its lines at the side (./md-outline.mjs, the top bar's 大纲), the reader's
//     words of the document view kept in this browser on the kept card (./left.mjs: nothing writes them while the file is shown so;
//     the editor does once it edits again), the page made again as the file stops being one.

const config = JSON.parse(document.getElementById("gallery-data")?.textContent ?? "{}");
const slug = config.slug;
const name = String(config.name ?? "");
// The source view (above): its face ("source", "raw"), and the key the reader's place is kept under, apart from the document view's.
const source = config.source ?? null;
const viewSlug = source ? `${slug}?view=${source.face}` : slug;
// Why the file is shown as its raw text, not as a document (A6: "large", "encoding", "slow", "heavy"), or null.
const fallback = source?.fallback ?? null;
// The source view: whether the reader's words of the document view are kept in this browser only, not in the file it shows
// (./unwritten.mjs: the line over the text, the session's `unwritten`).
let unwritten = false;
const NO_MODALS = { open: () => [], listen() {}, closeTop: () => false };

// This page (one load of it), as long as it lives: its Web Lock held, so that another page knows its kept words are its own.
const PAGE = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const locks = globalThis.navigator?.locks ?? null;
try {
  locks?.request(`${PAGE_LOCK}${PAGE}`, () => new Promise(() => {})).catch(() => {});
} catch {}
// The pages open: their own (exclusive) locks, never the shared hold watchKeepers is given as one goes (kept.mjs openTextPages).
const liveness = () => openTextPages(locks);
const store = createKeptStore({ storage: local, slug, page: PAGE, liveness });

const style = document.createElement("style");
style.textContent = STYLE;
document.head.append(style);
const root = el("div", "tv");
const host = el("div", "tv-editor");
root.append(host);
document.body.append(root);
// The whole text in tiny at the right edge (./strip.mjs): its room taken before the editor is made, drawn once the page is up.
const strip = createStrip({ root });
// What the page reads by (MF-9, ./reading.mjs): its font and its size (T3: 显示 › 字体大小, kept for the file by the server), the line
// over the text for an encoding or lines cut.
// Its 显示 card opened or closed: the top bar told at once (its button grey while it is open, a press of it then closing it).
const reading = createReading({ config, root, name, slug, post, notice: (text, tone) => notice(text, tone), onFont: () => surface?.view.requestMeasure(), onEncoding: (id) => void readAs(id), onMenu: () => tell(), textShown: () => json?.mode !== "tree", strip });
// A text past 1 MB, or one the reader chose an encoding for before, is not in the markup: fetched now (its version, its hash and
// whether it edits of that one read: until it is whole nothing edits).
await loadText(config, post);

// ---------- what the page knows of its file ----------
let editable = Boolean(config.editable);
// A source that edits (B3): only while its gate (./gate.mjs, B2) says this view may write the file; until its first answer, read only.
const gated = Boolean(source && !fallback && config.editable);
let gateOpen = !gated;
let gateNow = null; // the gate's last answer ({ grant, why }), null before the first
// Whether the reader may type now: the file edits here, and (a source) its gate says so.
const canEdit = () => editable && gateOpen;
let remaking = false; // the page waits to be made again, words the browser would not keep on it (remake below)
let why = config.why ?? null;
let layout = textLayout(config.problem ? "" : String(config.text ?? ""));
let size = Number(config.size) || 0;

// Why it is read only, in the reader's words (the top bar's 只读 tip), or null.
// A page that follows in a split window (the file's other view beside it writes, the focus there: ../split-follow.mjs) says nothing:
// it is the pane the reader is not in, and writes as soon as they come to it.
const lockedSaid = () => (remaking ? t("这一页在等重新载入：文件现在要换一种方式显示") : !editable ? whySaid(why) : gateOpen || gateNow?.why === "split" ? null : gateSaid(gateNow));
// Why a source that edits is read only for now (B2's gate, ./gate.mjs), in the reader's words.
function gateSaid(gate) {
  if (!gate) return t("正在确认这个文件现在能不能在这里改");
  // A CSV's or JSONL's raw lines (B4): its other view is the table, of no editor tab and no crash buffer (the gate's "editor-open"
  // and "drafts" are the block editor's): the hand the view the reader left gave it is all that holds it.
  if (source?.face === "raw" && gate.why === "table-open") return t("这个文件的表格视图开着（这里或别的窗口），源码先只读；关掉表格视图后就能在这里改");
  if (source?.face === "raw") return gate.why === "stored" ? t("刚才的视图还有改动没写进文件，留在这台电脑上；这里先只读，回到那个视图把它们写进去") : t("刚才的视图没说清文件是哪个版本，这里先只读；重新打开这个视图就能改");
  if (gate.why === "editor-open") return t("这个文件的文档视图开着（这里或别的窗口），源码先只读；关掉文档视图后就能在这里改");
  if (gate.why === "drafts") return t("文档视图还有没写进文件的字，源码先只读；回到文档视图把它们写进文件后就能在这里改");
  if (gate.why === "stored") return t("刚才的视图还有改动留在这台电脑上、没写进文件，源码先只读；回到那个视图会把它们写进去");
  return t("没能确认文件现在的样子，源码先只读；重新打开这个视图再试");
}
// Read only for reason `reason` (folder-text.mjs whyOf's), in the reader's words.
function whySaid(reason) {
  // A format whose row does not edit (none since MF-7 and MF-8: a .txt, .log, JSON and YAML all edit).
  if (reason === "format") return t("Gallery 现在只能看、不改这种文件");
  // A .json's tree edits it all the same (MF-7's review #17).
  if (reason === "long-line") return config.treeEdit ? t("这个文件有一行超过 1 MB，文本视图只能看；在树里可以改") : t("这个文件有一行超过 1 MB，Gallery 只能看、不改它");
  if (reason === "link") return t("这个文件还有别的名字（硬链接），Gallery 只能看、不改它");
  if (reason === "encoding") return t("这个文件不是 UTF-8 编码，Gallery 只能看、不改它");
  if (reason === "binary") return t("这个文件里有空字符（U+0000），可能是不带 BOM 的 UTF-16 或二进制文件，Gallery 只能看、不改它");
  if (reason === "cut") return t("这个文件末尾有半个字符，在等写它的程序写完");
  if (reason === "read") return t("没能完整读出这个文件，这一页不能改");
  if (reason === "source") return fallback ? t("这里照原样显示文件，只能看和复制；要改，用别的程序打开它") : source?.face === "raw" ? t("这里照原样显示文件，只能看和复制；要改，回到表格视图") : t("这里照原样显示文件，只能看和复制；要改，回到文档视图");
  // A CSV's or JSONL's raw lines that do not edit in the 原文 view (B4, src/server/folder-data-source.mjs rawSourceEditor).
  if (reason === "raw-large") return t("这个文件超过 2 MB，原文只能看；要改，回到表格视图");
  if (reason === "raw-encoding") return t("这个 CSV 按另一种编码读（文件格式里选的），原文只能看；要改，回到表格视图");
  // A3: a file in a version control system's own folder (.git), one of no format of Gallery's shown as the text it sniffed to be.
  if (reason === "vcs") return t("这个文件在版本库自己的文件夹里（例如 .git），Gallery 只能看、不改它");
  if (reason === "unknown") return t("Gallery 不认识这种文件，按文本显示，只能看、不改它");
  // B3: a Markdown's source written into one too costly to read as a document (its document view now its raw text, A6).
  if (reason === "costly") return t("这个 Markdown 现在太复杂，Gallery 读不动，这里只能看和复制；要改，用别的程序打开它");
  return t("这个文件超过 20 MB，Gallery 只能看、不改它");
}
// Why a JSON's tree does not edit though its text does (past 10 MB: the tree read only, built when asked), or null.
const treeLockedSaid = () => (config.treeEdit ? null : t("这个文件超过 10 MB，树只能看；在文本里可以改"));
// A LaTeX source says its extension (TEX, BIB, STY…), as a text file does.
const FORMAT_SAID = { text: /\.log$/i.test(name) ? "LOG" : "TXT", json: "JSON", yaml: "YAML", markdown: "Markdown", "gallery-html": "HTML", "web-html": "HTML", csv: "CSV", jsonl: "JSONL", latex: (/\.([a-z]+)$/i.exec(name)?.[1] ?? "TeX").toUpperCase() };
const EOL_SAID = { lf: "LF", crlf: "CRLF", cr: "CR" };
// The facts at the foot of 更多: its format, lines and size; its line endings and encoding.
function factsOf() {
  if (config.problem) return [[FORMAT_SAID[config.format] ?? "", sizeSaid(size)].filter(Boolean).join(" · ")];
  const encoding = config.encoding ? encodingName(config.encoding.id) : null;
  const lines = surface ? surface.view.state.doc.lines : layout.lines;
  const ending = layout.eol === "mixed" ? t("混合换行") : EOL_SAID[layout.eol] ?? null;
  return [
    [FORMAT_SAID[config.format] ?? "", t("{0} 行@line", countSaid(lines)), sizeSaid(size)].filter(Boolean).join(" · "),
    [...(ending ? [ending] : []), encoding ?? (layout.bom ? t("UTF-8（带 BOM）") : "UTF-8")].join(" · "),
  ];
}
// A .json's tree (MF-7, ./json.mjs): its views 树 and 文本 in the top bar, its read only said for the view shown.
let json = null;
const locked = () => (json ? json.locked(lockedSaid(), treeLockedSaid()) : lockedSaid());
const barOf = () => ({
  views: json ? json.views() : [],
  // 查找 and 显示 (MF-9, ./reading.mjs: the text's font; a .json's tree has no use for it), then a YAML's own (大纲, N 处语法错误:
  // MF-8) after them, so the first two never move. 查找 is on (blue, as a database's search with words: the user's of 2026-12-16)
  // while its find bar is open, 显示 open (grey) while its card is.
  tools: surface ? [{ id: "search", label: t("查找"), icon: "search", on: findShown() }, ...(json?.mode === "tree" ? [] : [{ id: "view", label: t("显示"), icon: "font", open: reading.menuOpen }]), ...(parts?.tools() ?? []), ...(mdOutline?.tools() ?? []), ...(texOutline?.tools() ?? [])] : [],
  facts: factsOf(),
  ...(locked() ? { readOnly: locked() } : {}),
  // A JSON's tree's 展开层级 (0.5.2, ./json.mjs levels): the top bar's 更多 › 展开层级 draws its card of it, while the tree shows.
  ...(json?.levels() ? { levels: json.levels() } : {}),
  // A Markdown file shown as its raw text for want of being read as a document (A6): the top bar keeps the source view's tools and
  // facts but offers no document view to switch to.
  ...(fallback ? { fallback } : {}),
  // The source view says which it is (its face): the workbench tells by it whether the session it holds is the page of the view it
  // shows (as the reader switches, the page that leaves still speaks for a moment: Topbar.tsx ownBar).
  ...(source && !fallback ? { face: source.face } : {}),
});

// ---------- the problem page: a file Gallery does not show ----------
if (config.problem) {
  const said = config.problem === "read"
    ? t("没能完整读出这个文件（{0}），这一页不能改，免得改坏它。可以再读一次。", readFailedSaid(config.failed))
    : config.problem === "cut"
      ? t("这个文件末尾有半个字符，像是别的程序正写到一半。等它写完，这一页会自己显示出来。")
      : config.problem === "encoding"
        ? t("这个文件不是 UTF-8 编码，Gallery 不显示它，免得把里面的字弄乱。")
        : t("这个文件有 {0} MB，Gallery 不显示它。可以用别的程序打开它。", (size / 1_000_000).toFixed(1));
  const problem = el("p", "tv-problem", said);
  if (config.problem === "read") {
    const again = el("button", "tv-note-button", t("再读一次"));
    again.type = "button";
    again.dataset.tvReadAgain = "";
    again.addEventListener("click", () => window.__galleryEditReload());
    problem.append(" ", again);
  }
  host.append(problem);
}
// Why the text of a page past 1 MB was not read whole (reading.mjs loadText's `failed`), in the reader's words.
function readFailedSaid(failed) {
  if (failed === "offline") return t("连不上 Gallery");
  if (failed === "busy") return t("文件一直在被别的程序写");
  if (failed === "missing") return t("文件不在了");
  if (failed === "version") return t("读到的内容和文件对不上");
  if (failed === "moved") return t("文件在打开的时候又变了");
  return t("读取失败");
}

// ---------- the surface ----------
// CodeMirror's words, in the UI's language (its English phrases the keys).
const PHRASES = {
  Find: t("查找"),
  Replace: t("替换为"),
  next: t("下一个"),
  previous: t("上一个"),
  "match case": t("区分大小写"),
  regexp: t("正则表达式"),
  "by word": t("全词匹配"),
  replace: t("替换"),
  "replace all": t("全部替换"),
  close: t("关闭"),
  "Go to line": t("跳到行"),
  go: t("跳转"),
  "current match": t("当前匹配"),
  "on line": t("行号"),
  "replaced match on line $": t("替换了第 $ 行的匹配"),
  "replaced $ matches": t("替换了 $ 处匹配"),
  "Control character": t("控制字符"),
  "Selection deleted": t("已删除选中内容"),
};

let surfaceModule = null;
let surface = null;
// Whether the find bar is open (the top bar's 查找 blue while it is), and what the bar was last told of it.
const findShown = () => Boolean(surface && surfaceModule.searchPanelOpen(surface.view.state));
let findTold = false;
let saver = null;
let cards = null;
let parts = null; // a YAML's outline and problems (./yaml.mjs)
let mdOutline = null; // a Markdown file shown as its raw text: its headings by its lines (./md-outline.mjs, A6)
let texOutline = null; // a LaTeX source's sections, a .bib's entries, read of its text as it is typed (the same panel)
let left = null; // and the reader's words of its document view kept in this browser (./left.mjs)
let languageAsked = 0; // showLanguage's latest ask (declared before the editor is made, which calls it)
// 复制引用给 Agent (./line-ref.mjs): its key in the editor's, the editor's menu in place of the browser's, the page command copy-ref.
const lineRef = config.problem ? null : createLineRef({ config, view: () => surface?.view ?? null, state: () => referenceState(), editable: () => Boolean(surface) && canEdit(), lockedSaid: () => locked(), notice: (text, tone) => notice(text, tone) });
// 批注 on a Markdown file's source view (./notes.mjs, md-notes-source): the document view's notes, their marks by their lines, one
// made of a selection of the source; nothing of the file written. A file shown as its raw text (fallback, md-notes-raw: D6) has those
// it has listed, copied, located and handled here, none made (its selection's 批注 says why).
const notes = config.notes && source && !config.problem ? createSourceNotes({
  config,
  slug,
  raw: fallback,
  post: (route, body) => post(route, body),
  view: () => surface?.view ?? null,
  surface: { showNotes: (view, value) => surfaceModule.showNotes(view, value) },
  state: () => referenceState(),
  // What waits of the reader's typing written (the 保存's: the session's save), so a note's offsets are of a text the file holds.
  settle: async () => {
    if (!saver) return true;
    void saver.flush();
    return (await saver.settled(5000)) && !saver.unsaved();
  },
  showLine: (line, { to, centre } = {}) => showLine(line, { select: true, to, centre }),
  session: () => session,
  notice: (text, tone) => notice(text, tone),
  changed: () => tell(),
}) : null;
if (!config.problem) {
  if (config.tree) host.hidden = true; // a .json opens in its tree (./json.mjs start: its text when it reads as no JSON)
  surfaceModule = await import(config.surface);
  const { closeSearchPanel, createTextSurface, fromFile, openSearchPanel, searchPanelOpen, stripChange } = surfaceModule;
  strip.expect(layout.shown);
  surface = createTextSurface({
    parent: host,
    doc: layout.shown,
    editable: canEdit(),
    wrap: config.wrap !== false && !config.simple,
    extensions: [surfaceModule.cutMarks],
    nonce: pageNonce(),
    phrases: PHRASES,
    keys: [{ key: "Mod-s", preventDefault: true, run: () => (void saver?.flush(), true) }, ...(lineRef?.keys ?? []), ...(notes?.keys ?? [])],
    bomless: () => !layout.bom,
    onUpdate(update) {
      // The reader's changes to the saver first: whatever the YAML parts make of the update, never a word that is not saved
      // (MF-8's recheck).
      if (update.docChanged) {
        for (const transaction of update.transactions) {
          if (transaction.docChanged && !transaction.annotation(fromFile)) saver?.local(transaction.changes);
        }
      }
      try {
        parts?.update(update);
      } catch {} // never expected: the outline's places and the caret's row, nothing of the text
      notes?.update(update);
      const drawn = stripChange(update);
      if (drawn) strip.changed(drawn);
      // The find bar opened or closed (the top bar's 查找, Ctrl+F, its ×, Esc): the top bar told at once.
      if (findShown() !== findTold) {
        findTold = findShown();
        tell();
      }
      if (!update.docChanged) return;
      texOutline?.refresh();
      json?.typed();
      if (stuck()) keepStuck();
      tellLater();
    },
    onComposed: () => saver?.composed(),
  });
  surface.view.dom.setAttribute("data-tv-editor", "");
  lineRef?.attach(surface.view);
  notes?.attach(surface.view);
  showMarks();
  // What the language gives before its chunk comes (a YAML's gutter of problems and its Tab as spaces: MF-8's review), then the
  // chunk; a text shown simplified (a line past 100 KB) its base alone (no syntax colors).
  showLanguage();
  // The top bar's 查找: the find bar opened, or closed when it is open (a second press).
  window.__galleryToggleSearch = () => (searchPanelOpen(surface.view.state) ? closeSearchPanel(surface.view) : openSearchPanel(surface.view));
  window.__galleryOpenSearch = () => openSearchPanel(surface.view);
}

// The language and the wrapping as the text is now (config.simple: a JSON's or YAML's line past 100 KB, the size tiers of
// 2026-12-12): the language's base at once, then its chunk unless simplified (a chunk that comes after the text went simple is
// not put in).
function showLanguage() {
  if (!surface) return;
  surface.setWrap?.(config.wrap !== false && !config.simple);
  if (!config.language) return;
  const { languageBase, loadLanguage } = surfaceModule;
  const asked = ++languageAsked;
  surface.setLanguage(languageBase(config.language));
  if (config.simple) return;
  void loadLanguage(config.language).then((extension) => {
    if (asked === languageAsked && !config.simple) surface.setLanguage(extension);
  }, () => {});
}

// ---------- saving ----------
async function post(route, body) {
  try {
    const response = await fetch(`${config.base}${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Gallery-Token": config.token },
      body: JSON.stringify({ slug, ...(source ? { source: true } : {}), ...body }),
    });
    const answer = await response.json().catch(() => null);
    if (!answer) return { ok: false, reason: response.status >= 500 ? "busy" : "failed" };
    // The server failed inside (500): its words are its own (English, how it failed), never shown to the reader (the recheck's
    // second round, its #8); the card says it in theirs.
    return response.status >= 500 && answer.ok === false ? { ...answer, message: null } : answer;
  } catch {
    return { ok: false, reason: "offline" };
  }
}
// The file's text now (another write, a version restored): what it is, and whether it edits here now.
function took(fresh) {
  // The page waits to be made again (remake: words the browser would not keep on it): nothing of it changes meanwhile.
  if (remaking) return;
  // Another tier now, or a text shown that edited (or the other way), a JSON's tree built or not: the page is made again for what it is.
  if ((fresh.tier ?? "edit") !== (config.tier ?? "edit") || Boolean(fresh.view) !== Boolean(config.view) || ("tree" in fresh && Boolean(fresh.tree) !== Boolean(config.tree))) return void remake();
  if (config.view) {
    Object.assign(config, { encoding: fresh.encoding ?? null, cuts: fresh.cuts ?? [], cut: fresh.cut ?? 0, why: fresh.why ?? null });
    showMarks();
  }
  if (typeof fresh.size === "number") size = fresh.size;
  // Shown simplified or not (a long line typed, pasted or taken away), a JSON's tree editing or not (crossing 10 MB): as the file is.
  if ("simple" in fresh && Boolean(fresh.simple) !== Boolean(config.simple)) {
    config.simple = Boolean(fresh.simple);
    showLanguage();
    reading.showNote(root);
  }
  if ("treeEdit" in fresh && Boolean(fresh.treeEdit) !== Boolean(config.treeEdit)) {
    config.treeEdit = Boolean(fresh.treeEdit);
    json?.redraw();
  }
  // The tree's own write (./saving.mjs adoptKnown) says nothing of whether the file edits.
  if ("editable" in fresh && (fresh.editable !== editable || fresh.why !== why)) {
    editable = Boolean(fresh.editable);
    why = fresh.why ?? null;
    surface?.setEditable(canEdit());
    cards?.redraw(); // 找回 offered or not
  }
}
// A text shown, never edited (past 2 MB, a line cut, not UTF-8: config.view) has no saver, no conflict card: nothing of it is written.
// The cut lines' marks and the line over the text, from what the server said of the text shown.
function showMarks() {
  reading.showNote(root);
  surface?.view.dispatch({ effects: surfaceModule.setCuts.of({ cuts: config.cuts ?? [], said: cutSaid }) });
}
// The reader chose another encoding for a text shown (or none: the file's own): read again by it and shown.
async function readAs(id) {
  const fresh = await post("/__gallery/folder/text-read", id ? { encoding: id } : {});
  if (fresh.ok && surface && !saver) showFresh(fresh);
}
// A version restored by the reader (历史版本's 恢复, its 撤销): the file's text taken in as they chose it (their undo starting there).
let chosenUntil = 0;
// Whether the page's words are stuck (a conflict or a refusal waits, or a batch is sent again and again: the server away); a
// JSON page's tree's too (its edits on its card, or sent again and again: MF-7's recheck #6).
const stuck = () => Boolean(saver?.state.paused || saver?.state.retrying || json?.flags().stuck);
let wasStuck = false;
let leftKept = false; // this page has a "left" entry (kept.mjs)
let treeKept = false; // and one of its tree's (a JSON page's: kept.mjs, part "tree")
let unkeptParts = []; // which of them the browser would not keep when last asked ("text", "tree")
let leftBase = null; // the hash of the file's bytes the text's is of
// When the page's last batch went out (this window's clock), told with prepare-close (`sent`): a split window's document view told to
// write after this page waits for news of a write sent since (split-live, the workbench's state/splitHand.ts).
let sentAt = 0;
if (surface && !config.view) {
  saver = createTextSaver({
    original: config.text,
    hash: config.sse,
    version: config.version,
    ChangeSet: surfaceModule.ChangeSet,
    send: (body) => {
      sentAt = Date.now();
      return post(source ? "/__gallery/folder/source-edit" : "/__gallery/folder/text-edit", body);
    },
    // A text this page no longer edits as one (MF-9: grown past 2 MB, a line past 100 KB, not UTF-8 now: shown read only, `view`)
    // is to the saver a file Gallery does not show as an edited text (`problem`): never its words over the shown text, the page
    // made again for what it is (onAdopt, resume), the reader's words kept in the browser as it goes.
    read: async () => {
      const fresh = await post("/__gallery/folder/text-read", {});
      return fresh?.ok && fresh.view && !fresh.problem ? { ...fresh, problem: "view" } : fresh;
    },
    docText: () => surface.view.state.doc.toString(),
    composing: () => surface.composing(),
    onAdopt(shown, fresh, { chosen = false } = {}) {
      // The file is no text Gallery shows any more (larger than 2 MB, not UTF-8): the page that says so.
      if (fresh.problem) return void remake();
      const byReader = chosen || Date.now() < chosenUntil;
      if (byReader) chosenUntil = 0;
      // Each line the file changed a change of its own (./line-edits.mjs): the caret on any other line stays where the reader left
      // it, and at a line's start where lines are put in it goes after them (surface followSelection).
      const changes = followChanges(surface.view.state.doc.toString(), shown);
      if (changes.length) surface.replace(null, changes, { chosen: byReader });
      else if (byReader) surface.forget();
      took(fresh);
      keptAgain();
    },
    // Another program appended to the file, or changed lines the reader did not, under the reader's unsent words or while a card
    // waits (a log, an Agent's line at the end, its section elsewhere): its text where it goes in the editor's, no step of the
    // reader's undo (./saving.mjs rebase: their changes put over the file's new text).
    onAppend(changes, fresh) {
      surface.replace(null, changes);
      took(fresh);
      keptAgain();
    },
    onPause: (paused) => {
      cards.conflict(paused);
      tell();
    },
    // A batch written whose text no longer edits here (a line past 100 KB typed or pasted: MF-7's second recheck): the editor
    // read only at once, said (the top bar's 只读 too); a .txt's then the limited tier's page (took).
    onWritten(answer) {
      if (editable && answer.editable === false) notice(whySaid(answer.why), "info");
      took(answer);
      tell();
    },
    // Written, and its version before not kept among the file's versions (Medium 1 of Astra's review): said, never in the way.
    onNotes: (notes) => notice(notes.map((note) => t(note)).join(" "), "error"),
    onChange() {
      const now = saver?.state;
      if (now) layout = now.layout;
      if (now && !now.pending && !now.paused) {
        size = new Blob([layout.original]).size;
        settledNow();
        if (gated && now.hash !== linesOf) linesSoon();
      } else {
        // A batch confirmed (or put over an append) since the reader's words were kept: kept again of the file's text now, never
        // words the file holds since (the page killed then, a page opening would put them back a second time: the recheck's
        // second round, its #2); the browser refusing, taken away (the card says the words are on this page alone).
        if (leftKept && now && now.hash !== leftBase && keepLeft({ parts: ["text"] }).includes("text")) {
          store.forgetLeft();
          leftKept = false;
          if (!unkeptParts.includes("text")) unkeptParts = [...unkeptParts, "text"];
          warnUnkept();
        }
        if (stuck()) keepStuck(!wasStuck); // at once as it gets stuck, then at most once a second as it changes
      }
      wasStuck = stuck();
      tell();
      json?.sync();
    },
  });
}
cards = createTextCards({
  keepMine: () => saver?.choose(() => saver.keepMine()),
  retry: () => saver?.choose(() => saver.retry()),
  takeTheirs: () => (saver ? saver.choose(() => takeTheirs()) : undefined),
  restore: (item) => restoreKept(item),
  drop: (item) => (item.key === "left" && left ? left.drop() : dropKept(item)),
  dismissGone: () => {
    store.dismissGone();
    cards.gone(null);
  },
  editable: () => Boolean(surface) && canEdit(),
  // A .json whose text alone is read only (a line past 100 KB): its tree edits, its kept words copied and put in there by hand
  // (MF-7's review #10), or the file as it was before restored from its versions (MF-7's recheck #0).
  lockedSaid: () => (fallback ? t("这个文件现在只能看，这些改动放不回去。等它又能在 Gallery 里编辑时，打开它会自动放回去（放不回的会列出来）；也可以先复制全文，或者下载成文件。") : config.treeEdit && why === "long-line" ? t("这个文件有一行超过 1 MB，文本只能看，找回不了：可以先复制全文或下载成文件，再在树里照着改；文件之前的样子也可以在历史版本里恢复。") : null),
  mine: () => surface?.view.state.doc.toString() ?? "",
  // The stuck words the browser would not keep (the warn card's 复制全文): the editor's, or, when only those were kept, the tree's.
  warned: () => (unkeptParts.includes("text") || !json ? surface?.view.state.doc.toString() ?? "" : json.unsaved()?.text ?? ""),
  name,
  secured: (text) => {
    securedText = text;
  },
});
if (surface && config.tree) {
  const { createJsonView } = await import("./json.mjs");
  json = createJsonView({
    root, host, config, post, saver, surface, surfaceModule,
    // Its tree edits up to 10 MB (config.treeEdit), its text editing or only too long a line keeping it from it.
    writable: () => !remaking && Boolean(config.treeEdit) && (editable || why === "long-line"),
    textEdits: () => editable,
    notice: (text, tone) => notice(text, tone),
    tell,
    onChange: () => treeChanged(),
    keep: (entry) => keepTree(entry),
    // 复制引用给 Agent of a node (R3): the reference's parts the editor's (./line-ref.mjs copyRanges).
    copyRef: lineRef ? (options) => lineRef.copyRanges(options) : null,
  });
}

// ---------- what was not saved, kept in this browser (./kept.mjs) ----------
let securedText = null; // the editor's text the reader copied or saved as a file (the browser would not keep it)
let heldHere = null; // the entry the kept card shows, gone from the browser's storage to make room: only on this page now
// What 找回 does with kept words `entry` over the file as the page holds it now (saving.mjs keptOver): { mode, changes }.
// `layout`: the file's layout it is of (the file taken in or appended to meanwhile, worked out again: its changes of that text).
async function fitOf(entry) {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (!saver || !surface) return { mode: "changed", layout: null };
    const { layout: file, hash } = saver.state;
    const fit = await keptOver(entry, file, hash, surfaceModule.ChangeSet).catch(() => ({ mode: "changed" }));
    if (saver.state.layout === file) return { ...fit, layout: file };
  }
  return { mode: "changed", layout: null };
}
// Kept words put back into the editor as the reader's edit (Ctrl+Z takes it back), saved as any, their text over the editor's
// whole text: over the file appended to since, their changes put over that text ("append": the appended lines kept, the review's
// #1), and over what the reader has in the editor that the file does not hold yet (the saver's own(): typed since, a batch out),
// theirs all kept (the recheck's second round, its #4: the editor was made the file's text and those changes, what they typed
// meanwhile gone; "unmapped" when the editor is not that, never expected: the card then says 找回 replaces the whole text);
// else their whole text (linewise: the lines they never touched keep their endings, #10).
function putBack(entry, fit) {
  const now = surface.view.state.doc.toString();
  const file = saver.state.layout;
  if (fit.mode === "append") {
    if (!fit.changes || fit.layout !== file) return false; // never expected (fitOf: of the layout the page holds)
    if (now === file.shown) {
      surface.view.dispatch({ changes: fit.changes, userEvent: "input.restore" });
      return true;
    }
    const own = saver.own();
    if (!own || own.length !== file.shown.length || withChanges(own, file.shown) !== now) return "unmapped";
    surface.view.dispatch({ changes: fit.changes.map(own, true), userEvent: "input.restore" });
    return true;
  }
  const changes = linewise(now, entry.text, now === file.shown ? file : null);
  if (changes) surface.view.dispatch({ changes, userEvent: "input.restore" });
  return true;
}
// The kept card: the newest entry this page may show (its own set aside, or one of a page no longer open); one whose text the
// file holds now dropped (nothing to find again: MF-3's review #13). Its note says what 找回 would do (fitOf).
// One drawn at a time: an earlier one that ends after a later began (the 300 ms redraw and the reader's 找回 or 丢掉, its fitOf
// awaited) draws nothing, never a card of an entry gone since (the recheck's second round).
let showing = 0;
async function showKept() {
  if (fallback) return; // its kept words are the editor's crash buffers' (./left.mjs), on the card that watcher draws
  const mine = ++showing;
  await store.refreshAlive();
  if (mine !== showing) return;
  watchKeepers();
  const file = saver ? saver.state.layout.shown : null;
  const modeOf = async (item) => (surface && canEdit() ? (await fitOf(item.entry)).mode : "same");
  // Words only this page holds stay on its card until the reader puts them back or drops them (or the file holds them).
  if (heldHere && heldHere.entry.text === file) heldHere = null;
  if (heldHere) {
    const held = heldHere;
    const mode = await modeOf(held);
    if (mine !== showing) return;
    cards.kept(held, { onlyHere: true, mode });
    tell();
    return;
  }
  let shown = null;
  for (const item of store.visible()) {
    if (file !== null && item.entry.text === file) {
      store.drop(item.key);
      continue;
    }
    shown = item;
    break;
  }
  const mode = shown ? await modeOf(shown) : "same";
  if (mine !== showing) return;
  cards.kept(shown, { mode });
  tell();
}
// The file taken in or appended to while the kept card shows: its note again (what 找回 does may have changed), once in 300 ms.
let keptTimer = null;
function keptAgain() {
  if (!cards?.shown || keptTimer) return;
  keptTimer = setTimeout(() => {
    keptTimer = null;
    void showKept();
  }, 300);
}
// What this browser took away of this file's kept words to make room (kept.mjs goneNote): said until the reader has read it.
const showGone = () => cards.gone(store.goneNote());
// The other open pages that kept words of this file: when one closes, its words this page's to show (the lock it held, given).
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
// Another tab kept, put back or dropped words of this file, or took some away to make room: the cards follow.
addEventListener("storage", (event) => {
  if (event.key === null || event.key.startsWith(`${KEPT_PREFIX}${slug}:`)) void showKept();
  if (event.key === null || event.key === `${GONE_PREFIX}${slug}`) showGone();
});
// What a keep made room by: the entry the card shows among them (this page's own, the card holding its text), said so; this
// file's entries of pages no longer open among them, the note of what went.
function madeRoom(gone = []) {
  if (gone.length) showGone();
  const item = cards.shown;
  if (!item || !gone.includes(item.key)) return;
  heldHere = item;
  cards.kept(item, { onlyHere: true, mode: cards.shownMode });
}
// The reader's words kept as this page's "left" entries (kept.mjs): the text's (the saver's) and, on a JSON page, its tree's
// (./json.mjs: its edits out or on its card; `going`: the page about to go, a field still open counted in, MF-7's recheck #5),
// each its own: both kept when both wait (MF-7's recheck #4: a tree's card up while the reader mends the file in the text kept
// only the tree's); `parts` those asked (the text's alone when a batch confirmed since it was kept: the saver's onChange). Returns
// which the browser would not keep ([] when it kept all: "text", "tree").
function keepLeft({ going = false, parts = ["tree", "text"] } = {}) {
  const unkept = [];
  for (const part of parts) {
    const mine = part === "tree" ? json?.unsaved({ field: going }) : saver?.unsaved();
    if (!mine) continue;
    const item = store.keep("left", mine, { part: part === "tree" ? "tree" : null });
    if (!item) {
      unkept.push(part);
      continue;
    }
    if (part === "tree") treeKept = true;
    else {
      leftKept = true;
      leftBase = mine.base;
    }
    madeRoom(item.gone);
  }
  return unkept;
}
// The tree's state changed (./json.mjs onChange): nothing of it waits, its "left" taken away; stuck, kept at once and again as it
// changes (MF-7's recheck #6: its edits on its card or sent again and again were only in the page till it went).
function treeChanged() {
  if (!json) return;
  if (!json.flags().pending) {
    if (treeKept) {
      store.forgetLeft("tree");
      treeKept = false;
    }
    if (unkeptParts.includes("tree")) {
      unkeptParts = unkeptParts.filter((part) => part !== "tree");
      warnUnkept();
    }
  } else if (stuck()) keepStuck(!wasStuck);
  wasStuck = stuck();
}
// Stuck, the words kept at once and again as they change (at most once a second): the browser refusing, the card says so.
let stuckTimer = null;
function keepStuck(now = false) {
  if (!stuck()) return;
  if (!now) {
    stuckTimer ??= setTimeout(() => {
      stuckTimer = null;
      keepStuck(true);
    }, 1000);
    return;
  }
  unkeptParts = keepLeft();
  warnUnkept();
}
// What the browser would not keep, said: the editor's words on the text's warn card; the tree's on its own card (its 复制全文) while
// it shows, else (its edits sent again and again, no card) on the warn card too.
function warnUnkept() {
  const tree = unkeptParts.includes("tree");
  json?.unkeptLeft(tree);
  // Waiting to be made again with nothing left that the browser would not keep (written, or kept after all): made again now.
  if (remaking && !unkeptParts.length) return void remake();
  cards.warn(remaking || unkeptParts.includes("text") || (tree && !json?.flags().conflicts), { remake: remaking ? remakeAnyway : null });
}
// Nothing of the text's waits: its words are in the file, its "left" entry taken away (#13; the tree's its own: treeChanged); the
// card's entry gone when the file holds it.
function settledNow() {
  if (leftKept) {
    store.forgetLeft();
    leftKept = false;
  }
  unkeptParts = unkeptParts.filter((part) => part !== "text");
  warnUnkept();
  const item = cards.shown;
  if (item && saver && item.entry.text === saver.state.layout.shown) {
    store.drop(item.key);
    if (heldHere?.key === item.key) heldHere = null;
    void showKept();
  }
}
// 载入磁盘上的版本: the reader's whole text set aside first ("taken"), then the file's shown. The browser would not keep it (and
// the reader has not copied or saved it): the file's not shown, the card says so (#7, #11).
async function takeTheirs() {
  if (!saver) return false;
  const mine = saver.unsaved();
  let item = null;
  if (mine) {
    await store.refreshAlive();
    item = store.keep("taken", mine);
    if (!item && mine.text !== securedText) {
      cards.conflict(saver.state.paused, { unkept: true });
      tell();
      return false;
    }
    if (item) madeRoom(item.gone);
  }
  const took = await saver.takeTheirs();
  if (took !== true) {
    // Not taken (the file not read now, a batch out): the text the editor's still, its copy the page's "left" again; the file
    // not read now, the saver's choose asks again (this whole step: the reader's text set aside again as it is then).
    if (item) store.drop(item.key);
    keepStuck(true);
    return took;
  }
  securedText = null;
  await showKept();
  return true;
}
// A JSON tree's 放弃 (./json.mjs drop): the text its edits made set aside ("taken"), the kept card shows it; false when the browser
// would not keep it (the tree then keeps its edits and says so).
function keepTree(entry) {
  const item = store.keep("taken", entry, { part: "tree" }); // room made by the tree's own "left" first (the same words)
  if (item) madeRoom(item.gone);
  void showKept();
  return Boolean(item);
}
// 找回: the entry the card shows (its key: never another's) put back (putBack: over the file appended to since, the reader's
// changes alone; else their whole text over the editor's), an edit of the reader's (Ctrl+Z takes it back), saved as any; then
// dropped. Read only: nothing done (the card offers no 找回 then: #10). Gone meanwhile (put back or dropped in another tab): the
// card follows. The file written otherwise since the card said what 找回 does (it would now replace the whole text): the card
// says so, nothing done until the reader asks again.
async function restoreKept(item) {
  if (!surface || !canEdit()) return showKept();
  // A JSON page in its tree: the text shown first, so that the reader sees what 找回 changes and Ctrl+Z takes it back there (MF-7's
  // recheck #8: the tree's Ctrl+Z is its own); not shown (the tree's edits waiting): said there, nothing done.
  if (json?.mode === "tree" && !(await json.show("text")).ok) return;
  const current = store.read(item.key) ?? (heldHere?.key === item.key ? heldHere : null);
  if (!current) {
    if (heldHere?.key === item.key) heldHere = null;
    return showKept();
  }
  let put = false;
  try {
    const fit = await fitOf(current.entry);
    put = fit.mode === "changed" ? "unmapped" : putBack(current.entry, fit);
    if (put === "unmapped") {
      if (cards.shownMode !== "changed" && cards.shown?.key === item.key) {
        cards.kept(cards.shown, { onlyHere: heldHere?.key === item.key, mode: "changed" });
        tell();
        return;
      }
      put = putBack(current.entry, { mode: "changed" });
    }
  } catch {
    put = false; // never expected (a put-back that throws): nothing done, the card as it was
  }
  if (put !== true) return showKept();
  if (heldHere?.key === item.key) heldHere = null;
  store.drop(item.key);
  return showKept();
}
function dropKept(item) {
  store.drop(item.key);
  if (heldHere?.key === item.key) heldHere = null;
  return showKept();
}
// The page opened: entries past their time gone; those of the text the file holds dropped; the newest, kept by a page that left
// with these words unsaved of the file as it is now (its hash the entry's base, or the bytes its last batch would leave), or of
// that text appended to since (a log written on after the reader left: their changes over the append, the review's #1): put back
// as the reader's edit and saved; else the kept card. A text set aside ("taken") is never put back unasked. What went of this
// file's to make room since, said.
// "The file as it is now" is the saver's (its hash, its text), never the page's config (the bytes it was served with: another
// program's write may have been taken in since, MF-8's recheck), and the words are put back unasked only while the editor shows
// the file's text with nothing of the reader's unsent (no word typed meanwhile is ever replaced): else the kept card.
async function takeKept() {
  await store.refreshAlive();
  store.sweep();
  if (surface) {
    const shown = surface.view.state.doc.toString();
    for (const item of store.visible()) if (item.entry.text === shown) store.drop(item.key);
    const [newest] = store.visible();
    if (newest && canEdit() && saver && newest.entry.kind === "left") {
      try {
        const fit = newest.entry.after && newest.entry.after === saver.state.hash ? { mode: "same" } : await fitOf(newest.entry);
        const now = saver.state;
        const quiet = !now.pending && surface.view.state.doc.toString() === now.layout.shown;
        if (fit.mode !== "changed" && quiet && putBack(newest.entry, fit) === true) store.drop(newest.key);
      } catch {} // never expected (a put-back that throws): the kept card, the words kept
    }
  }
  await showKept();
  showGone();
}
let leaving = null;

// ---------- the session ----------
let session = null;
// The workbench's toasts stand above the page's bottom panels (the cards, a JSON tree's: panel.mjs panelRoom), told as they come,
// change and go (MF-7's recheck #11: a toast over the kept card's buttons), as the editor's page does (notices.mjs relayTo).
let toldRoom = 0;
function tellRoom() {
  const room = panelRoom();
  if (room === toldRoom) return;
  toldRoom = room;
  session?.noticeRoom(room);
}
onPanels(() => queueMicrotask(tellRoom));
function notice(text, tone) {
  session?.notice({ text, tone, room: panelRoom() });
}
const flags = () => {
  const now = saver?.state;
  const tree = json?.flags();
  // `waiting`: what a batch sent again and again waits out (the file held after another program appended to it, or changing
  // all the while): the top bar says so (Topbar.tsx sessionBadge), no card.
  const waiting = now?.waiting === "held" || now?.waiting === "busy" ? now.waiting : null;
  return { editing: canEdit(), pending: Boolean(now?.pending || tree?.pending), saving: Boolean(now?.saving || tree?.saving), offline: Boolean(now?.offline || tree?.offline), conflicts: (cards?.count ?? 0) + (tree?.conflicts ?? 0), unfit: 0, changed: false, waiting, ...(source ? { unwritten } : {}) };
};
// What the lines a reference copies are of (./line-ref.mjs): the editor's draft while its words are not all in the file (a conflict
// waiting, "conflict"; typed and not yet written, stuck, a JSON tree's edit out, the page waiting to be made again: "unsaved"), else
// the version of the file's bytes the text is (the saver's hash; a text shown, never edited: the bytes it was read from).
function referenceState() {
  const now = saver?.state;
  const tree = json?.flags();
  if (now?.paused?.reason === "changed" || (tree?.conflicts ?? 0) > 0) return { draft: "conflict", version: null };
  if (remaking || now?.pending || now?.paused || stuck() || tree?.pending) return { draft: "unsaved", version: null };
  return { draft: null, version: (saver ? now.hash : config.sse) ?? null };
}
let said = "";
let notedMode = null; // the view the line over the text was drawn for (a JSON's: its long line's note in the text alone)
function tell() {
  parts?.sync();
  notes?.sync();
  if (json && json.mode !== notedMode) {
    notedMode = json.mode;
    reading.showNote(root);
  }
  const next = JSON.stringify([flags(), barOf(), notes?.count() ?? null]);
  if (next === said) return;
  said = next;
  session?.update();
}
let tellTimer = null;
function tellLater() {
  if (tellTimer) return;
  tellTimer = setTimeout(() => {
    tellTimer = null;
    tell();
  }, 300);
}
// Search words opened here (搜索文档's hit): the first place they stand (after `before`, else the index-th), selected and shown.
async function reveal({ text: words, before = "", index = 0 }) {
  if (!surface) return { ok: false, reason: "missing" };
  if (json?.mode === "tree") {
    const shown = await json.show("text");
    if (!shown.ok) return shown;
  }
  const query = String(words ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!query) return { ok: false, reason: "missing" };
  const pattern = new RegExp(query.split(" ").map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "g");
  const text = surface.view.state.doc.toString();
  const lower = text.toLowerCase();
  const found = [...lower.matchAll(pattern)];
  if (!found.length) return { ok: false, reason: "missing" };
  const context = String(before).replace(/\s+/g, " ").trim().toLowerCase();
  const hit = (context ? found.find((match) => lower.slice(Math.max(0, match.index - context.length - 8), match.index).replace(/\s+/g, " ").includes(context)) : null) ?? found[index] ?? found[0];
  const { EditorSelection, EditorView } = surfaceModule;
  surface.view.dispatch({ selection: EditorSelection.single(hit.index, hit.index + hit[0].length), effects: EditorView.scrollIntoView(hit.index, { y: "center" }) });
  surface.view.focus();
  return { ok: true };
}
// 历史版本's 恢复 and its 撤销 (the workbench's): once nothing of the reader's waits, the server writes the version; its text read
// and taken in as the reader chose it (their undo starting there: MF-3's review #12), whether the read or the stream's report of
// the write comes first.
async function writeOwn(body) {
  if (saver) {
    void saver.flush();
    if (!(await saver.settled(5000)) || saver.state.paused) return { ok: false, reason: "pending" };
  }
  if (json && !(await json.settled(5000))) return { ok: false, reason: "pending" };
  chosenUntil = Date.now() + 8000;
  const answer = await post("/__gallery/edit/history", body);
  const { id: _, ...answered } = answer;
  if (answer.ok && !answer.same) await saver?.reread();
  else chosenUntil = 0;
  return answered;
}
// A text shown, never edited (config.view: no saver), read again as its stream tells of a write: by the encoding it is shown in
// when the reader chose that one (else the server's guess again: the file may be another now).
async function refresh() {
  const chosen = config.encoding?.chosen ? config.encoding.id : null;
  // A page of a file too costly to read (fallback "slow", "heavy") has the file's parse asked again with it: only that says it is not still so.
  const costly = fallback === "slow" || fallback === "heavy";
  const fresh = await post("/__gallery/folder/text-read", { ...(chosen ? { encoding: chosen } : {}), ...(costly ? { fallback: true } : {}) });
  if (fresh.ok && surface && !saver) showFresh(fresh);
}
// The source view read again (the file changed): its text, then its blocks by their lines for that text (source-lines), the reader's
// place kept by its top line where the text above did not change it much (CodeMirror keeps the scroll as the text is replaced).
async function refreshSource() {
  await refresh();
  mdOutline?.refresh();
  if (!blockTable && !(config.format === "markdown" || config.format === "gallery-html")) return;
  const answer = await post("/__gallery/folder/source-lines", {});
  blockTable = answer?.ok && Array.isArray(answer.lines) && answer.sse === config.sse ? answer.lines : null;
}
// A source that edits (B3): its blocks by their lines asked again once the text it shows is the file's (written, or another's
// taken in), of those very bytes (the place handed to the document view as the reader goes back: the block at its top line).
let linesOf = null; // the hash of the bytes blockTable is of
let linesTimer = null;
const linesSoon = () => {
  clearTimeout(linesTimer);
  linesTimer = setTimeout(() => void refreshLines(), 300);
};
async function refreshLines() {
  const now = saver?.state;
  if (!now || now.pending || now.paused || now.hash === linesOf) return;
  const hash = now.hash;
  const answer = await post("/__gallery/folder/source-lines", {});
  if (saver?.state.hash !== hash) return;
  linesOf = hash;
  blockTable = answer?.ok && Array.isArray(answer.lines) && answer.sse === hash ? answer.lines : null;
}
// A text shown, never edited, read again (another program wrote it, an encoding chosen): put in the editor, its marks drawn again.
function showFresh(fresh) {
  if (fresh.problem) return window.__galleryEditReload();
  // The file is a Markdown Gallery reads as a document again (shrunk below 2 MB, fixed), or has become one it does not: the page made again.
  if (source && "fallback" in fresh && (fresh.fallback ?? null) !== fallback) return window.__galleryEditReload();
  config.sse = fresh.sse;
  if (fresh.version) config.version = fresh.version; // the version shown (prepare-close's answer stands by it)
  const changes = followChanges(surface.view.state.doc.toString(), textLayout(fresh.text).shown);
  if (changes.length) surface.replace(null, changes);
  layout = textLayout(fresh.text);
  took(fresh);
  tell();
}
// Where the reader is (./place.mjs: the line and column of the caret, or the lines selected), told to gallery status.
let place = null;
function ready() {
  requestAnimationFrame(() => {
    document.documentElement.setAttribute("data-doc-ready", "");
    document.documentElement.dataset.firstScreen = String(Math.round(performance.now()));
    session = connectWorkbench({
      slug,
      // (The source view says no title: the top bar keeps the document's own, A5.)
      snapshot: () => ({ title: source ? null : name, icon: null, state: flags(), bar: barOf(), ...(notes ? { annotations: notes.count() } : {}) }),
      commands: {
        // The workbench shows another page: a batch out given up to 1.4 s, what is not in the file then kept in this browser; the
        // browser refusing, the words sent with the answer (`unkept`: the workbench says so and offers them as a download, the
        // page being about to go).
        // `ending` (the desktop app, the system ending the session): what is not in the file kept in this browser first, before
        // the batch is given its time (the page ends with the session a moment later).
        "prepare-close": async ({ ending = false } = {}) => {
          const before = flags();
          const waited = before.pending || before.conflicts > 0;
          if (ending && saver) keepLeft();
          leaving ??= (async () => {
            if (!saver) return [];
            void saver.flush();
            await Promise.all([saver.settled(1400), json?.settled(1400)]);
            await store.refreshAlive();
            return keepLeft();
          })();
          const unkept = await leaving;
          leaving = null;
          await notes?.flush(1400); // a note's card's words typed and not yet kept (never the file's)
          // The answer (shared/save-receipt.mjs): its outcome and the version the page last confirmed (its saver's: a batch's answer,
          // a read; a text shown, never edited, the one it shows). `stored`: what is not in the file (still on its way, on a card) is
          // kept in this browser, put back when the file opens again (the desktop app's close then says the words stay on this
          // computer: session/guard.ts closeReport).
          const now = flags();
          const version = saver?.state.version ?? config.version ?? null;
          const state = { waited, left: now.pending || now.conflicts > 0 || unkept.length > 0, cards: now.conflicts > 0, stored: !unkept.length };
          if (!unkept.length) return receiptFor(state, version, { sent: sentAt });
          // What the browser would not keep, offered as a download: the text's and the tree's both when neither was kept.
          const texts = unkept.map((part) => (part === "tree" ? json?.unsaved() : saver?.unsaved())?.text).filter((text) => typeof text === "string");
          return receiptFor(state, version, { ok: false, reason: "unkept", text: texts.length ? texts.join("\n\n") : surface?.view.state.doc.toString() ?? "", name, sent: sentAt });
        },
        // What waits written now (the workbench's saveReport: 转换为 › writes what the reader typed before it converts, MF-18a):
        // answered saved once nothing waits, else not (a batch not answered in 5 s, a conflict's card holding it), and the
        // workbench converts nothing.
        save: async () => {
          if (!saver) return { ok: true, outcome: "nothing" };
          void saver.flush();
          const settled = await saver.settled(5000);
          return settled && !saver.unsaved() ? { ok: true, outcome: "saved" } : { ok: false, outcome: "unsaved" };
        },
        "data-tool": async ({ tool, anchor = null }) => {
          if (parts?.tool(tool)) return { ok: true }; // a YAML's 大纲 and its problems (MF-8)
          if (mdOutline?.tool(tool)) return { ok: true }; // a Markdown shown as its raw text: its 大纲 (A6)
          if (texOutline?.tool(tool)) return { ok: true }; // a LaTeX source's 大纲 of its sections (a .bib's of its entries)
          if (json && (tool === "tree" || tool === "text")) return json.show(tool);
          if (!surface) return { ok: false, reason: "tool" };
          // 显示 pressed while its card is open closes it (the user's of 2026-12-16: 再点击应该关闭选项卡); the page keeps the focus
          // (the button takes none), so nothing else closed it before.
          if (tool === "view") {
            if (reading.menuOpen) reading.closeMenu();
            else {
              window.focus(); // its keys (↑ ↓ ← →, Enter) heard here, as the data viewer's menus' (the button takes no focus)
              reading.menu(anchor);
            }
            return { ok: true };
          }
          if (tool !== "search") return { ok: false, reason: "tool" };
          const treeShown = json?.mode === "tree";
          if (treeShown) {
            const shown = await json.show("text");
            if (!shown.ok) return shown;
          }
          // A JSON's tree shown the text first: the bar opens there, never closed by the press that brought the text.
          (treeShown ? window.__galleryOpenSearch : window.__galleryToggleSearch)();
          return { ok: true };
        },
        reveal: async (message) => reveal(message),
        // Line `line` (from 1) of the file shown at the top and selected, to line `endLine` when it is given (gallery open --line 40-45: the
        // workbench's address ?line=; the source view's; any text page's alike).
        "reveal-line": async ({ line, endLine } = {}) => {
          if (!showLine(Number(line), { select: true, to: Number(endLine) })) return { ok: false, reason: "missing" };
          place?.touch();
          return { ok: true };
        },
        // 复制引用给 Agent from the top bar's 更多: the reference's text for the workbench to write (./line-ref.mjs); a long one, or one
        // with a line cut, asked on this page ({ ok: false, reason: "asking" }), its card writing it. Not of a JSON's tree.
        "copy-ref": async () => (lineRef && surface && json?.mode !== "tree" ? lineRef.command() : { ok: false, reason: "missing" }),
        // A JSON's tree's 展开层级 from the top bar's 更多 (0.5.2, ./json.mjs level): { level } chosen for this file (1…, "all"), or
        // { apply: true }: the level shown made every JSON's (应用到全部).
        ...(json ? { "json-level": async (fields = {}) => json.level(fields) } : {}),
        // A split window's role for this page (split-live, ../split-follow.mjs; docs/workbench.md "Split view, the writer follows the
        // focus"): `follow` (the file's other view beside writes, the focus there; this page handed in what waited first, the
        // workbench's prepare-close): read at once (./gate.mjs lend), the file shown as each write leaves it; `write` (the focus here, the
        // other view following by now): the file as it is now taken in first (the other pane's last words: ./saving.mjs catchUp, 2.5 s at
        // most), then edit at once, what the reader typed meanwhile put in at the caret. Answered with the gate.
        // Only a source that edits (gated) takes part: one read only whatever is open (a Gallery document's, a plain page's, a
        // Markdown's in .git) lists no split-role, and the other view beside writes on.
        ...(gated ? { "split-role": async ({ role = null } = {}) => {
          if (!gate) return { ok: false, reason: "gate" };
          if (role === "follow") {
            follow?.follow();
            void gate.lend({ grant: "read", why: "split" });
          } else if (role === "write") {
            if (saver) await Promise.race([saver.catchUp(), new Promise((resolve) => setTimeout(resolve, 2500))]);
            void gate.lend({ grant: "edit", why: "split" });
            await follow?.write();
          } else return { ok: false, reason: "role" };
          const now = gate.now();
          return { ok: true, role, gate: now ? gateMark(now) : null };
        } } : {}),
        // 批注 (./notes.mjs): the workbench's list, 复制批注 and its ··· as on the document view's page.
        ...(notes?.commands ?? {}),
        "restore-version": async ({ version }) => writeOwn({ action: "restore", version }),
        "undo-version": async ({ undo }) => writeOwn({ action: "undo", undo }),
      },
      modals: NO_MODALS,
    });
    toldRoom = panelRoom();
    session?.noticeRoom(toldRoom);
    notes?.start();
    if (surface) strip.start(editorText({ surface, module: surfaceModule, host }));
    if (surface && session) {
      place = watchPlace({ view: surface.view, tell: (where) => session?.focus(where), version: () => saver?.state.hash ?? config.sse ?? null });
      place.now();
    }
  });
}

// ---------- where the reader was ----------
const handed = takeView(viewSlug);
// The source view's blocks by their lines (src/server/folder-source.mjs source-lines: a Markdown's, a Gallery document's), of the
// text it shows (its hash the same), else none: the place kept by lines alone.
let blockTable = null;
if (source && surface && (config.format === "markdown" || config.format === "gallery-html")) {
  const answer = await post("/__gallery/folder/source-lines", {});
  if (answer?.ok && Array.isArray(answer.lines) && answer.sse === config.sse) blockTable = answer.lines;
  linesOf = config.sse;
}
// The line at the top of the window (from 1), and line `number` shown at the top of it (`select`: the whole line selected: reveal-line;
// to line `to` with it: a record of a CSV or JSONL the table handed, A7; `centre`: those lines at its middle instead, a note located).
function topLine() {
  if (!surface) return 1;
  const view = surface.view;
  return view.state.doc.lineAt(view.lineBlockAtHeight(Math.max(0, -view.documentTop + 1)).from).number;
}
function showLine(number, { select = false, to = NaN, centre = false } = {}) {
  if (!surface || !Number.isFinite(number)) return false;
  const doc = surface.view.state.doc;
  const line = doc.line(Math.min(Math.max(1, Math.round(number)), doc.lines));
  // `to`: the last of the lines selected (a range, 40-45), the first's when it is none or before it.
  const last = Number.isFinite(to) && to > number ? doc.line(Math.min(Math.round(to), doc.lines)) : line;
  const shown = centre ? surfaceModule.EditorSelection.range(line.from, last.to) : line.from;
  surface.view.dispatch({ selection: select ? { anchor: line.from, head: last.to } : { anchor: line.from }, effects: surfaceModule.EditorView.scrollIntoView(shown, { y: centre ? "center" : "start" }) });
  return true;
}
// Where the reader is; the source view's top line and the block it lands on too (the workbench hands the document view that block).
window.__galleryViewNow = () => {
  const now = { x: scrollX, y: scrollY, top: null, head: surface?.view.state.selection.main.head ?? 0, ...(json ? json.now() : {}) };
  if (!source || !surface) return now;
  const line = topLine();
  return { ...now, line, block: blockTable ? unitAtLine(blockTable, line)?.unit.id ?? null : null };
};
// Going: what is not in the file kept at once (nothing awaited: the page may not get another turn).
// A JSON tree's field still open counted in (MF-7's recheck #5), never closed nor sent: kept in this browser, put back as it opens.
addEventListener("pagehide", () => {
  leaveView(viewSlug, window.__galleryViewNow());
  keepLeft({ going: true });
});
// The page made again (the file of another tier now, a text shown that edited or the other way, a JSON's tree built or not, no text
// Gallery shows: took, onAdopt, json.mjs; 再读一次): what is not in the file kept in this browser first, and the page made again only
// once all of it is (GPT's cross-check S4-9a, 2026-12-13: a batch written whose text went to the limited tier, the browser's
// storage full, the words typed after the batch went with the page, in neither the file nor the browser). The browser refusing:
// the page stays (`remaking`), read only, the words on it, the warn card saying it waits to be made again with 复制全文, 下载成文件
// and 重新载入 (the reader's choice: `anyway`, the words then gone with it); made again by itself once nothing is left that the
// browser would not keep (warnUnkept: the words written, or kept after all). The workbench showing another page asks prepare-close,
// which offers what was not kept as a download, as ever. True when made again.
function remake({ anyway = false } = {}) {
  keepView(viewSlug, window.__galleryViewNow());
  const unkept = keepLeft({ going: true });
  if (unkept.length && !anyway) {
    const first = !remaking;
    remaking = true;
    unkeptParts = [...new Set([...unkeptParts, ...unkept])];
    if (first) {
      editable = false;
      surface?.setEditable(false);
      cards?.redraw(); // no 找回 while it waits
      json?.redraw?.();
    }
    warnUnkept();
    tell();
    return false;
  }
  if (session) session.reload();
  else location.reload();
  return true;
}
const remakeAnyway = () => remake({ anyway: true });
window.__galleryEditReload = () => void remake();

// ---------- the look ----------
addEventListener("doc-theme-request", (event) => {
  const theme = event.detail?.theme;
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
});

// ---------- the stream: the file changed ----------
// The problem page (an append cut inside a character): the file read again as the stream tells of a write, the page drawn again once
// it is a text Gallery shows (a log's append that stopped inside a character for a moment, completed: the recheck's #2); a read
// at a time, one more when told meanwhile.
let asking = false;
let askAgain = false;
async function shownAgain() {
  if (asking) {
    askAgain = true;
    return;
  }
  asking = true;
  try {
    do {
      askAgain = false;
      const fresh = await post("/__gallery/folder/text-read", {});
      // Read now: a text Gallery shows, or (the page of an append cut inside a character) whatever its bytes are once they stay so.
      if (fresh?.ok && (!fresh.problem || config.problem === "cut")) return window.__galleryEditReload();
    } while (askAgain);
  } finally {
    asking = false;
  }
}
// The source view: the reader's words of the document view kept in this browser only (./unwritten.mjs) said on a line over the text
// for as long as they are, however the page was reached; nothing writes them while it shows (the document view does as it opens).
let unwrittenNote = null;
if (source && !fallback) {
  watchUnwritten({
    slug,
    onChange(now) {
      unwritten = now;
      unwrittenNote?.remove();
      unwrittenNote = null;
      if (now) {
        unwrittenNote = el("div", "tv-note");
        unwrittenNote.setAttribute("role", "note");
        unwrittenNote.dataset.tvUnwritten = "";
        unwrittenNote.append(el("span", "tv-note-words", t("文档视图还有没写进文件的字，留在这台电脑上；这里显示的是文件现在的样子，没有它们。回到文档视图会把它们写进文件（写不进的在那里列出来）。")));
        // B2: the way there, as the top bar's switch (the workbench hands the file over first); none on a page opened by itself.
        if (window.parent !== window) {
          const back = el("button", "tv-note-button", t("回到文档视图写进去"));
          back.type = "button";
          back.addEventListener("click", () => session?.face(null));
          unwrittenNote.append(back);
        }
        root.prepend(unwrittenNote);
      }
      tell();
    },
  });
}
// The source view's gate (B2, ./gate.mjs): whether it may write its file, by the hand the workbench gave it and the document view's
// tabs and drafts in this browser, on the page's root (data-edit-gate). A5's source view edits nothing whatever it says; B3, B4 take
// it (its now()).
// B3: a source that edits is edited only while it says so; read only as it says otherwise (what the saver holds still goes: the
// reader's words never left unsent for it), the top bar told why. The document view the reader just left closes a moment after
// this page opens (its tab still counted open at the first answer): asked again soon then (askSoon), not only every 2 s.
// A split window's two views of the file side by side (split-live, ../split-follow.mjs): this page follows while the other view writes
// (the gate lent "read", why "split": nothing said of it, no line), and asks for the edit right (the session's edit-here) at the
// reader's first press, key or focus here, what they type meanwhile kept in a field over the caret and put in once it writes.
const follow = gated && surface ? createFollow({
  following: roleGiven() === "follow",
  ask: () => session?.editHere(),
  mark: (role) => (document.documentElement.dataset.splitRole = role),
  // (A caret, not a selection: where it is and the text it is in, for put.)
  keep: () => {
    const view = surface.view;
    const main = view.state.selection.main;
    const box = view.coordsAtPos(main.head);
    return { rect: box ? { left: box.left, top: box.top, height: box.bottom - box.top } : null, ...(main.empty ? { head: main.head, text: view.state.doc.toString() } : {}) };
  },
  // The words typed meanwhile at the caret as the file's catch-up left it, the reader's own change (sent as any): a caret after what
  // the other pane's last write put in at it (placeAfter over the lines the text changed by since the press: CodeMirror's own mapping
  // keeps it before, so that a reader typing on at the end of a line the other pane just wrote to would type before those words); a
  // selection as CodeMirror mapped it. `back` Backspaces with nothing typed take the selection first, then what stood before the caret.
  put: async (text, kept, back, { focused = false } = {}) => {
    const view = surface.view;
    // (the keyboard left where the reader is now, the pane beside: words carried in, or put in once the reader went on there)
    if (focused || (text && document.hasFocus())) view.focus();
    if (!canEdit()) {
      if (text) followSay(text);
      return;
    }
    if (typeof kept?.text === "string" && view.state.selection.main.empty) {
      const now = view.state.doc.toString();
      const at = now === kept.text ? kept.head : Math.min(now.length, placeAfter(followChanges(kept.text, now), kept.head));
      if (at !== view.state.selection.main.head) view.dispatch({ selection: { anchor: at } });
    }
    if (!text && !back) return;
    let { from, to } = view.state.selection.main;
    let left = back;
    if (left && from !== to) left -= 1;
    else if (from !== to && !text) return;
    from = Math.max(0, from - left);
    view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.type", scrollIntoView: true });
  },
  say: (text) => followSay(text),
  unsay: () => session?.notice({ text: "" }),
}) : null;
// Words the right never came for: said with 下载成文件 (the file's name), the same notice said again as more are typed.
function followSay(text) {
  session?.notice({ text: t("另一栏还没交出编辑，这里打的字没有写进去：{0}", text), tone: "error", hold: 30000, download: { text, name: name || "text.txt" } });
}
let firstGate = null;
const gateKnown = new Promise((resolve) => {
  firstGate = resolve;
});
const gate = source && !fallback ? watchGate({
  slug,
  view: source.face === "raw" ? "raw" : "source",
  hand: handGiven(),
  onChange(now) {
    gateNow = now;
    if (gated) {
      gateOpen = now.grant === "edit";
      surface?.setEditable(canEdit());
      if (!gateOpen) void saver?.flush();
      cards?.redraw(); // 找回 offered or not
      tell();
    }
    firstGate?.();
    firstGate = null;
  },
}) : null;
if (!gate) firstGate?.();
if (gate && follow?.following()) void gate.lend({ grant: "read", why: "split" }); // loaded in a pane that follows (../split-follow.mjs)
// The gate asked again every 300 ms while it says an editor tab of the file is open, 8 times at most (the one this tab just left
// closing: its frame goes once this page is ready).
async function askSoon() {
  for (let tries = 0; tries < 8 && gate; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    const now = gate.now();
    if (now && now.why !== "editor-open" && now.why !== "table-open") return;
    await gate.check();
  }
}
if (gated && gate) void askSoon();
// A Markdown file shown as its raw text (A6): why, on a line over the text; its headings; the reader's words of its document view that
// nothing writes while it is shown so, on the kept card.
if (fallback && surface) {
  const why = fallbackNote(config);
  if (why) root.prepend(why);
  mdOutline = createMarkdownOutline({
    slug,
    post,
    goTo: (line) => showLine(line),
    topLine,
    ask: () => (config.encoding?.chosen ? { encoding: config.encoding.id } : {}),
    changed: () => tell(),
  });
  left = watchLeft({
    slug,
    onChange(item) {
      cards.kept(item, { mode: "same" });
      tell();
    },
  });
}
// A LaTeX source (docs/folders.md "LaTeX"): its sections an outline beside its text (a .bib's entries, a .dtx's sections in its
// documentation), read of the editor's text a pause after the reader types (later the larger it is), whatever its tier shows.
if (surface && config.format === "latex") {
  const bib = /\.bib$/i.test(name);
  texOutline = createMarkdownOutline({
    slug,
    post,
    goTo: (line) => showLine(line),
    topLine,
    changed: () => tell(),
    read() {
      const scanner = bib ? createBibOutlineScanner() : createLatexOutlineScanner({ dtx: /\.dtx$/i.test(name) });
      for (const line of surface.view.state.doc.iterLines()) scanner.push(line);
      return scanner.outline();
    },
    wait: () => Math.min(1500, 250 + Math.round(surface.view.state.doc.length / 20_000)),
    empty: bib ? t("这个文件里没有条目") : t("这个文件里没有章节"),
  });
}
const events = new EventSource(`${config.base}/__gallery/events?slug=${encodeURIComponent(slug)}${source ? `&view=${source.face}` : ""}`);
events.onmessage = (event) => {
  const text = String(event.data);
  // 字体大小 (T3): another tab of this file chose one, or the default of every text page changed (设置为全局默认).
  if (text.startsWith("text-look ")) return void reading.toldSize(text.slice(10).trim());
  // A JSON's tree's 展开层级 (0.5.2): another tab of this file chose one, or the default of every JSON changed (应用到全部).
  if (text.startsWith("json-level ")) return void json?.toldLevel(text.slice(11).trim());
  // The source view's own stream (src/server/folder-source.mjs): the hash of the bytes its page reads, read again when it is another.
  if (source) {
    // Its notes written (another tab, the document view, an Agent's gallery notes): read again where the version is another.
    if (text.startsWith("notes ")) return void notes?.heard(text.slice(6).trim());
    if (!text.startsWith("source ")) return;
    const hash = text.slice(7).trim();
    // A source that edits (B3): its saver takes another's write in where the reader has nothing unsent, else meets it as a conflict.
    if (saver) {
      saver.external(hash);
      return;
    }
    if (hash && hash !== config.sse && surface && !config.problem) void slowly(refreshSource);
    return;
  }
  if (!text.startsWith("report ")) return;
  // A page whose text did not come whole (problem "read") is made again by the reader's 再读一次 alone: made again by any news of
  // the file, a read that fails each time (a text cut on the way, a file that keeps changing shape) would make it again and again.
  if (config.problem === "read") return;
  if (config.problem) return void shownAgain();
  const hash = text.slice(7).split(" ")[0];
  if (saver) saver.external(hash);
  else if (hash !== config.sse && surface) void slowly(refresh);
};
addEventListener("pagehide", () => events.close(), { once: true });
// A text of 20 MB read again as often as a log is appended to would be read all the time: at most once a second (the last word kept).
let slowTimer = null;
let slowAt = 0;
function slowly(run) {
  const wait = Math.max(0, 1000 - (Date.now() - slowAt));
  if (slowTimer) return;
  slowTimer = setTimeout(() => {
    slowTimer = null;
    slowAt = Date.now();
    run();
  }, wait);
}
// An append that stopped inside a character (no write may come to complete it: its writer killed, a Latin-1 file ending in é):
// asked again now and then, the server telling what its bytes are once they stayed so long (folder-text.mjs CUT_WAIT; a .txt or
// .log then the page that shows it as UTF-8, its half character left out: MF-9's shownState).
if (config.problem === "cut") setInterval(() => void shownAgain(), 3000);

// ---------- first ----------
// A view the workbench handed as the reader changed to the source view from the document view (`from: "document"`): the line the
// document's top block starts on at the top (its block by the table, else its line), else none of it (the top of the file). A CSV's or
// JSONL's table hands a record (A7, ./raw-record.mjs): its lines as the server finds them in the file now, at the top, all of them
// selected where the reader had picked its row.
const handedRecord = source && handed?.from === "document" && handed.record ? await recordLines(post, handed.record) : null;
const switched = handedRecord ? handedRecord.line : source && handed?.from === "document" ? (Number.isInteger(handed.line) ? handed.line : lineOfBlock(blockTable, handed.block)) : null;
if (surface && switched) requestAnimationFrame(() => showLine(switched, handedRecord ? { select: handedRecord.picked, to: handedRecord.endLine } : {}));
else if (surface && handed && handed.from !== "document") {
  const head = Math.min(Math.max(0, Number(handed.head) || 0), surface.view.state.doc.length);
  surface.view.dispatch({ selection: { anchor: head } });
  requestAnimationFrame(() => scrollTo(Number(handed.x) || 0, Number(handed.y) || 0));
}
json?.start(handed);
if (json) {
  notedMode = json.mode;
  reading.showNote(root);
}
// The kept words first, at once (nothing awaited before them but what they await themselves: a chunk awaited first let another
// program's write be taken into the editor meanwhile, and the words put back over it, MF-8's recheck); then a YAML's outline and
// syntax problems (MF-8: ./yaml.mjs, of the bytes the saver's text is of; a chunk that does not come, or parts that throw, leave
// the page without them, never unready); then the page is ready, whatever happened to either (the recheck's second round, its #0).
try {
  try {
    // A source that edits (B3): its gate's first answer first (its kept words put back only where it may write), 3 s at most.
    if (gated) await Promise.race([gateKnown, new Promise((resolve) => setTimeout(resolve, 3000))]);
    await takeKept();
  } catch {}
  if (surface && config.outline) {
    try {
      const { createYamlParts } = await import("./yaml.mjs");
      const made = createYamlParts({ surface, surfaceModule, slug, post, saved: () => ({ hash: saver.state.hash, pending: saver.state.pending, paused: Boolean(saver.state.paused), offline: saver.state.offline }), changed: () => tell() });
      made.sync();
      parts = made;
    } catch {
      parts = null;
      document.querySelector("[data-tv-outline]")?.remove();
      document.body.classList.remove("tv-outline-on");
    }
  }
} finally {
  ready(); // whatever happened to the kept words: the page works (MF-3's recheck's second round, its #0)
}
