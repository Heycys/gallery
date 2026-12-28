import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { userDirectory } from "../../src/shared/user-directory.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// The desktop app's main process, the parts that need no Electron (docs/desktop.md): where it finds Gallery's data folder (desktop/main/paths.cjs, held here to src/shared/user-directory.mjs, which
// the main process cannot import), its own files in it and what it carries; what a page may do and where a window goes
// (desktop/main/rules.cjs); the words of its menus (words.cjs); what `gallery open --json` said; the clean launcher's script
// and, on Windows, the launcher run (server.cjs: the system's own wscript.exe and powershell.exe, whatever the working folder holds,
// judged by the server that answers after); the log (log.cjs). The window itself, with Electron, is desktop/tests/window.mjs's.

const require = createRequire(import.meta.url);
const paths = require("../../desktop/main/paths.cjs");
const rules = require("../../desktop/main/rules.cjs");
const { wordsFor, WORDS } = require("../../desktop/main/words.cjs");
const { LAUNCHER, createServer, systemPrograms, SERVICE_PROTOCOL } = require("../../desktop/main/server.cjs");
assert.equal(SERVICE_PROTOCOL, (await import("../../src/shared/preview-server.mjs")).SERVICE_PROTOCOL);
const { createLog, quiet } = require("../../desktop/main/log.cjs");
const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-desktop-paths-")));

// ---------- the data folder: the same rule as the server's ----------

const homes = { win32: "C:\\Users\\me", darwin: "/Users/me", linux: "/home/me" };
const envs = [
  {},
  { GALLERY_DATA_DIR: path.join(temporary, "own data") },
  { LOCALAPPDATA: "D:\\Local" },
  { XDG_STATE_HOME: "/var/state" },
  { GALLERY_CACHE_DIR: path.join(temporary, "cache") },
];
for (const platform of ["win32", "darwin", "linux"]) {
  for (const env of envs) {
    const home = homes[platform];
    assert.equal(paths.dataDirectory({ env, platform, home }), userDirectory("data", { env, platform, home }), `dataDirectory ${platform} ${JSON.stringify(env)}`);
  }
}
assert.equal(paths.dataDirectory({ env: { GALLERY_DATA_DIR: "relative/data" }, platform: "win32", home: homes.win32 }), path.resolve("relative/data"), "GALLERY_DATA_DIR is taken from the working folder");
assert.equal(paths.dataDirectory(), userDirectory("data"), "the defaults are this process's environment, platform and home");

const files = paths.appFiles(path.join(temporary, "data"));
assert.deepEqual(files, {
  userData: path.join(temporary, "data", "desktop"),
  window: path.join(temporary, "data", "desktop", "window.json"),
  miniWindow: path.join(temporary, "data", "desktop", "window-mini.json"),
  state: path.join(temporary, "data", "desktop", "desktop.json"),
  session: path.join(temporary, "data", "desktop", "session.json"),
  launcher: path.join(temporary, "data", "desktop", "gallery-launch.js"),
  log: path.join(temporary, "data", "logs", "desktop.log"),
}, "the app's own files: userData is <data>/desktop, the log beside the server's");

const installed = paths.carried({ packaged: true, resourcesPath: "C:\\Program Files\\Gallery\\resources", desktopDirectory: "ignored", platform: "win32" });
assert.equal(installed.node, path.join("C:\\Program Files\\Gallery\\resources", "node", "node.exe"));
assert.equal(installed.cli, path.join("C:\\Program Files\\Gallery\\resources", "gallery", "bin", "gallery.mjs"));
assert.equal(installed.bin, path.join("C:\\Program Files\\Gallery\\resources", "bin"));
const commandFor = (own, platform, exists = () => true) => paths.skillCommand(own, { platform, exists });
assert.equal(commandFor(installed, "win32"), "& 'C:\\Program Files\\Gallery\\resources\\bin\\gallery.cmd'");
assert.equal(commandFor({ bin: "/Applications/Gallery.app/Contents/Resources/bin" }, "darwin"), "/Applications/Gallery.app/Contents/Resources/bin/gallery");
assert.equal(commandFor({ bin: "/My Apps/Gallery/bin" }, "darwin"), "'/My Apps/Gallery/bin/gallery'");
assert.equal(commandFor(installed, "win32", () => false), null);
assert.match(commandFor(installed, "win32", file => file !== path.win32.join(installed.bin, "gallery.cmd")), /^& '.+node\.exe' '.+gallery\.mjs'$/);
const checkout = paths.carried({ packaged: false, resourcesPath: "ignored", desktopDirectory: path.join(temporary, "desktop"), platform: "darwin" });
assert.equal(checkout.root, path.join(temporary, "desktop", "stage"), "a checkout runs what desktop/scripts/stage.mjs staged");
assert.equal(checkout.node, path.join(temporary, "desktop", "stage", "node", "bin", "node"), "macOS's Node is node/bin/node");
assert.equal(checkout.bin, path.join(temporary, "desktop", "bin"));
// The stage the scripts make is where carried() looks (desktop/scripts/stage.mjs writes stage/gallery and stage/node).
const stageScript = await fs.readFile(path.join(import.meta.dirname, "..", "..", "desktop", "scripts", "stage.mjs"), "utf8");
assert.match(stageScript, /"gallery"/, "stage.mjs stages gallery/");
assert.match(stageScript, /"node"/, "stage.mjs stages node/");

// ---------- what a page may do ----------

const server = "http://127.0.0.1:12660";
assert.equal(rules.originOf(`${server}/folders/x?y#z`), server);
assert.equal(rules.originOf("about:blank"), null);
assert.equal(rules.originOf("data:text/html,x"), null);
assert.equal(rules.originOf("not an address"), null);

for (const address of ["https://example.com/a", "http://example.com/", "mailto:someone@example.com"]) assert.equal(rules.externalAllowed(address), true, address);
for (const address of ["file:///C:/Windows/win.ini", "javascript:alert(1)", "data:text/html,x", "ms-settings:privacy", "vscode://file/x", "about:blank", "chrome://gpu", "", "nonsense"]) {
  assert.equal(rules.externalAllowed(address), false, address);
}

