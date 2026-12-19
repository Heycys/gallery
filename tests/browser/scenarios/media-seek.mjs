import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

// A document's sound or video sought (the media plan's P2, docs/folders.md "Sending a file's bytes": every route that sends a file's
// bytes answers a range of them, src/server/file-answer.mjs). embeddedMediaSeek: a Gallery document holding an <audio> of a 10 MB WAV
// of its folder (sent by the media route as a file, a document's own; preload="metadata"): its whole length seekable, sought near its
// end it plays from there (seeked, its time where it was put), what the page asked for a range answered 206 from that far in (never
// the whole from its first byte, as before); the page left, the server sends nothing of it any more (GALLERY_TEST_STREAMS: the
// answers in flight none). The server started again as it was at the end.

// A WAV of `seconds` of a 440 Hz tone, 44.1 kHz, 16-bit, one channel.
function wavOf(seconds) {
  const rate = 44100;
  const samples = rate * seconds;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write("RIFF", 0, "latin1");
  bytes.writeUInt32LE(36 + samples * 2, 4);
  bytes.write("WAVEfmt ", 8, "latin1");
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36, "latin1");
  bytes.writeUInt32LE(samples * 2, 40);
  for (let at = 0; at < samples; at++) bytes.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * at) / rate) * 8000), 44 + at * 2);
  return bytes;
}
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

export const mediaSeekScenarios = {
  async embeddedMediaSeek(t) {
    const { page } = t;
    const SECONDS = 120;
    await fs.mkdir(path.join(t.dir(), "assets"), { recursive: true });
    await fs.writeFile(path.join(t.dir(), "assets", "tone.wav"), wavOf(SECONDS));
    await t.agentEdit((text) => text.replace(/<\/main>(?![\s\S]*<\/main>)/, () => '    <div class="seek-media"><audio class="seek-audio" controls preload="metadata" src="assets/tone.wav"></audio></div>\n  </main>'));
    await t.restart({ env: { GALLERY_TEST_STREAMS: "1" } });
    const seen = [];
    const heard = (response) => {
      if (response.url().includes("tone.wav")) seen.push({ status: response.status(), range: response.headers()["content-range"] ?? null, ranges: response.headers()["accept-ranges"] ?? null });
    };
    page.on("response", heard);
    try {
      await t.open();
      const loaded = await page.evaluate(async () => {
        const audio = document.querySelector(".seek-audio");
        if (!audio) return { none: true };
        if (audio.readyState < 1) {
          await new Promise((resolve) => {
            audio.addEventListener("loadedmetadata", resolve, { once: true });
            audio.addEventListener("error", resolve, { once: true });
            setTimeout(resolve, 15000);
          });
        }
        return { duration: audio.duration, seekable: audio.seekable.length ? audio.seekable.end(audio.seekable.length - 1) : 0, error: audio.error?.code ?? null, src: audio.currentSrc.replace(/^https?:\/\/[^/]+/, "").slice(0, 160) };
      });
      t.check(!loaded.none && loaded.error === null && Math.abs(loaded.duration - SECONDS) < 1 && /\/__gallery\/edit\/file\//.test(loaded.src), "the document's sound: its length read from the media route", JSON.stringify(loaded));
      t.check(Math.abs(loaded.seekable - SECONDS) < 1, "all of it seekable (the route answers ranges)", JSON.stringify({ loaded, seen }));
      const sought = await page.evaluate(async (to) => {
        const audio = document.querySelector(".seek-audio");
        const done = new Promise((resolve) => {
          audio.addEventListener("seeked", () => resolve(true), { once: true });
          setTimeout(() => resolve(false), 15000);
        });
        audio.currentTime = to;
        const heard = await done;
        return { heard, at: audio.currentTime, error: audio.error?.code ?? null };
      }, SECONDS - 10);
      t.check(sought.heard && Math.abs(sought.at - (SECONDS - 10)) < 0.5 && sought.error === null, "sought near its end: seeked, there", JSON.stringify(sought));
      const far = seen.filter((each) => each.status === 206 && Number(/^bytes (\d+)-/.exec(each.range ?? "")?.[1] ?? 0) > 5 * 1024 * 1024);
      t.check(far.length >= 1 && seen.every((each) => each.ranges === "bytes" || each.status === 304), "what it asked from that far in: answered 206 from there, never the whole from its first byte", JSON.stringify(seen));
      await t.blank();
      let left = null;
      for (const end = Date.now() + 8000; Date.now() < end; await t.sleep(100)) {
        left = await streams(t.port);
        if (left === 0) break;
      }
      t.check(left === 0, "the page gone: nothing of it sent any more (the answers in flight none)", String(left));
    } finally {
      page.off("response", heard);
      await t.restart({});
    }
  },
};
