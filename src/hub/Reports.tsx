import { Fragment, useRef, useState } from 'react';
import type { ItemReportRow, OrderSummary, Purchase, RecipeChangeRow, StockReportRow } from '../../shared/types';
import { amount, api, currency, downloadCsv, fmtDate, fmtTime, hotelFilter, money, notify, num, pct, period, qty, recipeDiff, useData } from '../lib';
import { Empty, HotelFilter, HotelTag, Loading, orderPlace, OrderDialog, PeriodPicker, Seg, useHotelName } from '../ui';

type Csv = (string | number)[][];
interface P { qs: string; csv: (rows: () => Csv) => void }
const d2 = (c: number) => (c / 100).toFixed(2);

function Dishes({ qs, csv }: P) {
  const { data, error, stale } = useData<ItemReportRow[]>(`/reports/items?${qs}`), name = useHotelName();
  if (!data || stale) return <Loading error={error} />;
  csv(() => [['Hotel', 'Dish', 'Category', 'Recipe version', 'Price', 'Sold', 'Net sales', 'Food cost', 'Gross profit'], ...data.map((r) => [name(r.hotel_id), r.name, r.category, r.version, d2(r.unit_price), r.qty, d2(r.revenue), d2(r.cogs), d2(r.revenue - r.cogs)])]);
  if (!data.length) return <Empty>No sales in this period.</Empty>;
  const t = (rows: ItemReportRow[]) => rows.reduce((a, r) => ({ qty: a.qty + r.qty, revenue: a.revenue + r.revenue, cogs: a.cogs + r.cogs }), { qty: 0, revenue: 0, cogs: 0 });
  const cells = (r: { qty: number; revenue: number; cogs: number }) => <><td className="n">{num(r.qty)}</td><td className="n">{amount(r.revenue)}</td><td className="n">{amount(r.cogs)}</td><td className="n">{pct(r.cogs, r.revenue)}</td><td className="n">{amount(r.revenue - r.cogs)}</td></>;
  return <table className="rows"><thead><tr><th>Dish</th><th>Hotel</th><th>Recipe</th><th className="n">Price</th><th className="n">Sold</th><th className="n">Net sales</th><th className="n">Food cost</th><th className="n">%</th><th className="n">Gross profit</th></tr></thead><tbody>
    {[...Map.groupBy(data, (r) => r.item_id).values()].map((vs) => <Fragment key={vs[0].item_id}>
      <tr><td><b>{vs[0].name}</b></td><td><HotelTag id={vs[0].hotel_id} /></td><td>{vs.length > 1 ? `${vs.length} versions` : `v${vs[0].version}`}</td><td className="n">{vs.length > 1 ? '' : amount(vs[0].unit_price)}</td>{cells(t(vs))}</tr>
      {vs.length > 1 && vs.map((v) => <tr key={v.version_id} className="child"><td /><td /><td>v{v.version}</td><td className="n">{amount(v.unit_price)}</td>{cells(v)}</tr>)}</Fragment>)}
  </tbody><tfoot><tr><td colSpan={4}>Total</td>{cells(t(data))}</tr></tfoot></table>;
}
function StockMoves({ qs, csv }: P) {
  const { data, error, stale } = useData<StockReportRow[]>(`/reports/stock?${qs}`), name = useHotelName();
  if (!data || stale) return <Loading error={error} />;
  csv(() => [['Hotel', 'Ingredient', 'Category', 'Unit', 'Opening', 'Received', 'Used in sales', 'Adjusted', 'Closing', 'Cost of use', 'Cost of adjustments'], ...data.map((r) => [name(r.hotel_id), r.name, r.category, r.unit, r.opening, r.received, r.sold, r.adjusted, r.closing, d2(r.used_cost), d2(r.adjusted_cost)])]);
  return <table className="rows"><thead><tr><th>Ingredient</th><th>Hotel</th><th className="n">Opening</th><th className="n">Received</th><th className="n">Used in sales</th><th className="n">Adjusted</th><th className="n">Closing</th><th className="n">Cost of use</th></tr></thead><tbody>
    {data.map((r) => <tr key={`${r.hotel_id}-${r.ingredient_id}`}><td><b>{r.name}</b></td><td><HotelTag id={r.hotel_id} /></td><td className="n">{qty(r.opening, r.unit)}</td><td className="n">{r.received ? `+${qty(r.received, r.unit)}` : '–'}</td><td className="n">{r.sold ? `−${qty(r.sold, r.unit)}` : '–'}</td><td className="n">{r.adjusted ? `${r.adjusted > 0 ? '+' : '−'}${qty(Math.abs(r.adjusted), r.unit)}` : '–'}</td><td className="n"><b>{qty(r.closing, r.unit)}</b></td><td className="n">{amount(r.used_cost)}</td></tr>)}
  </tbody><tfoot><tr><td colSpan={7}>Total</td><td className="n">{amount(data.reduce((t, r) => t + r.used_cost, 0))}</td></tr></tfoot></table>;
}
function Bought({ qs, csv }: P) {
  const { data, error, stale } = useData<Purchase[]>(`/purchases?status=posted&${qs}`), name = useHotelName();
  if (!data || stale) return <Loading error={error} />;
  csv(() => [['Hotel', 'Bought', 'Supplier', 'Invoice', 'Ingredient', 'Quantity', 'Unit', 'Cost'], ...data.flatMap((p) => p.lines.map((l) => [name(p.hotel_id), p.bought_on, p.supplier, p.invoice_no, l.name, l.qty, l.unit, d2(l.cost)]))]);
  if (!data.length) return <Empty>No purchases in this period.</Empty>;
  const by = [...Map.groupBy(data, (p) => `${p.hotel_id}|${p.supplier}`).values()].map((v) => ({ ...v[0], n: v.length, sum: v.reduce((t, p) => t + p.total, 0) })).sort((a, b) => b.sum - a.sum);
  return <table className="rows"><thead><tr><th>Supplier</th><th>Hotel</th><th className="n">Deliveries</th><th className="n">Spent</th></tr></thead><tbody>{by.map((r) => <tr key={r.hotel_id + r.supplier}><td><b>{r.supplier}</b></td><td><HotelTag id={r.hotel_id} /></td><td className="n">{num(r.n)}</td><td className="n">{amount(r.sum)}</td></tr>)}</tbody>
    <tfoot><tr><td colSpan={2}>Total</td><td className="n">{num(data.length)}</td><td className="n">{amount(data.reduce((t, p) => t + p.total, 0))}</td></tr></tfoot></table>;
}
function RecipeChanges({ qs, csv }: P) {
  const { data, error, stale } = useData<RecipeChangeRow[]>(`/reports/recipes?${qs}`), name = useHotelName();
  if (!data || stale) return <Loading error={error} />;
  const what = (r: RecipeChangeRow) => [...(r.price !== r.prev_price ? [`Price ${money(r.prev_price)} → ${money(r.price)}`] : []), ...recipeDiff(r.prev_lines, r.lines)];
  csv(() => [['Hotel', 'Dish', 'Version', 'From', 'Changes', 'Reason', 'By'], ...data.map((r) => [name(r.hotel_id), r.name, r.version, r.effective_from, what(r).join('; '), r.note, r.created_by])]);
  if (!data.length) return <Empty>No recipe or price changes in this period.</Empty>;
  return <table className="rows"><thead><tr><th>Applied from</th><th>Dish</th><th>Hotel</th><th>Version</th><th>What changed</th><th>Reason</th></tr></thead><tbody>{data.map((r) => <tr key={`${r.item_id}-${r.version}`}><td>{fmtDate(r.effective_from)} {fmtTime(r.effective_from)}</td><td><b>{r.name}</b></td><td><HotelTag id={r.hotel_id} /></td><td>v{r.version - 1} → v{r.version}</td><td>{what(r).map((w) => <div key={w}>{w}</div>)}</td><td>{r.note || '–'}</td></tr>)}</tbody></table>;
}
function Orders({ qs, csv }: P) {
  const { data, error, stale } = useData<OrderSummary[]>(`/orders?${qs}`), name = useHotelName(), [open, setOpen] = useState<number | null>(null);
  if (!data || stale) return <Loading error={error} />;
  csv(() => [['Hotel', 'Order', 'Time', 'For', 'Payment', 'Items', 'Subtotal', 'Service', 'Tax', 'Total', 'Food cost', 'Status'], ...data.map((o) => [name(o.hotel_id), o.no, o.ts, orderPlace(o), o.payment, o.items, d2(o.subtotal), d2(o.service), d2(o.tax), d2(o.total), d2(o.cogs!), o.status])]);
  if (!data.length) return <Empty>No orders in this period.</Empty>;
  return <>{data.length === 300 && <p className="muted pad">Showing the latest 300 orders. Shorten the period to see earlier ones.</p>}
    <table className="rows"><thead><tr><th>Time</th><th>Order</th><th>Hotel</th><th>For</th><th>Paid by</th><th className="n">Items</th><th className="n">Total</th><th className="n">Food cost</th><th /></tr></thead><tbody>{data.map((o) => <tr key={o.id}><td>{fmtDate(o.ts)} {fmtTime(o.ts)}</td><td>{o.no} {o.status === 'void' && <span className="status rejected">Void</span>}</td><td><HotelTag id={o.hotel_id} /></td><td>{orderPlace(o)}</td><td>{{ cash: 'Cash', card: 'Card', room: 'Room account' }[o.payment]}</td><td className="n">{o.items}</td><td className="n">{amount(o.total)}</td><td className="n">{amount(o.cogs!)}</td><td className="n"><button className="small" onClick={() => setOpen(o.id)}>View</button></td></tr>)}</tbody></table>
    {open && <OrderDialog id={open} onClose={() => setOpen(null)} onVoid={async (id) => { await api(`/orders/${id}/void`, 'POST'); notify('Order voided and stock returned'); }} />}</>;
}

