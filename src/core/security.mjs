// The security boundary between Gallery's own code and a document's (docs/internals.md "Core contracts"). Built in 1e; this is its
// contract: the policies as data and the pure functions that write them, the messages between a page and a chart frame
// and the check of each, and what judges a document's script.
//
// The trusted page (a document's page, a presented one, a version of 历史版本, the review's "before", a custom page, a local
// folder's page, the picture 下载为图片 takes): Gallery's scripts alone run, each carrying the response's nonce (never told
// by an attribute: a document may write data-doc-dev); no script, on… attribute or javascript: address of the document's
// runs there, whatever it writes, and nothing it writes is removed from its file (the view alone is cleaned). Every page
// served so carries the policy, whether it holds a nonce or not: a route that forgets is a hole, so one sending door
// serves them all (1e). A <meta http-equiv="refresh"> of the document is taken out of the view (the policy does not
// govern it).
//
// The chart frames: a document's charts (DocCharts.define, and ReportCharts.define, the old name) are drawn in a frame of
// the chart sandbox (another port, an opaque origin: sandbox="allow-scripts" on the frame and in its response's policy),
// one render frame a page for every static chart (the SVG sent back, cleaned against a list, put in the host), a live
// frame of its own for an interactive one ({ mount }, listeners, transitions, timers, a canvas). The page listens to its
// frames alone (event.source one it made, event.origin "null", data.g FRAME_CHANNEL) and takes only FRAME_MESSAGES; what it
// sends a frame is the document's own code, data and look, which the frame has a right to.
//
// Offline pages (gallery check's picture, gallery qa, an export to PDF) run the document's scripts inline as its export
// does (file:, about:blank: no Gallery origin), shut off from the network by OFFLINE_POLICY (but an embed block's online
// page, another origin, as the export shows it).

// A policy is data: { directive name: [its sources] }, written by policyText in its order ("name source source; …").

/** The trusted page's policy (pagePolicy fills in the nonce and what the options say). */
export const PAGE_POLICY = Object.freeze({
  "default-src": Object.freeze(["'self'"]),
  "script-src": Object.freeze([]), // the nonce alone: never 'self' (a document's own file served by Gallery's origin would run), never 'strict-dynamic' (a node the editor moves in would)
  "style-src": Object.freeze(["'self'", "'unsafe-inline'"]),
  "img-src": Object.freeze(["'self'", "data:", "blob:"]),
  "font-src": Object.freeze(["'self'", "data:"]),
  "connect-src": Object.freeze(["'self'", "data:"]), // 9.5 point 3: images, fonts and fetches the origin's and data: alone
  "media-src": Object.freeze(["'self'", "data:", "blob:"]),
  "frame-src": Object.freeze([]), // the embeds' route and the chart sandbox, as the options say
  "worker-src": Object.freeze(["'none'"]),
  "object-src": Object.freeze(["'none'"]),
  "base-uri": Object.freeze(["'none'"]),
  "form-action": Object.freeze(["'none'"]),
  "frame-ancestors": Object.freeze(["'self'"]),
});

/** A chart frame's policy, in its response's header (sandbox and frame-ancestors are header-only); `ancestors` filled in. */
export const FRAME_POLICY = Object.freeze({
  sandbox: Object.freeze(["allow-scripts"]),
  "default-src": Object.freeze(["'none'"]),
  // The frame's runtime from its own origin; the document's code, given by message, run as the classic scripts it was written
  // as ('unsafe-inline': a helper's top-level names are a chart script's, as on a page; the frame holds nothing else to
  // reach); d3-dsv makes rows by new Function ('unsafe-eval').
  "script-src": Object.freeze(["'self'", "'unsafe-inline'", "'unsafe-eval'"]),
  "style-src": Object.freeze(["'self'", "'unsafe-inline'"]),
  "img-src": Object.freeze(["data:", "blob:"]),
  "font-src": Object.freeze(["'self'", "data:"]),
  "connect-src": Object.freeze(["'none'"]),
  "frame-src": Object.freeze(["'none'"]),
  "worker-src": Object.freeze(["'none'"]),
  "form-action": Object.freeze(["'none'"]),
  "base-uri": Object.freeze(["'none'"]),
  "frame-ancestors": Object.freeze([]),
});