assert.equal(rules.navigation(`${server}/`, server), "allow", "the server's own pages");
assert.equal(rules.navigation(`${server}/__gallery/doc/abc`, server), "allow");
assert.equal(rules.navigation("http://127.0.0.1:8080/", server), "external", "another port is another origin: the system's browser");
assert.equal(rules.navigation("http://localhost:12660/", server), "external", "localhost is another origin than 127.0.0.1");
assert.equal(rules.navigation("https://example.com/", server), "external");
assert.equal(rules.navigation("mailto:a@example.com", server), "external");
for (const address of ["file:///C:/x.html", "javascript:void 0", "data:text/html,<p>x", "about:blank", "ms-msdt:/id", "gallery://x"]) assert.equal(rules.navigation(address, server), "deny", address);
assert.equal(rules.navigation(`${server}/`, null), "external", "no server known yet: even its address is not a Gallery page");
// A document's own files on the server (an embed block's HTML file is sent with a CSP sandbox: an opaque origin at the server's
// address) are never the top of a Gallery window: the system's browser shows them.
const embedded = `${server}/~fp-abc/__gallery/edit/embed/doc1?src=evil.html`;
for (const address of [embedded, `${server}/__gallery/edit/embed/doc1/assets/x.html`, `${server}/__gallery/edit/file/doc1?src=a.html`, `${server}/__gallery/edit/asset/doc1/assets/p.svg`,
  `${server}/__gallery/folder/file/doc1?src=p.svg`, `${server}/__gallery/edit/icon?value=x`, `${server}/~fp-abc//__gallery//edit//embed/doc1?src=x.html#top`, `${server}/__GALLERY/EDIT/EMBED/doc1?src=x.html`,
  // A file of a preview's kind (a picture, a PDF, a sound, a video): 全部文件's and a preview grant's.
  `${server}/~fp-abc/__gallery/folder/entry-file?path=a.svg&v=0123456789ab`, `${server}/__gallery/preview/pv-abc/file?v=x`]) {
  assert.equal(rules.documentFile(address), true, address);
  assert.equal(rules.navigation(address, server), "external", `navigation to ${address}`);
  assert.equal(rules.windowOpen(address, server), "external", `window.open of ${address}`);
}
for (const address of [`${server}/`, `${server}/~fp-abc/generated/doc1.html`, `${server}/__gallery/web-frame?url=x`, `${server}/__gallery/edit/embedded`, "nonsense",
  `${server}/~fp-abc/__gallery/folder/entries?dir=`, `${server}/~fp-abc/__gallery/folder/entry?path=a.png`, `${server}/__gallery/preview/pv-abc/facts`]) {
  assert.equal(rules.documentFile(address), false, address);
}
assert.equal(rules.windowOpen(`${server}/~fp-abc/generated/doc1.html`, server), "window", "a Gallery page of a folder: a Gallery window");
assert.equal(rules.described("https://example.com/a?b#c"), "https://example.com");
assert.equal(rules.described("mailto:someone@example.com?subject=x"), "mailto: (an address)", "a mail address is not written in the log");
assert.equal(rules.described("file:///C:/Users/me/secret.html"), "file: (an address)");
assert.equal(rules.described("about:blank"), "about:blank");
assert.equal(rules.described(""), "(no address)");

assert.equal(rules.windowOpen(`${server}/?doc=1`, server), "window");
assert.equal(rules.windowOpen("https://example.com/", server), "external");
assert.equal(rules.windowOpen("about:blank", server), "deny", "window.open() with no address opens nothing");
assert.equal(rules.windowOpen("file:///C:/", server), "deny");
assert.equal(rules.windowOpen("javascript:alert(1)", server), "deny");

// What a page may open: only just after a press of the person's (5 s, as Chrome's transient activation), one opening for each, four in 10 s.
let at = 0;
const person = rules.createActivation({ clock: () => at });
assert.equal(person.take().ok, false, "nothing pressed: nothing opens (a page's own script, as it loads)");
person.pressed();
at += 4999;
assert.equal(person.take().ok, true, "within 5 s of a press");
assert.equal(person.take().ok, false, "one opening for one press");
person.pressed();
at += 5001;
assert.match(person.take().why, /no click or key/, "a press longer ago than 5 s does not count");
at += 10_000;
for (let index = 0; index < 4; index += 1) {
  person.pressed();
  at += 100;
  assert.equal(person.take().ok, true, `press ${index + 1}`);
}
person.pressed();
assert.match(person.take().why, /more than 4 in 10 s/, "a fifth within 10 s: refused, pressed or not");
at += 10_000;
person.pressed();
assert.equal(person.take().ok, true, "10 s later again");
for (const input of [{ type: "keyDown", key: "Enter" }, { type: "keyDown", key: " " }, { type: "keyDown", key: "k", control: true }, { type: "keyDown", key: "o", meta: true }, { type: "keyDown", key: "x", alt: true }]) {
  assert.equal(rules.activatingKey(input), true, JSON.stringify(input));
}
for (const input of [{ type: "keyDown", key: "a" }, { type: "keyUp", key: "Enter" }, { type: "keyDown", key: "Enter", isAutoRepeat: true }, { type: "char", key: "Enter" }, null]) {
  assert.equal(rules.activatingKey(input), false, JSON.stringify(input));
}

// Who the main process answers: the top frame of a page whose real origin is the server's; an opaque page at the server's address
// (a document's embedded HTML file opened at the top) never; the app's own offline page only for restartServer and only as given.
const offline = new Set(["data:text/html;charset=utf-8,%3C!DOCTYPE%20html%3E"]);
assert.equal(rules.trustedSender({ url: `${server}/`, origin: server, parent: null }, server), true, "the workbench");
assert.equal(rules.trustedSender({ url: embedded, origin: "null", parent: null }, server), false, "a document's embedded file at the top: its origin is \"null\"");
assert.equal(rules.trustedSender({ url: `${server}/`, origin: server, parent: {} }, server), false, "a frame");
assert.equal(rules.trustedSender({ url: `${server}/`, origin: server, parent: null }, null), false, "no server known");
assert.equal(rules.trustedSender({ url: "http://127.0.0.1:9/", origin: "http://127.0.0.1:9", parent: null }, server), false, "another origin");
assert.equal(rules.trustedSender({ url: [...offline][0], origin: "null", parent: null }, server, { offline }), true, "the offline page it was given");
assert.equal(rules.trustedSender({ url: [...offline][0], origin: "null", parent: null }, server), false, "…only where restartServer asks");
assert.equal(rules.trustedSender({ url: "data:text/html,<script>x</script>", origin: "null", parent: null }, server, { offline }), false, "another data: page");
assert.equal(rules.trustedSender(null, server), false);

