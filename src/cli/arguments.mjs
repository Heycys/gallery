import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFolders, realFolderKey } from "../shared/folders.mjs";
import { oldWorkspaceAt } from "../shared/places.mjs";
import { WORKSPACE_ID } from "../shared/project-id.mjs";
import { legacySourceInSync } from "../server/legacy-source.mjs";

// The command line of a gallery command (and of a maintainers' script), read before the command
// reads or writes anything, so that a mistake in it never reaches a document. A command's usage is
// its text in ./usage.mjs (a maintainers' script's, the comment at the top of its file: usageOf),
// whose first line starts "Usage:"; --help or -h prints it and exits 0 (the gallery command answers
// those itself, before it loads the command). A mistake (an option the command does not take, a
// wrong number of arguments…) exits 2, said first, then one line, the usage's first with where the
// rest is (--help): the reason was buried under the whole usage. An option is an argument starting
// with "--", or with "-" and a letter; every other argument is a positional one (a file's path,
// a title such as "-5% 的增长"), and after "--" every argument is. A document is named by its file's
// path or its folder's address (0.5.0: no slug, no workspace); what names none is refused in one line
// (slugRefusal, a RetiredError). An option that takes a value takes the argument after it, or what
// follows its "=".

/** Whether an argument is an option: "--" and more, or "-" and a letter. */
export const isOption = (argument) => /^--.|^-[A-Za-z]/.test(argument);

/**
 * A mistake in a command line: said with the command's usage line, exit 2 (gallery.mjs prints it), or
 * with `synopsis` where one is set, the lines of the part of the command it is a mistake in.
 */
export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "UsageError";
  }
}

/**
 * What a command of 0.5.0 no longer does (5a: a document's slug, an old workspace's address, a document
 * of an old workspace's layout): said in one line, exit 1 (gallery.mjs prints it), never with the usage (the command line is no
 * mistake of its own: what it names is gone).
 */
export class RetiredError extends Error {
  constructor(message) {
    super(message);
    this.name = "RetiredError";
  }
}

