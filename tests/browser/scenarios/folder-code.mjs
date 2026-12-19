import fs from "node:fs/promises";
import path from "node:path";
import { pageLink } from "../../../src/shared/page-links.mjs";
import { locateFiles } from "../folder-locate.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// A local folder's code files (A2 `code-text`; docs/folders.md "Code files"):
// folderCodeFile: a folder with a note, a .ts, a .tsx, a .py, a .sh, a .sql, a .css, a Dockerfile, a .cc and a Gemfile (H2 `code-ext-more`: a C++
// source by an extension, a Ruby file by its whole name, at the folder's root as the Dockerfile is), a CRLF .ps1 with a byte-order mark and a
// .ts with only the mark (the Dockerfile at the folder's root, a file the sidebar's own reading of that level must not drop), and a .ts in no folder of
// the sidebar, opened by itself. The sidebar lists the note alone (no scan lists a code file: tests/unit/code-files.mjs's); each code file is
// opened by its address (the file's id asked of the folder as `gallery open` asks it) on the text surface: its words in the colours of
// its language (each of the nine: more than one colour besides the text's own), its line numbers, 跳到行 (Ctrl+Alt+G) putting the
// caret on the line asked, 查找 and 替换 (全部替换) writing the file; a word typed saved in the file as it is (the .ps1's CRLF and
// mark, the other .ts's mark kept, a new line the file's); another program's write taken in; 更多操作's 在外部编辑器中打开 with no
// program set answering that it is not opened and why (没设置外部编辑器: a script is never handed to the system's own program), the
// reason said in a line, the file's bytes untouched. GALLERY_CODE_SHOTS=<folder> takes the pictures (light and dark:
// <name>-light.png, <name>-dark.png).

const SHOTS = process.env.GALLERY_CODE_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(400);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
};
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const BOM = String.fromCharCode(0xfeff);

const FILES = {
  "笔记.md": "# 笔记\n\n代码文件不在这一栏里。\n",
  "src/app.ts": "export const answer: number = 42;\n\nexport function hello(name: string): string {\n  const greeting = `hi ${name}`; // say hi\n  return greeting;\n}\n\nexport class Box<T> {\n  constructor(public value: T) {}\n}\n",
  "src/App.tsx": "import React from \"react\";\n\nexport function App({ title }: { title: string }) {\n  return <h1 className=\"title\">{title}</h1>;\n}\n",
  "tools/clean.py": "import os\n\n\ndef clean(path: str) -> int:\n    \"\"\"remove the cache\"\"\"\n    count = 0\n    for name in os.listdir(path):\n        count += 1\n    return count\n",
  "tools/build.sh": "#!/bin/sh\nset -e\nfor f in src/*.ts; do\n  echo \"build $f\"\ndone\n",
  "db/schema.sql": "CREATE TABLE users (\n  id INTEGER PRIMARY KEY,\n  name TEXT NOT NULL -- the name\n);\nSELECT * FROM users WHERE id = 1;\n",
  "web/style.css": ".title {\n  color: #336699;\n  margin: 0 auto;\n}\n@media (max-width: 600px) { .title { color: red; } }\n",
  "Dockerfile": "FROM node:22\nRUN npm ci\nCOPY . /app\nCMD [\"node\", \"app.js\"]\n",
  "src/engine.cc": "#include <cstdio>\n\nclass Engine {\npublic:\n  int start() { std::puts(\"hi\"); return 42; } // go\n};\n",
  "Gemfile": "source \"https://rubygems.org\"\n\ngem \"rails\", \"~> 7.1\"\n\ngroup :test do\n  gem \"rspec\"\nend\n",
  "scripts/run.ps1": `${BOM}Write-Host 'one'\r\nWrite-Host 'two'\r\n`,
  "src/mark.ts": `${BOM}export const mark = 1;\n`,
};
const LANGUAGES = [["src/app.ts", "ts"], ["src/App.tsx", "tsx"], ["tools/clean.py", "py"], ["tools/build.sh", "sh"], ["db/schema.sql", "sql"], ["web/style.css", "css"], ["Dockerfile", "Dockerfile"], ["src/engine.cc", "cc"], ["Gemfile", "Gemfile"]];