// A permission request names only the frame's address: the top page's real origin must be the server's, and the frame at that address too.
const workbenchFrames = [{ url: `${server}/#doc`, origin: server }, { url: `${server}/~fp-abc/generated/doc1.html`, origin: server }, { url: embedded, origin: "null" }];
const asked = (fields) => rules.requestGranted({ permission: "clipboard-read", requestingUrl: `${server}/#doc`, isMainFrame: true, top: server, frames: workbenchFrames, ...fields }, server);
assert.equal(asked({}), true, "the workbench");
assert.equal(asked({ requestingUrl: `${server}/~fp-abc/generated/doc1.html`, isMainFrame: false }), true, "the document's page in it (the server's origin)");
assert.equal(asked({ requestingUrl: `${server}/#other`, isMainFrame: false, frames: [{ url: `${server}/#doc`, origin: server }] }), true, "the hash aside");
assert.equal(asked({ requestingUrl: embedded, isMainFrame: false }), false, "the embedded file's frame (opaque)");
assert.equal(asked({ requestingUrl: embedded, isMainFrame: true, top: "null", frames: [{ url: embedded, origin: "null" }] }), false, "the embedded file at the top of a window");
assert.equal(asked({ requestingUrl: `${server}/x`, isMainFrame: false, frames: [] }), false, "no frame at that address");
assert.equal(asked({ permission: "geolocation" }), false);
assert.equal(rules.requestGranted({ permission: "clipboard-read", requestingUrl: `${server}/`, isMainFrame: true, top: server, frames: [] }, null), false, "no server known");

for (const permission of ["clipboard-sanitized-write", "clipboard-read", "fullscreen"]) {
  assert.equal(rules.permitted(permission, server, server), true, permission);
  assert.equal(rules.permitted(permission, "http://127.0.0.1:9", server), false, `${permission} for another origin (a document's frame)`);
  assert.equal(rules.permitted(permission, server, null), false, `${permission} with no server known`);
}
for (const permission of ["notifications", "geolocation", "media", "midi", "midiSysex", "pointerLock", "openExternal", "display-capture", "hid", "serial", "usb", "idle-detection", "window-management", "storage-access", "top-level-storage-access", "unknown"]) {
  assert.equal(rules.permitted(permission, server, server), false, permission);
}

const feed = "http://127.0.0.1:12670";
for (const address of ["https://github.com/Heycys/gallery/releases/tag/v0.5.0", "https://github.com/Heycys/gallery/releases/download/v0.5.0/Gallery-Setup-0.5.0-x64.exe", "https://github.com/heycys/Gallery/issues", "https://github.com/Heycys/gallery"]) {
  assert.equal(rules.pageMayOpen(address, {}), true, address);
}
const withLogin = ["https://user:pass", "github.com/Heycys/gallery/"].join("@"); // a login in front of the host (spelled so, no mail address in the file)
for (const address of ["https://github.com/Heycys/gallery-evil/releases", "https://github.com/Heycys", "https://github.com/other/gallery", "http://github.com/Heycys/gallery/", "https://github.com.evil.example/Heycys/gallery/",
  withLogin, "https://github.com:444/Heycys/gallery/", "https://example.com/", "mailto:a@example.com", "file:///C:/", "javascript:alert(1)", `${feed}/releases`, "", "nonsense"]) {
  assert.equal(rules.pageMayOpen(address, {}), false, address);
}
assert.equal(rules.pageMayOpen(`${feed}/releases/download/v9.9.9/x.exe`, { GALLERY_UPDATE_FEED: feed }), true, "the test feed's own origin, while it is set");
assert.equal(rules.pageMayOpen("http://127.0.0.1:12671/x", { GALLERY_UPDATE_FEED: feed }), false, "another port than the feed's");
assert.equal(rules.pageMayOpen("https://example.com/", { GALLERY_UPDATE_FEED: "not an address" }), false);

// ---------- where a window opens ----------

