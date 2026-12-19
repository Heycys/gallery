import { PDF_LIMITS, PORT_MESSAGE, readerMessage } from '../../../../shared/pdf-messages.mjs';

/**
 * 工作台和 PDF 阅读器之间（docs/render.md「The PDF reader」）：建阅读器的框、把端口交给它、替它取字节、只认它能说的那几种消息（src/shared/pdf-messages.mjs，
 * 两边用同一份检查）。不碰界面：界面是 PdfView.tsx。
 * - 框是沙盒源上的一页（<iframe sandbox="allow-scripts">，不透明的源）：碰不到工作台，也不知道文件在哪。端口在框第一次 load 时交进去，只交一次；
 *   之后只听端口，不听 window。框又 load 了一次（它把自己导航走了、或重新载入了）就当它没了：关掉端口，说阅读器没起来。
 * - 字节：不超过 PDF_LIMITS.whole（16 MiB）的整份取、转移给它；更大的它要哪一段取哪一段（Range），只在这个文件、这一版（地址里的 v=）的长度以内，
 *   同时在取的不超过 PDF_LIMITS.asks 段。取的途中文件换了（412、长度对不上）说 changed，读不到说 unread，都停下。
 * - 框 load 以后 READY_MS 里没说 ready：没起来（start）。从 load 算（不是从建框算）：阅读页自己的 worker 等 8 秒才退回主线程（render/kit/pdf-frame 的
 *   WORKER_MS），load 以前取阅读页的几份文件花的时间不算进去；框 LOAD_MS 里一直没 load 也算没起来。框画出来以前是透明的（它的底色要等主题），说了第一个
 *   state 才显示；交了 open 以后 SHOW_MS 还没说（打开得慢，或说的一直不对）也显示：主题已经交进去了，不会一直空白
 * - 有密码的：阅读页说 locked（再说一次 wrong 是给的不对），只在它说第一个 state 以前算（文件打开以前才问密码）；unlock 把读者打的交进去
 * - 键和外链只在框有焦点时算（document.activeElement 是这个框：读者在框里按的、点的）：被攻破的阅读页不能自己冒出工作台的快捷键，
 *   也不能借读者在工作台里的一次按键（那也给整个页面一个短暂激活）冒出外链的问句
 */
export type PdfTrouble = 'start' | 'broken' | 'changed' | 'unread';
/**
 * 一页、共几页、比例（1 是实际大小）和它是哪种方式（适合宽度、适合页面、实际大小；null 是一个数）；at：在这一页往下多少（0 是页顶、1 是页底）；
 * outline：文件有没有目录；text：页上有没有字（false 是没有文字层，像扫描件；null 是还不知道）
 */
export interface PdfState { page: number; pages: number; scale: number; mode: PdfScaleMode | null; at: number; outline: boolean; text: boolean | null }
/** 页旁边那一栏：目录、缩略图 */
export type PdfPanel = 'outline' | 'thumbs';
export type PdfScaleMode = 'page-width' | 'page-fit' | 'page-actual';
export type PdfScale = PdfScaleMode | number;
/** 查找到哪了：found、missing（没有）、busy（还在读）；第几个、共几个 */
export interface PdfFind { state: 'found' | 'missing' | 'busy'; current: number; total: number }

export interface PdfReaderOptions {
  /** 阅读页的地址（服务说的：api.pdfReader），null 是沙盒没起来 */
  frame: () => Promise<string | null>;
  /** 这个文件这一版的字节的地址（带 v=）和长度 */
  file: string;
  size: number;
  theme: 'light' | 'dark';
  /** 开在哪一页、页里的哪里（0–1）、什么比例、旁边开着哪一栏 */
  page?: number;
  at?: number;
  scale?: PdfScale;
  panel?: PdfPanel | null;
  /** 框里的字：一页的名字（{0} 是页码），目录、缩略图两栏的名字 */
  words: { page: string; outline: string; thumbs: string };
  title: string;
  onState: (state: PdfState) => void;
  onFind: (find: PdfFind) => void;
  onLink: (address: string) => void;
  onKey: (key: string) => void;
  /** 文件有密码：wrong 是刚给的不对 */
  onLocked: (wrong: boolean) => void;
  onTrouble: (kind: PdfTrouble) => void;
}

export interface PdfReader {
  goTo: (page: number) => void;
  setScale: (scale: PdfScale) => void;
  find: (query: string, how?: { again?: boolean; back?: boolean }) => void;
  closeFind: () => void;
  setPanel: (panel: PdfPanel | null) => void;
  /** 读者给的密码（只交进框，不记） */
  unlock: (password: string) => void;
  setTheme: (theme: 'light' | 'dark') => void;
  focus: () => void;
  close: () => void;
}

/** 框 load 以后多久没说 ready 就算没起来 */
export const READY_MS = 12_000;
/** 建了框以后多久一直没 load 也算没起来 */
export const LOAD_MS = 30_000;
/** 交了 open 以后，多久没说 state 也把框显示出来 */
export const SHOW_MS = 3_000;

type Heard = ReturnType<typeof readerMessage>;

