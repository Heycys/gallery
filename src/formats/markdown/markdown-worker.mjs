import { workerData } from "node:worker_threads";
import { getHeapStatistics } from "node:v8";
import { afterLargePage, deferPageCollection } from "../../shared/released-heap.mjs";
import { JOBS, releasePage } from "./bounded-jobs.mjs";
import { MARKDOWN_REFS, setRefs } from "../../shared/document-refs.mjs";

// The worker a Markdown file is read and written in (docs/folders.md "A file too costly to read"): ./bounded.mjs starts it, sends
// each job on its own port ({ id, op, args }) and waits for the answer on the flag they share, so that the caller's code stays as
// synchronous as it was; a job past its time, or past this thread's heap, ends the worker and is answered as a file too costly
// to read (the caller's), never a server that stops answering or runs out of memory. Its jobs: ./bounded-jobs.mjs. The release
// bundles it as dist/markdown-worker.mjs (src/cli/release-build.mjs), beside the chunk that starts it.
//   flag[0]  the serial of the job last answered (the caller waits for its own)
//   flag[1]  1 once this module and the jobs' have loaded (the caller gives a worker that has not its time to start)

// Every job of it a Markdown file's: its steps under a Markdown document's tests of its references (a picture in a cell's, 052-md-table-cells:
// shared/document-refs.mjs MARKDOWN_REFS), as the service's of the same file are, so that the scans it makes are theirs.
setRefs(MARKDOWN_REFS);
const { port, flag } = workerData;
Atomics.store(flag, 1, 1);
Atomics.notify(flag, 1);
// What a worker started before any file is asked for reads (bounded.mjs keepWarm), kept nowhere: something of each kind of
// block, so that V8 has compiled what reading a file runs.
const SAMPLE = `---
title: a
tags: [a, b]
---
# One **bold** and \`code\`

A paragraph with *words*, [a link](https://example.com), a ![picture](a.png) and $x^2$.[^1]

- a list
  - inside it
- [ ] to do
- [x] done

1. first
2. second

| a | b |
| --- | ---: |
| **1** | 2 |

> [!note] A callout
> its words

> a quote

\`\`\`js
const a = 1;
\`\`\`

$$
x = 1
$$

<div>HTML</div>

---

[^1]: A footnote.
`;
function warm() {
  for (let i = 0; i < 3; i++) {
    try {
      JOBS.view({ text: `${SAMPLE}\n${i}\n`, options: { doc: "", name: "a.md", lang: "en", dialect: {} }, keep: false, most: Infinity });
    } catch {} // a file is read as ever, only later
  }
}
port.on("message", ({ id, op, args, release, warm: ahead }) => {
  if (ahead) return warm();
  if (release) {
    if (releasePage(release)) afterLargePage();
    return;
  }
  let answer;
  try {
    const job = JOBS[op];
    if (!job) throw new Error(`no job ${op}`);
    answer = { id, ok: true, value: job(args ?? {}) };
  } catch (error) {
    answer = { id, ok: false, error: { name: String(error?.name ?? "Error"), message: String(error?.message ?? error), stack: String(error?.stack ?? "") } };
  }
  try {
    answer.heap = getHeapStatistics().total_heap_size;
    port.postMessage(answer);
  } catch (error) {
    port.postMessage({ id, ok: false, error: { name: "DataCloneError", message: String(error?.message ?? error), stack: "" } });
  }
  deferPageCollection();
  Atomics.store(flag, 0, id);
  Atomics.notify(flag, 0);
});
