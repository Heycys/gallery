// What the site itself says about its window, in the two languages of the site. (`noscript` is for the page's own <noscript>: src/site/build.mjs
// puts it in site.json.)
export const words = {
  en: {
    title: "Gallery, running in this page. Press Escape and then Tab to leave it.",
    noscript: "Scripts are off in this browser, so this window only shows how Gallery looks.",
    blocked: "This browser blocks something this window needs (service workers, or cookies for this site), so it only shows how Gallery looks.",
    failed: "Gallery could not start in this page, so this window only shows how it looks.",
    untested: "You can try editing here, but Gallery’s editor is only tested in Chrome, Edge and Safari on a Mac.",
    absent: "That needs Gallery on your computer. This page has no access to your files.",
    pdf: "Export to PDF needs Gallery on your computer. Markdown, HTML and Word work here.",
  },
  zh: {
    title: "在这个页面里运行的 Gallery。按 Esc 再按 Tab 离开。",
    noscript: "这个浏览器关掉了脚本，所以这个窗口只能看样子，不能用。",
    blocked: "这个浏览器拦住了这个窗口要用的功能（Service Worker，或者这个网站的 Cookie），所以只能看样子，不能用。",
    failed: "Gallery 在这个页面里没能启动，所以这个窗口只能看样子，不能用。",
    untested: "可以在这里试着编辑，不过 Gallery 的编辑只在 Chrome、Edge 和 Mac 上的 Safari 里测过。",
    absent: "这一步要用电脑上装的 Gallery：网页读不到你的文件。",
    pdf: "导出 PDF 要用电脑上装的 Gallery。Markdown、HTML 和 Word 在这里可以导出。",
  },
};
