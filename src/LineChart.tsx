import { useEffect, useRef, useState } from 'react';
import type { Hotel, SummaryReport } from '../shared/types';
import { compact, fmtDay, money } from './lib';

const T = 14, B = 28, L = 46, R = 14;
function niceStep(max: number) {
  const raw = max / 4 || 1, p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw)!;
}
/** Click a day to open it, or drag across several to zoom in. Arrow keys and Enter do the same. */
export function LineChart({ data, hotels, onPick }: { data: SummaryReport; hotels: Hotel[]; onPick: (from: string, to: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(900), [at, setAt] = useState<number | null>(null), [drag, setDrag] = useState<number | null>(null);
  useEffect(() => { const o = new ResizeObserver(([e]) => setW(Math.max(280, e.contentRect.width))); o.observe(box.current!); return () => o.disconnect(); }, []);
  const H = w < 560 ? 220 : 300;
  const s = data.series, val = (i: number, h: number) => (h === 1 ? s[i].h1 : s[i].h2), peak = Math.max(1, ...s.flatMap((_, i) => hotels.map((h) => val(i, h.id))));
  const step = niceStep(Math.max(100, peak)), top = Math.ceil(peak / step) * step;
  const x = (i: number) => L + (s.length < 2 ? 0 : (i * (w - L - R)) / (s.length - 1)), y = (v: number) => T + (1 - v / top) * (H - T - B);
  const label = (b: string) => (data.bucket === 'hour' ? `${b}:00` : fmtDay(b)), every = Math.max(1, Math.ceil(s.length / Math.floor((w - L) / 74)));
  const i = at === null ? null : Math.min(at, s.length - 1), days = data.bucket === 'day' && s.length > 1;
  const where = (e: React.PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); return Math.max(0, Math.min(s.length - 1, Math.round(((e.clientX - r.left - L) / (w - L - R)) * (s.length - 1)))); };
  const pick = (a: number, b: number) => { setAt(null); setDrag(null); onPick(s[Math.min(a, b)].bucket, s[Math.max(a, b)].bucket); };
  const [a, b] = drag !== null && i !== null ? [Math.min(drag, i), Math.max(drag, i)] : [0, 0];
  const sum = (h: number) => { let t = 0; for (let k = a; k <= b; k++) t += val(k, h); return t; };
  return (
    <div className="chart" ref={box}>
      <svg width={w} height={H} role="img" tabIndex={0} className={days ? 'pickable' : ''} aria-label={`Net sales by ${data.bucket}. Arrow keys read values${days ? ', Enter opens the day' : ''}.`}
        onPointerDown={(e) => { if (days) { e.currentTarget.setPointerCapture(e.pointerId); const k = where(e); setAt(k); setDrag(k); } }} onPointerMove={(e) => setAt(where(e))}
        onPointerUp={(e) => { if (drag !== null) pick(drag, where(e)); }} onPointerCancel={() => { setDrag(null); setAt(null); }} onPointerLeave={() => { if (drag === null) setAt(null); }} onBlur={() => setAt(null)}
        onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { e.preventDefault(); setAt(Math.max(0, Math.min(s.length - 1, (i ?? -1) + d))); } else if (e.key === 'Enter' && days && i !== null) pick(i, i); }}>
        {Array.from({ length: Math.round(top / step) + 1 }, (_, k) => k * step).map((v) => <g key={v}><line x1={L} x2={w - R} y1={y(v)} y2={y(v)} className="grid" /><text x={L - 10} y={y(v) + 4} textAnchor="end">{compact(v)}</text></g>)}
        {s.map((p, k) => (k % every === 0 ? <text key={p.bucket} x={x(k)} y={H - 6} textAnchor={!k ? 'start' : x(k) > w - 34 ? 'end' : 'middle'}>{label(p.bucket)}</text> : null))}
        {drag !== null && <rect x={x(a)} width={Math.max(2, x(b) - x(a))} y={T} height={H - T - B} className="brush" />}
        {i !== null && <line x1={x(i)} x2={x(i)} y1={T} y2={H - B} className="cross" />}
        {hotels.map((h) => <g key={`${h.id}${data.from}${data.to}`} data-h={h.id} className="series"><polyline points={s.map((_, k) => `${x(k)},${y(val(k, h.id))}`).join(' ')} /><circle r={5} cx={x(i ?? s.length - 1)} cy={y(val(i ?? s.length - 1, h.id))} /></g>)}
      </svg>
      {i !== null && <div className="tip" style={{ left: x(i), transform: x(i) > w / 2 ? 'translateX(calc(-100% - 14px))' : 'translateX(14px)' }}>
        <b>{b > a && drag !== null ? `${label(s[a].bucket)} to ${label(s[b].bucket)}` : label(s[i].bucket)}</b>{hotels.map((h) => <div key={h.id}><span className="htag" data-h={h.id}>{h.name}</span><span>{money(b > a && drag !== null ? sum(h.id) : val(i, h.id), 0)}</span></div>)}
        {days && <small>{drag !== null ? 'Release to zoom in' : 'Click to open, drag to zoom'}</small>}</div>}
    </div>
  );
}
