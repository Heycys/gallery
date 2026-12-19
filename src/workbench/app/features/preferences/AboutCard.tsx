import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import type { IconName } from '../../components/icons';
import { toast } from '../../components/Toast';
import { useDimFadesOut } from '../../lib/afterimage';
import { pushLayer } from '../../lib/layers';
import { useModalFocus } from '../../lib/modalFocus';
import { cls } from '../../lib/util';
import { t } from '../../../../shared/i18n/index.mjs';
import './about.css';

/**
 * 设置 › 安装 Skill… 和 检查更新… 的卡片外壳（docs/workbench.md「Install Skill and Check for updates」）：居中偏上的一张卡片
 * （确认对话框那一层的样子：.dialog 的底、圆角、阴影，后面一层暗色，离顶上 18%），左上一枚圆角方块的图标（状态的颜色），标题，
 * 标题下面可以有一行灰字（sub），右上一个关闭；Esc、点暗色、关闭按钮都关上，暗色淡出。打开时焦点给卡片本身（按钮平时没有底，键盘走到时才有），Tab 在里面转。
 * 钩子：.about-overlay、.about-card[data-card]、.about-badge[data-tone]、.about-close
 */
export function AboutCard({ card, title, sub, icon, tone = 'plain', onClose, children, className, state }: {
  card: string;
  title: string;
  /** 标题下面一行灰字（桌面版的窗口里外壳和后台服务的版本不一样时，写出两个） */
  sub?: string | null;
  icon: IconName | 'spinner';
  tone?: 'plain' | 'blue' | 'green' | 'amber';
  onClose: () => void;
  children: ReactNode;
  className?: string;
  state?: string;
}) {
  const overlay = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  useModalFocus(ref, () => ref.current);
  useDimFadesOut(overlay);
  useEffect(() => pushLayer(onClose), [onClose]);
  return (
    <div ref={overlay} className="modal dialog-overlay about-overlay" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className={cls('dialog about-card', className)} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} data-card={card} data-state={state}>
        <div className="about-head">
          <span className="about-badge" data-tone={tone} aria-hidden="true">{icon === 'spinner' ? <span className="about-spinner" /> : <Icon name={icon} />}</span>
          <span className="about-heading"><span className="about-title">{title}</span>{sub && <span className="about-sub">{sub}</span>}</span>
          <button type="button" className="icon-btn about-close" aria-label={t('关闭')} data-tip={t('关闭')} onClick={onClose}><Icon name="close" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** 一段字里用反引号括起来的（命令、参数）显示成等宽的小块；复制的还是原来的字，反引号在里面（Agent 认得出哪些是命令） */
export function WithCode({ text }: { text: string }) {
  return <>{text.split('`').map((part, index) => (index % 2 ? <code key={index}>{part}</code> : part))}</>;
}

/**
 * 一段可以复制的字（安装 Skill 的提示词、npm 的升级命令）：淡灰的框，字可以选；右下角「复制」，复制以后变成「已复制」，
 * 提示条说一句（said）。没能写进剪贴板时提示为什么。钩子：.about-say[data-copy]、.about-copy
 */
export function CopyBox({ text, copied, onCopied, said, mono = false, disabled = false, shown }: {
  text: string;
  copied: boolean;
  onCopied: () => void;
  said: string;
  mono?: boolean;
  disabled?: boolean;
  shown?: ReactNode;
}) {
  const copy = () => {
    navigator.clipboard?.writeText(text).then(() => {
      onCopied();
      toast(said, { routine: true });
    }, () => toast(t('没能复制：浏览器不允许写剪贴板。'), { tone: 'error' }));
  };
  return (
    <div className={cls('about-say', mono && 'mono')} data-copy={text}>
      <div className="about-say-text">{shown ?? text}</div>
      <button type="button" className={cls('about-copy', copied && 'done')} disabled={disabled} onClick={copy}>
        <Icon name={copied ? 'check' : 'copy'} />
        <span>{copied ? t('已复制') : t('复制')}</span>
      </button>
    </div>
  );
}
