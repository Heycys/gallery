import { openSettingsSection, closeSettingsWindow } from '../settings-window.mjs';

// Every operation here goes through the deployed workbench UI, including the report's forwarded shortcut.
export async function workbenchSettings(t, { openHome }) {
  const { page } = t;
  const visible = selector => page.waitForSelector(selector, { visible: true, timeout: 6000 });
  const focus = selector => page.waitForFunction(selector => document.activeElement?.matches(selector), { timeout: 5000 }, selector);
  const setting = key => '[data-setting="' + key + '"]' +
    (['outlineCollapsed', 'motion', 'showChanges', 'showChangesAdded'].includes(key) ? ' [role="switch"]' : '');
  const tab = id => '[data-settings-tab="' + id + '"]';
  const checked = selector => page.$eval(selector, el => el.getAttribute('aria-checked') === 'true');
  const pref = name => page.evaluate(name => JSON.parse(localStorage.getItem('gallery:preferences') || '{}')[name], name);
  const before = page.viewport();
  await openHome(t);
  const start = page.url();
  const source = await t.read();
  const kept = await page.evaluate(() => Object.fromEntries(['gallery:preferences', 'gallery/workbench:sidebar',
    'gallery/workbench:theme', 'gallery/workbench:reduceMotion'].map(name => [name, localStorage.getItem(name)])));
  let other;
  try {
    await page.setViewport({ width: 1280, height: 800 });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: 'no-preference' }]);
    await page.focus('iframe.report-frame:not([data-pending])');
    await t.combo('Control', 'Comma');
    await visible('.settings-shell');
    await focus(tab('appearance'));
    const box = await page.$eval('.settings-shell', el => {
      const rect = el.getBoundingClientRect();
      return [rect.left, rect.top, rect.width, rect.height];
    });
    t.check(box.join() === '216,132,848,536' && await page.$$eval('.settings-tabs button', buttons => buttons.length === 10),
      'Ctrl+, opens the centered settings window from the document', JSON.stringify(box));
    t.check(await page.$eval('.settings-shell', dialog => {
      const height = selector => dialog.querySelector(selector).getBoundingClientRect().height;
      return !height('.settings-rail h2') && !height('.settings-page h2') && height('.settings-tabs button') === 30
        && height('.settings-search') === 30 && height('[data-setting="density"]') === 64 && height('[data-setting="width"]') === 50
        && getComputedStyle(dialog.querySelector('.setting-label')).fontSize === '14px';
    }), 'desktop settings use the native sidebar row height and start directly with controls');
    t.check(await page.$eval('.settings-tabs', tabs => {
      const writing = tabs.querySelector('[data-settings-tab="agent"]');
      const components = writing.nextElementSibling;
      return components.dataset.settingsTab === 'components'
        && getComputedStyle(writing, '::before').height === '1px'
        && getComputedStyle(components, '::before').content === 'none';
    }), 'writing preferences start the group that contains components');
    await t.press('Escape');
    await focus('iframe.report-frame');
    t.check(true, 'Esc gives focus back to the report');

    await page.click('.ws-btn');
    await focus(tab('appearance'));
    await t.press('ArrowDown');
    await focus(tab('general'));
    await t.press('End');
    await focus(tab('about'));
    t.check(await page.$eval('.about-check', el => el.innerText.trim() === '检查更新'), 'no redundant hint under the update button');
    await t.press('Home');
    await focus(tab('appearance'));
    t.check(await page.$eval('.ws-btn', node => node.getAttribute('aria-expanded') === 'true'), 'vertical tab navigation stays in one dialog');

    const reads = [];
    const count = request => {
      const url = new URL(request.url());
      if (url.pathname === '/__gallery/workspace/components') reads.push(url.searchParams.get('pack'));
    };
    page.on('request', count);
    await page.click(tab('components'));
    await visible('.comp-pack-open');
    t.check(await page.$$eval('.settings-shell .comp-pack', packs => packs.length >= 2 &&
      new Set(packs.map(el => getComputedStyle(el).borderRadius)).size === 1), 'the pack and its import tile share their corners');
    await page.click('.comp-pack-open');
    await focus('.comp-back');
    await t.combo('Control', 'f');
    await focus('.settings-search input');
    await page.keyboard.type('自定义块');
    await t.press('Enter');
    await focus(setting('custom'));
    page.off('request', count);
    t.check(reads.length === 3 && reads[0] === '' && reads[1] === 'local' && reads[2] === '',
      'one request per view, including a return to the list from search', JSON.stringify(reads));

    await t.combo('Control', 'f');
    await focus('.settings-search input');
    await page.keyboard.type('不存在的选项');
    await visible('.settings-none');
    await t.press('Escape');
    await focus('.settings-search input');
    await page.keyboard.type('宽松');
    await t.press('Enter');
    await focus(setting('density') + ' [data-value="roomy"]');
    t.check(await checked(setting('density') + ' [data-value="regular"]'), 'search focuses an individual choice without changing the preference');
    await t.press('ArrowLeft');
    await focus(setting('density') + ' [data-value="regular"]');
    await t.combo('Control', 'f');
    await focus('.settings-search input');
    for (const [query, field] of [['恢复', 'trash'], ['常用快捷键', 'shortcut-settings'], ['本地服务', 'connection']]) {
      await page.keyboard.type(query);
      await t.press('Enter');
      await focus(setting(field));
      await t.press('Tab');
      t.check(await page.evaluate(() => !!document.activeElement?.closest('.settings-shell')),
        'Tab after a static search target stays in settings: ' + query);
      await t.combo('Control', 'f');
      await focus('.settings-search input');
    }
    await page.keyboard.type('悬停时');
    await visible('.settings-hits small mark');
    t.check(await page.$eval('.settings-hits [role=option]', item => item.querySelector('span').textContent === '收起目录'
      && item.querySelector('small mark').textContent === '悬停时'), 'settings search matches and highlights words found only in the description');
    await t.press('Enter');
    await focus(setting('outlineCollapsed'));
    t.check(!await checked(setting('outlineCollapsed')), 'choosing a description hit locates the setting without switching it');
    await t.combo('Control', 'f');
    await focus('.settings-search input');
    await page.keyboard.type('目录');
    t.check(await page.$eval('.settings-tabs', node => !!node.clientHeight) && !!await page.$('.settings-hits mark'),
      'the search dropdown highlights matches and leaves navigation in place');
    t.check(await page.$eval('.settings-shell', shell => {
      const style = selector => getComputedStyle(shell.querySelector(selector));
      const hits = style('.settings-hits');
      return getComputedStyle(shell).borderRadius === '16px' && hits.borderRadius === '14px' && hits.padding === '5px'
        && style('.settings-hits button').borderRadius === '9px' && style('.settings-tabs button').borderRadius === '8px'
        && style('.settings-search button').borderRadius === '6px';
    }), 'settings uses the Gallery shell, floating menu, row, control and small action radii');
    const hits = await page.$$eval('.settings-hits [role="option"]', nodes => nodes.map(n => n.firstChild.textContent));
    t.check(hits.join() === '收起目录,目录宽度', 'setting aliases do not duplicate results', JSON.stringify(hits));
    await t.press('ArrowDown');
    await t.press('Enter');
    await focus(setting('outlineWidth') + ' input');
    await t.press('End');
    await page.click(setting('outlineCollapsed'));
    await page.click(setting('backdrop') + ' [data-value="black"]');
    t.check(await pref('outlineWidth') === 360 && await pref('outlineCollapsed') === true && await pref('imageBackdrop') === 'black'
      && !!await page.$('.outline-strip'), 'search reaches the slider, and the editor and image viewer preferences update');
    await page.click('.settings-reset');
    t.check(await pref('outlineWidth') === 0 && await pref('outlineCollapsed') === false && await pref('imageBackdrop') === 'checker'
      && !!await page.$('.outline-list'), 'reset restores the automatic width, expanded outline and checkerboard');

    await openSettingsSection(t, 'editing');
    // harness.mjs deliberately disables the review bar. Enable it through the real parent switch.
    if (!await checked(setting('showChanges'))) {
      await page.click(setting('showChangesAdded'));
      t.check(await checked(setting('showChangesAdded')) && !!await page.$('[data-setting="showChangesAdded"] [role="switch"][aria-disabled="true"]'),
        'dependent marker switches cannot change while review is disabled');
      await page.click(setting('showChanges'));
    }
    await page.click(setting('showChangesAdded'));
    t.check(!await page.$('.settings-sample ins, .settings-sample del') && (await page.$eval('.settings-sample', p => p.innerText)).includes('周三'),
      'hiding additions shows the unedited sentence');
    await page.click(setting('showChangesAdded'));
    await page.click(setting('showChanges'));
    await visible('.dialog-overlay .dialog');
    await t.press('Escape');
    await focus(setting('showChanges'));
    t.check(await checked(setting('showChanges')) && !!await page.$('.settings-sample ins'), 'cancelling the nested warning leaves review enabled');

    // This tab must already be open when the reader changes the appearance.
    other = await page.browserContext().newPage();
    await other.setViewport({ width: 1250, height: 800 });
    await other.goto(t.home().split('#')[0], { waitUntil: 'load' });
    await other.waitForSelector('.sidebar');
    await page.bringToFront();
    await openSettingsSection(t);
    await page.click('[data-setting="motion"] .setting-label');
    t.check(!await checked(setting('motion')), 'clicking the label leaves the toggle unchanged');
    await page.click(setting('motion'));
    await page.click('.theme-options [data-value="dark"]');
    await page.click(setting('density') + ' [data-value="roomy"]');
    await page.focus(setting('width') + ' input');
    await t.press('End');
    const look = () => page.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.hasAttribute('data-reduce-motion'),
      document.querySelector('.sidebar')?.dataset.density, document.querySelector('.sb-container').getBoundingClientRect().width]);
    await t.sleep(300);
    t.check((await look()).join() === 'dark,true,roomy,480', 'theme, motion, density and width all affect the live workbench', JSON.stringify(await look()));
    // 列表密度's three a row 26, 30 and 34px high, one step each way (the user's 2026-12-21: 宽松 was 36, "应该一致")
    const heights = [];
    for (const density of ['compact', 'regular', 'roomy']) {
      await page.click(setting('density') + ` [data-value="${density}"]`);
      await t.sleep(150);
      heights.push(await page.evaluate(() => {
        const row = document.querySelector('.sidebar[data-density] .sb-scroll .row');
        return row ? [row.closest('.sidebar').dataset.density, row.getBoundingClientRect().height] : null;
      }));
    }
    t.check(JSON.stringify(heights) === '[["compact",26],["regular",30],["roomy",34]]', 'density: rows 26, 30, 34px high, one step each way', JSON.stringify(heights));
    await other.bringToFront();
    await other.waitForFunction(() => document.querySelector('.sidebar')?.dataset.density === 'roomy'
      && document.querySelector('.sb-container')?.getBoundingClientRect().width === 480);
    await other.setViewport({ width: 375, height: 690 });
    await other.waitForSelector('.sidebar.mobile');
    const saved = await other.evaluate(() => JSON.parse(localStorage.getItem('gallery/workbench:sidebar')));
    t.check(saved.width === 480 && saved.density === 'roomy', 'a second window follows the layout and cannot erase it by resizing');
    await other.close();
    await page.bringToFront();
    await closeSettingsWindow(t);
    await page.reload({ waitUntil: 'load' });
    await visible('.ws-btn');
    t.check((await look()).join() === 'dark,true,roomy,480' && !await page.$('.settings-shell'), 'only settings, not dialog navigation, survive reload');
    await openSettingsSection(t);
    await page.click('.settings-reset');
    await t.sleep(400);
    t.check((await look()).join() === ',false,regular,270', 'restore defaults removes the theme override', JSON.stringify(await look()));
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await visible(setting('motion') + '[aria-checked="true"][aria-disabled="true"]');
    t.check(true, 'always respects system reduced motion');
    await closeSettingsWindow(t);
    t.check(page.url() === start && await t.read() === source, 'the address and document were not changed');
  } finally {
    if (other && !other.isClosed()) await other.close();
    await page.evaluate(values => {
      for (const [key, value] of Object.entries(values)) {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      }
    }, kept);
    await page.emulateMediaFeatures();
    await page.setViewport(before);
  }
}

