import { useEffect } from 'react';
import { toast } from '../../components/Toast';
import { createStore, useStore } from '../../lib/store';
import { panesShown, paneState } from '../../session/panes';
import { agentProviders, agentState, checkDelivery, retryDelivery, type AgentBinding, type AgentDelivery, type AgentProvider, type DeliveryState } from '../../workspace/agents';
import { fileOfEntry } from '../../../../shared/project-id.mjs';
import { t, told } from '../../../../shared/i18n/index.mjs';
import { NEW_KEYS } from '../../../../shared/renamed-storage.mjs';

/**
 * 发送给 Agent 的投递在工作台里的样子（0.5.2，docs/workbench.md「Annotations」的「发送给 Agent…」）：每篇文档（按文件 id）的绑定和投递记录，
 * 从服务的 GET /__gallery/agents/state 取（workspace/agents.ts）。批注列表开着（useAgentFacts）、或这篇有没结束的投递时每 2 秒取一次，
 * 别的时候不取；窗口藏着时不取。一次投递变成需要你补充、没有发出去、这一轮结束了时，这篇开在哪一栏就在那一栏下面提示一次
 * （减少通知时不提示“这一轮结束了”：它是日常的结果，批注列表里看得到）。投递的状态从不说“已完成”：那是批注自己的状态
 * （Agent 跑 gallery notes done，或读者标的），一轮结束不等于批注改好了。
 * 重发要原来那段字（服务核对它的哈希）：发出去的字按投递 id 记在这个标签页里（sessionStorage，最近 10 次），刷新以后还在；
 * 没有了的（换了标签页）不给「重发」，读者从「发送给 Agent…」重新发
 */

/** 一篇文档的绑定和投递（服务的回答） */
export interface AgentFacts { binding: AgentBinding | null; deliveries: AgentDelivery[] }

const factsStore = createStore<Readonly<Record<string, AgentFacts>>>({});
/** 每一家工具（对话框打开时取；行的「重发」看它的 idempotent） */
export const providersStore = createStore<AgentProvider[] | null>(null);

const ACTIVE: ReadonlySet<DeliveryState> = new Set(['sending', 'queued', 'accepted', 'running', 'needs-input']);
export const deliveryActive = (state: DeliveryState) => ACTIVE.has(state);
const POLL_MS = 2000;

/** 投递状态的说法（列表每行小字的开头、对话框）：不用“已完成” */
export function deliveryWord(state: DeliveryState): string {
  switch (state) {
    case 'sending': return t('发送中');
    case 'queued': return t('已入队');
    case 'accepted': return t('已送达');
    case 'running': return t('处理中');
    case 'needs-input': return t('需要你补充');
    case 'failed': return t('没有发出去');
    case 'done': return t('这一轮结束了');
    default: return t('结果未知');
  }
}

/** 这条批注最近一次的投递（facts 里带着它的 id 的、最晚的那次） */
export function latestDelivery(facts: AgentFacts | undefined, note: string): AgentDelivery | null {
  let found: AgentDelivery | null = null;
  for (const delivery of facts?.deliveries ?? []) if (delivery.notes.includes(note) && (!found || delivery.createdAt >= found.createdAt)) found = delivery;
  return found;
}

/** 列表开着的那几篇（文件 id → 几个列表在看） */
const watched = new Map<string, number>();
/** 已经提示过的：投递 id 加状态 */
const heard = new Set<string>();
let timer: number | null = null;

const wanted = () => {
  const files = new Set<string>([...watched.keys()]);
  for (const [fileId, facts] of Object.entries(factsStore.get())) if (facts.deliveries.some(each => ACTIVE.has(each.state))) files.add(fileId);
  return [...files];
};
function schedule() {
  if (timer !== null || wanted().length === 0) return;
  timer = window.setTimeout(() => { timer = null; void tick(); }, POLL_MS);
}
async function tick() {
  if (document.visibilityState !== 'hidden') await Promise.all(wanted().map(fileId => refreshAgentFacts(fileId)));
  schedule();
}

/** 这篇（文件 id）开在哪一栏：没开着是 null */
const paneOf = (fileId: string) => panesShown().find(pane => fileOfEntry(paneState(pane).slug) === fileId) ?? null;

/** 一次投递变成需要你补充、没有发出去、这一轮结束了：这篇开着就在它那一栏下面说一次 */
function tell(fileId: string, delivery: AgentDelivery) {
  const key = `${delivery.id}:${delivery.state}`;
  if (heard.has(key)) return;
  heard.add(key);
  const pane = paneOf(fileId);
  if (!pane) return;
  if (delivery.state === 'needs-input') toast(t('Agent 需要你补充些什么：去原会话看看'), { pane, action: t('复制会话 ID'), onAction: () => void copySessionId(delivery, pane), duration: 8000 });
  else if (delivery.state === 'failed') toast(t('发给 Agent 的批注没有发出去'), { pane, tone: 'error', duration: 6000 });
  else if (delivery.state === 'done') toast(t('Agent 这一轮结束了，可以看看文档里的修改'), { pane, routine: true });
}

/** 收下服务给的这篇的样子：和上一次比，变成要说的状态的说一次 */
export function takeAgentFacts(fileId: string, facts: AgentFacts) {
  const before = factsStore.get()[fileId];
  if (before) {
    for (const delivery of facts.deliveries) {
      const then = before.deliveries.find(each => each.id === delivery.id);
      if (then && then.state !== delivery.state && ['needs-input', 'failed', 'done'].includes(delivery.state)) tell(fileId, delivery);
    }
  }
  if (before && JSON.stringify(before) === JSON.stringify(facts)) return;
  factsStore.set(all => ({ ...all, [fileId]: facts }));
  schedule();
}

