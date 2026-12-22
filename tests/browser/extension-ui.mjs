import { openSettingsSection } from "./settings-window.mjs";
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { createZip } from '../../src/transfer/zip.mjs';

// Where the extensions, their switches and settings, and the sidebar's file are: the asset folder (assets/extensions) and Gallery's
// data folder (settings.json, workbench.json).
const placesOf = (t) => ({ extensions: path.join(t.root, 'assets', 'extensions'), settings: path.join(t.root, 'data', 'settings.json'), outline: path.join(t.root, 'data', 'workbench.json') });

export async function extensionWorkbench(t, { openHome, waitFor }) {
  t.page.on('response', async response => { if (response.status() >= 400 && response.url().includes('/__gallery/extensions')) console.log('  extension response:', response.status(), response.url(), await response.text().catch(() => '')); });
  const source = path.join(t.root, 'extension-source'), legacy = path.join(t.root, 'extension-legacy');
  await fs.mkdir(source, { recursive: true }); await fs.mkdir(legacy, { recursive: true });
  await fs.writeFile(path.join(source, 'extension.json'), JSON.stringify({ id: 'test-addon', name: '测试拓展', version: '1.2.3', description: '一个测试拓展', icon: '📗', workbench: { script: 'workbench.js', style: 'workbench.css' } }));
  await fs.writeFile(path.join(source, 'workbench.js'), `export function activate(api) {
    window.addonStarts=(window.addonStarts||0)+1;
    const b=document.createElement('button'); b.id='addon-button'; api.slot('topbar-end').append(b);
    const foot=document.createElement('span'); foot.id='addon-footer'; api.slot('sidebar-footer').append(foot);
    api.onRoute(value=>{window.addonRoute=value});
    window.addonBackend=api.backend;
    api.fetch('/probe?x=1').then(r=>r.json()).then(body=>{window.addonFetch=body.reason});
    api.fetch('https://example.com/').catch(error=>{window.addonRefused=error instanceof TypeError});
    return ()=>{window.addonStops=(window.addonStops||0)+1};
  }`);
  await fs.writeFile(path.join(source, 'workbench.css'), '#addon-button { color: rgb(120, 40, 20); }');
  await fs.writeFile(path.join(legacy, 'extension.json'), JSON.stringify({ id: 'legacy-addon', name: '旧拓展', workbench: { script: 'workbench.js' } }));
  // A top-level script without activate(api): it runs as a module, and is then an extension error.
  await fs.writeFile(path.join(legacy, 'workbench.js'), "window.legacyStarts=(window.legacyStarts||0)+1;");
  t.gallery('extension', 'install', source); t.gallery('extension', 'install', legacy);
  const asyncSource = path.join(t.root, 'async-source'); await fs.mkdir(asyncSource, { recursive: true });
  await fs.writeFile(path.join(asyncSource, 'extension.json'), JSON.stringify({ id: 'async-addon', name: '异步拓展', workbench: { script: 'workbench.js' } }));
  await fs.writeFile(path.join(asyncSource, 'workbench.js'), `export async function activate(api) { await new Promise(resolve => { window.finishAsyncAddon = resolve }); const node = document.createElement('span'); node.id = 'async-addon-button'; api.slot('topbar-end').append(node); return () => { window.asyncAddonDisposed = true }; }`);
  t.gallery('extension', 'install', asyncSource);
  const bad = path.join(t.root, 'extension-bad'); await fs.mkdir(bad, { recursive: true });
  await fs.writeFile(path.join(bad, 'extension.json'), JSON.stringify({ id: 'broken-addon', name: '损坏拓展' }));
  t.gallery('extension', 'install', bad, '--enable');
  const places = placesOf(t);
  await fs.writeFile(path.join(places.extensions, 'broken-addon', 'extension.json'), '{invalid');
  const column = path.join(places.extensions, 'static-column'); await fs.mkdir(column, { recursive: true });
  await fs.writeFile(path.join(column, 'sidebar.json'), JSON.stringify({ title: '示例栏目', icon: '📚', entries: [{ id: 'one', title: '文档', url: 'https://example.com' }] }));
  await openHome(t);
  t.check(await t.page.evaluate(() => !window.addonStarts && !window.legacyStarts), 'installed scripts stay disabled until enabled');
  await openSettingsSection(t, "extensions");
  const card = '.ext-card[data-id="test-addon"]'; await t.page.waitForSelector(card);
  const broken = '.ext-card[data-id="broken-addon"]'; await t.page.waitForSelector(`${broken} [role="alert"]`);
  t.check(await t.page.$eval(`${broken} [role="switch"]`, el => el.getAttribute('aria-checked') === 'true'), 'broken previously enabled extension can still be disabled');
  await t.page.click(`${broken} [role="switch"]`);
  await waitFor(t, () => t.page.$eval(`${broken} [role="switch"]`, el => el.getAttribute('aria-checked') === 'false' && el.getAttribute('aria-disabled') === 'true'));
  t.check(await t.page.$eval(`${broken} [role="switch"]`, el => el.getAttribute('aria-disabled') === 'true'), 'broken extension cannot be enabled until fixed');
  await t.page.waitForSelector('.ext-card[data-id="static-column"]');
  t.check(await t.page.$eval('.ext-card[data-id="static-column"]', el => el.textContent.includes('1 个条目') && !el.querySelector('[role="switch"]')), 'sidebar columns share the grid without a toggle');
  await t.page.click(card + ' .comp-pack-open');
  await t.page.waitForSelector('.ext-view');
  t.check(await t.page.evaluate(() => document.activeElement?.classList.contains('comp-back') && document.querySelector('.ext-view').textContent.includes('一个测试拓展')), 'detail shows description and focuses its back button');
  await t.page.click('.comp-back');
  t.check(await t.page.evaluate(() => document.activeElement?.closest('[data-id]')?.getAttribute('data-id') === 'test-addon'), 'back restores focus to the card');
  const initial = await t.page.$eval(card, el => ({ text: el.textContent, enabled: el.querySelector('[role="switch"]').getAttribute('aria-checked') }));
  t.check(initial.text.includes('测试拓展') && initial.text.includes('1.2.3') && !initial.text.includes('一个测试拓展') && initial.enabled === 'false', 'card shows compact name/version and disabled state', initial);
  await t.page.click(`${card} [role="switch"]`); await t.page.waitForSelector('#addon-button');
  const result = await t.page.evaluate(() => ({ starts: window.addonStarts, title: window.addonRoute?.title, color: getComputedStyle(document.querySelector('#addon-button')).color, foot: !!document.querySelector('.sb-inner #addon-footer'), frame: [...document.querySelectorAll('iframe')].some(frame => frame.contentWindow?.addonStarts), owners: document.querySelectorAll('[data-extension="test-addon"].gallery-extension-owner').length }));
  t.check(result.starts === 1 && result.color === 'rgb(120, 40, 20)' && result.owners === 2, 'activation loads one module, its stylesheet and two private slots', result);
  t.check(result.foot && !result.frame && Boolean(result.title), 'scoped slots and route are in the workbench only', result);
  // No backend declared: the proxy's 404 "backend" answer comes after its token check, so the token went with it.
  await t.page.waitForFunction(() => window.addonFetch !== undefined && window.addonRefused !== undefined);
  const backend = await t.page.evaluate(() => ({ backend: window.addonBackend, expected: location.origin + '/__gallery/extensions/test-addon/api/', fetched: window.addonFetch, refused: window.addonRefused }));
  t.check(backend.backend === backend.expected && backend.fetched === 'backend' && backend.refused === true, 'api.backend is the backend\'s address, api.fetch asks it with the token and refuses another address', backend);
  await waitFor(t, () => t.page.$eval(`${card} [role="switch"]`, el => el.getAttribute('aria-disabled') === 'false'));
  await t.page.click(`${card} [role="switch"]`);
  await waitFor(t, () => t.page.evaluate(() => !document.querySelector('#addon-button') && window.addonStops === 1));
  t.check(await t.page.evaluate(() => !document.querySelector('[data-extension="test-addon"].gallery-extension-owner') && !document.querySelector('link[href*="test-addon/files/"]')), 'disable runs dispose and removes private slots and CSS');
  await waitFor(t, () => t.page.$eval(`${card} [role="switch"]`, el => el.getAttribute('aria-disabled') === 'false'));
  await t.page.click(`${card} [role="switch"]`);
  await waitFor(t, () => t.page.evaluate(() => window.addonStarts === 2 && !!document.querySelector('#addon-button')));
  t.check(await t.page.evaluate(() => document.querySelectorAll('#addon-button').length === 1), 're-enabling activates once without duplicate UI');
  const second = await t.page.browser().newPage();
  try {
    // The folder studio's workbench opens no document by itself (openHome opens the sample by its link): the sample's, its top bar.
    await second.goto(`${t.home()}#${t.link()}`, { waitUntil: 'load' }); await second.waitForSelector('#addon-button');
    await t.page.click(`${card} [role="switch"]`);
    await second.waitForFunction(() => !document.querySelector('#addon-button') && window.addonStops === 1);
    await t.page.waitForFunction(() => document.querySelector('.ext-card[data-id="test-addon"] [role="switch"]')?.getAttribute('aria-disabled') === 'false');
    await t.page.click(`${card} [role="switch"]`); await second.waitForSelector('#addon-button');
    t.check(await second.evaluate(() => window.addonStarts === 2), 'another open tab follows switch changes');
  } finally { await second.close(); }
  await t.page.waitForFunction(() => document.querySelector('.ext-card[data-id="test-addon"] [role="switch"]')?.getAttribute('aria-disabled') === 'false');
  await fs.appendFile(path.join(source, 'workbench.js'), '\nwindow.addonSourceVersion = 2;');
  await fs.writeFile(path.join(source, 'extension.json'), JSON.stringify({ id: 'test-addon', name: '测试拓展', version: '1.2.4', description: '一个测试拓展', icon: '📗', workbench: { script: 'workbench.js', style: 'workbench.css' } }));
  t.gallery('extension', 'install', source);
  await t.page.waitForFunction(() => window.addonSourceVersion === 2 && window.addonStarts === 4 && window.addonStops === 3);
  t.check(await t.page.evaluate(() => document.querySelectorAll('#addon-button').length === 1), 'updating an enabled extension disposes the old version and activates the new one');
  const installed = path.join(places.extensions, 'test-addon');
  await fs.mkdir(path.join(installed, 'lib'));
  await fs.writeFile(path.join(installed, 'lib', 'label.js'), "export const label = 'dependency one';");
  const dependent = `import {label} from './lib/label.js'; export function activate(api) { const b=document.createElement('button'); b.id='addon-button'; b.textContent=label; api.slot('topbar-end').append(b); }`;
  await fs.writeFile(path.join(installed, 'workbench.js'), dependent);
  await t.page.waitForFunction(() => document.querySelector('#addon-button')?.textContent === 'dependency one');
  await fs.writeFile(path.join(installed, 'lib', 'label.js'), "export const label = 'dependency two';");
  await t.page.waitForFunction(() => document.querySelector('#addon-button')?.textContent === 'dependency two');
  t.check(await t.page.evaluate(() => document.querySelectorAll('#addon-button').length === 1), 'nested imported dependency reloads without duplicate slots or stale module cache');
  await fs.writeFile(path.join(installed, 'workbench.js'), "export function activate() { throw new Error('expected-activation-failure'); }");
  await t.page.waitForFunction(() => document.querySelector('.ext-card[data-id="test-addon"]')?.textContent.includes('界面错误'));
  await t.page.click(card + ' .comp-pack-open');
  t.check(await t.page.$eval('.ext-view', el => el.textContent.includes('expected-activation-failure')), 'detail shows the actual activation error');
  await t.page.click('.comp-back');
  t.check(await t.page.evaluate(() => !document.querySelector('#addon-button')), 'activation failure is visible in the extension list and removes its UI');
  const expectedErrors = t.takeErrors();
  t.check(expectedErrors.every(error => String(error).includes('expected-activation-failure')), 'only the deliberate activation error was reported', expectedErrors);
  await fs.writeFile(path.join(installed, 'workbench.js'), dependent);
  await t.page.waitForFunction(() => document.querySelector('#addon-button')?.textContent === 'dependency two' && !document.querySelector('.ext-card[data-id="test-addon"]')?.textContent.includes('界面错误'));
  t.check(true, 'fixing the script recovers and clears the previous error without a reload');
  const delayed = '.ext-card[data-id="async-addon"]';
  await t.page.click(`${delayed} [role="switch"]`);
  await t.page.waitForFunction(() => typeof window.finishAsyncAddon === 'function');
  await waitFor(t, () => t.page.$eval(`${delayed} [role="switch"]`, el => el.getAttribute('aria-disabled') === 'false'));
  await t.page.click(`${delayed} [role="switch"]`);
  await t.page.waitForFunction(() => document.querySelector('.ext-card[data-id="async-addon"] [role="switch"]')?.getAttribute('aria-checked') === 'false');
  await t.page.evaluate(() => window.finishAsyncAddon());
  await t.page.waitForFunction(() => window.asyncAddonDisposed === true);
  t.check(await t.page.evaluate(() => !document.querySelector('#async-addon-button') && !document.querySelector('[data-extension="async-addon"].gallery-extension-owner')), 'late async activation cannot restore disabled UI and its disposer runs');
  t.check(await t.page.evaluate(() => !('gallery' in window)), 'there is no global window.gallery');
  const old = '.ext-card[data-id="legacy-addon"]'; await t.page.click(`${old} [role="switch"]`);
  await t.page.waitForFunction(() => document.querySelector('.ext-card[data-id="legacy-addon"]')?.textContent.includes('界面错误'));
  await t.page.click(old + ' .comp-pack-open');
  t.check(await t.page.$eval('.ext-view', el => el.textContent.includes('工作台脚本需要导出 activate(api)')), 'a script without activate(api) is an extension error that says so');
  await t.page.click('.comp-back');
  t.check(await t.page.evaluate(() => window.legacyStarts === 1 && !('gallery' in window)), 'the module ran once and found no global');
  const legacyErrors = t.takeErrors();
  t.check(legacyErrors.every(error => String(error).includes('activate(api)')), 'only the missing activate was reported', legacyErrors);
  await waitFor(t, () => t.page.$eval(`${old} [role="switch"]`, el => el.getAttribute('aria-disabled') === 'false'));
  await t.page.click(`${old} [role="switch"]`);
  await t.page.waitForFunction(() => document.querySelector('.ext-card[data-id="legacy-addon"] [role="switch"]')?.getAttribute('aria-checked') === 'false');
  t.check(await t.page.evaluate(() => !document.querySelector('.ext-card[data-id="legacy-addon"]')?.textContent.includes('刷新')), 'disabling it asks for no refresh');
  await t.page.reload({ waitUntil: 'load' }); await t.page.waitForSelector('#addon-button');
  t.check(await t.page.evaluate(() => !window.legacyStarts), 'a disabled script does not run after a reload');
  await t.page.goto(new URL('/#settings/extensions', t.page.url()).href, { waitUntil: 'load' });
  await t.page.waitForSelector('[role="tabpanel"][aria-label="扩展列表"]').catch(async error => { console.log('  deep link debug:', await t.page.evaluate(() => ({ href: location.href, state: history.state, dialogs: [...document.querySelectorAll('[role=dialog]')].map(el => el.getAttribute('aria-label')) }))); throw error; });
  t.check(await t.page.evaluate(() => location.hash !== '#settings/extensions'), 'settings deep link is consumed');
  await t.page.click('[role="tabpanel"][aria-label="扩展列表"] button[aria-label="关闭"]');
  // A hash navigation reports popstate before hashchange; the route must act on the first event.
  await t.page.evaluate(() => { history.pushState(null, '', '#settings/extensions'); window.dispatchEvent(new PopStateEvent('popstate')); });
  const openedFromPop = await t.page.waitForSelector('[role="tabpanel"][aria-label="扩展列表"]', { timeout: 3000 }).then(() => true, () => false);
  const popState = await t.page.evaluate(() => ({ hash: location.hash, open: !!document.querySelector('[role="tabpanel"][aria-label="扩展列表"]') }));
  t.check(openedFromPop, 'settings deep link is handled at popstate before hashchange', popState);
  await t.page.evaluate(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
  if (!openedFromPop) throw new Error('settings link was missed before hashchange');
  if (process.env.GALLERY_EXTENSION_SCREENSHOT) {
    await fs.mkdir(process.env.GALLERY_EXTENSION_SCREENSHOT, { recursive: true });
    await t.page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
    await t.page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    await new Promise(resolve => setTimeout(resolve, 350));
    await t.page.screenshot({ path: path.join(process.env.GALLERY_EXTENSION_SCREENSHOT, 'extensions-light.png') });
    await t.page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await new Promise(resolve => setTimeout(resolve, 350));
    await t.page.screenshot({ path: path.join(process.env.GALLERY_EXTENSION_SCREENSHOT, 'extensions-dark.png') });
    await t.page.setViewport({ width: 560, height: 900, deviceScaleFactor: 1 });
    await t.page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await new Promise(resolve => setTimeout(resolve, 350));
    await t.page.screenshot({ path: path.join(process.env.GALLERY_EXTENSION_SCREENSHOT, 'extensions-narrow-dark.png') });
    const overflow = await t.page.$eval('.ext-dialog', el => ({ client: el.clientWidth, scroll: el.scrollWidth, height: el.getBoundingClientRect().height }));
    t.check(overflow.scroll <= overflow.client, 'narrow dialog has no horizontal overflow', overflow);
  }
  const extra = path.join(t.root, 'path-source'); await fs.mkdir(extra, { recursive: true });
  await fs.writeFile(path.join(extra, 'extension.json'), JSON.stringify({ id: 'path-addon', name: '路径拓展' }));
  await t.page.click('.comp-pack-add'); await t.page.type('.ext-import .pop-input', extra); await t.page.click('.ext-import .dialog-btn');
  await t.page.waitForSelector('.ext-card[data-id="path-addon"]');
  const pathEarly = await t.page.$eval('.ext-card[data-id="path-addon"] [role="switch"]', el => el.getAttribute('aria-checked'));
  await t.page.waitForFunction(() => !document.querySelector('.ext-import'));
  const pathAfter = await t.page.$eval('.ext-card[data-id="path-addon"] [role="switch"]', el => el.getAttribute('aria-checked'));
  const pathSaved = JSON.parse(await fs.readFile(places.settings, 'utf8')).extensions?.['path-addon']?.enabled;
  console.log('  path install early/final/persisted:', pathEarly, pathAfter, pathSaved);
  t.check(pathAfter === 'true' && pathSaved === true, 'install from a folder enables it', { pathEarly, pathAfter, pathSaved });
  const zip = path.join(t.root, 'zip-addon.zip'); await fs.writeFile(zip, createZip([{ name: 'extension.json', data: JSON.stringify({ name: '压缩拓展' }) }]));
  await t.page.click('.comp-pack-add'); const picker = await t.page.$('.ext-import input[type="file"]'); await picker.uploadFile(zip);
  await t.page.waitForSelector('.ext-card[data-id="zip-addon"]');
  const zipEarly = await t.page.$eval('.ext-card[data-id="zip-addon"] [role="switch"]', el => el.getAttribute('aria-checked'));
  await t.page.waitForFunction(() => !document.querySelector('.ext-import'));
  const zipAfter = await t.page.$eval('.ext-card[data-id="zip-addon"] [role="switch"]', el => el.getAttribute('aria-checked'));
  const zipSaved = JSON.parse(await fs.readFile(places.settings, 'utf8')).extensions?.['zip-addon']?.enabled;
  console.log('  zip install early/final/persisted:', zipEarly, zipAfter, zipSaved);
  t.check(zipAfter === 'true' && zipSaved === true, 'selected zip uses its filename as id and is enabled', { zipEarly, zipAfter, zipSaved });
  await t.page.click('[role="tabpanel"][aria-label="扩展列表"] button[aria-label="关闭"]');
  t.check(await t.page.evaluate(() => !document.querySelector('[role="tabpanel"][aria-label="扩展列表"]')), 'closing deep link does not immediately reopen');
}


// An extension's own settings (skills/gallery/references/extensions.md "Settings"): its extension.json's `settings` drawn as
// switches on its detail in 拓展列表 and saved by Gallery; its backend reads the new value from the file
// GALLERY_EXTENSION_SETTINGS names at its next read, with no restart, and its script hears it (api.settings,
// api.onSettings) with no reload; gallery extension settings says the same; greyed while it is disabled.
// And an extension's column deleted by hand (0.2.4's ext-<id>, extensions/<id>/ taken away) leaves the outline
// file as the watcher hears the folder go (shared/outline.mjs dropGoneExtensions), no empty column in the sidebar.
export async function extensionSettings(t, { openHome, waitFor }) {
  const source = path.join(t.root, 'settings-source'); await fs.mkdir(source, { recursive: true });
  await fs.writeFile(path.join(source, 'extension.json'), JSON.stringify({ id: 'set-addon', name: '设置拓展', workbench: { script: 'workbench.js' }, server: { command: ['node', 'server.mjs'] },
    settings: [{ key: 'uniformLook', type: 'boolean', label: '统一排版', default: true, help: '发布时统一标题、正文和表格的样式' }] }));
  await fs.writeFile(path.join(source, 'workbench.js'), 'export function activate(api) { window.setStarts = (window.setStarts || 0) + 1; window.setFirst = api.settings; window.setHeard = []; window.setApi = api; api.onSettings(values => window.setHeard.push(values)); }');
  // Its backend reads the file each time it is asked; its pid says whether it was restarted.
  await fs.writeFile(path.join(source, 'server.mjs'), "import http from 'node:http'; import fs from 'node:fs'; http.createServer((req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ pid: process.pid, settings: JSON.parse(fs.readFileSync(process.env.GALLERY_EXTENSION_SETTINGS, 'utf8')) })); }).listen(Number(process.env.GALLERY_EXTENSION_PORT), '127.0.0.1');");
  t.gallery('extension', 'install', source, '--enable');
  // An old sidebar-only extension whose column's place the outline file keeps (as 0.2.4 wrote it).
  const places = placesOf(t), outlineFile = places.outline;
  const old = path.join(places.extensions, 'yuque');
  await fs.mkdir(old, { recursive: true });
  await fs.writeFile(path.join(old, 'sidebar.json'), JSON.stringify({ title: '旧语雀', entries: [{ id: 'a', title: '甲', url: 'https://example.com/' }] }));
  await openHome(t);
  const oldSection = '.section[data-extension="yuque"]';
  t.check(await waitFor(t, () => t.page.evaluate(section => document.querySelector(`${section} .sec-label`)?.textContent === '旧语雀', oldSection), 8000), 'the old extension\'s column shows');
  const stored = JSON.parse(await fs.readFile(outlineFile, 'utf8').catch(() => '{"version":2,"children":{"":[]},"groups":[{"id":"docs"}]}'));
  stored.groups = [...(stored.groups ?? []).filter(group => group.id !== 'ext-yuque'), { id: 'ext-yuque', extension: 'yuque' }];
  await fs.writeFile(outlineFile + '.tmp', JSON.stringify(stored, null, 2)); await fs.rename(outlineFile + '.tmp', outlineFile);

  // ---------- the settings ----------
  await t.page.waitForFunction(() => window.setStarts === 1);
  const first = await t.page.evaluate(async () => ({ settings: window.setFirst, heard: window.setHeard, backend: await (await window.setApi.fetch('settings')).json() }));
  t.check(first.settings?.uniformLook === true && JSON.stringify(first.heard) === '[{"uniformLook":true}]' && first.backend.settings?.uniformLook === true, 'api.settings, api.onSettings and the backend\'s file start with the default', JSON.stringify(first));
  await openSettingsSection(t, "extensions");
  const card = '.ext-card[data-id="set-addon"]'; await t.page.waitForSelector(card);
  await t.page.click(card + ' .comp-pack-open'); await t.page.waitForSelector('.ext-view');
  // The setting row holds the label and help. Only its switch can change the value.
  const row = '.ext-view .ext-setting[data-key="uniformLook"]';
  const control = row + ' button[role="switch"]';
  await t.page.waitForSelector(control);
  const drawn = await t.page.$eval(control, el => {
    const row = el.closest('.ext-setting');
    return {
      name: el.getAttribute('aria-label'), checked: el.getAttribute('aria-checked'), disabled: el.getAttribute('aria-disabled'),
      label: row.querySelector('.comp-toggle-name')?.textContent, help: row.querySelector('.comp-opt-hint')?.textContent,
      borders: [row, el].map(node => getComputedStyle(node).borderTopWidth), select: !!document.querySelector('.ext-view select'),
    };
  });
  t.check(drawn.name === '统一排版' && drawn.label === drawn.name && drawn.help === '发布时统一标题、正文和表格的样式' &&
    drawn.checked === 'true' && drawn.disabled === 'false' && drawn.borders.every(width => width === '0px') && !drawn.select,
    'its setting is a switch on the detail, its label and help, on (the default), no border, no native select', JSON.stringify(drawn));
  if (process.env.GALLERY_EXTENSION_SCREENSHOT) {
    await fs.mkdir(process.env.GALLERY_EXTENSION_SCREENSHOT, { recursive: true });
    await t.page.screenshot({ path: path.join(process.env.GALLERY_EXTENSION_SCREENSHOT, 'extension-settings.png') });
  }
  let writes = 0;
  const countWrite = request => { if (request.method() === 'POST' && request.url().endsWith('/__gallery/extensions/settings')) writes++; };
  t.page.on('request', countWrite);
  const hold = async selector => {
    await t.page.hover(selector);
    await t.page.mouse.down();
    try {
      return await t.page.$eval(control, async el => {
        const thumb = el.querySelector('.mi-switch > span');
        await Promise.all(thumb.getAnimations().map(a => a.finished));
        return thumb.offsetWidth;
      });
    } finally { await t.page.mouse.up(); }
  };
  t.check(await hold(row + ' .comp-opt-hint') === 14, 'holding the description does not stretch the switch');
  t.check(await t.page.$eval(control, el => el.getAttribute('aria-checked') === 'true' && el.getAttribute('aria-disabled') === 'false') && !writes, 'clicking the help leaves the switch alone');
  t.check(await hold(control) === 17, 'the thumb stretches only when the switch itself is pressed');
  t.check(await waitFor(t, () => t.page.$eval(control, el => el.getAttribute('aria-checked') === 'false' && el.getAttribute('aria-disabled') === 'false'), 5000) && writes === 1, 'switched off with a single write');
  const after = await t.page.evaluate(async () => ({ settings: window.setApi.settings, heard: window.setHeard, starts: window.setStarts, backend: await (await window.setApi.fetch('settings')).json() }));
  t.check(after.backend.settings?.uniformLook === false && after.backend.pid === first.backend.pid, 'the backend\'s next read of its file says false, with no restart', JSON.stringify({ after: after.backend, before: first.backend.pid }));
  t.check(after.settings?.uniformLook === false && JSON.stringify(after.heard.at(-1)) === '{"uniformLook":false}' && after.starts === 1, 'its script hears it (api.settings, api.onSettings) with no reload', JSON.stringify(after));
  const kept = JSON.parse(await fs.readFile(places.settings, 'utf8')).extensions?.['set-addon'];
  t.check(JSON.stringify(kept) === '{"enabled":true,"settings":{"uniformLook":false}}', 'kept beside its switch in gallery.json', JSON.stringify(kept));
  const said = JSON.parse(t.gallery('extension', 'settings', 'set-addon', '--json'));
  t.check(said.settings[0]?.value === false && said.settings[0]?.default === true, 'gallery extension settings says it', JSON.stringify(said));

  // Disabled: the control greyed, a click changes nothing.
  await t.page.click('.ext-view .comp-pack-head [role="switch"]');
  t.check(await waitFor(t, () => t.page.$eval(control, el => el.getAttribute('aria-disabled') === 'true' &&
    el.closest('.ext-setting').getAttribute('aria-disabled') === 'true' && el.dataset.tip === '启用扩展之后才能改它的设置'), 5000), 'greyed while the extension is disabled, saying why');
  await t.page.click(control); await t.sleep(400);
  t.page.off('request', countWrite);
  const disabled = JSON.parse(await fs.readFile(places.settings, 'utf8')).extensions['set-addon'];
  t.check(await t.page.$eval(control, el => el.getAttribute('aria-checked') === 'false') && writes === 1 && disabled.enabled === false && disabled.settings?.uniformLook === false, 'a click while disabled sends nothing and preserves the saved value', JSON.stringify({ writes, disabled }));
  await t.page.click('[role="tabpanel"][aria-label="扩展列表"] button[aria-label="关闭"]');

  // ---------- the old column's place, its folder deleted by hand ----------
  await fs.rm(old, { recursive: true, force: true });
  const groups = async () => JSON.parse(await fs.readFile(outlineFile, 'utf8')).groups.map(group => group.id);
  t.check(await waitFor(t, async () => !(await groups()).includes('ext-yuque'), 8000), 'its folder gone, its place leaves workbench.json', JSON.stringify(await groups()));
  t.check(await waitFor(t, () => t.page.evaluate(section => !document.querySelector(section) && ![...document.querySelectorAll('.sec-label')].some(label => label.textContent === '旧语雀'), oldSection), 5000), 'and the sidebar shows no column for it, empty or not');
}

// The columns a program extension writes in its columns/ (docs/workbench.md "Extension columns"): one in the
// sidebar for each <column>.json, keyed ~<id>:<column>/<entry>; a row of the extension's detail, no card of its
// own; a change of the file re-reads the sidebar and reloads nothing of the extension; hidden while it is
// disabled; renamed in its own file.
export async function extensionColumns(t, { openHome, waitFor }) {
  const site = http.createServer((request, response) => { response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); response.end(`<!doctype html><title>${request.url}</title><p>${request.url}</p>`); });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${site.address().port}`;
  try {
    const source = path.join(t.root, 'columns-source'); await fs.mkdir(source, { recursive: true });
    await fs.writeFile(path.join(source, 'extension.json'), JSON.stringify({ id: 'col-addon', name: '栏目拓展', workbench: { script: 'workbench.js' } }));
    await fs.writeFile(path.join(source, 'workbench.js'), 'export function activate() { window.colStarts = (window.colStarts || 0) + 1; return () => { window.colStops = (window.colStops || 0) + 1; }; }');
    t.gallery('extension', 'install', source, '--enable');
    const columns = path.join(placesOf(t).extensions, 'col-addon', 'columns'), file = path.join(columns, 'docs.json');
    const writeColumn = async (value) => {
      await fs.mkdir(columns, { recursive: true });
      const temporary = path.join(columns, '.docs.json.tmp');
      await fs.writeFile(temporary, JSON.stringify(value)); await fs.rename(temporary, file);
    };
    const entries = [{ id: 'team', title: '团队', url: `${base}/team` }, { id: 'weekly', title: '周报', url: `${base}/weekly` }];
    await writeColumn({ title: '语雀文档', icon: '📗', entries });
    await openHome(t);
    const section = '.section[data-extension="col-addon:docs"]';
    const heading = () => t.page.evaluate(section => document.querySelector(`${section} .sec-label`)?.textContent ?? null, section);
    const rows = () => t.page.evaluate(section => [...document.querySelectorAll(`${section} .row[data-scope="ext"]`)].map(row => row.dataset.id), section);
    t.check(await waitFor(t, async () => (await heading()) === '语雀文档', 8000), 'a file of columns/ is a column of the sidebar', String(await heading()));
    t.check(JSON.stringify(await rows()) === '["~col-addon:docs/team","~col-addon:docs/weekly"]', 'its entries keyed ~<id>:<column>/<entry>', JSON.stringify(await rows()));
    await t.page.waitForFunction(() => window.colStarts === 1);
    const revision = () => t.page.evaluate(async () => (await (await fetch('/__gallery/extensions')).json()).extensions.find(item => item.id === 'col-addon').manifest.revision);
    const before = await revision();

    // A row of the extension's detail, no card of its own.
    await openSettingsSection(t, "extensions");
    const card = '.ext-card[data-id="col-addon"]'; await t.page.waitForSelector(card);
    t.check(await t.page.evaluate(() => [...document.querySelectorAll('.ext-card')].every(node => !node.textContent.includes('语雀文档'))), 'no card of its own in the extension list');
    await t.page.click(card + ' .comp-pack-open'); await t.page.waitForSelector('.ext-view');
    const detail = await t.page.$$eval('.ext-view .ext-detail-row', nodes => nodes.map(node => node.textContent));
    t.check(detail.some(text => text.includes('侧栏栏目') && text.includes('语雀文档 · 2 个条目')), 'the extension\'s detail has a row for it', JSON.stringify(detail));
    await t.page.click('.comp-back');

    // The file written again: the sidebar follows, the extension is not reloaded.
    await writeColumn({ title: '语雀文档', icon: '📗', entries: [...entries, { id: 'notes', title: '笔记', url: `${base}/notes` }] });
    t.check(await waitFor(t, async () => (await rows()).includes('~col-addon:docs/notes'), 8000), 'a change of the file shows at once', JSON.stringify(await rows()));
    await t.sleep(1500);
    const kept = await t.page.evaluate(() => ({ starts: window.colStarts, stops: window.colStops ?? 0 }));
    t.check(kept.starts === 1 && kept.stops === 0 && (await revision()) === before, 'and reloads nothing of the extension (same revision, activated once)', JSON.stringify({ ...kept, same: (await revision()) === before }));

    // Disabled: hidden; enabled again: back.
    await t.page.click(`${card} [role="switch"]`);
    t.check(await waitFor(t, async () => (await heading()) === null, 8000), 'disabling the extension hides its column');
    await waitFor(t, () => t.page.$eval(`${card} [role="switch"]`, el => el.getAttribute('aria-disabled') === 'false'));
    await t.page.click(`${card} [role="switch"]`);
    t.check(await waitFor(t, async () => (await heading()) === '语雀文档', 8000), 'enabling it again shows it again');
    await t.page.click('[role="tabpanel"][aria-label="扩展列表"] button[aria-label="关闭"]');

    // Renamed from its menu: written to its own file.
    await t.page.evaluate(() => document.querySelector('.sec-head[data-extension="col-addon:docs"] .row-act[aria-label="这一栏的操作"]').click());
    await t.page.waitForSelector('.menu-item', { timeout: 5000 });
    await t.page.evaluate(() => [...document.querySelectorAll('.menu-item')].find(item => item.querySelector('.mi-label')?.textContent === '重命名').click());
    await t.page.waitForSelector(`${section} .row-rename`);
    await t.page.keyboard.type('我的语雀'); await t.press('Enter');
    const title = async () => JSON.parse(await fs.readFile(file, 'utf8')).title;
    t.check(await waitFor(t, async () => (await heading()) === '我的语雀' && (await title()) === '我的语雀', 5000), 'renamed in columns/docs.json', String(await title()));

    // An entry opens at its address.
    await t.page.evaluate(() => document.querySelector('.row[data-id="~col-addon:docs/team"]').click());
    t.check(await waitFor(t, () => t.page.evaluate(() => location.hash === '#~col-addon:docs/team' && document.querySelector('.row.selected')?.dataset.id === '~col-addon:docs/team'), 5000), 'an entry opens at #~col-addon:docs/team', await t.page.evaluate(() => location.hash));
  } finally {
    await new Promise(resolve => site.close(resolve));
  }
}

// An extension's reads of the documents (0.5.2; skills/gallery/references/extensions.md "Documents, notes and the selection"):
// api.version 2 and route.document of the sample; api.documents.resolve() in onRoute (no absolute path, its version); a note put
// on the page told to api.notes.onChange within seconds; api.selection.current() from the extension's button (the words selected
// in the page, the block they are in) and from a setTimeout once the gesture has passed ("gesture"); api.documents.export of the
// open document as Markdown (a blob), and with an old version ("version", the version now).
export async function extensionDocuments(t, { openHome, waitFor }) {
  const source = path.join(t.root, 'documents-source'); await fs.mkdir(source, { recursive: true });
  await fs.writeFile(path.join(source, 'extension.json'), JSON.stringify({ id: 'doc-addon', name: '文档拓展', workbench: { script: 'workbench.js' } }));
  await fs.writeFile(path.join(source, 'workbench.js'), `export function activate(api) {
    const state = window.docAddon = { version: api.version, routes: [], resolved: null, notes: [], selections: [], late: null, watching: false };
    api.onRoute(route => {
      state.routes.push(route);
      if (!route.document) return;
      api.documents.resolve().then(answer => { state.resolved = answer; });
      if (!state.watching) { state.watching = true; api.notes.onChange(route.document, answer => state.notes.push(answer)); }
    });
    const button = document.createElement('button'); button.id = 'doc-addon-select'; button.textContent = '选中的字';
    button.addEventListener('click', () => {
      api.selection.current().then(answer => state.selections.push(answer));
      setTimeout(() => api.selection.current().then(answer => { state.late = answer; }), 6500);
    });
    api.slot('topbar-end').append(button);
    state.resolveNow = (ref) => api.documents.resolve(ref);
    state.exportNow = async (options) => {
      const answer = await api.documents.export(undefined, options);
      return answer.ok ? { ok: true, name: answer.name, size: answer.blob.size, head: (await answer.blob.slice(0, 2000).text()), version: answer.version } : answer;
    };
  }`);
  t.gallery('extension', 'install', source, '--enable');
  await openHome(t);
  await t.page.waitForSelector('#doc-addon-select', { timeout: 15000 });
  const ref = `~${t.project}/${t.fileId()}`;
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(window.docAddon?.resolved)), 10000), 'resolve() answered in onRoute');
  const seen = await t.page.evaluate(() => ({ version: window.docAddon.version, route: window.docAddon.routes.at(-1), resolved: window.docAddon.resolved }));
  t.check(seen.version === 2, 'api.version is 2', seen.version);
  t.check(JSON.stringify(seen.route.document) === JSON.stringify({ ref, fileId: t.fileId(), folder: t.project, loose: false, format: 'gallery-html' }), 'route.document names the open document', JSON.stringify(seen.route.document));
  const resolved = seen.resolved;
  t.check(resolved.ok && resolved.ref === ref && resolved.fileId === t.fileId() && resolved.via === 'current' && /^[0-9a-f]{16}$/.test(resolved.version) && resolved.format === 'gallery-html' && resolved.path === 'sample/sample.html' && resolved.folder?.id === t.project && JSON.stringify(resolved.actions) === '["read","notes","export"]', 'resolve() of the route: its ref, path, version and actions', JSON.stringify(resolved));
  // Once the page is up, open says it: saved, no conflict; the workbench's address resolves to the same document.
  let again = null;
  await waitFor(t, async () => { again = await t.page.evaluate(() => window.docAddon.resolveNow()); return again.open?.saved === true; }, 10000);
  t.check(again?.open?.saved === true && again.open.conflict === false, 'resolve() while a pane shows it: open { saved, conflict }', JSON.stringify(again));
  const byAddress = await t.page.evaluate(() => window.docAddon.resolveNow(location.href));
  t.check(byAddress.ok && byAddress.fileId === t.fileId(), 'the workbench address resolves to it', JSON.stringify(byAddress));
  t.check(!JSON.stringify(resolved).includes(t.root.replaceAll('\\', '\\\\')) && !JSON.stringify(resolved).includes(t.root), 'no absolute path in the answer', JSON.stringify(resolved));

  // A note put on the page (its folder's 批注 route, as the page's own 批注 does): onChange told within seconds.
  const frame = t.page.frames().find(each => each.url().includes('/generated/'));
  const target = await frame.evaluate(() => {
    const block = [...document.querySelectorAll('main p[data-block-id]')].find(node => node.textContent.trim().length > 6);
    return { block: block.getAttribute('data-block-id'), text: block.textContent };
  });
  t.check(await waitFor(t, () => t.page.evaluate(() => window.docAddon.notes.length > 0), 10000), 'onChange told the notes now first', await t.page.evaluate(() => JSON.stringify(window.docAddon.notes)));
  const quote = target.text.trim().slice(0, 4);
  const put = await frame.evaluate(async (body) => {
    const { token } = await (await fetch('/__gallery/workspace/info')).json();
    const response = await fetch(new URL('../__gallery/edit/annotations', location.href), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gallery-Token': token }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.text() };
  }, { slug: t.fileId(), put: { id: 'extnote1', text: '扩展看得到的批注', anchor: { kind: 'text', blocks: [target.block], quote, prefix: '', suffix: target.text.trim().slice(4, 8) } } });
  t.check(put.status === 200, 'a note put on the page', JSON.stringify(put));
  const told = await waitFor(t, () => t.page.evaluate(() => window.docAddon.notes.some(answer => answer.ok && answer.notes.some(note => note.id === 'extnote1' && note.status === 'open'))), 10000);
  t.check(told, 'notes.onChange told of it within seconds', await t.page.evaluate(() => JSON.stringify(window.docAddon.notes.map(answer => answer.ok ? answer.notes.map(note => note.id) : answer.reason))));

  // The selection: from the extension's button (a gesture), the words selected in the page; later, from a setTimeout, "gesture".
  await frame.evaluate((block) => {
    const node = document.querySelector(`[data-block-id="${block}"]`);
    const range = document.createRange(); range.selectNodeContents(node);
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
  }, target.block);
  let selected = null;
  for (let attempt = 0; attempt < 10 && !selected?.ok; attempt++) {
    await t.sleep(600);
    await t.page.click('#doc-addon-select');
    await t.sleep(300);
    selected = await t.page.evaluate(() => window.docAddon.selections.at(-1) ?? null);
  }
  const words = target.text.replace(/\s+/g, ' ').trim();
  t.check(selected?.ok && selected.ref === ref && selected.blocks.includes(target.block) && selected.text.length > 0 && words.startsWith(selected.text.slice(0, 20)) && typeof selected.truncated === 'boolean', 'selection.current() from the button: the words selected and their block', JSON.stringify(selected));
  // No input and no script of the test's for longer than the gesture lasts (5 s): the call in the setTimeout is refused.
  await t.sleep(8000);
  const late = await t.page.evaluate(() => window.docAddon.late);
  t.check(late && late.ok === false && late.reason === 'gesture', 'selection.current() outside a gesture: refused (gesture)', JSON.stringify(late));

  // Export: the open document as Markdown; with an old version, refused with the version now.
  const made = await t.page.evaluate(() => window.docAddon.exportNow({ format: 'markdown' }));
  t.check(made.ok && made.size > 0 && /\.(?:md|zip)$/.test(made.name) && /^[0-9a-f]{16}$/.test(made.version), 'documents.export as Markdown: a blob', JSON.stringify({ ...made, head: made.head?.slice(0, 80) }));
  const stale = await t.page.evaluate(() => window.docAddon.exportNow({ format: 'markdown', version: '0000000000000000' }));
  t.check(stale.ok === false && stale.reason === 'version' && stale.version === made.version, 'an old version: refused, the version now', JSON.stringify(stale));
  const refused = await t.page.evaluate(() => window.docAddon.exportNow({ format: 'rtf' }));
  t.check(refused.ok === false && refused.reason === 'format', 'a format it has not: refused', JSON.stringify(refused));
  const errors = t.takeErrors();
  t.check(errors.length === 0, 'no error reported', errors);
}
