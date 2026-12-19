// What counts as a CJK character (md-syntax, 2026-12-13), told by Unicode blocks and scripts in place of East Asian Width's
// table: W, F and H, the CJK radicals, symbols and punctuation (。，：、「」（）), kana, Bopomofo, Hangul, the Han ideographs of
// every plane, Yi, the CJK compatibility, vertical, small and full- and half-width forms, Tangut, Nüshu and the kana
// supplements; ₩ (U+20A9, H). Hangul in any block. An emoji among them (🈁) is none. Read by the Markdown reading's emphasis
// (src/formats/markdown/cjk-emphasis.mjs: the markdown-cjk-friendly amendment) and by the inline formulas' rule
// (inline-formula.mjs: the words a price's `$` would make a formula of). Pure.

const CJK_RE = /[\u{1100}-\u{11FF}\u{20A9}\u{2E80}-\u{303E}\u{3041}-\u{33FF}\u{3400}-\u{4DBF}\u{4E00}-\u{9FFF}\u{A000}-\u{A4CF}\u{A960}-\u{A97F}\u{AC00}-\u{D7FF}\u{F900}-\u{FAFF}\u{FE10}-\u{FE19}\u{FE30}-\u{FE6F}\u{FF01}-\u{FFEE}\u{16FE0}-\u{16FFF}\u{17000}-\u{18CFF}\u{1AFF0}-\u{1B2FF}\u{1F200}-\u{1F2FF}\u{20000}-\u{3FFFD}]|\p{sc=Hangul}/u;
const EMOJI_RE = /^\p{Emoji_Presentation}/u;

/** Whether the character `ch` (a whole code point) is CJK by the blocks above. */
export const cjkCharacter = (ch) => Boolean(ch) && ch.codePointAt(0) >= 0x1100 && CJK_RE.test(ch) && !EMOJI_RE.test(ch);
