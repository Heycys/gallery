import fs from "node:fs";
import path from "node:path";
import { isExtensionId } from "../shared/outline-shape.mjs";
import { ICON_THEMES_FOLDER } from "../shared/icon-themes.mjs";
import { COMPONENTS_FOLDER, DOCUMENT_FOLDERS, EXTENSIONS_FOLDER, PAGES_FOLDER, isSlugName } from "../shared/places.mjs";

/**
 * The watcher's paths to leave alone in the asset folder `root` (~/.gallery/): what an extension's folder holds that is a
 * program's own (node_modules, .git: the extension's server may keep its code there), and what a file icon theme's import writes
 * before it is whole (a dot folder of icon-themes/, more than a thousand files: ./icon-themes.mjs writeTheme, whose folder a look at
 * each could keep from being renamed); every other change is the handler's to judge (./app-routes.mjs assetChangeOf).
 */
export function ignoredIn(root) {
  const fold = (file) => (process.platform === "win32" ? path.resolve(file).toLowerCase() : path.resolve(file));
  const provided = fold(path.join(root, EXTENSIONS_FOLDER));
  const themes = fold(path.join(root, ICON_THEMES_FOLDER)) + path.sep;
  const under = (file, folder) => file === folder || file.startsWith(folder + path.sep);
  return (file) => {
    const at = fold(file);
    if (at.startsWith(`${themes}.`)) return true;
    return under(at, provided) && at !== provided && at.slice(provided.length + 1).split(path.sep).some((part, index) => index > 0 && (part === "node_modules" || part === ".git"));
  };
}

// The app host's watcher of the asset folder (watchGlobalPlaces below; the dev server's Vite watches the source checkout alone):
// node's fs.watch, whose events say less than chokidar's, made into the app host's (./app-routes.mjs changed):
//   - fs.watch says "rename" (a file or folder added or removed) or "change", with the path from the
//     folder watched; each is told as add, change, unlink, addDir or unlinkDir, by a look at the path
//     (gone: unlink). A write's temp file (a dot name: shared/files.mjs writeAtomic writes one, then
//     renames it in) is passed over, the rename then seen as the file itself changing.
//   - fs.watch's own word goes with it, a third argument: a folder said "change" (told addDir) is one whose entries
//     changed, each of which is told on its own (Windows, at once or at the next look into the folder: an entry made or
//     taken away, or, at the first look after the watch began, one added while no watch was on); "rename" is the folder
//     itself added, removed or renamed. The app host leaves an extension's folder's own "change" alone (./app-routes.mjs changed).
//   - Without a name (some platforms, a folder's watch overflowing) it is told as "reset".
// Where: one recursive watch of the folder on Windows and macOS (ReadDirectoryChangesW, FSEvents),
// which on Windows holds the folder (it cannot be renamed while a server runs). On Linux, and wherever a recursive watch is
// refused (ERR_FEATURE_UNAVAILABLE_ON_PLATFORM), one watch a folder at the depths that hold what a page shows: the root,
// pages/ and each custom page's folder, extensions/ and each extension's, preferences/, and every folder of components/ (Node's
// recursive watch on Linux would take an inotify watch for every folder, and run out at the default limit); those are watched
// again as folders come and go.

/**
 * The folders watched one by one in the asset folder `root`: the root, pages/ and each custom page's folder, extensions/ and each
 * extension's folder (where its sidebar.json is), preferences/, and components/ all the way down: a package's files may stand in
 * folders of their own.
 */
function foldersOf(root) {
  const [components, custom, extensions] = [COMPONENTS_FOLDER, PAGES_FOLDER, EXTENSIONS_FOLDER].map((name) => path.join(root, name));
  const below = (directory, keep) => {
    try {
      return fs.readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && keep(entry.name)).map((entry) => path.join(directory, entry.name));
    } catch {
      return [];
    }
  };
  const descendants = directory => [directory, ...below(directory, name => !name.startsWith(".") && name !== "node_modules").flatMap(descendants)];
  const extensionFolders = below(extensions, (name) => isExtensionId(name) && !DOCUMENT_FOLDERS.includes(name)).flatMap(descendants);
  const packages = (directory) => [directory, ...below(directory, (name) => !name.startsWith(".")).flatMap(packages)];
  const customPages = below(custom, (name) => isSlugName(name) && !DOCUMENT_FOLDERS.includes(name));
  return [...new Set([root, ...[custom, extensions, path.join(root, "preferences")].filter((folder) => fs.existsSync(folder)), ...customPages, ...extensionFolders, ...(fs.existsSync(components) ? packages(components) : [])])];
}

