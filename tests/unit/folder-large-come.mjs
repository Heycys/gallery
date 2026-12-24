import { openFolder, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// A large folder come in a folder Gallery watches (0.5.4; docs/folders.md "Bursts"): copied in, or renamed by another program. Only its first folders
// are read in the batch that tells of it, the rest in the background: the news of other files is told meanwhile, nobody is told that the
// documents of a folder renamed are gone, and once it is read each is the document it was; those really gone are given up then.

const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
const { readLevel } = await import("../../src/server/folder-scan.mjs");
const files = Object.fromEntries([...Array.from({ length: 60 }, (_, at) => [`big/${at % 4}/s-${at}/note-${at}.md`, `# Note ${at}\n`]), ["gone/x/y.md", "# y\n"], ["a.md", "# a\n"]]);
let held = null; // the background's reads wait for it
const at = await openFolder({
  files, looks: { quiet: 20, times: 1, most: 1000, folders: 6 },
  read: async (...given) => {
    await held?.promise;
    return readLevel(...given);
  },
});
const registry = await sharedFileRegistry(process.env.GALLERY_DATA_DIR);
const stateOf = (docId) => registry.get(docId)?.state;
const at60 = (dir) => Array.from({ length: 60 }, (_, each) => at.idOf(`${dir}/${each % 4}/s-${each}/note-${each}.md`));
const move = (from, to) => fs.rename(path.join(at.root, from), path.join(at.root, to));
const news = [];
const ids = at60("big");
const listening = http.get(`${at.origin}/__gallery/events?slug=${ids[59]}`, (response) => {
  response.setEncoding("utf8");
  response.on("data", (chunk) => news.push(chunk));
  response.on("error", () => {});
});
listening.on("error", () => {});
try {
  assert.equal(ids.filter(Boolean).length, 60);
  await at.page(ids[59]);
  await sleep(100);
  news.length = 0;

  // Renamed, and another one deleted in the same batch: while the rest of it is read, the next batch is not held.
  held = Promise.withResolvers();
  const y = at.idOf("gone/x/y.md");
  await move("big", "renamed");
  await fs.rm(path.join(at.root, "gone"), { recursive: true });
  await at.runtime.noticed(["big", "renamed", "gone"]);
  await at.write("b.md", "# b\n");
  await at.runtime.noticed(["b.md"]);
  assert.ok(at.idOf("b.md"), "a file made meanwhile is listed");
  // (Told of twice, as Windows tells of a folder that went.)
  await at.runtime.noticed(["big", "gone"]);
  assert.deepEqual([...new Set(ids.map(stateOf))], ["present"], "none of them given up while it is read");
  assert.equal(stateOf(y), "present");
  assert.ok(!news.join("").includes("missing"), "the page open is not told that its file is gone");
  const records = registry.records(at.id.slice(3)).length;
  held.resolve();
  await at.runtime.looked();
  assert.deepEqual(at60("renamed"), ids, "each the document it was");
  assert.equal(stateOf(y), "missing", "given up now");
  assert.equal(at.runtime.store().list().filter((doc) => doc.path.startsWith("big/")).length, 0);
  assert.equal(registry.records(at.id.slice(3)).length, records, "no other document made of any");

  // Copied in: listed once it is read, the first ones at once.
  held = Promise.withResolvers();
  await fs.cp(path.join(at.root, "renamed"), path.join(at.root, "copy"), { recursive: true });
  await at.runtime.noticed(["copy"]);
  const first = at60("copy").filter(Boolean).length;
  assert.ok(first < 60, `not all of it in its batch (${first})`);
  held.resolve();
  await until(() => at60("copy").every(Boolean));
  assert.deepEqual([at60("renamed"), at60("copy").filter((id) => ids.includes(id))], [ids, []], "the copies are documents of their own");

  // A folder known already, named again: read whole in its batch, nothing of it off the tree meanwhile.
  held = Promise.withResolvers();
  await at.runtime.noticed(["renamed"]);
  assert.deepEqual(at60("renamed"), ids);
  held.resolve();
} finally {
  held?.resolve();
  listening.destroy();
  await at.close();
}

console.log("folder-large-come.mjs passed");
