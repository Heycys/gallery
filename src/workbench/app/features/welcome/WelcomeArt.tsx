import type { CSSProperties } from 'react';
import { Icon } from '../../components/Icon';
import type { IconName } from '../../components/icons';
import { cls } from '../../lib/util';

/**
 * 入门引导每一页的图（WelcomeTour.tsx）：照 Gallery 现在的样子画的示意，不是截图。HTML 和 CSS 画的一扇小窗口（侧栏的暖灰、
 * 工作台的图标、主题的颜色变量），里面没有字（字是一条条圆角的灰条），所以中文、英文、浅色、深色共用一套，任何缩放下都清楚。
 * 动的地方很少、很慢（welcome.css 的 wt-* 动画）；减少动态效果时停在每一页最要紧的那一刻（菜单开着、那一项亮着）。
 * 钩子：.wt-scene[data-art]
 */

const I = ({ name, className }: { name: IconName; className?: string }) => <span className={cls('wt-i', className)}><Icon name={name} /></span>;
/** 一条字：宽 w，粗的（标题）或淡的 */
const Bar = ({ w, tone, className }: { w: number; tone?: 'strong' | 'faint'; className?: string }) =>
  <b className={cls('wt-bar', tone && 'wt-' + tone, className)} style={{ width: w } as CSSProperties} />;
const Row = ({ icon, w, className, style }: { icon: IconName; w: number; className?: string; style?: CSSProperties }) =>
  <div className={cls('wt-row', className)} style={style}><I name={icon} /><Bar w={w} /></div>;

/** 侧栏顶上一行：开关、字标、搜索、新建（press：新建按下着） */
function SideTop({ press = false }: { press?: boolean }) {
  return <div className="wt-top">
    <I name="sidebar" />
    <span className="wt-brand" />
    <span className="wt-sp" />
    <I name="search" className="wt-ib" />
    <I name="composeNew" className={cls('wt-ib', press && 'wt-press')} />
  </div>;
}
/** 一栏的标题：小三角和名字 */
const Section = ({ w, className }: { w: number; className?: string }) =>
  <div className={cls('wt-sec', className)}><I name="chevronDown" className="wt-chev" /><Bar w={w} tone="faint" /></div>;

/** 一页文档的样子：大标题，几行字 */
function Page({ lines = [256, 230, 244, 168], className }: { lines?: number[]; className?: string }) {
  return <div className={cls('wt-page', className)}>
    <Bar w={150} tone="strong" className="wt-h1" />
    {lines.map((w, i) => <Bar key={i} w={w} />)}
  </div>;
}

/** 1. 添加本地文件夹：侧栏右上角的新建按钮按下，菜单里「添加文件夹…」亮着；然后侧栏里多出一栏文件夹 */
function AddFolder() {
  return <div className="wt-win">
    <div className="wt-side">
      <SideTop press />
      <Section w={46} />
      <Row icon="page" w={58} />
      <Row icon="page" w={44} />
      <Row icon="page" w={64} />
      <div className="wt-added">
        <Section w={54} />
        <Row icon="fileText" w={50} />
        <Row icon="folderClosed" w={40} />
        <Row icon="fileText" w={60} />
      </div>
    </div>
    <div className="wt-main"><Page lines={[252, 224, 240]} /></div>
    <div className="wt-menu wt-add-menu">
      <Row icon="page" w={70} />
      <Row icon="fileText" w={56} />
      <Row icon="fileMore" w={64} />
      <span className="wt-sep" />
      <Row icon="folderInput" w={74} className="wt-pick" />
    </div>
  </div>;
}

