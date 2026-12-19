import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { fileLines, fileSteps } from "../editor/source/lines.mjs";
import { historyNotes, keepSummariesIn, keepVersionIn, listVersionsIn, readSummariesIn, readVersionIn, versionNamed } from "../editor/history.mjs";
import { hashOf } from "../editor/source/html.mjs";
import { BUTTONS, TOKENS } from "../editor/page/look.mjs";
import { escapeAttribute, escapeText, scriptJson } from "../shared/escape.mjs";
import { pageScrollbar } from "../shared/scrollbar/style.mjs";

// A local folder's plain .html, the parts of Gallery's own pages (stage P5; docs/folders.md "Plain HTML"). The page itself runs on the folder's content source (./content-source.mjs);
// Gallery's origin serves what stands round it:
//   hostPage    the document's page at /~fp-<id>/generated/<doc id>.html: a page of Gallery's that holds the sandboxed frame
//               (allow-scripts allow-same-origin allow-forms, on the content source: "same origin" there is the source's
//               own, never Gallery's; no allow-modals, so that no prompt or confirm of the page stands over the workbench)
//               and the bar 这个页面要联网…, talks the workbench's session (its title, its icon, shown again when the file
//               or one of its files changes: src/editor/page/web-page.mjs), and holds the frame's own navigation by its
//               frame-src: restricted, the content source alone (a page cannot send the reader's data away by sending its
//               frame to another site); trusted, https: besides (never http:, which this computer's servers are, Gallery's
//               own dev server among them).
//               Its stage makes the frame the width the reader chose (预览宽度: the top bar's tool, in the middle with the stage's own
//               color either side) and its card lists what the page reported of itself (这个网页有 N 处报错: a script that threw, a file
//               that did not load, a request the policy stopped), as text alone (MF-4, docs/folders.md "Plain HTML").
//   sourcePage  a recent version of the file (历史版本's ?version=<id>&key=<key>), its own text line by line with the lines
//               it added and took out of the version before marked (the 显示改动 switch: doc-history-marks), escaped, no
//               script of the file's ever run.
//   history     the file's recent versions (editor/history.mjs, <state>/state/history/<doc id>/, each the file's own text):
//               kept as its page is served and as the file changes while it is open (by "agent", which a local folder's
//               history says 外部; the first one by no one), listed for 历史版本 with the lines each added and took out,
//               restored (the one write Gallery makes of such a file: the reader's) and the restore undone. A file that
//               does not read as UTF-8, or larger than 2 MB, keeps none: its text would not come back as its bytes were.

// A write not made: the file kept changing (the edit service's words for it).
const BUSY = "文件一再被修改（例如 Agent 正在写入），稍后再同步";

/** The page's sandbox: its scripts, its own storage on the content source, its forms (held to the source when restricted). alert() shows nothing, confirm() is false, prompt() null. */
export const SANDBOX = "allow-scripts allow-same-origin allow-forms";

/** The host page's policy: framed by Gallery's own pages; its frame (the page) sent nowhere but the content source while restricted, and to https: besides when trusted. */
export const hostPolicy = (trust, origin) => `frame-ancestors 'self'; frame-src ${trust === "trusted" ? `${origin} https:` : origin}`;

/**
 * The document's page (above): `docId`; `title` (the file's <title>, else its name); `icon` (meta.json's, or null); `src`
 * (the frame's address on the content source), `origin` (the content source's), `trust`, `version` (the one its stream
 * tells as the file stands: web-page.mjs shows it again when another comes), `lang`, `module` (the address of web-page.mjs);
 * `edit`: its words changed where they stand (hi-inplace's double-click, src/editor/page/web-inplace.mjs: a file of 2 MB at most, { token, name }
 * the token its requests carry, the name its unsaved words are given back by), or null (the top bar says it is only shown); `held`:
 * why it is only shown where that is not its size ("vcs": a file in a version store's own folder, .git's; hi-title), or null; `notes`: its 批注 (MF-12, src/editor/page/web-notes.mjs: { token, version } the token its
 * requests carry, whatever its size), or null (none).
 */
