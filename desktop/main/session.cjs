"use strict";
// The windows' tabs kept across a restart (TB8; docs/desktop.md "Tabs kept across a restart"): session.json in the app's folder of
// the data folder, one entry a window (its tabs as the workbench gave them, the #… of its own address, where it was). The workbench
// sends its tabs (window.galleryDesktop.saveTabs: the trusted top page of a Gallery window only, at most MOST_BYTES); the main process
// keeps them, normalized, never taking a word of them for a path (a tab is a key the workbench reads again: kind, slug, face, title,
// view), and writes the file whole (a temporary file renamed over it). At the next start each window opens where it was, on its
// active tab's #… (taken from the window's own address on the server, never from the page); the page asks for its other tabs
// (takeTabs). A file that is not one (written by hand, cut short) is no session: the app starts as with none.
//
// The small window (0.5.2, windows.cjs; docs/desktop.md "The small window") is kept here too, its kind with it, so that a file handed
// over goes to the window that holds it whatever its kind; but it is never written (a window for a quick look, not brought back at
// the next start: its files are in 临时文件), and closing it forgets it. A main window closed while only small windows stay open is
// kept (forgetOnClose): the small window's back arrow, the Dock's icon and a second start open it again with its tabs. A start that
// opens the small window alone (0.5.4: Gallery not running, a file handed over for the small window) opens none of the last start's
// windows: they are held (hold), in every write as they were, until one of those three opens them, else for the next start.
//
// Pure but for the file (no Electron): tests/unit/desktop-session.mjs runs it in Node.
const fs = require("node:fs");
const path = require("node:path");

/** The file's version; another is read as no session. */
const VERSION = 1;
/** The tabs' version the workbench writes (src/workbench/app/state/tabs.ts TABS_VERSION). */
const TABS_VERSION = 1;
/** At most this many tabs a window (tabs.ts MOST_TABS: the active one and those around it). */
const MOST_TABS = 50;
/** At most this many windows. */
const MOST_WINDOWS = 20;
/** A tab's key at most this long (tabs.ts MOST_SLUG): a longer one is no Gallery key, dropped (cut short it names nothing). */
const MOST_SLUG = 512;
/** A tab's title at most this many characters (tabs.ts MOST_TITLE), cut short with an ellipsis. */
const MOST_TITLE = 200;
/** A tab's place in its page at most this many bytes of JSON (tabs.ts MOST_VIEW), else not kept. */
const MOST_VIEW = 2048;
/** What a page sends at most (the IPC), and the session file at most (read: a larger one is no session). */
const MOST_BYTES = 256 * 1024;
const MOST_FILE = MOST_WINDOWS * MOST_BYTES;
/** A window's #… at most this long. */
const MOST_HASH = 4096;
/** A split's ratio kept within SPLIT_LEAST..1 − SPLIT_LEAST (tabs.ts SPLIT_LEAST; the width it is used at clamps it again), 0.5 when it is no finite number. */
const SPLIT_LEAST = 0.05;

const KINDS = ["document", "page", "extension", "file"];
const FACES = ["source", "raw"];
// The shapes of the keys (tabs.ts SHAPES): only the shape; whether there is such a document the workbench sees as it opens it.
const SHAPES = {
  document: /^~[^\s/]+\/\S+$/,
  extension: /^~[^\s/]+\/[^\s/]+$/,
  page: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
  // A folder's file's page ~fp-<folder id>/<relative path>, or a file looked at by itself (a preview grant) ~pv-<id>/<its name> (one name, no /; navigation.ts grantSlug).
  file: /^~(?:fp-[a-z2-7]{26}\/[^/].*|pv-[a-z2-7]{26}\/[^/]+)$/,
};
const CONTROL = /[\u0000-\u001f\u007f]/;
const CONTROLS = /[\u0000-\u001f\u007f]+/g;
const bytes = (text) => Buffer.byteLength(text, "utf8");
const plainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function titleOf(value) {
  if (typeof value !== "string") return "";
  const chars = Array.from(value.replace(CONTROLS, " ").trim());
  return chars.length > MOST_TITLE ? `${chars.slice(0, MOST_TITLE - 1).join("")}…` : chars.join("");
}

