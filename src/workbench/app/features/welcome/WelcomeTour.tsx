import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../../../shared/i18n/index.mjs';
import { Icon } from '../../components/Icon';
import { useDimFadesOut } from '../../lib/afterimage';
import { pushLayer } from '../../lib/layers';
import { useModalFocus } from '../../lib/modalFocus';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { WelcomeArt } from './WelcomeArt';
import { closeWelcome, welcomeStore } from './welcome';
import './welcome.css';

/**
 * 入门引导的卡片（welcome.ts 说什么时候出；docs/workbench.md「The welcome tour」）：工作台正中，和别的对话框一个样子（.dialog 的底、
 * 圆角 16、阴影，后面一层暗色，一起淡入淡出）。上面一张图（WelcomeArt），下面一个短标题、两句话（一句一行，中文不在词中间折行）；
 * 底下三格：左边 ‹，正中页码点，右边 ›，最后一页的 › 换成淡蓝底的「开始使用」（右边对齐）。每个按钮翻页时都不挪地方，‹ 一直在左下角。
 * ← → 翻页，× 和 Esc 关上；点暗色不关（一下点歪了引导就没了）。鼠标点 › 翻到最后一页的 0.4 秒内，「开始使用」不接鼠标的点（双击 › 的第二下
 * 落在它上面，不该把引导关了）。
 * 字都是 t()：跟界面的语言走。几页的字叠在同一格里（只显示当前这页），卡片的高按最长的那页定，翻页时不跳。
 * 钩子：.wt-overlay、.wt-card[data-slide]、.wt-dot[aria-current]、.wt-prev、.wt-next、.wt-start、.wt-close
 */
const SLIDES = () => [
  { title: t('添加本地文件夹'), text: [t('在侧栏右上角的新建按钮里选「添加文件夹…」。'), t('文件不会被挪走，Gallery 就地打开和修改。')] },
  { title: t('查看各种文件'), text: [t('Markdown、网页、PDF、图片、表格和代码，点一下就能看。'), t('Markdown 和网页还能直接修改、加批注。')] },
  { title: t('新建 Gallery 文档'), text: [t('点新建按钮建一篇，输入「/」就能插入标题、列表、待办和表格。'), t('改动会自动保存。')] },
  { title: t('让 Agent 来写'), text: [t('在「设置 › 安装 Skill」里复制提示词，发给你的 Agent。'), t('它写的文档会出现在侧栏里。')] },
];

/** 图按卡片的宽缩小（窄窗口里）：画的时候是 560 宽 */
const ART_WIDTH = 560;
const ART_HEIGHT = 264;
/** 鼠标点 › 翻到最后一页以后，「开始使用」这么久不接鼠标的点 */
const START_GUARD = 400;

export function WelcomeHost() {
  const { open, opened } = useStore(welcomeStore);
  return open ? createPortal(<WelcomeCard key={opened} />, document.body) : null;
}

function WelcomeCard() {
  const slides = SLIDES();
  const last = slides.length - 1;
  const [index, setIndex] = useState(0);
  const [from, setFrom] = useState<'next' | 'prev' | null>(null);
  const [scale, setScale] = useState(1);
  const overlay = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const clickedNext = useRef(0);
  const go = (next: number) => {
    const to = Math.max(0, Math.min(last, next));
    if (to === index) return;
    setFrom(to > index ? 'next' : 'prev');
    setIndex(to);
  };
  // 「开始使用」接在 › 的位置上：刚用鼠标点 › 翻过来时（双击的第二下）不关；键盘（detail 为 0）照常
  const start = (e: MouseEvent) => {
    if (e.detail && performance.now() - clickedNext.current < START_GUARD) return;
    closeWelcome();
  };
  const goRef = useRef(go);
  goRef.current = go;
  const indexRef = useRef(index);
  indexRef.current = index;
  useModalFocus(card, () => card.current);
  useDimFadesOut(overlay);
  useEffect(() => pushLayer(closeWelcome), []);
  // ← →：焦点在卡片里（打开时给了卡片本身）或掉在页面上时都翻；带修饰键的不管
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const at = document.activeElement;
      if (at && at !== document.body && !card.current?.contains(at)) return;
      e.preventDefault();
      goRef.current(e.key === 'ArrowRight' ? indexRef.current + 1 : indexRef.current - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // 图按卡片的宽缩放（宽够时 1）
  useLayoutEffect(() => {
    const node = stage.current;
    if (!node) return;
    const fit = () => setScale(Math.min(1, node.clientWidth / ART_WIDTH) || 1);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // 翻到的那一页的按钮没了（最后一页的 › 换成「开始使用」，第一页的 ‹ 不能按）：焦点给另一个，不掉到页面上
  useEffect(() => {
    const at = document.activeElement as HTMLButtonElement | null;
    if (!card.current || (at && card.current.contains(at) && !at.disabled)) return;
    if (at === document.body || !at?.isConnected || at.disabled) card.current.querySelector<HTMLElement>(index === last ? '.wt-start' : '.wt-next')?.focus({ preventScroll: true });
  }, [index, last]);

  const title = t('欢迎使用 Gallery');
  return (
    <div ref={overlay} className="modal dialog-overlay wt-overlay">
      <div ref={card} className="dialog wt-card" role="dialog" aria-modal="true" aria-label={title} aria-roledescription={t('入门引导')}
        tabIndex={-1} data-slide={index + 1}>
        <button type="button" className="icon-btn wt-close" aria-label={t('关闭')} data-tip={t('关闭')} data-sub="Esc" onClick={closeWelcome}><Icon name="close" /></button>
        <div ref={stage} className="wt-stage" aria-hidden="true" style={{ height: Math.round(ART_HEIGHT * scale) }}>
          <div className={cls('wt-art', from && 'from-' + from)} key={index} style={{ transform: scale < 1 ? `scale(${scale})` : undefined }}>
            <WelcomeArt index={index} />
          </div>
        </div>
        <div className="wt-texts" aria-live="polite">
          {slides.map((slide, i) => (
            <div key={i} className={cls('wt-text', i === index && 'on', i === index && from && 'from-' + from)} aria-hidden={i !== index}>
              <h2 className="wt-title">{slide.title}</h2>
              <p className="wt-body">{slide.text.map((line, n) => <span key={n} className="wt-line">{n > 0 && ' '}{line}</span>)}</p>
            </div>
          ))}
        </div>
        <div className="wt-foot">
          <button type="button" className="icon-btn wt-prev" aria-label={t('上一页')} data-tip={t('上一页')} data-sub="←" disabled={index === 0} onClick={() => go(index - 1)}><Icon name="chevronLeft" /></button>
          <div className="wt-dots">
            {slides.map((_, i) => (
              <button key={i} type="button" className="wt-dot" aria-label={t('第 {0} 页，共 {1} 页', i + 1, slides.length)}
                aria-current={i === index ? 'step' : undefined} tabIndex={-1} onClick={() => go(i)}><span /></button>
            ))}
          </div>
          <div className="wt-go">
            {index < last
              ? <button type="button" className="icon-btn wt-next" aria-label={t('下一页')} data-tip={t('下一页')} data-sub="→"
                  onClick={e => { clickedNext.current = e.detail ? performance.now() : 0; go(index + 1); }}><Icon name="chevron" /></button>
              : <button type="button" className="dialog-btn primary wt-start" onClick={start}>{t('开始使用')}</button>}
          </div>
        </div>
      </div>
    </div>
  );
}

