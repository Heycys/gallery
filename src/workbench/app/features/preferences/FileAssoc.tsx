import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { IconName } from '../../components/icons';
import { closePopover } from '../../components/Popover';
import { createStore, useStore } from '../../lib/store';
import { language, t } from '../../../../shared/i18n/index.mjs';
import { AboutCard } from './AboutCard';

/**
 * 设置 › 默认打开方式…（桌面版的窗口里才有；文件关联计划 FA5、3.6；docs/workbench.md「Install Skill and Check for updates」）：一张卡片，说 Gallery
 * 有没有出现在系统「打开方式」的候选里、候选的是哪些文件，和在哪里把它设成默认。**只读、只指路**：Gallery 从不自己写默认程序，也不碰
 * 系统记着的用户的选择；按钮只是打开系统自己的「默认应用」设置页，由用户在那里改。外壳给的东西（window.galleryDesktop.fileTypes，
 * desktop/main/assoc.cjs）：{ platform, registered, types: [{ ext, name }], canOpenSettings }，每种类型的名字按页面的语言。
 * 外壳没有这个函数（浏览器、旧的外壳）：菜单里没有这一项。每种情形（data-state）：
 * - registered（Windows 已登记）：“Gallery 已经出现在系统「打开方式」的候选里，没有改动这些文件现在的默认程序。”、一行灰字列出格式、一行扩展名、
 *   “想双击就用 Gallery 打开，在系统设置里把 Gallery 设为这些文件的默认应用。”、淡蓝的「打开系统的默认应用设置」；
 * - unknown（Windows 读不到登记）：同样，第一句换成“没能读到……”，按钮照样给；
 * - unregistered（从源码运行、安装时带了 /NOASSOC）：说这一份没有登记、重新安装就会登记，没有按钮；
 * - mac（macOS 的安装包）：第一句和格式行同上，然后是访达里设默认的步骤，没有按钮（系统没有直达的页面）；
 * - macSource（macOS 从源码运行）、other（别的系统）：一句话，没有按钮。
 * 钩子：.about-card[data-card="assoc"][data-state]、.about-text、.about-detail、.about-exts、.about-defaults
 */

interface FileTypes {
  platform: string;
  registered: boolean | null;
  types: { ext: string; name: string }[];
  canOpenSettings: boolean;
}
interface AssocApi {
  fileTypes?: (language?: string) => Promise<FileTypes | null>;
  openDefaultApps?: () => Promise<boolean>;
}
const assocApi = (): AssocApi | null => {
  const api = (window as Window & { galleryDesktop?: AssocApi }).galleryDesktop;
  return api && typeof api === 'object' ? api : null;
};
/** 外壳有读这件事的函数时才有这一项（计划 1.2：工作台可能比外壳新，也可能旧） */
export const hasFileAssoc = () => typeof assocApi()?.fileTypes === 'function';

const openStore = createStore(false);
export function openFileAssoc() {
  closePopover();
  openStore.set(true);
}
const close = () => openStore.set(false);

export function FileAssocHost() {
  const open = useStore(openStore);
  return open ? createPortal(<FileAssocCard />, document.body) : null;
}

type State = 'loading' | 'registered' | 'unknown' | 'unregistered' | 'mac' | 'macSource' | 'other' | 'failed';
export const stateOf = (info: FileTypes | null, failed: boolean): State => {
  if (failed || (info && !Array.isArray(info.types))) return 'failed';
  if (!info) return 'loading';
  if (info.platform === 'win32') return info.registered === true ? 'registered' : info.registered === false ? 'unregistered' : 'unknown';
  if (info.platform === 'darwin') return info.registered ? 'mac' : 'macSource';
  return 'other';
};

/** 每种情形的图标和颜色 */
const LOOK: Record<State, { icon: IconName | 'spinner'; tone: 'plain' | 'blue' | 'green' | 'amber' }> = {
  loading: { icon: 'spinner', tone: 'plain' },
  registered: { icon: 'external', tone: 'blue' },
  unknown: { icon: 'external', tone: 'plain' },
  unregistered: { icon: 'migInfo', tone: 'plain' },
  mac: { icon: 'external', tone: 'blue' },
  macSource: { icon: 'migInfo', tone: 'plain' },
  other: { icon: 'migInfo', tone: 'plain' },
  failed: { icon: 'warn', tone: 'amber' },
};

