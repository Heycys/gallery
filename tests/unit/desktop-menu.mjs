import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

// The desktop app's menu (desktop/main/menu.cjs menuTemplate, which needs no Electron; docs/desktop.md "The menu"), the window's
// document tabs' part of it most (workbench.md "Document tabs"): which items are on and which keys they hold with one tab and with
// two or more, the split view's five (SV5, workbench.md "Split view, the entries"; 向右分屏… on whenever the page listens, the other four only while
// the window is split, Ctrl/⌘+Shift+\ told from the sidebar's Ctrl/⌘+\), where 返回 and 前进 stand (视图's first two: the window has no buttons for them), and that on Windows, where the app takes the menu's keys itself (rules.cjs menuKeys and acceleratorMatches, titlebar.cjs
// follow), each key presses the item the macOS menu has it on. The window itself, with Electron, is desktop/tests/window.mjs's.

const require = createRequire(import.meta.url);
const { menuTemplate, PAGE_COMMANDS, TAB_KEYS, SPLIT_KEYS } = require("../../desktop/main/menu.cjs");
const rules = require("../../desktop/main/rules.cjs");
const { WORDS } = require("../../desktop/main/words.cjs");

const TAB_COMMANDS = ["close-tab", "next-tab", "prev-tab"];
for (const command of ["new-tab", "reopen-tab", "quick-open", ...TAB_COMMANDS]) assert.ok(PAGE_COMMANDS.includes(command), `${command} is a command the page may listen for`);
const SPLIT_COMMANDS = ["swap-split", "close-split", "focus-left", "focus-right"];
for (const command of ["split-right", ...SPLIT_COMMANDS]) assert.ok(PAGE_COMMANDS.includes(command), `${command} is a command the page may listen for`);
assert.deepEqual(PAGE_COMMANDS.slice(0, 10), ["new-document", "add-folder", "check-updates", "go-back", "go-forward", "new-tab", "close-tab", "next-tab", "prev-tab", "quick-open"], "the commands before stay as they were, in order");
assert.deepEqual(PAGE_COMMANDS.slice(0, 5), ["new-document", "add-folder", "check-updates", "go-back", "go-forward"], "the commands before stay as they were");

// The template as Electron's Menu has it (what menuKeys walks): an item with a submenu is a submenu of { items }, an item is on unless
// it says it is not, a role's key is Electron's own when it names none.
const asMenu = (template) => ({
  items: template.map((item) => (item.submenu
    ? { ...item, type: "submenu", submenu: asMenu(item.submenu) }
    : { type: "normal", enabled: true, visible: true, ...item })),
});
const pressed = [];
const actions = { command: (name) => pressed.push(name), startServer() {}, quitAndStop() {}, openExternal() {}, openFile() {}, installCommand() {} };
// The menu of a window whose page listens for every command but the tabs' (one tab), or for them too (two or more).
const menuOf = (platform, tabbed, words = WORDS.zh) => asMenu(menuTemplate({
  platform, packaged: true, words, actions,
  listens: (command) => (TAB_COMMANDS.includes(command) ? tabbed : PAGE_COMMANDS.includes(command)),
}));
const every = (menu) => menu.items.flatMap((item) => (item.submenu ? every(item.submenu) : [item]));
const byId = (menu, id) => every(menu).filter((item) => item.id === id);
const closes = (menu) => every(menu).filter((item) => item.role === "close");
const keyOf = (item) => item.accelerator || rules.ROLE_KEYS[item.role] || null;
// The item a key presses on Windows (titlebar.cjs follow: the first item of menuKeys whose key it is), and whether it is on.
const down = (key, extra = {}) => ({ type: "keyDown", key, control: false, shift: false, alt: false, meta: false, ...extra });
const hit = (menu, input, platform = "win32") => {
  const found = rules.menuKeys(menu).find(({ accelerator }) => rules.acceleratorMatches(accelerator, input, platform));
  return found ? { name: found.item.id || found.item.role, on: found.item.enabled !== false } : null;
};
// A key as one word whatever it is written as (CmdOrCtrl+W and CommandOrControl+W alike), on a platform.
const plainKey = (accelerator, platform) => accelerator.split(/\+(?!$)/).map((part) => {
  const name = part.toLowerCase();
  if (name === "cmdorctrl" || name === "commandorcontrol") return platform === "darwin" ? "meta" : "control";
  if (name === "ctrl") return "control";
  if (name === "cmd" || name === "command") return "meta";
  return name;
}).sort().join("+");