/** 在 box 里开一个阅读器；close() 拿掉框、关掉端口、停下还在取的字节 */
export function openPdfReader(box: HTMLElement, options: PdfReaderOptions): PdfReader {
  const { size } = options;
  const stop = new AbortController();
  let port: MessagePort | null = null;
  let iframe: HTMLIFrameElement | null = null;
  let over = false;
  let asking = 0;
  let showing: ReturnType<typeof setTimeout> | undefined;
  let stated = false;
  const say = (message: object, transfer: Transferable[] = []) => port?.postMessage(message, transfer);
  const show = () => {
    clearTimeout(showing);
    if (iframe) iframe.style.opacity = '';
  };
  // 框有焦点（读者在框里按的、点的）
  const held = () => Boolean(iframe) && document.activeElement === iframe && document.hasFocus();

  const close = () => {
    over = true;
    clearTimeout(timer);
    clearTimeout(waiting);
    clearTimeout(showing);
    stop.abort();
    port?.close();
    port = null;
    iframe?.remove();
    iframe = null;
  };
  const trouble = (kind: PdfTrouble) => {
    if (over) return;
    close();
    options.onTrouble(kind);
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waiting = setTimeout(() => trouble('start'), LOAD_MS);

  // 文件的一段（没给就是整份）；不是要的那一段说 changed（换了一版）或 unread
  const bytes = async (range?: { begin: number; end: number }): Promise<ArrayBuffer> => {
    const length = range ? range.end - range.begin : size;
    const response = await fetch(options.file, { signal: stop.signal, cache: 'no-store', ...(range ? { headers: { Range: `bytes=${range.begin}-${range.end - 1}` } } : {}) });
    if (response.status !== (range ? 206 : 200)) {
      void response.body?.cancel();
      throw response.status === 412 || response.status === 416 ? 'changed' : 'unread';
    }
    const body = await response.arrayBuffer();
    if (body.byteLength !== length) throw 'changed';
    return body;
  };
  const failed = (error: unknown) => trouble(error === 'changed' ? 'changed' : 'unread');
  const entire = size <= PDF_LIMITS.whole ? bytes() : null;
  entire?.catch(() => {}); // 说在 ready 的时候

  const heard = (message: Heard) => {
    if (!message || over) return;
    switch (message.t) {
      case 'ready': {
        clearTimeout(timer);
        const opening = { t: 'open', size, theme: options.theme, page: options.page ?? 1, at: options.at ?? 0, scale: options.scale ?? 'page-width', panel: options.panel ?? null, words: options.words };
        const open = (message: object, transfer: Transferable[] = []) => {
          if (over) return;
          say(message, transfer);
          showing = setTimeout(show, SHOW_MS);
        };
        if (!entire) open({ ...opening, bytes: null });
        else void entire.then(body => open({ ...opening, bytes: body }, [body]), failed);
        return;
      }
      case 'need': {
        const { begin, end } = message;
        if (entire || asking >= PDF_LIMITS.asks) return; // 整份给了的不再要；多要的不理
        asking++;
        void bytes({ begin, end }).then(body => say({ t: 'range', begin, bytes: body }, [body]), failed).finally(() => { asking--; });
        return;
      }
      case 'state':
        show();
        stated = true;
        options.onState({ page: message.page, pages: message.pages, scale: message.scale as number, mode: message.mode as PdfScaleMode | null, at: message.at as number, outline: message.outline === true, text: message.text as boolean | null });
        return;
      // 密码只在文件打开以前问
      case 'locked': if (!stated) options.onLocked(message.wrong === true); return;
      case 'find': options.onFind({ state: message.state, current: message.current, total: message.total }); return;
      // 键和外链只在框有焦点时算（读者在框里按的、点的）：被攻破的阅读页不能自己冒出工作台的快捷键和外链的问句
      case 'link': if (message.address && held()) options.onLink(message.address); return;
      case 'key': if (message.key && held()) options.onKey(message.key); return;
      case 'trouble': trouble(message.kind as PdfTrouble); return;
      default:
    }
  };

  void options.frame().then(address => {
    if (over) return;
    if (!address) { trouble('start'); return; }
    const frame = document.createElement('iframe');
    iframe = frame;
    frame.className = 'pdf-frame';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    frame.title = options.title;
    frame.style.opacity = '0';
    let loads = 0;
    frame.addEventListener('load', () => {
      if (over || !frame.contentWindow) return;
      if (++loads > 1) { trouble('start'); return; }
      clearTimeout(waiting);
      timer = setTimeout(() => trouble('start'), READY_MS);
      const channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = event => heard(readerMessage(event.data, { size }));
      // 不透明的源写不出名字，只能 "*"；里面没有秘密，端口只给这个框
      frame.contentWindow.postMessage({ g: PORT_MESSAGE }, '*', [channel.port2]);
    });
    frame.src = address;
    box.append(frame);
  }, () => trouble('start'));

  return {
    goTo: page => say({ t: 'goto', page }),
    setScale: scale => say({ t: 'scale', scale }),
    find: (query, { again = false, back = false } = {}) => say({ t: 'find', query, again, back }),
    closeFind: () => say({ t: 'find-close' }),
    setPanel: panel => { options.panel = panel; say({ t: 'panel', panel }); },
    unlock: password => say({ t: 'password', password }),
    setTheme: theme => { options.theme = theme; say({ t: 'theme', theme }); },
    focus: () => iframe?.focus(),
    close,
  };
}
