import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAppRoutes } from "../../../src/server/app-routes.mjs";
import { globalPlaces } from "../../../src/shared/gallery-paths.mjs";

// Run by tests/unit/extension-runtime.mjs as a child process: what the app host's watcher (src/server/app-routes.mjs
// changed, extensionNews) tells the workbench of an extension's folder. Extensions now live under the asset folder,
// not a workspace (extensions/ of GALLERY_ASSETS_DIR, ~/.gallery in the real app). A sidebar.json written, or a file
// of columns/ (what a program extension's backend writes, named by GALLERY_EXTENSION_COLUMNS, docs/workbench.md
// "Extension columns"), is told; the extension's own folder as a whole, or a file two levels deep in it, read by a
// recursive watch as the folder's own change (Windows and macOS: assetChangeOf's name null, as a single flat file in
// it is not), is told only when the extensions the asset folder holds (extensionColumnIds) actually changed, not for
// every such news; the whole extensions/ folder itself, moved in or taken away as a unit (not one extension's), is
// told regardless of the columns (changed's own EXTENSIONS_FOLDER check, ahead of assetChangeOf).
//
// createAppRoutes also starts a real recursive watch of the asset folder (watchGlobalPlaces): a write this fixture
// makes for real (not only simulated through routes.changed() below) is seen twice — once by the manual call (what
// is under test) and once, with its own unpredictable delay and possibly as more than one native event (a direct
// probe of fs.watch(assets, {recursive:true}) found that removing a folder reports both its own path and, as a
// second, separately-timed event, its sidebar.json's path, each costing an async fs.stat before changed() sees it:
// src/server/watch.mjs tell()), by that real watch. Each of those can land as a debounce burst of its own if its
// delay crosses the 120ms gap, so a scenario expecting to be told cannot assert an exact count, only that it was
// told at least once (told: N below means "at least N"); one expecting not to be told still asserts told() === 0,
// which holds as long as nothing in the scenario adds or removes a sidebar.json, a columns/ file, or a folder
// directly under extensions/ (the only things either path (the manual call or the real watch) ever forces or
// counts a column change from). Each scenario also gets its own folder, asset root and routes, so a late real echo
// from one can only write into a routes instance this fixture has already stopped reading.
//
// before()'s writes are made before the routes start and are not the scenario's news, so they are kept out twice over.
// First, scenario() reads extensions/ once after them, before createAppRoutes: on Windows, entries added to a folder
// while no watch was on can be reported to a recursive watch started later as a "change" of that folder itself, at the
// first enumeration of it after the watch is on (whether and when depends on the state and timing of the run). Without
// that read the first enumeration was the routes' own initial take of the columns (createAppRoutes: extensionColumnIds,
// a readdir of extensions/), so before()'s demo/ came back as changed("addDir", extensions), the extensions/ folder
// itself (forced), and the workbench was told once about 250ms after the start: the first scenario's "not told —
// 1 !== 0" (2026-12-11: 3 runs of 4 on main; with a probe's log, 25 in 25 without the read, 0 in 25 with it). Second,
// what is heard before the act (the start and its settling) is dropped, so a count is the act's alone. The act's own
// reads of extensions/ (each comparison of the columns) report nothing more: writes inside an extension's folder do not
// make extensions/ itself change.
async function scenario(name, { before = async () => {}, act, told: expected, settleMs = 900 }) {
  const root = mkdtempSync(path.join(tmpdir(), "extension-watch-"));
  const kept = Object.fromEntries(["GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR", "GALLERY_DEFAULT_WORKSPACE", "GALLERY_SYSTEM_TRASH"].map((key) => [key, process.env[key]]));
  process.env.GALLERY_DATA_DIR = path.join(root, "data");
  process.env.GALLERY_ASSETS_DIR = path.join(root, "assets");
  process.env.GALLERY_DEFAULT_WORKSPACE = path.join(root, "home");
  process.env.GALLERY_SYSTEM_TRASH = path.join(root, "trash");
  let routes = null;
  try {
    const { extensions } = globalPlaces();
    const folder = (...names) => path.join(extensions, ...names);
    await before({ folder, extensions });
    await fs.readdir(extensions).catch(() => {}); // before()'s report of extensions/ taken before the watch starts (above)
    routes = createAppRoutes({ token: "e".repeat(32), logger: { warn() {}, error() {}, info() {} }, announceServer: false });
    const PORT = 4997;
    const heard = [];
    routes.handle({ url: "/__gallery/events?workspace", method: "GET", headers: { host: `127.0.0.1:${PORT}` }, socket: { localPort: PORT }, on() {} }, { writeHead() {}, write: (text) => heard.push(text), end() {} }, () => {});
    const told = () => heard.filter((text) => text.startsWith("data: workspace ")).length;
    await new Promise((resolve) => setTimeout(resolve, settleMs)); // the start's take of the asset folder, and the initial columns promise
    heard.length = 0; // the start's own news is not the scenario's (above)
    await act({ folder, extensions, routes });
    await new Promise((resolve) => setTimeout(resolve, settleMs)); // extensionNews's debounce (120ms), then workspaceChanged's own (120ms)
    if (expected === 0) assert.equal(told(), 0, name);
    else assert.ok(told() >= expected, `${name} (told ${told()} time(s))`);
  } finally {
    await routes?.close();
    for (const [key, value] of Object.entries(kept)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await fs.rm(root, { recursive: true, force: true });
  }
}

const sidebar = (title = "演示") => JSON.stringify({ title, entries: [] });

// The extension's own program writes its own files: a flat file beside sidebar.json (assetChangeOf names it, so it
// is not "the folder's own change" at all: no notice of it is even attempted), the folder itself and a file two
// levels deep in it (both read as the extension's folder news, assetChangeOf's name null, as Windows and macOS
// report a recursive watch's news of a subtree) — the columns as they were: not told.
await scenario("a file the extension writes in its folder, and the folder's news read with it: not told", {
  before: async ({ folder }) => {
    await fs.mkdir(folder("demo"), { recursive: true });
    await fs.writeFile(folder("demo", "sidebar.json"), sidebar());
  },
  act: async ({ folder, routes }) => {
    await fs.writeFile(folder("demo", "cache.json"), "{}");
    routes.changed("add", folder("demo", "cache.json"));
    routes.changed("addDir", folder("demo"));
    await fs.mkdir(folder("demo", "logs"));
    routes.changed("addDir", folder("demo", "logs"));
    routes.changed("change", folder("demo", "logs", "today.log"));
  },
  told: 0,
});

// Its sidebar.json written: told (forced, not a comparison: extensionNews(SIDEBAR_FILE)).
await scenario("sidebar.json written: told", {
  before: async ({ folder }) => {
    await fs.mkdir(folder("demo"), { recursive: true });
    await fs.writeFile(folder("demo", "sidebar.json"), sidebar());
  },
  act: async ({ folder, routes }) => {
    await fs.writeFile(folder("demo", "sidebar.json"), sidebar("演示二"));
    routes.changed("change", folder("demo", "sidebar.json"));
    routes.changed("addDir", folder("demo"));
  },
  told: 1,
});

// A file of columns/ (what a program extension's backend writes for the sidebar; no extension.json is needed for
// the watcher to notice it, assetChangeOf's columns flag is by path alone, extension.json only gates the listing):
// told, as a sidebar.json is (forced too, the same extensionNews(SIDEBAR_FILE) call: changed's columns check comes
// ahead of the extension branch).
await scenario("a file of columns/ written: told", {
  before: async ({ folder }) => {
    await fs.mkdir(folder("demo"), { recursive: true });
    await fs.writeFile(folder("demo", "sidebar.json"), sidebar());
  },
  act: async ({ folder, routes }) => {
    await fs.mkdir(folder("demo", "columns"));
    await fs.writeFile(folder("demo", "columns", "docs.json"), JSON.stringify({ title: "文档", entries: [] }));
    routes.changed("add", folder("demo", "columns", "docs.json"));
  },
  told: 1,
});

// An extension's folder moved in whole, with its sidebar.json: not forced (assetChangeOf's name is null, the same
// as the folder-news case above), but told anyway, because extensionColumnIds (the asset folder's extensions, each
// present when its sidebar.json is) actually gained "other".
await scenario("a folder moved in with its sidebar.json: told, its column now present", {
  before: async ({ folder }) => {
    await fs.mkdir(folder("demo"), { recursive: true });
    await fs.writeFile(folder("demo", "sidebar.json"), sidebar());
  },
  act: async ({ folder, routes }) => {
    await fs.mkdir(folder("other"), { recursive: true });
    await fs.writeFile(folder("other", "sidebar.json"), sidebar());
    routes.changed("addDir", folder("other"));
  },
  told: 1,
});

// A folder with no sidebar.json is no column of its own (extensionColumnIds filters to entry.present, an lstat of
// its sidebar.json: assetChangeOf's name-null path alone would not force a notice for it, and its addition does not
// move extensionColumnIds's joined ids). It is still told, as the old fixture's same assertion ("a new extension
// directory refreshes available extensions") found too, but for a different reason on this platform, confirmed by a
// direct probe of fs.watch(assets, {recursive:true}): adding a folder directly under extensions/ is, on Windows,
// accompanied at once by a native "change" event on extensions/ itself (the directory's own entry list changed;
// removing one, at the next enumeration of extensions/, which the comparison of the columns itself makes), which
// changed() reads as relative === EXTENSIONS_FOLDER — the whole folder "moved" — and forces
// extensionNews(SIDEBAR_FILE) regardless of the folder's own contents. A write deeper inside an already-known
// extension's folder (below) does not retarget that event to extensions/ itself, so it is not forced this way.
await scenario("a bare folder (no sidebar.json): told anyway, by the folder-moved path, not a column of its own", {
  before: async ({ folder }) => {
    await fs.mkdir(folder("demo"), { recursive: true });
    await fs.writeFile(folder("demo", "sidebar.json"), sidebar());
  },
  act: async ({ folder, routes }) => {
    await fs.mkdir(folder("bare"));
    routes.changed("addDir", folder("bare"));
  },
  told: 1,
});

// The folder moved away: the watch says unlink, as for a file (it can no longer tell a folder). Not forced either,
// told because "other" is no longer present.
await scenario("a folder moved away: told, its column gone", {
  before: async ({ folder }) => {
    await fs.mkdir(folder("demo"), { recursive: true });
    await fs.writeFile(folder("demo", "sidebar.json"), sidebar());
    await fs.mkdir(folder("other"), { recursive: true });
    await fs.writeFile(folder("other", "sidebar.json"), sidebar());
  },
  act: async ({ folder, routes }) => {
    await fs.rm(folder("other"), { recursive: true });
    routes.changed("unlink", folder("other"));
  },
  told: 1,
});

// The whole extensions/ folder itself, added or taken away as a unit (a move of the folder, not of one extension's,
// changed's own check ahead of assetChangeOf: relative === EXTENSIONS_FOLDER): told regardless of the columns, even
// when nothing in them in fact changed (no file below it is touched here).
await scenario("the extensions folder itself moved: told, columns aside", {
  before: async ({ folder }) => {
    await fs.mkdir(folder("demo"), { recursive: true });
    await fs.writeFile(folder("demo", "sidebar.json"), sidebar());
  },
  act: async ({ extensions, routes }) => {
    routes.changed("unlinkDir", extensions);
    routes.changed("addDir", extensions);
  },
  told: 1,
});

console.log("extension folders watched");