export function hostPage({ docId, title, icon = null, src, origin, trust, version, lang = "zh-CN", module, nonce = null, edit = null, held = null, notes = null }) {
  const config = scriptJson({ slug: docId, title, icon, src, origin, trust, version, sandbox: SANDBOX, edit, ...(held ? { held } : {}), notes });
  return `<!doctype html>
<html lang="${escapeAttribute(lang)}" data-web-trust="${escapeAttribute(trust)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeText(title)}</title>
<script type="application/json" id="gallery-web">${config}</script>
<style>
${TOKENS}
${BUTTONS}
  :root { color-scheme: light dark; }
  :root[data-theme="light"] { color-scheme: light; }
  :root[data-theme="dark"] { color-scheme: dark; }
  html, body { margin: 0; height: 100%; overflow: hidden; background: var(--ge-bg); }
  body { display: flex; flex-direction: column; font: 13px/1.5 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; color: var(--ge-tx); }
  .web-bar { flex: none; display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 6px 0 16px; box-sizing: border-box;
    background: light-dark(rgb(35 131 226 / 7%), rgb(35 131 226 / 16%)); }
  .web-bar[hidden] { display: none; }
  .web-bar-icon { flex: none; width: 16px; height: 16px; color: var(--ge-tx2); }
  .web-bar-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .web-bar-hosts { color: var(--ge-tx2); }
  /* the link in the bar's words: the words' own color, underlined; the grey under the pointer as every button's (no frame) */
  .web-bar-link { font: inherit; color: inherit; margin: 0 -2px; padding: 0 2px; border: 0; border-radius: 4px; background: transparent; cursor: pointer; text-decoration: underline; text-decoration-color: var(--ge-tx2); text-underline-offset: 2px; }
  .web-bar-link:hover { background: var(--ge-hover); }
  .web-bar-link:active { background: var(--ge-press); }
  .web-bar-link:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ge-focus); }
  .web-bar-close { flex: none; display: grid; place-items: center; width: 26px; height: 26px; padding: 0; border: 0; border-radius: var(--ge-r-small, 6px);
    background: transparent; color: var(--ge-tx2); cursor: pointer; }
  .web-bar-close:hover { background: var(--ge-hover); color: var(--ge-tx); }
  .web-bar-close:active { background: var(--ge-press); }
  .web-bar-close:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ge-focus); }
  /* The preview's width (the top bar's width tool, MF-4): the frame as wide as the window (fit) or a fixed width, in the middle with the stage's own
     color on either side; wider than the window it stays that wide and the stage scrolls across. */
  :root { --web-side: light-dark(#f7f6f3, #1c1c1b); }
  .web-stage { flex: 1; min-height: 0; position: relative; display: flex; overflow-x: auto; overflow-y: hidden; }
  .web-stage[data-width]:not([data-width="fit"]) { background: var(--web-side); }
  .web-frame { position: relative; flex: none; width: var(--web-w, 100%); height: 100%; margin-inline: auto; border: 0; display: block; background: #fff; }
  .web-stage[data-width]:not([data-width="fit"]) .web-frame { box-shadow: 0 0 0 1px var(--ge-line); }
  /* The list of what the page reported (the top bar's problems tool): a card under the bar's button, its words as text alone. */
  .web-problems { position: fixed; z-index: 30; box-sizing: border-box; width: min(520px, calc(100vw - 16px)); max-height: min(420px, calc(100vh - 16px)); display: flex; flex-direction: column; padding: 6px 0; border-radius: var(--ge-r-card, 14px);
    background: var(--ge-bg); color: var(--ge-tx); box-shadow: var(--ge-shadow-card); font: 13px/1.45 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
  .web-problems-head { flex: none; padding: 6px 16px 8px; font-size: 14px; font-weight: 600; }
  .web-problems-list { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--ge-line-strong) transparent; }
  .web-problem { padding: 7px 16px; }
  .web-problem + .web-problem { box-shadow: inset 0 1px 0 var(--ge-line); }
  .web-problem-top { display: flex; align-items: baseline; gap: 8px; color: var(--ge-tx2); font-size: 12px; }
  .web-problem-kind { flex: 1; min-width: 0; }
  .web-problem-count { flex: none; font-variant-numeric: tabular-nums; }
  .web-problem-text { margin-top: 1px; overflow-wrap: anywhere; user-select: text; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  .web-problem-where { margin-top: 1px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ge-tx2); font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; user-select: text; }
  .web-problems-more { flex: none; padding: 6px 16px 4px; color: var(--ge-tx2); font-size: 12px; box-shadow: inset 0 1px 0 var(--ge-line); }
  .web-ask { position: fixed; inset: 0; display: grid; place-items: center; background: rgb(0 0 0 / 18%); z-index: 10; }
  .web-ask[hidden] { display: none; }
  .web-ask-card { box-sizing: border-box; width: min(440px, calc(100vw - 32px)); padding: 18px 18px 14px 20px; border-radius: var(--ge-r-card, 14px);
    background: var(--ge-bg); color: var(--ge-tx); box-shadow: var(--ge-shadow-card); }
  .web-ask-title { margin: 0 0 6px; font-size: 15px; font-weight: 600; }
  .web-ask-text { margin: 0 0 8px; color: var(--ge-tx2); }
  .web-ask-url { margin: 0 0 14px; padding: 8px 10px; border-radius: var(--ge-r-ctl, 8px); background: var(--ge-hover); font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; word-break: break-all; }
  .web-ask-actions { display: flex; justify-content: flex-end; gap: 6px; }
</style>
<script type="module"${nonce ? ` nonce="${escapeAttribute(nonce)}"` : ""} src="${escapeAttribute(module)}" data-doc-dev></script>
</head>
<body>
<div class="web-bar" role="status" hidden>
  <svg class="web-bar-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><circle cx="8" cy="8" r="6.2"/><path d="M1.8 8h12.4M8 1.8c1.7 1.8 2.6 3.9 2.6 6.2S9.7 12.4 8 14.2C6.3 12.4 5.4 10.3 5.4 8S6.3 3.6 8 1.8Z"/></svg>
  <span class="web-bar-text"></span>
  <button type="button" class="web-bar-close"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg></button>
</div>
<div class="web-stage"></div>
<div class="web-ask" role="dialog" aria-modal="true" hidden>
  <div class="web-ask-card">
    <p class="web-ask-title"></p>
    <p class="web-ask-text"></p>
    <p class="web-ask-url"></p>
    <div class="web-ask-actions"><button type="button" class="ge-btn web-ask-cancel"></button><button type="button" class="ge-btn web-ask-open" data-primary></button></div>
  </div>
</div>
</body>
</html>
`;
}

