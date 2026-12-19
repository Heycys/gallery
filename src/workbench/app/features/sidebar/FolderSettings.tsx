import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { openPopover } from '../../components/Popover';
import { toast } from '../../components/Toast';
import { cls } from '../../lib/util';
import * as api from '../../workspace/api';
import { workspaceStore } from '../../workspace/store';
import { t } from '../../../../shared/i18n/index.mjs';
import '../preferences/preferences.css';

/**
 * 文件夹设置…（本地文件夹那一栏的 ··· 菜单，P4b；docs/folders.md「The settings」）。2026-12-06 照用户的话整理过三回：
 * “文件夹设置选项卡感觉有些乱，保存按钮放到右上角”；“这个的问题在于字太多了，这些灰色字，都不要写，光标可以停那一会以黑色框提示词出现，什么叫信任或受限，
 * 一个运行联网按钮开关不就可以了吗”；“这个选项卡不需要加保存按钮”。
 * 现在：菜单一样的卡片，最上面一行是「文件夹设置」和文件夹的名字（灰），下面两组，组与组之间只空一点、不画线。每一项只有名字，没有灰色小字；
 * 原来小字说的话是光标停在名字上（开关是整一行）时出来的黑色提示（data-tip，等待时间是工作台的 TIP_DELAY），缩成一句。
 * 附件位置（一个输入框，空着是默认：Obsidian 的设置或每篇文档旁边的 assets/，占位符说是哪个；库里的子文件夹单独添加时，Obsidian 的位置换算进这个文件夹，
 * 在它外面的、库的根目录都放这个文件夹的根上，占位符说「这个文件夹的根目录」：answer.defaults.up，2026-12-16 Obsidian 对齐 K2）、排除的路径（一行一个，.gitignore 的写法）；
 * 按 .gitignore 跳过、显示远程图片、同名文件夹作为子页面（S3：一页和旁边同名的文件夹在侧栏里算一行，默认开，关了存 subpages: false）、允许联网四个开关
 * （.comp-opt：名字，右边是开关）。允许联网关着是 project.json 的 trust: "restricted"（默认），开着是 "trusted"。
 * 没有保存按钮，改了就生效、存好了什么都不说：开关一拨就存（存不进去就拨回去）；两个输入框在失去焦点或按 Enter 时存（排除的路径是多行框，Enter 照旧换行，
 * 失去焦点时存）；存不进去（比如附件位置不是文件夹里的路径）就在那一项下面用一行红字说原因，框里的字留着，不存，卡片不关；再改那一项红字就收起。
 * Esc、点到外面、窗口失去焦点关卡片之前（卸下时）先把正在编辑的那一项存了：那时卡片已经没了，存不进去就用提示条说原因。存的都是一项一个请求，排成一队，先来先存。
 * 第三组「显示的格式」（MF-1）：每种能隐藏的格式一块（默认都勾着），取消勾选的不在侧栏、搜索、@ 提及和添加时的计数里列出；文件、它的文件 id、收藏和
 * 历史版本都留着，再勾上就回来；文件夹里的网页照样读得到它（docs/folders.md「Which formats show」）。Gallery 文档（单个 .html）总是显示，没有这一块。
 * 用户 2026-12-13：“文件夹设置选项卡太宽了，然后显示的格式里面，不要一个格式一行，那太长了，就一个格式+旁边一个像待办一样的打勾正方形块就好，然后一行就可以放几个格式，
 * 格式+打勾放到一个个圆角矩形里面”：卡片宽 300，每种格式是一个圆角的小块（名字，右边一个和待办一样的方形勾选框：16px、5px 圆角、灰线，勾上是柔和的蓝底白勾），
 * 一行放得下几个放几个（flex 折行）。点一下就把整份要隐藏的列表（hidden）存一次，和别的开关一样排队、存不进去就拨回去。
 * 文件夹自己的设置文件（.gitignore、Obsidian 的 .obsidian/app.json）太大（超过 1 MB）、指到文件夹外面或读不了时，按没有这个文件处理，标题下面一行灰字说是哪几个
 * （answer.unread；只在有的时候出现。2026-12-12 Astra 的安全检查：这些文件按句柄、限量读）。
 * 存在 Gallery 的数据目录（project.json），不写进用户的文件夹。钩子：.folder-settings-note、.folder-settings、.folder-settings-head、.folder-settings-group、.folder-attachments、
 * .folder-exclude、.comp-opt[data-key="gitignore" | "remoteImages" | "subpages" | "trust"]、.folder-settings-formats .folder-format[data-format="<格式>"]（role="checkbox"）、.folder-field-error
 */
