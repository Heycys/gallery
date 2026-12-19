// The embed's client for a host's page (docs/folders.md "The SDK"; the multi-host plan's H11): what a program that shows Gallery's
// documents in a window of its own runs beside each panel it frames, to speak the embed's second protocol with the panel's page
// (src/shared/embed-wire.mjs, `gallery/embed` v2) without writing a line of it: opening (hello, open), its requests' time, cancel,
// late answers and generations, the page's events, the saves a page asks a host's buffer to take (each answered once, however many
// times its page sends it again), and the sessions of documents shown in several panels at once, one of which writes
// (src/shared/view-sessions.mjs). The npm package carries it built, embed/client.mjs and its types embed/client.d.mts (the release
// build: src/cli/release-build.mjs); nothing in it reads a disk or needs Node, and it imports no package.
//
// A panel (connectPanel) speaks over one of two transports:
//   frame  the frame showing the panel's page (its window posted to for the embed source's origin alone, never "*"; a message taken
//          from that frame's window, of that origin, alone); `transport: "port"` hands the page a port of a channel once it has
//          loaded (a `port` message, for that origin alone) and speaks over the port from then on;
//   port   a port the host's preload handed a view of its own, the panel's page at the top of it (a desktop shell's), speaking over
//          that port alone; usePort(port) as the page loads again with another.
// Every message either way is checked by wireCheck: of the panel (its id), of the page's generation (a message of the page before
// never reaches the host after the page loaded again), of a feature agreed, its fields as the table has them. What the host sends is
// checked the same way first: a host's mistake is a TypeError here, never a message a page refuses.
//
// The page's generation: unknown (0) until the page answers the host's hello, which says it; each page the frame loads again
// (another view, a reload) is hello'd again, its generation above the one before (one below it is the page before's: refused; the
// same one, answering the hello asked again, is the same page: a frame's load after its page answered the hello sent as the panel
// was made), and opened again where the reader was (the last place the page said) unless `reopen` is false. A request of the page
// before is gone (a read) or unconfirmed (a write: prepareClose), its answer an orphan (the `orphan` event: the host logs an
// orphanReceipt); a host's open() it had not answered is answered by the next page's open.
//
// A host's documents (createDocuments): each document a session by its key (host, workspace, provider, id: never its path), each of
// the host's views one panel; the first panel of a document writes it (mode "edit") and every other one shows it (mode "read") until
// editHere(view) hands writing over: the writer asked to hand in what waits (prepareClose { hold: true }), and what its receipt lets
// (src/shared/handover.mjs handGrant: edit, read or stay) done; two views asking at once, the second stays. Across hosts and between
// a host and Gallery's own workbench nothing is locked here: versions are what keep one from writing over another (the plan's D10).
//
// A batch the page has out and not confirmed (its state unconfirmed: a time out, an answer lost, the grant withdrawn as it went) is
// said with its request's id (the page's dirty and closeReady: `state.request`); confirm() asks what became of it first (H16: the
// host's onReceipt, a file's answered by POST /__gallery/host/v2/receipt through the host's process; a buffer's by the saves this
// panel answered) and says whether it needs sending again; prepareClose() asks so of an unconfirmed close and, the batch never
// taken, asks the page once more (it sends it again with the same id, which the side that applies it takes once). Only words known
// to be where they go are ever said saved.

import { PANEL_ID, hostOrigin } from "../shared/embed.mjs";
import {
  HOST_SAVE_STATES, WIRE_FEATURES, WIRE_REQUESTS, clearsDirty, createRequests, mayClose, problemFields, stillDirty, wireCheck, wireEnvelope,
} from "../shared/embed-wire.mjs";
import * as viewSessions from "../shared/view-sessions.mjs";
import { createPanelPool as makePool } from "./pool.ts";
import { cutWords as cut, linesForLf as toLf, linesFromLf as fromLf, quoteAsText as asText } from "./quote-text.ts";

// ---------- the shapes ----------

/** What a host may speak beyond the core. */
export type Feature = "quote" | "save" | "actions" | "links";
/** A view of a document: its rendered words, its source, its raw lines, a picture. */
export type ViewKind = "rendered" | "source" | "raw" | "image";
/** A panel edits, or shows. */
export type Mode = "edit" | "read";
/** What a host is told of the reader's words. */
export type HostSaveState = "nothing" | "applied" | "written" | "versioned" | "draft" | "conflict" | "unconfirmed" | "unsaved";
/** Why a host asks a page to make ready to close. */
export type CloseReason = "close" | "hide" | "switch" | "quit" | "suspend";
/** A problem's code. */
export type ProblemCode =
  | "version-mismatch" | "missing" | "evicted" | "resource-missing" | "revoked" | "expired" | "forbidden" | "unsupported" | "too-large"
  | "timeout" | "disconnected" | "busy" | "conflict" | "not-writer" | "internal";
/** A request a host sends. */
export type RequestType = "hello" | "open" | "reveal" | "quoteRequest" | "prepareClose";

/** Lines from 1, both ends in. */
export interface LineRange { start: number; end: number }
/** Where the reader is: the line at the top of the window in the view they read, and how far below the top that line's block starts (px). */
export interface Place { view: ViewKind; line: number; top?: number }
/** How the page looks. */
export interface Look { theme?: "light" | "dark" | "system"; lang?: "zh" | "en"; zoom?: number }
/** A document as a message names it. */
export interface DocInfo { provider: "snapshot" | "buffer" | "file"; id?: string; path: string; format: string; version: string; sha256?: string }
/** An action refused, and why. */
export interface Refusal { no: string; words: string; actions: string[] }
/** What the page says it can do with the document: each action true, or refused. */
export type Abilities = Record<"view" | "source" | "locate" | "quote" | "annotate" | "edit" | "export", true | Refusal>;
/** A page ready: what it shows and can do. */
export interface ReadyInfo {
  session: string;
  view: ViewKind;
  views: ViewKind[];
  mode: Mode;
  actions: Abilities;
  limits: { action: string; view: string; no: string; words: string; actions: string[] }[];
  by?: { locate?: string[]; quote?: string[] };
  doc: DocInfo;
  lines: number;
  keys: ("save" | "find" | "undo" | "redo")[];
}
/** A problem the page says: its code and the ways on. */
export interface ProblemInfo { code: ProblemCode; actions: string[]; detail?: string }
/** A quote of the reader's (src/shared/host-quote.mjs): of words, or of a whole picture. */
export interface Quote {
  doc: { provider?: string; id?: string | number; path?: string; version?: string | number; sha256?: string };
  view: ViewKind;
  text: string;
  cut?: { total: number | null };
  lines?: LineRange;
  source?: { start: number; end: number; text: string; cut?: { total: number | null } };
  context?: { lines: LineRange; text: string; cut?: { total: number | null } };
  record?: { index: number };
  image?: { path: string; width: number | null; height: number | null };
  whole?: true;
  locate?: { start: number; end: number; quote: string; prefix: string; suffix: string };
}
/** What the reader has selected, without its words. */
export interface Selection { view: ViewKind; lines: LineRange; chars: number; kind: "text" | "block" | "image" }
/** A page's receipt of the words it had as it made ready to close (src/shared/save-receipt.mjs). */
export interface Receipt { ok?: boolean; outcome: "written" | "stored" | "held" | "unstored" | "nothing"; version: string | null; stored: boolean; reason?: string; text?: string | null; name?: string | null }

/** A save a page asks of a host's buffer: the edits of its base (UTF-16 offsets of the text whose SHA-256 is `base`). */
export interface SaveAsk { id: string; editGen: number; version: string; plan: { kind: "units"; base: string; edits: { start: number; end: number; text: string }[] } }
/** A host's answer to a save: applied (its version now), a conflict (its words now), or refused. */
export type SaveAnswer =
  | { state: "applied"; version: string; sha256?: string }
  | { state: "conflict"; version: string; text?: string; sha256?: string }
  | { state: "refused"; reason?: string };
/** A host's buffer's words now, as a page reads them. */
export interface ContentAnswer { text: string; version: string; sha256?: string }
/** An action the page asks the host to do. */
export interface ActionAsk { name: string; doc?: Partial<DocInfo> }
/** The batch a page has out: its request's id (a save's, a file's edit's) and the reader's edits it holds. */
export interface Outgoing { id: string; editGen: number }
/**
 * What became of a batch, by its request's id (a host's onReceipt answers it; POST /__gallery/host/v2/receipt says a file's): none
 * known (never taken: sending it again writes it once), pending (being written), applied (a buffer's), written (a file's), nothing (its
 * words were there already), a conflict (nothing written: the words had changed), refused.
 */
