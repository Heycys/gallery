import { nameKey, pictureName } from "../../shared/media.mjs";
import { workspaceAddress } from "../../shared/workspace-address.mjs";
import { picturesShown } from "./assets-live.mjs";

// The local pictures a page shows, kept as their files are (docs/folders.md "The pictures of an open page"): one whose file was not there as
// the page asked for it (an Agent writes the reference first and draws the picture after) comes in by itself once it is; one drawn again
// under its name is shown as it is now, whichever folder it lies in. Which file a reference finds, and whether it changed, the server says
// (src/server/page-pictures.mjs): the page asks, one question for all its pictures (never one a picture), and what it is answered goes the
// way of every file written again (./assets-live.mjs: loaded and decoded out of sight, then swapped in; nothing of the file, of an undo).
//
// When it asks, and only then (nothing here goes by the clock: a picture that is nowhere is not looked for again and again):
//   - once as the page starts, and of a picture that comes into the page after (typed, pasted, pulled): the names asked are also what the
//     server tells the page of from then on; of one that comes back (an undo of a block deleted) where it was off the page as others were
//     asked about or it was told of itself (`missed`): it may have been drawn again meanwhile;
//   - when the server says a file of a name it shows was made or written ("pictures <name>,…": those alone), and of all once its stream is there
//     again after it was lost;
//   - when the page has taken in what someone else wrote in the document (the editor says: ask());
//   - when the page is looked at again: its tab or window shown, its window the one in front, a page kept out of sight shown again. What
//     comes together is one question; none is asked within GAP of the last one of all (a page kept out of sight, which heard no news, asks as
//     it is shown again once GAP is over), nor by a page kept out of sight, nor by a hidden one.
// A page that shows no local picture asks nothing. A picture of the web is no local one: it is never asked for again. A file that is there and
// that the browser does not show (no picture for all its name) is loaded MOST_TRIES times as it is, and again once it is another.
//
// What a picture's address with no stamp shows is what its file was as the page loaded it: a file that changed after the page first named
// it (its time against the page's own), or after an earlier answer, is stale, and so is a stand-in whose file is there (staleOf).

export const PICTURES_ROUTE = "/__gallery/folder/pictures";
/** What comes together is asked together (ms; what the server names, gathered there already, sooner), and how close two questions of all may be. */
export const WAIT = 80;
export const NAMED = 10;
export const GAP = 1000;
/** A file's time and the page's are read from one clock, one of them rounded (FAT writes two seconds at a time). */
const SLACK = 2000;
const MOST_ASKED = 5000; // (src/server/page-pictures.mjs)
/** How often a file is loaded again for a page that goes on not showing it as it is (its stamp the same). */
export const MOST_TRIES = 3;

/**
 * Whether what the page shows of a picture is not its file as it is: `answer` the server's ([stamp, when it changed]; null: none there;
 * 0: being written), `stamps` those its addresses on the page name ("": none), `broken` whether a stand-in is in its place, `seen` when
 * the page first named it, `bare` the stamp its address with no stamp is known to show (undefined: not known).
 */
export function staleOf({ answer, stamps, broken, seen, bare }) {
  if (!answer) return false;
  const [stamp, changed] = answer;
  if (broken) return true;
  const plain = bare === undefined ? changed < seen - SLACK : bare === stamp;
  return [...stamps].some((shown) => (shown ? shown !== stamp : !plain));
}

