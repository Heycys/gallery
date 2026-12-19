import { useEffect, useState } from 'react';
import { t } from '../../../../shared/i18n/index.mjs';
import { CopyBox } from './AboutCard';
import { desktopApi, readAbout } from './update-check';

// 窗口和服务可能来自不同的安装包。桌面端只从本机外壳读取命令，不执行它。
async function installCommand() {
  const desktop = desktopApi();
  if (desktop?.skillCommand) {
    try {
      const command = await desktop.skillCommand();
      if (typeof command === 'string' && command.trim()) return command;
    } catch { /* 旧外壳或接口不可用，仍可使用服务提供的命令。 */ }
  }
  const about = await readAbout();
  if (!desktop) {
    // 浏览器只接受固定的来源名称。命令、路径和版本号都不从地址栏读取。
    const from = new URLSearchParams(location.search).get('galleryFrom');
    if (from === 'npm') return 'gallery';
    if (from === 'npx' && /^\d+\.\d+\.\d+$/.test(about.version)) return `npx -y @heycys/gallery@^${about.version}`;
  }
  return about.command;
}

function skillPrompt(command: string) {
  const request = t('请用本机已有的 Gallery 为我安装 Skill，装好后告诉我版本号。');
  const exact = `${command} skill install`;
  return { request, exact, prompt: command ? `${request}\n\`${exact}\`` : '' };
}

export function SkillInstall({ hint }: { hint: string }) {
  const [command, setCommand] = useState('');
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    installCommand().then(value => { if (live) setCommand(value); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);
  const { request, exact, prompt } = skillPrompt(command);
  const short = command === 'gallery' || command.startsWith('npx ');
  return (
    <div data-card="skill" data-state={command ? 'ready' : failed ? 'failed' : 'loading'}>
      <p className="about-text">{command && !short ? t('复制给 Agent 时会包含本机的完整命令。') : hint}</p>
      {failed
        ? <p className="about-text about-warn">{t('没有连上本地服务，读不到这台电脑上的 gallery 命令。')}</p>
        : <CopyBox text={prompt} copied={copied} onCopied={() => setCopied(true)} said={t('已复制，交给 Agent 就行')} disabled={!command}
            shown={command ? <>{request}<br /><code title={exact}>{short ? exact : 'gallery skill install'}</code></> : <span className="about-loading">{t('正在读取…')}</span>} />}
    </div>
  );
}
