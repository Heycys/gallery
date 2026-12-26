// Usage: node tests/probes/folder-storm.mjs --at <a folder for its samples and data, outside this repository> [--case <a,b>] [--from <another checkout>]
//          [--shape project|notes|none|desktop] [--scale 1] [--runs 1] [--looks <the runtime's own, JSON: how far apart the folder is looked over>]
//
// What bursts of changes cost a folder's runtime (docs/folders.md "Bursts"; the large folders' plan, H), its watch a real one: the runtime runs in a
// process of its own (heap 1500 MB), this one makes the changes. The samples are made once below --at and kept (every name and word made up);
// what a case makes in them it takes away again. `passes`: when the whole folder was gone through (ms from the case's beginning).
// Each line: the case, `madeMs` (the changes themselves), `quietMs` (from the first change until
// the server's processor stands still), `mainMs` (how long its main thread was busy, that quiet apart), `cpuMs` (all of its threads), `blockMs`
// (the longest time the main thread gave nobody a turn), `answerMs` (the slowest answer to a plain request), and what it asked of the disk.
//   idle        nothing: what the measure itself costs
//   skipped     5,000 files made below node_modules and deleted again
//   unlisted    3,000 files of a kind that is never listed, 200 a second
//   one         an open note written twelve times: `toldMs` until its page is told
//   git         3,000 notes written anew as git does (deleted, then made), one of them open: `toldMs` until its page is told, `wrong` how many
//               records are not at their file's inode after
//   gitwide     the same, spread over 1,500 folders
//   twice       those 3,000 (`--spread git|gitwide`) written anew as git does, and --gap (5000) ms after that once more: `staleMs` from the end of it
//               until the search finds none by the words of the first any more, `stale` how many it still found (200: that many or more)
//               when, `saidMs` until it says besides that nothing is to be read any more, `missing` how many it does not find by their new words then
//   touched     every note's time of last access moved (as a program that reads them all): nothing of them changed
//   search      the first search of the folder, its files not read for three days (first or alone: `refresh` reads them all)
//   refresh     a refresh while another program reads every file, not read for three days: `refreshMs`
//   come        a folder of --come (30,000) folders moved in, an open note written every 250 ms meanwhile: `toldMs` the slowest of its page's news,
//               `listedMs` until its last file has a record
//   gone        the same folder moved out again
import { fork } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { shapeOf } from "./shapes.mjs";

const here = fileURLToPath(import.meta.url);
const arg = (name, value = null) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : value);

if (process.env.STORM_ROLE === "server") await server();
else await main();

// ---------- the runtime's process ----------
async function server() {
  const { from, root, data, looks } = JSON.parse(process.env.STORM_ASK);
  const src = (file) => import(pathToFileURL(path.join(from, "src", file)).href);
  const counts = {};
  const passes = []; // when a folder no case touches was read: each pass over the whole folder reads it once
  let gone = 0; // how many of them in all
  const still = path.join(root, "notes-0", "part-0");
  for (const name of ["lstat", "stat", "readdir", "readFile"]) {
    const own = fs[name];
    fs[name] = (...given) => {
      counts[name] = (counts[name] ?? 0) + 1;
      if (name === "readdir" && path.resolve(String(given[0])) === still) {
        passes.push(performance.now());
        gone += 1;
      }
      return own.apply(fs, given);
    };
  }
  const { createFolderRuntime } = await src("server/folder-runtime.mjs");
  const { createFileRegistry } = await src("server/file-registry.mjs");
  const { createDocumentStates } = await src("server/document-states.mjs");
  const said = [];
  const logger = { info() {}, log() {}, warn: (...words) => said.push(words.join(" ")), error: (...words) => said.push(words.join(" ")) };
  const states = createDocumentStates({ data });
  const registry = createFileRegistry({ data, states, logger });
  await registry.load();
  const id = `fp-${"a".repeat(26)}`;
  const runtime = createFolderRuntime({ id, root, state: path.join(data, "folders", id.slice(3)), data, watch: true, token: "f".repeat(32), logger, registry, looks });
  await runtime.ready;
  const web = http.createServer((request, response) => (request.url === "/plain" ? response.end("yes") : runtime.handle(request, response, () => response.writeHead(404).end())));
  await new Promise((resolve) => web.listen(0, "127.0.0.1", resolve));
  let block = monitorEventLoopDelay({ resolution: 5 });
  block.enable();
  let began = null;
  const asked = {
    mark() {
      began = { at: performance.now(), cpu: process.cpuUsage(), elu: performance.eventLoopUtilization(), counts: { ...counts } };
      passes.length = 0;
      block.reset();
    },
    cpu: () => { const { user, system } = process.cpuUsage(began.cpu); return (user + system) / 1000; },
    spent() {
      const elu = performance.eventLoopUtilization(began.elu);
      const reads = Object.fromEntries(Object.entries(counts).map(([name, count]) => [name, count - (began.counts[name] ?? 0)]).filter(([, count]) => count));
      return { mainMs: Math.round(elu.active), cpuMs: Math.round(asked.cpu()), blockMs: Math.round(block.max / 1e6), rssMB: Math.round(process.memoryUsage().rss / 1048576), ...reads, passes: passes.map((at) => Math.round(at - began.at)), said: said.splice(0) };
    },
    all: () => ({ passes: gone, ...counts, cpuMs: Math.round((process.cpuUsage().user + process.cpuUsage().system) / 1000) }),
    async refresh() { await runtime.refresh(); },
    async search() { while ((await runtime.search("line", { wait: 1000 })).pending) await sleep(100); },
    async found(words) { const { results, pending } = await runtime.search(words); return { count: results.filter((each) => each.count).length, pending }; },
    async looked() { await runtime.looked?.(); },
    async wrong() {
      let wrong = 0;
      let records = 0;
      for (const record of registry.records(id.slice(3))) {
        if (record.state !== "present") continue;
        records += 1;
        const stat = await fs.lstat(path.join(root, ...record.relativePath.split("/")), { bigint: true }).catch(() => null);
        if (!stat || String(stat.ino) !== String(record.evidence.ino)) wrong += 1;
      }
      return { wrong, records };
    },
    idOf: (relative) => registry.at(id.slice(3), relative)?.fileId ?? null,
    async end() { await runtime.close(); setTimeout(() => process.exit(0), 20); },
  };
  process.on("message", async ({ n, ask, given }) => process.send({ n, value: (await asked[ask](given)) ?? null }));
  process.send({ port: web.address().port });
}

