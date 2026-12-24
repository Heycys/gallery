import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/base.css';
import './components/components.css';
import './state/theme';
import { App } from './App';
import { language } from '../../shared/i18n/index.mjs';
import { startPresence } from './session/presence';
import { guardDrops } from '../../shared/drop-guard.mjs';
import { guardNavigation } from '../../shared/link-guard.mjs';
import { startDesktopFrame } from './desktopFrame';
import { earlyBegun } from './early/taken';
import { startTabSession } from './state/tabSession';
import { startSpareWindow } from './state/spareWindow';
import { sweepHandoffs, takeHandoff } from './state/windowHandoff';
import { watchAhead } from './state/ahead';

document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN';

// 桌面版的窗口（Windows、macOS）：顶栏就是标题栏，画第一帧之前标上（desktopFrame.ts）；浏览器里什么都不做
startDesktopFrame();

// 上次的标签恢复（重新载入：桌面版、浏览器版都是；重启：桌面版），标签变了就留下，桌面版外壳从系统打开的文件开成标签（state/tabSession.ts）
startTabSession();

// 桌面版的小窗口：什么都没打开、听着地址时告诉外壳（备好的那一个），第一次打开的文档画出来时再说一次（state/spareWindow.ts）
startSpareWindow();

// 另一个窗口把一个标签移过来（地址带 ?handoff=，state/windowHandoff.ts）：接下读者的位置、去掉地址上的参数，打开以后告诉那个窗口接管了没有；
// 顺手清掉过期的交接记录
takeHandoff(location.search, location.hash);
sweepHandoffs();

// 这个标签页打开着什么，报给本机的服务（gallery status）
startPresence();

// 光标停在一份文档的行上、在上面按下：打开它的那些事提前开始（state/ahead.ts）
watchAhead();

// 文件、链接拖到侧栏、顶栏这些不接的地方松开：浏览器不另开标签页打开它（文档里的由文档页自己处理）
guardDrops(window);

// 文档框里的元素要把整个工作台带走（SVG 的 <use> 引用的链接、带 Win 键的点击这类，文档页自己的链接守卫看不到的）：
// 拦下，http、https 的地址另开不带 opener 的标签页，别的不打开（浏览器有 Navigation API 时；shared/link-guard.mjs）
guardNavigation(window);

const draw = () => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  // 首帧之后再开启过渡动画
  setTimeout(() => document.body.classList.remove('preload'), 100);
};
// 地址说的那篇文档先开始载入（early/start.ts），再画：差的只是几毫秒
const begun = earlyBegun();
if (begun) void begun.then(draw); else draw();
