# A small Material Icon Theme, Gallery's test fixture

What `tests/unit/icon-themes.mjs` and the browser scenario `iconThemes` zip into a `.vsix` and import (设置 › 组件列表 › 文件图标,
`gallery icon-theme import`): a few dozen icons of Material Icon Theme (`extension/icons/`, MIT: `extension/LICENSE`, from its
repository at 5.41.0) and a theme file of the same shape as the one its build writes (`extension/dist/material-icons.json`, a subset of
its associations, with comments and trailing commas, a light variant for TOML and one icon drawn with a font character).
`file.svg`, `folder.svg` and `folder-open.svg` are simple stand-ins drawn for this fixture: the real theme's default icons and its open
folders are made by its build scripts and are not in its repository's `icons/`.
