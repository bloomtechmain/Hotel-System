import type { DayRow, ItemReportRow, MenuItem, SummaryReport } from '../../shared/types';
import { amount, fmtDate, num, period, useData } from '../lib';
import { Empty, Loading } from '../ui';
import { Dishes, SalesBand } from '../hub/Overview';
import { Today } from '../Today';

function Days({ rows }: { rows: DayRow[] }) {
  const t = rows.reduce((a, r) => ({ orders: a.orders + r.orders, revenue: a.revenue + r.revenue, cogs: a.cogs + r.cogs }), { orders: 0, revenue: 0, cogs: 0 });
  const cells = (r: typeof t) => <><td className="n">{num(r.orders)}</td><td className="n">{amount(r.revenue, 0)}</td><td className="n">{amount(r.revenue - r.cogs, 0)}</td></>;
  return <section className="sheet"><h2>Day by day</h2>{!rows.length ? <Empty>No sales in this period.</Empty> :
    <table className="rows"><thead><tr><th>Day</th><th className="n">Orders</th><th className="n">Sales</th><th className="n">Profit</th></tr></thead><tbody>{rows.map((r) => <tr key={r.day}><td className="nowrap">{fmtDate(r.day)}</td>{cells(r)}</tr>)}</tbody><tfoot><tr><td>Total</td>{cells(t)}</tr></tfoot></table>}</section>;
}

/** A hotel's own sales and profit. The server never sends it the other hotel's. */
export function SalesPage() {
  const p = period.use(), qs = `from=${p.from}&to=${p.to}`;
  const { data: s, error } = useData<SummaryReport>(`/sales/summary?${qs}`), { data: items } = useData<ItemReportRow[]>(`/sales/items?${qs}`), { data: days } = useData<DayRow[]>(`/sales/days?${qs}`), { data: menu } = useData<MenuItem[]>('/menu');
  if (!s) return <Loading error={error} />;
  return <><SalesBand s={s} /><Today /><div className="cols"><Dishes items={items ?? []} menu={menu ?? []} /><Days rows={days ?? []} /></div></>;
}
