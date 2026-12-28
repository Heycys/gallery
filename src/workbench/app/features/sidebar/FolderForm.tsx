import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { holdThroughBlur, openPopover } from '../../components/Popover';
import type { MenuEntry } from '../../components/Menu';
import { Icon } from '../../components/Icon';
import { cls } from '../../lib/util';
import { useStore } from '../../lib/store';
import { migrationStore, openMigration, samePath } from '../../state/migration';
import { migrationOfPath } from '../migration/MigrationSidebar';
import { copySentence, discoverWorkspaceSentence } from '../migration/sentences';
import { addLocalFolder, copyMigrationText, copyText, newPlace, pathUnder, revealFolder } from '../../workspace/commands';
import * as api from '../../workspace/api';
import { columnShown, workspaceStore, type WorkspaceState } from '../../workspace/store';
import { documentKinds, openNewMenu } from './newMenu';
import { UnreadList } from './UnreadFolders';
import type { GapKind } from '../../workspace/types';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 「添加文件夹…」（侧栏顶上的「新建文档」、侧栏空白处的右键、侧栏里「还没有文件夹」那一句，桌面版的菜单；docs/folders.md「Adding a folder」）。point：开在这一点上（空白处的右键：卡片开在右键的地方，和那个菜单一样）
 */
export function openFolderForm(anchor: HTMLElement, ownerKey?: string, point?: { x: number; y: number }) {
  openPopover({
    anchor,
    ownerKey,
    placement: 'bottom-start',
    ...(point ? { point } : {}),
    className: 'menu-wide link-form-pop folder-form-pop folder-form-one-pop',
    content: close => <AddFolderForm close={close} />,
  });
}

/**
 * 侧栏里一个文件夹的栏也没有（默认文件夹移除了，阶段 3c；旧的工作区那一栏不算）时：侧栏说「还没有文件夹」，带一个「添加文件夹…」；
 * 「新建」也打开「添加文件夹…」（newOrAddFolder）。沙盒里没有文件夹，不说
 */
export const unifiedNoFolders = (ws: WorkspaceState) => ws.foldersOn && !ws.sandbox && !ws.meta.groups.some(column => column.folder && columnShown(column, ws));

/** 「新建文档」和侧栏空白处的右键共用同一个入口，沙盒里没有。选择时再取锚点 */
export function localFolderEntry(anchorFor: () => HTMLElement, ownerKey: string, point?: { x: number; y: number }): MenuEntry[] {
  const ws = workspaceStore.get();
  if (!ws.foldersOn || ws.sandbox) return [];
  return [{ icon: 'folderInput', label: t('添加文件夹…'), tip: t('本机的一个文件夹：Gallery 直接读写里面的文件'), onSelect: () => openFolderForm(anchorFor(), ownerKey, point) }];
}

/**
 * 「新建文档」（侧栏头部的，空白页上的）：文档类型（Gallery 文档第一项，打开就是焦点行；Markdown；新建其他… ›）、分隔线、添加文件夹…。不放新建文件夹和导入为 Gallery 文档…
 * （没有「在哪个文件夹」的上下文）；建在哪里看 commands.ts newPlace（tree-place：开着的那一篇所在的文件夹、紧排在它下面，否则我的文档的最后，否则第一个文件夹的最后）。
 * 菜单的左边和按钮的左边对齐、往右铺开（放不下才往左，Popover 的 placeEl 夹在窗口里；用户 2026-12-13：“正常都是往右边显示的”）。
 * 没有文件夹可建时，在 anchor 那里打开「添加文件夹…」
 */
export function newOrAddFolder(anchor: HTMLElement) {
  const place = newPlace();
  const add = localFolderEntry(() => anchor, 'new-document');
  if (!place) { if (add.length) openFolderForm(anchor); return; }
  const entries = documentKinds(place.id, place.dir, place.after);
  if (add.length) entries.push({ kind: 'sep' }, ...add);
  openNewMenu(anchor, entries, { ownerKey: 'new-document', placement: 'bottom-start' });
}