export function openFolderSettings(anchor: HTMLElement, id: string, ownerKey?: string, { point, focus }: { point?: { x: number; y: number }; focus?: 'trust' } = {}) {
  openPopover({
    anchor,
    ownerKey,
    placement: anchor.closest('.row, .sec-head') ? 'right-start' : 'bottom-start',
    ...(point ? { point } : {}),
    className: 'menu-wide link-form-pop folder-settings-pop',
    content: () => <FolderSettingsCard id={id} focus={focus} />,
  });
}

/**
 * 网页顶上「这个页面要联网，可以在文件夹设置里打开「允许联网」」里的「文件夹设置」被点了（页面说 folder-settings，session/connection.ts）：
 * 这个文档所在的文件夹的设置卡片，开在点的那个地方（at 是框里的坐标），光标停在「允许联网」那一项上（用户 2026-12-13：“点击文件夹设置就自动打开那个选项卡，不然要找半天”）。
 * 文档的文件夹不在了（没登记）就什么也不开
 */
export function openFolderSettingsFor(entry: string, frame: HTMLElement, ask: { focus: string | null; at: { x: number; y: number } | null }) {
  const id = workspaceStore.get().reports[entry]?.workspace;
  if (!id || !workspaceStore.get().folders[id]) return;
  const box = frame.getBoundingClientRect();
  openFolderSettings(frame, id, 'page-folder-settings', { ...(ask.at ? { point: { x: box.left + ask.at.x, y: box.top + ask.at.y } } : {}), ...(ask.focus === 'allow-net' ? { focus: 'trust' as const } : {}) });
}

type Field = keyof api.FolderSettings;
const linesOf = (text: string) => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
/**
 * 「显示的格式」里的开关：格式注册表的 id（和服务器的 HIDEABLE_FORMATS 一一对应，src/shared/folders.mjs；tests/unit/folder-formats.mjs 查），
 * 名字和提示里的后缀
 */
const FORMAT_SWITCHES = [
  { format: 'markdown', label: () => 'Markdown', tip: () => '.md、.markdown' },
  { format: 'web-html', label: () => t('网页'), tip: () => t('.html、.htm（Gallery 文档总是显示）') },
  { format: 'csv', label: () => 'CSV', tip: () => '.csv、.tsv' },
  { format: 'jsonl', label: () => 'JSONL', tip: () => '.jsonl、.ndjson' },
  { format: 'xlsx', label: () => 'Excel', tip: () => '.xlsx、.xlsm' },
  { format: 'text', label: () => t('文本'), tip: () => '.txt、.log' },
  { format: 'json', label: () => 'JSON', tip: () => '.json' },
  { format: 'yaml', label: () => 'YAML', tip: () => '.yaml、.yml' },
  { format: 'latex', label: () => 'LaTeX', tip: () => '.tex、.bib、.sty、.cls、.ltx、.dtx、.ins、.bst' },
] as const;

