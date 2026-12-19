import "../tokens.js";
import tokensCss from "../styles/tokens.css";
import chartCss from "../styles/chart.css";
import { FRAME_CHANNEL, LIMITS, LONG_DRAWING, PAGE_CHANNEL } from "../../../core/security.mjs";
import { attributeOk, HTML_TAGS, SVG_TAGS, valueOk } from "../chart-frames/allowed.js";

// The runtime inside a chart frame (/kit/chart-frame.js, which only the chart sandbox serves: src/server/chart-sandbox.mjs;
// docs/render.md "Charts on the trusted page"; src/core/security.mjs the messages). The frame is <iframe
// sandbox="allow-scripts"> of the chart sandbox's origin (another port), its response's policy `sandbox allow-scripts`
// besides (an opaque origin however it is framed), loading nothing but the sandbox's own files: no fetch, no picture, no
// frame, no form, no worker, no storage. d3 loads before this file, from the same origin.
//
// It is the world of the document's chart scripts: DocCharts.define (and ReportCharts.define, its old name), DocTokens.read
// (the kit's tokens.js, reading the variables the page measured at the chart's host and sent in), d3. Two kinds of frame:
//   render  one a page, every static chart of it: `setup { code, look }` once (the scripts run, the page's look), then
//           `render { items }`; each item drawn in a box as wide as its host and inside the same chain of ancestors (tags
//           and classes), its markup sent back (`drawn { id, html, height }`), or `live` (why it cannot be a picture:
//           an interactive part, a listener, a transition or a timer started while it drew, an element, attribute or value
//           the page's sanitizer does not keep, a change after it returned, markup longer than the page takes), or
//           `error`. `page-look { look }`: the page's theme or its document's styles changed.
//   live    one an interactive chart: `init { code, look, chart }`, then `look`, `data`, `height`; it draws, answers
//           `size { height }` (and again as that changes), `error`, `none` (no script defines its type), and hands the
//           page a key combination with Ctrl or ⌘ it was pressed with (`key`: the editor's shortcuts, while the focus is in
//           the frame). Its width is the frame's: a change of it is drawn again here, the page tells nothing.
// Every message is { g, t, …fields }: the page's g PAGE_CHANNEL, this frame's FRAME_CHANNEL, sent to the parent with "*" (an
// opaque origin cannot be named, and nothing sent holds a secret). Only the parent's messages are heard.
(function () {
  "use strict";
  const parentWindow = window.parent;
  const send = (message) => parentWindow.postMessage({ ...message, g: FRAME_CHANNEL }, "*");
  // The real timers and listener, before anything wraps them (the render frame watches what a drawing starts).
  const realTimeout = setTimeout.bind(globalThis);
  const realAdd = EventTarget.prototype.addEventListener;

  // ---------- what the document's scripts see ----------
  const drawers = new Map();
  let waiting = null; // a live frame's type defined later (a script that defines it after a while)
  const define = (type, draw) => {
    if (typeof type !== "string" || !/^[a-z][a-z0-9-]*$/.test(type)) throw new Error("DocCharts.define: a chart type is lowercase letters, digits and hyphens, starting with a letter.");
    if (drawers.has(type)) throw new Error(`DocCharts.define: "${type}" is already defined.`);
    if (typeof draw !== "function" && typeof draw?.mount !== "function") throw new Error("DocCharts.define requires a draw function, or a part with a mount function.");
    drawers.set(type, draw);
    waiting?.();
  };
  let handle = { redraw() {}, destroy() {} };
  globalThis.DocCharts = Object.freeze({ define, get: () => handle });
  globalThis.ReportCharts = globalThis.DocCharts;

  // ---------- the look the page measured ----------
  const faces = (tokensCss.match(/@font-face\s*\{[^}]*\}/g) ?? []).join("\n");
  const kitStyle = document.createElement("style");
  kitStyle.textContent = `${faces}\n${chartCss}`;
  document.head.append(kitStyle);
  const ownStyles = [];
  const frameStyle = document.createElement("style");
  let look = null; // { vars, font, css, root, chain }
  const declarations = (vars, font) => `${Object.entries(vars ?? {}).map(([name, value]) => `${name}: ${value};`).join(" ")} font-family: ${font?.family || "sans-serif"}; font-size: ${font?.size || "16px"}; line-height: ${font?.lineHeight || "normal"}; color: ${font?.color || "inherit"}; letter-spacing: ${font?.letterSpacing || "normal"}; font-weight: ${font?.weight || "400"}; -webkit-font-smoothing: ${font?.smoothing || "auto"};`;
  function applyLook(live) {
    const root = document.documentElement;
    for (const name of root.getAttributeNames()) root.removeAttribute(name);
    for (const [name, value] of Object.entries(look.root ?? {})) if (/^(?:data-[\w-]+|lang|dir)$/.test(name)) root.setAttribute(name, String(value));
    if (live) root.classList.add("frame-live");
    const font = look.font ?? {};
    frameStyle.textContent = `:root { color-scheme: ${font.colorScheme || "normal"}; }
html, body { margin: 0; padding: 0; background: transparent; overflow: hidden; }
html.frame-live { background: ${look.vars?.["--doc-surface"] || "transparent"}; }
body { ${declarations(look.vars, font)} }
.frame-chain { margin: 0 !important; padding: 0 !important; border: 0 !important; background: none !important; box-shadow: none !important; min-height: 0 !important; width: auto !important; max-width: none !important; display: block !important; }
.doc-chart.frame-host { margin: 0 !important; }`;
    ownStyles.splice(0).forEach((node) => node.remove());
    for (const text of look.css ?? []) {
      const node = document.createElement("style");
      node.textContent = String(text);
      document.head.append(node);
      ownStyles.push(node);
    }
    document.head.append(frameStyle); // after the document's: the frame's reset wins
  }
  // A box inside the chain of the page's ancestors' tags and classes (a document's rule written for `.doc-figure
  // .legend` still reaches it), each with no box of its own; the host itself a div of the chart's type.
  function makeBox(parent, type, chain) {
    for (const { tag, className } of chain ?? []) {
      const node = document.createElement(/^[a-z][a-z0-9]*$/.test(tag) ? tag : "div");
      node.className = className ? `${className} frame-chain` : "frame-chain";
      parent.append(node);
      parent = node;
    }
    const box = document.createElement("div");
    box.className = "doc-chart frame-host";
    box.setAttribute("data-doc-chart", type);
    parent.append(box);
    return box;
  }
  const contextOf = (box, data, height, signal) => ({ host: box, data, tokens: globalThis.DocTokens.read(box), width: box.clientWidth, height: height ?? null, ...(signal ? { signal } : {}) });

  function runScripts(code) {
    for (const text of code ?? []) {
      const script = document.createElement("script");
      script.textContent = String(text);
      document.head.append(script); // a classic script: its top level shared with the others', as on a page that ran them
      script.remove();
    }
  }
  const messageOf = (error) => String(error?.message ?? error).slice(0, 2000);

  // ---------- the render frame ----------
  // While an item draws, what it starts is watched: a listener on what it drew or on the window, a timer, an animation
  // frame, a d3 transition. Any of them makes it live.
  const LIVE_EVENTS = /^(?:click|dblclick|auxclick|mouse\w+|pointer\w+|touch\w+|key\w+|wheel|input|change|focus\w*|blur|drag\w*|drop|contextmenu|scroll)$/;
  let drawing = null; // { box, live }
  EventTarget.prototype.addEventListener = function (type, ...rest) {
    if (drawing && !drawing.live && LIVE_EVENTS.test(String(type))) {
      if (this instanceof Node && drawing.box.contains(this)) drawing.live = `listens to ${type}`;
      else if (this === window || this === document) drawing.live = `listens to the window's ${type}`;
    }
    return realAdd.call(this, type, ...rest);
  };
  for (const [name, why] of [["setTimeout", "starts a timer"], ["setInterval", "starts a timer"], ["requestAnimationFrame", "asks for animation frames"], ["requestIdleCallback", "asks for idle time"], ["queueMicrotask", null]]) {
    const real = globalThis[name];
    if (typeof real !== "function" || !why) continue;
    globalThis[name] = function (...args) {
      if (drawing) drawing.live ??= why;
      return real.apply(this, args);
    };
  }
  const d3 = globalThis.d3;
  if (d3) {
    for (const [owner, name] of [[d3, "transition"], [d3.selection?.prototype, "transition"], [d3, "timer"], [d3, "interval"], [d3, "timeout"]]) {
      if (!owner || typeof owner[name] !== "function") continue;
      const real = owner[name];
      owner[name] = function (...args) {
        if (drawing) drawing.live ??= `uses d3.${name}`;
        return real.apply(this, args);
      };
    }
  }
  // What of a drawing the page's sanitizer would not keep (./chart-frames/allowed.js): an element, an attribute (an on…
  // one, or a property handler set, among them) or an attribute's value (an address elsewhere: valueOk, the sanitizer's own
  // rule), as the reason it is live; null when it keeps all of it.
  function outsideList(box) {
    for (const node of box.querySelectorAll("*")) {
      const tag = node.localName.toLowerCase();
      if (!(node.namespaceURI === "http://www.w3.org/2000/svg" ? SVG_TAGS : HTML_TAGS).has(tag)) return `draws <${tag}>`;
      for (const name of node.getAttributeNames()) {
        const lower = name.toLowerCase();
        if (!attributeOk(lower)) return `sets the attribute ${name}`;
        if (!valueOk(tag, lower, node.getAttribute(name))) return `sets ${name} to an address outside the drawing`;
      }
      for (const name of ["onclick", "onmouseover", "onmouseout", "onmousemove", "onpointerdown", "onpointermove", "onpointerenter", "oninput", "onchange", "onkeydown", "onwheel"]) if (typeof node[name] === "function") return `sets ${name}`;
    }
    return null;
  }
  const queue = [];
  let flushing = false;
  // A turn of the event loop that nothing of the document's can stand in (a message to this frame's own port).
  const turn = () => new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(0);
  });
  async function flush() {
    if (flushing) return;
    flushing = true;
    try {
      while (queue.length) {
        const items = queue.splice(0);
        const drawn = [];
        for (const item of items) {
          const wrap = document.createElement("div");
          wrap.style.cssText = declarations(item.look?.vars, item.look?.font);
          document.body.append(wrap);
          const box = makeBox(wrap, String(item.type ?? ""), item.look?.chain);
          box.style.width = `${Math.max(0, Number(item.width) || 0)}px`;
          const drawer = drawers.get(item.type);
          let error = null;
          drawing = { box, live: null };
          try {
            if (typeof drawer === "function") drawer(contextOf(box, item.data, item.height));
            else if (drawer) drawing.live = "an interactive part (mount)";
            else error = `no script defines "${item.type}"`;
          } catch (thrown) {
            error = messageOf(thrown);
          }
          const entry = { item, wrap, box, error, live: drawing.live, changed: false };
          drawing = null;
          // A drawing that goes on after its function returned (a promise, a font that loads) is no picture: it is live.
          entry.observer = new MutationObserver(() => { entry.changed = true; });
          entry.observer.observe(box, { subtree: true, childList: true, attributes: true, characterData: true });
          drawn.push(entry);
        }
        await turn();
        await new Promise((resolve) => realTimeout(resolve, 0));
        for (const entry of drawn) {
          entry.observer.disconnect();
          let live = entry.live ?? (entry.error ? null : entry.changed ? "draws again after it returned" : outsideList(entry.box));
          let html = live || entry.error ? "" : entry.box.innerHTML;
          if (html.length > LIMITS.html) [html, live] = ["", LONG_DRAWING]; // never sent to be cut: live (as frameMessage makes it)
          const height = Math.ceil(entry.box.getBoundingClientRect().height);
          send({ t: "drawn", id: entry.item.id, html, height, ...(live ? { live } : {}), ...(entry.error ? { error: entry.error } : {}) });
          entry.wrap.remove();
        }
      }
    } finally {
      flushing = false;
    }
  }

  // ---------- a live frame ----------
  let host = null;
  let chart = null; // { type, data, height }
  let made = null;
  let controller = null;
  let lastHeight = -1;
  const tellSize = () => {
    if (!host) return;
    const height = Math.ceil(host.getBoundingClientRect().height);
    if (height === lastHeight) return;
    lastHeight = height;
    send({ t: "size", height });
  };
  function draw() {
    if (!host || !chart) return;
    const drawer = drawers.get(chart.type);
    if (!drawer) return;
    try {
      if (typeof drawer === "function") {
        host.replaceChildren();
        drawer(contextOf(host, chart.data, chart.height));
      } else if (!made) {
        host.replaceChildren();
        controller = new AbortController();
        made = drawer.mount(contextOf(host, chart.data, chart.height, controller.signal)) ?? {};
      } else made.update?.(contextOf(host, chart.data, chart.height, controller.signal));
    } catch (error) {
      send({ t: "error", message: messageOf(error) });
    }
    tellSize();
  }
  let soon = 0;
  const drawSoon = () => {
    if (soon) return;
    soon = requestAnimationFrame(() => {
      soon = 0;
      draw();
    });
  };
  handle = { redraw: (next) => { if (next !== undefined && chart) chart.data = next; drawSoon(); }, destroy() {} };
  let width = innerWidth;
  realAdd.call(window, "resize", () => {
    if (!host || innerWidth === width) return;
    width = innerWidth;
    drawSoon();
  });
  new ResizeObserver(() => tellSize()).observe(document.documentElement);
  // A key combination with Ctrl or ⌘ the chart left alone, handed to the page (the editor's undo, save, find).
  realAdd.call(window, "keydown", (event) => {
    if (!host || event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey)) return;
    send({ t: "key", key: String(event.key).slice(0, 40), code: String(event.code).slice(0, 40), ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, shiftKey: event.shiftKey });
  });
  // An error of the document's code while it runs here (a listener of a live part's): told the page.
  realAdd.call(window, "error", (event) => { if (host) send({ t: "error", message: messageOf(event.error ?? event.message) }); });
  realAdd.call(window, "unhandledrejection", (event) => { if (host) send({ t: "error", message: messageOf(event.reason) }); });

  realAdd.call(window, "message", (event) => {
    if (event.source !== parentWindow) return;
    const message = event.data;
    if (!message || typeof message !== "object" || message.g !== PAGE_CHANNEL) return;
    if (message.t === "setup" && !look) {
      look = message.look ?? {};
      applyLook(false);
      try {
        runScripts(message.code);
      } catch {}
    } else if (message.t === "render" && look) {
      queue.push(...(Array.isArray(message.items) ? message.items : []));
      flush();
    } else if (message.t === "page-look" && look) {
      look = { ...look, ...(message.look ?? {}) };
      applyLook(false);
    } else if (message.t === "init" && !look) {
      look = message.look ?? {};
      chart = { type: String(message.chart?.type ?? ""), data: message.chart?.data, height: message.chart?.height ?? null };
      applyLook(true);
      host = makeBox(document.body, chart.type, look.chain);
      runScripts(message.code);
      if (drawers.has(chart.type)) draw();
      else {
        waiting = () => { if (drawers.has(chart.type)) { waiting = null; draw(); } };
        realTimeout(() => { if (!drawers.has(chart.type)) send({ t: "none", type: chart.type }); }, 1000);
      }
    } else if (message.t === "look" && host) {
      look = { ...look, ...(message.look ?? {}) };
      applyLook(true);
      drawSoon();
    } else if (message.t === "data" && host) {
      chart.data = message.data;
      drawSoon();
    } else if (message.t === "height" && host) {
      chart.height = message.height ?? null;
      drawSoon();
    }
  });
  send({ t: "ready" });
})();
