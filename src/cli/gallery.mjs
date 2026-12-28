import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMATS } from "../shared/format-rows.mjs";
import { FOLDER_ID, WORKSPACE_ID } from "../shared/project-id.mjs";
import { ALIASES, COMMANDS, OVERVIEW, RETIRED, RETIRED_NEXT, USAGE, WORKSPACE_RETIRED, helpText } from "./usage.mjs";

// The gallery command (its launcher src/cli/bin.mjs runs this, as does node src/cli/gallery.mjs): `gallery
// <command> [options]`, one module a command (./<command>.mjs, its `run(argv, context)`), loaded only
// when it is the one run, so that help reads nothing but this file, ./usage.mjs (and ./usage-sections.mjs,
// the usage of the commands with subcommands) and package.json, and --version those and ./updates.mjs
// (what it says after the version: a skill older than this gallery, brought to its version or left to
// the user, a newer Gallery on npm, from a cache it never waits for). There is no workspace (0.5.0; docs/folders.md
// "The commands"): a command names a document by its file's path
// (or its folder's ~fp- address), the global things are the asset folder's (~/.gallery) and the data folder's (made the
// owner's alone before a command runs: ../shared/files.mjs ownerOnlyFolder, the 3a security review); the old workspaces'
// commands (./usage.mjs RETIRED: init, workspaces, link, copy, column, trash) and --workspace say what to do instead in
// one line and exit 1, a slug or an old workspace's address is refused by the command (./arguments.mjs slugRefusal), and
// the variable that named a workspace is read by nobody (gallery doctor says it is set). 我的文档 (the default folder) is made by a command's
// first start as by a server's (src/server/default-folder.mjs ensureDefaultFolder). Exit codes: what the command says (0
// done, 1 failed, 2 the command line was wrong). When a command has ended
// (not with a wrong command line, nor serve, startup, doctor, nor with --json, which is read by a
// program) and something needs handling (a skill installed older than this gallery: ./updates.mjs
// attentionNotes, cheap, files only, nothing under GALLERY_NO_UPDATE_CHECK; a newer Gallery on npm is
// gallery --version's and gallery doctor's to say), one more line follows: `需要处理：…（运行 gallery doctor）`, on stdout, or on
// stderr when the command failed. A command that ends the process itself (process.exit) says none.
// Run by an Agent that has not the Gallery skill (someone installed the desktop app alone), every command first says on stderr to
// install it and what to read, and gallery help says so above the commands whoever runs it (./agent-skill.mjs missingSkillLine);
// nothing once it is there.

const here = path.dirname(fileURLToPath(import.meta.url));

/** Gallery's version: the package.json up from this file named @heycys/gallery (src/cli/ here, dist/ in the release). */
export function versionOf(directory = here) {
  for (let folder = directory; ; folder = path.dirname(folder)) {
    try {
      const metadata = JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8"));
      if (metadata.name === "@heycys/gallery") return metadata.version;
    } catch {}
    if (path.dirname(folder) === folder) return "0.0.0";
  }
}

