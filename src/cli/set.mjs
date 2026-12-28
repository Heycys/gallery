import { createMediaStore } from "../editor/media-store.mjs";
import { glyphSvg } from "../render/emoji.mjs";
import { LOOK, SIZE_LEAST, SIZE_MOST, fullLook, lookChoice, sizePxOf } from "../shared/document-look.mjs";
import { iconKind } from "../shared/emoji/icon-value.mjs";
import { commandArguments, RetiredError, slugRefusal, UsageError } from "./arguments.mjs";

// gallery set <file> [--title "<title>"] [--icon <icon>|none] [--description "<text>"] (./usage.mjs; docs/folders.md "The
// commands"): a file Gallery shows, by its path or its folder's address, set by its folder's runtime (src/server/folder-runtime.mjs
// setInfo: POST …/__gallery/folder/set, through the running server, else the light mount's runtime of that one file), by what its
// format can: a Gallery document's title (its header's h1 and <title>), icon (its header) and description (its <head>) in the
// file, in place; any file's icon (Gallery's own record of it), a Markdown document's look (the reader's own); the rest refused,
// said. An icon is an emoji or an icon of the 图标 tab (/icons/<name>_<color>.svg, Tabler's /icons/tabler/<name>_<color>.svg); a
// picture or a custom emoji (自定义表情, gallery emoji list) is chosen on the page (its icon picker copies it beside the file).
//
// 字体与布局 (--font, --size, --spacing, --width, --full, --wide-tables, --wide-databases, and --all): the page's 字体与布局 menu
// and its 全宽, 宽表格 and 宽多维表格 switches, in the same request (the author's look in a Gallery document's <head>, gallery:look);
// --all makes the look this document shows (after these choices) the user-level default every document without its own choice
// shows (…/__gallery/workspace/looks: the documents' own choices stay). A word that names no file (a slug, an old workspace's
// address) is refused in one line (./arguments.mjs slugRefusal), exit 1.

const tidy = (value) => value.replace(/\s+/g, " ").trim();
// An icon of the 图标 tab as Git Bash hands it over: a Windows path of its own in place of the word's
// first / (/icons/x_blue.svg → C:/Program Files/Git/icons/x_blue.svg), read as what was typed.
const unbashed = (value) => value.replace(/^[a-z]:\/(?:[^/]+\/)*?(?=icons\/(?:tabler\/)?[^/]+$)/i, "/");
const quoted = (value) => (value === null ? "none" : JSON.stringify(value));

// 字体与布局: the option of each choice and the values it takes (LOOK's, the default first; 全宽, 宽表格 and 宽多维表格
// are switches, on or off: SWITCHES, the value each takes on).
export const LOOK_OPTIONS = { "--font": "font", "--size": "size", "--spacing": "spacing", "--width": "width", "--full": "full", "--wide-tables": "tables", "--wide-databases": "databases" };
const SWITCHES = { full: { on: "full", label: "full width" }, tables: { on: "wide", label: "wide tables" }, databases: { on: "wide", label: "wide databases" } };
const switchOf = (option) => SWITCHES[LOOK_OPTIONS[option]] ?? null;
const valuesOf = (option) => (switchOf(option) ? ["on", "off"] : LOOK[LOOK_OPTIONS[option]]);
// Whether an option takes `word` (字体大小 its px too, a pixel a step: 13 to 31, 15, 16 and 18 by their words as well), and the words
// it takes as a mistake says them.
export const takes = (option, word) => (switchOf(option) ? valuesOf(option).includes(word) : lookChoice(LOOK_OPTIONS[option], word) !== null);
export const takesSaid = (option) => (option === "--size" ? `${SIZE_LEAST} to ${SIZE_MOST} (the body text's px), small (15), default (16), large (18)` : valuesOf(option).join(", "));
// The value an option's word gives its field (a switch's on or off, else the word as LOOK keeps it: --size 15 small, 17 "17").
export const valueOf = (option, word) => (switchOf(option) ? (word === "on" ? switchOf(option).on : "default") : lookChoice(LOOK_OPTIONS[option], word));
// A choice as a line says it, and its field's name there.
export const lookWord = (field, value) => (SWITCHES[field] ? (value === SWITCHES[field].on ? "on" : "off") : value);
// The same as the lines say it: 字体大小 by its px too, asked for as 18 and kept as "large".
export const lookSaid = (field, value) => (field === "size" ? `${sizePxOf(value)}px${/^\d+$/.test(value) ? "" : ` (${value})`}` : lookWord(field, value));
const fieldLabel = (field) => SWITCHES[field]?.label ?? field;

