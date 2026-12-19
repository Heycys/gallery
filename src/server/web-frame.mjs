import { escapeAttribute } from "../shared/escape.mjs";
import { serve } from "../shared/http.mjs";
import { WEB_SANDBOX } from "../shared/web-links.mjs";

// The page of Gallery's that frames a web page for the workbench (shared/web-links.mjs webFrameAddress; the workbench's
// LinkView): the workbench frames Gallery's origin and the chart sandbox's alone (workbenchPolicy), so a web link's page,
// http: or https:, is framed by this page, which holds nothing but the frame (no script: its policy has none), the frame
// given the embed block's sandbox (WEB_SANDBOX: the web page's own origin, which reaches nothing of the workbench's), its
// referrer policy and full screen; it is framed by Gallery's pages alone. An address that is no http: or https: one: 400.

const POLICY = "default-src 'none'; style-src 'unsafe-inline'; frame-src http: https:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

/** Answer GET /__gallery/web-frame?url=… (`url`, the address's): the page that frames it. */
export function webFrame(response, url) {
  let address = null;
  try {
    address = new URL(String(url ?? ""));
  } catch {}
  if (!address || !/^https?:$/.test(address.protocol)) return serve(response, { status: 400, type: "text/plain; charset=utf-8", headers: { "Cache-Control": "no-store" }, body: "400" });
  const body = `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="strict-origin-when-cross-origin"><style>html, body { margin: 0; height: 100%; overflow: hidden; } iframe { display: block; width: 100%; height: 100%; border: 0; }</style></head><body><iframe src="${escapeAttribute(address.href)}" sandbox="${WEB_SANDBOX}" referrerpolicy="strict-origin-when-cross-origin" allow="fullscreen" allowfullscreen title=""></iframe></body></html>`;
  return serve(response, { type: "text/html; charset=utf-8", headers: { "Cache-Control": "no-store", "Content-Security-Policy": POLICY, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin" }, body });
}

/**
 * The workbench page's policy: framed by Gallery's own pages alone, and framing Gallery's origin and the chart sandbox's
 * (`sandbox`: its origin, 隔离预览's pages there) alone: a document's page in it, which a meta refresh the view missed or
 * a navigation of its own would take to the web, goes nowhere (the security review of 1e, N2); a web page is framed by
 * webFrame's page, of Gallery's origin.
 */
export const workbenchPolicy = (sandbox) => `frame-ancestors 'self'; frame-src 'self'${sandbox ? ` ${sandbox}` : ""}`;
