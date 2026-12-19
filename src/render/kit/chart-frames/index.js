import { CHART_DATA } from "../../../shared/table-chart.mjs";
import { frameMessage, LIMITS, pageMessage } from "../../../core/security.mjs";
import { clear, isConfig, mounts } from "../charts/core.js";
import { createBound } from "../charts/from-table.js";
import { define as defineHere, startDeclared } from "../charts/declared.js";
import { createRenderer, rendered } from "./render.js";

// The chart component of the trusted page (/kit/chart-frames.js, in place of charts.js and d3 on every page Gallery serves
// of a document: src/server/trusted-page.mjs; docs/render.md "Charts on the trusted page"; src/core/security.mjs). No
// script of the document's runs on the page; its charts are drawn in frames of the chart sandbox (another port, an opaque
// origin: <iframe sandbox="allow-scripts">, the sandbox's own policy besides), where d3, the frame runtime
// (../chart-frame/runtime.js) and the document's chart scripts run:
//   - every static chart by the page's one render frame, its markup sent back, kept to a list and put in its host
//     (./render.js): on the page it is an SVG like any other, selected, copied, dragged and printed as before;
//   - a chart the render frame says is live (an interactive part, a listener, a transition, a timer, what the list does
//     not keep) in a frame of its own (framed, below), which tells its height; while a gesture the page started goes on
//     (a handle dragged, a card's height, a selection across blocks, a box drawn) no live frame takes the pointer, and a
//     key combination with Ctrl or ⌘ pressed in one is handed to the page as if pressed there.
// Each frame is told the document's chart scripts, the chart's data (its JSON, or its table's rows: from-table.js
// createBound, as on a page that ran them) and the look measured at its host (the --doc-* variables, the font, the
// document's own <style>s, the root's attributes, the chain of the host's ancestors), and is heard only as
// frameMessage allows (its own window, the origin "null", the channel and the fields the contract names). The page's
// config is a script of data the server put first in the head, carrying the page's nonce:
//   <script type="application/json" id="doc-chart-frames" nonce>{ "src": the frame's address, "code": [script texts], "types": [the types they define] or null }</script>

const global = globalThis;
// The page's own nonce: as the server's first script kept it (src/server/trusted-page.mjs nonceKeeper, read past what a
// document's markup names over document.currentScript), else this script's own, read by the getters themselves.
const OWN_NONCE = (() => {
  if (typeof global.__galleryNonce === "string") return global.__galleryNonce;
  try {
    const own = Object.getOwnPropertyDescriptor(Document.prototype, "currentScript").get.call(document);
    const nonce = own instanceof HTMLScriptElement ? Object.getOwnPropertyDescriptor(HTMLElement.prototype, "nonce").get.call(own) : "";
    return typeof nonce === "string" ? nonce : "";
  } catch {
    return "";
  }
})();

let config = null;
function readConfig() {
  if (config) return config;
  // The server's alone: one the document wrote under that id carries no nonce of the page's (and the server's view renames it).
  const node = OWN_NONCE ? [...document.querySelectorAll("script#doc-chart-frames")].find((each) => each.nonce === OWN_NONCE) : null;
  if (node) {
    try {
      config = JSON.parse(node.textContent);
    } catch {}
  }
  return config ?? { src: "", code: [], types: [] };
}

// ---------- the look a chart is drawn with, measured at its host ----------
let varNames = null;
function namesOfVars() {
  if (varNames) return varNames;
  const names = new Set();
  const walk = (rules) => {
    for (const rule of rules) {
      if (rule.style) for (const name of rule.style) if (name.startsWith("--doc-")) names.add(name);
      if (rule.cssRules) walk(rule.cssRules);
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      walk(sheet.cssRules);
    } catch {} // a sheet of another origin
  }
  varNames = [...names];
  return varNames;
}
// The document's own styles: what Gallery puts on the page (data-doc-dev, the kit's, a package's) left out, and a chart's.
const GALLERY_MARK = /^data-(?:doc|ge)-/;
const ownStyles = () => [...document.querySelectorAll("style")].filter((node) => !node.getAttributeNames().some((name) => GALLERY_MARK.test(name)) && !node.closest("[data-doc-dev]") && !node.closest("[data-doc-chart]")).map((node) => node.textContent);
function lookAt(host) {
  const styles = getComputedStyle(host);
  const vars = {};
  for (const name of namesOfVars()) {
    const value = styles.getPropertyValue(name).trim();
    if (value) vars[name] = value;
  }
  const root = {};
  for (const name of document.documentElement.getAttributeNames()) if (/^(?:data-[\w-]+|lang|dir)$/.test(name) && name !== "data-doc-drawn") root[name] = document.documentElement.getAttribute(name);
  const chain = [];
  for (let node = host.parentElement; node && node !== document.body && chain.length < 12; node = node.parentElement) chain.unshift({ tag: node.tagName.toLowerCase(), className: node.getAttribute("class") ?? "" });
  return {
    vars,
    font: {
      family: styles.fontFamily, size: styles.fontSize, lineHeight: styles.lineHeight, color: styles.color,
      letterSpacing: styles.letterSpacing, weight: styles.fontWeight, smoothing: styles.getPropertyValue("-webkit-font-smoothing"), colorScheme: styles.colorScheme,
    },
    css: ownStyles(),
    root,
    chain,
  };
}
const cardHeight = (host) => {
  const card = parseFloat(getComputedStyle(host).getPropertyValue("--doc-chart-height"));
  return card > 0 ? card : null;
};
// What a static chart is drawn with besides its data (the root's attributes among them: its theme, its look, its language;
// not the editor's flags, nor the page's drawn state): drawn again when it changes.
const EDITOR_FLAGS = new RegExp(["^data-ge-", "^data-doc-drawn$", "^data-doc-ready$"].join("|"));
const keyOf = (host) => {
  const styles = getComputedStyle(host);
  const root = document.documentElement;
  return [host.clientWidth, cardHeight(host), styles.colorScheme, styles.fontFamily, styles.fontSize, styles.lineHeight, ...root.getAttributeNames().filter((name) => name !== "class" && name !== "style" && !EDITOR_FLAGS.test(name)).map((name) => `${name}=${root.getAttribute(name)}`)];
};

