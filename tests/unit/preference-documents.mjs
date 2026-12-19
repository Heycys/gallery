import "./workspace-env.mjs";
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { promisify } from 'node:util';
import { layoutOf, settingsMark } from '../../src/shared/places.mjs';
import { DEFAULT_PREFERENCE, LEGACY_PREFERENCE, listPreferenceDocuments, changePreferenceDocuments, onPreferencesChanged, preferenceFile, preferencesHintShown } from '../../src/shared/preference-documents.mjs';
import { withOutlineLock } from '../../src/shared/outline.mjs';
import { defaultPreferencesFile, preferenceExamplesDirectory } from '../../src/shared/writing-preferences.mjs';

// The places one folder's (placesOf: the asset folder the test's folder, so that preferences/ and the old single preferences.md are
// in it; the data folder its .gallery/, so that hints.json is too). Read of layoutOf(home): the file the order and the switches are
// kept in (settings: settings.json of the data folder), the page of a preference (preferencesPage: preferences/.pages/) and the
// outline's lock (workbench.lock of the data folder). The default folder is only 我的文档 and the places are global. Put back at
// the end.
const placesBefore = { assets: process.env.GALLERY_ASSETS_DIR, data: process.env.GALLERY_DATA_DIR, home: process.env.GALLERY_DEFAULT_WORKSPACE };
const placesOf = (folder) => {
  process.env.GALLERY_ASSETS_DIR = folder;
  process.env.GALLERY_DATA_DIR = path.join(folder, '.gallery');
  process.env.GALLERY_DEFAULT_WORKSPACE = folder;
  return folder;
};
// The data folder made, for the files the test writes into it.
const prepared = (folder) => fs.mkdir(path.join(folder, '.gallery'), { recursive: true });
const documentFiles = (directory) => ({ html: path.join(directory, 'doc.html'), json: path.join(directory, 'doc.json') });
const home = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-preferences-test-'));
placesOf(home);
const settingsOf = (folder) => layoutOf(folder).settings; // settings.json of the data folder
const pagesOf = (folder) => layoutOf(folder).preferencesPage; // preferences/.pages/
try {
  await prepared(home);
  if (process.platform === 'win32') {
    const writeFile = fs.writeFile;
    let retried = false;
    fs.writeFile = async (file, ...args) => {
      if (!retried && path.basename(file) === 'workbench.lock') { retried = true; throw Object.assign(new Error('delete pending'), { code: 'EPERM' }); }
      return writeFile(file, ...args);
    };
    try { assert.equal(await withOutlineLock(async () => 'acquired'), 'acquired'); }
    finally { fs.writeFile = writeFile; }
    assert.ok(retried, 'a transient Windows lock handle is retried before entering the critical section');
  }
  const configFile = settingsOf(home);
  // (settings.json is made by the first write: here, the mark it starts with, so that there is a file to put the byte-order mark on)
  await fs.writeFile(configFile, JSON.stringify(settingsMark(home)));
  await fs.writeFile(configFile, '\uFEFF' + await fs.readFile(configFile, 'utf8'));
  const original = '# 我的规则\n\n只写可靠的内容。\n';
  await fs.writeFile(path.join(home, 'preferences.md'), original);
  const legacyConfig = JSON.parse((await fs.readFile(configFile, 'utf8')).replace(/^\uFEFF/, ''));
  legacyConfig.preferences = { order: ['preferences.md'], off: ['preferences.md'] };
  await fs.writeFile(configFile, '\uFEFF' + JSON.stringify(legacyConfig));
  const legacyPage = path.join(pagesOf(home), 'legacy-preference'); await fs.mkdir(legacyPage, { recursive: true });
  await fs.writeFile(documentFiles(legacyPage).html, '<p>untouched draft</p>');
  await fs.writeFile(documentFiles(legacyPage).json, JSON.stringify({ title: '我的规则', instructions: true }));
  let release, entered;
  const gate = new Promise(resolve => { release = resolve; });
  const ready = new Promise(resolve => { entered = resolve; });
  const writer = withOutlineLock(async () => { entered(); await gate; });
  await ready;
  let readDone = false;
  const reading = listPreferenceDocuments().then(() => { readDone = true; });
  try { await new Promise(resolve => setTimeout(resolve, 30)); assert.equal(readDone, false, 'list waits for an in-flight preference rename'); }
  finally { release(); await writer; await reading; }
  let items = await listPreferenceDocuments();
  assert.deepEqual(items.map(item => [item.id, item.name, item.enabled]), [[LEGACY_PREFERENCE, '项目报告写作', false]]);
  assert.equal(items[0].slug, undefined, 'no page of its own (5a-E: the dialog edits the .md itself)');
  assert.equal(await fs.readFile(documentFiles(legacyPage).html, 'utf8'), '<p>untouched draft</p>', 'an old page of preferences/.pages/ neither read, written nor deleted');
  const told = [];
  const quiet = onPreferencesChanged((names) => told.push(...names));
  await changePreferenceDocuments({ action: 'enabled', id: LEGACY_PREFERENCE, enabled: true });
  assert.equal(await fs.readFile(await preferenceFile(LEGACY_PREFERENCE), 'utf8'), original.replace('我的规则', '项目报告写作'));
  assert.equal(await fs.stat(path.join(home, 'preferences.md')).catch(() => null), null, 'legacy file migrated without a duplicate');
  const created = await changePreferenceDocuments({ action: 'create', name: '会议纪要' });
  const id = created.selected;
  await fs.appendFile(await preferenceFile(id), '\n保留决议。\n');
  await changePreferenceDocuments({ action: 'enabled', id, enabled: false });
  await changePreferenceDocuments({ action: 'order', order: [id, LEGACY_PREFERENCE] });
  assert.equal(await fs.readFile(await preferenceFile(id), 'utf8'), '# 会议纪要\n\n\n保留决议。\n', 'disabled file stays in place');
  const cli = async (...args) => JSON.parse((await promisify(execFile)(process.execPath, ['src/cli/bin.mjs', 'preferences', 'list', '--json', ...args], { env: { ...process.env, GALLERY_NO_UPDATE_CHECK: '1' }, windowsHide: true })).stdout);
  assert.deepEqual((await cli()).map(item => item.id), [LEGACY_PREFERENCE]);
  assert.deepEqual((await cli('--all')).map(item => item.id), [id, LEGACY_PREFERENCE]);
  const directory = path.join(pagesOf(home), 'pref-test'); await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(documentFiles(directory).html, '<p>draft</p>');
  await fs.writeFile(documentFiles(directory).json, JSON.stringify({ title: '会议纪要', instructions: true, preference: id }));
  items = await listPreferenceDocuments(); const source = items[0];
  const inode = (await fs.stat(await preferenceFile(id), { bigint: true })).ino;
  // What the runtime is told when it is told the two names: the same file at the new name (its record follows that inode),
  // before the heading's atomic write makes the file anew.
  let movedInode = null;
  const watching = onPreferencesChanged((names) => { if (names.includes('会议记录.md') && movedInode === null) movedInode = statSync(path.join(home, 'preferences', '会议记录.md'), { bigint: true }).ino; });
  const renamed = await changePreferenceDocuments({ action: 'rename', id, name: '会议记录', revision: source.revision });
  watching();
  assert.equal(renamed.items[0].enabled, false);
  const renamedFile = await preferenceFile(renamed.selected);
  const after = await fs.stat(renamedFile, { bigint: true });
  if (inode !== 0n) assert.equal(movedInode, inode, 'a rename moves the file itself, the runtime told then (its page, by its file id, stays open)');
  assert.equal(Number(after.nlink), 1, 'no second name left behind');
  assert.match(await fs.readFile(renamedFile, 'utf8'), /^# 会议记录\n/);
  assert.equal(await fs.readFile(documentFiles(directory).html, 'utf8'), '<p>draft</p>', 'an old page left as it is');
  assert.ok(told.includes('会议纪要.md') && told.includes('会议记录.md'), 'the preferences page is told both names');
  await assert.rejects(changePreferenceDocuments({ action: 'rename', id: renamed.selected, name: '项目报告写作', revision: (await listPreferenceDocuments()).find(item => item.id === renamed.selected).revision }), /同名/, 'never over another preference');
  const cased = await changePreferenceDocuments({ action: 'rename', id: renamed.selected, name: '会议记录 A', revision: (await listPreferenceDocuments()).find(item => item.id === renamed.selected).revision });
  const recased = await changePreferenceDocuments({ action: 'rename', id: cased.selected, name: '会议记录 a', revision: (await listPreferenceDocuments()).find(item => item.id === cased.selected).revision });
  assert.ok(recased.items.some(item => item.name === '会议记录 a'), 'a rename in another case alone');
  const back = await changePreferenceDocuments({ action: 'rename', id: recased.selected, name: '会议记录', revision: (await listPreferenceDocuments()).find(item => item.id === recased.selected).revision });
  assert.equal(back.selected, renamed.selected);
  await assert.rejects(changePreferenceDocuments({ action: 'delete', id: renamed.selected, revision: source.revision }), /修改/);
  const renamedDefault = await changePreferenceDocuments({ action: 'rename', id: LEGACY_PREFERENCE, name: '项目报告', revision: items[1].revision });
  assert.equal(renamedDefault.items.length, 2, 'renaming the initial document does not recreate a default');
  assert.equal(renamedDefault.items.find(item => item.id === renamedDefault.selected).name, '项目报告');
  await assert.rejects(changePreferenceDocuments({ action: 'create', name: '../escape' }));
  await assert.rejects(preferenceFile('preferences/../../secret.md'));
  const copied = await changePreferenceDocuments({ action: 'duplicate', id: renamed.selected, name: '会议副本' });
  assert.equal(copied.items.find(item => item.id === copied.selected).enabled, true);
  const current = copied.items.find(item => item.id === renamed.selected);
  await changePreferenceDocuments({ action: 'delete', id: current.id, revision: current.revision });
  assert.ok(told.includes(path.basename(current.id)), 'told of a delete');
  // Two names of one file in the folder (a rename stopped between its link and its old name dropped): the list goes on, the
  // name the order names kept, the other dropped (told); one that cannot be read left out, the others listed.
  const twice = (await listPreferenceDocuments()).find(item => item.id === copied.selected);
  await fs.link(twice.file, path.join(home, 'preferences', '半路的名字.md'));
  const listedTwice = await listPreferenceDocuments();
  assert.ok(listedTwice.some(item => item.id === copied.selected) && !listedTwice.some(item => item.name === '半路的名字'), 'two names of one file: the one in the order listed', JSON.stringify(listedTwice.map(item => item.name)));
  assert.equal(await fs.stat(path.join(home, 'preferences', '半路的名字.md')).catch(() => null), null, 'the other name dropped');
  assert.equal(Number((await fs.stat(twice.file)).nlink), 1);
  assert.ok(told.includes('半路的名字.md'), 'told of the name dropped');
  // A name the order does not hold either way: the first by name kept.
  await fs.link(twice.file, path.join(home, 'preferences', '0 先到.md'));
  const order = JSON.parse((await fs.readFile(configFile, 'utf8')).replace(/^﻿/, '')).preferences.order;
  assert.ok(order.includes(copied.selected));
  assert.ok((await listPreferenceDocuments()).some(item => item.id === copied.selected), 'the ordered name wins over one before it by name');
  // A file of another kind among them (a folder named *.md): left out, the list still read.
  await fs.mkdir(path.join(home, 'preferences', '不是文件.md'));
  await fs.writeFile(path.join(home, 'preferences', '链接外面.md'), '# x\n');
  const outsider = path.join(home, 'outside-link.md');
  await fs.link(path.join(home, 'preferences', '链接外面.md'), outsider);
  const mixed = await listPreferenceDocuments();
  assert.ok(mixed.some(item => item.id === copied.selected) && !mixed.some(item => item.name === '链接外面' || item.name === '不是文件'), 'a hard link out of the folder and a folder left out, the rest listed', JSON.stringify(mixed.map(item => item.name)));
  assert.ok(await fs.stat(path.join(home, 'preferences', '链接外面.md')), 'a link with a name outside the folder never dropped here');
  await fs.unlink(outsider); await fs.unlink(path.join(home, 'preferences', '链接外面.md')); await fs.rmdir(path.join(home, 'preferences', '不是文件.md'));
  // A rename whose old name another program holds (Windows: open with no delete share): moveNoReplace tries again, then takes
  // the new name away; said, nothing left behind, the list as it was.
  if (process.platform === 'win32') {
    const held = (await listPreferenceDocuments()).find(item => item.id === copied.selected);
    const flag = path.join(home, 'held.flag');
    const holder = spawn('powershell.exe', ['-NoProfile', '-Command', `$f = [System.IO.File]::Open('${held.file}', 'Open', 'Read', 'ReadWrite'); Set-Content -LiteralPath '${flag}' -Value 1; Start-Sleep -Seconds 5; $f.Close()`], { stdio: 'ignore', windowsHide: true });
    for (let i = 0; i < 150 && !(await fs.stat(flag).catch(() => null)); i++) await new Promise(resolve => setTimeout(resolve, 100));
    await assert.rejects(changePreferenceDocuments({ action: 'rename', id: held.id, name: '改不成', revision: held.revision }), /别的程序/, 'said: another program holds it');
    assert.equal(await fs.stat(path.join(home, 'preferences', '改不成.md')).catch(() => null), null, 'the new name taken away again');
    assert.equal(Number((await fs.stat(held.file)).nlink), 1, 'one name left');
    assert.ok((await listPreferenceDocuments()).some(item => item.id === held.id), 'the list as it was');
    await new Promise(resolve => holder.on('exit', resolve));
  }
  for (const item of await listPreferenceDocuments()) await changePreferenceDocuments({ action: 'delete', id: item.id, revision: item.revision });
  assert.deepEqual(await listPreferenceDocuments(), [], 'deleting every preference does not seed defaults again');
  assert.equal(await fs.readFile(documentFiles(directory).html, 'utf8'), '<p>draft</p>', 'old pages never deleted with them');
  quiet();
  // A first start (no legacy preferences.md) has Gallery's generic default, 通用写作, made now.
  const fresh = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-preferences-fresh-'));
  placesOf(fresh);
  try {
    await prepared(fresh);
    const made = await listPreferenceDocuments();
    assert.deepEqual(made.map(item => [item.id, item.name, item.enabled, item.made]), [[DEFAULT_PREFERENCE, '通用写作', true, true]], 'a first start has 通用写作 alone, made now');
    assert.equal(await fs.readFile(await preferenceFile(DEFAULT_PREFERENCE), 'utf8'), await fs.readFile(defaultPreferencesFile, 'utf8'), 'made of the default byte for byte');
    assert.equal(await fs.stat(path.join(fresh, LEGACY_PREFERENCE)).catch(() => null), null, 'no legacy name for a first start');
    assert.deepEqual(JSON.parse((await fs.readFile(settingsOf(fresh), 'utf8')).replace(/^﻿/, '')).preferences.order, [DEFAULT_PREFERENCE], 'first in the order');
    assert.deepEqual((await listPreferenceDocuments()).map(item => item.made), [false], 'made once');

    // 写作偏好's first-open note: shown on a first start; an example (the package's, Chinese or English)
    // becomes a preference of its own, its text the example's byte for byte, enabled, last, and closes the
    // note for good (.gallery/hints.json's writingPreferences, its other keys kept).
    const hints = path.join(fresh, '.gallery', 'hints.json');
    await fs.mkdir(path.dirname(hints), { recursive: true });
    await fs.writeFile(hints, JSON.stringify({ home: 'closed before', homeCards: ['today'] }) + '\n');
    assert.equal(preferencesHintShown(), true, 'the note shows until it is closed');
    const zh = await fs.readFile(path.join(preferenceExamplesDirectory, 'project-report.zh.md'), 'utf8');
    const en = await fs.readFile(path.join(preferenceExamplesDirectory, 'project-report.en.md'), 'utf8');
    assert.ok(zh.startsWith('# 项目报告写作规范\n'), 'the Chinese example is headed by its name');
    assert.ok(en.startsWith('# Project report writing guidelines\n'), 'the English example is headed by its name');
    const configBefore = await fs.readFile(settingsOf(fresh), 'utf8');
    const chinese = await changePreferenceDocuments({ action: 'example', language: 'zh' });
    assert.equal(chinese.selected, 'preferences/项目报告写作规范.md', 'named by its heading, the new tab selected');
    assert.equal(await fs.readFile(await preferenceFile(chinese.selected), 'utf8'), zh, 'the Chinese example byte for byte');
    assert.deepEqual(chinese.items.map(item => [item.id, item.enabled]), [[DEFAULT_PREFERENCE, true], [chinese.selected, true]], 'enabled, last');
    assert.equal(chinese.hint, false, 'the answer says the note is closed');
    assert.equal(preferencesHintShown(), false, 'an example closes the note');
    const kept = JSON.parse(await fs.readFile(hints, 'utf8'));
    assert.ok(kept.home === 'closed before' && kept.homeCards[0] === 'today' && typeof kept.writingPreferences === 'string', 'kept in hints.json, its other keys as they were');
    assert.notEqual(await fs.readFile(settingsOf(fresh), 'utf8'), configBefore, 'its place in the order written');
    const again = await changePreferenceDocuments({ action: 'example', language: 'zh' });
    assert.equal(again.selected, 'preferences/项目报告写作规范 2.md', 'a second one: the dialog\'s rule for a name taken');
    assert.equal(await fs.readFile(await preferenceFile(again.selected), 'utf8'), '# 项目报告写作规范 2\n' + zh.slice(zh.indexOf('\n') + 1), 'its heading its name, the rest the example\'s');
    const english = await changePreferenceDocuments({ action: 'example', language: 'en' });
    assert.equal(english.selected, 'preferences/Project report writing guidelines.md');
    assert.equal(await fs.readFile(await preferenceFile(english.selected), 'utf8'), en, 'the English example byte for byte');
    assert.deepEqual(english.items.map(item => [item.id, item.enabled]), [[DEFAULT_PREFERENCE, true], [chinese.selected, true], [again.selected, true], [english.selected, true]], 'each enabled, last in turn');
    await assert.rejects(changePreferenceDocuments({ action: 'example', language: 'fr' }), /示例/, 'only the two examples');
    assert.equal((await listPreferenceDocuments()).length, 4, 'nothing made of an unknown example');
  } finally { await fs.rm(fresh, { recursive: true, force: true }); }
  // Its ×: the note closed alone, nothing else written (settings.json as it was, no preference made).
  const closing = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-preferences-hint-'));
  placesOf(closing);
  try {
    await prepared(closing);
    const before = await listPreferenceDocuments();
    const config = await fs.readFile(settingsOf(closing), 'utf8');
    assert.equal(preferencesHintShown(), true, 'shown on a first start');
    const closed = await changePreferenceDocuments({ action: 'closeHint' });
    assert.equal(closed.hint, false);
    assert.deepEqual(closed.items.map(item => item.id), before.map(item => item.id), 'the list as it was');
    assert.equal(preferencesHintShown(), false, 'closed for good');
    assert.equal(await fs.readFile(settingsOf(closing), 'utf8'), config, 'the settings file (settings.json) not written');
    assert.equal(typeof JSON.parse(await fs.readFile(path.join(closing, '.gallery', 'hints.json'), 'utf8')).writingPreferences, 'string');
  } finally { await fs.rm(closing, { recursive: true, force: true }); }
  console.log('preference documents: legacy migration to 项目报告写作, a first start with 通用写作, its first-open note and the two examples, ordered enabled CLI, CRUD, draft identity and path guards passed');
} finally {
  for (const [key, value] of [['GALLERY_ASSETS_DIR', placesBefore.assets], ['GALLERY_DATA_DIR', placesBefore.data], ['GALLERY_DEFAULT_WORKSPACE', placesBefore.home]]) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await fs.rm(home, { recursive: true, force: true });
}
