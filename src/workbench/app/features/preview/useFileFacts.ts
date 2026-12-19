import { useCallback, useEffect, useRef, useState } from 'react';
import { foldersStore, loadEntries } from '../../state/folders';
import * as api from '../../workspace/api';
import { isPreviewGrantId } from '../../../../shared/project-id.mjs';

/**
 * 文件视图里一个文件的 facts（媒体查看 P3，docs/workbench.md「File views」）：GET folder/entry 读它的大小、时间、种类和预览类的那几样（戳、像不像、宽高、超没超上限）。
 * - 打开时先列一次它所在的那一层（state/folders.ts loadEntries）：服务器记住这一层、盯着它，快速打开直接打开的、侧栏里没展开过的目录里的文件也收得到更新
 *   （entries <文件夹 id> <层>）；那一层变了就再读一次 facts，重新连上时（workspace 事件）也是。
 * - 灰着的层（版本库、依赖、构建的文件夹：服务器不记、不盯）：视图看得见时每 2 秒再读一次，切走、窗口藏起来就停。
 * - 单独查看的一个文件（预览授权 pv-，媒体查看 P7）：没有哪一层可列、可盯（只读这一个文件），和灰着的层一样每 2 秒再读一次。
 * - 每次读带一个序号，比显示着的旧的回答丢掉（慢的那次不盖过快的新的）。读过一次以后网络断了（不是“找不到”），照旧显示上一次的。
 * 视图从 facts 里拿戳的变化（preview.stamp）；refresh() 再读一次、答读到的 facts（读不到 null），视图的图片读不出来时先问它：戳变了就是换了一版，没变才是坏的
 */
export type FactsState =
  | { status: 'loading' }
  | { status: 'ready'; facts: api.EntryFacts }
  | { status: 'missing'; last: api.EntryFacts | null }
  | { status: 'error'; message: string };

/** 灰着的层里的文件多久再问一次 */
export const FACTS_POLL_MS = 2000;

const dirOf = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
const sameFacts = (a: api.EntryFacts, b: api.EntryFacts) => JSON.stringify(a) === JSON.stringify(b);

export function useFileFacts(id: string, rel: string, active: boolean) {
  const [state, setState] = useState<FactsState>({ status: 'loading' });
  const asked = useRef(0);
  const shown = useRef(0);
  const live = useRef(true);
  const [dim, setDim] = useState(false);

  const read = useCallback((): Promise<api.EntryFacts | null> => {
    const round = ++asked.current;
    return api.folderEntry(id, rel).then(facts => {
      if (!live.current || round < shown.current) return facts;
      shown.current = round;
      setState(prev => (prev.status === 'ready' && sameFacts(prev.facts, facts) ? prev : { status: 'ready', facts }));
      return facts;
    }, (error: Error & { reason?: string }) => {
      if (!live.current || round < shown.current) return null;
      shown.current = round;
      setState(prev => (error.reason === 'missing' ? { status: 'missing', last: prev.status === 'ready' ? prev.facts : prev.status === 'missing' ? prev.last : null }
        : prev.status === 'ready' ? prev : { status: 'error', message: error.message }));
      return null;
    });
  }, [id, rel]);

  // 打开（换了文件）：从头读，再列一次它那一层，好让服务器记住、盯着它
  useEffect(() => {
    live.current = true;
    setState({ status: 'loading' });
    setDim(false);
    void read();
    if (isPreviewGrantId(id)) {
      setDim(true);
      return () => { live.current = false; };
    }
    const dir = dirOf(rel);
    void loadEntries(id, dir, true).then(() => {
      const level = foldersStore.get().entries[id]?.[dir];
      if (live.current && level && typeof level === 'object' && 'files' in level) setDim(Boolean(level.dim));
    });
    return () => { live.current = false; };
  }, [id, rel, read]);

  // 它那一层变了（entries <id>[ <层>…]，没说哪几层时是读过的每一层）、重新连上了：再读一次
  useEffect(() => {
    const dir = dirOf(rel);
    const level = dir === '' ? '.' : encodeURIComponent(dir);
    const offEntries = api.onEntriesChange(message => {
      const [folder, ...levels] = message.split(' ');
      if (folder === id && (!levels.length || levels.includes(level))) void read();
    });
    const offWorkspace = api.onWorkspaceChange(() => { void read(); });
    return () => { offEntries(); offWorkspace(); };
  }, [id, rel, read]);

  // 灰着的层：看得见时每 2 秒问一次
  useEffect(() => {
    if (!dim || !active) return;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void read(); }, FACTS_POLL_MS);
    return () => clearInterval(timer);
  }, [dim, active, read]);

  return { state, refresh: read };
}
