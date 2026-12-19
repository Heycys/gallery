import { Icon } from '../../components/Icon';
import { cls } from '../../lib/util';
import { laterFor, migrateLater, migrateNotesAgain, migrationFor, migrationStore, openMigration, samePath, sourceIdOf, statusOf } from '../../state/migration';
import type { WorkspaceState } from '../../workspace/store';
import type { Migration, MigrationStatus } from '../../workspace/types';
import type { MigrationSide } from '../../state/migration';
import { CopyButton, StartButton } from './MigrationCard';
import { copySentence, discoverFolderSentence, discoverWorkspaceSentence } from './sentences';
import { t } from '../../../../shared/i18n/index.mjs';
import './migration.css';

/**
 * 侧栏里的旧版内容（4a-2 的设计稿第 1、4、5、7 张；5a-B 起照摸底的「未迁移的旧工作区只经迁移卡片出现」，docs/workbench.md「The migration card」）。
 * 侧栏的栏只有文件夹和合集（扩展的栏照旧），旧版的内容不列出它的文档，各是一节（SidebarTree.tsx OldSection）：
 * - 「我的文档」（默认文件夹是旧版工作区，或里面有旧版文档、还没登记）：排在各栏的最前面，和登记过的旧版工作区一样的一节；
 * - 登记过的旧版工作区（迁移卡片的服务找到的 found.workspaces）：在大纲里它那一栏（{ id, workspace }）原来的位置，大纲里没有它的栏时紧跟在「我的文档」那一节后面、在各栏前面，一个一节，名字是工作区的名字；迁完以后它的文件夹那一栏占这个位置（shared/outline.mjs placeMigrated）。
 * 每一节：栏头的名字，右边的标记（旧版、迁移中带一把锁、已暂停、出错了：点它打开迁移卡片，点过「稍后」的让小卡片再出现）；里面是小卡片
 * （几篇、迁移后才能编辑；「开始迁移」、「稍后」，复制给 Agent 的话是旁边一个小图标：用户 2026-12-08 卡片上直接给开始迁移按钮）；点了「稍后」、
 * 或者已经有了迁移（计划、进行中、暂停、出错）时是一行淡淡的字（OldLine）：点它再看小卡片，或打开迁移卡片。
 * 找不到迁移来源的（sourceIdOf 是 null）没有「开始迁移」：小卡片的主按钮是复制给 Agent 的话。
 * 首页顶上（ReportView.tsx HomeMigration）用的是同一张小卡片和同一行字。
 * 钩子：.section.mig-old[data-old-root][data-mig-status]（我的文档那一节多一个 .mig-mine）、.mig-old-tag[data-mig-status]、.mig-note[data-root]（我的文档的多一个 .mine）、
 * .mig-start、.mig-later、.mig-copy、.mig-line[data-mig-status]
 */

/** 一处旧版内容：路径、ws- id（不是工作区的 null）、名字、几篇，是不是工作区，是不是默认文件夹（我的文档），管着它的迁移（还没完成的）和它现在的状态，点没点过「稍后」 */
export interface OldColumn { root: string; ws: string | null; name: string; documents: number; workspace: boolean; mine: boolean; migration: Migration | null; status: MigrationStatus | null; later: boolean }

function oldOf(root: string, ws: string | null, name: string, documents: number, workspace: boolean, mine: boolean, mig: MigrationSide): OldColumn {
  const covering = migrationFor(root, ws, mig.list);
  const migration = covering && statusOf(covering) !== 'done' && statusOf(covering) !== 'superseded' ? covering : null;
  return { root, ws, name, documents, workspace, mine, migration, status: migration ? statusOf(migration) : null, later: laterFor(root, mig.card) };
}

/**
 * 侧栏要列的旧版内容（统一文件夹和迁移卡片都开着时；别的时候两样都没有）：mine 是默认文件夹那一处（「我的文档」：服务说默认文件夹还是旧版的布局时），
 * others 是登记过的别的旧版工作区（SidebarTree.tsx 把它们画在大纲里它们那一栏的位置，没有栏的排在 mine 后面、各栏前面）
 */
export function oldPlaces(ws: WorkspaceState, mig: MigrationSide = migrationStore.get().side): { mine: OldColumn | null; others: OldColumn[] } {
  if (!mig.on) return { mine: null, others: [] };
  const own = ws.unified?.default ?? null;
  const home = own?.old?.workspace ? mig.found.workspaces.find(each => each.default || samePath(each.root, own.root)) : null;
  const folder = own?.old && !own.old.workspace ? mig.found.defaultFolder : null;
  const mine = home ? oldOf(home.root, home.ws, t('我的文档'), home.documents, true, true, mig)
    : folder ? oldOf(folder.root, null, t('我的文档'), folder.documents, false, true, mig) : null;
  const others = mig.found.workspaces.filter(each => !each.default && !samePath(each.root, own?.root)).map(each => oldOf(each.root, each.ws, each.name, each.documents, true, false, mig));
  return { mine, others };
}

/** 那一节里是小卡片：还没有迁移、也没点过「稍后」 */
export const showsNote = (old: OldColumn | null) => Boolean(old && !old.migration && !old.later);

