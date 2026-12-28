import assert from "node:assert/strict";
import { commandArguments, slugRefusal, UsageError, usageFailureText } from "../../../src/cli/arguments.mjs";
import { readCommandLine } from "../../../src/cli/gallery.mjs";
import { COMMANDS, OVERVIEW, RETIRED, RETIRED_NEXT, TRY_SYNOPSIS, USAGE, WORKSPACE_RETIRED, helpText } from "../../../src/cli/usage.mjs";

// Run by tests/unit/cli.mjs, in a process of its own: the command line read in this process (the dispatcher, the usage of
// each command), and, when it has run, the help it read as JSON on the last line of its output, for the caller's checks of
// what each command prints.
// The dispatcher: --version, help, a command's --help; --workspace anywhere before "--" and the commands of the old
// workspaces (gallery init, workspaces, link, copy, column, trash) retired, one line, exit 1; mistakes with the usage
// they are said with.
assert.deepEqual(readCommandLine(["--version"]), { version: true });
assert.deepEqual(readCommandLine([]), { help: OVERVIEW });
assert.deepEqual(readCommandLine(["help", "qa"]), { help: USAGE.qa });
assert.deepEqual(readCommandLine(["export", "a", "-h"]), { help: USAGE.export });
assert.deepEqual(readCommandLine(["--workspace", "w", "check", "a"]), { retired: WORKSPACE_RETIRED }, "--workspace: retired wherever it stands");
assert.deepEqual(readCommandLine(["new", "a", "--workspace=w"]), { retired: WORKSPACE_RETIRED }, "--workspace=<dir> too");
assert.deepEqual(readCommandLine(["new", "a", "--", "--workspace", "x"]), { command: "new", argv: ["a", "--", "--workspace", "x"] }, "after -- every argument is the command's, even one that reads like --workspace");
assert.deepEqual(readCommandLine(["init", "here", "--from", "old"]), { retired: `${RETIRED.init}${RETIRED_NEXT}` }, "init is gone with the old workspaces");
assert.deepEqual(readCommandLine(["move", "a", "b"]), { command: "move", argv: ["a", "b"] }, "a file's now (0.5.5), no place in the old outline");
// gallery component is gallery block's other name: the same command, its usage the same.
assert.deepEqual(readCommandLine(["component", "list"]), { command: "block", argv: ["list"] });
// A command with subcommands says a line for each (gallery help block), or one in full (tests/unit/cli-pages-blocks.mjs); USAGE.block is the whole of it.
assert.deepEqual(readCommandLine(["help", "component"]), { help: helpText("block").text });
assert.deepEqual(readCommandLine(["component", "add", "--help"]), { help: helpText("block", "add").text });
assert.ok(!COMMANDS.includes("component") && COMMANDS.includes("block") && USAGE.block.includes("gallery component … is another name for gallery block …"), "help names the one, and says the other");
for (const [argv, error] of [
  [["bogus"], `No such command: bogus (${COMMANDS.join(", ")}).`],
  [["--tiles"], "Unknown option: --tiles (the command comes first: gallery <command> [options])."],
  [["help", "bogus"], `No such command: bogus (${COMMANDS.join(", ")}).`],
  [["--version", "x"], "--version takes nothing else."],
]) assert.equal(readCommandLine(argv).error, error, argv.join(" "));
// A command's options and a document named by no file Gallery shows (slugRefusal, no workspace left to keep a name for itself).
assert.deepEqual(commandArguments({ options: ["--tiles"], values: ["--blocks"], argv: ["a", "--blocks=x,y", "--tiles", "--", "--b"] }), { positional: ["a", "--b"], options: new Set(["--tiles"]), values: new Map([["--blocks", "x,y"]]) });
assert.deepEqual(commandArguments({ values: ["--blocks"], argv: ["--blocks", "x", "a"] }).values.get("--blocks"), "x");
assert.throws(() => commandArguments({ values: ["--blocks"], argv: ["--blocks", "--tiles"] }), (error) => error instanceof UsageError && error.message === "--blocks takes a value");
assert.throws(() => commandArguments({ argv: ["-x"] }), /Unknown option: -x/);
assert.match(slugRefusal("exports"), /0\.5\.0 起文档用文件的路径指明/, "a word naming no file: refused, not a slug any more");
assert.match(slugRefusal(undefined, { none: true }), /0\.5\.0 起没有“全部文档”和 slug 了/, "none named: no \"every document\"");
assert.equal(usageFailureText(USAGE.qa, "x"), `x\n${USAGE.qa.split("\n")[0]}   (gallery qa --help says more)`);
assert.equal(usageFailureText("Usage: npm run skill:package", "x"), "x\nUsage: npm run skill:package   (npm run skill:package -- --help says more)");
for (const command of COMMANDS) assert.ok(USAGE[command].startsWith(`Usage: gallery ${command}`), `${command}'s usage`);
// --brief: the usage lines alone. The overview of block and page, a line for each subcommand, is the same with it.
for (const name of COMMANDS) {
  const compact = readCommandLine(["help", name, "--brief"]).help;
  const full = readCommandLine(["help", name]).help;
  assert.ok(compact && full.startsWith(compact), name);
  if (name === "block" || name === "page") assert.equal(compact, full);
  else assert.ok(compact.length < full.length && compact.split("\n").slice(1).every((line) => /^\s/.test(line)), name);
}
assert.match(readCommandLine(["help", "read", "--brief"]).help, /--rows/);
assert.match(readCommandLine(["help", "export", "--brief"]).help, /--out/);
assert.match(readCommandLine(["help", "set", "--brief"]).help, /--wide-databases/);
assert.equal(readCommandLine(["help", "block", "try", "--brief"]).help, TRY_SYNOPSIS);
assert.ok(readCommandLine(["help", "page", "not-a-command", "--brief"]).error);
assert.deepEqual(readCommandLine(["read", "--help", "--brief"]), readCommandLine(["help", "read", "--brief"]), "--help --brief is the same");
// gallery block's usage says what check prints and writes: the note on pinyin by the rule it
// goes by, the way back line and its notes, and every picture it leaves (component-look.mjs), the
// overviews first, as the Pictures line names them.
{
  const component = USAGE.block.replace(/\s+/g, " ");
  for (const said of ["a note on a Chinese name no word of its words spells whole in pinyin, a syllable a character", "a way back line: what the component's example wrote", "a note on a write that lays a part out anew", "listens for dragover and not for dragenter", "overview-light.png and overview-dark.png, the three widths of a theme side by side", "each at 360, 736 and 1024px wide, light and dark", "edit-1024-light.png and edit-360-light.png, as the editing page draws it"]) {
    assert.ok(component.includes(said), `gallery block's usage says ${said}`);
  }
  assert.ok(!component.includes("spell in no pinyin"), "gallery block's usage says the pinyin rule check goes by");
  // check --documents: each document's instances, run as the example is, no document written.
  assert.ok(USAGE.block.includes("gallery block check <id> [--documents]"), "gallery block's usage gives check --documents");
  for (const said of ["--documents adds a section for each Gallery document (one .html) of the folders in the sidebar that holds instances of it", "each problem at its line of the document's file (周报.html:15)", "It writes no document."]) assert.ok(component.includes(said), `gallery block's usage says of check --documents ${said}`);
  // And try: its gestures, --then and --steps, the scratch copy it is made on, what it prints of each
  // write (its lines) and of the undos, the fresh page, the picture to open, and its exit codes. The
  // document named <file.html>, by its path or its folder's address; an instance in another's slot one of them.
  for (const form of ["--press <selector> [--then <key>] [--keep]", "--drag <selector> --to <selector> [--then <key>] [--keep]", "--key <selector> <key> [--then <key>] [--keep]", "--type <selector> <words> [--replace] [--then <key>] [--keep]", "--select <selector> <value> [--then <key>] [--keep]", "--steps <file> [--keep]"]) assert.ok(USAGE.block.includes(`gallery block try <file.html> [<instance id>] ${form}`), `gallery block's usage gives try ${form}`);
  assert.ok(!USAGE.block.includes("<doc>") && !OVERVIEW.includes("<doc>"), "try names its document <file.html>");
  for (const said of ["It makes it on a scratch copy of the document (in a temporary folder of its own, the document's assets/ copied beside it, gone at the end, whatever came of it): the file is not written", "--keep makes it on the document itself and leaves what it wrote", "the copy's page alone, editable", "<file.html> names the document, a Gallery document (one .html), by its path or its folder's address", "ASCII key by key and the rest through an input method, composed then committed", "an option of a <select>, by its value or its words", "--then <key> presses a key after it where the focus is", "--steps <file> makes several, one after another in one page: a JSON list of steps", "An instance in another's slot is one of them", "then those lines (- and +)", "Wrote: nothing of a step that wrote nothing", "the focus taken off a field of the instance first (a field that writes as it loses the focus writes then), and Ctrl+Z pressed once for each write the page took, the last first (each context.edit is an undo step of its own: a step that wrote twice takes two)", "write nothing as it opens (its file the same once it has come to edit)", "what it shows otherwise that is none of what the steps wrote (a filter or a tab chosen, an editor left open, words typed and not committed: what the page showed and never wrote) is a note", "Then it opens what the steps wrote in a fresh page", "qa/try/<file id>/after.png of Gallery's data folder", "open it when you want to see it", "Exits 1 when no step wrote anything", "shows what the steps wrote otherwise than the page did after them (fresh.png pictures it)", "one found at a step after others were made is said after what those wrote, which with --keep stays in the file", "a drag that ends on what it drags", "an option a <select> has not, a steps file that does not read"]) {
    assert.ok(component.includes(said), `gallery block's usage says of try ${said}`);
  }
  // The overview names page try (a custom page's slug): gallery block try is for a document, its own line not in the shorter overview.
  assert.ok(OVERVIEW.includes("gallery page try <slug> <card id> --press <sel>"), "help names the gestures' command");
  // A mistake in a command line of try is said with try's lines of the usage.
  assert.equal(TRY_SYNOPSIS, ["Usage: gallery block try <file.html> [<instance id>] --press <selector> [--then <key>] [--keep]", "       gallery block try <file.html> [<instance id>] --drag <selector> --to <selector> [--then <key>] [--keep]", "       gallery block try <file.html> [<instance id>] --key <selector> <key> [--then <key>] [--keep]", "       gallery block try <file.html> [<instance id>] --type <selector> <words> [--replace] [--then <key>] [--keep]", "       gallery block try <file.html> [<instance id>] --select <selector> <value> [--then <key>] [--keep]", "       gallery block try <file.html> [<instance id>] --steps <file> [--keep]"].join("\n"));
  assert.equal(usageFailureText(USAGE.block, "x", TRY_SYNOPSIS), `x\n${TRY_SYNOPSIS}   (gallery block --help says more)`);
}
// gallery qa stays a command but is no step of the flow (0.4.3: gallery check is the whole ending), so the overview leaves it out.
assert.ok(COMMANDS.every((command) => command === "qa" || OVERVIEW.includes(`gallery ${command}`)), "help names every command but qa (retired in favor of check)");

// What the caller checks of each command's help: this process's table and usage, as JSON on the last line.
process.stdout.write(`
${JSON.stringify({ COMMANDS, OVERVIEW, USAGE })}
`);