/** The policy of a version's page: its own inline style and script, nothing loaded, framed by Gallery's own pages. */
export const SOURCE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'self'";
/** The lines of a version's page drawn at most (the rest one row saying how many). */
const SHOWN_MOST = 20_000;

/**
 * A recent version of a plain page, as its text (above): `text` the version's, `before` the one kept before it (null for
 * the first); `marks`: the lines it added and took out shown (the 显示改动 switch, which the page follows as the workbench
 * flips it: doc-history-marks), else its own lines alone. Every line in a row of its numbers (before's, its own), a sign
 * and its words; the workbench's look (doc-theme-request). A .doc-page, marked ready (data-doc-ready) once its lines are in: what
 * 历史版本 waits for before it swaps a version's page in.
 */
export function sourcePage({ text, before = null, marks = true, lang = "zh-CN" }) {
  const steps = fileSteps(before, text);
  const rows = steps.slice(0, SHOWN_MOST).map((step) => {
    const sign = step.kind === "add" ? "+" : step.kind === "del" ? "−" : "";
    return `<div class="ln" data-kind="${step.kind}"><span>${step.a ?? ""}</span><span>${step.b ?? ""}</span><span>${sign}</span><span>${escapeText(step.text) || " "}</span></div>`;
  });
  if (steps.length > SHOWN_MOST) rows.push(`<div class="ln" data-kind="skip"><span></span><span></span><span></span><span>⋯ +${steps.length - SHOWN_MOST}</span></div>`);
  return `<!doctype html>
<html lang="${escapeAttribute(lang)}" class="${[marks ? "" : "marks-off", before === null ? "first" : ""].filter(Boolean).join(" ")}">
<head>
<meta charset="utf-8">
<style>
${TOKENS}
  :root { color-scheme: light dark; }
  html { background: var(--ge-bg); color: var(--ge-tx); }
  /* Its scrollbar the Gallery document's (the user's 2026-12-18 item 87; src/shared/scrollbar/style.mjs). */
  ${pageScrollbar("html")}
  body { margin: 0; }
  .doc-page { padding: 12px 0 40px; font: 12px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace; }
  .ln { display: grid; grid-template-columns: 52px 52px 18px 1fr; min-width: max-content; white-space: pre; }
  .ln > span:nth-child(-n+2) { padding-right: 8px; text-align: right; color: var(--ge-tx3); user-select: none; }
  .ln > span:nth-child(3) { color: var(--ge-tx3); user-select: none; text-align: center; }
  .ln > span:last-child { padding-right: 24px; }
  .ln[data-kind="del"] { background: var(--ge-diff-del-fill); }
  .ln[data-kind="del"] > span:nth-child(3), .ln[data-kind="del"] > span:last-child { color: var(--ge-diff-del-text); }
  .ln[data-kind="add"] { background: var(--ge-diff-add-fill); }
  .ln[data-kind="add"] > span:nth-child(3) { color: var(--ge-diff-add-text); }
  .ln[data-kind="skip"] > span:last-child { color: var(--ge-tx3); }
  .marks-off .ln[data-kind="del"] { display: none; }
  .marks-off .ln[data-kind="add"] { background: none; }
  .marks-off .ln > span:nth-child(1), .marks-off .ln > span:nth-child(3) { visibility: hidden; }
  .marks-off .ln, .first .ln { grid-template-columns: 0 52px 18px 1fr; }
  .first .ln > span:nth-child(1) { visibility: hidden; }
</style>
<script>
  addEventListener("doc-theme-request", (event) => {
    const theme = event.detail && event.detail.theme;
    document.documentElement.style.colorScheme = theme === "dark" || theme === "light" ? theme : "";
  });
  addEventListener("doc-history-marks", (event) => {
    document.documentElement.classList.toggle("marks-off", !(event.detail && event.detail.shown));
  });
</script>
</head>
<body>
<main class="doc-page web-source">
${rows.join("\n")}
</main>
<script>document.documentElement.setAttribute("data-doc-ready", "");</script>
</body>
</html>
`;
}

