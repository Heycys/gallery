import { pathToFileURL } from "node:url";

// The file ids of files of a registered folder, asked of the server that runs it (the folder studio of tests/browser/harness.mjs):
// POST /~fp-<id>/__gallery/folder/locate { path } (src/server/folder-runtime.mjs locateFile: a file just written
// taken in first), as gallery open <file.html> asks. A file id is the FileRegistry's, random: only the server says it.
//
//   locateFiles(port, project, paths)   { "<relative path>": "<file id>" | null } (null: not there, or not listed by the folder)
//   node tests/browser/folder-locate.mjs <port> <project id> <relative path>…   the same printed as JSON: the harness's t.url(slug)
//                                       is synchronous, and asks through this (spawnSync) for a file it has no id of yet.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function locateFiles(port, project, paths, { timeout = 15000 } = {}) {
  const origin = `http://127.0.0.1:${port}`;
  const until = Date.now() + timeout;
  let token = null;
  for (;;) {
    const info = await fetch(`${origin}/__gallery/workspace/info`).then((response) => (response.ok ? response.json() : null), () => null);
    token = info?.token ?? null;
    if (token || Date.now() > until) break;
    await sleep(200);
  }
  if (!token) throw new Error(`the server on port ${port} gave no token (GET /__gallery/workspace/info)`);
  const found = {};
  for (const relative of paths) {
    found[relative] = null;
    for (;;) {
      const response = await fetch(`${origin}/~${project}/__gallery/folder/locate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": token },
        body: JSON.stringify({ path: relative }),
      }).catch(() => null);
      const answer = response ? await response.json().catch(() => null) : null;
      if (answer?.ok && answer.doc?.id) {
        found[relative] = answer.doc.id;
        break;
      }
      // Not there (a file being written), or the folder's runtime not up yet: asked again until the time runs out.
      if (Date.now() > until) break;
      await sleep(150);
    }
  }
  return found;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [port, project, ...paths] = process.argv.slice(2);
  try {
    process.stdout.write(JSON.stringify(await locateFiles(Number(port), project, paths)));
  } catch (error) {
    process.stderr.write(error.message);
    process.exitCode = 1;
  }
}
