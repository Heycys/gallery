import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { pushLayer } from '../../lib/layers';
import { createStore, useStore } from '../../lib/store';
import { holdPeek } from '../../state/sidebar';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 原地改名（用户 2026-12-06：左侧栏所有的页面项都像 VS Code 一样直接在标题上重命名，不要输入框的蓝色圆角矩形样子，文字不偏移）：
 * 焦点在条目上时按 F2（renameOnF2），或右键 / ··· 菜单里的「重命名」，新建以后直接进，标题就地变成能改的（双击原来也是，用户 2026-12-17 第 56 条改成开标签：
 * state/tabOpen.ts ownTabOnDoubleClick）：标题的字本身（可编辑的 span，下面 RenameInput），
 * 没有边框、圆角、描边和底色，字体、字号、粗细、颜色、位置和平时的标题一模一样（sidebar.css .row-rename），正在改只看得出光标和选区，那一行是打开着的那一行的底色。
 * 原标题全选（本地文件夹里文档的文件名只选扩展名前面的部分，像文件管理器那样）。
 * Enter 或点到别处 = 改名（onSave：自定义页那几行只改它的 page.json，扩展栏改 sidebar.json 的 title，文件夹的一行改文件名，合集改它的名字），Esc = 放弃。
 * 同一篇文档在「收藏」和它的文件夹里各有一行，只在点的那一行上改。
 */
const renamingStore = createStore<string | null>(null);
/**
 * 改名框在哪一处：收藏（fav），自定义页那几行（page），扩展栏的标题（column，slug 是栏的 id），顶栏上自定义页的标题（title），或文件夹的一行
 * （folder，slug 是那一行的 data-id），或合集里的一行（coll：合集那一行 slug 是它的 id，里面一项是「合集 id/键」，3b）
 */
export type RenameScope = 'fav' | 'page' | 'column' | 'title' | 'folder' | 'coll';
const keyOf = (slug: string, scope: RenameScope) => `${scope}:${slug}`;

/** 名字用键盘定下（Enter）或放着不改（Esc）以后接着做的事：刚新建的工作簿，键盘给它的格子（newMenu.tsx）；点到别处的不算，焦点已经在读者点的地方 */
let afterNaming: (() => void) | null = null;
export const startRename = (slug: string, scope: RenameScope, then: (() => void) | null = null) => {
  afterNaming = then;
  renamingStore.set(keyOf(slug, scope));
};
/** 改名框收起（换了页面，输入框随它被拿掉时没有失焦事件）：不然回到那一页时框又冒出来 */
export const stopRename = () => {
  afterNaming = null;
  renamingStore.set(null);
};
export const useRenaming = (slug: string, scope: RenameScope) => useStore(renamingStore, key => key === keyOf(slug, scope));
/** 开着的改名框是哪一处的（`<scope>:<slug>`，没有时 null）：一栏的视口窗口让那一行一直画着（columnWindow.ts） */
export const useRenamingKey = () => useStore(renamingStore, key => key);
/** 有没有改名框开着（哪一处都算）：普通网页的「修改网页标题」没写成要重开框时，别处已经开着一个就不重开（hi-title） */
export const renamingNow = () => renamingStore.get() !== null;

/**
 * 双击里的第二下单击（e.detail > 1）：条目的单击照旧马上做它的事（文档打开、文件夹展开或收起），双击的第二下不再做一次，
 * 免得文件夹收起又展开、文档又打开一次（像 VS Code 资源管理器：单击打开，双击的第一下已经打开了）；接着的 dblclick 把页面开成它自己的标签
 * （state/tabOpen.ts ownTabOnDoubleClick），文件夹、合集的双击就是第一下的那一次展开或收起
 */
export const secondClick = (e: { detail: number }) => e.detail > 1;

/**
 * 条目上按 F2（焦点在这一行本身上、没按别的键：调用的人先看过）：开始改名，像 VS Code 的资源管理器。是 F2 时 true
 */
