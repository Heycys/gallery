import { useEffect, useState } from 'react';
import { Icon } from '../../components/Icon';
import { useStore } from '../../lib/store';
import { collectionsStore, findCollection, findCollectionItem } from '../../state/collections';
import { navStore } from '../../state/navigation';
import * as api from '../../workspace/api';
import { collectionTitle, removeFromCollection, repointReference, spotLabel } from '../../workspace/collections';
import { refreshWorkspace, workspaceStore } from '../../workspace/store';
import { toggleFavorite } from '../../workspace/commands';
import { favoritesStore, loadFavoriteFiles, showFavoriteMissing } from '../../state/favorites';
import type { CollectionCandidate, CollectionItem } from '../../workspace/types';
import { t } from '../../../../shared/i18n/index.mjs';

const close = () => collectionsStore.set(s => (s.missing ? { ...s, missing: null } : s));
const closeFavorite = () => showFavoriteMissing(null);

/** 一处位置怎么说：文件夹的名字（侧栏里的）接上里面各层和文件名，「增长项目 › 访谈 › 访谈-李女士.html」 */
function placeOf(folder: string | null, path: string | null) {
  const name = (folder && workspaceStore.get().folders[folder]?.name) || '';
  return spotLabel(name, path ?? '').replace(/^ › /, '');
}

/** 缺失的那一项：合集里的引用（3b）或收藏里的一篇（3f），上次知道的样子 */
interface MissingItem { file: string; native?: string; name: string; format?: string | null; path: string | null; folder: string | null; missing?: boolean; why?: 'gone' | 'trashed' | 'folder' | 'away' }

/**
 * 缺失的引用（3b，照设计稿第 17 张，docs/folders.md「Collections」）：点合集里缺失的那一行，文档区盖上这一页（顶栏也盖住：路径是它，右边淡黄的「缺失」）：
 * 「找不到「X」」，上次在哪，为什么（进了回收站、文件夹从侧栏移除了、找不到文件夹、不在了）；能找到的候选（同一个 inode、Native ID、内容，
 * 在添加的文件夹里：GET collections?candidates=）一个个列出来，「指向它」把引用接到那个文件上（服务器的 decide：它的历史接回来）。
 * 身份可靠时 3p 的登记表已经自己接上了，到这里的都是不够可靠、要读者选的。下面「从合集移出」。点侧栏里别的行、换了打开的文档、按 Esc 就收起
 */
export function CollectionMissing() {
  const missing = useStore(collectionsStore, s => s.missing);
  const list = useStore(collectionsStore, s => s.list);
  // 它所在的合集：顶层的或子合集（读 list 是为了合集变了重画）
  const collection = missing && list.length ? findCollection(missing.collection, list)?.node : undefined;
  const found = collection && missing ? findCollectionItem(collection, missing.key) : null;
  const item = found?.item.kind === 'doc' ? found.item : null;
  if (!missing || !collection) return null;
  return (
    <MissingPage
      shown={missing} item={item} close={close} keep='.coll-missing, .folder-dir, [data-kind="coll"]'
      candidatesOf={(file, native) => api.collectionCandidates(file, native)}
      pick={async candidate => (item ? repointReference(collection.id, item.key, candidate.file) : false)}
      remove={{ label: t('从合集移出'), tip: t('只从「{0}」里拿掉，文件不受影响', collectionTitle(collection)), run: async () => { if (item) await removeFromCollection(collection.id, item as CollectionItem); } }}
    />
  );
}

/**
 * 收藏里缺失的一篇（3f，docs/folders.md「Favorites」）：和合集里缺失的引用同一页。候选是 GET favorites?candidates=，「指向它」是登记表的 decide
 * （POST pending：那个文件并进这一篇的记录，历史接回来，收藏照旧是它）；下面「取消收藏」。收藏里的这一篇回来了（还原、文件夹加回、指向了候选）就收起
 */
export function FavoriteMissing() {
  const missing = useStore(favoritesStore, s => s.missing);
  const fact = useStore(favoritesStore, s => (s.missing ? s.files[s.missing] : undefined));
  if (!missing) return null;
  const item: MissingItem | null = fact ? { file: fact.file, name: fact.name, format: fact.format, path: fact.path, folder: fact.folder, missing: fact.missing, why: fact.why } : null;
  return (
    <MissingPage
      shown={missing} item={item} close={closeFavorite} keep=".fav-missing, .folder-dir"
      candidatesOf={file => api.favoriteCandidates(file)}
      pick={async candidate => {
        if (!fact) return false;
        try { await api.decidePending(fact.file, candidate.file); } catch { return false; }
        await Promise.all([loadFavoriteFiles(), refreshWorkspace()]);
        return true;
      }}
      remove={{ label: t('取消收藏'), tip: t('只从收藏里拿掉，文件不受影响'), run: async () => { if (workspaceStore.get().meta.favorites.includes(missing)) toggleFavorite(missing); } }}
    />
  );
}

