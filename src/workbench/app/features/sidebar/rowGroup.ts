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

// A row of a local folder's column, which draws its rows as one flat list (SidebarFolder.tsx ColumnRows, role tree): a treeitem
// that says how far in it is (aria-level, 1 at the column's first level); one with a chevron says whether it is open itself (aria-expanded).
export function treeRow(name: string, action: 'open' | 'toggle', depth: number) {
  return { ...rowGroup(name, action), role: 'treeitem', 'aria-level': depth + 1 };
}
