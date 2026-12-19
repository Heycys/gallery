import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { along, placeInRow } from '../../../../shared/drag-place.mjs';
import { PREFIXES } from '../../../../shared/renamed-storage.mjs';
import { t } from '../../../../shared/i18n/index.mjs';
import { Icon } from '../../components/Icon';
import { closePopover, openMenu } from '../../components/Popover';
import { choose } from '../../components/Dialog';
import { toast } from '../../components/Toast';
import { useDimFadesOut } from '../../lib/afterimage';
import { pushLayer } from '../../lib/layers';
import { useModalFocus } from '../../lib/modalFocus';
import { createStore, useStore } from '../../lib/store';
import { isDarkState, themeStore } from '../../state/theme';
import * as api from '../../workspace/api';
import { revealFolder } from '../../workspace/commands';
import type { PreferenceDocument } from '../../workspace/api';
import { painted, SWAP_TIMEOUT, watchDrawn } from '../report/ReportView';
import './preferences.css';
import './writing-prefs.css';

// 写作偏好（docs/workbench.md「Writing preferences」）：每份偏好一个标签，标签下面是那份 <名字>.md 本身的页面
// （src/server/preferences-runtime.mjs：和本地文件夹里的 Markdown 页一样边打字边存进文件，没有「保存」按钮）。
// 页面的大标题就是文件的「# 名字」：离开这一份（换标签、关掉、Ctrl+S）时，标题和名字不一样就把文件改成标题的名字。

export const writingDialog = createStore<{ key: number; id?: string } | null>(null);
const compactHelp = window.matchMedia('(max-width: 680px), (max-height: 540px)');
let opened = 0;
export function openWritingPreferences(id?: string) { closePopover(); writingDialog.set({ key: ++opened, id }); }
const close = () => { closePopover(); writingDialog.set(null); };
export function WritingPreferencesHost() {
  const open = useStore(writingDialog);
  return open === null ? null : createPortal(<WritingPreferences key={open.key} initial={open.id} />, document.body);
}

function tellTheme(frame: HTMLIFrameElement | null) {
  try {
    frame?.contentWindow?.dispatchEvent(new CustomEvent('doc-theme-request', { detail: { theme: isDarkState(themeStore.get()) ? 'dark' : 'light' } }));
  } catch {} // 页面正在换（载入到一半）：它载入完时（onLoad）再告诉
}

// 「不保存」：偏好 `doc`（页面的文件 id）留在浏览器里的没存的修改（崩溃缓冲、留着重载用的、丢失的列表、这一页的日志）都丢掉，下次打开
// 不再把它们送进文件。页面的键是 gallery-project:~<偏好的项目>:gallery-edit:<文件 id>:…（src/editor/page/editor.mjs 的
// storageScope；2026-10-28 改名前的旧前缀见 src/shared/renamed-storage.mjs 的 PREFIXES，也认 <项目>/<文件 id> 写法的）：文件 id 是随机的 26 个字，按它认不会认错别的页面的
function forgetUnsaved(doc: string) {
  const ours = (key: string) => PREFIXES.some(pair => pair.some(prefix => {
    const at = key.indexOf(prefix);
    return at >= 0 && (key.startsWith(`${doc}:`, at + prefix.length) || key.includes(`/${doc}:`, at));
  }));
  for (const area of [() => localStorage, () => sessionStorage]) {
    try {
      const storage = area();
      for (const key of Object.keys(storage)) if (ours(key)) storage.removeItem(key);
    } catch {} // 浏览器存储用不了：也就没有留下的
  }
}

