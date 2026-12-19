import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { Icon } from '../../components/Icon';
import type { IconName } from '../../components/icons';
import * as api from '../../workspace/api';
import { sizeSaid } from '../../../../shared/media.mjs';
import { t } from '../../../../shared/i18n/index.mjs';
import { splitName } from '../sidebar/SidebarFolder';
import type { ViewerProps } from './FileView';
import { useStandingNotice } from './notices';
import './media.css';

/**
 * 音频和视频的视图（媒体查看 P6，docs/workbench.md「File views」「Media」）：VIEWERS（FileView.tsx）里 audio、video 两项都是它。
 * - 原生的 <video controls> / <audio controls>（倍速、音量、全屏用 Chrome 自带的控件和它自己的菜单：需求要原生控件，不重画），preload="metadata"，不自动播放；
 *   字节是 entry-file 按段读的（src/server/file-answer.mjs 回 206，拖到哪读到哪），地址带这一版的戳（v=）。不让下载、投屏、画中画（画中画会让切走标签以后还在放）。
 * - 视频居中、占满区域、黑底；音频是居中的一张卡（图标、文件名、事实、整宽的播放条，最宽 640px）。视频文件放得出声音、画不出画面（loadedmetadata 以后
 *   videoWidth 是 0）改成音频的卡，加一句说明。不靠扩展名、也不靠 canPlayType 下结论：放不放得了，以播放器自己说的为准。
 * - 放不了：error 事件（MEDIA_ERR_SRC_NOT_SUPPORTED、MEDIA_ERR_DECODE）说 codec，网络出错说 broken，都交给壳的出错页（fail）。但文件被换时正在取的段会回 412（版本钉住了）
 *   或被服务器掐断，播放器报的错和编码不支持分不开，所以先再读一次 facts：戳变了就是换了一版，不是编码的事（出下面的提示）。
 * - 文件变了（facts 里的戳和播放器拿着的不同）：读出过东西的，底部的提示条上站着「文件已更新 · 重新载入」（notices.ts：和别的提示同一个位置，分屏时在这一栏下面；
 *   这一栏看不见时收起），点了换上新地址、回到原来的时间（不超过新时长）、原来在放就接着放；
 *   还没来得及读出东西（没到 loadedmetadata）的直接换，不问。
 * - 停和放掉：这一栏不是看得见的那一栏（active 假）就暂停；卸下时暂停、去掉 src、load()，服务器的流随即关掉（切走标签、关标签都卸下）。
 */

interface Wish { time: number; playing: boolean }

