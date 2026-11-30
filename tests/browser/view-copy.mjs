// The reader's 导出当前视图副本 (src/render/kit/ui.js): what the copy is named.

const pick = async (page) => {
  await page.click(".doc-display-button");
  await page.waitForSelector(".doc-display-menu:not([hidden])", { timeout: 5000 });
  const item = await page.evaluateHandle(() => [...document.querySelectorAll(".doc-display-item")].find((each) => each.textContent.includes("导出当前视图副本")));
  await item.asElement().click();
};

export const viewCopyScenarios = {
  // In an exported file (named by its slug on the disk), the copy is named by the document's title, as an
  // export names its file (no / : * ? " < > | \), then " v1", " v2" for the next: never the file's name,
  // percent-encoded where the path holds other than ASCII.
  async viewCopyName(t) {
    const { page } = t;
    t.newReport("copyname", "季度/回顾：第 3 周");
    const starter = await t.read("copyname");
    await t.write(starter.replace(/\n[ \t]*<!-- Starter content:[^\n]*-->\n[ \t]*<section\b[^>]*\sdata-doc-placeholder\b[\s\S]*?<\/section>/, "\n    <p>正文</p>"), "copyname");
    const url = t.exportReport("copyname");
    await page.evaluateOnNewDocument(() => {
      window.__suggested = [];
      window.showSaveFilePicker = async ({ suggestedName }) => {
        window.__suggested.push(suggestedName);
        return { createWritable: async () => ({ write: async () => {}, close: async () => {} }) };
      };
    });
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector(".doc-display-button", { timeout: 15000 });
    await pick(page);
    await t.sleep(1500);
    await page.keyboard.press("Escape");
    await pick(page);
    await t.sleep(1500);
    const names = await page.evaluate(() => window.__suggested);
    t.check(names[0] === "季度 回顾：第 3 周 v1.html", "the copy is named by the title, then v1", JSON.stringify(names));
    t.check(names[1] === "季度 回顾：第 3 周 v2.html", "the next one v2", JSON.stringify(names));
  },
};
