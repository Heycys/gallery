import { postAnswer, postJson } from "./post.mjs";

// The page kept out of sight by its workbench once the reader left it, to be shown again as it stands (docs/workbench.md "Kept
// pages"): three commands of the session, `rest`, `rested` and `wake`. A page that answers them can be kept; one that does not (a
// table's, a text's, a plain page's, a custom page's) is taken away as before.
//   rest     it handed in what waited (prepare-close) and goes to rest: the server listens in its place (POST folder/rest,
//            src/server/page-rest.mjs), its own event stream closed (a browser opens six connections to one address at most, however
//            many pages are kept), and it does nothing that costs: what draws in every frame waits, its videos and sounds, its running
//            animations stop; no block of it stays selected (`rests`: editor.mjs). Refused (`reason`) where it cannot rest: something waits, the file is not what it shows, or it holds
//            a frame of someone else's page (`frames`: an embed), whose sound and timers nothing here can stop.
//   rested   whether it still shows what the file says (POST folder/rested): { fresh }. The workbench asks before it shows it; one
//            that is not fresh is loaded anew. A server that cannot be reached says nothing: fresh, as a page that is open goes on.
//   wake     shown again: it hears its news itself (naming its rest, so that what came between is not missed), all goes on.

/** The frames a page may hold and rest: a chart's of the document (its kit's, drawn when told to: src/render/kit/chart-frames/), whose frames of drawing the browser holds back while the page does not show. */
const OWN_FRAMES = ".doc-chart-frame, .doc-chart-renderer";

export function createResting({ slug, token, version, waits, reads = () => [], notes = () => null, rests = () => {}, woken = () => {} }) {
  let key = null; // the rest the server listens by
  let quieted = null; // what wakes what was quieted
  // A sound a script plays with no element on the page (new Audio()): found only as it is played.
  const sounds = new Set();
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    if (!this.isConnected) sounds.add(this);
    return play.apply(this, args);
  };

  function quiet() {
    if (quieted) return;
    const undo = [];
    // What draws in every frame: a page not shown but laid out is given its frames all the same.
    const { requestAnimationFrame: ask, cancelAnimationFrame: cancel } = window;
    const waiting = new Map(); // an id given meanwhile (below 0, none of the browser's) -> what it runs, then the browser's own id
    let ids = 0;
    window.requestAnimationFrame = (run) => {
      waiting.set(--ids, run);
      return ids;
    };
    window.cancelAnimationFrame = (id) => { if (!waiting.delete(id)) cancel.call(window, id); };
    undo.push(() => {
      window.requestAnimationFrame = ask;
      for (const [id, run] of [...waiting]) waiting.set(id, ask.call(window, (time) => {
        waiting.delete(id);
        run(time);
      }));
      window.cancelAnimationFrame = waiting.size ? (id) => cancel.call(window, waiting.get(id) ?? id) : cancel;
    });
    for (const media of new Set([...document.querySelectorAll("video, audio"), ...sounds])) {
      if (media.paused) continue;
      media.pause();
      if (media.autoplay && media.muted) undo.push(() => void media.play().catch(() => {})); // as it starts by itself on a page opened
    }
    sounds.clear();
    // A transition under way (the column sliding as the page comes to have its first 批注) ends here: the page comes back settled. What
    // runs on waits, and goes on where it was; one that had come to its end by then is not played again, as play() would from its start.
    const running = document.getAnimations?.().filter((animation) => animation.playState === "running" && animation.timeline === document.timeline) ?? [];
    for (const animation of running) if (animation instanceof CSSTransition) animation.finish(); else animation.pause();
    undo.push(() => {
      for (const animation of running) {
        if (animation.playState !== "paused") continue;
        if (animation.currentTime >= (animation.effect?.getComputedTiming().endTime ?? 0)) animation.finish();
        else animation.play();
      }
    });
    document.documentElement.setAttribute("data-doc-resting", ""); // the kit's intervals wait (runtime/kernel.js)
    undo.push(() => document.documentElement.removeAttribute("data-doc-resting"));
    window.dispatchEvent(new CustomEvent("doc-live-active", { detail: false }));
    quieted = () => { for (const each of undo) each(); };
  }

  // Taken away while it rests (its time over, its room needed): the server listens for it no more.
  addEventListener("pagehide", () => {
    if (key) void postJson("/__gallery/folder/rested", token, { slug, key, drop: true }, { keepalive: true }).catch(() => {});
  });

  return {
    async rest() {
      if (key) return { ok: true };
      if (waits()) return { ok: false, reason: "pending" };
      if ([...document.querySelectorAll("iframe, object, embed")].some((frame) => !frame.matches(OWN_FRAMES))) return { ok: false, reason: "frames" };
      const answer = await postAnswer("/__gallery/folder/rest", token, { slug, version: version(), chips: window.__galleryChips ?? "", reads: reads(), notes: notes() });
      if (!answer.ok || typeof answer.key !== "string") return { ok: false, reason: answer.reason ?? "rest" };
      if (waits()) return { ok: false, reason: "pending" };
      key = answer.key;
      rests();
      quiet();
      return { ok: true };
    },
    async rested() {
      if (!key) return { ok: true, fresh: false, reason: "awake" };
      const answer = await postAnswer("/__gallery/folder/rested", token, { slug, key });
      if (answer.reason === "offline") return { ok: true, fresh: true, reason: "offline" };
      return { ok: true, fresh: answer.ok === true && answer.fresh === true, reason: answer.reason ?? "" };
    },
    async wake() {
      if (!key) return { ok: false, reason: "awake" };
      const rest = key;
      key = null;
      quieted?.();
      quieted = null;
      woken();
      window.dispatchEvent(new CustomEvent("doc-live-active", { detail: { rest } }));
      return { ok: true };
    },
  };
}
