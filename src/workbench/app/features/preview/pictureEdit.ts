import { imageSize } from '../../../../shared/image-size.mjs';
import { editedSize, turnedSize, type Edit, type Rect } from '../../../../shared/picture-edit.mjs';
import { jpegFull, jpegOriented, jpegQuality, jpegWithMeta, keepsProfile, pictureKind, pngEdited, pngWithMeta, turnedOrientation, webpLossless, webpWithMeta } from '../../../../shared/picture-bytes.mjs';

/**
 * 转过、裁过的一张图做成新的文件，和复制图片（看图：ImageView.tsx；docs/workbench.md「File views」的 The picture view，docs/folders.md「A picture turned or cropped」）。
 * 能不解码就不解码（src/shared/picture-bytes.mjs）：
 * - JPEG 只转没裁：只改 EXIF 里的方向，像素一个不动；
 * - PNG：在它自己的样本上转、裁（16 位的还是 16 位，调色板、色彩配置、全透明处的颜色都留着；EXIF 里转过方向的连同那一转一起做）。大到放不下样本的只能另存（canvas 画的，带上 EXIF）；
 * - 其余的 JPEG、WebP：按显示的样子解码、画到 canvas 上（1∶1，不缩小）、再编一次，原来的 EXIF（方向归 1）、XMP、RGB 的色彩配置放回去。JPEG 的质量至少 0.95
 *   （原来更高就照原来的，色度没有减半的用最高的），本来无损的 WebP 还是无损的；
 * - 动图、SVG、AVIF、BMP、ICO 这些不写回：另存为副本是一张 PNG（动图是第一帧）。
 * edit 的 crop 是图显示出来的样子（EXIF 转正以后）里的整像素，按图自己有多少像素算（pixelsOf），不是浏览器报的尺寸；裁的时候再对一次，对不上就不做。
 */

/** 看着的那一版的字节，和它是什么（格式、不止一帧、EXIF 的方向） */
export interface Source { bytes: Uint8Array<ArrayBuffer>; kind: ReturnType<typeof pictureKind>; type: string; svg: boolean }
/** 图显示出来的大小（EXIF 转正以后的像素，SVG 是它自己的大小） */
interface Natural { width: number; height: number }
const alike = (a: { width?: number; height?: number }, b: Natural) => a.width === b.width && a.height === b.height;

const NONE: Edit = { turns: 0, crop: null };
/** SVG 画成图片时长边至多这么多像素 */
const SVG_MOST = 4096;
const breathe = () => new Promise<void>(resolve => window.setTimeout(resolve, 0));

/** 读那一版的字节（地址带着它的戳：文件换了一版就读不到，抛错） */
export async function sourceOf(src: string, type: string, svg: boolean): Promise<Source> {
  const response = await fetch(src);
  if (!response.ok) throw new Error(String(response.status));
  const bytes = new Uint8Array(await response.arrayBuffer());
  return { bytes, kind: pictureKind(bytes), type, svg };
}

/** 不带 EXIF 的格式：浏览器报的尺寸就是它的像素 */
const PLAIN = ['gif', 'bmp', 'ico'];
/**
 * 图有多少像素（转正以后）。EXIF 里写着 144 dpi、又写着一半尺寸的图，浏览器照密度把它报小（said：img.naturalWidth 是 400，图是 800）：和文件头里的（head，服务器读的，
 * 横竖不论）对得上就是它，对不上就解出来量
 */
export async function pixelsOf(src: string, said: Natural, head: { width?: number; height?: number; format?: string }): Promise<Natural> {
  if (PLAIN.includes(head.format ?? '') || alike(head, said) || alike(head, turnedSize(said, 1))) return said;
  try {
    const bitmap = await createImageBitmap(await (await fetch(src)).blob(), { imageOrientation: 'from-image' });
    const { width, height } = bitmap;
    bitmap.close();
    return { width, height };
  } catch {
    return said;
  }
}

/** 一张 2×1、EXIF 说转 90° 的 PNG */
const TURNED_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAGmVYSWZNTQAqAAAACAABARIAAwAAAAEABgAAAAAAANZnS2kAAAALSURBVHjaYzgBBQAcKQZB31W+EgAAAABJRU5ErkJggg==';
let pngTurns: Promise<boolean> | null = null;
/** 这个浏览器显示 PNG 时照不照它的 EXIF 转（不是都照）：改出来的要和看到的一样 */
const turnsPng = () => (pngTurns ??= (async () => {
  const image = new Image();
  image.src = TURNED_PNG;
  await image.decode();
  return image.naturalWidth < image.naturalHeight;
})().catch(() => false));

interface DecoderTrack { animated: boolean; frameCount: number }
interface DecoderLike { tracks: { ready: Promise<void>; selectedTrack: DecoderTrack | null }; close(): void }
type DecoderMaker = { new(init: { data: ArrayBuffer; type: string }): DecoderLike; isTypeSupported(type: string): Promise<boolean> };

/** 有没有不止一帧（WebCodecs 的 ImageDecoder；没有它时当一帧） */
export async function animatedOf({ bytes, type, svg }: Source) {
  const Decoder = (globalThis as { ImageDecoder?: DecoderMaker }).ImageDecoder;
  if (svg || !Decoder || !(await Decoder.isTypeSupported(type).catch(() => false))) return false;
  let decoder: DecoderLike | null = null;
  try {
    decoder = new Decoder({ data: bytes.slice().buffer, type });
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    return Boolean(track?.animated && track.frameCount !== 1);
  } catch {
    return false;
  } finally {
    decoder?.close();
  }
}

