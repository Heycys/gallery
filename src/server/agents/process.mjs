import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { said } from "../../shared/i18n/index.mjs";
import { systemOpenOff } from "../../workbench/reveal.mjs";

// How an adapter of ./providers.mjs runs its tool's program (发送给 Agent, docs/workbench.md "Sending notes to an Agent"): the program
// ./programs.mjs found ({ command, args }), never through a shell, the adapter's own arguments after it, its words to the tool on its
// standard input where the tool reads them there, its answer read a line at a time.
//
//   the environment  the server's own (GALLERY_DATA_DIR and the rest stay: an Agent that runs gallery notes done in its session reaches
//                    this very Gallery); none while GALLERY_NO_SYSTEM_OPEN is set in it (052-reveal's switch: no program of the system
//                    started at all), whichever route asks.
//   its output       read as lines: one longer than LINE_MOST keeps its tail (and says it was cut: a line of JSON cut is no JSON), a
//                    whole output kept (runTool) OUTPUT_MOST at most, its tail; what it says on its standard error ERROR_MOST, its tail.
//   its end          the signal given aborted (Gallery closing, a send given up), or its time up (`timeoutMs`; `idleMs`, nothing said
//                    for so long): the program and what it started ended (taskkill /t on Windows; SIGTERM, then SIGKILL elsewhere).
//   a command line   on Windows at most WINDOWS_LINE_MOST characters (CreateProcess's 32,767, the program's path and the quotes
//                    besides): argvFits, for the tools that take the words in an argument (Factory Droid, Antigravity, codex queue).

/** The most of one line of a tool's output kept (characters): a longer one keeps its tail. */
export const LINE_MOST = 1024 * 1024;
/** The most of a tool's whole output kept (characters): its tail. */
export const OUTPUT_MOST = 4 * 1024 * 1024;
/** The most of what a tool says on its standard error kept (characters): its tail. */
export const ERROR_MOST = 64 * 1024;
/** The most a command line may be on Windows (characters). */
export const WINDOWS_LINE_MOST = 30_000;
/** The most one argument may be elsewhere (bytes: Linux's MAX_ARG_STRLEN is 128 KB), and all of them (macOS's ARG_MAX is 1 MB, the environment's part of it). */
const POSIX_ARG_MOST = 120 * 1024;
const POSIX_LINE_MOST = 256 * 1024;

const set = (value) => !["", "0", undefined, null].includes(value);

/** A tail of text, `most` characters at most: { push(text), text(), cut }. */
export function tailKeeper(most) {
  let kept = "";
  let cut = false;
  return {
    push(text) {
      kept += text;
      if (kept.length > most) {
        kept = kept.slice(kept.length - most);
        cut = true;
      }
    },
    text: () => kept,
    get cut() {
      return cut;
    },
  };
}

/**
 * A splitter of text into lines (`\n`, a `\r` before it dropped): push(text) answers the lines it ended ({ text, cut }), end() the last
 * one; a line longer than `most` keeps its tail, `cut` true.
 */
export function lineSplitter(most = LINE_MOST) {
  let pending = "";
  let cut = false;
  const take = (text) => {
    const whole = text.endsWith("\r") ? text.slice(0, -1) : text;
    const line = whole.length > most ? { text: whole.slice(whole.length - most), cut: true } : { text: whole, cut };
    cut = false;
    return line;
  };
  return {
    push(text) {
      // The new text alone looked through (a long line comes in many pieces).
      const lines = [];
      let from = 0;
      for (;;) {
        const at = text.indexOf("\n", from);
        if (at < 0) break;
        lines.push(take(pending + text.slice(from, at)));
        pending = "";
        from = at + 1;
      }
      pending += text.slice(from);
      if (pending.length > most) {
        pending = pending.slice(pending.length - most);
        cut = true;
      }
      return lines;
    },
    end() {
      const last = pending;
      pending = "";
      return last || cut ? [take(last)] : [];
    },
  };
}

