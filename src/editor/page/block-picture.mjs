import { pictureName } from "../components/registry.mjs";
import { failure, postJson } from "./post.mjs";
import { visualLookOf } from "../../shared/code-view.mjs";
import { pageDocument, workspaceStoragePrefix } from "../../shared/workspace-address.mjs";
import { t } from "../../shared/i18n/index.mjs";

// 下载为图片, the block menu's row for a figure and a whole block (components/registry.mjs PICTURED): a
// PNG of the block as the page shows it now, downloaded by the browser. The page draws nothing of it:
// the server's browser opens the document as a reader sees it (src/transfer/picture.mjs), in the
// theme and at the width this page shows it, with what the reader chose of its reading kept in this
// browser (a database's view, a Sheet's tab), and takes the block, twice its size in pixels, on the
// page's ground. What is there only while the page is edited (the handle, a selection, the Agent's
// changes, 批注, the gray under the pointer) is not in it, and nothing is written to the document.
//
// What waits is saved first, so that the document's file is what the page shows; the block is then
// named by where it stands among the blocks of its kind, and by its hash, which the server checks
// against the file (a block someone else moved or changed since says so).

const ROUTE = "/__gallery/transfer/picture";
const STATE_MOST = 200; // reading states sent at most, and each one's length
const STATE_LENGTH = 64 * 1024;

/**
 * map: the page's (slug, token, version). units: the map's units by id (their kind and hash).
 * flush(): what waits saved ("saved", "nothing", "offline", "error"). say: the status line.
 * Returns picture(target, info) (`info`: block-info.mjs, its kindOf and nameOf).
 */
export function createBlockPicture({ map, units, flush, say }) {
  let busy = false;
  return async function picture(target, { kindOf, nameOf }) {
    if (busy) return;
    busy = true;
    say(t("正在生成图片…"), "prompt");
    try {
      const saved = await flush();
      if (saved === "offline" || saved === "error") {
        say(t("没有生成图片：修改还没有保存好，保存后再试一次。"), "error");
        return;
      }
      if (!target.isConnected) return say(t("没有生成图片：这一块已经不在页面上了。"), "error");
      const { kind, index, hash } = blockPlace(target, { kindOf, units });
      const box = target.getBoundingClientRect();
      const root = document.documentElement;
      const body = {
        slug: map.slug,
        version: map.version,
        kind,
        index,
        hash,
        card: visualLookOf(target) === "card", // HTML code shown as its card, which the file does not say
        label: pictureName(kind, target) || nameOf(target),
        theme: root.dataset.docEffectiveTheme === "dark" || (!root.dataset.docEffectiveTheme && matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light",
        width: root.clientWidth,
        height: innerHeight,
        blockWidth: box.width,
        state: readingState(),
      };
      let response;
      try {
        response = await postJson(ROUTE, map.token, body);
      } catch {
        return say(t("没有生成图片：{0}", t("连不上本地服务")), "error");
      }
      if (!response.ok) {
        const answer = await response.json().catch(() => ({ ok: false }));
        return say(t("没有生成图片：{0}", failure(answer, t("操作没有成功（HTTP {0}）", response.status))), "error");
      }
      const name = decodeURIComponent(response.headers.get("X-File-Name") ?? "image.png");
      const url = URL.createObjectURL(await response.blob());
      Object.assign(document.createElement("a"), { href: url, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      say(t("已下载图片「{0}」", name));
    } finally {
      busy = false;
    }
  };
}

/**
 * Where `target`, a block of the page, stands as the server finds it again in the document's file (src/transfer/picture.mjs
 * markedBlock): { kind, its unit kind (`kindOf`: block-info.mjs's); index, its place among the page's blocks of that kind; hash,
 * its hash (`units`: the map's units by id), null where the map has none }. 下载为图片 names its block so, and 复制为富文本 a chart
 * card it copies (clipboard/rich.mjs).
 */
export function blockPlace(target, { kindOf, units }) {
  const kind = kindOf(target);
  const index = [...target.ownerDocument.querySelectorAll("[data-ge-unit]")].filter((node) => kindOf(node) === kind).indexOf(target);
  return { kind, index, hash: units.get(Number(target.getAttribute("data-ge-unit")))?.hash ?? null };
}

// What the reader chose of this document's reading, as the kit keeps it in this browser (render/kit/state.js:
// gallery:<its report>:<id>, under the workspace's prefix where the page is another workspace's): [key, value]s.
function readingState() {
  const scope = pageDocument(document) || location.pathname || "report"; // the kit's own (render/kit/state.js): data-doc-file first
  const prefix = `${workspaceStoragePrefix()}gallery:${scope}:`;
  const found = [];
  try {
    for (let at = 0; at < localStorage.length && found.length < STATE_MOST; at += 1) {
      const key = localStorage.key(at);
      const value = key?.startsWith(prefix) ? localStorage.getItem(key) : null;
      if (value !== null && value.length <= STATE_LENGTH) found.push([key, value]);
    }
  } catch {} // storage blocked: the document as its file says
  return found;
}
