import { useState } from 'react';
import type { ItemReportRow, MenuItem, OrderSummary, Purchase, StockRow, SummaryReport, Totals } from '../../shared/types';
import { amount, currency, fmtDate, fmtTime, hotelFilter, money, num, pct, period, periods, qty, today, useData, type Period } from '../lib';
import { Empty, HotelFilter, HotelTag, Loading, orderPlace, OrderDialog, PeriodPicker, Rolling, Seg, useMe } from '../ui';
import { LineChart } from '../LineChart';
import { Today } from '../Today';
import { isDrink, Plate } from '../Plate';
import { isLow } from '../Stock';

const sum = (rows: Totals[]) => rows.reduce((a, b) => ({ revenue: a.revenue + b.revenue, cogs: a.cogs + b.cogs, orders: a.orders + b.orders, service: a.service + b.service, tax: a.tax + b.tax, waste: a.waste + b.waste }));
function Delta({ now, prev }: { now: number; prev: number }) {
  if (!prev) return <small>no earlier data</small>;
  const d = ((now - prev) / prev) * 100;
  return <small className={d >= 0 ? 'up' : 'down'}>{d >= 0 ? '▲' : '▼'} {Math.abs(d).toFixed(1)}%</small>;
}

/** Today's orders from both hotels, hung up like tickets at the kitchen pass. New ones drop in as they are paid. */
function Pass({ h }: { h: number }) {
  const { data } = useData<OrderSummary[]>(`/orders?hotel=${h}&from=${today()}&to=${today()}`), [open, setOpen] = useState<number | null>(null);
  return <section className="pass"><h2>Orders coming in {data && <small>{num(data.filter((o) => o.status === 'paid').length)} today</small>}</h2>
    {!data ? <Loading /> : !data.length ? <Empty>No orders yet today. They appear here as soon as a hotel takes payment.</Empty> :
      <div className="tickets">{data.slice(0, 16).map((o) => <button key={o.id} className={`ticket ${o.status}`} data-h={o.hotel_id} onClick={() => setOpen(o.id)}>
        <span className="tk-head"><b>{orderPlace(o)}</b><span>{fmtTime(o.ts)}</span></span><span className="tk-what">{o.what}</span><span className="tk-foot"><span>{o.no}</span><b>{o.status === 'void' ? 'Void' : amount(o.total, 0)}</b></span></button>)}</div>}
    {open && <OrderDialog id={open} onClose={() => setOpen(null)} />}</section>;
}

type Rank = 'revenue' | 'profit' | 'qty';
export function Dishes({ items, menu }: { items: ItemReportRow[]; menu: MenuItem[] }) {
  const [by, setBy] = useState<Rank>('revenue'), hub = useMe().role === 'hub';
  const all = [...Map.groupBy(items, (r) => r.item_id).values()].map((v) => { const t = v.reduce((a, r) => ({ qty: a.qty + r.qty, revenue: a.revenue + r.revenue, cogs: a.cogs + r.cogs }), { qty: 0, revenue: 0, cogs: 0 }); return { id: v[0].item_id, name: v[0].name, h: v[0].hotel_id, ...t, profit: t.revenue - t.cogs }; });
  const rank = new Map([...all].sort((a, b) => b[by] - a[by]).map((d, i) => [d.id, i])), max = Math.max(1, ...all.map((d) => d[by])), rows = Math.min(12, all.length);
  return <section className="sheet"><div className="head inner"><h2>Dishes</h2><Seg label="Rank by" value={by} onChange={setBy} options={[{ value: 'revenue', label: 'Sales' }, { value: 'profit', label: 'Profit' }, { value: 'qty', label: 'Sold' }]} /></div>
    {!all.length ? <Empty>No sales in this period.</Empty> : <div className="race" style={{ height: rows * 58 }}>{all.map((d) => { const r = rank.get(d.id)!, m = menu.find((x) => x.id === d.id); return <button key={d.id} data-h={d.h} className={r < rows ? '' : 'off'} tabIndex={r < rows ? 0 : -1} aria-hidden={r >= rows} style={{ transform: `translateY(${Math.min(r, rows) * 58}px)` }} onClick={() => { if (hub) hotelFilter.set(d.h); location.hash = `#/${hub ? 'menus' : 'recipes'}/${d.id}`; }}>
      {m ? <Plate lines={m.lines} drink={isDrink(m.category)} /> : <span />}<span className="who"><b>{d.name}</b>{hub && <HotelTag id={d.h} />}</span><span className="track"><i style={{ width: `${(d[by] / max) * 100}%` }} /></span><span className="n">{by === 'qty' ? num(d.qty) : amount(d[by], 0)}</span></button>; })}</div>}
    <p className="muted small-print">{by === 'qty' ? 'Portions sold' : `In ${currency.get()}, before tax and service`}. Open a dish to see its recipe.</p></section>;
}