function FolderSettingsCard({ id, focus }: { id: string; focus?: 'trust' }) {
  const name = workspaceStore.get().folders[id]?.name ?? '';
  const [defaults, setDefaults] = useState<api.FolderSettingsAnswer['defaults'] | null>(null);
  const [unread, setUnread] = useState<string[]>([]);
  const [shown, setShown] = useState<api.FolderSettings | null>(null);
  const [attachments, setAttachments] = useState('');
  const [exclude, setExclude] = useState('');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [error, setError] = useState('');
  const first = useRef<HTMLInputElement>(null);
  const trust = useRef<HTMLButtonElement>(null);
  /** 存着的（或正在存的）输入框的字，和输入框里现在的字：卸下时、失去焦点时比一比，不一样才存 */
  const known = useRef<{ attachments: string; exclude: string } | null>(null);
  const typed = useRef({ attachments: '', exclude: '' });
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const alive = useRef(true);

  useEffect(() => {
    let live = true;
    api.folderSettings(id).then(answer => {
      if (!live) return;
      const { settings } = answer;
      known.current = { attachments: settings.attachments, exclude: settings.exclude.join('\n') };
      typed.current = { attachments: settings.attachments, exclude: settings.exclude.join('\n') };
      setDefaults(answer.defaults);
      setUnread((answer.unread ?? []).map(each => each.file));
      setShown(settings);
      setAttachments(settings.attachments);
      setExclude(typed.current.exclude);
    }, (problem: Error) => { if (live) setError(problem.message); });
    return () => { live = false; };
  }, [id]);
  // 从网页顶上的话点进来的：光标停在「允许联网」上（那一行淡淡地亮一下），不在第一个输入框里
  useEffect(() => { if (shown) (focus === 'trust' ? trust.current : first.current)?.focus(); }, [Boolean(shown)]);

  /** 一项一个请求，排成一队：服务器按次读了 project.json 再写，两个同时到会互相盖掉 */
  const send = (field: Field, value: string | string[] | boolean, undo: () => void) => {
    const run = async () => {
      try {
        await api.setFolderSettings(id, { [field]: value } as Partial<api.FolderSettings>);
        if (alive.current) setErrors(now => (now[field] ? { ...now, [field]: '' } : now));
      } catch (problem) {
        undo();
        const said = (problem as Error).message || t('操作失败');
        if (alive.current) setErrors(now => ({ ...now, [field]: said }));
        else toast(said, { tone: 'error' }); // 卡片已经关了（Esc、点到外面）：红字没有地方放
      }
    };
    queue.current = queue.current.then(run);
  };
  /** 输入框里的字存下来（失去焦点、Enter、卡片卸下时）：和存着的一样就不存 */
  const commit = (field: 'attachments' | 'exclude') => {
    const stored = known.current;
    if (!stored) return;
    const text = typed.current[field];
    const value = field === 'attachments' ? text.trim() : linesOf(text).join('\n');
    if (value === stored[field]) return;
    const before = stored[field];
    stored[field] = value;
    send(field, field === 'attachments' ? value : linesOf(text), () => { if (known.current?.[field] === value) known.current[field] = before; });
  };
  const type = (field: 'attachments' | 'exclude', text: string) => {
    typed.current[field] = text;
    (field === 'attachments' ? setAttachments : setExclude)(text);
    setErrors(now => (now[field] ? { ...now, [field]: '' } : now));
  };
  /** 「显示的格式」里拨一下：整份要隐藏的列表存一次（按开关的次序），存不进去就拨回去 */
  const flipFormat = (format: string, on: boolean) => {
    if (!shown) return;
    const before = shown.hidden ?? [];
    const hidden = FORMAT_SWITCHES.map(each => each.format as string).filter(each => (each === format ? !on : before.includes(each)));
    setShown({ ...shown, hidden });
    setErrors(now => (now.hidden ? { ...now, hidden: '' } : now));
    send('hidden', hidden, () => setShown(now => (now ? { ...now, hidden: before } : now)));
  };
  /** 开关一拨就存，存不进去就拨回去 */
  const flip = (field: 'gitignore' | 'remoteImages' | 'trust' | 'subpages', value: boolean | 'restricted' | 'trusted') => {
    if (!shown) return;
    const before = shown[field];
    setShown({ ...shown, [field]: value });
    setErrors(now => (now[field] ? { ...now, [field]: '' } : now));
    send(field, value, () => setShown(now => (now ? { ...now, [field]: before } : now)));
  };
  // 卸下（Esc、点到外面、窗口失去焦点、换了别的浮层）：正在编辑的那一项先存了
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; commit('attachments'); commit('exclude'); };
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.target as Element).matches('input')) { e.preventDefault(); commit('attachments'); }
  };
  const placeholder = !defaults ? '' : defaults.obsidian
    ? t('照 Obsidian 的设置：{0}', defaults.attachments ? `${defaults.attachments}/` : defaults.up ? t('这个文件夹的根目录') : t('库的根目录'))
    : t('每篇文档旁边的 assets/');

  return (
    <div className="link-form folder-settings" onKeyDown={onKeyDown}>
      <div className="folder-settings-top">
        <div className="folder-settings-head"><span>{t('文件夹设置')}</span><span className="folder-settings-name">{name}</span></div>
      </div>
      {error && <div className="link-error" role="alert">{error}</div>}
      {unread.length > 0 && <div className="folder-settings-note">{t('{0} 太大或读不了，按没有处理', unread.join('、'))}</div>}
      {!shown ? (
        !error && <div className="menu-empty">{t('正在读取…')}</div>
      ) : (
        <>
          <div className="folder-settings-group">
            <label className="folder-field">
              <span className="folder-field-name" data-tip={t('粘贴的图片放这里：/ 是根目录，./ 是文档所在的文件夹')}>{t('附件位置')}</span>
              <input ref={first} className="pop-input folder-attachments" name="attachments" autoComplete="off" spellCheck={false} placeholder={placeholder} value={attachments} onChange={e => type('attachments', e.target.value)} onBlur={() => commit('attachments')} />
              {errors.attachments && <span className="folder-field-error" role="alert">{errors.attachments}</span>}
            </label>
            <label className="folder-field">
              <span className="folder-field-name" data-tip={t('一行一个，写法同 .gitignore，排除的不在侧栏显示')}>{t('排除的路径')}</span>
              <textarea className="pop-input folder-exclude" name="exclude" rows={3} spellCheck={false} placeholder={t('比如 归档/ 或 *.draft.md')} value={exclude} onChange={e => type('exclude', e.target.value)} onBlur={() => commit('exclude')} />
              {errors.exclude && <span className="folder-field-error" role="alert">{errors.exclude}</span>}
            </label>
          </div>
          <div className="folder-settings-group folder-settings-switches">
            <Toggle keyName="gitignore" label={t('按 .gitignore 跳过')} tip={t('.gitignore 里写了的文件和文件夹不列出')} on={shown.gitignore} error={errors.gitignore} onChange={on => flip('gitignore', on)} />
            <Toggle keyName="remoteImages" label={t('显示远程图片')} tip={t('关掉后，网上的图片显示成灰色方块，不去下载')} on={shown.remoteImages} error={errors.remoteImages} onChange={on => flip('remoteImages', on)} />
            {/* 子页面（S3，docs/folders.md「Subpages」）：默认开；关了，一页和它旁边的同名文件夹在侧栏里各是一行，什么都不写进文件 */}
            <Toggle keyName="subpages" label={t('同名文件夹作为子页面')} tip={t('一页（Gallery 文档、Markdown）旁边和它同名的文件夹，在侧栏里收在这一页下面；关掉后各是一行')} on={shown.subpages !== false} error={errors.subpages} onChange={on => flip('subpages', on)} />
            <Toggle keyName="trust" refer={trust} pointed={focus === 'trust'} label={t('允许联网')} tip={t('文件夹里的网页（.html）能访问网上的 https 地址；关着时尽量拦下它们联网，不保证完全隔离')} on={shown.trust === 'trusted'} error={errors.trust} onChange={on => flip('trust', on ? 'trusted' : 'restricted')} />
          </div>
          <div className="folder-settings-group folder-settings-formats">
            <span className="folder-field-name folder-formats-name" data-tip={t('没勾选的格式不在侧栏、搜索和 @ 提及里列出；文件和历史版本都留着，网页照样读得到它们')}>{t('显示的格式')}</span>
            <div className="folder-formats" role="group" aria-label={t('显示的格式')}>
              {FORMAT_SWITCHES.map(each => (
                <FormatBox key={each.format} format={each.format} label={each.label()} tip={each.tip()} on={!(shown.hidden ?? []).includes(each.format)} onChange={on => flipFormat(each.format, on)} />
              ))}
            </div>
            {errors.hidden && <div className="folder-field-error" role="alert">{errors.hidden}</div>}
          </div>
        </>
      )}
    </div>
  );
}

