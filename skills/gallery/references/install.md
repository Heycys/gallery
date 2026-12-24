# Where the gallery command comes from

The `gallery` command comes with the npm package `@heycys/gallery` or with Gallery's desktop app (Windows and macOS). Both are the same Gallery: one server and one data folder for the two, so install no second Gallery beside the one the machine has.

## Gallery's desktop app

When `gallery` is not found, look for the desktop app's own command before you ask to install anything:

- Windows: `%LOCALAPPDATA%\Programs\Gallery\resources\bin\gallery.cmd` (installed elsewhere: `<that folder>\resources\bin\gallery.cmd`). The installer puts that folder on the user's PATH; a terminal opened before the install does not see it yet.
- macOS: `/Applications/Gallery.app/Contents/Resources/bin/gallery`, or `/usr/local/bin/gallery` once the user chose 安装 gallery 命令… in the app's menu.

Found: use it by that path, in quotes, wherever the skill says `gallery` (`"C:\Users\me\AppData\Local\Programs\Gallery\resources\bin\gallery.cmd" --version`; in PowerShell `& "…\gallery.cmd" --version`), and ask the user to allow that command. The prompt the user copied from 设置 › 安装 Skill… names the path on their machine: use that one.

## Updating an installation

- For a check only, use `gallery update --check --json` directly. It reads the release source now. A regular `gallery --version` can also synchronize older user skills.
- When asked to update, run `gallery update --json` once, whichever `gallery` answers. It brings what is installed (the desktop app, the global npm package, the user's Gallery skills for every Agent) to one version, and adds nothing that was not there. With the desktop app this opens its update panel. If the result says `desktop-requested`, tell the user to finish in the app and confirm restart. Verify after relaunch with `gallery update --check --json`. Only report success when the target version is installed.
- With both the app and the npm package, `npm` in the result says what became of the package and `behind` whether the two still differ. When `npm.ok` is false, tell the user why and give them `npm.command` to run; never use `sudo`. `behind.version` null means that npm's package is not installed whole (npm was stopped): the same command installs it again. `behind.copy` "desktop" with `state` "latest" means that the app has no installer of that version yet: nothing to run, the app says when there is one. `gallery update --npm --json` updates the npm package alone. Never uninstall the other copy. If an old npm command shadows the app and lacks `update`, use the app's bundled command by full path.
- A `新版本：` line of `gallery --version` that names two copies at two versions asks for the same: after the user's yes, `gallery update --json`.
- If the old command lacks `update`, use the desktop app's Check for updates when installed. For a global npm-only setup use `npm i -g @heycys/gallery@latest` after permission, then verify with the new CLI. For npx alone, use `npx -y @heycys/gallery@latest update --sync-skills --json`.
- For pending skill sync, check directory permissions and retry `gallery update --sync-skills --json` with the target CLI. Tell the user to start a new Agent session for changed skills. Leave the skills in `skills.left` (a project's, one in a git work tree, a link, the first Gallery's) alone unless explicitly asked; each has its `command`. `skills.kept` names where a skill folder went that held files of the user's own: tell the user. A missing installer, rate limit or offline check means wait and retry later.

## Without the desktop app

- npm: as SKILL.md's first section says, ask the user (no need when they already said to install), then `npm i -g` the range it names.
- npx, where that cannot be done: `npx -y @heycys/gallery@<the range> doctor` says what to do, and the same prefix runs any command (`npx -y @heycys/gallery@<the range> check <file>`).