// The command modules, each loaded only when run (written out, so a bundler finds each one).
const MODULES = {
  new: () => import("./new.mjs"),
  import: () => import("./import.mjs"),
  open: () => import("./open.mjs"),
  serve: () => import("./serve.mjs"),
  sandbox: () => import("./sandbox.mjs"),
  preview: () => import("./preview.mjs"),
  preferences: () => import("./preferences.mjs"),
  stop: () => import("./stop.mjs"),
  startup: () => import("./startup.mjs"),
  check: () => import("./check.mjs"),
  export: () => import("./export.mjs"),
  qa: () => import("./qa.mjs"),
  list: () => import("./list.mjs"),
  set: () => import("./set.mjs"),
  // Cells of an Excel workbook changed by Gallery's own patch (docs/folders.md "Excel workbooks").
  cells: () => import("./cells.mjs"),
  extension: () => import("./extension.mjs"),
  block: () => import("./component.mjs"),
  page: () => import("./page.mjs"),
  update: () => import("./update.mjs"),
  skill: () => import("./skill.mjs"),
  // What the workbench does that an Agent asks for (since 2026-11-11), a module each.
  duplicate: () => import("./duplicate.mjs"),
  favorite: () => import("./favorite.mjs"),
  notes: () => import("./notes.mjs"),
  read: () => import("./read.mjs"),
  // The sidebar's 搜索文档, and its 重命名 and 移动到… (docs/folders.md "The commands").
  search: () => import("./search.mjs"),
  move: () => import("./move.mjs"),
  status: () => import("./status.mjs"),
  history: () => import("./history.mjs"),
  revert: () => import("./revert.mjs"),
  doctor: () => import("./doctor.mjs"),
  emoji: () => import("./emoji.mjs"),
  // 设置 › 组件列表 › 文件图标: Gallery 原生 and the file icon themes imported from VS Code extensions.
  "icon-theme": () => import("./icon-theme.mjs"),
  // The interface's settings kept on this computer, listed and set (docs/workbench.md "Settings for an Agent").
  settings: () => import("./settings.mjs"),
  // The folders in the sidebar (docs/folders.md "The commands").
  folder: () => import("./folder.mjs"),
  // The hosts that show Gallery's documents in windows of their own (docs/folders.md "The hosts"): their keys, grants, and what a panel can do with a file.
  host: () => import("./host.mjs"),
  // The old workspaces and documents made Gallery HTML files (docs/folders.md "Migration", stage 4a): an Agent's alone.
  migrate: () => import("./migrate.mjs"),
};
// The commands that never make 我的文档 (the default folder, src/server/default-folder.mjs ensureDefaultFolder): stop only stops
// what runs; skill, preview, doctor and status read; cells writes a workbook that is there; folder changes the machine's registry of folders alone; migrate turns old
// workspaces into folders (and must not make 我的文档 where it is one); icon-theme and settings change how Gallery looks alone. Nor does a command whose words are files alone
// (namesFilesAlone: check, set, history, revert, notes, export of a file; list of a folder), but new and open of one, which may
// make it in 我的文档.
const MAKES_NOTHING = new Set(["stop", "startup", "update", "skill", "preview", "doctor", "status", "read", "search", "move", "cells", "folder", "migrate", "host", "icon-theme", "settings"]);
// A word naming a file (./markdown-docs.mjs namesFile's rule, spelt out here so that nothing more is loaded than the format rows,
// pure data): an .html (a page's whole address, http://…, is none: a folder's ~fp- address in it is), a file of an extension of
// another format's row (a .md, a .csv, .tsv, .jsonl or .ndjson, a plain text file: .txt, .log, .json, .yaml, .yml, isTextName's rule;
// every command takes its path since MF-16c), an address of a local folder's.
// An old workspace's address (/generated/<slug>.html, its project id) or document (<slug>/doc.html) names no file of 我的文档
// either: the command refuses it (./arguments.mjs slugRefusal), nothing made first.
const NAMED = [...new Set(FORMATS.flatMap((row) => row.match.extensions ?? []))].filter((extension) => extension !== ".html" && extension !== ".htm");
const FILE_WORD = new RegExp(`(?:${NAMED.map((extension) => extension.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})["']?$|~${FOLDER_ID}/|~${WORKSPACE_ID}`, "i");
const fileWord = (word) => FILE_WORD.test(word) || (/\.html?["']?$/i.test(word.trim()) && !/^["']?[a-z][a-z0-9+.-]*:\/\//i.test(word.trim()));
const FILE_COMMANDS = new Set(["check", "set", "history", "revert", "notes", "open", "export", "qa"]);
const VALUED = ["--show", "--restore", "--changes", "--format", "--out", "--paper", "--scale", "--allow-images", "--title", "--icon", "--description", "--font", "--size", "--spacing", "--width", "--full", "--wide-tables", "--wide-databases", "--folder", "--add", "--reply", "--viewport", "--block", "--line", "--heading", "--cell", "--set", "--from"];
const namesFilesAlone = (command, argv) => {
  const words = argv.filter((argument, at) => !isOption(argument) && !(at > 0 && VALUED.includes(argv[at - 1])));
  if (command === "new") return words.length > 0 && fileWord(words[0]);
  if (command === "notes") return words.length > 0 && fileWord(words[0] === "done" || words[0] === "remove" ? words[1] ?? "" : words[0]);
  if (command === "list") return words.length === 1 && isDirectory(words[0]);
  if (!FILE_COMMANDS.has(command)) return false;
  return words.length > 0 && words.every((word) => fileWord(word));
};
const isDirectory = (word) => {
  try {
    return statSync(word.replace(/^["']|["']$/g, "")).isDirectory();
  } catch {
    return false;
  }
};

const HELP_LINE = (usage, command) => `${usage.split("\n")[0]}   (gallery ${command ? `${command} --help` : "help"} says more)`;
const isOption = (argument) => /^--.|^-[A-Za-z]/.test(argument);

/**
 * The command line read as the dispatcher reads it, nothing done: { version } for --version, { help:
 * the text to print } for help, { error, usage } for a mistake (exit 2), { retired: the line to say } for a command of the old
 * workspaces (./usage.mjs RETIRED) or --workspace anywhere before "--" (exit 1), else { command, argv: its own arguments }.
 */
export function readCommandLine(argv) {
  const end = argv.indexOf("--");
  const before = end === -1 ? argv : argv.slice(0, end);
  const after = end === -1 ? [] : argv.slice(end);
  // --workspace <dir> or --workspace=<dir>, wherever it is before "--": gone in 0.5.0 (5a), said once help and --version are answered.
  const rest = [];
  let workspaceNamed = false;
  for (let at = 0; at < before.length; at++) {
    const argument = before[at];
    // gallery host revoke <host> --workspace <word> is the host's own word for where a document is (src/cli/host.mjs), not the old option.
    if (before[0] === "host") {
      rest.push(argument);
      continue;
    }
    if (argument === "--workspace" || argument.startsWith("--workspace=")) {
      workspaceNamed = true;
      if (!argument.includes("=") && at + 1 < before.length && !isOption(before[at + 1])) at++;
      continue;
    }
    rest.push(argument);
  }
  if (rest[0] === "--version" || rest[0] === "-v" || rest[0] === "-V") return rest.length === 1 && after.length === 0 ? { version: true } : { error: "--version takes nothing else.", usage: OVERVIEW };
  if (rest.length === 0 || rest[0] === "help" || rest[0] === "--help" || rest[0] === "-h") {
    const [named, ...further] = rest[0] === "help" ? rest.slice(1).filter((argument) => argument !== "--brief") : [];
    if (named === undefined) return { help: OVERVIEW };
    if (!Object.hasOwn(USAGE, named)) return { error: `No such command: ${named} (${COMMANDS.join(", ")}).`, usage: OVERVIEW };
    // gallery help <command> [<subcommand>]: a command with subcommands (block, page) says a line for each, or one in full (./usage.mjs helpText).
    const asked = helpText(named, further.find((argument) => !isOption(argument)), { brief: rest.includes("--brief") });
    if (asked.unknown) return { error: `No such ${ALIASES[named] ?? named} command: ${further.find((argument) => !isOption(argument))} (${asked.unknown.join(", ")}).`, usage: USAGE[named], command: ALIASES[named] ?? named };
    return { help: asked.text };
  }
  const [written, ...own] = rest;
  const command = ALIASES[written] ?? written;
  if (!Object.hasOwn(MODULES, command) && !Object.hasOwn(RETIRED, command)) {
    return { error: isOption(command) ? `Unknown option: ${command} (the command comes first: gallery <command> [options]).` : `No such command: ${command} (${COMMANDS.join(", ")}).`, usage: OVERVIEW };
  }
  // gallery <command> --help, and gallery <command> <subcommand> --help of a command with subcommands: that subcommand alone.
  if (own.some((argument) => argument === "--help" || argument === "-h")) {
    const brief = own.includes("--brief");
    const asked = helpText(command, own[0] !== undefined && !isOption(own[0]) ? own[0] : undefined, { brief });
    return { help: asked.text ?? helpText(command, undefined, { brief }).text };
  }
  if (Object.hasOwn(RETIRED, command)) return { retired: `${RETIRED[command]}${RETIRED_NEXT}` };
  if (workspaceNamed) return { retired: WORKSPACE_RETIRED };
  return { command, argv: [...own, ...after] };
}

// The commands that say nothing of what needs handling: doctor says it all, serve and startup are run by
// programs (a server's process), --json is a program's.
const NO_NOTICE = new Set(["update", "doctor", "serve", "startup"]);

/** The line a finished command ends with when something needs handling (`需要处理：…`), or null. */
export async function attentionLine(command, argv, version = versionOf()) {
  const own = argv.includes("--") ? argv.slice(0, argv.indexOf("--")) : argv;
  if (NO_NOTICE.has(command) || own.includes("--json")) return null;
  try {
    const { attentionNotes, galleryRun, viaNpx } = await import("./updates.mjs");
    const notes = attentionNotes(version);
    return notes.length ? `需要处理：${notes.join("；")}（运行 ${galleryRun("doctor", version, viaNpx())}）` : null;
  } catch {
    return null;
  }
}

const missingSkill = (argv, overview) => import("./agent-skill.mjs").then(({ missingSkillLine }) => missingSkillLine({ argv, version: versionOf(), overview }), () => null);

/** Run the gallery command line `argv`. */
export async function main(argv = process.argv.slice(2)) {
  // A reader that stops reading (gallery list | head): the command ends quietly, not with a stack.
  process.stdout.on("error", (error) => {
    if (error.code === "EPIPE") process.exit(process.exitCode ?? 0);
    throw error;
  });
  const read = readCommandLine(argv);
  // An Agent without the skill told to install it (./agent-skill.mjs), or null.
  const missing = await missingSkill(argv, read.help === OVERVIEW);
  if (read.version) {
    // The version first, alone on its line (scripts read it); then the skills it brought to its version and what is newer, when anything is (./updates.mjs).
    const version = versionOf();
    console.log(version);
    try {
      const { versionNotes } = await import("./updates.mjs");
      for (const line of await versionNotes(version)) console.log(line);
    } catch {}
    if (missing) console.error(missing);
    return;
  }
  if (read.help === OVERVIEW) return void console.log(missing ? `${missing}\n\n${OVERVIEW}` : OVERVIEW);
  if (missing) console.error(missing);
  if (read.help) return void console.log(read.help);
  if (read.error) {
    console.error(`${read.error}\n${HELP_LINE(read.usage, read.command)}`);
    process.exit(2);
  }
  // What 0.5.0 no longer has (5a: a command of the old workspaces, --workspace): one line, exit 1.
  if (read.retired) {
    console.error(read.retired);
    process.exitCode = 1;
    return;
  }
  const { command } = read;
  const { RetiredError, UsageError, usageFailureText } = await import("./arguments.mjs");
  const run = async () => {
    try {
      const module = await MODULES[command]();
      await module.run(read.argv, { command, version: versionOf() });
    } catch (error) {
      // What 0.5.0 no longer does (a slug, an old workspace's document or address: ./arguments.mjs slugRefusal): one line, exit 1.
      if (error instanceof RetiredError) {
        console.error(`问题：${error.message}`);
        process.exitCode = 1;
        return;
      }
      // The files' records not read or written (src/server/registry-db.mjs storeError: a newer Gallery's data, a full disk): its words, exit 1.
      if (error?.name === "GalleryDataError") {
        console.error(`问题：${error.message}`);
        process.exitCode = 1;
        return;
      }
      if (!(error instanceof UsageError)) throw error;
      console.error(usageFailureText(USAGE[command], error.message, error.synopsis));
      process.exitCode = 2;
    }
  };
  // A sandbox selects its own directories before loading any code that reads them: a Gallery of its own, whatever server runs.
  if (command === "sandbox") return run();
  if (process.env.GALLERY_SANDBOX && command === "serve") {
    console.error("Use gallery sandbox to start a sandbox service.");
    process.exitCode = 2;
    return;
  }
  // The data folder the owner's alone before any command keeps something there (the 3a security review).
  const { ownerOnlyFolder } = await import("../shared/files.mjs");
  const { dataDirectory } = await import("../shared/gallery-paths.mjs");
  ownerOnlyFolder(dataDirectory());
  // 我的文档 made by a command's first start as by a server's (src/server/default-folder.mjs ensureDefaultFolder: once, its mark in
  // the data folder's settings.json), so that an Agent's first command, gallery new "<我的文档>/<title>.html" or a list, finds it
  // there: a command that makes something, and new and open of a file's path; never read, check or export of one.
  if (!MAKES_NOTHING.has(command) && (!namesFilesAlone(command, read.argv) || command === "new" || command === "open")) {
    const { ensureDefaultFolder } = await import("../server/default-folder.mjs");
    await ensureDefaultFolder().catch(() => {});
  }
  await run();
  if (process.exitCode !== 2) {
    const line = await attentionLine(command, read.argv);
    if (line) (process.exitCode ? console.error : console.log)(line);
  }
}

// Run itself (node src/cli/gallery.mjs), the dispatcher runs the command line as src/cli/bin.mjs has it
// run, but for the word on the Node it needs; imported, it runs nothing.
const realOf = (file) => {
  try {
    return realpathSync.native(file);
  } catch {
    return null;
  }
};
if (process.argv[1] && realOf(process.argv[1]) === realOf(fileURLToPath(import.meta.url))) main();
