import { say } from "./notices.mjs";
import { failure, postJson } from "./post.mjs";
import { t } from "../../shared/i18n/index.mjs";

// Exporting the report. Saving itself is autosave.mjs.

// "导出报告" builds the offline file from the saved source (exports/<slug>.html); the editor saves
// whatever waits first. The view copy with the reading state is the kit's "导出当前视图副本" (ui.js).
// A local folder's Gallery document (5a-N) has no exports/ folder: its offline file is the one the workbench's 导出 makes
// (the folder runtime's POST /__gallery/transfer/export, as HTML; nothing written of the file or beside it), downloaded
// by the page as the view copy is. A local folder's Markdown document is exported by no one: it is the file a reader gets.

/**
 * Export the report (map: slug, token); returns { ok, path } (a local folder's Gallery document, `folder`: { ok, name },
 * the file downloaded) or { ok: false, reason, message } (`reason` "unavailable": a document no export is made of, `markdown`).
 */
export async function exportReport(map, { folder = false, markdown = false } = {}) {
  if (markdown) return { ok: false, reason: "unavailable", message: t("Markdown 文档本身就是交给读者的文件，不用导出") };
  say(t("正在导出…"), "prompt");
  try {
    return folder ? await exportFile(map) : await exportOffline(map);
  } catch {
    say(t("未导出：连不上 Gallery 的服务（gallery open 会启动它）"), "error");
    return { ok: false, reason: "offline", message: t("无法连接预览服务器") };
  }
}

// The workspace's export (exports/<slug>.html, written by its server).
async function exportOffline(map) {
  const response = await postJson("/__gallery/workspace/export", map.token, { slug: map.slug });
  const result = await response.json().catch(() => ({ ok: false, reason: "server", message: String(response.status) }));
  if (result.ok) say(t("已导出 {0}", result.path), "note", 6000);
  else say(t("未导出：{0}", failure(result, result.reason)), "error");
  return result;
}

// A local folder's Gallery document's: the file in the answer (its name in X-File-Name), downloaded; a refusal its JSON (the
// export's checks failing: `check`, its words the server's).
async function exportFile(map) {
  const response = await postJson("/__gallery/transfer/export", map.token, { slug: map.slug, options: { format: "html" } });
  if (!response.ok) {
    const result = await response.json().catch(() => ({ ok: false, reason: "server", message: String(response.status) }));
    say(t("未导出：{0}", failure(result, result.reason)), "error");
    return { ...result, ok: false, reason: result.reason ?? "server" };
  }
  const name = decodeURIComponent(response.headers.get("X-File-Name") ?? "") || "export.html";
  const url = URL.createObjectURL(await response.blob());
  // A link never in the page (as block-picture.mjs's): clicked, the browser downloads the file by its name.
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  say(t("已导出 {0}", name), "note", 6000);
  return { ok: true, name };
}
