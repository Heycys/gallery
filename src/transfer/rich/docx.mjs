// 导出为 Word: a document as a .docx, the conversion worker's job `docx` (src/transfer/worker.mjs; rich/word.mjs asks for it on the
// server's thread). Made of the Word dialect of portable HTML (normalize.mjs, dialect.mjs: what the page reading wrote, its
// pictures put in by materialize.mjs) by docx (docx.js, MIT, its version pinned in package.json), loaded here alone and only
// when a Word document is made: the server, the commands and every other job never load it (src/cli/release-build.mjs checks its
// bundle so). docx/html reads the HTML as a browser does and writes Word's own paragraphs and styles of it:
//   title       the document's in Word's 标题 (Title) style, its emoji before it; the page's headings Word's 标题 1–6 (Heading1–6)
//   text        paragraphs, bold, italic, underlined, struck through, sub- and superscript, colours, marks and alignment as the
//               dialect's few styles say; a code block's words as they are (spaces and tabs kept), in a monospace font, its ASCII
//               Consolas's (the Latin text's language en-US: languageOf)
//   lists       Word's own numbering, nested; a to-do a box of Word's in a paragraph of no list (the dialect's: no bullet)
//   tables      Word's tables, their merged cells (gridSpan, vMerge), the header's row on gray, thin borders
//   pictures    each embedded (word/media/), at the width the page showed it, at most the text's width; a picture another than
//               those the dialect put in (`media`) is none: docx/html fetches nothing
//   links       a web page's and mailto: Word's hyperlinks (the dialect kept those alone); one to a heading of the page Word's
//               bookmark link
//   formulas    Word's own (OMML, editable in Word), of the TeX (docx/math); one it does not read came here a picture or its TeX
//   footnotes   Word's footnotes, each at its reference
//   apart       two tables in a row, and two framed blocks in a row (a quote, an alert, a callout, code), kept apart by a low
//               empty paragraph: Word joins tables that touch, and paragraphs of the same borders in a row are one box there
// The page A4, its margins 2.54 cm, the text in the theme's fonts (a Chinese Word's 等线: none written that another machine lacks),
// its language the page's. The file says Gallery made it and nothing of whom (no author, no company, no path, no address).
// What docx/html left out or did otherwise is counted by its kind (`warnings`).

import { APART } from "./dialect.mjs";

/** The page: A4 (twips), its margins 2.54 cm, and the widest a picture is shown (CSS px: the text's width, 15.92 cm). */
const A4 = { width: 11906, height: 16838 };
const MARGIN = 1440;
export const TEXT_WIDTH = 601;
// Where a picture of the table stands (materialize.mjs `media`, rich/word.mjs).
const MEDIA = /^gallery-media:(\d+)$/;
// The style docx/html gives the dialect's paragraphs that keep two blocks apart (APART), by which they are found: none of Word's.
const APART_STYLE = "GalleryApart";

// Word's languages for a page's `lang` (`value` its Latin text's, `eastAsia` its East Asian text's): Chinese the East Asian text's
// (its words wrap and space as Chinese), the Latin text's en-US, as a new document of Chinese Word has them. Where the Latin text's
// language is an East Asian one, Word draws a run's ASCII in its East Asian font: a code block's Consolas (no East Asian font of
// Word's) became SimSun, its brackets, commas and quotes full-width (the user's of 2026-12-17); neither the run's language nor a
// style's changes that, nor w:hint (found on this machine's Word, tests/probes/office-word.mjs). A page of no language Chinese.
function languageOf(lang) {
  const tag = String(lang ?? "").trim();
  if (/^zh(?:-|$)/i.test(tag)) return { value: "en-US", eastAsia: /-(?:TW|HK|MO|Hant)/i.test(tag) ? tag : "zh-CN" };
  if (/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/i.test(tag)) return { value: /^en$/i.test(tag) ? "en-US" : tag, eastAsia: "zh-CN" };
  return { value: "en-US", eastAsia: "zh-CN" };
}
// The theme of a page of Simplified Chinese (and of one of no language): its Latin fonts Chinese Word's, 等线 and 等线 Light, in which
// Word drew that page's Latin text before (its East Asian font: above), so that it looks as it did. Another page's Office's own (Calibri).
function themeOf(lang) {
  const tag = String(lang ?? "").trim();
  const simplified = /^zh(?:-|$)/i.test(tag) ? !/-(?:TW|HK|MO|Hant)/i.test(tag) : !/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/i.test(tag);
  return simplified ? { fonts: { headings: { latin: "等线 Light" }, body: { latin: "等线" } } } : undefined;
}

