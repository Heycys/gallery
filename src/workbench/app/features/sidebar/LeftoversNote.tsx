import { useEffect, useState } from 'react';
import { Icon } from '../../components/Icon';
import { toast } from '../../components/Toast';
import { createStore, useStore } from '../../lib/store';
import { foldersStore } from '../../state/folders';
import { migrationStore } from '../../state/migration';
import * as api from '../../workspace/api';
import { t } from '../../../../shared/i18n/index.mjs';
import '../migration/migration.css';

/**
 * 迁移留下的旧资料（0.5.2，排查记录 3.1；docs/folders.md「What the migration left」，docs/workbench.md）：旧版工作区迁移以后，
 * 旧的导出件（exports/）、文档旧文件夹里的素材、工具目录还在原处，和迁移出来的文档混在一栏里。这一栏（「文档」视图）的最上面给一张小卡片，
 * 只给一次：「收起来」把它们从侧栏、搜索、@ 提及里拿掉（文件不动，链接、附件、历史照常；以后放进 exports/ 的新文件照常列出），
 * 提示条上可以撤销；「不用」照常列出、不再提示。两样都可以在文件夹设置里的「收起迁移留下的旧资料」改回来（FolderSettings.tsx）。
 * 哪些算：服务器按迁移时记下的清单核对（还是那个文件、没改过的），清单之前迁移的按迁移记录和文件的创建时间认，从不按名字猜。
 * 钩子：.mig-note.leftovers-note[data-folder]、.leftovers-fold、.leftovers-keep
 */
const leftoversStore = createStore<Record<string, api.FolderLeftovers>>({});

/** 读一次（栏挂上、这一栏的根读了一遍、有迁移刚完成时）：读不到就当没有 */
async function loadLeftovers(id: string) {
  const said = await api.folderLeftovers(id).catch(() => null);
  if (said) leftoversStore.set(now => ({ ...now, [id]: { state: said.state, count: said.count, dirs: said.dirs, migrations: said.migrations } }));
}

/** 改了（卡片上的按钮、提示条的撤销、文件夹设置的开关）：记下服务器答的，栏里的卡片跟着变 */
export function leftoversChanged(id: string, answer: api.FolderSettingsAnswer['leftovers'] | undefined) {
  leftoversStore.set(now => {
    // 这一栏还没读过（例如先在文件夹设置里改了）时没有：清单先空着，读过的照旧留着它读到的
    const before = now[id] as api.FolderLeftovers | undefined;
    if (!answer) return before ? { ...now, [id]: { ...before, state: null, count: 0 } } : now;
    return { ...now, [id]: { dirs: [], migrations: [], ...before, state: answer.state, count: answer.count } };
  });
}

async function fold(id: string, count: number) {
  try {
    const answer = await api.setFolderLeftovers(id, 'hidden');
    leftoversChanged(id, answer.leftovers);
    toast(t('已收起 {0} 个迁移留下的文件', answer.leftovers?.count ?? count), {
      action: t('撤销'), duration: 8000,
      onAction: () => void api.setFolderLeftovers(id, null).then(() => loadLeftovers(id), (problem: Error) => toast(problem.message || t('操作失败'), { tone: 'error' })),
    });
  } catch (problem) {
    toast((problem as Error).message || t('操作失败'), { tone: 'error' });
  }
}

async function keep(id: string) {
  try {
    const answer = await api.setFolderLeftovers(id, 'shown');
    leftoversChanged(id, answer.leftovers);
    toast(t('以后可以在文件夹设置里收起它们'), { routine: true });
  } catch (problem) {
    toast((problem as Error).message || t('操作失败'), { tone: 'error' });
  }
}

/** 卡片里说在哪：多的前三处，再多说「等处」 */
function placesOf(dirs: { dir: string }[]) {
  const named = dirs.slice(0, 3).map(each => each.dir).join(t('、'));
  return dirs.length > 3 ? t('{0} 等处', named) : named;
}

export function LeftoversNote({ id }: { id: string }) {
  const said = useStore(leftoversStore, s => s[id]);
  // 这一栏的根读好了、文件夹第一遍也读完了（根那一层不再 pending）以后才问，第一次读的时候不和它挤在一起：读完以前服务器把这个请求扣到读完
  // （C1），每一栏一个，占着浏览器到服务器的一个连接，几栏加上事件流就能把六个连接占满，别的请求（定位、搜索）都排在后面；有迁移刚完成时再问一次（还没说过的时候）
  const root = useStore(foldersStore, s => { const level = s.levels[id]?.['']; return Boolean(level && level !== 'loading' && !('error' in level) && !level.pending); });
  const done = useStore(migrationStore, s => s.list.filter(each => each.status === 'done').map(each => each.id).join(','));
  const asked = said?.state ?? null;
  useEffect(() => { if (root && asked === null) void loadLeftovers(id); }, [id, root, done, asked]);
  const [busy, setBusy] = useState(false);
  if (!said || said.state !== null || said.count <= 0) return null;
  const run = (step: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    void step().finally(() => setBusy(false));
  };
  return (
    <div className="mig-note leftovers-note" data-folder={id}>
      <div className="mig-note-t"><Icon name="migArchive" />{t('迁移留下的旧资料 · {0} 个文件', said.count)}</div>
      <div className="mig-note-s">{t('迁移时留在原处的旧导出件、素材和工具，在 {0}。收起来只是侧栏不列，文件不动，链接照常能用。', placesOf(said.dirs))}</div>
      <div className="mig-note-a">
        <button type="button" className="dialog-btn small primary leftovers-fold" disabled={busy} onClick={() => run(() => fold(id, said.count))}>{t('收起来')}</button>
        <button type="button" className="dialog-btn small mig-later leftovers-keep" disabled={busy} onClick={() => run(() => keep(id))}>{t('不用')}</button>
      </div>
    </div>
  );
}
