import { language, t } from '../../../shared/i18n/index.mjs';
import { editToken } from './api';

/**
 * 发送给 Agent 的接口（0.5.2，docs/workbench.md「Sending notes to an Agent」，服务端是 src/server/agents/service.mjs）：
 * 工具、会话、这篇文档的绑定和投递记录，绑定、解除、发送、查回执、重发。GET 带令牌（服务只认 Host 和令牌），POST 和别的改动一样
 * （Host、Origin、令牌、JSON）；令牌换了（服务重启）重新取一次再问。不抛错：回答原样交回（失败的带 reason 和服务给的说法，
 * 界面用 told() 说），连不上服务时是 { ok: false, reason: 'offline' }。复核不过的 409（moved、cwd、session）也带着 verdict，对话框照它说。
 */

export type DeliveryState = 'sending' | 'queued' | 'accepted' | 'running' | 'needs-input' | 'failed' | 'done' | 'unknown';

/** 一家工具：available 为假时 why 是原因（服务的 said()：{ message, text, values }） */
export interface AgentProvider {
  id: string; label: string; available: boolean; why?: Said;
  listsSessions: boolean; reportsCwd: boolean; receipts: 'events' | 'query' | 'exit' | 'none'; idempotent: boolean;
}
/** 一条会话：near 是它的工作目录包含这篇文档；fromGallery 是列不出会话的工具从 Gallery 发过的那些 */
export interface AgentSession { id: string; title: string; cwd: string | null; updatedAt: string | null; active: boolean; near: boolean; fromGallery?: boolean }
/** 这篇文档绑定的会话 */
export interface AgentBinding {
  provider: string; sessionId: string; title: string; cwd: string;
  cwdId: { dev: string; ino: string } | null; fileAt: { folderId: string | null; relativePath: string } | null; boundAt: string; checkedAt: string;
}
/** 文档的一个位置（复核说 moved 时的新旧两处）：folder 是文件夹的根（单独打开的文件、移除了的文件夹是 null） */
export interface AgentPlace { folderId: string | null; folder: string | null; relativePath: string }
/** 发之前的复核：ok，或者 reason（moved、cwd、session、missing、provider、unbound）和服务的说法；moved 带新旧两处 */
export interface AgentVerdict extends Partial<Said> { ok: boolean; reason?: string; unverified?: boolean; moved?: boolean; from?: AgentPlace | null; to?: AgentPlace | null }
/** 一次投递（服务端固定下来的） */
export interface AgentDelivery {
  id: string; provider: string; sessionId: string; cwd: string; ref: string; notes: string[]; version: string | null;
  quotes: { id: string; quote: string }[]; textHash: string; createdAt: string; state: DeliveryState;
  states: { state: DeliveryState; at: string; detail?: string }[]; receipt: { kind: string; ref: string | null } | null; attempts: number;
}
interface Said { message: string; text: string; values: unknown[] }
type Failure = { ok: false; reason: string; status?: number } & Partial<Said> & Record<string, unknown>;
type Answer<T> = ({ ok: true } & T) | Failure;

const offline = (): Failure => ({ ok: false, reason: 'offline', message: t('没有连上 Gallery 的本地服务：运行 gallery open 启动它。') });

async function ask<T>(method: 'GET' | 'POST', route: string, body?: object): Promise<Answer<T>> {
  for (const fresh of [false, true]) {
    const token = await editToken(fresh).catch(() => null);
    if (!token) return offline();
    const response = await fetch(`/__gallery/agents/${route}`, {
      method,
      cache: 'no-store',
      headers: { 'X-Gallery-Token': token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }).catch(() => null);
    const answer = response ? await response.json().catch(() => null) : null;
    if (!answer || typeof answer.ok !== 'boolean') return offline();
    // 服务重启换了令牌：重新取一次
    if (!answer.ok && answer.reason === 'token' && !fresh) continue;
    return answer.ok ? answer : { ...answer, status: response!.status };
  }
  return offline();
}

/** 每一家工具，能不能用、能做到哪一步 */
export const agentProviders = () => ask<{ providers: AgentProvider[] }>('GET', 'providers');
/** 一家工具的会话（工作目录包含这篇文档的在前，最多 50 条） */
export const agentSessions = (provider: string, fileId: string) => ask<{ provider: string; listsSessions: boolean; sessions: AgentSession[] }>('GET', `sessions?${new URLSearchParams({ provider, fileId })}`);
/** 这篇文档的绑定、复核和投递；verify：顺便问工具会话还在不在（对话框打开时；平时轮询不问） */
export const agentState = (fileId: string, verify = false) => ask<{ fileId: string; binding: AgentBinding | null; verdict: AgentVerdict | null; deliveries: AgentDelivery[] }>('GET', `state?${new URLSearchParams({ fileId, ...(verify ? { verify: '1' } : {}) })}`);
/** 这篇文档绑定这条会话（会报工作目录的工具以它报的为准） */
export const bindAgent = (fileId: string, provider: string, sessionId: string) => ask<{ fileId: string; binding: AgentBinding; verdict: AgentVerdict }>('POST', 'bind', { fileId, provider, sessionId });
/** 解除绑定（投递记录留着） */
export const unbindAgent = (fileId: string) => ask<{ fileId: string }>('POST', 'unbind', { fileId });
/** 发送：notes 是批注 id，text 是「复制批注」那段 Markdown；confirmMoved：读者确认过文档挪过以后还发给这个会话 */
export const sendToAgent = (fileId: string, notes: string[], text: string, confirmMoved = false) => ask<{ fileId: string; delivery: AgentDelivery; verdict: AgentVerdict }>('POST', 'send', { fileId, notes, text, ...(confirmMoved ? { confirmMoved: true } : {}), language });
/** 立刻查一次回执 */
export const checkDelivery = (fileId: string, delivery: string) => ask<{ fileId: string; delivery: AgentDelivery; found: boolean | null }>('POST', 'check', { fileId, delivery });
/** 重发结果未知的一次（同一段字：服务核对它的哈希） */
export const retryDelivery = (fileId: string, delivery: string, text: string) => ask<{ fileId: string; delivery: AgentDelivery }>('POST', 'retry', { fileId, delivery, text, language });
