// The language of the words Gallery itself writes into a workspace's files: the default home page's
// title, a new document's starter section and description, a page's lang, the suffix of a copy's title,
// the description of an import. One rule, here: they follow the system's language at the moment they
// are written, Chinese when it is Chinese and English for any other, and GALLERY_LANGUAGE ("zh" or
// "en") says the other (the tests set it, so that nothing depends on the machine; a user may).
//
// It is not the UI's language (src/shared/i18n/), which is the reader's: chosen in the workbench or
// the browser's own, kept in the browser, which the server and the gallery command never see. A file's
// words are written once, by whichever of them does it, for whoever opens the file later, in a
// browser that may say another thing: the only language they can know is the system's. What is written
// stays as written (nothing rewrites a workspace when the system's language changes; a workspace moved
// to another system keeps its words); and where the workbench does know the reader's language it says
// it with the request (the new document's lang, the copy's suffix), which wins over this.
//
// The fixed words the commands print for an Agent (交给用户：, 下一步：, 问题：) are not files' and stay
// Chinese; so does the default 写作偏好, the user's own content. What gallery notes prints on stdout (its
// annotations' lines and labels) and gallery check's skip line of a file it has no check for (a plain page, a
// .txt) follow this same rule (MF-16c; the user, 2026-12-12: "跟系统语言走"): src/cli/notes.mjs, src/cli/check.mjs. Their line
// marks (提示：, 问题：) stay Chinese in either language: SKILL.md tells an Agent to read them by those marks.

/** The environment variable that says which language the words written into files are in. */
export const LANGUAGE_VARIABLE = "GALLERY_LANGUAGE";

/** "zh" for a locale or language tag that names Chinese (zh, zh-CN, zh_TW.UTF-8, zh_CN:en), else "en". */
export const languageOf = (tag) => (/^zh(?![a-z])/i.test(String(tag ?? "").trim().split(":")[0]) ? "zh" : "en");

/**
 * The system's language, "zh" or "en": the locale the system gives Node (the same Intl reads for dates),
 * else, when there is none, the first of the usual variables (LC_ALL, LC_MESSAGES, LANGUAGE, LANG) that
 * says one. Intl comes first because the variables lie more often than it does: a Chinese Windows with
 * Git Bash says LANG=en_US.UTF-8, and on a Unix system Node's locale already is what they say.
 */
export function systemLanguage(env = process.env) {
  let locale = "";
  try {
    locale = Intl.DateTimeFormat().resolvedOptions().locale ?? "";
  } catch {}
  if (!locale) locale = [env.LC_ALL, env.LC_MESSAGES, env.LANGUAGE, env.LANG].find((value) => value && !/^(C|POSIX)(\.|$)/i.test(value)) ?? "";
  return languageOf(locale);
}

/** The language the words written into files are in now: GALLERY_LANGUAGE if it says zh or en (anything else is ignored), else the system's. */
export function fileLanguage(env = process.env) {
  const chosen = String(env[LANGUAGE_VARIABLE] ?? "").trim().toLowerCase();
  return chosen === "zh" || chosen === "en" ? chosen : systemLanguage(env);
}

/** The lang attribute a page written in `language` carries: zh-CN or en. */
export const htmlLang = (language) => (language === "zh" ? "zh-CN" : "en");

/** `words` ({ zh, en }) in `language`, the file language now by default. */
export const fileWords = (words, language = fileLanguage()) => words[language === "zh" ? "zh" : "en"];

// The words Gallery writes into files by itself that more than one place writes, each in both languages
// (the home page's title is in shared/pages.mjs, the starter's section in render/reports.mjs). The English
// is the UI's own English for the same Chinese (src/shared/i18n/en.mjs), so that a document made by the
// workbench and one made by a command read alike.
/** A new document's description when none is given (doc.json). */
export const NEW_DESCRIPTION = { zh: "新文档", en: "New document" };
/** What follows the title of a copy of a document (gallery duplicate, when the workbench gave no suffix of the reader's language). */
export const COPY_SUFFIX = { zh: "（副本）", en: " (copy)" };
/** What follows the name of a copy of a file in its folder (创建副本, gallery duplicate <path>: 周报 副本.html, " 2" after it when taken). */
export const COPY_FILE = { zh: " 副本", en: " copy" };
/** What follows the name of a workbook's copy as it was before the day's edits (src/server/sheet-originals.mjs: 报表 改之前.xlsx, " 2" after it when taken). */
export const BEFORE_FILE = { zh: " 改之前", en: " before changes" };
/** The name a copy of an untitled document takes its title from. */
export const UNTITLED = { zh: "未命名文档", en: "Untitled" };
/** The name of a Markdown file 新建 makes in a local folder, before its title names it (docs/folders.md "New documents"; `<name>.md`, ` 2` after it when taken). */
export const UNTITLED_FILE = { zh: "未命名", en: "Untitled" };
/** The name of a folder 新建文件夹 makes in a local folder (" 2", " 3" after it when taken). */
export const NEW_FOLDER = { zh: "新建文件夹", en: "New folder" };
/** The key a column of a CSV with no name for it (no header, an empty one, one past it) is given when the CSV is converted into a JSONL (MF-18b: src/transfer/convert/data.mjs), its place in {0}: 列 3, Column 3; a new CSV's columns and a new JSONL's keys are named so too (src/shared/new-kinds.mjs plainStarter). */
export const COLUMN_KEY = { zh: "列 {0}", en: "Column {0}" };
/**
 * What a new CSV and a new JSONL start with (src/shared/new-kinds.mjs plainStarter; the user's of 2026-12-17: "像表格一样，默认有一个例如三行
 * 四列的"): `columns` columns (a CSV's header of names, a JSONL's keys: 列 1 to 列 4, COLUMN_KEY's) over `rows` rows of empty cells, as a
 * database made from the "/" menu has three empty records (the review of 2026-12-17: two rows under a header read as two).
 */
export const NEW_TABLE_SHAPE = Object.freeze({ columns: 4, rows: 3 });
/** The hint line at the start of a Gallery document Gallery makes (2b; src/formats/gallery-html/index.mjs draftNote): what a plain browser shows of it. */
export const DRAFT_NOTE_WORDS = { zh: "这是 Gallery 的可编辑底稿，用 Gallery 打开；分享请从 Gallery 导出。", en: "This is an editable Gallery draft: open it in Gallery; to share it, export it from Gallery." };
/** The comment in the <head> of a Gallery document Gallery makes, for an Agent that opens it as text (src/server/gallery-starter.mjs). */
export const DRAFT_COMMENT = {
  zh: "Gallery 文档：用 Gallery 打开阅读和编辑（gallery open <本文件>）。Agent 照 Gallery skill 改，改完运行 gallery check <本文件>；<body> 开头那行提示请保留（Gallery 显示和导出时会去掉）。",
  en: "A Gallery document: open it in Gallery to read and edit it (gallery open <this file>). An Agent edits it as the Gallery skill says and runs gallery check <this file> after; keep the hint line at the start of <body> (Gallery takes it off as it shows and exports the document).",
};
/** The description of an imported document, the name of the file it came from in {0}. */
export const IMPORTED_FROM = { zh: "导入自 {0}", en: "Imported from {0}" };

/**
 * The lang of a page made for a reader whose UI is in `language` ("zh" or "en": the workbench says it with
 * its request, the one thing it knows that the server does not), else null: the file language decides.
 */
export const pageLangOf = (language) => (language === "zh" || language === "en" ? htmlLang(language) : null);
