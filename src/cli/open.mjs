import { commandArguments, oldLayoutSource, RetiredError, slugRefusal, UsageError } from "./arguments.mjs";
import { addressOf, browserLine, browserOpened, openFacts, openFailed, serverFor, serverLine, USER_LINE } from "./server-process.mjs";
import { myDocumentsLine } from "./own-workspace.mjs";

// gallery open [<file>] (./usage.mjs): the shared Gallery server, found or started (server-process.mjs: detached, so that it runs on
// after this command, its output in <data>/logs/server.log), and the default browser opened at the workbench (--no-browser, or
// GALLERY_NO_BROWSER=1, opens none: browser-open.mjs); with a file, at that file (./gallery-file.mjs openGalleryFile: any file
// Gallery shows, by its path or its folder's address). Waits until the server answers, then prints where 我的文档 is, a line on the
// server only when it is news (started now, an older one replaced, another port than the last command found: this command is done
// and the server runs on, nothing to wait for), the address to give the user, and last whether the browser was opened. Exits 1 when
// no server answers, or when the announced server takes the request and gives no answer (it is never started twice). A word that
// names no file (a slug, an old workspace's address) is refused in one line (./arguments.mjs slugRefusal), exit 1.
// --json (the desktop app's main process reads it): one line of JSON on stdout and
// nothing else, { ok: true, address, port, pid, keeper, version, distribution, kind, started, replaced, movedFrom, data, browser }
// (./server-process.mjs openFacts), or { ok: false, reason, message } with exit 1 (docs/internals.md "gallery open --json").

/**
 * gallery open <file> --present (5a-C2; ./gallery-file.mjs openGalleryFile asks it once it has the addresses): a Gallery document's
 * address to give the user with ?present before the #, as a workspace's document's below (the workbench shows it in 演示视图 once it
 * has opened it: features/present/Presentation.tsx, the folder runtime's ?present page, 5a-B). Any other file has no 演示视图 (a
 * Markdown file, a data file, a plain page, an old layout's document): a 提示 line says so, and it opens as it would without.
 * `lines`: the addresses, the user's last, changed in place.
 */
export function presented(lines, doc, file, say = console.log) {
  if (doc?.format === "gallery-html") lines[lines.length - 1] = lines.at(-1).replace("/#", "/?present#");
  else say(`提示：演示视图只给 Gallery 文档（.html）：${file} 不是 Gallery 文档，照常打开了（去掉 --present 是一样的）。`);
}

// Whether `word` (a command line's) is the path of a file there (a word a slug once was is none: no file by that name), never an
// old document's source (doc.html with doc.json beside it, in an old workspace: ./arguments.mjs oldLayoutSource), which is migrated
// first as before A3 (slugRefusal says so).
const existingFile = async (word) => {
  if (typeof word !== "string" || !word.trim()) return false;
  const bare = word.trim().replace(/^["'](.*)["']$/, "$1");
  const { stat } = await import("node:fs/promises");
  return (await stat(bare).then((found) => found.isFile(), () => false)) && !oldLayoutSource(bare);
};

export async function run(argv) {
  // Any file Gallery shows (a Gallery document's .html, a Markdown file, a CSV, a JSONL, a plain page; a .txt, .json, .yaml since
  // MF-16c), by its path (3d), taken in on the spot (its folder's runtime locates it, a file in no folder is opened by itself).
  // A3: a file there by its path of no extension Gallery names (a LICENSE, an .env): opened as any (the server sniffs it, Q8).
  // A9: a place asked for (--line, --heading, --block: ./locate.mjs) is the file's, its value no file's word; a file that is not there
  // all the same goes the file's way, which says so.
  // X5: --cell 销售!B12 is an Excel workbook's place.
  const placed = argv.some((each) => /^--(?:line|heading|block|cell)(?:=|$)/.test(each));
  const word = argv.find((each, at) => !each.startsWith("-") && !/^--(?:line|heading|block|cell)$/.test(argv[at - 1] ?? ""));
  // The files' modules (nearly the whole server's) are loaded once a word is there to be a file: gallery open alone, which every cold
  // start of the desktop app runs first, needs none of them (tests/unit/start-modules.mjs).
  if (word) {
    const { namesFile } = await import("./markdown-docs.mjs");
    if (placed || namesFile(word) || (await existingFile(word))) return (await import("./gallery-file.mjs")).openGalleryFile(argv);
  }
  if (placed) throw new UsageError("--line, --heading, --block and --cell place a file: gallery open <file> --line 40 (an Excel workbook: gallery open <file.xlsx> --cell 销售!B12).");
  const { positional, options, values } = commandArguments({ options: ["--no-browser", "--present", "--json"], values: ["--settings"], argv });
  const settings = values.get("--settings");
  if (settings && settings !== "extensions") throw new UsageError("--settings accepts extensions.");
  if (settings && positional.length) throw new UsageError("Use --settings without a document name.");
  if (options.has("--present") && settings) throw new UsageError("--present and --settings are two places: give one.");
  if (options.has("--present") && positional.length === 0) throw new UsageError("--present shows a document: name it, gallery open <file.html> --present.");
  if (positional.length > 1) throw new UsageError("Name one document at most.");
  if (positional.length) throw new RetiredError(slugRefusal(positional[0]));
  const json = options.has("--json");
  if (!json) console.log(myDocumentsLine());
  // The command as run, --no-browser kept, for what serverFor says to run again when it finds no server.
  const result = await serverFor({ command: `gallery open${options.has("--no-browser") ? " --no-browser" : ""}` });
  if (json) {
    if (!result.ok) return openFailed(result.reason, result.message);
    const facts = await openFacts(result);
    if (settings) facts.address += "#settings/extensions";
    console.log(JSON.stringify({ ...facts, browser: await browserOpened(facts.address, options) }));
    return;
  }
  if (!result.ok) {
    console.error(`问题：${result.message}`);
    process.exit(1);
  }
  const news = serverLine(result); // only when there is news: a server started, replaced, or on another port
  const lines = [...(news ? [news] : []), `${USER_LINE}${addressOf(result.port)}`];
  if (settings) {
    const address = new URL(lines.at(-1).slice(USER_LINE.length));
    address.hash = "settings/extensions";
    lines[lines.length - 1] = USER_LINE + address.href;
  }
  for (const line of lines) console.log(line);
  console.log(await browserLine(lines, options));
}
