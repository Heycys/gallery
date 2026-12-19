import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { EMBED_LIMITS } from "../shared/host-capabilities.mjs";
import { inLanguage, t } from "../shared/i18n/index.mjs";
import { linesAnchored, unitsBetween, unitsProblem, withUnits } from "../shared/text-units.mjs";
import { SNAPSHOT_KIND } from "./embed-content.mjs";
import { errorCode, redactLine } from "./host-grants.mjs";

// 应用到工作区 (docs/folders.md "Applying a snapshot"; the multi-host plan's 3.4 and D21, H15): a snapshot's words written to a file
// of the host's, once the reader has seen what they change there and said yes, the snapshot itself never touched.
//   - the target (bind): the host, asked by its snapshot panel's page (`action { name: "apply" }`: the page says the action, the host
//     says where), binds one of its file grants to that panel (POST /__gallery/host/v2/apply { panel, grant }): a panel of a snapshot
//     of the host's, live; a grant of a file of the host's, live, that gives `view` and `commit` (else 403 grant: no write without
//     them, and the card shows the file's words), framed by the panel's own origin, of the snapshot's format; one target a panel,
//     bound again replaced. Answered with the address of the panel's page of the card (/e/<capability>/apply), which the host
//     loads into the panel's frame;
//   - the card's page (pageData): the panel's page as ever (its view, asked by ?view=), with the card's data beside it: the file's
//     path from the grant's root, its words now and the hash of its bytes (what the card shows the line diff against and the reader
//     confirms), the card's words; a page whose policy fetches of its own origin (its confirm);
//   - the confirm (POST /e/<capability>/apply { request, expect }: the page's own fetch alone, as a file panel's edit is): the grant
//     asked again (gone, or no `commit`: 403, the target dropped); the file read again by its runtime's own handlers: its words the
//     snapshot's already, written nothing (ok); the hash of its bytes not `expect` (it changed since the card showed it), nothing
//     written, its words now answered (409 changed: the card shows the diff again); else the snapshot's words written by the very
//     edit the file's own text page or source view writes with (folder-runtime.mjs embedText: the DocumentService's commit in the
//     file's queue, its base the bytes confirmed, so a write between the read and the write is a conflict and writes nothing; the
//     versions before and after kept among its history; a request id sent again answered by its receipt, never written twice): the
//     lines that differ alone (applyUnits), the file's own byte order mark kept. Its answer the DocumentService's version of what
//     it wrote, which the page says as `saved { state: "versioned", where: "workspace" }`; the target kept (a confirm sent again
//     answered as written: its words the file's already) until `{ drop: true }` lets it go (取消, 关闭), the host binds another or
//     the panel goes.
// A file or a snapshot past EMBED_LIMITS.edit (2 MB: what the embed edits; a larger one's page is the windowed one, read only) is
// never bound nor written (409 too-large), its words never read whole here for it: the file's size asked of the disk first.
// Nothing of the file's path or words is ever written in the log (redactLine, errorCode).

/** The bytes of a confirm at most. */
export const APPLY_BODY_MOST = 64 * 1024;
const BOM = "\uFEFF";
const REQUEST = /^[\w-]{8,64}$/;
const BASE = /^[0-9a-f]{16}$/;
const BUSY_TRIES = 6;
const BUSY_WAIT = 150;
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const hash16 = (text) => createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex").slice(0, 16);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const posix = (relative) => relative.split(path.sep).join("/");
const unBom = (text) => (text.startsWith(BOM) ? text.slice(1) : text);

// A text's lines, each with its own line ending (the last none), and where each starts (one more: the text's end).
function linesOf(text) {
  const lines = [];
  const starts = [];
  const breaks = /\r\n|\r|\n/g;
  let at = 0;
  for (let found = breaks.exec(text); found; found = breaks.exec(text)) {
    starts.push(at);
    lines.push(text.slice(at, found.index + found[0].length));
    at = found.index + found[0].length;
  }
  starts.push(at);
  lines.push(text.slice(at));
  starts.push(text.length);
  return { lines, starts };
}