/**
 * 「添加文件夹…」（阶段 3c，定稿 6.9，docs/folders.md「One entry」）：路径框、右边的「选择文件夹」（服务器在这台电脑上打开系统的选文件夹对话框，
 * 选好的路径填进路径框）和淡蓝底的「添加」。路径停下来 400 毫秒就看一眼（POST folder-preview：只看文件名和文件夹的种类，不读文件内容，同步盘不会为此下载）：
 * 一行字说有几篇 Markdown、几个表格（CSV、JSONL、Excel）、几个网页（没读过内容的 .html 一律算网页），后面另说有几张图片、几个 PDF、几个音视频，分在几个文件夹里、.gitignore 跳过的、Obsidian 库这些和
 * 「Gallery 会直接修改这些文件……」放在光标停留的提示里；没数全的（①：有文件夹没有权限、读不出来）在计数下面另起一行直接说（.folder-cut），不只藏在提示里。认出旧格式（文件夹里旧版的文档、下面的旧版工作区，或者它自己就是旧版工作区，那时服务器拒绝它）时多一句可以让 Agent 迁移，
 * 和一个「复制给 Agent 的话」。拒绝的（用户主目录、磁盘根、Gallery 的数据目录和资产目录、在已添加的里面或装着已添加的、找不到……）在卡片里说为什么，卡片不关。
 * 点一次「添加」（或回车）就登记（commands.ts addLocalFolder），数没数完都一样：没数完的计数作废、请求断开（服务器停下不读）；不能添加的由服务器说同一句；
 * 已经添加过的直接定位到那一栏。计数最多 1 秒（folder-scan.mjs previewFolder），没数完的文件夹回 counted: false，卡片什么也不显示、什么也不说。
 * 钩子：.folder-form.folder-form-one、.folder-path、.folder-pick、.folder-confirm、.folder-preview（有 data-tip）、.folder-old（旧格式那一句）、.folder-copy-ask、.link-error（data-reason）
 */
