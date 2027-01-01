import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { HotelId, Me, OrderDetail, Unit } from '../shared/types';
import { amount, calm, currency, fmtDate, fmtTime, hotelFilter, iso, num, period, periods, qty, scale, scales, today, toast, useAction, useData, useRolling } from './lib';

export const MeContext = createContext<Me>(null!);
export const useMe = () => useContext(MeContext);
export const useHotelName = () => { const { hotels } = useMe(); return (id: HotelId) => hotels.find((h) => h.id === id)?.name ?? ''; };

export function HotelTag({ id }: { id: HotelId }) { return <span className="htag" data-h={id}>{useHotelName()(id)}</span>; }

export function Dialog({ title, onClose, children, wide, footer }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  const [closing, setClosing] = useState(false);
  const leave = () => { if (calm()) return onClose(); setClosing(true); setTimeout(onClose, 140); };
  return (
    <dialog ref={ref} className={`${wide ? 'wide' : ''} ${closing ? 'closing' : ''}`} onCancel={(e) => { e.preventDefault(); leave(); }} aria-label={title}>
      <header><h2>{title}</h2><button type="button" className="quiet" onClick={leave}>Close</button></header>
      <div className="dialog-body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </dialog>
  );
}
export const Field = ({ label, hint, children, className = '' }: { label: string; hint?: string; children: ReactNode; className?: string }) => (
  <label className={`field ${className}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
);
/** A quantity with a choice of kg or g, L or ml. `s` is the place in `scales`. An untouched `base` amount is converted
 *  when the unit changes; a number someone typed is left as typed. */
export function QtyInput({ label, unit, value, s, base, onChange }: { label: string; unit?: Unit; value: string; s: number; base?: number; onChange: (v: { value: string; s: number }) => void }) {
  const at = unit && scale(unit, s), all = unit ? scales(unit) : [];
  const pick = (n: number) => onChange({ s: n, value: base !== undefined && value === String(base / at!.k) ? String(base / all[n].k) : value });
  return <span className="affix"><input aria-label={label} inputMode="decimal" value={value} onChange={(e) => onChange({ value: e.target.value, s })} />
    {all.length > 1 ? <select aria-label={`${label} unit`} value={all.indexOf(all.find((x) => x.label === at!.label)!)} onChange={(e) => pick(Number(e.target.value))}>{all.map((x, i) => <option key={x.label} value={i}>{x.label}</option>)}</select> : <i>{at?.label}</i>}</span>;
}
export function Seg<T extends string | number>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  const box = useRef<HTMLDivElement>(null), thumb = useRef<HTMLSpanElement>(null);
  // The white thumb is measured onto the active option, so it slides whatever the label widths are.
  useLayoutEffect(() => {
    const place = () => { const b = box.current?.querySelector<HTMLElement>('[aria-pressed="true"]'), t = thumb.current; if (b && t) { t.style.width = `${b.offsetWidth}px`; t.style.transform = `translateX(${b.offsetLeft}px)`; } };
    place();
    const o = new ResizeObserver(place); box.current!.querySelectorAll('button').forEach((b) => o.observe(b));
    return () => o.disconnect();
  }, [value, options.length]);
  return <div className="seg" role="group" aria-label={label} ref={box}><span className="thumb" ref={thumb} />{options.map((o) => <button type="button" key={o.value} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}</div>;
}
export const ErrorNote = ({ children }: { children?: ReactNode }) => (children ? <p className="error" role="alert">{children}</p> : null);
export const Loading = ({ error }: { error?: string }) => (error ? <ErrorNote>{error}</ErrorNote> : <div className="skeleton" role="status" aria-label="Loading"><i /><i /><i /><i /></div>);
export const Empty = ({ children }: { children: ReactNode }) => <p className="muted pad">{children}</p>;

export const Rolling = ({ value, format }: { value: number; format: (n: number) => string }) => { const v = useRolling(value); return <span aria-label={format(value)} role="text">{format(v)}</span>; };
/** Highlights its content for a moment when the value changes while you are looking at it. */
export function Flash({ value, children }: { value: number; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null), last = useRef(value);
  useEffect(() => {
    if (last.current === value) return;
    const up = value > last.current; last.current = value;
    if (!calm()) ref.current?.animate([{ backgroundColor: up ? '#b9e6c9' : '#fbdfa6' }, { backgroundColor: 'transparent' }], { duration: 1600, easing: 'ease-out' });
  }, [value]);
  return <span ref={ref} className="flash">{children}</span>;
}
const ICONS: Record<string, string> = {
  overview: 'M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z', purchases: 'M3 6h11v10H3zM14 9h4l3 4v3h-7zM7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  stock: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8', menus: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM9 9h6M9 13h6', reports: 'M4 20h16M7 16v-5M12 16V5M17 16V9',
  find: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5', hotels: 'M5 20V5h9v15M14 10h5v10M3 20h18M8 9h3M8 13h3', sales: 'M3 6h18v12H3zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 12h.01M18 12h.01', profit: 'M4 17l6-6 4 4 6-8M15 7h5v5', orders: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  foodcost: 'M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21V3c-3 2-4 5-4 10h4', pos: 'M5 4h14v7H5zM3 15h18v5H3zM8 7.5h5M7 11v4M17 11v4', out: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9' };
export const Icon = ({ name }: { name: string }) => <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg>;

export function Toast() {
  const t = toast.use();
  useEffect(() => { if (!t) return; const id = setTimeout(() => toast.set(null), 4000); return () => clearTimeout(id); }, [t]);
  return <div className="toast-area" role="status">{t && <div key={t.n} className={`toast ${t.bad ? 'bad' : ''}`}>{t.text}</div>}</div>;
}
export function HotelFilter() {
  const { hotels } = useMe(), v = hotelFilter.use();
  return <Seg label="Hotel" value={v} onChange={hotelFilter.set} options={[{ value: 0 as 0 | HotelId, label: 'Both hotels' }, ...hotels.map((h) => ({ value: h.id, label: <span className="htag" data-h={h.id}>{h.name}</span> }))]} />;
}
export function PeriodPicker() {
  const p = period.use(), all = periods();
  return (
    <div className="period">
      <select aria-label="Period" value={p.key} onChange={(e) => { const f = all.find((x) => x.key === e.target.value); period.set(f ?? { ...p, key: 'custom' }); }}>
        {all.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}<option value="custom">Custom dates</option>
      </select>
      {p.key === 'custom' && <>
        <input type="date" aria-label="From" value={p.from} max={p.to} onChange={(e) => e.target.value && period.set({ ...p, from: e.target.value, to: e.target.value > p.to ? e.target.value : p.to })} />
        <span className="muted">to</span>
        <input type="date" aria-label="To" value={p.to} min={p.from} max={iso(new Date())} onChange={(e) => e.target.value && period.set({ ...p, to: e.target.value > today() ? today() : e.target.value, from: e.target.value < p.from ? e.target.value : p.from })} />
      </>}
    </div>
  );
}
export const orderPlace = (o: { type: string; place: string }) => (o.type === 'takeaway' ? 'Takeaway' : `${o.type === 'room' ? 'Room' : 'Table'} ${o.place}`);

export function Receipt({ o }: { o: OrderDetail }) {
  const { hotels } = useMe(), h = hotels.find((x) => x.id === o.hotel_id)!;
  return (
    <div className="receipt-slot"><div className="receipt">
      <strong>{h.name}</strong><div>{h.address}</div><div>{h.phone}</div>
      <hr /><div className="row"><span>{o.no}</span><span>{fmtDate(o.ts)} {fmtTime(o.ts)}</span></div><div className="row"><span>{orderPlace(o)}</span><span>{o.payment === 'room' ? 'Room account' : o.payment === 'card' ? 'Card' : 'Cash'}</span></div><hr />
      {o.lines.map((l) => <div className="row" key={l.item_id}><span>{l.qty} × {l.name}</span><span>{amount(l.qty * l.unit_price)}</span></div>)}
      <hr /><div className="row"><span>Subtotal</span><span>{amount(o.subtotal)}</span></div>
      {o.service > 0 && <div className="row"><span>Service</span><span>{amount(o.service)}</span></div>}
      {o.tax > 0 && <div className="row"><span>Tax</span><span>{amount(o.tax)}</span></div>}
      <div className="row total"><span>Total {currency.get()}</span><span>{amount(o.total)}</span></div>
      {o.status === 'void' && <div className="void">VOID</div>}
      <hr /><div>{h.receipt_footer}</div>
    </div></div>
  );
}

export function OrderDialog({ id, onClose, onVoid }: { id: number; onClose: () => void; onVoid?: (id: number) => Promise<unknown> }) {
  const { data: o, error } = useData<OrderDetail>(`/orders/${id}`);
  const act = useAction();
  const [sure, setSure] = useState(false);
  return (
    <Dialog title={o ? `Order ${o.no}` : 'Order'} wide={!!o?.draws} onClose={onClose} footer={o && <>
      <ErrorNote>{act.error}</ErrorNote>
      {onVoid && o.status === 'paid' && (sure
        ? <button className="danger" disabled={act.busy} onClick={() => act.run(async () => { await onVoid(o.id); setSure(false); })}>Yes, void and return stock</button>
        : <button className="danger" onClick={() => setSure(true)}>Void order</button>)}
      <button onClick={() => print()}>Print receipt</button></>}>
      {!o ? <Loading error={error} /> : <div className={o.draws ? 'order-split' : ''}>
        <Receipt o={o} />
        {o.draws && <div>
          <h3>What was sold</h3>
          <table><thead><tr><th>Dish</th><th>Recipe</th><th className="n">Sales</th><th className="n">Food cost</th></tr></thead>
            <tbody>{o.lines.map((l) => <tr key={l.item_id}><td>{l.qty} × {l.name}</td><td>v{l.version}</td><td className="n">{amount(l.qty * l.unit_price)}</td><td className="n">{amount(l.cogs!)}</td></tr>)}</tbody></table>
          <h3>Stock taken, oldest batch first</h3>
          <table><thead><tr><th>Ingredient</th><th>Batch</th><th className="n">Quantity</th><th className="n">Cost</th></tr></thead>
            <tbody>{o.draws.map((d) => <tr key={d.batch_id}><td>{d.ingredient}</td><td>#{num(d.batch_id)}, {fmtDate(d.received_on)}</td><td className="n">{qty(d.qty, d.unit)}</td><td className="n">{amount(d.qty * d.unit_cost)}</td></tr>)}</tbody></table>
        </div>}
      </div>}
    </Dialog>
  );
}
