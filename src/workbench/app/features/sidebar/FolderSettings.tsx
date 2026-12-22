import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../components/Icon';
import { MenuList, type MenuEntry } from '../../components/Menu';
import { openPopover } from '../../components/Popover';
import { toast } from '../../components/Toast';
import { pushLayer } from '../../lib/layers';
import { growFrom, useFadesOut } from '../../lib/menuMotion';
import { holdFocus } from '../../lib/modalFocus';
import { clamp, cls } from '../../lib/util';
import * as api from '../../workspace/api';
import { workspaceStore } from '../../workspace/store';
import { leftoversChanged } from './LeftoversNote';
import { draftProblem, newFormatId, splitExtensions } from '../../../../shared/custom-formats.mjs';
import { t, told } from '../../../../shared/i18n/index.mjs';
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
 * 文件夹自己添加的格式（0.5.2，用户 2026-12-21：“你可以在显示的格式最下面放一个按钮，‘添加新格式’，可以搞一个二级选项卡，用户去输入名称，以及输入这些后缀，
 * 中间用空格或逗号什么的隔开即可，然后点击保存，就可以变成一个新的文件格式圆角卡片接在后面，默认是勾选上的”；docs/folders.md「A folder's own formats」）：
 * 九块下面一个淡灰的文字按钮「添加新格式」（带加号，扁平、没有边框，悬停灰底），点了在卡片旁边开一张小卡片（FormatDraft：名称、后缀两个输入框，后缀用空格、
 * 逗号、顿号或分号隔开，点可写可不写；Enter 或「保存」存，Esc、点到外面不存就关），存好了一块新的圆角小块接在九块后面、勾着；名字空着、后缀和内置的格式或别的
 * 自己添加的格式重了、名字重了，小卡片里一行短短的红字说是哪个，不存。自己添加的那几块点一下勾上或取消，和内置的一样；右键是一个菜单（编辑…、删除），编辑…开的是
 * 同一张小卡片，多一个淡红底的「删除」。整份格式（formats）存一次，和别的开关一样排队、存不进去就退回去。没写过 formats 的文件夹一块也没有，
 * 九块后面直接是「添加新格式」（用户 2026-12-21：“去掉那个默认的 VSIX 格式块”）。
 * 文件夹自己的设置文件（.gitignore、Obsidian 的 .obsidian/app.json）太大（超过 1 MB）、指到文件夹外面或读不了时，按没有这个文件处理，标题下面一行灰字说是哪几个
 * （answer.unread；只在有的时候出现。2026-12-12 Astra 的安全检查：这些文件按句柄、限量读）。
 * 迁移留下的旧资料（0.5.2，LeftoversNote.tsx）：这个文件夹里有迁移时留在原处的旧资料、或读者说过收不收时，开关那一组最后多一个「收起迁移留下的旧资料」
 * （answer.leftovers）：开着是收起来了（hidden），关着是照常列出（shown）；拨了，侧栏那张小卡片跟着变（只给一次的卡片不再出来）。
 * 存在 Gallery 的数据目录（project.json），不写进用户的文件夹。钩子：.folder-settings-note、.folder-settings、.folder-settings-head、.folder-settings-group、.folder-attachments、
 * .folder-exclude、.comp-opt[data-key="gitignore" | "remoteImages" | "subpages" | "trust" | "leftovers"]、.folder-settings-formats .folder-format[data-format="<格式>"]（role="checkbox"；
 * 自己添加的多一个 data-own）、.folder-format-add、.folder-format-draft（.folder-format-draft-name、-extensions、-error、-save、-delete）、.folder-format-menu、.folder-field-error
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

