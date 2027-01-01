import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { HotelId, RecipeLine, Unit } from '../shared/types';

// ---- API
export async function api<T = unknown>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new Error('Cannot reach the server. Check the connection and try again.'); }
  const data = await res.json().catch(() => ({ error: 'The server sent an unreadable reply' }));
  if (!res.ok) {
    if (res.status === 401 && path !== '/login' && path !== '/me') window.dispatchEvent(new Event('signed-out'));
    throw new Error(data.error ?? 'Request failed');
  }
  return data as T;
}

// ---- small shared stores
function store<T>(value: T) {
  const subs = new Set<() => void>();
  const get = () => value;
  return {
    get, set: (v: T) => { value = v; subs.forEach((f) => f()); },
    use: () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, get),
  };
}
export const tick = store(0);
export const hotelFilter = store<0 | HotelId>(0);
export const toast = store<{ text: string; bad?: boolean; n: number } | null>(null);
export const notify = (text: string, bad = false) => toast.set({ text, bad, n: Date.now() });

/** The server pushes "changed" whenever this login's data moves; every useData refetches. */
export function useLiveUpdates(on: boolean) {
  useEffect(() => {
    if (!on) return;
    let t = 0;
    const es = new EventSource('/api/events');
    es.onmessage = () => { clearTimeout(t); t = window.setTimeout(() => tick.set(tick.get() + 1), 120); };
    return () => { es.close(); clearTimeout(t); };
  }, [on]);
}
export function useData<T>(path: string | null) {
  const n = tick.use();
  const [state, setState] = useState<{ path: string | null; data?: T; error?: string }>({ path: null });
  useEffect(() => {
    if (!path) return;
    let live = true;
    api<T>(path).then((data) => live && setState({ path, data }), (e: Error) => live && setState((s) => ({ ...s, path, error: e.message })));
    return () => { live = false; };
  }, [path, n]);
  return { data: state.data, error: state.error, stale: state.path !== path };
}
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { lock.current = false; setBusy(false); }
  }, []);
  return { busy, error, setError, run };
}
export function useRoute() {
  const hash = useSyncExternalStore((f) => { addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, () => location.hash);
  return hash.replace(/^#\/?/, '').split('/');
}

// ---- dates
const p2 = (n: number) => String(n).padStart(2, '0');
export const iso = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const today = () => iso(new Date());
const parse = (s: string) => new Date(s.length > 10 ? s.replace(' ', 'T') : `${s}T12:00:00`);
export const fmtDate = (s: string) => parse(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const fmtDay = (s: string) => parse(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
export const fmtTime = (s: string) => s.slice(11, 16);

export interface Period { key: string; from: string; to: string }
export function periods(): (Period & { label: string })[] {
  const n = new Date(), ago = (d: number) => iso(new Date(n.getFullYear(), n.getMonth(), n.getDate() - d));
  const month = (back: number) => {
    const a = new Date(n.getFullYear(), n.getMonth() - back, 1), b = new Date(n.getFullYear(), n.getMonth() - back + 1, 0);
    return { key: `m${back}`, label: a.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }), from: iso(a), to: back ? iso(b) : today() };
  };
  return [{ key: 'today', label: 'Today', from: today(), to: today() }, { key: '7d', label: 'Last 7 days', from: ago(6), to: today() }, month(0), month(1), month(2)];
}
export const period = store<Period>(periods()[2]);

// ---- numbers
export const currency = store('LKR');
export const money = (cents: number, digits = 2) => {
  const v = cents / 100, s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const c = currency.get();
  return `${v < 0 && Number(s.replace(/,/g, '')) !== 0 ? '−' : ''}${c}${c.length > 1 ? ' ' : ''}${s}`;
};
/** Same figure without the currency code, for table columns that say the currency once. */
export const amount = (cents: number, digits = 2) => money(cents, digits).replace(currency.get(), '').replace(' ', '');
export const compact = (cents: number) => Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(cents / 100);
export const num = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d });
export const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '–');
export const qty = (n: number, unit: Unit) => {
  if (unit === 'pcs') return `${num(n, 2)} ${n === 1 ? 'pc' : 'pcs'}`;
  return Math.abs(n) >= 1000 ? `${num(n / 1000, 2)} ${unit === 'g' ? 'kg' : 'L'}` : `${num(n, 1)} ${unit}`;
};
/** The units an amount can be typed in, large one first. Everything is stored in g, ml or pcs. */
export const scales = (unit: Unit) => (unit === 'g' ? [{ label: 'kg', k: 1000 }, { label: 'g', k: 1 }] : unit === 'ml' ? [{ label: 'L', k: 1000 }, { label: 'ml', k: 1 }] : [{ label: 'pcs', k: 1 }]);
export const scale = (unit: Unit, s: number) => scales(unit)[s] ?? scales(unit)[0];
/** Purchases are typed in kg, litres or pieces and stored in g, ml or pcs. */
export const bulk = (unit: Unit) => (unit === 'g' ? { label: 'kg', k: 1000 } : unit === 'ml' ? { label: 'L', k: 1000 } : { label: 'pcs', k: 1 });
export const cents = (s: string) => (s.trim() === '' ? NaN : Math.round(Number(s) * 100));

export function recipeDiff(prev: RecipeLine[], cur: RecipeLine[]) {
  const a = new Map(prev.map((l) => [l.ingredient_id, l])), b = new Set(cur.map((l) => l.ingredient_id));
  return [
    ...cur.flatMap((l) => { const o = a.get(l.ingredient_id); return !o ? [`${l.name} added, ${qty(l.qty, l.unit)}`] : o.qty !== l.qty ? [`${l.name} ${qty(o.qty, l.unit)} → ${qty(l.qty, l.unit)}`] : []; }),
    ...prev.filter((l) => !b.has(l.ingredient_id)).map((l) => `${l.name} removed`),
  ];
}
export function downloadCsv(name: string, rows: (string | number)[][]) {
  // A leading = + - @ in text would run as a formula in Excel, so it is quoted off.
  const cell = (v: string | number) => { const s = typeof v === 'string' && /^[=+\-@]/.test(v) ? `'${v}` : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  a.download = `${name}.csv`; a.click(); URL.revokeObjectURL(a.href);
}

// ---- motion
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Rolls from the previous value to the new one. */
export function useRolling(value: number, ms = 650) {
  const [shown, setShown] = useState(calm() ? value : 0), from = useRef(shown);
  useEffect(() => {
    const a = from.current;
    if (calm() || a === value) { from.current = value; setShown(value); return; }
    let id = 0;
    const t0 = performance.now(), step = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - t0) / ms)), v = k === 1 ? value : a + (value - a) * (1 - (1 - k) ** 4);
      from.current = v; setShown(v);
      if (k < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [value, ms]);
  return shown;
}
