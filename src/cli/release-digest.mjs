// Usage: node src/cli/release-digest.mjs [folder] [--expect <digest>] [--version <x.y.z>]
// A maintainers' script: one SHA-256 of the npm package built into release/npm/ (or `folder`), of every file's path and bytes. Two
// builds of one commit have the same digest on any machine: release.json's `built`, the time of the build, is the one thing left out.
// The release gate notes the digest of the package it tried, and .github/workflows/npm-publish.yml builds the package again from the
// tag and publishes it only when the digest is that one (docs/internals.md, "Publishing").
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { expect: { type: "string" }, version: { type: "string" } } });
const folder = path.resolve(positionals[0] ?? path.join(import.meta.dirname, "..", "..", "release", "npm"));
const stop = (message) => { console.error(message); process.exit(1); };
if (!fs.existsSync(path.join(folder, "release.json"))) stop(`${folder}: no built package there (npm run release:build makes it)`);

const names = fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory()).map((entry) => {
  const file = path.join(entry.parentPath, entry.name);
  if (!entry.isFile()) stop(`${file}: not a plain file`);
  return path.relative(folder, file).split(path.sep).join("/");
}).sort();
const release = JSON.parse(fs.readFileSync(path.join(folder, "release.json"), "utf8"));
const contentsOf = (name) => {
  if (name !== "release.json") return fs.readFileSync(path.join(folder, name));
  const { built, ...rest } = release;
  return JSON.stringify(rest);
};
const whole = createHash("sha256");
for (const name of names) whole.update(`${createHash("sha256").update(contentsOf(name)).digest("hex")}  ${name}\n`);
const digest = whole.digest("hex");

const { version } = JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8"));
if (version !== release.version) stop(`package.json says ${version} and release.json ${release.version}`);
console.log(`${digest}  ${version}, ${names.length} files`);
if (values.version !== undefined && values.version !== version) stop(`The package is ${version}, not ${values.version}.`);
if (values.expect !== undefined && values.expect !== digest) stop(`Not the package expected (${values.expect}): some file differs. Nothing may be published from this build.`);
