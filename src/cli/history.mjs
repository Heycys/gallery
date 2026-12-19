import { HOST_NAMES, KIND_NAMES } from "../editor/components/registry.mjs";
import { commandArguments, RetiredError, slugRefusal, UsageError } from "./arguments.mjs";

// gallery history <file> [--json] | --show <version> | --changes <version> | --restore <version> [--json] (./usage.mjs): the
// recent versions of a file Gallery shows, by its path or its folder's address (a plain text file's path too, MF-16a: fileNamed
// takes it; ./markdown-history.mjs, docs/folders.md "The commands"; docs/editor.md "Recent versions"), as the workbench's 历史版本
// lists them: when each was kept, who made it, what it changed of the one before it, block by block; one of them shown (--show),
// what one changed (--changes), one restored (--restore: the Agent's write, what the file was kept as a version first). A word that
// names no file (a slug, an old workspace's address) is refused in one line (./arguments.mjs slugRefusal), exit 1. The words of a
// change below are gallery revert's too (./revert.mjs).

const SHORT = 8; // a version as the list names it: its version's first characters
const pad = (value) => String(value).padStart(2, "0");

/** A version's time as the commands say it: the local date and time, to the second. */
export function localTime(iso) {
  const at = new Date(iso);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`;
}

/** The short name of a version (`version`: its 16 hex), as gallery history lists it and --restore takes it. */
export const shortOf = (version) => version.slice(0, SHORT);

/** A block's kind as a person calls it (the editor's names: 文本, 标题, 列表项…; the service's `name` when it gave one). */
export const kindName = ({ kind, title, name }) => name ?? (title ? "标题" : KIND_NAMES[kind] ?? HOST_NAMES[kind] ?? "块");

/**
 * How many blocks a change added, changed and deleted, in words: 加了 2 块、改了 1 块 (`taken`: of a
 * restore, what it took back of the file: 去掉了 2 块、改回了 1 块、放回了 1 块).
 */
export function countsSaid(counts, { taken = false } = {}) {
  if (!counts) return "";
  const verbs = taken ? ["去掉了", "改回了", "放回了"] : ["加了", "改了", "删了"];
  const parts = [counts.added, counts.changed, counts.removed].map((count, at) => [count, verbs[at]]).filter(([count]) => count > 0).map(([count, verb]) => `${verb} ${count} 块`);
  return parts.length ? parts.join("、") : "块没有变（只是编号、空白或写法）";
}

/**
 * A block of a change, as a line says it: what was done to it, its kind, its id, its first words
 * (`taken`: of a revert or a restore, which took it back: 去掉了加的, 改回了, 放回了删的).
 */
export function blockSaid({ change, kind, id, text, title, name }, { taken = false } = {}) {
  const verb = taken ? { added: "去掉了加的", changed: "改回了", removed: "放回了删的" }[change] : { added: "加了", changed: "改了", removed: "删了" }[change];
  return `${verb} ${kindName({ kind, title, name })}${id ? ` ${id}` : ""}${text ? `「${text}」` : ""}`;
}

// An answer that is no success, as the commands say it, and exit 1.
export function failed(answer, what) {
  const why = {
    missing: "这份文档不在了",
    version: "没有这个版本（gallery history 列出有哪些）",
    ambiguous: `这几个开头相同，多给几位：${(answer?.candidates ?? []).map((id) => shortOf(id.slice(-16))).join("、")}`,
    busy: "文件一直在变（Agent 正在写？），什么也没写；稍后再运行一次",
    changed: "Agent 刚刚又改了文档；再运行一次",
    timeout: "Gallery 服务没有及时回答，它可能还会写：先 gallery history 看一眼再说",
  }[answer?.reason] ?? answer?.message ?? answer?.reason ?? "没有回答";
  console.error(`问题：${what}：${why}。`);
  process.exit(1);
}

export async function run(argv) {
  const { positional, options, values } = commandArguments({ options: ["--json"], values: ["--restore", "--changes", "--show"], argv });
  if (positional.length !== 1) throw new UsageError("Name one document: gallery history <file> [--json] | --show <version> | --changes <version> | --restore <version>.");
  if ([values.has("--restore"), values.has("--changes"), values.has("--show")].filter(Boolean).length > 1) throw new UsageError("--changes, --restore and --show go one at a time.");
  // A file Gallery shows, by its path or a local folder's address (3d: ./markdown-docs.mjs fileNamed; a file in no folder opened
  // by itself, as the workbench opens it): its versions as kept, whatever its format (./markdown-history.mjs).
  const { fileNamed } = await import("./markdown-docs.mjs");
  const doc = await fileNamed(positional[0], { loose: true });
  if (!doc) throw new RetiredError(slugRefusal(positional[0]));
  if (doc.refused) {
    console.error(`问题：${doc.refused}`);
    process.exit(1);
  }
  const { markdownHistory } = await import("./markdown-history.mjs");
  return markdownHistory(doc, { values, json: options.has("--json") });
}
