import { mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGENT_VARIABLES } from "../../src/cli/agent-skill.mjs";
// A test's own temporary folder taken away as its process ends, a failed assertion or process.exit too
// (`const temporary = removedAtExit(await fs.mkdtemp(…))`, ../sweep-temp.mjs).
export { removedAtExit } from "../sweep-temp.mjs";

// Imported first by every unit test file that reaches src/shared/paths.mjs or src/shared/gallery-paths.mjs, so that the
// environment below is set before anything computes its paths, and a file run alone (node tests/unit/model.mjs) never reads or
// writes the user's own: their data folder (%LOCALAPPDATA%\gallery: the registries, every folder's and document's state), their
// asset folder (~/.gallery), their 我的文档 (~/Documents/Gallery) or their recycle bin. Every child a test starts inherits it.
// No server or command a unit test starts makes a default home page (src/editor/home-page.mjs): the tests of the home page ask
// for one.
process.env.GALLERY_NO_DEFAULT_HOME ||= "1";
// No welcome tour on a workbench a test opens (src/shared/welcome.mjs).
process.env.GALLERY_NO_WELCOME ||= "1";
// No process a unit test starts keeps Node's compile cache: Vite and tsc call module.enableCompileCache(), which keeps one in
// os.tmpdir()/node-compile-cache and never takes any of it away (every Vite an entry of about 14 MB: docs/testing.md
// "Temporary folders").
process.env.NODE_DISABLE_COMPILE_CACHE ||= "1";
// Nor installs Gallery's own block packs (src/shared/block-packs.mjs installOfficialPacks): the tests of
// the packs ask for them (tests/unit/block-packs.mjs).
process.env.GALLERY_NO_PACKS ||= "1";
// No program of the system is started: no browser, and no file manager or external editor for a 在文件夹中显示 or 在外部编辑器中打开
// a test asks of a server (src/workbench/reveal.mjs: GALLERY_NO_BROWSER alone no longer holds those back). The tests of what would
// start say their own env (tests/unit/reveal.mjs, external-editor.mjs).
process.env.GALLERY_NO_SYSTEM_OPEN ||= "1";
// No command a test runs is an Agent's, whoever runs the tests: an Agent without the skill has a line of its own on stderr
// (src/cli/agent-skill.mjs; tests/unit/agent-skill.mjs sets the variables it asks for).
for (const name of Object.values(AGENT_VARIABLES).flat()) delete process.env[name];
// 发送给 Agent's tools are the fake one alone (src/server/agents/providers.mjs): no test reaches the user's own Codex or Claude Code.
process.env.GALLERY_AGENTS ||= "fake";
// The data folder (src/shared/gallery-paths.mjs dataDirectory: the registries of folders and files, what Gallery keeps of each
// document, the server's announcement), which every command and server writes, is a folder of the tests' in the system's
// temporary folder: one for each test file run (its children inherit it), taken away when it ends, so that one test file's
// folders never show in another's sidebar.
if (!process.env.GALLERY_DATA_DIR) {
  const data = path.join(os.tmpdir(), "gallery-unit-data", `${process.pid}-${Date.now().toString(36)}`);
  process.env.GALLERY_DATA_DIR = data;
  // Its parent made here: a test makes folders beside it (mkdtemp of GALLERY_DATA_DIR + "-extensions-"), and each test file
  // runs in a temporary folder of its own now (tests/sweep-temp.mjs runTempEnv), in which no other test made it first.
  mkdirSync(path.dirname(data), { recursive: true });
  process.on("exit", () => {
    try {
      rmSync(data, { recursive: true, force: true });
    } catch {}
  });
}
// What is installed on this machine (src/cli/skill-record.mjs installsHome: the desktop app, npm's gallery and npm itself, the
// Gallery skills in the agents' homes) is looked for in a home of the test's alone: no gallery --version, update, skill or doctor a
// test runs finds the user's.
process.env.GALLERY_INSTALLS_HOME ||= path.join(process.env.GALLERY_DATA_DIR, "installs");
// 我的文档 (the default folder, src/server/default-folder.mjs) is a folder of the same temporary data folder's.
process.env.GALLERY_DEFAULT_WORKSPACE ||= path.join(process.env.GALLERY_DATA_DIR, "default-folder");
// The user's Gallery assets (src/shared/gallery-paths.mjs assetsDirectory: ~/.gallery) are a folder of the same temporary
// data folder's, never the user's own.
process.env.GALLERY_ASSETS_DIR ||= path.join(process.env.GALLERY_DATA_DIR, "assets");
// What Gallery deletes goes to the system's recycle bin (src/server/system-trash.mjs, 3p): never the user's real one in a test,
// a folder of the same temporary data folder's instead (a bin of that folder: GALLERY_SYSTEM_TRASH), on the volume the tests'
// folders are on (os.tmpdir()'s); a test of the bin's absence sets "off".
process.env.GALLERY_SYSTEM_TRASH ||= path.join(process.env.GALLERY_DATA_DIR, "system-trash");
// The words Gallery writes into files (a new document's starter section and description, the home page's
// title…) follow the system's language (src/shared/file-language.mjs): the tests read them in Chinese on any
// machine, and the tests of the English side say GALLERY_LANGUAGE=en themselves.
process.env.GALLERY_LANGUAGE = "zh";
