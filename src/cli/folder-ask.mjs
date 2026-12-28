import { findPreviewServer } from "../shared/preview-server.mjs";
import { projectBase } from "../shared/workspace-address.mjs";
import { olderFor, olderSaid } from "./older-server.mjs";

// A folder of the sidebar asked by a command (gallery duplicate, gallery move) through its runtime's own routes, as the sidebar asks
// them: the running server's runtime (its sidebar and its open pages follow at once), else one made here on the command's offline
// DocumentService (the folder read as the server reads it as it starts: ./gallery-file.mjs cardsSnapshot's way), closed after.

// What a server answers that has not this folder, or is not this command's to ask: done here instead.
const NOT_ITS = ["folder", "token", "host", "origin", "unknown"];

/**
 * What `use(ask)` answers: `ask(route, body)` a POST of folder `project` ("fp-…", at `root`), its answer { ok, … , port? (the
 * running server's that did it) }. One asked of the server first is asked of it to the end, one done here likewise. `needs` (a name of
 * SERVER_KNOWS): what the running server has to know; one that does not is asked nothing ({ ok: false, reason: "older", message }).
 */
export async function askingFolder({ project, root, needs = null }, use) {
  let server = await findPreviewServer();
  const older = needs ? olderFor(server, needs) : null;
  if (older) return { ok: false, reason: "older", message: older };
  let runtime = null;
  let port = null;
  const ask = async (route, body) => {
    if (server) {
      const host = `127.0.0.1:${server.port}`;
      let late = false;
      const response = await fetch(`http://${host}${projectBase(project)}${route}`, {
        method: "POST", headers: { "Content-Type": "application/json", Origin: `http://${host}`, "X-Gallery-Token": server.token }, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000),
      }).catch((error) => { late = error.name === "TimeoutError"; return null; });
      if (late) return { ok: false, reason: "late", message: "Gallery 的服务两分钟没有回答（文件夹很大时它可能还在做）：过一会儿看看结果，再决定要不要重来" };
      const answer = response ? await response.json().catch(() => null) : null;
      if (answer && typeof answer.ok === "boolean" && !NOT_ITS.includes(answer.reason)) {
        port = server.port;
        return { ...answer, port };
      }
      if (response && !answer) return { ok: false, reason: "older", message: olderSaid(server.port) };
      if (port) return { ok: false, reason: "gone", message: "Gallery 的服务中途没有回答" };
      server = null;
    }
    const { unwritableData, UNWRITABLE_SAID } = await import("../server/file-mount.mjs");
    const sandboxed = await unwritableData();
    if (sandboxed) return { ok: false, reason: "unwritable", message: UNWRITABLE_SAID(sandboxed) };
    if (!runtime) {
      const [{ createFolderRuntime }, { offlineDocumentService }, { folderStateDirectory }, { dataDirectory }] = await Promise.all([import("../server/folder-runtime.mjs"), import("../server/document-service.mjs"), import("../shared/folders.mjs"), import("../shared/gallery-paths.mjs")]);
      const data = dataDirectory();
      runtime = createFolderRuntime({ id: project, root, data, watch: false, documents: offlineDocumentService({ data }), state: folderStateDirectory(project), logger: { warn() {}, info() {}, error() {} } });
      await runtime.ready;
    }
    // (What the disk refuses past the routes' own words for it is said as the server says it, never thrown at the reader with its stack.)
    const [, answer] = await runtime.ask(route, body).catch((error) => {
      if (typeof error?.code !== "string") throw error;
      return [500, { ok: false, reason: "write", message: error.message }];
    });
    return answer;
  };
  try {
    return await use(ask);
  } finally {
    await runtime?.close();
  }
}
