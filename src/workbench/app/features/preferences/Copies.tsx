import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../../../shared/i18n/index.mjs';
import { useStore } from '../../lib/store';
import { CopyBox } from './AboutCard';
import { behindSaid, copiesStore, markCopiesSeen, openCopies, readCopies, syncCopies, type Copies } from './copies-state';
import { updateStore } from './update-check';

/** npm 那份没更新成：为什么（src/cli/update.mjs 的 action 和 npm 自己的错误码） */
function whyNpm({ action, code, to }: NonNullable<NonNullable<Copies['last']>['npm']>) {
  if (action === 'no-permission') return t('npm 放命令的文件夹写不进去。检查它的写入权限、关掉正在用这个命令的程序后再试，或者在终端运行：');
  if (action === 'busy') return t('另一次 npm 更新还没做完，等它做完再试。');
  if (action === 'no-npm') return t('没有找到 npm，可以在终端运行：');
  if (action === 'wrong-prefix') return t('它是用另一个 Node 装的，请在装它的那个终端环境里运行：');
  if (code === 'ETARGET') return t('npm 的源里还没有 {0}，过一会儿再试。', to);
  if (/^(ENOTFOUND|EAI_AGAIN|ECONN\w+|ETIMEDOUT|EHOSTUNREACH|ERR_SOCKET_TIMEOUT)$/.test(code ?? '')) return t('没能连上 npm。检查网络或代理后再试，或者在终端运行：');
  return t('npm 没有更新成，可以再试一次，或者在终端运行：');
}

/**
 * 关于 Gallery 里的一行（0.5.4，docs/workbench.md **One version**）：几份 Gallery 的版本不一样时说清哪一份是哪一版，右边「一键同步」；
 * 都一样时什么都没有。桌面版旧的那种没有这个按钮（更新桌面版是上面「检查更新」的事），它已经写着有新版本时这一行不出。
 * 同步不动的 Skill（left）还旧着时，写有几份、更新它们的命令。
 * 钩子：.about-copies[data-state]（differ、running、lost、done、failed、desktop、left）、.about-sync
 */
