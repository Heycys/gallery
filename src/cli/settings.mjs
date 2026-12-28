import { UNWRITABLE_CODES, UNWRITABLE_SAID } from "../server/file-mount.mjs";
import { sharedFileRegistry } from "../server/file-registry.mjs";
import { createDocumentStates } from "../server/document-states.mjs";
import { fullLook } from "../shared/document-look.mjs";
import { NATIVE_THEME, iconThemeList } from "../shared/icon-themes.mjs";
import { JSON_LEVEL_MOST, jsonLevelOf } from "../shared/json-level.mjs";
import { findPreviewServer } from "../shared/preview-server.mjs";
import { RECENT_MOST, goodLimit, readRecent, setRecent } from "../shared/recent-files.mjs";
import { startup } from "../shared/startup.mjs";
import { WINDOW_SETTINGS, windowTaken, windowTakes } from "../shared/window-settings.mjs";
import { TEXT_STEP_LEAST, TEXT_STEP_MOST, textLookOf, textStepOf } from "../shared/text-size.mjs";
import { jsonLook, textLook, workspaceLook, writeGlobalJsonLook, writeGlobalLook, writeGlobalTextLook } from "../shared/workspace-look.mjs";
import { appCommand } from "./app-command.mjs";
import { UsageError, commandArguments, onOff, settingPairs } from "./arguments.mjs";
import { olderFor } from "./older-server.mjs";
import { LOOK_OPTIONS, lookWord, takes, takesSaid, valueOf } from "./set.mjs";

// gallery settings [<key>=<value>…] [--json] (./usage.mjs; docs/workbench.md "Settings for an Agent"): the interface's settings that
// Gallery keeps on this computer, listed with what each is, its value and what it takes, or set, for an Agent the user asks. Each is
// kept where the interface keeps it and set by the same function: the default look of every document, of the text and source views
// and of a JSON's tree (appearance.json: a running server watches it and tells the open pages), the sidebar's 临时文件 (recent.json,
// through the running server when there is one), the file icons and the start at login (their own commands' code). What a browser
// or the desktop app's window keeps for itself (../shared/window-settings.mjs: theme, density, language…) is asked of the windows open,
// through the running server (../server/window-settings.mjs): none open, nothing is changed and its place in 设置 is said. The few left
// (IN_BROWSER) are the user's own there. What has a command of its own is named (ELSEWHERE). What is the user's alone to decide (允许联网 of a page, a folder, a block; the default
// program of a file) is not here.

const px = (basis, step) => textLookOf(step, basis, basis).px;
const TEXT_SIZES = Object.fromEntries(["mono", "sans"].flatMap((basis) => Array.from({ length: TEXT_STEP_MOST - TEXT_STEP_LEAST + 1 }, (_, at) => [String(px(basis, TEXT_STEP_LEAST + at)), { size: TEXT_STEP_LEAST + at, basis }])));
const loose = () => sharedFileRegistry({ states: createDocumentStates() }).records(null);

// The sidebar's 临时文件 changed: through the running server (its sidebar follows at once), else here by the same function.
async function recentSet(change) {
  const server = await findPreviewServer();
  const answer = server ? await appCommand(server, change, "recent-files") : null;
  if (answer && !answer.ok) throw Object.assign(new Error(answer.message ?? answer.reason), { said: true });
  if (!answer) await setRecent(change, { loose });
}

const look = (option, label) => {
  const field = LOOK_OPTIONS[option];
  return {
    key: option.slice(2), label, group: "look", takes: takesSaid(option),
    value: () => lookWord(field, fullLook(workspaceLook())[field]),
    read: (word) => (takes(option, word) ? { [field]: valueOf(option, word) } : undefined),
  };
};

