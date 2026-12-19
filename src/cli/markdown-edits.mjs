import { formatOf } from "../formats/registry.mjs";
import { UNWRITABLE_CODES, UNWRITABLE_SAID, mountFile, unwritableData } from "../server/file-mount.mjs";
import { findPreviewServer } from "../shared/preview-server.mjs";
import { projectBase } from "../shared/workspace-address.mjs";

// What gallery revert and gallery history --restore ask of a local folder's edit service (stage P4b, docs/folders.md "The
// commands"): the review of what was written outside (POST /__gallery/edit/changes: read, revert) and the recent versions
// (POST /__gallery/edit/history: restore). Through the running Gallery server when
// there is one (the folder's runtime in it, /~fp-<id>/: its queue, so that an open page shows what it wrote at once); with
// none, here, by the folder's own runtime on the same state folder (<data>/folders/<id>/: its versions and its review on
// disk), made for the one request and closed. A server is never gone around while it runs: one that takes the request and
// does not answer in `wait` ms may still write (timeout, nothing done here).

/**
 * Ask the edit service of local folder document `doc` (markdown-docs.mjs markdownNamed's: its folder's `id`, `root`, `state`
 * and its `docId`) `route` ("changes" or "history") with `body` (its slug added): its answer ({ ok, … } or { ok: false,
 * reason, message }); `reason` "timeout": the server took it and did not answer.
 */
export async function askFolderEdits(doc, route, body, { wait = 30000 } = {}) {
  const asked = { ...body, slug: doc.docId };
  // The runtime of its project (3d): its folder's (fp-<folder id>), or a file opened by itself's (fp-<its file id>). A route of
  // the edit service's ("changes", "history", "annotations"), or of the folder's own (a path: "/__gallery/folder/set").
  const project = doc.project ?? doc.id;
  const pathname = route.startsWith("/") ? route : `/__gallery/edit/${route}`;
  const server = await findPreviewServer();
  if (server) {
    const host = `127.0.0.1:${server.port}`;
    let response = null;
    try {
      response = await fetch(`http://${host}${projectBase(project)}${pathname}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: `http://${host}`, "X-Gallery-Token": server.token },
        body: JSON.stringify(asked),
        signal: AbortSignal.timeout(wait),
      });
    } catch (error) {
      if (error.name === "TimeoutError") return { ok: false, reason: "timeout", message: `the Gallery server did not answer in ${Math.round(wait / 1000)}s` };
      response = null; // nothing listens there any more: done here
    }
    if (response) {
      const answer = await response.json().catch(() => null);
      if (answer === null || typeof answer.ok !== "boolean") return { ok: false, reason: "older", message: `the Gallery server running on port ${server.port} is an older one, which cannot do this: run gallery stop, then this command again` };
      // An older server that has no runtime for local folders, or one whose token is not the announced one: done here.
      if (!["folder", "token", "host", "origin"].includes(answer.reason)) return answer;
    }
  }
  return askHere(doc, pathname, asked);
}

/**
 * A file an Agent's command names (gallery new, open, read, check, notes, set, revert: G10's mid 1, docs/folders.md "History"):
 * Gallery keeps its versions from now on, what it holds now among them (POST /__gallery/folder/keep, the folder runtime's keepFile),
 * as its page's first serving starts them, so that what the Agent changes next is taken back (gallery revert, gallery history
 * --restore) though no page of it was ever opened. Asked as askFolderEdits asks: the running server, else the light mount's runtime
 * here. `doc`: fileNamed's (its `docId`, its project, its `file`), or { docId, project, file } of a file a command just made or
 * opened. A file with no file id (in no folder, nothing opened it by itself) keeps none. Never in the command's way: whatever it
 * answers (a data folder this process cannot write, an older server, no answer in 10 s) is left unsaid; a file half written now
 * (held) is not waited for: taken once whole (by the server's announcement, of a file taken before; else by the next command
 * or page). `starter`: gallery new's, of the file it just made (its first fill no change to review, as a starter's:
 * src/editor/changes.mjs). Resolves to whether its versions are kept (never for a workbook: it has none).
 */
export async function keepFile(doc, { starter = false } = {}) {
  if (!doc?.docId) return false;
  // A file of bytes (an Excel workbook: read only, no versions of it kept, as it has no history: docs/folders.md "Excel workbooks").
  if (formatOf(doc.file ?? "")?.binary === true) return false;
  const answer = await askFolderEdits(doc, "/__gallery/folder/keep", starter ? { starter: true } : {}, { wait: 10_000 }).catch(() => null);
  return answer?.ok === true && answer.kept === true;
}

/**
 * The same with no server (3d): the runtime of that one file (the light mount, src/server/file-mount.mjs mountFile: never the
 * folder read) on the command's DocumentService (offline: each request in its file's queue under the file's cross-process lock,
 * as the server's would be: 1c), made for the one request and closed. `asked` carries its slug.
 */
export async function askHere(doc, pathname, asked) {
  // A data folder Gallery cannot write (an Agent's sandbox: EPERM, EACCES, EROFS; 1c's way back): said in one line, nothing done.
  // Looked at first (the 3d review's low): the runtime writes the registry and the document's state as it answers, and a set's
  // write of the file came before its version was kept, so that the file was changed and the command fell over with a stack.
  const sandboxed = await unwritableData();
  if (sandboxed) return { ok: false, reason: "unwritable", message: UNWRITABLE_SAID(sandboxed) };
  let mounted;
  try {
    mounted = doc.mount?.runtime && !doc.mount.served ? doc.mount : await mountFile(doc.file, { server: null });
  } catch (error) {
    if (!UNWRITABLE_CODES.includes(error.code)) throw error;
    return { ok: false, reason: "unwritable", message: UNWRITABLE_SAID(error.code) };
  }
  if (!mounted || mounted.refused) return { ok: false, reason: mounted?.refused ?? "missing", message: mounted?.message ?? `${doc.file} 没能挂上（${mounted?.refused ?? "missing"}）` };
  try {
    const runtime = await mounted.runtime();
    if (!runtime) return { ok: false, reason: "server", message: "the Gallery server took the file in: run this command again" };
    const [, answer] = await runtime.ask(pathname, asked);
    return answer;
  } catch (error) {
    // A part of it that could not be written after all (one folder of it sealed): one line, never a stack.
    if (!UNWRITABLE_CODES.includes(error.code)) throw error;
    return { ok: false, reason: "unwritable", message: `${UNWRITABLE_SAID(error.code)}。这次可能只做了一部分：用 gallery read 看一眼文件现在的样子` };
  } finally {
    await mounted.close();
    if (doc.mount === mounted) doc.mount = null;
  }
}