/** 1:05、1:02:03（读不出来的时长是空的） */
export function clock(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/** 放掉一个播放器拿着的东西：暂停、去掉 src、load()（服务器那头的流随它关掉） */
function release(element: HTMLMediaElement) {
  try {
    element.pause();
    element.removeAttribute('src');
    element.load();
  } catch { /* 已经卸下 */ }
}

export function MediaView({ id, rel, name, row, facts, preview, active, fail, refresh, tell }: ViewerProps) {
  const isVideo = row.id === 'video';
  // 播放器拿着的是哪一版（地址上的戳）
  const [held, setHeld] = useState(preview.stamp);
  // loadedmetadata 读到的：时长，视频有没有画面（videoWidth）
  const [shape, setShape] = useState<{ duration: number; picture: boolean } | null>(null);
  // 这一版读出过东西没有（loadedmetadata）：没读出来的新版来了直接换，读出来过的才问
  const [ready, setReady] = useState(false);
  const element = useRef<HTMLMediaElement | null>(null);
  // 播放器的最近一次：时间、在不在放
  const track = useRef({ time: 0, playing: false });
  // 换版以后要回到的时间和在不在放（读出新版的 loadedmetadata 时用）
  const wish = useRef<Wish | null>(null);
  const asking = useRef(false);
  const root = useRef<HTMLDivElement>(null);

  const src = api.folderEntryFile(id, rel, held);
  const silent = isVideo && shape !== null && !shape.picture;
  const sound = !isVideo || silent;
  const changed = preview.stamp !== held;

  // 播放器。拿掉（卸下，或视频换成音频的卡）时放掉它拿着的东西。开发时 React 的 StrictMode 把刚挂上的 ref 先撤掉再接上（它还在页面里）：
  // 等一拍，看它是不是真的离开了页面，不是的不动，免得把刚挂上的播放器的 src 去掉
  const attach = useCallback((node: HTMLMediaElement | null) => {
    if (node) { element.current = node; return; }
    const gone = element.current;
    element.current = null;
    queueMicrotask(() => { if (gone && !gone.isConnected) release(gone); });
  }, []);

  useEffect(() => { if (!active) element.current?.pause(); }, [active]);

  // 新的一版来了，播放器还没读出过东西：直接换上，不问
  useEffect(() => {
    if (changed && !ready) { wish.current = null; setShape(null); setHeld(preview.stamp); }
  }, [changed, ready, preview.stamp]);

  const reload = () => {
    const node = element.current;
    wish.current = { time: node?.currentTime ?? track.current.time, playing: track.current.playing };
    setReady(false);
    setShape(null);
    setHeld(preview.stamp);
  };

  useStandingNotice(changed && ready && active, t('文件已更新'), { action: t('重新载入'), onAction: () => reload(), where: () => root.current });

  const onMeta = (event: SyntheticEvent<HTMLMediaElement>) => {
    const node = event.currentTarget;
    const duration = node.duration;
    // 时长（视频还有画面的尺寸）告诉顶栏的「···」底部（元信息）
    const picture = node instanceof HTMLVideoElement && node.videoWidth > 0 ? { width: node.videoWidth, height: node.videoHeight } : {};
    if (Number.isFinite(duration)) tell({ duration, ...picture });
    else if (picture.width) tell(picture);
    // 视频的元素读出来没有画面：换成音频的卡（那边新的元素再读一次，原来的时间和在不在放留给它）
    const own = node instanceof HTMLVideoElement;
    if (own && node.videoWidth === 0) { setShape({ duration, picture: false }); return; }
    setReady(true);
    const wanted = wish.current;
    wish.current = null;
    if (wanted) {
      const to = Number.isFinite(duration) ? Math.min(wanted.time, duration) : wanted.time;
      if (to > 0) node.currentTime = to;
      if (wanted.playing) void node.play().catch(() => {});
    }
    setShape(prev => ({ duration, picture: own ? true : prev ? prev.picture : true }));
  };
  const onError = (event: SyntheticEvent<HTMLMediaElement>) => {
    const code = event.currentTarget.error?.code;
    // 1：是自己放掉的（换了地址、卸下）；已经在问了
    if (code === 1 || asking.current) return;
    asking.current = true;
    const stamp = held;
    void refresh().then(fresh => {
      asking.current = false;
      // 换了一版：正在取的段被拒（412）或掐断，不是编码的事，上面出提示
      if (fresh?.preview && fresh.preview.stamp !== stamp) return;
      fail({ kind: code === 2 ? 'broken' : 'codec' });
    });
  };

  const shared = {
    ref: attach,
    src,
    controls: true,
    preload: 'metadata' as const,
    controlsList: 'nodownload noremoteplayback',
    'aria-label': name,
    onLoadStart: () => setReady(false),
    onLoadedMetadata: onMeta,
    onError,
    onTimeUpdate: (event: SyntheticEvent<HTMLMediaElement>) => { track.current.time = event.currentTarget.currentTime; },
    onPlay: () => { track.current.playing = true; },
    // 出错也会停：那不算读者停的（换版以后「原来在放就接着放」要用）
    onPause: (event: SyntheticEvent<HTMLMediaElement>) => { if (!event.currentTarget.error) track.current.playing = false; },
    onEnded: () => { track.current.playing = false; },
  };

  const [stem, ext] = splitName(name);
  const label = (preview.format ?? ext.slice(1)).toUpperCase();
  const line = [label, shape ? clock(shape.duration) : '', sizeSaid(facts.size)].filter(Boolean).join(' · ');
  return (
    <div ref={root} className="file-view-media" data-layout={sound ? 'sound' : 'picture'} data-kind={row.id} data-ready={ready ? '' : undefined} data-changed={changed ? '' : undefined} data-silent={silent ? '' : undefined}>
      {sound ? (
        <div className="media-card">
          <span className="media-card-icon"><Icon name={row.icon as IconName} /></span>
          <p className="media-card-name" data-tip-cut="">{stem}{ext && <span className="media-card-ext">{ext}</span>}</p>
          <p className="media-card-facts">{line}</p>
          {silent && <p className="media-card-said">{t('没有可显示的画面（可能只有声音，或画面的编码这里放不了）')}</p>}
          <audio key="sound" {...shared} />
        </div>
      ) : (
        <video key="picture" {...shared} disablePictureInPicture />
      )}
    </div>
  );
}
