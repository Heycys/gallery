// The texts of many documents of a folder, read for one question about all of them (whose links lead to what is renamed, moved or
// deleted: ./document-lifecycle.mjs relinkPlan and acrossPlan, ./folder-batch-across.mjs linksOf). One after another each read waited
// for the server's other work several times over: 6,001 notes took 33 s before their folder's first rename (0.5.4, measured on a busy
// machine), the field standing there. Eight at once, seen in the order of the list: what the question answers, and the names it says
// first, are those of one after another.
//
//   READ_AT_ONCE                       how many files are read at once
//   eachText(side, docs, visit)        each of `docs` read by `side.textOf`, `visit(doc, got)` called in their order, one at a time (a
//                                      promise of it waited for); no more than READ_AT_ONCE texts are held. A read that throws throws
//                                      where its document stands in the order. `side.textOf(id, { dirs })`: `dirs` is shared by the
//                                      reads of one question (./document-writes.mjs reachedPlainly: whether a folder is reached
//                                      through no link is asked of the disk once a second, not once a file).
//                                      `silent(doc, got)` given: a file that is there and does not read now is read once more, after
//                                      one wait for the whole question (AGAIN_AFTER: never one a file, of a disk that is away), and
//                                      then told to it; `visit` gets null of it, as of one with nothing to read.
//   AGAIN_AFTER                        that wait, in ms
//   eachAtOnce(list, task)             `task(item)` of each, READ_AT_ONCE at a time, all of them waited for

export const READ_AT_ONCE = 8;
export const AGAIN_AFTER = 250;

export async function eachText(side, docs, visit, { atOnce = READ_AT_ONCE, silent = null } = {}) {
  const dirs = new Map();
  const dirsAgain = new Map();
  let waited = null;
  const textOf = async (id) => {
    const got = await side.textOf(id, { dirs, ...(silent ? { said: true } : {}) });
    if (!silent || got?.problem !== "unread") return got;
    await (waited ??= new Promise((resolve) => setTimeout(resolve, AGAIN_AFTER)));
    return side.textOf(id, { dirs: dirsAgain, said: true });
  };
  const reading = [];
  let at = 0;
  while (at < docs.length || reading.length) {
    for (; at < docs.length && reading.length < atOnce; at++) {
      const doc = docs[at];
      // (Settled either way: a later one that fails while an earlier is waited for is no unhandled rejection.)
      reading.push({ doc, read: textOf(doc.id).then((got) => ({ got }), (error) => ({ error })) });
    }
    const { doc, read } = reading.shift();
    const { got, error } = await read;
    if (error) throw error;
    const quiet = silent !== null && got?.problem === "unread";
    if (quiet) silent(doc, got);
    await visit(doc, quiet ? null : got);
  }
}

export async function eachAtOnce(list, task, { atOnce = READ_AT_ONCE } = {}) {
  let at = 0;
  const lane = async () => {
    while (at < list.length) await task(list[at++]);
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, list.length) }, lane));
}
