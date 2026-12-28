import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { folderEntry } from "../shared/folders.mjs";
import { tidyQuery } from "../shared/search.mjs";
import { UsageError, commandArguments } from "./arguments.mjs";
import { serverFor } from "./server-process.mjs";

// gallery search <words> [--json] (./usage.mjs; docs/folders.md "Search"; since the skill's review of 0.5.5: an Agent asked which
// documents mention a word had gallery list, which reads names alone, and its own grep over each folder): the sidebar's 搜索文档 for an
// Agent, by its own route (GET /__gallery/workspace/search) of the running server, found or started as gallery open does. A folder's
// first search reads its documents: asked again until they are read, SEARCH_MOST at most, then said how many are not.

const SEARCH_MOST = 60_000;
const SHOWN = 20;

async function asked(port, token, words) {
  const until = Date.now() + SEARCH_MOST;
  for (;;) {
    const response = await fetch(`http://127.0.0.1:${port}/__gallery/workspace/search?q=${encodeURIComponent(words)}`, { headers: { "X-Gallery-Token": token }, signal: AbortSignal.timeout(30_000) }).catch(() => null);
    const answer = await response?.json().catch(() => null);
    if (!answer?.ok) return null;
    if ((!answer.pending && !answer.scanning && !answer.looking) || Date.now() > until) return answer;
    await sleep(400);
  }
}

export async function run(argv) {
  const { positional, options } = commandArguments({ options: ["--json"], argv });
  const words = tidyQuery(positional.join(" "));
  if (!words) throw new UsageError("Say what to look for: gallery search <words>.");
  const fail = (line) => {
    console.error(`问题：${line}（也可以用你自己的搜索工具在 gallery folder list 列出的文件夹里找）`);
    process.exitCode = 1;
  };
  const server = await serverFor({ command: "gallery search" });
  if (!server.ok) return fail(`搜索要靠 Gallery 的服务，它没有起来：${server.message}`);
  const { readAnnouncement } = await import("../shared/preview-server.mjs");
  const answer = await asked(server.port, (await readAnnouncement())?.token ?? "", words);
  if (!answer) return fail(`端口 ${server.port} 上的 Gallery 服务没有回答搜索`);

  const documents = answer.results.map(({ title, count, hits, doc }) => {
    const root = folderEntry(doc.folder)?.root ?? "";
    return { file: path.join(root, ...doc.path.split("/")), title: doc.title, format: doc.format, inTitle: title, count, lines: hits.map((hit) => hit.text) };
  });
  const unread = (answer.pending ?? 0) + (answer.cloud ?? 0) + (answer.room ?? 0) + (answer.named ?? 0);
  const whole = !unread && !answer.scanning && !answer.partial && !answer.looking;
  if (options.has("--json")) return void console.log(JSON.stringify({ words, documents, more: answer.more === true, whole, ...(unread ? { byNameOnly: unread } : {}) }, null, 2));
  if (!documents.length) console.log(`侧栏的文件夹里没有哪一篇的名字、标题或正文有「${words}」。`);
  else console.log(`名字、标题或正文有「${words}」的${answer.more ? "（最前面的）" : ""} ${documents.length} 篇：`);
  for (const { file, title, inTitle, count, lines } of documents.slice(0, SHOWN)) {
    console.log(`${file}${title && title !== path.basename(file) ? `（${title}）` : ""}：${[inTitle && "名字或标题里有", count && `正文 ${count} 处`].filter(Boolean).join("，")}`);
    for (const line of lines) console.log(`  ${line}`);
  }
  if (documents.length > SHOWN) console.log(`还有 ${documents.length - SHOWN} 篇没有列出来：--json 列出全部，或者把词说得更具体。`);
  if (!whole) console.log(`提示：${unread ? `${unread} 篇只比对了名字（还没读完、只在云端，或者太大）` : "有的文件夹没有读完"}，结果可能不全。`);
}