/** 一次投递的样子换成 delivery（发送、查一下、重发的回答） */
export function takeDelivery(fileId: string, delivery: AgentDelivery) {
  const now = factsStore.get()[fileId] ?? { binding: null, deliveries: [] };
  const deliveries = now.deliveries.some(each => each.id === delivery.id) ? now.deliveries.map(each => (each.id === delivery.id ? delivery : each)) : [...now.deliveries, delivery];
  takeAgentFacts(fileId, { ...now, deliveries });
}

/** 绑定换了（绑定、换一个、解除绑定）：投递不动 */
export function takeBinding(fileId: string, binding: AgentBinding | null) {
  const now = factsStore.get()[fileId] ?? { binding: null, deliveries: [] };
  takeAgentFacts(fileId, { ...now, binding });
}

/** 再问一次服务这篇的样子 */
export async function refreshAgentFacts(fileId: string) {
  const answer = await agentState(fileId);
  if (answer.ok) takeAgentFacts(fileId, { binding: answer.binding, deliveries: answer.deliveries });
}

/** 每一家工具（对话框打开时取一次） */
export async function loadProviders() {
  const answer = await agentProviders();
  if (answer.ok) providersStore.set(answer.providers);
  return answer;
}

/**
 * 批注列表里用：这篇（文件 id）的绑定和投递；列表开着的这段时间每 2 秒取一次（打开时先取一次），关上以后只有没结束的投递还接着取。
 * 第一次也取一次各家工具（「重发」要知道哪家能重发）
 */
export function useAgentFacts(fileId: string | null): AgentFacts | undefined {
  const facts = useStore(factsStore, all => (fileId ? all[fileId] : undefined));
  useEffect(() => {
    if (!fileId) return;
    watched.set(fileId, (watched.get(fileId) ?? 0) + 1);
    void refreshAgentFacts(fileId);
    if (providersStore.get() === null) void loadProviders();
    schedule();
    return () => {
      const left = (watched.get(fileId) ?? 1) - 1;
      if (left > 0) watched.set(fileId, left);
      else watched.delete(fileId);
    };
  }, [fileId]);
  return facts;
}

// ---------- 发出去的字（重发要它）----------
const TEXTS = NEW_KEYS.agentTexts;
const TEXTS_KEPT = 10;
const texts = (): [string, string][] => {
  try { const value = JSON.parse(sessionStorage.getItem(TEXTS) ?? '[]'); return Array.isArray(value) ? value : []; } catch { return []; }
};
/** 记下发出去的那段字（投递 id 对它） */
export function rememberText(delivery: string, text: string) {
  const kept = [...texts().filter(([id]) => id !== delivery), [delivery, text] as [string, string]].slice(-TEXTS_KEPT);
  try { sessionStorage.setItem(TEXTS, JSON.stringify(kept)); } catch { /* 存不下：这次不给重发 */ }
}
/** 这次投递发出去的那段字（没有记着：null） */
export const textOf = (delivery: string) => texts().find(([id]) => id === delivery)?.[1] ?? null;

/** 这次投递能不能重发：结果未知、那家工具说同一次发两遍只做一次、发出去的字还记着 */
export function canRetry(delivery: AgentDelivery) {
  return delivery.state === 'unknown' && Boolean(providersStore.get()?.find(each => each.id === delivery.provider)?.idempotent) && textOf(delivery.id) !== null;
}

// ---------- 一行 ··· 里按状态多出来的操作 ----------

/** 查一下现在的状态：立刻问工具一次，说结果 */
export async function checkNow(fileId: string, delivery: AgentDelivery, pane?: string) {
  const answer = await checkDelivery(fileId, delivery.id);
  if (!answer.ok) { toast(told(answer) ?? t('没有查到'), { tone: 'error', pane }); return; }
  takeDelivery(fileId, answer.delivery);
  if (answer.found === null) toast(t('这个工具没法查回执：现在是“{0}”，要确认就去原会话看看', deliveryWord(answer.delivery.state)), { pane, action: t('复制会话 ID'), onAction: () => void copySessionId(answer.delivery, pane) });
  else if (answer.found === false) toast(t('工具那边还没有这次投递：现在是“{0}”', deliveryWord(answer.delivery.state)), { pane });
  else toast(t('现在是“{0}”', deliveryWord(answer.delivery.state)), { pane });
}

/** 重发结果未知的一次（同一个投递 id、同一段字） */
export async function retryNow(fileId: string, delivery: AgentDelivery, pane?: string) {
  const text = textOf(delivery.id);
  if (text === null) { toast(t('这次发出去的字已经不在了：从「发送给 Agent…」重新发送'), { tone: 'error', pane }); return; }
  const answer = await retryDelivery(fileId, delivery.id, text);
  if (!answer.ok) {
    if (answer.delivery && typeof answer.delivery === 'object') takeDelivery(fileId, answer.delivery as AgentDelivery);
    toast(told(answer) ?? t('没有重发'), { tone: 'error', duration: 6000, pane });
    return;
  }
  takeDelivery(fileId, answer.delivery);
  toast(t('已重发'), { pane, routine: true });
}

/** 复制会话 ID（去原会话核对） */
export async function copySessionId(delivery: { sessionId: string }, pane?: string) {
  try {
    await navigator.clipboard.writeText(delivery.sessionId);
    toast(t('已复制会话 ID：去原会话核对'), { pane });
  } catch {
    toast(t('没有复制'), { tone: 'error', pane });
  }
}
