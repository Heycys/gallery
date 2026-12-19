import { createOutlineRunner, kindCounter } from "../../../src/server/text-kinds/yaml.mjs";

// Run by tests/unit/yaml-surface.mjs in a process of its own, started with no heap flag (a process's --max-old-space-size is its
// workers' heap too, whatever their resourceLimits): an outline whose reading runs its worker out of its 32 MB heap answers
// `over` "memory" and this process lives on; the answer is kept (the same text not read again); the next text is read by a new
// worker. Prints { first, again, next, counter } as one JSON line.
const runner = createOutlineRunner({ script: new URL("./yaml-outline-test-worker.mjs", import.meta.url), heap: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8 }, timeout: 60_000 });
const first = await runner.outline("grow", "grow");
const again = await runner.outline("grow", "grow");
const next = await runner.outline("sleep 0", "next");
console.log(JSON.stringify({ first: first.over, again: again.over, next: next.over ?? "read", counter: kindCounter() }));
