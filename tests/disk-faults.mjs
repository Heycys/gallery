import nodeFs from "node:fs";
import nodeModule from "node:module";
import path from "node:path";

// A disk that does not answer for a while, for the tests of "Three answers" (src/shared/there.mjs, docs/folders.md): the looks and reads
// of the paths it is told fail with the code given (EACCES, EPERM, EBUSY, EIO), as a file another program holds, one an antivirus has or a
// share that stumbles do. The file system's own calls are wrapped once, for this whole process, every module's (syncBuiltinESMExports).
//   diskFaults()   { hush(target, { code, what, times, under }), speak(target?), hits, heard(target) }
//     hush     `target` (absolute) says nothing from now on: `what` the calls that fail (LOOKS by default; READS: it is there and does
//              not read), `times` how many of them (every one), `under` what is below it too (a folder nobody may enter)
//     speak    everything says again (`target`: that one)
//     hits     how many calls failed since hush was first called

export const LOOKS = Object.freeze(["lstat", "stat", "access", "readFile", "open", "readdir"]);
export const READS = Object.freeze(["readFile", "open"]);
const SYNC = { lstat: "lstatSync", stat: "statSync", access: "accessSync", readFile: "readFileSync", open: "openSync", readdir: "readdirSync" };

let made = null;
export function diskFaults() {
  if (made) return made;
  const quiet = new Map(); // key -> { code, what, times, under }
  const key = (target) => (typeof target === "string" ? path.resolve(target).toLowerCase() : null);
  const faults = { hits: 0 };
  const fault = (call, target) => {
    if (!quiet.size) return null;
    const at = key(target);
    if (at === null) return null;
    for (const [each, told] of quiet) {
      if (at !== each && !(told.under && at.startsWith(each + path.sep))) continue;
      if (!told.what.includes(call) || told.times <= 0) continue;
      told.times -= 1;
      faults.hits += 1;
      return Object.assign(new Error(`${told.code}: the disk does not say, ${call} '${target}'`), { code: told.code, syscall: call, path: target });
    }
    return null;
  };
  for (const [call, sync] of Object.entries(SYNC)) {
    const [there, thereSync] = [nodeFs.promises[call], nodeFs[sync]];
    nodeFs.promises[call] = async function (target, ...rest) {
      const error = fault(call, target);
      if (error) throw error;
      return there.call(this, target, ...rest);
    };
    nodeFs[sync] = function (target, ...rest) {
      const error = fault(call, target);
      if (error && !(call === "lstat" && rest[0]?.throwIfNoEntry === false && error.code === "ENOENT")) throw error;
      return thereSync.call(this, target, ...rest);
    };
  }
  const exists = nodeFs.existsSync;
  nodeFs.existsSync = (target) => (fault("access", target) ? false : exists(target));
  nodeModule.syncBuiltinESMExports();
  return (made = Object.assign(faults, {
    hush(target, { code = "EBUSY", what = LOOKS, times = Infinity, under = false } = {}) {
      quiet.set(key(target), { code, what, times, under });
    },
    speak(target = null) {
      if (target === null) quiet.clear();
      else quiet.delete(key(target));
    },
  }));
}
