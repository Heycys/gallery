// What keeps the column's tree (./folder-tree-index.mjs) as the folder's records are (docs/folders.md "The tree's index"; the large
// folders' plan, 3.6): who changed is noted where it changes (./change-notes.mjs: the registry's records, the files listed with none
// (./folder-light.mjs), the hints and the detections an .html is shown by), and each look takes in those alone. Before 0.5.4 each look at
// a changed folder went over every record, and one .html found to be a Gallery document made the whole index again: at 293,600 names half
// a second and two and a half, in one block.
//
// What is many is taken in a piece at a time, the server given its turn between the pieces (`slice` ms each), the index answering
// meanwhile as it is so far, each record in it whole:
//   - its first making: nothing to answer from yet, so that who can wait does (`made`), and who cannot has it finished at once;
//   - more records changed at once than MANY (a first read's, a git checkout's, another process's);
//   - the rule of what is listed changed (a format hidden, a migration's left files folded): every record is looked at against it first,
//     the index answering as before all that while, then those it differs for are taken in.
// Who goes on from there waits for it (`settled`: a batch, a change of the settings); where nobody does, `tell` says once it is in.

/** How long a piece holds the server (ms), and how many records changed at once are too many for one. */
export const SLICE = 8;
export const MANY = 2000;
const STEP = 64; // records between two looks at the clock

/**
 * `index`: createTreeIndex's. `ids()`: the id of every record now (and of every file listed with none); `record(id)`: { id, path, format }, or null (none of the
 * folder's, not there); `madeDirs()`: the folders Gallery made, `madeVersion()` another number once they changed. `sources`: what the records and their
 * looks are noted in, each { version, since(version) } (createChangeNotes', a Set of its own each time; a version null: nothing noted,
 * every record looked at each time; `since` null: any may have changed). `rules()`: another value once what is listed of the same records changed. `tell()`: something
 * was taken in that nobody waited for.
 */
export function createTreeFeed({ index, ids, record, madeDirs = () => [], madeVersion = () => 0, sources = [], rules = () => 0, tell = () => {}, warn = () => {}, slice = SLICE, many = MANY, now = () => performance.now(), turn = () => new Promise((resolve) => setImmediate(resolve)) }) {
  let at = null; // the versions of `sources` as they were last looked at; null: never
  let madeAt = null;
  let ruleAt = null;
  let first = true; // nothing answered from it yet
  let queue = new Set(); // the ids to be taken in
  let check = null; // the ids still to be looked at against the rule, and those it differs for
  let other = [];
  let running = null;
  let waiting = 0;
  let closed = false;
  let begun = null; // resolves once it is made
  let made;

  const waits = () => first || queue.size > 0 || check !== null;
  const putDown = (some) => {
    if (!queue.size) queue = some instanceof Set ? some : new Set(some); // (hundreds of thousands at once: not one by one)
    else for (const id of some) queue.add(id);
  };
  // What changed since the last look: a few taken in now, many put down to be.
  const look = () => {
    const versions = sources.map((source) => source.version);
    if (first) {
      if (!at) {
        putDown(ids());
        ruleAt = rules();
      } else sources.forEach((source, n) => { if (versions[n] !== at[n]) putDown(source.since(at[n]) ?? ids()); });
      at = versions;
      return;
    }
    let every = false;
    const changed = [];
    sources.forEach((source, n) => {
      if (versions[n] !== null && versions[n] === at[n]) return;
      const since = versions[n] === null ? null : source.since(at[n]);
      if (since) changed.push(since);
      else every = true;
    });
    at = versions;
    if (every) for (const each of [ids(), index.ids()]) putDown(each);
    else {
      const few = changed.reduce((sum, each) => sum + each.size, 0) <= many;
      for (const each of changed) {
        putDown(each); // (first: one that throws is still put down)
        if (!few) continue;
        index.take(each, record);
        for (const id of each) queue.delete(id);
      }
    }
    if (madeAt !== madeVersion()) {
      madeAt = madeVersion();
      index.take([], record, madeDirs());
    }
    const said = rules();
    if (said !== ruleAt) {
      ruleAt = said;
      check = index.ids(); // (those taken in while it goes on go by the rule as it is)
      other = [];
    }
  };
  // A piece of what is put down, until `until`. Whether that was all of it.
  const piece = (until) => {
    while (waits() && !closed) {
      let part = [];
      const take = () => {
        index.take(part, record, null, { quiet: first });
        for (const id of part) queue.delete(id);
        part = [];
      };
      for (const id of queue) {
        part.push(id);
        if (part.length < STEP) continue;
        take();
        if (now() >= until) return false;
      }
      if (part.length) take();
      if (first) {
        madeAt = madeVersion();
        index.take([], record, madeDirs(), { quiet: true });
        first = false;
        made?.();
      }
      while (check) {
        for (let n = 0; n < STEP; n++) {
          const { value, done } = check.next();
          if (done) {
            check = null;
            for (const id of other) queue.add(id);
            other = [];
            break;
          }
          if (index.differs(value, record(value))) other.push(value);
        }
        if (now() >= until) return !waits();
      }
    }
    return true;
  };
  // All that is put down taken in, a piece at a time. An ordinary folder's is the first piece, at once.
  const run = () => {
    if (running) return running;
    const before = index.version;
    if (piece(now() + slice)) return Promise.resolve(); // (whoever asked has it: nothing to tell)
    running = (async () => {
      try {
        do {
          await turn();
          if (!closed) look();
        } while (!piece(now() + slice));
      } finally {
        running = null;
      }
      if (!waiting && !closed && index.version !== before) tell();
    })();
    running.catch((error) => warn(error)); // (what is put down stays: the next look goes on with it)
    return running;
  };

  return {
    /** The index as the records are now, but for what is many and on its way (above). */
    now() {
      if (closed) return index;
      look();
      if (first) piece(Infinity);
      else if (waits() && !running) void run();
      return index;
    },
    /** Resolves once all there is to take in now is. */
    async settled() {
      if (closed) return;
      look();
      if (!waits()) return;
      waiting += 1;
      try {
        await run();
      } finally {
        waiting -= 1;
      }
    },
    /** Resolves once the index is made (its first making). */
    async made() {
      if (!first || closed) return;
      begun ??= new Promise((resolve) => { made = resolve; });
      look();
      void run();
      await begun;
    },
    close() {
      closed = true;
      queue = new Set();
      check = null;
      made?.();
    },
  };
}