export function renameOnF2(e: KeyboardEvent, start: () => void) {
  if (e.key !== 'F2' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
  e.preventDefault();
  start();
  return true;
}

/**
 * 改名框里的字（一个可编辑的 span，下面 RenameInput）：只有一行字，没有别的元素。value 读写它的字，select()、setSelectionRange() 选字，
 * selectionStart、selectionEnd 是选区在字里的位置（和输入框的一样，调用的人和测试照输入框的用）
 */
export type RenameField = HTMLSpanElement & { value: string; select(): void; setSelectionRange(start: number, end: number): void; readonly selectionStart: number | null; readonly selectionEnd: number | null };

/** 字 node 里从 start 到 end 选上（超出的收到两头）；没有字时光标放在框里 */
function selectWords(field: HTMLElement, start: number, end: number) {
  const words = field.firstChild;
  const range = document.createRange();
  if (words && words.nodeType === Node.TEXT_NODE) {
    const length = (words as Text).length;
    range.setStart(words, Math.max(0, Math.min(start, length)));
    range.setEnd(words, Math.max(0, Math.min(end, length)));
  } else range.selectNodeContents(field);
  const selection = getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}
/** 选区的一头（node、offset）在框的字里的位置；不在框里时 null */
function offsetIn(field: HTMLElement, node: Node | null, offset: number): number | null {
  if (!node || !field.contains(node)) return null;
  if (node === field) return [...field.childNodes].slice(0, offset).reduce((sum, child) => sum + (child.textContent?.length ?? 0), 0);
  const range = document.createRange();
  range.selectNodeContents(field);
  range.setEnd(node, offset);
  return range.toString().length;
}
/** 给框装上输入框那几样（value、select、setSelectionRange、selectionStart、selectionEnd） */
function asField(field: HTMLSpanElement): RenameField {
  const own = field as RenameField;
  if (Object.prototype.hasOwnProperty.call(field, 'value')) return own;
  const edge = (which: 'start' | 'end') => {
    const selection = getSelection();
    if (!selection?.rangeCount) return null;
    const range = selection.getRangeAt(0);
    return which === 'start' ? offsetIn(field, range.startContainer, range.startOffset) : offsetIn(field, range.endContainer, range.endOffset);
  };
  Object.defineProperties(field, {
    value: { configurable: true, get: () => field.textContent ?? '', set: (value: string) => { field.textContent = value; } },
    selectionStart: { configurable: true, get: () => edge('start') },
    selectionEnd: { configurable: true, get: () => edge('end') },
    select: { configurable: true, value: () => selectWords(field, 0, (field.textContent ?? '').length) },
    setSelectionRange: { configurable: true, value: (start: number, end: number) => selectWords(field, start, end) },
  });
  return own;
}

/**
 * 原地改名的框。不是 <input>，是标题的字本身变成可改的（contenteditable，2026-12-16 起；用户：“重命名的时候，标题文字仍然会有一个向下偏移一两个像素的感觉，
 * 这个还是得修”）：浏览器画 <input> 里的字走的是它自己那一套，在 125%、150% 这样的缩放下比同样字号、行高的标题低一个物理像素（2026-12-16 量的：
 * 1.25 倍时英文名、1.5 倍时中英文名都低一个，100%、200% 时不低；2026-12-06 那次的像素对比只在 100% 量，所以过了、用户那里还是往下跳；
 * 多维表格的字段名 2026-11-24 就是这样改好的，src/render/kit/database/props.js headNameInput）。可编辑的字和标题是同一种排版，一个像素都不挪。只有一行：回车是确定，换行粘进来成空格，
 * 加粗之类的格式不认，粘进来、拖进来的只要文字；输入法照常（选字的时候不动它，选完再收拾）。
 * selection：先选中的那一段（本地文件夹里文档的文件名只选扩展名前面的部分，像文件管理器那样），默认全选。
 * placeholder：框里是空的时的灰字（合集、子合集刚建出来还没有名字时：「未命名合集」；sidebar.css .row-rename:empty::before）。
 * onCancel：放弃了（Esc，或改名框没确定就收起：换了页面、stopRename）；刚新建的合集用它取消新建。
 * onSave 的第三个参数是确定那一刻选区在字里的位置（[起, 止]，不在框里时 null）：普通网页的「修改网页标题」（hi-title）回车就收框，
 * 页面没写成时带着读者的字重开，光标放回读者打字的地方（selection 传回来）
 */
export function RenameInput({ title, label = t('文档标题'), onSave, onCancel, selection, placeholder }: { title: string; label?: string; onSave: (title: string, baseTitle: string, at: [number, number] | null) => void; onCancel?: () => void; selection?: [number, number]; placeholder?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const baseTitle = useRef(title);
  const done = useRef(false);
  const finish = (save: boolean, byKey = false) => {
    if (done.current) return;
    done.current = true;
    const then = byKey ? afterNaming : null;
    afterNaming = null;
    renamingStore.set(null);
    if (!save) { onCancel?.(); then?.(); return; }
    const field = ref.current ? asField(ref.current) : null;
    const start = field?.selectionStart ?? null;
    const end = field?.selectionEnd ?? null;
    const value = field?.textContent ?? '';
    onSave(value.replace(/[\r\n]+/g, ' '), baseTitle.current, start !== null && end !== null ? [start, end] : null);
    then?.();
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const field = asField(node);
    field.textContent = title;
    field.focus({ preventScroll: true });
    if (selection) field.setSelectionRange(selection[0], selection[1]); else field.select();
    field.scrollLeft = 0; // 从标题的开头看起（选中的一段在后面也是：字不挪）
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // 换行和格式（Ctrl+B 之类）一律不做：原生的 beforeinput（React 的 onBeforeInput 只有打字的字，没有 inputType）
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const refuse = (event: InputEvent) => {
      const type = event.inputType ?? '';
      if (type === 'insertParagraph' || type === 'insertLineBreak' || type.startsWith('format')) event.preventDefault();
    };
    node.addEventListener('beforeinput', refuse);
    return () => node.removeEventListener('beforeinput', refuse);
  }, []);
  // 浮动侧栏改名时不收回；Esc 放弃
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    const release = holdPeek();
    const popLayer = pushLayer(() => finishRef.current(false, true));
    // 没确定就被拿掉（没有失焦事件）：算放弃。等一拍再看：开发时 StrictMode 撤掉效果又马上重跑，那不是拿掉
    return () => {
      alive.current = false;
      popLayer();
      release();
      window.setTimeout(() => { if (!alive.current && !done.current) { done.current = true; onCancelRef.current?.(); } }, 0);
    };
  }, []);

  // 打字、粘贴、输入法选完以后：框里只留一行字（换行成空格，别的元素拿掉；删空以后浏览器留下的 <br> 也拿掉，好让 placeholder 出来），光标留在原处
  const tidy = () => {
    const field = ref.current;
    if (!field) return;
    const words = field.textContent ?? '';
    const flat = words.replace(/[\r\n]+/g, ' ');
    const plain = field.childNodes.length === 0 || (field.childNodes.length === 1 && field.firstChild!.nodeType === Node.TEXT_NODE);
    if (flat === words && plain && (words || !field.firstChild)) return;
    const caret = asField(field).selectionEnd;
    field.textContent = flat;
    if (!flat) field.replaceChildren();
    if (caret !== null) selectWords(field, caret, caret);
  };
  // 粘进来、拖进来的只要文字（换行成空格），照打字一样进撤销
  const insertPlain = (text: string) => {
    const flat = text.replace(/[\r\n]+/g, ' ');
    if (flat) document.execCommand('insertText', false, flat);
  };

  return (
    <span
      ref={ref}
      className="row-rename"
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-label={label}
      aria-multiline={false}
      data-placeholder={placeholder}
      spellCheck={false}
      autoCorrect="off"
      autoCapitalize="off"
      onKeyDown={e => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); finish(true, true); }
      }}
      onInput={e => { if (!(e.nativeEvent as InputEvent).isComposing) tidy(); }}
      onCompositionEnd={tidy}
      onPaste={e => { e.preventDefault(); insertPlain(e.clipboardData.getData('text/plain')); }}
      onDrop={e => { e.preventDefault(); insertPlain(e.dataTransfer.getData('text/plain')); }}
      onBlur={() => finish(true)}
      onClick={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
    />
  );
}
