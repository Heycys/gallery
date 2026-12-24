import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileLink, fullAddress, hashAddress, projectHash, splitDocumentHash } from "../../src/shared/page-address.mjs";
import { expandFolderLink, folderPageIndex, pageId, pageLink, projectLink, shortFolderLink, shortPageId } from "../../src/shared/page-links.mjs";
import { createFileRegistry } from "../../src/server/file-registry.mjs";
import { openRegistryStoreSync } from "../../src/server/registry-store.mjs";
import { createFolderIndex } from "../../src/server/folder-index.mjs";
import { chipKey } from "../../src/render/page-chips.mjs";

// A local folder's document's addresses (5a-L, docs/workbench.md "A document's addresses"): its link in a workbench's address
// (#~fp-<folder id>/<its file's name's words>-<page id>[/<block id>]), read against a list of such links; the link its file writes
// (a path from its folder, the list's `href`); and the folder's search reading its page blocks as its page draws them.

const FOLDER = `fp-${"abcdefgh".repeat(3)}ab`; // fp- and a folder id: 26 base32 characters (src/core/ids.mjs)
const OTHER = `fp-${"zyxwvuts".repeat(3)}zy`;
const plan = "abcdefghijklmnopqrstuvwxyz"; // file ids, the same shape
const notes = "zyxwvutsrqponmlkjihgfedcba";

// ---------- the workbench's address ----------
assert.equal(projectLink(FOLDER, { slug: plan, name: "计划.html" }), `~${FOLDER}/${pageLink({ slug: plan, title: "计划" })}`, "by its file's name, its extension off");
assert.equal(projectLink(FOLDER, { slug: plan, name: "a.b.md" }), `~${FOLDER}/${pageLink({ slug: plan, title: "a.b" })}`, "its last extension alone");
assert.equal(projectLink(FOLDER, { slug: plan }), `~${FOLDER}/${pageId(plan)}`, "no name: its page id alone");
assert.deepEqual(projectHash(`~${FOLDER}/计划-${pageId(plan)}/blockaaa`), { project: FOLDER, name: `计划-${pageId(plan)}`, block: "blockaaa" });
assert.equal(projectHash(`计划-${pageId(plan)}`), null, "a link of the old layout is none of a project's");

