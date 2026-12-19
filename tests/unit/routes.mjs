import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createFileList, stampOf } from "../../src/server/stamps.mjs";

// The stamps the editor's modules and the kit's files are named by (src/server/stamps.mjs). The preview server's own routes
// (src/server/routes.mjs createRoutes) are gone: the app host (src/server/app-routes.mjs, tests/unit/app-host.mjs) and the
// folders' runtimes now hand out files, editor modules, mhchem and the emoji data, a document's page and a custom page's.

// A stamp: the same while nothing changes, another once a file is written (its time and size) or
// taken out; a file added counts once the list is told (the watcher tells it).
{
  const folder = mkdtempSync(path.join(tmpdir(), "stamps-"));
  const file = (name) => path.join(folder, name);
  writeFileSync(file("a.mjs"), "export const a = 1;");
  writeFileSync(file("b.txt"), "not a module");
  const list = createFileList([folder], (name) => name.endsWith(".mjs"));
  assert.deepEqual(await list.files(), [file("a.mjs")], "only the files it keeps");
  const first = await stampOf(await list.files());
  assert.match(first, /^[a-f0-9]{16}$/);
  assert.equal(await stampOf(await list.files()), first, "nothing changed: the same stamp");
  writeFileSync(file("a.mjs"), "export const a = 22;");
  utimesSync(file("a.mjs"), new Date(2020, 0, 1), new Date(2020, 0, 1));
  const written = await stampOf(await list.files());
  assert.notEqual(written, first, "written: another stamp");
  writeFileSync(file("c.mjs"), "export const c = 3;");
  assert.equal(await stampOf(await list.files()), written, "a file added is not listed until the list is told");
  list.changed();
  assert.deepEqual(await list.files(), [file("a.mjs"), file("c.mjs")]);
  rmSync(file("c.mjs"));
  assert.notEqual(await stampOf(await list.files()), written, "a file listed and gone counts as gone");
  rmSync(folder, { recursive: true, force: true });
}

console.log("Checked the stamps of files: the same while nothing changes, another once a file is written or taken out, a file added counting once the list is told.");