type Field = keyof api.FolderSettings | 'leftovers';
type Format = api.FolderFormat;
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
  const [leftovers, setLeftovers] = useState<api.FolderSettingsAnswer['leftovers']>(undefined);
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
  /** 开着的添加 / 编辑格式的小卡片（editing：编辑的那一个，添加时 null）和自己添加的一块上的右键菜单 */
  const [draft, setDraft] = useState<{ anchor: HTMLElement; editing: Format | null } | null>(null);
  const [formatMenu, setFormatMenu] = useState<{ format: Format; anchor: HTMLElement; point: { x: number; y: number } } | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let live = true;
    api.folderSettings(id).then(answer => {
      if (!live) return;
      const { settings } = answer;
      known.current = { attachments: settings.attachments, exclude: settings.exclude.join('\n') };
      typed.current = { attachments: settings.attachments, exclude: settings.exclude.join('\n') };
      setDefaults(answer.defaults);
      setUnread((answer.unread ?? []).map(each => each.file));
      setLeftovers(answer.leftovers);
      setShown(settings);
      setAttachments(settings.attachments);
      setExclude(typed.current.exclude);
    }, (problem: Error) => { if (live) setError(problem.message); });
    return () => { live = false; };
  }, [id]);
  // 从网页顶上的话点进来的：光标停在「允许联网」上（那一行淡淡地亮一下），不在第一个输入框里
  useEffect(() => { if (shown) (focus === 'trust' ? trust.current : first.current)?.focus(); }, [Boolean(shown)]);

  /** 一项一个请求，排成一队：服务器按次读了 project.json 再写，两个同时到会互相盖掉 */
  const send = (field: Field, value: string | string[] | boolean | Format[], undo: () => void) => {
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
    const hidden = [...FORMAT_SWITCHES.map(each => each.format as string), ...(shown.formats ?? []).map(each => each.id)].filter(each => (each === format ? !on : before.includes(each)));
    setShown({ ...shown, hidden });
    setErrors(now => (now.hidden ? { ...now, hidden: '' } : now));
    send('hidden', hidden, () => setShown(now => (now ? { ...now, hidden: before } : now)));
  };
  /**
   * 自己添加的格式存一次（整份 formats，排队；存不进去就退回去，红字在「显示的格式」下面）：添加（勾着）、改了名字或后缀、删掉（它在 hidden 里的
   * 那一项服务器一起拿掉）
   */
  const saveFormats = (formats: Format[]) => {
    if (!shown) return;
    const before = { formats: shown.formats ?? [], hidden: shown.hidden ?? [] };
    const ids = new Set(formats.map(each => each.id));
    setShown({ ...shown, formats, hidden: before.hidden.filter(each => ids.has(each) || !before.formats.some(own => own.id === each)) });
    setErrors(now => (now.formats ? { ...now, formats: '' } : now));
    send('formats', formats, () => setShown(now => (now ? { ...now, ...before } : now)));
  };
  /** 小卡片的「保存」：添加的接在最后，编辑的留在原处（id 不变：勾不勾着跟着它） */
  const saveDraft = (name: string, extensions: string[]) => {
    if (!shown || !draft) return;
    const own = shown.formats ?? [];
    const editing = draft.editing;
    saveFormats(editing ? own.map(each => (each.id === editing.id ? { ...each, name, extensions } : each)) : [...own, { id: newFormatId(), name, extensions }]);
    setDraft(null);
  };
  const deleteFormat = (format: Format) => {
    if (!shown) return;
    saveFormats((shown.formats ?? []).filter(each => each.id !== format.id));
    setDraft(null);
  };
  /** 开关一拨就存，存不进去就拨回去 */
  const flip = (field: 'gitignore' | 'remoteImages' | 'trust' | 'subpages', value: boolean | 'restricted' | 'trusted') => {
    if (!shown) return;
    const before = shown[field];
    setShown({ ...shown, [field]: value });
    setErrors(now => (now[field] ? { ...now, [field]: '' } : now));
    send(field, value, () => setShown(now => (now ? { ...now, [field]: before } : now)));
  };
  /** 收起迁移留下的旧资料：和别的开关一样排队、存不进去就拨回去；存好了侧栏的小卡片跟着服务器答的变 */
  const flipLeftovers = (on: boolean) => {
    if (!leftovers) return;
    const before = leftovers;
    setLeftovers({ ...before, state: on ? 'hidden' : 'shown' });
    setErrors(now => (now.leftovers ? { ...now, leftovers: '' } : now));
    const run = async () => {
      try {
        const answer = await api.setFolderLeftovers(id, on ? 'hidden' : 'shown');
        leftoversChanged(id, answer.leftovers);
        if (alive.current) setLeftovers(answer.leftovers);
      } catch (problem) {
        const said = (problem as Error).message || t('操作失败');
        if (alive.current) { setLeftovers(before); setErrors(now => ({ ...now, leftovers: said })); }
        else toast(said, { tone: 'error' });
      }
    };
    queue.current = queue.current.then(run);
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
    <div ref={card} className="link-form folder-settings" onKeyDown={onKeyDown}>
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
            {leftovers && <Toggle keyName="leftovers" label={t('收起迁移留下的旧资料')} tip={t('迁移时留在原处的旧导出件、素材和工具不在侧栏、搜索和 @ 提及里列出；文件不动，链接和历史照常；以后新放进去的文件照常列出')} on={leftovers.state === 'hidden'} error={errors.leftovers} onChange={flipLeftovers} />}
          </div>
          <div className="folder-settings-group folder-settings-formats">
            <span className="folder-field-name folder-formats-name" data-tip={t('没勾选的格式不在侧栏、搜索和 @ 提及里列出；文件和历史版本都留着，网页照样读得到它们')}>{t('显示的格式')}</span>
            <div className="folder-formats" role="group" aria-label={t('显示的格式')}>
              {FORMAT_SWITCHES.map(each => (
                <FormatBox key={each.format} format={each.format} label={each.label()} tip={each.tip()} on={!(shown.hidden ?? []).includes(each.format)} onChange={on => flipFormat(each.format, on)} />
              ))}
              {(shown.formats ?? []).map(each => (
                <FormatBox key={each.id} format={each.id} own label={each.name} tip={each.extensions.join('、')} on={!(shown.hidden ?? []).includes(each.id)} onChange={on => flipFormat(each.id, on)}
                  onMenu={(e: MouseEvent<HTMLButtonElement>) => { e.preventDefault(); setDraft(null); setFormatMenu({ format: each, anchor: e.currentTarget, point: { x: e.clientX, y: e.clientY } }); }} />
              ))}
            </div>
            <button ref={addButton} type="button" className="folder-format-add" aria-haspopup="dialog" aria-expanded={Boolean(draft && !draft.editing)} onClick={e => { setFormatMenu(null); setDraft(draft && !draft.editing ? null : { anchor: e.currentTarget, editing: null }); }}>
              <Icon name="plus" /><span>{t('添加新格式')}</span>
            </button>
            {(errors.hidden || errors.formats) && <div className="folder-field-error" role="alert">{errors.hidden || errors.formats}</div>}
          </div>
          {draft && card.current && (
            <FormatDraft key={draft.editing?.id ?? 'new'} card={card.current} anchor={draft.anchor} editing={draft.editing} others={(shown.formats ?? []).filter(each => each.id !== draft.editing?.id)}
              onSave={saveDraft} onDelete={deleteFormat} onClose={() => setDraft(null)} />
          )}
          {formatMenu && (
            <FormatMenu point={formatMenu.point} back={formatMenu.anchor} onClose={() => setFormatMenu(null)} entries={[
              { icon: 'rename', label: t('编辑…'), onSelect: () => setDraft({ anchor: formatMenu.anchor, editing: formatMenu.format }) },
              { icon: 'trash', label: t('删除'), danger: true, onSelect: () => deleteFormat(formatMenu.format) },
            ]} />
          )}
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
 * 点一下勾上或取消。钩子 .folder-format[data-format="<格式>"][aria-checked]；自己添加的（own）多一个 data-own，右键是它的菜单（onMenu）
 */
function FormatBox({ format, label, tip, on, own, onChange, onMenu }: { format: string; label: string; tip: string; on: boolean; own?: boolean; onChange: (on: boolean) => void; onMenu?: (e: MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button type="button" role="checkbox" className="folder-format" data-key="hidden" data-format={format} data-own={own ? '' : undefined} aria-checked={on} aria-label={label} data-tip={tip} onClick={() => onChange(!on)} onContextMenu={onMenu}>
      <span className="folder-format-name">{label}</span>
      <span className={cls('folder-check', on && 'on')}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.25 8.4 3.2 3.2 6.3-7.2" /></svg>
      </span>
    </button>
  );
}

/** 小卡片（和子菜单一样贴在设置卡片旁边：右边放不下就放左边）的位置：横着贴 card 的边，竖着和 anchor 的顶对齐，再限制在视口内 */
function placeBeside(el: HTMLElement, card: HTMLElement, anchor: HTMLElement) {
  const c = card.getBoundingClientRect();
  const a = anchor.getBoundingClientRect();
  const w = el.offsetWidth, h = el.offsetHeight, m = 8;
  let x = c.right + 4;
  if (x + w > innerWidth - m) x = c.left - w - 4;
  let y = a.top - 8;
  if (y + h > innerHeight - m) y = a.bottom - h + 8;
  el.style.left = `${clamp(x, m, Math.max(m, innerWidth - w - m))}px`;
  el.style.top = `${clamp(y, m, Math.max(m, innerHeight - h - m))}px`;
}

/**
 * 添加 / 编辑一种格式的小卡片（.menu.menu-sub：在它里面按下不算点在设置卡片外面，Popover.tsx）。名称、后缀两个输入框（后缀用空格、逗号、顿号或分号隔开，
 * 点可写可不写，src/shared/custom-formats.mjs splitExtensions），下面一行红字（draftProblem：和服务器同一套规矩），「保存」是淡蓝底的主按钮，编辑时左边多一个
 * 淡红底的「删除」。Enter 存，Esc（浮层栈最上面一层）、在它以外的地方按下（设置卡片里也算）不存就关；Tab 在它里面转，关上时焦点还给打开它的那一块或按钮。
 * 输入框里的 Enter 不再往上冒到设置卡片（它的 Enter 是存附件位置的）
 */
function FormatDraft({ card, anchor, editing, others, onSave, onDelete, onClose }: { card: HTMLElement; anchor: HTMLElement; editing: Format | null; others: Format[]; onSave: (name: string, extensions: string[]) => void; onDelete: (format: Format) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(editing?.name ?? '');
  const [extensions, setExtensions] = useState(editing ? editing.extensions.join(' ') : '');
  const [problem, setProblem] = useState('');
  useFadesOut(ref);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => placeBeside(el, card, anchor);
    place();
    growFrom(el, anchor.getBoundingClientRect());
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [anchor]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const release = holdFocus(el, { first: () => nameRef.current, back: () => anchor });
    const popLayer = pushLayer(onClose);
    // 在它以外按下就关（设置卡片里也算：拨一个开关、点别的格式）；按在「添加新格式」上由它自己的点击管（再点一下关上）
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (el.contains(target) || (!editing && anchor.contains(target))) return;
      onClose();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => { document.removeEventListener('pointerdown', onDown, true); popLayer(); release(); };
  }, []);
  // 设置卡片里那些格式的名字（在界面的语言里）：和它们重了的说它们的名字
  const names = Object.fromEntries(FORMAT_SWITCHES.map(each => [each.format, each.label()]));
  const save = () => {
    const draft = { name, extensions: splitExtensions(extensions) };
    const wrong = draftProblem(draft, others, names);
    if (wrong) { setProblem(told(wrong) ?? ''); return; }
    onSave(name.trim(), draft.extensions);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.target as Element).matches('input')) { e.preventDefault(); e.stopPropagation(); save(); }
  };
  return createPortal(
    <div ref={ref} className="menu menu-sub folder-format-draft" role="dialog" aria-label={editing ? t('编辑格式') : t('添加新格式')} onKeyDown={onKeyDown}>
      <label className="folder-field">
        <span className="folder-field-name">{t('名称')}</span>
        <input ref={nameRef} className="pop-input folder-format-draft-name" autoComplete="off" spellCheck={false} placeholder={t('比如 Python')} value={name} onChange={e => { setName(e.target.value); setProblem(''); }} />
      </label>
      <label className="folder-field">
        <span className="folder-field-name">{t('后缀')}</span>
        <input className="pop-input folder-format-draft-extensions" autoComplete="off" spellCheck={false} placeholder={t('比如 .py .pyi，用空格或逗号隔开')} value={extensions} onChange={e => { setExtensions(e.target.value); setProblem(''); }} />
      </label>
      {problem && <div className="folder-field-error folder-format-draft-error" role="alert">{problem}</div>}
      <div className="folder-format-draft-actions">
        {editing && <button type="button" className="dialog-btn danger primary folder-format-draft-delete" onClick={() => onDelete(editing)}>{t('删除')}</button>}
        <button type="button" className="dialog-btn primary folder-format-draft-save" onClick={save}>{t('保存')}</button>
      </div>
    </div>,
    document.body,
  );
}

/** 自己添加的一块上的右键菜单（编辑…、删除）：开在指针处，和设置卡片同时开着（.menu-sub）；Esc、点到外面、选了一项就关，焦点还给那一块 */
function FormatMenu({ point, back, entries, onClose }: { point: { x: number; y: number }; back: HTMLElement; entries: MenuEntry[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useFadesOut(ref);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, m = 8;
    el.style.left = `${clamp(point.x + w > innerWidth - m ? point.x - w : point.x, m, Math.max(m, innerWidth - w - m))}px`;
    el.style.top = `${clamp(point.y + h > innerHeight - m ? point.y - h : point.y, m, Math.max(m, innerHeight - h - m))}px`;
    growFrom(el, point);
  }, []);
  useEffect(() => {
    const el = ref.current;
    const popLayer = pushLayer(onClose);
    const onDown = (e: PointerEvent) => { if (!el?.contains(e.target as Node)) onClose(); };
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      popLayer();
      const now = document.activeElement;
      if ((!now || now === document.body || el?.contains(now)) && back.isConnected) back.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div ref={ref} className="menu menu-sub folder-format-menu" role="menu">
      <MenuList entries={entries} onDone={onClose} />
    </div>,
    document.body,
  );
}
