import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileLanguage } from "../shared/file-language.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { readsFor, supportsAnswer } from "../shared/host-capabilities.mjs";
import { QUOTE_PROVIDERS } from "../shared/host-quote.mjs";
import { inLanguage, t } from "../shared/i18n/index.mjs";
import { HEAD_BYTES, JPEG_MOST, imageSize } from "../shared/image-size.mjs";
import { findPreviewServer } from "../shared/preview-server.mjs";
import { GRANT_ID, isWorkspace } from "../server/host-grants.mjs";
import { HOSTS_MOST, HOST_NAME_MOST, LOCAL_HOST, createHostRegistry } from "../server/host-registry.mjs";
import { commandArguments, UsageError } from "./arguments.mjs";

// gallery host add <name> [--key-file <path>] | list | remove <host> | grants [<host>] | revoke <host> --grant <id> | --workspace
// <word> | --all | supports <file> [--provider <source>] (./usage.mjs; docs/embed.md "Hosts, keys and requests"): the hosts of this computer that show Gallery's documents in windows of their own (src/server/host-registry.mjs),
// for the person who sets one up (or the Agent doing it for them), by the same modules the running server answers a host's
// requests with, never another copy of them.
//   With a server running (found as every command finds it: src/shared/preview-server.mjs findPreviewServer) each goes through it:
//   POST /__gallery/host/v2/hosts by the management key (<data>/host.key, src/server/host-routes.mjs hostKey), so that what the
//   server holds in memory (a host's grants and panels) is counted, revoked and closed by the one that holds it, and a host
//   removed is gone from the next request. With none, add, list and remove change <data>/hosts.json themselves, under the data
//   folder's lock (the registry's own: it is read at every request, so a host added or removed here is as good at a server's
//   next); a host's grants and panels are in a server's memory alone, so grants and revoke have none to find (said, exit 0 when
//   the host is registered). supports asks nobody: src/shared/host-capabilities.mjs, the one table a server answers from, with the
//   file's own size, a picture's pixels and a text's encoding as its head says them.
// A host's key is given once, by add: on the command's output, or, with --key-file, only in the file it names (made new, never
// over a file there, 0o600 as every key of Gallery's; on Windows its rights are those of its folder, as the data folder's are: the
// host-grants note in docs/folders.md) and nowhere else, not even in --json. Words follow the system's language
// (src/shared/file-language.mjs fileLanguage), the marks (问题：) stay Chinese as every command's do; --json is for a program: an
// object, { "ok": false, "reason", "message" } for a failure. Exit 0 done, 1 refused or failed, 2 the command line was wrong.

const ACTIONS = ["add", "list", "remove", "grants", "revoke", "supports"];
const SYNOPSIS = "gallery host add <name> | list | remove <host> | grants [<host>] | revoke <host> --grant <id>|--workspace <word>|--all | supports <file>";

/** A failure said as the command's own: `reason` (a code, as a server's answer has it), `say()` its sentence (called in the language). */
class Said extends Error {
  constructor(reason, say) {
    super(reason);
    this.reason = reason;
    this.say = say;
  }
}
const said = (reason, say) => new Said(reason, say);

// Whether a file's rights on Windows give it to every account of the machine (Everyone, the machine's users, any signed-in user), as
// its folder's rights may: POSIX has the mode the file was made with (0o600); Windows has what its folder gives, which is told, not
// changed (the data folder's way: src/shared/net-keys.mjs). False where icacls says none of those, or cannot be run.
const SHARED = /\b(Everyone|BUILTIN\\Users|Authenticated Users|NT AUTHORITY\\Authenticated)/i;
const sharedRights = (file) => new Promise((resolve) => {
  if (process.platform !== "win32") return resolve(false);
  let text = "";
  const child = spawn("icacls", [file], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  child.stdout.on("data", (chunk) => (text += chunk));
  child.on("error", () => resolve(false));
  child.on("close", (code) => resolve(code === 0 && SHARED.test(text)));
});

// ---------- where the hosts are asked ----------

// The server's answer to a hosts request `body` (an answer of the route's own, { ok, … }), or a failure said: none that answers.
function post(port, key, body, route) {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body));
    const request = http.request({ host: "127.0.0.1", port, path: route, method: "POST", timeout: 30_000, headers: { "content-type": "application/json", "content-length": payload.length, authorization: `Bearer ${key}` } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        let json = null;
        try {
          json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {}
        resolve({ status: response.statusCode, json });
      });
      response.on("error", reject);
    });
    request.on("timeout", () => request.destroy(new Error("no answer")));
    request.on("error", reject);
    request.end(payload);
  });
}

