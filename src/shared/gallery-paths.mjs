import os from "node:os";
import path from "node:path";
import { userDirectory } from "./user-directory.mjs";

// The path service (docs/internals.md "Where Gallery keeps
// what"): the three roots of what Gallery keeps, each said here alone, so that no code puts one together of a home and
// a name of its own.
//
//   data            程序状态: GALLERY_DATA_DIR, else %LOCALAPPDATA%\gallery on Windows, ~/Library/Application
//                   Support/gallery on macOS, $XDG_STATE_HOME/gallery elsewhere (./user-directory.mjs). The registries
//                   (folders.json, the FileRegistry's shards), each file's kept state (documents/<file id>/), the caches
//                   (cache/), the locks, the migrations' records
//   assets          Gallery 用户资产: GALLERY_ASSETS_DIR, else ~/.gallery. Custom blocks, extensions, custom pages,
//                   writing preferences, the emoji library (globalPlaces)
//   default folder  默认文件夹: GALLERY_DEFAULT_FOLDER, else GALLERY_DEFAULT_WORKSPACE (the name it had, both read alike),
//                   else <the user's documents folder>/Gallery (./places.mjs documentsFolder: Windows' 文档 by the
//                   registry, Linux's XDG documents folder). A relative one read from the folder the process runs in. A plain
//                   folder (我的文档), registered as any other (src/server/default-folder.mjs)
//
// Only paths: nothing is read or made here. `env`, `platform`, `home`, `cwd`: the tests'.

/** The folder of Gallery's program state (./user-directory.mjs "data"). */
export const dataDirectory = ({ env = process.env, platform = process.platform, home = os.homedir() } = {}) => userDirectory("data", { env, platform, home });

/** The folder of the user's Gallery assets: GALLERY_ASSETS_DIR, else ~/.gallery. */
export const assetsDirectory = ({ env = process.env, home = os.homedir(), cwd = process.cwd() } = {}) => (env.GALLERY_ASSETS_DIR ? path.resolve(cwd, env.GALLERY_ASSETS_DIR) : path.join(home, ".gallery"));

/**
 * Where the user's global Gallery things are (6.0; docs/internals.md "Where Gallery keeps what"), whoever asks: of the asset folder
 * (GALLERY_ASSETS_DIR, ~/.gallery: the user's, carried with them) the custom blocks (components/<scope>/<name>/), the
 * extensions (extensions/<id>/), the custom pages, the home page among them (pages/<slug>/), the scratch copies gallery page
 * try and gallery page check make of a page (try/try-<8 hex>/), the writing preferences (preferences/<name>.md) and the
 * 写作偏好 page that edits them (preferences/.pages/<slug>/: its pictures stay beside the files that name them), the emoji
 * library (emoji-library/); of the data folder (GALLERY_DATA_DIR: program state, this computer's) the keys of the sites the
 * blocks reach (keys.json, the owner's alone), the record of the blocks added (blocks.json), the values of each extension's
 * settings (extensions/<id>/settings.json), the sidebar (workbench.json: its columns, their order, the head's rows, the
 * collections), the settings of these things (settings.json: the blocks' switches and consents, the extensions' switches and
 * values, 写作偏好's order, whether the home page was made), the program 在外部编辑器中打开 starts (external-editor.json: the
 * reader's own file, read and never written by Gallery), the notes the reader closed (hints.json), what the page service
 * keeps of each page's writes and what gallery page check and try keep of it (pages/<slug>/), the custom pages in the trash
 * (trash/<id>/page), the net route's cache (cache/net/); favorites.json and appearance.json are in the data folder too. Only
 * paths: nothing is read or made.
 */
export function globalPlaces({ env = process.env, platform = process.platform, home = os.homedir(), cwd = process.cwd() } = {}) {
  const assets = assetsDirectory({ env, home, cwd });
  const data = dataDirectory({ env, platform, home });
  return Object.freeze({
    assets,
    data,
    components: path.join(assets, "components"),
    extensions: path.join(assets, "extensions"),
    customPages: path.join(assets, "pages"),
    pageScratch: path.join(assets, "try"),
    preferences: path.join(assets, "preferences"),
    preferencesPage: path.join(assets, "preferences", ".pages"),
    emojiLibrary: path.join(assets, "emoji-library"),
    keys: path.join(data, "keys.json"),
    blocks: path.join(data, "blocks.json"),
    extensionData: path.join(data, "extensions"),
    workbench: path.join(data, "workbench.json"),
    workbenchLock: path.join(data, "workbench.lock"),
    settings: path.join(data, "settings.json"),
    externalEditor: path.join(data, "external-editor.json"),
    hints: path.join(data, "hints.json"),
    pageState: data,
    pageQa: path.join(data, "pages"),
    pageTrash: path.join(data, "trash"),
    netCache: path.join(data, "cache", "net"),
  });
}

/** The default folder as the environment names it (GALLERY_DEFAULT_FOLDER, else GALLERY_DEFAULT_WORKSPACE), resolved; null where neither is set. */
export const namedDefaultFolder = ({ env = process.env, cwd = process.cwd() } = {}) => {
  const named = env.GALLERY_DEFAULT_FOLDER || env.GALLERY_DEFAULT_WORKSPACE;
  return named ? path.resolve(cwd, named) : null;
};

/** The three roots at once: { data, assets, defaultFolder } (`documents()`: the user's documents folder, ./places.mjs documentsFolder's). */
export function galleryPaths({ env = process.env, platform = process.platform, home = os.homedir(), cwd = process.cwd(), documents } = {}) {
  return Object.freeze({
    data: dataDirectory({ env, platform, home }),
    assets: assetsDirectory({ env, home, cwd }),
    defaultFolder: namedDefaultFolder({ env, cwd }) ?? path.join(documents ? documents() : path.join(home, "Documents"), "Gallery"),
  });
}

// The data folder's own places (6.0): what is under it by name. The FileRegistry's shards, each file's state and the
// caches are named by the core's contracts (src/core/documents/registry.mjs shardOf, state.mjs statePaths, cachePath);
// these are the rest, which src/shared/ code reaches too.

/**
 * <data>/workspace/: the root the global things are named by (the app host's appRoot, src/server/app-routes.mjs; the server's
 * prepareHost; the commands that read or write the user's blocks, pages, extensions and favorites), whose ./places.mjs layoutOf
 * is the global places (globalPlaces): a path only, never made. A build of
 * stages 3c to 5a made it as the workspace its old runtime ran on; the migration passes one made then over
 * (src/migrations/survey.mjs, plan.mjs). Gallery's alone: never a folder the reader adds (the data folder's).
 */
export const internalWorkspace = (options = {}) => path.join(dataDirectory(options), "workspace");

/** <data>/folders/<folder id>/: what Gallery keeps of one registered folder (its settings, order, trash, temp files). */
export const folderDataDirectory = (folderId, options = {}) => path.join(dataDirectory(options), "folders", folderId);
/** <data>/migrations/: a record of each one-time move of the data (<id>.json). */
export const migrationsDirectory = (options = {}) => path.join(dataDirectory(options), "migrations");
/** <data>/archive/: the kept state of a file the registry forgot, set aside (never deleted by Gallery by itself). */
export const archiveDirectory = (options = {}) => path.join(dataDirectory(options), "archive");