// ---------- the changes ----------
async function main() {
  const at = path.resolve(arg("at") ?? "");
  const from = path.resolve(arg("from", path.join(path.dirname(here), "..", "..")));
  if (!arg("at") || !path.relative(path.join(path.dirname(here), "..", ".."), at).startsWith("..")) throw new Error("--at <a folder outside this repository>");
  const shape = arg("shape", "project");
  const sample = path.join(at, `sample-${shape}-${arg("scale", "1")}`);
  await makeSample(sample, shape, Number(arg("scale", "1")));
  const cases = (arg("case") ?? "idle,skipped,unlisted,git").split(",");
  for (let run = 0; run < Number(arg("runs", "1")); run++) await round({ at, from, sample, cases });
}

/** The sample, made once: `shape`'s folders and files (shapes.mjs), each with a few words, and 12,000 notes in 400 folders (`notes`, `project`). */
async function makeSample(sample, shape, scale) {
  if (await fs.stat(`${sample}.made`).catch(() => null)) return;
  console.log(`making ${sample}`);
  const { dirs, files } = ["none", "notes"].includes(shape) ? { dirs: [], files: [] } : shapeOf(shape, scale);
  if (shape !== "none") for (let at = 0; at < 400; at++) {
    dirs.push(...(at % 20 ? [] : [`notes-${at / 20}`]), `notes-${Math.floor(at / 20)}/part-${at}`);
    for (let each = 0; each < 30 * scale; each++) files.push(`notes-${Math.floor(at / 20)}/part-${at}/note-${at}-${each}.md`);
  }
  for (const dir of dirs) await fs.mkdir(path.join(sample, dir), { recursive: true });
  await fs.mkdir(sample, { recursive: true });
  await eachOf(files, (file) => fs.writeFile(path.join(sample, file), file.endsWith(".json") ? `{ "name": "${file}" }\n` : `# ${path.basename(file)}\n\nA line about ${file}.\n`));
  await fs.writeFile(`${sample}.made`, "");
}
async function eachOf(items, work, atOnce = 16) {
  let next = 0;
  await Promise.all(Array.from({ length: atOnce }, async () => { while (next < items.length) await work(items[next++]); }));
}
async function filesUnder(root) {
  const files = [];
  const dirs = [root];
  while (dirs.length) await Promise.all(dirs.splice(0, 32).map(async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) (entry.isDirectory() ? dirs : files).push(path.join(dir, entry.name));
  }));
  return files;
}
/** Every file below `root` as one nobody read for three days (its access alone put back; a sample just written tells nothing). */
async function age(root) {
  const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
  await eachOf(await filesUnder(root), (file) => fs.utimes(file, old, old), 32);
}