// The custom emoji of the user's library (~/.gallery) named `value` (":name:" too), or null.
async function customEmojiNamed(value) {
  const name = value.replace(/^:(.+):$/, "$1");
  if (!/^[\p{Ll}\p{Lo}\d_-]{1,49}$/u.test(name)) return null;
  const [, { list }] = await createMediaStore().listEmojis();
  return list.find((entry) => entry.name === name) ?? null;
}

// gallery set of a file (3d; docs/folders.md "The commands"): `doc` ./markdown-docs.mjs fileNamed's. Its folder's runtime sets
// each part by what its format can (src/server/folder-runtime.mjs setInfo): a Gallery document's title, icon, description and
// author's look in the file, in place; any file's icon (meta.json), a Markdown document's look (the reader's own); the rest
// refused, said. --wide-tables and --wide-databases are the page's switches, which set every table (database) of a Gallery
// document as the workbench's do (5a-K): each block's own word in the file taken away by the runtime in the same write (its
// answer's `freed`), said.
// A custom emoji or a picture as a file's icon is chosen on its page (the picker copies it beside the file).
async function setFile(doc, { title, icon, custom, description, choices, all }) {
  const { askFolderEdits } = await import("./markdown-edits.mjs");
  const { fileArgument } = await import("./markdown-docs.mjs");
  const name = fileArgument(doc);
  const fail = (message) => {
    console.error(`问题：${message}`);
    process.exit(1);
  };
  if (custom || (icon && iconKind(icon) === "image")) fail(`${name} 的图标用 emoji 或图标库里的图标（/icons/<名字>_<颜色>.svg）；图片和自定义表情请在页面上用图标选择器选。`);
  if (!doc.docId) {
    // No record of it, and none could be made: a data folder this process may not write (an Agent's sandbox) said as such.
    const { UNWRITABLE_SAID, unwritableData } = await import("../server/file-mount.mjs");
    const sandboxed = doc.passed ? null : await unwritableData();
    fail(doc.passed ? `侧栏不列出 ${name}，Gallery 没有它的记录` : sandboxed ? `${name}：${UNWRITABLE_SAID(sandboxed)}` : `${name} 没能在 Gallery 里打开`);
  }
  // Kept by Gallery from now on, what it holds now among its versions, as every command naming a file keeps it (G10's mid 1:
  // ./markdown-edits.mjs keepFile; a set's own write keeps the versions before and after it besides).
  await (await import("./markdown-edits.mjs")).keepFile(doc);
  const body = {
    ...(title !== undefined ? { title } : {}), ...(icon !== undefined ? { icon } : {}), ...(description !== undefined ? { description } : {}),
    ...(choices.length ? { look: Object.fromEntries(choices) } : {}),
  };
  let answer = null;
  if (Object.keys(body).length) {
    answer = await askFolderEdits(doc, "/__gallery/folder/set", { ...body, agent: true }); // the command's: the Agent's write (its versions, the 编辑热力图)
    if (!answer?.ok) {
      const done = (answer?.wrote ?? []).length ? `（已经改了：${answer.wrote.join("、")}）` : "";
      fail(`${name} 没有改完：${answer?.message ?? answer?.reason ?? "没有回答"}${done}`);
    }
  }
  let everywhere = null;
  if (all) {
    const looks = await askFolderEdits(doc, "/__gallery/workspace/looks", {});
    if (!looks?.ok) fail(`没有应用到全部文档：${looks?.message ?? looks?.reason ?? "没有回答"}`);
    everywhere = fullLook(looks.look);
  }
  const report = answer?.report ?? null;
  const where = doc.format === "gallery-html" ? { title: "its header's h1", icon: "its header", description: "<head>'s description", look: "<head>'s gallery:look" } : { icon: "Gallery's own record of it, never the file", look: "the reader's own look, never the file" };
  console.log(`Set ${name}:`);
  const freed = answer?.freed ?? 0;
  const followed = choices.map(([field]) => field).filter((field) => field === "tables" || field === "databases");
  for (const field of answer?.wrote ?? []) {
    const value = field === "title" ? quoted(report?.title ?? title) : field === "icon" ? quoted(icon) : field === "description" ? quoted(description) : choices.map(([key, value]) => `${fieldLabel(key)} ${lookSaid(key, value)}`).join(", ");
    console.log(`  ${field}: ${value} (${where[field] ?? "the file"})`);
  }
  if (freed > 0) console.log(`  ${freed} ${freed === 1 ? "block's" : "blocks'"} own ${followed.map(fieldLabel).join(" and ")} setting taken away (data-doc-wide in ${name}): every one goes by the page's now`);
  if (everywhere) {
    const chosen = Object.entries(everywhere).filter(([field, value]) => value !== LOOK[field][0]).map(([field, value]) => `${fieldLabel(field)} ${lookSaid(field, value)}`);
    console.log(`  all documents: ${chosen.length ? chosen.join(", ") : "the system's defaults"} (the look every document shows that has no choice of its own for it)`);
  }
  for (const note of answer?.notes ?? []) console.log(`提示：${note}`); // a version not kept (Medium 1 of Astra's review of 2026-12-12)
}

