// Usage: node tests/fixtures/media/make.mjs [--list] [--write [--only a,b] [--out <folder>]] [--check [--again] [--browser]]
//
// Makes the samples of the media corpus (README.md), and checks the committed ones. Only run to make them again: the
// committed bytes are what the tests use, never what this makes in the run.
//   --list      what is made by what, and which tools this machine has (ffmpeg, ffprobe, a Chrome)
//   --write     makes the samples (all, or --only the files named) into the corpus's folder, or --out another, and writes SHA256SUMS
//               there when it is the corpus's own; a sample whose tool is missing is skipped and said
//   --check     the committed files: every one there, its size, its signature, what it says it is (its size in pixels, its pages,
//               its codecs: ./check.mjs), the hashes of SHA256SUMS; --again makes every sample anew in a folder of the system's
//               temporary files and says which differ from the committed ones (the same tools and the same arguments make the same
//               bytes; another version of ffmpeg or Chrome may make others, and the committed bytes are the truth); --browser
//               loads each in Chrome and tells what it does with it (what `facts.chrome` and a picture's size on screen say)
//
// What makes them: build.mjs (this repository's own bytes: PNG, BMP, ICO, the hand-written PDFs, WAV), ffmpeg (JPEG, GIF, WebP, AVIF,
// every video, the compressed sounds), Chrome (the PDF with an outline). Each is made with fixed arguments, one thread and no tag
// that names a version or a time, so that a rerun makes the same bytes.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MEDIA_DIR, SAMPLES, sampleNamed } from "./index.mjs";
import { MAKERS, SUMS_FILE, makeAll, sumsOf, toolsHere } from "./makers.mjs";

// ---------- the command ----------

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name) => { const at = args.indexOf(name); return at === -1 ? null : args[at + 1]; };
  const tools = await toolsHere();
  if (args.includes("--write")) {
    const dir = flag("--out") ? path.resolve(flag("--out")) : MEDIA_DIR;
    const only = flag("--only")?.split(",").filter(Boolean) ?? null;
    for (const name of only ?? []) if (!sampleNamed(name)) throw new Error(`${name} is no sample`);
    const { made, skipped } = await makeAll({ dir, only, tools });
    if (dir === MEDIA_DIR && !only && !skipped.length) fs.writeFileSync(SUMS_FILE, sumsOf(dir));
    console.log(`made ${made.length} of ${SAMPLES.length} into ${dir}${skipped.length ? `\nskipped: ${skipped.join(", ")}` : ""}`);
    if (dir === MEDIA_DIR && !only && skipped.length) console.log("SHA256SUMS not written: not every sample was made");
  } else if (args.includes("--check")) {
    const { checkAll, compareAgain, checkInBrowser } = await import("./check.mjs");
    const problems = [...await checkAll({ tools })];
    if (args.includes("--again")) {
      const again = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-media-again-"));
      try { problems.push(...await compareAgain(again, tools)); } finally { fs.rmSync(again, { recursive: true, force: true }); }
    }
    if (args.includes("--browser")) problems.push(...await checkInBrowser());
    console.log(problems.length ? problems.join("\n") : `${SAMPLES.length} samples, all as intended`);
    process.exitCode = problems.length ? 1 : 0;
  } else {
    console.log(`ffmpeg: ${tools.ffmpeg ? "here" : "missing"}, ffprobe: ${tools.ffprobe ? "here" : "missing"}, Chrome: ${tools.chrome ? "here" : "missing"}`);
    for (const sample of SAMPLES) console.log(`${MAKERS[sample.file]?.tool.padEnd(8)} ${sample.file}`);
  }
}