/** The settings: { key, label (the interface's name), group, takes (what it may be), value() (now, as it is written), read(word) (what set takes, undefined for a word it does not take), set(read) }. Those of the look are written together. */
export const SETTINGS = [
  look("--font", "字体"),
  look("--size", "字体大小"),
  look("--spacing", "正文间距"),
  look("--width", "正文宽度"),
  look("--full", "全宽"),
  look("--wide-tables", "宽表格"),
  look("--wide-databases", "宽多维表格"),
  {
    key: "text-size", label: "文本、代码和源码视图的字体大小", group: "views", takes: `default, or px: ${px("mono", TEXT_STEP_LEAST)} to ${px("mono", TEXT_STEP_MOST)}`,
    value: () => {
      const { size, basis } = textLook();
      return basis ? String(px(basis, size)) : size ? `${px("mono", size)} (.txt: ${px("sans", size)})` : "default";
    },
    read: (word) => (word === "default" ? { size: 0 } : TEXT_SIZES[word] ?? (textStepOf(word) === null ? undefined : TEXT_SIZES[word])),
    set: writeGlobalTextLook,
  },
  {
    key: "json-level", label: "JSON 的展开层级", group: "views", takes: `1 to ${JSON_LEVEL_MOST}, or all`,
    value: () => String(jsonLook().level),
    read: (word) => (jsonLevelOf(word) === null ? undefined : { level: jsonLevelOf(word) }),
    set: writeGlobalJsonLook,
  },
  {
    key: "recent", label: "侧栏的「临时文件」显示不显示", group: "sidebar", takes: "on, off",
    value: () => (readRecent({ loose }).hidden ? "off" : "on"),
    read: (word) => ({ hidden: !onOff("recent", word) }),
    set: recentSet,
  },
  {
    key: "recent-limit", label: "「临时文件」最多列几个", group: "sidebar", takes: `1 to ${RECENT_MOST}`,
    value: () => String(readRecent({ loose }).limit),
    read: (word) => (/^\d+$/.test(word) && goodLimit(Number(word)) ? { limit: Number(word) } : undefined),
    set: recentSet,
  },
  {
    key: "file-icons", label: "文件图标", group: "sidebar", takes: "a theme of gallery icon-theme list; import one: gallery icon-theme import <file.vsix>",
    value: () => iconThemeList().current ?? NATIVE_THEME,
    read: (word) => word || undefined,
    set: async (theme) => (await import("./icon-theme.mjs")).run(["use", theme]), // says itself what is in use now
  },
  {
    key: "startup", label: "开机自启动", group: "system", takes: "on, off",
    value: async () => {
      const { enabled, available } = await startup().status();
      return `${enabled ? "on" : "off"}${available ? "" : " (not available here)"}`;
    },
    read: (word) => ({ on: onOff("startup", word) }),
    set: async ({ on }) => {
      try {
        await startup().set(on);
      } catch (error) {
        throw Object.assign(error, { said: true });
      }
    },
  },
];
const GROUPS = {
  look: "每篇文档默认的字体与布局（文档自己选过的不变：gallery set <文件>）",
  views: "看文件时的默认显示（所有文件一起变）",
  sidebar: "侧栏",
  system: "系统",
};
/** What has a command of its own. */
export const ELSEWHERE = [
  ["一篇文档的字体与布局、标题、图标", "gallery set <file> --font …"],
  ["一个文件夹的设置（显示的格式、远程图片、排除的路径）", "gallery folder settings <folder>"],
  ["写作偏好", "gallery preferences list --all | on|off <name> | order <name>..."],
  ["组件列表（块包、文档菜单里的块、块的联网）", "gallery block pack|menu|net …"],
  ["扩展和它们自己的设置", "gallery extension list | enable|disable <id> | settings <id>"],
  ["自定义表情", "gallery emoji list | add <name> <image>"],
  ["更新", "gallery update --check"],
];
/** What no command sets, the user's own in 设置: its page there, the names there, each by the word a command line names it with. */
export const IN_BROWSER = [
  ["组件列表", { "new-blocks": "新建块的默认样式" }],
  ["文件关联", { "opened-files": "从资源管理器（访达）打开的文件", "default-apps": "默认应用" }], // the desktop app's window's own, and the system's
];

async function listed() {
  return Promise.all(SETTINGS.map(async ({ key, label, group, takes: may, value }) => ({ key, value: await value(), takes: may, label, group })));
}

// The windows open asked ({}), or told to set `set`: { windows: [{ app, values }] (none where no server runs or none is open), older (the
// running server knows nothing of its windows: olderFor's sentence, whatever windows are open) }.
async function windowsAsked(set) {
  const server = await findPreviewServer();
  const older = olderFor(server, "window-settings");
  const answer = server && !older ? await appCommand(server, { set }, "window-settings") : null;
  return { windows: answer?.ok ? answer.windows : [], older };
}
const APPS = { desktop: "桌面版", browser: "浏览器" };
// A window setting as the windows have it: its word, or each app's where they differ; null with none open.
function windowValue(key, windows) {
  const words = [...new Set(windows.map(({ values }) => values[key]))];
  return words.length > 1 ? windows.map(({ app, values }) => `${values[key]}（${APPS[app]}）`).join("、") : words[0] ?? null;
}

