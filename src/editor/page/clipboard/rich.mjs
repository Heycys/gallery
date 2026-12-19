import { PICTURED, UNIT_CATEGORY } from "../../components/registry.mjs";
import { blockPlace } from "../block-picture.mjs";
import { failure, postJson } from "../post.mjs";
import { richNotesSaid } from "../../../shared/rich-notes.mjs";
import { t } from "../../../shared/i18n/index.mjs";

// 复制为富文本 of what is selected on the page (docs/editor.md "Copying blocks", "Copying text"): the block menu's row, for one
// block and for several, and the format bar's 更多, for text in a block or across blocks. The page makes none of it: it describes
// what is selected as Ctrl+C does (clipboard/index.mjs selectionData, `rich`: a block it cannot make its words and pictures), saves
// what waits (the document's file what the page shows: a chart is pictured from it), names each chart card it copies as 下载为图片
// names its block (block-picture.mjs blockPlace: its kind, its place among them, its hash, at the version saved), and sends it to
// the server (POST /__gallery/transfer/rich, src/server/folder-rich.mjs, with the page's language), whose answer is HTML other
// programs paste with its pictures in it and the words of it as readable text (src/transfer/rich/). Neither carries the
// clipboard's own data of Gallery: pasted back into Gallery it is another program's HTML.
//
// The clipboard is written as clipboard/picture.mjs writes a PNG: a ClipboardItem asked for in the click, its HTML and text
// promises the answer fills (Chrome waits for them: a chart's picture takes seconds). A copy made meanwhile wins (the write is
// refused and the clipboard is left as that copy left it), and so does the focus gone from this page (to the workbench around it,
// another program) while it waited. Where the browser writes no formats (no ClipboardItem, a write it refuses), the text goes
// alone (navigator.clipboard.writeText) and says so. 正在准备富文本… is said only past half a second; 已复制为富文本 then, with
// what became of its charts, pictures and formulas (src/shared/rich-notes.mjs); a failure 没有复制：its reason.

const ROUTE = "/__gallery/transfer/rich";
const SLOW = 500; // ms: 正在准备富文本… said only past this
const DONE = 6000; // ms 已复制为富文本 stays (its notes are read)
const NOTE = "note"; // the status line's kind of message (notices.mjs say)

/**
 * map: the page's (slug, token, version, the version after a save). units: the map's units by id (their hashes). flush(): what
 * waits saved ("saved", "nothing", "offline", "error"). say: the status line. kindOf: block-info.mjs's. Returns copyRich(data),
 * `data` what selectionData({ rich: true, … }) gave (null: nothing selected); a promise of whether it went to the clipboard.
 */
export function createRichCopy({ map, units, flush, say, kindOf }) {
  // The last copy or cut of the page (its event), or the rich copy asked last: a write goes only while it is still the last.
  let last = null;
  for (const type of ["copy", "cut"]) globalThis.window?.addEventListener(type, (event) => { last = event; }, true);
  const focused = () => globalThis.document?.hasFocus?.() ?? true;

  // The cards copied as themselves that are pictures of their own (a chart card, a drawing: registry.mjs PICTURED, a card's), at
  // any depth of `blocks` (a container's, a tab's, a copy's data), each with its block on the page now: [description, node]. A
  // chart in a copy of something else (a row of columns, a whole block) is its data's table: the server pictures a block by its
  // own place, and that copy's would be the whole of it.
  const ownPicture = (kind) => PICTURED.has(kind) && UNIT_CATEGORY[kind] === "card";
  function picturedCopies(blocks, out = []) {
    for (const block of Array.isArray(blocks) ? blocks : []) {
      if (!block || typeof block !== "object") continue;
      if (block.type === "copy" && Number.isInteger(block.unit)) {
        const node = document.querySelector(`main [data-ge-unit="${block.unit}"]`);
        if (node && node.getAttribute("data-ge-unit-kind") === block.kind && ownPicture(kindOf(node))) out.push([block, node]);
      }
      for (const key of ["blocks", "lists"]) picturedCopies(block[key], out);
      if (Array.isArray(block.tabs)) for (const tab of block.tabs) picturedCopies(tab?.blocks, out);
      if (block.data && typeof block.data === "object") picturedCopies([block.data], out);
    }
    return out;
  }

  return function copyRich(data) {
    const own = data?.own;
    if (!own) {
      say(t("没有复制：没有选中可以复制的内容"), NOTE);
      return Promise.resolve(false);
    }
    const cause = {};
    last = cause;
    const had = focused();
    const pictured = picturedCopies(own.blocks);
    const slow = setTimeout(() => say(t("正在准备富文本…"), "prompt"), SLOW);
    let body = null;
    const answer = (async () => {
      const saved = await flush();
      if (saved === "offline" || saved === "error") throw new Error(t("修改还没有保存好，保存后再试一次。"));
      for (const [block, node] of pictured) if (node.isConnected) block.chart = blockPlace(node, { kindOf, units });
      let response;
      try {
        response = await postJson(ROUTE, map.token, { slug: map.slug, version: map.version, lang: document.documentElement.getAttribute("lang") ?? "", own });
      } catch {
        throw new Error(t("连不上本地服务"));
      }
      const said = await response.json().catch(() => ({ ok: false }));
      if (!response.ok || !said?.ok || typeof said.html !== "string") throw new Error(failure(said ?? {}, t("操作没有成功（HTTP {0}）", response.status)));
      body = said;
      return said;
    })();
    // What the clipboard is written with: the answer, while this is still the last copy and the page has the focus it had.
    const quiet = (why) => Object.assign(new Error(why), { quiet: true });
    const guarded = answer.then((said) => {
      if (last !== cause) throw quiet("copied again");
      if (had && !focused()) throw quiet("copied elsewhere");
      return said;
    });
    guarded.catch(() => {}); // refused, the write says so
    const typed = (type, of) => guarded.then((said) => new Blob([of(said)], { type }));
    let written;
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      try {
        written = navigator.clipboard.write([new ClipboardItem({ "text/html": typed("text/html", (said) => said.html), "text/plain": typed("text/plain", (said) => said.text ?? "") })]);
      } catch (error) {
        written = Promise.reject(error);
      }
    } else written = guarded.then(() => Promise.reject(new Error("no ClipboardItem")));
    const done = () => clearTimeout(slow);
    return written.then(() => {
      done();
      say(`${t("已复制为富文本")}${richNotesSaid(body?.notes)}`, NOTE, DONE);
      return true;
    }, async () => {
      done();
      const ours = await guarded.then(() => null, (error) => error);
      if (ours?.quiet) {
        if (ours.message === "copied elsewhere") say(t("没有复制：等待的时候换到了别处，再试一次"), NOTE);
        return false; // another copy won: it says its own
      }
      if (ours) {
        say(t("没有复制：{0}", ours.message), "error");
        return false;
      }
      // The browser wrote no formats: the words alone.
      try {
        await navigator.clipboard.writeText(body?.text ?? "");
        say(t("只复制了文字：这个浏览器不允许写带格式的内容"), NOTE, DONE);
        return true;
      } catch {
        say(t("没能复制：浏览器不允许写剪贴板。"), "error");
        return false;
      }
    });
  };
}
