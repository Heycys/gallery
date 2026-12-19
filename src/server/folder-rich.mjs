import { mediaAddress } from "../shared/media.mjs";
import { pageLanguage } from "../shared/components/page.mjs";
import { chartPictures } from "../transfer/browser.mjs";
import { richConverted } from "../transfer/jobs.mjs";
import { safeName } from "../transfer/names.mjs";
import { wordFile } from "../transfer/rich/word.mjs";
import { CHARTS_MOST, materialized, pictureBrowser, placedPicture } from "../transfer/rich/materialize.mjs";

// POST /__gallery/transfer/rich { slug, version, own, lang } (复制为富文本: the workbench's, of a whole page; the page's, of what is
// selected in it): a Gallery or Markdown document of this folder as the clipboard's HTML and text, { ok, html, text, notes }
// (src/transfer/rich/: read in the conversion worker, its pictures put in here), nothing written. Checked as the edit service
// checks a POST (the Host, the Origin, the token, a JSON body: BODY_MOST at most).
//   no `own`           the whole page as it is saved (the page saved what waited first): a Gallery document's file with its page
//                      blocks by their titles now, a Markdown file's text. One shown as its raw text (too costly to read as a
//                      document) is not converted: 422 "costly".
//   own.blocks         the blocks selected, as Ctrl+C describes them, a whole block's words among them ({ type: "words" }), each
//                      checked in the worker (src/transfer/rich/job.mjs selectionChecked); own.html: the text selected in one
//                      block. `version`: the page's, by which a chart of theirs is found where it stands now; `lang`: the page's
//                      (its <html lang>, "en" or "zh…"), the language of the words the copy writes itself, else its document's.
// A Markdown file's 导出为 Word (the runtime's POST /__gallery/transfer/export hands it here, `word` below): the same reading, in Word's
// dialect, made a .docx (src/transfer/rich/word.mjs: every picture its file's by its own rules, no chart in a Markdown file), the
// file itself in the answer; the same two refusals (422 "costly", "encoding") and 422 "time", and the options a Markdown file takes:
// Word alone, its pictures in it or left out (`content`: "everything", "no_files").
// A conversion past its time: 422 "time". Two at most are made at once on this server (AT_ONCE: each has a worker and the browser's
// pictures), the next waiting its turn; one whose reader has gone by its turn is not made.
// A picture is read only where the document's own page would serve it (pictureFile): by its resource rules, inside its root,
// never another document's; a chart is taken by this computer's browser (a page's from the offline page an export makes, a
// selection's as 下载为图片 takes a block's), the notes saying what had none (`browser: false` besides where this computer has no
// Chrome or Edge: why, src/shared/rich-notes.mjs says).

/** The most a request holds (a selection's blocks are its markup). */
const BODY_MOST = 16 * 1024 * 1024;
/** How many charts of a selection have a picture: each is a page of its own opened. */
const SELECTED_CHARTS = 20;
/** How many are made at once, on the whole server. */
const AT_ONCE = 2;
/** The density a block's picture is taken at (src/transfer/browser.mjs blockPicture), and a page's chart's (chartPictures). */
const BLOCK_DENSITY = 2;
const PAGE_DENSITY = 1;

let making = 0;
const waiting = [];
// `work` done in its turn, AT_ONCE at a time, first come first.
async function inTurn(work) {
  if (making >= AT_ONCE) await new Promise((go) => waiting.push(go)); // (the place of the one that ended is handed on)
  else making += 1;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else making -= 1;
  }
}

/**
 * { rich (request, response): the route's handler, word (response, slug, options): a Markdown file's Word file }. `host`: what the runtime hands it, its own:
 *   check (the edit service's, of a POST), sendJson, failure (transferFailure), warn(message);
 *   known(slug), isGallery(slug), recordOf(slug), fileOf(slug), titleOf(slug), engineOf(slug), resourcePlace(slug, file);
 *   markdownRaw(slug): why a Markdown file is shown as its raw text, or null; viewOptions(record): its view's;
 *   pageSource(slug, file, source): a Gallery document's text with its page blocks by their titles now;
 *   pictureOf(slug, src, wiki): a Markdown page's picture, { path } or null; pictureOfBlock: 下载为图片's;
 *   chartsPage(slug, file, source): the offline page a Gallery document's charts are taken on.
 */
