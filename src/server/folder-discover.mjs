import { SCAN_FOLDERS, readLevel } from "./folder-scan.mjs";

// ③ of the file tree's plan (docs/folders.md "Scanning"): a local folder's discovery. Its folders are read one level at a time
// (./folder-scan.mjs readLevel, the rules a column lists by), the root first, then its first-level folders taken in turn, one level of
// each a round (each such branch read breadth first, a queue of its own), so that one branch of 20,000 folders (A) does not keep another
// (Z) waiting for all of them: the case of the 0.5.1 problem record (§1.1), where Z/last.md was never read. What a read asks for itself
// comes first (want(dir): a level the column opens, a file located), its folders above it with it; every other read is the background's,
// SCAN_FOLDERS of them at most (`budget`): past that it stops ("budget"), what it did not reach left unread (`partial`), each such folder
// read once it is asked for. A level that does not read is kept with why (folder-scan.mjs gapReason): a busy or failing one (EBUSY, EIO)
// read again RETRY_AFTER later, three times at most; one the system keeps from its user (EACCES, EPERM) not, until something says it
// changed (changed(), the watcher's; a refresh reads the folder anew). A level whose folder changed while it was read (changed(): its
// generation moved on) is read again, its first answer dropped, so that a file deleted meanwhile is never taken in from a stale listing.
// The levels read are kept (held) until the runtime takes them (drain()), at once with what it did not read yet (unresolved()): the
// registry's reconcile gives up nothing under a folder it has not read (file-registry.mjs `partial`). Reads only; no state of its own on
// disk. Every read goes through the server's gate (createReadGate: READ_SLOTS at once for all the folders, one of them the background's).

/** How long a level that read with a passing error (BUSY_CODES) waits before it is read again, each time: three times at most. */
export const RETRY_AFTER = Object.freeze([1000, 5000, 30_000]);
/** The system's errors a level is read again after (a folder held a moment: a sync client's, an antivirus's; an I/O error; too many open). */
export const BUSY_CODES = new Set(["EBUSY", "EIO", "EAGAIN", "EMFILE", "ENFILE"]);
/** How many levels the background of one discovery reads at once (each through the gate as well). */
export const READS_AT_ONCE = 4;
/** The levels read at once for all the folders of a server (the gate's slots), and how many of them a read asked for takes at most. */
export const READ_SLOTS = 4;
export const USER_SLOTS = READ_SLOTS - 1;
/** How long a folder found and not read yet waits before a level lists it as one not read (`unknown`) while the background goes on. */
export const UNKNOWN_AFTER = 2000;

const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const atOrBelow = (relative, dir) => !dir || relative === dir || relative.startsWith(`${dir}/`);

/** A queue of paths taken from its front (no shift of a long array: a branch of 20,000 folders). */
function pathQueue() {
  let items = [];
  let head = 0;
  return {
    push: (item) => items.push(item),
    shift() {
      if (head >= items.length) return undefined;
      const item = items[head++];
      if (head > 1024 && head * 2 > items.length) {
        items = items.slice(head);
        head = 0;
      }
      return item;
    },
    get size() { return items.length - head; },
  };
}

/** How long a read holds its slot of the gate at most (ms): one slower (a network drive gone, a folder a sync client holds) gives it back. */
export const SLOW_READ = 2000;

/**
 * The server's gate of folder reads (③): `slots` levels read at once, whatever folder they are of. A read asked for (`user`: a level the
 * column opens, a file located) first, `slots - reserved` of them at most at once (one slot is always the background's, so that the
 * background never stops behind a reader who opens folder after folder); the background's taken in turn by their folder (`key`), so that
 * a folder of 160,000 folders does not keep a small one waiting. One folder's background holds `slots - 1` of them at most (a read asked
 * for is never held back by its own folder's background: the tests' hold, a folder whose reads hang), and a read that holds its slot
 * `slow` ms gives it back (its folder's discovery still waits for it: READS_AT_ONCE of its own at most), so that a folder whose
 * reads hang (a network drive gone) never keeps another's waiting. take(kind, key, signal) answers a ticket: `granted` (a promise of the
 * function that gives the slot back, or of null where `signal` stopped it first), `promote()` (a background read now asked for: a user's).
 */