/**
 * The recent versions of a folder's plain pages (above). `historyOf(docId)`: the folder of a document's versions (its file's
 * history in the DocumentStateStore: documents/<file id>/history, src/server/document-states.mjs);
 * `token`: the server's (a version's address carries a key of it, as the edit service's do: a frame's request carries no
 * token); `base`: the folder's address (/~fp-<id>); `textOf(docId)`: the file's text now, or null (not UTF-8, larger
 * than 2 MB, gone); `write(docId, text, expect)`: the file written (the store's fence): true, false when it changed meanwhile
 * (said 文件一再被修改), or what the disk refused ({ status, reason, why?, message }: ./document-service.mjs writeRefused, a hard
 * link, another program's open, read-only… said so, the review of MF-3, its third);
 * `extension(docId)`: what a version's file is named with (".html"; a CSV's ".csv", a JSONL's ".jsonl": stage P7, whose
 * data files keep their history the same way).
 * Returns { keep(docId, text, meta), keepTold(docId, text, meta), list(docId), shown(docId, id, key), action(body), known(docId) }:
 * keep resolves to the version's id or null (not kept), keepTold to { id } or { id: null, error } (what a write's note is made
 * of: ../editor/history.mjs historyNote, Astra's review of 2026-12-12, Medium 1).
 */
