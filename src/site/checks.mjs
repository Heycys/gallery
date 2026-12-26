// What the site's build asks of src/ before it trusts a stand-in for a part of it (src/site/build.mjs). Each stops the build, saying what to do.
import fs from "node:fs";
import path from "node:path";

const here = import.meta.dirname;
const root = path.resolve(here, "..", "..");

/** The modules of src/ another stands in for on the site (src/site/instead/). */
export const INSTEAD = {
  "src/server/registry-store.mjs": "registry-store.mjs",
  "src/server/search-base.mjs": "search-base.mjs",
};
/** The thread modules the site runs, each made a function in the server's own thread (src/site/browser/start.mjs starts them by name). */
export const WORKERS = ["src/formats/markdown/markdown-worker.mjs", "src/server/search-worker.mjs", "src/formats/web-html/web-parse.mjs", "src/server/long-text-worker.mjs", "src/server/text-kinds/yaml-outline-worker.mjs", "src/server/sheet-worker.mjs", "src/transfer/worker.mjs"];
/** The thread modules src/ has and the site has not, with why it never asks for them. */
export const NOT_HERE = {
  "src/server/watch-worker.mjs": "how Windows watches folders; the site's server is told it runs on a Mac",
  "src/server/mention-worker.mjs": "which notes name a renamed one, asked in a folder of 300 and more (FEWEST, src/server/mention-index.mjs): the samples have a few, and where the thread is not to be had every note is read",
};

/** The width up to which the workbench puts its sidebar away, and the site's: a window in a page is smaller than a browser's (./browser/shim.mjs). */
export const NARROW = ["(max-width: 768px)", "(max-width: 600px)"];
export function narrowAsKnown() {
  for (const name of ["src/workbench/app/state/sidebar.ts", "src/workbench/app/early/start.ts"]) if (!fs.readFileSync(path.join(root, name), "utf8").includes(`matchMedia('${NARROW[0]}')`)) throw new Error(`${name} no longer asks matchMedia('${NARROW[0]}') whether the sidebar has room: NARROW, src/site/checks.mjs`);
}

/** Every module of src/ among `inputs` (the bundles') that starts a thread starts one the site knows. */
export function threadsAsked(inputs) {
  const known = new Set([...WORKERS, ...Object.keys(NOT_HERE)]);
  for (const name of WORKERS) if (!fs.existsSync(path.join(root, name))) throw new Error(`${name} is gone: take it out of WORKERS (src/site/checks.mjs) and of src/site/browser/start.mjs`);
  const started = fs.readFileSync(path.join(here, "browser", "start.mjs"), "utf8");
  for (const name of WORKERS) if (!started.includes(`"${path.basename(name)}"`)) throw new Error(`${name} is not started in src/site/browser/start.mjs`);
  const unknown = [];
  for (const file of inputs.filter((name) => name.startsWith("src/") && !name.startsWith("src/site/"))) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    if (!/from "node:worker_threads"/.test(text) || !/import \{[^}]*\bWorker\b[^}]*\} from "node:worker_threads"/.test(text)) continue;
    const asked = [...text.matchAll(/new URL\("(\.[^"]+\.mjs)", import\.meta\.url\)/g)].map(([, name]) => path.posix.join(path.posix.dirname(file), name));
    if (!asked.length) unknown.push(`${file} starts a thread whose module this build cannot read (written as new URL("./….mjs", import.meta.url) everywhere else)`);
    for (const name of asked) if (!known.has(name)) unknown.push(`${file} starts ${name}`);
  }
  if (unknown.length) throw new Error(`a thread module the site does not know:\n  ${unknown.join("\n  ")}\nput it in WORKERS and in src/site/browser/start.mjs, or in NOT_HERE with why the site never asks for it (src/site/checks.mjs)`);
}

/** Each stand-in of src/site/instead/ gives the names the module it stands for gives, and its store the same methods. */
export async function compareStandIns(instead) {
  const scratch = fs.mkdtempSync(path.join(process.env.GALLERY_SITE_TEMP ?? (await import("node:os")).tmpdir(), "gallery-site-"));
  const quiet = { log() {}, warn() {}, error() {}, info() {} };
  try {
    for (const [file, name] of Object.entries(instead)) {
      const [real, ours] = await Promise.all([import(new URL(`../../${file}`, import.meta.url)), import(new URL(`./instead/${name}`, import.meta.url))]);
      const differ = (what, a, b) => { const missing = a.filter((each) => !b.includes(each)); if (missing.length) throw new Error(`src/site/instead/${name} has not ${what} ${missing.join(", ")}, which ${file} has now`); };
      differ("the export", Object.keys(real), Object.keys(ours));
      for (const [each, value] of Object.entries(real)) if (typeof value === "number" && value !== ours[each]) throw new Error(`src/site/instead/${name}: ${each} is ${ours[each]}, in ${file} ${value}`);
      const open = file.endsWith("registry-store.mjs") ? (module) => module.openRegistryStoreSync({ data: scratch, logger: quiet }) : (module) => module.openSearchBase(path.join(scratch, "words.db"));
      const [theirs, mine] = [open(real), open(ours)];
      try { differ("the store's", Object.keys(theirs), Object.keys(mine)); } finally { await theirs.close(); await mine.close(); }
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