const askServer = (win) => async (body) => {
  try {
    const response = await win.fetch(workspaceAddress(PICTURES_ROUTE), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return await response.json();
  } catch {
    return null; // the server is away: asked as the page is looked at again, or its stream is there again
  }
};

/**
 * Keep the local pictures of document `slug`'s page in `win` as their files are (above). `ask(body)`: the question's answer
 * ({ ok, pictures, files }; the tests' own). A page that hears nothing (a version of the history, no live script) keeps its pictures
 * as they are. Returns { ask() (of all, now), stop() }, or null.
 */
export function followPictures({ slug, win = globalThis.window, ask = askServer(win), wait = WAIT, gap = GAP, now = () => Date.now() } = {}) {
  const assets = win?.__galleryAssets;
  if (!win?.document || !slug || !assets) return null;
  const doc = win.document;
  const born = win.performance?.timeOrigin || now();
  const seen = new Map(); // a picture (picturesShown's key) -> when the page first named it
  const bare = new Map(); // -> the stamp its address with no stamp shows
  const missed = new Set(); // those off the page as they were asked about: asked about as they come back
  const tried = new Map(); // a picture -> { stamp, times }: its file as it was told of last, and how often
  let wanted = null; // the names to ask about next (Set), or ALL
  const ALL = "all";
  let timer = null;
  let due = 0;
  let asking = false;
  let last = -Infinity; // when all were asked about last
  let stopped = false;
  let active = win.frameElement?.dataset?.liveActive !== "false";

  // The reference a picture's key holds: a Markdown page's in its query ("<doc id>?src=…"), a Gallery document's is its key.
  const referenceOf = (key) => (/^[\w-]+\?src=/.test(key) ? new URLSearchParams(key.slice(key.indexOf("?") + 1)).get("src") ?? "" : key);
  const schedule = (delay) => {
    if (stopped || asking) return;
    const at = now() + delay;
    if (timer !== null && due <= at) return;
    clearTimeout(timer);
    due = at;
    timer = setTimeout(() => {
      timer = null;
      void question();
    }, delay);
  };
  // `names`: a list of names, or null for every picture of the page.
  const want = (names, delay = wait) => {
    if (stopped) return;
    if (names === null) wanted = ALL;
    else if (wanted !== ALL) wanted = new Set([...(wanted ?? []), ...names]);
    schedule(delay);
  };

  async function question() {
    if (stopped || asking || wanted === null) return;
    if (wanted === ALL && now() - last < gap) return schedule(gap - (now() - last));
    const names = wanted;
    wanted = null;
    const shown = picturesShown(doc, slug);
    for (const key of shown.keys()) if (!seen.has(key)) seen.set(key, born);
    const about = (key) => names === ALL || names.has(pictureName(referenceOf(key)));
    for (const key of seen.keys()) if (!shown.has(key) && about(key)) missed.add(key);
    const asked = [...shown].filter(([key]) => about(key)).slice(0, MOST_ASKED);
    if (asked.length === 0) return;
    if (names === ALL) last = now();
    const pictures = asked.filter(([, picture]) => picture.folder).map(([key]) => key);
    const files = asked.filter(([, picture]) => !picture.folder).map(([key]) => key);
    asking = true;
    let answer = null;
    try {
      answer = await ask({ slug, pictures, files });
    } finally {
      asking = false;
    }
    if (answer?.reason === "format") return void stop(); // no document whose pictures are followed
    if (answer?.ok) take([...pictures.map((key, at) => [key, answer.pictures?.[at]]), ...files.map((key, at) => [key, answer.files?.[at]])]);
    if (wanted !== null) schedule(wait);
  }
  // The answers taken against the page as it stands now: the stale ones told as files written again are.
  function take(answers) {
    const shown = picturesShown(doc, slug);
    const written = {};
    for (const [key, answer] of answers) {
      if (!Array.isArray(answer)) continue;
      const picture = shown.get(key);
      if (!picture) missed.add(key); // (deleted as it was asked about)
      else if (staleOf({ answer, ...picture, seen: seen.get(key) ?? born, bare: bare.get(key) })) {
        const times = tried.get(key)?.stamp === answer[0] ? tried.get(key).times : 0;
        if (times >= MOST_TRIES) continue;
        tried.set(key, { stamp: answer[0], times: times + 1 });
        written[key] = answer[0];
      } else if (!bare.has(key) && picture.stamps.has("")) bare.set(key, answer[0]);
    }
    if (Object.keys(written).length === 0) return;
    Object.assign(assets.stamps, written);
    Object.assign(assets.moved, written);
    win.dispatchEvent(new win.CustomEvent("doc-files-written", { detail: { files: written } }));
  }

  // A picture that comes into the page, or that takes another address.
  const observer = typeof win.MutationObserver === "function" ? new win.MutationObserver((records) => {
    const names = [];
    const look = (image) => {
      for (const key of picturesShown(doc, slug, image).keys()) {
        if (!missed.delete(key) && seen.has(key)) continue;
        if (!seen.has(key)) seen.set(key, now()); // (one that comes back shows what it did: the browser keeps it by its address)
        names.push(pictureName(referenceOf(key)));
      }
    };
    for (const record of records) {
      if (record.type === "attributes") {
        if (record.target.localName === "img") look(record.target);
        continue;
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.localName === "img") look(node);
        else for (const image of node.querySelectorAll("img")) look(image);
      }
    }
    if (names.length) want(names);
  }) : null;

  // Looked at again: one question for what comes together, none right after another of all.
  const look = () => {
    if (!active || doc.hidden || now() - last < gap) return;
    want(null);
  };
  const awake = (event) => {
    active = event.detail !== false;
    if (active) return void (doc.hidden || want(null)); // (it heard nothing meanwhile: never let go for the last question being near, put off)
    clearTimeout(timer); // out of sight: what waits is asked as it is shown again
    timer = null;
    wanted = null;
  };
  // The window in front again after another program had the keys (never the keys going from the workbench to its page and back).
  const keysHeld = () => (top ?? win).document.hasFocus?.() !== false;
  const left = () => void setTimeout(() => { away ||= !keysHeld(); }, 0);
  const front = () => {
    if (!away) return;
    away = false;
    look();
  };
  const heard = (event) => want(event.detail?.names?.map(nameKey) ?? null, event.detail?.names ? Math.min(NAMED, wait) : wait);
  // The window in front again is told the frame that has the keys alone: the workbench's own is listened to as well.
  let top = null;
  try {
    if (win.top !== win && win.top.document) top = win.top;
  } catch {} // another origin's page holds the frame
  let away = !keysHeld(); // (opened behind another program)
  const listen = (on) => {
    const each = (target, type, run) => target?.[on ? "addEventListener" : "removeEventListener"](type, run);
    each(win, "doc-pictures-written", heard);
    each(win, "doc-live-active", awake);
    each(doc, "visibilitychange", look);
    for (const target of [win, top]) {
      each(target, "blur", left);
      each(target, "focus", front);
    }
    each(win, "pagehide", gone);
  };
  const gone = () => {
    try {
      top?.removeEventListener("blur", left);
      top?.removeEventListener("focus", front);
    } catch {}
  };
  function stop() {
    stopped = true;
    clearTimeout(timer);
    observer?.disconnect();
    listen(false);
  }

  for (const key of picturesShown(doc, slug).keys()) seen.set(key, born);
  observer?.observe(doc, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
  listen(true);
  if (active) want(null); // (one loaded out of sight asks as it is shown: awake)
  return { ask: () => want(null), stop };
}
