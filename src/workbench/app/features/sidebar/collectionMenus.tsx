import { useLayoutEffect, useRef } from 'react';
import { Icon } from '../../components/Icon';
import { MenuList, type MenuEntry } from '../../components/Menu';
import { closePopover } from '../../components/Popover';
import { collectionsHolding, collectionsStore } from '../../state/collections';
import { addToCollection, collectionTitle, itemName, newCollection } from '../../workspace/collections';
import type { CollectionInfo } from '../../workspace/types';
import { workspaceStore } from '../../workspace/store';
import { startRename } from './RenameInput';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 子菜单里的一份菜单（「添加到合集」的合集、放在哪一层，「默认新建位置」的各处）：照普通菜单的样子、悬停和点击（MenuList），点了一项整个菜单关上。
 * 键盘归它自己：它所在的子菜单标上 data-own-keys，外面那一层菜单的 ↑ ↓ 回车不再管它里面（Menu.tsx：子菜单里自己收键盘的控件）
 */
export function NestedMenu({ entries }: { entries: MenuEntry[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { ref.current?.closest<HTMLElement>('.menu-sub')?.setAttribute('data-own-keys', ''); }, []);
  return <div ref={ref} className="menu-nested"><MenuList entries={entries} onDone={closePopover} /></div>;
}

/** 用一篇文档的文件 id 做 act：有 id 的马上做；还没有的（0.5.4，docs/folders.md「Files used」）先按路径登记，菜单里选了才登记 */
export type WithDoc = (act: (file: string) => void) => void;

/** 合集的统一文件夹开关开着、本地文件夹开着、不在沙盒里：才有合集 */
export const collectionsShown = () => collectionsStore.get().on && workspaceStore.get().foldersOn && !workspaceStore.get().sandbox;

/**
 * 放进合集 collection 的哪一层（设计稿第二版第 15 张：顶层排在最后、挂在顶层某一篇下面、放进顶层的某个子合集，2026-12-13 起子合集代替分组）：
 * 合集是空的时不问，直接放
 */
function placeEntries(collection: CollectionInfo, use: WithDoc, name: string): MenuEntry[] {
  const title = collectionTitle(collection);
  const add = (place: { ref?: string; pos?: 'inside' }) => () => use(file => void addToCollection(collection.id, file, place, name));
  return [
    { kind: 'head', label: t('放在「{0}」的', title) },
    { icon: 'stack', label: t('顶层，排在最后'), onSelect: add({}) },
    ...collection.items.slice(0, 12).map((item): MenuEntry => item.kind === 'coll'
      ? { icon: 'stack', label: t('子合集「{0}」里', itemName(item)), onSelect: () => use(file => void addToCollection(item.id, file, {}, name)) }
      : { icon: item.missing ? 'fileMissing' : 'page', label: t('{0} 下面', itemName(item)), onSelect: add({ ref: item.key, pos: 'inside' }) }),
  ];
}

/**
 * 「添加到合集」（文件夹里一篇文档那一行的菜单；合集里一行的「添加到其他合集…」）：子菜单列出各个合集（每个再问放在哪一层），最后是「新建合集…」：
 * 用这篇文档建一个新合集，合集区第一次出现，名字在那一行上直接输入（设计稿第 2、3 张）。还没有合集时子菜单里一句「还没有合集」和「新建合集…」。
 * except：不列的合集（在合集里的「添加到其他合集…」不列它自己）
 */
export function addToCollectionEntry(file: string | WithDoc, name: string, { except, label = t('添加到合集') }: { except?: string; label?: string } = {}): MenuEntry {
  const use: WithDoc = typeof file === 'string' ? act => act(file) : file;
  const entries = (): MenuEntry[] => {
    const list = collectionsStore.get().list.filter(collection => collection.id !== except);
    const make: MenuEntry = { icon: 'plus', label: t('新建合集…'), onSelect: () => use(one => void newCollection(one).then(id => { if (id) startRename(id, 'coll'); })) };
    if (!list.length) return [{ kind: 'empty', label: t('还没有合集') }, make];
    return [
      ...list.map((collection): MenuEntry => collection.items.length
        ? { icon: 'stack', label: collectionTitle(collection), submenu: () => <NestedMenu entries={placeEntries(collection, use, name)} /> }
        : { icon: 'stack', label: collectionTitle(collection), onSelect: () => use(one => void addToCollection(collection.id, one, {}, name)) }),
      { kind: 'sep' },
      make,
    ];
  };
  return { icon: 'stackPlus', label, submenu: () => <NestedMenu entries={entries()} /> };
}

/** 菜单底部：引用了这个文件的合集（设计稿第 19 张：「合集「Q4 复盘」引用了这个文件」）；没有时不加 */
export function referencedFoot(entry: string): MenuEntry[] {
  const holding = collectionsHolding(entry);
  if (!holding.length) return [];
  const names = holding.slice(0, 3).map(collection => t("「{0}」", collectionTitle(collection))).join(t("、"));
  return [{ kind: 'foot', content: <span className="menu-foot-line"><Icon name="stack" />{holding.length > 3 ? t('合集{0}等 {1} 个合集引用了这个文件', names, holding.length) : t('合集{0}引用了这个文件', names)}</span> }];
}
