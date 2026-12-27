import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { head, line, safe, talk, text } from "../../src/site/page/set.mjs";
import { ACTS, BUILDS, LANGUAGES, MANUAL, REPOSITORY, SKILL, letters, says } from "../../src/site/page/words.mjs";

// The page of the website (src/site/page/, docs/internals.md "The site") without a browser: its words in two languages, how they are set, the letters its faces have, its
// springs, and the files the build makes of them round a window made up here. In a real Chrome, with the live window: `node src/site/page/check.mjs <the built site>`.

const root = path.resolve(import.meta.dirname, "..", "..");
const here = path.join(root, "src", "site", "page");
const read = (...at) => fs.readFileSync(path.join(here, ...at), "utf8");

// ---------- the words ----------
const { en, zh } = LANGUAGES;
const shape = (value) => (Array.isArray(value) ? value.map(shape) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, shape(value[key])])) : typeof value);
assert.deepEqual(shape(zh), shape(en), "each says what the other says");
for (const { end, skill } of [en, zh]) assert.ok(end.more[0].split(end.more[1]).length === 2 && /skill/i.test(end.more[1]) && skill, "the closing's second sentence names the skill once: that is the link to its column");
assert.deepEqual(ACTS, ["write", "formats", "more"], "the screens after the first, by the acts the window plays for them (the first one's is \"agent\")");
assert.deepEqual(Object.keys(JSON.parse(read("..", "samples", "everyday", "zh", "agent.json")).acts).sort(), ["agent", ...ACTS].sort(), "the sample has those acts");
const all = (value) => (typeof value === "string" ? [value] : Object.values(value ?? {}).flatMap(all));
for (const [language, words] of Object.entries(LANGUAGES)) {
  for (const each of all(words)) {
    assert.ok(each.trim() === each && !/[!！]|——/.test(each), `${language}: "${each}"`);
    if (language === "zh") assert.ok(!/[\u4e00-\u9fff][,;:?]|[,;:?][\u4e00-\u9fff]/.test(each), `a sign of English in Chinese: "${each}"`);
  }
  for (const { headline } of [words.first, ...Object.values(words.acts)]) assert.ok(headline.length <= (language === "zh" ? 18 : 44) && !/[.。]$/.test(headline), `a headline is one row, and no sentence with a stop: "${headline}"`);
  for (const { line, try: hand } of Object.values(words.acts)) for (const each of [line, hand]) assert.match(each, /[.。]$/, "a sentence ends");
  for (const { about } of [words.app, words.command, words.skill]) assert.equal(about.length, 2, "two rows of gray under each way to get it");
  assert.ok(!/Claude|Codex/.test(all(words.skill).join("")) && !/Node/.test(all(words.app).join("")));
}

// ---------- their letters ----------
const cut = JSON.parse(read("fonts", "letters.json"));
const said = (language) => says(JSON.parse(read("..", "samples", "everyday", language, "agent.json")).acts.agent); // (in the Agent's window, of the site's sample)
for (const language of Object.keys(LANGUAGES)) for (const letter of letters(language, { said: said(language) })) assert.ok([cut.latin, cut.han, cut.other].some((some) => some.includes(letter)), `the faces have no ${letter} (src/site/page/fonts/make.py)`);
for (const letter of letters("zh", { scene: true, said: said("zh") })) if (letter.charCodeAt(0) >= 0x2e80) assert.ok(cut.first.includes(letter), `the letters in the page have no ${letter}: the first scroll would wait for it`);

// ---------- how they are set ----------
const bare = (html) => html.replace(/<[^>]*>/g, "");
assert.equal(line("没有账号，没有云端。", "zh"), '没有账号<span class="stop">，</span><i class="give"> </i>没有云端<span class="stop">。</span>', "a sign hangs outside at the end of a row, inside one the space gives its width back");
assert.equal(line("No account, no cloud.", "en"), "No account, no cloud.");
const long = "它告诉你的 Agent 怎么写 Gallery 文档，装好以后开一个新会话就能用。";
assert.equal(bare(text(long, "zh")), long.replaceAll("Claude Code", "Claude\u00a0Code"));
assert.match(text(long, "zh"), /<wbr><span class="tail">[^<]{4,8}<\/span>$/, "the last words stay together: nothing in them lets a row end");
assert.match(text("Start a new session afterwards.", "en"), /<wbr><span class="tail">session afterwards\.<\/span>$/);
assert.equal(head("Agent 改过的地方会标出来", "zh").replaceAll("<wbr>", ""), "Agent\u00a0改过的地方会标出来", "a clause of its own: its first word does not end the row before");
assert.ok(!/<wbr>[的了]/.test(head("Agent 改过的地方会标出来", "zh")), "的 and 了 stay with the word before them");
assert.equal(text("Mac 版已签名", "zh").includes("Mac\u00a0版"), true, "one character stays with the Latin word before it");
const rows = (said) => text(said, "zh").replace(/<span class="tail">|<\/span>/g, "").split("<wbr>");
for (const word of ["文档", "开源", "浏览器", "未签名"]) assert.ok(rows(`这里的${word}都放在你自己的文件夹里面`).some((each) => each.includes(word)), `no row ends inside ${word}`);
assert.ok(rows("先装好它，用别的 Agent 也可以这样打开文件").some((each) => /，用别的/.test(each)), "one character that begins a clause does not end a row");
assert.equal(rows("从左边拖一个文件到右边，就能并排看。").at(-1), "就能并排看。");
assert.equal(talk("a < b", "zh"), "a &lt; b");
assert.equal(safe('"<&>"'), "&quot;&lt;&amp;&gt;&quot;");