// The frame of the folder's text page of `name` (its title), its editor drawn; null when none comes in `timeout`.
async function textFrame(t, waitFor, folder, name, timeout = 20000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const each of t.page.frames()) {
      if (!each.url().includes(`/~${folder.id}/generated/`) || each.isDetached()) continue;
      if (await each.evaluate((name) => document.title === name && document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector("[data-tv-editor] .cm-content")), name).catch(() => false)) found = each;
    }
    return Boolean(found);
  }, timeout);
  return found;
}
const framesSaid = async (t) => JSON.stringify(await Promise.all(t.page.frames().map(async (each) => ({ url: each.url(), body: await each.evaluate(() => document.body?.innerHTML.slice(0, 160) ?? "").catch((error) => String(error)) }))));
// The text of the line the caret is on (the page's selection), null for none.
const caretLine = (frame) => frame.evaluate(() => {
  const node = getSelection()?.anchorNode;
  const line = (node?.nodeType === 1 ? node : node?.parentElement)?.closest(".cm-line");
  return line ? line.textContent : null;
});
const editorText = (frame) => frame.evaluate(() => [...document.querySelectorAll(".cm-content .cm-line")].map((line) => line.textContent).join("\n"));
// The colours the words of the editor are drawn in, and the text's own: { base, colors (every other colour of a word), words ([word, colour] of each coloured span) }.
const coloursOf = (frame) => frame.evaluate(() => {
  const base = getComputedStyle(document.querySelector(".cm-content")).color;
  const words = [];
  for (const span of document.querySelectorAll(".cm-content .cm-line span")) {
    const color = getComputedStyle(span).color;
    if (color !== base && span.textContent.trim()) words.push([span.textContent.trim(), color]);
  }
  return { base, colors: [...new Set(words.map(([, color]) => color))], words };
});

