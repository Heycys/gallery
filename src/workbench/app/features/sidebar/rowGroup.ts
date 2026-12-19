import { t } from '../../../../shared/i18n/index.mjs';

// A row contains independent controls for its icon, the chevron, creation and the
// menu. A parent button would flatten them into a single, very long button name.
export function rowGroup(name: string, action: 'open' | 'toggle' = 'open') {
  return {
    role: 'group',
    tabIndex: 0,
    'aria-label': name,
    'aria-keyshortcuts': 'Enter Space',
    'aria-description': action === 'toggle' ? t('按回车键展开或收起。') : t('按回车键打开。'),
  };
}