for (const platform of ["win32", "darwin", "linux"]) {
  for (const tabbed of [false, true]) {
    const menu = menuOf(platform, tabbed);
    const label = `${platform}, ${tabbed ? "two tabs" : "one tab"}`;
    // 在新标签页中打开…: Ctrl/⌘+T, on whenever the page listens (it does in a window of the workbench's, one tab or many)
    const newTab = byId(menu, "new-tab");
    assert.equal(newTab.length, 1, `${label}: one 在新标签页中打开…`);
    assert.equal(newTab[0].accelerator, "CmdOrCtrl+T", `${label}: Ctrl/⌘+T`);
    assert.ok(newTab[0].enabled && newTab[0].visible, `${label}: 在新标签页中打开… on`);
    assert.equal(newTab[0].label, WORDS.zh.newTab);
    // 重新打开关闭的标签页 (0.5.5): right after it, Ctrl/⌘+Shift+T, on whenever the page listens (it has a closed tab to open again)
    const reopen = byId(menu, "reopen-tab");
    assert.equal(reopen.length, 1, `${label}: one 重新打开关闭的标签页`);
    assert.equal(every(menu).indexOf(reopen[0]), every(menu).indexOf(newTab[0]) + 1, `${label}: right after 在新标签页中打开…`);
    assert.ok(reopen[0].accelerator === "CmdOrCtrl+Shift+T" && reopen[0].enabled && reopen[0].label === WORDS.zh.reopenTab, `${label}: Ctrl/⌘+Shift+T`);
    reopen[0].click();
    assert.equal(pressed.pop(), "reopen-tab", `${label}: 重新打开关闭的标签页 sends its command`);
    // 快速打开…: Ctrl/⌘+P (A8), on whenever the page listens, one tab or many
    const quick = byId(menu, "quick-open");
    assert.equal(quick.length, 1, `${label}: one 快速打开…`);
    assert.equal(quick[0].accelerator, "CmdOrCtrl+P", `${label}: Ctrl/⌘+P`);
    assert.ok(quick[0].enabled && quick[0].visible && quick[0].label === WORDS.zh.quickOpen, `${label}: 快速打开… on`);
    quick[0].click();
    assert.equal(pressed.pop(), "quick-open", `${label}: 快速打开… sends its command`);
    // 关闭标签页 and 关闭窗口: Ctrl/⌘+W is the tab's while there are two or more, the window's (its role's own key) with one
    const closeTab = byId(menu, "close-tab");
    assert.equal(closeTab.length, 1, `${label}: one 关闭标签页`);
    assert.equal(closeTab[0].enabled, tabbed, `${label}: 关闭标签页 ${tabbed ? "on" : "off"}`);
    assert.equal(closeTab[0].accelerator, tabbed ? "CmdOrCtrl+W" : undefined, `${label}: 关闭标签页 holds Ctrl/⌘+W only while it is on`);
    assert.ok(closes(menu).length >= 1 && closes(menu).every((item) => item.label === WORDS.zh.closeWindow), `${label}: 关闭窗口 is the role's`);
    for (const item of closes(menu)) assert.equal(keyOf(item), tabbed ? "CmdOrCtrl+Shift+W" : "CommandOrControl+W", `${label}: 关闭窗口's key`);
    // 下一个标签页, 上一个标签页: the first key shown, the rest hidden items of the same command; on only with two tabs or more
    const next = byId(menu, "next-tab");
    const prev = byId(menu, "prev-tab");
    const nextKeys = [...TAB_KEYS.next, ...(platform === "darwin" ? [TAB_KEYS.macNext] : [])];
    const prevKeys = [...TAB_KEYS.prev, ...(platform === "darwin" ? [TAB_KEYS.macPrev] : [])];
    assert.deepEqual(next.map((item) => item.accelerator), nextKeys, `${label}: 下一个标签页's keys`);
    assert.deepEqual(prev.map((item) => item.accelerator), prevKeys, `${label}: 上一个标签页's keys`);
    for (const [items, words] of [[next, WORDS.zh.nextTab], [prev, WORDS.zh.prevTab]]) {
      assert.deepEqual(items.map((item) => item.visible !== false), items.map((_, at) => at === 0), `${label}: ${words}: the first shown, the others hidden`);
      assert.ok(items.every((item) => item.enabled === tabbed && item.label === words), `${label}: ${words} ${tabbed ? "on" : "off"}`);
    }
    // a click sends the command to the page (index.cjs: only when the front window's page listens for it)
    pressed.length = 0;
    for (const item of [newTab[0], closeTab[0], next[0], next.at(-1), prev[0]]) item.click();
    assert.deepEqual(pressed, ["new-tab", "close-tab", "next-tab", "next-tab", "prev-tab"], `${label}: each item sends its command`);
    // no two items that are on hold one key (else one of them would never be pressed, and on Windows the first found would)
    const held = new Map();
    for (const item of every(menu)) {
      const accelerator = keyOf(item);
      if (!accelerator || item.enabled === false || item.type === "separator") continue;
      if (platform !== "darwin" && item.registerAccelerator === false) continue; // the page's own (编辑's roles on Windows and Linux)
      const key = plainKey(accelerator, platform);
      const same = held.get(key);
      // the two 关闭窗口 (文件 and 窗口, Windows and Linux) and the two 放大 (Plus and =, the same role) are one item's twice
      assert.ok(!same || (same.role && same.role === item.role), `${label}: ${accelerator} is held by ${same?.id || same?.role} and ${item.id || item.role}`);
      held.set(key, item);
    }
    // none of the tabs' keys is one of Gallery's own (the workbench's Ctrl/⌘ + \ K S P Alt+M, the editor's B I U E A Z Y F)
    for (const accelerator of [newTab[0].accelerator, "CmdOrCtrl+W", "CmdOrCtrl+Shift+W", ...nextKeys, ...prevKeys]) {
      const key = accelerator.split(/\+(?!$)/).pop().toLowerCase();
      assert.ok(!["\\", "k", "s", "p", "b", "i", "u", "e", "a", "z", "y", "f", "m"].includes(key), `${accelerator} is none of Gallery's own keys`);
    }
  }
}

