// The settings the browser (or the desktop app's window) keeps for itself, by the words gallery settings names them with (src/cli/settings.mjs;
// docs/workbench.md "Settings for an Agent"): the page of 设置 each is on, its name there, and the words it takes. The command asks the
// running server, the server the windows open (src/server/window-settings.mjs), and each window sets its own by the very functions 设置's
// controls call (src/workbench/app/features/preferences/windowSettings.ts). Pure: the command, the server and the page read it.

const SWITCH = ["on", "off"];
/** { <key>: { page, label, takes: [words] | px: [least, most], unit? } }: the words as the command writes them, the default first. */
export const WINDOW_SETTINGS = {
  theme: { page: "外观", label: "主题", takes: ["system", "light", "dark"] },
  density: { page: "外观", label: "列表密度", takes: ["regular", "compact", "roomy"] },
  "sidebar-width": { page: "外观", label: "侧栏宽度", px: [216, 480] },
  motion: { page: "外观", label: "减少动态效果", takes: SWITCH },
  "outline-collapsed": { page: "阅读与预览", label: "收起目录", takes: SWITCH },
  "outline-width": { page: "阅读与预览", label: "目录宽度", px: [160, 360] },
  backdrop: { page: "阅读与预览", label: "图片背景", takes: ["checker", "white", "black"] },
  language: { page: "常规", label: "界面语言", takes: ["zh", "en"] },
  "quiet-notices": { page: "常规", label: "减少通知", takes: SWITCH },
  "edit-frame": { page: "编辑与变更", label: "显示编辑框", takes: SWITCH },
  "show-changes": { page: "编辑与变更", label: "显示变更", takes: SWITCH },
  "show-added": { page: "编辑与变更", label: "标出新增内容", takes: SWITCH },
  "show-removed": { page: "编辑与变更", label: "标出删除内容", takes: SWITCH },
  "history-changes": { page: "编辑与变更", label: "历史版本对比", takes: SWITCH },
  "remember-blocks": { page: "组件列表", label: "自动记忆新建偏好", takes: SWITCH },
  "trash-limit": { page: "回收区", label: "单项保留上限", takes: ["100", "10", "0"], unit: "MB" },
};

/** What setting `key` takes, as a line says it. */
export function windowTakes(key) {
  const { takes, px, unit } = WINDOW_SETTINGS[key];
  return takes ? `${takes.join(", ")}${unit ? ` (${unit})` : ""}` : `${px[0]} to ${px[1]} (px)`;
}

/** Whether setting `key` takes `word`. */
export function windowTaken(key, word) {
  if (!Object.hasOwn(WINDOW_SETTINGS, key) || typeof word !== "string") return false;
  const { takes, px } = WINDOW_SETTINGS[key];
  return takes ? takes.includes(word) : /^\d{1,4}$/.test(word) && Number(word) >= px[0] && Number(word) <= px[1];
}

/** `set` ({ <key>: <word> }) where every key and word is one of the table's, else null. */
export const windowSet = (set) => (set && typeof set === "object" && !Array.isArray(set) && Object.entries(set).every(([key, word]) => windowTaken(key, word)) ? { ...set } : null);

/** What a window says its settings are ({ <key>: <word> }), what the table does not know left out. */
export const windowValues = (values) => Object.fromEntries(Object.entries(values && typeof values === "object" ? values : {}).filter(([key, word]) => windowTaken(key, word)));
