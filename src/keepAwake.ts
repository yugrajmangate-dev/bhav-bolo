// Keeps a free Render service awake during a set window by visiting its own public address.
// Render puts a free service to sleep after 15 minutes without inbound requests, and a sleeping
// service answers 502 for a minute or more while it wakes. A visit to the public address goes
// through Render's proxy, so it counts as inbound traffic. Before the window nothing is visited and
// the service may sleep; any request during the window (a judge, or the keep-awake workflow) wakes
// it, and from then on it keeps itself awake until the end of the window.

export interface KeepAwakeOptions {
  url: string | undefined;
  path: string;
  from?: string | undefined;
  until: string | undefined;
  everyMs?: number;
  now?: () => number;
  fetch?: (url: string, init?: RequestInit) => Promise<unknown>;
}

export interface KeepAwake {
  target: string;
  from: number | undefined;
  until: number;
  tick: () => Promise<boolean>;
  stop: () => void;
}

export function startKeepAwake(options: KeepAwakeOptions): KeepAwake | undefined {
  const now = options.now ?? Date.now;
  const until = Date.parse(options.until ?? '');
  const from = options.from ? Date.parse(options.from) : undefined;
  if (!options.url || Number.isNaN(until) || now() >= until) return undefined;
  if (from !== undefined && (Number.isNaN(from) || from >= until)) return undefined;
  const target = new URL(options.path, options.url).toString();
  const visit = options.fetch ?? ((url: string, init?: RequestInit) => fetch(url, init));
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = undefined;
  };
  const tick = async (): Promise<boolean> => {
    const t = now();
    if (t >= until) {
      stop();
      return false;
    }
    if (from !== undefined && t < from) return false;
    try {
      await visit(target, { signal: AbortSignal.timeout(30_000) });
    } catch {
      // A failed visit is tried again at the next tick.
    }
    return true;
  };
  timer = setInterval(() => void tick(), options.everyMs ?? 10 * 60_000);
  timer.unref();
  return { target, from, until, tick, stop };
}
