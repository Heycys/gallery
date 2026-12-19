import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { MEDIA_DIR } from "../../fixtures/media/index.mjs";
import { wavOf } from "../../fixtures/media/build.mjs";

// The player of a sound and of a video (the media plan's P6; docs/workbench.md "File views", "Media"), in the real browser told it is the
// desktop app's window (`window.galleryDesktop`, as scenarios/file-view.mjs does, so that its tabs show), with the server started with
// GALLERY_TEST_STREAMS (the answers it sends as it reads, counted: src/server/projects.mjs). Real samples (tests/fixtures/media), never
// `canPlayType`:
// mediaPlayer: a folder of an MP4, a WebM, an MP3, a WAV (each: its view, the native player (controls, no download, preload metadata, not
// started by itself), its bytes the entry-file route's pinned to the version (v=), played: `currentTime` runs on), the video centred on black
// filling the area and the sound a card (its name, its facts with the length read, the bar the card's width, 640 at most), a long WAV sought to
// near its end (the range answered 206 from there, `seeked`), a video with no picture (the sound card with a sentence), a video whose codec
// cannot be played and a file that is no video (the file view's two troubles), a sound open and left (another tab shown): the player gone and
// the server's answers in flight none; the tab closed: the same; two panes folded: the one hidden pauses, the other plays on.
// mediaPlayerSwap: the sound open and playing replaced on the disk: 文件已更新 and 重新载入 on the workbench's toast at the bottom, standing
// (never the codec trouble, nothing over the player), the time kept (the new one shorter than it: held at its end) and playing on; one
// not yet read replaced: taken without asking.
// GALLERY_TEST_SHOTS=<folder>: pictures (light and dark, 1280×800, 2x) of a sound, a sound playing, a video, a video playing, a video
// with no picture, the codec trouble, the update notice.

const WINDOWS_BUTTONS = 137;

async function fakeDesktop(t) {
  await t.page.evaluateOnNewDocument((buttons) => {
    window.galleryDesktop = { titleBar: "overlay", platform: "win32", setTitleBar() {}, onCommand() { return () => {}; } };
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - buttons, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
    const mark = () => {
      document.documentElement.style.setProperty("--frame-left", "0px");
      document.documentElement.style.setProperty("--frame-right", `${buttons}px`);
    };
    if (document.documentElement) mark();
    else new MutationObserver((_, observer) => { if (document.documentElement) { mark(); observer.disconnect(); } }).observe(document, { childList: true });
  }, WINDOWS_BUTTONS);
}

const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const fixture = (relative) => fs.readFile(path.join(MEDIA_DIR, ...relative.split("/")));

// The answers of the server sending a file as it is read right now (GALLERY_TEST_STREAMS: src/server/projects.mjs).
const streams = (port) => new Promise((resolve) => {
  const request = http.get({ host: "127.0.0.1", port, path: "/__gallery/test/streams", headers: { Host: `127.0.0.1:${port}` } }, (response) => {
    let text = "";
    response.on("data", (chunk) => { text += chunk; });
    response.on("end", () => {
      try {
        resolve(JSON.parse(text).streams);
      } catch {
        resolve(null);
      }
    });
  });
  request.on("error", () => resolve(null));
});

// Waits for the server to be sending at least `least` answers as it reads them.
async function sending(t, least) {
  for (const end = Date.now() + 4000; Date.now() < end; await t.sleep(100)) if ((await streams(t.port)) >= least) return true;
  return false;
}
// The 412 of a version replaced while its bytes were asked (docs/folders.md "Previews") is the only error the page says here.
const only412 = (errors) => errors.every((text) => text.includes("status of 412"));