export function createReadGate({ slots = READ_SLOTS, reserved = 1, slow = SLOW_READ } = {}) {
  let busy = 0;
  let users = 0;
  const holding = new Map(); // key -> how many slots its background's reads hold
  const most = Math.max(1, slots - 1);
  const room = (key) => (holding.get(key) ?? 0) < most;
  const userLine = [];
  const lines = new Map(); // key -> tickets of the background
  let ring = [];
  let turn = 0;
  const nextUser = () => {
    for (let at = 0; at < userLine.length; at++) {
      const ticket = userLine[at];
      if (ticket.done) {
        userLine.splice(at--, 1);
        continue;
      }
      userLine.splice(at, 1);
      return ticket;
    }
    return null;
  };
  const nextBackground = () => {
    for (let tries = 0; tries < ring.length; tries++) {
      const key = ring[turn % ring.length];
      turn = (turn + 1) % Math.max(1, ring.length);
      const line = lines.get(key);
      while (line?.length && line[0].done) line.shift();
      if (line?.length && room(key)) return line.shift();
    }
    for (const [key, line] of lines) if (!line.length) lines.delete(key);
    ring = [...lines.keys()];
    return null;
  };
  const grant = (ticket, user) => {
    ticket.done = true;
    ticket.unhook?.(); // (its review) its signal's listener taken off: a signal lives as long as its runtime, past many whole reads
    busy++;
    if (user) users++;
    else holding.set(ticket.key, (holding.get(ticket.key) ?? 0) + 1);
    let counted = true;
    const free = () => {
      if (!counted) return;
      counted = false;
      busy--;
      if (user) {
        users--;
        return;
      }
      const left = (holding.get(ticket.key) ?? 1) - 1;
      if (left > 0) holding.set(ticket.key, left);
      else holding.delete(ticket.key);
    };
    const timer = slow > 0 ? setTimeout(() => { free(); pump(); }, slow) : null;
    timer?.unref?.();
    let given = false;
    ticket.resolve(() => {
      if (given) return;
      given = true;
      clearTimeout(timer);
      free();
      pump();
    });
  };
  function pump() {
    while (busy < slots) {
      const ticket = (users < slots - reserved ? nextUser() : null) ?? nextBackground();
      if (!ticket) break;
      grant(ticket, ticket.kind === "user");
    }
  }
  return {
    take(kind, key = "", signal = null) {
      const ticket = { done: false, resolve: null, kind, key };
      const granted = new Promise((resolve) => { ticket.resolve = resolve; });
      if (kind === "user") userLine.push(ticket);
      else {
        if (!lines.has(key)) {
          lines.set(key, []);
          ring.push(key);
        }
        lines.get(key).push(ticket);
      }
      const stop = () => {
        if (ticket.done) return;
        ticket.done = true;
        ticket.resolve(null);
      };
      signal?.addEventListener?.("abort", stop, { once: true });
      ticket.unhook = () => signal?.removeEventListener?.("abort", stop);
      queueMicrotask(pump);
      return {
        granted,
        promote() {
          if (ticket.done || ticket.kind === "user") return;
          const line = lines.get(key);
          const at = line ? line.indexOf(ticket) : -1;
          if (at >= 0) line.splice(at, 1);
          ticket.kind = "user";
          userLine.push(ticket);
          pump();
        },
      };
    },
    /** What it holds now (the tests'): { busy, users, waiting, holding: { key: slots } }. */
    state: () => ({ busy, users, waiting: userLine.filter((ticket) => !ticket.done).length + [...lines.values()].reduce((sum, line) => sum + line.filter((ticket) => !ticket.done).length, 0), holding: Object.fromEntries(holding) }),
  };
}

/**
 * Folder `root`'s discovery from folder `start` (posix, "" the root; a batch's read of one folder again starts there). `rules`: rulesOf's
 * (the .gitignore files of the folders above `start` loaded: those below it are as each level is read). `read(dir, { signal, user })`: a
 * level's read (readLevel's by default; the tests' own, a read held, failing). `gate`: the server's (createReadGate; none, a command's:
 * READS_AT_ONCE at once and nothing more), `key` the folder's in it. `budget`: how many levels the background reads (SCAN_FOLDERS);
 * those asked for are not counted. `signal`: stops it (between two levels: what was read stays). `onLevel(dir)`: a level read (held now).
 * It starts at once. Its API is below (returned): what it found is given out by drain() alone.
 */