export interface ReceiptLookup { state: "none" | "pending" | "applied" | "written" | "nothing" | "conflict" | "refused"; version?: string; reason?: string }
/** What confirm() came to: what became of the batch out, whether it wants sending again, whether the panel is clean by it. */
export interface ConfirmResult { request: Outgoing | null; lookup: ReceiptLookup | null; retry: boolean; clean: boolean }

/** What cancels a request (an AbortController's signal). */
export interface AbortSignalLike { readonly aborted: boolean; addEventListener(type: "abort", listener: () => void): void; removeEventListener(type: "abort", listener: () => void): void }
/** A timer's maker and its stop (the window's by default; a test's clock). */
export interface Clock { schedule(run: () => void, ms: number): unknown; cancel(timer: unknown): void }
/** What a message event carries. */
export interface MessageEventLike { data: unknown; origin?: string; source?: unknown; ports?: readonly unknown[] }
/** Something messages are posted to and heard from: a window, a port. */
export interface Listening {
  addEventListener(type: "message", listener: (event: MessageEventLike) => void): void;
  removeEventListener(type: "message", listener: (event: MessageEventLike) => void): void;
}
/** A window a frame shows: posted to, for one origin. */
export interface PostTarget { postMessage(message: unknown, targetOrigin: string, transfer?: unknown[]): void }
/** A frame. */
export interface FrameLike {
  readonly contentWindow: PostTarget | null;
  src?: string;
  addEventListener(type: "load", listener: () => void): void;
  removeEventListener(type: "load", listener: () => void): void;
}
/** A port. */
export interface PortLike extends Listening { postMessage(message: unknown): void; start?(): void; close(): void }
/** A channel's two ports (MessageChannel's). */
export interface ChannelLike { port1: PortLike; port2: unknown }

/** How a panel is spoken with. */
export interface PanelOptions {
  /** The panel's id (the server's answer: `panel`). */
  panel: string;
  /** The embed source's origin (the server's answer: `origin`, http://127.0.0.1:<port>). */
  origin: string;
  /** The frame that shows the panel's page. */
  frame?: FrameLike;
  /** The panel's page's address, loaded into the frame (left out: the frame loads it, or has). */
  address?: string;
  /** A port the host's preload handed the panel's page (a view of its own, no frame). */
  port?: PortLike;
  /** With a frame: speak over its window (default) or over a port handed to it. */
  transport?: "frame" | "port";
  /** The host's window, whose messages a frame's page posts (the global one by default). */
  window?: Listening;
  /** A channel's maker (MessageChannel by default). */
  channel?: () => ChannelLike;
  /** The features the host speaks: by default quote, and save, actions and links where their handler is given. */
  features?: Feature[];
  /** What holds the page: how long it keeps the embed's storage, the keys the host keeps for itself, whether it lets it copy. */
  container?: { storage?: "persistent" | "session" | "none"; keys?: ("save" | "find" | "undo" | "redo")[]; clipboard?: boolean };
  /** The mode a panel opens in when open() is not told one: "read" by default (createDocuments says it). */
  mode?: Mode | (() => Mode);
  /** A save the page asks of the host's buffer (the feature save). Each request answered once: a retry is given the same answer. */
  onSave?: (save: SaveAsk) => SaveAnswer | Promise<SaveAnswer>;
  /** The host's buffer's words now, as the page asks (the feature save). */
  onRead?: () => ContentAnswer | Promise<ContentAnswer>;
  /**
   * What became of the batch of request `id` (confirm(), prepareClose of a batch unconfirmed): a file's, asked of Gallery by the host's
   * process (POST /__gallery/host/v2/receipt { grant, requestId }: its state, 404 none). Not given: the saves this panel answered
   * (a buffer's) alone.
   */
  onReceipt?: (ask: { id: string; editGen: number }) => ReceiptLookup | Promise<ReceiptLookup>;
  /** An action the page asks the host to do (the feature actions). */
  onAction?: (action: ActionAsk) => void;
  /** A link the reader opened, the host's to confirm and open (the feature links). */
  onLink?: (href: string) => void;
  /** Each page the frame loads hello'd and opened again where the reader was (true by default). */
  reopen?: boolean;
  /** Requests' times (ms), by type. */
  timeouts?: Partial<Record<RequestType, number>>;
  /** Timers (the window's by default). */
  clock?: Clock;
}

/** Where a panel is. */
export type Phase = "connecting" | "opening" | "ready" | "problem" | "revoked" | "closed";
/** A panel as it stands. */
export interface PanelState {
  phase: Phase;
  /** The page's generation (0: none known yet). */
  gen: number;
  /** The features agreed with this page. */
  features: Feature[];
  ready: ReadyInfo | null;
  problem: ProblemInfo | null;
  mode: Mode | null;
  place: Place | null;
  selection: Selection | null;
  /** The reader has words the host has not been told are where they go. */
  dirty: boolean;
  /** The reader's last edit as the page counts them. */
  editGen: number;
  saveState: HostSaveState;
  /** The batch the page has out, as it said last (its state unconfirmed): null for none. */
  request: Outgoing | null;
}

/** What open() came to. */
export type OpenResult = { state: "ready"; ready: ReadyInfo } | { state: "problem"; problem: ProblemInfo } | { state: "timeout" | "gone" | "cancelled" | "closed" };
/** What reveal() came to. */
export type RevealResult =
  | { state: "place"; place: Place; found?: { state: "exact" | "relocated" | "ambiguous" | "lost"; lines?: LineRange; count?: number } }
  | { state: "problem"; problem: ProblemInfo }
  | { state: "timeout" | "gone" | "cancelled" | "closed" | "not-ready" };
/** What quote() came to. */
export type QuoteResult = { state: "quote"; quote: Quote | null; problem?: ProblemCode } | { state: "problem"; problem: ProblemInfo } | { state: "timeout" | "gone" | "cancelled" | "closed" | "not-ready" | "no-feature" };
/** What prepareClose() came to: whether the host may take the panel away now. */
export interface CloseResult {
  /** The page answered. */
  answered: boolean;
  state: HostSaveState;
  canClose: boolean;
  receipt: Receipt | null;
  place: Place | null;
  problem?: ProblemInfo;
  /** The batch out as the page made ready (an unconfirmed close), and what became of it, asked (H16). */
  request?: Outgoing | null;
  confirmed?: ReceiptLookup;
}
/** A reveal's target: one of them. */
export type Reveal = { line: number } | { heading: string } | { offset: number } | { quote: Quote };

/** What a panel tells its host as it happens. */
export interface PanelEvents {
  /** A page said hello: its generation. */
  page: { gen: number };
  ready: ReadyInfo;
  place: Place;
  selection: Selection | null;
  dirty: { dirty: boolean; editGen: number; state: HostSaveState; request?: Outgoing };
  saved: { state: "applied" | "written" | "versioned"; version: string; editGen: number; where: "buffer" | "file" | "workspace" };
  conflict: { editGen: number; theirs: { version: string; sha256?: string }; actions: string[] };
  changed: { version: string; sha256?: string; reason?: string };
  action: ActionAsk;
  link: { href: string };
  problem: ProblemInfo;
  /** A write's answer that came after its time (prepareClose's closeReady). */
  late: { type: string; message: Record<string, unknown> };
  /** An answer of a page before (its generation gone): to no page. The host logs it (an orphanReceipt). */
  orphan: { type: string; gen: number | null; message: Record<string, unknown> };
  /** A message of this panel's page refused: why (wireCheck's, "stale" for a page before's hello, "revoked" for a save or read of a panel revoked). */
  dropped: { why: string; at?: string; type?: string };
  state: PanelState;
}