export async function folderCodeFile(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "code");
  for (const [relative, text] of Object.entries(FILES)) await write(path.join(root, ...relative.split("/")), text);
  const folder = { root, id: null, state: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(`.section[data-folder="${folder.id}"] .row.folder-doc[data-path="笔记.md"]`, { timeout: 10000 });

  // The sidebar: the note alone, no folder of code, none of its files.
  const listed = await t.page.evaluate((id) => [...document.querySelectorAll(`.section[data-folder="${id}"] .row[data-scope="folder"]`)].map((row) => row.dataset.path), folder.id);
  t.check(JSON.stringify(listed) === JSON.stringify(["笔记.md"]), "the sidebar lists the note alone: no code file, no folder of them", JSON.stringify(listed));

  // Each opened by its path: the file's id asked of the folder (what `gallery open` and a link ask), its address the workbench's.
  const port = Number(new URL(t.home()).port);
  const ids = await locateFiles(port, folder.id, Object.keys(FILES).filter((relative) => relative !== "笔记.md"));
  t.check(Object.values(ids).every(Boolean), "every code file is opened by its path (a record made of it)", JSON.stringify(ids));
  const listedAfter = await t.page.evaluate((id) => [...document.querySelectorAll(`.section[data-folder="${id}"] .row[data-scope="folder"]`)].map((row) => row.dataset.path), folder.id);
  t.check(JSON.stringify(listedAfter) === JSON.stringify(["笔记.md"]), "opened, still listed nowhere in the sidebar", JSON.stringify(listedAfter));
  const asked = {};
  for (const relative of Object.keys(ids)) {
    const link = pageLink({ slug: ids[relative], title: relative.split("/").pop() });
    asked[relative] = await t.page.evaluate(async (base, link) => { const response = await fetch(`${base}/__gallery/folder/doc?id=${encodeURIComponent(link)}`); return [response.status, (await response.json().catch(() => null))?.doc?.path ?? null]; }, `/~${folder.id}`, link);
  }
  t.check(Object.entries(asked).every(([relative, [status, found]]) => status === 200 && found === relative), "each code file's address names it (GET folder/doc by its link)", JSON.stringify(asked));
  // Asked for by its path again each time it is opened, as `gallery open` or a link does (its record is the explicit one A3 makes, kept
  // by the folder's next reading: the Dockerfile at the root is the one the sidebar's own first read would drop if it were not).
  const open = async (relative) => {
    const name = relative.split("/").pop();
    ids[relative] = (await locateFiles(port, folder.id, [relative]))[relative];
    await t.blank();
    await t.page.goto(`${t.home()}#~${folder.id}/${pageLink({ slug: ids[relative], title: name })}`, { waitUntil: "load" });
    return textFrame(t, waitFor, folder, name);
  };

  // Each language: its words in colours besides the text's own.
  for (const [relative, kind] of process.env.CODE_DEBUG ? LANGUAGES.slice(0, 1) : LANGUAGES) {
    const frame = await open(relative);
    t.check(Boolean(frame), `${relative}: its text page shows`, frame ? "" : await framesSaid(t));
    if (!frame) continue;
    const coloured = await waitFor(t, async () => (await coloursOf(frame)).colors.length >= 2, 8000);
    const seen = await coloursOf(frame);
    t.check(coloured, `${relative}: highlighted by its language (${seen.colors.length} colours besides the text's own)`, JSON.stringify(seen.words.slice(0, 12)));
    const numbers = await frame.evaluate(() => document.querySelectorAll(".cm-lineNumbers .cm-gutterElement").length);
    t.check(numbers >= 4, `${relative}: its line numbers`, String(numbers));
    t.check(!(await frame.evaluate(() => document.querySelector("[data-tv-editor] .cm-content")?.getAttribute("aria-readonly") === "true")), `${relative}: edited (not read only)`);
    const font = await frame.evaluate(() => [document.querySelector("[data-font]")?.dataset.font, getComputedStyle(document.querySelector(".cm-content")).fontFamily]);
    t.check(font[0] === "mono" && /mono|consolas|courier/i.test(font[1]), `${relative}: in the code's monospace by default`, JSON.stringify(font));
    await shot(t, `0-lang-${kind}`);
    if (kind === "ts") {
      const keyword = seen.words.find(([word]) => word === "export");
      const number = seen.words.find(([word]) => word === "42");
      const comment = seen.words.find(([word]) => word.startsWith("// say hi"));
      t.check(Boolean(keyword && number && comment) && new Set([keyword[1], number[1], comment[1]]).size === 3, "the .ts: a keyword, a number and a comment each in a colour of their own", JSON.stringify([keyword, number, comment]));
    }
  }
  t.check(t.takeErrors().length === 0, "no page error while the nine open");

  // The .ts: 跳到行, 查找 and 替换, an edit saved.
  const tsFile = path.join(root, "src", "app.ts");
  const ts = await open("src/app.ts");
  t.check(Boolean(ts), "the .ts opens again", ts ? "" : await framesSaid(t));
  if (!ts) return;
  await t.sleep(400);
  await ts.focus(".cm-content");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.down("Alt");
  await t.page.keyboard.press("g");
  await t.page.keyboard.up("Alt");
  await t.page.keyboard.up("Control");
  const goto = await waitFor(t, () => ts.evaluate(() => Boolean(document.querySelector(".cm-goto-line input"))), 5000);
  t.check(goto, "Ctrl+Alt+G opens 跳到行", goto ? "" : await ts.evaluate(() => JSON.stringify({ active: document.activeElement?.className, panels: [...document.querySelectorAll(".cm-panel")].map((node) => node.className + ":" + node.textContent.slice(0, 40)) })));
  if (goto) {
    await t.page.keyboard.type("5");
    await t.page.keyboard.press("Enter");
    const there = await waitFor(t, async () => ((await caretLine(ts)) ?? "").includes("return greeting"), 5000);
    t.check(there, "line 5 asked: the caret on it", String(await caretLine(ts)));
  }
  await ts.focus(".cm-content");
  // A word typed at the end of line 1: saved in the file, nothing else changed.
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("Home");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.press("End");
  await t.page.keyboard.type(" // 答案");
  const original = FILES["src/app.ts"];
  const typed = original.replace("42;\n", "42; // 答案\n");
  t.check(await waitFor(t, async () => (await fs.readFile(tsFile, "utf8")) === typed, 10000), "a comment typed on line 1 is saved: every other byte as it was", JSON.stringify(await fs.readFile(tsFile, "utf8")).slice(0, 120));
  // 查找 and 全部替换: the top bar's 查找 opens the bar.
  await t.page.click('.topbar .tb-data-tool[data-tool="search"]');
  const bar = await waitFor(t, () => ts.evaluate(() => Boolean(document.querySelector(".cm-search"))), 5000);
  t.check(bar, "查找 opens the find bar on a code file");
  if (bar) {
    await ts.evaluate(() => document.querySelector('.cm-search input[name="search"]')?.focus());
    await t.page.keyboard.type("greeting");
    t.check(await waitFor(t, () => ts.evaluate(() => document.querySelectorAll(".cm-searchMatch").length >= 2), 5000), "its two matches are marked");
    await ts.evaluate(() => document.querySelector('.cm-search input[name="replace"]')?.focus());
    await t.page.keyboard.type("message");
    await shot(t, "1-ts-find");
    await ts.evaluate(() => document.querySelector('.cm-search [name="replaceAll"]')?.click());
    t.check(await waitFor(t, async () => {
      const text = await fs.readFile(tsFile, "utf8");
      return !text.includes("greeting") && text.split("message").length === 3;
    }, 10000), "全部替换 wrote both into the file", (await fs.readFile(tsFile, "utf8")).slice(0, 200));
    await ts.evaluate(() => document.querySelector('.cm-search input[name="search"]')?.focus());
    await t.page.keyboard.press("Escape");
    await waitFor(t, async () => !(await ts.evaluate(() => Boolean(document.querySelector(".cm-search")))), 5000);
  }

  // Another program writes it: the page follows, with nothing unsent no card.
  await t.sleep(600);
  await fs.writeFile(tsFile, "export const answer: number = 43;\nexport const agent = true;\n");
  t.check(await waitFor(t, async () => (await editorText(ts)).includes("agent = true"), 12000), "another program's write is shown", await editorText(ts));
  t.check(!(await ts.evaluate(() => Boolean(document.querySelector(".tv-conflicts .ge-conflict")))), "no conflict card");
  await shot(t, "2-ts-written-outside");

  // The .ps1: its mark and CRLF kept by an edit and a new line.
  const psFile = path.join(root, "scripts", "run.ps1");
  const ps = await open("scripts/run.ps1");
  t.check(Boolean(ps), "the .ps1 opens", ps ? "" : await framesSaid(t));
  if (ps) {
    t.check((await editorText(ps)) === "Write-Host 'one'\nWrite-Host 'two'\n", "its text shown without the mark, a line each", JSON.stringify(await editorText(ps)));
    await ps.focus(".cm-content");
    await t.page.keyboard.down("Control");
    await t.page.keyboard.press("Home");
    await t.page.keyboard.up("Control");
    await t.page.keyboard.press("ArrowDown");
    await t.page.keyboard.press("End");
    await t.page.keyboard.press("Enter");
    await t.page.keyboard.type("Write-Host 'three'");
    t.check(await waitFor(t, async () => (await fs.readFile(psFile, "utf8")) === `${BOM}Write-Host 'one'\r\nWrite-Host 'two'\r\nWrite-Host 'three'\r\n`, 10000), "a new line typed: written with the file's CRLF, the byte-order mark kept", JSON.stringify(await fs.readFile(psFile, "utf8")));
    const head = [...(await fs.readFile(psFile)).subarray(0, 3)];
    t.check(head.join(",") === "239,187,191", "the mark's three bytes first", head.join(","));
  }
  // The .ts that has only a mark: typed in, the mark still first, its LF kept.
  const markFile = path.join(root, "src", "mark.ts");
  const mark = await open("src/mark.ts");
  t.check(Boolean(mark), "the .ts with a byte-order mark opens", mark ? "" : await framesSaid(t));
  if (mark) {
    await mark.focus(".cm-content");
    await t.page.keyboard.down("Control");
    await t.page.keyboard.press("End");
    await t.page.keyboard.up("Control");
    await t.page.keyboard.type("export const more = 2;");
    t.check(await waitFor(t, async () => (await fs.readFile(markFile, "utf8")) === `${BOM}export const mark = 1;\nexport const more = 2;`, 10000), "typed at the end: written with the mark first and LF kept", JSON.stringify(await fs.readFile(markFile, "utf8")));
  }

  // 在外部编辑器中打开: with no program set the answer says it is not opened and why; the file stays as it is.
  const dockerfile = path.join(root, "Dockerfile");
  const docker = await open("Dockerfile");
  t.check(Boolean(docker), "the Dockerfile opens", docker ? "" : await framesSaid(t));
  if (docker) {
    await t.page.mouse.move(5, 600);
    await t.page.click('.tb-right [aria-label="操作"]');
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    const labels = await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].map((node) => node.querySelector(".mi-label")?.textContent));
    t.check(labels.includes("历史版本") && labels.includes("在外部编辑器中打开"), "更多操作 of a code file: 历史版本 and 在外部编辑器中打开", JSON.stringify(labels));
    const reply = t.page.waitForResponse((response) => response.url().endsWith("/workspace/external-editor") && response.request().method() === "POST", { timeout: 10000 });
    await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "在外部编辑器中打开")?.click());
    const answer = await (await reply).json();
    t.check(answer.ok === true && answer.opened === false && answer.why === "refused" && /没设置外部编辑器/.test(answer.message ?? ""), "no program set: not opened, refused, the message says why (a script is never handed to the system's own program)", JSON.stringify(answer));
    t.check(await waitFor(t, () => t.page.evaluate(() => (document.querySelector(".toast.show")?.textContent ?? "").includes("没设置外部编辑器")), 5000), "the toast says why", await t.page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? ""));
    await shot(t, "3-external-refused");
    t.check((await fs.readFile(dockerfile, "utf8")) === FILES["Dockerfile"], "the Dockerfile as it was");
  }
  // The same asked outside the page's own button, for a code file the folder has no record of yet: refused as it is (no format would be a 400).
  const bare = await workbenchPost(t, "external-editor", { folder: folder.id, path: "tools/build.sh" });
  t.check(bare.status === 200 && bare.body.opened === false && bare.body.why === "refused", "a .sh asked for by its path: refused with no program set", JSON.stringify(bare));

  // A code file dropped on the desktop app or opened by its full path, in no folder of the sidebar: a file opened by itself (the
  // sidebar's 单独打开的文件), the same text page, its colours, edited as any.
  const loosePath = path.join(t.root, "loose-code", "tool.ts");
  await write(loosePath, "export const loose: boolean = true; // alone\n");
  const loose = await workbenchPost(t, "loose", { path: loosePath });
  t.check(loose.status === 200 && loose.body.ok === true && loose.body.doc?.format === "code", "a code file in no folder of the sidebar is opened by itself, its format code", JSON.stringify(loose));
  if (loose.status === 200 && loose.body.ok === true) {
    await t.blank();
    await t.page.goto(`${t.home()}#~${loose.body.id}/${pageLink({ slug: loose.body.doc.id, title: "tool.ts" })}`, { waitUntil: "load" });
    const alone = await textFrame(t, waitFor, { id: loose.body.id }, "tool.ts");
    t.check(Boolean(alone), "the file opened by itself shows on the text page", alone ? "" : await framesSaid(t));
    if (alone) {
      t.check(await waitFor(t, async () => (await coloursOf(alone)).colors.length >= 2, 8000), "its words are coloured by its language");
      await alone.focus(".cm-content");
      await t.page.keyboard.down("Control");
      await t.page.keyboard.press("End");
      await t.page.keyboard.up("Control");
      await t.page.keyboard.type("// more");
      t.check(await waitFor(t, async () => (await fs.readFile(loosePath, "utf8")).endsWith("// alone\n// more"), 10000), "a comment typed is saved in the file", JSON.stringify(await fs.readFile(loosePath, "utf8")));
    }
  }
  t.check(t.takeErrors().length === 0, "no page error");
}

