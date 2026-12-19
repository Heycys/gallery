import "../own-temp.mjs"; // the run's own temporary folder (and each --shards run's inside it), taken away as it ends: first, before anything reads os.tmpdir()
import "../unit/workspace-env.mjs"; // the tests' temporary data and asset folders (nothing of the user's is read or written)
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createStudio } from "./harness.mjs";
import { cleanFixture, scenarios as everyScenario } from "./scenarios.mjs";
import { harnessProbeScenarios } from "./scenarios/harness-probe.mjs";
import { UsageError, parseArguments, recordTimes, runSharded } from "./shards.mjs";
import { sweepStaleTemp } from "../sweep-temp.mjs";

// Real-browser regression tests of the live preview and its editor, for maintainers (this
// directory is not in the release package). See docs/testing.md.
//
//   npm run test:browser                 every scenario
//   npm run test:browser -- save merge   the scenarios whose names are given
//   node tests/browser/run.mjs --shards 4 [--retry] [names]
//                                        the same scenarios in 4 runs at once (shards.mjs): each with ports and
//                                        a Vite cache of its own, balanced by the last time of each scenario,
//                                        then each run's summary, the failures, and with --retry the failed
//                                        ones once more, saying which passed only then
//
// Ends with the elapsed time (split into the studio's start, the scenarios and its stop) and the ten
// slowest scenarios (each one's time includes the reset of the studio before it), for planning a gate;
// every run keeps each scenario's time in node_modules/.cache/scenario-times.json, which --shards balances by.
//
// Every scenario runs in the one studio (harness.mjs, docs/testing.md "The folder studio"): a plain folder registered as 我的文档.
//
// GALLERY_TEST_SERVER_LOG=<folder>: a scenario that failed has what the studio's server printed while it ran (its warnings:
// a data file's write refused, a commit's) written to <folder>/<scenario>-<time>.log, the path said after its checks.
//
// Needs an installed Chrome or Edge (GALLERY_BROWSER=<path to its executable> picks one).

sweepStaleTemp(); // what earlier runs left in the system's temporary folder (browser profiles and run folders of killed runs)

// GALLERY_TEST_HARNESS_PROBE=1: the probes of the runner (scenarios/harness-probe.mjs, scenarios that break the studio on purpose)
// in the table too, before the others (a run goes by the table's order: a probe named is run first, the scenarios named with it
// after it), for a run and for --shards alike (its runs inherit the variable); never otherwise.
const scenarios = process.env.GALLERY_TEST_HARNESS_PROBE === "1" ? { ...harnessProbeScenarios, ...everyScenario } : everyScenario;