/** 2. 查看各种文件：一栏里 Markdown、网页、PDF、图片、表格、代码；右边轮流打开一张图、一张表、一篇 Markdown（一行加了批注）：先看到的是别的格式，不是批注 */
function Files() {
  return <div className="wt-win">
    <div className="wt-side">
      <SideTop />
      <Section w={52} />
      <Row icon="fileText" w={56} className="wt-r3" />
      <Row icon="web" w={44} />
      <Row icon="filePdf" w={60} />
      <Row icon="fileImage" w={48} className="wt-r1" />
      <Row icon="fileTable" w={54} className="wt-r2" />
      <Row icon="fileCode" w={40} />
    </div>
    <div className="wt-main">
      <div className="wt-view wt-v1">
        <div className="wt-picture"><span className="wt-sun" /><span className="wt-hill" /><span className="wt-hill wt-hill2" /></div>
      </div>
      <div className="wt-view wt-v2">
        <div className="wt-grid">
          {Array.from({ length: 20 }, (_, i) => <span key={i} className={cls('wt-cell', i < 4 && 'wt-head')}><Bar w={[34, 22, 28, 18][i % 4]} tone={i < 4 ? 'faint' : undefined} /></span>)}
        </div>
      </div>
      <div className="wt-view wt-v3">
        <div className="wt-page">
          <Bar w={132} tone="strong" className="wt-h1" />
          <Bar w={240} />
          <span className="wt-mark"><Bar w={196} /></span>
          <Bar w={226} />
          <Bar w={176} />
        </div>
        <span className="wt-note"><I name="annotate" /></span>
      </div>
    </div>
  </div>;
}

/** 3. 新建 Gallery 文档：新的一篇在侧栏里选着，页面上输入 /，块的菜单（标题、列表、待办、表格）；顶栏右边是已保存的绿点 */
function NewDocument() {
  return <div className="wt-win">
    <div className="wt-side">
      <SideTop press />
      <Section w={46} />
      <Row icon="page" w={50} className="wt-current" />
      <Row icon="page" w={58} />
      <Row icon="page" w={44} />
      <Row icon="fileText" w={62} />
    </div>
    <div className="wt-main">
      <div className="wt-saved"><span className="wt-ok" /><Bar w={30} tone="faint" /></div>
      <div className="wt-page">
        <Bar w={176} tone="strong" className="wt-h1" />
        <Bar w={236} />
        <div className="wt-type"><span className="wt-slash" /><span className="wt-caret" /></div>
      </div>
      <div className="wt-menu wt-block-menu">
        <Row icon="tText" w={46} className="wt-pick" />
        <Row icon="tBullet" w={58} />
        <Row icon="tTodo" w={40} />
        <Row icon="table" w={52} />
        <Row icon="database" w={64} />
      </div>
    </div>
  </div>;
}

/** 4. 让 Agent 来写：设置开在工作台上，「安装 Skill」选着，右边一段可以复制的话，复制的按钮按过以后变成勾 */
function Agent() {
  const rail: IconName[] = ['sun', 'sliders', 'outline', 'filePen', 'fileText', 'blocks', 'puzzle', 'trash'];
  return <div className="wt-win wt-behind">
    <div className="wt-side">
      <SideTop />
      <Section w={46} />
      <Row icon="page" w={58} />
      <Row icon="page" w={44} />
      <Row icon="fileText" w={64} />
    </div>
    <div className="wt-main"><Page lines={[240, 224, 236, 180]} /></div>
    <div className="wt-dim" />
    <div className="wt-settings">
      <div className="wt-rail">
        <Bar w={34} tone="strong" className="wt-rail-head" />
        {rail.map(icon => <Row key={icon} icon={icon} w={42} />)}
        <Row icon="ai" w={50} className="wt-current" />
        <Row icon="migInfo" w={46} />
      </div>
      <div className="wt-pane">
        <Bar w={86} tone="strong" className="wt-pane-head" />
        <Bar w={190} tone="faint" />
        <div className="wt-say">
          <Bar w={196} />
          <Bar w={176} />
          <Bar w={120} />
          <span className="wt-copy"><I name="copy" className="wt-copy-i" /><I name="check" className="wt-done-i" /><Bar w={22} tone="faint" /></span>
        </div>
      </div>
    </div>
  </div>;
}

const ART = [AddFolder, Files, NewDocument, Agent];

/** 第 index 页的图（0 起） */
export function WelcomeArt({ index }: { index: number }) {
  const Art = ART[index] ?? ART[0];
  return <div className="wt-scene" data-art={index + 1}><Art /></div>;
}

