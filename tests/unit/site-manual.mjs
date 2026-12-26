import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MANUALS, anchor, manual, read, sizeOf } from "../../src/site/page/manual.mjs";
import { REPOSITORY } from "../../src/site/page/words.mjs";

// The user's manual in its two languages (docs/manual.md and docs/manual.zh-CN.md): that it stays short enough to be read (what is longer belongs to
// manual-reference.zh-CN.md), that the two say the same things in the same order, that their pictures are there and light, and that the site's pages of them
// (src/site/page/manual.mjs) have all of it, with links that lead somewhere and the site's own colours.

const root = path.resolve(import.meta.dirname, "..", "..");
const bare = (html) => html.replace(/<[^>]*>/g, "").trim();
const reference = fs.readFileSync(path.join(root, "docs", "manual-reference.zh-CN.md"), "utf8");
const pictures = path.join(root, "docs", "images", "manual");
const webps = (folder) => fs.readdirSync(folder).filter((name) => name.endsWith(".webp")).sort();
// What is particular to each: its title, the characters of a row, how long it may be (an English word takes the room of two or three signs of Chinese), its pictures.
const EACH = {
  en: { title: "User manual", row: 88, long: reference.length / 8, folder: path.join(pictures, "en") },
  zh: { title: "使用手册", row: 44, long: reference.length / 10, folder: pictures },
};
assert.deepEqual(Object.keys(MANUALS).sort(), Object.keys(EACH).sort());
assert.equal(anchor("和 Agent 一起写"), "和-agent-一起写");

const said = {};
for (const [language, { title: named, row, long, folder }] of Object.entries(EACH)) {
  const markdown = fs.readFileSync(MANUALS[language].source, "utf8").replace(/\r\n/g, "\n");
  const { title, intro, contents, body } = (said[language] = read(markdown, (name) => name));

  // ---------- short ----------
  assert.ok(markdown.length < long, `${language}: the manual has ${markdown.length} characters`);
  for (const [, words] of `${intro}${body}`.matchAll(/<(?:p|li)>([\s\S]*?)(?=<\/p>|<\/li>|<ul>)/g)) assert.ok(bare(words).length <= 3 * row, `longer than three rows: "${bare(words).slice(0, 40)}…"`);
  for (const [words] of body.matchAll(/[^。\n]*(?:GALLERY_[A-Z]+|localhost|127\.0\.0\.1)[^。\n]*/g)) assert.fail(`belongs to the reference: "${bare(words)}"`);
  if (language === "en") assert.ok(!/[\u3000-\u9fff]/.test(markdown), "English throughout");

  // ---------- its contents and its links ----------
  assert.equal(title, named);
  assert.deepEqual(contents.map(({ to }) => to.slice(1)), [...body.matchAll(/<h2 id="([^"]+)">/g)].map(([, id]) => id), "the contents name every section, in their order");
  const ids = [...body.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
  assert.equal(new Set(ids).size, ids.length, "no two headings have one address");
  for (const [, to] of body.matchAll(/<a href="([^"]+)"/g)) assert.ok(to.startsWith("#") ? ids.includes(decodeURIComponent(to.slice(1))) : to === REPOSITORY || to.startsWith(`${REPOSITORY}/`), to);
  assert.ok(body.includes(`${REPOSITORY}/blob/main/docs/manual-reference.zh-CN.md`), "it ends with the way to the reference");

  // ---------- its pictures ----------
  const shown = [...body.matchAll(/<img src="([^"]+)" width="(\d+)" height="(\d+)" alt="([^"]*)"/g)];
  assert.deepEqual(shown.map(([, name]) => name).sort(), webps(folder), "each picture is shown once, and none lies there unused");
  assert.equal(shown.length, (markdown.match(/<img /g) ?? []).length);
  for (const [, name, width, , alt] of shown) {
    const bytes = fs.readFileSync(path.join(folder, name));
    assert.ok(bytes.length < 150 * 1024 && sizeOf(bytes)[0] === 2 * width, `${name}: ${Math.round(bytes.length / 1024)} KB, ${sizeOf(bytes)} for ${width}`);
    assert.ok(alt.length > 10, `${name}: words for who does not see it`);
  }
}

// ---------- the two say the same ----------
const shape = ({ contents, body }) => ({ contents: contents.map(({ more }) => Boolean(more)), body: [...body.matchAll(/<(h[23]|ol|ul|li|table|tr|pre)\b|<img src="([^"]+)" width="(\d+)"/g)].map(([, tag, name, width]) => tag ?? `${name} ${width}`) });
assert.deepEqual(shape(said.en), shape(said.zh), "the same sections, steps and pictures in the same order");

// ---------- the pages ----------
const out = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-site-manual-"));
try {
  for (const [language, { contents }] of Object.entries(said)) {
    await manual({ language, out, origin: "https://example.org", base: "/there/", at: "/there/p/0/", latin: '@font-face { font-family: "Latin"; }', small: async (text) => text });
    const [here, place, other] = language === "en" ? ["", "manual/", "zh/manual/"] : ["zh/", "zh/manual/", "manual/"];
    const html = fs.readFileSync(path.join(out, place, "index.html"), "utf8");
    for (const { to, words } of contents) assert.ok(html.includes(`<a href="${to}">${words}`), words);
    const pictures = [...html.matchAll(/<img src="([^"]+)"/g)].map(([, name]) => name);
    assert.equal(pictures.length, webps(EACH[language].folder).length);
    for (const name of pictures) assert.ok(/\.[0-9a-f]{8}\.webp$/.test(name) && fs.existsSync(path.join(out, place, name)), name);
    for (const to of [`href="/there/${here}"`, `href="/there/${here}#download"`, `href="https://example.org/there/${place}"`]) assert.ok(html.includes(to), `${language}: ${to}`);
    const link = /<a class="language"[^>]*>/.exec(html)[0];
    assert.ok(link.includes(`href="/there/${other}"`), `the way to the other language: ${link}`);
    assert.deepEqual(/data-there="([^"]+)"/.exec(link)[1].split(" ").map(decodeURIComponent), said[language === "en" ? "zh" : "en"].contents.map(({ to }) => to.slice(1)), "at the section one is in");
  }
} finally { fs.rmSync(out, { recursive: true, force: true }); }

// ---------- the site's colours ----------
const sheet = (name) => fs.readFileSync(path.join(root, "src", "site", "page", name), "utf8");
const colour = (css, name) => new RegExp(`--${name}: ([^;]+);`).exec(css)?.[1];
for (const name of ["lit", "ground", "near", "over", "down", "line", "ink", "ink-2", "ink-3", "ink-4", "fill", "on-fill", "focus", "bar", "face-name"]) assert.equal(colour(sheet("manual.css"), name), colour(sheet("page.css"), name), `--${name}`);
console.log("site-manual: ok");