const primary = { x: 0, y: 0, width: 1536, height: 816 };
const right = { x: 1536, y: 0, width: 1920, height: 1040 };
assert.deepEqual(rules.placeWindow(null, [primary], primary), { x: 128, y: 0, width: 1280, height: 816, maximized: false, fullScreen: false }, "the first time: 1280 by 860, no larger than the work area, centred");
assert.deepEqual(rules.placeWindow(null, [right], right), { x: 1536 + 320, y: 90, width: 1280, height: 860, maximized: false, fullScreen: false });
const kept = { bounds: { x: 100, y: 60, width: 1000, height: 700 }, maximized: false, fullScreen: false };
assert.deepEqual(rules.placeWindow(kept, [primary], primary), { x: 100, y: 60, width: 1000, height: 700, maximized: false, fullScreen: false }, "where it was");
assert.deepEqual(rules.placeWindow({ ...kept, maximized: true }, [primary], primary).maximized, true, "maximized as it was");
assert.deepEqual(rules.placeWindow({ bounds: { x: 1700, y: 100, width: 900, height: 600 } }, [primary, right], primary), { x: 1700, y: 100, width: 900, height: 600, maximized: false, fullScreen: false }, "on the second screen");
assert.deepEqual(rules.placeWindow({ bounds: { x: 1700, y: 100, width: 900, height: 600 } }, [primary], primary), { x: 318, y: 108, width: 900, height: 600, maximized: false, fullScreen: false }, "the second screen gone: its size, centred on the primary one");
assert.deepEqual(rules.placeWindow({ bounds: { x: -40000, y: -40000, width: 900, height: 600 } }, [primary], primary), { x: 318, y: 108, width: 900, height: 600, maximized: false, fullScreen: false }, "on no screen");
// 160 by 160 pixels on a screen is enough; 159 is not.
assert.equal(rules.placeWindow({ bounds: { x: primary.width - 160, y: 100, width: 900, height: 600 } }, [primary], primary).x, primary.width - 160);
assert.equal(rules.placeWindow({ bounds: { x: primary.width - 159, y: 100, width: 900, height: 600 } }, [primary], primary).x, 318);
assert.equal(rules.placeWindow({ bounds: { x: 0, y: primary.height - 159, width: 900, height: 600 } }, [primary], primary).y, 108);
for (const bounds of [{ x: 10, y: 10, width: 100, height: 100 }, { x: 10, y: 10, width: "wide", height: 600 }, { x: null, y: 10, width: 900, height: 600 }, {}]) {
  const placed = rules.placeWindow({ bounds }, [primary], primary);
  assert.ok(placed.x >= primary.x && placed.y >= primary.y && placed.x + placed.width <= primary.width && placed.y + placed.height <= primary.height, `a window.json that makes no sense: on the primary screen (${JSON.stringify(bounds)})`);
}
assert.deepEqual(rules.placeWindow({ bounds: { x: 10.4, y: 20.6, width: 1000.2, height: 700.7 } }, [primary], primary), { x: 10, y: 21, width: 1000, height: 701, maximized: false, fullScreen: false }, "whole pixels");
assert.equal(rules.placeWindow("garbage", [primary], primary).width, 1280);
// What a window.json written by hand, or wrong, or kept from another arrangement of screens may say (the 2026-12-14 review):
const screenOnly = { x: 0, y: 0, width: 1707, height: 1100 };
const centredFirst = { x: Math.round((1707 - 1280) / 2), y: Math.round((1100 - 860) / 2), width: 1280, height: 860, maximized: false, fullScreen: false };
assert.deepEqual(rules.placeWindow({ bounds: { x: 0, y: 0, width: 1e308, height: 1e308 } }, [screenOnly], screenOnly), centredFirst, "1e308 a side is no size: 1280 by 860, centred (a window of it could not be made)");
assert.deepEqual(rules.placeWindow({ bounds: { x: 100, y: -100000, width: 900, height: 100500 } }, [screenOnly], screenOnly), centredFirst, "a side of 100500: no size");
assert.deepEqual(rules.placeWindow({ bounds: { x: -5e8, y: 0, width: 1e9, height: 700 } }, [screenOnly], screenOnly), centredFirst, "a width of 1e9: no size");
assert.deepEqual(rules.placeWindow({ bounds: { x: 1e300, y: 1e300, width: 900, height: 700 } }, [screenOnly], screenOnly), { x: 404, y: 200, width: 900, height: 700, maximized: false, fullScreen: false }, "a place far off: centred");
assert.deepEqual(rules.placeWindow({ bounds: { x: 100, y: -700, width: 900, height: 1000 } }, [screenOnly], screenOnly), { x: 404, y: 50, width: 900, height: 1000, maximized: false, fullScreen: false }, "300 pixels on the screen but its title bar above it: centred");
assert.deepEqual(rules.placeWindow({ bounds: { x: 100, y: -8, width: 900, height: 700 } }, [screenOnly], screenOnly), { x: 100, y: -8, width: 900, height: 700, maximized: false, fullScreen: false }, "dragged to the top (its invisible border a few pixels above): where it was");
assert.deepEqual(rules.placeWindow({ bounds: { x: 100, y: -9, width: 900, height: 700 } }, [screenOnly], screenOnly).y, 200, "a pixel more and its title bar is not on the screen");
assert.deepEqual(rules.placeWindow({ bounds: { x: 0, y: 0, width: 16000, height: 9000 } }, [screenOnly], screenOnly), { x: 0, y: 0, width: 1707, height: 1100, maximized: false, fullScreen: false }, "larger than the screens: their size");
assert.deepEqual(rules.placeWindow({ bounds: { x: 1000, y: 100, width: 3000, height: 900 } }, [primary, right], primary), { x: 1000, y: 100, width: 3000, height: 900, maximized: false, fullScreen: false }, "across two screens, as it was");
// The external screen above the laptop's taken away: the window's lower half on the laptop's screen, its title bar gone with the other.
const laptop = { x: 0, y: 0, width: 1536, height: 816 };
assert.deepEqual(rules.placeWindow({ bounds: { x: 200, y: -500, width: 1000, height: 900 } }, [laptop], laptop).y, 0, "the title bar on a screen gone: centred");

// ---------- the files a command line names ----------

const note = path.join(temporary, "a note.md");
const other = path.join(temporary, "other.html");
await fs.writeFile(note, "# a\n");
await fs.writeFile(other, "<p>b</p>\n");
assert.deepEqual(rules.filesIn(["Gallery.exe", note], { cwd: temporary }), [note], "the installed app: the words after the program");
assert.deepEqual(rules.filesIn(["electron.exe", "D:\\desktop", "a note.md", "--allow-file-access-from-files", "--remote-debugging-port=12680", "other.html", "a note.md", "missing.md", temporary], { cwd: temporary, defaultApp: true }),
  [note, other], "a checkout: the app's folder skipped, switches and folders and missing files left out, each once, taken from cwd");
assert.deepEqual(rules.filesIn([], {}), []);

// ---------- what gallery open --json said ----------

assert.deepEqual(rules.openAnswer('{"ok":true,"address":"http://127.0.0.1:12660/","port":12660}\n'), { ok: true, address: "http://127.0.0.1:12660/", port: 12660 });
assert.deepEqual(rules.openAnswer('Starting…\r\n{"ok":false,"reason":"busy","message":"x"}\r\n'), { ok: false, reason: "busy", message: "x" }, "the last line that reads");
assert.equal(rules.openAnswer('{"address":"x"}\n'), null, "a line with no ok is not the answer");
assert.equal(rules.openAnswer("Gallery is running at http://127.0.0.1:8080/\n"), null);
assert.equal(rules.openAnswer(""), null);
assert.equal(rules.openAnswer(undefined), null);
assert.equal(rules.openAnswer('{"ok":true,"address":"a"}\n{not json\n').address, "a", "a broken last line is passed over");

// ---------- the window's title bar ----------

