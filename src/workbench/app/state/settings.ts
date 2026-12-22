import { createStore } from '../lib/store';

export type SettingsSection = 'appearance' | 'general' | 'reading' | 'editing' | 'agent' | 'components' | 'extensions' | 'files' | 'association' | 'skill' | 'about';

// A route inside the dialog, never part of a document's navigation history.
export const settingsSection = createStore<SettingsSection | null>(null);
export const updateRequest = createStore(0);
export const openSettings = (section: SettingsSection = 'appearance') => {
  if (section !== 'about') updateRequest.set(0);
  settingsSection.set(section);
};
export const closeSettings = () => { settingsSection.set(null); updateRequest.set(0); };
