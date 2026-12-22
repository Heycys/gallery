# The file icon themes Gallery ships

Each file here is a VS Code extension's file icon theme as Gallery carries it: a zip of the extension's resources alone, which a
server's first start imports once into the asset folder (`~/.gallery/icon-themes/`) as 设置 › 组件列表 › 文件图标's 导入 would
(`src/server/icon-themes.mjs` `installShippedIconThemes`, its list `SHIPPED_ICON_THEMES`; docs/workbench.md "File icon themes").
Imported, not used: Gallery 原生 stays the theme in use until the user turns another on. The npm package carries this folder as
`assets/icon-themes/` (`src/cli/release-build.mjs`; the desktop app carries the npm package).

## material-icon-theme-5.41.0.zip

**Material Icon Theme** 5.41.0 (`PKief.material-icon-theme`, https://github.com/material-extensions/vscode-material-icon-theme),
first written by Philipp Kief, © 2025 Material Extensions, MIT License: `LICENSE-material-icon-theme.txt` beside it, and
`extension/LICENSE.txt` inside the zip, the extension's own.

Made from the extension's published `.vsix` (`material-icon-theme-5.41.0.vsix`, 897,576 bytes, 1,288 entries)
by keeping, at their paths, only what the import reads and the licence:

- `extension/package.json` (as published: its `contributes.iconThemes` names the theme and its file);
- `extension/dist/material-icons.json` (the theme: 1,261 icon definitions, each a picture);
- `extension/icons/` (the 1,261 SVG pictures the theme names, every one of the folder);
- `extension/LICENSE.txt`.

Left out: the extension's code (`extension/dist/extension/desktop/extension.cjs`, `web/extension.cjs`), its readme, changelog, logo
and translated `package.nls.*.json`, and the package's `extension.vsixmanifest` and `[Content_Types].xml`. Imported, it is the same
theme as the `.vsix` gives (the same id, name, 1,261 icons, the same pictures and stamp); only the file it says it was imported from
differs. As with any import, the extension's code is never run, so what that code makes when it runs in VS Code (its settings'
colours, folder variants of its own) is not there, which the theme's row says.

To ship another version: keep the same entries of its `.vsix`, name the zip by the version, change its entry in
`SHIPPED_ICON_THEMES`, and the version here and in THIRD-PARTY-NOTICES.md.
