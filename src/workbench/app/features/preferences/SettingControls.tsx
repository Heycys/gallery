import { useId, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { onPreferences, preference, setPreference, trashLimitMB } from '../../../../shared/preferences.mjs';
import { Icon } from '../../components/Icon';
import { createStore } from '../../lib/store';
import { cls } from '../../lib/util';

type BooleanKey = 'editFrame' | 'quietNotices' | 'showChanges' | 'showChangesAdded' | 'showChangesRemoved' | 'historyChanges' | 'outlineCollapsed';
// The same source as the editor and history view. Storage events only fire in *other* documents.
const changes = createStore(0);
const invalidate = () => changes.set(n => n + 1);
onPreferences(invalidate);
/** 改一项存在这个浏览器里的偏好，开着的「设置」跟着（windowSettings.ts：gallery settings 请这一页改的） */
export const changePreference = (key: Parameters<typeof setPreference>[0], value: unknown) => { setPreference(key, value); invalidate(); };
export function useTrashLimit(): [string, (value: string) => void] {
  const limit = useSyncExternalStore(changes.subscribe, trashLimitMB);
  return [String(limit), value => { setPreference('trashLimitMB', Number(value)); invalidate(); }];
}
export function useOption(key: BooleanKey): [boolean, (next: boolean) => void] {
  const value = useSyncExternalStore(changes.subscribe, () => Boolean(preference(key)));
  return [value, next => { setPreference(key, next); invalidate(); }];
}
// 新建块的默认值（设置 › 组件列表 › 内置块，src/shared/new-blocks.mjs）：一个开关、三个字
type NewBlockKey = 'rememberNewBlocks' | 'newCodeTitle';
type NewBlockWord = 'newCallout' | 'newHighlightColor' | 'newHighlightIcon';
export function useNewBlockSwitch(key: NewBlockKey): [boolean, (next: boolean) => void] {
  const value = useSyncExternalStore(changes.subscribe, () => Boolean(preference(key)));
  return [value, next => { setPreference(key, next); invalidate(); }];
}
export function useNewBlockWord(key: NewBlockWord): [string, (next: string) => void] {
  const value = useSyncExternalStore(changes.subscribe, () => String(preference(key)));
  return [value, next => { setPreference(key, next); invalidate(); }];
}

// The editor stores 0 for automatic width. Match the bounds of MARGIN in editor/page/margin.mjs.
export const outline = { min: 160, max: 360, initial: 200 };
export function useOutlineWidth(): [number, (next: number) => void] {
  const saved = useSyncExternalStore(changes.subscribe, () => Number(preference('outlineWidth')));
  const width = saved > 0 ? Math.round(Math.min(outline.max, Math.max(outline.min, saved))) : outline.initial;
  return [width, next => { setPreference('outlineWidth', next === outline.initial ? 0 : next); invalidate(); }];
}

export function WidthSlider({ label, min, max, width, change }: {
  label: string; min: number; max: number; width: number; change: (value: number) => void;
}) {
  const display = Math.round(width) + ' px';
  return <label className="setting-slider">
    <input type="range" min={min} max={max} value={width} aria-label={label} aria-valuetext={display}
      style={{ '--amount': 100 * (width - min) / (max - min) + '%' } as CSSProperties}
      onChange={e => change(e.currentTarget.valueAsNumber)} />
    <output>{display}</output>
  </label>;
}

type SettingProps = {
  field: string;
  label: string;
  hint?: string;
  children?: ReactNode;
};

export function Row({ field, label, hint, children }: SettingProps) {
  return <div className="setting-row" data-setting={field} tabIndex={-1}>
    <div className="setting-label"><span>{label}</span>{hint && <p>{hint}</p>}</div>
    <div className="setting-value">{children}</div>
  </div>;
}

export function Switch({ field, label, hint, on, change, disabled = false, busy = false }: SettingProps & {
  on: boolean; change: (next: boolean) => void; disabled?: boolean; busy?: boolean;
}) {
  const description = useId();
  return <div className="setting-row setting-toggle" data-setting={field} data-disabled={disabled || busy}>
    <span className="setting-label"><span>{label}</span>{hint && <span id={description} className="setting-hint">{hint}</span>}</span>
    <button type="button" role="switch" className="setting-switch" aria-label={label} aria-checked={on}
      aria-describedby={hint ? description : undefined} aria-disabled={disabled || busy} aria-busy={busy || undefined}
      onClick={() => { if (!disabled && !busy) change(!on); }}>
      <span className={cls("mi-switch", on && "on", (disabled || busy) && "disabled")} aria-hidden="true"><span /></span>
    </button>
  </div>;
}

type Choice<T extends string> = { id: T; label: string };
export function ChoiceGroup<T extends string>({ label, options, value, change, preview }: {
  label: string; options: readonly Choice<T>[]; value: T; change: (id: T) => void; preview?: (id: T) => ReactNode;
}) {
  return <div role="radiogroup" aria-label={label} className={preview ? 'theme-options' : 'setting-segment'}
    onKeyDown={e => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      // Search can focus an option without committing it. Arrows move from that option.
      const current = options.findIndex(o => o.id === ((e.target as HTMLElement).dataset.value ?? value));
      const step = ({ ArrowLeft: current - 1, ArrowRight: current + 1, ArrowUp: current - 1, ArrowDown: current + 1, Home: 0, End: options.length - 1 } as Record<string, number>)[e.key];
      if (step === undefined) return;
      e.preventDefault();
      const index = (step + options.length) % options.length;
      e.currentTarget.querySelectorAll<HTMLButtonElement>('button')[index].focus();
      change(options[index].id);
    }}>
    {options.map(({ id, label }) =>
      <button key={id} type="button" role="radio" aria-checked={value === id} tabIndex={value === id ? 0 : -1}
        data-value={id} onClick={() => change(id)}>
        {preview?.(id)}
        <span>{label}</span>
        {preview && value === id && <span className="theme-check" aria-hidden="true"><Icon name="check" /></span>}
      </button>)}
  </div>;
}
