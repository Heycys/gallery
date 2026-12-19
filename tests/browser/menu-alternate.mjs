// Pick the secondary action using the same button a pointer user would click.
export async function showAlternate(page, label) {
  const changed = await page.evaluate(label => {
    const button = [...document.querySelectorAll('.menu .mi-swap')].find(node => node.ariaLabel.endsWith(label));
    if (!button) return false;
    button.click();
    return true;
  }, label);
  if (changed) await page.waitForFunction(label => [...document.querySelectorAll('.menu .mi-pair .mi-label')]
    .some(node => node.textContent === label), { timeout: 2500 }, label);
  return changed;
}
