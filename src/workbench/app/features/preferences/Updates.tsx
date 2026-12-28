import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../../../shared/i18n/index.mjs';
import { sizeSaid } from '../../../../shared/media.mjs';
import { CopyBox } from './AboutCard';
import { Icon } from '../../components/Icon';
import { closePopover } from '../../components/Popover';
import { useStore } from '../../lib/store';
import { openSettings, updateRequest } from '../../state/settings';
import { checkUpdates, desktopApi, hasUpdate, installStore, noteResult, openOutside, requestInstall, updateStore } from './update-check';

// Native menu command and the About button share the inline result.
const ask = () => updateRequest.set(n => n + 1);
export function openUpdates() {
  closePopover();
  openSettings('about');
  ask();
}

/** 发布页（没有那一版自己的页时） */
const RELEASES_PAGE = 'https://github.com/Heycys/gallery/releases';

/** 句子里的链接，在系统的浏览器里打开 */
const Outside = ({ href, children }: { href: string; children: string }) => (
  <a className="about-notes" href={href} target="_blank" rel="noopener noreferrer"
    onClick={event => { event.preventDefault(); openOutside(href); }}>{children}</a>
);

/** 平台的名字：没有安装包的那句话里说 */
function platformName(platform: string, arch: string) {
  if (platform === 'win32') return 'Windows';
  if (platform === 'darwin') return arch === 'arm64' ? t('macOS（Apple 芯片）') : t('macOS（Intel）');
  if (platform === 'linux') return 'Linux';
  return platform;
}