/** A panel spoken with (connectPanel). */
export interface Panel {
  readonly id: string;
  readonly origin: string;
  /** Whether a frame shows the panel's page (connectPanel's `frame`); else a view of its own, its page's port handed (usePort). */
  readonly framed: boolean;
  readonly state: PanelState;
  /** Called with the state at once and at each change. */
  subscribe(listener: (state: PanelState) => void): () => void;
  on<K extends keyof PanelEvents>(type: K, listener: (event: PanelEvents[K]) => void): () => void;
  /**
   * The page opened: what to show it as, where, how, and whether it edits (the panel's mode by default). Opened again at each new page;
   * one the page had not answered as another loaded is answered by the next page's open. Revoked: refused, nothing sent.
   */
  open(ask?: { want?: { view?: ViewKind; actions?: string[] }; place?: Place; look?: Look; mode?: Mode }): Promise<OpenResult>;
  /** Take the reader to a place (a line, a heading, an offset, a quote's words); `signal` cancels it. */
  reveal(where: Reveal, options?: { signal?: AbortSignalLike }): Promise<RevealResult>;
  /** What the reader selected, with its words (the feature quote). */
  quote(ask?: { context?: "none" | "lines"; most?: number; unit?: "cp" | "utf16" }, options?: { signal?: AbortSignalLike }): Promise<QuoteResult>;
  /** How the page looks (kept for the pages after). Whether it was sent now. */
  look(look: Look): boolean;
  visibility(hidden: boolean): boolean;
  /** The panel's mode, why (a code). Whether it was sent now. */
  setMode(mode: Mode, why?: string): boolean;
  /** The host's buffer changed outside the page. */
  changed(change: { version: string; sha256?: string; reason?: string }): boolean;
  /**
   * The page asked to make ready to close: what of the reader's words is where, and whether the host may take it away. An unconfirmed
   * close of a batch out (`confirm`, true by default): what became of it asked first (confirm()); written with nothing typed after it,
   * it may close; never taken, the page asked once more (it sends the batch again, the same id).
   */
  prepareClose(reason: CloseReason, options?: { hold?: boolean; confirm?: boolean }): Promise<CloseResult>;
  /**
   * What became of the batch the page has out (state.request): asked of onReceipt (a file's), else of the saves this panel answered
   * (a buffer's); `retry` where none took it (the page sends it again, the same id, and the side that applies it takes it once),
   * `clean` where it is where it goes and holds every edit (the panel said clean then). No batch out: nothing asked.
   */
  confirm(): Promise<ConfirmResult>;
  /**
   * The grant withdrawn: the page reads and writes no more, the reader's words left on it. Its saves from now on are refused
   * (revoked) and its reads answered by none, never the host's (each `dropped` revoked; a save asked before answered as it was);
   * a page loaded again is told so and never opened; open() and setMode("edit") refused. Another grant opens it again: retarget.
   */
  revoke(): boolean;
  /** The panel done: the page told so, nothing heard any more. */
  dispose(): void;
  /** Another port a view's page was handed (it loaded again). */
  usePort(port: PortLike): void;
  /** Another panel in the same frame (the server started again: another id and origin), opened where the reader was. */
  retarget(next: { panel: string; origin: string; address?: string }): void;
}

// ---------- a panel ----------

const WIRE_REQUESTS_OF = new Set(Object.keys(WIRE_REQUESTS as Record<string, unknown>));
const plain = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const SAVES_KEPT = 64; // answers to a page's saves kept, for its retries
const defaultClock: Clock = { schedule: (run, ms) => setTimeout(run, ms), cancel: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) };
const originOf = (value: string, what: string): string => {
  const origin = hostOrigin(value) as string | null;
  if (!origin) throw new TypeError(`${what}: an origin, scheme://host[:port], nothing after it`);
  return origin;
};
const panelIdOf = (value: string): string => {
  if (typeof value !== "string" || !PANEL_ID.test(value)) throw new TypeError("panel: the panel's id the server gave");
  return value;
};

type Wire = Record<string, unknown> & { type: string; gen?: number; id?: string; re?: string };
// An answer to a page's request (a save's receipt, a read's words), or none.
type Reply = { type: string; fields: Record<string, unknown> } | null;
type Checked = { ok: true; message: Wire } | { ok: false; why: string; at?: string };
// The shared modules are plain JavaScript: what of them this file uses, typed as it uses it.
type Handle = { alive(): boolean };
type ViewSessionsApi = {
  attach(id: string, key: string, conn: unknown): void;
  drop(id: string): boolean;
  bind(id: string): Handle;
  showing(key: string): string[];
};
type DocSessionsApi = {
  claimWriter(key: string, view: string): HandResult;
  release(key: string, view: string): boolean;
  beginHand(key: string, from: string | null, to: string): boolean;
  handOver(key: string, from: string | null, to: string, receipt: unknown, options: { editing: boolean; shown: boolean }): HandResult;
  writerOf(key: string): string | null;
  get(key: string): DocSession | null;
};
const sessions = viewSessions as unknown as {
  createViewSessions(): ViewSessionsApi;
  createDocSessions(options: { handFor?: number; alive(view: string): boolean }): DocSessionsApi;
  docKey(ref: { host: string; workspace: string | null; provider: string; id: string }): string;
  askHand(handle: Handle, options: { within: number; command: string; fields: Record<string, unknown> }): Promise<{ receipt: unknown; asked: boolean }>;
};
const check = (data: unknown, from: "host" | "page", options: { features?: readonly string[]; panel?: string; gen?: number }): Checked => wireCheck(data, from, options) as Checked;
const envelope = (type: string, head: { panel: string; gen?: number; id?: string; re?: string }, fields: Record<string, unknown> = {}): Wire => wireEnvelope(type, head, fields) as Wire;
type Sent = { id: string; done: Promise<{ state: string; message?: Wire }> };
type Requests = {
  readonly gen: number;
  send(type: string, options?: { id?: string }): Sent;
  take(message: Wire): { state: "answered" | "late" | "orphan" | "stray"; request?: { id: string; type: string; gen: number }; message: Wire };
  cancel(id: string): boolean;
  setGen(gen: number): void;
  close(): void;
};