function AddFolderForm({ close }: { close: () => void }) {
  const [path, setPath] = useState('');
  const [preview, setPreview] = useState<api.FolderPreview | null>(null);
  const [refused, setRefused] = useState<{ message: string; reason?: string; root?: string } | null>(null);
  /** 「选择文件夹」没有成的原因（打不开对话框、已经开着一个）：不挡「添加」 */
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    if (/^Win/.test(navigator.platform)) void api.prepareFolderPick();
  }, []);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  /** 现在问的是第几回（晚到的回答按它认出来，不用）；等着问的定时器，问出去还没回来的请求 */
  const asked = useRef(0);
  const timer = useRef(0);
  const counting = useRef<AbortController | null>(null);
  // 没看完的不看了：路径改了、按了「添加」、卡片关了
  const giveUp = () => {
    asked.current++;
    window.clearTimeout(timer.current);
    counting.current?.abort();
    counting.current = null;
  };

  const look = async (written: string) => {
    const mine = asked.current;
    const request = new AbortController();
    counting.current = request;
    try {
      const seen = await api.folderPreview(written, request.signal);
      if (mine === asked.current) { setPreview(seen); setRefused(null); }
    } catch (problem) {
      const { reason } = problem as { reason?: string };
      if (mine === asked.current) { setPreview(null); setRefused({ message: (problem as Error).message || t('操作失败'), reason, root: written }); }
    }
  };
  // 路径一改，之前的预览和拒绝都作废；停下来 400 毫秒再看
  useEffect(() => {
    giveUp();
    setPreview(null);
    setRefused(null);
    setNote('');
    const written = path.trim();
    if (written) timer.current = window.setTimeout(() => void look(written), 400);
    return giveUp;
  }, [path]);

  const confirm = async () => {
    const written = path.trim();
    if (busy || !written) return;
    giveUp(); // 数到一半的不数了
    const mine = asked.current;
    setBusy(true);
    try {
      const problem = await addLocalFolder(written, null);
      if (!problem) close();
      else if (mine === asked.current) setRefused({ ...problem, root: written }); // 这期间路径改了的，不往新路径上说
    } finally {
      setBusy(false);
    }
  };
  const pick = async () => {
    if (picking) return;
    setPicking(true);
    // 对话框是另一个窗口：浏览器失去焦点时这张卡片不关
    const release = holdThroughBlur();
    try {
      const chosen = await api.folderPick(path.trim(), t('选择要添加的文件夹'));
      if (chosen.path) setPath(chosen.path);
      else if (chosen.reason === 'none' || chosen.reason === 'failed') setNote(t('打不开选择文件夹的窗口，请直接填路径'));
      else if (chosen.reason === 'busy') setNote(t('已经开着一个选择文件夹的窗口'));
    } catch (problem) {
      setNote((problem as Error).message || t('操作失败'));
    } finally {
      release();
      setPicking(false);
      input.current?.focus();
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.target as Element).matches('input')) { e.preventDefault(); void confirm(); }
  };
  const old = preview && !preview.existing ? (preview.legacy ?? 0) + (preview.workspaces ?? 0) : 0;
  const legacy = refused?.reason === 'legacy';
  // 迁移卡片（4a-2）：Agent 已经为这个路径出了迁移计划（还没完成）时，旧格式那一句的按钮打开迁移卡片，不再复制
  useStore(migrationStore, s => s.side);
  const planned = migrationOfPath(legacy ? refused?.root ?? path.trim() : preview?.root);
  // 它自己是旧版工作区（服务器拒绝，原因 legacy）：复制侧栏那张小卡片的同一句（按工作区的名字和路径说，sentences.ts discoverWorkspaceSentence）；
  // 里面有旧版文档的文件夹：说那个文件夹（commands.ts copyMigrationText）
  const ask = (root: string, workspace = false) => {
    if (planned) { close(); openMigration(planned.id); }
    else if (workspace) { const old = oldWorkspaceOf(root); copySentence(discoverWorkspaceSentence(old.name, old.root)); }
    else copyMigrationText(root);
  };
  const askLabel = planned ? t('查看迁移') : t('复制给 Agent 的话');

  return (
    <div className="link-form folder-form folder-form-one" onKeyDown={onKeyDown}>
      <div className="menu-head">{t('添加文件夹')}</div>
      <div className="project-path folder-path">
        <input
          ref={input}
          className="pop-input"
          name="path"
          autoComplete="off"
          aria-label={t('文件夹的路径')}
          placeholder={t('文件夹的路径')}
          value={path}
          spellCheck={false}
          onChange={e => setPath(e.target.value)}
        />
        <button className={cls('folder-pick', picking && 'busy')} data-tip={t('选择文件夹')} aria-label={t('选择文件夹')} disabled={picking} onClick={() => void pick()}><Icon name="folderClosed" /></button>
        <button className={cls('dialog-btn primary folder-confirm', busy && 'busy')} disabled={busy || !path.trim() || Boolean(refused)} onClick={() => void confirm()}>{t('添加')}</button>
      </div>
      {/* 旧版的工作区（服务器拒绝，原因 legacy）不算错：灰字说可以让 Agent 迁移，带「复制给 Agent 的话」 */}
      {legacy && (
        <div className="folder-preview-box" role="status">
          <div className="folder-old" data-reason="legacy">
            <span>{refused!.message}</span>
            <button className="folder-copy-ask" data-migration={planned?.id} onClick={() => ask(refused?.root ?? path.trim(), true)}>{askLabel}</button>
          </div>
        </div>
      )}
      {((refused && !legacy) || note) && <div className="link-error" role="alert" data-reason={refused?.reason}>{refused?.message ?? note}</div>}
      {preview && !refused && (preview.existing || preview.counted !== false) && (
        <div className="folder-preview-box" role="status">
          {preview.existing
            ? <div className="folder-preview">{t('这个文件夹已经在侧边栏里了')}</div>
            : previewCount(preview) && <div className="folder-preview" data-tip={previewDetails(preview)} data-sub={t('Gallery 会直接修改这些文件，每次修改都留历史版本，可以恢复。')}>{previewCount(preview)}</div>}
          {!preview.existing && (['denied', 'other'] as const).map(kind => <PreviewUnread key={preview.root + kind} preview={preview} kind={kind} />)}
          {old > 0 && (
            <div className="folder-old">
              <span>{t('有旧版 Gallery 的文档，可以让 Agent 迁移')}</span>
              <button className="folder-copy-ask" data-migration={planned?.id} onClick={() => ask(preview.root)}>{askLabel}</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 旧版工作区的名字和路径：迁移找到的那一个的（侧栏小卡片说的同一个），没找到时是填的路径和它最后一层的名字（迁移也这样起名：src/migrations/survey.mjs） */
function oldWorkspaceOf(root: string) {
  const found = migrationStore.get().side.found.workspaces.find(each => samePath(each.root, root));
  return found ? { name: found.name, root: found.root } : { name: root.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || root, root };
}

/** 一个入口的预览那一句：几篇 Markdown、几个表格、几个网页（只按文件名数），图片、PDF、音视频放在它们后面，另说；什么都没有时说没有找到 */
function previewCount(preview: api.FolderPreview) {
  const html = preview.html ?? 0;
  const data = preview.data ?? 0;
  const legacy = preview.legacy ?? 0;
  // 纯文本（MF-1：.txt、.log、JSON、YAML，只能看）
  const text = preview.text ?? 0;
  const markdown = (preview.documents ?? 0) - html - data - text - legacy;
  // 旧版的文档不在这一句里：下面另有一句可以让 Agent 迁移
  const kinds = [markdown && t('{0} 篇 Markdown', markdown), data && t('{0} 个表格', data), text && t('{0} 个文本文件', text), html && t('{0} 个网页', html)].filter((each): each is string => Boolean(each));
  const { image = 0, pdf = 0, audio = 0, video = 0 } = preview.media ?? {};
  const media = [image && t('{0} 张图片', image), pdf && t('{0} 个 PDF', pdf), audio + video && t('{0} 个音视频', audio + video)].filter((each): each is string => Boolean(each)).join(t('、'));
  if (kinds.length && media) return t('{0}，另有 {1}', kinds.join(t('、')), media);
  return kinds.join(t('、')) || media || (legacy ? '' : t('还没有能打开的文件'));
}

/** 光标停在预览上时的提示：分在几个文件夹里、.gitignore 跳过了几个、像不像 Obsidian 库、下面跳过的旧版工作区（没数全的在 previewGaps，直接显示） */
function previewDetails(preview: api.FolderPreview) {
  const parts = [preview.documents || preview.media ? t('分在 {0} 个文件夹里', preview.folders ?? 0) : ''];
  if (preview.gitignored) parts.push(t('按 .gitignore 跳过了 {0} 个', preview.gitignored));
  if (preview.workspaces) parts.push(t('{0} 个旧版 Gallery 工作区没有计入', preview.workspaces));
  if (preview.obsidian) parts.push(t('看起来是 Obsidian 库'));
  return parts.filter(Boolean).join(t('；')) || t('只看了文件名，没有读文件的内容');
}

/**
 * 预览没数全时计数下面那一行（①，docs/folders.md「What a read did not reach」）：有文件夹没有权限读、读不出来，各一行；都数到了是空的。
 * 点开就在下面列出是哪些（UnreadFolders.tsx，0.5.5），再点收起。在文件夹中显示的那一阵窗口失去焦点，这张卡片不关（填的路径还在）
 */
function PreviewUnread({ preview, kind }: { preview: api.FolderPreview; kind: GapKind }) {
  const [open, setOpen] = useState(false);
  const unread = preview.unread?.[kind];
  if (!unread) return null;
  const { root } = preview;
  const show = (path: string) => {
    const release = holdThroughBlur();
    window.addEventListener('focus', release, { once: true });
    void revealFolder({ preview: root, path });
  };
  return (
    <>
      <button type="button" className="folder-preview-note folder-cut" data-kind={kind} aria-expanded={open} onClick={() => setOpen(!open)}>
        {kind === 'denied' ? t('有 {0} 个文件夹没有权限读取，里面的文件没有数进去', unread.count.toLocaleString()) : t('有 {0} 个文件夹读不出来，里面的文件没有数进去', unread.count.toLocaleString())}
      </button>
      {open && <div className="folder-unread"><UnreadList {...unread} place={root.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || root} onShow={show} onCopy={path => copyText(pathUnder(root, path), t('已复制路径'))} onDone={() => {}} /></div>}
    </>
  );
}
