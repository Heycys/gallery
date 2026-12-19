// The plain text page's look (MF-3; docs/folders.md "Plain text"): the editor fills the page under the workbench's top bar, on the
// page's own ground, its text in the code block's font and line height (the kit's --doc-code-font on 20px lines:
// src/render/kit/styles/code.css) at 13px (14px, the code block's, until the reader
// found a JSON's text large beside its tree; 显示 › 字体大小 changes it, ./reading.mjs), its line numbers the code block's grey at 12px, its selection the document's blue
// (base.css ::selection), the colors a language marks the code block's (tokens.css --doc-code-token-*). The surface reads these
// variables (src/editor/surface/index.mjs LOOK), so the workbench's theme (data-theme) follows through color-scheme.
export const STYLE = `
  :root {
    --tv-font: "SFMono-Regular", Menlo, Consolas, "PT Mono", "Liberation Mono", Courier, monospace;
    --tv-ui-font: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    --tv-size: 13px;
    --tv-line: 20px;
    --tv-number-size: 12px;
    --tv-pad-top: 12px;
    --tv-pad-bottom: 40vh;
    --tv-pad-side: 24px;
    --tv-gutter-left: 12px;
    --tv-bg: light-dark(#ffffff, #191919);
    --tv-text: light-dark(#2c2c2b, #f0efed);
    --tv-caret: light-dark(#2c2c2b, #f0efed);
    --tv-number: light-dark(rgb(55 53 47 / 35%), rgb(255 255 255 / 28%));
    --tv-select: var(--ge-select);
    --tv-select-blur: var(--ge-fill);
    --tv-match: light-dark(rgb(255 212 0 / 28%), rgb(255 212 0 / 22%));
    --tv-match-now: light-dark(rgb(255 168 0 / 50%), rgb(255 168 0 / 42%));
    --tv-find-ring: light-dark(rgb(214 105 0), rgb(255 190 90));
    --tv-token-comment: light-dark(#708090, #998066);
    --tv-token-string: light-dark(#669900, #bde052);
    --tv-token-keyword: light-dark(#0077aa, #66a2cc);
    --tv-token-function: light-dark(#dd4a68, #ecec93);
    --tv-token-constant: light-dark(#990055, #d1949e);
    --tv-token-punctuation: light-dark(#999999, rgb(240 239 237 / 70%));
    --tv-token-link: light-dark(#9a6e3a, #f5b83d);
  }
  html, body { background: var(--tv-bg); }
  .tv-body { font: 14px/1.5 var(--tv-ui-font); }
  /* The editor as tall as its text (at least the window): the window scrolls it, as a document's page scrolls. */
  .tv-editor .cm-editor { min-height: 100vh; }
  /* A file Gallery does not show (larger than 2 MB, not UTF-8): what it is, in grey, where its text would be. */
  .tv-problem { margin: 48px auto; max-width: 560px; padding: 0 24px; color: var(--ge-tx2); font-size: 14px; line-height: 1.6; }
  .tv-conflicts .ge-conflict-label { display: flex; gap: 6px; margin: 10px 0 3px; color: var(--ge-tx2); font-size: 12px; }
  .tv-conflicts .ge-conflict > div:not(.ge-actions) + p { margin-top: 8px; }
  .tv-conflicts .ge-note { margin: 6px 0 0; color: var(--ge-tx2); font-weight: 400; }
`;
