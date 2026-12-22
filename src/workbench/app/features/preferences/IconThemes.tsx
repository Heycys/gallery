import { useEffect, useRef, useState } from 'react';
import { t } from '../../../../shared/i18n/index.mjs';
import { iconThemeMatcher } from '../../../../shared/icon-theme-match.mjs';
import { Icon } from '../../components/Icon';
import type { IconName } from '../../components/icons';
import { toast } from '../../components/Toast';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { followIconTheme } from '../../state/iconTheme';
import { themeOf, themeStore } from '../../state/theme';
import * as api from '../../workspace/api';

/**
 * 文件图标（设置 › 组件列表的最后一组，docs/workbench.md「File icon themes」）：侧栏和标签页里文件、文件夹用哪一套图标。
 * 「Gallery 原生」（Gallery 自己的图标）总在第一个，和导入的 VS Code 文件图标主题并排，一样是一行、右边一个开关；同一时间开着一套：
 * 打开另一套就换过去，关掉正在用的外部主题回到 Gallery 原生，Gallery 原生自己关不掉（总要有一套）。点一行展开：来源和版本、
 * 几个文件的样子、没覆盖到的（字体图标、包里没有的图、扩展运行时才生成的），导入的还有「移除」。最后一行「导入主题」：
 * 粘贴 .vsix（或扩展文件夹、zip）的路径，或「选择 .vsix 文件…」。单个文件自己设的图标总是优先，主题只换没设图标的。
 * Agent 用 gallery icon-theme 改了（或导入了）：服务器说工作区变了，这里重读一次列表，侧栏跟着 outline 换（state/iconTheme.ts）。
 * 钩子：.comp-theme[data-id]、.comp-theme-samples、.comp-theme-remove、.comp-theme-add、.comp-theme-import。
 */

// 展开时给看的几个样子：文件夹（收着、展开）、几种常见文件
const SAMPLES: { name: string; folder?: boolean; open?: boolean; native: IconName }[] = [
  { name: 'docs', folder: true, native: 'folderClosed' },
  { name: 'docs', folder: true, open: true, native: 'folderClosed' },
  { name: 'README.md', native: 'fileText' },
  { name: 'notes.md', native: 'fileText' },
  { name: 'page.html', native: 'web' },
  { name: 'data.csv', native: 'fileTable' },
  { name: 'config.json', native: 'fileBraces' },
  { name: 'photo.png', native: 'fileImage' },
];