/** A panel's page spoken with (above). */
export function connectPanel(options: PanelOptions): Panel {
  if (!plain(options)) throw new TypeError("connectPanel: its options");
  let id = panelIdOf(options.panel);
  let origin = originOf(options.origin, "origin");
  const { frame = null, onSave, onRead, onAction, onLink } = options;
  let port: PortLike | null = options.port ?? null;
  if (!frame && !port) throw new TypeError("connectPanel: a frame, or a port");
  if (frame && port) throw new TypeError("connectPanel: a frame or a port, not both");
  const overPort = Boolean(port) || options.transport === "port";
  const host: Listening | null = frame ? options.window ?? (globalThis as unknown as Listening) : null;
  const clock = options.clock ?? defaultClock;
  const timeouts = { ...(options.timeouts ?? {}) };
  const reopen = options.reopen !== false;
  const makeChannel = options.channel ?? (() => new MessageChannel() as unknown as ChannelLike);
  const asked: Feature[] = (options.features ?? ["quote", ...(onSave ? ["save" as const] : []), ...(onAction ? ["actions" as const] : []), ...(onLink ? ["links" as const] : [])])
    .filter((feature, at, all) => (WIRE_FEATURES as readonly string[]).includes(feature) && all.indexOf(feature) === at);
  if (asked.includes("save") && (!onSave || !onRead)) throw new TypeError("connectPanel: the feature save needs onSave and onRead");
  const container = { ...(options.container ?? {}), transport: overPort ? "port" : "frame" };

  const makeRequests = (): Requests => (createRequests as unknown as (options: Record<string, unknown>) => Requests)({ gen: 0, schedule: clock.schedule, cancel: clock.cancel, timeouts });
  let requests = makeRequests();
  let lastGen = 0; // the highest generation of a page of this panel's: one at or below it is a page before
  let helloId: string | null = null;
  let lastOpen: { want?: { view?: ViewKind; actions?: string[] }; place?: Place; look?: Look; mode?: Mode } | null = null;
  let look: Look | null = null;
  let opened: ((result: OpenResult) => void)[] = []; // open() calls waiting for the page's hello
  // open() calls waiting for the page's answer, by the id of the open sent for them: a page that goes first (a frame's load, another
  // port, retarget) hands them on to the next page's hello, so a host's open is answered by the page there, never lost to a load.
  const asking = new Map<string, ((result: OpenResult) => void)[]>();
  const handOn = () => {
    for (const callers of asking.values()) opened.push(...callers);
    asking.clear();
  };
  const revokedProblem = (): ProblemInfo => (state.problem?.code === "revoked" ? state.problem : (problemFields("revoked") as ProblemInfo));
  const revoked = () => state.phase === "revoked";
  // A page's save requests answered, by id and what it saves (its edit and version: one id of another save is another): a retry
  // given the same answer (of this page or, its words restored, of the next).
  const saves = new Map<string, Promise<Reply>>();
  // What became of each save this panel answered, by its request's id (H16: confirm() of a buffer's batch): pending, then the receipt's state.
  const saveStates = new Map<string, ReceiptLookup>();
  const listeners = new Map<keyof PanelEvents, Set<(event: never) => void>>();
  const watchers = new Set<(state: PanelState) => void>();
  let state: PanelState = Object.freeze({ phase: "connecting", gen: 0, features: [], ready: null, problem: null, mode: null, place: null, selection: null, dirty: false, editGen: 0, saveState: "nothing", request: null });

  const emit = <K extends keyof PanelEvents>(type: K, event: PanelEvents[K]) => {
    for (const listener of [...(listeners.get(type) ?? [])]) {
      try {
        (listener as (value: PanelEvents[K]) => void)(event);
      } catch (error) {
        queueMicrotask(() => { throw error; }); // a listener's error is its own, never the panel's
      }
    }
  };
  const update = (change: Partial<PanelState>) => {
    state = Object.freeze({ ...state, ...change });
    for (const watcher of [...watchers]) {
      try {
        watcher(state);
      } catch (error) {
        queueMicrotask(() => { throw error; });
      }
    }
    emit("state", state);
  };
  const closed = () => state.phase === "closed";

  // ---------- out ----------
  // Message `message` to the page (checked first, as the page will: a host's mistake is a TypeError here). Whether it went.
  const post = (message: Wire): boolean => {
    const checkedOut = check(message, "host", { features: message.type === "hello" || message.type === "port" ? undefined : state.features, panel: id });
    if (!checkedOut.ok) throw new TypeError(`embed: the host's ${message.type} is no message of the protocol (${checkedOut.why}${checkedOut.at ? ` at ${checkedOut.at}` : ""})`);
    if (closed()) return false;
    if (port) {
      port.postMessage(checkedOut.message);
      return true;
    }
    const target = frame?.contentWindow;
    if (!target) return false;
    target.postMessage(checkedOut.message, origin); // the embed source's origin alone: never "*"
    return true;
  };
  const own = () => ({ panel: id, gen: state.gen });
  // A message the host would send, held to the protocol (a TypeError where it is none) before anything of it is kept.
  const shaped = (type: string, fields: Record<string, unknown>) => {
    const held = check(envelope(type, { panel: id, gen: 1, ...(WIRE_REQUESTS_OF.has(type) ? { id: "x" } : {}) }, fields), "host", { panel: id });
    if (!held.ok) throw new TypeError(`embed: ${type} is no message of the protocol (${held.why}${held.at ? ` at ${held.at}` : ""})`);
  };

  // ---------- in ----------
  const onMessage = (event: MessageEventLike, viaPort: boolean) => {
    if (closed()) return;
    if (!viaPort) {
      // A window's message: of this frame's page alone, of the embed source's origin (a port's carries neither: holding it is the proof).
      if (!frame || event.source !== frame.contentWindow || event.source === null) return;
      if (event.origin !== origin) return emit("dropped", { why: "origin" });
    }
    // (Its generation compared here, not by the checker: an answer of a page before is told apart, an orphan, from any other.)
    const checked = check(event.data, "page", { features: state.features, panel: id });
    if (!checked.ok) {
      if (checked.why === "unknown" || checked.why === "panel") return; // room for more; another panel's (one before in this frame)
      return emit("dropped", { why: checked.why, ...(checked.at ? { at: checked.at } : {}), ...(plain(event.data) && typeof event.data.type === "string" ? { type: event.data.type.slice(0, 40) } : {}) });
    }
    const message = checked.message;
    if (message.type !== "hello" && message.gen !== state.gen) {
      // Of a page before this one (or of one not hello'd yet): nothing of it reaches the host but an answer's being an orphan.
      const taken = typeof message.re === "string" ? requests.take(message) : null;
      if (taken?.state === "orphan") return emit("orphan", { type: message.type, gen: typeof message.gen === "number" ? message.gen : null, message });
      return emit("dropped", { why: "gen", type: message.type });
    }
    if (message.type === "save" || message.type === "read") return void answerAsk(message);
    if (typeof message.re === "string") {
      const taken = requests.take(message);
      if (taken.state === "orphan") return emit("orphan", { type: message.type, gen: typeof message.gen === "number" ? message.gen : null, message });
      if (taken.state === "late") {
        if (message.type === "closeReady") closeAnswered(message);
        return emit("late", { type: message.type, message });
      }
      if (taken.state === "answered") {
        if (message.type === "hello") hello(message);
        return; // else the request's own promise takes it
      }
      // A stray: of no request waiting (a read's answer after its time, one cancelled). A place or a problem, which a page also says
      // unasked, is still what it says; any other is dropped.
      if (message.type !== "place" && message.type !== "problem") return emit("dropped", { why: "stray", type: message.type });
    }
    switch (message.type) {
      case "place":
        update({ place: message.place as Place });
        return emit("place", message.place as Place);
      case "selectionChanged":
        update({ selection: (message.selection as Selection | null) ?? null });
        return emit("selection", (message.selection as Selection | null) ?? null);
      case "dirty": {
        // By its state (the multi-host plan's 3.7): only nothing, applied, written and versioned make it clean, whatever its flag says
        // (a draft, a conflict, words unconfirmed or unsaved are the reader's still: never said saved).
        const said = message.state as HostSaveState;
        const dirty = Boolean(message.dirty) || !clearsDirty(said);
        const request = plain(message.request) ? { id: message.request.id as string, editGen: message.request.editGen as number } : null;
        update({ dirty, editGen: message.editGen as number, saveState: said, request });
        return emit("dirty", { dirty, editGen: message.editGen as number, state: said, ...(request ? { request } : {}) });
      }
      case "saved": {
        const saved = message as unknown as PanelEvents["saved"];
        update({ saveState: saved.state, dirty: state.dirty && stillDirty(state.editGen, saved) });
        return emit("saved", { state: saved.state, version: saved.version, editGen: saved.editGen, where: saved.where });
      }
      case "conflict":
        update({ saveState: "conflict", dirty: true });
        return emit("conflict", { editGen: message.editGen as number, theirs: message.theirs as PanelEvents["conflict"]["theirs"], actions: message.actions as string[] });
      case "changed":
        return emit("changed", { version: message.version as string, ...(message.sha256 ? { sha256: message.sha256 as string } : {}), ...(message.reason ? { reason: message.reason as string } : {}) });
      case "action": {
        const action = { name: message.name as string, ...(message.doc ? { doc: message.doc as Partial<DocInfo> } : {}) };
        try {
          onAction?.(action);
        } finally {
          emit("action", action);
        }
        return;
      }
      case "link":
        try {
          onLink?.(message.href as string);
        } finally {
          emit("link", { href: message.href as string });
        }
        return;
      case "problem": {
        const problem = { code: message.code as ProblemCode, actions: message.actions as string[], ...(message.detail ? { detail: message.detail as string } : {}) };
        update({ problem, ...(problem.code === "revoked" ? { phase: "revoked" as const } : {}) });
        return emit("problem", problem);
      }
      default:
        return;
    }
  };
  const fromWindow = (event: MessageEventLike) => {
    if (!overPort) onMessage(event, false);
  };
  const fromPort = (event: MessageEventLike) => onMessage(event, true);

  // A page's request of the host (save, read): answered once (a retry of the same id given the same answer), to that page alone. A
  // read is answered by the buffer's words alone (the protocol has no other answer to it): one that cannot be (the host's onRead
  // failing, its words past the bound, the panel revoked) is answered by none, the page's read running to its time.
  async function answerAsk(message: Wire) {
    const gen = message.gen as number;
    const asks = message.id as string;
    const failed: Reply = message.type === "read" ? null : { type: "receipt", fields: { state: "refused", reason: "internal" } };
    const saveKey = `${asks} ${message.editGen as number} ${message.version as string}`;
    let answer: Promise<Reply> | undefined = message.type === "save" ? saves.get(saveKey) : undefined;
    if (!answer && revoked()) {
      // The grant withdrawn: the page reads and writes no more, nothing it asks the host's (its words left on it; a save asked
      // before, answered or on its way, answered as it was: the host's own record tells what it took). Never kept for a retry.
      emit("dropped", { why: "revoked", type: message.type });
      if (message.type === "read") return;
      answer = Promise.resolve({ type: "receipt", fields: { state: "refused", reason: "revoked" } });
    }
    if (!answer) {
      answer = (async () => {
        if (message.type === "read") {
          const content = await onRead!();
          return { type: "content", fields: { text: content.text, version: content.version, ...(content.sha256 ? { sha256: content.sha256 } : {}) } };
        }
        saveStates.set(asks, { state: "pending" });
        while (saveStates.size > SAVES_KEPT) saveStates.delete(saveStates.keys().next().value as string);
        const given = await onSave!({ id: asks, editGen: message.editGen as number, version: message.version as string, plan: message.plan as SaveAsk["plan"] });
        saveStates.set(asks, given?.state === "applied" ? { state: "applied", version: given.version } : given?.state === "conflict" ? { state: "conflict", version: given.version } : { state: "refused", reason: given?.state === "refused" && given.reason ? given.reason : "internal" });
        const fields = given?.state === "applied" ? { state: "applied", version: given.version, ...(given.sha256 ? { sha256: given.sha256 } : {}) }
          : given?.state === "conflict" ? { state: "conflict", version: given.version, ...(given.text !== undefined ? { text: given.text } : {}), ...(given.sha256 ? { sha256: given.sha256 } : {}) }
          : { state: "refused", reason: given?.state === "refused" && given.reason ? given.reason : "internal" };
        // (Held to the protocol here, once: an answer of no shape it has, a version too long or words past the bound, refused.)
        return check(envelope("receipt", { panel: id, gen: 1, re: asks }, fields), "host", { panel: id }).ok ? { type: "receipt", fields } : failed;
      })().catch(() => {
        if (saveStates.get(asks)?.state === "pending") saveStates.set(asks, { state: "refused", reason: "internal" });
        return failed;
      });
      if (message.type === "save") {
        saves.set(saveKey, answer);
        while (saves.size > SAVES_KEPT) saves.delete(saves.keys().next().value as string);
      }
    }
    const reply = await answer;
    // (To the page that asked alone, at its generation: one loaded since never takes an answer sent to the page before. A read's
    // words, the panel revoked as the host gave them: to none; a save's receipt is what the host took, said as ever.)
    if (closed() || state.gen !== gen || !reply || (message.type === "read" && revoked())) return;
    try {
      post(envelope(reply.type, { panel: id, gen, re: asks }, reply.fields));
    } catch {
      // (Words of the host's buffer past the bound, read: no message of the protocol, none said.)
      if (failed) post(envelope(failed.type, { panel: id, gen, re: asks }, failed.fields));
    }
  }

  // ---------- opening ----------
  // The page's hello answered: its generation (above every one before, or the one it said before: the same page answering the hello
  // asked again, a frame's load after a hello the page there already answered), the features both have.
  function hello(message: Wire) {
    const gen = message.gen as number;
    const said = message.features as Feature[];
    const again = gen === lastGen && message.re === helloId;
    const wrong = gen < lastGen || (gen === lastGen && !again) ? "stale" : said.some((feature) => !asked.includes(feature)) ? "feature" : null;
    if (wrong) {
      // The hello asked answered as no page of the protocol answers it (a generation of a page before, a feature not offered): the
      // panel's problem, nothing of that page heard (its generation is never this panel's).
      helloId = null;
      emit("dropped", { why: wrong, type: "hello" });
      update({ phase: "problem", problem: problemFields("unsupported") as ProblemInfo });
      for (const resolve of opened.splice(0)) resolve({ state: "problem", problem: state.problem! });
      return;
    }
    lastGen = gen;
    helloId = null;
    requests.setGen(gen);
    const waiting = opened;
    opened = [];
    if (revoked()) {
      // A page of a panel revoked (loaded again since): its generation known, so what it asks is answered as revoked, the page told
      // so, and never opened (a grant asked again, retarget, opens one).
      update({ gen, features: [...said], ready: null, selection: null });
      emit("page", { gen });
      post(envelope("revoke", own()));
      for (const resolve of waiting) resolve({ state: "problem", problem: revokedProblem() });
      return;
    }
    update({ phase: "opening", gen, features: [...said], ready: null, problem: null, selection: null });
    emit("page", { gen });
    if (lastOpen && (reopen || waiting.length)) {
      try {
        sendOpen(lastOpen, { again: !waiting.length, callers: waiting });
      } catch {
        waiting.forEach((resolve) => resolve({ state: "gone" }));
      }
    } else waiting.forEach((resolve) => resolve({ state: "gone" }));
  }
  // A hello to the page there now (the one before's, if any, let go of).
  function sayHello() {
    if (closed()) return;
    if (helloId) requests.cancel(helloId);
    const sent = requests.send("hello");
    helloId = sent.id;
    const message = envelope("hello", { panel: id, id: sent.id }, { versions: [2], features: [...asked], container });
    if (!post(message)) {
      // (No window to post to yet: the frame's load says it again.)
    }
    void sent.done.then((outcome) => {
      if (outcome.state === "timeout" && helloId === sent.id && !closed()) {
        helloId = null;
        update({ phase: "problem", problem: problemFields("timeout") as ProblemInfo });
        for (const resolve of opened.splice(0)) resolve({ state: "timeout" });
      }
    });
  }
  // A new page there (a frame's load, a port handed): the one before's requests gone, hello'd anew.
  function newPage() {
    if (closed()) return;
    handOn();
    requests.setGen(0);
    update({ phase: state.phase === "revoked" ? "revoked" : "connecting", gen: 0, features: [], ready: null, selection: null });
    if (overPort && frame) {
      port?.removeEventListener("message", fromPort);
      port?.close();
      const channel = makeChannel();
      port = channel.port1;
      port.addEventListener("message", fromPort);
      port.start?.();
      const target = frame.contentWindow;
      if (!target) return;
      const handed = check(envelope("port", { panel: id }), "host", { panel: id });
      if (handed.ok) target.postMessage(handed.message, origin, [channel.port2]);
    }
    sayHello();
  }
  const onLoad = () => newPage();

  // The page opened as asked (`again`: a page loaded again, opened where the reader was rather than where open() first said), the
  // open() calls `callers` told what it came to (unless its page went first: then the next page's open tells them, handOn).
  function sendOpen(ask: NonNullable<typeof lastOpen>, { again = false, callers = [] as ((result: OpenResult) => void)[] } = {}): void {
    const fields: Record<string, unknown> = { mode: modeHeld ? modeNow() : ask.mode ?? modeNow() };
    if (ask.want) fields.want = ask.want;
    const place = again ? state.place ?? ask.place : ask.place ?? state.place;
    if (place) fields.place = place;
    const looks = { ...(ask.look ?? {}), ...(look ?? {}) };
    if (Object.keys(looks).length) fields.look = looks;
    const sent = requests.send("open");
    if (callers.length) asking.set(sent.id, callers);
    try {
      post(envelope("open", { ...own(), id: sent.id }, fields));
    } catch (error) {
      asking.delete(sent.id);
      requests.cancel(sent.id);
      throw error;
    }
    void sent.done.then((outcome) => {
      const result = opening(outcome);
      const told = asking.get(sent.id) ?? [];
      asking.delete(sent.id);
      for (const resolve of told) resolve(result);
    });
  }
  // What an open's answer came to, the panel's state by it.
  function opening(outcome: { state: string; message?: Wire }): OpenResult {
    if (outcome.state !== "answered" || !outcome.message) return { state: outcome.state as "timeout" | "gone" | "cancelled" };
    const answer = outcome.message;
    // (Revoked as the page answered: nothing of its ready makes the panel open again.)
    if (revoked()) return { state: "problem", problem: revokedProblem() };
    if (answer.type === "problem") {
      const problem = { code: answer.code as ProblemCode, actions: answer.actions as string[], ...(answer.detail ? { detail: answer.detail as string } : {}) };
      update({ phase: problem.code === "revoked" ? "revoked" : "problem", problem });
      emit("problem", problem);
      return { state: "problem", problem };
    }
    const { protocol: _p, v: _v, type: _t, panel: _panel, gen: _g, re: _re, ...ready } = answer;
    const info = ready as unknown as ReadyInfo;
    update({ phase: "ready", ready: info, problem: null, mode: info.mode });
    emit("ready", info);
    return { state: "ready", ready: info };
  }
  // The panel's mode: the host's word, or (a function: createDocuments') the document's, which open() and setMode() never go past.
  const modeNow = (): Mode => {
    const given = typeof options.mode === "function" ? options.mode() : options.mode;
    return given === "edit" ? "edit" : "read";
  };
  const modeHeld = typeof options.mode === "function";

  // ---------- requests ----------
  async function ask<T>(type: string, fields: Record<string, unknown>, read: (message: Wire) => T, signal?: AbortSignalLike): Promise<T | { state: string; problem?: ProblemInfo }> {
    if (closed()) return { state: "closed" };
    if (state.phase !== "ready") return { state: "not-ready" };
    if (signal?.aborted) return { state: "cancelled" };
    const sent = requests.send(type);
    const stop = () => requests.cancel(sent.id);
    signal?.addEventListener("abort", stop);
    void sent.done.then(() => signal?.removeEventListener("abort", stop));
    try {
      post(envelope(type, { ...own(), id: sent.id }, fields));
    } catch (error) {
      requests.cancel(sent.id);
      throw error;
    }
    const outcome = await sent.done;
    if (outcome.state !== "answered" || !outcome.message) return { state: outcome.state };
    if (outcome.message.type === "problem") return { state: "problem", problem: { code: outcome.message.code as ProblemCode, actions: outcome.message.actions as string[], ...(outcome.message.detail ? { detail: outcome.message.detail as string } : {}) } };
    return read(outcome.message);
  }

  function closeAnswered(message: Wire): CloseResult {
    const closeState = message.state as HostSaveState;
    const request = plain(message.request) ? { id: message.request.id as string, editGen: message.request.editGen as number } : null;
    const result: CloseResult = { answered: true, state: closeState, canClose: Boolean(message.canClose) && mayClose(closeState), receipt: message.receipt as Receipt, place: (message.place as Place | null) ?? null, ...(request ? { request } : {}) };
    if (request) update({ request });
    if (clearsDirty(closeState)) update({ dirty: false, saveState: closeState });
    else update({ saveState: closeState });
    if (result.place) update({ place: result.place });
    return result;
  }

  // The page asked once to make ready to close (prepareClose): its closeReady, its problem, or what is known without it.
  async function closeOnce(reason: CloseReason, hold: boolean): Promise<CloseResult> {
    const none = (): CloseResult => ({ answered: false, state: state.dirty ? "unconfirmed" : "nothing", canClose: !state.dirty, receipt: null, place: state.place });
    if (closed() || state.gen === 0 || state.phase === "connecting") return none();
    const sent = requests.send("prepareClose");
    post(envelope("prepareClose", { ...own(), id: sent.id }, { reason, ...(hold ? { hold: true } : {}) }));
    const outcome = await sent.done;
    if (outcome.state === "answered" && outcome.message?.type === "closeReady") return closeAnswered(outcome.message);
    if (outcome.state === "answered" && outcome.message?.type === "problem") {
      const problem = { code: outcome.message.code as ProblemCode, actions: outcome.message.actions as string[] };
      return { ...none(), answered: true, problem };
    }
    // Its time out, its page gone: not known (a late closeReady still comes, the `late` event).
    return { answered: false, state: "unconfirmed", canClose: false, receipt: null, place: state.place };
  }

  // ---------- what became of a batch (H16) ----------
  // Batch `out` looked up: the host's onReceipt (a file's), else the saves this panel answered (a buffer's); none known, "none".
  async function lookUp(out: Outgoing): Promise<ReceiptLookup> {
    try {
      if (options.onReceipt) {
        const found = await options.onReceipt({ id: out.id, editGen: out.editGen });
        return plain(found) && typeof found.state === "string" ? found : { state: "none" };
      }
    } catch {
      return { state: "none" };
    }
    return saveStates.get(out.id) ?? { state: "none" };
  }
  const LANDED = new Set(["applied", "written", "nothing"]);
  async function confirmOut(out: Outgoing | null): Promise<ConfirmResult> {
    if (!out) return { request: null, lookup: null, retry: false, clean: false };
    const lookup = await lookUp(out);
    // Where it goes, holding every edit the page said (none typed after it): clean, said by what became of it.
    const clean = LANDED.has(lookup.state) && out.editGen >= state.editGen && state.request?.id === out.id;
    if (clean && !closed()) update({ dirty: false, saveState: lookup.state === "applied" ? "applied" : lookup.state === "nothing" ? "nothing" : "written", request: null });
    return { request: out, lookup, retry: lookup.state === "none", clean };
  }

  // ---------- the start ----------
  if (frame) {
    frame.addEventListener("load", onLoad);
    host?.addEventListener("message", fromWindow);
  }
  if (port) {
    port.addEventListener("message", fromPort);
    port.start?.();
  }
  if (frame && options.address !== undefined) frame.src = options.address;
  else if (frame && !overPort) sayHello(); // (a page already there: answered now; one not yet loaded: hello'd again as it loads)
  else if (port) sayHello();
  else if (frame && overPort && frame.contentWindow) newPage();

  const panel: Panel = {
    get id() { return id; },
    get origin() { return origin; },
    get framed() { return Boolean(frame); },
    get state() { return state; },
    subscribe(listener) {
      watchers.add(listener);
      listener(state);
      return () => { watchers.delete(listener); };
    },
    on(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener as (event: never) => void);
      return () => { listeners.get(type)?.delete(listener as (event: never) => void); };
    },
    async open(ask = {}) {
      if (closed()) return { state: "closed" };
      if (!plain(ask)) throw new TypeError("open: { want?, place?, look?, mode? }");
      const { want, place, look: looks, mode } = ask;
      // (Held to the protocol before it is kept: a page loaded again is opened by it.)
      shaped("open", { mode: mode ?? "read", ...(want ? { want } : {}), ...(place ? { place } : {}), ...(looks ? { look: looks } : {}) });
      // (Revoked: the page opens no more, nothing of it kept; another grant opens one, retarget.)
      if (revoked()) return { state: "problem", problem: revokedProblem() };
      lastOpen = { ...(want ? { want } : {}), ...(place ? { place } : {}), ...(looks ? { look: looks } : {}), ...(mode ? { mode } : {}) };
      if (ask.look) look = { ...(look ?? {}), ...ask.look };
      const thisOpen = lastOpen;
      return new Promise<OpenResult>((resolve) => {
        if (state.gen === 0) opened.push(resolve);
        else sendOpen(thisOpen, { callers: [resolve] });
      });
    },
    reveal(where, { signal } = {}) {
      if (!plain(where)) throw new TypeError("reveal: { line }, { heading }, { offset } or { quote }");
      return ask("reveal", { ...where }, (message) => {
        if (message.type !== "place") return { state: "gone" as const };
        // Where the reader is now, as a place said unasked is (the page says it no more till the reader moves: a pool keeps it).
        update({ place: message.place as Place });
        return { state: "place" as const, place: message.place as Place, ...(message.found ? { found: message.found as NonNullable<Extract<RevealResult, { state: "place" }>["found"]> } : {}) };
      }, signal) as Promise<RevealResult>;
    },
    async quote(asked = {}, { signal } = {}) {
      if (!closed() && state.phase === "ready" && !state.features.includes("quote")) return { state: "no-feature" };
      return ask("quoteRequest", { ...asked }, (message) => ({ state: "quote" as const, quote: (message.quote as Quote | null) ?? null, ...(message.problem ? { problem: message.problem as ProblemCode } : {}) }), signal) as Promise<QuoteResult>;
    },
    look(next) {
      shaped("look", { ...next });
      look = { ...(look ?? {}), ...next };
      return state.gen > 0 && post(envelope("look", own(), { ...next }));
    },
    visibility(hidden) {
      return state.gen > 0 && post(envelope("visibility", own(), { hidden }));
    },
    setMode(mode, why) {
      if (mode !== "edit" && mode !== "read") throw new TypeError("setMode: edit or read");
      if (modeHeld && mode === "edit" && modeNow() !== "edit") return false; // (another view writes the document: editHere hands it over)
      if (mode === "edit" && revoked()) return false; // (revoked: the page writes no more)
      if (lastOpen) lastOpen = { ...lastOpen, mode };
      const sent = state.gen > 0 && post(envelope("mode", own(), { mode, ...(why ? { why } : {}) }));
      return sent;
    },
    changed(change) {
      return state.gen > 0 && post(envelope("changed", own(), { ...change }));
    },
    async prepareClose(reason, { hold = false, confirm = true } = {}) {
      const first = await closeOnce(reason, hold);
      const out = first.request ?? null;
      if (!confirm || !first.answered || first.state !== "unconfirmed" || !out || closed()) return first;
      const done = await confirmOut(out);
      const lookup = done.lookup ?? { state: "none" as const };
      if (done.clean) return { ...first, state: state.saveState, canClose: true, confirmed: lookup };
      if (!done.retry || closed()) return { ...first, confirmed: lookup };
      // (Never taken: the page asked once more, which sends the batch again with the same id.)
      return { ...(await closeOnce(reason, hold)), confirmed: lookup };
    },
    confirm: () => confirmOut(state.request),
    revoke() {
      if (closed()) return false;
      const sent = state.gen > 0 && post(envelope("revoke", own()));
      update({ phase: "revoked", problem: problemFields("revoked") as ProblemInfo });
      return sent;
    },
    dispose() {
      if (closed()) return;
      if (state.gen > 0) {
        try {
          post(envelope("dispose", own()));
        } catch {}
      }
      requests.close();
      handOn();
      for (const resolve of opened.splice(0)) resolve({ state: "closed" });
      frame?.removeEventListener("load", onLoad);
      host?.removeEventListener("message", fromWindow);
      port?.removeEventListener("message", fromPort);
      if (overPort) port?.close();
      saves.clear();
      saveStates.clear();
      update({ phase: "closed" });
      watchers.clear();
      listeners.clear();
    },
    usePort(next) {
      if (closed()) return;
      if (frame) throw new TypeError("usePort: a panel of a frame hands its page a port itself");
      port?.removeEventListener("message", fromPort);
      port?.close();
      port = next;
      port.addEventListener("message", fromPort);
      port.start?.();
      newPage();
    },
    retarget(next) {
      if (closed()) return;
      const nextId = panelIdOf(next.panel);
      const nextOrigin = originOf(next.origin, "origin");
      handOn();
      requests.close();
      requests = makeRequests();
      id = nextId;
      origin = nextOrigin;
      lastGen = 0;
      helloId = null;
      saves.clear();
      saveStates.clear();
      update({ phase: "connecting", gen: 0, features: [], ready: null, problem: null, selection: null });
      if (frame && next.address !== undefined) frame.src = next.address;
      else newPage();
    },
  };
  return panel;
}