/**
 * Watch the asset folder `root`, telling `changed(event, file, native)` of what changes in it (`native`: fs.watch's "rename" or
 * "change", above). `folders`: one watch a folder, wherever (the tests: Linux's way on any system). Returns { close(), folders }.
 */
export function watchAssetFolder(root, changed, { folders = process.platform === "linux" } = {}) {
  const ignored = ignoredIn(root);
  const tell = (eventType, file) => {
    if (ignored(file) || path.basename(file).startsWith(".")) return;
    fs.stat(file, (error, stat) => {
      if (error) return changed(error.code === "ENOENT" ? "unlink" : "change", file, eventType);
      const directory = stat.isDirectory();
      changed(eventType === "rename" ? (directory ? "addDir" : "add") : directory ? "addDir" : "change", file, eventType);
    });
  };
  const onError = () => {}; // a folder removed under its watch: the next look watches what is there

  if (!folders) {
    try {
      const watcher = fs.watch(root, { recursive: true }, (eventType, name) => (name ? tell(eventType, path.join(root, name.toString())) : changed("reset", root)));
      watcher.on("error", onError);
      return { close: () => watcher.close(), get folders() { return [root]; } };
    } catch (error) {
      if (error.code !== "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM") throw error;
    }
  }

  const watchers = new Map(); // folder -> its watcher
  let timer = null;
  const look = () => {
    const wanted = new Map(foldersOf(root).flatMap(folder => {
      try { const stat = fs.statSync(folder); return [[folder, `${stat.dev}:${stat.ino}`]]; } catch { return []; }
    }));
    for (const [folder, entry] of watchers) {
      if (wanted.get(folder) === entry.identity) continue;
      entry.watcher.close();
      watchers.delete(folder);
    }
    for (const [folder, identity] of wanted) {
      if (watchers.has(folder)) continue;
      try {
        const watcher = fs.watch(folder, (eventType, name) => {
          if (!name) return changed("reset", folder);
          // A folder added or taken away where folders are watched (the root, pages, components/…): looked at again.
          if (eventType === "rename") again();
          tell(eventType, path.join(folder, name.toString()));
        });
        watcher.on("error", onError);
        watchers.set(folder, { watcher, identity });
      } catch {} // gone meanwhile
    }
  };
  // One look 50ms on, however many events come meanwhile: a watcher of a folder that was removed can
  // fire without end (Node on Windows), and a look put off by each would never come.
  const again = () => {
    timer ??= setTimeout(() => {
      timer = null;
      look();
    }, 50);
  };
  look();
  return {
    close() {
      clearTimeout(timer);
      for (const { watcher } of watchers.values()) watcher.close();
      watchers.clear();
    },
    /** The folders watched now (the tests). */
    get folders() {
      return [...watchers.keys()];
    },
  };
}

/**
 * Watch the user's global things (shared/gallery-paths.mjs globalPlaces: `places`), for the app host's routes
 * (./app-routes.mjs): the asset folder (watchAssetFolder: its components/, pages/, extensions/ and preferences/), made first where
 * it is not there yet (a first start's), its news told `assets(event, file)`; settings.json and workbench.json of the data folder
 * polled as the server polls the data folder's other files (appearance.json, the folders' registry: ./projects.mjs), a write of
 * either told `settings()` or `workbench()`. An asset folder that cannot be made or watched is watched by none (said nothing:
 * what is written there shows at the next read). `folders`: watchAssetFolder's. Returns { close() }.
 */
export function watchGlobalPlaces(places, { assets, settings, workbench }, { folders = process.platform === "linux" } = {}) {
  let watcher = null;
  try {
    fs.mkdirSync(places.assets, { recursive: true });
    watcher = watchAssetFolder(places.assets, assets, { folders });
  } catch {}
  const polled = [[places.settings, settings], [places.workbench, workbench]].map(([file, tell]) => {
    const listener = (now, before) => {
      if (now.mtimeMs !== before.mtimeMs || now.size !== before.size || now.ino !== before.ino) tell();
    };
    fs.watchFile(file, { interval: 250, persistent: false }, listener);
    return [file, listener];
  });
  return {
    close() {
      watcher?.close();
      for (const [file, listener] of polled) fs.unwatchFile(file, listener);
    },
  };
}
