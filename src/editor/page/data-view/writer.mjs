// The data viewer's writes (docs/folders.md "Writing a data file"): each edit of the page (a cell, a value, a key, a
// line, a row put at the end or taken out, a column named) one request of POST /__gallery/folder/data-edit, in the order
// they were made, one at a time (the next one names its row by the bytes the last one left: `prepare()` reads the row
// as the page holds it when its turn comes). Each one written gives the step that undoes it (the server's journal): the
// undo stack is those, Ctrl+Z sends the last one (its answer the step that redoes it: the redo stack), a new edit
// empties the redo stack. What is said of each answer is the caller's (`onAnswer`, `onRefused`); `onState()` as what
// waits changes (the workbench's 待保存 and 正在保存…).

/**
 * The writer of document `slug` at `base` (the folder's address) with `token` (the edit service's). Returns { edit(op,
 * { prepare, where, then }) (prepare(op): the op as it goes, its row's hash filled in, or null to drop it; where: what
 * to select once it is undone or redone, { n, col }), later(make, { then }) (an edit made when its turn comes: a paste's,
 * its place in the queue taken at once), undo(), redo(), again(way, back) (a step refused for a while tried again), get
 * pending, get saving, get stepping (the way of an undo or a redo waiting its turn, its step not taken yet: "undo", "redo"
 * or null), settled() (resolves once nothing waits), forget() (the stacks emptied: the file read anew) }. `onStep(task, on)`:
 * a step of 撤销 or 重做 taken (on: true; task.type the kind of write it undoes or redoes, "rewrite" a rewrite of the whole
 * file, task.what what that was) and answered (on: false), so that the page shows one that rewrites the file as it shows the
 * change itself (data-view/structure.mjs). `blocked()` (B4: the table held read only while its 原文 view's words wait, held.mjs):
 * true, nothing is sent, the edit refused as a file held by another program is (`held`: its words on the page's card, 再试一次).
 * `holding()` (split-live: the table following its raw lines in a split window, ../split-follow.mjs): a promise the next write waits
 * for (true: the table writes now, the write goes; false: the right never came, refused as `held` is), or null (it writes now).
 * An Excel workbook's (../sheet-view/edit.mjs), whose writes these are too: `post(body)` sends what goes ({ op }, or { step, request })
 * its own way, a step with an id as an edit has (one whose answer was lost asked again, never done twice); `keptStep` the reasons a
 * step is put back for; `unbacked`: a write that gives no step (`back` null) stands on the stack all the same, and 撤销 stops there
 * (refused `no-back`), never undoing the one before it.
 */
