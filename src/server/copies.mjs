import { performUpdate } from "../cli/update.mjs";
import { copiesHere } from "../cli/update-target.mjs";
import { distribution as here } from "../shared/paths.mjs";
import { galleryVersion } from "../shared/preview-server.mjs";
import { servedDistribution } from "./update-check.mjs";

// GET and POST /__gallery/copies (src/server/projects.mjs): how the Gallery copies of this computer stand (the desktop app, npm's
// global command, the Agents' skills), and 设置 › 关于 Gallery's 一键同步, which brings them to one version (docs/workbench.md
// "Install Skill and Check for updates", docs/internals.md "GET and POST /__gallery/copies"). What is looked for and what is done
// are gallery update's own (../cli/update-target.mjs copiesHere, ../cli/update.mjs performUpdate with `copies`: no release looked
// up, the desktop app never opened or updated from here). Here: one run at a time for all windows, its state and how it ended.

/** The answer's shape version: a field is only ever added. */
export const COPIES_VERSION = 1;

/** The Galleries that keep the computer's copies: installed ones. npx's is a temporary copy, a checkout is work in progress. */
const KEEPS = new Set(["desktop", "npm"]);
const REFUSED = { npx: "用 npx 运行的 Gallery 不改这台电脑上装好的", dev: "从源码运行的 Gallery 不改这台电脑上装好的" };

/**
 * The copies as one server answers them (`read`, `update`: the two functions above, the tests' own in their place): { status(),
 * sync() }.
 * status(): { ok, copies (COPIES_VERSION), distribution, changes (whether this Gallery brings them level at all: false from npx and a
 * checkout, which find nothing), running, desktop, npm, behind, newest, skills, left (copiesHere; while a run is on, what stood as it
 * began: npm takes its package away before the new one is there), last: null or how the last run of this server ended: { at, ok, npm:
 * null or { ok, action, version, to, code?, command? }, skills: null or { updated, pending } (folders) and kept (those updated whose
 * old folder held the user's own files: [{ folder, kept }], where it is now) } }. After a restart nothing is remembered: the files are
 * read again and say what is true.
 * sync(): [status, answer] of the POST: 202 and the status, a run begun or the one that is on joined; 409 where `changes` is false.
 */
export function createCopies({ version = galleryVersion, env = process.env, read = copiesHere, update = performUpdate, logger = null } = {}) {
  let run = null;
  let last = null;
  // A checkout that a test has answer as an installed Gallery (GALLERY_TEST_DISTRIBUTION) still changes nothing unless the test
  // keeps it to a home of its own.
  const from = () => (here === "dev" && !env.GALLERY_INSTALLS_HOME ? here : servedDistribution(env));
  const look = (distribution) => read({ version, from: KEEPS.has(distribution) ? distribution : "dev", env });
  const status = () => {
    const distribution = from();
    return { ok: true, copies: COPIES_VERSION, distribution, changes: KEEPS.has(distribution), running: Boolean(run), ...(run?.found ?? look(distribution)), last };
  };
  const ended = ({ ok, npm = null, skills = null }) => ({ at: Date.now(), ok, npm, skills: skills && { updated: skills.updated, pending: skills.pending, kept: skills.kept ?? [] } });
  return {
    status,
    sync() {
      const distribution = from();
      if (!KEEPS.has(distribution)) return [409, { ok: false, reason: distribution, message: REFUSED[distribution] }];
      if (!run) {
        run = { found: look(distribution) };
        last = null;
        // Never waited for by a request: npm may take a minute or more.
        void Promise.resolve().then(() => update({ version, from: distribution, copies: true, env })).catch((error) => {
          logger?.warn?.(`[gallery] bringing the copies to one version: ${error.message}`);
          return { ok: false };
        }).then((result) => {
          last = ended(result);
          run = null;
        });
      }
      return [202, status()];
    },
  };
}
