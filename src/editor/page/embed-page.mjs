import { embedMessage } from "../../shared/embed.mjs";
import { wireCheck } from "../../shared/embed-wire.mjs";
import { createTransport } from "./embed-page/transport.mjs";
import { startV1 } from "./embed-page/v1.mjs";
import { startV2 } from "./embed-page/v2.mjs";
import { createView } from "./embed-page/view.mjs";

// The embed page's script (docs/embed.md "The embed and its two protocols"): what runs in a snapshot's page that the embed
// source serves (src/server/embed-source.mjs) at a panel's address, in the frame a host made of it or in a window of its own.
// Built into one browser script, kit/embed.js (src/render/embed-build.mjs), and served at that address alone: the page's policy
// runs no other script but the kit's files the page names, and none of the document's. Its parts (./embed-page/):
//   view.mjs       the page and where things are in it, whichever protocol speaks (places, marks, selections, links, the look);
//   transport.mjs  how it hears its host: the frame's parent window of the origin the host declared, or the port the host handed
//                  it (in a frame, or at the top of a window of its own: from that window itself, before the page is ready);
//   v1.mjs         the first protocol (src/shared/embed.mjs), as it was: init, reveal, dispose; ready, place, quote, problem;
//   v2.mjs         the second (src/shared/embed-wire.mjs): hello, open and ready, and the rest of its table;
//   ../embed-text.mjs  a page of a text's lines on the text surface (its data's textModule: a grant's source view, a data file's raw
//                  lines), imported as the page starts (kit/embed-text.js, and the surface it imports): its editor in place of the
//                  rows, and its saves where it edits; the rows stay, read only, where it does not load.
// Which protocol a page speaks is the host's first message of the panel's that the page takes: v1's (an init, a reveal, a
// dispose, from the frame's parent) or v2's hello or port; from then on that one alone, until the page is gone. v1 only where the
// page's data names it among its versions: a grant's panel speaks v2 alone (the first protocol knows no grant to hold the page
// to, and would quote what the grant does not let it). A page loaded
// again (another view, another language) is a new page and hears its host's first word again. Framed, the page shows nothing
// until it is asked to (v1's init, v2's open); at the top of a window of its own it shows at once and hears nothing but a port.
// Links of the web open in a window of their own (no opener, no referrer), never in the frame, unless a v2 host agreed to take
// them; a drop of a file does nothing.

function start() {
  const data = document.getElementById("gallery-embed");
  if (!data) return;
  let config;
  try {
    config = JSON.parse(data.textContent ?? "");
  } catch {
    return;
  }
  let speaker = null;
  const view = createView(config, { openLink: (url) => (speaker?.openLink ? speaker.openLink(url) : window.open(url.href, "_blank", "noopener,noreferrer")) });
  // (Its text page, its editor up before the page says it is ready: ./embed-page/v2.mjs waits for it. Null where it does not load.
  // A large text's windowed page the same: ./embed-stream.mjs, its module, no surface.)
  const text = !config.problem && typeof config.textModule === "string" && (typeof config.surface === "string" || Boolean(config.windowed))
    ? Promise.resolve().then(() => import(config.textModule)).then((module) => module.mountText({ config, view })).catch(() => null)
    : null;
  const transport = createTransport(config, { listen: view.listen });
  // (The protocols the page may speak, its data's; none said, the second alone.)
  const speaksV1 = Array.isArray(config.versions) && config.versions.includes(1);
  const firstV1 = () => (speaker = startV1({ config, view, transport }));
  transport.onMessage((message, meta) => {
    if (view.disposed) return;
    if (speaker) {
      speaker.take(message, meta);
      return;
    }
    // The first word of the host's for this panel says the protocol: v1's from the frame's parent, else v2's hello or port.
    if (speaksV1 && transport.framed && meta.via === "window") {
      const one = embedMessage(message, "host");
      if (one && one.panel === config.panel) {
        firstV1().take(message, meta);
        return;
      }
    }
    const two = wireCheck(message, "host", { panel: config.panel, features: [] });
    if (!two.ok || !(two.message.type === "port" || (two.message.type === "hello" && transport.framed))) return;
    speaker = startV2({ config, view, transport, text });
    speaker.take(message, meta);
  });

  if (config.problem) {
    view.show();
    return;
  }
  // Where to put the reader first: the address's (a view loaded again where the reader was), else the panel's.
  const hash = new URLSearchParams(location.hash.slice(1));
  const asked = hash.has("line") ? { line: Number(hash.get("line")), top: Number(hash.get("top")) || 0 } : config.place;
  if (asked && Number.isInteger(asked.line) && asked.line >= 1) view.goTo(asked.line, asked.top ?? 0);
  if (hash.has("line") || hash.has("embed-ready")) history.replaceState(null, "", location.pathname + location.search);
  // A view the first protocol loaded for its init says ready of itself.
  if (speaksV1 && view.framed && hash.has("embed-ready")) firstV1().ready();
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
else start();
