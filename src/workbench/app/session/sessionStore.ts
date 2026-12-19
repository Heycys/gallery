import type { SessionConnection } from './connection';
import { paneConnection, sessionStore, type SessionState } from './panes';
import type { Reply } from './protocol';

/**
 * 焦点栏的会话（门面；每栏的会话在 panes.ts，docs/workbench.md「One session for each pane」）：sessionStore 是焦点栏那一份的镜像，
 * 下面的 attachedConnection、command、waitForSession 都作用于焦点栏。单栏时焦点栏就是唯一那一栏，和分屏之前一样。
 * 要绑定在发起那一栏上的异步动作用 panes.ts 的 bindFocused（句柄），找那一栏的框用 frames.ts 的 paneFrame
 */
export { sessionStore, attachSession, detachSession, isPending, can, type SessionState } from './panes';

/** 当前报告（焦点栏显示着的页面）的会话；没有时 null */
export const attachedConnection = (): SessionConnection | null => paneConnection();

/** 给当前报告（焦点栏）发一个命令；没有连上时直接得到 { ok: false, reason: 'offline' } */
export const command = (name: string, fields?: object, timeout?: number): Promise<Reply> => {
  const conn = paneConnection();
  return conn ? conn.command(name, fields, timeout) : Promise.resolve({ ok: false, reason: 'offline' });
};

/**
 * 等待当前报告（焦点栏）的状态满足条件（报告页刷新时会断开再重连）。
 * 超时返回 false。
 */
export function waitForSession(test: (s: SessionState) => boolean, timeout: number): Promise<boolean> {
  return new Promise(resolve => {
    if (test(sessionStore.get())) { resolve(true); return; }
    const timer = setTimeout(() => { unsub(); resolve(false); }, timeout);
    const unsub = sessionStore.subscribe(() => {
      if (!test(sessionStore.get())) return;
      clearTimeout(timer);
      unsub();
      resolve(true);
    });
  });
}
