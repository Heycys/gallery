// A thread of its own (./gallery.mjs starts it, out of its own text): a pack of the window's files (../packs.mjs) fetched, unpacked as it comes in, and each file put in the browser's
// cache under its own address, where the service worker finds it (./sw.mjs) as if it had been fetched by itself. Told { url, store, root, wanted (one of them: where it
// is there already, by an earlier visit, nothing is fetched) }; says { part } (of 1) as it comes in, { file } for each that is there, { done } at the end, { failed } where that will not be.
import { unzstd } from "./zstd.mjs";
import { typeOf } from "./types.mjs";

self.onmessage = async ({ data: { url, store, root, wanted } }) => {
  try {
    const cache = await caches.open(store);
    if (await cache.match(root + wanted)) return self.postMessage({ done: true });
    const answer = await fetch(url, { priority: "low" }); // (what the page shows meanwhile comes before it)
    if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
    const { push, out } = unzstd();
    let files = null; // [[name, from, to]], as the pack's first words say
    let next = 0;
    const kept = [];
    const look = (there) => {
      if (!files && there > 4) {
        const long = new DataView(out().buffer).getUint32(0, true);
        if (there < 4 + long) return;
        let at = 4 + long;
        files = JSON.parse(new TextDecoder().decode(out().subarray(4, at))).map(([name, size]) => [name, at, (at += size)]);
      }
      for (; files && next < files.length && files[next][2] <= there; next++) {
        const [name, from, to] = files[next];
        kept.push(cache.put(root + name, new Response(out().subarray(from, to), { headers: { "content-type": typeOf(name), "content-length": String(to - from) } })).then(() => self.postMessage({ file: name })));
      }
    };
    const all = Number(answer.headers.get("content-length"));
    let come = 0;
    for (const reader = answer.body.getReader(); ;) {
      const { value, done } = await reader.read();
      if (done) break;
      self.postMessage({ part: Math.min(1, (come += value.length) / all) });
      look(push(value));
    }
    if (!files || next < files.length) throw new Error(`${url} ends too soon`);
    await Promise.all(kept);
    self.postMessage({ done: true });
  } catch (error) { self.postMessage({ failed: String(error?.message ?? error) }); }
};