// ---------- a host's documents ----------

/** A document as a host names it: where it is (the host's word for its workspace; none for one of no place), who gives it, its id there. */
export interface DocRef { workspace?: string | null; provider: "snapshot" | "buffer" | "file"; id: string }
/** What a handover gave the view it went to. */
export interface HandResult { grant: "edit" | "read" | "stay"; why: string | null; writer: string | null }
/** A document's session as it stands. */
export interface DocSession { key: string; writer: string | null; version: unknown; handing: { from: string | null; to: string; at: number } | null; inflight: number }
/** A host's documents and its views of them (createDocuments). */
export interface Documents {
  /** Document `doc` shown in view `view`: a panel spoken with (connectPanel's options), its mode the document's (the first view writes). */
  connect(view: string, doc: DocRef, options: Omit<PanelOptions, "mode">): Panel;
  /** View `view` writes its document from now: the writer asked to hand in what waits, and what its receipt lets done. */
  editHere(view: string, options?: { within?: number }): Promise<HandResult>;
  /** The view that writes document `doc`, or null. */
  writerOf(doc: DocRef): string | null;
  /** The mode of view `view`'s panel, or null for a view of none. */
  modeOf(view: string): Mode | null;
  /** The views showing document `doc`. */
  viewsOf(doc: DocRef): string[];
  /** View `view`'s panel, or null. */
  panelOf(view: string): Panel | null;
  /** Document `doc`'s session, or null. */
  session(doc: DocRef): DocSession | null;
  /** View `view` let go of: its panel disposed, its writing ended. */
  release(view: string): void;
}