/**
 * 画出来的样子：图解码（EXIF 的方向照转，动图是第一帧），裁剪的那一块按 1∶1 画、转过 turns 个 90°。asStored：不换算颜色（色彩配置随后原样放回去），
 * 不给时浏览器换成 sRGB。SVG 按它自己的大小画，长边至多 SVG_MOST
 */
async function draw(source: Source, natural: Natural, { turns, crop }: Edit, asStored = false): Promise<HTMLCanvasElement> {
  const blob = new Blob([source.bytes], { type: source.svg ? 'image/svg+xml' : source.type });
  const canvas = document.createElement('canvas');
  let picture: CanvasImageSource;
  let whole: Natural;
  let release = () => {};
  if (source.svg) {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.src = url;
    release = () => URL.revokeObjectURL(url);
    await image.decode().catch(error => { release(); throw error; });
    picture = image;
    whole = { width: image.naturalWidth || natural.width, height: image.naturalHeight || natural.height };
  } else {
    const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image', ...(asStored ? { colorSpaceConversion: 'none' as const } : {}) });
    picture = bitmap;
    whole = { width: bitmap.width, height: bitmap.height };
    release = () => bitmap.close();
  }
  try {
    if (crop && !source.svg && !alike(whole, natural)) throw new Error('size'); // 框是照另一个尺寸画的：宁可不做，不裁错地方
    const part: Rect = crop ?? { x: 0, y: 0, ...whole };
    const k = source.svg ? Math.min(1, SVG_MOST / Math.max(part.width, part.height)) : 1;
    const [width, height] = [Math.max(1, Math.round(part.width * k)), Math.max(1, Math.round(part.height * k))];
    const out = editedSize({ width, height }, { turns, crop: null });
    canvas.width = out.width;
    canvas.height = out.height;
    const context = canvas.getContext('2d')!;
    context.imageSmoothingEnabled = source.svg;
    // 整数的格子转 90° 的倍数：一个像素还是一个像素
    if (turns === 1) context.setTransform(0, 1, -1, 0, height, 0);
    else if (turns === 2) context.setTransform(-1, 0, 0, -1, width, height);
    else if (turns === 3) context.setTransform(0, -1, 1, 0, 0, width);
    context.drawImage(picture, part.x, part.y, part.width, part.height, 0, 0, width, height);
  } finally {
    release();
  }
  return canvas;
}

const encoded = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => (blob && blob.type === type ? resolve(blob) : reject(new Error(type))), type, quality));
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

/** 复制图片用的 PNG：看到的样子（转过、裁过的照转、照裁） */
export async function pngOf(source: Source, natural: Natural, edit: Edit | null) {
  return encoded(await draw(source, natural, edit ?? NONE), 'image/png');
}

/** 这张图能不能写回它原来的格式（PNG、JPEG、WebP，只有一帧） */
export const writable = (kind: { format: string | null | undefined; animated?: boolean }) => (kind.format === 'png' || kind.format === 'jpeg' || kind.format === 'webp') && !kind.animated;

/** 转过、裁过的新文件：能写回的是原来的格式，别的是 PNG。null：没法照原样写回（over：要写回原文件的），只能另存为副本 */
export async function pictureOf(source: Source, natural: Natural, edit: Edit, over: boolean): Promise<Blob | null> {
  const { bytes, kind } = source;
  if (!writable(kind)) return pngOf(source, natural, edit);
  if (kind.format === 'jpeg' && !edit.crop) {
    const turned = jpegOriented(bytes, turnedOrientation(kind.orientation, edit.turns));
    if (turned) return new Blob([turned], { type: 'image/jpeg' });
  }
  if (kind.format === 'png') {
    const upright = kind.orientation === 1 || await turnsPng();
    if (edit.crop && !alike(turnedSize(imageSize(bytes) as Natural, upright && kind.orientation >= 5 ? 1 : 0), natural)) throw new Error('size');
    const made = await pngEdited(bytes, edit, { pause: breathe, upright });
    if (made) return new Blob([made], { type: 'image/png' });
    // 样本太多、读不全的：canvas 画的没有原来的位深和色彩配置，不拿它盖掉原图
    return over ? null : new Blob([pngWithMeta(await bytesOf(await pngOf(source, natural, edit)), bytes, editedSize(natural, edit))], { type: 'image/png' });
  }
  const asStored = keepsProfile(bytes, kind.format!);
  const canvas = await draw(source, natural, edit, asStored);
  const size = { width: canvas.width, height: canvas.height };
  if (kind.format === 'jpeg') {
    const quality = jpegFull(bytes) ? 1 : Math.min(1, Math.max(0.95, jpegQuality(bytes) / 100));
    return new Blob([jpegWithMeta(await bytesOf(await encoded(canvas, 'image/jpeg', quality)), bytes, size)], { type: 'image/jpeg' });
  }
  return new Blob([webpWithMeta(await bytesOf(await encoded(canvas, 'image/webp', webpLossless(bytes) ? 1 : 0.95)), bytes, size)], { type: 'image/webp' });
}
