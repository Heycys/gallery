// How many threads the server's file work has. A module of its own, importing nothing: the release's keeper (./supervisor.mjs), a
// process that holds as little as it can, starts the server with it.

/**
 * The levels read at once for all the folders of a server (./folder-discover.mjs createReadGate's slots). Each holds a thread of the
 * system's (libuv's pool) while the disk answers, seconds where a network drive went away: the server is started with as many
 * threads more than node's own four (FILE_THREADS), so that a page's file, a save, is never behind them.
 */
export const READ_SLOTS = 8;

/**
 * How many threads the server's file work has (libuv's pool, read once as a process starts): node's own four, and one for each
 * level of a folder read at once (0.5.4), so that a folder whose reads hang (a network drive gone) takes none of those a page's
 * file and a save go through. The user's own UV_THREADPOOL_SIZE stands.
 */
export const FILE_THREADS = 4 + READ_SLOTS;