const avg = (t: Totals) => (t.orders ? t.revenue / t.orders : 0);
/** The coloured top of the hub's overview and of a hotel's sales page: the period, its totals and the chart. */
export function SalesBand({ s }: { s: SummaryReport }) {
  const { hotels, role } = useMe(), p = period.use(), [back, setBack] = useState<Period | null>(null);
  const now = sum(s.hotels.map((x) => x.now)), prev = sum(s.hotels.map((x) => x.prev)), shown = hotels.filter((x) => s.hotels.some((y) => y.hotel_id === x.id));
  const zoom = (from: string, to: string) => { if (p.key !== 'custom') setBack(p); period.set({ key: 'custom', from, to }); };
  const zoomed = back && p.key === 'custom';
  return (
    <section className="band">
      <div className="band-top">{role === 'hub' && <HotelFilter />}<PeriodPicker />{zoomed && <button className="back" onClick={() => { period.set(back); setBack(null); }}>← Back to {periods().find((x) => x.key === back.key)?.label ?? 'before'}</button>}</div>
      <div className="hero"><div><h1>Net sales{p.from === p.to ? `, ${fmtDate(p.from)}` : ''}</h1><strong className="huge"><Rolling value={now.revenue} format={(v) => money(v, 0)} /></strong></div>
        <dl><div><dt>Against the {s.prev_from === s.prev_to ? 'day' : 'period'} before</dt><dd><Delta now={now.revenue} prev={prev.revenue} /></dd></div><div><dt>Gross profit</dt><dd><Rolling value={now.revenue - now.cogs} format={(v) => amount(v, 0)} /></dd></div><div><dt>Food cost</dt><dd>{pct(now.cogs, now.revenue)}</dd></div><div><dt>Orders</dt><dd><Rolling value={now.orders} format={(v) => num(v)} /></dd></div><div><dt>Average order</dt><dd><Rolling value={avg(now)} format={(v) => amount(v, 0)} /></dd></div></dl></div>
      <LineChart data={s} hotels={shown} onPick={zoom} />
      <div className="legend">{shown.map((x) => <span key={x.id} className="htag" data-h={x.id}>{x.name}</span>)}<span className="muted push">{currency.get()} by {s.bucket}{p.to === today() && ', today still in progress'}</span></div>
    </section>
  );
}

export function Overview() {
  const h = hotelFilter.use(), p = period.use(), qs = `hotel=${h}&from=${p.from}&to=${p.to}`;
  const { data: s, error } = useData<SummaryReport>(`/reports/summary?${qs}`), { data: items } = useData<ItemReportRow[]>(`/reports/items?${qs}`), { data: menu } = useData<MenuItem[]>('/menu');
  const { data: stock } = useData<StockRow[]>(`/stock?hotel=${h}`), { data: waiting } = useData<Purchase[]>(`/purchases?status=pending&hotel=${h}`);
  if (!s) return <Loading error={error} />;
  const low = (stock ?? []).filter(isLow).sort((a, b) => a.on_hand / a.reorder_level - b.on_hand / b.reorder_level);
  const duel: [string, (t: Totals) => number, (n: number) => string][] = [['Net sales', (t) => t.revenue, (n) => amount(n, 0)], ['Gross profit', (t) => t.revenue - t.cogs, (n) => amount(n, 0)], ['Orders', (t) => t.orders, (n) => num(n)], ['Average order', avg, (n) => amount(n, 0)], ['Food cost', (t) => (t.revenue ? (t.cogs / t.revenue) * 100 : 0), (n) => `${n.toFixed(1)}%`], ['Stock written off', (t) => t.waste, (n) => amount(n, 0)]];
  return <>
    <SalesBand s={s} />
    <Today h={h} />
    <Pass h={h} />
    <div className="cols"><Dishes items={items ?? []} menu={menu ?? []} />
      <div className="stack">
        <section className="sheet"><h2>Needs you</h2>
          {waiting && waiting.length > 0 && <div className="todo"><a href="#/purchases">{num(waiting.length)} {waiting.length === 1 ? 'purchase' : 'purchases'} to check</a><ul>{waiting.slice(0, 3).map((w) => <li key={w.id}><HotelTag id={w.hotel_id} /><span>{w.supplier}</span><span className="n">{amount(w.total, 0)}</span></li>)}</ul></div>}
          {low.length > 0 && <div className="todo"><a href="#/stock">{num(low.length)} {low.length === 1 ? 'item' : 'items'} running low</a><ul>{low.slice(0, 4).map((r) => <li key={`${r.hotel_id}${r.id}`}><HotelTag id={r.hotel_id} /><span>{r.name}</span><span className="n">{qty(r.on_hand, r.unit)}</span></li>)}</ul></div>}
          {waiting?.length === 0 && stock && !low.length && <Empty>Nothing right now.</Empty>}</section>
        {s.hotels.length > 1 && <section className="sheet duel"><h2>Side by side</h2><div className="duel-names"><HotelTag id={1} /><HotelTag id={2} /></div>{duel.map(([l, f, fmt]) => { const a = f(s.hotels[0].now), b = f(s.hotels[1].now); return <div key={l} className="duel-row"><b>{fmt(a)}</b><span>{l}</span><b>{fmt(b)}</b><div aria-hidden="true"><i data-h="1" style={{ flexGrow: Math.max(a, 0.001) }} /><i data-h="2" style={{ flexGrow: Math.max(b, 0.001) }} /></div></div>; })}</section>}
      </div></div></>;
}
