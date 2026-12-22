import { CALLOUT_KINDS } from "./components/callout.mjs";
import { CALLOUT_TYPES } from "./components/markdown.mjs";
import { COLOR_NAMES } from "./colors.mjs";
import { iconKind, oneEmoji } from "./emoji/icon-value.mjs";
import { preference, setPreference } from "./preferences.mjs";

// The reader's defaults for new blocks (0.5.2's notes 6.3, the user's: 提示块「最近一次选中的类型，包含「无类型」」, 高亮块「背景色、
// 图标或明确的「无图标」…仅在新建且尚未输入正文时，记住用户主动做出的调整」, 代码块「是否显示标题，初始值为开启」), kept as preferences
// (src/shared/preferences.mjs: newCallout, newHighlightColor, newHighlightIcon, newCodeTitle, and rememberNewBlocks, 自动记忆新建偏好),
// which 设置 › 组件列表 › 内置块 shows and sets (the workbench's ComponentSettings.tsx) and a page reads as it makes a block
// (src/editor/page/new-blocks.mjs, components/code/page.mjs). What is kept is what the reader picked; what a new block takes is
// that, turned into what the place it is made in has:
//   - a callout of a Gallery document or a plain Markdown page: one of GitHub's five, or none (an Obsidian vault's type
//     picked there, `bug`, is none here);
//   - an Obsidian vault's callout: the type kept where Obsidian knows it (its thirteen, their aliases: GitHub's `important` and
//     `caution` are Obsidian's tip and warning), else `note` (none, which a vault has not, is a note: Obsidian's default);
//   - a highlight block: its color where the page writes one (a vault's writes none); its icon where the page writes it, an icon
//     of the 图标 tab on a Markdown page (an emoji alone there, `> [!highlight] 💡`) 💡.

/** The preferences a new block reads, with what each is (their defaults: src/shared/preferences.mjs PREFERENCES). */
export const NEW_BLOCK_PREFERENCES = ["rememberNewBlocks", "newCallout", "newHighlightColor", "newHighlightIcon", "newCodeTitle"];

/** The icon a highlight block opens with where the reader set none of their own, and where the page writes no icon of theirs. */
export const HIGHLIGHT_ICON = "💡";

// Every word an Obsidian vault reads as a callout type of its own (its thirteen and their aliases).
const OBSIDIAN_WORDS = new Set(CALLOUT_TYPES.flat());

/** Whether `type` is a type the reader may keep for a new callout: "" (none), one of GitHub's five, or one of an Obsidian vault's. */
export const keptCalloutType = (type) => typeof type === "string" && (type === "" || CALLOUT_KINDS.includes(type) || OBSIDIAN_WORDS.has(type));

/**
 * The type a new callout takes (`stored`: the reader's, newCallout): `where` "obsidian", an Obsidian vault's callout (data-md-callout),
 * the word Obsidian knows, else "note"; anywhere else, a Gallery document's or a plain Markdown page's (data-callout), one of
 * GitHub's five, else "" (none: Gallery's fill).
 */
export function newCalloutType(where, stored = preference("newCallout")) {
  const type = keptCalloutType(stored) ? stored : "";
  if (where === "obsidian") return OBSIDIAN_WORDS.has(type) ? type : "note";
  return CALLOUT_KINDS.includes(type) ? type : "";
}

/** Whether an icon may be kept as a new highlight block's: none (""), an emoji or an icon of the 图标 tab (a picture is its document's). */
export const keptIcon = (value) => value === "" || ["emoji", "glyph"].includes(iconKind(value));

/**
 * What a new highlight block opens with: { color (one of the nine, or null), icon (its value, or null for none) }. `colors`: the page
 * writes a highlight block's background (a vault's does not); `pictures`: it writes an icon of the 图标 tab (a Markdown page writes
 * one emoji alone: another icon is `fallback` there, 💡). `stored`: the reader's (newHighlightColor, newHighlightIcon).
 */
export function newHighlightLook({ colors = true, pictures = true, fallback = HIGHLIGHT_ICON } = {}, stored = { color: preference("newHighlightColor"), icon: preference("newHighlightIcon") }) {
  const color = colors && COLOR_NAMES.includes(stored.color) ? stored.color : null;
  const kept = typeof stored.icon === "string" && keptIcon(stored.icon) ? stored.icon : fallback;
  const icon = kept === "" ? null : pictures || oneEmoji(kept) ? kept : fallback;
  return { color, icon };
}

/**
 * Keep `value` as preference `name` because of what the reader did on a page (a callout's 类型 picked, a new highlight block's
 * color or icon changed): only while 自动记忆新建偏好 is on. Whether it was kept. 设置 sets them with setPreference, on or off.
 */
export function rememberNewBlock(name, value) {
  // (A code block's title row and the switch itself: 设置 alone.)
  if (!["newCallout", "newHighlightColor", "newHighlightIcon"].includes(name) || !preference("rememberNewBlocks")) return false;
  if (name === "newCallout" && !keptCalloutType(value)) return false;
  if (name === "newHighlightColor" && value !== "" && !COLOR_NAMES.includes(value)) return false;
  if (name === "newHighlightIcon" && !keptIcon(value)) return false;
  setPreference(name, value);
  return true;
}
