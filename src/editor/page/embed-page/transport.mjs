// How a panel's page and its host hear each other (docs/folders.md "The embed's second protocol", "Its page"): a window's messages,
// or a port the host handed the page. The message's protocol is not read here (./v1.mjs and ./v2.mjs check each one); who it is
// from is, and nothing passes that is not the host's:
//   frame  the page in a frame: a message of its parent window alone, of the origin the host declared for the panel alone
//          (`config.host`); each one the page sends posted to that window, for that origin (never "*");
//   port   a MessagePort the host handed the page (the second protocol's `port` message, its one transferred port), taken once
//          and before the page said it is ready alone: in a frame from that same parent window and origin; at the top of a
//          window of its own (a host's view with no frame: a desktop shell's) from that window itself (`event.source === window`,
//          what a host's preload posts: no other window, an opener's or a frame's, can be it), of the page's own origin. From then
//          on the page hears and speaks over the port alone, and no window's message is read any more. The document's own
//          scripts never run in this page (src/server/embed-source.mjs), so none can hand it a port first.
// `onMessage(data, { via, ports })`: each message heard, `via` "window" or "port", `ports` a window message's transferred ports.

/**
 * The page's transport over `config` (the page's data), its window listener added by `listen` (the view's, let go as the page is
 * disposed): { framed, onMessage(handler), post(message), canTakePort(ports), takePort(port), viaPort, speaking, close() }.
 */
export function createTransport(config, { listen }) {
  const framed = window.parent !== window;
  let handler = () => {};
  let port = null;
  let closed = false;
  // Whether a window's message `event` is the host's: from the frame's parent of the declared origin, or (at the top, a port's
  // handing alone) from this window, of its own origin.
  const fromHost = (event) => (framed ? event.source === window.parent && event.origin === config.host : event.source === window && event.origin === location.origin);
  listen(window, "message", (event) => {
    if (closed || port || !fromHost(event)) return;
    // At the top, a window's message is a port's handing or nothing.
    if (!framed && event.ports?.length !== 1) return;
    handler(event.data, { via: "window", ports: event.ports ?? [] });
  });
  const fromPort = (event) => {
    if (!closed) handler(event.data, { via: "port", ports: [] });
  };
  return {
    framed,
    onMessage(next) {
      handler = next;
    },
    /** Whether `ports` (a window message's, from the host) may be taken as the page's port: one, the first, while none is held. */
    canTakePort: (ports) => !closed && !port && ports?.length === 1,
    /** `taken` the page's port from now on (canTakePort said yes). */
    takePort(taken) {
      if (closed || port) return false;
      port = taken;
      port.addEventListener("message", fromPort);
      port.start?.();
      return true;
    },
    get viaPort() {
      return Boolean(port);
    },
    /** Whether a page here can be spoken with at all: framed, or at the top with a port. */
    get speaking() {
      return framed || Boolean(port);
    },
    /** `message` to the host: over the port once there is one, else to the parent window for the declared origin; at the top with no port, nowhere. */
    post(message) {
      if (closed) return false;
      if (port) {
        port.postMessage(message);
        return true;
      }
      if (!framed) return false;
      window.parent.postMessage(message, config.host);
      return true;
    },
    /** Nothing heard or said any more (the port closed). */
    close() {
      closed = true;
      if (port) {
        port.removeEventListener("message", fromPort);
        port.close?.();
      }
    },
  };
}