const unquoted = (word) => String(word ?? "").trim().replace(/^["'](.*)["']$/, "$1");
const isFile = (file) => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};
// Whether `folder` is the root of a folder registered in the sidebar (the folder scan reads a pair of names at a root as two plain
// files: only below a root is one an old document, src/server/folder-scan.mjs).
const registeredRoot = (folder) => {
  try {
    const key = realFolderKey(folder);
    return readFolders().folders.some((entry) => realFolderKey(entry.root) === key);
  } catch {
    return false;
  }
};

// The source's name (as the folder writes it) of the old document folder `folder` (absolute) is, or null: the one rule
// (src/core/documents/legacy.mjs legacySource; its disk's side src/server/legacy-source.mjs): the folder's names, and of a
// folder holding a pair its .html's first 64 KB (read on where they say nothing yet); in an old workspace the old runtime's rule; never at the root of a folder
// registered in the sidebar (the registry read only for a folder holding a pair).
const oldSourceIn = (folder) => {
  let names = [];
  try {
    names = fs.readdirSync(folder);
  } catch {
    return null;
  }
  return legacySourceInSync(folder, names, { workspace: oldWorkspaceAt(path.dirname(folder)), root: () => registeredRoot(folder) });
};

/**
 * The folder of the old document (0.4.3's layout) whose source is the file at `file` (a path), or null: the one rule of an old
 * document (MF-16d: src/core/documents/legacy.mjs legacySource), which the folder scan (src/server/folder-scan.mjs), the
 * migration (src/migrations/) and the default folder go by too. An old document is a folder holding doc.html with doc.json
 * beside it (report.html with report.json, one made before 0.1) whose .html reads as one (its first 64 KB, read on where they say nothing yet: a real <head>, a
 * <main class="doc-page">, report-page before 2026-10-26, and no gallery:format); in an old workspace (the folder above holds
 * Gallery's gallery.json) its doc.html or report.html alone too, as the old runtime listed them, unless it declares
 * gallery:format. Any other doc.html or report.html is a plain page like any .html of that name: one alone (a brief is often
 * called report.html, MF-16c), one with a data file of its name beside it (a dashboard's report.html and its report.json: told
 * by the names alone it had a dead end, gallery migrate finding nothing in it to migrate, MF-16d), one at the root of a folder
 * registered in the sidebar (its scan lists a pair there as a plain page and a data file).
 */
export function oldLayoutSource(file) {
  const named = unquoted(file);
  const name = path.basename(named).toLowerCase();
  if ((name !== "doc.html" && name !== "report.html") || !isFile(named)) return null;
  const folder = path.dirname(path.resolve(named));
  return oldSourceIn(folder)?.toLowerCase() === name ? folder : null;
}

// The folder of an old document `word` names (its source: oldLayoutSource; or its folder, by the same rule), or null.
function oldDocumentFolder(word) {
  const named = unquoted(word);
  if (!named) return null;
  let folder = null;
  try {
    if (fs.statSync(named).isDirectory()) folder = path.resolve(named);
  } catch {}
  if (folder === null) return oldLayoutSource(named);
  return oldSourceIn(folder) ? folder : null;
}
// The old workspace holding `folder` (its nearest folder up with Gallery's gallery.json), else `folder` itself.
function workspaceOf(folder) {
  for (let directory = path.dirname(folder); ; directory = path.dirname(directory)) {
    if (oldWorkspaceAt(directory)) return directory;
    if (path.dirname(directory) === directory) return folder;
  }
}

/**
 * What a command says of `name` (a word that names no file Gallery shows; 5a): a document is named by
 * its file's path (a Gallery document's .html, a .md, a .csv, a .jsonl, a .txt, .json or .yaml…) or a local folder's address
 * (~fp-<id>/…); an old workspace's document is migrated first (gallery migrate, its workspace named); an old workspace's address
 * (its project id, /generated/, a page of the workbench's) is gone with it. `none`: the command named nothing (check, export, qa:
 * no "every document"). A plain text file's path is no word of these since MF-16c: every command takes it (./markdown-docs.mjs
 * namesFile), and says what such a file has none of where it has none.
 */
// An address of an old workspace's (#~<its project id>/…: ../shared/project-id.mjs WORKSPACE_ID).
const OLD_PROJECT = new RegExp(`~${WORKSPACE_ID}`, "i");
const FILES_SAID = "Gallery 文档的 .html、.md、.csv、.jsonl、.txt、.json、.yaml 这些文件，或侧栏里的 ~fp- 地址";
export function slugRefusal(name, { none = false } = {}) {
  const tail = "gallery list 列出侧栏里的文件夹；旧工作区的文档先迁移：gallery migrate <工作区>。";
  if (none) return `0.5.0 起没有“全部文档”和 slug 了：给出文件的路径（${FILES_SAID}）。${tail}`;
  const word = unquoted(name);
  const old = oldDocumentFolder(word);
  if (old) return `${word} 是旧版工作区的文档（0.5.0 起文档是单个 .html 文件）：先迁移：gallery migrate "${workspaceOf(old)}"，再用迁移后文件的路径。`;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(word) || /(?:^|\/)generated\//i.test(word) || OLD_PROJECT.test(word)) return `${word} 是旧版工作区的地址：0.5.0 起用文件的路径，或侧栏里的 ~fp- 地址。${tail}`;
  // A path that is there but names no file Gallery shows (a picture, a PDF, a Word file, a folder): said as what it is, not as a slug.
  let there = null;
  try {
    there = fs.statSync(word);
  } catch {}
  if (there?.isDirectory()) return `${word} 是文件夹：命令要文件的路径（${FILES_SAID}）。gallery list 列出侧栏里的文件夹，gallery folder add ${word} 把它放进侧栏。`;
  if (there?.isFile()) return `${word} 不是 Gallery 显示的文件：命令要的是 ${FILES_SAID}。Word、PDF 这类文件用 gallery import 做成 Gallery 文档；图片放在文档旁的 assets/ 里，在文档里引用。`;
  return `${word}：0.5.0 起文档用文件的路径指明（${FILES_SAID}），不再用 slug 和链接。${tail}`;
}

/** The comment lines at the top of a maintainers' script (`script`: its import.meta.url), without their slashes. */
export function usageOf(script) {
  const lines = fs.readFileSync(fileURLToPath(script), "utf8").split(/\r?\n/);
  const end = lines.findIndex((line) => !line.startsWith("//"));
  return lines.slice(0, end === -1 ? lines.length : end).map((line) => line.replace(/^\/\/ ?/, "")).join("\n");
}

// The command a usage names ("gallery qa", "npm run skill:package") and its first line.
const commandOf = (usage) => /^Usage: (gallery \S+|npm run \S+|node \S+)/.exec(usage)?.[1] ?? "this command";
const firstUsageLine = (usage) => usage.split("\n")[0];

/**
 * What a usage failure prints (`usage`: the command's text): `message`, then the usage's first line, or
 * `synopsis` (a UsageError's, the lines of a part of the command), and where the rest is.
 */
export const usageFailureText = (usage, message, synopsis = firstUsageLine(usage)) => {
  const command = commandOf(usage);
  return `${message}\n${synopsis}   (${command}${command.startsWith("npm run") ? " --" : ""} --help says more)`;
};

/** Whether `argv` asks for the usage: --help or -h before any "--". */
export const asksHelp = (argv) => {
  const end = argv.indexOf("--");
  return (end === -1 ? argv : argv.slice(0, end)).some((argument) => argument === "--help" || argument === "-h");
};

/**
 * The arguments of a command that takes the options `options` and the options with a value
 * `values`: `{ positional, options, values }`, the options given as a Set, those with a value as a
 * Map. An option it does not take and one without its value throw a UsageError.
 */
export function commandArguments({ options = [], values = [], repeated = [], argv = process.argv.slice(2) } = {}) {
  const end = argv.indexOf("--");
  const [before, after] = end === -1 ? [argv, []] : [argv.slice(0, end), argv.slice(end + 1)];
  const positional = [];
  const given = new Set();
  const valued = new Map();
  for (let at = 0; at < before.length; at++) {
    const argument = before[at];
    const [name, written] = argument.startsWith("--") && argument.includes("=") ? [argument.slice(0, argument.indexOf("=")), argument.slice(argument.indexOf("=") + 1)] : [argument, undefined];
    if (!isOption(argument)) positional.push(argument);
    else if (values.includes(name) || repeated.includes(name)) {
      const value = written ?? (at + 1 < before.length && !isOption(before[at + 1]) ? before[++at] : undefined);
      if (!value) throw new UsageError(`${name} takes a value`);
      if (repeated.includes(name)) valued.set(name, [...(valued.get(name) ?? []), value]);
      else valued.set(name, value);
    } else if (options.includes(argument)) given.add(argument);
    else throw new UsageError(`Unknown option: ${argument}`);
  }
  return { positional: [...positional, ...after], options: given, values: valued };
}

/**
 * The words <key>=<value> of a command that shows and sets settings (gallery settings, gallery folder settings): [{ key, op, value }],
 * `op` "+" or "-" where a list is added to or taken from (exclude+=归档/), else "". `takes`: the keys it takes, as a mistake says them.
 */
export const settingPairs = (words, takes) => words.map((word) => {
  const [, key, op, value] = /^(format:[^=]+|[a-z][a-z-]*?)([+-]?)=([\s\S]*)$/i.exec(word) ?? [];
  if (!key) throw new UsageError(`Not <key>=<value>: ${word} (the keys: ${takes}).`);
  return { key: key.startsWith("format:") ? key : key.toLowerCase(), op, value: value.trim() };
});
/** A switch's value as a setting takes it: on or off (true, false), a boolean. */
export function onOff(key, value) {
  const word = value.toLowerCase();
  if (!["on", "off", "true", "false"].includes(word)) throw new UsageError(`${key} is on or off, not "${value}".`);
  return word === "on" || word === "true";
}
/** The items of a list's value, apart by commas (half or full width) or line breaks. */
export const listOf = (value) => value.split(/[,，\n]+/).map((each) => each.trim()).filter(Boolean);

/**
 * Whether gallery new, import and duplicate open the default browser at the document
 * (server-process.mjs browserLine): only when --open asks, and then they say whether it opened; else
 * they open none and say nothing of it. The Agent sends the user the address (their 下一步 line), and
 * the workbench marks a page an Agent changed with a blue dot, so no tab need open by itself: a tab of
 * a blank document opened the moment an Agent made it, before a word was written (the user,
 * 2026-11-13). Until then they opened it unless --no-browser, so that the user saw the document
 * written whether or not the Agent sent the address (testing the skill with Agents, 2026-10-30: the Sonnet write
 * runs sent it only in their handoff, 4 times of 6). --no-browser is still taken (the skills of before
 * pass it) and does nothing more; with --open, a mistake of the command line, said before anything is
 * made.
 */
export function openAsked(options) {
  if (options.has("--open") && options.has("--no-browser")) throw new UsageError("--open and --no-browser say opposite things: give one.");
  return options.has("--open");
}

/**
 * For a maintainers' script run by node (its usage the comment at the top of its file): its
 * arguments as commandArguments reads them, --help printing the
 * usage and exiting 0, a mistake said with the usage line and exiting 2.
 */
export async function scriptArguments(script, spec = {}) {
  const usage = usageOf(script);
  const argv = spec.argv ?? process.argv.slice(2);
  if (asksHelp(argv)) {
    console.log(usage);
    process.exit(0);
  }
  try {
    return commandArguments({ ...spec, argv });
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(usageFailureText(usage, error.message));
    process.exit(2);
  }
}
