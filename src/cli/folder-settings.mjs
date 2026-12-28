import path from "node:path";
import { UNWRITABLE_CODES, UNWRITABLE_SAID } from "../server/file-mount.mjs";
import { cleanName, newFormatId, splitExtensions } from "../shared/custom-formats.mjs";
import { changeFolderSettings } from "../shared/folder-settings.mjs";
import { HIDEABLE_FORMATS, folderSettings } from "../shared/folders.mjs";
import { inLanguage, told } from "../shared/i18n/index.mjs";
import { PREVIEWS } from "../shared/format-rows.mjs";
import { findPreviewServer } from "../shared/preview-server.mjs";
import { projectBase } from "../shared/workspace-address.mjs";
import { UsageError, listOf, onOff, settingPairs } from "./arguments.mjs";
import { olderFor, olderSaid } from "./older-server.mjs";

// gallery folder settings <folder> [<key>=<value>…] [--json] (./usage.mjs; docs/folders.md "The settings"): 文件夹设置… of a sidebar's
// column for an Agent the user asks: which formats it lists, whether pictures of the web show, .gitignore, subpages, the paths it
// leaves out. Written through the running server when there is one (the card's own route, POST …/__gallery/folder/settings: the sidebar
// and the open pages follow at once), else by the same rules here (../shared/folder-settings.mjs). 允许联网 is shown and never set: what
// lets the folder's pages go online is the user's own to decide, in the card.

/** The words a format is named by here, in the card's order: its key, the registry's ids it stands for, what the card calls it. */
export const FORMAT_WORDS = [
  ["markdown", ["markdown"], "Markdown"],
  ["html", ["web-html"], "网页"],
  ["csv", ["csv"], "CSV"],
  ["jsonl", ["jsonl"], "JSONL"],
  ["excel", ["xlsx"], "Excel"],
  ["text", ["text"], "文本"],
  ["json", ["json"], "JSON"],
  ["yaml", ["yaml"], "YAML"],
  ["latex", ["latex"], "LaTeX"],
  ["pdf", ["pdf"], "PDF"],
  ["image", ["image"], "图片"],
  ["media", ["audio", "video"], "音视频"],
];
const SWITCHES = { "web-pictures": ["remoteImages", "显示远程图片（off：网上的图片不下载，显示成灰色方块）"], gitignore: ["gitignore", "按 .gitignore 跳过"], subpages: ["subpages", "同名文件夹作为子页面"] };
const KEYS = ["formats", ...Object.keys(SWITCHES), "exclude"];
// What 允许联网 is likely to be called: the answer is whose it is to set.
const NETWORK_WORDS = ["trust", "network", "allow-network", "allownetwork", "online"];
const TAKES = `${KEYS.join(", ")}, format:<name>`;

/** The formats folder settings `settings` may list: [{ key, ids, label, shown }], the folder's own last (their key their name). */
export function formatRows(settings) {
  const hidden = new Set(settings.hidden ?? []);
  const rows = [...FORMAT_WORDS.map(([key, ids, label]) => ({ key, ids, label })), ...(settings.formats ?? []).map((own) => ({ key: own.name, ids: [own.id], label: own.extensions.join(" "), own: true }))];
  return rows.map((row) => ({ ...row, shown: !row.ids.every((id) => hidden.has(id)) }));
}