async function round({ at, from, sample, cases }) {
  const data = path.join(at, `data-${process.pid}-${Date.now().toString(36)}`);
  await fs.mkdir(path.join(data, "data"), { recursive: true });
  if (cases.some((each) => ["search", "refresh"].includes(each))) {
    await age(sample);
    await sleep(3000); // (written before the folder is watched, by the disk's own times)
  }
  const env = {
    ...process.env, STORM_ROLE: "server", STORM_ASK: JSON.stringify({ from, root: sample, data: path.join(data, "data"), looks: JSON.parse(arg("looks", "{}")) }),
    GALLERY_DATA_DIR: path.join(data, "data"), GALLERY_ASSETS_DIR: path.join(data, "assets"), GALLERY_DEFAULT_WORKSPACE: path.join(data, "home"), GALLERY_CACHE_DIR: path.join(data, "cache"),
    CLAUDE_CONFIG_DIR: path.join(data, "claude"), CODEX_HOME: path.join(data, "codex"), GALLERY_SYSTEM_TRASH: path.join(data, "trash"), GALLERY_INSTALLS_HOME: path.join(data, "installs"),
    GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_AGENTS: "fake", GALLERY_LANGUAGE: "zh",
  };
  const child = fork(here, [], { env, execArgv: ["--max-old-space-size=1500", ...(arg("prof") ? ["--cpu-prof", `--cpu-prof-dir=${arg("prof")}`] : [])] });
  const waiting = new Map();
  let count = 0;
  const started = new Promise((resolve, reject) => {
    child.on("message", (message) => (message.port ? resolve(message.port) : waiting.get(message.n)?.(message.value)));
    child.on("exit", (code) => reject(new Error(`the runtime's process ended (${code})`)));
  });
  const ask = (what, given) => new Promise((resolve) => {
    waiting.set(++count, resolve);
    child.send({ n: count, ask: what, given });
  });
  const opening = performance.now();
  const port = await started;
  const origin = `http://127.0.0.1:${port}`;
  console.log(JSON.stringify({ case: "open", readyMs: Math.round(performance.now() - opening) }));
  await sleep(2000);
  let slowest = 0;
  let over = false;
  const pinging = (async () => {
    while (!over) {
      const began = performance.now();
      await fetch(`${origin}/plain`).then((response) => response.text()).catch(() => {});
      slowest = Math.max(slowest, performance.now() - began);
      await sleep(25);
    }
  })();
  /** `work` done, and the server's processor still again (three half seconds of less than 40 ms of it): what it cost. */
  const measured = async (name, work) => {
    await ask("mark");
    slowest = 0;
    const began = performance.now();
    const more = (await work()) ?? {};
    const madeMs = Math.round(performance.now() - began);
    let quiet = performance.now();
    const stand = async () => {
      let last = await ask("cpu");
      let still = 0;
      while (still < 5 && performance.now() - began < 200_000) {
        await sleep(500);
        const now = await ask("cpu");
        if (now - last < 45) still += 1;
        else {
          still = 0;
          quiet = performance.now();
        }
        last = now;
      }
    };
    await stand();
    const firstQuiet = quiet;
    await ask("looked"); // (the folder looked over once more, a while after)
    if (performance.now() - quiet > 3000) {
      quiet = performance.now();
      await stand();
    }
    const { said, ...spent } = await ask("spent");
    console.log(JSON.stringify({ case: name, madeMs, quietMs: Math.round(firstQuiet - began), ...(quiet > firstQuiet ? { lookedMs: Math.round(quiet - began) } : {}), ...spent, answerMs: Math.round(slowest), ...(typeof more === "function" ? await more() : more), ...(said.length ? { said: said.slice(0, 3) } : {}) }));
  };
  const made = path.join(sample, "zz-made");
  const listen = async (relative) => {
    const id = await ask("idOf", relative);
    await fetch(`${origin}/generated/${id}.html`).then((response) => response.text());
    const news = [];
    const asked = http.get(`${origin}/__gallery/events?slug=${id}`, (response) => {
      response.setEncoding("utf8");
      response.on("data", (chunk) => { for (const line of chunk.split("\n")) if (line.startsWith("data: ")) news.push({ at: performance.now(), line: line.slice(6) }); });
      response.on("error", () => {});
    });
    asked.on("error", () => {});
    await sleep(500);
    return { id, news, stop: () => asked.destroy() };
  };
  const noteStorm = async (name, dirs, each) => {
    const notes = [];
    for (let dir = 0; dir < dirs; dir++) for (let at = 0; at < each; at++) notes.push(path.join(made, `set-${dir}`, `note-${dir}-${at}.md`));
    for (let dir = 0; dir < dirs; dir++) await fs.mkdir(path.join(made, `set-${dir}`), { recursive: true });
    await eachOf(notes, (file) => fs.writeFile(file, `# ${path.basename(file)}\n\nBefore.\n`));
    while (!(await ask("idOf", path.relative(sample, notes.at(-1)).split(path.sep).join("/")))) await sleep(200);
    await sleep(3000);
    const open = await listen(path.relative(sample, notes[Math.floor(notes.length / 2)]).split(path.sep).join("/"));
    await measured(name, async () => {
      let written = 0;
      for (const file of notes) {
        await fs.unlink(file);
        await fs.writeFile(file, `# ${path.basename(file)}\n\nAfter the storm.\n`);
        if (file === notes[Math.floor(notes.length / 2)]) written = performance.now();
      }
      return async () => {
        const told = open.news.filter((each) => each.at > written);
        return { toldMs: told.length ? Math.round(told.at(-1).at - written) : null, ...(await ask("wrong")) };
      };
    });
    open.stop();
    await fs.rm(made, { recursive: true, force: true, maxRetries: 5 });
    await sleep(4000);
  };
  const DO = {
    idle: () => measured("idle", () => sleep(500)),
    async skipped() {
      const dir = path.join(sample, "node_modules");
      await measured("skipped", async () => {
        for (let at = 0; at < 200; at++) await fs.mkdir(path.join(dir, `d${at}`, "lib"), { recursive: true });
        await eachOf(Array.from({ length: 5000 }, (_, at) => path.join(dir, `d${Math.floor(at / 25)}`, "lib", `file-${at}.js`)), (file) => fs.writeFile(file, "x".repeat(200)));
        await sleep(1500);
        await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
      });
    },
    async unlisted() {
      await measured("unlisted", async () => {
        const began = performance.now();
        for (let at = 0; at < 3000; at++) {
          const dir = path.join(made, `d${Math.floor(at / 25)}`);
          if (at % 25 === 0) await fs.mkdir(dir, { recursive: true });
          await fs.writeFile(path.join(dir, `file-${at}.bin`), "x".repeat(200));
          const due = began + ((at + 1) / 200) * 1000;
          if (performance.now() < due - 4) await sleep(due - performance.now());
        }
        await sleep(1500);
        await fs.rm(made, { recursive: true, force: true, maxRetries: 5 });
      });
    },
    async one() {
      const note = path.join(sample, "open-note.md");
      await fs.writeFile(note, "# open\n");
      while (!(await ask("idOf", "open-note.md"))) await sleep(200);
      const open = await listen("open-note.md");
      await measured("one", async () => {
        const slow = [];
        for (let each = 0; each < 12; each++) {
          const before = open.news.length;
          const wrote = performance.now();
          await fs.writeFile(note, `# open\n\nWrite ${each}.\n`);
          while (open.news.length === before && performance.now() - wrote < 30_000) await sleep(5);
          slow.push(performance.now() - wrote);
          await sleep(250);
        }
        return { toldMs: Math.round(Math.max(...slow)), toldMedianMs: Math.round(slow.sort((a, b) => a - b)[slow.length >> 1]) };
      });
      open.stop();
      await fs.rm(note, { force: true });
    },
    git: () => noteStorm("git", 3, 1000),
    gitwide: () => noteStorm("gitwide", 1500, 2),
    async twice() {
      const [dirs, each] = arg("spread", "gitwide") === "git" ? [3, 1000] : [1500, 2];
      const notes = [];
      for (let dir = 0; dir < dirs; dir++) for (let at = 0; at < each; at++) notes.push(path.join(made, `set-${dir}`, `note-${dir}-${at}.md`));
      for (let dir = 0; dir < dirs; dir++) await fs.mkdir(path.join(made, `set-${dir}`), { recursive: true });
      const part = (at) => `part${String(Math.floor(at / 100)).padStart(3, "0")}`; // (of a hundred: an answer has 200 at most)
      const words = (word, at) => `# ${path.basename(notes[at])}\n\nWords ${word} ${part(at)}.\n`;
      await eachOf(notes.keys().toArray(), (at) => fs.writeFile(notes[at], words("before", at)));
      while (!(await ask("idOf", path.relative(sample, notes.at(-1)).split(path.sep).join("/")))) await sleep(200);
      await ask("search");
      await ask("looked");
      await sleep(Number(arg("rest", "30000"))); // (the look over what was just made paid for)
      const burst = async (word) => {
        for (const [at, file] of notes.entries()) {
          await fs.unlink(file);
          await fs.writeFile(file, words(word, at));
        }
      };
      await measured("twice", async () => {
        const began = performance.now();
        await burst("first");
        const firstMs = Math.round(performance.now() - began);
        await sleep(Number(arg("gap", "5000")));
        await burst("second");
        const end = performance.now();
        const stale = [];
        let saidMs = 0;
        for (;;) {
          const { count, pending } = await ask("found", "words first");
          const at = Math.round(performance.now() - end);
          if (stale.at(-1)?.[1] !== count) stale.push([at, count]);
          saidMs = at;
          if ((!count && !pending) || at > 300_000) break;
          await sleep(500);
        }
        let missing = notes.length;
        for (let at = 0; at < notes.length; at += 100) missing -= (await ask("found", `words second ${part(at)}`)).count;
        return { firstMs, endMs: Math.round(end - began), staleMs: stale.at(-1)[0], saidMs, stale, missing };
      });
      await fs.rm(made, { recursive: true, force: true, maxRetries: 5 });
      await sleep(4000);
    },
    async touched() {
      const notes = (await filesUnder(sample)).filter((file) => file.endsWith(".md"));
      const stats = new Map();
      await eachOf(notes, async (file) => stats.set(file, await fs.stat(file)));
      await measured("touched", async () => { await eachOf(notes, (file) => fs.utimes(file, new Date(), stats.get(file).mtime)); return { files: notes.length }; });
    },
    async search() {
      await measured("search", async () => {
        const began = performance.now();
        await ask("search");
        return { searchedMs: Math.round(performance.now() - began) };
      });
    },
    async refresh() {
      await age(sample);
      await sleep(5000);
      await measured("refresh", async () => {
        const reading = filesUnder(sample).then((files) => eachOf(files, (file) => fs.readFile(file)));
        await sleep(1500);
        const began = performance.now();
        await ask("refresh");
        const refreshMs = Math.round(performance.now() - began);
        await reading;
        return { refreshMs };
      });
    },
    async come() {
      const tree = path.join(at, "come");
      const dirs = Number(arg("come", "30000"));
      if (!(await fs.stat(path.join(tree, "last.md")).catch(() => null))) {
        console.log("making the folder that comes");
        const own = ["."];
        for (let each = 1; each < dirs; each++) own.push(`${own[Math.floor((each - 1) / 8)]}/f-${each}`);
        for (const dir of own) await fs.mkdir(path.join(tree, dir), { recursive: true });
        await eachOf(own, (dir) => fs.writeFile(path.join(tree, dir, "in.md"), `# in ${dir}\n`));
        await fs.writeFile(path.join(tree, "last.md"), "# last\n");
      }
      await age(tree); // (as one lying there for days: what reads it makes news of itself)
      const note = path.join(sample, "open-note.md");
      await fs.writeFile(note, "# open\n");
      while (!(await ask("idOf", "open-note.md"))) await sleep(200);
      const open = await listen("open-note.md");
      await measured("come", async () => {
        await fs.rename(tree, path.join(sample, "zz-come"));
        const began = performance.now();
        const slow = [];
        let listedMs = null;
        for (let each = 0; performance.now() - began < 90_000 && (listedMs === null || each < 12); each++) {
          const before = open.news.length;
          const wrote = performance.now();
          await fs.writeFile(note, `# open\n\nWrite ${each}.\n`);
          while (open.news.length === before && performance.now() - wrote < 30_000) await sleep(5);
          slow.push(performance.now() - wrote);
          if (listedMs === null && (await ask("idOf", "zz-come/last.md"))) listedMs = Math.round(performance.now() - began);
          await sleep(250);
        }
        return { listedMs, toldMs: Math.round(Math.max(...slow)), toldMedianMs: Math.round(slow.sort((a, b) => a - b)[slow.length >> 1]) };
      });
      open.stop();
      await measured("gone", async () => {
        for (let tries = 0; ; tries++) {
          try {
            await fs.rename(path.join(sample, "zz-come"), tree);
            break;
          } catch (error) {
            if (tries > 40) throw error;
            await sleep(250);
          }
        }
      });
      await fs.rm(note, { force: true });
    },
  };
  try {
    for (const each of cases) await DO[each]();
    console.log(JSON.stringify({ case: "all of it", ...(await ask("all")) })); // (what a case has made ready beforehand counted too)
  } finally {
    over = true;
    await pinging;
    child.removeAllListeners("exit");
    const ended = new Promise((resolve) => child.on("exit", resolve));
    void ask("end");
    await Promise.race([ended, sleep(10_000).then(() => child.kill())]);
    await fs.rm(made, { recursive: true, force: true }).catch(() => {});
    await fs.rm(data, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}
