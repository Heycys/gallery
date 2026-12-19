import { EventBus, PDFFindController, PDFLinkService, PDFViewer } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import { hostMessage, outsideAddress, PDF_LIMITS, PORT_MESSAGE, READER_KEYS, READER_PANELS, SCALE_MODES } from "../../../shared/pdf-messages.mjs";
import { keyCombo } from "../../../shared/session.mjs";
import { UI_ICONS } from "../../../shared/ui-icons.mjs";

// The PDF reader inside its frame (/pdf/<stamp>/reader.html of the chart sandbox: src/server/pdf-reader-host.mjs; docs/render.md
// "The PDF reader"): pdf.js's own viewer (its pages, text layer, annotations, find) and nothing of the workbench's controls, which
// are the workbench's (src/workbench/app/features/preview/PdfView.tsx) and drive it through one MessagePort.
//
// The frame is an opaque origin that loads its own files alone (its policy: src/core/security.mjs readerPolicy). It is handed a
// port once, by the window that frames it, and hears no window after; it is told a PDF's bytes or its length, and asks for ranges
// of them through the port: it never knows the file's address, its name or its folder. Nothing a PDF holds runs: no scripting
// manager is made, forms are shown and not filled, a link out is an address the workbench is told of, which asks its reader first.
// Beside the pages, when the workbench asks: the file's contents (its outline, each entry going to its place) or its pages as small
// pictures (drawn as they come into sight, the ones far out of it let go). A password is asked of the workbench, which asks its
// reader (the password comes back through the port, and is given to pdf.js alone). Where the reader is (the page, how far down it, the
// scale) is said as it moves, with whether the file has contents and whether its pages have text (a scan has none).
(function () {
  "use strict";
  // Nothing here makes a peer connection; a policy has no word for it, so the way out is taken away before a file is read.
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) delete globalThis[name];

  const lib = globalThis.pdfjsLib; // the library, loaded before this script (the viewer above read it as it ran)
  const files = new URL("pdfjs/", location.href).href;
  const container = document.getElementById("pdf");
  let port = null;
  const say = (message) => port?.postMessage(message);

  // ---------- the worker ----------
  // An opaque origin may start a worker of a blob: alone, and a classic one (Chrome refuses a module worker there); it imports the
  // library's worker, whose first message says it listens. Where that does not start, the library's worker runs in this thread.
  const WORKER_MS = 8000;
  async function startWorker() {
    const source = `${files}legacy/build/pdf.worker.min.mjs`;
    try {
      const address = URL.createObjectURL(new Blob([`import(${JSON.stringify(source)}).catch(() => postMessage("failed"));`], { type: "text/javascript" }));
      const worker = new Worker(address);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("no answer")), WORKER_MS);
        worker.addEventListener("message", ({ data }) => { clearTimeout(timer); if (data === "failed") reject(new Error("not loaded")); else resolve(); }, { once: true });
        worker.addEventListener("error", () => { clearTimeout(timer); reject(new Error("not started")); }, { once: true });
      }).catch((error) => { worker.terminate(); throw error; }).finally(() => URL.revokeObjectURL(address));
      return lib.PDFWorker.create({ port: worker });
    } catch {
      globalThis.pdfjsWorker = await import(source);
      return new lib.PDFWorker();
    }
  }
  const working = startWorker();
  working.catch(() => {}); // said when the port is here

  // ---------- the bytes by ranges ----------
  const waiting = new Map(); // the first byte of a piece asked -> what takes its bytes
  const queued = [];
  const pump = () => {
    while (queued.length > 0 && waiting.size < PDF_LIMITS.asks) {
      const { begin, end, take } = queued.shift();
      waiting.set(begin, { take, length: end - begin });
      say({ t: "need", begin, end });
    }
  };
  const piece = (begin, end) => new Promise((take) => queued.push({ begin, end, take }));
  function given({ begin, bytes }) {
    const asked = waiting.get(begin);
    if (!asked) return;
    waiting.delete(begin);
    // Not given (the file changed, or could not be read): the pages that wait for it stay blank, and the workbench says why.
    if (bytes && bytes.byteLength === asked.length) asked.take(new Uint8Array(bytes));
    pump();
  }
  // pdf.js asks for runs of its chunks, some long, each answered whole and once by its first byte; a long one is asked in pieces and joined.
  class Ranges extends lib.PDFDataRangeTransport {
    requestDataRange(begin, end) {
      const parts = [];
      for (let at = begin; at < end; at += PDF_LIMITS.piece) parts.push(piece(at, Math.min(at + PDF_LIMITS.piece, end)));
      pump();
      void Promise.all(parts).then((got) => {
        if (got.length === 1) return this.onDataRange(begin, got[0]);
        const run = new Uint8Array(end - begin);
        let at = 0;
        for (const part of got) { run.set(part, at); at += part.byteLength; }
        return this.onDataRange(begin, run);
      }).catch(() => {}); // the document was let go meanwhile
    }
  }

  // ---------- the viewer ----------
  const eventBus = new EventBus();
  // A link out of the PDF opens nothing here: its address (http, https, mailto) goes to the workbench, which asks first.
  class Links extends PDFLinkService {
    addLinkAttributes(link, url) {
      const address = outsideAddress(url);
      link.href = address ?? "#";
      link.title = address ?? "";
      link.rel = "noopener noreferrer nofollow";
      link.onclick = () => { if (address) say({ t: "link", address }); return false; };
    }
  }
  // Jumps inside the PDF keep the reader's own scale.
  const linkService = new Links({ eventBus, ignoreDestinationZoom: true });
  const findController = new PDFFindController({ eventBus, linkService, delay: 120 });
  // The viewer's words: a page's name alone (the workbench gives it, in its language: open() names them); no locale is fetched.
  const l10n = { translate() {}, pause() {}, resume() {} };
  const viewer = new PDFViewer({
    container, eventBus, linkService, findController, l10n,
    annotationMode: lib.AnnotationMode.ENABLE, annotationEditorMode: lib.AnnotationEditorType.DISABLE,
    imageResourcesPath: `${files}legacy/web/images/`, maxCanvasPixels: 16 * 1024 * 1024,
  });
  linkService.setViewer(viewer);

  let opened = false;
  let telling = false;
  let pdf = null;
  let hasOutline = false;
  let text = null; // whether the pages have text: null until two pages (or the one) drew their text layer
  const silent = new Set();
  const modeNow = () => (SCALE_MODES.includes(viewer.currentScaleValue) ? viewer.currentScaleValue : null);
  const pageBox = (number) => viewer.getPageView(number - 1)?.div ?? null;
  // How far down its page the reader is: 0 its top at the top of the pane, 1 its end there.
  function placeIn() {
    const div = pageBox(viewer.currentPageNumber);
    if (!div) return 0;
    const page = div.getBoundingClientRect();
    return page.height > 0 ? Math.min(1, Math.max(0, (container.getBoundingClientRect().top - page.top) / page.height)) : 0;
  }
  // Where the reader is, once a turn however much moved; a scroll inside the same page at most every AT_MS.
  const AT_MS = 250;
  let said = null;
  let later = 0;
  function tell() {
    if (telling || !opened) return;
    telling = true;
    queueMicrotask(() => {
      telling = false;
      const now = { t: "state", page: viewer.currentPageNumber, pages: viewer.pagesCount, scale: viewer.currentScale, mode: modeNow(), at: placeIn(), outline: hasOutline, text };
      const same = said && ["page", "pages", "scale", "mode", "outline", "text"].every((name) => said[name] === now[name]);
      if (same && Math.abs(said.at - now.at) < 0.002) return;
      if (same) { if (!later) later = setTimeout(() => { later = 0; said = null; tell(); }, AT_MS); return; }
      clearTimeout(later);
      later = 0;
      said = now;
      say(now);
    });
  }
  eventBus.on("pagechanging", tell);
  eventBus.on("scalechanging", tell);
  eventBus.on("updateviewarea", tell);
  // A text layer drawn: some text, and the file has text; two pages (the one of a file of one) of none, and it has not (a scan).
  eventBus.on("textlayerrendered", ({ source, pageNumber, error }) => {
    if (text === true || error) return;
    if ((source?.textLayer?.div?.textContent ?? "").trim()) { text = true; tell(); return; }
    silent.add(pageNumber);
    if (text === null && silent.size >= Math.min(2, viewer.pagesCount)) { text = false; tell(); }
  });
  const setTheme = (theme) => { document.documentElement.dataset.theme = theme; };

  let unlock = null; // pdf.js's way to try a password, while it waits for one
  async function open(message) {
    setTheme(message.theme);
    words = message.words;
    wanted = message.panel;
    const task = lib.getDocument({
      worker: await working,
      ...(message.bytes ? { data: message.bytes } : { range: new Ranges(message.size, null), rangeChunkSize: PDF_LIMITS.chunk, disableAutoFetch: true, disableStream: true }),
      cMapUrl: `${files}cmaps/`, cMapPacked: true, standardFontDataUrl: `${files}standard_fonts/`, wasmUrl: `${files}wasm/`, iccUrl: `${files}iccs/`,
      useSystemFonts: false, enableXfa: false, verbosity: 0,
    });
    // Asked again (wrong) as long as the one given does not open it; the workbench says nothing more when its reader gives up.
    task.onPassword = (update, reason) => { unlock = update; say({ t: "locked", wrong: reason === lib.PasswordResponses.INCORRECT_PASSWORD }); };
    try {
      pdf = await task.promise;
    } catch {
      say({ t: "trouble", kind: "broken" });
      return;
    }
    unlock = null;
    const outline = await pdf.getOutline().catch(() => null);
    contents = Array.isArray(outline) && outline.length > 0 ? outline : null;
    hasOutline = Boolean(contents);
    eventBus.on("pagesinit", () => {
      for (let at = 0; at < viewer.pagesCount; at++) viewer.getPageView(at)?.div.setAttribute("aria-label", words.page.replace("{0}", String(at + 1)));
      viewer.currentScaleValue = String(message.scale);
      const first = Math.min(message.page, viewer.pagesCount);
      if (first > 1) viewer.currentPageNumber = first;
      // Back to where in that page the reader was (a page now shorter: as far down it)
      const div = pageBox(first);
      if (div && message.at > 0) container.scrollTop += div.getBoundingClientRect().top - container.getBoundingClientRect().top + message.at * div.getBoundingClientRect().height;
      opened = true;
      showPanel(wanted);
      tell();
    }, { once: true });
    viewer.setDocument(pdf);
    linkService.setDocument(pdf);
    viewer.firstPagePromise?.catch(() => say({ t: "trouble", kind: "broken" })); // its first page cannot be read
  }

  // A scale that follows the pane follows it as it changes.
  new ResizeObserver(() => {
    if (!opened) return;
    const mode = modeNow();
    if (mode && mode !== "page-actual") viewer.currentScaleValue = mode;
    viewer.update();
  }).observe(container);

  // ---------- beside the pages: the contents, the pages' pictures ----------
  // A column on the left (the pages narrower by it: their scale follows the pane), one of two lists, made the first time it is shown.
  const side = document.createElement("nav");
  side.id = "side";
  side.hidden = true;
  document.body.prepend(side);
  let words = { page: "{0}", outline: "", thumbs: "" };
  let wanted = null; // the panel asked
  let shown = null; // the panel shown
  let contents = null; // the file's outline (pdf.js's), null when it has none
  const SVG = "http://www.w3.org/2000/svg";
  // The chevron of the workbench's file tree (its drawing in shared/ui-icons.mjs, as the sidebar's .row-chevron draws it).
  const chevron = () => {
    const { box, body } = UI_ICONS.chevron;
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", `0 0 ${box} ${box}`);
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", /\bd="([^"]+)"/.exec(body)[1]);
    svg.append(path);
    return svg;
  };
  let outlineList = null;
  let thumbList = null;
  function showPanel(panel) {
    wanted = READER_PANELS.includes(panel) ? panel : null;
    if (!opened) return;
    const next = wanted === "outline" && !contents ? null : wanted;
    if (next === shown) return;
    shown = next;
    if (next === "outline") outlineList ??= drawOutline();
    if (next === "thumbs") thumbList ??= drawThumbs();
    side.replaceChildren(...(next === "outline" ? [outlineList.node] : next === "thumbs" ? [thumbList.node] : []));
    side.hidden = !next;
    side.setAttribute("aria-label", next ? words[next] : "");
    document.body.classList.toggle("with-side", Boolean(next));
    thumbList?.watch(next === "thumbs");
    if (next) markPage(viewer.currentPageNumber, true);
  }

  // The contents: pdf.js's outline as a tree, its first two levels open; an entry goes to its place (a link out is asked first). A row is
  // the entry's words (a button the row's width) with its chevron over the left of it (an entry with entries under it; the others have
  // a disabled one the pointer goes through), its grey of hover and of the reader's place the whole row's, as the workbench's file tree.
  const OUTLINE_MOST = 5000; // the most entries drawn
  const PLACES_MOST = 1000; // the most entries whose page is looked up (to mark where the reader is)
  function drawOutline() {
    const node = document.createElement("div");
    node.className = "outline";
    node.setAttribute("role", "tree");
    const rows = [];
    let count = 0;
    const add = (items, into, depth) => {
      for (const item of items) {
        if (count++ >= OUTLINE_MOST) return;
        const kids = Array.isArray(item.items) ? item.items : [];
        const entry = document.createElement("div");
        entry.className = "ol-entry";
        entry.setAttribute("role", "none");
        const row = document.createElement("div");
        row.className = "ol-row";
        row.style.setProperty("--depth", String(Math.min(depth, 8)));
        const twist = document.createElement("button");
        twist.type = "button";
        twist.className = "ol-twist";
        twist.tabIndex = -1;
        const title = document.createElement("button");
        title.type = "button";
        title.className = "ol-title";
        title.setAttribute("role", "treeitem");
        title.textContent = String(item.title ?? "").replace(/\s+/g, " ").trim() || "—";
        title.title = title.textContent;
        if (item.bold) title.classList.add("bold");
        row.append(twist, title);
        entry.append(row);
        rows.push({ row, title, dest: item.dest, page: null }); // in the order they stand
        if (kids.length) {
          const group = document.createElement("div");
          group.className = "ol-group";
          group.setAttribute("role", "group");
          const open = depth < 1;
          group.hidden = !open;
          twist.append(chevron());
          title.setAttribute("aria-expanded", String(open));
          twist.classList.toggle("open", open);
          twist.addEventListener("click", () => {
            group.hidden = !group.hidden;
            twist.classList.toggle("open", !group.hidden);
            title.setAttribute("aria-expanded", String(!group.hidden));
          });
          add(kids, group, depth + 1);
          entry.append(group);
        } else twist.disabled = true;
        title.addEventListener("click", () => {
          if (item.dest) { void linkService.goToDestination(item.dest).catch(() => {}); return; }
          const address = item.url ? outsideAddress(item.url) : null;
          if (address) say({ t: "link", address });
        });
        into.append(entry);
      }
    };
    add(contents ?? [], node, 0);
    // Which page each entry goes to, in the order they stand, then the reader's place marked.
    void (async () => {
      for (const row of rows.slice(0, PLACES_MOST)) {
        if (!row.dest) continue;
        try {
          const explicit = typeof row.dest === "string" ? await pdf.getDestination(row.dest) : row.dest;
          const ref = Array.isArray(explicit) ? explicit[0] : null;
          row.page = Number.isInteger(ref) ? ref + 1 : ref && typeof ref === "object" ? (await pdf.getPageIndex(ref)) + 1 : null;
        } catch { /* a place that is not there */ }
      }
      markPage(viewer.currentPageNumber, false);
    })();
    return { node, rows };
  }

  // The pages' pictures: each a box of the page's shape (the first page's, until its own is known), drawn as it comes into sight, two
  // at a time, at most DRAWN_MOST kept (the ones longest out of sight let go, drawn again when back).
  const THUMB = { width: 112, height: 150 };
  const DRAWN_MOST = 60;
  function drawThumbs() {
    const node = document.createElement("div");
    node.className = "thumbs";
    const items = [];
    const sized = (item, width, height) => {
      const fit = Math.min(THUMB.width / width, THUMB.height / height);
      item.pic.style.width = `${Math.max(2, Math.round(width * fit))}px`;
      item.pic.style.height = `${Math.max(2, Math.round(height * fit))}px`;
      return fit;
    };
    const first = viewer.getPageView(0)?.viewport;
    for (let number = 1; number <= viewer.pagesCount; number++) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "th";
      button.value = String(number);
      button.setAttribute("aria-label", words.page.replace("{0}", String(number)));
      const pic = document.createElement("span");
      pic.className = "th-pic";
      const label = document.createElement("span");
      label.className = "th-num";
      label.textContent = String(number);
      button.append(pic, label);
      button.addEventListener("click", () => { viewer.currentPageNumber = number; });
      const item = { number, button, pic, state: "idle", seen: false, task: null };
      if (first) sized(item, first.width / first.scale, first.height / first.scale);
      items.push(item);
      node.append(button);
    }
    const queue = [];
    let drawing = 0;
    const drawn = [];
    const pump = () => {
      while (drawing < 2 && queue.length) {
        const item = queue.shift();
        if (item.state !== "queued" || !item.seen) { if (item.state === "queued") item.state = "idle"; continue; }
        drawing++;
        void draw(item).finally(() => { drawing--; pump(); });
      }
    };
    async function draw(item) {
      item.state = "drawing";
      try {
        const page = await pdf.getPage(item.number);
        const base = page.getViewport({ scale: 1, rotation: viewer.pagesRotation });
        const fit = sized(item, base.width, base.height);
        const ratio = Math.min(2, Math.max(1, devicePixelRatio || 1));
        const viewport = page.getViewport({ scale: fit * ratio, rotation: viewer.pagesRotation });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        item.task = page.render({ canvasContext: canvas.getContext("2d"), viewport });
        await item.task.promise;
        item.task = null;
        item.pic.replaceChildren(canvas);
        item.state = "drawn";
        drawn.push(item);
        // The ones longest drawn and out of sight let go
        for (let at = 0; drawn.length > DRAWN_MOST && at < drawn.length;) {
          const old = drawn[at];
          if (old.seen) { at++; continue; }
          drawn.splice(at, 1);
          old.pic.replaceChildren();
          old.state = "idle";
        }
      } catch {
        item.task = null;
        item.state = "idle";
      }
    }
    const watcher = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const item = items[Number(entry.target.value) - 1];
        if (!item) continue;
        item.seen = entry.isIntersecting;
        if (item.seen && item.state === "idle") { item.state = "queued"; queue.push(item); }
      }
      pump();
    }, { root: side, rootMargin: "240px 0px" });
    return {
      node, items,
      watch(on) { for (const item of items) { if (on) watcher.observe(item.button); else watcher.unobserve(item.button); } if (!on) for (const item of items) item.seen = false; },
    };
  }

  // Where the reader is, marked in the list shown (the page's picture; the last entry of the contents at or before its page).
  function markPage(number, follow) {
    if (shown === "thumbs" && thumbList) {
      for (const item of thumbList.items) {
        const now = item.number === number;
        if (item.button.classList.contains("current") !== now) item.button.classList.toggle("current", now);
        if (now) item.button.setAttribute("aria-current", "page"); else item.button.removeAttribute("aria-current");
        if (now && follow) item.button.scrollIntoView({ block: "nearest" });
      }
    }
    if (shown === "outline" && outlineList) {
      // The first entry of the reader's page, or of the last page before it that has one.
      let mark = null;
      for (const row of outlineList.rows) if (row.page !== null && row.page <= number && (!mark || row.page > mark.page)) mark = row;
      for (const row of outlineList.rows) {
        row.row.classList.toggle("current", row === mark);
        if (row === mark) row.title.setAttribute("aria-current", "location"); else row.title.removeAttribute("aria-current");
      }
    }
  }
  eventBus.on("pagechanging", ({ pageNumber }) => markPage(pageNumber, true));

  // ---------- find ----------
  // pdf.js counts as it reads the pages; what the bar shows is said at most once a turn.
  let findState = "found";
  let findTold = false;
  function tellFind() {
    if (findTold) return;
    findTold = true;
    queueMicrotask(() => {
      findTold = false;
      say({ t: "find", state: findState, ...findCount });
    });
  }
  let findCount = { current: 0, total: 0 };
  const FIND_SAID = ["found", "missing", "found", "busy"]; // FindState: FOUND, NOT_FOUND, WRAPPED, PENDING
  eventBus.on("updatefindcontrolstate", ({ state, matchesCount }) => { findState = FIND_SAID[state] ?? "found"; findCount = { ...matchesCount }; tellFind(); });
  eventBus.on("updatefindmatchescount", ({ matchesCount }) => { findCount = { ...matchesCount }; tellFind(); });
  const find = ({ query, again, back }) => eventBus.dispatch("find", { source: window, type: again ? "again" : "", query, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: back, matchDiacritics: false });

  // ---------- the reader's hands ----------
  // Ctrl (⌘) and the wheel, or a pinch on a touchpad, scales the pages where the pointer is, not the whole window.
  container.addEventListener("wheel", (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    if (!opened) return;
    const lines = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY / 100 : event.deltaY / 3;
    viewer.updateScale({ scaleFactor: Math.exp(-Math.max(-1, Math.min(1, lines)) * 0.18), drawingDelay: 300, origin: [event.clientX, event.clientY] });
  }, { passive: false });
  // The frame given the focus (a jump, the find bar closed): the keys that scroll are the pages'.
  window.addEventListener("focus", () => { if (!document.activeElement || document.activeElement === document.body) container.focus({ preventScroll: true }); });
  window.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    const combo = keyCombo(event);
    if (READER_KEYS.includes(combo)) {
      // Ctrl+P is the workbench's in the desktop app's window alone (it says which it took by its own means): the browser's print is not stopped here.
      if (combo !== "Mod+P" && combo !== "Escape") event.preventDefault();
      say({ t: "key", key: combo });
      return;
    }
    if (!opened) return;
    if (combo === "Mod+=" || combo === "Mod++" || combo === "Mod+Shift++") { event.preventDefault(); viewer.increaseScale(); }
    else if (combo === "Mod+-") { event.preventDefault(); viewer.decreaseScale(); }
    else if (combo === "Mod+0") { event.preventDefault(); viewer.currentScaleValue = "page-width"; }
  });

  // ---------- the port ----------
  function hear({ data }) {
    const message = hostMessage(data);
    if (!message) return;
    if (message.t === "open") { if (!hear.told) { hear.told = true; void open(message); } return; }
    if (message.t === "range") return given(message);
    if (message.t === "theme") return setTheme(message.theme);
    if (message.t === "password") { const tryIt = unlock; unlock = null; tryIt?.(message.password); return; }
    if (message.t === "panel") return showPanel(message.panel);
    if (!opened) return;
    if (message.t === "goto") viewer.currentPageNumber = Math.min(message.page, viewer.pagesCount);
    else if (message.t === "scale") viewer.currentScaleValue = String(message.scale);
    else if (message.t === "find") find(message);
    else if (message.t === "find-close") eventBus.dispatch("findbarclose", { source: window });
  }
  window.addEventListener("message", function take(event) {
    if (event.source !== window.parent || event.data?.g !== PORT_MESSAGE || event.ports.length !== 1) return;
    window.removeEventListener("message", take);
    port = event.ports[0];
    port.onmessage = hear;
    working.then(() => say({ t: "ready" }), () => say({ t: "trouble", kind: "start" }));
  });
})();
