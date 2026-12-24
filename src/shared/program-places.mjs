import os from "node:os";
import path from "node:path";

// Where a program the user installed is, besides the PATH: a desktop app started by the system has no terminal's PATH (on macOS
// /usr/bin:/bin:/usr/sbin:/sbin alone), and no login shell is started to learn one. Read by what finds an Agent tool's program
// (src/server/agents/programs.mjs) and npm's global gallery (src/cli/update-target.mjs, which gallery --version loads: Node's
// modules alone).

/** The usual places a tool's program is, besides the PATH (an adapter adds its own). */
export const USUAL_PLACES = ({ env = process.env, platform = process.platform, home = os.homedir() } = {}) => (platform === "win32"
  ? [env.APPDATA ? path.join(env.APPDATA, "npm") : path.join(home, "AppData", "Roaming", "npm"), path.join(home, ".local", "bin")]
  : [path.join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", path.join(home, ".npm-global", "bin")]);
