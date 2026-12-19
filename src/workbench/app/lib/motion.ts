import { NEW_KEYS } from '../../../shared/renamed-storage.mjs';
import { createStore } from './store';
import { storage } from './util';

// The workbench can be quieter than the OS, never more animated than it.
const KEY = NEW_KEYS.reduceMotion;
const system = window.matchMedia('(prefers-reduced-motion: reduce)');
const read = () => storage.get(KEY) === true;
export const motionStore = createStore({ reduced: read(), system: system.matches });
export const reduceMotion = () => motionStore.get().reduced || motionStore.get().system;
const apply = () => document.documentElement.toggleAttribute('data-reduce-motion', motionStore.get().reduced);
apply();
motionStore.subscribe(apply);
system.addEventListener('change', () => motionStore.set(s => ({ ...s, system: system.matches })));
window.addEventListener('storage', event => {
  if (event.key === KEY || event.key === null) motionStore.set(s => ({ ...s, reduced: read() }));
});
export function setReduceMotion(reduced: boolean) {
  if (reduced) storage.set(KEY, true);
  else storage.remove(KEY);
  motionStore.set(s => ({ ...s, reduced }));
}