export function createWebHistory({ historyOf, token, base, textOf, write, extension = () => ".html", keepLimit = Infinity }) {
  // A restore or its undo not written: what the disk said, else the file kept changing.
  const notWritten = (refused) => (refused && typeof refused === "object" ? [refused.status ?? 409, { ok: false, reason: refused.reason, ...(refused.why ? { why: refused.why } : {}), message: refused.message }] : [409, { ok: false, reason: "busy", message: BUSY }]);
  let disk = Promise.resolve();
  const directory = (docId) => historyOf(docId);
  const chained = (run) => {
    const done = disk.then(run);
    disk = done.catch(() => {});
    return done;
  };
  // `keepLimit`: a text of more UTF-8 bytes than this is kept as no version (a plain text file's past 2 MB, each version the whole
  // text: src/shared/text-tiers.mjs TEXT_HISTORY_LIMIT), never encoded to be measured when its length alone says so; not tried,
  // so nothing said of it (keepTold's null, as of no text).
  const keepable = (text) => typeof text === "string" && (keepLimit === Infinity || text.length * 3 <= keepLimit || (text.length <= keepLimit && Buffer.byteLength(text) <= keepLimit));
  const keepTold = (docId, text, meta = {}) => (keepable(text) ? chained(() => keepVersionIn(directory(docId), text, meta, { extension: extension(docId) })).then((id) => ({ id }), (error) => ({ id: null, error })) : Promise.resolve(null));
  const keep = (docId, text, meta = {}) => keepTold(docId, text, meta).then((told) => told?.id ?? null);
  // An answer's `notes` of a version not kept, none when every one was (the answers as they were).
  const told = (notes) => (notes.length ? { notes } : {});
  const viewKey = (docId, id) => createHmac("sha256", token).update(`web-view\n${docId}\n${id}`).digest("hex").slice(0, 32);
  const viewAddress = (docId, id) => `${base}/generated/${docId}.html?version=${encodeURIComponent(id)}&key=${viewKey(docId, id)}`;
  const undos = new Map(); // id -> { docId, before, after, at }
  const UNDO_FOR = 10 * 60 * 1000;

  // What each version changed of the one before it, in lines ({ counts: { added, changed: 0, removed }, blocks: [], lines: true }),
  // worked out once and kept beside the versions (history.mjs summaries.json), as the edit service keeps its own.
  async function list(docId) {
    const current = await textOf(docId);
    if (current !== null) await keep(docId, current, { kind: "write" });
    await disk;
    const versions = await listVersionsIn(directory(docId));
    const kept = await readSummariesIn(directory(docId));
    const pairs = new Set();
    const said = [];
    let worked = false;
    for (let at = versions.length - 1; at >= 1; at--) {
      const pair = `${versions[at - 1].version} ${versions[at].version}`;
      pairs.add(pair);
      if (kept.has(pair) && kept.get(pair).lines) said[at] = kept.get(pair);
      else {
        const [then, now] = await Promise.all([readVersionIn(directory(docId), versions[at - 1].id), readVersionIn(directory(docId), versions[at].id)]);
        if (then === null || now === null) continue;
        const { added, removed } = fileLines(then, now);
        said[at] = { counts: { added, changed: 0, removed }, blocks: [], lines: true };
        kept.set(pair, said[at]);
        worked = true;
      }
    }
    if (worked) await chained(() => keepSummariesIn(directory(docId), kept, pairs)).catch(() => {});
    const now = current === null ? null : hashOf(current);
    const listed = versions.map((version, at) => ({
      ...version,
      current: at === versions.length - 1 && version.version === now,
      ...(at === 0 ? { counts: null, blocks: [], lines: true } : said[at] ?? { blocks: [], lines: true }),
      view: viewAddress(docId, version.id),
    }));
    return [200, { ok: true, current: now, versions: listed.reverse(), later: 0 }];
  }

  /** The version `id` whose page `key` opens: { text, before (the one kept before it, or null) }, or null. */
  async function shown(docId, id, key) {
    if (typeof id !== "string" || typeof key !== "string") return null;
    const wanted = Buffer.from(viewKey(docId, id));
    const given = Buffer.from(key);
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
    const text = await readVersionIn(directory(docId), id);
    if (text === null) return null;
    const versions = await listVersionsIn(directory(docId));
    const at = versions.findIndex((version) => version.id === id);
    const before = at > 0 ? await readVersionIn(directory(docId), versions[at - 1].id) : null;
    return { text, before };
  }

  // 恢复: the version named written as the file (the file kept first: `kept`, the version a command's restore is taken back by),
  // the reader's, or an Agent's when a command asks (`agent`: 外部 in the list, as a Markdown document's); 撤销 of it while the file
  // is still what it wrote. A version not kept (the file before, the one written) said in the answer's `notes`, the restore done
  // all the same (Medium 1 of Astra's review).
  async function restore(docId, ref, { agent = false } = {}) {
    const current = await textOf(docId);
    if (current === null) return [404, { ok: false, reason: "missing", message: "找不到这份文档" }];
    const keptBefore = await keepTold(docId, current, { kind: "write" });
    const before = keptBefore?.id ?? null;
    await disk;
    const versions = await listVersionsIn(directory(docId), { text: true });
    const named = versionNamed(versions, ref);
    if (named.refused) return [404, { ok: false, reason: named.refused === "ambiguous" ? "ambiguous" : "version", message: "找不到这个版本" }];
    const { text, id: restored, time: restoredAt } = named.version;
    if (text === current) return [200, { ok: true, same: true, restored, restoredAt }];
    const wrote = await write(docId, text, current);
    if (wrote !== true) return notWritten(wrote);
    const keptAfter = await keepTold(docId, text, { by: agent ? "agent" : "reader", kind: "restore", from: restored });
    const made = keptAfter?.id ?? null;
    const undo = randomBytes(8).toString("hex");
    undos.set(undo, { docId, before: current, after: text, at: Date.now() });
    return [200, { ok: true, version: hashOf(text), undo, restored, restoredAt, made, kept: before, ...told(historyNotes(keptBefore, keptAfter)) }];
  }
  async function undoRestore(docId, undo) {
    const kept = undos.get(undo);
    if (!kept || kept.docId !== docId || Date.now() - kept.at > UNDO_FOR) return [404, { ok: false, reason: "gone", message: "撤销已经过期" }];
    const current = await textOf(docId);
    if (current !== kept.after) return [409, { ok: false, reason: "moved-on", message: "恢复之后文档又改过了，没法撤销" }];
    const wrote = await write(docId, kept.before, current);
    if (wrote !== true) return notWritten(wrote);
    undos.delete(undo);
    const keptAfter = await keepTold(docId, kept.before, { by: "reader", kind: "undo" });
    return [200, { ok: true, version: hashOf(kept.before), ...told(historyNotes(null, keptAfter)) }];
  }

  return {
    keep,
    keepTold,
    list,
    shown,
    /** 历史版本's requests of a plain page ({ slug, action: "versions" | "restore" | "undo", version?, undo? }): [status, answer]. */
    async action(body) {
      const { slug, action } = body ?? {};
      if (action === "versions") return list(slug);
      if (action === "restore") return restore(slug, body.version, { agent: body.agent === true });
      if (action === "undo") return undoRestore(slug, body.undo);
      return [400, { ok: false, reason: "body" }];
    },
  };
}
