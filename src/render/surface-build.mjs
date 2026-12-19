import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { build, version as esbuildVersion } from "esbuild";
import { packageRoot, release } from "../shared/paths.mjs";
import { TEXT_LANGUAGE_NAMES, TEXT_LANGUAGE_PACKAGES } from "../shared/surface-languages.mjs";

// The text surface's files (docs/render.md "The text surface"):
// CodeMirror 6 and Gallery's use of it (src/editor/surface/) built by esbuild into kit/surface/ as ES modules split into chunks:
//   surface.js            the entry (src/editor/surface/index.mjs): the editor, its look, its search
//   lang-<name>.js        a language (lang-<name>.mjs), an entry of its own: imported by the entry when a page shows a file of it
//                         (lang-json.js for a .json, lang-yaml.js for a .yaml…), each of src/shared/surface-languages.mjs (the one
//                         table of them, which gives the entries and the packages of the stamp)
//   chunk-<hash>.js       what they share (CodeMirror's state, view, language…; a parser two languages read, as HTML's that
//                         Markdown's nests), named by its contents
//   manifest.json         what was built from what: the inputs' stamp (a server that starts reuses files of the same inputs, never
//                         building them again), the packages bundled (the release's THIRD-PARTY-NOTICES.md names them) and the
//                         files written (each one's size and sha256): a build reused only when every one of them is there whole;
//                         the manifest taken away before a build writes anything and written last, so that a build cut off
//                         halfway is built again by the next start (the review of MF-3, its fifteenth)
// Written by render/pipeline.mjs writeSharedAssets, beside the kit's files (public/kit/ in a checkout, the package's kit/ in the
// release build), never by a release that runs (no esbuild there: its kit/ is the package's). Not one of the kit's ASSETS: no
// export, copy of a view or kit-diff carries it; a text page loads it by its stamped address (surfaceStamp), a page of any other
// format never. Files of an older build that the new one does not name are taken away after the new ones are written.

/** The folder of the surface's files under the kit's. */
export const SURFACE_FOLDER = "surface";
/** The surface's entry, under the kit's folder. */
export const SURFACE_ENTRY = `${SURFACE_FOLDER}/surface.js`;
/** The language chunks (their entries' names), each its own file of the folder: the languages of src/shared/surface-languages.mjs. */
export const SURFACE_LANGUAGES = TEXT_LANGUAGE_NAMES;
// The packages the surface is built of (their versions in the inputs' stamp): the surface's own, and its languages'.
const PACKAGES = ["@codemirror/state", "@codemirror/view", "@codemirror/commands", "@codemirror/search", "@codemirror/language", "@codemirror/lint", "@lezer/highlight", ...TEXT_LANGUAGE_PACKAGES];
const SOURCE = path.join(packageRoot, "src", "editor", "surface");
const BUILDER = path.join(packageRoot, "src", "render", "surface-build.mjs");
const ENTRIES = { surface: path.join(SOURCE, "index.mjs"), ...Object.fromEntries(SURFACE_LANGUAGES.map((name) => [name, path.join(SOURCE, `${name}.mjs`)])) };

/** The surface's script files in `kit` (its folder's .js, sorted): what its address's stamp is of (in the release, release.json's). */
export const surfaceFiles = (kit) => {
  try {
    return readdirSync(path.join(kit, SURFACE_FOLDER)).filter((name) => name.endsWith(".js")).sort().map((name) => path.join(kit, SURFACE_FOLDER, name));
  } catch {
    return [];
  }
};

// What the build is made of now: every module of src/editor/surface/ (an entry's or one they import), this file (the build's
// options), esbuild's version, and the versions of the packages it bundles (the direct ones and those `bundled` names: the last
// build's, its manifest's), so that one of them updated alone builds it again (the review of MF-3, its fifteenth).
function inputsStamp(bundled = []) {
  const hash = createHash("sha256");
  for (const name of readdirSync(SOURCE).filter((entry) => entry.endsWith(".mjs")).sort()) hash.update(`${name}\u0000`).update(readFileSync(path.join(SOURCE, name))).update("\n");
  hash.update(readFileSync(BUILDER)).update(`\nesbuild\u0000${esbuildVersion}\n`);
  for (const name of [...new Set([...PACKAGES, ...bundled])].sort()) {
    const file = path.join(packageRoot, "node_modules", ...name.split("/"), "package.json");
    hash.update(`${name}\u0000${existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).version : "none"}\n`);
  }
  return hash.digest("hex").slice(0, 16);
}

// Whether every file manifest `kept` names is in `folder`, of its size and sha256 (none taken away, none cut off), the entry and
// the languages among them.
async function whole(folder, kept) {
  const files = kept?.files && typeof kept.files === "object" ? Object.entries(kept.files) : [];
  const named = new Set(files.map(([name]) => name));
  if (!named.has(path.basename(SURFACE_ENTRY)) || !SURFACE_LANGUAGES.every((name) => named.has(`${name}.js`))) return false;
  for (const [name, facts] of files) {
    const bytes = await fs.readFile(path.join(folder, path.basename(name))).catch(() => null);
    if (!bytes || bytes.length !== facts?.size || createHash("sha256").update(bytes).digest("hex") !== facts?.sha256) return false;
  }
  return true;
}

/**
 * The surface built into `kit`/surface/ (above): { packages (the npm packages bundled, sorted), built (false: the files there were
 * of the same inputs, kept) }. `fresh`: built whatever the folder holds (the release build's, build-kit's). Nothing in the release.
 */
export async function writeSurface(kit, { fresh = false } = {}) {
  if (release) return { packages: [], built: false };
  const folder = path.join(kit, SURFACE_FOLDER);
  const manifestFile = path.join(folder, "manifest.json");
  if (!fresh) {
    const kept = await fs.readFile(manifestFile, "utf8").then(JSON.parse, () => null);
    if (kept && kept.stamp === inputsStamp(Array.isArray(kept.packages) ? kept.packages : []) && (await whole(folder, kept))) return { packages: kept.packages ?? [], built: false };
  }
  const made = await build({
    absWorkingDir: packageRoot,
    entryPoints: ENTRIES,
    bundle: true, format: "esm", splitting: true, platform: "browser", target: "es2022", minify: true,
    outdir: folder, entryNames: "[name]", chunkNames: "chunk-[hash]", write: false, metafile: true, legalComments: "none", logLevel: "warning",
  });
  await fs.mkdir(folder, { recursive: true });
  // No manifest while the files are written: a build cut off halfway is never taken for a whole one.
  await fs.rm(manifestFile, { force: true });
  const written = new Set(["manifest.json"]);
  const files = {};
  for (const file of made.outputFiles) {
    const name = path.basename(file.path);
    written.add(name);
    files[name] = { size: file.contents.length, sha256: createHash("sha256").update(file.contents).digest("hex") };
    await fs.writeFile(file.path, file.contents);
  }
  const packages = [...new Set(Object.keys(made.metafile.inputs).map((input) => /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input)?.[1]).filter(Boolean))].sort();
  await fs.writeFile(manifestFile, `${JSON.stringify({ stamp: inputsStamp(packages), packages, files }, null, 2)}\n`);
  // An older build's files that this one does not name.
  for (const name of await fs.readdir(folder).catch(() => [])) if (!written.has(name)) await fs.rm(path.join(folder, name), { force: true });
  return { packages, built: true };
}