// 文件的内容，base64（大文件分段转，免得一次塞给 btoa 的字符串太长）
function base64Of(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

// 没覆盖到的，一句一条
function uncoveredOf(theme: api.IconThemeSummary) {
  const said: string[] = [];
  const u = theme.uncovered ?? {};
  if (u.fonts) said.push(t('{0} 个图标是字体图标，Gallery 还不支持，这些文件显示 Gallery 自己的图标', u.fonts));
  if (u.masks) said.push(t('{0} 个图标只有遮罩图，Gallery 还不支持，这些文件显示 Gallery 自己的图标', u.masks));
  if (u.missing) said.push(t('{0} 张图不在扩展包里，用到它们的文件显示 Gallery 自己的图标', u.missing));
  if (u.script) said.push(t('Gallery 只读取主题的图标资源，不运行扩展的代码：扩展运行时才生成的图标（例如按它的设置换颜色、文件夹的新样式）不会出现。'));
  return said;
}

// 展开的一行里，这套主题画出来的样子
function Samples({ theme }: { theme: api.IconThemeSummary }) {
  const [data, setData] = useState<api.IconThemeData | null>(null);
  const light = useStore(themeStore, s => themeOf(s) === 'light');
  useEffect(() => {
    if (theme.builtin) return;
    let live = true;
    api.iconTheme(theme.id).then(found => { if (live) setData(found); }, () => {});
    return () => { live = false; };
  }, [theme.id, theme.builtin]);
  const iconOf = data ? iconThemeMatcher(data) : null;
  return (
    <div className="comp-theme-samples" aria-hidden="true">
      {SAMPLES.map((sample, index) => {
        const src = iconOf?.(sample, { light });
        return (
          <span key={index} className="comp-theme-sample" data-tip={sample.folder ? (sample.open ? t('展开的文件夹') : t('文件夹')) : sample.name}>
            <span className="pg-icon">{src ? <img className="theme-icon" src={src} alt="" draggable={false} /> : <Icon name={sample.native} />}</span>
          </span>
        );
      })}
    </div>
  );
}

function ThemeRow({ theme, current, choose, remove }: { theme: api.IconThemeSummary; current: string; choose: (id: string) => void; remove: (theme: api.IconThemeSummary) => void }) {
  const [open, setOpen] = useState(false);
  const on = theme.id === current;
  const name = theme.builtin ? t('Gallery 原生') : theme.label;
  const facts = theme.builtin
    ? t('Gallery 自带')
    : [theme.extension?.displayName || theme.extension?.id, theme.version, theme.icons !== undefined ? t('{0} 个图标', theme.icons) : null].filter(Boolean).join(' · ');
  const uncovered = theme.builtin ? [] : uncoveredOf(theme);
  return (
    <div className="comp-row comp-pkg comp-theme" data-id={theme.id} data-open={open ? '' : undefined}>
      <div className="comp-line">
        <button type="button" className="comp-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          {/* 这套主题里 Markdown 文件的样子（Gallery 原生：自己的图标） */}
          <span className="comp-icon pg-icon" aria-hidden="true">{theme.preview ? <img className="theme-icon" src={theme.preview} alt="" draggable={false} /> : <Icon name="fileText" />}</span>
          <span className="comp-name">{name}</span>
          <span className="comp-chev" aria-hidden="true"><Icon name="chevron" /></span>
        </button>
        <button
          type="button" role="switch" className="comp-toggle" aria-label={t('{0}：{1}', t('使用这套文件图标'), name)} aria-checked={on}
          aria-disabled={theme.builtin && on}
          data-tip={theme.builtin && on ? t('总要用一套文件图标：打开另一套会自动换过去') : on ? t('关掉后回到 Gallery 原生') : undefined}
          onClick={() => { if (on && !theme.builtin) choose('gallery'); else if (!on) choose(theme.id); }}
        >
          <span className={cls('mi-switch', on && 'on')}><span /></span>
        </button>
      </div>
      {open && (
        <div className="comp-detail">
          <div className="comp-meta">{facts}</div>
          {theme.builtin
            ? <div className="comp-note">{t('Gallery 自己的文件图标：Markdown、网页、表格、图片等按种类显示。')}</div>
            : theme.source && <div className="comp-note">{t('从 {0} 导入的 VS Code 文件图标主题', theme.source)}</div>}
          <Samples theme={theme} />
          {uncovered.map((line, index) => <div key={index} className="comp-note comp-theme-uncovered">{line}</div>)}
          {!theme.builtin && <button type="button" className="comp-theme-remove" onClick={() => remove(theme)}>{t('移除')}</button>}
        </div>
      )}
    </div>
  );
}

// 导入主题：路径框和一个「导入」（主按钮），下面「选择 .vsix 文件…」；服务器拒绝的原因写在下面
function ThemeImport({ done }: { done: (answer: Awaited<ReturnType<typeof api.installIconTheme>>) => void }) {
  const [path, setPath] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const install = async (from: { path: string } | { zip: string; name: string }) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      done(await api.installIconTheme(from));
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const chosen = async (picked: File | undefined) => {
    if (!picked) return;
    if (file.current) file.current.value = '';
    await install({ zip: base64Of(await picked.arrayBuffer()), name: picked.name });
  };
  return (
    <div className="comp-import comp-theme-import">
      <div className="comp-import-row">
        <input
          ref={input} className="pop-input" name="icon-theme-path" spellCheck={false} autoComplete="off" aria-label={t('粘贴 .vsix 文件或扩展文件夹的路径')} placeholder={t('粘贴 .vsix 文件或扩展文件夹的路径')} value={path}
          onChange={(e) => { setPath(e.target.value); setError(''); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && path.trim()) { e.preventDefault(); void install({ path: path.trim() }); } }}
        />
        <button type="button" className={cls('dialog-btn primary comp-import-confirm', busy && 'busy')} disabled={busy || !path.trim()} onClick={() => void install({ path: path.trim() })}>{t('导入')}</button>
      </div>
      <button type="button" className="comp-import-pick" disabled={busy} onClick={() => file.current?.click()}>{t('选择 .vsix 文件…')}</button>
      <input ref={file} type="file" accept=".vsix,.zip" hidden onChange={(e) => void chosen(e.target.files?.[0])} />
      {error && <div className="comp-import-error" role="alert">{error}</div>}
    </div>
  );
}

