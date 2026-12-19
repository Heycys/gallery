import { PAGE_THUMB, PAGE_THUMB_DARK, PAGE_THUMB_LIGHT } from "../shared/scrollbar/style.mjs";

// The frame's part that gives a plain page Gallery's scrollbar (the user's 2026-12-18 item 87: 除了gallery文档的右侧滚动条是正常的
// 好看的，但是其他格式的右侧的滚动条怎么还是原来的那个丑的，这个要对齐一下; docs/folders.md "Plain HTML"): put into the frame's script
// (./content-source.mjs frameScript), in the frame's own top page alone. A page that says nothing of its scrollbars has the
// Gallery document's: the system's own bar, its thumb the page's gray (src/shared/scrollbar/style.mjs), the light one or the
// dark one by the ground the page shows (its root's background, else its body's, which the canvas takes; else what shows
// through: the frame's white, or the dark the browser paints under a page of a dark scheme only in Gallery's light), its track
// that ground (the Gallery document's track is none over its page's own color: here the band the bar takes would show the
// frame's white under a page whose color is its body's). A page that says anything of them keeps its own, as the browser
// draws it by its rules.
// - The rule is a stylesheet adopted by the document (document.adoptedStyleSheets): no element put into the page (nothing a
//   script of its, a selector or Gallery's own reading of its elements sees), on its root alone, of no weight
//   (:where(:root): any rule of the page's on its root comes first), its color inherited by what scrolls in it. Only a
//   scrollbar's color: no width (the bar's room is the browser's either way), so no word of the page moves.
// - Check the author's styles before adopting. Setting scrollbar-color even briefly would disable ::-webkit-scrollbar
//   and change the layout a page script sees. Give way to imported styles too, and to sheets added later in the head.
//   Unreadable sheets (another origin) may also have scrollbars. Watch the background for theme changes.
// - A page that sets document.adoptedStyleSheets of its own drops the rule with the others: the page's own look then.
// - A page opting into both schemes can end up with white text over the frame's white in dark mode. Ask the host to
//   change only what shows through a completely unpainted page, independently of the page's scrollbar choice.
export function frameScrollbar() {
  return `
  // ---------- the page's scrollbar Gallery's where it says nothing of its own (the user's 2026-12-18 item 87) ----------
  (function () {
    var sheet;
    try {
      sheet = new CSSStyleSheet();
      var rule = function (thumb, track) { return ":where(:root) { scrollbar-color: " + thumb + " " + (track || "transparent") + "; }"; };
      sheet.replaceSync(rule(${JSON.stringify(PAGE_THUMB)}));
      if (!document.adoptedStyleSheets) return;
    } catch (e) { return; }
    var said = function (rules) {
      for (var i = 0; i < rules.length; i++) {
        var rule = rules[i];
        if (/::-webkit-scrollbar/i.test(rule.selectorText || "")) return true;
        if (rule.type === CSSRule.IMPORT_RULE && (!rule.styleSheet || said(rule.styleSheet.cssRules))) return true;
        var style = rule.style;
        if (style && (style.getPropertyValue("scrollbar-color") || style.getPropertyValue("scrollbar-width"))) return true;
        var inner = null;
        try { inner = rule.cssRules; } catch (e) {}
        if (inner && inner.length && said(inner)) return true;
      }
      return false;
    };
    var own = function () {
      try { if (document.querySelector("[style*='scrollbar' i]")) return true; } catch (e) {}
      var sheets = [].slice.call(document.styleSheets || []).concat([].slice.call(document.adoptedStyleSheets || []));
      for (var i = 0; i < sheets.length; i++) {
        if (sheets[i] === sheet) continue;
        try { if (said(sheets[i].cssRules)) return true; } catch (e) { return true; }
      }
      return false;
    };
    var darkCanvas = false;
    var unpainted = function (style) {
      return style.backgroundImage === "none" && style.backgroundColor === "rgba(0, 0, 0, 0)";
    };
    var canvas = function () {
      var root = getComputedStyle(document.documentElement);
      var scheme = root.colorScheme.split(/\\s+/);
      var dark = scheme.indexOf("dark") >= 0 && scheme.indexOf("light") >= 0 && matchMedia("(prefers-color-scheme: dark)").matches
        && unpainted(root) && (!document.body || unpainted(getComputedStyle(document.body)));
      if (dark !== darkCanvas) {
        darkCanvas = dark;
        send({ type: "dark-canvas", dark: dark });
      }
    };
    // The ground the bar lies on: [dark, its color], or null for a color not said in rgb (the scheme's thumb then, no track).
    var ground = function () {
      if (darkCanvas) return [true, "Canvas"];
      var nodes = [document.documentElement, document.body];
      for (var i = 0; i < nodes.length; i++) {
        if (!nodes[i]) continue;
        var color = getComputedStyle(nodes[i]).backgroundColor || "";
        var said = /^rgba?\\(([^)]*)\\)$/.exec(color);
        if (!said) return null;
        var parts = said[1].split(/[\\s,\\/]+/).filter(Boolean).map(parseFloat);
        if (parts.length > 3 && parts[3] < 1) { if (parts[3] < 0.5) continue; return null; }
        return [0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2] < 128, color];
      }
      var scheme = getComputedStyle(document.documentElement).colorScheme || "";
      return /dark/.test(scheme) && !/light/.test(scheme) && !matchMedia("(prefers-color-scheme: dark)").matches ? [true, "Canvas"] : [false, "#ffffff"];
    };
    var gone = false, adopted = false, seen, last = "";
    var look = function () {
      try { canvas(); } catch (e) {}
      if (gone) return;
      if (own()) {
        gone = true;
        try { if (adopted) document.adoptedStyleSheets = document.adoptedStyleSheets.filter(function (each) { return each !== sheet; }); } catch (e) {}
        return;
      }
      var under = null;
      try { under = ground(); } catch (e) {}
      try {
        var next = under ? rule(under[0] ? ${JSON.stringify(PAGE_THUMB_DARK)} : ${JSON.stringify(PAGE_THUMB_LIGHT)}, under[1]) : rule(${JSON.stringify(PAGE_THUMB)});
        if (last !== next) { sheet.replaceSync(next); last = next; }
        if (!adopted) {
          document.adoptedStyleSheets = document.adoptedStyleSheets.concat([sheet]);
          adopted = true;
        }
      } catch (e) {}
    };
    var watched = false;
    var watch = function () {
      look();
      if (watched) return;
      watched = true;
      var soon = 0;
      var again = function () { if (!soon) soon = requestAnimationFrame(function () { soon = 0; look(); }); };
      try {
        seen = new MutationObserver(again);
        seen.observe(document.documentElement, { attributes: true });
        if (document.body) seen.observe(document.body, { attributes: true });
        if (document.head) seen.observe(document.head, { childList: true, subtree: true, characterData: true });
        document.addEventListener("load", function (event) { if (event.target.localName === "link") again(); }, true);
      } catch (e) {}
    };
    if (document.readyState === "loading") addEventListener("DOMContentLoaded", watch, { once: true });
    else watch();
    addEventListener("load", function () { look(); setTimeout(look, 1000); }, { once: true });
    try { matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function () { setTimeout(look, 50); }); } catch (e) {}
  })();`;
}
