import type { ReactNode } from 'react';
import type { DayRow } from '../shared/types';
import { amount, currency, fmtDate, iso, num, today, useData } from './lib';
import { HotelTag, Icon, Loading, Rolling, useMe } from './ui';

interface Sum { orders: number; revenue: number; cogs: number }
const profit = (t: Sum) => t.revenue - t.cogs, food = (t: Sum) => (t.revenue ? (t.cogs / t.revenue) * 100 : 0);
const cash = (n: number) => amount(n, 0), share = (n: number) => `${n.toFixed(1)}%`;

/** Today is still running, so it is shown as how far it has got towards all of yesterday. */
function Progress({ now, prev, show }: { now: number; prev: number; show: (n: number) => string }) {
  if (prev <= 0) return <p className="tile-note">Nothing to compare from yesterday</p>;
  const p = Math.max(0, (now / prev) * 100);
  return <div className="tile-note"><div className="meter" aria-hidden="true"><i style={{ width: `${Math.min(100, p)}%` }} /></div>{p > 100 ? <><b>▲ {num(p - 100)}%</b> above yesterday’s {show(prev)}</> : <><b>{num(p)}%</b> of yesterday’s {show(prev)}</>}</div>;
}

/** Sales and profit so far today, whatever period the page shows. `h` is the hotel filter, 0 for both. */
export function Today({ h = 0 }: { h?: number }) {
  const { hotels } = useMe(), n = new Date(), day = today(), before = iso(new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1));
  const { data, error } = useData<DayRow[]>(`/sales/days?from=${before}&to=${day}`);
  const shown = hotels.filter((x) => !h || x.id === h);
  const on = (d: string, ids: number[]) => (data ?? []).filter((r) => r.day === d && ids.includes(r.hotel_id)).reduce<Sum>((a, r) => ({ orders: a.orders + r.orders, revenue: a.revenue + r.revenue, cogs: a.cogs + r.cogs }), { orders: 0, revenue: 0, cogs: 0 });
  const ids = shown.map((x) => x.id), now = on(day, ids), prev = on(before, ids);
  const tile = (kind: string, label: string, unit: string, value: (t: Sum) => number, show: (n: number) => string, note: ReactNode, bar = true) => <div className={`tile ${kind}`}>
    <h3><Icon name={kind} />{label}</h3>
    <strong>{unit && <small>{unit}</small>}<Rolling value={value(now)} format={show} /></strong>
    {note}
    {shown.length > 1 && <div className="tile-split">{bar && <div className="tile-bar" aria-hidden="true">{shown.map((x) => <i key={x.id} data-h={x.id} style={{ flexGrow: Math.max(value(on(day, [x.id])), 0.001) }} />)}</div>}
      {shown.map((x) => <div key={x.id}><HotelTag id={x.id} /><b>{show(value(on(day, [x.id])))}</b></div>)}</div>}</div>;
  return <section className="today"><h2>Today’s sales and profit <small>{fmtDate(day)}, so far</small></h2>
    {!data ? <Loading error={error} /> : <div className="tiles">
      {tile('sales', 'Sales', currency.get(), (t) => t.revenue, cash, <Progress now={now.revenue} prev={prev.revenue} show={cash} />)}
      {tile('profit', 'Profit', currency.get(), profit, cash, <Progress now={profit(now)} prev={profit(prev)} show={cash} />)}
      {tile('orders', 'Orders', '', (t) => t.orders, (v) => num(v), <Progress now={now.orders} prev={prev.orders} show={(v) => num(v)} />)}
      {tile('foodcost', 'Food cost', '', food, share, <p className="tile-note">of sales. Yesterday {prev.revenue ? share(food(prev)) : '–'}</p>, false)}
    </div>}
    <p className="muted small-print">Before tax and service. Profit is sales less the cost of the ingredients used.</p></section>;
}