async function setup(t, { openHome, waitFor, workbenchPost }, files) {
  await fakeDesktop(t);
  await t.restart({ env: { GALLERY_TEST_STREAMS: "1" } });
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: process.env.GALLERY_TEST_SHOTS ? 2 : 1 });
  const root = path.join(t.root, "media-player");
  await write(path.join(root, "README.md"), "# 说明\n\n一个放着声音和视频的文件夹。\n");
  for (const [relative, bytes] of Object.entries(files)) await write(path.join(root, ...relative.split("/")), await bytes);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder");
  await openHome(t);
  const section = `.section[data-folder="${folder.id}"]`;
  const has = (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);
  t.check(await waitFor(t, () => has(`${section} .row.folder-doc[data-path="README.md"]`), 15000), "the folder's rows");
  // intent: "new" opens it in a tab of its own (the tab before it left behind), as the quick open's Ctrl+Enter does
  const open = async (relative, intent = "replace") => {
    await t.page.evaluate(async (id, rel, intent) => (await import("/src/workbench/app/state/navigation.ts")).openFileInfo(id, rel, { intent }), folder.id, relative, intent);
    return waitFor(t, () => has(`.report-pane .file-view[data-file="${relative}"]`), 10000);
  };
  return { folder, root, has, open, slug: (relative) => `~${folder.id}/${relative}` };
}

// The player of the file open in a pane: `.file-view-media`'s <audio> or <video>.
// Started the way a reader starts it: a click on the page where it will not move the player (the video itself, which a click plays; the
// sound's card's name), which is what lets the page play, then play().
async function startPlayer(t, selector) {
  const spot = await t.page.evaluate((selector) => {
    const node = document.querySelector(selector);
    const rect = (node.localName === "video" ? node : node.closest(".media-card").querySelector(".media-card-name")).getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + Math.min(rect.height / 2, node.localName === "video" ? rect.height / 3 : 12) };
  }, selector);
  await t.page.mouse.click(spot.x, spot.y);
  await t.page.evaluate((selector) => document.querySelector(selector).play().catch(() => {}), selector);
}
const PLAYER = (relative) => `.report-pane .file-view[data-file="${relative}"] .file-view-media :is(audio, video)`;
const stateOf = (t, selector) => t.page.evaluate((selector) => {
  const node = document.querySelector(selector);
  return node ? { tag: node.localName, paused: node.paused, time: node.currentTime, duration: node.duration, ended: node.ended, ready: node.readyState, error: node.error?.code ?? null, src: node.getAttribute("src") ?? "", autoplay: node.autoplay, controls: node.controls, preload: node.preload, list: node.getAttribute("controlslist") ?? "", width: node.videoWidth ?? 0 } : null;
}, selector);

