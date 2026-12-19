import { halfWritten } from "./source/whole.mjs";
import { hashOf } from "./source/html.mjs";

// When the preview takes a report's file (docs/editor.md, "Writing"): an Agent changes a structure
// in several edits, and the file between them is half written (source/whole.mjs). Such a file is
// held: its pages are not told of it (they keep what they show), no commit is applied to it and no
// page is served it while it is held (each waits a while for it: WAIT; a page's load is then served
// what the preview last took). It is taken once it is whole again, or once it has not been written
// for HOLD (an Agent's next edit of the change comes sooner, however slow its change) or has been
// held for LIMIT from the write that made it so (a file that stays so is its author's, odd as it is:
// the checks speak of it), and then what made it odd holds it no more, so that a sign of a new
// half-written change still does (a sign is told from another of its kind by its tag as written).
// Its pages are told of a write once the file is taken and has not changed for QUIET (an Agent's
// next edit usually follows within it), or at once when the write was the edit service's own (a
// commit's, an export's hand-in: whole, and nothing follows it). A sign may say how long it holds a file at most
// (`limit`, ms from the write that made it so: a Markdown file emptied, or with a code fence left open, which a writer
// finishing its write ends within moments and which CommonMark reads as it is: editor/formats.mjs markdownSigns), and
// a sign of a change from the file taken before (`changed`: emptied) is none of a file the preview has not taken yet.

export const HOLD = 30000; // a half-written file is held until it has not been written for this long
export const LIMIT = 120000; // and at most this long after the write that made it so
export const QUIET = 1500; // a file is told its pages once it has not changed for this long
export const WAIT = 10000; // a commit, a page's load or the revert check waits at most this long for a held file

// The signs as counts by what they are and their tag (their lines move as the file changes around them).
const counted = (signs) => signs.reduce((counts, { key, tag }) => counts.set(`${key}\n${tag}`, (counts.get(`${key}\n${tag}`) ?? 0) + 1), new Map());

/**
 * The state of each report's file as the preview takes it. `now`: the clock; `hold`, `limit`,
 * `quiet`: as HOLD, LIMIT and QUIET; `halfWritten(source)`: the signs of a file half written (source/whole.mjs's, an
 * HTML document's; a format's own: editor/formats.mjs). judge(slug, { source, mtime, at }) says where a file read now
 * stands (`at`: the clock's `now()` before it was read, else now): { held, signs (what holds it), wait (ms: until it
 * may be taken, or its pages told of it), own (the service's own write), taken (held: the text last taken of it, which its
 * pages show; undefined when none was) }; peek(slug, { source, mtime, at }): the same said, nothing of the state changed (a reader that
 * is no page: the data cards); wrote(slug, text): the service wrote that text; state(slug): what it keeps of it (the tests').
 */
export function createSettle({ now = Date.now, hold = HOLD, limit = LIMIT, quiet = QUIET, halfWritten: signsOf = halfWritten } = {}) {
  const held = new Map(); // slug -> when the write that made it half written was made
  const accepted = new Map(); // slug -> the signs of the file last taken (counts): they hold it no more
  const last = new Map(); // slug -> the text of the file last taken
  const own = new Map(); // slug -> the hash of what the service last wrote
  const known = new Map(); // slug -> { hash, signs }: the file last judged, not parsed again

  // Where file `source` (its signs `signs`, its time `mtime`) stands of the state as it is, nothing changed: taken
  // ({ held: false, wait, own }) or held ({ held: true, since: when its hold started, holding: the signs that hold it, wait }).
  // `at`: when it was asked (before the file was read: the edit service's settled), else now.
  function decide(slug, source, mtime, signs, at = now()) {
    if (own.get(slug) === hashOf(source)) return { held: false, wait: 0, own: true };
    const before = accepted.get(slug) ?? new Map();
    // A sign of a change from the file taken before (`changed`: a Markdown file emptied) is none of a file not taken yet.
    const counts = counted(last.has(slug) ? signs : signs.filter((sign) => !sign.changed));
    const fresh = [...counts].some(([sign, count]) => count > (before.get(sign) ?? 0));
    if (fresh) {
      const written = Math.min(mtime, at); // its last write
      const since = held.get(slug) ?? written;
      const holding = signs.filter(({ key, tag }) => counts.get(`${key}\n${tag}`) > (before.get(`${key}\n${tag}`) ?? 0));
      // A sign that holds a file a while at most (`limit`: a Markdown file's): the least of theirs.
      const most = Math.min(limit, ...holding.map((sign) => (Number.isFinite(sign.limit) ? sign.limit : limit)));
      const wait = Math.min(hold - (at - written), most - (at - since));
      if (wait > 0) return { held: true, since, holding, wait };
    }
    return { held: false, wait: Math.min(quiet, Math.max(0, quiet - (at - mtime))), own: false };
  }

  return {
    wrote(slug, text) {
      own.set(slug, hashOf(text));
    },
    // The clock it judges by, for `at` (C3: a file's quiet counted from before it was read, as its time was, never from
    // after its signs were worked out, or after a busy server came back to it: a large document's telling, seconds of work,
    // took a file written every second for quiet, its run told "once quiet" in its middle, a version kept each time).
    now,
    judge(slug, { source, mtime, at }) {
      if (source === null) {
        held.delete(slug);
        last.delete(slug);
        return { held: false, signs: [], wait: 0, own: false };
      }
      const hash = hashOf(source);
      let signs = known.get(slug)?.hash === hash ? known.get(slug).signs : null;
      if (!signs) {
        signs = signsOf(source);
        known.set(slug, { hash, signs });
      }
      const decided = decide(slug, source, mtime, signs, at);
      if (decided.held) {
        held.set(slug, decided.since);
        return { held: true, signs: decided.holding, wait: decided.wait, own: false, taken: last.get(slug) };
      }
      held.delete(slug);
      accepted.set(slug, counted(signs));
      last.set(slug, source);
      return { held: false, signs: [], wait: decided.wait, own: decided.own };
    },
    // Where a file read now stands, as judge() says it, nothing of the state changed (no hold started, nothing taken): what
    // a reader that is no page reads it by (the data cards across folders, 3e's review: a card's read in the middle of an
    // edit never takes a write the pages are not told of yet).
    peek(slug, { source, mtime, at }) {
      if (source === null) return { held: false, signs: [], wait: 0, own: false };
      const signs = known.get(slug)?.hash === hashOf(source) ? known.get(slug).signs : signsOf(source);
      const decided = decide(slug, source, mtime, signs, at);
      return decided.held
        ? { held: true, signs: decided.holding, wait: decided.wait, own: false, taken: last.get(slug) }
        : { held: false, signs: [], wait: decided.wait, own: decided.own };
    },
    // What it keeps of document `slug` (the tests'): { held (ms, when a hold started; null), accepted ([sign, count]),
    // last (the text last taken; null) }.
    state(slug) {
      return { held: held.get(slug) ?? null, accepted: [...(accepted.get(slug) ?? [])], last: last.get(slug) ?? null };
    },
  };
}
