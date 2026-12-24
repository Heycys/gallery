// Files only in the cloud (OneDrive and the like), as a process sees them: preloaded (node --require, its workers' too), it answers
// every stat of a file whose name has "cloud" in it with its size and no block on the disk (a placeholder), and notes in the file
// CLOUD_ONLY_LOG each read of one (its bytes asked for: the system would download it), a line of JSON { how, file, at (where in src/) }.
// While the file <CLOUD_ONLY_LOG>.here is there they are on this computer as any file is. tests/unit/cloud-files.mjs starts Gallery's
// servers and commands with it.
const fs = require("node:fs");
const path = require("node:path");
const { syncBuiltinESMExports } = require("node:module");
const { fileURLToPath } = require("node:url");

const append = fs.appendFileSync;
const exists = fs.existsSync;
const nameOf = (target) => (typeof target === "string" ? target : target instanceof URL ? fileURLToPath(target) : Buffer.isBuffer(target) ? target.toString() : null);
const away = (target) => {
  const name = nameOf(target);
  return name !== null && /cloud/i.test(path.basename(name)) && !exists(`${process.env.CLOUD_ONLY_LOG}.here`) ? name : null;
};
const emptied = (stats) => {
  if (stats?.isFile?.()) stats.blocks = typeof stats.blocks === "bigint" ? 0n : 0;
  return stats;
};
const seen = (how, file) => {
  const at = (new Error().stack.match(/src[\\/][\w\\/.-]+\.mjs:\d+/g) ?? []).slice(0, 4).join(" < ");
  append(process.env.CLOUD_ONLY_LOG, `${JSON.stringify({ how, file: path.basename(file), at })}\n`);
};
const wrap = (of, name, made) => {
  const own = of[name];
  of[name] = Object.assign(function wrapped(...args) {
    return made.call(this, own, args);
  }, own);
};

for (const name of ["stat", "lstat"]) {
  wrap(fs.promises, name, async function (own, args) {
    const stats = await own.apply(this, args);
    return away(args[0]) ? emptied(stats) : stats;
  });
  wrap(fs, `${name}Sync`, function (own, args) {
    const stats = own.apply(this, args);
    return away(args[0]) ? emptied(stats) : stats;
  });
  wrap(fs, name, function (own, args) {
    const done = args.pop();
    own.call(this, ...args, (error, stats) => done(error, away(args[0]) && stats ? emptied(stats) : stats));
  });
}
wrap(fs.promises, "open", async function (own, args) {
  const file = away(args[0]);
  const handle = await own.apply(this, args);
  if (!file) return handle;
  const stat = handle.stat.bind(handle);
  handle.stat = async (...options) => emptied(await stat(...options));
  for (const name of ["read", "readFile", "readv", "createReadStream", "readLines"]) {
    const read = handle[name].bind(handle);
    handle[name] = (...options) => {
      seen(`handle.${name}`, file);
      return read(...options);
    };
  }
  return handle;
});
for (const [of, name] of [[fs.promises, "readFile"], [fs.promises, "copyFile"], [fs, "readFile"], [fs, "readFileSync"], [fs, "createReadStream"], [fs, "copyFile"], [fs, "copyFileSync"], [fs, "open"], [fs, "openSync"]]) {
  wrap(of, name, function (own, args) {
    const file = away(args[0]);
    if (file) seen(name, file);
    return own.apply(this, args);
  });
}
syncBuiltinESMExports();
