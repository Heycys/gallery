// Whether a server's record still names a server that runs (docs/internals.md "Single service").
// The records are the data folder's announcement <data>/server.json and its lease
// <data>/server.lock (./preview-server.mjs announcePreviewServer writes both as one text: { port, pid, token, nonce, kind, version,
// started, home }; a command holds the lease while it moves data, kind "migration", with no port). A record names its
// server's process by its number, and that says too little: a server that ended without closing (the machine restarted, the
// process killed) leaves both records behind, and Windows hands the number out again soon, to any program. On 2026-12-09, after a
// restart, the lease named pid 236048, by then a cmd.exe of another program's, and every start stopped at "Gallery already runs on
// port 8080 (pid 236048)" until the user took the files away. So a record whose process runs is held to be its server's only
// once that server answers as it: GET /__gallery/workspace/info on the record's port gives the record's token and process (every
// Gallery server has answered so since the lease came, 2026-11-11: docs/workbench.md "info"). The request carries no token (the
// answer does, as it does for any page of Gallery's origin), so nothing of the record goes to whatever holds that port now.
// Imports nothing but Node's own (the migration's lock asks it too: src/migrations/run.mjs).

/** Whether process `pid` runs (only asked: nothing is sent to it). */
export const processRuns = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

/** How long a record's port is given to answer (ms): one that took the request and gave no answer by then is "busy". */
export const RECORD_ASK = 3000;

// The request not let out at all (a sandbox's: an Agent's shell that may not open a socket, seen as EPERM or EACCES): nothing
// known of what listens there.
const NOT_LET_OUT = new Set(["EPERM", "EACCES"]);

/**
 * How the port record `found` names answers within `timeout` ms: { answer, info, code }. `answer` "yes": as the server that wrote
 * the record (its info's token and process are the record's, there itself: a redirect is no answer); "no": nothing listens there
 * (ECONNREFUSED), or what does is not that server (another program, another server, one that sends the request on, one closing);
 * "busy": the port took the request and gave no answer in time (a server busy or stuck); "unknown": the request was not let out
 * (`code` says why). `info`: what it answered (with "yes"), else null.
 */
export async function askRecord(found, timeout = RECORD_ASK) {
  try {
    const response = await fetch(`http://127.0.0.1:${found.port}/__gallery/workspace/info`, { redirect: "error", signal: AbortSignal.timeout(timeout) });
    const info = response.ok ? await response.json() : null;
    const same = typeof found.token === "string" && info?.token === found.token && Number.isInteger(found.pid) && info.server?.pid === found.pid;
    return same ? { answer: "yes", info } : { answer: "no", info: null };
  } catch (error) {
    if (error?.name === "TimeoutError") return { answer: "busy", info: null };
    const code = error?.cause?.code ?? error?.code;
    return NOT_LET_OUT.has(code) ? { answer: "unknown", info: null, code } : { answer: "no", info: null };
  }
}

/**
 * Whether the server record `found` names still holds, within `timeout` ms: its process runs and, where the record names a port,
 * that port answers as it (askRecord "yes"), or takes the request and gives no answer in time ("busy": a server busy or stuck is
 * held to be it, and no second server starts beside it), or cannot be asked ("unknown": held by its process, as before 5a-W). A
 * record of this very process holds with nothing asked (a server reading its own; a process knows its own number is no other's).
 * One with no port (a command's lease while it moves data: no server to ask) holds while its process runs. `runs`: the tests'.
 */
export async function recordHolds(found, { timeout = RECORD_ASK, runs = processRuns } = {}) {
  if (!Number.isInteger(found?.pid) || !runs(found.pid)) return false;
  if (found.pid === process.pid || !Number.isInteger(found.port)) return true;
  return (await askRecord(found, timeout)).answer !== "no";
}