/** An offline page's policy (a meta: gallery check's picture, gallery qa, a PDF): its scripts inline, no network. */
export const OFFLINE_POLICY = Object.freeze({
  "default-src": Object.freeze(["'none'"]),
  "script-src": Object.freeze(["'unsafe-inline'"]),
  "style-src": Object.freeze(["'unsafe-inline'"]),
  "img-src": Object.freeze(["data:", "blob:"]),
  "font-src": Object.freeze(["data:"]),
  "media-src": Object.freeze(["data:", "blob:"]),
  "frame-src": Object.freeze(["https:", "data:", "blob:"]), // an embed block's page (online, another origin), or its file, as the export shows it
  "connect-src": Object.freeze(["'none'"]),
  "object-src": Object.freeze(["'none'"]),
  "base-uri": Object.freeze(["'none'"]),
  "form-action": Object.freeze(["'none'"]),
});

// A nonce: base64 (or base64url) of 16 random bytes or more. The caller makes it, a new one each response.
const NONCE = /^[A-Za-z0-9+/_-]{22,}={0,2}$/;
// A source the options may add: an origin (http(s)://host[:port]) with a path or not, nothing that adds a directive.
const SOURCE = /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/[A-Za-z0-9._~%/-]*)?$/;

/** Whether `value` is a nonce a policy takes. */
export const isNonce = (value) => NONCE.test(String(value ?? ""));

/**
 * The trusted page's directives (PAGE_POLICY), for a response with nonce `nonce` (isNonce: an error otherwise).
 * `remoteImages`: the folder's 显示网上的图片 (img-src https:); `embeds`: the address prefix the page's embed blocks frame
 * Gallery's files at (an absolute one: CSP reads no bare path), or a list of such prefixes (1e: the embeds' and the
 * documents' pages', /generated/, which the review's "before" is framed from), none and frame-src holds no Gallery address; `web`:
 * the page has an embed block of a web page (frame-src https:); `sandbox`: the chart sandbox's origin, for the frames.
 */
export function pagePolicy(nonce, { remoteImages = false, embeds = null, web = false, sandbox = null } = {}) {
  if (!isNonce(nonce)) throw new Error("a trusted page's policy needs a nonce of the response's (src/core/security.mjs isNonce)");
  const framed = [embeds].flat().filter((source) => source !== null && source !== undefined);
  for (const source of [...framed, sandbox]) if (source !== null && !SOURCE.test(source)) throw new Error(`no source a policy takes: ${source}`);
  const directives = Object.fromEntries(Object.entries(PAGE_POLICY).map(([name, sources]) => [name, [...sources]]));
  directives["script-src"].push(`'nonce-${nonce}'`);
  if (remoteImages) directives["img-src"].push("https:");
  directives["frame-src"].push(...framed, ...[sandbox].filter(Boolean), ...(web ? ["https:"] : []));
  if (directives["frame-src"].length === 0) directives["frame-src"].push("'none'");
  return directives;
}

/** A chart frame's directives (FRAME_POLICY), its frame-ancestors the Gallery origins that may frame it. */
export function framePolicy(ancestors) {
  const given = [ancestors].flat();
  if (given.length === 0 || !given.every((origin) => SOURCE.test(origin))) throw new Error("a chart frame's policy names the Gallery origins that frame it");
  return { ...Object.fromEntries(Object.entries(FRAME_POLICY).map(([name, sources]) => [name, [...sources]])), "frame-ancestors": given };
}

