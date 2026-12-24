import { rmSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";

// The environment of a unit test of editing on a local folder (5a-D: the engine-layer unit tests turned from the old
// workspace to folders). Imported first, before anything reaches
// src/shared/paths.mjs or src/shared/gallery-paths.mjs, which compute their paths when asked. Like ./workspace-env.mjs, it keeps
// every test off the user's own: the data folder (GALLERY_DATA_DIR: the registries, every folder's and document's state), the
// asset folder (GALLERY_ASSETS_DIR, ~/.gallery's place), the default folder (GALLERY_DEFAULT_WORKSPACE, 我的文档's) and the
// recycle bin (GALLERY_SYSTEM_TRASH) are folders of one temporary folder, taken away when the test ends. Its helpers import
// Gallery's modules when first called (a static import would run them before the environment above is set).
//   openFolder({ files, root, watch, id, settling, early, ...options })  a local folder (a temporary one holding `files`: { "<relative path>": text };
//                          `options` the runtime's others, recordEdits…; `early(at)` awaited before the folder is read whole)
//                          and its runtime (src/server/folder-runtime.mjs, its edit engines the DocumentService's mount's,
//                          ./document-service.mjs) behind a server of its own: { root, id, runtime, origin, get(route),
//                          post(route, body), idOf(relative), page(docId), file(relative), write(relative, text), close() }
//   galleryText(title, { body, nativeId })  a Gallery document's text (Gallery's starter: src/server/gallery-starter.mjs),
//                          `body` after its header
//   openPage(at, docId)    the page of a document as its engine serves it (in this process: JSDOM), its commits ready:
//                          { document, map, known, host(words), type(words, typed), commit() (through the folder's route) }
//   until(test, ms)        resolves once test() is true (polled), throws after `ms`
if (!process.env.GALLERY_DATA_DIR) {
  const data = path.join(os.tmpdir(), "gallery-unit-data", `${process.pid}-${Date.now().toString(36)}-folders`);
  process.env.GALLERY_DATA_DIR = data;
  process.on("exit", () => {
    try {
      rmSync(data, { recursive: true, force: true });
    } catch {}
  });
}
const DATA = process.env.GALLERY_DATA_DIR;
process.env.GALLERY_ASSETS_DIR ||= path.join(DATA, "assets");
process.env.GALLERY_DEFAULT_WORKSPACE ||= path.join(DATA, "default-folder");
process.env.GALLERY_SYSTEM_TRASH ||= path.join(DATA, "system-trash");
// Where what is installed is looked for (./workspace-env.mjs).
process.env.GALLERY_INSTALLS_HOME ||= path.join(DATA, "installs");
process.env.GALLERY_NO_DEFAULT_HOME ||= "1";
// No welcome tour on a workbench a test opens (src/shared/welcome.mjs).
process.env.GALLERY_NO_WELCOME ||= "1";
process.env.GALLERY_NO_PACKS ||= "1";
process.env.GALLERY_NO_BROWSER ||= "1";
process.env.GALLERY_NO_SYSTEM_OPEN ||= "1"; // as ./workspace-env.mjs: no file manager, editor or browser started
process.env.GALLERY_AGENTS ||= "fake"; // as ./workspace-env.mjs: 发送给 Agent's fake tool alone
process.env.NODE_DISABLE_COMPILE_CACHE ||= "1"; // as ./workspace-env.mjs: no compile cache left in os.tmpdir()
process.env.GALLERY_LANGUAGE = "zh";

export const TOKEN = "f".repeat(32);
const quiet = { warn() {}, info() {}, error() {} };
let folders = 0;

export async function openFolder({ files = {}, root = null, watch = false, id = null, logger = quiet, settling = {}, early = null, ...options } = {}) {
  const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
  const { newFolderId } = await import("../../src/core/ids.mjs");
  root ??= path.join(DATA, "folders-of-tests", `folder-${++folders}`);
  for (const [relative, text] of Object.entries(files)) {
    const file = path.join(root, ...relative.split("/"));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
  }
  await fs.mkdir(root, { recursive: true });
  id ??= `fp-${newFolderId()}`;
  const runtime = createFolderRuntime({ id, root, state: path.join(DATA, "folders", id.slice(3)), data: DATA, watch, token: TOKEN, logger, settling, ...options });
  if (!early) await runtime.ready;
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = error ? 500 : 404; response.end(String(error?.stack ?? "")); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const answer = async (response) => ({ status: response.status, body: await response.json().catch(() => null) });
  const at = {
    root, id, runtime, origin,
    get: (route) => fetch(`${origin}${route}`).then(answer),
    post: (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(answer),
    idOf: (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null,
    page: async (docId) => (await fetch(`${origin}/generated/${docId}.html`)).text(),
    file: (relative) => fs.readFile(path.join(root, ...relative.split("/")), "utf8"),
    // Another program's write (the Agent's): the file written, the runtime told as its watcher would (watch false).
    async write(relative, text) {
      const file = path.join(root, ...relative.split("/"));
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, text);
      if (!watch) await runtime.noticed([relative]);
    },
    async close() {
      server.close();
      await runtime.close();
    },
  };
  if (early) {
    await early(at);
    await runtime.ready;
  }
  return at;
}

export async function galleryText(title, { body = "", nativeId = undefined } = {}) {
  const { galleryStarter } = await import("../../src/server/gallery-starter.mjs");
  const text = await galleryStarter({ title, language: "zh", ...(nativeId ? { nativeId } : {}) });
  return body ? text.replace("</header>", `</header>\n${body}`) : text;
}

export async function openPage(at, docId) {
  const [{ JSDOM }, { instrument }, { createCommits }, { captureLayout, prepareBlock }] = await Promise.all([
    import("jsdom"), import("../../src/editor/source.mjs"), import("../../src/editor/page/commit.mjs"), import("../../src/editor/page/core.mjs"),
  ]);
  await at.page(docId); // served once: a Gallery document detected, its words taken as its page sees them
  const markdown = at.runtime.formatOf(docId) === "markdown";
  const engine = markdown ? at.runtime.edits() : at.runtime.galleryEdits();
  const report = await engine.read(docId);
  const { html, map } = instrument(report.text);
  if (markdown) map.profile = "markdown";
  engine.opened(report.text);
  const { document } = new JSDOM(html).window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  const page = { document, map, known: report.version };
  page.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  page.host = (words) => [...document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes(words));
  // Words `typed` put after `words` in the text node holding them.
  page.type = (words, typed) => {
    const walker = document.createTreeWalker(document.querySelector("main") ?? document.body, 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.data.includes(words)) return void (node.data = node.data.replace(words, words + typed));
    throw new Error(`no words "${words}" on the page`);
  };
  page.commit = async () => {
    const built = page.commits.build();
    if (!built) return null;
    const { status, body } = await at.post("/__gallery/edit/commit", { slug: docId, opening: map.version, known: page.known, ...built.request });
    if (status === 200) {
      page.known = body.version;
      page.commits.apply(built.pending, body);
    }
    return { status, ...body };
  };
  return page;
}

export async function until(test, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await test())) {
    if (Date.now() > end) throw new Error("not by the time given");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

// ---------- the engine units (5a-D-单元: settle, history, changes, write-back, commit, editor on a folder) ----------
// Their pages were an old layout's (a <meta charset> in the head, main.doc-page data-doc-id="demo"); on a folder each is a Gallery
// document, its head declaring the format and its Native ID on the charset's line (its lines numbered as before: a check that
// says a line still says it), main's data-doc-id that Native ID (a first real edit stamps nothing then: 9.5's 6).

/** The Native ID the engine units' pages carry (a fixed one: what a test compares a file with stays as it wrote it). */
export const NATIVE_ID = "5f0c2b8e-3d4a-4e6b-9c1d-2a3b4c5d6e7f";

/** Page `text` (an old layout's: <meta charset="utf-8">, a main) as a Gallery document's (above): its lines as they were. */
export function asGallery(text, { nativeId = NATIVE_ID } = {}) {
  const head = `<meta name="gallery:format" content="1"><meta name="gallery:id" content="${nativeId}">`;
  let out = /<meta charset="utf-8">/i.test(text) ? text.replace(/<meta charset="utf-8">/i, (charset) => `${charset}${head}`) : text.replace(/<head>/i, (open) => `${open}${head}`);
  out = /<main\b[^>]*\sdata-doc-id="[^"]*"/i.test(out) ? out.replace(/(<main\b[^>]*\sdata-doc-id=")[^"]*"/i, `$1${nativeId}"`) : out.replace(/<main\b/i, `<main data-doc-id="${nativeId}"`);
  return out;
}