/**
 * The units ([{ start, end, text }], places of `from`) that make text `to` of text `from`: the lines that differ alone, each run of
 * them between lines alike (src/shared/text-units.mjs linesAnchored, the lines with their own endings: a line whose ending changed
 * differs) one unit, so that what the file keeps of its lines (a Markdown's blocks' ids, the review's baseline) stays where it is;
 * where those are no edit of `from` a surface may write (unitsProblem), the one span between what the two begin and end with alike
 * (unitsBetween), its edges off a CR and LF pair; [] for the same text; null where neither is one. Both without a byte order mark
 * (the caller's: the file keeps its own). Pure.
 */
export function applyUnits(from, to) {
  if (from === to) return [];
  const a = linesOf(from);
  const b = linesOf(to);
  const units = [];
  let [i0, j0] = [0, 0];
  for (const [i, j] of [...linesAnchored(a.lines, b.lines), [a.lines.length, b.lines.length]]) {
    if (i > i0 || j > j0) units.push({ start: a.starts[i0], end: a.starts[i], text: b.lines.slice(j0, j).join("") });
    [i0, j0] = [i + 1, j + 1];
  }
  const holds = (made) => made.length > 0 && !unitsProblem(from, made) && withUnits(from, made) === to;
  if (holds(units)) return units;
  const [one] = unitsBetween(from, to);
  if (one) {
    // (Off a CR and an LF pair: an edge between the two widened to take the CR in.)
    while (one.start > 0 && from[one.start - 1] === "\r" && from[one.start] === "\n") {
      one.start -= 1;
      one.text = `\r${one.text}`;
    }
    while (one.end < from.length && from[one.end - 1] === "\r" && from[one.end] === "\n") {
      one.end += 1;
      one.text = `${one.text}\n`;
    }
    if (holds([one])) return [one];
  }
  return null;
}

/** The words of the card (src/editor/page/embed-apply.mjs shows them: the page holds no table of words), in `language`. */
export const applyWords = (language) => inLanguage(language, () => ({
  title: t("应用到工作区"),
  into: t("写进 {0}"),
  lines: t("{0} 行没有变"),
  more: t("还有 {0} 行没有列出"),
  same: t("文件里已经是这一版的内容，不用再应用。"),
  endings: t("两边只差在换行符上，应用后换行符照这个版本。"),
  keep: t("文件现在的内容会留在历史里，这个版本本身不变。"),
  changed: t("文件刚刚又改过了，下面是新的差异，请再确认一次。"),
  apply: t("应用"),
  applying: t("正在写入…"),
  cancel: t("取消"),
  close: t("关闭"),
  done: t("已写进 {0}，原来的内容在历史里。"),
  busy: t("文件正被写入，请稍后再试。"),
  grant: t("宿主没有给写入这个文件的授权。"),
  missing: t("找不到要写入的文件了。"),
  "too-large": t("这个文件太大，不能在这里写入。"),
  format: t("这个文件现在不能在这里写入。"),
  unsupported: t("这个版本和文件不是同一种格式，不能应用。"),
  gone: t("这个版本已经不在了，不能应用。"),
  failed: t("没能写进文件：{0}"),
  added: t("加 {0} 行"),
  removed: t("删 {0} 行"),
}));

// The handlers of the file of grant scope `scope` (./embed-file.mjs resolveFile's: folder-runtime.mjs embedText) of the runtime that
// holds it now, or null: asked here of the runtime, as a file panel's content source asks them, never through one.
async function handlersOf(scope) {
  const runtime = await Promise.resolve(scope?.runtimeOf?.()).catch(() => null);
  return { runtime, handlers: runtime?.embedText?.(scope.fileId) ?? null };
}
// The answer of a runtime's handler ([status, answer]) the moment a file being written is whole (busy asked again a few times).
async function steady(run) {
  let answer = await run();
  for (let tries = 1; answer?.[0] === 409 && answer[1]?.reason === "busy" && tries < BUSY_TRIES; tries++) {
    await wait(BUSY_WAIT);
    answer = await run();
  }
  return answer;
}
const versionWord = (version, text) => (typeof version === "string" ? version : typeof version?.source === "string" ? version.source : `h:${hash16(text)}`);

/**
 * The routes of 应用到工作区 (above): { attach(embed) (the embed source's: { port, panelOf(capability), live(panel), has(id),
 * panelById(id) }), bind(host, body) (POST v2/apply: { ok, status?, reason?, detail?, panel, address, path, format }), pageData(panel)
 * (the card's data of the page at /e/<capability>/apply, or null for a panel bound to nothing), handle(request, response) (true where
 * it answered: a confirm), close() }. `grantOf(host, id)`: the host's live grant of that id, used now (null for none); `scopeOf(id)`:
 * the file a file grant opened (./embed-file.mjs resolveFile's scope, the host routes' own), or null.
 */
