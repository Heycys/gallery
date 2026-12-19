import { parentPort } from "node:worker_threads";
import { snippetHtml } from "../formats/markdown/snippet.mjs";

// The worker the data viewer's Markdown reading runs in (src/server/long-text.mjs): one job { id, texts } at a time, { id,
// began } once its modules are read and it starts on them (the time a text takes is counted from there: a worker slow to come
// up blames none of them), each text's HTML sent back as it is done ({ id, at, html } or { id, at, error }), then { id, done }.
// A text that makes the parser run for seconds ends with the worker, never with the server. The errors: "deep" (nested past
// the stack), "large" (more HTML or more nodes than a text may make, parse5's elements among them: snippet.mjs counts as it
// makes, so it is refused before it is built), "failed" (anything else).
parentPort.on("message", ({ id, texts }) => {
  parentPort.postMessage({ id, began: true });
  texts.forEach((text, at) => {
    try {
      parentPort.postMessage({ id, at, html: snippetHtml(text).html });
    } catch (error) {
      const large = error?.message === "too much markup" || error?.message === "too many nodes";
      parentPort.postMessage({ id, at, error: error instanceof RangeError ? "deep" : large ? "large" : "failed" });
    }
  });
  parentPort.postMessage({ id, done: true });
});