export function createDiscovery({ root, rules, read = null, gate = null, key = root, budget = SCAN_FOLDERS, start = "", reads = READS_AT_ONCE, signal = null, retry = RETRY_AFTER, unknownAfter = UNKNOWN_AFTER, now = Date.now, onLevel = null, onChange = null } = {}) {
  const readOf = read ?? ((dir, options) => readLevel(root, dir, rules, options));
  const done = new Set(); // the folders whose own entries were read and given out (drain)
  const open = new Map(); // dir -> node of a folder known and not given out: queued, reading, held (read, not given out), waiting (to be read again), failed
  const kidsOpen = new Map(); // dir -> the paths of its folders that are open
  const openBelow = new Map(); // dir -> how many open folders are below it (not counting itself)
  const branches = new Map(); // branch (the first name below `start`) -> its queue (pathQueue) of folders to read
  let ring = [];
  let turn = 0;
  const soon = pathQueue(); // folders to read again (a stale answer, a retry): before the branches
  const wanted = []; // folders asked for, first come first
  const waiters = new Map(); // dir -> [resolve]
  let held = []; // nodes read, in the order they were read
  let heldFiles = 0; // how many files the levels held list
  let background = 0; // levels the background started (the budget's)
  let busyBackground = 0;
  let busyUser = 0;
  let queued = 0;
  let stopped = false; // the budget spent: the background reads nothing more
  let closed = false;
  let version = 0;
  const idle = [];
  const stopNow = () => closed || Boolean(signal?.aborted);

  const branchOf = (dir) => {
    if (dir === start) return "";
    const rest = start ? dir.slice(start.length + 1) : dir;
    const slash = rest.indexOf("/");
    return slash < 0 ? rest : rest.slice(0, slash);
  };
  // Each folder above `dir` up to `start` counts it among those open below it (`by`: 1 one more, -1 one fewer).
  const count = (dir, by) => {
    for (let up = dir; up !== start && up !== ""; ) {
      up = parentOf(up);
      const next = (openBelow.get(up) ?? 0) + by;
      if (next > 0) openBelow.set(up, next);
      else openBelow.delete(up);
    }
  };
  const enqueue = (node, first = false) => {
    if (node.state !== "queued") {
      node.state = "queued";
      queued++;
    }
    if (first) {
      soon.push(node.dir);
      return;
    }
    const branch = branchOf(node.dir);
    if (!branches.has(branch)) {
      branches.set(branch, pathQueue());
      ring.push(branch);
    }
    branches.get(branch).push(node.dir);
  };
  const setState = (node, state) => {
    if (node.state === "queued" && state !== "queued") queued--;
    if (node.state !== "queued" && state === "queued") queued++;
    node.state = state;
  };
  const addOpen = (dir, state = "queued", reason = null) => {
    const node = { dir, state: "new", reason, gen: 0, since: now(), tries: 0, timer: null, user: false, stale: 0, counted: false, level: null, ticket: null, reads: 0, latest: 0 };
    open.set(dir, node);
    if (dir !== start) {
      const parent = parentOf(dir);
      if (!kidsOpen.has(parent)) kidsOpen.set(parent, new Set());
      kidsOpen.get(parent).add(dir);
      count(dir, 1);
    }
    if (state === "queued") enqueue(node);
    else node.state = state;
    version++;
    return node;
  };
  const closeOpen = (node) => {
    if (open.get(node.dir) !== node) return;
    if (node.state === "queued") queued--;
    clearTimeout(node.timer);
    node.timer = null;
    open.delete(node.dir);
    if (node.dir !== start) {
      const parent = parentOf(node.dir);
      const kids = kidsOpen.get(parent);
      kids?.delete(node.dir);
      if (kids && !kids.size) kidsOpen.delete(parent);
      count(node.dir, -1);
    }
    version++;
  };

  // ---------- reading ----------
  const nextBackground = () => {
    for (let dir = soon.shift(); dir !== undefined; dir = soon.shift()) {
      const node = open.get(dir);
      if (node?.state === "queued") return node;
    }
    while (ring.length && !stopped) {
      const branch = ring[turn % ring.length];
      const line = branches.get(branch);
      let node = null;
      for (let dir = line.shift(); dir !== undefined; dir = line.shift()) {
        const found = open.get(dir);
        if (found?.state === "queued") {
          node = found;
          break;
        }
      }
      if (!line.size) {
        branches.delete(branch);
        ring.splice(turn % ring.length, 1);
        if (ring.length) turn %= ring.length;
        else turn = 0;
      } else turn = (turn + 1) % ring.length;
      if (node) return node;
    }
    return null;
  };
  function pump() {
    if (stopNow()) return settleIdle();
    while (wanted.length && !stopNow()) {
      const node = open.get(wanted.shift());
      if (node?.state === "queued") begin(node, true);
    }
    // (A level read again, `soon`: a stale answer, a retry, one read before; those the budget counted already, read past it too.)
    while (busyBackground < reads && !stopNow()) {
      const node = nextBackground();
      if (!node) break;
      if (!node.counted && background >= budget) {
        stopped = true; // it and every folder still queued read once asked for (want): a refresh is a discovery of its own
        version++;
        break;
      }
      if (!node.counted) {
        node.counted = true;
        background++;
      }
      begin(node, false);
    }
    settleIdle();
  }
  async function begin(node, user) {
    setState(node, "reading");
    node.user = user;
    const gen = node.gen;
    node.reads++;
    node.latest = gen;
    if (user) busyUser++;
    else busyBackground++;
    let level;
    let release = null;
    try {
      if (gate) {
        node.ticket = gate.take(user ? "user" : "background", key, signal);
        release = await node.ticket.granted;
        node.ticket = null;
        if (!release) level = { cancelled: true };
      }
      if (!level) level = stopNow() ? { cancelled: true } : await readOf(node.dir, { signal, user: node.user });
    } catch (error) {
      level = { files: [], dirs: [], extra: 0, gitignored: 0, error: error?.name === "AbortError" ? null : "io", code: error?.code ?? null, ...(error?.name === "AbortError" ? { cancelled: true } : {}) };
    } finally {
      release?.();
      node.reads--;
      if (user) busyUser--;
      else busyBackground--;
    }
    took(node, gen, level ?? { cancelled: true });
    pump();
  }
  // A level's answer: held (its folders known, queued), or failed (with why, read again later where it may pass), or dropped (stale).
  function took(node, gen, level) {
    if (open.get(node.dir) !== node || closed) return;
    // A stale or stopped answer while a newer one came already (held, failed, queued again) or one of its generation now is on its
    // way (a read asked for while the background's hangs: promote): dropped.
    if ((level.cancelled || node.gen !== gen) && (node.state !== "reading" || (node.reads > 0 && node.latest === node.gen))) return;
    if (level.cancelled) {
      // Stopped: left queued (unresolved), read by nothing more. (A gate's ticket answers null only for a signal stopped.)
      if (stopNow()) setState(node, "queued");
      else enqueue(node, true);
      return;
    }
    if (node.gen !== gen && node.stale < 3) {
      node.stale++;
      enqueue(node, true);
      if (node.user || waiters.has(node.dir)) wanted.push(node.dir); // asked for: read again as such
      version++;
      return;
    }
    if (level.error) {
      node.tries++;
      node.reason = level.error;
      node.code = level.code ?? null;
      if (BUSY_CODES.has(node.code) && node.tries <= retry.length) {
        setState(node, "waiting");
        node.timer = setTimeout(() => {
          node.timer = null;
          if (open.get(node.dir) !== node || node.state !== "waiting" || closed) return;
          enqueue(node, true);
          if (node.user || waiters.has(node.dir)) wanted.push(node.dir);
          pump();
        }, retry[node.tries - 1]);
        node.timer.unref?.();
      } else setState(node, "failed");
      version++;
      advance();
      onChange?.();
      return;
    }
    setState(node, "held");
    node.level = level;
    node.reason = null;
    held.push(node);
    heldFiles += level.files?.length ?? 0;
    for (const kid of level.dirs ?? []) if (!done.has(kid) && !open.has(kid)) addOpen(kid);
    version++;
    advance();
    onLevel?.(node.dir, node.user);
  }
  function settleIdle() {
    if (!idle.length || running()) return;
    for (const resolve of idle.splice(0)) resolve();
  }
  // (Stopped, the levels being read are still waited for: what was read before the stop is kept, scanFolder's `cancelled`.)
  const running = () => busyBackground + busyUser > 0 || (!stopNow() && (wanted.some((dir) => open.get(dir)?.state === "queued") || soon.size > 0 || (!stopped && queued > 0)));

  // ---------- asked for ----------
  // What became of folder `dir` for a read asked for: "read" (its level read: held or given out), "failed", "absent" (a folder above it
  // read lists no such folder: none there, or one the rules pass over), or null (still on its way: its folder, or one above it, to read).
  const verdict = (dir) => {
    if (done.has(dir)) return "read";
    if (!atOrBelow(dir, start)) return "absent";
    for (let at = dir; ; at = parentOf(at)) {
      const node = open.get(at);
      if (node) {
        if (at === dir && node.state === "held") return "read";
        if (node.state === "held") return "absent"; // its folders known: no such one
        if (node.state === "failed" || node.state === "waiting") return "failed";
        return null;
      }
      if (done.has(at)) return at === dir ? "read" : "absent";
      if (at === start || at === "") return "absent";
    }
  };
  // The first folder on the way to `dir` that is to be read (itself, or one above it): read now, before the background's.
  const promote = (dir) => {
    let first = null;
    for (let at = dir; ; at = parentOf(at)) {
      const node = open.get(at);
      if (node) first = node;
      if (at === start || at === "") break;
    }
    if (!first) return;
    if (first.state === "queued" && !wanted.includes(first.dir)) {
      first.user = true;
      wanted.push(first.dir);
    } else if (first.state === "reading") {
      // Waiting at the gate: asked for now. Being read by the background (a read that may hang: a network drive, a sync client's
      // folder, the tests' hold): read again for the reader at once, whichever answers first counts (the other dropped: took).
      if (first.ticket) {
        first.user = true;
        first.ticket.promote();
      } else if (!first.user) {
        first.gen++;
        void begin(first, true);
      }
    }
  };
  function advance() {
    for (const [dir, list] of [...waiters]) {
      const said = closed ? "closed" : verdict(dir);
      if (said) {
        waiters.delete(dir);
        for (const resolve of list) resolve(said);
      } else promote(dir);
    }
  }

  addOpen(start);
  queueMicrotask(pump);
  // (Taken off by close(): the runtime's signal outlives every refresh's discovery, which this would keep whole.)
  const aborted = () => settleIdle();
  signal?.addEventListener?.("abort", aborted, { once: true });

  return {
    start,
    /** How many times what it knows changed (a level read, held, given out, failed; one asked for): the runtime's caches key on it. */
    get version() { return version; },
    /** Whether the budget is spent (the background stopped: what it did not reach is "budget"). */
    get stopped() { return stopped; },
    /**
     * Folder `dir` asked for (a level the column opens, a file located): it and the folders above it not read yet read first, whatever
     * the background is reading (not counted against its budget). Resolves to verdict's word once there is one: "read" (its level read,
     * maybe not given out yet: drain), "failed", "absent", "closed".
     */
    want(dir) {
      const said = closed ? "closed" : verdict(dir);
      if (said) return Promise.resolve(said);
      const promise = new Promise((resolve) => {
        if (!waiters.has(dir)) waiters.set(dir, []);
        waiters.get(dir).push(resolve);
      });
      promote(dir);
      queueMicrotask(pump);
      return promise;
    },
    /**
     * The levels read since the last drain, given out (their folders read from now: none of them unresolved): { files: [[relative path,
     * format]], dirs: [the folders read, not the root, nor a workspace's or an old document's], workspaces, custom ([[relative path, format
     * id]]: the files of the folder's own formats, readLevel's), extra, gitignored, levels: the folders whose levels these are, user: those
     * of them asked for }. The runtime takes it in at once with unresolved() (one turn).
     */
    drain() {
      const files = [];
      const dirs = [];
      const workspaces = [];
      const custom = [];
      const levels = [];
      const user = [];
      let extra = 0;
      let gitignored = 0;
      for (const node of held) {
        if (open.get(node.dir) !== node || node.state !== "held") continue;
        const level = node.level;
        closeOpen(node);
        done.add(node.dir);
        levels.push(node.dir);
        if (node.user) user.push(node.dir);
        for (const file of level.files ?? []) files.push(file);
        for (const file of level.custom ?? []) custom.push(file);
        if (level.workspace) workspaces.push(node.dir);
        else if (!level.legacy && node.dir) dirs.push(node.dir);
        extra += level.extra ?? 0;
        gitignored += level.gitignored ?? 0;
        node.level = null;
      }
      held = [];
      heldFiles = 0;
      return { files, dirs, workspaces, custom, extra, gitignored, levels, user };
    },
    /** How many levels are read and not given out yet. */
    heldCount: () => held.length,
    /** How many files the levels read and not given out list. */
    heldFiles: () => heldFiles,
    /** Whether any level held is one asked for (the runtime takes it in at once). */
    heldWanted: () => held.some((node) => node.user && open.get(node.dir) === node),
    /** The folders not given out yet (queued, being read, held, failed): the registry's `partial` (none of their records given up). */
    unresolved: () => [...open.keys()],
    /**
     * The same, each with why: "pending" (to be read, or being read), "budget" (to be read, the background stopped), or gapReason's
     * ("denied", "changed", "offline", "io"; one waiting to be read again: its error's).
     */
    unresolvedMap() {
      const map = new Map();
      for (const [dir, node] of open) map.set(dir, reasonOf(node));
      return map;
    },
    /** Whether folder `dir` or one below it is not given out yet (its row's `partial`). */
    openAt: (dir) => open.has(dir) || (openBelow.get(dir) ?? 0) > 0,
    /** How many folders below `dir` are not given out yet (not counting `dir`). */
    openBelow: (dir) => openBelow.get(dir) ?? 0,
    /**
     * Folder `dir` as it knows it: "read" (given out), "held", "pending" (queued or being read), "failed" (waiting to be read again, or not),
     * or null (not known: not found yet, or no folder of it).
     */
    stateOf(dir) {
      if (done.has(dir)) return "read";
      const node = open.get(dir);
      if (!node) return null;
      if (node.state === "held") return "held";
      if (node.state === "failed" || node.state === "waiting") return "failed";
      return "pending";
    },
    /** Why folder `dir` is not given out (unresolvedMap's word), or null. */
    reasonAt: (dir) => (open.has(dir) ? reasonOf(open.get(dir)) : null),
    /**
     * The folders of `dir` found and not given out, as a level lists them as not read (`unknown`): every one where the background stopped
     * or it is not reading, or one that failed; else those waiting UNKNOWN_AFTER at least ({ path, state, reason, since }), by path.
     */
    unknownIn(dir) {
      const kids = kidsOpen.get(dir);
      if (!kids) return [];
      const quiet = !running() || stopped;
      const list = [];
      const at = now();
      for (const kid of kids) {
        const node = open.get(kid);
        if (!node) continue;
        const failed = node.state === "failed" || node.state === "waiting";
        if (quiet || failed || at - node.since >= unknownAfter) list.push({ path: kid, state: failed ? "failed" : "pending", reason: reasonOf(node), since: node.since });
      }
      return list.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    },
    /** When the oldest folder of `dir` found and not read yet waits UNKNOWN_AFTER (ms from now; null for none): a level told again then. */
    unknownDue(dir) {
      const kids = kidsOpen.get(dir);
      if (!kids || !running() || stopped) return null;
      let due = null;
      for (const kid of kids) {
        const node = open.get(kid);
        if (!node || node.state === "held" || node.state === "failed" || node.state === "waiting") continue;
        const left = node.since + unknownAfter - now();
        if (left > 0 && (due === null || left < due)) due = left;
      }
      return due;
    },
    /**
     * How far it is: { state: "running" (reading, or levels to read), "paused" (nothing to read but a level waiting to be read again),
     * "partial" (done, with folders not read: the budget, a failure), "complete" (every folder read), read (levels read), queued (to be
     * read), failed: [{ dir, reason }] (the first 20) }.
     */
    progress() {
      const failed = [];
      let waiting = 0;
      for (const node of open.values()) {
        if (node.state === "waiting") waiting++;
        if ((node.state === "failed" || node.state === "waiting") && failed.length < 20) failed.push({ dir: node.dir, reason: node.reason });
      }
      const state = running() ? "running" : waiting ? "paused" : open.size ? "partial" : "complete";
      return { state, read: done.size + held.length, queued, failed };
    },
    /** Whether it is reading or has levels to read (progress's "running"). */
    running,
    /** Resolves once it reads nothing more for now (progress's state not "running"; a level waiting to be read again does not hold it). */
    settled: () => (running() ? new Promise((resolve) => idle.push(resolve)) : Promise.resolve()),
    /**
     * News of folder `dir` (the watcher's: a name in it came or went, or the folder itself changed): one being read read again (its
     * answer dropped as it comes: its generation moved on), one held read again (its answer dropped now), one that failed read again;
     * one given out is the batch's (the runtime's settle reads it again). Returns whether it was one to read again.
     */
    changed(dir) {
      const node = open.get(dir);
      if (!node || closed) return false;
      if (node.state === "reading") {
        node.gen++;
        return true;
      }
      if (node.state === "held") {
        if (node.stale >= 3) return false;
        node.stale++;
        held = held.filter((each) => each !== node);
        heldFiles -= node.level?.files?.length ?? 0;
        node.level = null;
        enqueue(node, true);
        if (node.user) wanted.push(node.dir);
        version++;
        queueMicrotask(pump);
        return true;
      }
      if (node.state === "failed" || node.state === "waiting") {
        clearTimeout(node.timer);
        node.timer = null;
        node.tries = 0;
        enqueue(node, true);
        version++;
        queueMicrotask(pump);
        return true;
      }
      return false;
    },
    /** Folder `dir` gone (or a link now): it and what is below it known no more. */
    forget(dir) {
      for (const node of [...open.values()]) if (atOrBelow(node.dir, dir)) closeOpen(node);
      held = held.filter((node) => open.get(node.dir) === node);
      heldFiles = held.reduce((sum, node) => sum + (node.level?.files?.length ?? 0), 0);
      for (const each of [...done]) if (atOrBelow(each, dir)) done.delete(each);
      version++;
      advance();
      settleIdle();
    },
    /**
     * Folder `dir` read again whole by a batch (`found`: scanFolder's of it: `dirs` the folders it read, `gaps` those it did not): what is
     * below it is that read's now (a folder it did not read for the budget read by the background where its budget is not spent).
     */
    adopt(dir, found) {
      for (const node of [...open.values()]) if (atOrBelow(node.dir, dir)) closeOpen(node);
      held = held.filter((node) => open.get(node.dir) === node);
      heldFiles = held.reduce((sum, node) => sum + (node.level?.files?.length ?? 0), 0);
      for (const each of [...done]) if (atOrBelow(each, dir)) done.delete(each);
      const unread = new Map((found?.gaps ?? []).filter((gap) => gap.reason !== "cancelled").map((gap) => [gap.path, gap.reason]));
      if (!unread.has(dir)) done.add(dir);
      for (const each of found?.dirs ?? []) if (!unread.has(each)) done.add(each);
      for (const [at, reason] of unread) {
        if (open.has(at)) continue;
        if (reason === "budget") addOpen(at);
        else addOpen(at, "failed", reason);
      }
      version++;
      advance();
      queueMicrotask(pump);
    },
    /** Stopped for good (the runtime closed, a refresh's new one took its place): nothing more read, those asked for told "closed". */
    close() {
      closed = true;
      signal?.removeEventListener?.("abort", aborted);
      for (const node of open.values()) {
        clearTimeout(node.timer);
        node.timer = null;
      }
      advance();
      settleIdle();
    },
  };

  function reasonOf(node) {
    if (node.state === "failed" || node.state === "waiting") return node.reason ?? "io";
    if (node.state === "queued" && stopped && !node.counted && !wanted.includes(node.dir)) return "budget";
    return "pending";
  }
}
