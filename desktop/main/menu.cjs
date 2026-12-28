"use strict";
// The app's own menu (docs/desktop.md "Menus"). Its shortcuts are none of Gallery's own (the workbench's Ctrl/⌘ + \ K S Alt+M, the
// editor's B I U E A Z Y F, Shift with S X E H C and the arrows, Alt with \ and M; the presentation's + - 0 without a modifier; Ctrl/⌘ + \ alone,
// without Shift or Alt, is the sidebar's: Ctrl/⌘+Shift+\ is 向右分屏… below): a
// key a menu holds on macOS never reaches the page. The edit items are Electron's roles (macOS has no copy, paste or select-all
// without them; the editor takes their undo and redo as the beforeinput historyUndo and historyRedo); on Windows they show their
// keys but leave them to the page, which handles them as Chrome does. On Windows the window has no menu bar (titlebar.cjs: the app
// takes the menu's keys, Alt alone pops the menu up); macOS has it at the top of the screen; on Linux it hides itself (Alt shows it).
// 返回 and 前进 (Alt+← and Alt+→, ⌘[ and ⌘] on macOS, as Explorer, Edge and Safari have them; none of the editor's) go back and
// forward in the workbench (its own history, the active tab's steps: the page's commands go-back and go-forward; the window has no
// button for them since the user's 2026-12-16, only these, their keys and the mouse's buttons), on only while it can go there.
//
// Items that need the workbench (新建文档, 添加文件夹…, 检查更新…) are commands the page asks for (window.galleryDesktop.onCommand):
// such an item is on only while the focused window's page listens for it, so that a workbench older or newer than this app never
// gets an item that does nothing.
// 快速打开… (A8; Ctrl/⌘+P, docs/folders.md "Quick open"): the workbench's search panel opened to list files alone, by their names and
// paths; what is picked opens in the tab (Ctrl/⌘+Enter in a new one). Only here: a browser keeps Ctrl+P for printing.
// The window's document tabs (TB4; docs/desktop.md "The menu", workbench.md "Document tabs"): 在新标签页中打开… (Ctrl/⌘+T: the
// same panel, what is picked opens in a new tab), 重新打开关闭的标签页 (0.5.5; Ctrl/⌘+Shift+T, as browsers have it; on while the
// window has closed a tab that is not open again), 关闭标签页 (Ctrl/⌘+W), 下一个标签页 and 上一个标签页 (Ctrl+Tab and
// Ctrl+Shift+Tab; Ctrl+PageDown and Ctrl+PageUp too; on macOS ⌘⇧] and ⌘⇧[ besides: hidden items of the same command, as Safari and
// Chrome have them). The last three are on only while the window has two tabs or more (the workbench listens for them then); with one,
// Ctrl/⌘+W is 关闭窗口 as before and the others' keys are the page's (Ctrl+PageDown pages a table). While 关闭标签页 holds Ctrl/⌘+W,
// 关闭窗口 is Ctrl/⌘+Shift+W, as in Chrome and Safari: no two items that are on ever hold one key (tests/unit/desktop-menu.mjs).
// The split view (SV5; docs/desktop.md "The menu", workbench.md "Split view, the entries"), in 视图 after the tabs: 向右分屏… (Ctrl/⌘+Shift+\: the
// quick open, what is picked opens to the right; on whenever the workbench listens), then 交换两侧, 取消分屏, 聚焦左侧 (Ctrl/⌘+1) and 聚焦右侧
// (Ctrl/⌘+2), on only while the window is split (the workbench listens for them then; with one pane Ctrl/⌘+1 and 2 are the page's).
// menuTemplate needs no Electron (that test reads it); buildMenu makes it Electron's Menu.

/** The commands a menu item sends to the page. */
const PAGE_COMMANDS = ["new-document", "add-folder", "check-updates", "go-back", "go-forward", "new-tab", "close-tab", "next-tab", "prev-tab", "quick-open", "split-right", "swap-split", "close-split", "focus-left", "focus-right", "reopen-tab"];
/** The keys of 下一个标签页 and 上一个标签页: the first shown, the rest hidden items of the same command (macOS's ⌘⇧] and ⌘⇧[ only there). */
const TAB_KEYS = {
  next: ["Ctrl+Tab", "Ctrl+PageDown"],
  prev: ["Ctrl+Shift+Tab", "Ctrl+PageUp"],
  macNext: "Command+Shift+]",
  macPrev: "Command+Shift+[",
};
/** The split view's keys (the page's own: Ctrl/⌘ + \ is the sidebar, Ctrl/⌘+Alt+\ clears formatting; Ctrl/⌘ + 1 and 2 are nobody's). */
const SPLIT_KEYS = { right: "CmdOrCtrl+Shift+\\", left: "CmdOrCtrl+1", focusRight: "CmdOrCtrl+2" };
const ISSUES = "https://github.com/Heycys/gallery/issues";

/**
 * The application menu's template. `listens(command)`: whether the focused window's page listens for that command; `actions`: {
 * command(name), startServer(), quitAndStop(), openExternal(url), openFile (without it the item is off), installCommand (macOS) } (D5:
 * open.cjs, command.cjs). Ids (what GALLERY_DESKTOP_TEST_MENU names): a command of the page's by its name ("new-document",
 * "add-folder", "check-updates", D3; "go-back", "go-forward", 返回 and 前进; "new-tab", "close-tab", "next-tab", "prev-tab", TB4: the
 * hidden items of the tabs' other keys have their command's id too, after the one shown; "quick-open", A8), "open-file", "install-command".
 */
