// The whole site in one go: node src/site/build-all.mjs --out <a new folder> [--address https://gallerydocs.com/] [--check]
// Made of the release package (release/npm/: `npm run release:build` first). Two folders come of it:
//   <out>          the site as a static host serves it, for the address `--address`: the page (./page/build.mjs) round the live window
//   <out>-window   the window alone with a plain page round it (./build.mjs): what ./probe.mjs and ./manners.mjs look at
// `--check` looks at both afterwards, in a Chrome of this computer (GALLERY_BROWSER names another), and fails where something is not so.
// To look at it oneself: node src/site/serve.mjs <out>
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const here = import.meta.dirname;
const option = (name, fallback = null) => { const at = process.argv.indexOf(name); return at === -1 ? fallback : process.argv[at + 1]; };
if (!option("--out")) throw new Error("--out <a new folder> is wanted");
const out = path.resolve(option("--out"));
const window = `${out}-window`;
const address = new URL(option("--address", "https://gallerydocs.com/"));
const check = process.argv.includes("--check");
if (!["http:", "https:"].includes(address.protocol) || address.username || address.password || address.search || address.hash || !/^\/(?:[\w-]+\/)*$/.test(address.pathname)) throw new Error("--address must be a site URL with a trailing slash and no credentials, query or fragment");
for (const folder of [out, window]) if (fs.existsSync(folder) && fs.readdirSync(folder).length) throw new Error(`${folder} is not empty: give a new folder`);

const run = (file, ...rest) => {
  console.log(`\n--- ${file} ${rest.join(" ")}`);
  const { status, error } = spawnSync(process.execPath, [path.join(here, file), ...rest], { stdio: "inherit" });
  if (error) throw error;
  return status === 0;
};
const must = (...asked) => { if (!run(...asked)) { console.error(`\n${asked[0]} did not end well: nothing after it was done`); process.exit(1); } };
must("build.mjs", "--out", window, "--base", address.pathname, "--sample", "everyday");
must("page/build.mjs", "--engine", window, "--out", out, "--address", address.href);
if (check) {
  // (All of them, whatever the one before says: a run elsewhere is looked at once.)
  const bad = [["probe.mjs", window, "--language", "en"], ["probe.mjs", window, "--language", "zh"], ["probe-hands.mjs", window, "--language", "en"], ["probe-hands.mjs", window, "--language", "zh"], ["manners.mjs", window], ["page/check.mjs", out]].filter((asked) => !run(...asked, "--base", address.pathname));
  if (bad.length) { console.error(`\nnot so on this build: ${bad.map(([file, , ...rest]) => [file, ...rest].join(" ")).join("; ")}`); process.exit(1); }
}
const files = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
console.log(`\nthe site: ${out} (${files.length} files, ${Math.round(files.reduce((sum, entry) => sum + fs.statSync(path.join(entry.parentPath, entry.name)).size, 0) / 1e6)} MB)\nto look at it: node src/site/serve.mjs ${path.relative(process.cwd(), out) || out} --base ${address.pathname}`);
