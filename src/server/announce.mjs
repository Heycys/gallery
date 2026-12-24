// Telling a report's pages of a change of its file (docs/render.md, "Live preview"): once the
// preview takes the file (editor/settle.mjs), never while it is half written (an Agent between two
// edits of one change: its pages keep what they show), and once it has not changed for a moment (an
// Agent's next edit usually follows within it), or at once when the edit service wrote it (a commit,
// a hand-in). Each change asks again, and so does the end of the wait it was given. A change that
// comes while an earlier one is looked at is looked at in its own time: the earlier look, done with
// what it read, leaves it be (it neither tells nor puts the newer look off). Each change puts the look off,
// but never past the moment its run may be told (below): changes closer together than `delay` were
// never looked at while they went on, and their pages told nothing until they stopped. A file held is looked at
// again every RECHECK at least, so a change no event said (a watcher that missed one) is found soon.
// A run of changes that goes on, each within the moment of the one before (a script writing a log, an Agent writing as it
// goes, a patch applied in steps: until C3 its pages saw none of it until it stopped, 10 s and more), is told MOST after
// its first change at the latest, still being written (`early`), and again every MOST while it goes on; a document whose
// last telling took long (a 1 MB Markdown's, 3 s: what its pages then take in costs them more) STRETCH times that, counted
// from that telling's end, so that a run never has it told back to back. A file held starts its run again (a run's
// start is its first change heard since it was last told, or since it was last held, or the first look that found it
// taken): once it is whole, the next edit is waited for as ever. A run told early is told once more when its file is
// quiet, as any change is (even the very text told early: its pages took in the file as it was when each read it, which
// may be a write after that one, the run since put back to it), so that its last take is the run's own as before: kept
// among the versions and counted in the record of edits, one for the run (src/server/folder-runtime.mjs). A text told
// early is not told early again (a file whose time is ahead of the clock, never quiet: it waits for its quiet, as before).
// Its pages are told it is early (the stream's "early"): a page whose reader has words not saved in a block the file left
// out takes nothing in that would have it commit them first (src/editor/page/autosave.mjs heardEarly), so that what the
// writer takes out and puts back in two edits, both told while it writes, is never met by those words as deleted. The telling
// that closes a run told early (`closing`) is told its pages whatever it is, the service's own write too (the reader's commit
// landing in the run's quiet, which a page read meanwhile), so that they know the run is over (C3b's second review: a page
// told early, its run ended by its own commit, heard nothing more, and held on to a section the file no longer had).

export const RECHECK = 1000;
/** A run of changes is told at most this long after its first (ms; more than the quiet a change waits for, settle.mjs QUIET 1500, and the moment its look waits, so that a lone write is told as before). */
export const MOST = 2000;
/** And at least this many times as long as its document's last telling took, after its end. */
export const STRETCH = 2;

/**
 * announce(slug): a report's file changed. `settled(slug)` says where its file stands ({ source,
 * held, wait }: the edit service's), `tell(slug, state)` tells its pages (`state.early`: told before the file was quiet,
 * its run going on; resolving false: told no page, none listening), `delay` (ms) is how long a change waits
 * for the next one before it is looked at, `recheck` as RECHECK, `most` as MOST, `stretch` as STRETCH, `now` the clock.
 * `state.closing`: the telling once quiet of a run told early (its pages told whatever it is).
 */
export function createAnnouncer({ settled, tell, delay = 120, recheck = RECHECK, most = MOST, stretch = STRETCH, now = Date.now }) {
  const timers = new Map(); // slug -> the timer of its next look
  const runs = new Map(); // slug -> when its run of changes started
  const spent = new Map(); // slug -> { cost, ended } of its last telling (ms)
  const telling = new Map(); // slug -> how many of its tellings are on their way
  const early = new Map(); // slug -> the text told early, until the run is told once quiet (or anything else is told)
  // How long until slug's run may be told while it goes on (ms, 0 or less: now): MOST from its start, STRETCH times the last
  // telling's cost from that one's end (a telling on its way: looked at again once it may have ended, never told beside it).
  const due = (slug) => {
    const last = spent.get(slug);
    const after = stretch * (last?.cost ?? 0);
    return telling.get(slug) ? Math.max(after, delay) : Math.max(most - (now() - runs.get(slug)), after - (now() - (last?.ended ?? -Infinity)));
  };
  const look = (slug, after) => {
    clearTimeout(timers.get(slug));
    const timer = setTimeout(async () => {
      const state = await settled(slug).catch(() => ({ source: null, held: false, wait: 0 }));
      if (timers.get(slug) !== timer) return; // a newer change came meanwhile: its look says
      if (state.held) {
        runs.delete(slug);
        return look(slug, Math.min(Math.max(state.wait, 50), recheck));
      }
      let soon = false;
      if (state.wait > 0) {
        if (!runs.has(slug)) runs.set(slug, now());
        const left = due(slug);
        if (left > 0) return look(slug, Math.min(state.wait, left));
        if (early.get(slug) === state.source) return look(slug, state.wait);
        soon = true;
      }
      runs.delete(slug);
      const closing = !soon && early.has(slug);
      if (soon) early.set(slug, state.source);
      else early.delete(slug);
      telling.set(slug, (telling.get(slug) ?? 0) + 1);
      const started = now();
      let told = true;
      try {
        // (`tell` resolving false: it told no page, none listening; so the text is told no page early, and what it cost is no telling's.)
        told = (await tell(slug, soon ? { ...state, early: true } : closing ? { ...state, closing: true } : state)) !== false;
      } finally {
        telling.set(slug, telling.get(slug) - 1);
        if (!telling.get(slug)) telling.delete(slug);
        if (!told) early.delete(slug);
        spent.set(slug, { cost: !told ? (spent.get(slug)?.cost ?? 0) : now() - started, ended: now() });
      }
      // Told early: looked at again once its quiet is over, unless a newer change came meanwhile (its look does).
      if (soon && timers.get(slug) === timer) look(slug, Math.max(state.wait, delay));
    }, after);
    timers.set(slug, timer);
  };
  return (slug, after = delay) => {
    if (!runs.has(slug)) runs.set(slug, now());
    look(slug, Math.min(after, Math.max(0, due(slug))));
  };
}

