// First in every page of Gallery the site shows (./server.mjs puts it there): the page believes it is at the address the local server
// gives it, while its frames and its reloads go where the service worker answers (BASE + live/<sid>/ + that address); its event streams
// come by a port from the site's page, never through the worker, which a browser would end in the middle of one. What a page keeps in
// the browser (localStorage, channels, locks) is this one Gallery's, held by the site's page (./gallery.mjs), never the browser's: nothing of
// a visitor's is left behind, and two tabs of the site are two Gallerys.
/* global BASE, CHARTS, HIDDEN, HIDDEN_SETTINGS, NARROW */
import { keepCaret } from "./caret.mjs";
import { PROTOCOL, VERSION } from "../../shared/session.mjs";
import { softly } from "./change.mjs";
import { followRows } from "./rows.mjs";
import { keepWithin } from "./within.mjs";

(() => {
  const HERE = `${BASE}live/__SID__`;
  const own = location.pathname.startsWith(`${HERE}/`) ? location.pathname.slice(HERE.length) : null;
  if (own !== null) history.replaceState(history.state, "", own + location.search + location.hash);
  const site = (() => { for (let at = window; ; at = at.parent) { try { const live = at.galleryLive?.get("__SID__"); if (live) return live; } catch { return null; } if (at === at.parent) return null; } })();
  const work = own === "/" || Boolean(own?.startsWith("/?")); // the workbench's own page, not a document's
  const ofGallery = (url) => url.origin === location.origin && !url.pathname.startsWith(BASE);
  /** Where a frame or a navigation to `address` goes. */
  const real = (address) => {
    let url;
    try { url = new URL(address, location.href); } catch { return address; }
    // The charts' own frame, which Gallery serves at a port of its own (src/server/chart-sandbox.mjs): a file of the site, at an address
    // no build has to itself (../build.mjs). The frame keeps its sandbox (scripts alone, an origin of its own), which is why no service worker answers for it.
    if (/^http:\/\/127\.0\.0\.1:\d+$/.test(url.origin) && /^\/f\/[0-9a-f]{16}\/frame\.html$/.test(url.pathname)) return CHARTS;
    if (/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url.origin)) return `${HERE}${url.pathname}${url.search}${url.hash}`;
    if (!/^http/.test(url.protocol) || !ofGallery(url)) return address;
    return `${HERE}${url.pathname}${url.search}${url.hash}`;
  };
  // Frames: the address a page gives one is the one it reads back.
  const frame = HTMLIFrameElement.prototype;
  const src = Object.getOwnPropertyDescriptor(frame, "src");
  const given = new WeakMap();
  const put = (element, address) => {
    given.set(element, String(address));
    const to = /^(about|blob|data|javascript):/i.test(address) || address === "" ? address : real(address);
    Element.prototype.setAttribute.call(element, "src", to);
  };
  Object.defineProperty(frame, "src", { ...src, get() { return given.has(this) ? new URL(given.get(this), location.href).href : src.get.call(this); }, set(address) { put(this, address); } });
  frame.setAttribute = function setAttribute(name, value) { return String(name).toLowerCase() === "src" ? put(this, value) : Element.prototype.setAttribute.call(this, name, value); };
  frame.getAttribute = function getAttribute(name) { return String(name).toLowerCase() === "src" && given.has(this) ? given.get(this) : Element.prototype.getAttribute.call(this, name); };
  // The visitor's Back leaves the site, never steps through what was opened here.
  const { replaceState } = History.prototype;
  History.prototype.pushState = function pushState(...asked) { return replaceState.apply(this, asked); };

  // ---------- a file saved, a page shown again, a tab of its own ----------

  /** A file Gallery gives at an address saved to the visitor's computer: read here (a browser asks no service worker for a download). */
  const save = async (address, name) => {
    const answer = await fetch(address);
    if (!answer.ok) return;
    const said = answer.headers.get("content-disposition") ?? "";
    const link = document.createElement("a");
    link.href = URL.createObjectURL(await answer.blob());
    link.download = name || decodeURIComponent(/filename\*=UTF-8''([^;]+)/i.exec(said)?.[1] ?? /filename="?([^";]+)/i.exec(said)?.[1] ?? new URL(address, location.href).pathname.split("/").at(-1));
    HTMLElement.prototype.click.call(link);
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  };
  const { click } = HTMLElement.prototype;
  const saved = (link) => link instanceof HTMLAnchorElement && link.hasAttribute("download") && /^http/.test(link.protocol) && ofGallery(new URL(link.href));
  HTMLElement.prototype.click = function () { return saved(this) && !this.isConnected ? void save(this.href, this.download) : click.call(this); };
  globalThis.navigation?.addEventListener("navigate", (event) => {
    const to = new URL(event.destination.url);
    if (event.hashChange || event.destination.sameDocument || !event.cancelable || event.downloadRequest !== null || !/^http/.test(to.protocol) || !ofGallery(to)) return;
    event.preventDefault();
    if (/[?&]download=1\b/.test(to.search)) return void save(to.href);
    location.replace(real(to.href));
  });
  // The site has one Gallery, and this is it: what would open in a tab of its own opens here.
  const openHere = (address) => { const { hash } = new URL(address, location.href); if (hash && site) site.go(hash); };
  addEventListener("click", (event) => {
    const link = event.target?.closest?.("a[href]");
    if (!link || !/^http/.test(link.protocol)) return;
    if (saved(link)) { event.preventDefault(); void save(link.href, link.download); return; }
    if (link.target === "_blank" && ofGallery(new URL(link.href))) { event.preventDefault(); openHere(link.href); }
  }, true);
  const open = window.open.bind(window);
  window.open = (address = "", target, features) => {
    let url = null;
    try { url = new URL(address, location.href); } catch {}
    if (!url || !/^http/.test(url.protocol) || !ofGallery(url)) return open(address, target, features);
    openHere(url.href);
    return null;
  };
  // Nothing here is the visitor's work to lose: no question on leaving the site.
  const listen = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function addEventListener(type, ...asked) { return type === "beforeunload" && (this === window || this === undefined) ? undefined : listen.call(this ?? window, type, ...asked); };
  Object.defineProperty(window, "onbeforeunload", { configurable: true, get: () => null, set() {} });
  // Which browsers the editor is tested in is said by the site's page (./gallery.mjs), once for all of the window.
  if (work) Object.defineProperty(navigator, "userAgentData", { configurable: true, get: () => ({ brands: [{ brand: "Chromium", version: "0" }], platform: "" }) });
  // The sidebar stands beside the document in a window as small as the site's too (../checks.mjs).
  if (work) {
    const asked = window.matchMedia.bind(window);
    window.matchMedia = (query) => asked(query === NARROW[0] ? NARROW[1] : query);
  }

  /** The site's own rules for a page of Gallery's, after all of the page's. An element, not a sheet the document adopts: a menu or a dialog that closes fades as a picture of itself in
   * a tree of its own, which is given the sheets of the page's elements alone (src/workbench/app/lib/afterimage.ts, fadeAway in src/editor/page/ui.mjs). Adopted, they were not in it, and
   * what they hide or hold smaller stood there as it faded. */
  const dress = (rules) => {
    const style = document.createElement("style");
    style.dataset.docDev = ""; // (none of a document's own: the editor passes it over)
    style.textContent = rules;
    document.documentElement.append(style); // (behind the head, where Gallery's go on coming in)
  };

  // ---------- the window's foot, under the screen's edge ----------

  // What the page around the window cuts off of it (gallery.below(), "--site-below" in the window's px) nobody sees: everything that stands at the
  // foot of a window stands above that. The documents' pages end there, so whatever is theirs does; the workbench's own menus go by innerHeight.
  if (work && site) {
    dress(`:root { --site-below: 0px; }
      .main { padding-bottom: var(--site-below); }
      .toast { margin-bottom: var(--site-below); }
      .ag-overlay, .pref-overlay, .xf-overlay, .modal, .present, .isolated, .card-underlay { bottom: var(--site-below); }
      :is(.ag-overlay, .pref-overlay, .xf-overlay, .modal) > * { max-height: 100%; }
      .menu { max-height: calc(100dvh - 16px - var(--site-below)); }
      .icon-picker-frame { height: calc(100% - var(--site-below)); }`);
    document.documentElement.style.setProperty("--site-below", `${site.below()}px`);
    const { get } = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "innerHeight", { configurable: true, get: () => get.call(window) - site.below() });
  }

  // ---------- what cannot be done here (../absent.mjs) ----------

  if (work) {
    dress(`${HIDDEN_SETTINGS.map((name) => `[data-setting="${name}"]`).join(", ")}, .setting-group:has(> [data-setting="startup"]), [data-site-absent] { display: none !important; }`); // (the first is all there is under 系统, whose heading goes with it)
    const ITEM = ".menu-item, .settings-tabs [role=tab], .settings-hits [role=option]";
    /** Lines of a menu with nothing left on one side of them go too. */
    const lines = (menu) => {
      let line = null;
      let items = false;
      for (const each of menu.children) {
        if (each.matches(".menu-sep")) { each.toggleAttribute("data-site-absent", true); if (items) { line = each; items = false; } }
        else if (!each.hasAttribute("data-site-absent")) { line?.removeAttribute("data-site-absent"); line = null; items = true; }
      }
    };
    const look = (item) => {
      if (!HIDDEN.includes(item.innerText.trim().split("\n")[0].trim())) return;
      item.toggleAttribute("data-site-absent", true);
      lines(item.parentElement);
    };
    new MutationObserver((records) => {
      for (const { addedNodes } of records) for (const node of addedNodes) if (node.nodeType === 1) for (const item of node.matches(ITEM) ? [node] : node.querySelectorAll(ITEM)) look(item);
    }).observe(document, { childList: true, subtree: true });
  }

  // ---------- a phone, which Gallery on a computer never is ----------

  // The document's sides 40px where Gallery's editor has 64 (the block's handle still stands in them), so that a cell's new words and its old show
  // side by side; and the bar of an outside change within the window in English too (src/editor/page/changes/bar.mjs).
  if (own !== null && !work) {
    dress(`::highlight(site-coming) { color: transparent; }
    @media (max-width: 480px) {
      :root:root { --doc-page-gutter: 40px; }
      .ge-changes.ge-changes { gap: 4px; padding: 0 6px 0 12px; max-width: calc(100vw - 16px); }
      .ge-changes.ge-changes > .ge-btn { padding: 0 9px; }
      .ge-changes.ge-changes .ge-changes-count { margin-left: 2px; }
      .ge-changes.ge-changes .ge-changes-switch { min-width: 32px; padding: 0 7px; }
      .ge-changes.ge-changes .ge-changes-count:not(:empty)::after { margin: 0 2px 0 4px; }
    }`);
  }
  keepWithin(window);
  if (!site) return;

  // ---------- the caret while a chart comes up (./caret.mjs) ----------

  new MutationObserver((records) => {
    for (const { addedNodes } of records) for (const node of addedNodes) if (node.nodeType === 1) {
      for (const each of node.localName === "iframe" ? [node] : node.querySelectorAll("iframe")) if (each.hasAttribute("sandbox") && !each.sandbox.contains("allow-same-origin")) keepCaret(each);
    }
  }).observe(document, { childList: true, subtree: true });

  // ---------- what a page keeps in the browser ----------

  for (const name of ["localStorage", "sessionStorage"]) {
    const store = site.store(name, window);
    try { Object.defineProperty(window, name, { configurable: true, get: () => store }); } catch {}
  }
  const Channel = window.BroadcastChannel;
  if (Channel) window.BroadcastChannel = class BroadcastChannel extends Channel { #name; constructor(name) { super(`${name}#__SID__`); this.#name = String(name); } get name() { return this.#name; } };
  if (navigator.locks) {
    const { request } = LockManager.prototype;
    LockManager.prototype.request = function (name, ...asked) { return request.call(this, `${name}#__SID__`, ...asked); };
  }

  // ---------- while an act plays (./acts.mjs) ----------

  // The hand that is drawn is the one mouse the pages know of then: the visitor's own, at rest over the window or on its way across it, would take a row from under
  // it, or a file it is dragging. (What the visitor presses comes through, and ends the act. Where their mouse is, is kept: the pages are told as the hand has gone.)
  for (const type of ["pointermove", "mousemove", "pointerover", "mouseover", "pointerout", "mouseout", "pointerenter", "mouseenter", "pointerleave", "mouseleave"]) listen.call(window, type, (event) => {
    if (!event.isTrusted) return;
    if (/^pointer(move|over)$/.test(type) && event.pointerType === "mouse") site.mouse(window, event);
    if (site.playing()) event.stopImmediatePropagation();
  }, true);
  // The focus is the site's page's until the visitor is in here: what Gallery gives it to as a file opens takes no keys from the page.
  const { focus } = HTMLElement.prototype;
  HTMLElement.prototype.focus = function (...asked) { if (!site.quiet()) focus.apply(this, asked); };
  const front = window.focus.bind(window);
  window.focus = () => { if (!site.quiet()) front(); };

  if (work) {
    let serial = 0;
    const up = new WeakSet(); // the documents' pages that have said they are there
    listen.call(window, "message", ({ source, data }) => { if (data?.type === "ready" && data.protocol === PROTOCOL && source) up.add(source); });
    /** What the workbench may ask of a document's page (src/shared/session.mjs, "command"), asked for the site's page: a promise of the page's answer. */
    const tell = async (frame, name, asked = {}) => {
      for (const from = performance.now(); !up.has(frame.contentWindow) && performance.now() - from < 3000; ) await new Promise((resolve) => setTimeout(resolve, 16));
      return frame.contentWindow ? post(frame, name, asked) : { ok: false, reason: "gone" };
    };
    const post = (frame, name, asked) => new Promise((resolve) => {
      const id = `site-${++serial}`;
      const heard = ({ source, data }) => { if (source === frame.contentWindow && data?.type === "reply" && data.id === id) done(data); };
      const done = (answer) => { clearTimeout(late); removeEventListener("message", heard); resolve(answer); };
      const late = setTimeout(() => done({ ok: false, reason: "timeout" }), 5000);
      listen.call(window, "message", heard);
      const slug = decodeURIComponent(/\/generated\/([^/]+)\.html$/.exec(frame.contentWindow.location.pathname)?.[1] ?? "");
      frame.contentWindow.postMessage({ protocol: PROTOCOL, v: VERSION, type: "command", id, slug, name, ...asked }, location.origin);
    });
    site.work({ tell, ...softly(window, { gate: () => site.gate() }) });
  } else if (own !== null) followRows(window, { quiet: () => Boolean(site.gate()) });
  // While a scene is made ready (./change.mjs) the browser draws nothing of the window: what waits there for the next picture is told by the clock.
  const { requestAnimationFrame: next, cancelAnimationFrame: never } = window;
  window.requestAnimationFrame = (run) => (site.staged() ? -setTimeout(() => run(performance.now()), 8) : next.call(window, run));
  window.cancelAnimationFrame = (id) => (id < 0 ? clearTimeout(-id) : never.call(window, id));

  // ---------- the wheel, the keys and the finger: the site's page's until the visitor is in here ----------

  site.enter(window);

  // ---------- the streams ----------

  globalThis.EventSource = class EventSource extends EventTarget {
    static CONNECTING = 0; static OPEN = 1; static CLOSED = 2;
    onopen = null; onmessage = null; onerror = null;
    constructor(address) {
      super();
      this.url = new URL(address, location.href).href;
      this.readyState = 0;
      this.connect();
      // Left for another page of the browser's: kept as it is by some browsers and shown again by Back, its streams opened anew then, as a lost line is.
      listen.call(window, "pagehide", () => { if (this.readyState !== 2) { this.stop?.(); this.stop = null; this.readyState = 0; } });
      listen.call(window, "pageshow", (event) => { if (!event.persisted || this.readyState === 2 || this.stop) return; this.say(new Event("error")); this.connect(); });
    }
    connect() {
      const { pathname, search } = new URL(this.url);
      let kept = "";
      const decoder = new TextDecoder();
      const mine = {};
      this.line = mine;
      const on = () => this.line === mine && this.readyState !== 2;
      this.stop = site.stream(pathname + search, {
        head: () => { if (!on()) return; this.readyState = 1; this.say(new Event("open")); },
        part: (bytes) => {
          kept += decoder.decode(bytes, { stream: true });
          for (let end = kept.indexOf("\n\n"); end !== -1; end = kept.indexOf("\n\n")) {
            const lines = kept.slice(0, end).split("\n");
            kept = kept.slice(end + 2);
            const data = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).replace(/^ /, "")).join("\n");
            const type = lines.find((line) => line.startsWith("event:"))?.slice(6).trim() || "message";
            if (lines.some((line) => line.startsWith("data:")) && on()) this.say(new MessageEvent(type, { data }));
          }
        },
        end: () => { if (!on()) return; this.readyState = 0; this.stop = null; this.say(new Event("error")); },
      });
    }
    say(event) { this[`on${event.type}`]?.(event); this.dispatchEvent(event); }
    close() { if (this.readyState === 2) return; this.readyState = 2; this.stop?.(); this.stop = null; }
  };
})();