/**
 * A host's documents (above): `host` the host's own name for itself (its sessions' keys: any word; two SDKs of one page never share
 * one), `handFor` how long a hand of read given in a handover is kept (view-sessions' HAND_FOR).
 */
export function createDocuments({ host = "host", handFor }: { host?: string; handFor?: number } = {}): Documents {
  type Slot = { panel: Panel; key: string; unwatch: () => void };
  const slots = new Map<string, Slot>();
  const live = (view: string) => {
    const slot = slots.get(view);
    return Boolean(slot && slot.panel.state.phase !== "closed" && slot.panel.state.phase !== "revoked");
  };
  const docs = sessions.createDocSessions({ ...(handFor ? { handFor } : {}), alive: (view: string) => live(view) });
  const views = sessions.createViewSessions();
  const keyOf = (doc: DocRef): string => {
    if (!plain(doc)) throw new TypeError("a document: { workspace?, provider, id }");
    return sessions.docKey({ host, workspace: doc.workspace ?? null, provider: doc.provider, id: doc.id });
  };
  // What the views' sessions read of a panel (view-sessions' connection): its page there and ready, its words waiting, its command.
  const connectionOf = (panel: Panel) => ({
    subscribe(fn: (snapshot: Record<string, unknown>) => void) {
      return panel.subscribe((now) => fn({
        connected: now.phase === "ready",
        commands: ["prepare-close"],
        flags: { pending: now.dirty, saving: now.saveState === "unconfirmed", offline: false },
        version: now.ready?.doc.version ?? null,
      }));
    },
    async command(name: string, fields: { hold?: boolean } = {}) {
      if (name !== "prepare-close") return { ok: false, reason: "unknown" };
      const closing = await panel.prepareClose("switch", { hold: fields.hold !== false });
      if (closing.receipt) return closing.receipt;
      return closing.answered ? { ok: true, outcome: "nothing", version: null, stored: true } : { ok: false, reason: closing.state === "nothing" ? "gone" : "timeout" };
    },
    dispose() {
      panel.dispose();
    },
  });

  function release(view: string) {
    const slot = slots.get(view);
    if (!slot) return;
    slots.delete(view);
    slot.unwatch();
    docs.release(slot.key, view);
    views.drop(view);
    slot.panel.dispose();
  }

  return {
    connect(view, doc, options) {
      if (typeof view !== "string" || !view) throw new TypeError("a view's id: a word");
      const key = keyOf(doc);
      release(view);
      const claim = docs.claimWriter(key, view) as HandResult;
      // A save of a view that does not write the document (a page that went on saving past its handover, one that never wrote):
      // refused here, never the host's buffer's, so two views never write one document.
      const onSave = options.onSave;
      const guarded = onSave ? { onSave: (save: SaveAsk) => (docs.writerOf(key) === view ? onSave(save) : { state: "refused" as const, reason: "read-only" }) } : {};
      const panel = connectPanel({ ...options, ...guarded, mode: () => (docs.writerOf(key) === view ? "edit" : "read") });
      // A page that cannot edit (its grant, its format) writes nothing: its claim let go of, for a view that can.
      const offReady = panel.on("ready", (ready) => {
        if (ready.mode === "read" && docs.writerOf(key) === view) docs.release(key, view);
      });
      const offState = panel.on("state", (now) => {
        if (now.phase === "closed" || now.phase === "revoked") docs.release(key, view);
      });
      slots.set(view, { panel, key, unwatch: () => { offReady(); offState(); } });
      views.attach(view, key, connectionOf(panel));
      void claim;
      return panel;
    },
    async editHere(to, { within = 5000 } = {}) {
      const slot = slots.get(to);
      if (!slot || !live(to)) return { grant: "stay", why: "page", writer: null };
      const { key, panel } = slot;
      const writer = docs.writerOf(key) as string | null;
      if (writer === to) return { grant: "edit", why: null, writer: to };
      if (writer === null || !live(writer)) {
        const claim = docs.claimWriter(key, to) as HandResult;
        if (claim.grant === "edit") panel.setMode("edit");
        return { grant: claim.grant, why: claim.why, writer: claim.writer };
      }
      if (!docs.beginHand(key, writer, to)) return { grant: "stay", why: "handing", writer };
      let receipt: unknown;
      try {
        receipt = (await sessions.askHand(views.bind(writer), { within, command: "prepare-close", fields: { hold: true } })).receipt;
      } catch {
        receipt = { ok: false, reason: "gone" };
      }
      const result = docs.handOver(key, writer, to, receipt, { editing: true, shown: true }) as HandResult;
      if (result.grant === "edit") {
        slots.get(writer)?.panel.setMode("read", "writer");
        slots.get(to)?.panel.setMode("edit");
      }
      return { grant: result.grant, why: result.why, writer: (docs.writerOf(key) as string | null) ?? null };
    },
    writerOf: (doc) => (docs.writerOf(keyOf(doc)) as string | null) ?? null,
    modeOf(view) {
      const slot = slots.get(view);
      if (!slot) return null;
      return docs.writerOf(slot.key) === view ? "edit" : "read";
    },
    viewsOf: (doc) => views.showing(keyOf(doc)) as string[],
    panelOf: (view) => slots.get(view)?.panel ?? null,
    session(doc) {
      const shown = docs.get(keyOf(doc)) as DocSession | null;
      return shown ? { key: shown.key, writer: shown.writer, version: shown.version, handing: shown.handing, inflight: shown.inflight } : null;
    },
    release,
  };
}

