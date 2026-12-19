"use strict";
// What a page in the app may do (docs/desktop.md "Security"): go only to the server's own pages (other web pages open in the system's
// browser, the rest are refused, a file dropped on the window among them); open new Gallery windows only for the server's own pages;
// never show a document's own file at the top of a window (it goes to the system's browser); open anything (a window, the system's
// browser) only just after a click or a key of the person's, one for each (Electron has no popup blocker); no <webview>; the
// clipboard and full screen for the workbench, no other permission for anyone. Every web contents the app makes gets these rules as
// it is made, whatever made it.
const { app, session } = require("electron");
const { activatingKey, createActivation, described, navigation, originOf, permitted, requestGranted, windowOpen } = require("./rules.cjs");
const { quiet } = require("./log.cjs");

// A press on a touch screen (input-event: the window's own frames; Chromium makes no mouse event of it before the page does).
const TOUCHED = new Set(["gestureTap", "touchEnd"]);

/**
 * `serverOrigin()`: the origin of the server the windows show now (it may move to another port); `external(url)`: gives a web
 * address to the system's browser (the test's stand-in only logs it); `newWindow(url)`: the options of a window a page opens
 * (allowed: a Gallery page); `opened(window)`: such a window, once made; `test`: no download asks where to save (it is cancelled).
 */
function secure({ serverOrigin, external, newWindow, opened, test, log }) {
  // What is refused is logged, but a page that asks again and again does not fill the log: 50 lines a minute, then a count.
  const refused = quiet(log);

  app.on("web-contents-created", (_event, contents) => {
    // The person's presses in this window, any frame of it (before-mouse-event and before-input-event see a frame of another
    // process too; a page's script, puppeteer's evaluate or a synthetic click is none).
    const person = createActivation();
    contents.on("before-mouse-event", (_e, mouse) => { if (mouse.type === "mouseDown") person.pressed(); });
    contents.on("before-input-event", (_e, input) => { if (activatingKey(input)) person.pressed(); });
    contents.on("input-event", (_e, input) => { if (TOUCHED.has(input.type)) person.pressed(); });

    contents.on("will-attach-webview", (event) => {
      event.preventDefault();
      refused("security: a <webview> was refused");
    });
    // A page moving the window elsewhere (a link, a form, location, a frame moving the top; a file dropped on the window).
    contents.on("will-navigate", (event) => {
      const decision = navigation(event.url, serverOrigin());
      if (decision === "allow") return;
      event.preventDefault();
      if (decision !== "external") return refused(`security: navigation to ${described(event.url)} refused`);
      const took = person.take();
      if (!took.ok) return refused(`security: navigation to ${described(event.url)} refused: ${took.why}`);
      log(`security: navigation to ${described(event.url)} given to the system's browser`);
      external(event.url);
    });
    // A redirect to elsewhere of the top page (the server never sends one off its origin; a page's own fetches are not this).
    contents.on("will-redirect", (event) => {
      if (!event.isMainFrame || navigation(event.url, serverOrigin()) === "allow") return;
      event.preventDefault();
      refused(`security: a redirect to ${described(event.url)} refused`);
    });
    contents.setWindowOpenHandler(({ url }) => {
      const decision = windowOpen(url, serverOrigin());
      if (decision === "deny") {
        refused(`security: window.open of ${described(url)}: refused`);
        return { action: "deny" };
      }
      const took = person.take();
      if (!took.ok) {
        refused(`security: window.open of ${described(url)}: refused, ${took.why}`);
        return { action: "deny" };
      }
      log(`security: window.open ${decision === "window" ? "of a Gallery page: a new window" : `of ${described(url)}: the system's browser`}`);
      if (decision === "external") {
        external(url);
        return { action: "deny" };
      }
      return { action: "allow", overrideBrowserWindowOptions: newWindow(url) };
    });
    contents.on("did-create-window", (window) => opened(window));
  });

  // Permissions: the server's own pages, judged by their real origin (an opaque page at the server's address, a document's embedded
  // file, gets none). A request names only the frame's address: the window's top page must be the server's own (its real origin),
  // and the frame at that address too (rules.cjs requestGranted).
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const server = serverOrigin();
    let ok = false;
    try {
      ok = Boolean(contents) && !contents.isDestroyed() && requestGranted({
        permission, requestingUrl: details.requestingUrl, isMainFrame: details.isMainFrame,
        top: contents.mainFrame.origin, frames: contents.mainFrame.framesInSubtree.map((frame) => ({ url: frame.url, origin: frame.origin })),
      }, server);
    } catch {
      ok = false;
    }
    if (!ok) refused(`security: permission ${permission} refused to ${described(details.requestingUrl)}`);
    callback(ok);
  });
  // A check names the frame's real origin; a frame of another origin than the top's is checked with no web contents.
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin) => {
    const server = serverOrigin();
    if (!permitted(permission, originOf(requestingOrigin), server)) return false;
    if (!contents) return true;
    try {
      return !contents.isDestroyed() && contents.mainFrame.origin === server;
    } catch {
      return false;
    }
  });
  session.defaultSession.setDevicePermissionHandler(() => false);
  // A download (an export the workbench hands the browser) asks where to save, as in Chrome; a test never sees that dialog.
  if (test) {
    session.defaultSession.on("will-download", (event, item) => {
      event.preventDefault();
      log(`security: a download (${item.getFilename()}) cancelled: testing`);
    });
  }
}

module.exports = { secure };
