import { useEffect, useState } from 'react';

export { devicePx } from './devicePx';

/**
 * 一条细线的粗细（CSS 像素）：占满整物理像素，1x、1.25x、1.5x、1.75x 是 1 个物理像素，2x、2.25x 是 2 个。1px 的线在 125% 下是 1.25 个物理像素，
 * 多出来的那一点画成线旁边一行淡淡的毛边（顶栏滚动后的线，2026-11-17 复核量到）；线的边落在整物理像素上（例如贴着 --topbar-h 的底）时，
 * 用这个粗细就是一条干净的线，颜色还是原来的
 */
export function hairline(ratio = window.devicePixelRatio || 1): number {
  return Math.max(1, Math.floor(ratio + 1e-6)) / ratio;
}

/** 现在的 devicePixelRatio，屏幕缩放（浏览器缩放、换到另一块屏）变了就跟着变 */
export function usePixelRatio(): number {
  const [ratio, setRatio] = useState(() => window.devicePixelRatio || 1);
  useEffect(() => {
    let query: MediaQueryList | null = null;
    const watch = () => {
      query?.removeEventListener('change', changed);
      query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      query.addEventListener('change', changed);
    };
    function changed() {
      setRatio(window.devicePixelRatio || 1);
      watch();
    }
    watch();
    return () => query?.removeEventListener('change', changed);
  }, []);
  return ratio;
}