function viewOf(value) {
  if (!plainObject(value)) return null;
  const { x, y } = value;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  try {
    const text = JSON.stringify(value);
    return bytes(text) <= MOST_VIEW ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function targetOf(value) {
  if (!plainObject(value)) return null;
  const { kind, slug, face } = value;
  if (typeof kind !== "string" || !KINDS.includes(kind) || typeof slug !== "string") return null;
  if (!slug || slug.length > MOST_SLUG || CONTROL.test(slug) || !SHAPES[kind].test(slug)) return null;
  return kind === "document" && FACES.includes(face) ? { kind, slug, face } : { kind, slug };
}

/** A document's file id (its key ~<folder id>/<file id>), else null: one file is one tab (tabs.ts identityOf). */
const identityOf = (target) => {
  const file = target.kind === "document" ? /^~fp-[a-z2-7]{26}\/([a-z2-7]{26})$/.exec(target.slug)?.[1] : null;
  return file ? `file:${file}` : `${target.kind}:${target.slug}`;
};

/**
 * A window's split (its two panes side by side, the tabs' optional `split`; tabs.ts splitIn, the same rules as the workbench's
 * state/split.ts readSplit), checked against the tabs kept: `kept` the tabs kept, `active` the active one's index among them,
 * `origin[i]` the index kept[i] had in the tabs as sent. Null (one pane) when it is no object, its `other` is no integer naming a tab
 * kept, or the two panes would be one file in two tabs. One tab in both panes needs a single retained document tab, two different
 * views and focus on the active pane. Returns { other (kept's index), face? (one tab in both only), left, ratio, focus, aside? }. `aside`
 * (since the user's 2026-12-18 item 88: each pane its own tabs) is the other pane's own tabs, kept's indexes through `origin`, those
 * dropped and the active one (unless both panes show one tab) left out, `other` always in; written only with more than one, not read
 * with the focus on the other pane.
 */
function splitIn(raw, kept, active, origin) {
  if (!plainObject(raw)) return null;
  const { other, face, left, ratio, focus } = raw;
  if (!Number.isInteger(other) || other < 0) return null;
  const at = origin.indexOf(other);
  if (at < 0 || at >= kept.length || !kept[active]) return null;
  const same = at === active;
  const focusOther = focus === "other";
  if (same && (kept.length !== 1 || focusOther)) return null;
  const shown = same && FACES.includes(face) ? face : null;
  const target = kept[active];
  if (same ? target.kind !== "document" || (target.face ?? null) === shown : identityOf(target) === identityOf(kept[at])) return null;
  const sane = typeof ratio === "number" && Number.isFinite(ratio) ? Math.min(1 - SPLIT_LEAST, Math.max(SPLIT_LEAST, ratio)) : 0.5;
  const listed = !focusOther && Array.isArray(raw.aside)
    ? raw.aside.filter((index) => Number.isInteger(index) && index >= 0).map((index) => origin.indexOf(index)).filter((index) => index >= 0 && index < kept.length && (index !== active || same))
    : [];
  const aside = [...new Set([...listed, at])].sort((x, y) => x - y);
  return { other: at, ...(shown ? { face: shown } : {}), left: left === "other" ? "other" : "active", ratio: sane, focus: focusOther ? "other" : "active", ...(aside.length > 1 ? { aside } : {}) };
}

/**
 * A window's tabs as the workbench sent them (or as the file holds them), normalized as the workbench normalizes them (tabs.ts
 * normalizeTabs, savedOf): its version, an array; each tab's kind, key, view, title checked, one a file; at most MOST_TABS (the active one and
 * those around it); then, larger than MOST_BYTES, the places farthest from the active one go first, then the tabs (the other pane's
 * tab, when split, kept as long as the active one). A split that is not one (splitIn) is dropped. Null when no tab is left.
 */
function normalizeTabs(raw) {
  if (!plainObject(raw)) return null;
  const { v, tabs, active, split } = raw;
  if (v !== TABS_VERSION || !Array.isArray(tabs)) return null;
  const asked = Number.isInteger(active) && active >= 0 && active < tabs.length ? active : 0;
  const kept = [];
  const origin = [];
  const seen = new Map();
  let at = -1;
  tabs.slice(0, MOST_TABS * 20).forEach((item, index) => {
    const target = targetOf(item);
    if (!target) return;
    const id = identityOf(target);
    if (seen.has(id)) {
      if (index === asked) at = seen.get(id);
      return;
    }
    seen.set(id, kept.length);
    if (index === asked) at = kept.length;
    kept.push({ ...target, title: titleOf(item.title), view: viewOf(item.view) });
    origin.push(index);
  });
  if (!kept.length) return null;
  if (at < 0) at = 0;
  let entries = kept;
  let start = 0;
  if (kept.length > MOST_TABS) {
    start = Math.min(Math.max(0, at - Math.floor(MOST_TABS / 2)), kept.length - MOST_TABS);
    entries = kept.slice(start, start + MOST_TABS);
    at -= start;
  }
  const shown = split === undefined ? null : splitIn(split, entries, at, origin.slice(start, start + entries.length));
  let other = shown ? shown.other : -1;
  let aside = shown?.aside ? [...shown.aside] : [];
  const write = () => {
    const { aside: _was, ...rest } = shown ?? {};
    return {
      v: TABS_VERSION,
      active: at,
      tabs: entries.map(({ kind, slug, face, title, view }) => ({ kind, slug, ...(face ? { face } : {}), ...(title ? { title } : {}), ...(view ? { view } : {}) })),
      ...(shown && other >= 0 ? { split: { ...rest, other, ...(aside.length > 1 ? { aside } : {}) } } : {}),
    };
  };
  const distance = (index) => (index === other && index !== at ? 0.5 : Math.abs(index - at));
  const far = () => entries.map((_, index) => index).sort((a, b) => distance(b) - distance(a));
  for (const index of far()) {
    if (bytes(JSON.stringify(write())) <= MOST_BYTES) break;
    entries[index] = { ...entries[index], view: null };
  }
  while (entries.length > 1 && bytes(JSON.stringify(write())) > MOST_BYTES) {
    const index = far()[0];
    entries.splice(index, 1);
    if (index < at) at -= 1;
    if (index === other) other = -1;
    else if (index < other) other -= 1;
    aside = aside.filter((one) => one !== index).map((one) => (one > index ? one - 1 : one));
  }
  return write();
}

/**
 * A window's #… for its address at the next start: the #… of `url` when `url` is on `origin` (the server's, now), at most MOST_HASH
 * long, no control characters; else null. The main process reads it from the window itself (webContents.getURL()), never from a page.
 */
function hashOf(url, origin) {
  if (typeof url !== "string" || typeof origin !== "string" || !origin) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== origin || !parsed.hash || parsed.hash === "#") return null;
  const hash = parsed.hash;
  return hash.length <= MOST_HASH && !CONTROL.test(hash) ? hash : null;
}
/** A #… from the file: as hashOf would have given it (starts with #, not too long, no control characters, nothing that ends it). */
const hashFromFile = (value) => (typeof value === "string" && /^#[^\s#]/.test(value) && value.length <= MOST_HASH && !CONTROL.test(value) ? value : null);

/** Where a window was: { bounds: { x, y, width, height } (whole numbers), maximized, fullScreen }; else null (rules.cjs placeWindow checks it against the screens). */
function placeOf(value) {
  if (!plainObject(value) || !plainObject(value.bounds)) return null;
  const bounds = {};
  for (const key of ["x", "y", "width", "height"]) {
    const number = value.bounds[key];
    if (typeof number !== "number" || !Number.isFinite(number) || Math.abs(number) > 1e6) return null;
    bounds[key] = Math.round(number);
  }
  if (bounds.width <= 0 || bounds.height <= 0) return null;
  return { bounds, maximized: value.maximized === true, fullScreen: value.fullScreen === true };
}

/** One window of the file: its tabs (or null), its #… (or null), its place (or null); one with none of them is none. */
function windowOf(value) {
  if (!plainObject(value)) return null;
  const tabs = normalizeTabs(value.tabs);
  const hash = hashFromFile(value.hash);
  const place = placeOf(value.place);
  return tabs || hash ? { tabs, hash, place } : null;
}

/** session.json's text read: its windows (at most MOST_WINDOWS), each normalized; anything else (not JSON, another version): none. */
function parseSession(text) {
  if (typeof text !== "string" || bytes(text) > MOST_FILE) return { windows: [], bad: typeof text === "string" };
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { windows: [], bad: true };
  }
  if (!plainObject(raw) || raw.v !== VERSION || !Array.isArray(raw.windows)) return { windows: [], bad: true };
  return { windows: raw.windows.slice(0, MOST_WINDOWS).map(windowOf).filter(Boolean), bad: false };
}

/**
 * Whether a window that closed is taken out of the session (index.cjs followSession): `kind` its kind, `quitting` the app quitting or
 * the system ending the session, `mainsLeft` how many other main windows are open. A small window always (it is never written); a
 * main window only when it closed by itself and another main window is still open: the last main window closed, with only small
 * windows left (or none), is kept, as every window of a quit is.
 */
function forgetOnClose(kind, { quitting = false, mainsLeft = 0 } = {}) {
  if (kind === "mini") return true;
  return !quitting && mainsLeft > 0;
}

/**
 * The main windows the session keeps that are not open (`open`: a Set of the open windows' ids): [[id, entry]], in the session's order.
 * Only the last main window closed while small windows stayed open is such (forgetOnClose), or every one on macOS once the last closed,
 * or the last start's that this one held (isHeld).
 */
function closedMains(windows, open) {
  return (Array.isArray(windows) ? windows : []).filter(([id, entry]) => entry?.kind !== "mini" && !open.has(id));
}

/** Whether `id` is that of a window of the last start held and never opened (createSession's hold): no window of Electron's has one. */
const isHeld = (id) => id < 0;

/**
 * The session of the app: `file` (session.json), `log`.
 * - read(): the windows the file holds (normalized), [] when there is none or it is not one (said in the log);
 * - hold(windows): windows read() gave that this start does not open (isHeld): kept as they are and written with the others, so that
 *   no write of this run loses them; nothing is written for it. closedMains gives them, drop(id) as one is opened;
 * - put(id, { tabs, hash, place, kind }): what window `id` holds now (tabs: as a page sent them, normalized here: a page's that is not
 *   tabs is dropped, what was kept stays; kind "main" or "mini", kept in memory only, "main" until said); written soon (save);
 * - tabsOf(id): window `id`'s tabs as kept (the page asks for them as it starts: takeTabs);
 * - drop(id): window `id` closed by itself (not as the app quits): out of the session, written soon;
 * - save(): writes it within `delay` ms (one write for many changes); flush(): now (the app quits).
 * Windows are kept in the order they were first put (the first opened first, so the last opened is in front again).
 */
function createSession({ file, log = () => {}, delay = 300 }) {
  const kept = new Map(); // window id → { tabs, hash, place, kind }
  let timer = null;
  let dirty = false;

  function read() {
    let text = null;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") log(`session: ${path.basename(file)} not read: ${error.message}`);
      return [];
    }
    const { windows, bad } = parseSession(text);
    if (bad) log(`session: ${path.basename(file)} is not a session (${bytes(text)} bytes): the app starts as with none`);
    return windows;
  }

  let held = 0;
  function hold(windows) {
    for (const each of Array.isArray(windows) ? windows : []) {
      held -= 1;
      kept.set(held, { tabs: each.tabs ?? null, hash: each.hash ?? null, place: each.place ?? null, kind: "main" });
    }
  }

  function put(id, { tabs, hash, place, kind } = {}) {
    const was = kept.get(id) ?? { tabs: null, hash: null, place: null, kind: "main" };
    const next = {
      tabs: tabs === undefined ? was.tabs : normalizeTabs(tabs) ?? was.tabs,
      hash: hash === undefined ? was.hash : hashFromFile(hash) ?? was.hash,
      place: place === undefined ? was.place : placeOf(place) ?? was.place,
      kind: kind === undefined ? was.kind : kind === "mini" ? "mini" : "main",
    };
    kept.set(id, next);
    // A small window is never written: nothing of the file changes
    if (next.kind !== "mini" || was.kind !== "mini") save();
  }

  const tabsOf = (id) => kept.get(id)?.tabs ?? null;
  const has = (id) => kept.has(id);

  function drop(id) {
    const was = kept.get(id);
    if (!kept.delete(id)) return;
    if (was.kind !== "mini") save();
  }

  // What is written is what the next start reads (parseSession: at most MOST_WINDOWS windows, MOST_FILE bytes): JSON with no
  // indentation (indented, a place nested deep grew a space a line for each level: 2 KB of places 1000 levels deep wrote a megabyte,
  // and a file past MOST_FILE is no session, every window lost: the review of TB8), and the windows put last left out until it is
  // within MOST_FILE, as those past MOST_WINDOWS are (only places and #… full of what JSON writes long, in many windows, come near it).
  // The main windows only, as v1 has them ({ tabs, hash, place }: an older app reads the file as ever); never a small window.
  let leftOut = 0;
  function text() {
    const parts = [...kept.values()].filter((each) => each.kind !== "mini" && (each.tabs || each.hash)).slice(0, MOST_WINDOWS).map(({ tabs, hash, place }) => JSON.stringify({ tabs, hash, place }));
    const whole = () => `{"v":${VERSION},"windows":[${parts.join(",")}]}\n`;
    let size = bytes(whole());
    let left = 0;
    while (parts.length && size > MOST_FILE) {
      size -= bytes(parts.pop()) + (parts.length ? 1 : 0);
      left += 1;
    }
    if (left !== leftOut && left) log(`session: ${left} window(s) left out: ${path.basename(file)} would be larger than a start reads (${MOST_FILE} bytes)`);
    leftOut = left;
    return whole();
  }

  function write() {
    clearTimeout(timer);
    timer = null;
    if (!dirty) return true;
    dirty = false;
    const temporary = `${file}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(temporary, text());
      fs.renameSync(temporary, file);
      return true;
    } catch (error) {
      log(`session: ${path.basename(file)} not written: ${error.message}`);
      try { fs.rmSync(temporary, { force: true }); } catch {}
      return false;
    }
  }

  function save() {
    dirty = true;
    if (timer) return;
    timer = setTimeout(write, delay);
    timer.unref?.();
  }

  return { read, hold, put, tabsOf, has, drop, save, flush: write, windows: () => [...kept.entries()] };
}

/**
 * The windows that hold file `fileId` in a tab (a document's key ~fp-<folder>/<file id>: identityOf, one file one tab, wherever it was
 * opened from): of `windows`, the session's [id, { tabs }] (createSession's windows()), the ids of those whose kept tabs have it, the
 * ones where it is the active tab first, then in the session's order. [] for none, or for no file id. The main process sends a file the
 * system hands over to the window that has it already (index.cjs showAddress), so that it is its tab there that is shown.
 */
function windowsHolding(windows, fileId) {
  if (typeof fileId !== "string" || !/^[a-z2-7]{26}$/.test(fileId)) return [];
  const wanted = `file:${fileId}`;
  const found = [];
  for (const [id, entry] of Array.isArray(windows) ? windows : []) {
    const tabs = entry?.tabs?.tabs;
    if (!Array.isArray(tabs)) continue;
    const at = tabs.findIndex((tab) => plainObject(tab) && typeof tab.kind === "string" && typeof tab.slug === "string" && identityOf(tab) === wanted);
    if (at >= 0) found.push({ id, active: at === entry.tabs.active });
  }
  return [...found.filter((each) => each.active), ...found.filter((each) => !each.active)].map((each) => each.id);
}

module.exports = { createSession, normalizeTabs, parseSession, hashOf, placeOf, forgetOnClose, closedMains, isHeld, VERSION, MOST_TABS, MOST_WINDOWS, MOST_BYTES, MOST_HASH, MOST_FILE };
module.exports.windowsHolding = windowsHolding;
