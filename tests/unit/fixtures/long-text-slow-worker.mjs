import { parentPort } from "node:worker_threads";

// A worker for tests/unit/long-text.mjs in place of src/server/long-text-worker.mjs, of the same messages: each text "<ms> words"
// takes <ms> of the worker's time (a loop that holds it, ended with the worker as a slow parse is), then is answered as a paragraph
// of its words. The time a text takes is then known, whatever the machine.
parentPort.on("message", ({ id, texts }) => {
  parentPort.postMessage({ id, began: true });
  texts.forEach((text, at) => {
    const until = Date.now() + Number(/^\d+/.exec(text)?.[0] ?? 0);
    while (Date.now() < until);
    parentPort.postMessage({ id, at, html: `<p>${text}</p>` });
  });
  parentPort.postMessage({ id, done: true });
});
