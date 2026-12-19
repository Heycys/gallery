// The local server's answers: JSON for its endpoints (the editor's saves, the workbench's commands),
// and files for its routes.

// Who may show a page of Gallery's in a frame (its HTML: the workbench, a document, a custom page): a page of
// its own origin alone ('self'; one server, one origin: no other port's Gallery frames it any more). Never a
// site elsewhere, which could lay an editable page under a decoy, the reader's clicks and keys then editing the
// files (a security review of 0.2.0, again 5a-A's L2), nor another port of this computer (a local folder's
// content source among them), nor localhost, which may lead to another program on [::1] (the workbench asked
// for by localhost is sent to 127.0.0.1: src/server/app-routes.mjs toLoopback). The server refuses such a frame
// before the browser does (src/server/request-guard.mjs framedFromAway, in src/server/projects.mjs): a frame's
// navigation with a notice to open Gallery in a browser's tab (src/server/frame-notice.mjs, a page with no
// frame-ancestors, so that the viewer's frame shows it), anything else with 403.
export const FRAMED_BY = { "Content-Security-Policy": "frame-ancestors 'self'" };

// A JSON answer.
export function sendJson(response, status, body) {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.end(JSON.stringify(body));
}

// What the routes answer with: a status (404 with nothing else), a content type, the headers the
// route sets (its caching, nosniff, a sandbox) and the body.
export function serve(response, { status = 200, type, headers = {}, body } = {}) {
  response.statusCode = status;
  if (type) response.setHeader("Content-Type", type);
  for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
  response.end(body);
}

// A file the route reads: its answer, or 404 when there is none.
export const serveFound = (response, body, options) => (body ? serve(response, { ...options, body }) : serve(response, { status: 404 }));