function MissingPage({ shown, item, close, keep, candidatesOf, pick, remove }: {
  shown: unknown; item: MissingItem | null; close: () => void; keep: string;
  candidatesOf: (file: string, native?: string) => Promise<CollectionCandidate[]>;
  pick: (candidate: CollectionCandidate) => Promise<boolean>;
  remove: { label: string; tip: string; run: () => Promise<void> };
}) {
  const [candidates, setCandidates] = useState<CollectionCandidate[] | null>(null);
  const file = item?.file ?? null;
  const native = item?.native;
  const gone = Boolean(item?.missing);

  // 换了打开的文档（侧栏里点了别的行、地址变了）：收起；点侧栏里别的行（打开文档的那种）也收起，哪怕它就是打开着的那篇
  useEffect(() => {
    if (!shown) return;
    const unheard = navStore.subscribe(close);
    const onClick = (e: MouseEvent) => {
      const row = (e.target as Element | null)?.closest?.('.sb-scroll .row');
      if (row && !row.matches(keep)) close();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.menu, .dialog')) close(); };
    document.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKey);
    return () => { unheard(); document.removeEventListener('click', onClick, true); window.removeEventListener('keydown', onKey); };
  }, [shown, close, keep]);
  // 候选：每换一条缺失的读一次
  useEffect(() => {
    setCandidates(null);
    if (!file || !gone) return;
    let live = true;
    candidatesOf(file, native).then(found => { if (live) setCandidates(found); }, () => { if (live) setCandidates([]); });
    return () => { live = false; };
  }, [file, native, gone]);
  // 指向候选、外部还原以后不再缺失：收起（侧栏那一行已经是正常的了）
  useEffect(() => { if (shown && (!item || !item.missing)) close(); }, [shown, item, close]);

  if (!item) return null;
  const name = item.format === 'gallery-html' ? item.name.replace(/\.html?$/i, '') : item.name;
  const where = item.path ? placeOf(item.folder, item.path) : '';
  const why = item.why === 'trashed' ? t('它在回收站里：从回收站还原后会自动接上。')
    : item.why === 'folder' ? t('它所在的文件夹已从侧栏移除：重新添加那个文件夹后会自动接上。')
    : item.why === 'away' ? t('它所在的文件夹现在找不到（移动了、改了名，或在没接上的盘上）。')
    : t('文件不在原处了：可能被删除，或在 Gallery 没开着的时候移走了。');
  const choose = async (candidate: CollectionCandidate) => { if (await pick(candidate)) close(); };
  const takeOut = async () => { await remove.run(); close(); };
  const said = (candidate: CollectionCandidate) => {
    const reasons = candidate.why.map(each => ({ inode: t('同一个文件'), native: t('文档 ID 相同'), content: t('内容相同'), name: t('文件名相同') }[each] ?? '')).filter(Boolean);
    const created = candidate.created ? new Date(candidate.created).toLocaleDateString() : '';
    return [placeOf(candidate.folder, candidate.path.includes('/') ? candidate.path.slice(0, candidate.path.lastIndexOf('/')) : ''), reasons.join('、'), created && t('{0} 创建', created)].filter(Boolean).join(' · ');
  };
  return (
    <div className="coll-missing-view" role="region" aria-label={t('缺失的引用')}>
      <header className="topbar">
        <div className="tb-left">
          <div className="crumbs">
            <span className="crumb-wrap">
              <span className="crumb" data-current=""><span className="coll-missing-icon"><Icon name="fileMissing" /></span><span className="t">{name || t('找不到的文档')}</span></span>
            </span>
          </div>
        </div>
        <div className="tb-right"><span className="coll-missing-tag">{t('缺失')}</span></div>
      </header>
      <div className="coll-missing-page">
        <div className="coll-missing-big"><Icon name="fileMissing" /></div>
        <h1>{name ? t('找不到「{0}」', name) : t('找不到这份文档')}</h1>
        <p>{where ? t('上次在 {0}。', where) : t('不知道它上次在哪里。')}{' '}{why}</p>
        {candidates === null && <div className="coll-missing-label">{t('正在找它可能在哪里…')}</div>}
        {candidates && candidates.length > 0 && (
          <>
            <div className="coll-missing-label">
              {candidates.length > 1 ? t('找到 {0} 个可能是它的文件，身份不够确定，所以没有自动接上。请选一个：', candidates.length) : t('找到一个可能是它的文件，身份不够确定，所以没有自动接上：')}
            </div>
            <div className="coll-cands">
              {candidates.map((candidate, index) => (
                <div className="coll-cand" key={candidate.file}>
                  <Icon name="page" />
                  <div className="coll-cand-text"><div className="coll-cand-name">{candidate.name}</div><div className="coll-cand-meta">{said(candidate)}</div></div>
                  <button className={index === 0 ? 'dialog-btn primary' : 'dialog-btn'} onClick={() => void choose(candidate)}>{t('指向它')}</button>
                </div>
              ))}
            </div>
          </>
        )}
        {candidates && candidates.length === 0 && <div className="coll-missing-label">{t('在添加的文件夹里没找到可能是它的文件。')}</div>}
        <div className="coll-missing-acts">
          <button className="dialog-btn" data-tip={remove.tip} onClick={() => void takeOut()}>{remove.label}</button>
        </div>
      </div>
    </div>
  );
}
