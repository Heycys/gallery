import { closeSettingsWindow, openSettingsSection } from "../settings-window.mjs";

// What the browser keeps for itself set by gallery settings (docs/workbench.md "Settings for an Agent"; src/shared/window-settings.mjs):
// the command asks the server, the server the window open, and the window sets it by the functions 设置's own controls call.
export async function settingsByCommand(t, { openHome, waitFor }) {
  const { page } = t;
  await openHome(t);
  const kept = await page.evaluate(() => ({ ...localStorage }));
  const now = () => page.evaluate(() => ({ density: document.querySelector("[data-density]")?.dataset.density ?? null, theme: document.documentElement.dataset.theme ?? null, lang: document.documentElement.lang }));
  const chosen = (field) => page.$eval(`[data-setting="${field}"] [aria-checked="true"]`, (el) => el.textContent.trim() || el.getAttribute("role"));
  const listed = () => JSON.parse(t.gallery("settings", "--json"));
  const valueOf = (key, settings = listed().settings) => settings.find((each) => each.key === key)?.value;
  let second;
  try {
    const before = listed();
    t.check(before.windows.join() === "browser" && valueOf("density", before.settings) === "regular" && valueOf("theme", before.settings) === "system" && valueOf("language", before.settings) === "zh",
      "gallery settings lists what the open window keeps", JSON.stringify(before.settings.filter((each) => each.group === "window").map(({ key, value }) => `${key}=${value}`)));
    await openSettingsSection(t, "appearance");
    const said = t.gallery("settings", "density=compact", "theme=dark", "sidebar-width=300", "motion=on");
    t.check(/改好了：density=compact（列表密度，在浏览器里）/.test(said) && /theme=dark/.test(said), "said done, and where", said.split("\n").slice(0, 4).join(" / "));
    const after = await now();
    t.check(after.density === "compact" && after.theme === "dark", "the sidebar and the theme changed in the open window", JSON.stringify(after));
    const shown = [await chosen("density"), await chosen("motion").catch(() => null)];
    t.check(shown[0] === "紧凑" && shown[1] === "switch", "设置, open meanwhile, shows them", shown.join());
    await closeSettingsWindow(t);
    // A second tab of the same browser: one of the two answers, both have it.
    second = await page.browserContext().newPage();
    await second.goto(page.url(), { waitUntil: "load" });
    await second.waitForSelector(".sidebar", { timeout: 15000 });
    const flags = t.gallery("settings", "quiet-notices=on", "outline-width=240", "trash-limit=10", "backdrop=black", "theme=light");
    t.check((flags.match(/改好了/g) ?? []).length === 5 && !/（浏览器）、/.test(flags), "each said once with two tabs open", flags);
    await waitFor(t, () => second.evaluate(() => document.documentElement.dataset.theme === "light"));
    t.check(await second.evaluate(() => document.documentElement.dataset.theme) === "light" && (await now()).theme === "light", "both tabs follow");
    const settings = listed().settings;
    t.check(["quiet-notices", "outline-width", "trash-limit", "backdrop", "density", "sidebar-width"].map((key) => valueOf(key, settings)).join() === "on,240,10,black,compact,300", "and gallery settings says them back");
    await second.close();
    second = null;
    // The language: answered first, then the page loads again in it.
    const english = t.gallery("settings", "language=en");
    t.check(/language=en/.test(english), "the language said done", english.split("\n")[0]);
    await waitFor(t, async () => (await now().catch(() => ({}))).lang === "en", 15000);
    t.check((await now()).lang === "en" && valueOf("language") === "en", "the window loaded again in English");
  } finally {
    await second?.close().catch(() => {});
    await page.evaluate((kept) => { localStorage.clear(); for (const [key, value] of Object.entries(kept)) localStorage.setItem(key, value); }, kept);
    await openHome(t);
  }
}
