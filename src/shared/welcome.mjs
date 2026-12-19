import { hintOf, writeHints } from "./pages.mjs";

// The welcome tour (入门引导, 0.5.0; docs/workbench.md "The welcome tour"): the centered card of four slides the workbench shows
// once on a machine, the first time a workbench of 0.5.0 or later opens there, for a new install and an upgrade alike. That it
// was seen is kept in hints.json of the data folder (layoutOf's hints: the notes the reader closed, the writing preferences' and
// the custom pages' first-open notes beside it; never settings.json, whose writes wake every page's watcher), under `welcomeTour`:
// { version, at } (the tour's version seen, when: an ISO time), so that the web page and the desktop app of one machine, which
// share the data folder, show it once between them. A later release shows a new tour by raising WELCOME_TOUR. The workbench asks
// GET /__gallery/workspace/welcome and, once the card is closed in any way, POST welcome (src/workbench/service.mjs).
// GALLERY_NO_WELCOME (set, not "", "0" or "false") keeps it from showing: the tests, which set it wherever they set
// GALLERY_NO_DEFAULT_HOME; the tour's own scenario starts the server without it. A sandbox never shows it either.

/** The tour's version: raise it when a release has a new tour every machine should see once. */
export const WELCOME_TOUR = 1;
/** The environment variable that keeps the tour from showing. */
export const NO_WELCOME = "GALLERY_NO_WELCOME";
/** The key of the mark in hints.json. */
export const WELCOME_HINT = "welcomeTour";

/** Whether `env` says to show no tour (NO_WELCOME set, not to "", "0" or "false"). */
export const welcomeOff = (env = process.env) => !["", "0", "false", undefined].includes(env[NO_WELCOME]);

/** The version of the tour seen on this machine (`root`: the root layoutOf names the data folder's places by), 0 for none. */
export function welcomeSeen(root) {
  const mark = hintOf(root, WELCOME_HINT);
  const version = mark && typeof mark === "object" && !Array.isArray(mark) ? mark.version : null;
  return Number.isInteger(version) && version > 0 ? version : 0;
}

/** Whether the workbench shows the tour as it opens: not off (`env`, `sandbox`), and a version newer than the one seen. */
export const welcomeDue = (root, { env = process.env, sandbox = null } = {}) => !welcomeOff(env) && !sandbox && welcomeSeen(root) < WELCOME_TOUR;

/**
 * The tour marked seen: `version` (the one the workbench showed; WELCOME_TOUR when none, or one out of range), never lower than
 * the mark already there, `at` an ISO time; hints.json's other notes kept. Resolves to the version marked.
 */
export async function markWelcomeSeen(root, { version = WELCOME_TOUR, at = new Date().toISOString() } = {}) {
  const shown = Number.isInteger(version) && version > 0 && version <= WELCOME_TOUR ? version : WELCOME_TOUR;
  const marked = Math.max(shown, welcomeSeen(root));
  await writeHints(root, { [WELCOME_HINT]: { version: marked, at } });
  return marked;
}
