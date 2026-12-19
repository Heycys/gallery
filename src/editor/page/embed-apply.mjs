import { linesAnchored } from "../../shared/text-units.mjs";

// 编辑副本 and 应用到工作区 on a snapshot's page in a host's panel (docs/folders.md "Applying a snapshot"; the multi-host plan's 3.4
// and D21, H15): what the second protocol's page (./embed-page/v2.mjs) shows of them.
//   - its bar (the page's): a snapshot is never edited (its edit read-only-source, of the ways copy and apply where the host agreed
//     actions): a small bar at the panel's corner with the two, each said to the host as `action { name, doc }` (the host decides
//     what a copy is, a buffer of the snapshot's words, and where an apply goes);
//   - the card (createApplyCard): the page the host loads once it bound a target to the panel (POST /__gallery/host/v2/apply, the
//     server's src/server/embed-apply.mjs; the page's data `apply`): the file's path, the line diff of the file's words now and the
//     snapshot's (applyRows: the lines alike paired by src/shared/text-units.mjs linesAnchored, the server's own alignment, the
//     runs of lines alike between changes cut to a few lines around them), 取消 and 应用. 应用 sends the hash of the bytes the card
//     showed (`expect`): written, the page says `saved { state: "versioned", where: "workspace" }` (where the host agreed save) and
//     a note of where; the file changed since, the card shows the diff of its words now and asks again; refused, says why. 取消 lets
//     the target go and loads the panel's page again, as it was. The snapshot itself is never written.

/** Lines of each side kept around a change; past this many rows a diff says how many more there are. */
export const APPLY_CONTEXT = 3;
export const APPLY_ROWS_MOST = 2000;

// A text's lines without their endings (a byte order mark none of them; after a last line break, no line more).
const linesOf = (text) => {
  const lines = String(text).replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
};

/**
 * The rows of the line diff of text `from` (the file's) and `to` (the snapshot's): { rows: [{ kind: "same" | "del" | "add",
 * a? (its line in `from`, from 1), b? (in `to`), text } | { kind: "skip", count } | { kind: "more", count }], added, removed,
 * endings (the two differ in their line endings alone) }. Lines alike paired by linesAnchored (each text's lines without their
 * endings); a run of lines alike longer than `context` lines on each side of the changes around it cut to a `skip` of how many;
 * past `most` rows, a `more` of the changed lines not listed. Pure.
 */
export function applyRows(from, to, { context = APPLY_CONTEXT, most = APPLY_ROWS_MOST } = {}) {
  const a = linesOf(from);
  const b = linesOf(to);
  const all = [];
  let [i0, j0] = [0, 0];
  for (const [i, j] of [...linesAnchored(a, b), [a.length, b.length]]) {
    for (let x = i0; x < i; x++) all.push({ kind: "del", a: x + 1, text: a[x] });
    for (let y = j0; y < j; y++) all.push({ kind: "add", b: y + 1, text: b[y] });
    if (i < a.length && j < b.length) all.push({ kind: "same", a: i + 1, b: j + 1, text: a[i] });
    [i0, j0] = [i + 1, j + 1];
  }
  const added = all.filter((row) => row.kind === "add").length;
  const removed = all.filter((row) => row.kind === "del").length;
  const rows = [];
  for (let at = 0; at < all.length;) {
    if (all[at].kind !== "same") {
      rows.push(all[at++]);
      continue;
    }
    let end = at;
    while (end < all.length && all[end].kind === "same") end++;
    const keepBefore = at === 0 ? 0 : context; // (after a change)
    const keepAfter = end === all.length ? 0 : context; // (before one)
    if (end - at > keepBefore + keepAfter + 1) {
      rows.push(...all.slice(at, at + keepBefore), { kind: "skip", count: end - at - keepBefore - keepAfter }, ...all.slice(end - keepAfter, end));
    } else rows.push(...all.slice(at, end));
    at = end;
  }
  if (rows.length > most) {
    const shown = rows.slice(0, most);
    const left = rows.slice(most).filter((row) => row.kind === "add" || row.kind === "del").length;
    return { rows: left ? [...shown, { kind: "more", count: left }] : shown, added, removed, endings: false };
  }
  return { rows, added, removed, endings: added === 0 && removed === 0 && String(from).replace(/^\uFEFF/, "") !== String(to).replace(/^\uFEFF/, "") };
}

