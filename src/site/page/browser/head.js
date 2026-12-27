// Runs in the head, before anything is painted: that there is a script, whether there is room to pin the window, and how fine this screen's points are.
{
  const root = document.documentElement;
  root.classList.add("js", "wait", "wait-below");
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const letters = (own, most) => Promise.race([Promise.allSettled([...document.fonts].filter((face) => (face.display === "swap") !== own).map((face) => face.load())), wait(most)]);
  // The first picture has its letters: they travel in the page, and are there in some milliseconds. Until then nothing is laid out: in the system's own letters it would be, for nothing,
  // and to find and read those (the Chinese ones) takes longer than all the rest. Then what is under the scene, once it has its letters too, or a hand moves the page.
  let show = null;
  window.galleryShown = new Promise((resolve) => { show = resolve; });
  window.galleryLetters = () => { window.galleryLetters = letters(true, 1000); };
  window.gallerySeen = async () => {
    await window.galleryLetters;
    if (!root.classList.contains("wait")) return;
    root.classList.remove("wait");
    begin();
    show();
    const below = () => root.classList.remove("wait-below");
    for (const name of ["scroll", "wheel", "pointerdown", "keydown", "hashchange", "beforeprint"]) addEventListener(name, below, { once: true, capture: true, passive: true });
    if (location.hash) return below();
    await letters(false, 3000);
    if (window.requestIdleCallback) requestIdleCallback(below, { timeout: 1500 }); else below();
  };
  addEventListener("DOMContentLoaded", gallerySeen);
  // The window's service worker, first of all it needs: it is on its way beside the page itself, and keeps what the page fetches from here on.
  const { carrier, still: first } = document.currentScript.dataset;
  if (matchMedia("(min-width: 900px)").matches) navigator.serviceWorker?.register(carrier).catch(() => {});
  root.toggleAttribute("data-pinned", matchMedia("(min-width: 900px) and (min-height: 540px)").matches);
  // The window is glass before a light (./light.mjs, ../page.css), unless its owner has turned transparency off in his system, or the browser has no such glass.
  const plain = matchMedia("(prefers-reduced-transparency: reduce), (forced-colors: active)");
  const glass = () => root.toggleAttribute("data-glass", !plain.matches && ["", "-webkit-"].some((each) => CSS.supports(`${each}backdrop-filter`, "blur(1px)")));
  glass();
  plain.addEventListener("change", glass);
  // And the still that stands in the window before the page's script has come: its text is on its way while the letters are, which take up nine tenths of the page. A frame would have
  // to be in the page to fetch it, a journey later. (No address: this build of the window has none.)
  const text = first && root.hasAttribute("data-pinned") ? fetch(first).then((answer) => (answer.ok ? answer.text() : Promise.reject(new Error(answer.status)))) : null;
  text?.catch(() => {});
  // On a screen scaled to 125 % one of our pixels is one and a quarter of its own: a line of 1px lies on two rows of them and is half as bright. These are whole on every screen:
  // the thinnest line, and the strokes of a plus, as thick as each other and so long that they cross in the middle of a point or between two.
  const measure = () => {
    const dots = devicePixelRatio || 1;
    const thick = Math.round(1.5 * dots);
    for (const [name, points] of [["hair", Math.max(1, Math.floor(dots))], ["sign", thick], ["sign-long", thick + 2 * Math.round((13 * dots - thick) / 2)]]) root.style.setProperty(`--${name}`, `${points / dots}px`);
  };
  measure();
  addEventListener("resize", measure);
  // It is put in its place once that is there; `alt`: what it shows.
  let begin = () => {};
  window.galleryStill = (alt) => {
    const box = document.currentScript.previousElementSibling;
    if (text) begin = () => {
      const still = Object.assign(document.createElement("iframe"), { className: "gallery-first", title: alt, tabIndex: -1, inert: true });
      box.append(still);
      drawn(still);
      text.then((all) => { still.srcdoc = all; }, () => { still.src = first; });
    };
  };
  // Whether this browser's `zoom` reaches into a frame: then what is in it is laid out wider than the frame itself.
  const drawn = (still) => { const at = still?.parentElement.clientWidth; if (at && still.contentWindow.innerWidth < at + 2 && getComputedStyle(still).zoom < 0.995) root.dataset.drawn = "transform"; }; // (the box is measured first: a frame just put in says its width right only after that)
  void window.galleryShown.then(() => { if (!root.hasAttribute("data-pinned")) drawn([...document.querySelectorAll(".still iframe")].find((each) => each.clientWidth)); });
}