const requestId = () => (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
// A step of 撤销 or 重做 refused for a while (the file held by another program, the server away): put back on its stack,
// to be tried again (the review of MF-14's fixes, its #2); any other refusal (moved-on: the rows changed since) drops it.
const KEPT_STEP = new Set(["held", "locked", "busy", "offline", "write", "readonly"]);

export function createWriter({ base, slug, token, onAnswer, onRefused, onState = () => {}, onStep = () => {}, blocked = () => false, holding = () => null, post = null, keptStep = KEPT_STEP, unbacked = false }) {
  const queue = [];
  let running = false;
  let saving = false;
  let undos = []; // { back, where, type, what }
  let redos = [];
  let settledWaiters = [];

  // A paste (data-view/paste.mjs, MF-14) goes to its own route (POST /__gallery/folder/data-paste); its undoing, as any, a step.
  async function send(body) {
    if (blocked()) return { ok: false, reason: "held" };
    const wait = holding();
    if (wait && !(await wait)) return { ok: false, reason: "held" };
    if (post) return post(body);
    const route = body.op?.kind === "paste" ? "data-paste" : "data-edit";
    const response = await fetch(`${base}/__gallery/folder/${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Gallery-Token": token },
      body: JSON.stringify({ slug, ...body }),
    });
    try {
      return await response.json();
    } catch {
      return { ok: false, reason: "busy" };
    }
  }

  async function run() {
    if (running) return;
    running = true;
    while (queue.length) {
      const task = queue[0];
      saving = true;
      onState();
      let answer;
      let taken = null; // the entry of a step taken from its stack (put back when refused for a while)
      // 撤销 and 重做 take their step when their turn comes: an edit made just before is written (and on the stack) by then.
      // One tried again (`back`) only while it is still the last on its stack (another taken since: nothing to do).
      if (task.way === "undo" || task.way === "redo") {
        const stack = task.way === "undo" ? undos : redos;
        if (!task.back || stack.at(-1)?.back === task.back) taken = stack.pop() ?? null;
        if (taken) {
          task.step = taken.back;
          if (post) task.request = taken.request ??= requestId();
          task.where = taken.where;
          task.type = taken.type ?? null;
          task.what = taken.what ?? null;
          try {
            onStep(task, true);
          } catch (error) {
            console.error(error);
          }
        }
      }
      task.taken = true; // (no longer waiting its turn: `stepping`)
      try {
        // An edit made at its turn (a paste: the rows it lands on read and checked once the edits before it are answered,
        // so that 撤销, 重做 and the edits after it wait behind it): none made (refused, said by its maker) is dropped.
        if (task.make) {
          let made = null;
          try {
            made = await task.make();
          } catch (error) {
            console.error(error);
          }
          if (made?.op) {
            task.op = made.op;
            task.prepare = made.prepare ?? null;
            task.where = made.where ?? null;
            if (typeof task.op.request !== "string") task.op.request = requestId();
          }
        }
        if (task.way && !task.step) answer = { ok: false, reason: taken ? "no-back" : "nothing" };
        else if (task.step) answer = await send({ step: task.step, ...(post ? { request: task.request } : {}) });
        else if (task.make && !task.op) answer = { ok: true, same: true, dropped: true };
        else {
          const op = task.prepare ? task.prepare(task.op) : task.op;
          task.sent = op; // what went: its answer says what this page's own write left (the next edits carried on by it)
          answer = op ? await send({ op }) : { ok: true, same: true, dropped: true };
        }
      } catch {
        answer = { ok: false, reason: "offline" };
      }
      queue.shift();
      if (answer.ok && !answer.same && (answer.back || unbacked)) {
        // (Its kind kept: the step that undoes a rewrite of the whole file rewrites it again, shown so as it goes.)
        const entry = { back: answer.back ?? null, where: task.where ?? { n: answer.n }, type: answer.type ?? null, what: answer.what ?? null };
        if (task.way === "undo") redos.push(entry);
        else {
          undos.push(entry);
          if (task.way !== "redo") redos = [];
        }
      } else if (taken && !answer.ok && (keptStep.has(answer.reason) || answer.reason === "no-back")) {
        // Put back before the next task is taken (the queue is one at a time): the stacks as they were.
        (task.way === "undo" ? undos : redos).push(taken);
        task.kept = true;
      }
      try {
        if (answer.ok) onAnswer(answer, task);
        else onRefused(answer, task);
        task.then?.(answer);
      } catch (error) {
        console.error(error);
      }
      if (taken) {
        try {
          onStep(task, false);
        } catch (error) {
          console.error(error);
        }
      }
    }
    saving = false;
    running = false;
    onState();
    const waiters = settledWaiters;
    settledWaiters = [];
    waiters.forEach((resolve) => resolve());
  }

  const add = (task) => {
    queue.push(task);
    onState();
    void run();
  };

  return {
    edit(op, { prepare = null, where = null, then = null, label = null } = {}) {
      // Its id (`request`, the same when 再试一次 sends it again): an edit the server wrote whose answer was lost is
      // answered again, never written twice (folder-data.mjs edit).
      if (op && typeof op === "object" && typeof op.request !== "string") op.request = requestId();
      add({ op, prepare, where, then, label });
    },
    /**
     * An edit made when its turn comes: `make()` (async, never waiting on settled()) gives { op, prepare, where } or null
     * (nothing to write: no step, the stacks as they were). Its place in the queue is taken now (the review of MF-14's
     * fixes, its #9: a Ctrl+Z pressed right after a Ctrl+V undoes the paste, never the edit before it).
     */
    later(make, { then = null } = {}) {
      add({ make, then });
    },
    /** The last edit undone (one still on its way: once written), when its turn comes. */
    undo() {
      add({ way: "undo" });
    },
    redo() {
      add({ way: "redo" });
    },
    /** A step refused for a while (`back`, put back on its stack) tried again: only while it is still the last there. */
    again(way, back) {
      if (way === "undo" || way === "redo") add({ way, back });
    },
    get pending() {
      return queue.length > 0;
    },
    get saving() {
      return saving;
    },
    get stepping() {
      return queue.find((task) => task.way && !task.taken)?.way ?? null;
    },
    get canUndo() {
      return undos.length > 0;
    },
    get canRedo() {
      return redos.length > 0;
    },
    settled: () => (queue.length || running ? new Promise((resolve) => settledWaiters.push(resolve)) : Promise.resolve()),
    forget() {
      undos = [];
      redos = [];
    },
  };
}
