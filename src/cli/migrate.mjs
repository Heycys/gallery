import path from "node:path";
import { answerOf, processRuns, readAnnouncement, stopServer } from "../shared/preview-server.mjs";
import { sameFolder } from "../shared/folders.mjs";
import { workspaceKey } from "../migrations/legacy-ids.mjs";
import { allMigrations, clearBackup, makePlan, migrationStatus, places, recoverAtStart, runOffline } from "../migrations/index.mjs";
import { PROBLEM_SAID } from "../migrations/plan.mjs";
import { notesOf, quietOnCard } from "../migrations/card.mjs";
import { nextOf, readMigration, rootsOfSource, runHeld } from "../migrations/store.mjs";
import { commandArguments, UsageError } from "./arguments.mjs";

// gallery migrate (docs/folders.md "Migration"): the old workspaces and old
// documents made Gallery HTML files, an Agent's command alone (the workbench's card shows the plan and the progress, and runs
// nothing). Two steps, the user's yes between them:
//   gallery migrate [<path>...] [--backup <dir>]   the plan (what is found, each document's new name, the backup's place and
//                                                 size), written as <data>/migrations/<id>.json; nothing else is touched
//   gallery migrate --run <id>                     the plan run: backup, staging, verification, commit, keep; run again after
//                                                 a stop, it goes on where it stopped
//   gallery migrate --status [<id>] [--json]       a migration's record (the newest with no id): its plan, its progress, why it
//                                                 paused, or once done the whole report (the card shows a line of counts
//                                                 alone and hands the Agent this: the user's of 2026-12-10)
//   gallery migrate --list [--json]                every migration of this computer
//   gallery migrate --clear <id> [--yes]           what a done migration's backup alone holds, listed; with --yes (the user
//                                                 said so, having been told) the backup taken away; once it is, --status says when
//                                                 (no paths of what only it held, no command to clear it) and --clear says it was
// With a Gallery server running, --run is the server's (it holds what the commit locks; closing the window does not stop it),
// the command following its progress; a server whose own workspace is one of the sources is stopped first and started again
// after (npm run dev's is not: said).

const REASON_SAID = {
  missing: "找不到", "not-old": "不是旧版 Gallery 文档（旧版文档是一个文件夹，里面有 doc.html 和 doc.json，doc.html 的正文在 <main class=\"doc-page\"> 里；或者在旧工作区里）", "in-workspace": "在旧工作区里：整个工作区一起迁移", nothing: "里面没有旧版 Gallery 文档", internal: "Gallery 自己的内部工作区（开发开关打开时旧运行时用的），不迁",
};
const WHY_SAID = { illegal: "标题里有文件名不能用的字符", dots: "标题开头或结尾有点或空格", reserved: "标题是系统保留的名字", long: "标题太长", empty: "标题是空的", taken: "同名的文件或文件夹已经有了", folder: "它有子页面，这个标题不能当文件夹的名字" };
const ACTION_SAID = { copy: "搬过去", same: "新位置已经有一样的，不用搬", "keep-new": "新位置已经有了，保留新位置的，旧的留在备份里", merge: "合并（新位置已有的设置优先；Gallery 自己填的、没改过的默认值换成旧的）", replace: "新位置的是 Gallery 自己建的、没改过：换成旧工作区的", instead: "新位置只有 Gallery 自己建的默认写作偏好、没改过：换成旧工作区的", emoji: "合并", archive: "只留在备份里", stay: "留在原处（认不出是 Gallery 的）", "stay-own": "留在原处（是用户的文件）", "stay-linked": "经过联接或符号链接，留在原处", drop: "不迁", pack: "新位置已经有这个块包：按块合并（没有的块加进去，同名而内容不同的保留已有的）", aside: "新位置已经有不同的写作偏好：这份另存一份放在旁边，先关着", left: "不收，留在备份里" };
// Why a global thing is not taken (globals.mjs op.why): another workspace's, an extension's settings whose extension is not.
const LEFT_SAID = { "not-default": "不收（这个文件夹不是默认工作区），迁完留在备份里", "not-taken": "不收（它的扩展这次没搬过去），迁完留在备份里" };
const shortList = (items, most) => `${items.slice(0, most).join("、")}${items.length > most ? "…" : ""}`;
// How the user installs by hand one not taken (globals.mjs installOf: { command } or { copy }), once they trust the folder.
function installSaid(each) {
  if (each.install?.command) return `；信得过这个文件夹的话运行：${each.install.command}${each.what === "extension" ? `（装上是关着的，要用再运行 gallery extension enable ${path.basename(each.path ?? "")}）` : ""}`;
  if (each.install?.copy) return `；信得过这个文件夹的话，把它复制到 ${each.install.copy}${each.what === "page" ? "（那里已经有同名的就先挪走，例如首页 home）" : each.what === "component" ? "" : "（复制进去就是开着的，在写作偏好里可以关）"}`;
  // The keys of another workspace: no install (they are the user's to give again, one by one, where they still want them).
  if (each.what === "keys" && each.why === "not-default") return "；用户还要用其中的钥匙的话，用 gallery block key <网站> <钥匙> 重新填（原来的在上面这个文件里）";
  return "";
}
const BACKUP_ONLY_SAID = { trash: "旧工作区的回收站", history: "转不成新格式的历史版本", review: "归档的修改审阅记录", receipts: "旧页面的回执和编辑快照", instructions: "旧版的说明页", "replaced-state": "被换掉的页面的版本和写入记录（Gallery 自己建的主页的）", "replaced-page": "被换掉的页面（迁移时它在新位置被改过，改过的那份放在这里）" };
const WHAT_SAID = { component: "自定义块包", page: "自定义页", extension: "扩展", preference: "写作偏好", preferences: "写作偏好（preferences.md）", "preference-page": "写作偏好页", "page-state": "自定义页的修改记录", "extension-data": "扩展的设置", emoji: "表情库", keys: "联网块的密钥", blocks: "块包的安装记录", hints: "关掉过的提示", settings: "全局设置（gallery.json）", trash: "旧工作区的回收站", stranger: "不认识的文件夹", exports: "导出的文件（exports/）" };
const STEP_SAID = { plan: "计划", backup: "备份并校验", stage: "暂存", verify: "验证", commit: "提交", keep: "保留" };

