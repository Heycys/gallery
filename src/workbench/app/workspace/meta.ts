import { clamp } from '../lib/util';
import { DOCS, topOf } from '../../../shared/outline-shape.mjs';
import { isFolderEntry } from '../../../shared/project-id.mjs';
import type { Column, WorkspaceMeta } from './types';

/**
 * 侧栏目录的纯函数操作（输入旧 meta，返回新 meta，不修改原对象）：栏的顺序（groups：文件夹、扩展、登记过的旧版工作区那一栏，
 * 存在用户级的 workbench.json，shared/outline.mjs appOutlineAndFile）和收藏。栏里没有目录的条目：文件夹的栏读文件夹，扩展的栏读扩展，
 * 旧版工作区那一栏只显示迁移卡片（5a-G：旧版的文档树、层级、网页链接、别处的底稿都去掉了）。
 */

export const emptyMeta = (): WorkspaceMeta => ({ favorites: [], groups: [{ id: DOCS }] });

/** 一栏的顶层键（写回目录时每一栏一个空列表） */
export const columnTop = (column: Column | string) => topOf(typeof column === 'string' ? column : column.id);

/** 写回服务器的目录（POST outline）：栏和每一栏空的顶层（应用宿主的目录里没有条目，shared/outline.mjs validOutline） */
export const outlineOf = (meta: Pick<WorkspaceMeta, 'groups'>) => ({ groups: meta.groups, children: Object.fromEntries(meta.groups.map(group => [columnTop(group), [] as string[]])) });

/**
 * 读到的目录：栏（没有时只有服务器留着的「文档」那一栏，侧栏不画它）；收藏只留文件夹里的文档（~fp-<文件夹 id>/<文件 id>，3f）：
 * 在不在、叫什么由 GET favorites 说（state/favorites.ts），缺失的也照样列出来；别的（旧版的 slug）不认，悄悄去掉
 */
export function reconcile(meta: Partial<WorkspaceMeta> | null): WorkspaceMeta {
  const groups = meta?.groups?.length ? meta.groups : [{ id: DOCS }];
  const favorites = [...new Set((meta?.favorites ?? []).filter(entry => isFolderEntry(entry)))];
  return { favorites, groups };
}

export function toggleFavorite(meta: WorkspaceMeta, slug: string): WorkspaceMeta {
  const favorites = meta.favorites.includes(slug) ? meta.favorites.filter(s => s !== slug) : [...meta.favorites, slug];
  return { ...meta, favorites };
}

/** 放进收藏的指定位置（ref 为 null 表示最前） */
export function placeFavorite(meta: WorkspaceMeta, slug: string, ref: string | null, pos: 'before' | 'after'): WorkspaceMeta {
  const favorites = meta.favorites.filter(s => s !== slug);
  let i = ref ? favorites.indexOf(ref) : 0;
  if (i < 0) i = favorites.length; else if (ref && pos === 'after') i++;
  favorites.splice(i, 0, slug);
  return { ...meta, favorites };
}

/** 把一栏挪到 index 处（按挪之前的顺序数：放在第 index 栏之前；等于栏数时放最后） */
export function moveColumn(meta: WorkspaceMeta, id: string, index: number): WorkspaceMeta | null {
  const from = meta.groups.findIndex(g => g.id === id);
  if (from < 0) return null;
  const to = clamp(index > from ? index - 1 : index, 0, meta.groups.length - 1);
  if (to === from) return null;
  const groups = [...meta.groups];
  const [group] = groups.splice(from, 1);
  groups.splice(to, 0, group);
  return { ...meta, groups };
}
