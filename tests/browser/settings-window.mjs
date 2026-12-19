// Drive the actual settings UI. On small screens the category list is one level up.
export async function openSettingsSection(t, id = 'appearance') {
  const page = t.page;
  if (!await page.$('.settings-shell')) {
    await page.waitForSelector('.sb-foot .ws-btn', { timeout: 10000 });
    // Some suites open settings while the sidebar is folded. Use its regular command.
    await page.evaluate(() => {
      const trigger = document.querySelector('.sb-foot .ws-btn');
      trigger.focus({ preventScroll: true });
      trigger.click();
    });
  }
  await page.waitForSelector('.settings-shell', { visible: true, timeout: 5000 });
  if (await page.$('.settings-hits')) await page.click('.settings-search button');
  const tab = '[data-settings-tab="' + id + '"]';
  if (!await page.$eval(tab, el => el.getClientRects().length > 0)) await page.click('.settings-back');
  await page.waitForSelector(tab, { visible: true, timeout: 5000 });
  await page.click(tab);
  await page.waitForSelector(tab + '[aria-selected="true"]', { timeout: 5000 });
  await page.waitForSelector('.settings-page', { visible: true, timeout: 5000 });
}

export async function closeSettingsWindow(t) {
  const page = t.page;
  if (await page.$('.settings-shell')) {
    await page.click('.settings-page .settings-close');
    await page.waitForSelector('.settings-shell', { hidden: true, timeout: 5000 });
  }
}

export async function pickLanguage(t, name) {
  await openSettingsSection(t, 'general');
  const label = name === '中文' ? '简体中文' : name;
  await t.page.click('.setting-select');
  await t.page.waitForSelector('.menu-select .mi-label', { visible: true });
  const labels = await t.page.$$('.menu-select .mi-label');
  for (const node of labels) {
    if (await node.evaluate(el => el.textContent) === label) {
      await node.click();
      return true;
    }
  }
  await t.page.keyboard.press('Escape');
  return false;
}

export async function openWriting(t) {
  await openSettingsSection(t, 'agent');
  await t.page.click('[data-setting="writing"] button');
  await t.page.waitForSelector('.pref-dialog', { visible: true, timeout: 5000 });
}