// Windows: the app takes the menu's keys before the page (the window has no menu bar). Each key presses what the menu has it on, and
// an item that is off lets its key through to the page (hit: null, or on false).
{
  const one = menuOf("win32", false);
  const many = menuOf("win32", true);
  const ctrl = (key, extra = {}) => down(key, { control: true, ...extra });
  assert.deepEqual(hit(one, ctrl("w")), { name: "close", on: true }, "one tab: Ctrl+W is 关闭窗口");
  assert.deepEqual(hit(one, ctrl("W", { shift: true })), null, "one tab: Ctrl+Shift+W is nothing of the menu's");
  assert.deepEqual(hit(one, ctrl("t")), { name: "new-tab", on: true }, "one tab: Ctrl+T is 在新标签页中打开…");
  assert.deepEqual(hit(one, ctrl("T", { shift: true })), { name: "reopen-tab", on: true }, "one tab: Ctrl+Shift+T is 重新打开关闭的标签页 (the last one closed may have left one)");
  assert.deepEqual(hit(one, ctrl("p")), { name: "quick-open", on: true }, "one tab: Ctrl+P is 快速打开…");
  assert.equal(hit(one, ctrl("p", { shift: true })), null, "Ctrl+Shift+P is nothing of the menu's");
  for (const [input, name] of [[ctrl("Tab"), "next-tab"], [ctrl("Tab", { shift: true }), "prev-tab"], [ctrl("PageDown"), "next-tab"], [ctrl("PageUp"), "prev-tab"]]) {
    assert.deepEqual(hit(one, input), { name, on: false }, `one tab: ${input.key}${input.shift ? " with Shift" : ""} is ${name}'s, off: the page's (a table's Ctrl+PageDown pages)`);
  }
  assert.deepEqual(hit(many, ctrl("w")), { name: "close-tab", on: true }, "two tabs: Ctrl+W is 关闭标签页");
  assert.deepEqual(hit(many, ctrl("W", { shift: true })), { name: "close", on: true }, "two tabs: Ctrl+Shift+W is 关闭窗口");
  assert.deepEqual(hit(many, ctrl("t")), { name: "new-tab", on: true });
  assert.deepEqual(hit(many, ctrl("Tab")), { name: "next-tab", on: true }, "two tabs: Ctrl+Tab");
  assert.deepEqual(hit(many, ctrl("Tab", { shift: true })), { name: "prev-tab", on: true }, "two tabs: Ctrl+Shift+Tab");
  assert.deepEqual(hit(many, ctrl("PageDown")), { name: "next-tab", on: true }, "two tabs: Ctrl+PageDown (a hidden item)");
  assert.deepEqual(hit(many, ctrl("PageUp")), { name: "prev-tab", on: true }, "two tabs: Ctrl+PageUp (a hidden item)");
  assert.equal(hit(many, down("Tab")), null, "Tab alone is the page's");
  assert.equal(hit(many, down("PageDown")), null, "PageDown alone is the page's (a table pages)");
  assert.equal(hit(many, down("Tab", { shift: true })), null);
  assert.equal(hit(many, down("Tab", { control: true, alt: true })), null, "Ctrl+Alt+Tab is not Ctrl+Tab");
  assert.equal(hit(many, down("PageDown", { control: true, shift: true })), null, "Ctrl+Shift+PageDown is not Ctrl+PageDown");
  assert.deepEqual(hit(many, ctrl("n")), { name: "new-document", on: true }, "the keys before stay: Ctrl+N");
  assert.deepEqual(hit(many, down("ArrowLeft", { alt: true })), { name: "go-back", on: true }, "and Alt+←");
  // a page that does not listen for the tabs (a workbench older than the app): its menu as with one tab
  const older = asMenu(menuTemplate({ platform: "win32", packaged: true, words: WORDS.en, actions, listens: (command) => ["new-document", "add-folder", "check-updates"].includes(command) }));
  assert.deepEqual(hit(older, ctrl("w")), { name: "close", on: true }, "an older workbench: Ctrl+W closes the window as before");
  assert.deepEqual(hit(older, ctrl("t")), { name: "new-tab", on: false }, "…and Ctrl+T, off, is the page's");
  assert.deepEqual(hit(older, ctrl("T", { shift: true })), { name: "reopen-tab", on: false }, "…and Ctrl+Shift+T (as with nothing closed yet)");
  assert.deepEqual(hit(older, ctrl("p")), { name: "quick-open", on: false }, "…and Ctrl+P, off, is the page's (an older workbench knows no quick open)");
  assert.equal(byId(older, "close-tab")[0].label, WORDS.en.closeTab);
}