const STYLE_ID = "embed-apply-style";
const SANS = `-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
const MONO = `ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace`;
const LIGHT = "--embed-add-bg: rgba(68, 131, 97, 0.14); --embed-add-tx: #448361; --embed-del-bg: rgba(212, 76, 71, 0.12); --embed-del-tx: #c4554d; --embed-code-bg: #f7f6f3; --embed-scrim: rgba(15, 15, 15, 0.16); --embed-warn-bg: rgba(203, 145, 47, 0.14); --embed-tx3: rgba(55, 53, 47, 0.4);";
const DARK = "--embed-add-bg: rgba(82, 158, 114, 0.22); --embed-add-tx: #6dbb8a; --embed-del-bg: rgba(230, 91, 82, 0.2); --embed-del-tx: #ef7a6f; --embed-code-bg: rgba(255, 255, 255, 0.04); --embed-scrim: rgba(0, 0, 0, 0.45); --embed-warn-bg: rgba(214, 163, 72, 0.18); --embed-tx3: rgba(255, 255, 255, 0.32);";
/** The bar's and the card's look: the embed's own colors (--embed-*: src/server/embed-source.mjs), flat buttons, its primary pale blue. */
export const APPLY_STYLE = `
:root { ${LIGHT} }
:root[data-embed-theme="dark"] { ${DARK} }
@media (prefers-color-scheme: dark) { :root:not([data-embed-theme]) { ${DARK} } }
.embed-bar { position: fixed; right: 12px; bottom: 12px; z-index: 9; display: flex; gap: 2px; padding: 4px; border-radius: 10px; background: var(--embed-bg); box-shadow: var(--embed-card); }
.embed-bar .embed-way { height: 26px; line-height: 26px; padding: 0 8px; font-size: 13px; }
.embed-apply { position: fixed; inset: 0; z-index: 20; display: flex; align-items: flex-start; justify-content: center; box-sizing: border-box; padding: 16px; background: var(--embed-scrim); }
.embed-apply-card { display: flex; flex-direction: column; box-sizing: border-box; width: min(760px, 100%); max-height: calc(100vh - 32px); border-radius: 12px; background: var(--embed-bg); color: var(--embed-tx); box-shadow: var(--embed-card); font: 14px/1.5 ${SANS}; overflow: hidden; }
.embed-apply-head { padding: 16px 18px 10px; }
.embed-apply-title { margin: 0; font-size: 16px; font-weight: 600; line-height: 1.4; }
.embed-apply-path { margin-top: 2px; color: var(--embed-tx2); font-size: 13px; overflow-wrap: anywhere; }
.embed-apply-path code { font: 12.5px/1.5 ${MONO}; color: var(--embed-tx); }
.embed-apply-sum { display: flex; gap: 10px; margin-top: 6px; color: var(--embed-tx2); font-size: 13px; }
.embed-apply-sum [data-kind="add"] { color: var(--embed-add-tx); }
.embed-apply-sum [data-kind="del"] { color: var(--embed-del-tx); }
.embed-apply-said { margin: 0 18px 10px; padding: 7px 10px; border-radius: 8px; background: var(--embed-warn-bg); font-size: 13px; }
.embed-apply-diff { flex: 1 1 auto; min-height: 48px; overflow: auto; margin: 0 12px; padding: 4px 0; border-radius: 8px; background: var(--embed-code-bg); font: 12.5px/20px ${MONO}; }
.embed-apply-row { display: flex; min-width: max-content; }
.embed-apply-row > span { white-space: pre; }
.embed-apply-no { flex: 0 0 auto; min-width: 3ch; padding: 0 6px; color: var(--embed-tx3); text-align: right; user-select: none; }
.embed-apply-mark { flex: 0 0 16px; color: var(--embed-tx2); text-align: center; user-select: none; }
.embed-apply-text { flex: 1 0 auto; padding-right: 12px; }
.embed-apply-row[data-kind="add"] { background: var(--embed-add-bg); }
.embed-apply-row[data-kind="add"] .embed-apply-mark { color: var(--embed-add-tx); }
.embed-apply-row[data-kind="del"] { background: var(--embed-del-bg); }
.embed-apply-row[data-kind="del"] .embed-apply-mark { color: var(--embed-del-tx); }
.embed-apply-row[data-kind="skip"], .embed-apply-row[data-kind="more"] { padding: 2px 0 2px 12px; color: var(--embed-tx2); font: 12px/18px ${SANS}; }
.embed-apply-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 12px 18px 14px; }
.embed-apply-hint { flex: 1 1 200px; color: var(--embed-tx2); font-size: 12.5px; }
.embed-apply-foot .embed-way[disabled] { opacity: 0.5; cursor: default; }
`;
/** The bar's and the card's look put in the page once. */
export function ensureApplyStyle(doc = document) {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = APPLY_STYLE;
  doc.head.append(style);
}

const requestId = () => `ap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const fill = (said, value) => String(said ?? "").replace("{0}", String(value));