export async function mediaPlayer(t, helpers) {
  const { openHome, waitFor } = helpers;
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  const long = wavOf({ seconds: 330, rate: 16000, hz: 330 });
  const made = await setup(t, helpers, {
    "clip.mp4": fixture("video/h264-aac-faststart.mp4"),
    "clip.webm": fixture("video/vp9-opus.webm"),
    "tone.mp3": fixture("audio/tone.mp3"),
    "tone.wav": fixture("audio/tone.wav"),
    "long.wav": long,
    "long2.wav": wavOf({ seconds: 330, rate: 16000, hz: 275 }),
    "mid.wav": wavOf({ seconds: 90, rate: 16000, hz: 220 }),
    "no-picture.mp4": fixture("video/mpeg4-aac.mp4"),
    "no-codec.mp4": fixture("video/truncated.mp4"),
    "fake.mp4": "<!doctype html><title>not a video</title><p>nothing to play</p>\n",
  });
  const { open, has } = made;
  const { page } = t;
  t.check(Boolean(long.length > 10 * 1024 * 1024), "a WAV past 10 MB made", String(long.length));

  const shoot = (name) => shotOf(t, shots, name, waitFor);
  const start = (selector) => startPlayer(t, selector);
  const advances = async (selector, label) => {
    const from = (await stateOf(t, selector))?.time ?? 0;
    const ok = await waitFor(t, async () => { const now = await stateOf(t, selector); return Boolean(now && !now.paused && now.time > from + 0.3); }, 10000);
    t.check(ok, `${label}: played, its time run on`, JSON.stringify(await stateOf(t, selector)));
  };
  const seen = [];
  const heard = (response) => { if (response.url().includes("/folder/entry-file")) seen.push({ file: decodeURIComponent(/path=([^&]*)/.exec(response.url())?.[1] ?? ""), status: response.status(), range: response.headers()["content-range"] ?? null, type: response.headers()["content-type"] ?? "" }); };
  page.on("response", heard);
  try {
    // ---- a video: its view, its player, played
    for (const [relative, type] of [["clip.mp4", "video/mp4"], ["clip.webm", "video/webm"]]) {
      t.check(await open(relative), `${relative} opened: its file view`);
      t.check(await waitFor(t, () => has(`.report-pane .file-view[data-file="${relative}"] .file-view-media[data-kind="video"][data-ready]`), 15000), `${relative}: its player read its length`, JSON.stringify(await stateOf(t, PLAYER(relative))));
      await t.sleep(900);
      const idle = await stateOf(t, PLAYER(relative));
      t.check(idle?.tag === "video" && idle.controls && idle.preload === "metadata" && idle.list.includes("nodownload") && !idle.autoplay, `${relative}: a native video player (controls, preload metadata, no download)`, JSON.stringify(idle));
      t.check(idle?.paused === true && idle.time === 0 && idle.width === 320 && idle.duration > 2.5 && idle.duration < 3.5, `${relative}: not started by itself, 320 wide, 3 seconds`, JSON.stringify(idle));
      t.check(/\/__gallery\/folder\/entry-file\?/.test(idle?.src ?? "") && /[?&]v=[0-9a-f]{12}(&|$)/.test(idle?.src ?? ""), `${relative}: its bytes the entry-file route's, pinned to its version`, idle?.src);
      const look = await page.evaluate((selector) => {
        const node = document.querySelector(selector);
        const area = node.closest(".file-view-body").getBoundingClientRect();
        const box = node.getBoundingClientRect();
        return { area: { left: area.left, top: area.top, width: area.width, height: area.height }, box: { left: box.left, top: box.top, width: box.width, height: box.height }, back: getComputedStyle(node.closest(".file-view-media")).backgroundColor, layout: node.closest(".file-view-media").dataset.layout, pip: node.disablePictureInPicture };
      }, PLAYER(relative));
      t.check(look.layout === "picture" && look.back === "rgb(0, 0, 0)" && Math.abs(look.box.width - look.area.width) < 1.5 && Math.abs(look.box.height - look.area.height) < 1.5 && look.pip, `${relative}: the video fills the area on black, no picture in picture`, JSON.stringify(look));
      if (relative === "clip.mp4") await shoot("video");
      await start(PLAYER(relative));
      await advances(PLAYER(relative), relative);
      if (relative === "clip.mp4") await shoot("video-playing");
      await page.evaluate((selector) => document.querySelector(selector).pause(), PLAYER(relative));
    }
    const entryAsked = seen.filter((each) => /^clip\.(mp4|webm)$/.test(each.file));
    t.check(entryAsked.length > 0 && entryAsked.every((each) => each.status === 200 || each.status === 206), "the videos' bytes asked of entry-file and answered (200, 206)", JSON.stringify(entryAsked));
    t.check(entryAsked.some((each) => each.type === "video/mp4") && entryAsked.some((each) => each.type === "video/webm"), "…each as its own media type", JSON.stringify(entryAsked));

    // ---- a sound: the card, its facts, played
    for (const relative of ["tone.mp3", "tone.wav"]) {
      t.check(await open(relative), `${relative} opened: its file view`);
      t.check(await waitFor(t, () => has(`.report-pane .file-view[data-file="${relative}"] .file-view-media[data-kind="audio"][data-ready]`), 15000), `${relative}: its player read its length`, JSON.stringify(await stateOf(t, PLAYER(relative))));
      await t.sleep(900);
      const idle = await stateOf(t, PLAYER(relative));
      t.check(idle?.tag === "audio" && idle.controls && idle.preload === "metadata" && idle.list.includes("nodownload") && !idle.autoplay && idle.paused && idle.time === 0 && idle.duration > 1.5 && idle.duration < 2.5, `${relative}: a native audio player, not started by itself`, JSON.stringify(idle));
      const card = await page.evaluate((selector) => {
        const node = document.querySelector(selector);
        const card = node.closest(".media-card");
        const area = node.closest(".file-view-body").getBoundingClientRect();
        const box = card.getBoundingClientRect();
        const bar = node.getBoundingClientRect();
        return { name: card.querySelector(".media-card-name")?.textContent ?? "", facts: card.querySelector(".media-card-facts")?.textContent ?? "", said: card.querySelector(".media-card-said")?.textContent ?? null, width: Math.round(box.width), bar: Math.round(bar.width), left: Math.round(box.left - area.left), right: Math.round(area.right - box.right), icon: Boolean(card.querySelector(".media-card-icon svg")) };
      }, PLAYER(relative));
      t.check(card.name === relative && /^(MP3|WAV) · 0:0[12] · \d/.test(card.facts) && card.said === null && card.icon, `${relative}: the card's name and facts (the length read)`, JSON.stringify(card));
      t.check(card.width <= 640 && card.width >= 560 && Math.abs(card.bar - card.width) <= 1 && Math.abs(card.left - card.right) <= 1, `${relative}: the bar the card's width (640 at most), the card centred`, JSON.stringify(card));
      if (relative === "tone.mp3") await shoot("audio");
      await start(PLAYER(relative));
      await advances(PLAYER(relative), relative);
      if (relative === "tone.mp3") await shoot("audio-playing");
      await page.evaluate((selector) => document.querySelector(selector).pause(), PLAYER(relative));
    }

    // ---- a long sound: sought near its end, the range read from there
    t.check(await open("long.wav"), "long.wav opened");
    t.check(await waitFor(t, () => has('.report-pane .file-view[data-file="long.wav"] .file-view-media[data-ready]'), 15000), "long.wav: its length read");
    const longState = await stateOf(t, PLAYER("long.wav"));
    t.check(Math.abs(longState.duration - 330) < 1, "…330 seconds", JSON.stringify(longState));
    seen.length = 0;
    let left = null;
    const sought = await page.evaluate(async (selector, to) => {
      const node = document.querySelector(selector);
      const done = new Promise((resolve) => { node.addEventListener("seeked", () => resolve(true), { once: true }); setTimeout(() => resolve(false), 15000); });
      node.currentTime = to;
      const heard = await done;
      return { heard, at: node.currentTime, error: node.error?.code ?? null, seekable: node.seekable.length ? node.seekable.end(node.seekable.length - 1) : 0 };
    }, PLAYER("long.wav"), 320);
    t.check(sought.heard && Math.abs(sought.at - 320) < 0.5 && sought.error === null && sought.seekable > 329, "sought to 320 s: seeked, there, all of it seekable", JSON.stringify(sought));
    const far = seen.filter((each) => each.file === "long.wav" && each.status === 206 && Number(/^bytes (\d+)-/.exec(each.range ?? "")?.[1] ?? 0) > 9 * 1024 * 1024);
    t.check(far.length >= 1, "what it asked from that far in: answered 206 from there", JSON.stringify(seen));
    await start(PLAYER("long.wav"));
    await advances(PLAYER("long.wav"), "long.wav from near its end");
    // ---- a sound playing in a tab left behind (another tab shown): the player gone, the stream closed; the tab closed as it plays: the same
    const idle = async () => {
      let count = null;
      for (const stop = Date.now() + 8000; Date.now() < stop; await t.sleep(100)) {
        count = await streams(t.port);
        if (count === 0) break;
      }
      return count;
    };
    const noPlayer = () => waitFor(t, () => page.evaluate(() => !document.querySelector(".file-view-media") && document.querySelectorAll("audio, video").length === 0), 8000);
    t.check(await open("fake.mp4"), "another file shown in its place");
    t.check(await noPlayer(), "…long.wav's player is gone");
    t.check((await idle()) === 0, "…nothing of it sent any more (the answers in flight none)");
    t.check(await open("long2.wav", "new"), "long2.wav opened in a tab of its own");
    t.check(await waitFor(t, () => page.evaluate(() => document.querySelectorAll(".topbar .doc-tab").length === 2), 5000), "…two tabs");
    t.check(await waitFor(t, () => has('.report-pane .file-view[data-file="long2.wav"] .file-view-media[data-ready]'), 15000), "…its length read");
    await start(PLAYER("long2.wav"));
    await advances(PLAYER("long2.wav"), "long2.wav");
    t.check(await sending(t, 1), "the server is sending it as the player reads (answers in flight: GALLERY_TEST_STREAMS)", String(await streams(t.port)));
    // (the page keeps the element: it is released by the view, not by the browser's throwing it away)
    await page.evaluate((selector) => { (window.__kept ??= []).push(document.querySelector(selector)); }, PLAYER("long2.wav"));
    await page.click(".topbar .doc-tab:not(.active)");
    t.check(await noPlayer(), "the other tab shown: the player is gone");
    left = await idle();
    t.check(left === 0, "…the answers in flight none", String(left));
    await page.click(".topbar .doc-tab:not(.active)");
    t.check(await waitFor(t, () => has('.report-pane .file-view[data-file="long2.wav"] .file-view-media[data-ready]'), 15000), "back to long2.wav's tab: its player made again, its length read");
    t.check((await stateOf(t, PLAYER("long2.wav")))?.paused === true, "…not started");
    await start(PLAYER("long2.wav"));
    await advances(PLAYER("long2.wav"), "long2.wav again");
    await page.evaluate((selector) => { (window.__kept ??= []).push(document.querySelector(selector)); }, PLAYER("long2.wav"));
    await page.click(".topbar .doc-tab.active .doc-tab-close");
    t.check(await noPlayer(), "the tab closed as it plays: the player is gone");
    left = await idle();
    t.check(left === 0, "…the answers in flight none", String(left));

    // ---- a video with no picture: the sound's card with its sentence, played
    t.check(await open("no-picture.mp4"), "no-picture.mp4 opened");
    t.check(await waitFor(t, () => has('.report-pane .file-view[data-file="no-picture.mp4"] .file-view-media[data-silent][data-ready]'), 15000), "a video Chrome has no picture for: the sound's card, its sentence", JSON.stringify(await stateOf(t, PLAYER("no-picture.mp4"))));
    const silent = await page.evaluate((selector) => {
      const node = document.querySelector(selector);
      const card = node.closest(".media-card");
      return { tag: node.localName, said: card?.querySelector(".media-card-said")?.textContent ?? null, layout: node.closest(".file-view-media")?.dataset.layout, icon: card?.querySelector(".media-card-icon svg")?.outerHTML.length > 0, videos: document.querySelectorAll("video").length };
    }, PLAYER("no-picture.mp4"));
    t.check(silent.tag === "audio" && silent.layout === "sound" && silent.said === "没有可显示的画面（可能只有声音，或画面的编码这里放不了）" && silent.videos === 0, "…the card, 没有可显示的画面（可能只有声音，或画面的编码这里放不了）", JSON.stringify(silent));
    await shoot("video-no-picture");
    await start(PLAYER("no-picture.mp4"));
    await advances(PLAYER("no-picture.mp4"), "no-picture.mp4's sound");
    await page.evaluate((selector) => document.querySelector(selector).pause(), PLAYER("no-picture.mp4"));

    // ---- the troubles: a codec that cannot be played, a file that is no video
    t.check(await open("no-codec.mp4"), "no-codec.mp4 opened");
    t.check(await waitFor(t, () => has('.file-view[data-file="no-codec.mp4"] .file-trouble[data-trouble="codec"]'), 15000), "a video that cannot be played: the codec trouble", JSON.stringify(await stateOf(t, PLAYER("no-codec.mp4"))));
    const codec = await page.evaluate(() => ({ said: document.querySelector(".file-trouble .file-info-said")?.textContent ?? "", buttons: [...document.querySelectorAll(".file-trouble .file-info-actions button")].map((node) => node.textContent), players: document.querySelectorAll("audio, video").length }));
    t.check(codec.said === "这个文件的编码这里放不了" && JSON.stringify(codec.buttons) === JSON.stringify(["用默认程序打开", "在文件夹中显示"]) && codec.players === 0, "…这个文件的编码这里放不了, 用默认程序打开, 在文件夹中显示, no player left", JSON.stringify(codec));
    await shoot("codec");
    t.check(await open("fake.mp4"), "fake.mp4 opened");
    t.check(await waitFor(t, () => has('.file-view[data-file="fake.mp4"] .file-trouble[data-trouble="broken"]'), 10000), "a file that is no video: unreadable");
    t.check((await page.evaluate(() => document.querySelector(".file-trouble .file-info-said")?.textContent ?? "")).includes("读不出来"), "…said so");

    // ---- two panes, folded: the one hidden pauses
    t.check(await open("mid.wav"), "mid.wav opened for the panes");
    t.check(await waitFor(t, () => has('.report-pane .file-view[data-file="mid.wav"] .file-view-media[data-ready]'), 15000), "…its player ready");
    const side = await page.evaluate(async (slug) => (await import("/src/workbench/app/state/splitNav.ts")).openToSide({ kind: "file", slug }), made.slug("long.wav"));
    t.check(side, "long.wav opened beside it");
    t.check(await waitFor(t, () => page.evaluate(() => document.querySelectorAll(".report-pane .file-view-media audio").length === 2 && [...document.querySelectorAll(".report-pane .file-view-media audio")].every((node) => node.readyState >= 1)), 15000), "two panes, each its player");
    for (const relative of ["mid.wav", "long.wav"]) {
      await start(PLAYER(relative));
      await advances(PLAYER(relative), `${relative} in its pane`);
    }
    await page.setViewport({ width: 900, height: 800, deviceScaleFactor: shots ? 2 : 1 });
    t.check(await waitFor(t, () => page.evaluate(() => Boolean(document.querySelector(".report-pane[inert]"))), 8000), "the window narrowed: one pane folded away");
    const folded = await page.evaluate(() => [...document.querySelectorAll(".report-pane")].map((pane) => ({ hidden: pane.hasAttribute("inert"), file: pane.querySelector(".file-view")?.dataset.file ?? null, paused: pane.querySelector("audio")?.paused ?? null })));
    const hiddenPane = folded.find((each) => each.hidden);
    const shownPane = folded.find((each) => !each.hidden);
    t.check(hiddenPane?.paused === true && shownPane?.paused === false, "the hidden pane's sound paused, the shown one's plays on", JSON.stringify(folded));
    await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: shots ? 2 : 1 });
  } finally {
    page.off("response", heard);
  }
  const errors = t.takeErrors();
  t.check(only412(errors), "no error on the page but a version asked after it was replaced (412)", JSON.stringify(errors));
}

