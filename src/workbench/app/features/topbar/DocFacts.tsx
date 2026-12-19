import { useEffect, useState } from 'react';
import { documentWords, folderEntry } from '../../workspace/api';
import { sizeSaid } from '../../../../shared/media.mjs';
import { fileOfEntry } from '../../../../shared/project-id.mjs';
import { language, t } from '../../../../shared/i18n/index.mjs';

/**
 * Gallery 文档和 Markdown 的「···」底部的元信息（用户 2026-12-17 照推荐定的：“Gallery 文档和 Markdown 的「···」底部也加一块元信息（大小、修改时间、字数），
 * 样子照 CSV 那一块”）：「Markdown · 1,234 字 · 12.3 KB」，下一行「修改于 …」；样子和位置是 CSV、JSONL 的那一块（.menu-foot 里的 .tb-data-facts，DataBar.tsx
 * DataFacts），第一个词说这个文件是什么（Markdown、Gallery 文档；用户 2026-12-17 看检查包后照推荐定的：Gallery 文档不写 HTML，那看不出它是 Gallery 文档；
 * 源码视图底部显示的是它的 HTML 文本，照旧写 HTML：text-view FORMAT_SAID），大小的写法和源码视图的一样（KB：shared/media.mjs sizeSaid）。
 * 菜单打开时才问：文件的大小和修改时间（GET folder/entry），字数（卡片读的那一份：workspace/api.ts documentWords，服务器按文件的大小和时间记着，大文档也只数一次）；
 * 问到的按文档记着，再打开时先照记着的画、问回来的不同再换，菜单不等。字数读不了的（超过读取上限）只有格式和大小
 */

interface Known { size: number; mtime: number; words: number | null }
const known = new Map<string, Known>(); // 文档的 slug → 上次问到的

/** 第一个词（跟着语言：英文是 Gallery document）；普通网页（.html，不是 Gallery 文档）写 HTML，它的「···」现在没有这一块，这里备着 */
const formatSaid = (format: string | undefined) => (format === 'markdown' ? 'Markdown' : format === 'gallery-html' ? t('Gallery 文档') : format === 'web-html' ? 'HTML' : '');

/** 两行字：格式 · 字数 · 大小，修改于 … */
export function docFactLines(format: string | undefined, facts: Known): string[] {
  const first = [formatSaid(format), facts.words === null ? '' : t('{0} 字', facts.words.toLocaleString()), sizeSaid(facts.size)].filter(Boolean).join(' · ');
  return [first, t('修改于 {0}', new Date(facts.mtime).toLocaleString(language === 'en' ? 'en' : 'zh-CN'))];
}

export function DocFacts({ slug, id, rel, format }: { slug: string; id: string; rel: string; format: string | undefined }) {
  const [facts, setFacts] = useState<Known | null>(() => known.get(slug) ?? null);
  useEffect(() => {
    let live = true;
    const fileId = fileOfEntry(slug);
    const keep = (next: Known) => {
      known.set(slug, next);
      if (live) setFacts(was => (was && was.size === next.size && was.mtime === next.mtime && was.words === next.words ? was : next));
    };
    void (async () => {
      const entry = await folderEntry(id, rel).catch(() => null);
      if (!entry || entry.kind !== 'file') return;
      const was = known.get(slug);
      const same = was && was.size === entry.size && was.mtime === entry.mtime;
      // 大小和时间先画（字数照记着的，文件没变时就是它）；字数问回来再补上
      keep({ size: entry.size, mtime: entry.mtime, words: same ? was.words : null });
      if (same && was.words !== null) return;
      const words = fileId ? await documentWords(id, fileId).catch(() => null) : null;
      if (words !== null && known.get(slug)?.mtime === entry.mtime) keep({ size: entry.size, mtime: entry.mtime, words });
    })();
    return () => { live = false; };
  }, [slug, id, rel]);
  // 还没问到：先占两行的高，问到了菜单不跳
  if (!facts) return <div className="tb-data-facts doc-facts" aria-hidden="true"><div>&nbsp;</div><div>&nbsp;</div></div>;
  return <div className="tb-data-facts doc-facts">{docFactLines(format, facts).map((line, at) => <div key={at}>{line}</div>)}</div>;
}
