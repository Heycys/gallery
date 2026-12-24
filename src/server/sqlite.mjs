// SQLite, the one Node carries (node:sqlite, 22.13 on; nothing to install): the registry of the files (registry-store.mjs) and the
// search of a local folder (folder-index.mjs) are kept in it. Loaded when it is first asked for, never by a command that needs no
// database, and by process.getBuiltinModule, so that no bundler takes the name for a package. Node 22 says once that it is
// experimental, on stderr, where an Agent reads a command's words: that one line is held back, every other warning goes on.

let loaded = null;

/** node:sqlite: { DatabaseSync, backup, constants, … }. */
export function sqlite() {
  if (loaded) return loaded;
  const say = process.emitWarning;
  process.emitWarning = (warning, ...rest) => {
    const type = typeof rest[0] === "string" ? rest[0] : rest[0]?.type;
    if (type === "ExperimentalWarning" && /sqlite/i.test(String(warning?.message ?? warning))) return;
    say.call(process, warning, ...rest);
  };
  try {
    loaded = process.getBuiltinModule("node:sqlite");
  } finally {
    process.emitWarning = say;
  }
  if (!loaded) throw new Error(`This Node (${process.versions.node}) has no node:sqlite; Gallery needs Node 22.13 or newer.`);
  return loaded;
}
