// A host's panels, at most so many live (the SDK's createPanelPool, client.ts; the multi-host plan's D18): each panel's page is a
// whole page of Gallery's in a frame or a view, which holds its document, its editor and its memory, so a host that shows many
// documents keeps a few live and takes the others away as they go out of sight, making each again where the reader was when they
// come back. Never one the reader sees; never one whose words are not yet where they go: one with words waiting is asked to hand
// them in first (prepareClose `suspend`, `hold`), and taken away only when its answer says it may close (mayClose), else kept past
// the bounds and said so (`held`). Taken away first: the read-only ones, then the clean ones that edit, each used longest ago first.

import type { CloseResult, KeptPanel, PanelPool, PoolOptions, PoolPanel, TrimResult } from "./client.ts";

type Entry = { id: string; panel: PoolPanel; bytes: number; visible: boolean; used: number; trimming: boolean };

/** A pool of a host's panels (client.ts createPanelPool, which gives the bounds by default). */
export function createPanelPool(options: PoolOptions, defaults: { most: number; budget: number; bytes: number }): PanelPool {
  if (!options || typeof options.evict !== "function") throw new TypeError("createPanelPool: evict, which takes a panel away");
  const most = Number.isInteger(options.most) && (options.most as number) >= 1 ? (options.most as number) : defaults.most;
  const budget = Number.isFinite(options.budget) && (options.budget as number) > 0 ? (options.budget as number) : defaults.budget;
  const now = options.now ?? (() => Date.now());
  const estimate = options.estimate ?? ((_id: string, bytes: number | undefined) => (Number.isFinite(bytes) && (bytes as number) >= 0 ? (bytes as number) : defaults.bytes));
  const entries = new Map<string, Entry>();
  const keptOf = new Map<string, KeptPanel>();
  let clock = 0;
  const tick = () => ++clock; // the order of use, never two alike (a clock's time may be)
  let running: Promise<TrimResult> | null = null;
  let again = false;

  const over = () => {
    const live = [...entries.values()];
    return live.length > most || live.reduce((sum, each) => sum + each.bytes, 0) > budget;
  };
  // The ones that may go, in the order they go: hidden, the read-only first, then the clean ones that edit, then the rest, each the one used longest ago first.
  const order = () => [...entries.values()].filter((each) => !each.visible && !each.trimming).sort((a, b) => rank(a) - rank(b) || a.used - b.used);
  const rank = (entry: Entry) => {
    const { mode, dirty } = entry.panel.state;
    if (!dirty && mode !== "edit") return 0;
    if (!dirty) return 1;
    return 2;
  };
  const take = async (entry: Entry): Promise<boolean> => {
    const { place, mode } = entry.panel.state;
    const kept: KeptPanel = { id: entry.id, place: place ?? null, mode: mode ?? null, at: now() };
    if (entry.panel.state.dirty) {
      // Its words handed in first, kept by the page until it is shown again or taken away; taken away only on what may close.
      entry.trimming = true;
      let closing: CloseResult;
      try {
        closing = await entry.panel.prepareClose("suspend", { hold: true });
      } catch {
        closing = { answered: false, state: "unconfirmed", canClose: false, receipt: null, place: null };
      } finally {
        entry.trimming = false;
      }
      // (Shown again, used again, or let go of while it answered: it stays, or is gone already.)
      if (entries.get(entry.id) !== entry || entry.visible) return false;
      if (!closing.canClose) return false;
      if (closing.place) kept.place = closing.place;
    }
    if (entries.get(entry.id) !== entry || entry.visible) return false;
    entries.delete(entry.id);
    keptOf.set(entry.id, kept);
    try {
      await options.evict(entry.id, kept);
    } catch {
      // The host's to tell: the panel is out of the pool either way, its place kept.
    }
    return true;
  };
  const trimOnce = async (): Promise<TrimResult> => {
    const evicted: string[] = [];
    const held: string[] = [];
    for (const entry of order()) {
      if (!over()) break;
      if (await take(entry)) evicted.push(entry.id);
      else if (entries.get(entry.id) === entry && !entry.visible) held.push(entry.id);
    }
    return { evicted, held };
  };
  // One trim at a time; one asked while one runs runs again after it (the bounds as they are then).
  const trim = (): Promise<TrimResult> => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      const result: TrimResult = { evicted: [], held: [] };
      do {
        again = false;
        const once = await trimOnce();
        result.evicted.push(...once.evicted);
        result.held = once.held;
      } while (again);
      running = null;
      return result;
    })();
    return running;
  };
  const named = (id: string) => {
    if (typeof id !== "string" || !id) throw new TypeError("a panel's id: a word");
    return id;
  };

  return {
    add(id, panel, { bytes, visible = true } = {}) {
      named(id);
      if (!panel || typeof panel.prepareClose !== "function" || !panel.state) throw new TypeError("add: a panel (connectPanel's)");
      keptOf.delete(id);
      entries.set(id, { id, panel, bytes: estimate(id, bytes), visible, used: tick(), trimming: false });
      return trim();
    },
    show(id) {
      const entry = entries.get(named(id));
      if (!entry) return;
      entry.visible = true;
      entry.used = tick();
    },
    hide(id) {
      const entry = entries.get(named(id));
      if (entry) {
        entry.visible = false;
        entry.used = tick();
      }
      return trim();
    },
    remove(id) {
      entries.delete(named(id));
      keptOf.delete(id);
    },
    revive(id) {
      const kept = keptOf.get(named(id)) ?? null;
      keptOf.delete(id);
      return kept;
    },
    kept: (id) => keptOf.get(named(id)) ?? null,
    live: () => [...entries.keys()],
    trim,
  };
}