export async function mediaPlayerSwap(t, helpers) {
  const { waitFor } = helpers;
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  const made = await setup(t, helpers, { "song.wav": wavOf({ seconds: 330, rate: 16000, hz: 440 }), "first.wav": wavOf({ seconds: 90, rate: 16000, hz: 330 }) });
  const { open, has, root } = made;
  // 文件已更新 · 重新载入: the workbench's toast, standing (components/Toast.tsx standToast)
  const NOTICE = ".toast.show[data-standing]";
  const { page } = t;
  const player = PLAYER("song.wav");
  const start = (selector) => startPlayer(t, selector);
  t.check(await open("song.wav"), "song.wav opened");
  t.check(await waitFor(t, () => has('.report-pane .file-view[data-file="song.wav"] .file-view-media[data-ready]'), 15000), "…its player ready");
  const sought = await page.evaluate(async (selector, to) => {
    const node = document.querySelector(selector);
    const done = new Promise((resolve) => { node.addEventListener("seeked", () => resolve(true), { once: true }); setTimeout(() => resolve(false), 15000); });
    node.currentTime = to;
    return { heard: await done, at: node.currentTime };
  }, player, 40);
  t.check(sought.heard && Math.abs(sought.at - 40) < 0.5, "sought to 40 s", JSON.stringify(sought));
  await start(player);
  t.check(await waitFor(t, async () => { const now = await stateOf(t, player); return Boolean(now && !now.paused && now.time > 40.3); }, 10000), "…playing from there");
  const stamp = await page.evaluate((selector) => /v=([0-9a-f]{12})/.exec(document.querySelector(selector).getAttribute("src"))?.[1] ?? "", player);

  // Replaced on the disk (a shorter one, another tone): the notice, never the codec trouble; the player the old one still.
  t.takeErrors();
  await fs.writeFile(path.join(root, "song.wav"), wavOf({ seconds: 300, rate: 16000, hz: 660 }));
  t.check(await waitFor(t, async () => (await has(`.report-pane .file-view[data-file="song.wav"] .file-view-media[data-changed]`)) && (await has(NOTICE)), 15000), "replaced on the disk: 文件已更新 is said");
  const notice = await page.evaluate(async (selector) => {
    const node = document.querySelector(selector);
    // it rises 10 px as it shows (.18 s): measured where it ends
    for (let frames = 0; frames < 60 && node && getComputedStyle(node).transform !== "none"; frames++) await new Promise((resolve) => requestAnimationFrame(resolve));
    const button = node?.querySelector("button");
    const box = node?.getBoundingClientRect();
    return { said: node?.querySelector("span")?.textContent ?? "", button: button?.textContent ?? "", bordered: button ? parseFloat(getComputedStyle(button).borderTopWidth) > 0 || getComputedStyle(button).boxShadow !== "none" : null, trouble: Boolean(document.querySelector(".file-trouble")), over: Boolean(document.querySelector(".file-view-media .media-update")), bottom: box ? Math.round(innerHeight - box.bottom) : null, middle: box ? Math.round(box.left + box.width / 2 - innerWidth / 2) : null };
  }, NOTICE);
  t.check(notice.said === "文件已更新" && notice.button === "重新载入" && notice.bordered === false && !notice.trouble, "…文件已更新 with 重新载入 (no border), no codec trouble", JSON.stringify(notice));
  t.check(!notice.over && notice.bottom === 24 && Math.abs(notice.middle) <= 2, "…on the workbench's toast at the bottom, in the middle of the window, nothing over the player", JSON.stringify(notice));
  await shotOf(t, shots, "update");
  // The old one keeps its address until it is pressed.
  t.check(await page.evaluate((selector, was) => document.querySelector(selector)?.getAttribute("src")?.includes(`v=${was}`) ?? false, player, stamp), "…the player still on the version it had, until pressed");
  await page.evaluate((selector) => [...document.querySelectorAll(`${selector} button`)].find((node) => node.textContent === "重新载入")?.click(), NOTICE);
  t.check(await waitFor(t, () => has('.report-pane .file-view[data-file="song.wav"] .file-view-media[data-ready]:not([data-changed])'), 15000), "重新载入: the new version read");
  const after = await stateOf(t, player);
  t.check(after && !after.src.includes(`v=${stamp}`) && Math.abs(after.duration - 300) < 1, "…its address the new version's, 300 seconds long", JSON.stringify(after));
  t.check(await waitFor(t, async () => { const now = await stateOf(t, player); return Boolean(now && !now.paused && now.time > 40.3 && now.time < 60); }, 10000), "…back at about 40 s, playing on", JSON.stringify(await stateOf(t, player)));
  t.check(!(await has(NOTICE)), "…the notice gone");

  // Replaced by one shorter than the time it was at: held at its end (never past the new length). Before it is pressed, the old player is
  // made to ask for bytes it has not got (the version it holds, pinned: the server answers 412): its error is the replaced version's, not a
  // codec's (the file view's trouble), the notice stays.
  await page.evaluate((selector) => document.querySelector(selector).pause(), player);
  const seek = await page.evaluate(async (selector, to) => {
    const node = document.querySelector(selector);
    const done = new Promise((resolve) => { node.addEventListener("seeked", () => resolve(true), { once: true }); setTimeout(() => resolve(false), 15000); });
    node.currentTime = to;
    return { heard: await done, at: node.currentTime };
  }, player, 90);
  t.check(seek.heard && Math.abs(seek.at - 90) < 0.5, "paused at 90 s");
  await fs.writeFile(path.join(root, "song.wav"), wavOf({ seconds: 20, rate: 16000, hz: 550 }));
  t.check(await waitFor(t, async () => (await has(".file-view-media[data-changed]")) && (await has(NOTICE)), 15000), "replaced by one of 20 s: the notice again");
  const asked = await page.evaluate(async (selector) => {
    const node = document.querySelector(selector);
    node.currentTime = 200;
    for (const end = Date.now() + 10000; Date.now() < end && !node.error; await new Promise((resolve) => setTimeout(resolve, 100)));
    return { error: node.error?.code ?? null };
  }, player);
  await t.sleep(600);
  t.check(asked.error !== null && !(await has(".file-trouble")) && (await has(".file-view-media[data-changed]")) && (await has(NOTICE)), "the old player asked for bytes it never got: its error (the version replaced) is no codec trouble, the notice stays", JSON.stringify(asked));
  const refused = t.takeErrors();
  t.check(refused.length > 0 && only412(refused), "…what the page says of it: the 412 of the version asked after it was replaced", JSON.stringify(refused));
  await page.evaluate((selector) => [...document.querySelectorAll(`${selector} button`)].find((node) => node.textContent === "重新载入")?.click(), NOTICE);
  t.check(await waitFor(t, () => has('.file-view-media[data-ready]:not([data-changed])'), 15000), "…reloaded");
  const clamped = await stateOf(t, player);
  t.check(clamped && Math.abs(clamped.duration - 20) < 1 && clamped.time <= clamped.duration + 0.01 && clamped.time > 15 && clamped.paused, "…the time held within the new length (it was paused: not started)", JSON.stringify(clamped));

  // A sound whose bytes the player has not got yet (its request held) replaced: the new one taken at once, no notice, no trouble.
  await page.setRequestInterception(true);
  const held = [];
  let holding = true;
  const gate = (request) => {
    if (holding && request.url().includes("entry-file") && request.url().includes("path=first.wav")) held.push(request);
    else request.continue().catch(() => {});
  };
  page.on("request", gate);
  try {
    await page.evaluate(() => {
      window.__noticed = false;
      new MutationObserver(() => { if (document.querySelector(".toast.show[data-standing]")) window.__noticed = true; }).observe(document.body, { childList: true, subtree: true, attributes: true });
    });
    t.check(await open("first.wav"), "first.wav opened");
    t.check(await waitFor(t, () => held.length >= 1, 10000), "its player asked for its bytes (held here)");
    const was = await page.evaluate(() => /v=([0-9a-f]{12})/.exec(document.querySelector(".file-view-media audio")?.getAttribute("src") ?? "")?.[1] ?? "");
    await fs.writeFile(path.join(root, "first.wav"), wavOf({ seconds: 30, rate: 16000, hz: 770 }));
    t.check(await waitFor(t, () => page.evaluate((was) => { const src = document.querySelector(".file-view-media audio")?.getAttribute("src") ?? ""; return /v=[0-9a-f]{12}/.test(src) && !src.includes(`v=${was}`); }, was), 15000), "replaced before its player read anything: the player is on the new version at once", was);
    holding = false;
    for (const request of held) request.continue().catch(() => {});
    t.check(await waitFor(t, async () => {
      const now = await stateOf(t, PLAYER("first.wav"));
      return Boolean(now && now.ready >= 1 && Math.abs(now.duration - 30) < 1);
    }, 15000), "…it reads the new one: 30 seconds", JSON.stringify(await stateOf(t, PLAYER("first.wav"))));
    t.check(!(await page.evaluate(() => window.__noticed)) && !(await has(".file-trouble")), "…the notice never shown, no trouble");
  } finally {
    holding = false;
    page.off("request", gate);
    for (const request of held) request.continue().catch(() => {});
    await page.setRequestInterception(false);
  }
  const errors = t.takeErrors();
  t.check(only412(errors), "no error on the page but a version asked after it was replaced (412)", JSON.stringify(errors));
}

// Pictures (light and dark) of the page as it is, `after-<name>-<scheme>.png` in `shots`.
async function shotOf(t, shots, name, waitFor) {
  if (!shots) return;
  await fs.mkdir(shots, { recursive: true });
  await t.page.mouse.move(1270, 790);
  if (waitFor) await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".toast.show")), 8000);
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(400);
    await t.page.screenshot({ path: path.join(shots, `after-${name}-${scheme}.png`), captureBeyondViewport: false });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
}