const links = new Map([[plan, projectLink(FOLDER, { slug: plan, name: "计划.html" })], [notes, projectLink(OTHER, { slug: notes, name: "notes.md" })]]);
assert.deepEqual(hashAddress(`~${FOLDER}/计划-${pageId(plan)}`, links), { slug: plan, block: null }, "a folder's document by its whole link");
assert.deepEqual(hashAddress(`~${FOLDER}/计划-${pageId(plan)}/blockaaa`, links), { slug: plan, block: "blockaaa" }, "and its block");
assert.deepEqual(hashAddress(`~${FOLDER}/别的词-${pageId(plan)}`, links), { slug: plan, block: null }, "by its page id, whatever words (a renamed file's old address)");
assert.deepEqual(hashAddress(`~${OTHER}/notes-${pageId(notes)}/x1234567`, links), { slug: notes, block: "x1234567" }, "another folder's, by its own prefix");
assert.equal(hashAddress(`~${OTHER}/计划-${pageId(plan)}`, links), null, "never in another folder's name");
assert.deepEqual(hashAddress(`计划-${pageId(plan)}`, links), { slug: plan, block: null }, "an unqualified page id in a folder list");
assert.equal(hashAddress(`~${FOLDER}/计划-${pageId(plan)}`, new Map([[plan, pageLink({ slug: plan, title: "计划" })]])), null, "nor a whole link one of the old layout's");
assert.equal(fullAddress("http://127.0.0.1:8080", { slug: plan, block: "blockaaa" }, links), `http://127.0.0.1:8080/#计划-${pageId(plan)}/blockaaa`, "复制块链接's address");
const short = `计划-${pageId(plan)}`;
const previous = `计划-abcdefgh${pageId(plan)}`;
const index = folderPageIndex([[FOLDER, plan], [OTHER, notes]]);
assert.equal(shortPageId(short), pageId(plan));
assert.equal(shortPageId(previous), null);
assert.equal(shortPageId(`~ws-123456/${short}`), null);
assert.deepEqual(hashAddress(previous + "/blockaaa", links), { slug: plan, block: "blockaaa" });
assert.equal(hashAddress(short, new Map([...links, ["doc-" + pageId(plan), short]])), null, "a workspace id and a folder id must not compete");
for (const hash of [short, previous, links.get(plan), `~${FOLDER}/${plan}`]) {
  assert.deepEqual(splitDocumentHash(hash + "?view=source&line=4-7"), { hash, face: "source", line: { line: 4, endLine: 7 } });
  assert.deepEqual(splitDocumentHash(hash + "?view=raw&line=6-2"), { hash, face: "raw", line: { line: 6, endLine: 6 } });
  assert.deepEqual(splitDocumentHash(hash + "?line=0"), { hash, face: null, line: null });
  assert.deepEqual(splitDocumentHash(hash + "?at='成本 & 费用'!C3"), { hash, face: null, line: { at: "'成本 & 费用'!C3" } });
  assert.deepEqual(splitDocumentHash(hash + "/recblock/r1"), { hash: hash + "/recblock/r1", face: null, line: null });
}
assert.deepEqual(hashAddress(short + "/blockaaa", links), { slug: plan, block: "blockaaa" });
assert.deepEqual(hashAddress(short.replace("计划", "旧名"), links), { slug: plan, block: null });
assert.equal(expandFolderLink(short + "?view=source", [FOLDER], index.resolve), links.get(plan) + "?view=source");
assert.equal(expandFolderLink(previous + "?view=source", [FOLDER]), links.get(plan) + "?view=source");
assert.equal(shortFolderLink(projectLink(FOLDER, { slug: plan }), [FOLDER]), pageId(plan));
const collision = [FOLDER, FOLDER.slice(0, -1) + "y"];
assert.equal(shortFolderLink(links.get(plan), collision), links.get(plan), "without a complete registry, ambiguous prefixes keep the long form");
assert.equal(shortFolderLink(links.get(plan), collision, {}), short, "a confirmed unique page id needs no prefix");
assert.equal(shortFolderLink(links.get(plan), [OTHER], {}), links.get(plan), "an unregistered folder keeps its full address");
assert.equal(expandFolderLink(previous, collision), previous, "no guessing between folders");
assert.equal(expandFolderLink(previous, [OTHER]), previous, "a missing folder does not redirect to another project");
assert.deepEqual(hashAddress(short + "/recblock/r1", links), { slug: plan, block: "recblock/r1" }, "a copied record link preserves its whole place");
const collidingLinks = new Map([[plan, links.get(plan)], [notes, projectLink(collision[1], { slug: notes })]]);
assert.equal(hashAddress(previous, collidingLinks), null, "a prefix never picks the first of two possible folders");
assert.equal(fullAddress("http://127.0.0.1:8080", { slug: plan }, collidingLinks), "http://127.0.0.1:8080/#" + links.get(plan));
collidingLinks.pageConflicts = {};
assert.equal(fullAddress("", { slug: plan }, collidingLinks), "/#" + short, "a verified page id stays short even when folder prefixes meet");
assert.equal(hashAddress(previous, collidingLinks), null, "a previous sixteen-character link still requires a unique prefix");
for (const suffix of ["", "/blockaaa", "/recblock/r1", "?view=source", "?view=raw", "?line=40-45"]) {
  const link = projectLink(FOLDER, { slug: plan, name: "Z-计划 📌 2.html" }) + suffix;
  const compact = shortFolderLink(link, [OTHER, FOLDER, FOLDER]);
  assert.equal(compact, "Z-计划-2-" + pageId(plan) + suffix);
  assert.equal(expandFolderLink(compact, [FOLDER, OTHER], index.resolve), link);
}