// ---------- the frames, and what they say ----------
const frames = new Map(); // a frame's window -> its entry ({ kind: "render" | "live", … })
const heights = new WeakMap(); // a host -> its last height (a chart started again shows at it at once)
addEventListener("message", (event) => {
  const entry = frames.get(event.source);
  if (!entry || event.origin !== "null") return; // its own frames alone, each an opaque origin
  const checked = frameMessage(event.data, { from: entry.kind, sent: entry.sent ?? new Set() });
  if (!checked.ok) return;
  const message = checked.message;
  if (message.t === "ready") entry.ready();
  else if (message.t === "size") entry.size?.(message.height);
  else if (message.t === "drawn") entry.drawn?.(message);
  else if (message.t === "error") entry.failed?.(message.message);
  else if (message.t === "none") entry.none?.();
  else if (message.t === "key") entry.key?.(message);
});

function noteFailure(host, type, message) {
  console.error(`[DocKit] chart "${type}":`, message);
  let note = host.nextElementSibling?.matches?.(".doc-kit-error[data-doc-dev]") ? host.nextElementSibling : null;
  if (!note) {
    note = document.createElement("div");
    note.className = "doc-kit-error";
    note.setAttribute("data-doc-dev", "");
    note.setAttribute("role", "alert");
    host.after(note);
  }
  note.textContent = `chart: ${message}`;
  return note;
}

// A key combination a live frame was pressed with, as if pressed on the page where the frame stands (the editor's
// shortcuts listen on the document).
// Taken only while the frame has the focus (the reader is pressing keys in it: a frame cannot press for them while they are
// elsewhere), a few a second at most.
const KEYS_A_SECOND = 8;
const pressedAt = [];
function pressed(frame, message) {
  if (document.activeElement !== frame || !document.hasFocus()) return;
  const now = performance.now();
  while (pressedAt.length && pressedAt[0] < now - 1000) pressedAt.shift();
  if (pressedAt.length >= KEYS_A_SECOND) return;
  pressedAt.push(now);
  const init = { key: message.key, code: message.code, ctrlKey: message.ctrlKey, metaKey: message.metaKey, altKey: message.altKey, shiftKey: message.shiftKey, bubbles: true, cancelable: true, composed: true };
  frame.dispatchEvent(new KeyboardEvent("keydown", init));
  frame.dispatchEvent(new KeyboardEvent("keyup", init));
}

