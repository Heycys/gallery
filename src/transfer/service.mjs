import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { sendJson } from "../shared/http.mjs";
import { saying } from "../shared/i18n/index.mjs";
import { IMPORT_LIMIT } from "../shared/import-types.mjs";
import { uploadStore } from "./uploads.mjs";

// The workbench's 导入 upload (docs/workbench.md, "Import and export"), at /__gallery/transfer/upload of the app host
// (src/server/app-routes.mjs). Every request is checked as a save is (src/editor/service.mjs check: the exact Host and
// Origin, the token); answers are { ok, … } or { ok: false, reason, message } (a message with parts filled in carries its
// text and values too: shared/i18n said()).
//   POST upload?name=<name>        a file to import, its bytes as the body (application/octet-stream,
//                                  5 GB at most; <name> its file's name, or its path in a folder dropped
//                                  or chosen, "/" between the parts: each at most 255 characters, the
//                                  whole at most 1024): kept in a folder of this server's own in the system's
//                                  temporary one until imported (or an hour); answers { id }. The
//                                  folder goes with what is left in it when the server stops (close())
// What it was uploaded for is a folder's runtime's (src/server/folder-runtime.mjs: /~fp-<folder id>/__gallery/folder/import
// takes the file by its id, ./uploads.mjs takeUploads; its export, its Markdown and a block's picture are its own routes too,
// /~fp-<folder id>/__gallery/transfer/*). 5a-G: the old workspace's export, Markdown, picture and import routes went with it.

const HOUR = 60 * 60 * 1000;
// The uploads' folders of this process's servers: each removed by its service's close(), and those
// left when the process ends however it ends (an exit with no stop) removed then.
const uploadFolders = new Set();
let exitHook = false;
const keepUploadFolder = (folder) => {
  uploadFolders.add(folder);
  if (exitHook) return;
  exitHook = true;
  process.once("exit", () => {
    for (const each of uploadFolders) {
      try {
        fs.rmSync(each, { recursive: true, force: true });
      } catch {}
    }
  });
};

/**
 * The upload of the workbench's 导入: { handle(request, response, name), close() }. `edits`: what the request checks go by
 * (its token: src/server/request-check.mjs).
 */
export function createTransferService({ edits }) {
  // The uploads' folder: one of this server's own (a fixed name in a /tmp shared by the users of a
  // machine would be the first user's), made with the first upload.
  let uploadsFolder = null;
  const uploadsDirectory = () => (uploadsFolder ??= fs.promises.mkdtemp(path.join(os.tmpdir(), "gallery-uploads-")).then((folder) => {
    keepUploadFolder(folder);
    return folder;
  }));
  const uploads = uploadStore(); // id -> { file, name, at }: this service's in the process's store (./uploads.mjs), any one's read by its id
  const failure = (status, reason, message) => [status, { ok: false, reason, ...saying(message) }];

  // A request from a page of this server whose body is a file: the checks of edits.check but its JSON.
  function checkUpload(request) {
    if (request.method !== "POST") return [405, { ok: false, reason: "method" }];
    const host = request.headers.host ?? "";
    const port = request.socket.localPort;
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return [403, { ok: false, reason: "host" }];
    if (request.headers.origin !== `http://${host}`) return [403, { ok: false, reason: "origin" }];
    if (request.headers["x-gallery-token"] !== edits.token) return [403, { ok: false, reason: "token" }];
    if (!/^application\/octet-stream\b/i.test(request.headers["content-type"] ?? "")) return [415, { ok: false, reason: "type" }];
    if (Number(request.headers["content-length"] ?? 0) > IMPORT_LIMIT) return failure(413, "size", "文件太大（最多 5GB）");
    return null;
  }

  // Uploads not imported within the hour, gone.
  async function sweep() {
    for (const [id, upload] of uploads) {
      if (Date.now() - upload.at < HOUR) continue;
      uploads.delete(id);
      await fs.promises.rm(upload.file, { force: true }).catch(() => {});
    }
  }

  async function upload(request, response) {
    const refused = checkUpload(request);
    if (refused) {
      request.resume();
      return sendJson(response, ...refused);
    }
    const name = new URL(request.url, "http://localhost").searchParams.get("name")?.replace(/[\u0000-\u001f]/g, "").trim() ?? "";
    if (!name || name.length > 1024 || name.split("/").some((part) => part.length > 255)) {
      request.resume();
      return sendJson(response, ...failure(400, "name", "文件名不对"));
    }
    await sweep();
    const id = `u-${randomBytes(8).toString("hex")}`;
    const file = path.join(await uploadsDirectory(), id);
    let size = 0;
    const limit = new Transform({
      transform(chunk, _encoding, done) {
        size += chunk.length;
        done(size > IMPORT_LIMIT ? Object.assign(new Error("too-large"), { reason: "size" }) : null, chunk);
      },
    });
    try {
      await pipeline(request, limit, fs.createWriteStream(file));
    } catch (error) {
      await fs.promises.rm(file, { force: true }).catch(() => {});
      if (error.reason === "size") return sendJson(response, ...failure(413, "size", "文件太大（最多 5GB）"));
      return sendJson(response, ...failure(400, "body", "文件没有传完"));
    }
    uploads.set(id, { file, name, at: Date.now() });
    return sendJson(response, 200, { ok: true, id });
  }

  const ROUTES = { upload };

  /** Answer /__gallery/transfer/<name> (upload alone). */
  function handle(request, response, name) {
    if (!Object.hasOwn(ROUTES, name)) return sendJson(response, 404, { ok: false, reason: "unknown" });
    return ROUTES[name](request, response).catch((error) => {
      if (!response.headersSent) sendJson(response, ...failure(500, "transfer", error));
    });
  }

  /** The uploads' folder removed with what is left in it (the server stopping): made again by the next upload. */
  async function close() {
    const made = uploadsFolder;
    uploadsFolder = null;
    uploads.clear();
    const folder = await made?.catch(() => null);
    if (!folder) return;
    uploadFolders.delete(folder);
    await fs.promises.rm(folder, { recursive: true, force: true }).catch(() => {});
  }

  return { handle, close };
}