function menuTemplate({ platform = process.platform, packaged, words, listens, actions }) {
  const mac = platform === "darwin";
  const page = (command, label, accelerator) => ({ id: command, label, accelerator, enabled: listens(command), click: () => actions.command(command) });
  const hidden = (command, label, accelerator) => ({ ...page(command, label, accelerator), visible: false });
  const edit = (role, label) => (mac ? { role, label } : { role, label, registerAccelerator: false });
  // Two tabs or more (the page listens for 关闭标签页): Ctrl/⌘+W is the tab's, 关闭窗口 Ctrl/⌘+Shift+W; else 关闭窗口 keeps its role's key.
  const tabbed = listens("close-tab");
  const closeWindow = () => ({ role: "close", label: words.closeWindow, ...(tabbed ? { accelerator: "CmdOrCtrl+Shift+W" } : {}) });
  const template = [];
  if (mac) {
    template.push({
      label: "Gallery",
      submenu: [
        { role: "about", label: words.about },
        page("check-updates", words.checkUpdates),
        { type: "separator" },
        { id: "install-command", label: words.installCommand, click: () => actions.installCommand() },
        { type: "separator" },
        { role: "hide", label: words.hide },
        { role: "hideOthers", label: words.hideOthers },
        { role: "unhide", label: words.unhide },
        { type: "separator" },
        { role: "quit", label: words.quit },
      ],
    });
  }
  template.push({
    label: words.file,
    submenu: [
      page("new-document", words.newDocument, "CmdOrCtrl+N"),
      page("new-tab", words.newTab, "CmdOrCtrl+T"),
      page("reopen-tab", words.reopenTab, "CmdOrCtrl+Shift+T"),
      page("quick-open", words.quickOpen, "CmdOrCtrl+P"),
      { id: "open-file", label: words.openFile, accelerator: "CmdOrCtrl+O", enabled: Boolean(actions.openFile), click: () => actions.openFile?.() },
      page("add-folder", words.addFolder),
      { type: "separator" },
      page("close-tab", words.closeTab, tabbed ? "CmdOrCtrl+W" : undefined),
      closeWindow(),
      { type: "separator" },
      { label: words.startServer, click: () => actions.startServer() },
      { label: words.quitAndStop, click: () => actions.quitAndStop() },
      ...(mac ? [] : [{ role: "quit", label: words.quitWin }]),
    ],
  });
  template.push({
    label: words.edit,
    submenu: [
      edit("undo", words.undo),
      edit("redo", words.redo),
      { type: "separator" },
      edit("cut", words.cut),
      edit("copy", words.copy),
      edit("paste", words.paste),
      edit("selectAll", words.selectAll),
    ],
  });
  template.push({
    label: words.view,
    submenu: [
      page("go-back", words.back, mac ? "CmdOrCtrl+[" : "Alt+Left"),
      page("go-forward", words.forward, mac ? "CmdOrCtrl+]" : "Alt+Right"),
      { type: "separator" },
      page("next-tab", words.nextTab, TAB_KEYS.next[0]),
      page("prev-tab", words.prevTab, TAB_KEYS.prev[0]),
      ...TAB_KEYS.next.slice(1).map((key) => hidden("next-tab", words.nextTab, key)),
      ...TAB_KEYS.prev.slice(1).map((key) => hidden("prev-tab", words.prevTab, key)),
      ...(mac ? [hidden("next-tab", words.nextTab, TAB_KEYS.macNext), hidden("prev-tab", words.prevTab, TAB_KEYS.macPrev)] : []),
      { type: "separator" },
      page("split-right", words.splitRight, SPLIT_KEYS.right),
      page("swap-split", words.swapSplit),
      page("close-split", words.closeSplit),
      page("focus-left", words.focusLeft, SPLIT_KEYS.left),
      page("focus-right", words.focusRight, SPLIT_KEYS.focusRight),
      { type: "separator" },
      { role: "reload", label: words.reload },
      { type: "separator" },
      { role: "resetZoom", label: words.resetZoom },
      { role: "zoomIn", label: words.zoomIn },
      // Ctrl/⌘ + = as Chrome takes it (the role's key is Plus, which needs Shift on most keyboards).
      { role: "zoomIn", label: words.zoomIn, accelerator: "CmdOrCtrl+=", visible: false },
      { role: "zoomOut", label: words.zoomOut },
      { type: "separator" },
      { role: "togglefullscreen", label: words.fullScreen },
      ...(packaged ? [] : [{ type: "separator" }, { role: "toggleDevTools", label: words.devTools }]),
    ],
  });
  template.push(mac
    ? { label: words.window, role: "windowMenu" }
    : { label: words.window, submenu: [{ role: "minimize", label: words.minimize }, closeWindow()] });
  template.push({
    label: words.help,
    role: mac ? "help" : undefined,
    submenu: [
      { label: words.manual, click: () => actions.openExternal(words.manualUrl) },
      { label: words.reportIssue, click: () => actions.openExternal(ISSUES) },
      // Windows and Linux have no app menu: 检查更新… is here, as the workbench's 设置 has it too (D3).
      ...(mac ? [] : [{ type: "separator" }, page("check-updates", words.checkUpdates)]),
    ],
  });
  return template;
}

/** The application menu (Electron's Menu) of menuTemplate's template. */
function buildMenu(options) {
  return require("electron").Menu.buildFromTemplate(menuTemplate(options));
}

module.exports = { buildMenu, menuTemplate, PAGE_COMMANDS, TAB_KEYS, SPLIT_KEYS, ISSUES };
