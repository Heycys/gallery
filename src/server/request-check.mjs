import { sendJson } from "../shared/http.mjs";

// The checks a change asked of Gallery's app host passes before anything is done (stage 5a-A): the very checks of the edit engine's (src/editor/service.mjs check, checkHeaders,
// readBody), moved here as they are, so that the app host (./app-routes.mjs) and every POST of the one HTTP service
// (./projects.mjs handle) check their requests with no edit engine of a workspace: a POST, the exact Host this server listens by
// (127.0.0.1:<port> or localhost:<port>, the port it came in on: never another name a page elsewhere could make resolve here, DNS
// rebinding), the Origin of that very host (a page of this server's, never another site's), the token of the data folder
// (x-gallery-token: what a page of this server is handed, another site's never), and a JSON body (application/json, read whole up
// to its limit, parsed). The engine keeps its own copy (its routes go on checking with it) until stage 5a-G takes the old runtime.
// `respond` answers what a handler resolves to ([status, body]), in an in-process chain (`serial`): the app host's writes of global
// things each hold their own file lock (the outline's: shared/outline.mjs withOutlineLock; the settings', the pages'), so the
// workspace's whole queue the engine's respond ran them in (whole(mount)) is not needed; one after another in this process all the same,
// as they were.

/** The most a change's body may carry (the engine's maxBody). */
export const MAX_BODY = 2 * 1024 * 1024;
/** What a body past its limit is answered with (the engine's TOO_LARGE). */
export const TOO_LARGE = "这次的修改太大，一次存不下";

/**
 * Request `request`'s body as text, `limit` bytes at most: past it (its Content-Length, or what it sent), the promise rejects with
 * "too-large" at once and the rest of the body is read and let go (never cut off: a request cut off while it sends is one that
 * never reached the server, to the page, which then never sees its 413).
 */
export function readBody(request, limit = MAX_BODY) {
  // One that says it is larger (Content-Length) is answered at once, what it sends read and let go; one that sends more than it
  // may, as soon as it does (nothing more of it kept). Astra's security review of 2026-12-12, its lows.
  const declared = Number(request.headers?.["content-length"]);
  if (Number.isFinite(declared) && declared > limit) {
    request.resume();
    return Promise.reject(new Error("too-large"));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let over = false;
    request.on("data", (chunk) => {
      if (over) return;
      size += chunk.length;
      if (size <= limit) return void chunks.push(chunk);
      over = true;
      chunks.length = 0;
      reject(new Error("too-large"));
    });
    request.on("end", () => over || resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

/**
 * The checks of token `token` (the data folder's: src/editor/service.mjs loadToken): { token, checkHeaders(request) (null, or the
 * refusal [status, body]), check(request, limit) ({ error } or { body }), respond(handler, { limit }) (a request handler answering
 * what `handler(request)` resolves to, in the chain: the request checked and its body read, `limit` bytes at most, before it
 * joins the chain, which the handler's own check(request) then answers), serial(task) (`task` run in the chain) }.
 */
export function createRequestCheck({ token, maxBody = MAX_BODY } = {}) {
  if (typeof token !== "string" || !token) throw new Error("a request check needs the token");
  // Its checks before the body: a POST with the exact Host and Origin and the token. null, or the refusal [status, body].
  function checkHeaders(request) {
    if (request.method !== "POST") return [405, { ok: false, reason: "method" }];
    const host = request.headers.host ?? "";
    const port = request.socket.localPort;
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return [403, { ok: false, reason: "host" }];
    if (request.headers.origin !== `http://${host}`) return [403, { ok: false, reason: "origin" }];
    if (request.headers["x-gallery-token"] !== token) return [403, { ok: false, reason: "token" }];
    return null;
  }
  // What respond read of a request before the chain (its check's promise), which the handler's check answers.
  const early = new WeakMap();
  // A request from a page of this server: a POST with the exact Host and Origin, the token and a JSON body. { error } or { body }.
  function check(request, limit = maxBody) {
    return early.get(request) ?? checkNow(request, limit);
  }
  async function checkNow(request, limit) {
    const refused = checkHeaders(request);
    if (refused) return { error: refused };
    if (!/^application\/json\b/i.test(request.headers["content-type"] ?? "")) return { error: [415, { ok: false, reason: "type" }] };
    try {
      return { body: JSON.parse(await readBody(request, limit)) };
    } catch (error) {
      return { error: error.message === "too-large" ? [413, { ok: false, reason: "body", message: TOO_LARGE }] : [400, { ok: false, reason: "body" }] };
    }
  }
  // One task after another in this process (what the engine's respond had of whole(mount)); a failed one does not stop the next.
  let chain = Promise.resolve();
  const serial = (task) => {
    const run = chain.then(() => task());
    chain = run.catch(() => {});
    return run;
  };
  // The request checked and its body read before it joins the chain: a page sending slowly, or more than it may, holds no other
  // write back (Astra's security review of 2026-12-12, its lows); one refused never joins it.
  const respond = (handler, { limit = maxBody } = {}) => async (request, response) => {
    const read = checkNow(request, limit);
    early.set(request, read);
    const checked = await read;
    if (checked.error) return sendJson(response, ...checked.error);
    return serial(() => handler(request)).then(
      ([status, body]) => sendJson(response, status, body),
      (error) => sendJson(response, 500, { ok: false, reason: "write", message: error.message }),
    );
  };
  return { token, checkHeaders, check, respond, serial };
}

/** Whether `request` names this server as a page of it asks it: Host 127.0.0.1:<port> or localhost:<port>, the port it came in on. */
export function hostAllowed(request) {
  const host = request.headers?.host ?? "";
  const port = request.socket?.localPort;
  return Boolean(port) && (host === `127.0.0.1:${port}` || host === `localhost:${port}`);
}