// 偏好的名字能不能用（和服务器 preference-documents.mjs preferenceName 一样的规则）：页面标题拿来改名前先看一眼，不行就不改。
const nameAllowed = (name: string) => !!name && name === name.trim() && name.length <= 80 && !/[<>:"/\\|?*\x00-\x1f]/.test(name) && !/[. ]$/.test(name) && !name.startsWith('.');

// key：第一次打开时的偏好 id 加一个序号，之后不变（改名不换页面；改走的名字以后再新建一份，序号让两个页面不同名）；id：它现在的 id；
// url：它的页面（打开以后一直是这个地址）
type Visit = { key: string; id: string; url: string };
let visited = 0;
// flush：页面上的修改存进文件（没有要存的也算）；title：页面的大标题现在写的字；discard：「不保存」，页面留在浏览器里的没存的修改
// 现在丢掉，它的框拿掉以后（页面走时自己又写了一遍）再丢一次
type Editor = { flush: () => Promise<boolean>; title: () => string | null; discard: () => void };
function WritingPreferences({ initial }: { initial?: string }) {
  const [items, setItems] = useState<PreferenceDocument[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [active, setActive] = useState(initial ?? '');
  const [visits, setVisits] = useState<Visit[]>([]);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [focusNew, setFocusNew] = useState('');
  const [savingName, setSavingName] = useState('');
  const [busy, setBusy] = useState(false);
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null);
  const grabbed = useRef(0); // how far in from the dragged tab's left edge it was pressed (its picture follows the pointer so)
  const [hint, setHint] = useState(false);
  const [hintOpen, setHintOpen] = useState(!compactHelp.matches);
  useEffect(() => {
    const fit = () => setHintOpen(!compactHelp.matches);
    compactHelp.addEventListener('change', fit);
    return () => compactHelp.removeEventListener('change', fit);
  }, []);
  const editors = useRef(new Map<string, Editor>());
  const overlay = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  useModalFocus(dialog);
  useDimFadesOut(overlay); // 关上时遮罩淡出（lib/afterimage.ts）
  const pending = useRef(new Set<string>());
  const live = useRef(true), mutating = useRef(false);
  const quiet = useRef<Promise<unknown>>(Promise.resolve()); // a change being made: the list re-read after it (a renamed preference's page follows it to its new id)
  const listRef = useRef(items), visitsRef = useRef(visits), activeRef = useRef(active);
  listRef.current = items; visitsRef.current = visits; activeRef.current = active;
  // `hint`: whether the first-open note shows, as the server says it (the list's and a change's answer). `moved`: a
  // preference renamed ([from, to]): its page stays open under its new id.
  const sync = (next: PreferenceDocument[], shown?: boolean, moved?: [string, string]) => {
    if (!live.current) return;
    setLoaded(true);
    setItems(next);
    if (typeof shown === 'boolean') setHint(shown);
    const follow = (id: string) => (moved && id === moved[0] ? moved[1] : id);
    setVisits(before => before.flatMap(visit => {
      const id = follow(visit.id);
      return next.some(item => item.id === id) ? [{ ...visit, id }] : [];
    }));
    setActive(before => { const id = follow(before); return next.some(item => item.id === id) ? id : next[0]?.id ?? ''; });
  };
  const refresh = async () => {
    const answer = await api.preferenceDocuments();
    sync(answer.items, answer.hint === true);
    return answer.items;
  };
  useEffect(() => {
    live.current = true;
    let reading = false, again = false;
    const reread = async () => {
      if (reading) { again = true; return; } reading = true;
      try { do { again = false; await quiet.current; await refresh(); } while (again && live.current); }
      catch (error) { if (live.current) toast((error as Error).message, { tone: 'error' }); }
      finally { reading = false; }
    };
    void reread(); const off = api.onWorkspaceChange(() => void reread());
    const layer = pushLayer(() => void leaveRef.current());
    return () => { live.current = false; off(); layer(); };
  }, []);
  // A new tab's temporary filename can disappear while the page is being generated.
  // Ask for its editor only after the name has been confirmed or dismissed.
  const namingNew = active === focusNew && (rename?.id === active || savingName === active);
  useEffect(() => {
    if (!loaded || !active || namingNew || visits.some(visit => visit.id === active) || pending.current.has(active)) return;
    pending.current.add(active);
    void (async () => {
      try {
        const page = await api.instructions(active);
        if (!live.current) return;
        setVisits(before => before.some(visit => visit.id === page.preference) ? before : [...before, { key: `${page.preference}#${++visited}`, id: page.preference, url: page.url }]);
      } catch (error) { if (live.current) { toast((error as Error).message, { tone: 'error' }); if (!visitsRef.current.length) close(); } }
      finally { pending.current.delete(active); }
    })();
  }, [active, visits, loaded, namingNew]);
  const editorOf = (id: string) => { const visit = visitsRef.current.find(visit => visit.id === id); return visit ? editors.current.get(visit.key) : undefined; };
  // A page whose file the dialog renamed (its tab's name typed): the title it showed then, until it shows the file's new heading
  // (the runtime's write reaching it), so that leaving the tab meanwhile does not take the old title for one typed on the page.
  const stale = useRef(new Map<string, string>());
  const keyOf = (id: string) => visitsRef.current.find(visit => visit.id === id)?.key;
  // The pages' edits written into their files (`ids`: those preferences' alone): whether all were.
  const flush = async (ids?: string[]) => {
    const wanted = visitsRef.current.filter(visit => !ids || ids.includes(visit.id));
    const done = await Promise.all(wanted.map(visit => editors.current.get(visit.key)?.flush() ?? Promise.resolve(true)));
    return done.every(Boolean);
  };
  const act = async (change: { action: string; id?: string } & Record<string, unknown>) => {
    if (mutating.current) return null;
    mutating.current = true; setBusy(true);
    let done = () => {}; quiet.current = new Promise<void>(resolve => { done = resolve; });
    try { const result = await api.changePreferences(change); sync(result.items, result.hint, change.action === 'rename' && change.id ? [change.id, result.selected] : undefined); return result; }
    catch (error) { toast((error as Error).message, { tone: 'error' }); return null; }
    finally { mutating.current = false; setBusy(false); done(); }
  };
  // A change of preference `id`'s file (rename, delete, duplicate): its page's edits written first, then its revision as the file has it now.
  const settled = async (id: string) => {
    if (!(await flush([id]))) { toast(t('页面上的修改还没有存好，请稍后再试'), { tone: 'error' }); return null; }
    try { return (await refresh()).find(item => item.id === id) ?? null; }
    catch (error) { toast((error as Error).message, { tone: 'error' }); return null; }
  };
  // Preference `id` named as its page's big title says, when that is another name a preference may have (left: its tab, the
  // dialog; duplicated): its id now (another once renamed).
  const followTitle = async (id: string) => {
    const title = editorOf(id)?.title()?.replace(/\s+/g, ' ').trim() ?? '';
    const item = listRef.current.find(item => item.id === id);
    const key = keyOf(id);
    if (key && stale.current.get(key) === title) return id;
    if (!item || !nameAllowed(title) || title === item.name || listRef.current.some(other => other !== item && other.name === title)) return id;
    const now = await settled(id);
    const result = now ? await act({ action: 'rename', id, name: title, revision: now.revision }) : null;
    return result?.selected ?? id;
  };
  const choosing = useRef(false);
  const select = (id: string) => {
    const left = activeRef.current;
    setActive(id);
    if (left && left !== id) void flush([left]).then(() => followTitle(left));
  };
  // Ctrl+S：页面上的修改马上存进文件（平时边打字边存），标题改了的顺手改名。
  const saveNow = async () => {
    const ok = await flush();
    if (!ok) { toast(t('页面上的修改还没有存好，请稍后再试'), { tone: 'error' }); return; }
    if (activeRef.current) await followTitle(activeRef.current);
    toast(t('已保存'), { routine: true });
  };
  const saveRef = useRef(saveNow); saveRef.current = saveNow;
  // 关掉写作偏好（点弹窗外的空白处、右上角的关闭、Esc）：先把页面上的修改存进文件、标题改了的改名；存不进去（服务断了……）才问一句。
  const leaving = useRef(false);
  const leave = async () => {
    if (leaving.current || choosing.current) return;
    leaving.current = true;
    try {
      if (await flush()) {
        if (activeRef.current) await followTitle(activeRef.current);
        close();
        return;
      }
      choosing.current = true;
      const choice = await choose({ title: t('写作偏好还没存好'), message: t('页面上还有修改没存进文件。现在关掉，这些修改就没了。'), actions: [{ id: 'keep', label: t('继续编辑') }, { id: 'discard', label: t('不保存'), danger: true }], cancelId: 'keep' });
      if (choice === 'discard') {
        for (const visit of visitsRef.current) editors.current.get(visit.key)?.discard();
        close();
      }
    } finally { leaving.current = false; choosing.current = false; }
  };
  const leaveRef = useRef(leave); leaveRef.current = leave;
  // 焦点在偏好的页面里时的 Esc：页面自己没用上（没有关菜单、没有选中块或取消选中：它们都 preventDefault）才是给对话框的，和焦点在外面时一样
  const escape = () => void leaveRef.current();
  const key = (event: KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's') { event.preventDefault(); event.stopPropagation(); void saveRef.current(); }
  };
  useEffect(() => { window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true); }, []);
  const uniqueName = (base: string) => { let name = base; for (let n = 2; listRef.current.some(item => item.name === name); n++) name = base + ' ' + n; return name; };
  const add = async (source?: PreferenceDocument) => {
    // 创建副本：先把它页面上的修改存进文件（标题改了的先改名），副本照文件现在的样子复制
    if (source) { const id = await followTitle(source.id); const now = await settled(id); if (!now) return; source = now; }
    const result = await act({ action: source ? 'duplicate' : 'create', id: source?.id, name: uniqueName(source ? source.name + t('（副本）') : t('新偏好')) });
    if (result) { select(result.selected); const item = result.items.find(item => item.id === result.selected)!; setFocusNew(item.id); setRename({ id: item.id, name: item.name }); }
  };
  const finishRename = async () => {
    const value = rename; setRename(null);
    const item = items.find(item => item.id === value?.id);
    if (!item || !value || value.name.trim() === item.name) return;
    setSavingName(item.id);
    try {
      const now = await settled(item.id); if (!now) return;
      const key = keyOf(item.id), shown = editorOf(item.id)?.title()?.replace(/\s+/g, ' ').trim();
      if (key && shown !== undefined) stale.current.set(key, shown);
      const result = await act({ action: 'rename', id: item.id, name: value.name.trim(), revision: now.revision });
      if (!result && key) stale.current.delete(key);
      if (result && focusNew === item.id) setFocusNew(result.selected);
    } finally { setSavingName(''); }
  };
  // 点开着的那一页的标签（或在它上面按 Enter）是它的菜单，再点一下关上（ownerKey，用户 2026-12-16：再点一下应该关闭）；右键每次都重新打开
  const menu = (anchor: HTMLElement, item: PreferenceDocument, toggle = false) => openMenu(anchor, [
    { icon: 'rename', label: t('重命名'), disabled: busy, onSelect: () => setRename({ id: item.id, name: item.name }) },
    { icon: 'duplicate', label: t('创建副本'), disabled: busy, onSelect: () => void add(item) },
    { icon: 'folder', label: t('在文件夹中显示'), onSelect: () => void revealFolder({ preference: item.id }) },
    { kind: 'sep' }, { icon: 'trash', label: t('删除'), danger: true, disabled: busy, onSelect: () => void (async () => {
      const choice = await choose({ title: t('删除偏好「{0}」？', item.name), message: t('对应的 Markdown 文件会被删除，无法恢复。'), actions: [{ id: 'cancel', label: t('取消') }, { id: 'delete', label: t('删除'), primary: true, danger: true }], cancelId: 'cancel' });
      if (choice !== 'delete') return;
      const now = await settled(item.id);
      if (now) await act({ action: 'delete', id: item.id, revision: now.revision });
    })() },
  ], { className: 'wp-menu', ...(toggle ? { ownerKey: `writing-preference:${item.id}` } : {}) });
  // Where a tab dragged goes is by the tab itself (the browser's picture of it, under the pointer where it was
  // pressed), not the pointer: a tab gives way as the dragged one's leading edge passes its middle
  // (src/shared/drag-place.mjs), as a database's view tabs; none where it stays.
  const dropAt = (strip: HTMLElement, x: number) => {
    const tabs = [...strip.querySelectorAll<HTMLElement>(':scope > [role="tab"]')];
    const from = items.findIndex(item => item.id === drag);
    if (from < 0 || tabs.length !== items.length) return null;
    const boxes = tabs.map(tab => along(tab.getBoundingClientRect(), 'x'));
    const start = x - grabbed.current;
    const place = placeInRow(boxes, from, { start, end: start + boxes[from].end - boxes[from].start });
    return place === from ? null : { id: items[place].id, after: place > from };
  };
  const reorder = async () => {
    if (!drag || !drop || drag === drop.id) return;
    const order = items.map(item => item.id).filter(id => id !== drag);
    order.splice(order.indexOf(drop.id) + Number(drop.after), 0, drag);
    await act({ action: 'order', order });
  };
  // The first-open note (the user's 2026-11-13): what 写作偏好 is for, and a project report's preferences to
  // start from, in Chinese or in English. An example becomes a preference of its own, its tab shown at
  // once, and the note closes with it (the server's answer says so); its × closes it alone. For good,
  // for the default workspace (.gallery/hints.json).
  const examples = [{ language: 'zh', label: t('中文示例') }, { language: 'en', label: t('English example') }];
  const addExample = async (language: string) => {
    const result = await act({ action: 'example', language });
    if (result) select(result.selected);
  };
  const selected = items.find(item => item.id === active);
  const selectedVisit = visits.find(visit => visit.id === active);
  const titleOf = (item: PreferenceDocument) => titles[visits.find(visit => visit.id === item.id)?.key ?? ''] ?? item.name;
  return <div ref={overlay} className="pref-overlay" onPointerDown={event => { if (event.target === event.currentTarget) void leave(); }}>
    <div ref={dialog} className="pref-dialog wp-dialog" role="dialog" aria-modal="true" aria-label={t('写作偏好')}>
      <header className="pref-head"><span className="pref-title">{t('写作偏好')}</span><span className="pref-sub">{t('Agent 写作前会查看启用的偏好，并按本次任务选择适用的规则。')}</span><div className="pref-actions"><button className="icon-btn pref-close" aria-label={t('关闭')} data-tip={t('关闭')} onClick={() => void leave()}><Icon name="close" /></button></div></header>
      {hint && <section className="wp-hint" aria-label={t('写作偏好是做什么的')}>
        <button type="button" className="wp-hint-title" aria-expanded={hintOpen} aria-controls="wp-hint-body" onClick={() => setHintOpen(open => !open)}>
          {t('写作偏好是做什么的')}<Icon name={hintOpen ? 'chevronDown' : 'chevron'} />
        </button>
        <button className="wp-hint-close" aria-label={t('关闭说明')} disabled={busy} onClick={() => void act({ action: 'closeHint' })}><Icon name="close" /></button>
        <div className="wp-hint-body" id="wp-hint-body" hidden={!hintOpen}>
          <p>{t('Agent 写文档、改文档之前，会先读这里启用的偏好，照着写。')}</p>
          <p>{t('你可以在这里新建、改写、停用和排序偏好；也可以直接让 Agent 帮你写一份，或者把已有的规则整理成偏好，比如“把我们团队写周报的习惯整理成一份写作偏好”。')}</p>
          <p className="wp-hint-ask">{t('想先看个样子？加一份项目报告的写作偏好示例，加进来后可以随意改：')}</p>
          <div className="wp-hint-act">{examples.map(example => <button key={example.language} className="wp-hint-example" data-language={example.language} disabled={busy} onClick={() => void addExample(example.language)}><Icon name="plus" />{example.label}</button>)}</div>
        </div>
      </section>}
      <div className="wp-tabs"><div className="wp-strip">
        {!!items.length && <div className="wp-tablist" role="tablist" aria-label={t('写作偏好')}>
          {items.map((item, index) => {
            const key = keyOf(item.id);
            return <div key={item.id} className={'wp-tab' + (!item.enabled ? ' wp-tab-off' : '') + (drag === item.id ? ' wp-dragging' : '')} role="tab"
                tabIndex={item.id === active ? 0 : -1} aria-selected={item.id === active}
                id={key ? 'preference-tab-' + key : undefined} aria-controls={key ? 'preference-' + key : undefined}
                data-tip={item.file} data-drop={drop?.id === item.id ? drop.after ? 'after' : 'before' : undefined}
                draggable={!rename && !busy} onDragStart={event => { grabbed.current = event.clientX - event.currentTarget.getBoundingClientRect().left; setDrag(item.id); event.dataTransfer.setData('text/plain', item.id); event.dataTransfer.effectAllowed = 'move'; closePopover(); }}
                onDragOver={event => { if (!drag) return; event.preventDefault(); const next = dropAt(event.currentTarget.parentElement!, event.clientX); setDrop(now => (now?.id === next?.id && now?.after === next?.after ? now : next)); }}
                onDrop={event => { event.preventDefault(); void reorder(); setDrag(null); setDrop(null); }} onDragEnd={() => { setDrag(null); setDrop(null); }}
                onClick={event => { if (rename) return; if (item.id === active) menu(event.currentTarget, item, true); else select(item.id); }} onContextMenu={event => { event.preventDefault(); menu(event.currentTarget, item); }}
                onKeyDown={event => {
                  if (rename) return;
                  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); const next = items[(index + (event.key === 'ArrowRight' ? 1 : items.length - 1)) % items.length]; select(next.id); const tabs = event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]'); tabs?.[items.indexOf(next)]?.focus(); }
                  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); menu(event.currentTarget, item, true); }
                  if (event.key === 'F2') { event.preventDefault(); setRename({ id: item.id, name: item.name }); }
                }}>
                {rename?.id === item.id ? <input className="pop-input" autoFocus autoComplete="off" aria-label={t('重命名')} value={rename.name} onFocus={event => event.currentTarget.select()} onChange={event => setRename({ id: item.id, name: event.target.value })} onBlur={() => void finishRename()} onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setRename(null); } if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void finishRename(); } }} /> : <><span className="wp-tab-name">{titleOf(item)}</span>{!item.enabled && <span className="wp-tag">{t('已停用')}</span>}</>}
            </div>;
          })}
        </div>}
        <button className="wp-new" aria-label={t('新建偏好')} data-tip={t('新建偏好')} disabled={busy} onClick={() => void add()}><Icon name="plus" /></button>
      </div>{selected && <button className="wp-enable" role="switch" aria-checked={selected.enabled} aria-label={t('启用偏好：{0}', selected.name)} disabled={busy} onClick={() => void act({ action: 'enabled', id: selected.id, enabled: !selected.enabled })}><span className="wp-enable-label">{t('启用')}</span><span className={'mi-switch' + (selected.enabled ? ' on' : '')}><span /></span></button>}</div>
      {!!items.length && !items.some(item => item.enabled) && <div className="pref-note">{t('全部偏好已停用，Agent 将按本次要求写作。')}</div>}
      {visits.map(visit => <PreferenceEditor key={visit.key} visit={visit} active={visit.id === active} register={editor => { if (editor) editors.current.set(visit.key, editor); else editors.current.delete(visit.key); }} onKey={key} onEscape={escape} titleChanged={title => { if (stale.current.has(visit.key) && stale.current.get(visit.key) !== title) stale.current.delete(visit.key); setTitles(before => before[visit.key] === title ? before : { ...before, [visit.key]: title }); }} focusNew={!rename && !busy && focusNew === visit.id} focused={() => setFocusNew('')} />)}
      {(!loaded || !!items.length) && !selectedVisit && (!namingNew || !rename) && <div className="pref-body" aria-busy="true"><div className="pref-loading" role="progressbar" aria-label={t('正在打开写作偏好…')} /></div>}
    </div>
  </div>;
}
function PreferenceEditor({ visit, active, register, onKey, onEscape, titleChanged, focusNew, focused }: { visit: Visit; active: boolean; register: (editor: Editor | null) => void; onKey: (event: KeyboardEvent) => void; onEscape: () => void; titleChanged: (title: string) => void; focusNew: boolean; focused: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [shown, setShown] = useState(false);
  const current = useRef({ onKey, onEscape, titleChanged }); current.current = { onKey, onEscape, titleChanged };
  const titleWatcher = useRef<MutationObserver | null>(null);
  // 页面打开以后一直是这个地址（服务器把它转到这个文件的页面；改名不换文件，所以不用换）。只有一种例外：页面还没打开、偏好就改了名
  // （新建以后马上起名），按旧名字问不到，就按现在的名字再问一次
  const [src, setSrc] = useState(visit.url);
  const [missingSource, setMissingSource] = useState('');
  useEffect(() => {
    // A rename can finish before or after the failed request for the old name.
    // Only replace an unsuccessful load, and only when the document ID changed.
    if (missingSource !== src) return;
    const url = new URL(src, window.location.origin);
    if (url.searchParams.get('id') === visit.id) return;
    url.searchParams.set('id', visit.id);
    setMissingSource('');
    setShown(false);
    setSrc(url.pathname + url.search.replace(/=(?=&|$)/g, ''));
  }, [missingSource, src, visit.id]);
  useEffect(() => {
    register({
      flush: async () => {
        const page = frame.current?.contentWindow as (Window & { __galleryEditFlush?: () => Promise<string> }) | null;
        let flushOf: (() => Promise<string>) | undefined;
        try { flushOf = page?.__galleryEditFlush; } catch { return true; } // 页面正在换：没有要存的
        if (!flushOf) return true;
        const outcome = await flushOf.call(page).catch(() => 'failed');
        return outcome === 'saved' || outcome === 'nothing';
      },
      title: () => {
        try { return frame.current?.contentDocument?.querySelector('.doc-title')?.textContent ?? null; } catch { return null; }
      },
      discard: () => {
        let page: Window | null = null, doc: string | null = null;
        try {
          page = frame.current?.contentWindow ?? null;
          doc = /\/generated\/([a-z2-7]{26})\.html$/.exec(page?.location.pathname ?? '')?.[1] ?? null;
        } catch { return; } // 页面正在换：还没有它的
        if (!page || !doc) return;
        const left = doc, node = frame.current, since = Date.now();
        forgetUnsaved(left);
        // 页面走的时候（框拿掉时的 pagehide、visibilitychange）自己还会把没存的再写一遍：等它的框不在了（拿掉时这些都已跑完）再丢一次
        const after = () => {
          if (node?.isConnected && Date.now() - since < 5000) { window.setTimeout(after, 50); return; }
          forgetUnsaved(left);
        };
        window.setTimeout(after, 0);
      },
    });
    const off = themeStore.subscribe(() => tellTheme(frame.current));
    return () => { register(null); titleWatcher.current?.disconnect(); off(); };
  }, []);
  useEffect(() => {
    const node = frame.current; if (!node) return;
    let live = true;
    const reveal = () => { if (live) setShown(true); };
    const stop = watchDrawn(node, () => { tellTheme(node); void painted(node).then(reveal); });
    const timer = window.setTimeout(reveal, SWAP_TIMEOUT);
    return () => { live = false; stop(); clearTimeout(timer); };
  }, [src]);
  useEffect(() => {
    if (!active || !focusNew || !shown) return;
    const doc = frame.current?.contentDocument; if (!doc) return;
    const body = () => doc.querySelector<HTMLElement>('main [contenteditable="true"]:not(.doc-title)');
    const focus = () => {
      const first = body();
      if (first) { first.focus({ preventScroll: true }); focused(); return true; }
      // 只有标题（新建的、空的偏好：Markdown 存不下空段落）：照页面自己的规矩，光标放到标题末尾按一下 Enter，页面在标题下面放一个
      // 空段落、光标进去（打了字才写进文件）
      const title = doc.querySelector<HTMLElement>('main .doc-title[contenteditable="true"][data-ge-kind="title"]');
      const view = doc.defaultView;
      if (!title || !view) return false;
      title.focus({ preventScroll: true });
      const range = doc.createRange();
      range.selectNodeContents(title);
      range.collapse(false);
      doc.getSelection()?.removeAllRanges();
      doc.getSelection()?.addRange(range);
      title.dispatchEvent(new view.KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
      const made = body();
      if (!made) return false;
      made.focus({ preventScroll: true }); focused(); return true;
    };
    if (focus()) return;
    const observer = new MutationObserver(() => { if (focus()) observer.disconnect(); });
    observer.observe(doc.documentElement, { subtree: true, attributes: true, attributeFilter: ['contenteditable', 'data-ge-kind'] });
    return () => observer.disconnect();
  }, [active, focusNew, shown]);
  useEffect(() => {
    frame.current?.contentWindow?.dispatchEvent(new CustomEvent('doc-live-active', { detail: active }));
  }, [active]);
  const onLoad = () => {
    const page = frame.current?.contentWindow, root = frame.current?.contentDocument?.documentElement;
    if (!page || !root) return;
    let where = '';
    try { where = page.location.pathname; } catch { /* 别的来源：不是偏好的页面 */ }
    // The redirect itself may have succeeded while its generated page returned a JSON error.
    if (!where.includes('/generated/') || root.ownerDocument.contentType === 'application/json') {
      setMissingSource(src);
      return;
    }
    setMissingSource('');
    tellTheme(frame.current); titleWatcher.current?.disconnect();
    const title = root.querySelector('.doc-title');
    if (title) {
      const update = () => current.current.titleChanged(root.querySelector('.doc-title')?.textContent?.trim() || t('未命名文档'));
      titleWatcher.current = new MutationObserver(update);
      titleWatcher.current.observe(root, { childList: true, characterData: true, subtree: true });
      update();
    }
    page.addEventListener('keydown', event => current.current.onKey(event), true);
    // Esc：页面先用（它的菜单、块的选中在冒泡的路上 preventDefault），没用上的才转给对话框（关上前把修改存进文件）
    page.addEventListener('keydown', event => { if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) current.current.onEscape(); });
  };
  return <div className="wp-editor" role="tabpanel" id={'preference-' + visit.key} aria-labelledby={'preference-tab-' + visit.key} hidden={!active}>
    <div className="pref-body" aria-busy={!shown}><iframe ref={frame} tabIndex={shown ? 0 : -1} className="pref-frame" data-live-active={active} data-pending={shown ? undefined : ''} title={t('写作偏好')} src={src} onLoad={onLoad} />{!shown && <div className="pref-loading" role="progressbar" aria-label={t('正在打开写作偏好…')} />}</div>
  </div>;
}