/**
 * The PDF reader's directives (docs/render.md "The PDF reader"; the page src/server/pdf-reader-host.mjs serves from the chart
 * sandbox): `ancestors` the Gallery origins that may frame it, `files` the address its own files are under (with its stamp, ending
 * in "/": no other address of the sandbox's). Scripts alone in its sandbox (an opaque origin, no form, window, download or top
 * navigation), WebAssembly (pdf.js's image decoders) and no eval; its worker a blob: of its own, which imports pdf.js's worker from
 * `files`; nothing of the web: no fetch, picture, font or frame but its own. It reads a PDF's bytes through a port alone.
 */
export function readerPolicy(ancestors, files) {
  const given = [ancestors].flat();
  if (given.length === 0 || !given.every((origin) => SOURCE.test(origin))) throw new Error("the PDF reader's policy names the Gallery origins that frame it");
  if (!SOURCE.test(files) || !files.endsWith("/")) throw new Error("the PDF reader's policy names the address its files are under");
  return {
    sandbox: ["allow-scripts"],
    "default-src": ["'none'"],
    "script-src": [files, "'wasm-unsafe-eval'"],
    "worker-src": ["blob:"],
    "connect-src": [files],
    "style-src": [files],
    "img-src": [files, "data:", "blob:"],
    "frame-src": ["'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'none'"],
    "form-action": ["'none'"],
    "frame-ancestors": given,
  };
}

/** Directives `directives` (name -> sources) as a policy's text: "name source source; name …", in their order. */
export const policyText = (directives) => Object.entries(directives).map(([name, sources]) => [name, ...sources].join(" ")).join("; ");

/** The attribute a script Gallery puts on a trusted page carries: ` nonce="<nonce>"`. */
export const nonceAttribute = (nonce) => {
  if (!isNonce(nonce)) throw new Error("no nonce (src/core/security.mjs isNonce)");
  return ` nonce="${nonce}"`;
};

// ---------- the messages between a page and its chart frames ----------
//
// As the prototype has them (spike-charts: src/render/kit/chart-frames/, spike/chart-frames/frame-runtime.js): each message
// an object { g, t, ...fields }, `g` the channel (a frame's FRAME_CHANNEL, the page's PAGE_CHANNEL), `t` its kind; sent
// with postMessage(…, "*") both ways (an opaque origin cannot be named, and nothing sent holds a secret).

/** The channel a frame's messages carry as `g`, and the page's. */
export const FRAME_CHANNEL = "chart-frame";
export const PAGE_CHANNEL = "chart-host";
/** The tallest a frame may say it is (CSS pixels), the most HTML a render frame sends back, the most words of the rest. */
export const LIMITS = Object.freeze({ height: 20000, html: 2_000_000, error: 500, live: 200, type: 100, key: 40 });
/**
 * Why a chart is live whose drawing is longer than LIMITS.html: never shown cut (a chart missing its last points, its legend,
 * its labels, with nothing said), it is drawn in a live frame of its own, where its markup stays. The render frame says it
 * before it sends one (src/render/kit/chart-frame/runtime.js); frameMessage makes any longer drawing it hears so.
 */
export const LONG_DRAWING = `its drawing is longer than the page takes (${LIMITS.html} characters)`;

/**
 * The messages, by their kind `t`: who sends them (`from`: "render" the page's render frame, "live" a live frame, "frame"
 * either, "page" the page), who takes them, and their fields. A frame's messages are checked (frameMessage) before
 * anything reads them; the page's are its own.
 */
