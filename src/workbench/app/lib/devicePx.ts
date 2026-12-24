/**
 * 报告区 iframe 的左边是侧栏的宽度，上边是顶栏的高度。屏幕缩放 125%、225% 这类时，270px 宽的侧栏落在半个物理像素上，
 * iframe 的边也在半个像素上：iframe 里页面的底色把那一整列画满，详情卡片的背景却只盖住半列，卡片开着时侧栏边上
 * 就是一条亮线（用户 2026-11-13；遮罩怎么叠都去不掉，features/report/cards.ts）。所以这两个尺寸取到离它最近的
 * 整物理像素上，而且那个值的 CSS 像素能被布局精确表示（Chrome 的布局精确到 1/64 CSS 像素：125% 下 270.4 表示不了，
 * 线还在；272 可以）。最多挪 `reach` 个 CSS 像素，找不到就不动（110% 这类缩放，近处没有这样的值）。
 * 单独一个文件、什么都不引：early/start.ts 在工作台的脚本之前也要它
 */
export function devicePx(css: number, ratio = window.devicePixelRatio || 1, reach = 6): number {
  const near = Math.round(css * ratio);
  for (let step = 0; step / ratio <= reach + 1; step++) {
    for (const pixels of step ? [near - step, near + step] : [near]) {
      const value = pixels / ratio;
      const units = value * 64;
      if (Math.abs(value - css) <= reach && Math.abs(units - Math.round(units)) < 1e-3) return Math.round(units) / 64;
    }
  }
  return css;
}
