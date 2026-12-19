import { handGrant, readWhy, stayWhy } from "./handover.mjs";
import { grantOf, receiptOf } from "./save-receipt.mjs";

// A document's session and its views (docs/folders.md "Sessions and views"; the multi-host plan's H3): one document shown in
// several views at once (a host's panels, the workbench's panes) is one session, and what is the document's is the session's: which
// view may write it (one at a time), the version last confirmed, the requests on their way, a recovery draft kept for it, a
// handover under way and the last one. What is a view's is its own: the page it shows and the connection to that page, the page's
// state, a handle bound to that page, its place (scroll, selection, zoom, kind). The views' half is the workbench's panes
// (src/workbench/app/session/panes.ts) made into something to make any number of; the session's half the workbench's handover
// (state/doc-sessions.ts, ./handover.mjs) by a document's key. Pure: no DOM, no React, no Node, no disk, a store of its own (the
// workbench's lib/store.ts's shape: get, set, subscribe), so a host's SDK, the embed's server and the workbench read it alike.
// tests/unit/view-sessions.mjs.
//
// A document's key (`docKey`): who shows it (the host), where it is (the workspace; none for a document of no place, a snapshot's),
// who gives it (the provider: "snapshot", "buffer", "file") and its id there (a snapshot's id, a buffer's, the FileRegistry's file
// id). A path is never part of it: two workspaces' `docs/report.md`, two hosts' one file, are sessions apart.
//
// A view's connection (`conn`), as the workbench's session connection is: `subscribe(fn)` (fn called at once with the page's
// snapshot, then with each new one; returns the unsubscribe), `command(name, fields, timeout)` (a promise of the page's reply,
// `{ ok, reason, … }`) and `dispose()`. A snapshot says `connected` (the page there and ready), `commands` (what it answers) and
// `flags` (`pending`, `saving`, `offline`, `editing` …); a view's state is the snapshot with the key (`stateOf`).

/** A hand given to the next view of a document is good this long (the workbench's state/doc-sessions.ts HAND_FOR). */
export const HAND_FOR = 15000;

/** What a handover grants the view it goes to, best first: edit (writes), read (shows, writes nothing), stay (not handed over). */
export const GRANTS = Object.freeze(["edit", "read", "stay"]);
const GRANT_RANK = Object.freeze({ edit: 0, read: 1, stay: 2 });

/** The receipt where no page of the document was asked: nothing waited, no version to stand by (the workbench's guard.ts NO_PAGE). */
export const NO_PAGE = Object.freeze({ outcome: "nothing", version: null, stored: true, reason: "", text: null, name: null });

/** A view's state with no page attached (the default `empty`). */
export const NO_VIEW = Object.freeze({ key: null, connected: false, commands: Object.freeze([]), flags: Object.freeze({}) });

// ---------- a store ----------

/**
 * A store as the workbench's lib/store.ts makes one (its `useStore` reads this one too): `get()`, `set(value | fn)` (said to every
 * listener unless the value is the one it holds, `Object.is`), `subscribe(fn)` → the unsubscribe.
 */