export const FRAME_MESSAGES = Object.freeze({
  ready: Object.freeze({ from: "frame", to: "page", fields: Object.freeze({}) }),
  size: Object.freeze({ from: "live", to: "page", fields: Object.freeze({ height: "a finite number, rounded, held to 0..LIMITS.height" }) }),
  drawn: Object.freeze({ from: "render", to: "page", fields: Object.freeze({ id: "an id the page sent in a render", html: "a string of LIMITS.html characters at most (a longer one none, the chart live: LONG_DRAWING), cleaned by the page before it is shown", height: "as size's", live: "(optional) why the chart needs a live frame, cut to LIMITS.live", error: "(optional) cut to LIMITS.error" }) }),
  error: Object.freeze({ from: "live", to: "page", fields: Object.freeze({ message: "cut to LIMITS.error: the console and the preview's error strip alone" }) }),
  none: Object.freeze({ from: "live", to: "page", fields: Object.freeze({ type: "(optional) the chart type no script defined, cut to LIMITS.type" }) }),
  key: Object.freeze({ from: "live", to: "page", fields: Object.freeze({ key: "a key combination with Ctrl or ⌘ pressed while the focus is in the frame, the page's shortcuts': key and code cut to LIMITS.key", ctrlKey: "a boolean", metaKey: "a boolean", altKey: "a boolean", shiftKey: "a boolean" }) }),
  setup: Object.freeze({ from: "page", to: "render", fields: Object.freeze({ code: "the document's chart scripts (ChartScripts' code)", look: "{ css, root, vars, font, chain }" }) }),
  render: Object.freeze({ from: "page", to: "render", fields: Object.freeze({ items: "[{ id, type, data, width, height, look: { vars, font, chain } }]" }) }),
  "page-look": Object.freeze({ from: "page", to: "render", fields: Object.freeze({ look: "{ css, root }" }) }),
  init: Object.freeze({ from: "page", to: "live", fields: Object.freeze({ code: "as setup's", look: "as setup's", chart: "{ type, data, height }" }) }),
  look: Object.freeze({ from: "page", to: "live", fields: Object.freeze({ look: "as setup's" }) }),
  data: Object.freeze({ from: "page", to: "live", fields: Object.freeze({ data: "the chart's data (a table's rows)" }) }),
  height: Object.freeze({ from: "page", to: "live", fields: Object.freeze({ height: "the card's plot height, or null" }) }),
});

const cut = (value, most) => String(value).slice(0, most);
const heightOf = (value) => (typeof value === "number" && Number.isFinite(value) ? Math.min(LIMITS.height, Math.max(0, Math.round(value))) : null);

/**
 * A chart frame's message `data`, as the page may read it: { ok: true, message } (its fields held to LIMITS, nothing
 * else of it kept) or { ok: false, why }. `from`: which frame sent it ("render" or "live": the page knows by event.source,
 * which it checks first, one of its own frames, with event.origin "null"); `sent`: the ids the page sent the render
 * frame (a Set), a `drawn` of any other refused.
 */
export function frameMessage(data, { from, sent = new Set() }) {
  if (!data || typeof data !== "object" || data.g !== FRAME_CHANNEL) return { ok: false, why: "not of the chart frames' channel" };
  const spec = Object.hasOwn(FRAME_MESSAGES, data.t) ? FRAME_MESSAGES[data.t] : null;
  if (!spec || spec.to !== "page") return { ok: false, why: `no message ${cut(data.t, 40)} a frame sends` };
  if (spec.from !== "frame" && spec.from !== from) return { ok: false, why: `${data.t} comes from a ${spec.from} frame, not a ${from} one` };
  if (data.t === "ready") return { ok: true, message: { t: "ready" } };
  if (data.t === "size") {
    const height = heightOf(data.height);
    return height === null ? { ok: false, why: "a size with no height" } : { ok: true, message: { t: "size", height } };
  }
  if (data.t === "drawn") {
    if (typeof data.id !== "string" || !sent.has(data.id)) return { ok: false, why: "a chart the page did not send" };
    const height = heightOf(data.height);
    if (typeof data.html !== "string" || height === null) return { ok: false, why: "a drawing with no html or no height" };
    // A drawing longer than the page takes is none (never shown cut): the chart live, unless it failed (its error said).
    const whole = data.html.length <= LIMITS.html;
    const message = { t: "drawn", id: data.id, html: whole ? data.html : "", height };
    if (typeof data.live === "string") message.live = cut(data.live, LIMITS.live);
    if (typeof data.error === "string") message.error = cut(data.error, LIMITS.error);
    else if (!whole && message.live === undefined) message.live = LONG_DRAWING;
    return { ok: true, message };
  }
  if (data.t === "key") {
    if (typeof data.key !== "string" || !(data.ctrlKey === true || data.metaKey === true)) return { ok: false, why: "a key with neither Ctrl nor ⌘" };
    return { ok: true, message: { t: "key", key: cut(data.key, LIMITS.key), code: typeof data.code === "string" ? cut(data.code, LIMITS.key) : "", ctrlKey: data.ctrlKey === true, metaKey: data.metaKey === true, altKey: data.altKey === true, shiftKey: data.shiftKey === true } };
  }
  if (data.t === "error") return typeof data.message === "string" ? { ok: true, message: { t: "error", message: cut(data.message, LIMITS.error) } } : { ok: false, why: "an error with no message" };
  return { ok: true, message: typeof data.type === "string" ? { t: "none", type: cut(data.type, LIMITS.type) } : { t: "none" } };
}