export function IconThemes() {
  const [list, setList] = useState<api.IconThemeList | null>(null);
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  useEffect(() => {
    let live = true;
    let reading = false;
    let again = false;
    const read = async () => {
      if (reading) { again = true; return; }
      reading = true;
      try {
        do {
          again = false;
          const answer = await api.iconThemes();
          if (!live) return;
          setList(answer);
          setError('');
        } while (again && live);
      } catch (cause) {
        if (live) setError((cause as Error).message);
      } finally {
        reading = false;
      }
    };
    void read();
    // 别处改了（gallery icon-theme、别的窗口）：服务器说工作区变了
    const unheard = api.onWorkspaceChange(() => void read());
    return () => { live = false; unheard(); };
  }, []);
  const changed = (answer: api.IconThemeList) => {
    setList(answer);
    followIconTheme(answer);
  };
  const choose = (id: string) => {
    api.useIconTheme(id).then(changed, (problem: Error) => toast(t('设置没有保存：{0}', problem.message), { tone: 'error' }));
  };
  const remove = (theme: api.IconThemeSummary) => {
    api.removeIconTheme(theme.id).then(answer => {
      changed(answer);
      toast(t('已移除文件图标主题「{0}」', theme.label), { routine: true });
    }, (problem: Error) => toast(t('没有移除：{0}', problem.message), { tone: 'error' }));
  };
  const installed = (answer: Awaited<ReturnType<typeof api.installIconTheme>>) => {
    changed(answer);
    setImporting(false);
    const first = answer.imported.themes[0];
    if (first) toast(first.did === 'updated' ? t('文件图标主题「{0}」已更新', first.label) : t('已导入文件图标主题「{0}」：打开它右边的开关就换成这套图标', first.label), { routine: true });
  };
  return (
    <>
      <h3 className="comp-group" data-setting="iconTheme" tabIndex={-1}>{t('文件图标')}</h3>
      <div className="comp-lead">{t('侧栏和标签页里文件、文件夹的图标，同一时间用一套；也可以导入 VS Code 的文件图标主题。')}</div>
      {error && <div className="comp-problem" role="alert">{error}</div>}
      {list && <div className="comp-themes">
        {list.themes.map(theme => <ThemeRow key={theme.id} theme={theme} current={list.current} choose={choose} remove={remove} />)}
        <button type="button" className="comp-theme-add" aria-expanded={importing} onClick={() => setImporting(!importing)}>
          <span className="comp-icon" aria-hidden="true"><Icon name="plus" /></span>
          <span className="comp-name">{t('导入主题')}</span>
        </button>
      </div>}
      {list?.missing && <div className="comp-note comp-theme-missing">{t('设置里用的主题 {0} 已经不在了，现在用的是 Gallery 原生。', list.missing)}</div>}
      {importing && <ThemeImport done={installed} />}
    </>
  );
}
