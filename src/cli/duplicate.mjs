import path from "node:path";
import { commandArguments, RetiredError, slugRefusal, UsageError } from "./arguments.mjs";

// gallery duplicate <file> (./usage.mjs): 创建副本 of a folder's Gallery document or
// Markdown file, beside it in its folder (src/server/document-lifecycle.mjs duplicate: 副本 in its name, a Gallery document's Native
// ID new, its assets/ shared), the folder runtime's own route POST …/__gallery/folder/duplicate: the running server's (its
// sidebar shows the copy at once), else a runtime of the folder made here on the command's offline DocumentService (the folder
// read as the server reads it as it starts: ./gallery-file.mjs cardsSnapshot's way), closed after. Prints the copy's path, and
// its addresses while a server runs.
export async function run(argv) {
  const { positional, options } = commandArguments({ options: ["--no-preview", "--no-browser", "--open"], values: ["--title"], argv });
  void options;
  if (positional.length !== 1) throw new UsageError("Name the file to copy: gallery duplicate <file> (a Gallery document's .html, or a .md).");
  if (argv.some((word) => word === "--title" || word.startsWith("--title="))) throw new UsageError("--title is not duplicate's: the copy keeps the original's title; gallery set <copy> --title \"…\" changes it after.");
  const { fileNamed } = await import("./markdown-docs.mjs");
  const doc = await fileNamed(positional[0]);
  if (!doc) throw new RetiredError(slugRefusal(positional[0]));
  const fail = (line) => {
    console.error(`问题：${line}`);
    process.exitCode = 1;
  };
  if (doc.refused) return fail(doc.refused);
  if (doc.scope !== "folder" || !doc.docId) return fail(`${doc.file} 不在侧栏的文件夹里：副本放在原文件旁边的同一个文件夹里，先把文件夹放进侧栏：gallery folder add "${path.dirname(doc.file)}"。`);
  if (doc.format === "gallery-legacy") throw new RetiredError(slugRefusal(doc.file));
  if (doc.format !== "gallery-html" && doc.format !== "markdown") return fail(`${doc.file} 不是 Gallery 文档也不是 Markdown：只有这两种能创建副本（别的文件用文件工具复制）。`);
  await doc.mount?.close?.().catch(() => {}); // the light mount fileNamed took the file in by (no server): the folder's runtime makes the copy
  const answer = await askDuplicate(doc);
  if (!answer?.ok || !answer.doc) return fail(`没有创建副本：${answer?.message ?? answer?.reason ?? "no answer"}`);
  const copy = path.join(doc.root, ...answer.doc.path.split("/"));
  console.log(`创建了副本：${copy}（${doc.format === "markdown" ? "Markdown" : "Gallery 文档，新的 Native ID"}；图片和 assets/ 跟原文件共用；标题没改，gallery set "${copy}" --title "…" 可以改；原文件的历史和批注不跟过来）`);
  if (answer.port) {
    const { AGENT_LINE, USER_LINE } = await import("./server-process.mjs");
    const { projectBase } = await import("../shared/workspace-address.mjs");
    const { pageLink } = await import("../shared/page-links.mjs");
    console.log(`${AGENT_LINE}http://127.0.0.1:${answer.port}${projectBase(doc.project)}/generated/${answer.doc.id}.html?agent`);
    console.log(`${USER_LINE}http://127.0.0.1:${answer.port}/#~${doc.project}/${pageLink({ slug: answer.doc.id, title: path.basename(answer.doc.name ?? "").replace(/\.(?:html?|md|markdown)$/i, "") })}`);
  } else console.log(`提示：Gallery 的服务没在运行；gallery open "${copy}" 打开它并给出地址。`);
}

// The copy made by the folder's runtime: the running server's (its answer and its port), else one made here and closed.
async function askDuplicate(doc) {
  const { findPreviewServer } = await import("../shared/preview-server.mjs");
  const server = await findPreviewServer();
  if (server) {
    const { projectBase } = await import("../shared/workspace-address.mjs");
    const host = `127.0.0.1:${server.port}`;
    const response = await fetch(`http://${host}${projectBase(doc.project)}/__gallery/folder/duplicate`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: `http://${host}`, "X-Gallery-Token": server.token }, body: JSON.stringify({ slug: doc.docId }), signal: AbortSignal.timeout(60_000),
    }).catch(() => null);
    const answer = response ? await response.json().catch(() => null) : null;
    if (answer && typeof answer.ok === "boolean" && !["folder", "token", "host", "origin", "unknown"].includes(answer.reason)) return { ...answer, port: server.port };
    if (response && !answer) return { ok: false, reason: "older", message: `the Gallery server on port ${server.port} is an older one, which cannot do this: run gallery stop, then this command again` };
  }
  const { unwritableData, UNWRITABLE_SAID } = await import("../server/file-mount.mjs");
  const sandboxed = await unwritableData();
  if (sandboxed) return { ok: false, reason: "unwritable", message: UNWRITABLE_SAID(sandboxed) };
  const [{ createFolderRuntime }, { offlineDocumentService }, { folderStateDirectory }, { dataDirectory }] = await Promise.all([import("../server/folder-runtime.mjs"), import("../server/document-service.mjs"), import("../shared/folders.mjs"), import("../shared/gallery-paths.mjs")]);
  const data = dataDirectory();
  const runtime = createFolderRuntime({ id: doc.project, root: doc.root, data, watch: false, documents: offlineDocumentService({ data }), state: folderStateDirectory(doc.project), logger: { warn() {}, info() {}, error() {} } });
  try {
    await runtime.ready;
    const [, answer] = await runtime.ask("/__gallery/folder/duplicate", { slug: doc.docId });
    return answer;
  } finally {
    await runtime.close();
  }
}