// The side of a running server: each of the five asked of its route, answered as the route answers ({ ok: true, … } or { ok: false,
// reason, detail }).
async function viaServer(server, data) {
  const { HOSTS_ROUTE, hostKey } = await import("../server/host-routes.mjs");
  const key = await hostKey(data);
  const call = async (body) => {
    let reply = null;
    try {
      reply = await post(server.port, key, body, HOSTS_ROUTE);
    } catch {}
    const answer = reply?.json;
    // No answer, or one of another route's (an older Gallery that has no such route, another program on the port): the server's.
    if (!answer || typeof answer.ok !== "boolean" || (!answer.ok && ["route", "method", "type", "address", "origin", "site", "host", "closing"].includes(answer.reason))) {
      throw said("server", () => t("Gallery 在端口 {0} 上运行，但没有回答这个请求（是旧版本，或者正忙）：先 gallery stop 再运行这条命令，或者稍后再试", server.port));
    }
    if (!answer.ok && answer.reason === "key") throw said("key", () => t("Gallery 在端口 {0} 上运行，但不认管理钥匙（数据文件夹里的 host.key）：先 gallery stop 再运行这条命令", server.port));
    return answer;
  };
  return {
    served: true,
    list: () => call({ action: "list" }),
    add: (name) => call({ action: "add", name }),
    remove: (host) => call({ action: "remove", host }),
    grants: (host) => call({ action: "grants", ...(host ? { host } : {}) }),
    revoke: (host, named) => call({ action: "revoke", host, ...named }),
  };
}

// The side with no server: the registry's file alone. What is only in a server's memory (grants, panels) is none.
function viaFile(data) {
  const registry = createHostRegistry({ data });
  let store = null;
  const snapshots = async () => (store ??= (await import("../server/snapshot-store.mjs")).createSnapshotStore({ data, registered: registry.ids }));
  const broken = async () => {
    if ((await registry.ids()) === null) throw said("registry", () => t("{0} 不是宿主的登记文件：修好它，或者删掉它再重新登记宿主", path.join(data, "hosts.json")));
  };
  return {
    served: false,
    async list() {
      await broken();
      const hosts = [{ id: LOCAL_HOST, name: LOCAL_HOST, added: null }, ...(await registry.list())];
      const counted = await Promise.all(hosts.map(async (host) => ({ ...host, snapshots: await (await snapshots()).claimed(host.id).then((list) => list.length, () => null), grants: 0, panels: 0 })));
      return { ok: true, hosts: counted };
    },
    add: (name) => registry.add(name),
    async remove(host) {
      const gone = await registry.remove(host);
      if (!gone.ok) return gone;
      // What it handed in goes with it: cleared now (a server's first hand-in would clear it all the same), not left for then.
      const forgotten = await (await snapshots()).forget(host).catch(() => null);
      return { ok: true, host: gone.host, grants: [], closed: [], snapshots: forgotten ?? 0 };
    },
    grants: async () => ({ ok: true, grants: [] }),
    revoke: async () => ({ ok: true, grants: [], closed: [] }),
  };
}

async function connect() {
  const data = dataDirectory();
  const server = await findPreviewServer();
  return server ? viaServer(server, data) : viaFile(data);
}

// ---------- what a refusal says ----------

// What a failed answer says, by its reason (the registry's and the route's alike).
function refused(answer, { name = "", host = "" } = {}) {
  const say = {
    shape: () => t("名字要 1 到 {0} 个字，不能有控制字符，也不能叫 {1}", HOST_NAME_MOST, LOCAL_HOST),
    conflict: () => t("已经有叫「{0}」的宿主了（名字不分大小写）：gallery host list 看有哪些", name),
    "too-large": () => t("宿主最多 {0} 个：先 gallery host remove 一个", HOSTS_MOST),
    registry: () => t("宿主的登记文件（数据文件夹里的 hosts.json）不是登记，没有动它：修好它，或者删掉它再重新登记宿主"),
    missing: () => (host ? t("没有这个宿主：{0}", host) : t("没有这个授权（gallery host grants 列出现有的；授权到期、闲置 12 小时或服务重启就没了）")),
  }[answer.reason] ?? (() => t("没有成功：{0}", answer.detail ?? answer.reason ?? "?"));
  return said(answer.reason ?? "refused", say);
}

