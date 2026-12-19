import { storage } from '../../lib/util';
import { PDF_LIMITS, READER_PANELS, SCALE_MODES } from '../../../../shared/pdf-messages.mjs';
import { NEW_KEYS } from '../../../../shared/renamed-storage.mjs';
import { isPreviewGrantId } from '../../../../shared/project-id.mjs';
import type { PdfPanel, PdfScale } from './PdfFrameHost';

/**
 * PDF 读到哪了（媒体查看 P5b，docs/workbench.md「File views」）：每个 PDF 一条，只记在这个浏览器里（localStorage 的 NEW_KEYS.pdfPlaces），不写进任何文件：
 * 第几页、在这一页往下多少（0–1）、比例（适合宽度、适合页面、实际大小，或一个数）、旁边开着哪一栏（目录、缩略图，或没有）。
 * 键是文件夹 id 和相对路径（`<id>:<path>`），单独查看的一个文件（预览授权 pv-）是它的授权 id。最近的 PLACES_KEPT 个，旧的先丢（插入的先后就是新旧：
 * 记一次就挪到最后）。读出来的每一样都再查一遍（别的版本、手改过的），不对的那一样用默认的
 */
export interface PdfPlace { page: number; at: number; scale: PdfScale; panel: PdfPanel | null }

export const PLACES_KEPT = 200;
const KEY = NEW_KEYS.pdfPlaces;
export const DEFAULT_PLACE: PdfPlace = Object.freeze({ page: 1, at: 0, scale: 'page-width', panel: null }) as PdfPlace;

export const placeKey = (id: string, rel: string) => (isPreviewGrantId(id) ? id : `${id}:${rel}`);

const [least, most] = PDF_LIMITS.scale;
function checked(value: unknown): PdfPlace | null {
  if (!value || typeof value !== 'object') return null;
  const { page, at, scale, panel } = value as Record<string, unknown>;
  return {
    page: Number.isInteger(page) && (page as number) >= 1 && (page as number) <= PDF_LIMITS.pages ? page as number : 1,
    at: typeof at === 'number' && Number.isFinite(at) ? Math.min(1, Math.max(0, at)) : 0,
    scale: (SCALE_MODES as readonly unknown[]).includes(scale) ? scale as PdfScale
      : typeof scale === 'number' && Number.isFinite(scale) && scale >= least && scale <= most ? scale : 'page-width',
    panel: (READER_PANELS as readonly unknown[]).includes(panel) ? panel as PdfPanel : null,
  };
}

const all = () => {
  const kept = storage.get<Record<string, unknown>>(KEY);
  return kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {};
};

/** 这个 PDF 上次读到的地方，没有就是 null */
export function readPlace(key: string): PdfPlace | null {
  const kept = all();
  return Object.hasOwn(kept, key) ? checked(kept[key]) : null;
}

/** 记下这个 PDF 读到的地方（挪到最新的一个；多出 PLACES_KEPT 的丢掉最旧的） */
export function keepPlace(key: string, place: PdfPlace) {
  const kept = all();
  delete kept[key];
  kept[key] = { page: place.page, at: Math.round(place.at * 10000) / 10000, scale: place.scale, panel: place.panel };
  const keys = Object.keys(kept);
  for (const old of keys.slice(0, Math.max(0, keys.length - PLACES_KEPT))) delete kept[old];
  storage.set(KEY, kept);
}