export async function workbenchSettingsSmall(t, { openHome }) {
  const { page } = t;
  const settings = '.settings-shell';
  const focus = selector => page.waitForFunction(selector => document.activeElement?.matches(selector)
    && document.activeElement?.getClientRects().length > 0, { timeout: 4000 }, selector);
  const start = page.viewport();
  await openHome(t);
  try {
    await page.click('.ws-btn');
    await focus('[data-settings-tab="appearance"]');
    await page.click('[data-settings-tab="editing"]');
    await page.setViewport({ width: 375, height: 680 });
    await focus('.settings-back');
    t.check(await page.$eval('[data-settings-tab="editing"]', tab => tab.getAttribute('aria-selected') === 'true'),
      'narrowing after a pointer selection keeps the chosen page visible');
    await page.setViewport(start);
    await focus('[data-settings-tab="editing"]');
    await t.press('Home');
    await focus('[data-settings-tab="appearance"]');
    await page.setViewport({ width: 375, height: 680 });
    await focus('[data-settings-tab="appearance"]');
    await t.press('ArrowDown');
    await t.press('ArrowDown');
    await focus('[data-settings-tab="reading"]');
    await t.press('Enter');
    await focus('.settings-back');
    t.check(await page.$eval('.settings-back', button => {
      const icon = button.querySelector('svg')?.getBoundingClientRect();
      return button.clientWidth >= 44 && button.clientHeight >= 44 && icon?.width >= 16 && icon?.height >= 16
        && parseInt(getComputedStyle(button).outlineOffset, 10) <= 0;
    }), 'the compact back button keeps a visible arrow when its label is hidden');
    t.check(await page.$eval('.settings-page h2', node => node.textContent === '阅读与预览'), 'the category picker opens the chosen pane on small screens');
    await t.combo('Control', 'f');
    await focus('.settings-search input');
    await page.keyboard.type('通知');
    await t.press('Enter');
    await focus('[data-setting="quietNotices"] [role="switch"]');
    t.check(true, 'settings search navigates directly to the focusable control on mobile');
    for (const [width, height] of [[320, 568], [375, 750], [680, 520], [681, 520], [768, 700], [1024, 660]]) {
      await page.setViewport({ width, height });
      const problems = [];
      for (const id of ['appearance', 'general', 'reading', 'editing', 'agent', 'components', 'extensions', 'files', 'skill', 'about']) {
        await openSettingsSection(t, id);
        if (id === 'components') await page.waitForSelector('.comp-row', { visible: true });
        const fits = await page.$eval(settings, dialog => {
          const r = dialog.getBoundingClientRect(), scroll = dialog.querySelector('.settings-scroll');
          const content = dialog.querySelector('.settings-page'), nav = dialog.querySelector('.settings-rail');
          const visible = control => content.querySelector(control + ' svg')?.getBoundingClientRect().width >= 16;
          return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
            && Math.abs(r.left + r.width / 2 - innerWidth / 2) < 1 && document.documentElement.scrollWidth <= innerWidth
            && content.clientWidth && scroll.scrollWidth <= scroll.clientWidth
            && visible('.settings-close') && (innerWidth <= 680 ? !nav.clientWidth && visible('.settings-back') : nav.clientWidth > 0);
        });
        if (!fits) problems.push(id);
      }
      t.check(!problems.length, width + 'px: every section fits, only the inner content scrolls', problems.join(','));
    }
    await page.mouse.click(2, 2);
    await page.waitForSelector(settings, { hidden: true });
    t.check(true, 'outside click dismisses the window after changes of layout');
  } finally { await page.setViewport(start); }
}