/**
 * Document `relative` of folder `at` (openFolder's) opened as Gallery opens an .html the first time (its ?present page: whether
 * it is a Gallery document said for sure, ./folder-runtime.mjs detectOpened; no engine takes or reviews it), and its edit engine
 * (the Gallery HTML one, a Markdown file's the folder's): { id, file, engine, state (where its state is kept: statePaths) }.
 */
export async function openedDoc(at, relative) {
  const { statePaths } = await import("../../src/core/documents/state.mjs");
  const id = at.idOf(relative);
  if (!id) throw new Error(`no document ${relative} in ${at.root}`);
  const response = await fetch(`${at.origin}/generated/${id}.html?present`);
  await response.arrayBuffer();
  const markdown = at.runtime.formatOf(id) === "markdown";
  if (!markdown && at.runtime.formatOf(id) !== "gallery-html") throw new Error(`${relative} is no Gallery document (${at.runtime.formatOf(id)}): its head declares none, or its main is no doc-page`);
  return { id, file: path.join(at.root, ...relative.split("/")), engine: markdown ? at.runtime.edits() : at.runtime.galleryEdits(), state: statePaths(DATA, id) };
}

/**
 * The process's DocumentService of the tests' data folder (src/server/document-service.mjs sharedDocumentService) as a folder's
 * runtime is given it (openFolder({ documents })), with what a test asks of it that the runtime passes none of: its mounts'
 * edit engines made with `engine` besides the runtime's options (an engine's knobs: listBudget, ids, removedLimits, log; a
 * function of the runtime's options, or an object), and each whole text its mounts write put by `writeText(file, text,
 * { expect }, write)` where given (the binding's hook, ./document-service.mjs mount; `write()` the default write: an Agent's
 * write landing right before the service replaces the file).
 */
export async function documentsWith({ engine = {}, writeText = null } = {}) {
  const [{ sharedDocumentService }, { writeWhole }] = await Promise.all([import("../../src/server/document-service.mjs"), import("../../src/server/document-writes.mjs")]);
  const real = sharedDocumentService({ data: DATA });
  return {
    ...real,
    mount(binding) {
      const written = writeText && ((file, text, options) => writeText(file, text, options, () => (binding.writeText ? binding.writeText(file, text, options) : writeWhole(file, text, { ...options, tmp: binding.tmp ?? null }))));
      const handle = real.mount(written ? { ...binding, writeText: written } : binding);
      const made = handle.engine;
      handle.engine = (options = {}) => made({ ...options, ...(typeof engine === "function" ? engine(options) : engine) });
      return handle;
    },
  };
}
