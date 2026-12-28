// A running server of an older Gallery (a desktop app not updated yet, a server left running over an update) that a command asks for
// something it does not know. It would leave out what it does not know and answer ok, so it is told by what it says of itself
// (../shared/preview-server.mjs SERVER_KNOWS, in its announcement) before anything is asked of it, and every command says it alike.

/** What a command says of the server on `port`, an older Gallery's. */
export const olderSaid = (port) => `端口 ${port} 上的 Gallery 服务是旧版本，做不了这件事：先运行 gallery stop，再运行这条命令`;

/** olderSaid's words where `server` (findPreviewServer's, or null) does not know `need` (a name of SERVER_KNOWS), else null. */
export const olderFor = (server, need) => (server && !server.knows.includes(need) ? olderSaid(server.port) : null);