export function CopiesView() {
  const { now, ended, unanswered } = useStore(copiesStore);
  const app = useStore(updateStore, state => state.result);
  const offered = app?.state === 'newer' || app?.state === 'noInstaller';
  const [copied, setCopied] = useState('');
  const area = useRef<HTMLDivElement>(null);
  const hadFocus = useRef(false);
  const running = !!now?.running;
  useEffect(() => {
    openCopies();
    // 照给出的命令在终端里更新了再回来：重新读一次
    const again = () => { if (document.visibilityState === 'visible') void readCopies().catch(() => {}); };
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, []);
  // 在做的时候每秒问一次。问不到也接着问：从 npm 那份起的服务换好自己的包以后会重新启动
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => void readCopies().catch(() => {}), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  useEffect(markCopiesSeen, [now]);
  const { behind = null, skills = [], left = [], last = null, newest = null } = now ?? {};
  // 上一次 npm 那份没成，而且还是那时的版本（没有自己更新过、桌面版也没又升）。sync-pending：它更新好了，差的是 Skill
  const npm = last?.npm && !last.npm.ok && last.npm.action !== 'sync-pending' && (now?.npm?.version ?? null) === last.npm.version && (!behind || behind.to === last.npm.to) ? last.npm : null;
  // 桌面版旧时先说桌面版，Skill 由更新好的那一份自己带上来
  const old = behind ? behind.copy === 'npm' : !!skills.length;
  // npm 那一份整个不在了：一键同步不会替用户装，给他装回来的命令。换到一半停了、包还在的，behind 写着，重试就重新装
  const gone = !!npm && !now?.npm;
  const pending = last?.skills?.pending.filter(folder => skills.some(skill => skill.folder === folder)) ?? [];
  const failed = gone || (old && !!last && !last.ok && (!last.npm || last.npm.ok || !!npm || !!pending.length));
  const done = ended && last?.ok !== false && !behind && !skills.length;
  // 从 npm 那份起的服务，自己的包被换掉时会停，装好了才回来
  const lost = running && unanswered > 5;
  const state = !now?.changes ? '' : lost ? 'lost' : running ? 'running' : failed ? 'failed' : old ? 'differ' : done ? 'done' : behind ? (offered ? '' : 'desktop') : left.length ? 'left' : '';
  // 按钮没了（做完了）时，键盘焦点留在这一行，不掉到对话框外面
  useLayoutEffect(() => {
    if (state === 'running') return;
    if (hadFocus.current && document.activeElement === document.body) area.current?.focus({ preventScroll: true });
    hadFocus.current = false;
  }, [state]);
  if (!state) return null;

  const leaves = (state === 'done' || state === 'left') && !!left.length;
  const text = state === 'done'
    ? leaves ? t('能一起更新的都已经是 {0} 了。', newest)
      : last?.skills?.updated.length ? t('都已经是 {0} 了，新开的 Agent 会话会读到新的 Skill。', newest) : t('都已经是 {0} 了。', newest)
    : state === 'lost' ? t('没有连上本地服务')
    : state === 'failed' && gone ? t('命令行（npm）没有装好')
    : behind && (behind.copy === 'npm' || state === 'desktop') ? behindSaid(behind)
    : t('有 {0} 份 Agent 的 Skill 还是旧版本', skills.length || left.length);
  // npm 的源里还没有那一版时，在终端里运行也一样装不上
  const command = leaves ? left.map(skill => skill.command).join('\n') : state === 'failed' && npm?.code !== 'ETARGET' ? npm?.command : undefined;
  return (
    <div ref={area} className="about-copies" data-setting="copies" data-state={state} role="status" tabIndex={-1}>
      <div className="about-copies-row">
        <p className="about-text">{text}</p>
        {(state === 'running' || state === 'differ' || (state === 'failed' && !gone)) && (
          <button type="button" className="dialog-btn primary about-sync" aria-busy={running} aria-disabled={running}
            onClick={() => { if (running) return; hadFocus.current = true; setCopied(''); void syncCopies(); }}>
            {running ? <><span className="about-spinner" aria-hidden="true" />{t('同步中')}</> : failed ? t('重试') : t('一键同步')}
          </button>
        )}
      </div>
      {state === 'desktop' && <p className="about-detail">{app?.distribution === 'desktop' && app.state === 'latest' ? t('桌面版还没有 {0} 的安装包，有了以后会提示你更新。', behind?.to) : t('在桌面版的窗口里点「检查更新」来更新它。')}</p>}
      {state === 'lost' && <p className="about-detail">{t('更新 npm 的命令时它会停一会儿，装好以后自己恢复。等了很久还没恢复的话，在终端运行 gallery open。')}</p>}
      {state === 'done' && last?.skills?.kept.map(({ folder, kept }) => <p key={folder} className="about-detail">{t('原来的 {0} 里有你自己的文件，整个文件夹留在 {1}', folder, kept)}</p>)}
      {leaves && <p className="about-detail">{t('{0} 份 Skill 不会自动更新，因为它们在 git 仓库里、是链接、属于某个项目，或者是最早的版本。要更新的话，在终端运行：', left.length)}</p>}
      {state === 'failed' && !!pending.length && <p className="about-detail">{t('Skill 的文件夹写不进去，检查它的写入权限后再试：{0}', pending.join(t('、')))}</p>}
      {state === 'failed' && (npm || !pending.length) && <p className="about-detail">{npm ? whyNpm(npm) : t('同步没有做完，过一会儿再试。')}</p>}
      {command && <CopyBox text={command} copied={copied === command} onCopied={() => setCopied(command)} said={t('已复制命令')} mono />}
    </div>
  );
}
