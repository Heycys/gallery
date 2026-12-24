import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { cls } from '../../lib/util';
import { SHAPES, movedFrame, sizedFrame, wholeFrame, type Rect } from '../../../../shared/picture-edit.mjs';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 看图的裁剪框（ImageView.tsx；用户 2026-12-22：“裁剪”）：在原地画在图上，图是整张的（转过的照转过的），框外面压暗。拖框是移动，拖四角、四边是改大小，
 * 选了比例时一直是那个比例（算法：src/shared/picture-edit.mjs，框不出图，至少 LEAST 个 CSS 像素）。键盘：焦点在框上时方向键移动、Shift+方向键改大小（从右下）；
 * Enter 完成、Esc 退出由 ImageView.tsx 管。框的数是图的像素（转过以后的那张）。
 */
const LEAST = 32;
const NUDGE = 10;
const HANDLES = ['n', 'e', 's', 'w', 'nw', 'ne', 'se', 'sw'];

export function PictureCrop({ frame, shape, size, place, onFrame }: {
  frame: Rect;
  shape: string;
  /** 整张图（转过以后）的像素 */
  size: { width: number; height: number };
  /** 图画在区域里的哪一块（CSS 像素）和比例 */
  place: { left: number; top: number; scale: number };
  onFrame: (frame: Rect) => void;
}) {
  const node = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; at: string; x: number; y: number; from: Rect } | null>(null);
  const [dragging, setDragging] = useState(false);
  const ratio = SHAPES.find(each => each.id === shape)?.ratio ?? null;
  const { scale } = place;
  const least = LEAST / scale;
  // 框一出来焦点就在它上面：方向键、Enter、Esc 马上能用
  useEffect(() => { node.current?.focus({ preventScroll: true }); }, []);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    event.preventDefault();
    node.current?.focus({ preventScroll: true });
    drag.current = { pointer: event.pointerId, at: (event.target as HTMLElement).dataset.at ?? '', x: event.clientX, y: event.clientY, from: frame };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    if (!held || held.pointer !== event.pointerId) return;
    const [dx, dy] = [(event.clientX - held.x) / scale, (event.clientY - held.y) / scale];
    onFrame(held.at ? sizedFrame(held.from, held.at, dx, dy, size, { ratio, least }) : movedFrame(held.from, dx, dy, size));
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
  };
  const onKeyDown = (event: ReactKeyboardEvent) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    const by = Math.max(1, NUDGE / scale);
    const [dx, dy] = [step[0] * by, step[1] * by];
    onFrame(event.shiftKey ? sizedFrame(frame, dx ? 'e' : 's', dx, dy, size, { ratio, least }) : movedFrame(frame, dx, dy, size));
  };
  const said = wholeFrame(frame, size);
  const box = { left: frame.x * scale, top: frame.y * scale, width: frame.width * scale, height: frame.height * scale };
  return (
    <div className="image-crop" style={{ left: place.left, top: place.top, width: size.width * scale, height: size.height * scale }}>
      <div className="image-crop-shade"><span style={box} /></div>
      <div ref={node} className={cls('image-crop-frame', dragging && 'dragging')} style={box} tabIndex={0} role="group" aria-label={t('裁剪框：{0} × {1}', said.width, said.height)} data-frame={`${said.x} ${said.y} ${said.width} ${said.height}`}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onDoubleClick={event => event.stopPropagation()} onKeyDown={onKeyDown}>
        {HANDLES.map(at => <span key={at} className="image-crop-handle" data-at={at} />)}
      </div>
    </div>
  );
}