// ---------- the panel pool, a quote as text ----------

/** A panel as the pool reads it. */
export interface PoolPanel {
  readonly state: { phase: Phase; dirty: boolean; mode: Mode | null; place: Place | null };
  prepareClose(reason: CloseReason, options?: { hold?: boolean }): Promise<CloseResult>;
}
/** What the pool keeps of a panel it took away, to make it again where it was. */
export interface KeptPanel { id: string; place: Place | null; mode: Mode | null; at: number }
/** The pool's options: how many live panels at most, how many bytes their pages may hold at most (an estimate), and what takes one away. */
export interface PoolOptions {
  most?: number;
  budget?: number;
  /** A panel's bytes, estimated (its `bytes` when added, else POOL_PANEL_BYTES). */
  estimate?: (id: string, bytes: number | undefined) => number;
  /** Take panel `id` away (the host's: the frame removed, the panel disposed). Its place is kept first. */
  evict: (id: string, kept: KeptPanel) => void | Promise<void>;
  now?: () => number;
}
/** A host's live panels, at most so many, the hidden ones taken away as they go past it (createPanelPool). */
export interface PanelPool {
  add(id: string, panel: PoolPanel, options?: { bytes?: number; visible?: boolean }): Promise<TrimResult>;
  show(id: string): void;
  hide(id: string): Promise<TrimResult>;
  remove(id: string): void;
  /** What was kept of a panel taken away (null: none), and forgotten: the host makes it again there. */
  revive(id: string): KeptPanel | null;
  kept(id: string): KeptPanel | null;
  live(): string[];
  trim(): Promise<TrimResult>;
}
/** What a trim did: the panels taken away, and the ones it kept past the bounds (their words not yet where they go). */
export interface TrimResult { evicted: string[]; held: string[] }