// The languages of the code files (H1 `code-langs`; docs/folders.md "Code files", "Its colours"): folderCodeColors. A folder of one file
// of each of Go, Rust, Java, C, C++, C#, Kotlin, Swift, Ruby, TOML, PowerShell, Lua, R, Perl, Gradle and an .editorconfig (INI), and H2's, each
// opened by its path: its keyword, string, number and comment each drawn in the colour the surface's HIGHLIGHT gives it (the page's
// --tv-token-keyword, -string, -constant and -comment, resolved as the browser does), none of them the text's own, in the light theme and in
// the dark; the file's own language's chunk asked for and no other language's; no page error. In a .go comment an input method
// composes Chinese (CDP, as folderTextIme does) and the words land in the file. tests/unit/code-languages.mjs holds the tokens of
// each mode; here the page. The last eight files are H2's (a .cc, a .kts, a .psd1, a .pm, a .groovy, a .properties, a .rake, a Gemfile), each a
// language's chunk that was there. GALLERY_CODE_SHOTS=<folder> pictures each (1-colors-<name>-light.png, -dark.png).
const COLOR_FILES = [
  // [path, the file's text, the word of each token the page colours (an INI has no number)]
  ["go/main.go", "// 说明\npackage main\n\nfunc main() {\n\tprintln(\"hi\", 42)\n}\n", { keyword: "func", string: "\"hi\"", number: "42", comment: "// 说明" }, "lang-go"],
  ["rust/lib.rs", "// 说明\nfn main() {\n    let s = \"hi\";\n    let n = 42;\n}\n", { keyword: "fn", string: "\"hi\"", number: "42", comment: "// 说明" }, "lang-rust"],
  ["java/A.java", "// 说明\npublic class A {\n    int n = 42;\n    String s = \"hi\";\n}\n", { keyword: "class", string: "\"hi\"", number: "42", comment: "// 说明" }, "lang-java"],
  ["c/a.c", "// 说明\nint main(void) {\n    char *s = \"hi\";\n    return 42;\n}\n", { keyword: "return", string: "\"hi\"", number: "42", comment: "// 说明" }, "lang-c"],
  ["cpp/a.cpp", "// 说明\nclass A {\npublic:\n    int n = 42;\n    const char *s = \"hi\";\n};\n", { keyword: "class", string: "\"hi\"", number: "42", comment: "// 说明" }, "lang-cpp"],
  ["cs/A.cs", "// 说明\npublic class A {\n    int n = 42;\n    string s = \"hi\";\n}\n", { keyword: "class", string: "\"hi\"", number: "42", comment: "// 说明" }, "lang-csharp"],
  ["kt/a.kt", "// 说明\nfun main() {\n    val n = 42\n    val s = \"hi\"\n}\n", { keyword: "fun", string: "\"hi\"", number: "42", comment: "// 说明" }, "lang-kotlin"],
  ["swift/a.swift", "// 说明\nfunc main() {\n    let n = 42\n    let s = \"hi\"\n}\n", { keyword: "func", string: "\"hi\"", number: "42", comment: "// 说明" }, "lang-swift"],
  ["rb/a.rb", "# 说明\ndef main\n  n = 42\n  s = \"hi\"\nend\n", { keyword: "def", string: "\"hi\"", number: "42", comment: "# 说明" }, "lang-ruby"],
  ["toml/a.toml", "# 说明\n[server]\nname = \"hi\"\nport = 42\nok = true\n", { keyword: "true", string: "\"hi\"", number: "42", comment: "# 说明" }, "lang-toml"],
  ["ps/a.ps1", "# 说明\nfunction Main {\n    $n = 42\n    $s = \"hi\"\n}\n", { keyword: "function", string: "\"hi\"", number: "42", comment: "# 说明" }, "lang-powershell"],
  ["lua/a.lua", "-- 说明\nlocal n = 42\nlocal s = \"hi\"\n", { keyword: "local", string: "\"hi\"", number: "42", comment: "-- 说明" }, "lang-lua"],
  ["r/a.R", "# 说明\nf <- function(x) {\n  n <- 42\n  s <- \"hi\"\n}\n", { keyword: "function", string: "\"hi\"", number: "42", comment: "# 说明" }, "lang-r"],
  ["pl/a.pl", "# 说明\nsub main {\n    my $n = 42;\n    my $s = \"hi\";\n}\n", { keyword: "sub", string: "\"hi\"", number: "42", comment: "# 说明" }, "lang-perl"],
  ["gradle/build.gradle", "// 说明\ndef n = 42\ndef s = \"hi\"\n", { keyword: "def", string: "\"hi\"", number: "42", comment: "// 说明" }, "lang-groovy"],
  ["ini/.editorconfig", "; 说明\n[*]\nindent_size = 2\nname = hi\n", { keyword: "[*]", string: "hi", comment: "; 说明" }, "lang-ini"],
  // H2 `code-ext-more`: the extensions that ride on a language the table already had (a chunk of that language's, no chunk of their own).
  ["cc/b.cc", "// 说明\nclass A {\npublic:\n    int n = 42;\n    const char *s = \"hi\";\n};\n", { keyword: "class", string: "\"hi\"", number: "42", comment: "// 说明" }, "lang-cpp"],
  ["kts/build.gradle.kts", "// 说明\nfun main() {\n    val n = 42\n    val s = \"hi\"\n}\n", { keyword: "fun", string: "\"hi\"", number: "42", comment: "// 说明" }, "lang-kotlin"],
  ["psd1/a.psd1", "# 说明\n@{\n    ModuleVersion = '1.0.0'\n    Count = 42\n}\n", { string: "'1.0.0'", number: "42", comment: "# 说明" }, "lang-powershell"],
  ["pm/Foo.pm", "# 说明\npackage Foo;\nsub new {\n    my $n = 42;\n    my $s = \"hi\";\n}\n1;\n", { keyword: "sub", string: "\"hi\"", number: "42", comment: "# 说明" }, "lang-perl"],
  ["groovy/a.groovy", "// 说明\nclass A {\n    def n = 42\n    def s = \"hi\"\n}\n", { keyword: "def", string: "\"hi\"", number: "42", comment: "// 说明" }, "lang-groovy"],
  ["properties/app.properties", "# 说明\nserver.port=8080\nname = hi\n", { string: "hi", comment: "# 说明" }, "lang-ini"],
  ["rake/tasks.rake", "# 说明\ntask :default do\n  n = 42\n  s = \"hi\"\nend\n", { keyword: "do", string: "\"hi\"", number: "42", comment: "# 说明" }, "lang-ruby"],
  ["gem/Gemfile", "# 说明\nsource \"https://rubygems.org\"\ngroup :test do\n  gem \"rspec\"\nend\n", { keyword: "do", string: "\"rspec\"", comment: "# 说明" }, "lang-ruby"],
];