// Two real file ids sharing one page id (file-registry.mjs, L7).
const [one, two] = ["ncw2l4a2iwhoj3exls4v5dgai4", "khulvqfgfr5lh22zyhcmiaaqne"];
const ambiguous = pageId(one);
assert.equal(ambiguous, pageId(two));
const collisionLinks = (folder) => new Map([[one, projectLink(FOLDER, { slug: one, name: "一.md" })], [two, projectLink(folder, { slug: two })]]);
const across = collisionLinks(OTHER);
const together = collisionLinks(FOLDER);
assert.equal(hashAddress("一-" + ambiguous, across), null);
assert.equal(fullAddress("", { slug: one }, across), "/#一-abcdefgh" + ambiguous);
assert.deepEqual(hashAddress("一-abcdefgh" + ambiguous, across), { slug: one, block: null });
assert.equal(hashAddress("一-abcdefgh" + ambiguous, together), null);
assert.equal(hashAddress(together.get(one), together), null);
assert.equal(fullAddress("", { slug: one, block: "b" }, together), `/#~${FOLDER}/${one}/b`);
assert.deepEqual(hashAddress(`~${FOLDER}/${two}/b`, together), { slug: two, block: "b" });
const partial = new Map([[one, across.get(one)]]);
partial.pageConflicts = { [ambiguous]: [FOLDER, OTHER] };
assert.equal(hashAddress("一-" + ambiguous, partial), null, "an unlisted document is still a collision");
assert.equal(fullAddress("", { slug: one }, partial), "/#一-abcdefgh" + ambiguous);
partial.folderIds = collision;
assert.equal(fullAddress("", { slug: one }, partial), "/#" + across.get(one), "a repeated page id and a repeated prefix need the full address");
partial.pageConflicts = { [ambiguous]: [FOLDER, FOLDER] };
assert.equal(hashAddress("一-abcdefgh" + ambiguous, partial), null, "neither prefix nor title selects one of two files in the same folder");
assert.equal(fullAddress("", { slug: one }, partial), `/#~${FOLDER}/${one}`);

// ---------- the link its file writes ----------
assert.equal(fileLink({ slug: plan, href: "../计划/计划.html" }, notes), "../计划/计划.html", "a folder's document by its path");
assert.equal(fileLink({ slug: plan, href: "../计划/计划.html#old", block: "blockaaa" }, notes), "../计划/计划.html#blockaaa", "its block after it, in place of any");
assert.equal(fileLink({ slug: plan, href: "计划.html", block: "blockaaa" }, plan), "#blockaaa", "a block of this page: #<block id>");
assert.equal(fileLink({ slug: "weekly", block: "blockaaa" }, "other"), "../weekly/doc.html#blockaaa", "an old workspace's as it was");

