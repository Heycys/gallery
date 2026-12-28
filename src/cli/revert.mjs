import { listVersionsIn } from "../editor/history.mjs";
import { hashOf } from "../editor/source.mjs";
import { TEXT_HISTORY_LIMIT } from "../shared/text-tiers.mjs";
import { commandArguments, RetiredError, slugRefusal, UsageError } from "./arguments.mjs";
import { blockSaid, countsSaid, failed, localTime, shortOf } from "./history.mjs";

// gallery revert <file> (./usage.mjs): what was written outside Gallery since the user last kept (确认) or reverted it taken back,
// as the page's 撤回 does (docs/editor.md "Agent's changes", docs/folders.md "The commands"): a Gallery document's (.html) or a
// Markdown file's, by its path or its folder's address; the others keep no review (said, exit 1). Nothing under review: said,
// exit 1 (gallery history is the way back then, when it kept a version other than what the file is now; else said that nothing
// can be taken back, G10's mid 1, and gallery history not offered). The file is kept by Gallery from then on (./markdown-edits.mjs
// keepFile: its versions, its review), as every command naming a file keeps it. A word that names no file (a slug, an old
// workspace's address) is refused in one line (./arguments.mjs slugRefusal), exit 1.

// A local folder's .md (stage P4b, docs/folders.md "The commands"): what was written outside since the reader last kept
// (确认) or took back (撤回) it, taken back as the page's 撤回 does (the file written as the review's baseline, the .md's own
// text, the reader's saved edits in it kept), through the running server's folder runtime, else by the folder's own
// (./markdown-edits.mjs). Nothing under review: said, exit 1.
async function revertMarkdown(doc) {
  const { askFolderEdits, keepFile } = await import("./markdown-edits.mjs");
  const { fileArgument, readMarkdown, textEdits, textKind } = await import("./markdown-docs.mjs");
  // How its commands are said: by the file's path, as gallery history takes any file's (a plain text file's too since MF-16a).
  const file = fileArgument(doc);
  const name = doc.relative;
  // Kept by Gallery from now on (G10's mid 1): what it holds now among its versions, and a Gallery or Markdown document's review
  // seen (a write of it while no server ran, of one Gallery kept before, under review now: taken back below).
  const kept = await keepFile(doc);
  // Whether Gallery kept a version of it other than what the file holds now (G10's mid 1): with none, nothing takes it back, and
  // gallery history, which lists only that one, is no way back either (the blind test's dead end: revert said to run it).
  const earlier = async () => {
    if (!doc.docId || !doc.states) return false;
    const versions = await listVersionsIn(doc.states.for(doc.docId).history).catch(() => []);
    const read = await readMarkdown(doc.file, { limit: TEXT_HISTORY_LIMIT });
    const current = read && !read.problem ? hashOf(read.text) : null;
    return versions.some((version) => version.version !== current);
  };
  const SINCE = "Gallery 从它在页面上打开、或被 gallery new、read、check、notes、open、set 指名时才开始存版本（侧栏不列出的文件，read 和 check 不算），更早的样子没有存";
  const noEarlier = (problem, { check = true, next }) => {
    console.error(`问题：${problem}。什么也没写。`);
    console.error(`下一步：要改回去，就照用户要的样子用文件工具改${check ? `，改完运行 gallery check ${file}` : ""}。${kept ? next : ""}`);
    process.exit(1);
  };
  const none = async () => {
    if (!(await earlier())) noEarlier(`${name} 没有待审阅的外部修改，Gallery 存下的版本也都是它现在的样子：${SINCE}，撤不回`, { next: "从现在起它的版本都存着，以后的修改 gallery revert 撤得回。" });
    console.error(`问题：${name} 没有待审阅的外部修改：用户已经确认或撤回了，或者 Gallery 打开它以后还没有别的程序改过它。什么也没写。`);
    console.error(`下一步：要回到更早的样子，运行 gallery history ${file} 看各个版本，再用 gallery history ${file} --restore <版本> 恢复。`);
    process.exit(1);
  };
  // A plain text file whose row does not edit (MF-1; none since MF-7 and MF-8): shown as its text alone, no review, no versions
  // kept (MF-1's review: said so, not a 数据文件's words, nor sent to a history it has none of). A .txt or .log (MF-3), a .json
  // (MF-7) and a YAML (MF-8) keep versions and no review: said as a data file's, by their own name.
  if (textKind(doc.format) && !textEdits(doc.format)) {
    console.error(`问题：${doc.relative} 是${textKind(doc.format)}，Gallery 只照原文显示它：不审阅外部修改，文本文件也不存历史版本，没有可撤回的。什么也没写。`);
    process.exit(1);
  }
  if (doc.format !== "markdown" && doc.format !== "gallery-html") {
    const kind = doc.format === "web-html" ? "普通网页" : textKind(doc.format) ?? "数据文件";
    if (doc.docId && !(await earlier())) noEarlier(`${doc.relative} 是${kind}，Gallery 不审阅它的外部修改，没有可撤回的：它存下的版本也都是现在的样子（${SINCE}）`, { check: false, next: `从现在起它的版本都存着，以后的修改用 gallery history ${file} --restore <版本> 回得去。` });
    console.error(`问题：${doc.relative} 是${kind}，Gallery 不审阅它的外部修改，没有可撤回的：要回到更早的样子，gallery history ${file} 看各个版本，再 --restore <版本>。`);
    process.exit(1);
  }
  if (!doc.docId) {
    console.error(`问题：${doc.root ? `侧栏不列出 ${doc.relative}，Gallery 没有它的审阅` : `${doc.file} 不在已添加的本地文件夹里，Gallery 没有它的审阅`}。`);
    process.exit(1);
  }
  for (let attempt = 1; ; attempt++) {
    const review = await askFolderEdits(doc, "changes", { action: "read" });
    if (!review?.ok) failed(review, `没能读到 ${name} 的外部修改`);
    if (!review.pending) return await none();
    const answer = await askFolderEdits(doc, "changes", { action: "revert", stamp: review.stamp, agent: true });
    if (!answer?.ok && answer?.reason === "changed" && attempt < 2) continue;
    if (!answer?.ok) failed(answer, `没有撤回 ${name}`);
    if (answer.none) return await none();
    const since = review.since ? `自 ${localTime(review.since)} 起 ` : "";
    console.log(`撤回了 ${name} 的外部修改（${since}${review.writes ?? 1} 次写入：${countsSaid(answer.counts ?? review.counts)}）：`);
    for (const block of answer.blocks ?? []) console.log(`  ${blockSaid(block, { taken: true })}`);
    if (answer.more) console.log(`  还有 ${answer.more} 块`);
    console.log("用户自己在页面上存过的修改都留着；打开着的页面马上显示撤回后的样子。");
    if (answer.kept) console.log(`提示：撤回前的样子存成了版本 ${shortOf(answer.kept.slice(-16))}；要恢复它：gallery history ${file} --restore ${shortOf(answer.kept.slice(-16))}（页面上的「撤销」只给在页面上撤回的那个标签页）`);
    for (const note of answer.notes ?? []) console.log(`提示：${note}`); // a version not kept (Medium 1 of Astra's review)
    return;
  }
}

export async function run(argv) {
  const { positional } = commandArguments({ argv });
  if (positional.length !== 1) throw new UsageError("Name one document: gallery revert <file>.");
  // A file Gallery shows, by its path or a local folder's address (3d: ./markdown-docs.mjs fileNamed): a Markdown or a Gallery
  // document's review (the others keep none: said; a plain text file by its path too since MF-16c). A file in no folder is opened
  // by itself only when it is of the kinds that keep a review (.md, .html): another is refused with nothing kept of it.
  const { fileNamed } = await import("./markdown-docs.mjs");
  const doc = await fileNamed(positional[0], { loose: /\.(?:md|markdown|html?)["']?$/i.test(positional[0].trim()) });
  if (!doc) throw new RetiredError(slugRefusal(positional[0]));
  if (doc.refused) {
    console.error(`问题：${doc.refused}`);
    process.exit(1);
  }
  return revertMarkdown(doc);
}
