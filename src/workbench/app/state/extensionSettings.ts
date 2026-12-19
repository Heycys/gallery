import { openSettings } from './settings';

/** Consume this special address before ordinary document navigation handles it. */
export function consumeExtensionSettingsLink() {
  if (location.hash !== '#settings/extensions') return false;
  history.replaceState(history.state, '', location.pathname + location.search);
  openSettings('extensions');
  return true;
}
