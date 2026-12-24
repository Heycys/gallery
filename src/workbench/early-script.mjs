import path from "node:path";
import { fileURLToPath } from "node:url";

// The workbench's page starts with a script of its own (app/early/start.ts, docs/workbench.md "Starting"): bundled to one
// classic script and written into the page's head, before its stylesheet and its module, so that it runs as the HTML is
// parsed. A file of its own would be one more request before it, and written as a module Vite puts it into the workbench's.
// The same in a release (src/cli/build-workbench.mjs) and in dev:local (src/server/index.mjs).

const entry = path.join(path.dirname(fileURLToPath(import.meta.url)), "app", "early", "start.ts");

/** The script, bundled: { text, files } (`files`: the absolute paths it is made of). */
export async function earlyScript({ minify = true } = {}) {
  const esbuild = await import("esbuild");
  const root = path.dirname(entry);
  const built = await esbuild.build({ entryPoints: [entry], absWorkingDir: root, bundle: true, format: "iife", platform: "browser", target: "es2022", minify, write: false, metafile: true, legalComments: "none", logLevel: "silent" });
  return { text: built.outputFiles[0].text.trim(), files: Object.keys(built.metafile.inputs).map((file) => path.resolve(root, file)) };
}

/** `html`, the workbench's page, with `text` as the first script of its head, after its charset. */
export function withEarlyScript(html, text) {
  const at = /<meta charset="[^"]*"\s*\/?>/i.exec(html);
  if (!at) throw new Error("The workbench's page has no <meta charset>: where its first script goes after (src/workbench/early-script.mjs)");
  const end = at.index + at[0].length;
  return `${html.slice(0, end)}\n    <script>${text.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--")}</script>${html.slice(end)}`;
}