// Word's look of a document it makes itself, a little: the theme's fonts (headings, body), some room after a paragraph, a heading
// kept with what follows it.
function stylesOf(lang) {
  const heading = (size, more = {}) => ({ run: { font: { theme: "headings" }, size, ...more }, paragraph: { spacing: { before: 240, after: 80 }, keepNext: true, keepLines: true } });
  return {
    default: {
      document: { run: { font: { theme: "body" }, language: languageOf(lang) }, paragraph: { spacing: { after: 120, line: 276 } } },
      title: { run: { font: { theme: "headings" }, size: 52 }, paragraph: { spacing: { after: 240 } } },
      heading1: heading(36),
      heading2: heading(30),
      heading3: heading(26),
      heading4: heading(24, { bold: true }),
      heading5: heading(22, { bold: true }),
      heading6: heading(21, { bold: true, italics: true }),
    },
  };
}

/**
 * The .docx of `html` (the Word dialect's, its pictures "gallery-media:N" of `media` [{ bytes, type }]): { data (its bytes),
 * warnings ({ code: count }: what docx/html left out or wrote otherwise) }. `title` and `icon` the document's (its Title paragraph,
 * none where it has neither), `description` its head's (the file's properties), `lang` its page's.
 */
export async function docxFile({ html = "", media = [], title = "", icon = "", description = "", lang = "" } = {}) {
  const [{ Document, HeadingLevel, LineRuleType, Packer, Paragraph, Table, TextRun }, { htmlToContent }] = await Promise.all([import("docx"), import("docx/html")]);
  const warnings = {};
  const images = (src) => {
    const at = MEDIA.exec(String(src ?? ""))?.[1];
    const picture = at === undefined ? null : media[Number(at)];
    return picture?.bytes ? { data: picture.bytes } : undefined;
  };
  // What keeps two blocks apart that Word would join: a small empty paragraph, one exact line of 6 pt, what Word itself keeps there.
  // Two tables with no paragraph between them are one table in Word (its Tables.Count short by one, the second's header row a row of
  // the first, in the first's columns), as a page may have two one after the other (a table, then a database's): one between them.
  // Two framed blocks one after the other (a quote, a GitHub alert, a highlight block, a callout: a line on the left each, the same)
  // are one box in Word, which draws paragraphs of the same borders and indents in a row as one, their fills one fill (the user's of
  // 2026-12-17): the dialect marks the place between them (dialect.mjs APART, an empty paragraph), which is made one, its frame its
  // place's (a frame both stand in stays whole).
  const spacing = { before: 0, after: 0, line: 120, lineRule: LineRuleType.EXACT };
  const apart = (blocks) => blocks.flatMap((block, at) => {
    if (block instanceof Paragraph && block.options?.style === APART_STYLE) {
      const { style, ...own } = block.options;
      return [new Paragraph({ ...own, children: [], spacing })];
    }
    return block instanceof Table && blocks[at - 1] instanceof Table ? [new Paragraph({ spacing }), block] : [block];
  });
  const content = apart(htmlToContent(String(html ?? ""), {
    images,
    maxImageWidth: TEXT_WIDTH,
    notes: "footnotes",
    styleMap: { [`p[${APART}]`]: APART_STYLE },
    onWarning: ({ code }) => {
      warnings[code] = (warnings[code] ?? 0) + 1;
    },
  }));
  const named = [icon, title].filter(Boolean).join(" ");
  const head = named ? [new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(named)] })] : [];
  const document = new Document({
    creator: "Gallery",
    lastModifiedBy: "Gallery",
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    styles: stylesOf(lang),
    ...(themeOf(lang) ? { theme: themeOf(lang) } : {}),
    sections: [{ properties: { page: { size: A4, margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN } } }, children: [...head, ...content] }],
  });
  return { data: await Packer.toBuffer(document), warnings };
}