// Git Bash hands over a word that starts with / as a Windows path of its own (/归档/ → C:/Program Files/Git/归档/): read as typed.
const asTyped = (pattern) => pattern.replace(/^[a-z]:\/(?:[^/]+\/)*?Git\//i, "/");

/** What `words` (settingPairs') change of `settings`: the body of the settings' route. A mistake in them is a UsageError. */
export function settingsAsked(words, settings) {
  const body = {};
  let own = settings.formats ?? [];
  let hidden = settings.hidden ?? [];
  let exclude = settings.exclude;
  for (const { key, op: written, value: given } of words) {
    // formats=-pdf,-image is formats-=pdf,image (+ the same): the way it is guessed.
    const signed = key === "formats" && !written && listOf(given).length > 0 ? ["-", "+"].find((sign) => listOf(given).every((word) => word.startsWith(sign))) : undefined;
    const op = signed ?? written;
    const value = signed ? listOf(given).map((word) => word.slice(1)).join(",") : given;
    if (Object.hasOwn(SWITCHES, key) && !op) body[SWITCHES[key][0]] = onOff(key, value);
    else if (key === "exclude") {
      const patterns = listOf(value).map(asTyped);
      exclude = op === "+" ? [...new Set([...exclude, ...patterns])] : op === "-" ? exclude.filter((each) => !patterns.includes(each)) : patterns;
      body.exclude = exclude;
    } else if (key === "formats") {
      const rows = formatRows({ formats: own, hidden });
      const named = value.trim().toLowerCase() === "all" ? rows : listOf(value).map((word) => {
        const row = rows.find((each) => each.key.toLowerCase() === word.toLowerCase()) ?? rows.find((each) => !each.own && (each.ids.includes(word.toLowerCase()) || each.label.toLowerCase() === word.toLowerCase()));
        if (!row) throw new UsageError(`No format "${word}" here: ${rows.map((each) => each.key).join(", ")}, or all (a new one of the folder's own: "format:<name>=.ext,.ext").`);
        return row;
      });
      const ids = new Set(named.flatMap((row) => row.ids));
      const all = [...HIDEABLE_FORMATS, ...own.map((each) => each.id)];
      hidden = all.filter((id) => (op === "+" ? hidden.includes(id) && !ids.has(id) : op === "-" ? hidden.includes(id) || ids.has(id) : !ids.has(id)));
      body.hidden = hidden;
    } else if (key.startsWith("format:") && !op) {
      const name = cleanName(key.slice("format:".length));
      const extensions = splitExtensions(value);
      const known = own.find((each) => each.name.toLowerCase() === name.toLowerCase());
      if (!extensions.length && !known) throw new UsageError(`This folder has no format of its own called ${name}.`);
      own = !extensions.length ? own.filter((each) => each !== known) : known ? own.map((each) => (each === known ? { ...each, extensions } : each)) : [...own, { id: newFormatId(), name, extensions }];
      hidden = hidden.filter((id) => HIDEABLE_FORMATS.includes(id) || own.some((each) => each.id === id));
      body.formats = own;
      if (body.hidden) body.hidden = hidden;
    } else throw new UsageError(Object.hasOwn(SWITCHES, key) || key.startsWith("format:") ? `${key} takes =, not ${op}=.` : NETWORK_WORDS.includes(key.toLowerCase()) ? "Whether the folder's pages may go online (允许联网) is the user's own to set, in the sidebar: the folder's ··· › 文件夹设置…." : `No folder setting "${key}": ${TAKES}.`);
  }
  return body;
}

// The settings asked of the running server (`body` undefined: read), or null where none takes it.
async function served(id, body) {
  const server = await findPreviewServer();
  if (!server) return null;
  const older = body?.hidden?.some((id) => PREVIEWS.some((row) => row.id === id)) ? olderFor(server, "hide-previews") : null;
  if (older) return { ok: false, message: older };
  const host = `127.0.0.1:${server.port}`;
  const headers = { "X-Gallery-Token": server.token, ...(body ? { "Content-Type": "application/json", Origin: `http://${host}` } : {}) };
  let response;
  try {
    response = await fetch(`http://${host}${projectBase(id)}/__gallery/folder/settings`, { ...(body ? { method: "POST", body: JSON.stringify(body) } : {}), headers, signal: AbortSignal.timeout(60_000) });
  } catch (error) {
    if (error.name === "TimeoutError") return { ok: false, message: "Gallery 的服务 60 秒内没有回答（文件夹很大时它可能还在读）：过一会儿不带 <key>=<value> 再运行这条命令看看" };
    return null; // nothing listens there any more: done here
  }
  const answer = await response.json().catch(() => null);
  return typeof answer?.ok === "boolean" && !["token", "host", "origin"].includes(answer.reason) ? answer : { ok: false, message: olderSaid(server.port) };
}

const said = (message) => inLanguage("zh", () => told(message)) ?? message;

/** gallery folder settings of folder `id` ({ name, root }), `words` the arguments after it. */
export async function folderSettingsCommand({ id, name, root }, words, { json }) {
  const pairs = settingPairs(words, TAKES);
  const failed = (message) => {
    console.error(`问题：「${name}」的设置没有改：${message}`);
    process.exitCode = 1;
  };
  let settings = folderSettings(id);
  if (pairs.length) {
    const body = settingsAsked(pairs, settings);
    let answer = await served(id, body);
    if (!answer) {
      try {
        const done = await changeFolderSettings(id, body);
        answer = done.settings ? { ok: true, settings: done.settings } : { ok: false, message: done.refused[1] };
      } catch (error) {
        if (!UNWRITABLE_CODES.includes(error.code)) throw error;
        return failed(UNWRITABLE_SAID(error.code));
      }
    }
    if (!answer.ok) return failed(said(answer.message) ?? answer.reason ?? "没有回答");
    settings = answer.settings;
  }
  const rows = formatRows(settings);
  const online = settings.trust === "trusted";
  if (json) {
    const switches = Object.entries(SWITCHES).map(([key, [field, label]]) => ({ key, value: settings[field] !== false, takes: "on|off", label }));
    return void console.log(JSON.stringify({ folder: { id, name, path: root }, settings: [{ key: "formats", value: rows.filter((row) => row.shown).map((row) => row.key), takes: rows.map((row) => row.key), label: "显示的格式" }, ...switches, { key: "exclude", value: settings.exclude, takes: "patterns, .gitignore's syntax", label: "排除的路径" }], ownFormats: (settings.formats ?? []).map(({ name: called, extensions }) => ({ name: called, extensions })), userOnly: { allowNetwork: online } }, null, 2));
  }
  const list = (kept) => rows.filter((row) => row.shown === kept).map((row) => row.key).join(",");
  console.log(`「${name}」的文件夹设置${pairs.length ? "改好了，现在是" : ""}（${root}${path.sep === "\\" ? "，" : ", "}${id}）：`);
  console.log(`  formats=${list(true)}`);
  console.log(`    显示的格式，侧栏、搜索和 @ 里列出的${list(false) ? `；没列出的：${list(false)}` : "，现在全部列出"}（Gallery 文档总是列出）`);
  for (const own of settings.formats ?? []) console.log(`  format:${own.name}=${own.extensions.join(",")}  这个文件夹自己加的格式`);
  for (const [key, [field, label]] of Object.entries(SWITCHES)) console.log(`  ${key}=${settings[field] !== false ? "on" : "off"}  ${label}`);
  console.log(`  exclude=${settings.exclude.join(",")}  排除的路径，写法同 .gitignore`);
  console.log(`  允许联网：${online ? "开" : "关"}（只有用户自己能改：侧栏这一栏的 ··· › 文件夹设置…）`);
}
