import { t } from '../../../../shared/i18n/index.mjs';
import { NEW_KEYS } from '../../../../shared/renamed-storage.mjs';
import { toast } from '../../components/Toast';
import { createStore } from '../../lib/store';
import { storage } from '../../lib/util';
import { whenDrawn } from '../../state/spareWindow';
import { navStore } from '../../state/navigation';
import { editToken } from '../../workspace/api';
import { elsewhere, workbenchDrawn } from '../welcome/welcome';

/**
 * 这台电脑上的几份 Gallery（桌面版、npm 装的命令、各 Agent 的 Skill）各是哪一版，和「一键同步」（0.5.4，docs/workbench.md
 * 「Install Skill and Check for updates」的 **One version**）：问服务（GET /__gallery/copies，只看文件，不连网），做也是服务做
 * （POST，src/server/copies.mjs）：几个窗口看到的是同一次，关上设置、换个窗口再回来还看得到它在做。画的在 Copies.tsx，
 * 设置旁边的图标在 Sidebar.tsx。
 */
export interface Copies {
  ok: boolean;
  /** 这一份 Gallery 管不管（从源码、npx 运行的不管，什么都不说） */
  changes: boolean;
  running: boolean;
  desktop: { version: string } | null;
  /** version 是 null：npm 换到一半停了，包还在、命令没有了 */
  npm: { version: string | null } | null;
  /** 桌面版和 npm 那份里旧的那个，to 是另一份的版本；npm 那份没有装好时 version 是 null */
  behind: { copy: 'npm' | 'desktop'; version: string | null; to: string } | null;
  newest: string | null;
  /** 比 newest 旧、同步时会更新的 Skill */
  skills: { folder: string; version: string | null; to: string }[];
  /** 比 newest 旧、同步时不动的 Skill（在 git 仓库里、是链接、属于一个项目、最早那种整套工具），和更新它要运行的命令 */
  left: { folder: string; version: string | null; to: string; why: string; command: string }[];
  /** 服务这次运行以来，最近一次同步是怎么结束的 */
  last: null | {
    ok: boolean;
    npm: { ok: boolean; action: string; version: string | null; to: string; code?: string | null; command?: string } | null;
    /** kept：更新了的里面，原来的文件夹有用户自己的文件的，那个文件夹挪到了哪里 */
    skills: { updated: string[]; pending: string[]; kept: { folder: string; kept: string }[] } | null;
  };
}

/**
 * ended：在这个页面上看着它做完的（从上一次打开「关于 Gallery」算起），说一句做完了；seen：看过的那一对版本；
 * unanswered：接连几次没读到（服务没有回答）
 */
export const copiesStore = createStore<{ now: Copies | null; ended: boolean; seen: string | null; unanswered: number }>({ now: null, ended: false, seen: storage.get<string>(NEW_KEYS.copiesSeen), unanswered: 0 });

const show = (now: Copies) => copiesStore.set(state => ({ ...state, now, unanswered: 0, ended: !now.running && (state.ended || !!state.now?.running) }));

let turn = 0;
/** 读一次；读的时候又读了一次、或者点了同步的，这一次的不算 */
export async function readCopies() {
  const mine = ++turn;
  try {
    const response = await fetch('/__gallery/copies');
    if (!response.ok) throw new Error(String(response.status));
    const now = (await response.json()) as Copies;
    if (mine === turn) show(now);
  } catch (error) {
    copiesStore.set(state => ({ ...state, unanswered: state.unanswered + 1 }));
    throw error;
  }
}

/** 打开「关于 Gallery」：上一次说过的“做完了”不再说，重新读一次 */
export function openCopies() {
  copiesStore.set(state => ({ ...state, ended: false }));
  void readCopies().catch(() => {});
}

/** 「一键同步」：服务已经在做（别的窗口点的）时就是加入那一次。请求没送到、服务不肯时照原样放回，说为什么 */
export async function syncCopies() {
  const before = copiesStore.get().now;
  if (!before || before.running) return;
  ++turn;
  show({ ...before, running: true, last: null });
  const ask = async (fresh = false): Promise<Copies> => {
    const response = await fetch('/__gallery/copies', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gallery-Token': await editToken(fresh) }, body: '{}' });
    const answer = await response.json();
    if (answer.reason === 'token' && !fresh) return ask(true);
    if (!response.ok) throw new Error(answer.message ?? String(response.status));
    return answer;
  };
  try {
    show(await ask());
  } catch (error) {
    copiesStore.set(state => ({ ...state, now: before, ended: false }));
    toast(t('没能开始同步：{0}', error instanceof Error ? error.message : String(error)), { tone: 'error' });
  }
}

const pairOf = ({ copy, version, to }: NonNullable<Copies['behind']>) => [copy, version, to].join(' ');

/** 哪一份是哪一版，一句话：关于 Gallery 那一行和设置旁边的提示都用它 */
export const behindSaid = ({ copy, version, to }: NonNullable<Copies['behind']>) =>
  !version ? t('命令行（npm）没有装好') : copy === 'npm' ? t('命令行（npm）还是 {0}，桌面版是 {1}', version, to) : t('桌面版还是 {0}，命令行（npm）是 {1}', version, to);

/** 设置旁边要不要提醒：命令行那份比桌面版旧，这一对版本还没在关于里看过。桌面版旧的由它自己的「有新版本」说；Skill 平时自己跟上 */
export const reminderOf = ({ now, seen }: { now: Copies | null; seen: string | null }) =>
  now?.behind?.copy === 'npm' && !now.running && pairOf(now.behind) !== seen ? now.behind : null;

/** 在关于里看过这一对版本了：这个浏览器里不再提醒同一对 */
export function markCopiesSeen() {
  const { now, seen } = copiesStore.get();
  const pair = now?.behind && pairOf(now.behind);
  if (!pair || pair === seen) return;
  storage.set(NEW_KEYS.copiesSeen, pair);
  copiesStore.set(state => ({ ...state, seen: pair }));
}

/** 文档画出来以后再等这么久，才问（毫秒）：编辑器这时在准备，不去挤它 */
const AFTER = 2000;

/**
 * 工作台打开时问一次（App.tsx）：等列表读到、文档画出来、再过 AFTER、浏览器空下来，不占打开的时间。
 * 嵌入的面板、单独看一个文件、演示、小窗口里不问（welcome.ts elsewhere）
 */
export function followCopies(): () => void {
  let cancelled = false;
  let timer = 0;
  const ask = () => { if (!cancelled) void readCopies().catch(() => {}); };
  const later = () => {
    if (cancelled) return;
    timer = window.setTimeout(() => {
      const idle: typeof window.requestIdleCallback | undefined = window.requestIdleCallback; // Safari 没有
      if (idle) idle(ask, { timeout: 10_000 }); else ask();
    }, AFTER);
  };
  if (!elsewhere()) void workbenchDrawn().then(ready => {
    if (!ready || cancelled) return;
    // 列表读到以后 navigation.ts 才定下打开哪一篇；没有可打开的（空的工作台）就不等它
    window.setTimeout(() => { if (navStore.get().current) whenDrawn(later); else later(); }, 0);
  });
  return () => { cancelled = true; window.clearTimeout(timer); };
}