export function createApplyRoutes({ grantOf, scopeOf, logger = console }) {
  const bound = new Map(); // a snapshot panel's id -> { host, grant }
  let embed = null;
  // The live target of panel `panel`: { host, grant, held, scope }, else null (none bound; its grant gone: dropped then).
  const targetOf = (panel) => {
    const bind = bound.get(panel.id);
    if (!bind) return null;
    const held = grantOf(bind.host, bind.grant);
    const scope = held ? scopeOf(held.id) : null;
    if (!held || !held.actions.includes("commit") || !held.actions.includes("view") || held.doc?.provider !== "file" || !scope || scope.fileId !== held.doc.id) return { ...bind, gone: true };
    return { ...bind, held, scope };
  };
  // The file of scope `scope` now: { ok, path (from the grant's root), format, text (the handlers' words, as their units are of),
  // shown (without a byte order mark), sse (the hash of its bytes), version } or { ok: false, reason }.
  async function fileNow(scope) {
    const { runtime, handlers } = await handlersOf(scope);
    if (!handlers) return { ok: false, reason: "missing" };
    // (Its size first: a file past what the embed edits is never read whole for it.)
    const stat = await fs.stat(runtime.store?.()?.fileOf?.(scope.fileId) ?? scope.file).catch(() => null);
    if (!stat?.isFile()) return { ok: false, reason: "missing" };
    if (stat.size > EMBED_LIMITS.edit) return { ok: false, reason: "too-large" };
    await Promise.resolve(handlers.open()).catch(() => false);
    const [status, answer] = await steady(() => handlers.read());
    if (status === 404 || status !== 200 || !answer?.ok) return { ok: false, reason: status === 409 ? "busy" : "missing" };
    if (answer.problem || answer.tier !== "edit" || answer.view || typeof answer.text !== "string" || !BASE.test(answer.sse ?? "")) return { ok: false, reason: answer.tier !== "edit" || answer.view ? "too-large" : "format" };
    if (answer.editable === false) return { ok: false, reason: "format" };
    // Its words as the file's bytes are (the hash its version is of), a byte order mark the decoder took off put back: the text the
    // units of a file panel's page are of (./embed-file.mjs readNow).
    let text = answer.text;
    if (hash16(text) !== answer.sse && hash16(`${BOM}${text}`) === answer.sse) text = `${BOM}${text}`;
    if (hash16(text) !== answer.sse) return { ok: false, reason: "busy" };
    if (Buffer.byteLength(text, "utf8") > EMBED_LIMITS.edit) return { ok: false, reason: "too-large" };
    const file = runtime.store?.()?.fileOf?.(scope.fileId) ?? scope.file;
    return { ok: true, handlers, path: posix(path.relative(scope.root, file)), format: handlers.format, text, shown: unBom(text), sse: answer.sse, version: answer.version ?? null };
  }
  // The snapshot's words (no byte order mark: the file keeps its own; `large` past what the embed edits), or null (gone: evicted,
  // withdrawn). (A snapshot's meta says its size: one past the bound is never read whole for it.)
  async function snapshotWords(panel) {
    const meta = await Promise.resolve(panel.content.meta?.()).catch(() => null);
    if (meta?.ok && Number.isFinite(meta.size) && meta.size > EMBED_LIMITS.edit) return { large: true, text: "", format: meta.format ?? null };
    const read = await Promise.resolve(panel.content.read()).catch(() => null);
    if (!read?.ok || typeof read.text !== "string") return null;
    return { large: Buffer.byteLength(read.text, "utf8") > EMBED_LIMITS.edit, text: unBom(read.text), format: read.meta?.format ?? null };
  }
  const json = (request, response, status, value) => {
    const body = Buffer.from(JSON.stringify(value));
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": body.length, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'", "Cross-Origin-Resource-Policy": "same-origin", "Referrer-Policy": "no-referrer" });
    response.end(request.method === "HEAD" ? undefined : body);
    return true;
  };
  const bodyOf = (request) => new Promise((resolve, reject) => {
    const said = Number(request.headers["content-length"]);
    if (Number.isFinite(said) && said > APPLY_BODY_MOST) {
      request.resume();
      return resolve({ too: true });
    }
    const chunks = [];
    let size = 0;
    let over = false;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > APPLY_BODY_MOST) over = true;
      if (!over) chunks.push(chunk);
    });
    request.on("end", () => resolve(over ? { too: true } : { text: Buffer.concat(chunks).toString("utf8") }));
    request.on("error", reject);
  });

  // The confirm: the snapshot's words written to the target's file, as above. [status, answer].
  async function confirm(panel, target, value) {
    const { request: requestId, expect } = value;
    if (typeof requestId !== "string" || !REQUEST.test(requestId) || typeof expect !== "string" || !BASE.test(expect)) return [400, { ok: false, reason: "body" }];
    const words = await snapshotWords(panel);
    if (!words) return [410, { ok: false, reason: "gone" }];
    if (words.large) return [409, { ok: false, reason: "too-large" }];
    const now = await fileNow(target.scope);
    if (!now.ok) return [now.reason === "missing" ? 404 : 409, { ok: false, reason: now.reason }];
    const bom = now.text.length - now.shown.length;
    const after = `${now.text.slice(0, bom)}${words.text}`;
    // (Its words the snapshot's already: a confirm sent again after its write, another's write of the same words. Nothing written.)
    if (now.text === after) {
      return [200, { ok: true, wrote: false, version: versionWord(now.version, now.text), path: now.path }];
    }
    const changed = (fresh) => [409, { ok: false, reason: "changed", target: { path: fresh.path, text: fresh.shown, sse: fresh.sse, version: versionWord(fresh.version, fresh.text) } }];
    if (now.sse !== expect) return changed(now);
    const units = applyUnits(now.shown, words.text);
    if (!units) return [409, { ok: false, reason: "format" }];
    const shifted = units.map((unit) => ({ start: unit.start + bom, end: unit.end + bom, text: unit.text }));
    const [status, out] = await steady(() => now.handlers.edit({ version: now.version, request: requestId, base: now.sse, units: shifted }));
    if (status === 200 && out?.wrote === true) {
      return [200, { ok: true, wrote: true, version: versionWord(out.version, after), path: now.path, ...(Array.isArray(out.notes) && out.notes.length ? { notes: out.notes } : {}) }];
    }
    if (status === 200 && out?.ok !== false) {
      const reason = out?.conflicts?.[0]?.reason ?? null;
      if (!reason) return [200, { ok: true, wrote: false, version: versionWord(out?.version, after), path: now.path }];
      // (Written by another between the read and the write: the file's words now, the card's diff again.)
      if (reason === "changed") {
        const fresh = await fileNow(target.scope);
        return fresh.ok ? changed(fresh) : [409, { ok: false, reason: fresh.reason }];
      }
      return [409, { ok: false, reason: reason === "held" ? "busy" : "refused", why: reason }];
    }
    if (status === 404) return [404, { ok: false, reason: "missing" }];
    // (Held: a file another program appended to a moment ago, ./document-writes.mjs LIVE_QUIET_MS, written as that program writes it
    // alone: busy to the card, 应用 again a moment later.)
    return [409, { ok: false, reason: status === 400 ? "format" : out?.reason === "busy" || out?.reason === "held" ? "busy" : "refused", ...(out?.reason ? { why: out.reason } : {}) }];
  }

  async function handle(request, response) {
    if (!embed) return false;
    const parts = /^\/e\/([^/]+)\/apply$/.exec(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
    if (!parts || request.method === "GET" || request.method === "HEAD") return false; // (its GET the page's: ./embed-source.mjs)
    const forbidden = () => json(request, response, 403, { ok: false, reason: "origin" });
    const own = `http://127.0.0.1:${embed.port}`;
    if (!embed.port || request.headers.host !== `127.0.0.1:${embed.port}` || request.headers["service-worker"] !== undefined) return forbidden();
    // The page's own fetch alone: of its origin (a POST names it), never a frame's or another page's.
    const site = request.headers["sec-fetch-site"];
    const dest = request.headers["sec-fetch-dest"];
    if ((site !== undefined && site !== "same-origin") || (dest !== undefined && dest !== "empty") || request.headers.origin !== own) return forbidden();
    if (request.method !== "POST") return json(request, response, 405, { ok: false, reason: "method" });
    const panel = embed.panelOf(parts[1]);
    if (!panel || panel.content.kind !== SNAPSHOT_KIND || panel.grant === null || panel.gone) return json(request, response, 404, { ok: false, reason: "missing" });
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(String(request.headers["content-type"] ?? "").trim())) return json(request, response, 415, { ok: false, reason: "type" });
    const body = await bodyOf(request);
    if (body.too) return json(request, response, 413, { ok: false, reason: "too-large" });
    let value;
    try {
      value = JSON.parse(body.text || "{}");
    } catch {
      return json(request, response, 400, { ok: false, reason: "json" });
    }
    if (!plain(value)) return json(request, response, 400, { ok: false, reason: "body" });
    // (Disposed or withdrawn while its words came: nothing of them taken.)
    if (!embed.live(panel)) return json(request, response, 404, { ok: false, reason: "missing" });
    if (value.drop === true) return json(request, response, 200, { ok: true, dropped: bound.delete(panel.id) });
    const target = targetOf(panel);
    if (!target) return json(request, response, 404, { ok: false, reason: "missing" });
    if (target.gone) {
      bound.delete(panel.id);
      return json(request, response, 403, { ok: false, reason: "grant" });
    }
    try {
      const [status, answer] = await confirm(panel, target, value);
      return json(request, response, status, answer);
    } catch (error) {
      logger.warn?.(redactLine(`[gallery] the embed source, a snapshot's apply: ${errorCode(error)}`));
      return json(request, response, 500, { ok: false, reason: "write" });
    }
  }

  return {
    attach(given) {
      embed = given;
    },
    /**
     * Host `host` binds file grant `body.grant` to its snapshot panel `body.panel` (POST /__gallery/host/v2/apply, above): { ok: true,
     * panel, address (its page of the card), path, format } or { ok: false, status, reason, detail? }.
     */
    async bind(host, body) {
      const no = (status, reason, detail = "") => ({ ok: false, status, reason, ...(detail ? { detail } : {}) });
      if (typeof body?.panel !== "string" || typeof body?.grant !== "string") return no(400, "shape", "{ panel, grant }");
      const panel = embed?.panelById(body.panel) ?? null;
      if (!panel || panel.host !== host || !embed.live(panel) || panel.gone) return no(404, "missing");
      if (panel.content.kind !== SNAPSHOT_KIND || panel.grant === null) return no(400, "shape", "panel: a panel of a snapshot, of a grant");
      const held = grantOf(host, body.grant);
      if (!held) return no(404, "missing", "no such grant");
      if (held.doc?.provider !== "file") return no(400, "shape", "grant: a grant of a file");
      // (The card shows the file's words as it is now: a grant that views it and writes it.)
      if (!held.actions.includes("commit") || !held.actions.includes("view")) return no(403, "grant", "the grant does not let the file be viewed and written (view, commit)");
      if (held.origin !== panel.origin) return no(403, "grant", "the grant is of another origin than the panel's");
      const scope = scopeOf(held.id);
      if (!scope || scope.fileId !== held.doc.id) return no(404, "missing");
      const words = await snapshotWords(panel);
      if (!words) return no(410, "gone");
      if (words.large) return no(409, "too-large", "the snapshot is larger than the embed edits");
      if (words.format !== scope.format) return no(415, "unsupported", "the snapshot is of another format than the file");
      const now = await fileNow(scope);
      if (!now.ok) return no(now.reason === "missing" ? 404 : 409, now.reason);
      for (const id of [...bound.keys()]) if (!embed.has(id)) bound.delete(id); // (the targets of panels gone let go)
      bound.set(panel.id, { host, grant: held.id });
      return { ok: true, panel: panel.id, address: `http://127.0.0.1:${embed.port}/e/${panel.capability}/apply`, path: now.path, format: now.format };
    },
    /** The card's data of panel `panel`'s page (above), or null (none bound). */
    async pageData(panel) {
      const target = targetOf(panel);
      if (!target) return null;
      const words = applyWords(panel.language);
      if (target.gone) return { path: null, target: null, problem: "grant", words };
      const now = await fileNow(target.scope);
      if (!now.ok) return { path: null, target: null, problem: now.reason, words };
      return { path: now.path, target: { text: now.shown, sse: now.sse, version: versionWord(now.version, now.text) }, problem: null, words };
    },
    handle,
    /** Whether panel `id` has a target bound (the tests'). */
    bound: (id) => bound.has(id),
    close() {
      bound.clear();
    },
  };
}