export function createRichRoute(host) {
  const { sendJson, failure } = host;

  // The document's file that a picture's address `src` names, as its page serves it: a reference as its file writes it, or the
  // address its page has (this document's media routes, a Markdown page's picture route); null for any other.
  async function pictureFile(slug, src, wiki) {
    let reference = String(src ?? "").trim();
    let asWiki = wiki;
    const served = reference.replace(/^https?:\/\/[^/?#]+/i, "").replace(/^\/~[^/?#]+(?=\/__gallery\/)/, "");
    if (/^\/__gallery\//.test(served)) {
      const own = (id) => {
        try {
          return decodeURIComponent(id) === slug;
        } catch {
          return false;
        }
      };
      const media = mediaAddress(served, { whole: true });
      const asked = media ? null : /^\/__gallery\/folder\/file\/([^/?#]+)\?([^#]*)/.exec(served);
      if (media) {
        if (!own(media.id)) return null;
        reference = media.value;
        asWiki = false;
      } else if (asked && own(asked[1])) {
        const query = new URLSearchParams(asked[2]);
        reference = query.get("src") ?? "";
        asWiki = query.get("wiki") === "1";
      } else return null;
    }
    if (!reference || /^[a-z][a-z0-9+.-]*:/i.test(reference.replace(/[\u0000- ]/g, ""))) return null;
    if (!host.isGallery(slug)) return (await host.pictureOf(slug, reference, asWiki))?.path ?? null;
    const file = host.fileOf(slug);
    return file ? placedPicture(host.resourcePlace(slug, file), reference) : null;
  }

  // The pictures of a whole page's charts (materialize.mjs charts): the offline page an export makes of it, taken at once.
  const pageCharts = (slug, file, source) => async (refs, { deadline = Infinity } = {}) => {
    const shots = await Promise.resolve(host.chartsPage(slug, file, source)).then((page) => chartPictures(page, { most: CHARTS_MOST, deadline })).catch((error) => {
      host.warn?.(`a document's charts have no picture: ${error?.message ?? error}`);
      return [];
    });
    return refs.map((ref) => (shots[ref.index] ? { bytes: shots[ref.index], density: PAGE_DENSITY } : null));
  };
  // A selection's: each block as 下载为图片 takes one, found in the file by its place at the page's version or by its hash, of what the
  // card draws alone (its title and caption are the copy's words beside it).
  const selectionCharts = (slug, taken, version, request) => async (refs, { deadline = Infinity } = {}) => {
    const made = [];
    for (const ref of refs) {
      const at = ref.at && made.length < SELECTED_CHARTS && Date.now() < deadline ? { kind: ref.at.kind, index: ref.at.index, hash: typeof ref.at.hash === "string" ? ref.at.hash : null, version } : null;
      const bytes = at ? await host.pictureOfBlock(slug, taken, at, { request, body: true }).catch((error) => {
        host.warn?.(`a selected chart has no picture: ${error?.message ?? error}`);
        return null;
      }) : null;
      made.push(bytes ? { bytes, density: BLOCK_DENSITY } : null);
    }
    return made;
  };

  // The refusal ([status, body]) of a Markdown file shown as its raw text (too large or too slow to read as a document, not UTF-8),
  // or null: such a file is not read at all here.
  async function rawRefusal(slug, file) {
    const raw = file ? await host.markdownRaw(slug).catch(() => null) : null;
    if (raw?.reason === "encoding") return failure(422, "encoding", "这份 Markdown 不是 UTF-8 编码，不能复制为富文本或导出");
    if (raw) return failure(422, "costly", "这份 Markdown 太大，按原文显示。请在原文视图中选择「复制内容」或「保存一份副本…」。");
    return null;
  }

  // The Word file of Markdown file `slug` as it is saved (`files`: its pictures in it): wordFile's { data, notes }, null where `gone()`
  // says its reader went away by its turn; a refusal ([status, body], `refused`) where it is not made: one shown as its raw text, or
  // not there. (An export with subpages makes each Markdown file's of the zip by it: ./subpages-export.mjs.)
  async function wordOf(slug, { files = true, gone = () => false } = {}) {
    const record = typeof slug === "string" && host.known(slug) ? host.recordOf(slug) : null;
    if (!record || record.format !== "markdown") return { refused: failure(404, "missing", "找不到这份文档") };
    const file = host.fileOf(slug);
    const refused = await rawRefusal(slug, file);
    if (refused) return { refused };
    const taken = file ? await host.engineOf(slug).readTaken(slug, { wait: 0 }).catch(() => null) : null;
    if (!taken || typeof taken.text !== "string") return { refused: failure(404, "missing", "找不到这份文档") };
    const title = host.titleOf(slug);
    const made = await inTurn(async () => {
      if (gone()) return null;
      return wordFile({
        read: { markdown: { text: taken.source ?? taken.text, options: host.viewOptions(record) } }, place: host.resourcePlace(slug, file), title, files,
        pictureOf: (src, { wiki } = {}) => pictureFile(slug, src, wiki),
      });
    });
    return { made, title };
  }

  // POST /__gallery/transfer/export of a Markdown file (above): its Word file as it is saved, nothing written.
  async function word(response, slug, options) {
    const record = typeof slug === "string" && host.known(slug) ? host.recordOf(slug) : null;
    if (!record || record.format !== "markdown") return sendJson(response, ...failure(404, "missing", "找不到这份文档"));
    const { format, content = "everything" } = options && typeof options === "object" ? options : {};
    if (format !== "docx" || !["everything", "no_files"].includes(content)) return sendJson(response, ...failure(400, "options", "导出选项不对"));
    try {
      const { made, title, refused } = await wordOf(slug, { files: content === "everything", gone: () => response.destroyed });
      if (refused) return sendJson(response, ...refused);
      if (!made) return;
      const name = `${safeName(title)}.docx`;
      response.writeHead(200, {
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Content-Length": made.data.length,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, "X-File-Name": encodeURIComponent(name), "Cache-Control": "no-store",
      });
      return response.end(made.data);
    } catch (error) {
      if (error?.limit === "time" || error?.reason === "time") return sendJson(response, ...failure(422, "time", error.message));
      host.warn?.(`a Markdown file's Word file failed: ${error?.message ?? error}`);
      return sendJson(response, ...failure(500, "export", error?.message ?? "转换没有成功"));
    }
  }

  async function transferRich(request, response) {
    if (request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
    const checked = await host.check(request, BODY_MOST);
    if (checked.error) return sendJson(response, ...checked.error);
    const { slug, version = null, own = null, lang: spoken = null } = checked.body && typeof checked.body === "object" ? checked.body : {};
    const record = typeof slug === "string" && host.known(slug) ? host.recordOf(slug) : null;
    const gallery = record && host.isGallery(slug);
    if (!record || (!gallery && record.format !== "markdown")) return sendJson(response, ...failure(404, "missing", "找不到这份文档"));
    const selected = own !== null && own !== undefined;
    if (selected && !(typeof own === "object" && (Array.isArray(own.blocks) || typeof own.html === "string"))) return sendJson(response, ...failure(400, "own", "找不到要复制的内容"));
    const file = host.fileOf(slug);
    // A Markdown file shown as its raw text: not read at all here.
    const refused = !gallery && !selected ? await rawRefusal(slug, file) : null;
    if (refused) return sendJson(response, ...refused);
    const taken = file ? await host.engineOf(slug).readTaken(slug, { wait: 0 }).catch(() => null) : null;
    if (!taken || typeof taken.text !== "string") return sendJson(response, ...failure(404, "missing", "找不到这份文档"));
    const source = gallery ? taken.text : taken.source ?? taken.text;
    const place = host.resourcePlace(slug, file);
    const title = host.titleOf(slug);
    let payload;
    if (selected) {
      // Its language (the words it writes itself: 注释, [图片：…]): what its page says it is in (`lang`, its <html lang>), one of the
      // two; else its document's, a Gallery document's file's and a Markdown file's view's (as its whole page is read).
      const said = typeof spoken === "string" && /^(?:en|zh)(?:-[A-Za-z0-9]{1,8})?$/i.test(spoken) ? (/^en/i.test(spoken) ? "en" : "zh-CN") : null;
      const lang = said ?? (gallery ? (pageLanguage(taken.text) === "en" ? "en" : "zh-CN") : (/^en/i.test(host.viewOptions(record).lang ?? "") ? "en" : "zh-CN"));
      payload = { described: Array.isArray(own.blocks) ? { blocks: own.blocks } : { html: own.html }, lang };
    } else if (gallery) {
      payload = { source: await host.pageSource(slug, file, source), title };
    } else {
      payload = { markdown: { text: source, options: host.viewOptions(record) }, title };
    }
    const gone = () => response.destroyed; // its reader went away meanwhile: nothing more is made
    try {
      const answer = await inTurn(async () => {
        if (gone()) return null;
        const converted = await richConverted({ ...payload, place, dialect: "clipboard", dialected: true });
        if (gone()) return null;
        const { html, text, notes } = await materialized(converted, {
          dialect: "clipboard",
          pictureOf: (src, { wiki }) => pictureFile(slug, src, wiki),
          charts: selected ? selectionCharts(slug, taken, typeof version === "string" ? version : null, request) : gallery ? pageCharts(slug, file, source) : async () => [],
        });
        return { ok: true, html, text, notes: { ...notes, skipped: converted.skipped ?? 0, ...(pictureBrowser() ? {} : { browser: false }) } };
      });
      return answer ? sendJson(response, 200, answer) : undefined;
    } catch (error) {
      if (error?.limit === "time") return sendJson(response, ...failure(422, "time", error.message));
      host.warn?.(`a document's rich text failed: ${error?.message ?? error}`);
      return sendJson(response, ...failure(500, "convert", error?.message ?? "转换没有成功"));
    }
  }

  return { rich: transferRich, word, wordOf, rawRefusal };
}