// Opening About reads the shell's local install status, even with background checks off.
// Only a button or a native menu command requests a fresh release.
export function UpdateResultView() {
  const check = useStore(updateRequest);
  const result = useStore(updateStore, state => state.result);
  const [reply, setReply] = useState({ check: 0, failed: false });
  const [copied, setCopied] = useState(false);
  const native = desktopApi()?.installUpdate;
  const status = useStore(installStore);
  const install = native ? status : null;
  const area = useRef<HTMLDivElement>(null);
  const hadFocus = useRef(false);
  const rememberFocus = () => { hadFocus.current = !!area.current?.contains(document.activeElement); };
  const recheck = () => { rememberFocus(); ask(); };
  const request = (action: 'download' | 'install', latest?: string) => {
    rememberFocus();
    void requestInstall(action, latest);
  };
  useEffect(() => { void requestInstall('status'); }, []);
  useEffect(() => {
    if (!check) return;
    let current = true;
    setCopied(false);
    checkUpdates({ now: true }).then(answer => {
      if (!current) return;
      rememberFocus();
      noteResult(answer);
      setReply({ check, failed: false });
    }, () => {
      if (!current) return;
      rememberFocus();
      setReply({ check, failed: true });
    });
    return () => { current = false; };
  }, [check]);
  const { phase, percent, bytes, size, reason } = install ?? {};
  const active = phase === 'downloading' || phase === 'restarting' || phase === 'ready';
  const state = active ? phase : check !== reply.check ? 'checking' : reply.failed ? 'offline'
    : !result || (!check && !hasUpdate(result)) ? 'idle'
    : result.state === 'unknown' || result.state === 'off' ? 'offline' : result.state;
  const error = phase === 'error' && (!install?.latest || install.latest === result?.latest) ? reason ?? 'network' : null;
  const manual = !native || phase === 'manual' || result?.via === 'page';
  const retry = state === 'offline' || state === 'refused';
  const statusKnown = !native || !!install;
  // Keep keyboard focus in the dialog when a completed action removes its own button.
  useLayoutEffect(() => {
    const panel = area.current;
    if (panel && hadFocus.current && (document.activeElement === document.body || document.activeElement === panel)) {
      (panel.querySelector<HTMLElement>('button.primary, .about-copy, .setting-action') ?? panel).focus({ preventScroll: true });
    }
    hadFocus.current = false;
  }, [state]);
  const notes = result?.page ?? RELEASES_PAGE;
  return (
    <div ref={area} className="about-check" data-setting="updates" tabIndex={-1} aria-busy={!statusKnown}>
      {statusKnown && !active && !retry && state !== 'newer' && state !== 'noInstaller' && (
        <button type="button" className="setting-action dialog-btn" onClick={recheck}>
          <Icon name="update" />{t('检查更新')}
        </button>
      )}
      {statusKnown && state !== 'idle' && <div className="settings-update about-updates" role="status" data-card="updates" data-state={state}>
        {state === 'checking' && <p className="about-text about-muted">{t('正在检查…')}</p>}
        {active && install && <>
          <p className="about-text">{phase === 'ready' ? t('{0} 已下载', install.latest)
            : phase === 'restarting' ? t('正在准备重启…')
            : install.checking ? t('正在检查安装包…')
            : t('正在下载 {0}…', install.latest)}{phase === 'downloading' && percent != null ? ' ' + percent + '%' : ''}</p>
          <div className="dialog-actions">
            {phase === 'ready'
              ? <button type="button" className="dialog-btn primary about-install" onClick={() => request('install', install.latest)}>{t('重启并更新')}</button>
              : phase === 'downloading' && percent != null
                ? <div className="about-loading">
                  <span className="about-progress" aria-hidden="true"><span style={{ width: percent + '%' }} /></span>
                  {bytes != null && size != null && <p className="about-detail">{t('已下载 {0}，共 {1}', sizeSaid(bytes), sizeSaid(size))}</p>}
                </div>
                : <span className="about-spinner" aria-hidden="true" />}
          </div>
          {install.slow && <p className="about-detail">{t('下载比较慢，')}<Outside href={result?.download ?? RELEASES_PAGE}>{t('用浏览器下载安装包')}</Outside></p>}
        </>}
        {state === 'newer' && result && (
          <>
            <p className="about-text">{t('有新版本 {0}，', result.latest)}<Outside href={notes}>{t('查看更新说明')}</Outside></p>
            {result.source === 'npm' ? <>
              <p className="about-detail">{t('在终端运行以下命令更新。')}</p>
              <CopyBox text={result.command ?? ''} copied={copied} onCopied={() => setCopied(true)} said={t('已复制命令')} mono />
            </> : <>
              {error && <p className="about-detail">{error === 'integrity' ? t('安装包校验失败，已停止更新。')
                : error === 'changed' ? t('发布版本已变化，请重新检查。')
                : error === 'refused' ? t('GitHub 暂时不让查，过一会儿再试。') : t('未能完成更新，可以重试或从发布页安装。')}</p>}
              <div className="dialog-actions">
                <button type="button" className="dialog-btn primary about-download" onClick={() => {
                  if (manual) { if (result.download) openOutside(result.download); }
                  else if (error === 'changed') { installStore.set({ phase: 'idle' }); recheck(); }
                  else if (result.latest) void request('download', result.latest);
                }}>{manual && native ? t('手动下载') : error ? t('重试') : t('下载')}</button>
              </div>
            </>}
          </>
        )}
        {state === 'noInstaller' && result && (
          <>
            <p className="about-text">{t('{0} 已经发布，但还没有 {1} 的安装包。', result.latest, platformName(result.platform, result.arch))}</p>
            <div className="dialog-actions">
              <button type="button" className="dialog-btn primary about-page" onClick={() => openOutside(result.page ?? RELEASES_PAGE)}>{t('查看发布页')}</button>
            </div>
          </>
        )}
        {state === 'npx' && <p className="about-text">{t('你是用 npx 运行的，下次运行时 npx 会自己取新版。')}</p>}
        {state === 'latest' && result && <p className="about-text">{t('已是最新版本 {0}。', result.version)}</p>}
        {state === 'dev' && result && <p className="about-text">{t('开发版本 {0}（从源码运行），不检查更新。', result.version)}</p>}
        {retry && (
          <>
            <p className="about-text">{state === 'refused' ? t('GitHub 暂时不让查，过一会儿再试。') : reply.failed ? t('没有连上本地服务，过一会儿再试。') : result?.source === 'github' ? t('没能连上 GitHub。检查网络或代理后再试。') : t('没能连上 npm。检查网络或代理后再试。')}</p>
            <div className="dialog-actions">
              <button type="button" className="dialog-btn primary about-retry" onClick={recheck}>{t('重试')}</button>
            </div>
          </>
        )}
      </div>}
    </div>
  );
}
