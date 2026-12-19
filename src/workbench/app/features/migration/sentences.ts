import { toast } from '../../components/Toast';
import { nextOf, sourceNameOf, statusOf } from '../../state/migration';
import type { Migration } from '../../workspace/types';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 「复制给 Agent 的话」（4a-2，定稿 9.7：迁移只由 Agent 做，卡片上没有「开始迁移」）：每个状态一句，跟着界面的语言。带上路径和迁移 id，
 * 新开的对话里的 Agent 也不用再问是哪一个
 */

/** 发现了旧版工作区（侧栏里那张小卡片） */
export const discoverWorkspaceSentence = (name: string, root: string) => t('用 gallery migrate 把旧版工作区「{0}」（{1}）迁移成新格式。先给我看计划，我确认后再执行。', name, root);
/** 默认文件夹里的旧版文档（不是工作区） */
export const discoverFolderSentence = (root: string) => t('用 gallery migrate 把「{0}」里的旧版 Gallery 文档迁移成新格式。先给我看计划，我确认后再执行。', root);

/** 要重新出计划：引擎说的下一步是 replan（外面改了、新名字被占了、转换对不上，或挡着计划的事处理好以后） */
export const needsReplan = (migration: Migration) => nextOf(migration).action === 'replan';

/** 卡片上那一句：计划、被挡着的计划、进行中（没有按钮）、暂停、出错、完成。按引擎写的下一步（next）说 */
export function sentenceOf(migration: Migration): string {
  const name = sourceNameOf(migration);
  const id = migration.id;
  const status = statusOf(migration);
  const next = nextOf(migration);
  // 另一个迁移正在提交（in-commit）：先把那一个做完
  const other = next.id && next.id !== id ? next.id : null;
  if (status === 'planned' && other) return t('先把迁移 {0} 做完（gallery migrate --run {0}），再重新出「{1}」的计划。', other, name);
  if (status === 'planned' && migration.blocked?.code === 'problems') return t('「{0}」里有文档迁不了，整个先不迁。请看看原因（gallery migrate --status {1}），告诉我怎么处理。', name, id);
  if (status === 'planned' && migration.blocked) return t('「{0}」的计划被挡住了，先不迁。请看看原因（gallery migrate --status {1}），告诉我怎么处理。', name, id);
  if (status === 'planned') return t('计划没问题，开始迁移「{0}」（gallery migrate --run {1}）。', name, id);
  if (other) return t('先把迁移 {0} 做完（gallery migrate --run {0}），再看看「{1}」的迁移（gallery migrate --status {2}）。', other, name, id);
  if (status === 'paused' && next.action === 'replan') return t('「{0}」的迁移暂停了。请重新验证计划，有变化先给我看，再继续（gallery migrate --status {1}）。', name, id);
  if (status === 'paused') return t('「{0}」的迁移暂停了。用 gallery migrate --status {1} 看看原因，处理好以后接着做（gallery migrate --run {1}）。', name, id);
  if (status === 'failed') return t('「{0}」的迁移出错了。用 gallery migrate --status {1} 查原因，处理好后再运行 gallery migrate --run {1}。', name, id);
  // 完成：清理备份要 --yes；有只在备份里的东西（清理以后就没有了）时先让 Agent 列给用户看，同意了再清理
  if (status === 'done' && migration.result?.backupOnly) return t('「{0}」的迁移我确认没问题了。先用 gallery migrate --clear {1} 列出只在备份里的东西给我看，我同意后再加 --yes 清理备份。', name, id);
  if (status === 'done') return t('「{0}」的迁移我确认没问题了，用 gallery migrate 清理它的备份（gallery migrate --clear {1} --yes）。', name, id);
  return t('看一下迁移 {0} 的进度（gallery migrate --status {0}）。', id);
}

/**
 * 完成的卡片上「迁移报告」那一行的话：卡片上只放几个数，完整的报告（改名的、留在原处的、没迁的、没带过来的在备份哪里、怎么装……）由 Agent 用
 * gallery migrate --status 读给用户听；有没带过来的东西（别的工作区的自定义块、自定义页……）时问用户要不要装
 */
export function reportSentence(migration: Migration): string {
  const name = sourceNameOf(migration);
  return migration.result?.notTaken
    ? t('「{0}」迁移完了。请用 gallery migrate --status {1} 看完整的迁移报告，告诉我有什么要留意的；有 {2} 样没带过来，问我要不要装。', name, migration.id, migration.result.notTaken)
    : t('「{0}」迁移完了。请用 gallery migrate --status {1} 看完整的迁移报告，告诉我有什么要留意的。', name, migration.id);
}

/** 复制一句交给 Agent 的话 */
export function copySentence(sentence: string) {
  navigator.clipboard.writeText(sentence).then(() => toast(t('已复制，交给 Agent 就行')), (error: Error) => toast(t('没有复制：{0}', error.message), { tone: 'error', duration: 5000 }));
}
