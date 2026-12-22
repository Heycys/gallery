import assert from "node:assert/strict";

// A link's address as the link card and the peek show it, and what the card reads as one (0.5.2: docs/editor.md "Browser side",
// "Peeks"; src/editor/page/links/address.mjs). shownAddress: its escapes of characters outside ASCII shown as those characters,
// everything else as written (ASCII escapes, %20 too; a broken run; controls, format characters and spaces of any kind), nothing
// else changed, so that what is shown names the same place as what is written (read by a URL, decoded, part by part). typedPath:
// a path written alone (a local folder's page's links) by an extension Gallery knows at its end, not words with a slash, a drive,
// a root or a host, nor a code file's name alone; typedHref's web address first. typedHref: what it already took (no unit had it).
// plainHref: a Markdown page's spaces %20, any other page's as they are.

const { addressOf, plainHref, shownAddress, typedHref, typedPath } = await import("../../src/editor/page/links/address.mjs");

// ---------- shownAddress ----------
const SHOWN = [
  ["%E8%AE%A1%E5%88%92.html", "计划.html"],
  ["%e8%ae%a1%e5%88%92.html", "计划.html"],
  ["%E8%ae%A1%e5%88%92.html", "计划.html"],
  ["a%23b.md#%E7%BB%93%E8%AE%BA", "a%23b.md#结论"],
  ["file:///C:/x/%E5%88%AB%E5%A4%84%E7%9A%84%E7%AC%94%E8%AE%B0.md", "file:///C:/x/别处的笔记.md"],
  ["https://example.com/%E4%B8%AD%E6%96%87?q=a%26b&r=%E4%B8%AD", "https://example.com/中文?q=a%26b&r=中"],
  ["%F0%9F%98%80.md", "😀.md"],
  ["../%E8%AE%A1%E5%88%92/plan.html#b-goal", "../计划/plan.html#b-goal"],
];
for (const [href, shown] of SHOWN) assert.equal(shownAddress(href), shown, href);
// As written: ASCII alone; every ASCII escape; a broken run; a control, a format character, a space of any kind; nothing to show.
const SAME = [
  "计划.html#b-goal-text", "笔记/会议.md#结论", "https://example.com/a/b?q=1", "#p1", "../a/b.html", "C:\\x\\y.md", "file:///C:/x/y.md",
  "有%20空格.md", "100%25.md", "%2Fetc%2Fpasswd", "a%3Fb%26c%5Cd%23e", "%2f%3f", "x%E2%80%AEy.md", "a%C2%A0b.md", "a%E3%80%80b.md",
  "bad%E8%AE.md", "%E8.md", "%C0%AF.md", "%ED%A0%80.md", "%EF%BB%BF.md", "%07.md", "%20a.md", "a.md%20", "%C2%A0a.md", "100%", "%zz.md", "", "%",
];
for (const href of SAME) assert.equal(shownAddress(href), href, `as written: ${href}`);
assert.equal(shownAddress(null), "");
assert.equal(shownAddress(undefined), "");
// Its start and end never a space (the card trims what it compares).
for (const href of ["%20a.md", "a.md%20", "%C2%A0a.md", "%E3%80%80a.md", "a.md%E2%80%8B"]) assert.equal(shownAddress(href), shownAddress(href).trim(), href);
// A character decoded beside a run kept: each as it should be.
assert.equal(shownAddress("%E8%AE%A1%20%E5%88%92"), "计%20划");
assert.equal(shownAddress("%E8%AE%A1%E2%80%AE%E5%88%92"), "计%E2%80%AE划");
assert.equal(shownAddress("%E8%AE%E5%88%92"), "%E8%AE划", "a broken character's bytes kept, the next one's decoded");

// The same place: shown and written read by a URL (a base of a folder's page), decoded part by part. (.href itself may differ: a
// written %e8 stays lower case in a URL, the character shown escapes as %E8.)
const BASE = "http://127.0.0.1:8080/~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/generated/x.html";
const parts = (address) => {
  const url = new URL(address, BASE);
  const read = (part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  };
  return [url.protocol, url.host, read(url.pathname), read(url.search), read(url.hash)];
};
for (const href of [...SHOWN.map(([href]) => href), ...SAME.filter(Boolean), "子/%E8%AE%A1%E5%88%92.md?x=%E4%B8%AD#%E7%BB%93", "%e4%b8%ad%2F.md"]) {
  assert.deepEqual(parts(shownAddress(href)), parts(href), `the same place: ${href} → ${shownAddress(href)}`);
}

// ---------- typedPath ----------
for (const path of ["子/计划.md", "计划.md", "报告.pdf#page=2", "../a/b.html#b-x", "README.md", "资料/报告.pdf", "图/点.png", "数据.csv", "有 空格.md", "./a.js", "src/a.ts", "子/计划.md?x=1#y", "a\\b.md", "有%20空格.md", "%E8%AE%A1%E5%88%92.html"]) {
  assert.equal(typedPath(path), path, `a path: ${path}`);
}
assert.equal(typedPath("  子/计划.md  "), "子/计划.md", "trimmed");
for (const words of ["计划", "README", "笔记/会议", "CI/CD 流程", "2026/12 周报", "C:/a.md", "c:\\a.md", "\\\\srv\\a.md", "//host/a", "/a.md", "example.io/a.md", "www.a.com/b.md", "https://a.com/b.md",
  "mailto:someone@example.com", "#结论", "子/", "v1.2", ".env", "Node.js", "Vue.js", "a.docx", "a.zip", "", "  ", "file:///C:/a.md"]) {
  assert.equal(typedPath(words), null, `no path: ${words}`);
}

// ---------- typedHref (what it took before) ----------
assert.equal(typedHref(""), "");
assert.equal(typedHref("https://example.com/a"), "https://example.com/a");
assert.equal(typedHref("www.example.com"), "http://www.example.com");
assert.equal(typedHref("example.com/a"), "http://example.com/a");
assert.equal(typedHref("localhost:3000"), "http://localhost:3000");
assert.equal(typedHref("127.0.0.1"), "http://127.0.0.1");
assert.equal(typedHref("#anchor"), "#anchor");
assert.equal(typedHref("./a.md"), "./a.md");
assert.equal(typedHref("../a.md"), "../a.md");
assert.equal(typedHref("assets/a.png"), "assets/a.png");
assert.equal(typedHref("mailto:a@b.com"), "mailto:a@b.com");
assert.equal(typedHref("file:///C:/a.md"), "file:///C:/a.md");
for (const words of ["README.md", "计划.md", "子/计划.md", "几个词", "旧的词"]) assert.equal(typedHref(words), null, `words: ${words}`);
assert.equal(addressOf("  www.a.com  "), "http://www.a.com");

// ---------- plainHref ----------
assert.equal(plainHref("有 空格.md", true), "有%20空格.md");
assert.equal(plainHref("a b/c d.md#x y", true), "a%20b/c%20d.md#x%20y");
assert.equal(plainHref("有 空格.md", false), "有 空格.md");
assert.equal(plainHref("有%20空格.md", true), "有%20空格.md", "an escape already there stays one");
assert.equal(plainHref("", true), "");

console.log("Checked link addresses: shown as written but characters outside ASCII (no ASCII escape, no space, control or format character decoded, the same place either way), a path typed on a folder's page by its extension (no title's words with a slash, no drive, root, host or code name alone), typedHref's addresses, and a Markdown page's spaces %20.");
