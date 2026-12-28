// "Somebody changed something, no names" (docs/folders.md "Bursts"; 0.5.4, the large folders' plan, 3.7): the system's watch says so once
// more changed in a folder at a time than it keeps the names of (a branch checked out, an install, a sync client), and where it failed and
// was made again. What changed is found by looking: the documents open and the levels shown at once, the whole folder once it is quiet.
// Nothing here changes what Gallery knows: a look answers the paths that are not as Gallery has them, which the folder's runtime then
// takes in as it takes in any news by name (./folder-runtime.mjs settle), each looked at once more there. So whatever comes meanwhile waits
// for no look, and a look made while something still changes costs a look too many at the most: what changes after it is told after it.
// Its parts are pure but for the reads they are given; the runtime makes them (`unnamed`).

/** The whole folder is looked at this long after the last such news (ms), LOOK_TIMES as long as the last look took after that one's end (sooner
 *  where something changed indeed since that one began: createPace's `changed`) … */
export const LOOK_QUIET = 2000;
export const LOOK_TIMES = 10;
/** … and this long after the first of them not looked for yet at the latest, however long it goes on. */
export const LOOK_MOST = 120_000;
/** … or, where a look takes long itself (a slow disk, a network's), this many times as long as the last one took. */
export const MOST_TIMES = 3;
/** The same of the documents open and the levels shown: at once, and never much later. */
export const NEAR_MOST = 5000;
/** How exactly a disk's times and the clock are taken to agree (ms): a file written this long before a look began may have been written after it. */
export const CLOCK_SLACK = 2000;

/**
 * `work()` done some time after each `told()`, never two at a time: `quiet` ms after the last of them, `times` as long as the last one took
 * after its end, and at most `most` ms (or MOST_TIMES as long as the last one took: a folder slow to read) after the first not answered by one (one under way answers those told before it began). `free()`:
 * waited for before it begins (a whole read under way, which answers it too: `answered`). What `work` resolves to is waited for before
 * another begins, and counts for none of how long this one took (what a look found taken in by the batches' turn, behind whatever is in
 * it). `now`: the clock (the tests').
 * `times` is for programs that only read the files, or write all the time. Where something changed indeed since the last one began
 * (`changed()`: two bursts of changes one after the other), the next begins once it is quiet, the ones after it 1, 3 and 7 times as long as
 * the last one took after its end, then `times` again: so a program that goes on writing has four of them more at the most, until nothing
 * was told for `times` as long.
 */
export function createPace({ work, free = async () => {}, quiet = LOOK_QUIET, times = LOOK_TIMES, most = LOOK_MOST, warn = () => {}, now = () => performance.now() }) {
  let first = null; // when the first not answered was told
  let last = 0;
  let end = -Infinity;
  let cost = 0;
  let truly = false; // whether something changed indeed since the last one began
  let early = 0; // how many began before `times` was over, since it last went by with nothing told
  let behind = false; // whether the one under way answers a change
  let timer = null;
  let running = null;
  let closed = false;
  const due = () => Math.min(Math.max(last + quiet, end + (truly ? Math.min(times, 2 ** early - 1) : times) * cost), first + Math.max(most, MOST_TIMES * cost));
  const plan = () => {
    if (closed || running || timer || first === null) return;
    timer = setTimeout(() => {
      timer = null;
      if (first === null) return;
      if (due() > now() + 1) plan(); // (told again since)
      else run();
    }, Math.max(0, due() - now()));
    timer.unref?.();
  };
  const run = () => {
    running = (async () => {
      await free();
      if (closed || first === null) return;
      first = null;
      const began = now();
      if (began < end + times * cost) early += 1;
      behind = truly;
      truly = false;
      let taken = null;
      try {
        taken = await work();
      } finally {
        cost = now() - began;
      }
      await taken?.done;
      end = now();
    })().catch(warn).finally(() => {
      running = null;
      plan();
    });
  };
  return {
    told() {
      last = now();
      if (first === null && !running && last >= end + times * cost) early = 0;
      first ??= last;
      plan();
    },
    /** Something changed indeed (a file named meanwhile is not as Gallery had it, one came or went): what is told answered soon. */
    changed() {
      if (truly) return;
      truly = true;
      clearTimeout(timer);
      timer = null;
      plan();
    },
    /** All told so far is answered (the whole folder is read again from here on). */
    answered() {
      first = null;
      truly = false;
    },
    /** Whether something told is not answered yet, or being answered; `again`: told since the one under way began. */
    get waits() { return first !== null || running !== null; },
    get again() { return first !== null; },
    /** Whether something changed that is not answered yet, or being answered: what Gallery has of the folder is not all as it is now. */
    get behind() { return (first !== null && truly) || (running !== null && behind); },
    /** Resolves once nothing told waits any more (the tests'). */
    async settled() {
      while (!closed && (first !== null || running)) await (running ?? new Promise((resolve) => setTimeout(resolve, 5)));
    },
    /** Nothing more done; resolves once what was under way is over. */
    close() {
      closed = true;
      clearTimeout(timer);
      return running ?? Promise.resolve();
    },
  };
}