assert.equal(rules.titleBarOf("win32"), "overlay");
assert.equal(rules.titleBarOf("darwin"), "overlay");
assert.equal(rules.titleBarOf("linux"), "native", "Linux keeps the system's frame and its menu bar");
assert.deepEqual(rules.frameOptions("win32", false), { titleBarStyle: "hidden", titleBarOverlay: { color: "#00000000", symbolColor: "#5c5a55", height: 44 } }, "Windows: no title bar, the buttons over the top bar's right end on nothing");
assert.equal(rules.frameOptions("win32", true).titleBarOverlay.symbolColor, "#a9a69e", "the system's dark look before the page says its own");
assert.equal(rules.frameOptions("darwin").titleBarStyle, "hidden");
assert.equal(rules.frameOptions("darwin").titleBarOverlay, true, "macOS: the page learns where the traffic lights are");
assert.deepEqual(rules.frameOptions("linux"), { autoHideMenuBar: true });
assert.deepEqual(rules.titleBarAsked({ symbolColor: "#A9A69E", height: 44.4 }), { symbolColor: "#a9a69e", height: 44 });
assert.deepEqual(rules.titleBarAsked({ symbolColor: "#fff" }), { symbolColor: "#fff" });
for (const asked of [null, "x", 7, {}, { symbolColor: "red" }, { symbolColor: "#12345" }, { symbolColor: "#1234567890" }, { symbolColor: "url(x)" }, { height: 8 }, { height: 999 }, { height: NaN }, { height: "44" }]) {
  assert.equal(rules.titleBarAsked(asked), null, `titleBarAsked ${JSON.stringify(asked)}`);
}
assert.deepEqual(rules.titleBarAsked({ symbolColor: "#000000", height: 2000 }), { symbolColor: "#000000" }, "what is wrong is left out, the rest taken");
// The workbench's look, which the app takes for its own (nativeTheme.themeSource), kept in desktop.json.
for (const theme of ["light", "dark", "system"]) assert.deepEqual(rules.titleBarAsked({ theme }), { theme }, `theme ${theme}`);
// A menu of the page's own for a right click on what drags the window: only a plain yes.
assert.deepEqual(rules.titleBarAsked({ symbolColor: "#fff", menu: true }), { symbolColor: "#fff", menu: true });
assert.deepEqual(rules.titleBarAsked({ symbolColor: "#fff", menu: false }), { symbolColor: "#fff" });
for (const menu of [1, "true", {}, null]) assert.equal(rules.titleBarAsked({ menu }), null, `menu ${JSON.stringify(menu)} is none`);
for (const theme of ["Light", "auto", "", 1, null]) assert.equal(rules.titleBarAsked({ theme }), null, `theme ${JSON.stringify(theme)} is none`);
assert.equal(rules.lookOf("dark"), "dark");
assert.equal(rules.lookOf(undefined), null, "nothing kept yet");
assert.equal(rules.lookOf("__proto__"), null);
{
  const { createTitleBar } = require("../../desktop/main/titlebar.cjs");
  const kept = [];
  const lines = [];
  const nativeTheme = { themeSource: "system" };
  const bar = createTitleBar({ Menu: null, nativeTheme, platform: "win32", remember: (look) => kept.push(look), log: (line) => lines.push(line) });
  assert.equal(bar.setLook("dark", "kept"), true, "the kept look at the start");
  assert.equal(nativeTheme.themeSource, "dark");
  assert.deepEqual(kept, [], "a look read from desktop.json is not written back");
  const shown = { id: 1, isDestroyed: () => false, set: [], setTitleBarOverlay(options) { this.set.push(options); } };
  assert.equal(bar.asked(shown, { symbolColor: "#5c5a55", height: 44, theme: "light" }, 2), true);
  assert.equal(nativeTheme.themeSource, "light", "the workbench's look is the app's");
  assert.deepEqual(kept, ["light"], "and kept for the next start");
  assert.deepEqual(shown.set.at(-1), { color: "#00000000", symbolColor: "#5c5a55", height: 88 }, "the buttons: transparent, the symbols asked, the height times the zoom");
  bar.asked(shown, { symbolColor: "#5c5a55", height: 44, theme: "light" }, 2);
  assert.deepEqual(kept, ["light"], "the same look again is not written again");
  assert.equal(bar.setLook("bright", "the workbench's"), false);
  const linux = { themeSource: "system" };
  createTitleBar({ Menu: null, nativeTheme: linux, platform: "linux" }).setLook("dark", "kept");
  assert.equal(linux.themeSource, "system", "Linux keeps the system's frame and look");
  assert.ok(lines.some((line) => line === "the app's look: light (the workbench's)"), lines.join("\n"));
}

