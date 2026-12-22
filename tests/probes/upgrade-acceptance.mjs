// Usage: node tests/probes/upgrade-acceptance.mjs [--port 8600] [--shots <folder>] [--from <checkout>] [--keep] [--plan-only]
//
// The upgrade acceptance of the unified folders (5a-G of the unified folders: "用 4b 的老用户样本做一遍
// 升级验收：卡片、「开始迁移」、迁完侧栏和文档都对", and the look's defaults kept: docs/folders.md "Migration"). An old user's
// machine as 0.4.3 left it, made in a temporary folder: copies of the main checkout's reports/ (--from, the main working tree by
// default even when this runs in a worktree: the default workspace, as it is there, its uncommitted changes listed first,
// `git status --short reports`, never written: only read and copied), its showcase workspace (another registered workspace) and a folder mixing git, Markdown, CSV and JSONL (a local folder), with a
// data folder written by hand as 0.4.3 wrote it (workspaces.json naming both workspaces, folders.json the local folder,
// favorites.json, appearance.json a look other than the default, one document's doc.json choosing the default size, a custom
// block and a custom page of the user's in the default workspace, an instance of the block in a document). Then `gallery serve`
// on it, every place of Gallery's in the temporary folder (GALLERY_DATA_DIR, GALLERY_ASSETS_DIR, GALLERY_DEFAULT_WORKSPACE,
// GALLERY_SYSTEM_TRASH), and Chrome (headless, puppeteer-core) walks the user's way: the sidebar's migration cards, 开始迁移 on
// each, the run followed to done, then the sidebar (我的文档 a folder's column, the other workspace's column as
// `gallery migrate`'s plan said, asked of a copy of the data folder first; the local folder's column, its .gitignore's build/
// not listed; no collection: the old sidebar's nesting subpages, each in the folder beside its page of its name, their
// attachments at their own level, the folder tree's kids and paired, order.json the old order, no other folder made), documents opened (the one that chose the default size drawn at it, another at appearance.json's large; the
// custom block drawn), the favorites, the custom block and page in the asset folder, the other workspace's global things not
// taken (in its backup, said; each done card's 迁移报告 line checked and gallery migrate --status saved beside the pictures), the migrated documents at their old files' times (gallery
// list's edited too, 最近编辑's) and no edit counted in the heat map, the old addresses answering 410. Each step
// said as it goes and a picture taken (--shots, a temporary folder by default: never the repository); the server stopped and the
// temporary folder taken away at the end (--keep leaves it). --plan-only makes the sample and asks `gallery migrate` for its plan,
// no server, no browser. Last, reports/ as it was (git status --short reports the same: only read). Exits 1 when a check fails. Not part of kit:check: it is run by hand on a branch where the server starts.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const bin = path.join(repo, "src", "cli", "bin.mjs");
const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const PORT = Number(flag("--port", process.env.GALLERY_TEST_PORTS?.split("-")[0] ?? 8600));
const keep = process.argv.includes("--keep");
const planOnly = process.argv.includes("--plan-only");
// Where the samples are copied from: the main working tree (a worktree's .git names it), whose reports/ is the user's.
const mainTree = () => {
  try {
    return path.dirname(execFileSync("git", ["-C", repo, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim());
  } catch {
    return repo;
  }
};
const from = path.resolve(flag("--from", mainTree()));
const CHROME = process.env.GALLERY_BROWSER || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";

const base = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-upgrade-"));
const shots = path.resolve(flag("--shots", path.join(os.tmpdir(), `gallery-upgrade-shots-${Date.now().toString(36)}`)));
await fs.mkdir(shots, { recursive: true });
const places = {
  data: path.join(base, "data"),
  assets: path.join(base, "dot-gallery"),
  home: path.join(base, "Documents", "Gallery"), // the default workspace: ~/Documents/Gallery as 0.4.3 had it
  other: path.join(base, "展示"),
  mixed: path.join(base, "项目笔记"),
  trash: path.join(base, "trash"),
  scaffold: path.join(base, "scaffold"),
};
// Every place of Gallery's in the temporary folder; nothing of the user's (8080's data folder, ~/.gallery, ~/Documents/Gallery).
const env = {
  ...process.env,
  GALLERY_DATA_DIR: places.data, GALLERY_ASSETS_DIR: places.assets, GALLERY_DEFAULT_WORKSPACE: places.home, GALLERY_SYSTEM_TRASH: places.trash,
  GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_LANGUAGE: "zh", GALLERY_NO_UPDATE_CHECK: "1",
  GALLERY_NO_WELCOME: "1", // no welcome tour over the migration card it clicks (src/shared/welcome.mjs)
  GALLERY_VITE_CACHE_DIR: path.join(base, "vite-cache"), // not node_modules/.vite, which 8080's Vite uses
};
for (const name of ["GALLERY_WORKSPACE", "GALLERY_UNIFIED", "GALLERY_NO_DEFAULT_HOME", "GALLERY_NO_DEFAULT_TREE", "GALLERY_PORT"]) delete env[name];

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${!ok && detail ? `\n     ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 600)}` : ""}`);
  return Boolean(ok);
}
const say = (line) => console.log(`\n== ${line}`);
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
const readJson = (file) => fs.readFile(file, "utf8").then((text) => JSON.parse(text.replace(/^\uFEFF/, "")), () => null);
const gallery = (args, { timeout = 240_000, more = {} } = {}) => spawnSync(process.execPath, [bin, ...args], { cwd: base, env: { ...env, ...more }, encoding: "utf8", timeout });
// A folder's id bare (folders.json's) and as a project's (fp-: the workbench's addresses, favorites, gallery list --folder).
const bare = (id) => String(id ?? "").replace(/^fp-/, "");
const project = (id) => `fp-${bare(id)}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const workspaceId = (root) => `ws-${createHash("sha256").update(process.platform === "win32" ? path.resolve(root).toLowerCase() : path.resolve(root)).digest("hex").slice(0, 6)}`;
const folderIdNew = () => {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  const bytes = [...createHash("sha256").update(`${Date.now()}-${Math.random()}`).digest()].slice(0, 16);
  let bits = "";
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  return Array.from({ length: 26 }, (_, at) => alphabet[parseInt(bits.slice(at * 5, at * 5 + 5).padEnd(5, "0"), 2)]).join("");
};

let server = null;
let browser = null;
const facts = {};
let reportsBefore = null;
try {
  // ---------- the sample ----------
  say(`the sample in ${base}`);
  const reportsStatus = execFileSync("git", ["-C", from, "status", "--short", "reports"], { encoding: "utf8" });
  reportsBefore = reportsStatus;
  await fs.writeFile(path.join(shots, "reports-status-before.txt"), reportsStatus);
  console.log(`${path.join(from, "reports")} as it is (its uncommitted changes, copied as they are):\n${reportsStatus.trimEnd() || "(none)"}`);
  const copy = (source, to) => fs.cp(source, to, { recursive: true, force: false, errorOnExist: false, preserveTimestamps: true, filter: (each) => !/[\\/]node_modules([\\/]|$)/.test(each) });
  await copy(path.join(from, "reports"), places.home);
  const showcase = path.join(from, ".proto", "showcase", "reports");
  // The showcase only while it is an old workspace (its gallery.json): once migrated it is no sample of 0.4.3's,
  // but the migration left the old workspace as it was in its backup beside it (<showcase>/../.gallery-backup-<id>/files/0),
  // so that copy is the sample then; a workspace written here only when neither is there.
  const backupOf = () => {
    const near = path.dirname(showcase);
    if (!existsSync(near)) return null;
    for (const name of readdirSync(near).filter((each) => each.startsWith(".gallery-backup-")).sort().reverse()) {
      const old = path.join(near, name, "files", "0");
      if (existsSync(path.join(old, "gallery.json"))) return old;
    }
    return null;
  };
  const backup = existsSync(path.join(showcase, "gallery.json")) ? null : backupOf();
  if (existsSync(path.join(showcase, "gallery.json"))) await copy(showcase, places.other);
  else if (backup) {
    console.log(`(${showcase} is not an old workspace: its migration's backup ${backup} copied instead, the old workspace as it was)`);
    await copy(backup, places.other);
  } else {
    console.log(`(${showcase} is not an old workspace: another workspace of two documents written instead, 展示二 nested under 展示一 in its own outline, a picture of its own)`);
    await write(path.join(places.other, "gallery.json"), `${JSON.stringify({ gallery: "workspace", version: 1 }, null, 2)}\n`);
    for (const [slug, title] of [["alpha", "展示一"], ["beta", "展示二"]]) {
      const picture = slug === "beta" ? `<p><img src="assets/pic.png" alt=""></p>` : "";
      await write(path.join(places.other, slug, "doc.html"), `<!doctype html>\n<html lang="zh-CN">\n<head><meta charset="utf-8"><title>${title}</title></head>\n<body><main class="doc-page" data-doc-id="${slug}"><header class="doc-header"><h1 class="doc-title">${title}</h1></header><p>${title}的正文</p>${picture}</main></body>\n</html>\n`);
      await write(path.join(places.other, slug, "doc.json"), `${JSON.stringify({ title, type: "report" }, null, 2)}\n`);
    }
    await write(path.join(places.other, "beta", "assets", "pic.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
    await write(path.join(places.other, ".gallery", "outline.json"), `${JSON.stringify({ version: 2, children: { "": ["alpha"], alpha: ["beta"] } }, null, 2)}\n`);
  }
  const docsOf = async (root) => {
    const out = [];
    for (const entry of await fs.readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      for (const [html, json] of [["doc.html", "doc.json"], ["report.html", "report.json"]]) {
        const meta = await readJson(path.join(root, entry.name, json));
        if (meta && existsSync(path.join(root, entry.name, html))) out.push({ slug: entry.name, html, json, title: meta.title ?? entry.name, meta });
      }
    }
    return out.sort((a, b) => a.slug.localeCompare(b.slug));
  };
  const homeDocs = (await docsOf(places.home)).filter((doc) => doc.slug !== "instructions");
  // Whether the other workspace has global things of its own (its packs, pages, settings: not taken, said); the written one has none.
  facts.otherGlobals = ["components", "pages", "preferences.md", "settings.json"].some((name) => existsSync(path.join(places.other, name)));
  const otherDocs = await docsOf(places.other);
  check("the sample: the default workspace's documents", homeDocs.length >= 2, homeDocs.map((doc) => doc.slug));
  check("the sample: the other workspace's documents", otherDocs.length >= 1, otherDocs.map((doc) => doc.slug));
  // The one choosing the default size (its doc.json's look), and one choosing nothing (drawn at appearance.json's large).
  const plainTitle = (doc) => !/^未命名文档/.test(doc.title);
  const chosen = homeDocs.find((doc) => doc.slug === "quick-start") ?? homeDocs.find(plainTitle) ?? homeDocs[0];
  const other = homeDocs.find((doc) => doc.slug === "doc-8") ?? homeDocs.find((doc) => doc !== chosen && plainTitle(doc)) ?? homeDocs.find((doc) => doc !== chosen);
  chosen.meta.look = { ...(chosen.meta.look ?? {}), size: "default" };
  await write(path.join(places.home, chosen.slug, chosen.json), `${JSON.stringify(chosen.meta, null, 2)}\n`);
  if (other.meta.look) {
    delete other.meta.look.size;
    await write(path.join(places.home, other.slug, other.json), `${JSON.stringify(other.meta, null, 2)}\n`);
  }
  facts.chosen = { slug: chosen.slug, title: chosen.title };
  facts.other = { slug: other.slug, title: other.title };
  console.log(`chose the default size: ${chosen.slug} (${chosen.title}); none chosen: ${other.slug} (${other.title})`);
  // A custom block and a custom page of the user's, made as the commands make them (in a scaffold's asset folder), put where 0.4.3
  // kept them (the workspace's components/local/, pages/), and the block's instance in a document.
  const scaffoldEnv = { ...env, GALLERY_DATA_DIR: path.join(places.scaffold, "data"), GALLERY_ASSETS_DIR: path.join(places.scaffold, "assets"), GALLERY_DEFAULT_WORKSPACE: path.join(places.scaffold, "home"), GALLERY_NO_DEFAULT_HOME: "1" };
  for (const args of [["block", "new", "old-banner"], ["page", "new", "desk", "桌面"]]) {
    const made = spawnSync(process.execPath, [bin, ...args], { cwd: base, env: scaffoldEnv, encoding: "utf8", timeout: 120_000 });
    check(`the sample: gallery ${args.join(" ")} (scaffolded)`, made.status === 0, `${made.stdout}${made.stderr}`);
  }
  await fs.cp(path.join(places.scaffold, "assets", "components", "local", "old-banner"), path.join(places.home, "components", "local", "old-banner"), { recursive: true });
  await fs.cp(path.join(places.scaffold, "assets", "pages", "desk"), path.join(places.home, "pages", "desk"), { recursive: true });
  const otherHtml = path.join(places.home, other.slug, other.html);
  const text = await fs.readFile(otherHtml, "utf8");
  const otherTime = (await fs.stat(otherHtml)).mtime;
  await fs.writeFile(otherHtml, text.replace(/<\/main>/i, `  <div data-doc-component="local/old-banner">\n    <h3>旧版的块</h3>\n    <p>升级前用的自定义块</p>\n  </div>\n</main>`));
  await fs.utimes(otherHtml, new Date(), otherTime);
  check("the sample: the custom block's instance in a document", (await fs.readFile(otherHtml, "utf8")).includes(`data-doc-component="local/old-banner"`));
  // The mixed folder: git, Markdown, CSV, JSONL, a build folder its .gitignore names.
  await write(path.join(places.mixed, "README.md"), "# 项目笔记\n\n混了 git、Markdown、CSV 的文件夹。\n");
  await write(path.join(places.mixed, "笔记", "周会.md"), "# 周会\n\n- 一\n- 二\n");
  await write(path.join(places.mixed, "数据", "表.csv"), "名字,数量\n甲,1\n乙,2\n");
  await write(path.join(places.mixed, "数据", "行.jsonl"), `${JSON.stringify({ a: 1 })}\n${JSON.stringify({ a: 2 })}\n`);
  await write(path.join(places.mixed, ".gitignore"), "build/\n");
  await write(path.join(places.mixed, "build", "out.md"), "# 构建出来的\n");
  const git = spawnSync("git", ["init", "-q", places.mixed], { encoding: "utf8" });
  check("the sample: the mixed folder is a git repository", git.status === 0 && existsSync(path.join(places.mixed, ".git")), git.stderr);
  // The data folder as 0.4.3 wrote it.
  const seen = new Date().toISOString();
  await write(path.join(places.data, "workspaces.json"), `${JSON.stringify({ version: 1, workspaces: [{ root: places.home, seen }, { root: places.other, seen }] }, null, 2)}\n`);
  const mixedId = folderIdNew();
  await write(path.join(places.data, "folders.json"), `${JSON.stringify({ version: 2, folders: [{ id: mixedId, root: places.mixed, added: seen }] }, null, 2)}\n`);
  // The favorites as 0.4.3's sidebar kept them: one list, the default workspace's (the sidebar's), a document of another workspace
  // in it as ~<its ws id>/<slug>.
  await write(path.join(places.data, "favorites.json"), `${JSON.stringify({ version: 1, workspaces: { [workspaceId(places.home)]: [chosen.slug, other.slug, `~${workspaceId(places.other)}/${otherDocs[0].slug}`] } }, null, 2)}\n`);
  await write(path.join(places.data, "appearance.json"), `${JSON.stringify({ look: { size: "large" } }, null, 2)}\n`);
  facts.mixedId = mixedId;
  facts.favorites = { home: [chosen.title, other.title], other: otherDocs[0].title };

  // ---------- gallery migrate's plan (no server) ----------
  // Asked of a copy of the data folder: the plan it records stays there, the user's way below starts from none (as an upgrade does).
  say("gallery migrate (the plan alone, on a copy of the data folder)");
  await fs.cp(places.data, path.join(base, "data-plan"), { recursive: true });
  const plan = gallery(["migrate"], { more: { GALLERY_DATA_DIR: path.join(base, "data-plan") } });
  check("gallery migrate plans the old content", plan.status === 0 && /迁移计划 m-/.test(`${plan.stdout}${plan.stderr}`), `${plan.status}: ${`${plan.stdout}${plan.stderr}`.slice(0, 1200)}`);
  await fs.writeFile(path.join(shots, "migrate-plan.txt"), `${plan.stdout}\n${plan.stderr}`);
  const planned = `${plan.stdout}${plan.stderr}`;
  check("the plan names both workspaces", planned.includes(places.home) && planned.includes(places.other), planned.slice(0, 600));
  // What the plan says of each workspace's place in the sidebar after: a folder's column of its own, its old nesting subpages (the
  // folder beside the page of its name: never a collection since the subpages).
  const blockOf = (root) => planned.split("旧工作区：").find((part) => part.startsWith(root)) ?? "";
  const asColumn = (root) => blockOf(root).includes("侧栏里是普通的文件夹一栏");
  const nests = (root) => Number(/旧侧栏里的嵌套照原样放：(\d+) 篇子页面/.exec(blockOf(root))?.[1] ?? 0);
  facts.plan = { home: { column: asColumn(places.home), subpages: nests(places.home) }, other: { column: asColumn(places.other), subpages: nests(places.other) } };
  check("the plan: no collection made of a nesting", !/合集/.test(planned), planned.split("\n").filter((line) => line.includes("合集")));
  // Each workspace's folders before the migrations (relative, posix): what the run may add beside them is the subpages' folders the
  // plan names and assets/, no other (a document with no subpage gets no folder).
  const dirsOf = async (root, rel = "", out = new Set()) => {
    for (const entry of await fs.readdir(path.join(root, rel), { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const at = rel ? `${rel}/${entry.name}` : entry.name;
      out.add(at.toLowerCase());
      await dirsOf(root, at, out);
    }
    return out;
  };
  facts.dirsBefore = { home: [...await dirsOf(places.home)], other: [...await dirsOf(places.other)] };
  // The pictures and files an old document named under assets/ that were not there before the migrations either (the sample's
  // own broken references: the showcase's backup has one such document): the run keeps such a reference pointing where the
  // attachment would be, so the check after does not count them against it, it says them.
  const missingOf = async (root) => {
    const out = new Set();
    for (const dir of await dirsOf(root)) {
      for (const name of ["report.html", "doc.html"]) {
        const html = await fs.readFile(path.join(root, ...dir.split("/"), name), "utf8").catch(() => null);
        if (html == null) continue;
        for (const [, ref] of html.matchAll(/\s(?:src|href)="([^"#?:]+\/[^"#?:]+)"/g)) {
          if (!/(^|\/)assets\//.test(ref)) continue;
          let rel = ref;
          try { rel = decodeURI(ref); } catch {}
          if (!existsSync(path.join(root, ...dir.split("/"), ...rel.split("/")))) out.add(`${dir}/${rel}`.toLowerCase());
        }
      }
    }
    return out;
  };
  facts.missingBefore = { home: await missingOf(places.home), other: await missingOf(places.other) };
  console.log(`the plan: ${JSON.stringify(facts.plan)}`);
  if (planOnly) throw Object.assign(new Error("plan only"), { planOnly: true });

  // ---------- the server and the browser ----------
  say(`gallery serve --port ${PORT}`);
  const log = await fs.open(path.join(shots, "server.log"), "w");
  server = spawn(process.execPath, [bin, "serve", "--port", String(PORT)], { cwd: base, env, stdio: ["ignore", log.fd, log.fd], windowsHide: true });
  const origin = `http://127.0.0.1:${PORT}`;
  let up = false;
  for (const until = Date.now() + 180_000; Date.now() < until && server.exitCode === null; await sleep(500)) {
    up = await fetch(`${origin}/__gallery/workspace/migration`).then((response) => response.ok, () => false);
    if (up) break;
  }
  if (!check("the server answers", up, (await fs.readFile(path.join(shots, "server.log"), "utf8").catch(() => "")).slice(-1500))) throw new Error("no server");
  const puppeteer = (await import("puppeteer-core")).default;
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run", "--no-default-browser-check", `--user-data-dir=${path.join(base, "chrome")}`] });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewport({ width: 1360, height: 900 });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  let shot = 0;
  const picture = async (name) => {
    await sleep(400);
    const file = path.join(shots, `${String(++shot).padStart(2, "0")}-${name}.png`);
    await page.screenshot({ path: file }).catch(() => {});
    return file;
  };
  const waitFor = async (test, timeout = 10_000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(250)) if (await test().catch(() => false)) return true;
    return false;
  };
  const openWorkbench = async (hash = "") => {
    await page.goto(`${origin}/${hash}`, { waitUntil: "load" });
    await page.waitForSelector(".section[data-column], .sb-no-folders", { timeout: 30_000 });
    await sleep(600);
  };
  const cardOf = () => page.evaluate(() => {
    const card = document.querySelector(".mig-card");
    return card ? { status: card.dataset.status, id: card.dataset.migration, text: (card.textContent ?? "").slice(0, 400) } : null;
  });
  const oldAnswer = async (address) => {
    const response = await fetch(`${origin}${address}`, { cache: "no-store" });
    const body = await response.text();
    return { address, status: response.status, said: body.includes("这是旧版工作区的地址"), editable: /contenteditable/i.test(body) };
  };
  // The sidebar's sections in their order: a folder's column by its id, an old workspace's section by its root (old:<root>).
  const sections = () => page.evaluate(() => [...document.querySelectorAll(".sb-scroll .section")].flatMap((section) => (section.dataset.folder ? [section.dataset.folder] : section.dataset.oldRoot ? [`old:${section.dataset.oldRoot.toLowerCase()}`] : [])));
  const columns = () => page.evaluate(() => [...document.querySelectorAll(".section[data-column]")].map((section) => ({ id: section.dataset.column, folder: section.dataset.folder ?? null, label: section.querySelector(".sec-label")?.textContent ?? null, rows: [...section.querySelectorAll(".row")].map((row) => ({ path: row.dataset.path ?? null, title: row.querySelector(".row-title")?.textContent?.trim() ?? "" })) })));

  // ---------- the first start after upgrading ----------
  say("the first start: the cards");
  await openWorkbench();
  const cards = await waitFor(() => page.evaluate(() => document.querySelectorAll(".mig-note .mig-start").length >= 2), 20_000);
  const notes = await page.evaluate(() => [...document.querySelectorAll(".mig-note")].map((note) => ({ root: note.dataset.root ?? null, mine: note.classList.contains("mine"), start: Boolean(note.querySelector(".mig-start")), text: (note.textContent ?? "").slice(0, 120) })));
  check("the sidebar: a migration card for each old workspace, each with 开始迁移", cards && notes.some((note) => note.mine && note.start) && notes.some((note) => !note.mine && note.start), notes);
  check("我的文档 (the default workspace): a section of its own with the small card, none of its documents listed", await page.evaluate(() => { const section = document.querySelector(".section.mig-mine"); return Boolean(section?.querySelector(".mig-note.mine .mig-start")) && section.querySelectorAll(".row").length === 0; }));
  const firstColumns = await columns();
  check("the local folder's column is there before the migration", firstColumns.some((column) => bare(column.folder) === mixedId), firstColumns);
  const firstSections = await sections();
  await picture("first-start-cards");
  const survey = await (await fetch(`${origin}/__gallery/workspace/migration`)).json().catch(() => null);
  const wsOf = (root) => survey?.found?.workspaces?.find((each) => each.root?.toLowerCase() === root.toLowerCase())?.ws ?? null;
  const homeWs = wsOf(places.home);
  const oldAddresses = [`/~${homeWs}/generated/${chosen.slug}.html`, `/generated/${chosen.slug}.html`];
  const before = await Promise.all(oldAddresses.map(oldAnswer));
  check("the old addresses answer the page that says so (410)", Boolean(homeWs) && before.every((each) => each.status === 410 && each.said && !each.editable), before);

  // ---------- 开始迁移, each workspace ----------
  const migrate = async (selector, name) => {
    say(`开始迁移: ${name}`);
    await page.evaluate(() => {
      window.__statuses = [];
      new MutationObserver(() => {
        const status = document.querySelector(".mig-card")?.dataset.status ?? null;
        if (status && window.__statuses.at(-1) !== status) window.__statuses.push(status);
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-status"] });
    });
    const clicked = await page.evaluate((selector) => {
      const button = document.querySelector(selector);
      button?.click();
      return Boolean(button);
    }, selector);
    if (!check(`${name}: 开始迁移 clicked`, clicked, selector)) return null;
    const started = await waitFor(async () => ["running", "done", "paused", "failed", "planned"].includes((await cardOf())?.status), 30_000);
    check(`${name}: the card follows the run`, started, await cardOf());
    if ((await cardOf())?.status === "running") await picture(`${name}-running`);
    const ended = await waitFor(async () => ["done", "paused", "failed"].includes((await cardOf())?.status), 600_000);
    const card = await cardOf();
    await picture(`${name}-${card?.status ?? "none"}`);
    const statuses = await page.evaluate(() => window.__statuses);
    check(`${name}: done`, ended && card?.status === "done", { card, statuses });
    if (card?.status === "done") {
      // The report is not in the card (the user, 2026-12-10: 这个密密麻麻的大段文字是不会有人看的): one line of counts and the
      // sentence that hands gallery migrate --status to the Agent; the report itself the command's, kept beside the pictures.
      const summary = await page.evaluate(() => ({
        line: document.querySelector(".mig-card .mig-summary small")?.textContent ?? null,
        sentence: document.querySelector(".mig-card .mig-summary .mig-copy")?.dataset.sentence ?? null,
        backup: document.querySelector(".mig-card .mig-box.backup .mig-box-t")?.textContent ?? null,
        reveal: Boolean(document.querySelector(".mig-card .mig-reveal-backup")),
        copies: [...document.querySelectorAll(".mig-card .mig-copy")].map((button) => button.textContent.trim()),
        paths: /[A-Za-z]:\\|gallery migrate/.test(document.querySelector(".mig-card .mig-res-list")?.textContent ?? ""),
      }));
      check(`${name}: 迁移报告 a line of counts, the report handed to the Agent`, Boolean(summary.line) && !summary.paths && summary.sentence?.includes(`gallery migrate --status ${card.id}`) && /^已备份( [\d.]+ (KB|MB|GB))?$/.test(summary.backup ?? "") && summary.reveal && summary.copies.join() === "复制给 Agent 的话,复制清理的话", summary);
      const status = gallery(["migrate", "--status", card.id]);
      await fs.writeFile(path.join(shots, `${String(shot).padStart(2, "0")}-${name}-status.txt`), `${status.stdout}\n${status.stderr}`);
      check(`${name}: gallery migrate --status says the whole report`, status.status === 0 && /^迁移完成 /.test(status.stdout) && /\n备份：/.test(status.stdout) && /\n新的位置：/.test(status.stdout) && /\n旧文件到新文件的对照（\d+ 篇/.test(status.stdout) && /\n下一步：/.test(status.stdout), status.stdout.slice(0, 1500));
      if (name === "other-workspace" && facts.otherGlobals) check(`${name}: what was not brought over said with how to install it, Gallery's own packs apart`, /\n没带过来的（\d+ 项；问用户要不要装/.test(status.stdout) && !/没带过来的[^]*?\n\n/.exec(status.stdout)?.[0].includes("自带的块包"), status.stdout.slice(0, 3000));
      await page.click(".mig-card .mig-collapse").catch(() => {});
      await waitFor(async () => (await cardOf()) === null, 5000);
    }
    return card;
  };
  // Each old document's file and its time before the migrations (最近编辑 orders by a file's time: the new files keep these).
  const oldTimes = new Map();
  for (const [root, docs] of [[places.home, homeDocs], [places.other, otherDocs]]) {
    for (const doc of docs) oldTimes.set(path.resolve(root, doc.slug, doc.html).toLowerCase(), (await fs.stat(path.join(root, doc.slug, doc.html))).mtimeMs);
  }
  const migrationsBegan = Date.now();
  await migrate(".section.mig-mine .mig-note.mine .mig-start", "default-workspace");
  await openWorkbench();
  const otherSelector = await page.evaluate((root) => {
    const note = [...document.querySelectorAll(".mig-note[data-root]")].find((each) => each.dataset.root.toLowerCase() === root.toLowerCase());
    return note ? `.mig-note[data-root="${CSS.escape(note.dataset.root)}"] .mig-start` : null;
  }, places.other);
  if (check("the other workspace's card is there still", Boolean(otherSelector))) await migrate(otherSelector, "other-workspace");

  // ---------- after: the disk, the sidebar ----------
  say("after: the files and the sidebar");
  for (const [name, root] of [["the default workspace", places.home], ["the other workspace", places.other]]) {
    const files = await fs.readdir(root);
    check(`${name}: single .html files, no gallery.json`, !files.includes("gallery.json") && files.some((file) => file.endsWith(".html")), files.slice(0, 30));
  }
  const folders = (await readJson(path.join(places.data, "folders.json")))?.folders ?? [];
  const idOf = (root) => folders.find((entry) => entry.root?.toLowerCase() === root.toLowerCase())?.id ?? null;
  const homeFolder = idOf(places.home);
  const otherFolder = idOf(places.other);
  check("the registry: each workspace a folder now, the local folder kept", Boolean(homeFolder && otherFolder) && idOf(places.mixed) === mixedId, folders);
  await openWorkbench();
  await waitFor(() => page.evaluate(() => !document.querySelector(".mig-note")), 10_000);
  const after = await columns();
  check("我的文档: a folder's column", after.some((column) => bare(column.folder) === homeFolder && column.label === "我的文档" && column.rows.some((row) => row.path?.endsWith(".html"))), after);
  // 5a-G: each migrated workspace's column where its section was (我的文档 first), the others in their order.
  const keptOrder = firstSections.flatMap((each) => (each === `old:${places.home.toLowerCase()}` ? [homeFolder] : each === `old:${places.other.toLowerCase()}` ? (asColumn(places.other) ? [otherFolder] : []) : [bare(each)]));
  const afterSections = (await sections()).map(bare);
  check("the sidebar's order kept: each migrated workspace's column where its section was, 我的文档 first", JSON.stringify(afterSections) === JSON.stringify(keptOrder) && afterSections[0] === homeFolder, { before: firstSections, after: afterSections });
  const mixedColumn = after.find((column) => bare(column.folder) === mixedId);
  check("the local folder's column: README.md, 笔记 and 数据 listed, build/ (its .gitignore's) not", Boolean(mixedColumn) && ["README.md", "笔记", "数据"].every((name) => mixedColumn.rows.some((row) => row.path === name)) && !mixedColumn.rows.some((row) => row.path?.startsWith("build")), mixedColumn ?? after);
  check(`the other workspace: ${asColumn(places.other) ? "a column of its own" : "no column of its own"}, as the plan said`, after.some((column) => bare(column.folder) === otherFolder) === asColumn(places.other), after);
  const collections = await page.evaluate(() => [...document.querySelectorAll('.row[data-kind="coll"]')].map((row) => row.querySelector(".row-title")?.textContent?.trim() ?? ""));
  check("no collection listed (the nesting subpages now)", collections.length === 0, collections);
  await picture("after-sidebar");

  // ---------- the subpages: the old sidebar's nesting as it was ----------
  say("the subpages");
  const recordsDone = (await Promise.all((await fs.readdir(path.join(places.data, "migrations")).catch(() => [])).filter((name) => /^m-.*\.json$/.test(name)).map((name) => readJson(path.join(places.data, "migrations", name))))).filter((record) => record?.status === "done");
  const sourceOf = (root) => recordsDone.flatMap((record) => (record.sources ?? []).map((source) => ({ record, source }))).find(({ source }) => path.resolve(source.root).toLowerCase() === path.resolve(root).toLowerCase());
  const posixDir = (rel) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
  for (const [name, root, said, folder] of [["the default workspace", places.home, facts.plan.home.subpages, homeFolder], ["the other workspace", places.other, facts.plan.other.subpages, otherFolder]]) {
    const found = sourceOf(root);
    if (!check(`${name}: its record`, Boolean(found), recordsDone.map((record) => record.id))) continue;
    const { record, source } = found;
    const docs = (source.documents ?? []).filter((doc) => !doc.problem && doc.target);
    const byKey = new Map(docs.map((doc) => [doc.key, doc]));
    const kids = docs.filter((doc) => doc.parent && byKey.has(doc.parent));
    check(`${name}: ${kids.length} subpages, as the plan said (${said}) and the tree read (${source.tree?.from ?? "none"})`, kids.length === said && (source.tree?.nested ?? 0) === said, { tree: source.tree, kids: kids.map((doc) => doc.target) });
    // Each subpage in the folder beside its page of the page's name, on disk.
    const misplaced = kids.filter((doc) => { const page = byKey.get(doc.parent); return !page.folder || posixDir(doc.target) !== [posixDir(page.target), page.folder].filter(Boolean).join("/") || !existsSync(path.join(root, ...doc.target.split("/"))); });
    check(`${name}: each subpage in its page's folder`, misplaced.length === 0, misplaced.map((doc) => `${doc.target} (page ${byKey.get(doc.parent)?.target})`));
    // Their attachments at their own level: every relative picture or file a migrated document names is there.
    const broken = [];
    const before = [];
    const missingBefore = facts.missingBefore[root === places.home ? "home" : "other"];
    for (const doc of docs) {
      const html = await fs.readFile(path.join(root, ...doc.target.split("/")), "utf8").catch(() => "");
      for (const [, ref] of html.matchAll(/\s(?:src|href)="([^"#?:]+\/[^"#?:]+)"/g)) {
        if (!/(^|\/)assets\//.test(ref)) continue;
        let rel = ref;
        try { rel = decodeURI(ref); } catch {}
        if (existsSync(path.resolve(path.dirname(path.join(root, ...doc.target.split("/"))), ...rel.split("/")))) continue;
        const old = `${posixDir(doc.html ?? "")}/${rel.slice(rel.lastIndexOf("assets/"))}`.replace(/^\//, "").toLowerCase();
        (missingBefore.has(old) ? before : broken).push(`${doc.target}: ${ref}`);
      }
    }
    check(`${name}: every attachment a document names is at its level`, broken.length === 0, broken.slice(0, 20));
    if (before.length) console.log(`     (${before.length} reference(s) missing in the old workspace already, kept as they were: ${before.slice(0, 5).join("; ")})`);
    // No folder made but the subpages' and assets/.
    const made = [...await dirsOf(root)].filter((dir) => !facts.dirsBefore[root === places.home ? "home" : "other"].includes(dir));
    const allowed = new Set([...(source.subfolders ?? []).map((each) => each.dir.toLowerCase())]);
    const stray = made.filter((dir) => !allowed.has(dir) && !/(^|\/)assets$/.test(dir));
    check(`${name}: no folder made beside a document with no subpage`, stray.length === 0, { stray, made });
    // The folder tree: a page with subpages kids, its folder paired; the subpages under it.
    if (kids.length && folder) {
      const page = byKey.get(kids[0].parent);
      const dir = posixDir(page.target);
      const tree = await fetch(`${origin}/~fp-${bare(folder)}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`).then((response) => response.json(), () => null);
      const row = tree?.documents?.find((each) => each.name === path.posix.basename(page.target));
      const pairDir = [dir, page.folder].filter(Boolean).join("/");
      check(`${name}: the folder tree gives ${page.target} its subpages, its folder paired`, row?.kids?.dir === pairDir && tree?.folders?.find((each) => each.name === page.folder)?.paired === true, { row, folders: tree?.folders?.map((each) => ({ name: each.name, paired: each.paired })) });
      const under = await fetch(`${origin}/~fp-${bare(folder)}/__gallery/folder/tree?dir=${encodeURIComponent(pairDir)}`).then((response) => response.json(), () => null);
      const wanted = kids.filter((doc) => doc.parent === page.key).map((doc) => path.posix.basename(doc.target)).sort();
      check(`${name}: in it, its subpages`, JSON.stringify((under?.documents ?? []).map((each) => each.name).filter((each) => wanted.includes(each)).sort()) === JSON.stringify(wanted), { under: under?.documents?.map((each) => each.name), wanted });
    }
    // order.json: the old sidebar's order, each level the plan ordered.
    if (folder && source.order?.length) {
      const order = await readJson(path.join(places.data, "folders", bare(folder), "order.json"));
      // A workspace inside a registered folder (register "within") has its levels under its place in that folder.
      const folderRoot = folders.find((entry) => bare(entry.id) === bare(folder))?.root ?? root;
      const prefix = source.register === "within" ? path.relative(folderRoot, root).split(path.sep).join("/") : "";
      const levels = source.order.map((level) => [prefix, level.dir].filter(Boolean).join("/"));
      const missing = levels.filter((dir) => !order?.dirs?.[dir]?.docs?.length && !order?.dirs?.[dir]?.folders?.length);
      check(`${name}: order.json keeps the old order (${levels.length} levels)`, Boolean(order) && missing.length === 0 && (record.result?.subpages ?? []).every((each) => each.order !== false), { missing, dirs: Object.keys(order?.dirs ?? {}) });
    }
  }

  // ---------- the documents ----------
  say("the documents");
  const listed = {};
  const listOf = (folder) => {
    const answer = gallery(["list", "--folder", project(folder), "--json"]);
    listed[folder] = `${answer.status}: ${answer.stdout.slice(0, 300)} ${answer.stderr.slice(0, 600)}`;
    try {
      return JSON.parse(answer.stdout).folders?.[0]?.documents ?? [];
    } catch {
      return [];
    }
  };
  const homeList = listOf(homeFolder);
  const otherList = listOf(otherFolder);
  check("gallery list --folder of 我的文档 and of the other folder", homeList.length > 0 && otherList.length > 0, listed);
  // The migrated documents keep their old files' times (a migration is no edit; before, every one was 刚刚 in 最近编辑): each new
  // file of the records' map at its old file's time (within 2 s), and none of them edited since the migrations began as
  // gallery list says (its edited is the file's time, as the recent query's).
  const doneRecords = (await Promise.all((await fs.readdir(path.join(places.data, "migrations")).catch(() => [])).filter((name) => /^m-.*\.json$/.test(name)).map((name) => readJson(path.join(places.data, "migrations", name))))).filter((record) => record?.status === "done");
  const moved = [];
  // result.map: [{ old, path }] (absolute: run.mjs)
  for (const record of doneRecords) {
    for (const { old: was, path: file } of record.result?.map ?? []) {
      const old = typeof was === "string" && typeof file === "string" ? oldTimes.get(path.resolve(was).toLowerCase()) : undefined;
      if (old !== undefined) moved.push({ to: path.basename(file), file, old, now: (await fs.stat(file).catch(() => null))?.mtimeMs ?? null });
    }
  }
  const off = moved.filter((each) => each.now === null || Math.abs(each.now - each.old) > 2000);
  check(`the migrated documents keep their old files' times (${moved.length})`, moved.length >= homeDocs.length && off.length === 0, off.map((each) => `${each.to}: ${each.now === null ? "none" : new Date(each.now).toISOString()}, old ${new Date(each.old).toISOString()}`));
  const listedSince = [...homeList, ...otherList].filter((doc) => /\.html$/i.test(doc.path) && doc.edited && Date.parse(doc.edited) >= migrationsBegan - 1000);
  check("gallery list (最近编辑's times): no migrated document edited at the migration", listedSince.length === 0, listedSince.map((doc) => `${doc.path} ${doc.edited}`));
  facts.moved = moved;
  const frameTitled = async (title, timeout = 30_000) => {
    let found = null;
    await waitFor(async () => {
      for (const frame of page.frames()) {
        if (frame === page.mainFrame() || frame.isDetached() || !frame.url().includes("/~fp-")) continue;
        if (await frame.evaluate((title) => Boolean(document.querySelector("html[data-doc-drawn]")) && ((document.querySelector(".doc-title") ?? document.querySelector("h1"))?.textContent ?? "").trim() === title, title).catch(() => false)) found = frame;
      }
      return Boolean(found);
    }, timeout);
    return found;
  };
  // A document of a folder's column opened as the user does: its row clicked (the file `<title>.html` migration named it), else by
  // its address (#~fp-<folder>/<file id>, gallery list's id) as unified-start's old user does.
  const openDoc = async (folder, list, title) => {
    const entry = list.find((each) => each.path === `${title}.html`) ?? list.find((each) => (each.path ?? "").startsWith(title) && each.path.endsWith(".html")) ?? { path: `${title}.html`, doc: null };
    await openWorkbench();
    const clicked = await waitFor(() => page.evaluate((folder, file) => {
      const section = [...document.querySelectorAll(".section[data-folder]")].find((each) => each.dataset.folder.replace(/^fp-/, "") === folder);
      const row = section ? [...section.querySelectorAll(".row[data-path]")].find((each) => each.dataset.path === file) : null;
      row?.click();
      return Boolean(row);
    }, bare(folder), entry.path), 8000);
    let frame = clicked ? await frameTitled(title) : null;
    if (!frame && entry.doc) {
      await openWorkbench(`#~${project(folder)}/${entry.doc}`);
      frame = await frameTitled(title);
    }
    return { entry, clicked, frame };
  };
  const lookIn = (frame) => frame.evaluate(() => ({ size: document.documentElement.getAttribute("data-doc-size"), body: getComputedStyle(document.documentElement).getPropertyValue("--doc-body-font-size").trim() }));
  const chosenOpen = await openDoc(homeFolder, homeList, chosen.title);
  check(`${chosen.title}: opens`, Boolean(chosenOpen.frame), chosenOpen.entry);
  const chosenLook = chosenOpen.frame ? await lookIn(chosenOpen.frame) : null;
  await picture("doc-chose-default-size");
  const otherOpen = await openDoc(homeFolder, homeList, other.title);
  check(`${other.title}: opens`, Boolean(otherOpen.frame), otherOpen.entry);
  const otherLook = otherOpen.frame ? await lookIn(otherOpen.frame) : null;
  await picture("doc-appearance-large");
  check("the look: the document that chose the default size is drawn at it, the one that chose nothing at appearance.json's large", chosenLook && otherLook && chosenLook.size !== "large" && otherLook.size === "large" && parseFloat(chosenLook.body) < parseFloat(otherLook.body), { chosen: chosenLook, other: otherLook });
  const chosenFile = chosenOpen.entry ? await fs.readFile(path.join(places.home, ...chosenOpen.entry.path.split("/")), "utf8").catch(() => "") : "";
  check("its file: gallery:look says size=default", /<meta name="gallery:look" content="[^"]*size=default/.test(chosenFile), /<meta name="gallery:look"[^>]*>/.exec(chosenFile)?.[0] ?? "no gallery:look");
  check("the custom block drawn in its document", otherOpen.frame ? await otherOpen.frame.evaluate(() => Boolean(document.querySelector('[data-doc-component="local/old-banner"]')) && document.body.textContent.includes("升级前用的自定义块") && !document.body.textContent.includes("不在这个工作区里")).catch(() => false) : false);
  await openWorkbench();
  const shown = asColumn(places.other) ? (await openDoc(otherFolder, otherList, facts.favorites.other)).frame : null;
  check(`a document of the other workspace opens (${facts.favorites.other}, in its column)`, Boolean(shown));
  await picture("doc-other-workspace");

  // ---------- the favorites, the custom block and page, the old addresses ----------
  say("the favorites, the custom block and page, the old addresses");
  const favorites = JSON.stringify(await readJson(path.join(places.data, "favorites.json")));
  check("favorites.json: the migrated files' entries", favorites.includes(`~${project(homeFolder)}/`) && favorites.includes(`~${project(otherFolder)}/`), favorites);
  await openWorkbench();
  const favRows = await waitFor(() => page.evaluate((titles) => {
    const rows = [...document.querySelectorAll('.row[data-scope="fav"] .row-title')].map((row) => row.textContent?.trim() ?? "");
    return titles.every((title) => rows.some((row) => row.startsWith(title)));
  }, [...facts.favorites.home, facts.favorites.other]), 10_000);
  check("the sidebar's 收藏 lists them", favRows, await page.evaluate(() => [...document.querySelectorAll('.row[data-scope="fav"] .row-title')].map((row) => row.textContent)));
  check("the custom block in the asset folder", existsSync(path.join(places.assets, "components", "local", "old-banner", "component.json")));
  check("the custom page in the asset folder", existsSync(path.join(places.assets, "pages", "desk", "page.html")));
  const desk = await fetch(`${origin}/pages/desk`).then((response) => response.status, () => 0);
  check("the custom page opens (/pages/desk)", desk === 200, String(desk));
  check("the custom page's row in the sidebar", await page.evaluate(() => (document.querySelector('.sb-page[data-page="desk"]')?.textContent ?? "").includes("桌面")));
  // The other workspace's global things (its packs, pages, settings: it is not the default workspace) not taken: each in the
  // backup, said with why (the review of item 8: they would run with Gallery's permissions everywhere).
  const records = await Promise.all((await fs.readdir(path.join(places.data, "migrations")).catch(() => [])).filter((name) => /^m-.*\.json$/.test(name)).map((name) => fs.readFile(path.join(places.data, "migrations", name), "utf8").then(JSON.parse, () => null)));
  const otherRecord = records.find((record) => record?.status === "done" && record.sources?.some((source) => path.resolve(source.root).toLowerCase() === path.resolve(places.other).toLowerCase()));
  const notTaken = (otherRecord?.result?.backupOnly ?? []).filter((each) => each.why === "not-default");
  if (facts.otherGlobals) check("the other workspace's packs, pages and settings: not taken, each in the backup, said", notTaken.length > 0 && notTaken.every((each) => existsSync(each.path)), notTaken.map((each) => `${each.what} ${each.path}${each.install ? ` ${JSON.stringify(each.install)}` : ""}`));
  await picture("after-favorites-pages");
  const afterOld = await Promise.all(oldAddresses.map(oldAnswer));
  check("the old addresses after: the page that says so (410)", afterOld.every((each) => each.status === 410 && each.said && !each.editable), afterOld);
  const touched = [];
  for (const each of facts.moved ?? []) {
    const now = (await fs.stat(each.file).catch(() => null))?.mtimeMs ?? null;
    if (now === null || Math.abs(now - each.old) > 2000) touched.push(`${each.to}: ${now === null ? "none" : new Date(now).toISOString()}`);
  }
  check("opening the migrated documents wrote none of them (their times as before)", touched.length === 0, touched);
  const activity = await readJson(path.join(places.data, "activity.json"));
  const counted = Object.entries(activity?.days ?? {}).flatMap(([day, docs]) => Object.entries(docs ?? {}).map(([slug, counts]) => `${day} ${slug} ${JSON.stringify(counts)}`));
  check("编辑热力图: the migration and the openings counted no edit", counted.length === 0, counted.slice(0, 10));
  check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 600));
} catch (error) {
  if (!error.planOnly) check("the run went through", false, error.stack ?? String(error));
} finally {
  // reports/ (the user's, only read and copied): as it was.
  if (reportsBefore !== null) {
    let reportsAfter = null;
    try {
      reportsAfter = execFileSync("git", ["-C", from, "status", "--short", "reports"], { encoding: "utf8" });
    } catch (error) {
      reportsAfter = `(git status failed: ${error.message})`;
    }
    check("reports/ not written (git status --short reports the same as before)", reportsAfter === reportsBefore, { before: reportsBefore, after: reportsAfter });
  }
  await browser?.close().catch(() => {});
  if (server && server.exitCode === null) {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
    else server.kill();
    for (const until = Date.now() + 10_000; server.exitCode === null && Date.now() < until;) await sleep(100);
  }
  await fs.writeFile(path.join(shots, "results.json"), `${JSON.stringify({ base, places, facts, results }, null, 2)}\n`).catch(() => {});
  if (keep) console.log(`\nkept: ${base}`);
  else await fs.rm(base, { recursive: true, force: true, maxRetries: 5 }).catch((error) => console.log(`not taken away: ${base} (${error.message})`));
  const failed = results.filter((each) => !each.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed; pictures and the results in ${shots}`);
  process.exitCode = failed.length ? 1 : 0;
}
