// A command of the workbench's global things asked of the running Gallery server (src/server/app-routes.mjs: POST
// /__gallery/workspace/<name>, src/workbench/service.mjs in its app mode): 设置 › 组件列表's switches (components), 收藏
// (favorite), a custom page's place and name (page-*), in the queue its own writes go through, so that an open workbench shows
// what changed at once. Its answer, or null when no server takes it (none runs any more, another program took the port, an older
// Gallery's that has no such command): the command then does it here, by the same functions.

/** POST /__gallery/workspace/<name> of the running server (`server`: its announcement, ../shared/preview-server.mjs findPreviewServer) with `body`. */
export async function appCommand(server, body, name) {
  const host = `127.0.0.1:${server.port}`;
  try {
    const response = await fetch(`http://${host}/__gallery/workspace/${name}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: `http://${host}`, "X-Gallery-Token": server.token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    const answer = await response.json().catch(() => null);
    if (typeof answer?.ok !== "boolean" || ["elsewhere", "token", "host", "origin", "unknown"].includes(answer.reason)) return null;
    return answer;
  } catch {
    return null;
  }
}
