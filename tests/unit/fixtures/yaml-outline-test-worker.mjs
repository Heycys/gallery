import { parentPort } from "node:worker_threads";

// A test's outline worker (tests/unit/yaml-surface.mjs, src/server/text-kinds/yaml.mjs createOutlineRunner's `script`): the text
// says what to do. "sleep <ms>": answers after so long, with when it started and ended (Date.now()); "hang": never answers;
// "grow": takes memory till its heap runs out; "throw": answers null (a reading that threw).
parentPort.on("message", ({ id, text }) => {
  const [what, arg] = String(text).split(" ");
  if (what === "hang") for (;;);
  if (what === "grow") {
    const held = [];
    for (;;) held.push(new Array(1_000_000).fill(held.length));
  }
  if (what === "throw") return parentPort.postMessage({ id, answer: null });
  const started = Date.now();
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(arg) || 0);
  parentPort.postMessage({ id, answer: { over: null, checked: true, rows: [], problems: [], errors: 0, warnings: 0, least: false, documents: 1, started, ended: Date.now() } });
});