export function createStore(initial) {
  let state = initial;
  const listeners = new Set();
  return {
    get: () => state,
    set(next) {
      const value = typeof next === "function" ? next(state) : next;
      if (Object.is(value, state)) return;
      state = value;
      listeners.forEach((fn) => fn());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

// ---------- the key ----------

/**
 * A document's key: `doc/<host>/<workspace>/<provider>/<id>`, each part as `encodeURIComponent` writes it, so no two documents share
 * one whatever their parts hold ("/", ":", "%"). host, provider and id are strings, none empty (a TypeError otherwise: a key with no
 * host would be every host's); workspace a string or none (null, undefined or "" alike: a document of no workspace). Any other field
 * (a path, a name) is not read.
 */
export function docKey({ host, workspace = null, provider, id } = {}) {
  for (const [name, value] of [["host", host], ["provider", provider], ["id", id]]) {
    if (typeof value !== "string" || !value) throw new TypeError(`docKey: ${name} must be a string that is not empty`);
  }
  if (workspace !== null && workspace !== undefined && typeof workspace !== "string") throw new TypeError("docKey: workspace must be a string or none");
  return `doc/${[host, workspace ?? "", provider, id].map(encodeURIComponent).join("/")}`;
}

/** A key read back: `{ host, workspace, provider, id }` (workspace null for none), or null for anything docKey does not write so. */
export function parseDocKey(key) {
  if (typeof key !== "string") return null;
  const parts = key.split("/");
  if (parts.length !== 5 || parts[0] !== "doc") return null;
  let host, workspace, provider, id;
  try {
    [host, workspace, provider, id] = parts.slice(1).map(decodeURIComponent);
  } catch {
    return null;
  }
  if (!host || !provider || !id) return null;
  const read = { host, workspace: workspace || null, provider, id };
  return docKey(read) === key ? read : null;
}

// ---------- what a view's state says ----------

/** Something of the reader's still waits on the page (a pause before a save, or a save under way). */
export const isPending = (state) => Boolean(state?.connected && (state.flags?.pending || state.flags?.saving));

/** The page answers command `name`. */
export const canDo = (name, state) => Boolean(state?.connected && state.commands?.includes(name));

/** The page cannot reach the server. */
export const isOffline = (state) => Boolean(state?.flags?.offline);

/** The version of the document the page last said (its own `version`, or the one its caret or selection carries), or null. */
export const versionOf = (state) => state?.version ?? state?.focus?.caret?.version ?? state?.focus?.selection?.version ?? null;

// ---------- the views ----------

/**
 * The views of a window, a host or a server: `createViewSessions({ views, empty, stateOf, pending, versionOf })`.
 * - `views`: the ids of views made at once, in order (the workbench's fixed panes `a`, `b`); any other id is made as it is first
 *   attached, focused, kept or asked for its store. The first view made is focused.
 * - `empty`: the state of a view with no page (NO_VIEW); `stateOf(snapshot, key)`: a view's state from its page's snapshot
 *   (`{ ...snapshot, key }`; the workbench's says it as `slug`); `pending`, `versionOf`: how a state says words wait, and its version.
 *
 * Each view is one store of its state (`store(id)`), and `facade` is the focused view's, a mirror swapped whole for the other's as the
 * focus moves (`focus(id)`): what reads the one page a window shows (a top bar, a title, the keys) reads `facade`. A view's page:
 * `attach(id, key, conn, { keepPrevious })` makes `conn` the page view `id` shows of document `key`, the page it showed before
 * disposed (`keepPrevious`: let go of, not disposed, its state no longer the view's: a page kept out of sight to be shown again);
 * `detach(id, { key, keep })` lets the view's page go (given a key, only when the page shown is of it; `keep`: not disposed). Every
 * id left out (undefined, null) is the focused view's.
 *
 * A handle (`bind(id)`) is bound to the view and the page it shows as it is made: `{ view, key, version, alive(), state(), can(),
 * command(), waitFor() }`; what waits on a page beyond its first moment holds one, so a focus moving elsewhere leaves it on that page.
 * Each page the view lets go (attached anew, detached, or gone from its frame and another come in its place: the snapshot saying
 * `connected` false after true) counts the view on, and a handle of an earlier count is dead: its commands answer
 * `{ ok: false, reason: "gone" }` and reach no other page, `waitFor` answers false at once or as it happens, `state()` is `empty`.
 * A handle of a view with no page: its commands `offline`.
 *
 * `keep(id, place)` and `place(id)`: what of the view is its own to show it again where it was (scroll, selection, zoom, kind: any
 * fields), kept across its pages until the view is dropped. `drop(id)` lets the view go for good (its page disposed unless `keep`),
 * the focus to the first view left.
 */
export function createViewSessions({ views: initial = [], empty = NO_VIEW, stateOf = (snapshot, key) => ({ ...snapshot, key }), pending = isPending, versionOf: versionIn = versionOf } = {}) {
  const views = new Map();
  let focus = null;
  const facade = createStore(empty);

  const make = (id) => {
    let view = views.get(id);
    if (view) return view;
    view = { id, store: createStore(empty), current: null, epoch: 0, place: null };
    views.set(id, view);
    if (focus === null) {
      focus = id;
      facade.set(view.store.get());
    }
    return view;
  };
  for (const id of initial) make(id);
  const which = (id) => (id === undefined || id === null ? focus : id);
  const named = (id) => {
    const at = which(id);
    if (at === null) throw new TypeError("view-sessions: no view given and none focused");
    return at;
  };
  const viewOf = (id) => views.get(which(id)) ?? null;
  // A view's state into its own store, and into the facade when it is the focused one.
  const put = (view, state) => {
    view.store.set(state);
    if (view.id === focus) facade.set(state);
  };

  function detach(id, { key, keep = false } = {}) {
    const view = viewOf(id);
    if (!view?.current || (key && view.current.key !== key)) return;
    view.current.unsubscribe();
    if (!keep) view.current.conn.dispose();
    view.current = null;
    view.epoch += 1;
    put(view, empty);
  }

  function attach(id, key, conn, { keepPrevious = false } = {}) {
    const at = named(id);
    detach(at, { keep: keepPrevious });
    const view = make(at);
    view.epoch += 1;
    let connected = false;
    const unsubscribe = conn.subscribe((snapshot) => {
      // The page gone (unloaded, or another loaded in its frame): the one that connects next is another page, which no handle bound
      // on this one may reach.
      if (connected && !snapshot.connected) view.epoch += 1;
      connected = snapshot.connected;
      put(view, stateOf(snapshot, key));
    });
    view.current = { key, conn, unsubscribe };
  }

  function drop(id, { keep = false } = {}) {
    const at = which(id);
    if (!views.has(at)) return false;
    detach(at, { keep });
    views.delete(at);
    if (focus === at) {
      focus = views.size ? views.keys().next().value : null;
      facade.set(focus === null ? empty : views.get(focus).store.get());
    }
    return true;
  }

  function focusView(id) {
    const view = make(named(id));
    if (focus === view.id) return;
    focus = view.id;
    facade.set(view.store.get());
  }

  const stateIn = (id) => viewOf(id)?.store.get() ?? empty;
  const keyOf = (id) => viewOf(id)?.current?.key ?? null;
  const shown = () => [focus, ...[...views.keys()].filter((id) => id !== focus)].filter((id) => id !== null && views.get(id)?.current);

  function waitIn(store, test, timeout, live = () => true) {
    return new Promise((resolve) => {
      if (!live()) { resolve(false); return; }
      if (test(store.get())) { resolve(true); return; }
      const done = (value) => { clearTimeout(timer); unsub(); resolve(value); };
      const timer = setTimeout(() => done(false), timeout);
      const unsub = store.subscribe(() => {
        if (!live()) done(false);
        else if (test(store.get())) done(true);
      });
    });
  }

  function bind(id) {
    const at = which(id);
    const view = at === null ? null : views.get(at) ?? null;
    const conn = view?.current?.conn ?? null;
    const epoch = view?.epoch ?? 0;
    const alive = () => conn !== null && view.epoch === epoch && view.current?.conn === conn;
    const state = () => (alive() ? view.store.get() : empty);
    return {
      view: at,
      key: view?.current?.key ?? null,
      version: conn ? versionIn(view.store.get()) : null,
      alive,
      state,
      can: (name) => canDo(name, state()),
      command: (name, fields, timeout) => (!conn ? Promise.resolve({ ok: false, reason: "offline" })
        : alive() ? conn.command(name, fields, timeout) : Promise.resolve({ ok: false, reason: "gone" })),
      waitFor: (test, timeout) => waitIn(view?.store ?? facade, test, timeout, alive),
    };
  }

  function keep(id, place) {
    const view = make(named(id));
    view.place = Object.freeze({ ...(view.place ?? {}), ...place });
    return view.place;
  }

  return {
    /** The focused view's state, a mirror of its store. */
    facade,
    /** The focused view's id (null while there is no view). */
    focused: () => focus,
    focus: focusView,
    /** Every view's id, in the order they were made. */
    ids: () => [...views.keys()],
    state: stateIn,
    store: (id) => make(named(id)).store,
    connection: (id) => viewOf(id)?.current?.conn ?? null,
    keyOf,
    /** The views with a page attached, the focused one first, then in the order they were made. */
    shown,
    /** The views showing document `key` (or whose key `key(key, id)` takes), as `shown` orders them. */
    showing: (key) => shown().filter((id) => (typeof key === "function" ? key(keyOf(id), id) : keyOf(id) === key)),
    attach,
    detach,
    drop,
    /** Words wait on the page of that state (the focused view's by default). */
    isPending: (state = facade.get()) => pending(state),
    /** Words wait on any view's page. */
    anyPending: () => [...views.values()].some((view) => pending(view.store.get())),
    /** The page of that state (the focused view's by default) answers command `name`. */
    can: (name, state = facade.get()) => canDo(name, state),
    /** Wait, at most `timeout` ms, for view `id`'s state to pass `test` (its page may go and come back meanwhile): false when the time is up. */
    waitFor: (id, test, timeout) => waitIn(make(named(id)).store, test, timeout),
    bind,
    keep,
    place: (id) => viewOf(id)?.place ?? null,
  };
}

// ---------- the documents' sessions ----------

/**
 * Two versions are one: strings (or numbers) equal, objects (the DocumentService's four parts) of the same fields and values, in any
 * order; none (null, undefined) is never the same as anything, itself included.
 */
export function sameVersion(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (typeof a !== "object" || typeof b !== "object") return a === b;
  return stableJson(a) === stableJson(b);
}
const stableJson = (value) => JSON.stringify(value, (_, part) => (part && typeof part === "object" && !Array.isArray(part)
  ? Object.fromEntries(Object.keys(part).sort().map((name) => [name, part[name]])) : part));

/**
 * The sessions of documents by key: `createDocSessions({ handFor, now, same, alive })`. Each says (`get(key)`, frozen, and the
 * store `store`: `{ [key]: session }`, a new object at each change):
 *   writer    the view that may write it, or null (none yet, or the one that did let go);
 *   version   the document's version last confirmed (by a handover, a save's answer, a read): what the writer's next save goes on;
 *   handing   `{ from, to, at }` while a handover is under way, else null;
 *   last      the last handover that moved anything: `{ view, from, grant, why, at }` (`view` the one it went to), or null;
 *   inflight  how many requests are on their way (`inflight(key)` lists them);
 *   draft     the recovery draft kept for it (`keepDraft`), or null.
 * `alive(view)` (every view by default) says whether a view still is: a writer that is not holds nothing, so a claim takes it, and a
 * handover to one that is not is refused.
 *
 * One view writes (D10 of the plan): `claimWriter(key, view)` → `{ grant, why, writer }`: `edit` when no live view writes (the view
 * becomes the writer) or the view is the writer; else `read`, why `writer` (another view writes) or `handing` (a handover is under
 * way). `release(key, view)` as a view goes (its writing and any handover of it ended).
 *
 * A handover (`handOver(key, from, to, receipt, { editing, shown })`): view `from` (the writer) was asked to hand in what waited
 * (`askHand`, `askViews`) and answered `receipt`; what view `to` may do is ./handover.mjs's `handGrant` of it, as the workbench's B2
 * reads it. `edit`: `to` writes, at the receipt's version (none where `from` edited nothing or nobody was asked: `to` reads the
 * document first); `read`: `to` shows it and writes nothing (why: readWhy's `stored`, words kept in a draft alone, or `version`,
 * none said), `from` still the writer while it is, a hand of `read` kept for `to` (`takeHand`, once, within `handFor`); `stay`:
 * nothing moves (why: stayWhy's `cards`, `late`, `waiting`, `page`, `lost`). Refused as `stay` whatever the receipt: `handing`, another
 * handover under way (`beginHand`'s); `writer`, a live view other than `from` and `to` writes now (the one to ask); `gone`, `to` is not.
 * A handover decided elsewhere (`handed(key, from, to, { grant, why, version, at })`: the workbench's B2, which reads its own page's
 * receipt, its state/doc-sessions.ts) is recorded as handOver records its grant, refusing nothing: `edit` moves the writer to `to` at
 * `version` (none by default), `read` keeps a hand of read for `to` (why the one given), anything else moves nothing (null); `at`
 * when, now by default. It answers the session's last.
 *
 * Requests on their way (`sent(key, request, { view, gen })`, `answered(key, request, { version })`): each sent counted in order; an
 * answer with a version confirms it only when its request went after the one that confirmed the version held (a late answer of an
 * older one never takes the version back), and a handover's edit confirms its receipt's over every request sent before it; an
 * answer of a request not on its way (answered already, or never sent) is `known: false` and changes nothing. `confirm(key,
 * version)` holds a version read (the document read again): an answer of a request still on its way may confirm a later one.
 *
 * A recovery draft (`keepDraft(key, { base, … })`, `dropDraft`): `recovery(key, current)` → null, or `{ act, draft, current }`:
 * `restore` when the draft's base is the version now (put it back, saved as usual), `compare` when it is not (shown beside the
 * document's, the reader choosing; never written over it).
 */
export function createDocSessions({ handFor = HAND_FOR, now = () => Date.now(), same = sameVersion, alive = () => true } = {}) {
  const docs = new Map();
  const store = createStore(Object.freeze({}));

  const make = (key) => {
    if (typeof key !== "string" || !key) throw new TypeError("doc-sessions: a key must be a string that is not empty");
    let record = docs.get(key);
    if (!record) {
      record = { key, writer: null, version: null, versionSeq: 0, seq: 0, handing: null, last: null, inflight: new Map(), draft: null, hands: new Map() };
      docs.set(key, record);
    }
    return record;
  };
  const shownOf = (record) => Object.freeze({ key: record.key, writer: record.writer, version: record.version, handing: record.handing, last: record.last, inflight: record.inflight.size, draft: record.draft });
  const publish = (key) => {
    const record = docs.get(key);
    store.set((state) => {
      const next = { ...state };
      if (record) next[key] = shownOf(record);
      else delete next[key];
      return Object.freeze(next);
    });
  };
  const liveWriter = (record) => (record.writer !== null && alive(record.writer) ? record.writer : null);
  const viewGiven = (view, what) => {
    if (view === null || view === undefined) throw new TypeError(`doc-sessions: ${what} must be a view`);
  };

  function claimWriter(key, view) {
    viewGiven(view, "the view claiming");
    const record = make(key);
    if (record.writer === view) return Object.freeze({ grant: "edit", why: null, writer: view });
    if (record.handing) return Object.freeze({ grant: "read", why: "handing", writer: record.writer });
    if (liveWriter(record) !== null) return Object.freeze({ grant: "read", why: "writer", writer: record.writer });
    record.writer = view;
    publish(key);
    return Object.freeze({ grant: "edit", why: null, writer: view });
  }

  function release(key, view) {
    const record = docs.get(key);
    if (!record) return false;
    const was = record.writer === view;
    const handing = Boolean(record.handing && (record.handing.from === view || record.handing.to === view));
    if (was) record.writer = null;
    if (handing) record.handing = null;
    record.hands.delete(view);
    if (was || handing) publish(key);
    return was;
  }

  function beginHand(key, from, to) {
    viewGiven(to, "the view handed to");
    const record = make(key);
    if (record.handing && (record.handing.from !== from || record.handing.to !== to)) return false;
    record.handing = Object.freeze({ from: from ?? null, to, at: now() });
    publish(key);
    return true;
  }

  function endHand(key) {
    const record = docs.get(key);
    if (!record?.handing) return;
    record.handing = null;
    publish(key);
  }

  function handOver(key, from, to, receipt, { editing = true, shown = true } = {}) {
    viewGiven(to, "the view handed to");
    const record = make(key);
    const read = receiptOf(receipt);
    const answer = (grant, why) => Object.freeze({ grant, why, writer: record.writer, version: record.version, receipt: read });
    if (record.handing && (record.handing.from !== (from ?? null) || record.handing.to !== to)) return answer("stay", "handing");
    const writer = liveWriter(record);
    const ours = record.handing !== null;
    const settle = (grant, why) => {
      if (ours) record.handing = null;
      publish(key);
      return answer(grant, why);
    };
    if (writer !== null && writer !== from && writer !== to) return settle("stay", "writer");
    if (!alive(to)) return settle("stay", "gone");
    const grant = handGrant(read, { editing, shown });
    const at = now();
    const why = grant === "edit" ? null : grant === "read" ? readWhy(read) : stayWhy(read);
    move(record, from, to, grant, why, read.version, at);
    return settle(grant, why);
  }

  // What a handover moves once its grant is known (handOver's, and handed's of a grant decided elsewhere): edit, `to` the writer at
  // `version` and its hand gone; read, a hand of read kept for `to`; the session's last either way. Anything else moves nothing.
  function move(record, from, to, grant, why, version, at) {
    if (grant === "edit") {
      record.writer = to;
      record.version = version ?? null;
      record.versionSeq = record.seq;
      record.hands.delete(to);
    } else if (grant === "read") {
      record.hands.set(to, Object.freeze({ grant, why, from: from ?? null, at }));
    } else return false;
    record.last = Object.freeze({ view: to, from: from ?? null, grant, why, at });
    return true;
  }

  function handed(key, from, to, { grant, why = null, version = null, at = now() } = {}) {
    viewGiven(to, "the view handed to");
    if (grant !== "edit" && grant !== "read") return null;
    const record = make(key);
    move(record, from, to, grant, why, version, at);
    if (record.handing && record.handing.from === (from ?? null) && record.handing.to === to) record.handing = null;
    publish(key);
    return record.last;
  }

  function takeHand(key, view, at = now()) {
    const record = docs.get(key);
    const hand = record?.hands.get(view);
    record?.hands.delete(view);
    if (!hand || at - hand.at > handFor) return null;
    return Object.freeze({ grant: hand.grant, why: hand.why, from: hand.from });
  }

  const copyOf = (entry) => Object.freeze({ request: entry.request, view: entry.view, gen: entry.gen, seq: entry.seq, at: entry.at, sends: entry.sends });

  function sent(key, request, { view = null, gen = null } = {}) {
    if (typeof request !== "string" || !request) throw new TypeError("doc-sessions: a request's id must be a string that is not empty");
    const record = make(key);
    const was = record.inflight.get(request);
    if (was) {
      was.sends += 1;
      was.at = now();
      return copyOf(was);
    }
    record.seq += 1;
    const entry = { request, view, gen, seq: record.seq, at: now(), sends: 1 };
    record.inflight.set(request, entry);
    publish(key);
    return copyOf(entry);
  }

  function answered(key, request, { version } = {}) {
    const record = docs.get(key);
    const entry = record?.inflight.get(request);
    if (!entry) return Object.freeze({ known: false, newest: false, version: record?.version ?? null });
    record.inflight.delete(request);
    let newest = false;
    if (version !== undefined && version !== null && entry.seq > record.versionSeq) {
      record.version = version;
      record.versionSeq = entry.seq;
      newest = true;
    }
    publish(key);
    return Object.freeze({ known: true, newest, version: record.version, view: entry.view, gen: entry.gen });
  }

  function confirm(key, version) {
    const record = make(key);
    record.version = version ?? null;
    publish(key);
  }

  function keepDraft(key, draft) {
    const record = make(key);
    record.draft = Object.freeze({ ...draft, at: draft?.at ?? now() });
    publish(key);
    return record.draft;
  }

  function dropDraft(key) {
    const record = docs.get(key);
    if (!record?.draft) return false;
    record.draft = null;
    publish(key);
    return true;
  }

  function recovery(key, current = docs.get(key)?.version ?? null) {
    const draft = docs.get(key)?.draft ?? null;
    if (!draft) return null;
    return Object.freeze({ act: same(draft.base, current) ? "restore" : "compare", draft, current });
  }

  function close(key) {
    if (!docs.delete(key)) return false;
    publish(key);
    return true;
  }

  // The sessions holding nothing let go of: no live writer, nothing on its way, no draft, no handover, no hand still good.
  function sweep(at = now()) {
    const gone = [];
    for (const [key, record] of docs) {
      for (const [view, hand] of record.hands) if (at - hand.at > handFor) record.hands.delete(view);
      if (liveWriter(record) === null && !record.inflight.size && !record.draft && !record.handing && !record.hands.size) gone.push(key);
    }
    for (const key of gone) close(key);
    return gone;
  }

  return {
    store,
    /** Document `key`'s session as it stands (frozen), or null where there is none. */
    get: (key) => store.get()[key] ?? null,
    keys: () => [...docs.keys()],
    writerOf: (key) => docs.get(key)?.writer ?? null,
    claimWriter,
    release,
    beginHand,
    endHand,
    handOver,
    handed,
    takeHand,
    lastHand: (key) => docs.get(key)?.last ?? null,
    sent,
    answered,
    inflight: (key) => [...(docs.get(key)?.inflight.values() ?? [])].map(copyOf),
    confirm,
    keepDraft,
    dropDraft,
    draftOf: (key) => docs.get(key)?.draft ?? null,
    recovery,
    close,
    sweep,
  };
}

// ---------- asking a view to hand a document over ----------

/**
 * Ask the page a handle is bound to to hand in what waits, for a handover (B2's strict leave, the workbench's guard.ts handOver one
 * pane at a time): `{ receipt, asked }`, receipt ./save-receipt.mjs receiptOf's. A handle of no page: NO_PAGE, not asked. Its page
 * not connected (reloading itself): waited for within `within` ms, then asked; gone meanwhile (`gone`) or not connected in time
 * (`timeout`), the receipt of no answer (stay: its last moment may have kept words). Asked with `command` and `fields` (the
 * workbench's `prepare-close` with `{ hold: true }`: the page hands in but does not ready itself to go); a receipt `stored` while
 * the page reaches the server waits, within the same time, for nothing to wait on it and asks again, for the version now written.
 */
export async function askHand(handle, { within = 5000, command = "prepare-close", fields = { hold: true }, pending = isPending, offline = isOffline, clock = () => Date.now() } = {}) {
  if (!handle || handle.key === null) return { receipt: NO_PAGE, asked: false };
  const started = clock();
  const rest = () => Math.max(0, within - (clock() - started));
  const gone = () => ({ ok: false, reason: "gone" });
  if (!handle.alive()) return { receipt: receiptOf(gone()), asked: true };
  if (!handle.state().connected) {
    await handle.waitFor((state) => state.connected, within);
    if (!handle.alive()) return { receipt: receiptOf(gone()), asked: true };
    if (!handle.state().connected) return { receipt: receiptOf({ ok: false, reason: "timeout" }), asked: true };
  }
  let receipt = receiptOf(await handle.command(command, fields, rest()).catch(gone));
  if (receipt.outcome === "stored" && !offline(handle.state())) {
    await handle.waitFor((state) => !pending(state) || offline(state), rest());
    const state = handle.state();
    // Asked again only of the page still there, connected and done; otherwise the first `stored` stands (the words at least kept).
    if (handle.alive() && state.connected && !pending(state) && !offline(state) && rest() > 0) receipt = receiptOf(await handle.command(command, fields, rest()).catch(gone));
  }
  return { receipt, asked: true };
}

/** The worst of several grants' results (`{ grant, … }`): stay over read over edit, the first of the worst; none: null. */
export function worseGrant(results) {
  return results.reduce((one, each) => (one === null || GRANT_RANK[each.grant] > GRANT_RANK[one.grant] ? each : one), null);
}

/**
 * Ask every view of `views` (createViewSessions's) showing document `key` (or whose key `key(key, id)` takes) at once (`askHand` each; `view`: that one alone, when it
 * shows it), and answer the worst: `{ grant, receipt, asked, view }`, grant ./save-receipt.mjs grantOf's (stay over read over edit);
 * no view showing it: `edit`, NO_PAGE, not asked (nothing here holds the document).
 */
export async function askViews(views, key, { view, ...options } = {}) {
  const shows = (id) => (typeof key === "function" ? key(views.keyOf(id), id) : views.keyOf(id) === key);
  const ids = (view !== undefined && view !== null ? [view] : views.showing(key)).filter(shows);
  const given = await Promise.all(ids.map(async (id) => ({ ...(await askHand(views.bind(id), options)), view: id })));
  const answers = given.filter((each) => each.asked).map((each) => ({ grant: grantOf(each.receipt), receipt: each.receipt, asked: true, view: each.view }));
  return worseGrant(answers) ?? { grant: "edit", receipt: NO_PAGE, asked: false, view: null };
}
