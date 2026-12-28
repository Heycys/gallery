// Which modules a process loads, and when (tests/unit/start-modules.mjs runs one with `--import` of this file): each one's address with
// how many child processes the process had started by then, written to the file MODULES_LOADED names as it ends. With MODULES_WORKER=1
// no child is started: what the release's keeper starts is stood in for, a first server that serves and crashes, then one that is
// stopped, so that the keeper goes through its own steps and ends.
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { writeFileSync } from "node:fs";
import module, { syncBuiltinESMExports } from "node:module";

const loaded = [];
let started = 0;
module.registerHooks({
  load(url, context, next) {
    loaded.push({ url, started });
    return next(url, context);
  },
});
if (process.env.MODULES_WORKER === "1") {
  childProcess.spawn = (program, args) => {
    const [first, worker] = [started === 0, Object.assign(new EventEmitter(), { pid: 0x7ffffff0, kill() {} })];
    started += 1;
    if (!args.includes("--worker")) throw new Error(`not the keeper's worker: ${args.join(" ")}`);
    setImmediate(() => {
      if (first) worker.emit("message", { type: "listening" });
      worker.emit("exit", first ? 70 : 0, null);
    });
    return worker;
  };
  syncBuiltinESMExports();
}
process.on("exit", () => writeFileSync(process.env.MODULES_LOADED, JSON.stringify(loaded)));
