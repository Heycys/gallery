#!/usr/bin/env node
// Usage: node desktop/scripts/build-launcher.mjs [--out <file.exe>]   (stage.mjs runs it for a Windows build)
//
// Compiles GalleryOpen.exe (desktop/launcher/, docs/desktop.md "The launcher") into desktop/stage/launcher/, with the C# compiler every
// Windows 10 and 11, and GitHub's Windows machines, carry with the .NET Framework 4 (%SystemRoot%\Microsoft.NET\Framework64\
// v4.0.30319\csc.exe): nothing is installed or downloaded. A Windows program with no console (/target:winexe), 64-bit as the app,
// with the app's icon, the manifest beside the source (no elevation, high DPI, long paths) and the version of desktop/package.json; its
// name in the system's lists is the app's, "Gallery". Compiled once, it is run with --gallery-open-check, which only answers.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const LAUNCHER = "GalleryOpen.exe";
/** `GalleryOpen.exe --gallery-open-check` ends with this code and does nothing else (GalleryOpen.cs CheckWord, CheckCode). */
export const CHECK_WORD = "--gallery-open-check";
export const CHECK_CODE = 64;
const DESKTOP_DIRECTORY = path.resolve(import.meta.dirname, "..");

/** The .NET Framework 4's own C# compiler, or null (not Windows, or a Windows without it). */
export function compilerPath({ platform = process.platform, systemRoot = process.env.SystemRoot || "C:\\Windows", exists = fs.existsSync } = {}) {
  if (platform !== "win32") return null;
  return ["Framework64", "Framework"].map((folder) => path.win32.join(systemRoot, "Microsoft.NET", folder, "v4.0.30319", "csc.exe")).find((file) => exists(file)) ?? null;
}

const literal = (text) => `"${String(text).replace(/[\\"]/g, "\\$&")}"`;
/** What the file's properties say, as the C# compiler takes it: the name of the app, its version, whose it is. */
export function versionSource({ version, company }) {
  const numbers = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!numbers) throw new Error(`Not a version: ${version}`);
  return `using System.Reflection;
[assembly: AssemblyTitle("Gallery")]
[assembly: AssemblyProduct("Gallery")]
[assembly: AssemblyDescription("Opens a file in Gallery")]
[assembly: AssemblyCompany(${literal(company)})]
[assembly: AssemblyCopyright(${literal(`Copyright (c) 2026 ${company}`)})]
[assembly: AssemblyVersion("${numbers.slice(1).join(".")}.0")]
[assembly: AssemblyFileVersion("${numbers.slice(1).join(".")}.0")]
[assembly: AssemblyInformationalVersion(${literal(version)})]
`;
}

/**
 * Compiles the launcher to `out`. `sources`, `main` and `target` are the unit's: more files compiled with it, whose class starts, as a
 * console program. Returns { out, bytes }; throws what the compiler said.
 */
export function buildLauncher({ out, version, company = "", desktopDirectory = DESKTOP_DIRECTORY, csc = compilerPath(), sources = [], main = null, target = "winexe" }) {
  if (!csc) throw new Error("The Windows app is built on Windows: its launcher is compiled with the C# compiler of the .NET Framework 4 (Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe), which is not here.");
  out = path.resolve(out); // the compiler reads a / in a path as the start of an option
  const folder = path.join(desktopDirectory, "launcher");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const properties = `${out}.version.cs`;
  fs.writeFileSync(properties, versionSource({ version, company }));
  try {
    execFileSync(csc, [
      "/nologo", "/noconfig", "/utf8output", "/codepage:65001", `/target:${target}`, "/platform:x64", "/optimize+", "/debug-", "/warn:4", "/warnaserror+",
      `/win32icon:${path.join(desktopDirectory, "build", "icon.ico")}`, `/win32manifest:${path.join(folder, "GalleryOpen.manifest")}`,
      ...(main ? [`/main:${main}`] : []), `/out:${out}`, path.join(folder, "GalleryOpen.cs"), properties, ...sources,
    ], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    throw new Error(`${LAUNCHER} did not compile: ${`${error.stdout ?? ""}${error.stderr ?? ""}`.trim() || error.message}`);
  } finally {
    fs.rmSync(properties, { force: true });
  }
  return { out, bytes: fs.statSync(out).size };
}

/** Whether the launcher at `file` runs on this machine (a security program may stop it): it is started, told only to answer. */
export function launcherRuns(file) {
  return spawnSync(file, [CHECK_WORD], { windowsHide: true, timeout: 60_000, stdio: "ignore" }).status === CHECK_CODE;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const at = process.argv.indexOf("--out");
  const out = path.resolve(at < 0 ? path.join(DESKTOP_DIRECTORY, "stage", "launcher", LAUNCHER) : process.argv[at + 1]);
  try {
    const { version, author } = JSON.parse(fs.readFileSync(path.join(DESKTOP_DIRECTORY, "package.json"), "utf8"));
    const { bytes } = buildLauncher({ out, version, company: author });
    if (!launcherRuns(out)) throw new Error(`${out} was compiled but does not run here.`);
    console.log(`launcher: ${out} (${bytes} bytes)`);
  } catch (error) {
    console.error(`build-launcher: ${error.message}`);
    process.exit(1);
  }
}
