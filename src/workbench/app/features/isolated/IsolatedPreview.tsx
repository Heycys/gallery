import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../components/Icon';
import { closePopover } from '../../components/Popover';
import { pushLayer } from '../../lib/layers';
import { createStore, useStore } from '../../lib/store';
import { previewUrl } from '../report/ReportView';
import { themeOf, themeStore } from '../../state/theme';
import { post } from '../../workspace/api';
import { t } from '../../../../shared/i18n/index.mjs';
import './isolated.css';

/**
 * 隔离预览（顶栏「更多」）：整篇文档照普通网页那样在沙盒里只读显示，文档自己的脚本在那里运行（docs/render.md「The trusted page」）。
 * Gallery 显示文档的页面只跑 Gallery 自己的脚本，文档的脚本一行都不跑（图表在图表沙盒的框里画），这里让读者看到它运行的样子：
 * 页面是文档做成离线文件的样子（不写任何文件，也不带工作区的数据），放在图表沙盒的另一个源上：先向服务要一把一次性的钥匙
 * （POST /__gallery/edit/isolated-key，带令牌：文档自己的页面拿不到，嵌不进它），<文档的地址>?isolated&key=… 转过去；
 * 那边是沙盒自己的一页，没有脚本，只框着文档那一页，文档的框只给 allow-scripts，拿不到 Gallery 的接口、别的文档和工作台，
 * 也走不到别的地址。上面一条说明这是什么和「退出」，Esc 也退出。
 * 工作台是浅色还是深色（&theme=）也跟过去：沙盒的那一页和文档一开始就是工作台的那一种，不是先白一下，右边也没有一条白的滚动条底
 * （框的颜色方案和里面的页面不一样时，Chrome 在框后面铺一块不透明的白）。
 */
const isolatedStore = createStore<string | null>(null);

/** 打开这份文档的隔离预览 */
export function openIsolatedPreview(slug: string) {
  closePopover();
  isolatedStore.set(slug);
}

export function IsolatedPreviewHost() {
  const slug = useStore(isolatedStore);
  if (!slug) return null;
  return createPortal(<IsolatedPreview slug={slug} />, document.body);
}

function IsolatedPreview({ slug }: { slug: string }) {
  const close = () => isolatedStore.set(null);
  useEffect(() => pushLayer(close), []);
  // 钥匙拿到以后才给框地址；拿不到（服务不在、文档没了）就是一页空白，退出照常
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    post<{ key: string }>('isolated-key', { slug }, true, { area: 'edit' })
      .then(({ key }) => { if (live) setSrc(`${previewUrl(slug)}?isolated&key=${encodeURIComponent(key)}&theme=${themeOf(themeStore.get())}`); })
      .catch(error => console.error('Gallery isolated preview', error));
    return () => { live = false; };
  }, [slug]);
  return (
    <div className="isolated" role="dialog" aria-modal="true" aria-label={t('隔离预览')}>
      <header className="isolated-bar">
        <Icon name="frame" />
        <span className="isolated-title">{t('隔离预览')}</span>
        <span className="isolated-note" data-tip-cut="">{t('文档自己的脚本在沙盒里运行：只读，拿不到 Gallery 的数据和别的文档')}</span>
        <button className="icon-btn isolated-close" data-tip={t('退出隔离预览')} aria-label={t('退出隔离预览')} onClick={close}>
          <Icon name="close" />
        </button>
      </header>
      {src && <iframe className="isolated-frame" title={t('隔离预览')} src={src} />}
    </div>
  );
}
