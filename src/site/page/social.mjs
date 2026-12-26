// The picture that is shown where the site's address is shared, one a language: node src/site/page/social.mjs <the built site>
// Taken of the page itself, its first screen with the live window in it, at 1200x630 and twice as fine; written to ./pictures/, from where the build takes it. It is seen small:
// the headline is larger here, the bar has only its name, and the window is drawn smaller, laid out as on a large screen. To be taken again when the first screen looks different.
import path from "node:path";
import { drive, wait } from "../drive.mjs";
import { LANGUAGES } from "./words.mjs";

const folder = path.resolve(process.argv[2] ?? (() => { throw new Error("the built site is wanted"); })());
const STYLE = `html::-webkit-scrollbar { display: none; } :root { --win-top: 248px !important; --win-wide: 1040px !important; --scale: .8387 !important; --cut: 200px !important; --size-first: 76px !important; --under-head: 34px !important; --under-words: 44px !important; --size-line: 22px !important; } :root:lang(en) { --size-first: 70px !important; --size-line: 20px !important; }
.bar { justify-content: center; } .bar-name { margin: 0 !important; font-size: 24px !important; } .bar-links, .bar .button { display: none !important; }
.dots { display: none !important; } [data-pinned] .stage > .agent { left: auto !important; right: 16px !important; width: 268px !important; height: 212px !important; } .agent-asks { display: none !important; }`;
for (const [language, { place }] of Object.entries(LANGUAGES)) await drive(folder, async ({ page, url }) => {
  await page.evaluateOnNewDocument((style) => { // (before the page's own script: the window is drawn as small as the page says when it starts it)
    if (window === top) new MutationObserver((_, seen) => { if (!document.head) return; seen.disconnect(); document.head.append(Object.assign(document.createElement("style"), { textContent: style })); }).observe(document, { childList: true, subtree: true });
  }, STYLE);
  await page.goto(`${url}${place}`, { waitUntil: "load" });
  await page.waitForFunction(() => document.documentElement.dataset.live === "yes", { timeout: 60000 });
  await page.waitForFunction(() => document.querySelector(".agent-asks button"), { timeout: 20000 });
  await wait(1500);
  const file = path.join(import.meta.dirname, "pictures", `social.${language}.png`);
  await page.screenshot({ path: file, type: "png", captureBeyondViewport: false });
  console.log(file);
}, { width: 1200, height: 630, scale: 2 });