// An interactive chart in a frame of its own, started with `data`: what draws it there ({ update, setData, redraw, destroy }),
// never its handle (DocCharts.get), which stays the one the chart had (render.js rendered's, or its table's: from-table.js).
function framed(host, data) {
  host.classList.add("doc-chart");
  clear(host);
  const { src, code } = readConfig();
  const frame = document.createElement("iframe");
  frame.className = "doc-chart-frame";
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("title", host.closest("figure")?.querySelector("h3")?.textContent?.trim() || host.getAttribute("data-doc-chart") || "chart");
  frame.setAttribute("data-doc-dev", "");
  frame.style.cssText = `display:block;width:100%;border:0;height:${heights.get(host) ?? 280}px;`;
  frame.src = src;
  host.append(frame);
  const type = host.getAttribute("data-doc-chart");
  let sent = null; // the look last sent
  let height = cardHeight(host);
  let ready = false;
  let destroyed = false;
  let note = null;
  const post = (t, fields) => frame.contentWindow?.postMessage(pageMessage(t, fields), "*");
  const release = global.DocKit.hold?.(host) ?? (() => {});
  const entry = {
    kind: "live",
    ready() {
      if (destroyed || ready) return;
      ready = true;
      const look = lookAt(host);
      sent = JSON.stringify(look);
      post("init", { code, look, chart: { type, data, height } });
    },
    size(value) {
      heights.set(host, value);
      frame.style.height = `${value}px`;
      release();
    },
    failed(message) {
      note = noteFailure(host, type, message);
      release();
    },
    none: () => {
      host.classList.remove("doc-chart");
      frame.style.height = "0px";
      release();
    },
    key: (message) => pressed(frame, message),
  };
  frames.set(frame.contentWindow, entry);
  frame.addEventListener("load", () => {
    for (const [win, each] of frames) if (each === entry) frames.delete(win);
    frames.set(frame.contentWindow, entry);
  });
  const update = () => {
    if (!ready) return;
    const look = lookAt(host);
    const text = JSON.stringify(look);
    if (text !== sent) {
      sent = text;
      post("look", { look });
    }
    const next = cardHeight(host);
    if (next !== height) {
      height = next;
      post("height", { height });
    }
  };
  // Its data told the frame (before it is ready, its init carries it), which draws it again: the same again for redraw().
  const told = () => {
    if (ready) post("data", { data });
  };
  return {
    update,
    setData(next) {
      data = next;
      told();
    },
    redraw(next) {
      if (next !== undefined) data = next;
      told();
    },
    destroy() {
      destroyed = true;
      release();
      for (const [win, each] of frames) if (each === entry) frames.delete(win);
      note?.remove();
      clear(host);
    },
  };
}

let renderer = null;
// A chart's drawing: the render frame's, a frame of its own when it is live.
function drawing(host, data, context) {
  const { src, code } = readConfig();
  renderer ??= createRenderer({ src, code, lookAt, frames });
  const release = global.DocKit.hold?.(host) ?? (() => {});
  const handle = rendered(host, data, context, {
    renderer, cardHeight, key: keyOf, heights,
    live: (why, now) => {
      release();
      return framed(host, now); // the data it has as the answer came, not what it started with
    },
    failed: (message) => noteFailure(host, host.getAttribute("data-doc-chart"), message),
    release,
  });
  const update = handle.update;
  handle.update = () => {
    renderer.pageLook(host);
    update();
  };
  return handle;
}

// A host whose type a script of the document defines (the server read their define calls: `types`, null when one names
// its type by something other than a string), drawn from its JSON or from its table's rows; none else, as charts.js
// draws none whose type no script defines.
function start(host, context) {
  const { types, src } = readConfig();
  const type = host.getAttribute("data-doc-chart");
  if (!src || (Array.isArray(types) && !types.includes(type))) return null;
  const draw = (data) => drawing(host, data, context);
  if (host.hasAttribute(CHART_DATA)) return createBound(host, draw, context);
  const json = [...host.children].find(isConfig);
  if (!json) return null; // no JSON: a host a document's script drew into, which runs nowhere now
  let data;
  try {
    data = JSON.parse(json.textContent);
  } catch (error) {
    throw new Error(`DocCharts: the data of data-doc-chart="${type}" is not valid JSON (${error.message}).`);
  }
  return draw(data);
}

// DocCharts on the trusted page: no script of the document's runs here (they run in the frames), so whatever defines a type
// here is Gallery's to run, by the page's nonce: an installed custom block's kit.js (docs/render.md "Charts"), whose types
// are drawn on the page as charts.js draws them (charts/declared.js), in place of the frames'. get() gives a chart's handle.
global.DocCharts = Object.freeze({
  define: defineHere,
  get: (target) => mounts.get(typeof target === "string" ? document.querySelector(target) : target) ?? null,
});
global.ReportCharts = global.DocCharts;
global.DocChartFrames = Object.freeze({ frames: () => frames.size, limits: LIMITS });

// A gesture the page started (a press on the page: a block's handle dragged, a card's height, text selected across
// blocks, a box drawn; a file dragged in from outside) goes on over a live frame as if it were not there: the frames
// take no pointer until it ends, so that the page keeps hearing the pointer's moves and its release. A press inside a
// frame never reaches the page, so the frame's own controls are untouched.
const passive = (on) => {
  for (const frame of document.querySelectorAll("iframe.doc-chart-frame")) frame.style.pointerEvents = on ? "none" : "";
};
addEventListener("pointerdown", () => passive(true), true);
for (const type of ["pointerup", "pointercancel", "dragend", "drop"]) addEventListener(type, () => passive(false), true);
addEventListener("dragenter", () => passive(true), true);
addEventListener("dragleave", (event) => { if (!event.relatedTarget) passive(false); }, true);
addEventListener("blur", () => passive(false));

global.DocKit.component({
  id: "chart",
  when: "now",
  owns: true,
  on: ["resize", "theme", "layout", "fonts"],
  mount: (host, context) => startDeclared(host, context) ?? start(host, context), // a type a custom block defined here first
  dehydrate: clear,
});