const down = (key, extra = {}) => ({ type: "keyDown", key, control: false, shift: false, alt: false, meta: false, ...extra });
const matches = (accelerator, input, platform = "win32") => rules.acceleratorMatches(accelerator, input, platform);
assert.ok(matches("CmdOrCtrl+N", down("n", { control: true })));
assert.ok(matches("CmdOrCtrl+N", down("N", { control: true, code: "KeyN" })));
assert.ok(!matches("CmdOrCtrl+N", down("n", { control: true, shift: true })), "Shift is part of a letter's key");
assert.ok(!matches("CmdOrCtrl+N", down("n")), "no Ctrl, no key");
assert.ok(!matches("CmdOrCtrl+N", down("n", { control: true, alt: true })), "AltGr (Ctrl+Alt) is not Ctrl");
assert.ok(!matches("CmdOrCtrl+N", { ...down("n", { control: true }), type: "keyUp" }));
assert.ok(matches("CmdOrCtrl+N", down("n", { meta: true }), "darwin") && !matches("CmdOrCtrl+N", down("n", { control: true }), "darwin"), "⌘ on macOS");
assert.ok(matches("CommandOrControl+Plus", down("+", { control: true, shift: true })), "Ctrl+Shift+= is Ctrl+Plus");
assert.ok(matches("CommandOrControl+Plus", down("+", { control: true })), "the keypad's +");
assert.ok(matches("CmdOrCtrl+=", down("=", { control: true })));
assert.ok(matches("CommandOrControl+-", down("-", { control: true })));
assert.ok(matches("CommandOrControl+0", down("0", { control: true })) && matches("CommandOrControl+0", down(")", { control: true, shift: true, code: "Digit0" })) === false, "Ctrl+0; Ctrl+Shift+0 is not");
assert.ok(matches("F11", down("F11")) && !matches("F11", down("F11", { control: true })));
assert.ok(matches("Ctrl+Shift+I", down("I", { control: true, shift: true })));
assert.ok(!matches("CmdOrCtrl+W", down("Alt", { alt: true })));
assert.ok(matches("Alt+Left", down("ArrowLeft", { alt: true })) && matches("Alt+Right", down("ArrowRight", { alt: true })), "返回 and 前进: Alt+← and Alt+→");
assert.ok(!matches("Alt+Left", down("ArrowLeft")) && !matches("Alt+Left", down("ArrowLeft", { alt: true, shift: true })), "not ← alone, not Alt+Shift+←");
assert.ok(matches("CmdOrCtrl+[", down("[", { meta: true }), "darwin"), "⌘[ on macOS");
assert.ok(!rules.acceleratorMatches(null, down("n", { control: true })) && !rules.acceleratorMatches("CmdOrCtrl+N", null));
const menu = { items: [
  { type: "submenu", submenu: { items: [
    { id: "new-document", accelerator: "CmdOrCtrl+N", type: "normal" },
    { type: "separator" },
    { role: "close", type: "normal", accelerator: null },
    { role: "quit", type: "normal" },
  ] } },
  { type: "submenu", submenu: { items: [{ role: "copy", type: "normal", registerAccelerator: false }, { role: "zoomIn", type: "normal" }, { role: "zoomIn", accelerator: "CmdOrCtrl+=", visible: false, type: "normal" }, { role: "togglefullscreen", type: "normal" }] } },
] };
assert.deepEqual(rules.menuKeys(menu).map(({ item, accelerator }) => [item.id ?? item.role, accelerator]), [
  ["new-document", "CmdOrCtrl+N"], ["close", "CommandOrControl+W"], ["zoomIn", "CommandOrControl+Plus"], ["zoomIn", "CmdOrCtrl+="], ["togglefullscreen", "F11"],
], "the menu's keys: its own and its roles' (quit has none on Windows), not the page's (registerAccelerator false), a hidden item's too");
assert.deepEqual(rules.menuKeys(null), []);

// ---------- the menus' words ----------

assert.equal(wordsFor({ env: { GALLERY_LANGUAGE: "zh" }, preferred: ["en-US"] }), WORDS.zh);
assert.equal(wordsFor({ env: { GALLERY_LANGUAGE: "en" }, preferred: ["zh-CN"] }), WORDS.en);
assert.equal(wordsFor({ env: {}, preferred: ["zh-Hans-CN", "en-US"] }), WORDS.zh, "the system's first language");
assert.equal(wordsFor({ env: {}, preferred: ["en-GB", "zh-CN"] }), WORDS.en);
assert.equal(wordsFor({ env: { GALLERY_LANGUAGE: "fr" }, preferred: [] }), WORDS.en, "neither: English");
assert.deepEqual(Object.keys(WORDS.zh).sort(), Object.keys(WORDS.en).sort(), "the two languages say the same things");
for (const [language, words] of Object.entries(WORDS)) for (const [key, value] of Object.entries(words)) assert.ok(typeof value === "string" && value.trim(), `${language}.${key}`);
assert.ok(WORDS.zh.manualUrl.startsWith("https://github.com/Heycys/gallery/"), WORDS.zh.manualUrl);
assert.ok(WORDS.en.manualUrl.startsWith("https://github.com/Heycys/gallery"), WORDS.en.manualUrl);

// ---------- the clean launcher ----------