/** 名字按类型合并（.md 和 .markdown 是同一种“Markdown 文档”）：每个名字一次，照名单的顺序 */
const namesOf = (types: FileTypes['types']) => [...new Set(types.map(one => one.name))];

function FileAssocCard() {
  const [info, setInfo] = useState<FileTypes | null>(null);
  const [failed, setFailed] = useState(false);
  const [refused, setRefused] = useState(false);
  const turn = useRef(0);
  const read = useCallback(() => {
    const mine = ++turn.current;
    setInfo(null);
    setFailed(false);
    const api = assocApi();
    Promise.resolve(api?.fileTypes?.(language)).then(answer => {
      if (mine !== turn.current) return;
      if (answer && typeof answer === 'object') setInfo(answer);
      else setFailed(true);
    }, () => { if (mine === turn.current) setFailed(true); });
  }, []);
  useEffect(() => {
    read();
    return () => { turn.current++; };
  }, [read]);
  const state = stateOf(info, failed);
  const look = LOOK[state];
  const types = info?.types ?? [];
  const settings = () => {
    setRefused(false);
    Promise.resolve(assocApi()?.openDefaultApps?.()).then(done => { if (done !== true) setRefused(true); }, () => setRefused(true));
  };
  const list = (
    <>
      <p className="about-detail">{namesOf(types).join(language === 'zh' ? '、' : ', ')}</p>
      <p className="about-detail about-exts">{types.map(one => one.ext).join('  ')}</p>
    </>
  );
  const setDefault = <p className="about-text">{t('想双击就用 Gallery 打开，在系统设置里把 Gallery 设为这些文件的默认应用。')}</p>;
  return (
    <AboutCard card="assoc" title={t('用 Gallery 打开文件')} icon={look.icon} tone={look.tone} onClose={close} state={state} className="about-assoc">
      {state === 'loading' && <p className="about-text about-muted" aria-live="polite">{t('正在读取…')}</p>}
      {state === 'failed' && (
        <>
          <p className="about-text">{t('没能读到系统里的登记情况，过一会儿再试。')}</p>
          <div className="dialog-actions">
            <button type="button" className="dialog-btn primary about-retry" onClick={read}>{t('重试')}</button>
          </div>
        </>
      )}
      {(state === 'registered' || state === 'unknown') && (
        <>
          <p className="about-text">{state === 'registered' ? t('Gallery 已经出现在系统「打开方式」的候选里，没有改动这些文件现在的默认程序。') : t('没能读到 Gallery 有没有出现在系统「打开方式」的候选里。Gallery 没有改动这些文件现在的默认程序。')}</p>
          {list}
          {setDefault}
          {refused && <p className="about-text about-warn">{t('没能打开系统的设置页。')}</p>}
          {info?.canOpenSettings && (
            <div className="dialog-actions">
              <button type="button" className="dialog-btn primary about-defaults" onClick={settings}>{t('打开系统的默认应用设置')}</button>
            </div>
          )}
        </>
      )}
      {state === 'unregistered' && <p className="about-text">{t('这一份 Gallery 没有登记到系统的「打开方式」里（从源码运行，或者安装时跳过了）。重新安装就会登记。')}</p>}
      {state === 'mac' && (
        <>
          <p className="about-text">{t('Gallery 已经出现在系统「打开方式」的候选里，没有改动这些文件现在的默认程序。')}</p>
          {list}
          <p className="about-text">{t('想双击就用 Gallery 打开：在访达里选中一个这种文件 › 显示简介 › 打开方式 选 Gallery › 全部更改…')}</p>
        </>
      )}
      {state === 'macSource' && <p className="about-text">{t('这一份 Gallery 是从源码运行的，没有登记到系统的「打开方式」里。装上桌面版的安装包就会登记。')}</p>}
      {state === 'other' && <p className="about-text">{t('这个系统上，Gallery 还没有登记到「打开方式」里。')}</p>}
    </AboutCard>
  );
}