// The split view's five (SV5): in 视图 after the tabs' items; 向右分屏… on whenever the page listens, the other four on only while it is split.
const splitMenuOf = (platform, split) => asMenu(menuTemplate({
  platform, packaged: true, words: WORDS.zh, actions,
  listens: (command) => (SPLIT_COMMANDS.includes(command) ? split : PAGE_COMMANDS.includes(command)),
}));
for (const platform of ["win32", "darwin", "linux"]) {
  for (const split of [false, true]) {
    const menu = splitMenuOf(platform, split);
    const label = `${platform}, ${split ? "split" : "one pane"}`;
    const right = byId(menu, "split-right");
    assert.equal(right.length, 1, `${label}: one 向右分屏…`);
    assert.equal(right[0].accelerator, "CmdOrCtrl+Shift+\\", `${label}: Ctrl/⌘+Shift+\\`);
    assert.equal(SPLIT_KEYS.right, right[0].accelerator);
    assert.ok(right[0].enabled && right[0].visible && right[0].label === WORDS.zh.splitRight, `${label}: 向右分屏… on`);
    for (const [command, key, word] of [["swap-split", undefined, WORDS.zh.swapSplit], ["close-split", undefined, WORDS.zh.closeSplit], ["focus-left", "CmdOrCtrl+1", WORDS.zh.focusLeft], ["focus-right", "CmdOrCtrl+2", WORDS.zh.focusRight]]) {
      const found = byId(menu, command);
      assert.equal(found.length, 1, `${label}: one ${command}`);
      assert.equal(found[0].label, word, `${label}: ${command}'s words`);
      assert.equal(found[0].accelerator, key, `${label}: ${command}'s key`);
      assert.equal(found[0].enabled, split, `${label}: ${command} ${split ? "on" : "off"}`);
    }
    pressed.length = 0;
    for (const command of ["split-right", ...SPLIT_COMMANDS]) byId(menu, command)[0].click();
    assert.deepEqual(pressed, ["split-right", ...SPLIT_COMMANDS], `${label}: each item sends its command`);
    const ids = every(menu).map((item) => item.id).filter(Boolean);
    assert.ok(ids.indexOf("split-right") > ids.lastIndexOf("prev-tab"), `${label}: after the tabs' items`);
    // no two items that are on hold one key
    const held = new Map();
    for (const item of every(menu)) {
      const accelerator = keyOf(item);
      if (!accelerator || item.enabled === false || item.type === "separator") continue;
      if (platform !== "darwin" && item.registerAccelerator === false) continue;
      const key = plainKey(accelerator, platform);
      const same = held.get(key);
      assert.ok(!same || (same.role && same.role === item.role), `${label}: ${accelerator} is held by ${same?.id || same?.role} and ${item.id || item.role}`);
      held.set(key, item);
    }
  }
}
// Windows: Ctrl+Shift+\ (a US keyboard reads a bar there, the code says Backslash) is 向右分屏…; Ctrl+\ alone (the sidebar's) and Ctrl+Alt+\ (the
// editor's clear formatting) are the page's; Ctrl+1 and Ctrl+2 are the menu's only while split (one pane: off, the page's).
{
  const ctrl = (key, extra = {}) => down(key, { control: true, ...extra });
  const one = splitMenuOf("win32", false);
  const two = splitMenuOf("win32", true);
  assert.deepEqual(hit(one, ctrl("|", { shift: true, code: "Backslash" })), { name: "split-right", on: true }, "Ctrl+Shift+\\ read as a bar");
  assert.deepEqual(hit(one, ctrl("\\", { shift: true })), { name: "split-right", on: true }, "Ctrl+Shift+\\ read as a backslash");
  assert.equal(hit(two, ctrl("\\", { code: "Backslash" })), null, "Ctrl+\\ alone is the sidebar's, the page's");
  assert.equal(hit(two, ctrl("\\", { alt: true, code: "Backslash" })), null, "Ctrl+Alt+\\ is the editor's");
  assert.equal(hit(two, ctrl("|", { shift: true, alt: true, code: "Backslash" })), null, "Ctrl+Alt+Shift+\\ is nobody's here");
  assert.deepEqual(hit(two, ctrl("1", { code: "Digit1" })), { name: "focus-left", on: true }, "split: Ctrl+1 focuses the left side");
  assert.deepEqual(hit(two, ctrl("2", { code: "Digit2" })), { name: "focus-right", on: true }, "split: Ctrl+2 the right");
  assert.deepEqual(hit(one, ctrl("1", { code: "Digit1" })), { name: "focus-left", on: false }, "one pane: Ctrl+1 off, the page's");
  assert.equal(hit(two, ctrl("1", { shift: true, code: "Digit1" })), null, "Ctrl+Shift+1 is not Ctrl+1");
  assert.ok(rules.acceleratorMatches("CmdOrCtrl+Shift+\\", down("|", { meta: true, shift: true, code: "Backslash" }), "darwin"), "⌘⇧\\ on macOS");
  assert.equal(rules.acceleratorMatches("CmdOrCtrl+Shift+\\", down("\\", { meta: true, code: "Backslash" }), "darwin"), false, "⌘\\ is not ⌘⇧\\");
}