// ---------- the folder's search: page blocks by the titles they show ----------
const root = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-addresses-"));
try {
  const data = path.join(root, "data");
  const registry = createFileRegistry({ data, rootOf: () => root });
  await registry.register({ folderId: FOLDER.slice(3), relativePath: "nested/one.md", fileId: one, explicit: true });
  assert.equal(registry.pageAddresses([FOLDER, OTHER]).resolve(ambiguous), `~${FOLDER}/${one}`);
  await registry.register({ folderId: OTHER.slice(3), relativePath: "two.md", fileId: two });
  assert.equal(registry.pageAddresses([FOLDER, OTHER]).resolve(ambiguous), null, "a new collision invalidates the index");
  await registry.register({ relativePath: path.join(root, "loose.md"), fileId: notes });
  await registry.close();
  const cold = createFileRegistry({ data, rootOf: () => assert.fail("resolving a page id never needs a folder's path") });
  const known = cold.pageAddresses([FOLDER, OTHER]);
  assert.equal(known.resolve(pageId(notes)), `~fp-${notes}/${notes}`, "loose file");
  assert.deepEqual(known.conflicts[ambiguous], [FOLDER, OTHER], "both folders participate before any sidebar listing");
  assert.equal(cold.pageAddresses([FOLDER]).resolve(ambiguous), `~${FOLDER}/${one}`, "an unregistered folder does not take the id");
  await cold.close();

  // A folder whose records cannot be read must not break another folder or claim its id is unique.
  const unreadable = "fp-" + "b".repeat(26);
  let broken = true;
  const open = (options) => {
    const store = openRegistryStoreSync(options);
    return Object.create(store, { read: { value: (shard) => (broken && shard === unreadable.slice(3) ? assert.fail("a disk that does not read") : store.read(shard)) } });
  };
  const retry = createFileRegistry({ data, rootOf: () => assert.fail("no folder scan"), logger: { warn() {} }, open });
  const partialIndex = retry.pageAddresses([FOLDER, unreadable]);
  assert.equal(partialIndex.conflicts, null);
  assert.equal(partialIndex.resolve(ambiguous), null);
  const isolated = new Map([[one, across.get(one)]]);
  isolated.pageConflicts = partialIndex.conflicts;
  assert.equal(fullAddress("", { slug: one, block: "b" }, isolated), `/#~${FOLDER}/${one}/b`);
  assert.equal(hashAddress("一-" + ambiguous, isolated), null);
  assert.deepEqual(hashAddress(`~${FOLDER}/${one}/b`, isolated), { slug: one, block: "b" });
  broken = false;
  assert.equal(retry.pageAddresses([FOLDER, unreadable]).resolve(ambiguous), `~${FOLDER}/${one}`, "short links recover once the records read");
  await retry.close();
  const docs = [
    { id: "f-a", path: "a.html", format: "gallery-html" },
    { id: "f-b", path: "b.html", format: "gallery-html" },
  ];
  const page = (title, body) => `<!doctype html><html><head><title>${title}</title></head><body><main class="doc-page"><header class="doc-header"><h1 class="doc-title">${title}</h1></header>${body}</main></body></html>`;
  const write = (docId, text) => fs.writeFile(path.join(root, docs.find((doc) => doc.id === docId).path), text);
  await write("f-a", page("起点", `<p>这里有 <a class="doc-link-mention" href="b.html"><span class="doc-link-mention-icon"></span>文件里的词</a> 和后面</p><p>普通的段落</p>`));
  await write("f-b", page("目标页", "<p>目标的正文</p>"));
  const store = { list: () => docs, fileOf: (docId) => path.join(root, docs.find((doc) => doc.id === docId)?.path ?? "none"), write: (file, text) => fs.writeFile(file, text) };
  // What the runtime says each page block names (folder-runtime.mjs): the title of the document, as the file says it now.
  let drawn = 0;
  const targets = async (links, doc) => {
    drawn += 1;
    assert.equal(doc.id, "f-a");
    const title = /<h1 class="doc-title">([^<]*)</.exec(await fs.readFile(path.join(root, "b.html"), "utf8"))[1];
    return Object.fromEntries(links.map(({ href, target }) => [chipKey(href, target), { title }]));
  };
  const index = createFolderIndex({ store, file: path.join(root, "index.db"), options: (doc) => ({ doc: doc.id }), targets, logger: { warn() {} } });
  const found = async (words) => {
    for (let tries = 0; tries < 100; tries += 1) {
      const answer = await index.search(words, { wait: 200 });
      if (!answer.pending) return answer.results.filter(({ count }) => count > 0).map(({ doc }) => doc.id);
    }
    throw new Error("the index never finished");
  };
  assert.deepEqual(await found("目标页"), ["f-a"], "a page block found by the title it shows (b's own title is its title, not a line)");
  assert.deepEqual(await found("文件里的词"), [], "never by the words its file writes in it");
  assert.deepEqual(await found("普通的段落"), ["f-a"], "the rest of the page as ever");
  assert.equal(drawn, 1, "drawn once, a document with no page block not at all");
  await write("f-b", page("改过的标题", "<p>目标的正文</p>"));
  index.touch("f-b");
  assert.deepEqual(await found("改过的标题"), ["f-a"], "b's title changed: a read again, its own file unchanged");
  assert.deepEqual(await found("目标页"), [], "and no longer by the old");
  assert.equal(drawn, 2);
  await write("f-b", page("改过的标题", "<p>只改了正文</p>"));
  index.touch("f-b");
  await found("只改了正文");
  assert.equal(drawn, 2, "b changed but not its title: a not read again");
  await index.close();
} finally {
  await fs.rm(root, { recursive: true, force: true });
}

console.log("folder addresses: ok");
