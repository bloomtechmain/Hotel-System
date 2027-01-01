import { useEffect, useRef, useState } from 'react';
import type { MenuItem, OrderDetail, OrderSummary, OrderType, Payment, StockRow } from '../../shared/types';
import { amount, api, calm, currency, fmtTime, money, num, tick, useAction, useData } from '../lib';
import { isDrink, Plate } from '../Plate';
import { Dialog, Empty, ErrorNote, Flash, Loading, orderPlace, OrderDialog, Receipt, Rolling, Seg, useMe } from '../ui';

type Cart = Record<number, number>;
/** Running orders by place: 'table:4', 'room:103', 'takeaway', or '' before a place is chosen. */
type Tabs = Record<string, Cart>;
/** What the cashier unticked, by the same places. Nothing here means service and tax are both added. */
type Charge = 'service' | 'tax';
type Off = Record<string, Partial<Record<Charge, boolean>>>;
const placeOf = (key: string) => { const [type, place = ''] = key.split(':'); return { type: type as OrderType, place }; };
const placeName = (key: string) => (key ? orderPlace(placeOf(key)) : 'No table yet');

/** Running orders are kept on this till until they are paid, so a refresh does not lose them. */
function useSaved<T extends object>(store: string) {
  const [v, setV] = useState<T>(() => { try { return JSON.parse(localStorage.getItem(store) ?? '{}') as T; } catch { return {} as T; } });
  useEffect(() => { localStorage.setItem(store, JSON.stringify(v)); }, [store, v]);
  return [v, setV] as const;
}
/** Sends a copy of the dish's plate from the key to the docket. */
function fly(from: Element | null, to: Element | null) {
  if (!from || !to || calm()) return;
  const a = from.getBoundingClientRect(), b = to.getBoundingClientRect(), c = from.cloneNode(true) as SVGElement;
  Object.assign(c.style, { position: 'fixed', left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px`, zIndex: '30', pointerEvents: 'none', margin: '0' });
  document.body.append(c);
  const dx = b.left + b.width / 2 - a.left - a.width / 2, dy = b.top + 40 - a.top - a.height / 2;
  c.animate([{ transform: 'none' }, { transform: `translate(${dx * 0.55}px, ${dy * 0.55 - 70}px) rotate(140deg) scale(0.75)`, offset: 0.55 }, { transform: `translate(${dx}px, ${dy}px) rotate(260deg) scale(0.2)`, opacity: 0.4 }], { duration: 480, easing: 'cubic-bezier(.3,.1,.4,1)' }).onfinish = () => c.remove();
}

const SEATS = [2, 4, 4, 2, 6, 4];
function TableTop({ seats }: { seats: number }) {
  const long = seats === 6, w = long ? 124 : 84, xs = long ? [31, 62, 93] : seats === 4 ? [28, 56] : [42];
  return <svg viewBox={`0 0 ${w} 84`} aria-hidden="true">{xs.flatMap((x) => [<rect key={`a${x}`} className="chair" x={x - 9} y="4" width="18" height="12" rx="4" />, <rect key={`b${x}`} className="chair" x={x - 9} y="68" width="18" height="12" rx="4" />])}
    {seats === 2 ? <circle className="top" cx="42" cy="42" r="24" /> : <rect className="top" x="12" y="18" width={w - 24} height="48" rx="7" />}</svg>;
}
function Floor({ tables, rooms, at, totals, onPick }: { tables: number; rooms: number; at: string; totals: Map<string, number>; onPick: (key: string) => void }) {
  const spot = (key: string, label: string, kind: string, top?: React.ReactNode, wide = false) => <button key={key} className={`spot ${kind} ${wide ? 'wide' : ''} ${totals.has(key) ? 'busy' : ''} ${key === at ? 'here' : ''}`} aria-label={`${placeName(key)}${totals.has(key) ? `, running order ${money(totals.get(key)!, 0)}` : ', free'}`} onClick={() => onPick(key)}>{top}<span><b>{label}</b>{totals.has(key) && <small>{amount(totals.get(key)!, 0)}</small>}</span></button>;
  return <div className="floor"><h3>Dining room</h3><div className="tables">{Array.from({ length: tables }, (_, i) => spot(`table:${i + 1}`, String(i + 1), 'table', <TableTop seats={SEATS[i % 6]} />, SEATS[i % 6] === 6))}</div>
    <h3>Rooms</h3><div className="rooms">{Array.from({ length: rooms }, (_, i) => spot(`room:${101 + i}`, String(101 + i), 'room'))}</div><h3>Counter</h3>{spot('takeaway', 'Takeaway', 'room')}</div>;
}

function CashPad({ total, busy, onBack, onPay }: { total: number; busy: boolean; onBack: () => void; onPay: (given: number) => void }) {
  const [given, setGiven] = useState(0), ref = useRef<HTMLDivElement>(null), notes = currency.get() === 'LKR' ? [5000, 1000, 500, 100, 50, 20] : [100, 50, 20, 10, 5, 1];
  useEffect(() => { ref.current?.focus(); }, []);
  const digit = (d: string) => setGiven((g) => Math.min(99999999_00, Number(`${Math.floor(g / 100)}${d}`) * 100)), del = () => setGiven((g) => Math.floor(g / 1000) * 100);
  return <div className="pad-box" ref={ref} tabIndex={-1} onKeyDown={(e) => { if (/^\d$/.test(e.key)) digit(e.key); else if (e.key === 'Backspace') del(); else if (e.key === 'Escape') onBack(); else if (e.key === 'Enter' && e.target === ref.current && given >= total && !busy) onPay(given); }}>
    <div className="given" aria-live="polite"><span>Cash received</span><b>{amount(given)}</b></div>
    <div className="notes">{notes.map((n) => <button key={n} data-note={n} onClick={() => setGiven((g) => g + n * 100)}>{num(n)}</button>)}</div>
    <div className="digits">{['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0'].map((d) => <button key={d} onClick={() => digit(d)}>{d}</button>)}<button aria-label="Delete last digit" onClick={del}>⌫</button></div>
    <div className={`due ${given >= total ? 'ok' : ''}`}><span>{given >= total ? 'Change to give' : 'Still to pay'}</span><b>{amount(Math.abs(given - total))}</b></div>
    <div className="pays"><button onClick={onBack}>Back</button><button onClick={() => setGiven(total)}>Exact</button><button className="primary big" disabled={busy || given < total} onClick={() => onPay(given)}>Take cash</button></div></div>;
}

export function Pos() {
  const me = useMe(), h = me.hotels[0], { data, error } = useData<MenuItem[]>('/menu'), { data: stock } = useData<StockRow[]>('/stock'), act = useAction();
  const [tabs, setTabs] = useSaved<Tabs>(`running-orders-${h.id}`), [off, setOff] = useSaved<Off>(`running-charges-${h.id}`), [at, setAt] = useState(''), [view, setView] = useState<'menu' | 'floor'>('menu'), [cat, setCat] = useState(''), [q, setQ] = useState('');
  const [cash, setCash] = useState(false), [done, setDone] = useState<{ o: OrderDetail; change?: number } | null>(null), [list, setList] = useState(false);
  const docket = useRef<HTMLElement>(null), search = useRef<HTMLInputElement>(null);
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === '/' && !(e.target instanceof HTMLInputElement && e.target.type !== 'checkbox') && !document.querySelector('dialog')) { e.preventDefault(); setView('menu'); requestAnimationFrame(() => search.current?.focus()); } }; addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);
  if (!data || !stock) return <Loading error={error} />;

  const menu = data.filter((m) => m.active), cart = tabs[at] ?? {}, lines = menu.filter((m) => cart[m.id]);
  // What every running order on this till will use, so two tables cannot be promised the same last portion.
  const free = new Map(stock.map((s) => [s.id, s.on_hand]));
  for (const c of Object.values(tabs)) for (const m of menu) if (c[m.id]) for (const l of m.lines) free.set(l.ingredient_id, (free.get(l.ingredient_id) ?? 0) - l.qty * c[m.id]);
  const canAdd = (m: MenuItem) => Math.max(0, Math.min(...m.lines.map((l) => Math.floor((free.get(l.ingredient_id) ?? 0) / l.qty + 1e-6))));
  const put = (key: string, c: Cart) => {
    setTabs((t) => { const { [key]: _, ...rest } = t; return Object.keys(c).length ? { ...rest, [key]: c } : rest; });
    if (!Object.keys(c).length) setOff(({ [key]: _, ...rest }) => rest);
  };
  const add = (m: MenuItem, n: number) => { act.setError(''); const v = (cart[m.id] ?? 0) + n, { [m.id]: _, ...rest } = cart; put(at, v > 0 ? { ...cart, [m.id]: v } : rest); };
  const choose = (key: string) => {
    if (!at && Object.keys(cart).length && key) {
      // A place that already has an order keeps its own ticks.
      setOff(({ '': loose = {}, ...rest }) => (tabs[key] ? rest : { ...rest, [key]: loose }));
      setTabs((t) => { const { '': loose = {}, ...rest } = t, c = { ...(rest[key] ?? {}) }; for (const [id, n] of Object.entries(loose)) c[Number(id)] = (c[Number(id)] ?? 0) + n; return { ...rest, [key]: c }; });
    }
    setAt(key); setView('menu'); setCash(false); act.setError('');
  };
  const bill = (c: Cart, key: string) => { const sub = menu.reduce((t, m) => t + m.price * (c[m.id] ?? 0), 0), service = off[key]?.service ? 0 : Math.round((sub * h.service_pct) / 100), tax = off[key]?.tax ? 0 : Math.round(((sub + service) * h.tax_pct) / 100); return { sub, service, tax, total: sub + service + tax }; };
  const { sub, service, tax, total } = bill(cart, at), running = Object.entries(tabs).filter(([k, c]) => k && bill(c, k).sub > 0), totals = new Map(running.map(([k, c]) => [k, bill(c, k).total]));
  const charge = (k: Charge, label: string, value: number) => <div><label><input type="checkbox" disabled={!lines.length || act.busy} checked={!off[at]?.[k]} onChange={(e) => setOff({ ...off, [at]: { ...off[at], [k]: !e.target.checked } })} />{label}</label><span>{amount(value)}</span></div>;
  const pay = (payment: Payment, change?: number) => act.run(async () => {
    try {
      const o = await api<OrderDetail>('/orders', 'POST', { ...placeOf(at), payment, service: !off[at]?.service, tax: !off[at]?.tax, lines: lines.map((m) => ({ item_id: m.id, version_id: m.version_id, qty: cart[m.id] })) });
      put(at, {}); setAt(''); setCash(false); setDone({ o, change });
    } catch (e) { tick.set(tick.get() + 1); throw e; }
  });
  const cats = [...new Set(data.map((m) => m.category))], shown = menu.filter((m) => (!cat || m.category === cat) && m.name.toLowerCase().includes(q.trim().toLowerCase())), blocked = act.busy || !lines.length || !at;
  return <div className="pos">
    <section className="pos-menu">
      <div className="pos-bar"><Seg label="Show" value={view} onChange={setView} options={[{ value: 'menu', label: 'Menu' }, { value: 'floor', label: 'Tables and rooms' }]} />
        {view === 'menu' && <input ref={search} type="search" aria-label="Find a dish" placeholder="Find a dish  ( / )" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && shown[0] && canAdd(shown[0])) { add(shown[0], 1); setQ(''); } }} />}
        <button className="push" onClick={() => setList(true)}>Today’s orders</button></div>
      {view === 'floor' ? <Floor tables={h.tables} rooms={h.rooms} at={at} totals={totals} onPick={choose} /> : <>
        <div className="cats" role="group" aria-label="Category"><button aria-pressed={!cat} onClick={() => setCat('')}>Everything</button>{cats.map((c, i) => <button key={c} data-c={i % 6} aria-pressed={cat === c} onClick={() => setCat(cat === c ? '' : c)}>{c}</button>)}</div>
        {!shown.length && <Empty>No dishes match.</Empty>}
        <div className="keys" key={cat}>{shown.map((m) => { const n = canAdd(m); return <button key={m.id} className="key" data-c={cats.indexOf(m.category) % 6} disabled={!n} onClick={(e) => { fly(e.currentTarget.querySelector('.plate'), docket.current); add(m, 1); }}>
          <span className="tname">{m.name}</span><span className="price"><Flash value={m.price}>{amount(m.price, m.price % 100 ? 2 : 0)}</Flash></span>{n < 15 && <span className="left">{n ? `${num(n)} left` : cart[m.id] ? 'No more' : 'Sold out'}</span>}<Plate lines={m.lines} drink={isDrink(m.category)} />{cart[m.id] > 0 && <span className="count" key={cart[m.id]}>{cart[m.id]}</span>}</button>; })}</div></>}
    </section>
    <aside className="docket" aria-label="Current order" ref={docket}>
      {running.length > 0 && <div className="running" aria-label="Running orders">{running.map(([k]) => <button key={k} aria-pressed={k === at} onClick={() => choose(k)}>{placeName(k)}</button>)}{at && <button onClick={() => choose('')} aria-label="Start a new order">+</button>}</div>}
      <div className="paper">
        <button className={`where ${at ? '' : 'none'}`} onClick={() => setView('floor')}><b>{placeName(at)}</b><span>{at ? 'Change' : 'Choose one'}</span></button>
        {cash && lines.length > 0 ? <CashPad total={total} busy={act.busy} onBack={() => setCash(false)} onPay={(g) => void pay('cash', g - total)} /> : <>
          <div className="lines">{!lines.length ? <p className="muted">Tap a dish and it lands here.</p> : lines.map((m) => <div className="line" key={m.id}><div><b>{m.name}</b><span className="n">{amount(m.price * cart[m.id])}</span></div><div className="step"><button aria-label={`One less ${m.name}`} onClick={() => add(m, -1)}>−</button><span key={cart[m.id]}>{cart[m.id]}</span><button aria-label={`One more ${m.name}`} disabled={!canAdd(m)} onClick={() => add(m, 1)}>+</button></div></div>)}</div>
          <div className="sums"><div><span>Subtotal</span><span>{amount(sub)}</span></div>{h.service_pct > 0 && charge('service', `Service ${num(h.service_pct, 2)}%`, service)}{h.tax_pct > 0 && charge('tax', `Tax ${num(h.tax_pct, 2)}%`, tax)}<div className="total"><span>{currency.get()}</span><Rolling value={total} format={amount} /></div></div></>}
        <ErrorNote>{act.error}</ErrorNote>
      </div>
      {!cash && <><div className="pays">{at.startsWith('room') && <button className="primary big" disabled={blocked} onClick={() => pay('room')}>Charge to room</button>}<button className={at.startsWith('room') ? 'big' : 'primary big'} disabled={blocked} onClick={() => pay('card')}>Card</button><button className="big" disabled={blocked} onClick={() => setCash(true)}>Cash</button></div>
        {lines.length > 0 && <div className="under">{!at ? <button className="link" onClick={() => setView('floor')}>Choose a table, room or takeaway to take payment</button> : <span className="muted">Kept for {placeName(at).toLowerCase()} until paid</span>}<button className="link" onClick={() => put(at, {})}>Clear</button></div>}</>}
    </aside>
    {done && <Dialog title="Paid" onClose={() => setDone(null)} footer={<><button onClick={() => print()}>Print receipt</button><button className="primary" autoFocus onClick={() => setDone(null)}>Next order</button></>}>{done.change !== undefined && <p className="change">Change to give <b>{amount(done.change)}</b></p>}<Receipt o={done.o} /></Dialog>}
    {list && <TodayOrders onClose={() => setList(false)} />}
  </div>;
}

function TodayOrders({ onClose }: { onClose: () => void }) {
  const { data, error } = useData<OrderSummary[]>('/orders'), [open, setOpen] = useState<number | null>(null);
  if (open) return <OrderDialog id={open} onClose={() => setOpen(null)} />;
  return <Dialog wide title="Today’s orders" onClose={onClose}>{!data ? <Loading error={error} /> : !data.length ? <Empty>No orders yet today.</Empty> : <table className="rows"><thead><tr><th>Time</th><th>Order</th><th>For</th><th className="n">Items</th><th className="n">Total</th><th /></tr></thead><tbody>
    {data.map((o) => <tr key={o.id}><td>{fmtTime(o.ts)}</td><td>{o.no} {o.status === 'void' && <span className="status rejected">Void</span>}</td><td>{orderPlace(o)}</td><td className="n">{o.items}</td><td className="n">{amount(o.total)}</td><td className="n"><button className="small" onClick={() => setOpen(o.id)}>Receipt</button></td></tr>)}</tbody></table>}</Dialog>;
}