// macOS keeps its menu bar (its keys are the system's, not menuKeys'): the same items, ⌘⇧] and ⌘⇧[ besides; no edit role's key off.
{
  const menu = menuOf("darwin", true);
  assert.deepEqual(byId(menu, "next-tab").map((item) => item.accelerator).at(-1), "Command+Shift+]");
  assert.deepEqual(byId(menu, "prev-tab").map((item) => item.accelerator).at(-1), "Command+Shift+[");
  assert.ok(rules.acceleratorMatches("Command+Shift+]", down("]", { meta: true, shift: true }), "darwin"), "⌘⇧] read as typed (a symbol: Shift not asked)");
  assert.equal(byId(menuOf("win32", true), "next-tab").length, TAB_KEYS.next.length, "Windows has no ⌘ keys");
}

// 返回 and 前进: with no ← → buttons in the window (the user's 2026-12-16, window-nav) the menu is where they show, and it is 视图's first two
// items, Alt+← and Alt+→ on Windows and Linux, ⌘[ and ⌘] on macOS; Gallery's menu has no 前往 (Go) of its own (workbench.md "The title bar of the desktop app").
for (const platform of ["win32", "darwin", "linux"]) {
  const template = menuTemplate({ platform, packaged: true, words: WORDS.zh, actions, listens: (command) => PAGE_COMMANDS.includes(command) });
  const view = template.find((item) => item.label === WORDS.zh.view);
  assert.ok(view, `${platform}: a 视图 menu`);
  const [back, forward] = view.submenu;
  const mac = platform === "darwin";
  assert.deepEqual([back.id, back.label, back.accelerator], ["go-back", "返回", mac ? "CmdOrCtrl+[" : "Alt+Left"], `${platform}: 视图's first item is 返回`);
  assert.deepEqual([forward.id, forward.label, forward.accelerator], ["go-forward", "前进", mac ? "CmdOrCtrl+]" : "Alt+Right"], `${platform}: its second 前进`);
  assert.equal(every(asMenu(template)).filter((item) => item.id === "go-back" || item.id === "go-forward").length, 2, `${platform}: nowhere else in the menu`);
}

// The words: both languages name the four.
for (const key of ["newTab", "closeTab", "nextTab", "prevTab", "splitRight", "swapSplit", "closeSplit", "focusLeft", "focusRight"]) {
  assert.ok(WORDS.zh[key] && WORDS.en[key], key);
}
assert.equal(WORDS.zh.closeTab, "关闭标签页");

console.log("desktop-menu: ok");
