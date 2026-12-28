import { commandArguments, UsageError } from './arguments.mjs';
import { changePreferenceDocuments, listPreferenceDocuments } from '../shared/preference-documents.mjs';

export async function run(argv) {
  const { positional, options } = commandArguments({ argv, options: ['--json', '--all'] });
  const [action = 'list', name, ...extra] = positional;
  if (action === 'list') {
    if (name) throw new UsageError('gallery preferences list [--json] [--all]');
    const items = (await listPreferenceDocuments()).filter(item => options.has('--all') || item.enabled);
    if (options.has('--json')) return void console.log(JSON.stringify(items, null, 2));
    if (!items.length) return void console.log('写作偏好：全部已停用。按本次用户要求写作。');
    console.log('写作偏好：按标题和内容选择本次任务适用的启用文档；冲突时用户要求优先，其次按此顺序的适用偏好，最后是 skill。');
    for (const item of items) console.log(`${item.enabled ? '' : '[已停用] '}${item.name}\n  ${item.file}`);
    return;
  }
  const usage = action === 'order' ? 'gallery preferences order <name>...' : 'gallery preferences on|off <name>';
  if (!['on', 'off', 'order'].includes(action) || !name || (action !== 'order' && extra.length) || options.size) throw new UsageError(usage);
  const items = await listPreferenceDocuments();
  const matches = [name, ...extra].map(word => items.filter(item => item.id === word || item.name === word || item.file === word));
  if (matches.some(found => found.length !== 1)) throw new UsageError('Name each preference as gallery preferences list --all shows it.');
  // Those named first, in the order named; the others after them, as they stood (0.5.5).
  if (action === 'order') {
    const first = [...new Set(matches.map(([item]) => item))], order = [...first, ...items.filter(item => !first.includes(item))];
    await changePreferenceDocuments({ action: 'order', order: order.map(item => item.id) });
    console.log(`改好了，排在前面的优先：${order.map(item => item.name).join('、')}`);
    return;
  }
  await changePreferenceDocuments({ action: 'enabled', id: matches[0][0].id, enabled: action === 'on' });
  console.log(`${action === 'on' ? '已启用' : '已停用'} ${matches[0][0].name}`);
}
