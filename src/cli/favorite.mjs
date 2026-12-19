import path from "node:path";
import { findPreviewServer } from "../shared/preview-server.mjs";
import { appCommand } from "./app-command.mjs";
import { commandArguments, RetiredError, slugRefusal, UsageError } from "./arguments.mjs";

// gallery favorite <file> [--off] (./usage.mjs): the sidebar's 收藏 for an Agent: a document of a folder in the sidebar, named by
// its path or its folder's address, put in 收藏 (its entry ~fp-<folder id>/<file id>: shared/favorites.mjs) or taken out; through
// the running server's own favorite (its sidebar told: ./app-command.mjs), else the list written here (changeFavorites:
// favorites.json of the data folder, under the outline's lock). A file opened by itself has no 收藏 (src/server/favorite-files.mjs favoritable). Says what changed
// (or that nothing needed to), and exits 1 for a file that is not there or in no folder of the sidebar.

export async function run(argv) {
  const { positional, options } = commandArguments({ options: ["--off"], argv });
  if (positional.length !== 1) throw new UsageError("Name one file to put in 收藏 (or take out of it with --off).");
  const off = options.has("--off");
  const fail = (line) => {
    console.error(`问题：${line}`);
    process.exitCode = 1;
  };
  const { fileNamed } = await import("./markdown-docs.mjs");
  const doc = await fileNamed(positional[0]);
  if (!doc) throw new RetiredError(slugRefusal(positional[0]));
  if (doc.refused) return fail(doc.refused);
  if (doc.format === "gallery-legacy") throw new RetiredError(slugRefusal(doc.file));
  if (doc.scope !== "folder" || !doc.docId) return fail(`${doc.file} 不在侧栏的文件夹里：单独打开的文件没有收藏，先把它的文件夹放进侧栏：gallery folder add "${path.dirname(doc.file)}"。`);
  const entry = `~${doc.project}/${doc.docId}`;
  const body = off ? { remove: [entry] } : { add: [entry] };
  const server = await findPreviewServer();
  let answer = server ? await appCommand(server, body, "favorite") : null;
  if (!answer) {
    const { changeFavorites } = await import("../shared/favorites.mjs");
    answer = { ok: true, ...(await changeFavorites(body)) };
  }
  if (!answer?.ok) return fail(`没有改：${answer?.message ?? answer?.reason ?? "no answer"}`);
  if (!answer.changed) console.log(`${doc.file} ${off ? "本来就不在收藏里" : "已经在收藏里了"}，没有要改的。`);
  else console.log(`${off ? "从侧栏的收藏里拿掉了" : "放进了侧栏的收藏"}：${doc.file}（收藏里现在 ${answer.favorites.length} 项）`);
}