/** 一个开关行（组件列表里展开后的开关一样：.comp-opt，名字，右边是开关）；提示在整一行上；存不进去时一行红字在它下面 */
function Toggle({ keyName, label, tip, on, error, refer, pointed, onChange }: { keyName: string; label: string; tip: string; on: boolean; error?: string; refer?: RefObject<HTMLButtonElement | null>; pointed?: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="folder-switch">
      <button ref={refer} type="button" role="switch" className={cls('comp-opt', pointed && 'pointed')} data-key={keyName} aria-checked={on} aria-label={label} data-tip={tip} onClick={() => onChange(!on)}>
        <span className="comp-opt-text"><span className="comp-toggle-name">{label}</span></span>
        <span className={cls('mi-switch', on && 'on')}><span /></span>
      </button>
      {error && <div className="folder-field-error" role="alert">{error}</div>}
    </div>
  );
}

/**
 * 「显示的格式」里的一块：圆角的小块，名字加右边的勾选框（和待办一样的方形，.folder-check）；整块是一个按钮（role="checkbox"），提示是它的扩展名，
 * 点一下勾上或取消。钩子 .folder-format[data-format="<格式>"][aria-checked]
 */
function FormatBox({ format, label, tip, on, onChange }: { format: string; label: string; tip: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="checkbox" className="folder-format" data-key="hidden" data-format={format} aria-checked={on} aria-label={label} data-tip={tip} onClick={() => onChange(!on)}>
      <span className="folder-format-name">{label}</span>
      <span className={cls('folder-check', on && 'on')}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.25 8.4 3.2 3.2 6.3-7.2" /></svg>
      </span>
    </button>
  );
}