export async function folderCodeColors(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "colors");
  for (const [relative, text] of COLOR_FILES) await write(path.join(root, ...relative.split("/")), text);
  await write(path.join(root, "笔记.md"), "# 笔记\n\n代码文件不在这一栏里。\n");
  const folder = { root, id: null, state: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(`.section[data-folder="${folder.id}"] .row.folder-doc[data-path="笔记.md"]`, { timeout: 10000 });
  const port = Number(new URL(t.home()).port);

  // What CodeMirror warns of in the console (a word it does not know): the unit tests/unit/code-languages.mjs holds it for every
  // mode; here, if a frame's console reaches the page's.
  const warned = [];
  const onConsole = (message) => {
    if (/warn/.test(message.type()) && /highlighting tag|Modifier .* used|used as modifier/.test(message.text())) warned.push(message.text());
  };
  t.page.on("console", onConsole);
  const asked = [];
  const onRequest = (request) => {
    const match = /\/kit\/surface\/(lang-[a-z]+)\.js/.exec(request.url());
    if (match) asked.push(match[1]);
  };
  t.page.on("request", onRequest);

  // The colour --tv-token-<token> is, as the browser resolves it where the editor is (the theme's: light, dark).
  const resolved = (frame) => frame.evaluate(() => {
    const host = document.querySelector(".cm-content");
    const resolve = (name) => {
      const probe = document.createElement("span");
      probe.style.color = `var(${name})`;
      host.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    return { base: getComputedStyle(host).color, keyword: resolve("--tv-token-keyword"), string: resolve("--tv-token-string"), number: resolve("--tv-token-constant"), comment: resolve("--tv-token-comment") };
  });
  // The colour of the span whose text is exactly `word` (the first such), null for none.
  const colourOfWord = (frame, word) => frame.evaluate((word) => {
    for (const span of document.querySelectorAll(".cm-content .cm-line span")) if (span.textContent.trim() === word) return getComputedStyle(span).color;
    return null;
  }, word);

  const frames = {};
  for (const [relative, , words, language] of COLOR_FILES) {
    const name = relative.split("/").pop();
    const located = (await locateFiles(port, folder.id, [relative]))[relative];
    t.check(Boolean(located), `${relative}: opened by its path`);
    if (!located) continue;
    asked.length = 0;
    await t.blank();
    await t.page.goto(`${t.home()}#~${folder.id}/${pageLink({ slug: located, title: name })}`, { waitUntil: "load" });
    const frame = await textFrame(t, waitFor, folder, name);
    t.check(Boolean(frame), `${relative}: its text page shows`, frame ? "" : await framesSaid(t));
    if (!frame) continue;
    frames[relative] = frame;
    // Its words drawn: the keyword's span has a colour of its own (the chunk loaded, the parser read it).
    await waitFor(t, async () => (await colourOfWord(frame, words.keyword ?? words.string)) !== (await resolved(frame)).base, 8000);
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await t.sleep(300);
      const theme = await resolved(frame);
      for (const [token, word] of Object.entries(words)) {
        const seen = await colourOfWord(frame, word);
        t.check(seen === theme[token] && seen !== theme.base, `${relative} (${scheme}): ${word} drawn in the ${token} colour, not the text's own`, JSON.stringify({ word, seen, wanted: theme[token], base: theme.base }));
      }
    }
    await shot(t, `1-colors-${name.replace(/^\./, "")}`);
    // Its language's chunk asked for, and none of another language's (the clike five share a chunk of no language's name).
    const langs = [...new Set(asked)];
    t.check(langs.includes(language) && langs.every((each) => each === language), `${relative}: the ${language} chunk asked for, no other language's`, JSON.stringify(langs));
    t.check(t.takeErrors().length === 0, `${relative}: no page error`);
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  }

  // An input method composing in a Go comment: the words land in the file (a language's tokenizer reading the comment under the
  // composition must never reset it).
  const goFile = path.join(root, "go", "main.go");
  const go = frames["go/main.go"] ?? null;
  if (go) {
    const goAt = await locateFiles(port, folder.id, ["go/main.go"]);
    await t.blank();
    await t.page.goto(`${t.home()}#~${folder.id}/${pageLink({ slug: goAt["go/main.go"], title: "main.go" })}`, { waitUntil: "load" });
    const again = await textFrame(t, waitFor, folder, "main.go");
    t.check(Boolean(again), "main.go opens again", again ? "" : await framesSaid(t));
    if (again) {
      await again.focus(".cm-content");
      await t.page.keyboard.down("Control");
      await t.page.keyboard.press("Home");
      await t.page.keyboard.up("Control");
      await t.page.keyboard.press("End");
      const client = await t.page.createCDPSession();
      await client.send("Input.imeSetComposition", { text: "z", selectionStart: 1, selectionEnd: 1 });
      await client.send("Input.imeSetComposition", { text: "zhong", selectionStart: 5, selectionEnd: 5 });
      t.check((await editorText(again)).startsWith("// 说明zhong\n"), "composing in the comment: the editor not reset, the composition in place", JSON.stringify(await editorText(again)));
      await client.send("Input.insertText", { text: "中文" });
      await client.detach();
      t.check(await waitFor(t, async () => (await fs.readFile(goFile, "utf8")).startsWith("// 说明中文\npackage main\n"), 10000), "the composed words land in the file, every other byte as it was", JSON.stringify((await fs.readFile(goFile, "utf8")).slice(0, 40)));
    }
  }
  t.page.off("request", onRequest);
  t.page.off("console", onConsole);
  t.check(warned.length === 0, "no \"Unknown highlighting tag\" from CodeMirror in the console", JSON.stringify(warned));
  t.check(t.takeErrors().length === 0, "no page error");
}
