// How GitHub draws its alerts and Obsidian its callouts (a way of writing tied to another platform is drawn as that
// platform draws it), for the editor's menus (the block menu's 类型, the "/" menu's 提示块):
// each type's name, color and icon as the platform has it. The kit's markdown.css draws the blocks themselves with
// the same icons (as masks) and colors. Checked against the platforms on 2026-12-06:
//   - GitHub: the HTML api.github.com/markdown gives (the Octicons info, light-bulb, report, alert and stop, 16px,
//     MIT, © GitHub), the colors of Primer's tokens as github-markdown-css 5.9.0 has them (fgColor-accent, -success,
//     -done, -attention, -danger; light and dark);
//   - Obsidian: its help's "Callouts" (the types and their aliases) and the app.css publish.obsidian.md serves (each
//     type's color, --color-blue and the like, light and dark; its Lucide icon, ISC: lucide-static 0.469.0's paths, but
//     flame and list, which Lucide has drawn anew since, as Lucide draws them now: the drawings Obsidian 1.14.5 shows,
//     checked 2026-12-16 against the icons of its reading view, its callouts' and its panes').

/** GitHub's alert types: [type, the name its title shows, [light, dark] color, its Octicon's path (16 × 16)]. */
export const ALERT_LOOKS = [
  ["note", "Note", ["#0969da", "#4493f8"], "M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"],
  ["tip", "Tip", ["#1a7f37", "#3fb950"], "M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z"],
  ["important", "Important", ["#8250df", "#ab7df8"], "M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"],
  ["warning", "Warning", ["#9a6700", "#d29922"], "M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"],
  ["caution", "Caution", ["#d1242f", "#f85149"], "M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"],
];

// Obsidian's colors (app.css: --color-red and the rest, light and dark; a quote's #9e9e9e both).
const OBSIDIAN = {
  red: ["#e93147", "#fb464c"], orange: ["#ec7500", "#e9973f"], green: ["#08b94e", "#44cf6e"], cyan: ["#00bfbc", "#53dfdd"],
  blue: ["#086ddd", "#027aff"], purple: ["#7852ee", "#a882ff"], gray: ["#9e9e9e", "#9e9e9e"],
};
// Lucide's icons (24 × 24, a 2-unit line, round caps and joins), as Obsidian's callouts use them.
const LUCIDE = {
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  clipboard: '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  circleCheck: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  flame: '<path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  triangle: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  bug: '<path d="m8 2 1.88 1.88"/><path d="M14.12 3.88 16 2"/><path d="M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"/><path d="M12 20v-9"/><path d="M6.53 9C4.6 8.8 3 7.1 3 5"/><path d="M6 13H2"/><path d="M3 21c0-2.1 1.7-3.9 3.8-4"/><path d="M20.97 5c0 2.1-1.6 3.8-3.5 4"/><path d="M22 13h-4"/><path d="M17.2 17c2.1.1 3.8 1.9 3.8 4"/>',
  list: '<path d="M3 5h.01"/><path d="M3 12h.01"/><path d="M3 19h.01"/><path d="M8 5h13"/><path d="M8 12h13"/><path d="M8 19h13"/>',
  quote: '<path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/><path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
};

/** Obsidian's callout types: [type, its aliases, [light, dark] color, its Lucide icon's markup (24 × 24)]. Any other type is a note. */
export const CALLOUT_LOOKS = [
  ["note", [], OBSIDIAN.blue, LUCIDE.pencil],
  ["abstract", ["summary", "tldr"], OBSIDIAN.cyan, LUCIDE.clipboard],
  ["info", [], OBSIDIAN.blue, LUCIDE.info],
  ["todo", [], OBSIDIAN.blue, LUCIDE.circleCheck],
  ["tip", ["hint", "important"], OBSIDIAN.cyan, LUCIDE.flame],
  ["success", ["check", "done"], OBSIDIAN.green, LUCIDE.check],
  ["question", ["help", "faq"], OBSIDIAN.orange, LUCIDE.help],
  ["warning", ["caution", "attention"], OBSIDIAN.orange, LUCIDE.triangle],
  ["failure", ["fail", "missing"], OBSIDIAN.red, LUCIDE.x],
  ["danger", ["error"], OBSIDIAN.red, LUCIDE.zap],
  ["bug", [], OBSIDIAN.red, LUCIDE.bug],
  ["example", [], OBSIDIAN.purple, LUCIDE.list],
  ["quote", ["cite"], OBSIDIAN.gray, LUCIDE.quote],
];
export const CALLOUT_CHEVRON = LUCIDE.chevron;

/**
 * The types the block menu's 类型 offers a callout with a title outside a vault (`> [!info] 标题`), in its order: GitHub's five,
 * then Obsidian's others.
 */
export const TITLED_TYPES = [...ALERT_LOOKS.map(([name]) => name), ...CALLOUT_LOOKS.map(([name]) => name).filter((name) => !ALERT_LOOKS.some(([alert]) => alert === name))];

/** The look of an Obsidian callout of `type` (an alias its type's, any other a note's): [type, aliases, colors, icon]. */
export const calloutLook = (type) => CALLOUT_LOOKS.find(([name, aliases]) => name === type || aliases.includes(type)) ?? CALLOUT_LOOKS[0];

/** An alert's or a callout's icon for a menu row: its platform's drawing in its color (light-dark: the page's scheme). */
export const alertIcon = (type) => {
  const [, , [light, dark], path] = ALERT_LOOKS.find(([name]) => name === type) ?? ALERT_LOOKS[0];
  return `<svg viewBox="0 0 16 16" width="16" height="16" style="color: light-dark(${light}, ${dark})" aria-hidden="true"><path fill="currentColor" stroke="none" d="${path}"/></svg>`;
};
export const calloutIcon = (type) => {
  const [, , [light, dark], markup] = calloutLook(type);
  return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: light-dark(${light}, ${dark})" aria-hidden="true">${markup}</svg>`;
};
/**
 * The type a callout with a title of `type` is drawn as outside a vault, one of TITLED_TYPES: GitHub's five as GitHub draws them (Obsidian
 * has `important` a tip and `caution` a warning), an alias its type's, any other name a note's (`[!注意]`).
 */
export const titledType = (type) => (ALERT_LOOKS.some(([name]) => name === type) ? type : calloutLook(type)[0]);
/** Its icon for a menu row, GitHub's or Obsidian's as the kit draws it there. */
export const titledIcon = (type) => (ALERT_LOOKS.some(([name]) => name === titledType(type)) ? alertIcon : calloutIcon)(titledType(type));
