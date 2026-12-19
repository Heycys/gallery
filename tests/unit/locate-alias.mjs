import { openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Another spelling of a name the disk takes, given to the ways a file is opened by its path (docs/folders.md "Opened by path"): on
// Windows an 8.3 short name (MEETIN~1.MD for meeting-notes-long.md, GIT~1 for .git) and an NTFS stream (note.md::$DATA is note.md,
// .git::$INDEX_ALLOCATION the folder .git; note.md:secret a stream of its own). The system may hand the desktop app such a path
// (docs/desktop.md "Opening a file"), and an Agent may write one. Each way:
//   1. POST /__gallery/folder/locate (src/server/folder-runtime.mjs locateFile): an alias of a file's own name is that file, by its
//      own names (the record its long name has, never a second one with its own history and notes); .git's file by the short name
//      .git's (its facts `unlisted: "vcs"`, read only), never a document that writes into the version store; a stream of its own
//      (note.md:secret) is no file of the folder: 404, nothing registered;
//   2. gallery open's path (src/cli/gallery-file.mjs galleryFileNamed): the file by its real names, its folder's relative path the
//      long one, a loose file's too.
// Only the aliases this disk takes are tried (it says which): a volume with 8.3 names off takes none of the short ones.


// Run by tests/unit/run.mjs with the others in one process: never process.exit here.
if (process.platform === "win32") await aliases();
else console.log("locate-alias: skipped (Windows' short names and streams)");

async function aliases() {
  const { addFolder, forgetFolder } = await import("../../src/shared/folders.mjs");
  const { galleryFileNamed } = await import("../../src/cli/gallery-file.mjs");

  // Outside the data folder (a folder in it is Gallery's own, never added: folders.mjs internalPlace), on the system's disk, where
  // short names are made unless turned off.
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-locate-alias-")));
  process.on("exit", () => {
    try {
      rmSync(base, { recursive: true, force: true });
    } catch {}
  });
  const root = path.join(base, "folder");
  const files = {
    "meeting-notes-long.md": "# 会议记录\n\n长名字的文件。\n",
    "docs/plan-of-the-week.md": "# 这周的计划\n",
    ".git/note.md": "# 版本库里的\n",
    ".git/HEAD": "ref: refs/heads/main\n",
  };
  const at = await openFolder({ root, files });
  const at_ = (relative) => path.join(root, ...relative.split("/"));
  const same = async (alias, name) => (await fs.realpath(at_(alias)).catch(() => null)) === (await fs.realpath(at_(name)));

  try {
    const aliases = [
      ["MEETIN~1.MD", "meeting-notes-long.md"],
      ["meeting-notes-long.md::$DATA", "meeting-notes-long.md"],
      ["docs/PLAN-O~1.MD", "docs/plan-of-the-week.md"],
      ["GIT~1/note.md", ".git/note.md"],
      [".git::$INDEX_ALLOCATION/note.md", ".git/note.md"],
    ];
    const taken = [];
    for (const [alias, name] of aliases) if (await same(alias, name)) taken.push([alias, name]);
    console.log(`  aliases this disk takes: ${taken.map(([alias]) => alias).join(", ") || "none"}`);

    // ---------- 1. POST /folder/locate ----------
    const locate = (relative) => at.post("/__gallery/folder/locate", { path: relative });
    const ids = {};
    for (const name of new Set(aliases.map(([, name]) => name))) {
      const found = await locate(name);
      assert.equal(found.status, 200, `${name}: ${JSON.stringify(found.body)}`);
      ids[name] = found.body.doc.id;
    }
    // Every record of the folder: the ones its column lists, and those opened by their path.
    const records = () => new Set([...at.runtime.store().list(), ...at.runtime.store().explicit()].map((doc) => doc.id)).size;
    const before = records();
    assert.equal(before, Object.keys(ids).length, "one record a file");
    for (const [alias, name] of taken) {
      const found = await locate(alias);
      assert.equal(found.status, 200, `${alias}: ${JSON.stringify(found.body)}`);
      assert.equal(found.body.doc.id, ids[name], `${alias} is ${name}'s record, no second one`);
      if (name.startsWith(".git/")) assert.equal(found.body.doc.unlisted, "vcs", `${alias}: .git's file, read only`);
    }
    assert.equal(records(), before, "no record more");
    for (const name of Object.keys(ids)) assert.equal((await locate(name)).body.doc.id, ids[name], `${name} the same`);

    // A stream of its own: the disk has it (Windows), the folder has no such file.
    await fs.writeFile(`${at_("meeting-notes-long.md")}:secret`, "藏起来的\n").catch(() => {});
    const stream = await fs.readFile(`${at_("meeting-notes-long.md")}:secret`, "utf8").then(() => true, () => false);
    if (stream) {
      for (const asked of ["meeting-notes-long.md:secret", "meeting-notes-long.md:secret:$DATA"]) {
        const found = await locate(asked);
        assert.equal(found.status, 404, `${asked}: ${JSON.stringify(found.body)}`);
        assert.equal(found.body.reason, "missing", asked);
      }
      assert.equal(records(), before, "nothing registered for a stream");
    }
    console.log(`  a stream of its own: ${stream ? "refused" : "not made on this disk"}`);

    // ---------- 2. gallery open's path ----------
    await addFolder(root);
    for (const [alias, name] of taken) {
      const named = await galleryFileNamed(at_(alias), { exists: true });
      assert.equal(named.refused, undefined, `${alias}: ${named.refused}`);
      assert.equal(named.file, at_(name), `${alias}: the file by its own names`);
      assert.equal(named.folder?.relative, name, `${alias}: its folder's path the long one`);
    }
    // A file opened by itself (in no folder added).
    const outside = path.join(base, "outside");
    await fs.mkdir(outside);
    const loose = path.join(outside, "loose-file-long-name.md");
    await fs.writeFile(loose, "# 单独打开\n");
    for (const alias of ["LOOSE-~1.MD", "loose-file-long-name.md::$DATA"]) {
      const asked = path.join(outside, alias);
      if ((await fs.realpath(asked).catch(() => null)) !== loose) continue;
      const named = await galleryFileNamed(asked, { exists: true });
      assert.equal(named.file, loose, `${alias}: the loose file by its own name`);
      assert.equal(named.folder, null, alias);
    }
    // A picture (a preview's kind: gallery open shows it in its file view, openPreview, never as a document): its kind is read from
    // the name galleryFileNamed gives, so that the real one is what is granted (the grant keeps the real path) and an alias never
    // reads as a file of no kind (x.png::$DATA ends in no extension).
    const { previewOf } = await import("../../src/shared/format-rows.mjs");
    const picture = path.join(outside, "screenshot-of-the-meeting.png");
    await fs.writeFile(picture, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
    for (const alias of ["SCREEN~1.PNG", "screenshot-of-the-meeting.png::$DATA"]) {
      const asked = path.join(outside, alias);
      if ((await fs.realpath(asked).catch(() => null)) !== picture) continue;
      const named = await galleryFileNamed(asked, { exists: true });
      assert.equal(named.refused, undefined, `${alias}: ${named.refused}`);
      assert.equal(named.file, picture, `${alias}: the picture by its own name`);
      assert.equal(previewOf(path.basename(named.file))?.id, "image", `${alias}: read as a picture`);
      assert.equal(named.folder, null, alias);
    }
    console.log("locate-alias: all passed");
  } finally {
    await at.close();
    // The registry is the other tests' too where run.mjs runs them in one process.
    await forgetFolder(root).catch(() => {});
  }
}