let parsed;
try {
  parsed = parseArguments(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  console.error(error.message);
  process.exit(2);
}
const only = parsed.names;
const unknown = only.filter((name) => !(name in scenarios));
if (unknown.length > 0) {
  console.error(`Unknown scenario: ${unknown.join(", ")}\nScenarios: ${Object.keys(scenarios).join(", ")}`);
  process.exit(2);
}
if (parsed.shards !== null) {
  const all = Object.keys(scenarios);
  try {
    process.exit(await runSharded({ names: only.length > 0 ? all.filter((name) => only.includes(name)) : all, all, shards: parsed.shards, retry: parsed.retry, entry: fileURLToPath(import.meta.url) }));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(error.message);
    process.exit(2);
  }
}

const started = Date.now();
let studio;
try {
  studio = await createStudio();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const ready = Date.now();
console.log(`Browser: ${studio.browser}`);
let failures = 0;
const stackOf = (error, lines = 4) => String(error?.stack ?? error).split("\n").slice(0, lines).join("\n    ");
const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;
// A promise a scenario left behind that rejects later (a reload it did not wait for, its frame gone under it): a failure said
// under the scenario running then, never the end of the run with the scenarios after it unrun.
process.on("unhandledRejection", (error) => {
  failures++;
  console.log(`  FAIL a promise left rejecting: ${stackOf(error)}`);
});
// An error of puppeteer's thrown where no promise holds it (its handlers, when a browser or a target goes under them): the same,
// a failure under the scenario running then. Any other error thrown so is the runner's own fault and ends the run as Node ends it.
const PUPPETEER_THROWN = new Set(["TargetCloseError", "ProtocolError", "ConnectionClosedError"]);
process.on("uncaughtException", (error) => {
  if (!PUPPETEER_THROWN.has(error?.name)) {
    console.error(error?.stack ?? error);
    process.exit(1);
  }
  failures++;
  console.log(`  FAIL an error left thrown: ${stackOf(error)}`);
});
// A scenario the studio could not start (begin threw: its browser started again and still no page, the reset refused) fails
// alone, `FAIL stopped before it began`, and the run goes on. After BEGIN_TRIES of them in a row the studio counts as broken: each
// scenario left is said with `FAIL not run`, and the summary comes as ever, so that a launcher (shards.mjs) reads every scenario
// by its own lines, never as failed by a summary missing.
const BEGIN_TRIES = 3;
let unstarted = 0;
const notBegun = []; // [name, why]
const notRun = [];
const restarts = []; // the studio's browser started again: [the scenario before, the one starting then, why]
let previous = null;
let ran = 0;
const durations = [];
let scenariosEnded = 0;
try {
  const chosen = Object.entries(scenarios).filter(([name]) => only.length === 0 || only.includes(name));
  for (const [name, scenario] of chosen) {
    console.log(`# ${name}`); // (shards.mjs reads this line as it is)
    ran++;
    if (unstarted >= BEGIN_TRIES) {
      failures++;
      notRun.push(name);
      console.log(`  FAIL not run: the studio could not start a scenario ${BEGIN_TRIES} times in a row`);
      continue;
    }
    const began = Date.now();
    const mark = studio.serverMark();
    const restartsBefore = studio.restarts.length;
    let t;
    try {
      t = await studio.begin({ ids: !cleanFixture.has(name) });
      unstarted = 0;
    } catch (error) {
      unstarted++;
      failures++;
      notBegun.push([name, String(error?.message ?? error).split("\n")[0]]);
      console.log(`  FAIL stopped before it began: ${stackOf(error)}`);
      // (No time kept: the next --shards would weigh the scenario by how long its start took to fail.)
      console.log(`  (${seconds(Date.now() - began)} before it stopped)`);
      continue;
    } finally {
      for (const why of studio.restarts.slice(restartsBefore)) restarts.push([previous, name, why]);
      previous = name;
    }
    try {
      await scenario(t);
    } catch (error) {
      t.fail(`stopped: ${error.stack ?? error.message}${error.cause ? `\n  caused by: ${error.cause.message ?? error.cause}` : ""}`);
    }
    const errors = t.takeErrors();
    t.check(errors.length === 0, "no page errors", errors.join(" | "));
    failures += t.failures;
    durations.push([name, Date.now() - began]);
    if (t.failures > 0 && process.env.GALLERY_TEST_SERVER_LOG) {
      const file = path.join(path.resolve(process.env.GALLERY_TEST_SERVER_LOG), `${name}-${new Date().toISOString().replace(/[:.]/g, "-")}.log`);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, studio.serverSince(mark));
      console.log(`  (the server's output: ${file})`);
    }
  }
} finally {
  scenariosEnded = Date.now();
  await studio.close().catch((error) => console.log(`(the studio did not close cleanly: ${stackOf(error, 2)})`));
}
const ended = Date.now();
recordTimes(durations);
console.log(`Elapsed ${seconds(ended - started)} (start ${seconds(ready - started)}, scenarios ${seconds(scenariosEnded - ready)}, stop ${seconds(ended - scenariosEnded)}). Slowest of ${ran}:`);
for (const [name, ms] of durations.sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(`  ${seconds(ms).padStart(7)}  ${name}`);
for (const [before, at, why] of restarts) console.log(`The studio's browser started again ${before ? `after ${before}, ` : ""}at the start of ${at}: ${why}`);
for (const [name, why] of notBegun) console.log(`Stopped before it began: ${name}: ${why}`);
if (notRun.length) console.log(`Not run, the studio having failed to start ${BEGIN_TRIES} scenarios in a row: ${notRun.join(" ")}`);
console.log(failures > 0 ? `${failures} check(s) failed in ${ran} scenario(s).` : `Checked ${ran} browser scenario(s): all passed.`);
process.exit(failures > 0 ? 1 : 0);