// ---------- what moves ----------
globalThis.matchMedia = () => ({ matches: false });
globalThis.getComputedStyle = () => ({ opacity: "1" });
const { move, settled } = await import("../../src/site/page/browser/move.mjs");
const played = [];
const thing = { offsetHeight: 40, animate: (frames, options) => { const it = { frames, options, currentTime: 0, finished: new Promise(() => {}), cancel() { it.over = true; } }; played.push(it); return it; } };
const ys = ({ frames }) => frames.map(({ transform }) => parseFloat(transform.slice(11)));
void move(thing, { y: 0, o: 1 }, { from: { y: 14, o: 0 }, wait: 0.05, time: 0.36 });
assert.ok(ys(played[0]).every((y, i, row) => y >= -0.001 && (!i || y <= row[i - 1] + 0.001)), "it arrives once, without swinging");
assert.ok(ys(played[0]).at(-1) < 0.05 && !settled(thing));
played[0].currentTime = 50 + 100; // a tenth of a second on its way
void move(thing, { y: 14, o: 0 }, { time: 0.2 });
const way = ys(played[1]);
assert.ok(played[0].over && way[0] > 1 && way[0] < 13 && way[1] < way[0], "turned back on its way it goes on from where it is, with the speed it has");

// ---------- the build ----------
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-site-page-"));
try {
  const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const engine = path.join(temp, "window");
  const made = "g/0123456789ab/";
  fs.mkdirSync(path.join(engine, made), { recursive: true });
  const window = { id: "0123456789ab", version, root: made, script: `${made}gallery.js`, noscript: { en: "Scripts are off.", zh: "脚本关掉了。" } };
  fs.writeFileSync(path.join(engine, "site.json"), JSON.stringify(window));
  fs.writeFileSync(path.join(engine, "third-party-notices.txt"), "Gallery\n");
  fs.writeFileSync(path.join(engine, made, "gallery.js"), "");
  for (const language of ["en", "zh"]) for (const size of ["wide", "phone"]) for (const name of [`first.${language}`, ...["agent", ...ACTS].map((act) => `act.${language}.${act}`)]) fs.writeFileSync(path.join(engine, made, `${name}.${size}.html`), "");
  const build = (out, ...more) => spawnSync(process.execPath, [path.join(here, "build.mjs"), "--engine", engine, "--out", path.join(temp, out), ...more], { encoding: "utf8" });
  const done = build("site", "--address", "https://example.org/there/");
  assert.equal(done.status, 0, done.stderr);
  assert.equal(done.stderr, "", "nothing is missing");
  const site = (...at) => fs.readFileSync(path.join(temp, "site", ...at), "utf8");
  const place = /p\/[0-9a-f]{12}\//.exec(site("index.html"))[0];
  for (const [language, words] of Object.entries(LANGUAGES)) {
    const html = site(words.place, "index.html");
    assert.ok(html.length < 160 * 1024, `${language}: ${Math.round(html.length / 1024)} KB before anything else is asked for`);
    const seen = bare(html.replace(/<(script|style)[\s\S]*?<\/\1>/g, "")).replaceAll("\u00a0", " ").replaceAll("&amp;", "&").replaceAll("&quot;", '"').replace(/\s/g, "");
    for (const each of [words.first, ...Object.values(words.acts), words.end, words.app, words.command, words.skill, words.questions].flatMap(({ alt, ...rest }) => all(rest))) assert.ok(seen.includes(each.replace(/\s/g, "")), `${language}: not in the page: "${each}"`);
    assert.match(html, /<meta name="color-scheme" content="dark">/);
    for (const id of ["start", ...ACTS, "download", "questions"]) assert.ok(html.includes(`id="${id}"`), id);
    for (const [link, href] of html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>/g)) if (!/class="(build|file|bar-language)/.test(link)) assert.equal(link.includes('target="_blank" rel="noopener"'), !href.startsWith("#"), `what leads away from the page opens beside it: ${link}`);
    assert.equal(html.split(`href="/there/${words.place}${MANUAL}"`).length, 3, "the manual in this language, in the bar and in the foot");
    for (const [, href] of html.matchAll(/<a [^>]*href="([^"]+)"/g)) assert.ok(href.startsWith("#") ? href === "#top" || html.includes(`id="${href.slice(1)}"`) : href.startsWith("/there/") || href === REPOSITORY || href.startsWith(`${REPOSITORY}/`), href);
    for (const file of [...Object.values(BUILDS), SKILL]) assert.ok(html.includes(`${REPOSITORY}/releases/download/v${version}/${file(version)}`), file(version));
    for (const act of ["agent", ...ACTS]) for (const size of ["wide", "phone"]) assert.ok(html.includes(`/there/${made}act.${language}.${act}.${size}.html?theme=dark`), `${language} ${act} ${size}: its still`);
    assert.ok(html.includes("https://example.org/there/zh/") && html.includes(`https://example.org/there/${place}social.${language}.png`) && bare(html).includes(window.noscript[language]));
    assert.ok(fs.statSync(path.join(temp, "site", place, `social.${language}.png`)).size > 20000, "the picture that is shown where the address is shared");
  }
  for (const file of ["page.js", "han.woff2", "icon.svg", "LICENSE-inter.txt"]) assert.ok(fs.existsSync(path.join(temp, "site", place, file)), file);
  for (const each of ["Gallery\n", "Inter", "Noto Sans SC", "Geist Mono", "SIL Open Font License"]) assert.ok(site("third-party-notices.txt").includes(each), `the notices: ${each}`);
  assert.ok(site("404.html").includes("/there/zh/") && ["", "zh/", "manual/", "zh/manual/"].every((at) => site("sitemap.xml").includes(`<loc>https://example.org/there/${at}</loc>`)));
  assert.match(build("site").stderr, /is not empty/, "it never writes over a site");
  fs.writeFileSync(path.join(engine, "site.json"), JSON.stringify({ ...window, version: "0.0.1" }));
  assert.match(build("other").stderr, /the window is of 0\.0\.1/, "the window and the page are of one version");
} finally { fs.rmSync(temp, { recursive: true, force: true }); }

