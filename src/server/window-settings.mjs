import { randomBytes } from "node:crypto";
import { windowValues } from "../shared/window-settings.mjs";

// The settings a window keeps for itself (shared/window-settings.mjs), asked of the windows open (gallery settings; docs/workbench.md
// "Settings for an Agent"): POST /__gallery/workspace/window-settings { set } (src/workbench/service.mjs) is told on the workbench's
// stream ("window-settings <id> <JSON, encoded>"), which one tab of each browser and of the desktop app reads (workspace/api.ts: the
// others of it follow by the storage event), and each answers by the same route ({ answer: <id>, app, values }: all of its settings
// after). Nothing is kept here: a window that is not open is not asked later.

/** How long the first answer is waited for, and the others after it (ms). */
const FIRST = 4000;
const OTHERS = 500;

/** `tell(message)` writes to the workbench's stream, `listening()` how many read it. */
export function createWindowSettings({ tell, listening, first = FIRST, others = OTHERS }) {
  const open = new Map(); // id -> (a window's answer) => void
  return {
    /** `set` ({} : asked only) told to every window: what each says, [{ app: "desktop" | "browser", values }], none open or none answering: []. */
    ask(set) {
      const waited = listening();
      if (!waited) return Promise.resolve([]);
      const id = randomBytes(6).toString("hex");
      return new Promise((resolve) => {
        const windows = [];
        let timer = null;
        const done = () => {
          clearTimeout(timer);
          open.delete(id);
          resolve(windows);
        };
        timer = setTimeout(done, first);
        open.set(id, (answer) => {
          windows.push(answer);
          if (windows.length >= waited) return done();
          clearTimeout(timer);
          timer = setTimeout(done, others);
        });
        tell(`window-settings ${id} ${encodeURIComponent(JSON.stringify(set))}`);
      });
    },
    /** A window's answer: whether it was still waited for. */
    answer({ answer: id, app, values }) {
      const heard = typeof id === "string" ? open.get(id) : null;
      heard?.({ app: app === "desktop" ? "desktop" : "browser", values: windowValues(values) });
      return Boolean(heard);
    },
  };
}
