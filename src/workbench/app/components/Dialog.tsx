import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
/**
 * 说明下面的一条。line：打开以后才查到、会换字的（waiting：还在查，淡一档的灰字）：只占一行，写不下的省略、悬停看全文，换字时卡片不动
 */
type DialogItem = string | { line: string; waiting?: boolean };
/** 一行勾选：on 是打开时勾着，note 是名字后面的灰字 */
export interface DialogCheck { id: string; label: string; note?: string; on?: boolean }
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
  items?: DialogItem[];
  /** 说明下面的一串勾选（askChecks）：all 是第一行，勾上或去掉全部 */
  checks?: { all: string; rows: DialogCheck[] };
  resolve: (id: string) => void;
}

const dialogStore = createStore<DialogState | null>(null);
let seq = 0;

/** 现在有没有开着的确认对话框（choose 会把它按取消关掉：替不得读者答的，先看这个） */
export const dialogShown = () => dialogStore.get() !== null;

/** 开着的那一个对话框（choose 的 live 拿到的）：update 换标题、说明和条目，按钮和焦点不动；close 按取消关上。它已经关上了就什么都不做 */
export interface OpenDialog { update: (said: Partial<Pick<DialogState, 'title' | 'message' | 'items'>>) => void; close: () => void }

export function choose(opts: Omit<DialogState, 'resolve' | 'id'>, live?: (dialog: OpenDialog) => void): Promise<string> {
  dialogStore.get()?.resolve(dialogStore.get()!.cancelId);
  const id = ++seq;
  const answered = new Promise<string>(resolve => dialogStore.set({ ...opts, id, resolve }));
  live?.({
    update: said => { if (dialogStore.get()?.id === id) dialogStore.set(d => d && { ...d, ...said }); },
    close: () => { if (dialogStore.get()?.id === id) finish(opts.cancelId); },
  });
  return answered;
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

// 勾着的几行（askChecks 读它）
let ticked: string[] = [];

/** 带一串勾选的对话框（一个工作簿的哪几个工作表转成 CSV）：答点的按钮和勾着的几行，照行的次序；一行都没勾时主按钮点不了 */
export async function askChecks(opts: Omit<DialogState, 'resolve' | 'id' | 'checks'> & { checks: { all: string; rows: DialogCheck[] } }): Promise<{ id: string; checked: string[] }> {
  ticked = opts.checks.rows.filter(row => row.on).map(row => row.id);
  const id = await choose(opts);
  return { id, checked: ticked };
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

/** 勾选的一行（.dialog-tick[aria-checked]）：Gallery 自己画的勾选框、名字、灰字；reveal：打开时滚到看得见 */
function DialogTick({ label, note, on, reveal, onChange }: { label: string; note?: string; on: boolean | 'mixed'; reveal?: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} className="dialog-tick" ref={node => { if (node && reveal && !node.dataset.shown) { node.dataset.shown = '1'; node.scrollIntoView({ block: 'nearest' }); } }} onClick={() => onChange(on !== true)}>
      <span className={cls('dialog-box', on && 'on')}><svg viewBox="0 0 16 16" aria-hidden="true"><path d={on === 'mixed' ? 'M4 8h8' : 'm3.25 8.4 3.2 3.2 6.3-7.2'} /></svg></span>
      <span className="dialog-tick-name" data-tip-cut="">{label}</span>
      {note && <span className="dialog-tick-note">{note}</span>}
    </button>
  );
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
  const [checked, setChecked] = useState(ticked);
  const tick = (ids: string[]) => { ticked = d.checks!.rows.map(row => row.id).filter(id => ids.includes(id)); setChecked(ticked); };
  useDimFadesOut(overlay);
  useEffect(() => pushLayer(() => finish(d.cancelId)), [d.cancelId]);
  // 开着的时候多了、少了一行（choose 的 update）：卡片在正中，两头各动一半，往上挪回这一半，按钮留在原处，正要按的那一下不会落空
  const height = useRef(0);
  useLayoutEffect(() => {
    const card = ref.current!;
    height.current ||= card.offsetHeight;
    const grown = card.offsetHeight - height.current;
    card.style.top = grown ? `${-grown / 2}px` : '';
  }, [d]);
  return (
    <div ref={overlay} className="modal dialog-overlay" onPointerDown={e => { if (e.target === e.currentTarget) finish(d.cancelId); }}>
      <div className="dialog" tabIndex={-1} role="alertdialog" aria-modal="true" aria-label={d.title}
        aria-describedby={d.message ? 'dialog-message' : undefined} ref={ref}>
        <div className="dialog-title">{d.title}</div>
        {d.message && <div className="dialog-message" id="dialog-message">{d.message}</div>}
        {d.items && d.items.length > 0 && <ul className="dialog-list">{d.items.map((item, i) => typeof item === 'string' ? <li key={i}>{item}</li>
          : <li key={i} className={cls('dialog-line', item.waiting && 'waiting')} aria-live="polite"><span data-tip-cut="">{item.line}</span></li>)}</ul>}
        {d.checks && (
          <div className="dialog-checks" role="group" aria-label={d.title}>
            <DialogTick label={d.checks.all} on={checked.length === d.checks.rows.length ? true : checked.length ? 'mixed' : false} onChange={on => tick(on ? d.checks!.rows.map(row => row.id) : [])} />
            {d.checks.rows.map(row => <DialogTick key={row.id} label={row.label} note={row.note} on={checked.includes(row.id)} reveal={row.on} onChange={on => tick(on ? [...checked, row.id] : checked.filter(id => id !== row.id))} />)}
          </div>
        )}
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
              disabled={(a.primary && d.checks && !checked.length) || undefined}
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