const TABS = [['dishes', 'Sales by dish', Dishes], ['stock', 'Stock movement', StockMoves], ['purchases', 'Purchases', Bought], ['recipes', 'Recipe changes', RecipeChanges], ['orders', 'Orders', Orders]] as const;
export function Reports({ tab }: { tab?: string }) {
  const h = hotelFilter.use(), p = period.use(), [id, label, View] = TABS.find((t) => t[0] === tab) ?? TABS[0];
  const csv = useRef<(() => Csv) | null>(null);
  csv.current = null; // the open report fills this in once its data is there
  return <>
    <div className="head"><div><h1>Reports</h1><p className="print-only">{label}, {fmtDate(p.from)} to {fmtDate(p.to)}</p></div><div className="inline"><button onClick={() => print()}>Print</button><button onClick={() => (csv.current ? downloadCsv(`${id}-${p.from}-to-${p.to}`, csv.current()) : notify('The report is still loading', true))}>Download CSV</button></div></div>
    <div className="filters"><HotelFilter /><PeriodPicker /></div>
    <Seg label="Report" value={id as string} onChange={(v) => { location.hash = `#/reports/${v}`; }} options={TABS.map(([value, l]) => ({ value, label: l }))} />
    <p className="note">{fmtDate(p.from)} to {fmtDate(p.to)}. Every figure uses the recipe, price and batch cost recorded at the time of sale. Amounts in {currency.get()}.</p>
    <section className="sheet scroll"><View key={id} qs={`hotel=${h}&from=${p.from}&to=${p.to}`} csv={(f) => { csv.current = f; }} /></section>
  </>;
}
