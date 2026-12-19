import { clear, mounts } from "../charts/core.js";
import { attributeOk, HTML_TAGS, ID_LISTS, LOCAL_HREF, SVG_TAGS, URL_REF, valueOk } from "./allowed.js";
import { pageMessage } from "../../../core/security.mjs";

// A static chart on the trusted page (docs/render.md "Charts on the trusted page"): drawn by the page's one render frame
// (../chart-frame/runtime.js "render"), its markup sent back and put in its host once the sanitizer below has kept it
// to the list (./allowed.js): SVG shapes and text, plain HTML boxes, their presentation attributes; no script, no
// handler, no address but a place in the same drawing (or a data: picture), no style element, ids prefixed by the
// chart's own. A chart the frame says is `live` gets a frame of its own instead (./index.js framed).

const SVG = "http://www.w3.org/2000/svg";

/** `html` (the frame's markup of one chart) as a fragment of the page's, kept to the list; ids prefixed by `prefix`. */
export function sanitize(html, prefix) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const local = (value) => value.replace(URL_REF, (_, quote, id) => `url(#${prefix}${id})`);
  const walk = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) continue;
      if (child.nodeType !== Node.ELEMENT_NODE) {
        child.remove();
        continue;
      }
      const tag = child.localName.toLowerCase();
      if (!(child.namespaceURI === SVG ? SVG_TAGS : HTML_TAGS).has(tag)) {
        child.remove();
        continue;
      }
      for (const name of child.getAttributeNames()) {
        const lower = name.toLowerCase();
        const value = child.getAttribute(name);
        if (!attributeOk(lower) || !valueOk(tag, lower, value)) child.removeAttribute(name);
        else if (lower === "id") child.setAttribute(name, prefix + value);
        else if (ID_LISTS.has(lower)) child.setAttribute(name, value.split(/\s+/).filter(Boolean).map((id) => prefix + id).join(" "));
        else if (lower === "href" || lower === "xlink:href") {
          if (LOCAL_HREF.test(value.trim())) child.setAttribute(name, `#${prefix}${value.trim().slice(1)}`); // else an <image>'s data: picture, as it is
        } else if (/url\(/i.test(value)) child.setAttribute(name, local(value));
      }
      if (tag === "button") child.setAttribute("type", "button");
      walk(child);
    }
  };
  walk(template.content);
  return template.content;
}

let counter = 0;
/**
 * The page's render frame (`src`: the frame's address on the chart sandbox), the document's chart scripts (`code`) run in it
 * once: render({ host, type, data, height }) asks it to draw one chart and resolves to its answer { html, height, live?,
 * error? } (frameMessage's). `lookAt(host)` measures the page's look at a host (./index.js); `frames` is where the page
 * keeps what each of its frames' messages go to, by the frame's window.
 */
export function createRenderer({ src, code, lookAt, frames }) {
  let frame = null;
  let ready = null;
  const waiting = new Map(); // id -> resolve
  const sent = new Set(); // the ids the page asked for (a drawn message of another is refused: frameMessage)
  const say = (message) => frame?.contentWindow?.postMessage(message, "*");
  const start = () => {
    if (frame) return ready;
    frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("tabindex", "-1");
    frame.setAttribute("title", "");
    frame.setAttribute("data-doc-dev", "");
    frame.className = "doc-chart-renderer";
    // As wide as the page's window, so that a document's own @media rules read the width the page has; out of sight.
    frame.style.cssText = `position:fixed;left:-100000px;top:0;width:${innerWidth}px;height:10px;border:0;visibility:hidden;pointer-events:none;`;
    addEventListener("resize", () => { frame.style.width = `${innerWidth}px`; });
    frame.src = src;
    (document.body ?? document.documentElement).append(frame);
    ready = new Promise((resolve) => {
      const entry = {
        kind: "render",
        sent,
        ready() {
          const page = lookAt(document.querySelector("main") ?? document.body);
          say(pageMessage("setup", { code, look: { ...page, chain: [] } }));
          resolve();
        },
        drawn(message) {
          sent.delete(message.id);
          const resolveIt = waiting.get(message.id);
          waiting.delete(message.id);
          resolveIt?.(message);
        },
      };
      frames.set(frame.contentWindow, entry);
      // The frame's window is made again by a navigation of it: looked up afresh.
      frame.addEventListener("load", () => {
        for (const [win, each] of frames) if (each === entry) frames.delete(win);
        frames.set(frame.contentWindow, entry);
      });
    });
    return ready;
  };
  return {
    async render({ host, type, data, height }) {
      await start();
      const id = String(++counter);
      const { css, root, ...own } = lookAt(host);
      void css;
      void root;
      sent.add(id);
      return new Promise((resolve) => {
        waiting.set(id, resolve);
        say(pageMessage("render", { items: [{ id, type, data, width: host.clientWidth, height, look: own }] }));
      });
    },
    // The page's own look changed (its theme, its document's look): told before the charts draw again.
    pageLook(host) {
      if (!frame) return;
      const { css, root } = lookAt(host);
      say(pageMessage("page-look", { look: { css, root } }));
    },
  };
}

/**
 * A chart drawn by the renderer into `host`: the runtime's handle (as charts/declared.js gives one), its drawing asked of
 * the render frame again whenever what it is drawn with changes (`key(host)`). `live(why, data)` makes the frame of its
 * own that a live chart gets, started with the data the chart has as the answer comes (setData may have changed it while
 * the frame drew), and gives what draws it there ({ update, setData, redraw, destroy }); `failed(message)` shows a drawing's
 * failure; `release` lets the page be drawn (DocKit.hold). Its handle (DocCharts.get) is this one before and after it turns
 * live, the live frame told what it is given; a chart drawn from a table has its table's own over it (charts/from-table.js),
 * which none of this replaces.
 */
export function rendered(host, data, context, { renderer, cardHeight, key, heights, live, failed, release }) {
  host.classList.add("doc-chart");
  const prefix = `c${++counter}-`;
  let destroyed = false;
  let asked = 0;
  let shown = null; // what it was last drawn with
  let inner = null; // the live frame it became
  const draw = async () => {
    if (destroyed || inner) return;
    const now = JSON.stringify([data, key(host)]);
    if (now === shown) return;
    shown = now;
    const turn = ++asked;
    const answer = await renderer.render({ host, type: host.getAttribute("data-doc-chart"), data, height: cardHeight(host) });
    if (destroyed || turn !== asked) return;
    if (answer.live) {
      inner = live(answer.live, data);
      return;
    }
    if (answer.error) {
      if (/^no script defines/.test(answer.error)) host.classList.remove("doc-chart"); // as charts.js leaves a type no script defines
      else failed(answer.error);
      release();
      return;
    }
    context.frame(() => {
      if (destroyed) return;
      clear(host);
      host.append(sanitize(answer.html, prefix));
      heights.set(host, answer.height);
      release();
    });
  };
  draw();
  const api = {
    redraw(next) {
      if (next !== undefined) data = next;
      if (inner) {
        inner.redraw(next);
        return;
      }
      shown = null;
      draw();
    },
    destroy: () => globalThis.DocKit.destroy(host),
  };
  mounts.set(host, api);
  return {
    api,
    update: () => (inner ? inner.update() : draw()),
    setData(next) {
      data = next;
      if (inner) inner.setData(next);
      else draw();
    },
    destroy() {
      destroyed = true;
      release();
      inner?.destroy();
      if (mounts.get(host) === api) mounts.delete(host);
      clear(host);
    },
  };
}
