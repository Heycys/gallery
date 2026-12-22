import { CALLOUT_KIND, calloutKindOf, calloutNested } from "../../../shared/components/callout.mjs";
import { ALERT_LOOKS, alertIcon } from "../../../shared/markdown-looks.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { rememberCallout } from "../../page/new-blocks.mjs";
import { CALLOUT_ICON } from "../icons.mjs";

// 提示块 on the page: its block menu's 类型 (0.5.2's notes 6.2, the user's: "只有提示块提供「类型」…无类型的提示块保留
// Gallery 原有的矩形填充样式。切回「无类型」后仍是提示块，仍可再次选类型"): 无类型 first (Gallery's fill and line), then
// GitHub's five as github.com names and draws them (Note, Tip, Important, Warning, Caution, each its Octicon in its color),
// the current one ticked. A type picked is the block's data-callout changed (the editor's look(): one undo step, the same
// element, its blocks as they were), which a Markdown file writes as the word in its `[!WARNING]` line (src/formats/markdown/
// put.mjs). Where GitHub reads no alert (`calloutNested`: in a list item, a quote, another callout or a highlight block, a
// footnote's definition) it offers 无类型 alone
// (and the type it has, ticked, so that it can be taken away): a Markdown file writes one of a type there as one of none.
// A type picked, the one it has too, is the next new callout's while 自动记忆新建偏好 is on (0.5.2's notes 6.3: "用户主动选择类型后更新",
// 无类型 among them: ../../page/new-blocks.mjs rememberCallout).

/** The callout's page object: its block menu's 类型. */
export function create({ look }) {
  // A callout's type set (null: none), one undo step; picked, it is the reader's for a new one (the one it has picked again too).
  const setType = (target, type) => {
    rememberCallout(type);
    return calloutKindOf(target) !== type ? look?.(target, { attributes: { [CALLOUT_KIND]: type } }) : undefined;
  };
  return {
    menuItems(target) {
      if (!look || !target?.classList?.contains("doc-callout")) return [];
      const type = calloutKindOf(target);
      const nested = calloutNested(target);
      const rows = () => [
        { label: t("无类型"), icon: CALLOUT_ICON, current: type === null, run: () => setType(target, null) },
        ...ALERT_LOOKS.filter(([name]) => !nested || name === type)
          .map(([name, label]) => ({ label, icon: alertIcon(name), current: name === type, run: () => setType(target, name) })),
      ];
      return [{ label: t("类型"), icon: type ? alertIcon(type) : CALLOUT_ICON, submenu: rows }];
    },
  };
}