/** 复制给 Agent 的话：工作区按它的名字和路径说，默认文件夹里的旧版文档按路径说 */
function sentenceFor(old: OldColumn, mig: MigrationSide = migrationStore.get().side) {
  const found = old.workspace ? mig.found.workspaces.find(each => samePath(each.root, old.root)) : null;
  return old.workspace ? discoverWorkspaceSentence(found?.name ?? old.name, old.root) : discoverFolderSentence(old.root);
}

/** 栏头的标记：旧版、迁移中（一把锁）、已暂停、出错了；点它打开迁移卡片，点过「稍后」的让小卡片再出现 */
export function OldColumnTag({ old }: { old: OldColumn }) {
  const status = old.status;
  const label = status === 'running' ? t('迁移中') : status === 'paused' ? t('已暂停') : status === 'failed' ? t('出错了') : t('旧版');
  const tip = status === 'running' ? t('迁移中：迁完之前这一栏的文档打不开，打开着的只能看')
    : status === 'paused' ? t('迁移暂停了，点一下看看')
    : status === 'failed' ? t('迁移出错了，点一下看看')
    : status === 'planned' ? t('有一份迁移计划，点一下看看')
    : old.later ? t('旧版工作区，点一下再看迁移的提示') : t('旧版工作区：迁移后才能编辑');
  const onClick = () => { if (old.migration) openMigration(old.migration.id); else if (old.later) migrateNotesAgain(); };
  return (
    <button type="button" className={cls('mig-old-tag', status ?? 'old')} data-mig-status={status ?? 'old'} data-tip={tip} aria-label={tip} onClick={e => { e.stopPropagation(); onClick(); }}>
      {status === 'running' && <Icon name="migLock" />}{label}
    </button>
  );
}

/** 复制给 Agent 的话（小卡片上是一个小图标，在按钮的右边；光标停在上面时提示会复制哪一句） */
function CopyIcon({ sentence }: { sentence: string }) {
  return <button type="button" className="mig-icon-btn mig-copy" data-tip={t('复制给 Agent 的话')} data-sub={sentence} data-sentence={sentence} aria-label={t('复制给 Agent 的话')} onClick={() => copySentence(sentence)}><Icon name="copy" /></button>;
}

/**
 * 小卡片（设计稿第 1 张，加上用户 2026-12-08 的「开始迁移」）：旧版工作区（或旧版文档）· N 篇，迁移后才能编辑；「开始迁移」、「稍后」、复制给 Agent 的话的小图标。
 * 迁不了的那一处（服务自己用着的工作区：sourceIdOf 是 null）主按钮是复制给 Agent 的话，下面那句说为什么。wide：首页顶上那一张
 */
export function OldNote({ old, wide = false }: { old: OldColumn; wide?: boolean }) {
  const source = sourceIdOf(old.root);
  const sentence = sentenceFor(old);
  return (
    <div className={cls('mig-note', old.mine && 'mine', wide && 'wide')} data-root={old.root} data-home={!source || undefined}>
      <div className="mig-note-t"><Icon name="migrate" />{old.workspace ? t('旧版工作区 · {0} 篇', old.documents) : t('旧版文档 · {0} 篇', old.documents)}</div>
      <div className="mig-note-s">{source ? t('迁移后才能编辑，迁移前先备份。') : t('Gallery 正用着它，迁移交给 Agent：它会先停下 Gallery，迁完再启动。')}</div>
      <div className="mig-note-a">
        {source ? <StartButton small target={{ source }} /> : <CopyButton small primary sentence={sentence} />}
        <button type="button" className="dialog-btn small mig-later" onClick={() => migrateLater([old.root])}>{t('稍后')}</button>
        {source && <CopyIcon sentence={sentence} />}
      </div>
    </div>
  );
}

/**
 * 小卡片不在时的一行淡淡的字：有了迁移（计划、进行中、暂停、出错）时说迁移到哪了，点它打开迁移卡片；点过「稍后」时说迁移后才能打开，点它小卡片再出现
 */
export function OldLine({ old }: { old: OldColumn }) {
  const migration = old.migration;
  if (migration) {
    const status = statusOf(migration);
    const says = status === 'running' ? t('正在迁移，点一下看进度') : status === 'paused' ? t('迁移暂停了，点一下看看') : status === 'failed' ? t('迁移出错了，点一下看看') : t('有一份迁移计划，点一下看看');
    return <button type="button" className="sb-note mig-line" data-mig-status={status} data-tip={old.root} onClick={() => openMigration(migration.id)}>{says}</button>;
  }
  const says = old.workspace ? t('{0} 篇旧版文档，迁移后才能打开', old.documents) : t('{0} 篇旧版文档，迁移后才能编辑', old.documents);
  return <button type="button" className="sb-note mig-line" data-mig-status="later" data-tip={old.root} data-sub={t('点一下再看迁移的提示')} onClick={() => migrateNotesAgain()}>{says}</button>;
}

/** 「添加文件夹…」卡片里旧格式的那一句：这个路径有了迁移计划（还没完成）时，按钮打开迁移卡片（「查看迁移」），不再复制 */
export function migrationOfPath(root: string | null | undefined): Migration | null {
  const covering = migrationFor(root, null, migrationStore.get().list);
  return covering && statusOf(covering) !== 'done' ? covering : null;
}