// A time the record holds (ISO, UTC) as the reports say it: the local time to the minute, as `gallery check` says its stamps.
export function stampOf(iso) {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return String(iso);
  const two = (number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}
// When the backup of `record` was taken away (--clear --yes: `backup.cleared`), else null.
const clearedOf = (record) => (typeof record?.backup?.cleared === "string" && record.backup.cleared ? record.backup.cleared : null);

const sizeOf = (bytes) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const SHOWN = 30;

/** The plan of `record` as lines (what the Agent shows the user before asking). */
export function planLines(record) {
  const lines = [`迁移计划 ${record.id}（${record.status === "planned" ? "还没执行" : record.status}）`];
  for (const source of record.sources) {
    const kind = source.kind === "workspace" ? "旧工作区" : source.kind === "folder" ? "文件夹里的旧版文档" : "一篇旧版文档";
    lines.push("", `${kind}：${source.root}`);
    if (source.problems.length) {
      for (const problem of source.problems) lines.push(`  迁不了：它包含已经添加的本地文件夹 ${problem.folders.join("、")}（一个文件不能归两个文件夹管）`);
      continue;
    }
    if (source.register === "add") lines.push(`  迁完以后它登记成本地文件夹「${path.basename(source.root)}」，侧栏里是普通的文件夹一栏`);
    else if (source.register === "within") lines.push(`  它在已经添加的本地文件夹 ${source.folder.root} 里，迁过去的文档就在那一栏`);
    else {
      lines.push("  这个文件夹没有添加到 Gallery：迁成单个 .html 以后，添加它就能打开");
      const loose = source.documents.filter((doc) => doc.loose).length;
      if (loose) lines.push(`  其中 ${loose} 篇有批注：先作为“单独打开的文件”登记，批注跟着它（添加这个文件夹以后归进那一栏）`);
    }
    // The old sidebar's nesting (plan.mjs: subpages beside their page; ../migrations/tree.mjs: where its tree was read).
    const nested = source.tree?.nested ?? 0;
    if (nested) lines.push(`  旧侧栏里的嵌套照原样放：${nested} 篇子页面放进父页面旁边同名的文件夹${source.register === "add" ? "，迁完后是侧栏里普通的一栏" : ""}`);
    if (source.kind === "workspace" && !source.default && source.tree?.from === "own") lines.push("  旧侧栏的层级是从它自己的 .gallery/outline.json 读的：默认工作区里没找到它的那份（0.4 起侧栏都存在默认工作区里），这份可能不是最新的");
    if (source.tree?.lifted) lines.push(`  它有 ${source.tree.lifted} 篇文档在旧侧栏里挂在别的工作区的文档下面：迁完放在它自己这一栏的最上层`);
    if (source.tree?.strangers) lines.push(`  旧侧栏里有 ${source.tree.strangers} 篇别的工作区的文档挂在它的文档下面：那些跟着它们自己的工作区迁，放在那边的最上层`);
    const docs = source.documents.filter((doc) => !doc.problem);
    lines.push(`  ${docs.length} 篇文档原地转成单个 .html：`);
    for (const doc of docs.slice(0, SHOWN)) {
      const notes = [];
      if (doc.renamed) notes.push(`改名：${doc.renamed.why.map((why) => WHY_SAID[why] ?? why).join("、")}`);
      if (doc.assets.length) notes.push(`附件 ${doc.assets.length} 个 → ${doc.assets[0].to.replace(/\/[^/]*$/, "/")}`);
      if (doc.left.length) notes.push(`留在原处 ${doc.left.length} 个文件（${doc.left.slice(0, 2).join("、")}${doc.left.length > 2 ? "…" : ""}）`);
      if (doc.linked?.length) notes.push(`经过联接或符号链接的 ${doc.linked.length} 项留在原处（${doc.linked.slice(0, 2).join("、")}${doc.linked.length > 2 ? "…" : ""}）`);
      if (doc.state?.review === "pending") notes.push("有待审阅的修改：归档，不沿用");
      if (doc.long) notes.push("新路径超过 250 个字符");
      lines.push(`    ${doc.html} → ${doc.target}${notes.length ? `（${notes.join("；")}）` : ""}`);
    }
    if (docs.length > SHOWN) lines.push(`    还有 ${docs.length - SHOWN} 篇（gallery migrate --status ${record.id} --json 列出全部）`);
    const versions = docs.reduce((total, doc) => total + (doc.state?.history?.versions ?? 0), 0);
    const notes = docs.filter((doc) => doc.state?.annotations).length;
    const pending = docs.filter((doc) => doc.state?.review === "pending").length;
    const said = [];
    if (versions) said.push(`历史版本 ${versions} 版跟着迁（补上格式声明和身份，能预览、能恢复）`);
    if (notes) said.push(`${notes} 篇的批注跟着迁`);
    if (pending) said.push(`${pending} 篇有待审阅的修改：只归档进备份，不沿用`);
    if (source.kind === "workspace") said.push("旧的回执、编辑快照和浏览器里没保存的草稿作废（旧页面的请求不会写进新文件）");
    const relinked = docs.reduce((total, doc) => total + (doc.links?.relinked ?? 0) + (doc.links?.addresses ?? 0), 0);
    const targets = docs.reduce((total, doc) => total + (doc.links?.targets ?? 0), 0);
    const unresolved = docs.flatMap((doc) => doc.links?.unresolved ?? []);
    if (relinked) said.push(`${relinked} 处链接和图片地址改成新的路径${targets ? `（${targets} 个页面块记下了目标文档的身份）` : ""}`);
    if (unresolved.length) said.push(`${unresolved.length} 处旧服务器地址（/generated/…）指向的不是这次迁移的文档，没改：${[...new Set(unresolved)].slice(0, 2).join("、")}${unresolved.length > 2 ? "…" : ""}`);
    if (said.length) lines.push(`  ${said.join("；")}`);
    const bad = source.documents.filter((doc) => doc.problem);
    for (const doc of bad) lines.push(`  迁不了，留在原处：${doc.html}（${PROBLEM_SAID[doc.problem] ?? doc.problem}）`);
    if (source.weblinks?.name) {
      const { weblinks } = source;
      lines.push(`  网页链接 ${weblinks.count} 条写成这个文件夹里的 ${weblinks.name}（普通的 Markdown：标题加网址的列表）${weblinks.numbered ? "，原来的名字被占了所以加了数字" : ""}${weblinks.skipped.length ? `；${weblinks.skipped.length} 条没有可用的网址或读不出来，没写进去：${weblinks.skipped.slice(0, 5).map((each) => each.slug).join("、")}${weblinks.skipped.length > 5 ? "…" : ""}` : ""}`);
    } else if (source.links?.length) lines.push(`  网页链接条目 ${source.links.length} 个都没有可用的网址（或读不出来），没有写成文件：${source.links.slice(0, 5).join("、")}${source.links.length > 5 ? "…" : ""}`);
    if (source.links?.length) lines.push(`  原来的 link.json（${source.links.length} 个）留在原处${source.weblinks?.files?.length ? `，备份里也有一份（${source.weblinks.files.length} 个）` : ""}：${source.links.slice(0, 5).join("、")}${source.links.length > 5 ? "…" : ""}`);
    if (source.instructions?.length) lines.push(`  旧版的说明页 ${source.instructions.join("、")} 不在侧栏里，只放进备份`);
    // Another workspace's: what changes what Gallery or the Agent does is not taken (globals.mjs, the security review of 5a-G, 8).
    if ((source.globals?.ops ?? []).some((op) => op.why === "not-default")) lines.push("  这个文件夹不是默认工作区：它的块包、自定义页、扩展、写作偏好、设置和联网块的密钥都不收（它们会改变 Gallery 或 Agent 在所有文件夹里的行为），迁完原样留在备份里；信得过它的话，迁完按结果里写的手动装");
    for (const op of source.globals?.ops ?? []) {
      const where = op.to ? ` → ${op.to}` : "";
      const action = op.linked ? "stay-linked" : op.what === "exports" ? "stay-own" : op.action;
      const notTaken = op.what === "settings" && op.left?.length ? `（${op.default ? "不收的（Gallery 不认的，或它的扩展、块包这次没搬过去）" : "一项都不收"}：${shortList(op.left, 8)}）` : "";
      const uses = op.what === "component" && op.action === "left" ? (op.shipped ? "（是 Gallery 自带的块包，新版里有）" : op.docs?.length ? `（用到它的文档：${shortList(op.docs, 3)}）` : "") : "";
      const detail = notTaken || uses || (op.action === "pack" ? `（加进去 ${op.add.length} 个块${op.conflicts.length ? `；保留已有的：${op.conflicts.map((each) => `${each.block}${each.docs.length ? `（用到它的：${each.docs.slice(0, 3).join("、")}${each.docs.length > 3 ? "…" : ""}）` : ""}`).join("、")}` : ""}）` : op.action === "aside" ? `（另存为 ${op.to}）` : op.count ? `（${op.count} 项）` : "");
      lines.push(`  ${WHAT_SAID[op.what] ?? op.what} ${op.from}${["copy", "merge", "emoji", "pack", "replace", "instead"].includes(op.action) ? where : ""}：${(op.action === "left" && LEFT_SAID[op.why]) || (ACTION_SAID[action] ?? action)}${detail}`);
    }
    if (source.linked?.length) lines.push(`  经过联接或符号链接的 ${source.linked.length} 项留在原处（${source.linked.slice(0, 3).join("、")}${source.linked.length > 3 ? "…" : ""}）`);
  }
  for (const skipped of record.found.skipped ?? []) lines.push("", `跳过 ${skipped.path}：${REASON_SAID[skipped.reason] ?? skipped.reason}`);
  if (record.backup) {
    const { backup } = record;
    lines.push("", `备份：${backup.root}（${backup.same ? "同一块盘" : "另一块盘"}，${backup.files} 个文件约 ${sizeOf(backup.bytes)}；暂存约 ${sizeOf(backup.staging)}${backup.free !== null ? `；那块盘还剩 ${sizeOf(backup.free)}` : ""}）`);
  }
  const blockers = record.blockers ?? (record.blocked ? [record.blocked] : []);
  if (blockers.length) {
    lines.push("");
    for (const blocked of blockers) lines.push(`问题：${blocked.message}`);
  }
  return lines;
}

// What a record asks for next (its `next`), said as the command to run.
function nextSaid(record) {
  const next = record.next ?? nextOf(record);
  if (next.action === "replan") return "处理好以后运行 gallery migrate 做一份新计划";
  if (next.action === "resume") return next.id && next.id !== record.id ? `先运行 gallery migrate --run ${next.id} 把那次迁移做完` : `处理好以后运行 gallery migrate --run ${record.id} 接着做`;
  if (next.action === "confirm") return `用户同意以后运行 gallery migrate --run ${record.id}`;
  return "";
}

/**
 * What the backup of a done migration alone holds (its result's backupOnly), as lines. `installable: false` (the backup taken away
 * already: --clear --yes's own words) leaves out how to install what was not taken: what it names is gone.
 */
export function backupOnlyLines(list, { installable = true } = {}) {
  return list.map((each) => {
    if (each.block) return `  没搬过去的块 ${each.block}（${each.kept ? `新位置已经有不同的：${each.kept}` : "新位置没有"}）${each.docs?.length ? `，用到它的文档：${each.docs.slice(0, 3).join("、")}${each.docs.length > 3 ? "…" : ""}` : ""}：${each.path}`;
    // Not taken (globals.mjs backupOnlyOfGlobal): another workspace's, or an extension's settings without it; what it is, the documents
    // that use a block pack of it, how to install it by hand.
    if (each.why === "not-default" || each.why === "not-taken") {
      const name = each.what === "settings" || each.what === "keys" ? (each.left?.length && each.what === "settings" ? ` ${shortList(each.left, 8)}` : "") : ` ${path.basename(each.path ?? "")}`;
      const why = each.why === "not-default" ? "这个文件夹不是默认工作区" : "它的扩展没搬过去";
      const docs = each.docs?.length ? `，用到它的文档：${shortList(each.docs, 3)}` : "";
      const shipped = each.shipped ? "，是 Gallery 自带的块包，新版里有，不用装" : "";
      return `  没收的${WHAT_SAID[each.what] ?? each.what}${name}（${why}${docs}${shipped}）：${each.path}${installable ? installSaid(each) : ""}`;
    }
    if (each.left) return `  没收的${WHAT_SAID[each.what] ?? each.what}${each.what === "settings" ? ` ${shortList(each.left, 8)}` : ""}（Gallery 不认的，或它的扩展、块包这次没搬过去）：${each.path}`;
    if (each.file) return `  块包里没搬过去的 ${each.file}（${each.kept ? `新位置已经有不同的：${each.kept}` : "新位置没有"}）：${each.path}`;
    const what = BACKUP_ONLY_SAID[each.what] ?? (WHAT_SAID[each.what] ? `没搬过去的${WHAT_SAID[each.what]}（新位置已经有了：${each.kept}）` : each.what);
    if (each.what === "history") return `  ${what} ${each.count} 版（${each.documents.slice(0, 3).map((doc) => `${doc.path} ${doc.dropped} 版`).join("、")}${each.documents.length > 3 ? "…" : ""}）`;
    if (each.what === "review") return `  ${what} ${each.count} 篇${each.pending?.length ? `（还没审阅的：${each.pending.slice(0, 3).join("、")}${each.pending.length > 3 ? "…" : ""}）` : ""}：${each.path}`;
    return `  ${what}${each.count ? ` ${each.count} 项` : ""}：${each.path}`;
  });
}

/**
 * What the backup of a done migration alone holds (its result's backupOnly), as sections of lines: what was not taken (another
 * workspace's global things, each with where it is and how to install it: the user is asked), the rest, and what needs no word to
 * the user (Gallery's own two packs, which the new Gallery has, and the records that go with something else: ../migrations/card.mjs
 * quietOnCard, which the card counts none of). Each section a heading (no colon: the caller writes it), its lines below it.
 */
export function backupOnlySections(list) {
  const quiet = list.filter(quietOnCard);
  const notTaken = list.filter((each) => !quiet.includes(each) && (each.why === "not-default" || each.why === "not-taken"));
  const rest = list.filter((each) => !quiet.includes(each) && !notTaken.includes(each));
  const lines = [];
  if (notTaken.length) lines.push(`没带过来的（${notTaken.length} 项；问用户要不要装，信得过这个文件夹再装）`, ...backupOnlyLines(notTaken));
  if (rest.length) lines.push(`${notTaken.length ? "别的只在备份里的" : "只在备份里的"}（${rest.length} 项）`, ...backupOnlyLines(rest));
  if (quiet.length) lines.push(`不用告诉用户的（${quiet.length} 项：Gallery 自带的块包，新版里有；跟着别的东西走的内部记录）`, ...backupOnlyLines(quiet));
  return lines;
}

const CHANGED_SAID = { converted: "迁移中途被别的程序改过，按改过的内容重新转换了", kept: "迁移中途被别的程序改过，留在原处没动", saved: "迁移中途被改过，改过的那份也放进了备份" };
// The global things taken as they were (a copy, a merge, the emoji library): the packs merged by block, the 写作偏好 put beside and
// the pages replaced are said by their own lines.
const TAKEN = new Set(["copy", "merge", "emoji"]);

/**
 * The end of migration `record` as lines. Done: the whole report, in sections an Agent reads to the user (the card shows a line
 * of counts and hands this on, the user's of 2026-12-10): the renames, pictures renamed, files left where they are, documents not
 * migrated and why, the history, where the global things went, what was not taken (where in the backup, how to install it), what
 * was written in the middle, what the backup alone holds, the new places, OneDrive's note, each old file's new one, what to do next.
 */
export function resultLines(record) {
  if (record.status === "done") {
    const { result } = record;
    // The backup taken away (--clear --yes): what is said of it in the past, no command to clear it, nothing listed that is gone.
    const cleared = clearedOf(record);
    const lines = [`迁移完成 ${record.id}：${result.documents} 篇文档转成了单个 .html。`];
    for (const folder of result.folders) if (folder.id) lines.push(`  ${folder.root} 登记成本地文件夹（${folder.id}）`);
    for (const each of result.subpages ?? []) lines.push(`  ${each.root} 旧侧栏里的嵌套照原样放成了子页面（${each.count} 篇）${each.order ? "，顺序也在" : ""}`);
    // A plan made before 0.5.0's subpages: the nesting as a collection.
    for (const collection of result.collections ?? []) lines.push(`  合集「${collection.title}」保留了旧侧栏里的嵌套`);
    for (const each of result.weblinks ?? []) lines.push(`  网页链接 ${each.count} 条写成了 ${each.path}`);
    if (result.favorites?.renamed) lines.push(`  收藏里的 ${result.favorites.renamed} 项改成了新文件`);
    for (const each of result.unregistered ?? []) lines.push(`  ${each.root} 没有登记成本地文件夹（计划之后 ${each.over ?? "别的文件夹"} 被添加了，两者重叠）：它的文档先作为“单独打开的文件”登记`);
    if (result.loose?.length) lines.push(`  ${result.loose.length} 篇文档作为“单独打开的文件”登记了，批注跟着它们（添加所在的文件夹以后归进那一栏）`);
    for (const each of result.annotations ?? []) lines.push(each.beside ? `  ${each.path} 那里已经有批注，读不出来没法合并：迁过来的放在 ${each.beside}` : `  ${each.path} 的批注和那里已有的合并了，新加 ${each.merged} 条`);
    const section = (head, items) => {
      if (items.length) lines.push("", head, ...items);
    };
    // Each document of the plan with its notes (card.mjs notesOf, what the card's plan says of it), named from its source's root
    // (the source's name first where there are several).
    const several = record.sources.length > 1;
    const docs = record.sources.flatMap((source) => (source.documents ?? []).map((doc) => ({ doc, notes: notesOf(doc, source.documents), at: (relative) => `${several ? `「${path.basename(source.root)}」` : ""}${relative}` })));
    const noted = (code) => docs.flatMap(({ doc, notes, at }) => notes.filter((note) => note.code === code).map((note) => ({ doc, note, at })));
    const renamed = noted("renamed");
    section(`改了名的文档（${renamed.length} 篇）：`, renamed.map(({ doc, note, at }) => `  ${note.from || doc.title}：${at(doc.html)} → ${at(doc.target)}（${note.why.map((why) => WHY_SAID[why] ?? why).join("、")}）`));
    const pictures = noted("assets").flatMap(({ doc, note, at }) => note.renamed.map((each) => `  ${at(doc.target)}：assets/${each.from} → assets/${each.to}（同名的附件已经有了）`));
    section(`改了名的附件（${pictures.length} 个）：`, pictures);
    const left = noted("left").flatMap(({ note, at }) => note.files.map((file) => `  ${at(file)}`));
    section(`留在原处的文件（${left.length} 个：不是 Gallery 的文件，没跟着迁；新文件里指向它们的地址改好了）：`, left);
    for (const each of result.linked ?? []) section(`经过联接或符号链接、留在原处的（${each.files.length} 项，在 ${each.root}）：`, each.files.map((file) => `  ${file}`));
    const failed = docs.filter(({ doc }) => doc.problem);
    section(`没迁的文档（${failed.length} 篇，原样留在原处）：`, failed.map(({ doc, at }) => `  ${doc.title || doc.slug}：${at(doc.html)}（${PROBLEM_SAID[doc.problem] ?? doc.problem}）`));
    const unresolved = docs.flatMap(({ doc, at }) => (doc.links?.unresolved ?? []).map((address) => `  ${at(doc.target)}：${address}`));
    section(`没改的旧服务器地址（${unresolved.length} 处：指向的不是这次迁移的文档）：`, unresolved.slice(0, SHOWN));
    if (result.history?.kept || result.history?.dropped) section("历史版本：", [`  迁过去 ${result.history.kept} 版${result.history.dropped ? `；${result.history.dropped} 版转不成新格式，${cleared ? "只在备份里，已随备份清理" : "只在备份里（下面“只在备份里的”列着是哪几篇）"}` : ""}`]);
    const globals = [];
    for (const each of result.globals ?? []) if (TAKEN.has(each.action) && each.to && !["kept-new", "same", "nothing", "not-taken"].includes(each.did ?? "")) globals.push(`  ${WHAT_SAID[each.what] ?? each.what} ${each.from} → ${each.to}：${ACTION_SAID[each.action] ?? each.action}`);
    for (const pack of result.packs ?? []) {
      if (pack.added?.length) globals.push(`  块包 ${pack.to}：加进去 ${pack.added.length} 个块（${pack.added.join("、")}）`);
      for (const conflict of pack.conflicts ?? []) globals.push(`  块 ${conflict.block} 和已有的不同，保留了已有的（${cleared ? "旧的已随备份清理" : "旧的在备份里"}）${conflict.docs.length ? `；用到它的文档：${conflict.docs.slice(0, 5).join("、")}${conflict.docs.length > 5 ? "…" : ""}` : ""}`);
    }
    for (const each of result.preferences ?? []) globals.push(each.off === false ? `  写作偏好 ${each.from} 放在 ${each.to}，代替 Gallery 自己建的、没改过的默认写作偏好（开着）` : `  写作偏好 ${each.from} 另存为 ${each.to}（新位置已有不同的：在写作偏好里先关着，要用就打开）`);
    for (const each of result.globals ?? []) if (each.action === "replace" && each.did === "replaced") globals.push(`  ${WHAT_SAID[each.what] ?? each.what} ${each.from} → ${each.to}：新位置的是 Gallery 自己建的、没改过，换成了旧工作区的`);
    section("全局的东西去了哪：", globals);
    const changed = (result.changed ?? []).flatMap((each) => Object.entries(each.files).map(([relative, what]) => `  ${several ? `「${path.basename(each.root)}」` : ""}${relative}：${CHANGED_SAID[what] ?? what}`));
    section(`迁移中途被改过的文件（${changed.length} 个）：`, changed.slice(0, SHOWN));
    for (const each of result.left ?? []) section(`${each.root} 的 .gallery 里备份之后才写进去的文件（留在原处）：`, each.gallery.slice(0, SHOWN).map((file) => `  ${file}`));
    if (cleared) {
      // Cleared: where the backup was, when, and one sentence for what only it held (the paths are gone: none listed, no command
      // to clear it again). What was not taken from another workspace is counted, so that the Agent can say it is gone too.
      lines.push("", `备份：${result.backup}（已在 ${stampOf(cleared)} 清理，迁移前的文件都删掉了，不用再清理）`);
      const gone = result.backupOnly ?? [];
      const notTaken = gone.filter((each) => !quietOnCard(each) && (each.why === "not-default" || each.why === "not-taken"));
      if (gone.length) lines.push("", `只在备份里的 ${gone.length} 项清理时一起删掉了，路径已经不在，没法再列${notTaken.length ? `（其中没带过来的别的工作区的东西 ${notTaken.length} 项，也没了）` : ""}。`);
    } else {
      if (result.backupOnly?.some((each) => each.why === "not-default")) lines.push("", "不是默认工作区的文件夹：它的块包、自定义页、扩展、写作偏好、设置和联网块的密钥会改变 Gallery 或 Agent 在所有文件夹里的行为，没收，原样留在备份里；下面列着每一项在备份的哪里、用到它的文档和怎么手动装");
      lines.push("", `备份：${result.backup}（清理以后，只在备份里的就没有了：用户确认没问题以后，先运行 gallery migrate --clear ${record.id} 列给用户看，用户同意再加 --yes）`);
      for (const line of backupOnlySections(result.backupOnly ?? [])) lines.push(...(/^\s/.test(line) ? [line] : ["", `${line}：`]));
    }
    lines.push("", "新的位置：", `  自定义块、自定义页、扩展、写作偏好、表情库：${result.places.assets}（GALLERY_ASSETS_DIR 可以指到别处）`, `  Gallery 自己的状态：${result.places.data}`);
    if (result.oneDrive) lines.push(`  注意：Windows 的 OneDrive 不会自动备份 ${result.places.assets}；要同步，把 GALLERY_ASSETS_DIR 指向 OneDrive 里的一个文件夹`);
    const map = result.map ?? [];
    section(`旧文件到新文件的对照（${map.length} 篇；全部和文件 id、Native ID 在 --json 的 result.map，旧的分享链接名在 result.linkNames）：`, [...map.slice(0, SHOWN).map((each) => `  ${each.old} → ${each.path}`), ...(map.length > SHOWN ? [`  还有 ${map.length - SHOWN} 篇`] : [])]);
    const told = [renamed.length && "改了名的文档", pictures.length && "改了名的附件", left.length && "留在原处的文件", failed.length && "没迁的文档", result.history?.dropped && "转不成新格式的历史版本"].filter(Boolean);
    const only = result.backupOnly ?? [];
    // Cleared, there is nothing to install and no listing to hold back: only what needs a word.
    lines.push("", `下一步：把要留意的简要告诉用户（${told.length ? told.join("、") : "这次没有改名、留在原处或没迁的"}）${!cleared && only.some((each) => !quietOnCard(each) && (each.why === "not-default" || each.why === "not-taken")) ? "；没带过来的，问用户要不要装（信得过这个文件夹才装）" : ""}${!cleared && only.some(quietOnCard) ? "；“不用告诉用户的”不用说" : ""}。`);
    return lines;
  }
  const reason = record.reason ?? { message: "" };
  const files = reason.files?.length ? `：${reason.files.slice(0, 5).join("、")}${reason.files.length > 5 ? "…" : ""}` : "";
  const next = nextSaid(record);
  if (record.status === "paused") return [`迁移暂停在「${STEP_SAID[record.step] ?? record.step}」这一步：${reason.message}${files}。${next ? `${next}；` : ""}已经做的不会重做，用户的文件没有丢。`];
  return [`迁移 ${record.id} 出错停在「${STEP_SAID[record.step] ?? record.step}」这一步：${reason.message}${files}。${next ? `${next}；` : ""}原来的文件在 ${record.backup?.root ?? "备份"}。`];
}

// The running server of this data folder, with its home and kind (readAnnouncement's), answering; or null. One slow to
// answer (busy: a loaded machine) is asked again with longer to answer: taken for none, the command ran itself and paused
// `server` at once on the lease that server holds (4a-2: seen in migrationCardRun on a loaded machine).
async function runningServer() {
  const found = await readAnnouncement({ ask: false }); // answerOf asks its port
  if (!found) return null;
  let answer = await answerOf(found, 3000);
  if (answer === "busy") answer = await answerOf(found, 15000);
  return answer === "yes" ? found : null;
}

async function askServer(server, body) {
  const host = `127.0.0.1:${server.port}`;
  const response = await fetch(`http://${host}/__gallery/migrate`, { method: "POST", headers: { "Content-Type": "application/json", Origin: `http://${host}`, "X-Gallery-Token": server.token }, body: JSON.stringify(body) }).catch(() => null);
  if (!response) return null;
  return { status: response.status, ...(await response.json().catch(() => ({}))) };
}

// Whether server `server` still runs migration `id` (its card's `owner.alive`): null when it cannot say (no answer, not listed).
async function serverRunsIt(server, id) {
  try {
    const response = await fetch(`http://127.0.0.1:${server.port}/__gallery/workspace/migration`, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return null;
    const alive = (await response.json())?.migrations?.find((each) => each?.id === id)?.owner?.alive;
    return typeof alive === "boolean" ? alive : null;
  } catch {
    return null;
  }
}

// Migration `id`'s progress followed until it ends (server `server` runs it), a line each step. Its run's process gone (the
// server ended in the middle, or never took it up: a run's claim no longer held, ../migrations/store.mjs runHeld, its process
// ended or its number another program's by now; the record read again first, as the run lets go of its claim once its last state
// is written), or the server's run of it over though its state file still says running (its
// last write refused: a full disk, EPERM; asked of the server's card, `owner.alive`, when the file has not changed for 10 s), it is
// said as the next start will say it: paused, interrupted (the security review of 4a-2, L1: it was followed for good).
async function follow(id, server = null) {
  let said = null;
  let asked = 0;
  for (;;) {
    const record = await migrationStatus(id);
    if (!record) return null;
    const step = record.step;
    if (record.status === "running" && step !== said) {
      console.error(`${STEP_SAID[step] ?? step}…`);
      said = step;
    }
    if (record.status !== "running" && record.status !== "planned") return record;
    const owner = record.status === "running" ? record.owner?.pid : server?.pid;
    const gone = { ...record, status: "paused", owner: null, reason: { code: "interrupted", message: "执行它的 Gallery 服务在中途结束了", files: [] }, next: { action: "resume", id } };
    if (record.status === "running" && Number.isInteger(owner) && !runHeld(places().data, id)) {
      const again = await migrationStatus(id);
      if (again?.status === "running" && again.updated === record.updated) return gone;
    } else if (record.status === "planned" && Number.isInteger(owner) && !processRuns(owner)) return gone;
    if (server && owner === server.pid && record.status === "running" && Date.now() - asked > 5000 && Date.now() - Date.parse(record.updated ?? 0) > 10000) {
      asked = Date.now();
      if ((await serverRunsIt(server, id)) === false) return gone;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

async function runPlan(id) {
  await recoverAtStart({ logger: { log: (line) => console.error(line), warn: (line) => console.error(line) } });
  const record = await readMigration((await import("../shared/gallery-paths.mjs")).dataDirectory(), id);
  if (!record) {
    console.error(`问题：没有编号是 ${id} 的迁移（gallery migrate --list 列出全部）。`);
    process.exitCode = 1;
    return;
  }
  if (record.status === "done") return void console.log(resultLines(record).join("\n"));
  if (record.status === "superseded") {
    console.error(`问题：迁移 ${id} 的计划已经被新的计划代替了（${record.reason?.message ?? ""}）。`);
    process.exitCode = 1;
    return;
  }
  const server = await runningServer();
  let after;
  // The server's own workspace, by any spelling (a default folder named through a junction: the plan's aliases; by real path:
  // the security review of 4a-2, H1), is the command's to migrate, the server stopped first.
  const ownOf = (server) => record.sources.some((source) => rootsOfSource(source).some((root) => workspaceKey(root) === workspaceKey(server.home) || sameFolder(root, server.home)));
  if (server && !ownOf(server)) {
    const answer = await askServer(server, { id });
    if (!answer || !answer.ok) {
      console.error(answer?.status === 409 && answer.reason !== "home" ? `问题：${answer.message}。` : `问题：Gallery 的服务没有接下这次迁移（${answer?.message ?? answer?.reason ?? "没有回答"}）。`);
      process.exitCode = 1;
      return;
    }
    console.error(`Gallery 的服务（端口 ${server.port}）在做这次迁移；关掉浏览器窗口不影响它。`);
    after = await follow(id, server);
  } else {
    let restart = false;
    if (server) {
      if (server.kind === "dev") {
        console.error(`问题：开着的 Gallery 服务是 npm run dev 开的（端口 ${server.port}），它的工作区 ${server.home} 就是要迁的：先在它运行的地方停掉它，再运行这条命令。`);
        process.exitCode = 1;
        return;
      }
      console.error(`Gallery 的服务（端口 ${server.port}）开着的工作区就是要迁的 ${server.home}：先停掉它，迁完再打开。`);
      const stopped = await stopServer(server);
      if (!stopped.ok) {
        console.error(`问题：${stopped.message}`);
        process.exitCode = 1;
        return;
      }
      restart = true;
    }
    let said = null;
    after = await runOffline(id, {
      onStep: (key) => {
        const step = String(key).split(":")[0];
        if (step !== said) {
          said = step;
          console.error(`${STEP_SAID[said] ?? said}…`);
        }
      },
    }).catch((error) => {
      if (error.code !== "BUSY" && error.code !== "DATA_FOLDER") throw error;
      console.error(`问题：${error.message}。`);
      return false;
    });
    if (after === false) {
      process.exitCode = 1;
      return;
    }
    if (restart) {
      const { serverFor } = await import("./server-process.mjs");
      const again = await serverFor({ command: "gallery migrate" }).catch((error) => ({ ok: false, message: error.message }));
      console.error(again?.ok ? `Gallery 的服务又打开了（端口 ${again.port}）。` : `Gallery 的服务没能再打开（${again?.message ?? ""}）：运行 gallery open。`);
    }
  }
  if (!after) {
    console.error(`问题：迁移 ${id} 的记录不见了。`);
    process.exitCode = 1;
    return;
  }
  const lines = resultLines(after);
  if (after.status === "done") console.log(lines.join("\n"));
  else {
    console.error(lines.join("\n"));
    process.exitCode = 1;
  }
}

export async function run(argv) {
  const { positional, options, values } = commandArguments({ argv, options: ["--json", "--status", "--list", "--yes"], values: ["--run", "--clear", "--backup"] });
  const json = options.has("--json");
  if (values.has("--run")) {
    if (positional.length) throw new UsageError("gallery migrate --run takes the migration's id alone");
    return runPlan(values.get("--run"));
  }
  if (values.has("--clear")) {
    const id = values.get("--clear");
    const answer = await clearBackup(id, { confirmed: options.has("--yes") });
    // Taken away already (by an earlier --clear --yes): said, nothing to do, so not a failure.
    if (answer.cleared) return void console.log(`迁移 ${id} 的备份已经在 ${stampOf(answer.cleared)} 清理过了，没有要清理的。`);
    if (answer.refused) {
      const said = { missing: "没有这个编号的迁移", "not-done": "这次迁移还没完成，备份要留着", gone: "备份已经不在了", place: "备份的位置不是迁移自己建的，没有删" };
      console.error(`问题：${said[answer.refused] ?? answer.refused}。`);
      process.exitCode = 1;
      return;
    }
    const only = answer.backupOnly.length ? ["只在这份备份里、删掉就没有了的：", ...backupOnlySections(answer.backupOnly).map((line) => (/^\s/.test(line) ? line : `${line}：`))] : ["这份备份里的东西都已经迁过去了，没有只在备份里的。"];
    if (answer.asked) {
      console.log([`迁移 ${id} 的备份在 ${answer.root}。`, ...only, "", `下一步：把上面这些告诉用户${answer.backupOnly.some(quietOnCard) ? "（“不用告诉用户的”不用说）" : ""}${answer.backupOnly.some((each) => !quietOnCard(each) && (each.why === "not-default" || each.why === "not-taken")) ? "，没带过来的用户想装就先装好再清理" : ""}，用户同意删掉以后运行 gallery migrate --clear ${id} --yes。`].join("\n"));
      return;
    }
    // Taken away: what the user was told about first (what was not taken, the rest), the records and Gallery's own packs in one
    // sentence (the order they were found in listed them first: a backup of the default folder begins with Gallery's own blocks).
    const shown = answer.backupOnly.filter((each) => !quietOnCard(each));
    const quiet = answer.backupOnly.length - shown.length;
    const notTakenFirst = [...shown.filter((each) => each.why === "not-default" || each.why === "not-taken"), ...shown.filter((each) => each.why !== "not-default" && each.why !== "not-taken")];
    return void console.log([
      `删掉了迁移 ${id} 的备份：${answer.removed}`,
      ...(shown.length ? ["一起删掉的、只在备份里的：", ...backupOnlyLines(notTakenFirst, { installable: false })] : []),
      ...(quiet ? [`另有 ${quiet} 项是 Gallery 自带的块包和跟着别的东西走的内部记录，也一起删掉了，不用告诉用户。`] : []),
    ].join("\n"));
  }
  if (options.has("--list")) {
    const records = await allMigrations();
    if (json) return void console.log(JSON.stringify(records.map(({ id, status, step, created, updated, reason, found }) => ({ id, status, step, created, updated, reason, found })), null, 2));
    if (!records.length) return void console.log("这台电脑上没有做过迁移。");
    for (const record of records) console.log(`${record.id}  ${record.status}  ${STEP_SAID[record.step] ?? record.step}  ${record.found.migrating} 篇  ${record.sources.map((source) => source.root).join("、")}`);
    return;
  }
  if (options.has("--status")) {
    if (positional.length > 1) throw new UsageError("gallery migrate --status takes one id at most");
    const record = await migrationStatus(positional[0] ?? null);
    if (!record) {
      if (json) return void console.log("null");
      console.error(positional[0] ? `问题：没有编号是 ${positional[0]} 的迁移。` : "这台电脑上没有做过迁移。");
      if (positional[0]) process.exitCode = 1;
      return;
    }
    // A done migration whose backup was taken away: the time is in `backup.cleared`, `next` asks for nothing, and what the backup
    // alone held (`result.backupOnly`: its paths are not there any more) says so, each entry `gone: true`.
    if (json) return void console.log(JSON.stringify(clearedOf(record) && Array.isArray(record.result?.backupOnly) ? { ...record, result: { ...record.result, backupOnly: record.result.backupOnly.map((each) => ({ ...each, gone: true })) } } : record, null, 2));
    if (record.status === "planned" || record.status === "superseded") return void console.log(planLines(record).join("\n"));
    if (record.status === "running") return void console.log(`迁移 ${record.id} 正在「${STEP_SAID[record.step] ?? record.step}」这一步${record.progress?.count ? `（${record.progress.done}/${record.progress.count}${record.progress.doc ? `，${record.progress.doc}` : ""}）` : ""}。`);
    return void console.log(resultLines(record).join("\n"));
  }
  // The plan.
  await recoverAtStart({ logger: { log: (line) => console.error(line), warn: (line) => console.error(line) } });
  const record = await makePlan({ paths: positional, backup: values.get("--backup") ?? null });
  if (json) return void console.log(JSON.stringify(record, null, 2));
  if (!record.sources.length) {
    const skipped = record.found.skipped.map((each) => `${each.path}：${REASON_SAID[each.reason] ?? each.reason}`);
    console.log(skipped.length ? `没有要迁移的旧版 Gallery 文档。${skipped.join("；")}` : "没有找到旧版 Gallery 的工作区或文档，不用迁移。");
    return;
  }
  console.log(planLines(record).join("\n"));
  if (record.blocked) {
    process.exitCode = 1;
    return;
  }
  console.log("");
  console.log(`下一步：把上面的计划简要讲给用户，用户同意以后运行 gallery migrate --run ${record.id}（中途停了就再运行一次，会接着做）。`);
}