export async function run(argv) {
  const { positional, options, values } = commandArguments({ options: ["--all"], values: ["--title", "--icon", "--description", ...Object.keys(LOOK_OPTIONS)], argv });
  if (positional.length !== 1) throw new UsageError("Name one document, then what to set: --title, --icon, --description, --font, --size, --spacing, --width, --full, --wide-tables, --wide-databases.");
  const looks = Object.keys(LOOK_OPTIONS).filter((option) => values.has(option));
  if (!["--title", "--icon", "--description"].some((option) => values.has(option)) && looks.length === 0 && !options.has("--all")) throw new UsageError('Say what to set: --title "<title>", --icon <emoji|none|…>, --description "<text>", --font/--size/--spacing/--width <value>, --full on|off, --wide-tables on|off, --wide-databases on|off, or --all.');
  for (const option of looks) {
    if (!takes(option, values.get(option))) throw new UsageError(`${option} takes ${takesSaid(option)}, not ${values.get(option)}.`);
  }
  const choices = looks.map((option) => [LOOK_OPTIONS[option], valueOf(option, values.get(option))]);
  const title = values.has("--title") ? tidy(values.get("--title")) : undefined;
  const description = values.has("--description") ? tidy(values.get("--description")) : undefined;
  if (title === "") throw new UsageError("--title takes the words of the title: a document's title is never empty.");
  if (description === "") throw new UsageError("--description takes words: a document's description is never empty.");
  let icon;
  let custom = null; // the custom emoji --icon names
  if (values.has("--icon")) {
    const value = unbashed(values.get("--icon").trim());
    const kind = value === "none" ? "none" : iconKind(value);
    if (!kind && !/["<>&]/.test(value)) custom = await customEmojiNamed(value);
    if ((!kind && !custom) || /["<>&]/.test(value)) throw new UsageError(`Not a page icon: ${value} (an emoji, none, an icon of the 图标 tab as /icons/<name>_<color>.svg, a picture of the document's assets/, or the name of a custom emoji: gallery emoji list lists them).`);
    if (kind === "glyph" && !glyphSvg(value)) throw new UsageError(`No such icon of the 图标 tab: ${value}.`);
    icon = kind === "none" ? null : custom ? undefined : value; // a custom emoji's picture is made once the document is found
  }

  // A file Gallery shows, by its path or a local folder's address (3d: ./markdown-docs.mjs fileNamed): set by its folder's runtime
  // (POST …/__gallery/folder/set: through the running server, else the light mount's runtime of that one file), by what its
  // format can.
  const { fileNamed } = await import("./markdown-docs.mjs");
  const file = await fileNamed(positional[0], { loose: true });
  if (!file) throw new RetiredError(slugRefusal(positional[0]));
  if (file.refused) {
    console.error(`问题：${file.refused}`);
    process.exit(1);
  }
  return setFile(file, { title, icon, custom, description, choices, all: options.has("--all") });
}