/**
 * The card of 应用到工作区 (above) of the page's data `apply` ({ path, target: { text, sse, version } | null, problem, words }) over
 * the snapshot's words `md`, its confirm at `${base}apply`; `post(type, fields)` and `has(feature)` the page's own (the second
 * protocol's), `note(said)` its note, `done()` once it is written (the card gone, the page as it was), `back()` the page loaded
 * again as it was (取消). { show(), close(), element }.
 */
export function createApplyCard({ apply, md, base, post, has, note = () => {}, done = () => {}, back = () => {}, fetcher = (...args) => fetch(...args) }) {
  const words = apply?.words ?? {};
  let target = apply?.target ?? null;
  let problem = apply?.problem ?? null;
  let said = null;
  let busy = false;
  let shown = false;
  let told = false;
  const root = document.createElement("div");
  root.className = "embed-apply";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-labelledby", "embed-apply-title");
  const card = document.createElement("div");
  card.className = "embed-apply-card";
  root.append(card);
  const same = () => target && target.text.replace(/^\uFEFF/, "") === String(md).replace(/^\uFEFF/, "");

  const button = (label, run, { primary = false, act = "" } = {}) => {
    const made = document.createElement("button");
    made.type = "button";
    made.className = "embed-way";
    if (primary) made.dataset.primary = "";
    if (act) made.dataset.applyAct = act;
    made.textContent = label;
    made.addEventListener("click", () => void run());
    return made;
  };
  const span = (className, text) => {
    const made = document.createElement("span");
    made.className = className;
    made.textContent = text;
    return made;
  };

  function render() {
    const head = document.createElement("div");
    head.className = "embed-apply-head";
    const title = document.createElement("h2");
    title.className = "embed-apply-title";
    title.id = "embed-apply-title";
    title.textContent = words.title ?? "";
    head.append(title);
    const where = target?.path ?? apply?.path ?? null;
    if (where) {
      const line = document.createElement("div");
      line.className = "embed-apply-path";
      const [before, after = ""] = String(words.into ?? "{0}").split("{0}");
      const code = document.createElement("code");
      code.textContent = where;
      line.append(before, code, after);
      head.append(line);
    }
    const parts = [head];
    const diff = target && !same() ? applyRows(target.text, md) : null;
    if (diff) {
      const sum = document.createElement("div");
      sum.className = "embed-apply-sum";
      const add = span("", fill(words.added, diff.added));
      add.dataset.kind = "add";
      const del = span("", fill(words.removed, diff.removed));
      del.dataset.kind = "del";
      sum.append(add, del);
      head.append(sum);
    }
    const message = problem ? words[problem] ?? fill(words.failed, problem) : same() ? words.same : diff?.endings ? words.endings : said;
    if (message) {
      const line = document.createElement("div");
      line.className = "embed-apply-said";
      line.setAttribute("role", problem || said ? "alert" : "status");
      line.textContent = message;
      parts.push(line);
    }
    if (diff && !problem) {
      const box = document.createElement("div");
      box.className = "embed-apply-diff";
      for (const row of diff.rows) {
        const line = document.createElement("div");
        line.className = "embed-apply-row";
        line.dataset.kind = row.kind;
        if (row.kind === "skip" || row.kind === "more") line.textContent = fill(row.kind === "skip" ? words.lines : words.more, row.count);
        else line.append(span("embed-apply-no", row.a ? String(row.a) : ""), span("embed-apply-no", row.b ? String(row.b) : ""), span("embed-apply-mark", row.kind === "add" ? "+" : row.kind === "del" ? "−" : ""), span("embed-apply-text", row.text || " "));
        box.append(line);
      }
      parts.push(box);
    }
    const foot = document.createElement("div");
    foot.className = "embed-apply-foot";
    const hint = span("embed-apply-hint", diff && !problem ? words.keep ?? "" : "");
    foot.append(hint);
    let primary;
    if (diff && !problem) {
      const cancel = button(words.cancel ?? "", () => void leave(), { act: "cancel" });
      primary = button(busy ? words.applying ?? "" : words.apply ?? "", () => void confirm(), { primary: true, act: "apply" });
      cancel.disabled = busy;
      primary.disabled = busy;
      foot.append(cancel, primary);
    } else foot.append((primary = button(words.close ?? "", () => void leave(), { primary: true, act: "close" })));
    parts.push(foot);
    card.replaceChildren(...parts);
    if (!busy) primary.focus({ preventScroll: true });
  }

  // The file holds the snapshot's words already: the workspace has this version (said once, where the host agreed save).
  const sayVersioned = (version) => {
    if (told || !has("save") || typeof version !== "string") return;
    told = true;
    post("saved", { state: "versioned", version, editGen: 0, where: "workspace" });
  };

  async function confirm() {
    if (busy || !target || problem) return;
    busy = true;
    said = null;
    render();
    let status = 0;
    let answer = null;
    try {
      const response = await fetcher(`${base}apply`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ request: requestId(), expect: target.sse }), cache: "no-store", credentials: "same-origin" });
      status = response.status;
      answer = await response.json().catch(() => null);
    } catch {
      status = 0;
    }
    busy = false;
    if (status === 200 && answer?.ok) {
      close();
      sayVersioned(answer.version);
      note(fill(words.done, answer.path ?? target.path ?? apply?.path ?? ""));
      done();
      return;
    }
    if (status === 409 && answer?.reason === "changed" && answer.target) {
      target = answer.target;
      said = words.changed ?? null;
      if (same()) sayVersioned(target.version);
    } else if (answer?.reason === "grant" || answer?.reason === "missing" || answer?.reason === "gone") problem = answer.reason;
    else said = words[answer?.reason] ?? fill(words.failed, answer?.why ?? answer?.reason ?? status);
    render();
  }

  // 取消, 关闭: the target let go (unwritten), the page as it was.
  async function leave() {
    if (busy) return;
    close();
    try {
      await fetcher(`${base}apply`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ drop: true }), cache: "no-store", credentials: "same-origin", keepalive: true });
    } catch {}
    back();
  }
  const onKey = (event) => {
    if (event.key === "Escape" && shown && !busy) {
      event.preventDefault();
      void leave();
    }
  };

  function show() {
    if (shown) return;
    shown = true;
    document.addEventListener("keydown", onKey, true);
    document.body.append(root);
    if (same()) sayVersioned(target.version);
    render();
  }
  function close() {
    if (!shown) return;
    shown = false;
    document.removeEventListener("keydown", onKey, true);
    root.remove();
  }
  return { show, close, element: root, get shown() { return shown; } };
}
