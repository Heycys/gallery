import { createStore, useStore } from '../lib/store';
import { themeOf, themeStore } from './theme';
import * as api from '../workspace/api';
import { iconThemeMatcher } from '../../../shared/icon-theme-match.mjs';

/**
 * 文件图标的主题（设置 › 组件列表 › 文件图标，docs/workbench.md「File icon themes」）：正在用的那一套（id、stamp）和按它挑图标的函数。
 * Gallery 原生（gallery）没有函数，侧栏和标签页用自己的图标。id 和 stamp 跟着侧栏的 outline 走（store.ts refreshWorkspace），
 * 设置页、gallery icon-theme 改了以后服务器通知工作区变了，这里取新的那一套；取到之前照旧显示原来的。
 */
export type IconOf = (file: { name: string; folder?: boolean; open?: boolean; parent?: string }, options?: { light?: boolean }) => string | null;
export const iconThemeStore = createStore<{ id: string; stamp: string; iconOf: IconOf | null }>({ id: 'gallery', stamp: '', iconOf: null });

let asked = 'gallery ';

/** 服务器说正在用 next（没有：Gallery 原生）：和现在的不一样就取它 */
export function followIconTheme(next: { id?: string; stamp?: string; current?: string } | undefined | null) {
  const id = next?.current ?? next?.id ?? 'gallery';
  const stamp = next?.stamp ?? '';
  const key = `${id} ${stamp}`;
  if (key === asked) return;
  asked = key;
  if (id === 'gallery') { iconThemeStore.set({ id, stamp, iconOf: null }); return; }
  void api.iconTheme(id).then(theme => {
    if (asked !== key) return;
    iconThemeStore.set({ id, stamp, iconOf: theme ? iconThemeMatcher(theme) as IconOf : null });
  }).catch(() => { if (asked === key) asked = ''; });
}

/** 文件（或文件夹）file 在当前主题里的图标地址；Gallery 原生、主题里没有带图片的那一条时是 null（用 Gallery 自己的图标） */
export function useThemedIcon(file: { name: string; folder?: boolean; open?: boolean; parent?: string } | null | undefined): string | null {
  const iconOf = useStore(iconThemeStore, s => s.iconOf);
  const light = useStore(themeStore, s => themeOf(s) === 'light');
  if (!file || !iconOf) return null;
  return iconOf(file, { light });
}
