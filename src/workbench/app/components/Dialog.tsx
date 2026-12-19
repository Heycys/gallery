import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDimFadesOut } from '../lib/afterimage';
import { pushLayer } from '../lib/layers';
import { useModalFocus } from '../lib/modalFocus';
import { createStore, useStore } from '../lib/store';
import { cls } from '../lib/util';

/** 通用确认对话框：choose() 返回用户点的按钮 id；按 Esc 或点遮罩返回 cancelId */
export interface DialogAction { id: string; label: string; primary?: boolean; danger?: boolean }
/** 带一个输入框的对话框（askText）：框里先填 value，selected 是先选中的那一段（默认全选），label 是它的无障碍名字 */
interface DialogInput { value: string; label: string; selected?: [number, number] }
interface DialogState {
  id: number;
  title: string;
  message?: string;
  actions: DialogAction[];
  cancelId: string;
  /** 打开时拿着焦点的按钮（action 的 id；没写是主按钮）：问的是别人递来的事（PDF 里的外链）时给「取消」，顺手的一下回车不替读者答应 */
  focus?: string;
  input?: DialogInput;
  /** 说明下面的一串条目（转换为 › 有损时列出会丢的东西，MF-18a），一行一条，多了在框里滚动 */
  items?: string[];
  resolve: (id: string) => void;
}

const dialogStore = createStore<DialogState | null>(null);
let seq = 0;

/** 现在有没有开着的确认对话框（choose 会把它按取消关掉：替不得读者答的，先看这个） */
export const dialogShown = () => dialogStore.get() !== null;

export function choose(opts: Omit<DialogState, 'resolve' | 'id'>): Promise<string> {
  dialogStore.get()?.resolve(dialogStore.get()!.cancelId);
  return new Promise(resolve => dialogStore.set({ ...opts, id: ++seq, resolve }));
}

// 输入框里现在的字（askText 读它）
let typed = '';

/**
 * 带一个输入框的对话框（恢复时原来的位置被占了，问一个新名字）：答点的按钮和框里的字；回车 = 主按钮，Esc 或点遮罩 = cancelId
 */
export async function askText(opts: Omit<DialogState, 'resolve' | 'id' | 'input'> & { input: DialogInput }): Promise<{ id: string; value: string }> {
  typed = opts.input.value;
  const id = await choose(opts);
  return { id, value: typed };
}

const finish = (id: string) => {
  const d = dialogStore.get();
  if (!d) return;
  dialogStore.set(null);
  d.resolve(id);
};

export function DialogHost() {
  const d = useStore(dialogStore);
  if (!d) return null;
  return createPortal(<DialogView key={d.id} d={d} />, document.body);
}

/**
 * 一个确认对话框：打开时焦点在主按钮上，Tab 在几个按钮之间转，关上时焦点回到打开前的地方（lib/modalFocus.ts）；
 * 关上时它马上卸下，后面的遮罩淡出（lib/afterimage.ts）
 */
function DialogView({ d }: { d: DialogState }) {
  const overlay = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  useModalFocus(ref, () => d.focus === 'dialog' ? ref.current : (d.input ? ref.current?.querySelector<HTMLInputElement>('input.dialog-input') : null)
    ?? (d.focus ? [...(ref.current?.querySelectorAll<HTMLButtonElement>('button[data-choice]') ?? [])].find(button => button.dataset.choice === d.focus) : null)
    ?? ref.current?.querySelector<HTMLButtonElement>('button[data-primary]'));
  const primary = d.actions.find(a => a.primary)?.id ?? d.cancelId;
  useDimFadesOut(overlay);
  useEffect(() => pushLayer(() => finish(d.cancelId)), [d]);
  return (
    <div ref={overlay} className="modal dialog-overlay" onPointerDown={e => { if (e.target === e.currentTarget) finish(d.cancelId); }}>
      <div className="dialog" tabIndex={-1} role="alertdialog" aria-modal="true" aria-label={d.title}
        aria-describedby={d.message ? 'dialog-message' : undefined} ref={ref}>
        <div className="dialog-title">{d.title}</div>
        {d.message && <div className="dialog-message" id="dialog-message">{d.message}</div>}
        {d.items && d.items.length > 0 && <ul className="dialog-list">{d.items.map((item, i) => <li key={i}>{item}</li>)}</ul>}
        {d.input && (
          <input
            className="g-input dialog-input"
            aria-label={d.input.label}
            defaultValue={d.input.value}
            spellCheck={false}
            ref={node => { if (node && !node.dataset.selected) { node.dataset.selected = '1'; const [start, end] = d.input!.selected ?? [0, node.value.length]; requestAnimationFrame(() => node.setSelectionRange(start, end)); } }}
            onChange={e => { typed = e.target.value; }}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); finish(primary); } }}
          />
        )}
        <div className="dialog-actions">
          {d.actions.map(a => (
            <button
              key={a.id}
              className={cls('dialog-btn', a.primary && 'primary', a.danger && 'danger')}
              data-primary={a.primary || undefined}
              data-choice={a.id}
              onClick={() => finish(a.id)}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
