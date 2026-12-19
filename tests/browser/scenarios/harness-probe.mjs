import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

// The probes of the runner itself (docs/testing.md "Browser suite", the item "A scenario that breaks the studio"): scenarios that
// break the studio on purpose, to show that one scenario's breakage is that scenario's failure alone and the run goes on with the
// scenarios after it. They are in the table only with GALLERY_TEST_HARNESS_PROBE=1 (run.mjs merges them then; never in a full run
// otherwise), and are run with a few plain scenarios after them, as
//   GALLERY_TEST_HARNESS_PROBE=1 node tests/browser/run.mjs harnessKillsBrowser unchanged oneParagraph
// harnessKillsBrowser: the studio's Chrome killed at the scenario's end, as a crash leaves it; the next scenario's start finds the
//   browser gone (its context cannot close), says `(the studio's browser started again: …)` and starts a new one.
// harnessOldBrowserGone (run right after it): the studio's browser another one that answers, and no process of the killed one left
//   (none names its profile folder on its command line).
// harnessClosesContext: the scenario's own browser context closed under the studio; the next start cannot close it again and
//   starts a new browser the same way.
// harnessThrowsLater: a puppeteer error thrown where no promise of the scenario holds it (a timer), as puppeteer's handlers throw
//   when a browser goes: `FAIL an error left thrown` under this scenario (its one failure, on purpose), the run going on.
// harnessBreaksBegin: every start after it fails (a folder where the studio's folders.json is, which the reset cannot take away):
//   `FAIL stopped before it began` for the next three scenarios, then `FAIL not run` for each of the rest, and the summary line.
// The browser harnessKillsBrowser killed: its process id and its profile folder, which every process of it names on its command line.
let killed = null;
const profileOf = (chrome) => chrome?.spawnargs?.find((word) => word.startsWith("--user-data-dir="))?.slice("--user-data-dir=".length) ?? null;
// The command lines of the machine's processes that name `text` (Windows: CIM's Win32_Process; elsewhere ps).
const processesNaming = (text) => {
  const listed = process.platform === "win32"
    ? spawnSync("powershell.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    : spawnSync("ps", ["-eo", "pid,args"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return String(listed.stdout ?? "").split(/\r?\n/).filter((line) => line.includes(text) && !line.includes("Get-CimInstance"));
};

export const harnessProbeScenarios = {
  async harnessKillsBrowser(t) {
    await t.open();
    const chrome = t.page.browser().process();
    killed = { pid: chrome?.pid, profile: profileOf(chrome) };
    t.check(Boolean(chrome?.pid && killed.profile), "the studio's browser is a process of this run's, with a profile of its own", JSON.stringify(killed));
    const browser = t.page.browser();
    const gone = new Promise((resolve) => browser.once("disconnected", resolve));
    chrome.kill();
    await Promise.race([gone, t.sleep(15_000)]); // (puppeteer hears it at once on a quiet machine, in seconds on a full one)
    t.check(!browser.connected, "and it is gone");
  },
  // Right after harnessKillsBrowser: the studio's browser a new one, and nothing of the old one left running (its renderers, its GPU
  // process).
  async harnessOldBrowserGone(t) {
    if (!t.check(Boolean(killed), "harnessKillsBrowser ran before it")) return;
    const now = t.page.browser().process();
    t.check(now?.pid && now.pid !== killed.pid && profileOf(now) !== killed.profile, "the studio's browser is another", `${killed.pid} then ${now?.pid}`);
    t.check(t.page.browser().connected, "and answers");
    const left = processesNaming(killed.profile);
    t.check(left.length === 0, "no process of the killed browser is left", left.join(" | ").slice(0, 600));
    const live = processesNaming(profileOf(now));
    t.check(live.length >= 2, "while the listing finds the new one's (its own process and its renderers)", String(live.length));
  },
  async harnessClosesContext(t) {
    await t.open();
    await t.page.browserContext().close();
    t.check(t.page.isClosed(), "the scenario's page went with its context");
  },
  async harnessThrowsLater(t) {
    const error = new Error("thrown on purpose by the probe, held by no promise");
    error.name = "TargetCloseError";
    setTimeout(() => {
      throw error;
    }, 0);
    await t.sleep(300);
  },
  async harnessBreaksBegin(t) {
    const registry = path.join(t.root, "data", "folders.json");
    await fs.rm(registry, { force: true });
    await fs.mkdir(registry);
    t.check((await fs.stat(registry)).isDirectory(), "a folder where the studio's folders.json was");
  },
};