// Windows Script Host's JScript: no backquotes, no arrow functions, no let or const (it is ES3); it starts the program hidden (0)
// and waits for it (true); a failure to start is 9009. Whether PowerShell is tried next is not its exit code's: the server that
// answers after it (below).
assert.doesNotMatch(LAUNCHER, /`|=>|\blet\b|\bconst\b/, "the launcher is ES3");
assert.match(LAUNCHER, /\.Run\(line\.join\(" "\), 0, true\)/);
assert.match(LAUNCHER, /WScript\.Quit\(9009\)/);
assert.deepEqual(systemPrograms("C:\\Windows"), { wscript: "C:\\Windows\\System32\\wscript.exe", powershell: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" }, "the system's own programs, by their whole paths");
const serverSource = readFileSync(path.join(import.meta.dirname, "..", "..", "desktop", "main", "server.cjs"), "utf8");
assert.doesNotMatch(serverSource, /exitOf\("(wscript|powershell)/, "never a bare program name");
assert.match(serverSource, /"\/\/E:JScript"/, "the launcher's engine named: not whatever program .js files are given to");

if (process.platform === "win32") {
  // The launcher run for real: a folder that holds a wscript.exe and a powershell.exe of anyone's (whoami.exe's copies here) is the
  // working folder, of this process and of the commands, and NoDefaultCurrentDirectoryInExePath is not set (a program started from
  // the Explorer or the Start menu has none): the system's own run, the command (a stand-in for gallery that writes down how it was
  // run and starts nothing) through wscript first, then PowerShell, as nothing answers after either; never `gallery open --json`.
  const planted = path.join(temporary, "a folder of anyone's");
  await fs.mkdir(planted, { recursive: true });
  for (const name of ["wscript.exe", "powershell.exe"]) await fs.copyFile(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "whoami.exe"), path.join(planted, name));
  const stand = path.join(temporary, "gallery-stand-in.mjs");
  const ran = path.join(temporary, "ran.jsonl");
  await fs.writeFile(stand, `import fs from "node:fs";\nfs.appendFileSync(${JSON.stringify(ran)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }) + "\\n");\nprocess.exit(1);\n`);
  const data = path.join(temporary, "launch-data");
  await fs.mkdir(data, { recursive: true });
  const said = [];
  const before = { cwd: process.cwd(), flag: process.env.NoDefaultCurrentDirectoryInExePath };
  delete process.env.NoDefaultCurrentDirectoryInExePath;
  process.chdir(planted);
  const ranLines = () => { try { return readFileSync(ran, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)); } catch { return []; } };
  let info = null;
  const posted = []; // what the app asked of the stand-in server by a POST
  const answering = http.createServer((request, response) => {
    if (request.method === "POST") {
      let text = "";
      request.on("data", (chunk) => { text += chunk; });
      request.on("end", () => {
        posted.push({ url: request.url, host: request.headers.host, origin: request.headers.origin, token: request.headers["x-gallery-token"], type: request.headers["content-type"], body: JSON.parse(text) });
        if (request.url === "/moved") return response.writeHead(302, { location: "/__gallery/workspace/info" }).end();
        if (request.url === "/never") return;
        response.writeHead(request.url === "/odd" ? 200 : 409, { "content-type": "application/json" }).end(request.url === "/odd" ? "not json" : '{"ok":false,"reason":"path","message":"no"}');
      });
      return;
    }
    if (request.url !== "/__gallery/workspace/info" || !info) return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(info));
  });
  try {
    const late = createServer({ node: process.execPath, cli: stand, env: { ...process.env, GALLERY_DATA_DIR: data }, data, launcherFile: path.join(data, "desktop", "gallery-launch.js"), log: (line) => said.push(line), platform: "win32", ready: () => true, cwd: planted });
    let answer = await late.ensure();
    assert.equal(answer.ok, false, `nothing answers: { ok: false } (${JSON.stringify(answer)})`);
    assert.match(answer.message, /did not start/);
    let runs = ranLines();
    assert.deepEqual(runs.map((each) => each.args), [["open", "--no-browser"], ["open", "--no-browser"]], `the system's wscript, then its PowerShell, ran the command (the copies in the working folder never ran): ${said.join(" | ")}`);
    assert.ok(runs.every((each) => path.resolve(each.cwd).toLowerCase() === path.resolve(planted).toLowerCase()), "in the folder given (the user's home, in the app)");
    assert.equal(said.filter((line) => /started through wscript .*no server of the data folder answers/.test(line)).length, 1, "wscript's run judged by what answers after it");
    assert.equal(said.filter((line) => /started through powershell/.test(line)).length, 1, "so PowerShell is tried, whatever wscript's exit code");
    assert.ok(!said.some((line) => /--json/.test(line)), "after ready, no gallery open --json of the app's own (it would start a server with the app's handles)");

    // The data folder's server, judged by its announcement and its answer: another program on that port, or a server of another data
    // folder, is not it (the launcher runs again); the one that answers as the announcement's server of this data folder is, and
    // nothing runs.
    await new Promise((resolve) => answering.listen(0, "127.0.0.1", resolve));
    const port = answering.address().port;
    await fs.writeFile(path.join(data, "server.json"), JSON.stringify({ port, pid: process.pid, token: "the token", home: planted, keeper: 7 }));
    info = { token: "the token", gallery: "0.5.0", server: { pid: process.pid, data: path.join(temporary, "another data folder"), kind: "cli" } };
    answer = await late.ensure();
    assert.equal(answer.ok, false, "a server of another data folder on the announced port is not this app's");
    assert.equal(ranLines().length, 4, "…so the launcher ran again");
    info = { token: "another token", gallery: "0.5.0", server: { pid: process.pid, data: data.toUpperCase(), kind: "cli" } };
    assert.equal((await late.ensure()).ok, false, "another server's token: not the announced one");
    info = { token: "the token", gallery: "0.5.0", server: { pid: process.pid, data: data.toUpperCase(), kind: "cli" } };
    const runsBefore = ranLines().length;
    answer = await late.ensure();
    assert.deepEqual({ ok: answer.ok, address: answer.address, pid: answer.pid, keeper: answer.keeper, version: answer.version, started: answer.started }, { ok: true, address: `http://127.0.0.1:${port}/`, pid: process.pid, keeper: 7, version: "0.5.0", started: false }, "the data folder's server (its name in either case)");
    assert.equal(ranLines().length, runsBefore, "…found: nothing run (restartServer on a running server starts no process)");
    assert.equal(late.origin(), `http://127.0.0.1:${port}`);
    // ask (0.5.4: a file opened by the server itself): a POST of that server, as its announcement and its own answer name it, its token
    // given to it alone; none found, another's token, a redirect, no answer in time: null, and nothing sent where none is verified.
    assert.deepEqual(await late.ask("/__gallery/workspace/open-file", { path: "C:\\a.md" }), { status: 409, answer: { ok: false, reason: "path", message: "no" } });
    assert.deepEqual(posted, [{ url: "/__gallery/workspace/open-file", host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, token: "the token", type: "application/json", body: { path: "C:\\a.md" } }]);
    assert.deepEqual(await late.ask("/odd", {}), { status: 200, answer: null }, "an answer that is no JSON");
    assert.equal(await late.ask("/moved", {}), null, "a redirect is not followed");
    assert.equal(await late.ask("/never", {}, { timeout: 100 }), null, "no answer in time");
    assert.ok(!said.some((line) => line.includes("the token")), "the token is never logged");
    posted.length = 0;
    info = { ...info, token: "another token" };
    assert.equal(await late.found(), null);
    assert.equal(await late.ask("/__gallery/workspace/open-file", {}), null, "the last look found none: nobody asked");
    assert.deepEqual(posted, []);
    info = { ...info, token: "the token" };
    await fs.writeFile(path.join(data, "server.json"), JSON.stringify({ port, pid: process.pid, token: "the token", home: planted, protocol: SERVICE_PROTOCOL + 1 }));
    assert.equal((await late.ensure()).reason, "protocol");
    assert.equal(ranLines().length, runsBefore, "no second service on a protocol mismatch");

    // Warm starts need all the same identity checks as the CLI, including the
    // home. A different package version must still go through the CLI's upgrade path.
    const early = createServer({ node: process.execPath, cli: stand, env: { GALLERY_DATA_DIR: data }, data, launcherFile: path.join(data, "desktop", "gallery-launch.js"), log: (line) => said.push(line), platform: "win32", ready: () => false, cwd: planted });
    const live = { port, pid: process.pid, token: "the token", home: planted, protocol: SERVICE_PROTOCOL, version: "0.5.0", kind: "cli", keeper: 7 };
    await fs.writeFile(path.join(data, "server.json"), JSON.stringify(live));
    await fs.writeFile(path.join(data, "last-port"), String(port));
    info.server.home = planted;
    answer = await early.initial("0.5.0");
    assert.equal(answer.started, false);
    assert.equal(answer.keeper, 7);
    assert.equal(early.origin(), `http://127.0.0.1:${port}`);
    assert.equal(ranLines().length, runsBefore, "no redundant CLI process");
    assert.equal((await early.initial("0.6.0")).ok, false);
    assert.deepEqual(ranLines().at(-1).args, ["open", "--no-browser", "--json"], "the CLI decides upgrades");
    const asked = ranLines().length;
    info.gallery = "0.4.9";
    assert.equal(await early.found(1500, live, true), null, "the live version must match the announcement");
    info.gallery = "0.5.0";
    info.server.kind = "development";
    assert.equal(await early.found(1500, live, true), null, "different service kind");
    info.server.kind = "cli";
    info.server.sandbox = true;
    assert.equal(await early.found(1500, live, true), null, "no sandbox shortcut");
    delete info.server.sandbox;
    info.server.home = temporary;
    assert.equal((await early.initial("0.5.0")).ok, false, "different home");
    assert.deepEqual(ranLines().slice(asked).map((line) => line.args), [["open", "--no-browser"], ["open", "--no-browser"]], "after an await only the clean launchers may start a server");
  } finally {
    process.chdir(before.cwd);
    if (before.flag !== undefined) process.env.NoDefaultCurrentDirectoryInExePath = before.flag;
    answering.close();
  }
}

