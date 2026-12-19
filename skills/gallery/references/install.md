# Where the gallery command comes from

The `gallery` command comes with the npm package `@heycys/gallery` or with Gallery's desktop app (Windows and macOS). Both are the same Gallery: one server and one data folder for the two, so install no second Gallery beside the one the machine has.

## Gallery's desktop app

When `gallery` is not found, look for the desktop app's own command before you ask to install anything:

- Windows: `%LOCALAPPDATA%\Programs\Gallery\resources\bin\gallery.cmd` (installed elsewhere: `<that folder>\resources\bin\gallery.cmd`). The installer puts that folder on the user's PATH; a terminal opened before the install does not see it yet.
- macOS: `/Applications/Gallery.app/Contents/Resources/bin/gallery`, or `/usr/local/bin/gallery` once the user chose 安装 gallery 命令… in the app's menu.

Found: use it by that path, in quotes, wherever the skill says `gallery` (`"C:\Users\me\AppData\Local\Programs\Gallery\resources\bin\gallery.cmd" --version`; in PowerShell `& "…\gallery.cmd" --version`), and ask the user to allow that command. The prompt the user copied from 设置 › 安装 Skill… names the path on their machine: use that one.

## Updating an installation

- For a check only, use `gallery update --check --json` directly. It reads the release source now. A regular `gallery --version` can also synchronize older user skills.
- When asked to update, run `gallery update --json` once. With the desktop app this opens its update panel. If the result says `desktop-requested`, tell the user to finish in the app and confirm restart. Verify after relaunch with `gallery update --check --json`. Only report success when the target version is installed.
- With only a global npm installation the command updates that package and verifies the new CLI and its skills. With both installed, leave npm alone unless the user specifically asks to update it too. Then use `gallery update --npm --json`. Never uninstall the other copy. If an old npm command shadows the app, use the app's bundled command by full path.
- If the old command lacks `update`, use the desktop app's Check for updates when installed. For a global npm-only setup use `npm i -g @heycys/gallery@latest` after permission, then verify with the new CLI. For npx alone, use `npx -y @heycys/gallery@latest update --sync-skills --json`.
- For pending skill sync, check directory permissions and retry `gallery update --sync-skills --json` with the target CLI. Tell the user to start a new Agent session for changed skills. Leave project skills alone unless explicitly asked. A missing installer, rate limit or offline check means wait and retry later.

## Without the desktop app

- npm: as SKILL.md's first section says, ask the user (no need when they already said to install), then `npm i -g` the range it names.
- npx, where that cannot be done: `npx -y @heycys/gallery@<the range> doctor` says what to do, and the same prefix runs any command (`npx -y @heycys/gallery@<the range> check <file>`).