/** Whether the file of `stat` (evidenceAt's fields, or fs.Stats with `ctimeMs`) may have been changed since `since` (ms), as its own times say. */
export const changedSince = (stat, since) => Math.max(stat.mtimeMs ?? 0, stat.ctimeMs ?? 0) >= since - CLOCK_SLACK;
/** Whether file `seen` is no longer as `known` (a record's evidence, or a file's with none: no `dev`) has it: another file, or written since. */
export const differs = (known, seen) => known.size !== seen.size || known.mtimeMs !== seen.mtimeMs || (known.ino !== null && seen.ino !== null && (known.ino !== seen.ino || (known.dev !== undefined && known.dev !== seen.dev)));

const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
/** Whether `relative` is one of `dirs` (a Set or a Map of folders, "" the root) or below one. */
export function withinAny(relative, dirs) {
  if (!dirs.size) return false;
  if (dirs.has("") || dirs.has(relative)) return true;
  for (let at = relative.lastIndexOf("/"); at > 0; at = relative.lastIndexOf("/", at - 1)) if (dirs.has(relative.slice(0, at))) return true;
  return false;
}

/**
 * The whole folder looked over: `run` (a discovery of its own: ./folder-discover.mjs) read to its end, and what it found held against what
 * Gallery has, `own`: { files() (the paths it lists), lists(relative), dirs (a Set of the folders read), state(dir) (its own discovery's
 * stateOf), evidence(relative) (its record's, or null: none), seen(relative, stat) (of one with no record: whether it is as it was), bare(relative)
 * (one listed by its name alone: there or gone, never looked at) }.
 * `statOf(relative)`: evidenceAt's with `ctimeMs`, null where nothing is, undefined where the disk does not say; `atOnce`: that many at a
 * time. `breath`: { due(), taken() }; `stopped()`: whether to give it up.
 * Resolves to null where it was given up, else { paths: a Set of those not as Gallery has them (come, gone, written, replaced; of a
 * folder come, gone, or read otherwise than before, its own path alone), extra (how many names 全部文件 lists and the column does not), whole
 * (whether every folder listed), root
 * ("failed": the folder itself does not list now; "" as it is) }.
 */
export async function lookOver({ run, own, statOf, atOnce = 16, breath, stopped = () => false, level = 500 }) {
  const paths = new Set();
  const files = new Set();
  const dirs = new Set();
  let extra = 0;
  const known = (dir) => dir === "" || own.dirs.has(dir);
  const look = async (relative) => {
    const evidence = own.evidence(relative);
    const seen = await statOf(relative);
    // (undefined: the disk does not say. Told all the same: who takes it in asks again until it does.)
    if (!seen || (evidence ? differs(evidence, seen) : !own.seen(relative, seen))) paths.add(relative);
  };
  while (!stopped() && (run.running() || run.heldCount())) {
    if (!run.heldCount()) {
      await Promise.race([run.settled(), new Promise((resolve) => setTimeout(resolve, 10))]);
      continue;
    }
    const batch = run.drain(level);
    extra += batch.extra;
    for (const dir of batch.dirs) {
      dirs.add(dir);
      // One Gallery has not read: told alone, not what is in it. One it is about to read is none of these; one that did not list then does now.
      if (!known(dir) && known(parentOf(dir)) && ![ "pending", "held" ].includes(own.state(dir))) paths.add(dir);
    }
    const there = [];
    for (const list of [batch.files, batch.custom]) for (const [relative] of list) {
      files.add(relative);
      if (own.lists(relative)) own.bare?.(relative) || there.push(relative);
      else if (known(parentOf(relative))) paths.add(relative);
    }
    if (breath.due()) await breath.taken();
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(atOnce, there.length) }, async () => {
      while (next < there.length && !stopped()) await look(there[next++]);
    }));
  }
  if (stopped()) return null;
  const unread = run.unresolvedMap();
  if (unread.has("")) return { paths, extra, whole: false, root: "failed" };
  for (const dir of unread.keys()) if (own.state(dir) === "read") paths.add(dir); // (read before, and not now)
  for (const dir of own.dirs) {
    if (breath.due()) await breath.taken();
    if (!dirs.has(dir) && !withinAny(dir, unread) && (parentOf(dir) === "" || dirs.has(parentOf(dir)))) paths.add(dir);
  }
  for (const relative of own.files()) {
    if (breath.due()) await breath.taken();
    if (files.has(relative) || withinAny(relative, unread)) continue;
    const parent = parentOf(relative);
    if (parent === "" || dirs.has(parent) || !own.dirs.has(parent)) paths.add(relative); // (else the folder it was in is told)
  }
  return stopped() ? null : { paths, extra, whole: !unread.size, root: "" };
}
