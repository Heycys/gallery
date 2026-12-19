// Usage: node --max-old-space-size=2048 tests/probes/markdown-written-window.mjs [read|noread]
//
// The --markdown fuzz's seed 6 (the 0.5.0 gate; docs/testing.md "Known failures"), made
// certain: a commit's write of a Markdown file lands (a paragraph the page made by Enter, `r14x`), someone else writes the
// file right after it (a word added to another line, that paragraph kept byte for byte), and the file is read as the file
// (the service's read(): a watcher's readTaken, a page's request, the activity record) before that commit's write is
// answered. Before written-window (2026-12-13) the write was told made (editor/formats.mjs `written`) only after the
// DocumentService's stat and lock release, and with `read` (the default) the page's next commit of words typed in that
// paragraph (`r15x`) was refused as missing while the file held `r14x`, the fuzz's card saying it was deleted outside;
// `noread` (no read in that window): applied. Now told the moment the file lands (`landed`): applied both ways (unit
// folder-edit, "a commit's write in place"). Writes nothing outside a temporary folder; not part of kit:check.
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const [mode = "read"] = process.argv.slice(2);
const worktree = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const at = (file) => pathToFileURL(path.join(worktree, file)).href;
const { removedAtExit } = await import(at("tests/unit/workspace-env.mjs"));
const { JSDOM } = await import(pathToFileURL(path.join(worktree, "node_modules", "jsdom", "lib", "api.js")).href);
const { createCommits } = await import(at("src/editor/page/commit.mjs"));
const { captureLayout, prepareBlock, splitBlock } = await import(at("src/editor/page/core.mjs"));
const { markdownFormat } = await import(at("src/editor/formats.mjs"));
const { makePlace } = await import(at("src/core/documents/place.mjs"));
const { sharedDocumentService } = await import(at("src/server/document-service.mjs"));
const { instrument } = await import(at("src/editor/source.mjs"));
const { editProperties, put, view } = await import(at("src/formats/markdown/index.mjs"));
const { normalForm } = await import(at("src/formats/markdown/inline.mjs"));
const { writeAtomic } = await import(at("src/shared/files.mjs"));

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-seed6-probe-")));
const TOKEN = "a".repeat(32);
const NOTE = "# 随机笔记\n\n段10 香蕉和梨子，还有葡萄。 r13x\n\n段11 柠檬和西瓜，还有香蕉。\n\n- 段6 葡萄和桃子，还有柠檬\n- 段7 桃子和橙子，还有桃子\n";

const folder = path.join(temporary, "note");
await fs.mkdir(folder, { recursive: true });
const target = path.join(folder, "a.md");
await fs.writeFile(target, NOTE);
let afterFile = null; // run once right after the next write of the file, before the write is answered
const format = markdownFormat({
  adapter: { view, put, normalForm, properties: editProperties },
  optionsOf: (slug) => (slug === "doc-aaaaaaaa" ? { doc: slug, name: "a.md" } : null),
  idsDirectory: path.join(temporary, "state", "ids"),
  write: (to, written, options) => writeAtomic(to, written, options),
});
const store = {
  valid: (slug) => slug === "doc-aaaaaaaa",
  fileOf: (slug) => (slug === "doc-aaaaaaaa" ? target : null),
  idOf: (to) => (path.resolve(to) === path.resolve(target) ? "doc-aaaaaaaa" : null),
  isSource: (to) => path.resolve(to) === path.resolve(target),
  bornOf: async () => 0,
  read: (to) => fs.readFile(to, "utf8").catch(() => null),
  write: async (to, written, options) => {
    const done = await writeAtomic(to, written, options);
    const then = afterFile;
    afterFile = null;
    await then?.();
    return done;
  },
  folderOf: () => path.join(temporary, "state"),
};
const mount = sharedDocumentService().mount({
  id: "seed6probe",
  kind: "folder",
  placeOf: (slug) => (store.valid(slug) ? makePlace({ fileId: slug, folderId: null, sourcePath: target, baseDir: folder, resourceRoot: folder, locationRevision: createHash("sha256").update(target).digest("hex").slice(0, 16) }) : null),
  allowed: (file) => store.isSource(file),
  writeText: (to, written, options) => store.write(to, written, options),
  formatOf: () => "markdown",
  grant: () => folder,
});
const service = mount.engine({ token: TOKEN, stateDirectory: path.join(temporary, "state"), format, store });
const slug = "doc-aaaaaaaa";

// The page (tests/unit/folder-edit.mjs opened()).
const report = await service.read(slug);
const { html, map } = instrument(report.text);
map.profile = "markdown";
service.opened(report.text);
const { document } = new JSDOM(html).window;
const baselines = new Map();
for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
let layout = captureLayout(document, map);
const page = { known: report.version };
page.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
page.commit = async () => {
  const built = page.commits.build();
  if (!built) return null;
  const [status, receipt] = await service.handleCommit({ slug, opening: map.version, known: page.known, ...built.request }, Date.now() + 10000);
  if (status !== 200) throw new Error(JSON.stringify(receipt));
  page.known = receipt.version;
  page.commits.apply(built.pending, receipt);
  return receipt;
};
const host = (words) => [...document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes(words));

// Enter at the end of 段10's paragraph, r14x typed in the new one: commit A.
const ten = host("段10");
const range = document.createRange();
range.setStart(ten.firstChild, ten.firstChild.data.length);
const made = splitBlock(ten, range);
made.textContent = "r14x";
let outsideText = null;
afterFile = async () => {
  // Someone else's write right after A's: 段6's line given a word, r14x's paragraph as A wrote it.
  const now = await fs.readFile(target, "utf8");
  outsideText = now.replace("- 段6 葡萄和桃子，还有柠檬", "- 段6 葡萄和桃子，还有柠檬 e2y");
  await fs.writeFile(target, outsideText);
  if (mode === "read") await service.read(slug); // the file read as the file meanwhile (a watcher's readTaken, a page's request)
};
const first = await page.commit();
console.log(`A: ${JSON.stringify({ wrote: first.wrote, texts: first.texts, units: first.units })}`);
console.log(`file after the outside write: ${JSON.stringify(await fs.readFile(target, "utf8"))}`);
const madeId = made.closest("[data-block-id]")?.getAttribute("data-block-id") ?? made.getAttribute("data-block-id");
const shown = new JSDOM((await service.read(slug)).text).window.document;
const fileIdOf = (words) => [...shown.querySelectorAll("[data-block-id]")].find((node) => node.textContent.trim() === words)?.getAttribute("data-block-id") ?? null;
console.log(`r14x's id: the page's ${madeId}, the file's view ${fileIdOf("r14x")}`);
// r15x typed in it: commit B.
made.textContent = "r14x r15x";
const second = await page.commit();
console.log(`B: ${JSON.stringify({ wrote: second?.wrote, texts: second?.texts })}`);
console.log(`file at the end: ${JSON.stringify(await fs.readFile(target, "utf8"))}`);
await service.drain();
const missing = (second?.texts ?? []).some((entry) => entry.reason === "missing");
console.log(missing ? "REPRODUCED: B refused as missing while the file holds r14x" : "not reproduced: B applied");
process.exit(missing ? 1 : 0);