// ---------- the look ----------
const sheet = read("page.css").replace(/\/\*[\s\S]*?\*\//g, "");
const glass = sheet.split("\n").filter((line) => line.startsWith("[data-glass]") || /^ {2,}.*(radial|linear)-gradient\(.*;? ?\}?$/.test(line));
assert.ok(glass.length >= 6 && glass.some((line) => /backdrop-filter: blur\(/.test(line)));
assert.ok(!/radial-gradient|conic-gradient|blur\(|filter:|prefers-color-scheme/.test(sheet.split("\n").filter((line) => !glass.includes(line)).join("\n")), "one dark ground, and nothing on it but the one light: what is glass is so under [data-glass] alone");
assert.ok(![...sheet.matchAll(/backdrop-filter: ([^;}]*)/g)].some(([, much]) => !/^blur\(\d+px\)$/.test(much)), "a glass only blurs: with any function of colour beside it Chrome draws every letter of the page without the sub-pixels of the screen");

// ---------- the light ----------
const source = read("browser", "light.mjs");
const paint = new Function(`return ${/export (function paint\([\s\S]*?\n\})\n/.exec(source)[1]};`)(); // (its text alone, as the thread has it)
for (const dots of [1, 1.25, 1.5]) {
  const stage = { wide: 1498, high: 830, dots, frame: { x: 192, y: 228, w: 1116, h: 602 }, agent: { x: 1120, y: 464, w: 336, h: 234 } };
  const { bytes, x, y, w, h } = paint(stage);
  const head = new DataView(bytes.buffer);
  const [wide, high, start] = [18, 22, 10].map((at) => head.getUint32(at, true));
  assert.ok(String.fromCharCode(bytes[0], bytes[1]) === "BM" && head.getUint16(28, true) === 8 && head.getUint32(2, true) === bytes.length && bytes.length === start + ((wide + 3) & ~3) * high, "a picture of one byte a point");
  assert.deepEqual([w, h], [wide / dots, high / dots], "a point of it is a point of the screen");
  assert.ok(x >= 0 && y >= 0 && x + w <= stage.wide + 1 && y + h <= stage.high + 1, "it lies in the stage");
  /** The mean of the points round a place of the stage, over the ground: [red, green, blue]. */
  const at = (left, top) => { const sum = [0, 0, 0]; for (let j = -6; j < 6; j++) for (let i = -6; i < 6; i++) { const level = bytes[start + (high - 1 - Math.round((top - y) * dots) - j) * ((wide + 3) & ~3) + Math.round((left - x) * dots) + i]; for (let k = 0; k < 3; k++) sum[k] += bytes[54 + 4 * level + 2 - k] / 144; } return sum.map((each, k) => each - [13, 11, 10][k]); };
  const [shoulder, side, far, bar, middle] = [at(180, 290), at(1320, 440), at(12, 700), at(700, 56), at(750, 218)];
  assert.ok(shoulder[1] > 9 && shoulder[1] < 17 && side[1] > 7 && side[1] < 16, `a weak light behind the window: ${shoulder[1]}, ${side[1]}`);
  assert.ok(middle[1] < 6 && far[1] < 1 && bar[1] < 0.1, `little of it under the words, nothing at the screen's edge and at the bar: ${middle[1]}, ${far[1]}, ${bar[1]}`);
  assert.ok([shoulder, side].every(([red, green, blue]) => Math.abs(red - green) < 1 && Math.abs(blue - green) < 1), "it has no colour of its own");
}
console.log("site-page: ok");
