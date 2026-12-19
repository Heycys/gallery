// The preload of the embed's sample container (desktop/tests/embed-view.mjs; docs/folders.md "The SDK", "The embed's second
// protocol"): what a desktop shell's view of a Gallery panel needs of a preload and nothing more. It runs in the view's isolated world
// (contextIsolation and sandbox on: the page itself has no Node and nothing of Electron's), asks the container's main process for a
// port as the view's page starts, and hands the page that one port the way the embed's page takes one at the top of a window of its
// own: a `port` message of the second protocol posted to the page's own window, for its own origin (never "*"), the port transferred
// with it, once the document has been read (the page's script listening by then). It exposes nothing to the page (no contextBridge),
// keeps nothing, and hands one port a page: a page loaded again (another view, a reload) runs this again and gets another.
const { ipcRenderer } = require("electron");

let handed = false;
ipcRenderer.on("gallery-embed:port", (event, { panel }) => {
  if (handed || event.ports.length !== 1) return;
  handed = true;
  const [port] = event.ports;
  const give = () => window.postMessage({ protocol: "gallery/embed", v: 2, type: "port", panel }, location.origin, [port]);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", give, { once: true });
  else give();
});
ipcRenderer.send("gallery-embed:want-port");