/** The page's message of kind `t` (FRAME_MESSAGES, one the page sends) with `fields`, as it posts it. */
export function pageMessage(t, fields = {}) {
  const spec = Object.hasOwn(FRAME_MESSAGES, t) ? FRAME_MESSAGES[t] : null;
  if (!spec || spec.from !== "page") throw new Error(`no message ${t} the page sends (src/core/security.mjs FRAME_MESSAGES)`);
  return { ...fields, g: PAGE_CHANNEL, t };
}

// ---------- what judges a document's script ----------

/**
 * What a document's running <script> is (1e's judge, chartScripts, reads its top level with TypeScript's syntax tree):
 * whether it goes into the chart frames (`framed`) and whether the page shows a placeholder for it (`placeholder`: it
 * does something on the page the trusted page will not run). Missing a chart is worse than sending a helper too: a
 * define anywhere in the tree sends the script.
 *   chart    DocCharts.define or ReportCharts.define, and at its top level only declarations of functions, classes and
 *            values made of literals, d3, Math, Number, JSON, Intl or its own names (and the same in an IIFE)
 *   helper   no define, only such declarations (helpers another script uses), or only comments
 *   mixed    a define somewhere, and its top level does something else too (reads the page, listens, starts a timer)
 *   other    anything else: code that runs at its top level, type="module", a src elsewhere, a script in an <svg>; and
 *            every on… attribute and javascript: address
 */
export const CHART_SCRIPT_KINDS = Object.freeze({
  chart: Object.freeze({ framed: true, placeholder: false }),
  helper: Object.freeze({ framed: true, placeholder: false }),
  mixed: Object.freeze({ framed: true, placeholder: true }),
  other: Object.freeze({ framed: false, placeholder: true }),
});

/** The script types that run (a <script> with none, or one of these); JSON and the rest are data. */
export const RUNNING_SCRIPTS = Object.freeze(["", "text/javascript", "application/javascript", "module"]);
/** Whether a <script type="…"> (`type`, none: "") runs in a browser. */
export const scriptRuns = (type) => RUNNING_SCRIPTS.includes(String(type ?? "").trim().toLowerCase());

/**
 * What a judge of a page's scripts says (1e: chartScripts(html) -> ChartScripts): `code`, the scripts the frames get, in
 * their order; `scripts`, each running script's { line, kind (CHART_SCRIPT_KINDS), reason }; `handlers`, each on…
 * attribute's { line, attribute }; `addresses`, each javascript: address's { line }; `blocked`, how many the page shows
 * a placeholder for. Gallery's own tags (the kit's, by their address) are none of them.
 * @typedef {{ code: string[], scripts: { line: number, kind: keyof typeof CHART_SCRIPT_KINDS, reason: string }[], handlers: { line: number, attribute: string }[], addresses: { line: number }[], blocked: number }} ChartScripts
 * @typedef {(html: string) => ChartScripts} ChartScriptJudge
 */
