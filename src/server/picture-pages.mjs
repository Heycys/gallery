import { randomBytes, timingSafeEqual } from "node:crypto";
import { serve } from "../shared/http.mjs";

// 下载为图片's page, from this server (stage 5a-M; docs/render.md "Elsewhere", docs/editor.md "A block's picture"). The page a
// reader sees of a document's text, frozen, its block marked (the trusted page: its nonce and policy, ./trusted-page.mjs), is
// what the server's own browser takes the block's picture of (src/transfer/browser.mjs blockPicture). It is answered here, by
// this server at 127.0.0.1 as every page of Gallery's is, never by the browser's request interception: a page so answered came
// from no address at all, and Chrome's Local Network Access checks (Chrome 142 on) take such a page for one of the public
// internet, whose requests to this computer they refuse; its charts' frames, the chart sandbox's at 127.0.0.1 at another port,
// were refused (net::ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS) and a picture's charts were empty, its frame the empty 280px.
// A page answered from 127.0.0.1 is this computer's, the checks as they are for every page of Gallery's.
//
// The page is held under a one-time key, which the picture's browser alone ever holds:
//   - issue({ host, path, body, policy }), when the picture's browser goes to the page (blockPicture's `pageKey`, called as it
//     navigates): `body` the page, `policy` the trusted page's policy naming its nonce; `host` the Host the picture was asked by
//     (127.0.0.1:<port> or localhost:<port> of this server: the route checked it, ./request-check.mjs), `path` the page's own
//     path (the document's /generated/<id>.html, under its folder's base), the address the browser goes to; a key of
//     randomBytes(24), good for KEY_MS, HELD at most at once (the oldest go first), the expired ones dropped as one is issued;
//   - the browser sends it in a header of its own (PICTURE_HEADER) on that one navigation alone (its request interception adds
//     it to the main frame's navigation to that address and to nothing else: no frame, no file, no other page of it is sent it),
//     never in the address: the page's location is the document's page's own (its relative addresses, the kit's reading keys),
//     and the key is in no URL, Referer, history or page a script could read;
//   - answer(request, response), the server's for any request carrying the header (./projects.mjs, before any runtime's route:
//     a request with it is never a document's page as usual): the key taken whatever else the request says (it answers one
//     request at most), then the page given only to a GET of a navigation at the top (Sec-Fetch-Dest document, Sec-Fetch-Mode
//     navigate, Sec-Fetch-Site none: what the browser says of a page it was sent to, never of a fetch or a frame a page made,
//     which cannot set them; a client that sends none of them is let by on the key alone, as no page holds it), by the very Host
//     it was issued for at the port this request came in on, at the very path (no query), before its time is up; with the
//     policy in its header, no-store and nosniff as the trusted door sends a page. Anything else 403, a method but GET 405,
//     nothing of the document said.
// A page that is not Gallery's cannot ask for the page: it holds no key (a cross-origin fetch with a header of its own is a
// preflight first, which no route answers), and a key is spent by its first request.

/** The header the picture's browser sends its key in. */
export const PICTURE_HEADER = "x-gallery-picture";
/** How long a key opens its page, in ms (it is issued as the browser goes there). */
export const KEY_MS = 15_000;
/** How many pages are held at once at most. */
export const HELD = 16;
const GALLERY_HOST = /^(?:127\.0\.0\.1|localhost):(\d{1,5})$/;
const noStore = { "Cache-Control": "no-store" };

/** A store of pictures' pages (pictureKeys: the server's one is `picturePages`). `now`: the clock (the tests'). */
export function pictureKeys({ now = Date.now, ms = KEY_MS, held = HELD } = {}) {
  const keys = new Map(); // key -> { host, path, body, policy, until }
  // The entry of key `given`, taken (it opens nothing again), or null.
  const take = (given) => {
    if (typeof given !== "string" || !given) return null;
    const asked = Buffer.from(given);
    for (const [key, entry] of keys) {
      const mine = Buffer.from(key);
      if (mine.length === asked.length && timingSafeEqual(mine, asked)) {
        keys.delete(key);
        return entry;
      }
    }
    return null;
  };
  return {
    issue({ host, path, body, policy }) {
      if (typeof policy !== "string" || !policy) throw new Error("a picture's page is the trusted page, with its policy (./trusted-page.mjs)");
      if (typeof body !== "string" || typeof path !== "string" || !path.startsWith("/") || !GALLERY_HOST.test(String(host ?? ""))) throw new Error("a picture's page names its body, its path and Gallery's host");
      const at = now();
      for (const [key, entry] of keys) if (entry.until < at) keys.delete(key);
      while (keys.size >= held) keys.delete(keys.keys().next().value);
      const key = randomBytes(24).toString("base64url");
      keys.set(key, { host: String(host), path, body, policy, until: at + ms });
      return key;
    },
    answer(request, response) {
      const refuse = (status) => serve(response, { status, type: "text/plain; charset=utf-8", headers: noStore, body: String(status) });
      const entry = take(request.headers[PICTURE_HEADER]);
      if (request.method !== "GET") return refuse(405);
      if (!entry || entry.until < now()) return refuse(403);
      const { "sec-fetch-dest": dest, "sec-fetch-mode": mode, "sec-fetch-site": site } = request.headers;
      if ((dest !== undefined && dest !== "document") || (mode !== undefined && mode !== "navigate") || (site !== undefined && site !== "none")) return refuse(403);
      const host = request.headers.host ?? "";
      if (host !== entry.host || GALLERY_HOST.exec(host)?.[1] !== String(request.socket?.localPort) || request.url !== entry.path) return refuse(403);
      return serve(response, { type: "text/html; charset=utf-8", headers: { ...noStore, "Content-Security-Policy": entry.policy, "X-Content-Type-Options": "nosniff" }, body: entry.body });
    },
    /** How many pages are held now (the tests'). */
    get size() {
      return keys.size;
    },
  };
}

/** The server's pictures' pages: one for the process, every runtime's 下载为图片 issuing into it and ./projects.mjs answering from it. */
export const picturePages = pictureKeys();