/** The most live panels a pool keeps, and the bytes it lets their pages hold, by default; a panel's estimate when none is said. */
export const POOL_MOST = 8;
export const POOL_BUDGET = 768 * 1024 * 1024;
export const POOL_PANEL_BYTES = 48 * 1024 * 1024;

/**
 * A pool of a host's panels: the visible ones never taken away; past `most` live panels or `budget` bytes, the hidden ones taken away
 * the clean read-only ones first, used longest ago first, then the clean ones that edit, and one with words waiting only once it has
 * handed them in and may close (prepareClose suspend, hold); each one's place kept to make it again where it was.
 */
export function createPanelPool(options: PoolOptions): PanelPool {
  return makePool(options, { most: POOL_MOST, budget: POOL_BUDGET, bytes: POOL_PANEL_BYTES }) as PanelPool;
}

/**
 * Quote `quote` as text, for a host that takes nothing but text (src/shared/host-quote.mjs quoteText): `path:start-end · 版本 <8>`,
 * the words in a fence, a line where they were cut, the reader's note; in `lang` ("zh" or "en"; the page's language by default).
 */
export function quoteAsText(quote: Quote, options: { label?: string; version?: string | null; note?: string; most?: number; unit?: "cp" | "utf16"; lang?: "zh" | "en" } = {}): string {
  return asText(quote, options);
}
/** Lines `lines` of `text` as a program that ends a line at LF alone numbers them (a CR alone ends one for Gallery). */
export function linesForLf(text: string, lines: LineRange): LineRange {
  return toLf(text, lines);
}
/** Lines a program that ends a line at LF alone says, as Gallery's lines of `text`. */
export function linesFromLf(text: string, lines: LineRange): LineRange {
  return fromLf(text, lines);
}
/** Words `text` cut at `most` code points (unit cp) or UTF-16 units (utf16), never inside a character or, where the platform tells, a grapheme. */
export function cutWords(text: string, options: { most?: number; unit?: "cp" | "utf16" } = {}): { text: string; cut: { total: number } | null } {
  return cut(text, options);
}

/** The protocol's states of the reader's words, and its requests' times (ms). */
export const SAVE_STATES = HOST_SAVE_STATES as readonly HostSaveState[];
export const REQUEST_TIMES = Object.freeze(Object.fromEntries(Object.entries(WIRE_REQUESTS as Record<string, { timeout: number }>).map(([type, request]) => [type, request.timeout]))) as Readonly<Record<string, number>>;

// ---------- 应用到工作区 (a snapshot's panel: docs/folders.md "Applying a snapshot") ----------

/** What showApply came to. */
export type ApplyResult = { state: "versioned"; version: string } | { state: "cancelled" | "closed" | "no-feature" };
const APPLY_ADDRESS = /^http:\/\/127\.0\.0\.1:\d{1,5}\/e\/[^/?#]+\/apply$/;

/**
 * The card of 应用到工作区 in snapshot panel `panel`: `address` (host.mjs applyToFile's: the panel's page of the card, once the host
 * bound a file to it) loaded where the panel's page is, the panel the same. A frame's panel: loaded into its frame (retarget), unless
 * `load` is given. A view of its own (a port its preload handed, no frame): `load(address)` the host's, which loads the card in
 * that view and hands its page's port as ever (usePort); without it a TypeError, nothing loaded or said to the page there. The
 * card's page is the first page after the one there now (its generation above it). Resolves `versioned` (the version written, the
 * page's `saved` where "workspace") once the reader confirmed and the file was written; `cancelled` once the card's page left (取消:
 * the panel's page as it was; the host's open of another view or language loads it again too) or `signal` aborted; `closed` once
 * the panel is closed or revoked; `no-feature` once the card's page is there of a panel that did not agree save (connected without
 * onSave and onRead: never asked of a snapshot's page), which shows the card and cannot say what came of it. A `load` that throws, or
 * whose promise fails, before the card's page is there rejects with its error.
 */
export function showApply(panel: Panel, { address, signal, load }: { address: string; signal?: AbortSignalLike; load?: (address: string) => void | PromiseLike<void> }): Promise<ApplyResult> {
  if (typeof address !== "string" || !APPLY_ADDRESS.test(address)) throw new TypeError("showApply: address, applyToFile's");
  if (load !== undefined && typeof load !== "function") throw new TypeError("showApply: load, a function of the address");
  if (!load && !panel.framed) throw new TypeError("showApply: a panel of a view of its own (a port, no frame): load(address), the host loading the card there and handing its page's port (usePort)");
  if (signal?.aborted) return Promise.resolve({ state: "cancelled" });
  return new Promise((resolve, reject) => {
    // (The page there now, and any page before: never the card's, however it answers a hello asked again.)
    const before = panel.state.gen;
    let pages = 0;
    let over = false;
    const offs: (() => void)[] = [];
    const end = () => {
      if (over) return false;
      over = true;
      for (const off of offs.splice(0)) off();
      signal?.removeEventListener("abort", onAbort);
      return true;
    };
    const done = (result: ApplyResult) => {
      if (end()) resolve(result);
    };
    const failed = (error: unknown) => {
      if (pages === 0 && end()) reject(error);
    };
    const onAbort = () => done({ state: "cancelled" });
    signal?.addEventListener("abort", onAbort);
    offs.push(panel.on("saved", (saved) => {
      if (pages === 1 && saved.where === "workspace" && saved.state === "versioned") done({ state: "versioned", version: saved.version });
    }));
    offs.push(panel.on("page", ({ gen }) => {
      if (gen <= before) return;
      pages += 1;
      if (pages > 1) done({ state: "cancelled" });
      else if (!panel.state.features.includes("save")) done({ state: "no-feature" });
    }));
    offs.push(panel.subscribe((state) => {
      if (state.phase === "closed" || state.phase === "revoked") done({ state: "closed" });
    }));
    if (over) return;
    if (!load) return panel.retarget({ panel: panel.id, origin: panel.origin, address });
    try {
      const loading = load(address);
      if (loading && typeof loading.then === "function") loading.then(undefined, failed);
    } catch (error) {
      failed(error);
    }
  });
}
