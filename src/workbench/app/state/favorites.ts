import { createStore } from '../lib/store';
import * as api from '../workspace/api';
import type { FavoriteFile, FolderEntryDoc } from '../workspace/types';
import { followFavorites, learnFolderDocs, workspaceStore } from '../workspace/store';
import { formatOf } from '../../../shared/format-rows.mjs';
import { fileOfEntry } from '../../../shared/project-id.mjs';

/**
 * 收藏里本地文件夹的文档（3f，docs/folders.md「Favorites」）：服务器说的每一篇现在在哪、叫什么、缺不缺（GET /__gallery/workspace/favorites，
 * src/server/favorite-files.mjs），按条目（文件现在的条目；缺失的是存着的条目）。在的放进 reports（和文件夹里读到的文档一样：learnFolderDocs，
 * 打开、标题、改名都照它走）。on：本地文件夹开着；missing：文档区正在说明的那条缺失的收藏（FavoriteMissing）
 */
interface FavoritesState {
  on: boolean;
  files: Record<string, FavoriteFile>;
  missing: string | null;
}
export const favoritesStore = createStore<FavoritesState>({ on: false, files: {}, missing: null });

// 服务器没说格式时按文件名猜：格式登记表的行（shared/format-rows.mjs formatOf），.html 先当 Gallery 文档（打开时才看得出来），都不是的当普通网页（和 collections.ts 的一样）
const formatGuess = (name: string): string => { const row = formatOf(name); return !row ? 'web-html' : row.id === 'web-html' ? 'gallery-html' : row.id; };

/** 收下服务器说的：在的文档放进 reports，别名（旧的文件 id → 现在的条目）交给侧栏的收藏原地改名，按条目记下每一篇 */
export function knowFavoriteFiles(on: boolean, files: FavoriteFile[]) {
  const reports = workspaceStore.get().reports;
  const byFolder = new Map<string, FolderEntryDoc[]>();
  const aliases = new Map<string, string>();
  const byKey: Record<string, FavoriteFile> = {};
  for (const file of files) {
    byKey[file.key] = file;
    const stored = fileOfEntry(file.entry);
    if (stored && file.key !== file.entry) aliases.set(stored, file.key);
    for (const old of file.merged ?? []) aliases.set(old, file.key);
    if (file.missing || !file.folder || !file.path) continue;
    const known = reports[file.key];
    const icon = file.icon ?? known?.icon;
    const doc: FolderEntryDoc = { id: file.file, name: file.name, path: file.path, format: file.format ?? known?.format ?? formatGuess(file.name), ...(icon ? { icon } : {}), ...(file.large ? { large: true } : {}) };
    byFolder.set(file.folder, [...(byFolder.get(file.folder) ?? []), doc]);
  }
  for (const [folder, docs] of byFolder) learnFolderDocs(folder, null, docs);
  if (aliases.size) followFavorites(aliases);
  favoritesStore.set(s => ({ ...s, on, files: byKey }));
}

/** 重新读一次（并发的合并成一次，读着的时候又要读就读完再读一次）；读不到时照旧 */
let loading: Promise<void> | null = null;
let again = false;
export function loadFavoriteFiles(): Promise<void> {
  if (loading) { again = true; return loading; }
  loading = (async () => {
    try {
      do {
        again = false;
        const { on, files } = await api.favoriteFiles();
        knowFavoriteFiles(on, files ?? []);
      } while (again);
    } catch { /* 服务器不在（或太旧，没有这条路由）：侧栏照旧 */ } finally { loading = null; }
  })();
  return loading;
}

/** 收藏、本地文件夹里的文件变了（改名、删除、外部移动、文件夹移除或加回）：过一会儿重新读一次 */
let timer = 0;
export function favoriteFilesSoon() {
  clearTimeout(timer);
  timer = window.setTimeout(() => void loadFavoriteFiles(), 250);
}

/** 文档区说明缺失的那一条收藏（entry）；null 收起 */
export const showFavoriteMissing = (entry: string | null) => favoritesStore.set(s => (s.missing === entry ? s : { ...s, missing: entry }));