// ---------- the log ----------

// Its size looked at again after each 256 KB written, not only at the start: a page refused again and again cannot grow it unbounded.
const logFile = path.join(temporary, "logs", "desktop.log");
const log = createLog(logFile, { limit: 4096, lookAgain: 1024 });
for (let index = 0; index < 400; index += 1) log(`line ${index} ${"x".repeat(60)}`);
const sizes = [(await fs.stat(logFile)).size, (await fs.stat(`${logFile}.1`)).size];
assert.ok(sizes[0] <= 4096 + 1024 + 200 && sizes[1] <= 4096 + 1024 + 200, `the log and the one before stay near the limit (${sizes.join(", ")})`);
let now = 0;
const lines = [];
const refused = quiet((line) => lines.push(line), { most: 3, ms: 1000, clock: () => now });
for (let index = 0; index < 10; index += 1) refused(`refused ${index}`);
now += 1000;
refused("refused again");
assert.deepEqual(lines, ["refused 0", "refused 1", "refused 2", "security: 7 more refusals not logged", "refused again"], "a refusal asked again and again: a few lines and a count");
rmSync(path.join(temporary, "logs"), { recursive: true, force: true });

// The address a page may give the app to show in a window (0.5.2: galleryDesktop.openWindow, toMainWindow; rules.cjs workbenchAddress):
// the workbench's own on the server, nothing else.
{
  const origin = "http://127.0.0.1:12660";
  const ok = (address, label) => {
    const answer = rules.workbenchAddress(address, origin);
    assert.equal(answer.ok, true, `${label}: ${answer.why}`);
    return answer.address;
  };
  const refused = (address, why, label = address) => {
    const answer = rules.workbenchAddress(address, origin);
    assert.equal(answer.ok, false, `${label}: refused`);
    assert.match(answer.why, why, `${label}: ${answer.why}`);
  };
  assert.equal(ok(`${origin}/`, "the workbench"), `${origin}/`);
  assert.equal(ok(`${origin}/#周报-abcdefgh`, "a document's #…"), `${origin}/#%E5%91%A8%E6%8A%A5-abcdefgh`, "written as the URL parser writes it");
  assert.equal(ok(`${origin}/?handoff=ABCDEFGHIJKLMNOP#~fp-${"a".repeat(26)}/${"b".repeat(26)}`, "a tab handed over"), `${origin}/?handoff=ABCDEFGHIJKLMNOP#~fp-${"a".repeat(26)}/${"b".repeat(26)}`);
  assert.equal(ok(`${origin}`, "no path: /"), `${origin}/`);
  refused("http://127.0.0.1:12661/", /not the server's/, "another port");
  refused("http://localhost:12660/", /not the server's/, "another name for it");
  refused("https://github.com/Heycys/gallery", /not the server's/, "another site");
  refused("file:///C:/Windows/win.ini", /not the server's/, "a file");
  refused("javascript:alert(1)", /not the server's/, "javascript:");
  refused("data:text/html,x", /not the server's/, "data:");
  refused("about:blank", /not the server's/, "about:blank");
  refused(`${origin}/__gallery/edit/file/x/report.html`, /not the workbench's path/, "a document's own file");
  refused(`${origin}/__gallery/workspace/info`, /not the workbench's path/, "a route of the server's");
  refused(`${origin}/index.html`, /not the workbench's path/, "another page of the server's");
  refused(`${origin}//`, /not the workbench's path/, "//");
  refused(`http://user:pass@127.0.0.1:12660/`, /user or password/, "a user and password");
  refused(`${origin}/#a\nb`, /control characters/, "a newline");
  refused(`${origin}/#a\u0000b`, /control characters/, "a NUL");
  refused(`\t${origin}/`, /control characters/, "a tab before it");
  refused(`${origin}/#${"x".repeat(rules.MOST_ADDRESS)}`, /longer than 8192/, "longer than 8192 characters");
  assert.equal(rules.MOST_ADDRESS, 8192);
  assert.equal(ok(`${origin}/#${"x".repeat(rules.MOST_ADDRESS - origin.length - 2)}`, "8192 characters").length, rules.MOST_ADDRESS);
  refused("not an address", /not an address/);
  for (const value of [null, undefined, 42, {}, ""]) refused(value, /no address/, `no address: ${JSON.stringify(value)}`);
  for (const server of [null, "", undefined]) assert.equal(rules.workbenchAddress(`${origin}/`, server).ok, false, `no server (${server}): nothing`);
}

console.log("desktop-paths: ok");
