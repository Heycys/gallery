/**
 * What gallery open --json and the server's own open (src/server/open-file.mjs) say of the server, one shape in one order
 * (docs/internals.md "gallery open --json"): read by the desktop app's main process whichever of the two answered it. `address`
 * is the workbench's.
 */
export const openFactsOf = ({ port, pid = null, keeper = null, version = null, distribution = null, kind = "cli", started = false, replaced = null, movedFrom = null, data }) => ({
  ok: true,
  address: `http://127.0.0.1:${port}/`,
  port, pid, keeper, version, distribution, kind, started, replaced, movedFrom, data,
});
