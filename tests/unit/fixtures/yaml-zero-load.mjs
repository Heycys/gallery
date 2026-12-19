import "../workspace-env.mjs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createFolderRuntime } from "../../../src/server/folder-runtime.mjs";

// Run by tests/unit/yaml-surface.mjs in a process of its own (MF-8: a page of another format never loads a YAML's outline): a
// folder of a Markdown file with front matter, a .txt, a JSON and a YAML; their pages served and the folder searched; then the
// YAML's outline asked twice and a .txt's once. Prints what the outline's module counted in this thread (src/formats/yaml/outline.mjs
// outlineCounter: none ever, the outline read in a worker) and what the kind counted (none before the YAML asked) after each
// step, as one JSON line.

const COUNTER = Symbol.for("gallery.yaml-outline");
const KIND = Symbol.for("gallery.yaml-kind");
// What this thread loaded of the outline (never anything since MF-8's recheck: the outline is read in a worker), and what the
// kind's worker read (src/server/text-kinds/yaml.mjs kindCounter: none before the YAML asked).
const count = () => [globalThis[COUNTER] ? { ...globalThis[COUNTER] } : null, globalThis[KIND] ? { ...globalThis[KIND] } : null];
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-yaml-zero-"));
const root = path.join(temporary, "folder");
await fs.mkdir(root, { recursive: true });
await fs.writeFile(path.join(root, "note.md"), "---\ntitle: 笔记\ntags: [a, b]\nanchor: &x 1\nalias: *x\n---\n\n# 笔记\n\n正文 alpha。\n");
await fs.writeFile(path.join(root, "notes.txt"), "alpha\n");
await fs.writeFile(path.join(root, "conf.json"), '{"alpha": 1}\n');
await fs.writeFile(path.join(root, "ci.yaml"), "name: alpha\nlist: [1, 2]\n");
const TOKEN = "f".repeat(32);
const runtime = createFolderRuntime({ id: "fp-zzz999", root, state: path.join(temporary, "state"), watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const steps = {};
try {
  for (const name of ["note.md", "notes.txt", "conf.json", "ci.yaml"]) {
    const page = await fetch(`${origin}/generated/${idOf(name)}.html`);
    await page.text();
    steps[`page ${name}`] = [page.status, count()];
  }
  steps.search = [(await runtime.search("alpha", { wait: 5000 })).results.map((result) => result.doc.path).sort(), count()];
  const first = await post("/__gallery/folder/text-outline", { slug: idOf("ci.yaml") });
  steps["outline ci.yaml"] = [first.status, first.body?.over ?? null, first.body?.rows?.length ?? null, count()];
  const again = await post("/__gallery/folder/text-outline", { slug: idOf("ci.yaml") });
  steps["outline ci.yaml again"] = [again.status, again.body?.sse === first.body?.sse, count()];
  steps["outline notes.txt"] = [(await post("/__gallery/folder/text-outline", { slug: idOf("notes.txt") })).status, count()];
  steps["outline note.md"] = [(await post("/__gallery/folder/text-outline", { slug: idOf("note.md") })).status, count()];
} finally {
  server.close();
  await runtime.close?.();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
console.log(JSON.stringify(steps));
