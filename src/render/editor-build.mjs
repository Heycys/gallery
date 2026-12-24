import fs from "node:fs/promises";
import path from "node:path";
import { packageRoot } from "../shared/paths.mjs";

// The page modules the release serves in one file each (docs/internals.md "Packaging", docs/render.md "Live preview"): a page
// that imports one of PAGE_MODULES is answered with it and everything it imports, bundled, at the address of the module itself
// (/__gallery/edit/v/<stamp>/src/<path>: src/server/app-routes.mjs), so nothing that names a module changes. The document's
// editor is some 390 modules, imported level by level: a page fetched, compiled and linked them one at a time in the very moment
// it was drawing itself (measured 2026-12-22: importing it took ~860 ms the first time and ~80 when at hand, the one file ~190 and
// ~11). The source checkout serves the modules as they are, one a file (a saved one is a new stamp, its line numbers
// its own); the browser tests run either (GALLERY_TEST_SERVER=release).
//
// - Each is a bundle of its own, with no chunk shared: a page imports one, and esbuild runs the modules of a file in the order
//   the imports give, as the browser does, where a shared chunk would run its modules before those imported earlier.
// - Names stay (whitespace and syntax alone are made smaller): a function's text put in a page or a frame (`${guardDrops}`) is
//   the function's, and a stack in a report from a reader names what the source names.
// - import.meta.url of a module (the emoji data's addresses, shared/emoji/) is the module's own address: the bundle's, its path
//   under src/ put back.

/** The page modules made one file each, by their path under src/: those a document's page or a file's page is served with. */
export const PAGE_MODULES = [
  "editor/page/editor.mjs",
];

const OWN_ADDRESS = /[\\/]shared[\\/]emoji[\\/](?:data|glyphs)\.mjs$/;

/** The bundles of PAGE_MODULES: a map from the module's path under src/ to its text. Built by esbuild, so in the source checkout alone. */
export async function buildPageModules({ modules = PAGE_MODULES } = {}) {
  const { build } = await import("esbuild");
  const source = path.join(packageRoot, "src");
  const ownAddress = {
    name: "own-address",
    setup(make) {
      make.onLoad({ filter: OWN_ADDRESS }, async (args) => {
        const text = await fs.readFile(args.path, "utf8");
        const own = path.relative(source, args.path).split(path.sep).join("/");
        return { contents: text.replaceAll("import.meta.url", `import.meta.url.replace(/\\/src\\/.*$/, ${JSON.stringify(`/src/${own}`)})`), loader: "js" };
      });
    },
  };
  const built = await build({
    absWorkingDir: packageRoot, entryPoints: Object.fromEntries(modules.map((name) => [name.replace(/\.mjs$/, ""), path.join(source, name)])),
    bundle: true, write: false, metafile: true, outdir: path.join(packageRoot, "built"), outExtension: { ".js": ".mjs" },
    platform: "browser", format: "esm", target: "es2022", charset: "utf8", minifyWhitespace: true, minifySyntax: true, legalComments: "none", logLevel: "warning",
    plugins: [ownAddress],
  });
  const inputs = Object.keys(built.metafile.inputs);
  const foreign = inputs.filter((input) => !input.startsWith("src/"));
  if (foreign.length > 0) throw new Error(`A page module reaches a package: ${foreign.slice(0, 3).join(", ")}`);
  const texts = new Map(built.outputFiles.map((file) => [path.relative(path.join(packageRoot, "built"), file.path).split(path.sep).join("/"), file.text]));
  // Every import.meta.url of a bundle is one put back above: another module's would name the bundle (en.mjs holds the words alone).
  for (const input of inputs) {
    if (OWN_ADDRESS.test(input) || input === "src/shared/i18n/en.mjs") continue;
    if ((await fs.readFile(path.join(packageRoot, input), "utf8")).includes("import.meta.url")) throw new Error(`${input} reads import.meta.url: put its own address back (src/render/editor-build.mjs OWN_ADDRESS)`);
  }
  return { texts, modules: inputs.length };
}