export async function run(argv) {
  const { positional, options } = commandArguments({ options: ["--json"], argv });
  const keys = [...SETTINGS.map((each) => each.key), ...Object.keys(WINDOW_SETTINGS)].join(", ");
  const asked = settingPairs(positional, keys).map(({ key, op, value }) => {
    const setting = SETTINGS.find((each) => each.key === key);
    const [page, names] = setting ? [] : IN_BROWSER.find(([, each]) => Object.hasOwn(each, key)) ?? [];
    if (page) return { elsewhere: `${names[key]}要用户自己改：设置 › ${page}` };
    if (!setting && !op && Object.hasOwn(WINDOW_SETTINGS, key)) {
      if (!windowTaken(key, value)) throw new UsageError(`${key} takes ${windowTakes(key)}, not "${value}".`);
      return { inWindow: key, value };
    }
    if (!setting) throw new UsageError(`No setting "${key}": ${keys}. The others are named by gallery settings, with their command or their place in 设置.`);
    const read = op ? undefined : setting.read(value);
    if (read === undefined) throw new UsageError(`${key} takes ${setting.takes}, not "${value}".`);
    return { setting, read };
  });
  const elsewhere = asked.filter((each) => each.elsewhere);
  if (elsewhere.length) {
    for (const each of elsewhere) console.error(`问题：${each.elsewhere}。`);
    if (asked.length > elsewhere.length) console.error("问题：这次什么也没改：去掉上面这几项再运行一次。");
    process.exitCode = 1;
    return;
  }
  // Those a window keeps first: with none open nothing at all is changed.
  const inWindows = Object.fromEntries(asked.filter((each) => each.inWindow).map(({ inWindow, value }) => [inWindow, value]));
  let windows = [];
  let older = null;
  if (Object.keys(inWindows).length) {
    ({ windows, older } = await windowsAsked(inWindows));
    if (older) {
      console.error(`问题：没有改：${older}。`);
      process.exitCode = 1;
      return;
    }
    if (!windows.length) {
      const places = Object.keys(inWindows).map((key) => `设置 › ${WINDOW_SETTINGS[key].page} › ${WINDOW_SETTINGS[key].label}`).join("、");
      console.error(`问题：没有改：${places}存在用户的浏览器或桌面版窗口里，现在没有开着的 Gallery 窗口。`);
      console.error("下一步：先运行 gallery open，它在浏览器里打开一个窗口；等几秒让窗口显示出来，再运行一次这条命令。改到的只有开着的窗口（浏览器和桌面版各存各的）：用户用的是桌面版，就请他打开桌面版再运行。gallery open 说没打开，或者再运行还是没有窗口，才请用户打开 Gallery，或者自己在那里改。");
      process.exitCode = 1;
      return;
    }
  }
  try {
    const looks = asked.filter(({ setting }) => setting?.group === "look");
    if (looks.length) await writeGlobalLook({ ...workspaceLook(), ...Object.assign({}, ...looks.map(({ read }) => read)) });
    for (const { setting, read } of asked) if (setting && setting.group !== "look") await setting.set(read);
  } catch (error) {
    if (!error.said && !UNWRITABLE_CODES.includes(error.code)) throw error;
    console.error(`问题：${error.said ? error.message : UNWRITABLE_SAID(error.code)}`);
    process.exitCode = 1;
    return;
  }
  const settings = await listed();
  if (!asked.length) ({ windows, older } = await windowsAsked({}));
  const own = Object.entries(WINDOW_SETTINGS).map(([key, { page, label }]) => ({ key, value: windowValue(key, windows), takes: windowTakes(key), label, group: "window", page }));
  if (options.has("--json")) {
    return void console.log(JSON.stringify({ settings: [...settings, ...own], windows: windows.map(({ app }) => app), elsewhere: ELSEWHERE.map(([what, command]) => ({ what, command })), browserOnly: IN_BROWSER.map(([page, names]) => ({ page, names: Object.values(names) })) }, null, 2));
  }
  if (asked.length) {
    for (const { inWindow } of asked) if (inWindow) console.log(`改好了：${inWindow}=${windowValue(inWindow, windows)}（${WINDOW_SETTINGS[inWindow].label}，在${[...new Set(windows.map(({ app }) => APPS[app]))].join("和")}里）`);
    for (const { setting } of asked) if (setting && setting.key !== "file-icons") console.log(`改好了：${setting.key}=${settings.find((each) => each.key === setting.key).value}（${setting.label}）`);
    return;
  }
  console.log("界面的设置（改：gallery settings <key>=<value>…，开着的页面马上跟着变）：");
  for (const [group, title] of Object.entries(GROUPS)) {
    console.log(`${title}：`);
    for (const each of settings.filter((one) => one.group === group)) console.log(`  ${each.key}=${each.value}  ${each.label}（${each.takes}）`);
  }
  console.log("有自己的命令：");
  for (const [what, command] of ELSEWHERE) console.log(`  ${what}：${command}`);
  console.log(`存在浏览器或桌面版窗口里的（同样改，要有一个 Gallery 窗口开着${windows.length ? "" : older ? `；不知道现在的值：${older}` : "，现在没有，所以不知道现在的值：先运行 gallery open，等几秒"}）：`);
  for (const each of own) console.log(`  ${each.key}${each.value === null ? "" : `=${each.value}`}  ${each.label}（${each.takes}）`);
  console.log("只有用户自己能改的，告诉他在 设置 里的位置：");
  for (const [page, names] of IN_BROWSER) console.log(`  ${page} › ${Object.values(names).join("、")}`);
}