// The host `word` names (its id, else its name in any case, the built-in one's included) of `hosts` (a list's answer), or a failure.
const hostNamed = (hosts, word) => {
  const wanted = String(word).trim().normalize("NFC");
  const found = hosts.find((host) => host.id === wanted) ?? hosts.find((host) => host.name.toLowerCase() === wanted.toLowerCase());
  if (!found) throw said("missing", () => t("没有叫「{0}」的宿主（gallery host list 列出登记了哪些）", wanted));
  return found;
};

const listed = async (side) => {
  const answer = await side.list();
  if (!answer.ok) throw refused(answer);
  return answer.hosts;
};

// ---------- the words a list says ----------

const two = (number) => String(number).padStart(2, "0");
const when = (iso) => {
  const at = new Date(iso);
  return Number.isFinite(at.getTime()) ? `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}` : String(iso ?? "");
};
const sizeText = (bytes) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 102.4) / 10} KB` : `${Math.round(bytes / 104857.6) / 10} MB`);
const listOf = (words) => (words.length ? words.join(", ") : "-");

// ---------- the commands ----------

// Each returns { data (what --json prints, `ok` first), text() (its lines, called in the language) }.

// The key file made new, empty, before a host is registered (a path that cannot be used fails before there is a key to lose): its
// handle, or a failure said.
async function keyFileFor(written) {
  const file = path.resolve(written);
  try {
    return { file, handle: await fs.open(file, "wx", 0o600) };
  } catch (error) {
    if (error.code === "EEXIST") throw said("exists", () => t("{0} 已经有文件了：换一个路径，或者先把它删掉（不会覆盖已有的文件）", file));
    throw said("key-file", () => t("没能创建 {0}（{1}）：换一个路径，它所在的文件夹要先有", file, error.code ?? "?"));
  }
}

async function add(words, { values, side }) {
  if (words.length !== 1) throw new UsageError("Name the host: gallery host add <name> [--key-file <path>].");
  const kept = values.has("--key-file") ? await keyFileFor(values.get("--key-file")) : null;
  const undone = async () => {
    await kept?.handle.close().catch(() => {});
    if (kept) await fs.rm(kept.file, { force: true }).catch(() => {});
  };
  let made;
  try {
    made = await side.add(words[0]);
  } catch (error) {
    await undone();
    throw error;
  }
  if (!made.ok) {
    await undone();
    throw refused(made, { name: String(words[0]).trim() });
  }
  if (kept) {
    try {
      await kept.handle.writeFile(`${made.key}\n`);
      await kept.handle.close();
    } catch {
      // A key nobody has is no host: taken off again, said.
      await undone();
      await side.remove(made.host.id).catch(() => {});
      throw said("key-file", () => t("没能把钥匙写进 {0}，宿主「{1}」没有登记", kept.file, made.host.name));
    }
  }
  const { host } = made;
  const shared = kept ? await sharedRights(kept.file) : false;
  return {
    data: { ok: true, host, ...(kept ? { keyFile: kept.file } : { key: made.key }), ...(shared ? { warning: "key-file-shared" } : {}), server: side.served },
    text: () => [
      t("登记了宿主「{0}」（编号 {1}）。", host.name, host.id),
      ...(kept
        ? [shared ? t("钥匙写进了 {0}，不再显示。", kept.file) : t("钥匙写进了 {0}（只有你的账户能读），不再显示。", kept.file)]
        : [t("钥匙（只显示这一次；Gallery 只存它的哈希，丢了只能移除这个宿主再登记）："), made.key]),
      ...(shared ? [t("提示：这个文件的权限还给了本机的其他账户（Windows 上文件的权限跟它所在的文件夹一样）：放进你自己的文件夹，或者用 icacls 收紧。")] : []),
      t("宿主用它请求本机 Gallery（Authorization: Bearer <钥匙>，POST /__gallery/host/v2/…）；它撤回、移除的都只是它自己的。"),
    ],
  };
}

async function list(words, { side }) {
  if (words.length) throw new UsageError("gallery host list takes no host: it lists them all.");
  const hosts = await listed(side);
  return {
    data: { ok: true, server: side.served, hosts },
    text: () => [
      ...(side.served ? [] : [t("Gallery 没在运行：授权和面板只在运行时才有，下面都算 0 个")]),
      t("宿主（{0} 是内置的，用数据文件夹里的 host.key）：", LOCAL_HOST),
      ...hosts.map((host) => t("{0}  {1}  {2}  快照 {3} · 授权 {4} · 面板 {5}", host.id, host.name, host.added ? when(host.added) : "-", host.snapshots ?? "?", host.grants, host.panels)),
      ...(hosts.length === 1 ? [t("还没有登记别的宿主（gallery host add <名字> 登记一个）。")] : []),
    ],
  };
}

async function remove(words, { side }) {
  if (words.length !== 1) throw new UsageError("Name one host: gallery host remove <host> (its id or its name).");
  const host = hostNamed(await listed(side), words[0]);
  if (host.id === LOCAL_HOST) throw said("shape", () => t("{0} 是内置的宿主，不能移除", LOCAL_HOST));
  const gone = await side.remove(host.id);
  if (!gone.ok) throw refused(gone, { host: host.id });
  return {
    data: { ok: true, host: gone.host, grants: gone.grants, closed: gone.closed, snapshots: gone.snapshots, server: side.served },
    text: () => [
      t("移除了宿主「{0}」：它的钥匙从现在起不能用。", gone.host.name),
      t("撤回了它的 {0} 个授权，关了它的 {1} 个面板，清掉了它的 {2} 个快照。", gone.grants.length, gone.closed.length, gone.snapshots),
    ],
  };
}

async function grants(words, { side }) {
  if (words.length > 1) throw new UsageError("Name one host at most: gallery host grants [<host>].");
  const hosts = await listed(side);
  const host = words.length ? hostNamed(hosts, words[0]) : null;
  const answer = await side.grants(host?.id ?? null);
  if (!answer.ok) throw refused(answer, { host: host?.id });
  const nameOf = (id) => hosts.find((each) => each.id === id)?.name ?? id;
  return {
    data: { ok: true, server: side.served, grants: answer.grants },
    text: () => [
      ...(side.served ? [] : [t("Gallery 没在运行：授权只在运行时有（服务重启就没了），现在一个也没有")]),
      ...(side.served && !answer.grants.length ? [t("没有授权（授权到期、闲置 12 小时或服务重启就没了）。")] : []),
      ...answer.grants.map((each) => t("{0}  宿主「{1}」  工作区 {2}  {3}:{4}  {5}  到期 {6}  面板 {7}", each.id, nameOf(each.host), each.workspace, each.doc.provider, each.doc.id, each.actions.join(","), when(each.expires), each.panels ?? 0)),
    ],
  };
}

async function revoke(words, { options, values, side }) {
  if (words.length !== 1) throw new UsageError("Name one host: gallery host revoke <host> --grant <id> | --workspace <word> | --all.");
  const named = [values.has("--grant"), values.has("--workspace"), options.has("--all")].filter(Boolean).length;
  if (named !== 1) throw new UsageError("Say which grants: --grant <id>, --workspace <word> or --all (one of them): a revoke that names none revokes none.");
  const body = values.has("--grant") ? { grant: values.get("--grant") } : values.has("--workspace") ? { workspace: values.get("--workspace") } : { all: true };
  if (body.grant !== undefined && !GRANT_ID.test(body.grant)) throw new UsageError("--grant takes a grant's id (24 letters, digits, - and _: gallery host grants lists them).");
  if (body.workspace !== undefined && !isWorkspace(body.workspace)) throw new UsageError("--workspace takes the host's own word for it: 1 to 128 characters, no control character.");
  const host = hostNamed(await listed(side), words[0]);
  const done = await side.revoke(host.id, body);
  if (!done.ok) throw refused(done);
  return {
    data: { ok: true, host: host.id, grants: done.grants, closed: done.closed, server: side.served },
    text: () => [
      ...(side.served ? [] : [t("Gallery 没在运行：授权只在运行时有，没有可撤的")]),
      t("撤回了 {0} 个授权，关了它们的 {1} 个面板。", done.grants.length, done.closed.length),
    ],
  };
}

// What of the file's own bytes a supports request wants beyond its name and size (host-capabilities.mjs readsFor): a Gallery
// document's .html, a picture's pixels, a text's encoding, each from the head of the file alone.
async function factsOf(file, stat) {
  const name = path.basename(file);
  const facts = { name, size: stat.size };
  if (/\.html?$/i.test(name) && (await (await import("../server/html-detect.mjs")).headHint(file, { stat }))?.gallery) facts.format = "gallery-html";
  const wants = readsFor(name);
  if (!wants || stat.size === 0) return facts;
  const head = async (most) => {
    const handle = await fs.open(file, "r");
    try {
      const bytes = Buffer.alloc(Math.min(most, stat.size));
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
      return new Uint8Array(bytes.buffer, bytes.byteOffset, bytesRead);
    } finally {
      await handle.close();
    }
  };
  if (wants === "picture") {
    let size = imageSize(await head(HEAD_BYTES));
    if (size?.more) size = imageSize(await head(JPEG_MOST));
    if (size && !size.more) Object.assign(facts, { width: size.width, height: size.height });
    return facts;
  }
  const bytes = await head(HEAD_BYTES);
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) facts.encoding = "UTF-16";
  else {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: true });
    } catch {
      facts.encoding = "non-UTF-8";
    }
  }
  return facts;
}

async function supports(words, { values }) {
  if (words.length !== 1) throw new UsageError("Name one file: gallery host supports <file> [--provider snapshot|buffer|file].");
  const provider = values.get("--provider");
  if (provider !== undefined && !QUOTE_PROVIDERS.includes(provider)) throw new UsageError(`--provider is one of ${QUOTE_PROVIDERS.join(", ")}.`);
  const file = path.resolve(String(words[0]).trim().replace(/^"(.*)"$/, "$1"));
  const stat = await fs.stat(file).catch(() => null);
  if (!stat) throw said("missing", () => t("找不到文件 {0}", file));
  if (!stat.isFile()) throw said("shape", () => t("{0} 不是文件", file));
  const asked = { ...(await factsOf(file, stat)), ...(provider ? { provider } : {}), lang: fileLanguage() };
  const answer = supportsAnswer(asked);
  if (!answer.ok) throw said("shape", () => t("没有成功：{0}", answer.problem));
  const shown = { ok: true, file, ...Object.fromEntries(Object.entries(answer).filter(([key]) => key !== "ok")) };
  return {
    data: shown,
    text: () => [
      t("{0}（{1}）：{2}", answer.name, sizeText(answer.size), answer.label ?? t("Gallery 没有这种文件的格式")),
      ...Object.entries(answer.answers).flatMap(([source, one]) => [
        t("来源 {0}：", source),
        ...Object.entries(one.actions).map(([action, value]) => `  ${action.padEnd(9)}${value === true ? t("可以") : t("不行（{0}）：{1}{2}", value.no, value.words, value.actions.length ? t("；改做：{0}", value.actions.join(", ")) : "")}`),
        `  ${t("视图 {0}；定位 {1}；引用 {2}", listOf(one.views), listOf(one.by.locate), listOf(one.by.quote))}`,
        ...one.limits.map((limit) => `  ${t("受限：{0} 的 {1} 视图，{2}：{3}", limit.action, limit.view, limit.no, limit.words)}`),
      ]),
    ],
  };
}

const DO = { add, list, remove, grants, revoke, supports };
// The options each takes, besides --json.
const OWN = { add: ["--key-file"], revoke: ["--grant", "--workspace", "--all"], supports: ["--provider"] };

// A grant's id is base64url, so it may start with "-" and a letter (-Ab…): which a command line reads as an option of its own, and
// `revoke --grant -Ab…` is "--grant takes a value". So the argument after --grant, --workspace or --key-file is its value unless it
// starts with "--" (one that does is written --grant=<value>).
const valued = (argv) => {
  const out = [];
  for (let at = 0; at < argv.length; at++) {
    const takes = ["--grant", "--workspace", "--key-file"].includes(argv[at]) && at + 1 < argv.length && !argv[at + 1].startsWith("--");
    out.push(takes ? `${argv[at]}=${argv[++at]}` : argv[at]);
  }
  return out;
};

export async function run(argv) {
  const { positional, options, values } = commandArguments({ options: ["--json", "--all"], values: ["--key-file", "--grant", "--workspace", "--provider"], argv: valued(argv) });
  const [action, ...words] = positional;
  if (!ACTIONS.includes(action)) throw new UsageError(action ? `No such host command: ${action} (${ACTIONS.join(", ")}).` : `Say what to do: ${SYNOPSIS}.`);
  for (const given of [...options, ...values.keys()]) if (given !== "--json" && !OWN[action]?.includes(given)) throw new UsageError(`${given} is not gallery host ${action}'s.`);
  const json = options.has("--json");
  const language = fileLanguage();
  try {
    const done = await DO[action](words, { options, values, side: action === "supports" ? null : await connect() });
    if (json) console.log(JSON.stringify(done.data, null, 2));
    else for (const line of inLanguage(language, done.text)) console.log(line);
  } catch (error) {
    if (!(error instanceof Said)) throw error;
    const message = inLanguage(language, error.say);
    if (json) console.log(JSON.stringify({ ok: false, reason: error.reason, message }, null, 2));
    else console.error(`问题：${message}。`);
    process.exitCode = 1;
  }
}