/** Whether `args` fit on a command line of `platform` with program `command` (above). */
export function argvFits(command, args, platform = process.platform) {
  const all = [command, ...args].map(String);
  if (platform === "win32") {
    // Each quoted, a quote or a backslash before one doubled at worst.
    const length = all.reduce((sum, each) => sum + each.length + 3 + (each.match(/["\\]/g)?.length ?? 0), 0);
    return length <= WINDOWS_LINE_MOST;
  }
  const sizes = all.map((each) => Buffer.byteLength(each) + 1);
  return sizes.every((size) => size <= POSIX_ARG_MOST) && sizes.reduce((a, b) => a + b, 0) <= POSIX_LINE_MOST;
}

/** An error that says nothing was handed to the tool (the service writes such a delivery failed, not unknown). */
export const notSent = (message, fields = {}) => Object.assign(new Error(typeof message === "string" ? message : message.message), { notSent: true }, typeof message === "object" ? { said: message } : {}, fields);

/** The program `child` and what it started ended (the extensions' way: src/server/extensions.mjs). */
export function stopChild(child, { platform = process.platform, start = spawn } = {}) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  if (platform === "win32" && child.pid) {
    return new Promise((resolve) => {
      let killer;
      try {
        killer = start("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" });
      } catch {
        child.kill();
        return resolve();
      }
      killer.once("error", () => { child.kill(); resolve(); });
      killer.once("exit", () => resolve());
    });
  }
  child.kill("SIGTERM");
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      resolve();
    }, 1500);
    timer.unref?.();
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/**
 * Program `found` (./programs.mjs's { command, args }) started with `args` after its own: { lines (an async iterator of { text, cut }),
 * exit (a promise of { code, signal, error, stderr, timedOut, idle, aborted }), write(text), end(), stop() }. `input`: a text written to
 * its standard input, which is then closed (undefined: kept open for write(), null: none); `cwd`, `env` (the child's, and where
 * GALLERY_NO_SYSTEM_OPEN is looked for), `signal`, `timeoutMs`, `idleMs`, `lineMost` (a line's bound: LINE_MOST, or a tool's whose
 * one answer may be longer, as Codex's thread read whole).
 */
export function startTool(found, args, { cwd, env = process.env, input, signal, timeoutMs = 0, idleMs = 0, lineMost = LINE_MOST, platform = process.platform, start = spawn } = {}) {
  if (set(env.GALLERY_NO_SYSTEM_OPEN)) throw notSent(systemOpenOff());
  if (!found?.command) throw notSent(said("这个工具现在用不了"));
  const child = start(found.command, [...(found.args ?? []), ...args], { cwd, env, shell: false, windowsHide: true, stdio: [input === null ? "ignore" : "pipe", "pipe", "pipe"] });
  const queue = [];
  let waiting = null;
  let ended = false; // the last line handed to the queue (null after it)
  const errors = tailKeeper(ERROR_MOST);
  const split = lineSplitter(lineMost);
  const out = new StringDecoder("utf8");
  const err = new StringDecoder("utf8");
  const facts = { timedOut: false, idle: false, aborted: false };
  let timer = null;
  let idleTimer = null;
  const deliver = (item) => {
    if (waiting) {
      const resolve = waiting;
      waiting = null;
      resolve(item);
    } else queue.push(item);
    if (queue.length > 1000) child.stdout?.pause();
  };
  const push = (line) => {
    if (!ended) deliver(line);
  };
  const finish = () => {
    if (ended) return;
    ended = true;
    deliver(null);
  };
  const stop = () => stopChild(child, { platform, start });
  const nudge = () => {
    if (!idleMs) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      facts.idle = true;
      void stop();
    }, idleMs);
    idleTimer.unref?.();
  };
  child.stdout.on("data", (chunk) => {
    nudge();
    for (const line of split.push(out.write(chunk))) push(line);
  });
  child.stderr.on("data", (chunk) => errors.push(err.write(chunk)));
  child.stdin?.on?.("error", () => {});
  const exit = new Promise((resolve) => {
    let settled = false;
    const done = (code, signalName, error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(idleTimer);
      signal?.removeEventListener?.("abort", onAbort);
      resolve({ code, signal: signalName ?? null, error: error ?? null, stderr: errors.text(), ...facts });
    };
    child.once("error", (error) => {
      finish();
      done(null, null, error);
    });
    child.once("close", (code, signalName) => {
      for (const line of split.push(out.end())) push(line);
      for (const line of split.end()) push(line);
      errors.push(err.end());
      finish();
      done(code, signalName);
    });
  });
  const onAbort = () => {
    facts.aborted = true;
    void stop();
  };
  if (signal?.aborted) onAbort();
  else signal?.addEventListener?.("abort", onAbort, { once: true });
  if (timeoutMs) {
    timer = setTimeout(() => {
      facts.timedOut = true;
      void stop();
    }, timeoutMs);
    timer.unref?.();
  }
  nudge();
  if (typeof input === "string") {
    child.stdin.end(input);
  }
  let drained = false; // the null read: nothing more
  const lines = {
    [Symbol.asyncIterator]() {
      return this;
    },
    async next() {
      if (drained) return { value: undefined, done: true };
      const item = queue.length ? queue.shift() : await new Promise((resolve) => { waiting = resolve; });
      if (queue.length < 100) child.stdout?.resume();
      if (item === null) {
        drained = true;
        return { value: undefined, done: true };
      }
      return { value: item, done: false };
    },
    async return() {
      return { value: undefined, done: true };
    },
  };
  return {
    child,
    lines,
    exit,
    write(text) {
      if (child.stdin && !child.stdin.destroyed && child.stdin.writable) child.stdin.write(text);
    },
    end() {
      if (child.stdin && !child.stdin.destroyed) child.stdin.end();
    },
    stop,
  };
}

/**
 * Program `found` run with `args` to its end: { code, stdout (OUTPUT_MOST at most, its tail), cut (it was more), stderr, error,
 * timedOut, aborted }. Options as startTool's; `timeoutMs` 30 s unless given.
 */
export async function runTool(found, args, { timeoutMs = 30_000, ...options } = {}) {
  const tool = startTool(found, args, { input: null, ...options, timeoutMs });
  const kept = tailKeeper(OUTPUT_MOST);
  let cut = false;
  for await (const line of tool.lines) {
    if (line.cut) cut = true;
    kept.push(`${line.text}\n`);
  }
  const end = await tool.exit;
  return { ...end, stdout: kept.text(), cut: cut || kept.cut };
}

/** The last line of a tool's standard error that says something (a reason to show), 300 characters at most. */
export const lastWords = (text) => String(text ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean).at(-1)?.slice(0, 300) ?? "";
