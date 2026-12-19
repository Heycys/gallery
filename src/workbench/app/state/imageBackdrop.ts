import { createStore } from '../lib/store';
import { onPreferences, preference, setPreference } from '../../../shared/preferences.mjs';
import { t } from '../../../shared/i18n/index.mjs';

export type Backdrop = 'checker' | 'white' | 'black';
export const BACKDROPS: { id: Backdrop; label: string }[] = [
  { id: 'checker', label: t('棋盘格') },
  { id: 'white', label: t('白色') },
  { id: 'black', label: t('黑色') },
];
const readBackdrop = (): Backdrop => {
  const value = preference('imageBackdrop');
  return BACKDROPS.some(each => each.id === value) ? (value as Backdrop) : 'checker';
};
/** 背景（两栏都开着图时一起换；别的标签页改了跟着换） */
export const backdropStore = createStore<Backdrop>(readBackdrop());
onPreferences(() => backdropStore.set(readBackdrop()));
export const pickBackdrop = (next: Backdrop) => { setPreference('imageBackdrop', next); backdropStore.set(next); };
