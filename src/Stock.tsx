import { Fragment, useState, type CSSProperties } from 'react';
import type { CostMethod, HotelId, Ingredient, StockRow, Unit } from '../shared/types';
import { amount, api, bulk, cents, currency, fmtDate, hotelFilter, money, notify, num, qty, scale, scales, useAction, useData } from './lib';
import { Dialog, Empty, ErrorNote, Field, Flash, HotelFilter, HotelTag, Loading, QtyInput, Seg, useMe } from './ui';
import { PurchaseForm, PurchaseList, PurchaseSearch } from './Purchases';

export const isLow = (s: StockRow) => s.on_hand < s.reorder_level;

function CountDialog({ row, onClose }: { row: StockRow; onClose: () => void }) {
  const b = bulk(row.unit), act = useAction();
  const [count, setCount] = useState({ value: String(row.on_hand / b.k), s: 0 }), [reason, setReason] = useState(''), [level, setLevel] = useState({ value: String(row.reorder_level / b.k), s: 0 });
  const inBase = (x: typeof count) => (x.value.trim() === '' ? NaN : Number(x.value) * scale(row.unit, x.s).k);
  const base = { hotel_id: row.hotel_id, ingredient_id: row.id };
  const diff = inBase(count) - row.on_hand;
  return (
    <Dialog title={row.name} onClose={onClose}>
      <p className="meta"><HotelTag id={row.hotel_id} /><span>{qty(row.on_hand, row.unit)} on hand</span></p>
      <form onSubmit={(e) => { e.preventDefault(); void act.run(async () => { if (Number.isNaN(diff)) throw new Error('Enter the counted quantity'); await api('/stock/adjust', 'POST', { ...base, counted: inBase(count), reason }); notify('Stock corrected'); onClose(); }); }}>
        <h3>Correct the count</h3>
        <div className="grid2"><Field label="Counted quantity"><QtyInput label="Counted quantity" unit={row.unit} {...count} base={row.on_hand} onChange={setCount} /></Field>
          <Field label="Reason"><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Spoiled, stocktake…" /></Field></div>
        <button className="primary" disabled={act.busy}>{diff ? `Record ${diff > 0 ? '+' : '−'}${qty(Math.abs(diff), row.unit)}` : 'Record count'}</button>
      </form>
      <form className="split" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { await api('/stock/level', 'PUT', { ...base, reorder_level: level.value.trim() === '' ? -1 : inBase(level) }); notify('Reorder level saved'); onClose(); }); }}>
        <h3>Reorder level</h3>
        <div className="inline"><Field label="Show as low below"><QtyInput label="Show as low below" unit={row.unit} {...level} base={row.reorder_level} onChange={setLevel} /></Field><button disabled={act.busy}>Save level</button></div>
      </form>
      <ErrorNote>{act.error}</ErrorNote>
    </Dialog>
  );
}

/** Hub only: a new item on the stock list, with what the hotels already hold. This is not a purchase. */
function StockItemForm({ onClose }: { onClose: () => void }) {
  const { hotels } = useMe(), act = useAction(), { data: known = [] } = useData<Ingredient[]>('/ingredients');
  const [f, setF] = useState<{ name: string; unit: Unit; category: string; method: CostMethod }>({ name: '', unit: 'g', category: '', method: 'fifo' }), [s, setS] = useState(0), [at, setAt] = useState<0 | HotelId>(hotelFilter.get());
  const blank = { qty: '', cost: '', level: '' }, [rows, setRows] = useState<Record<HotelId, typeof blank>>({ 1: blank, 2: blank });
  const same = known.find((k) => k.name.toLowerCase() === f.name.trim().toLowerCase()), item = same ?? f, b = scale(item.unit, s), method = same?.stocked ? same.method : f.method;
  const set = (id: HotelId, p: Partial<typeof blank>) => setRows({ ...rows, [id]: { ...rows[id], ...p } });
  const save = () => act.run(async () => {
    const lines = hotels.filter((h) => !at || h.id === at).map((h) => {
      const r = rows[h.id], q = Number(r.qty) * b.k;
      if (r.cost.trim() && !q) throw new Error(`Enter the initial stock for ${h.name}`);
      return { hotel_id: h.id, qty: q, cost: cents(r.cost), reorder_level: Number(r.level) * b.k };
    });
    await api('/stock/items', 'POST', { name: item.name, unit: item.unit, category: item.category, method, hotels: lines });
    notify(`${item.name.trim()} added to stock`); onClose();
  });
  return (
    <Dialog wide title="Add a stock item" onClose={onClose} footer={<><ErrorNote>{act.error}</ErrorNote><button className="primary" disabled={act.busy} onClick={save}>Add to stock</button></>}>
      <div className="grid2">
        <Field label="Item name" hint={same && 'This ingredient already exists, so its unit and category are kept.'}><input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Category"><input list="stock-cats" disabled={!!same} value={item.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></Field>
        <datalist id="stock-cats">{[...new Set(known.map((k) => k.category))].map((c) => <option key={c} value={c} />)}</datalist>
        <Field label="Measured in"><select value={`${item.unit} ${scales(item.unit).findIndex((x) => x.label === b.label)}`} onChange={(e) => { const [u, n] = e.target.value.split(' '); setF({ ...f, unit: u as Unit }); setS(Number(n)); }}>
          {([['g', 'Weight'], ['ml', 'Volume'], ['pcs', 'Pieces']] as const).filter(([u]) => !same || u === same.unit).flatMap(([u, l]) => scales(u).map((x, i) => <option key={x.label} value={`${u} ${i}`}>{u === 'pcs' ? l : `${l} (${x.label})`}</option>))}</select></Field>
        <div className="field"><span>Stock cost method</span><Seg label="Stock cost method" value={method} onChange={(m) => setF({ ...f, method: m })} options={([{ value: 'fifo', label: 'FIFO' }, { value: 'average', label: 'Weighted average' }] as const).filter((o) => !same?.stocked || o.value === method)} />
          <small className="block">{same?.stocked ? 'Already in use, so this stays as it is.' : method === 'fifo' ? 'Each sale takes the cost of the oldest delivery.' : 'Each sale takes the average cost of all stock on hand.'}</small></div>
      </div>
      <h3>Initial stock</h3>
      <Seg label="Add to" value={at} onChange={setAt} options={[{ value: 0 as 0 | HotelId, label: 'Both hotels' }, ...hotels.map((h) => ({ value: h.id, label: h.name }))]} />
      <table className="edit"><thead><tr><th>Hotel</th><th>Quantity</th><th>Cost for the lot</th><th>Show as low below</th></tr></thead><tbody>
        {hotels.filter((h) => !at || h.id === at).map((h) => { const r = rows[h.id]; return <tr key={h.id}><td><HotelTag id={h.id} /></td>
          <td><span className="affix"><input aria-label={`${h.name} initial stock`} inputMode="decimal" placeholder="0" value={r.qty} onChange={(e) => set(h.id, { qty: e.target.value })} /><i>{b.label}</i></span></td>
          <td><input aria-label={`${h.name} cost`} inputMode="decimal" placeholder="0.00" value={r.cost} onChange={(e) => set(h.id, { cost: e.target.value })} /></td>
          <td><span className="affix"><input aria-label={`${h.name} reorder level`} inputMode="decimal" placeholder="0" value={r.level} onChange={(e) => set(h.id, { level: e.target.value })} /><i>{b.label}</i></span></td></tr>; })}
      </tbody></table>
      <p className="muted">Leave the quantity empty if there is none yet.</p>
    </Dialog>
  );
}

/** One ingredient's batches side by side, oldest on the left, because that is the one the kitchen uses next. */
function Shelf({ r, onOpen }: { r: StockRow; onOpen: () => void }) {
  const scale = Math.max(r.on_hand, r.reorder_level * 3, 1e-6), hub = useMe().role === 'hub';
  return <div className="fifo" data-h={r.hotel_id}>{r.batches.map((b, i) => <button key={b.id} className="batch" style={{ width: `${(b.qty_left / scale) * 100}%`, '--age': i } as CSSProperties} onClick={onOpen} aria-label={`Batch ${i + 1}, bought ${fmtDate(b.received_on)}, ${qty(b.qty_left, r.unit)} left`}>
      <span className="bt"><b>{i === 0 ? 'Used next' : `Number ${i + 1} in line`}</b>{b.supplier}, {fmtDate(b.received_on)}<br />{qty(b.qty_left, r.unit)} left of {qty(b.qty_in, r.unit)}{hub && <><br />{money(b.unit_cost! * bulk(r.unit).k)} a {bulk(r.unit).label === 'pcs' ? 'piece' : bulk(r.unit).label}</>}</span></button>)}
    {r.reorder_level > 0 && <i className="mark-low" style={{ left: `${(r.reorder_level / scale) * 100}%` }} title={`Reorder below ${qty(r.reorder_level, r.unit)}`} />}</div>;
}

function StockTable({ rows }: { rows: StockRow[] }) {
  const hub = useMe().role === 'hub', both = new Set(rows.map((r) => r.hotel_id)).size > 1, [open, setOpen] = useState(''), [count, setCount] = useState<StockRow | null>(null);
  if (!rows.length) return <Empty>No ingredients match.</Empty>;
  return <>
    <table className="rows stock"><thead><tr><th>Ingredient</th>{both && <th>Hotel</th>}<th className="wide-col">Batches, oldest first</th><th className="n">On hand</th>{hub && <th className="n val">Value, {currency.get()}</th>}{hub && <th />}</tr></thead><tbody>
      {rows.map((r) => { const key = `${r.hotel_id}-${r.id}`, o = open === key; return <Fragment key={key}>
        <tr className={o ? 'open' : ''}><td><b>{r.name}</b><small className="block muted">{r.category}{hub && r.method === 'average' && ', weighted average'}</small></td>{both && <td><HotelTag id={r.hotel_id} /></td>}<td className="wide-col"><Shelf r={r} onOpen={() => setOpen(o ? '' : key)} /></td>
          <td className="n">{isLow(r) && <span className="status low">{r.on_hand ? 'Low' : 'Out'}</span>} <Flash value={r.on_hand}><b>{qty(r.on_hand, r.unit)}</b></Flash></td>{hub && <td className="n val">{amount(r.value!, 0)}</td>}{hub && <td className="n"><button className="small" onClick={() => setCount(r)}>Adjust</button></td>}</tr>
        {o && r.batches.length > 0 && <tr className="sub"><td colSpan={6}><table><thead><tr><th>Used in this order</th><th>Bought</th><th>From</th><th className="n">Received</th><th className="n">Left</th>{hub && <th className="n">Unit cost</th>}</tr></thead><tbody>
          {r.batches.map((b, i) => <tr key={b.id}><td>{i + 1}{i === 0 && ', in use now'}</td><td>{fmtDate(b.received_on)}</td><td>{b.supplier}</td><td className="n">{qty(b.qty_in, r.unit)}</td><td className="n">{qty(b.qty_left, r.unit)}</td>{hub && <td className="n">{money(b.unit_cost! * bulk(r.unit).k)} / {bulk(r.unit).label}</td>}</tr>)}</tbody></table></td></tr>}
      </Fragment>; })}
    </tbody></table>
    {count && <CountDialog row={count} onClose={() => setCount(null)} />}
  </>;
}

export function StockPage() {
  const hub = useMe().role === 'hub', h = hotelFilter.use(), { data, error } = useData<StockRow[]>(`/stock?hotel=${h}`);
  const [tab, setTab] = useState<'stock' | 'purchases'>('stock'), [show, setShow] = useState<'all' | 'low'>('all'), [q, setQ] = useState(''), [pq, setPq] = useState(''), [form, setForm] = useState(false);
  const low = data?.filter(isLow).length ?? 0;
  const rows = data?.filter((r) => (show === 'all' || isLow(r)) && r.name.toLowerCase().includes(q.trim().toLowerCase()));
  return <>
    <div className="head"><div><h1>Stock</h1><p>{data ? `${low ? `${num(low)} below reorder level` : 'Everything is above its reorder level'}${hub ? `, ${money(data.reduce((t, r) => t + r.value!, 0), 0)} held` : ''}` : ' '}</p></div><button className="primary" onClick={() => setForm(true)}>{hub ? 'Add a stock item' : 'Report a purchase'}</button></div>
    <div className="filters">
      {hub ? <HotelFilter /> : <Seg label="View" value={tab} onChange={setTab} options={[{ value: 'stock', label: 'On hand' }, { value: 'purchases', label: 'Our purchases' }]} />}
      {tab === 'stock' && <><Seg label="Show" value={show} onChange={setShow} options={[{ value: 'all', label: 'All' }, { value: 'low', label: 'Low only' }]} /><input type="search" aria-label="Find an ingredient" placeholder="Find an ingredient" value={q} onChange={(e) => setQ(e.target.value)} /></>}
      {tab === 'purchases' && <PurchaseSearch value={pq} onChange={setPq} />}
    </div>
    <section className="sheet">{tab === 'purchases' ? <PurchaseList query="" find={pq} /> : rows ? <><p className="key-line"><i /> Each block is a delivery. The dashed line is the reorder level.</p><StockTable rows={rows} /></> : <Loading error={error} />}</section>
    {form && hub && <StockItemForm onClose={() => setForm(false)} />}
    {form && !hub && <PurchaseForm onClose={() => { setForm(false); setPq(''); setTab('purchases'); }} />}
  </>;
}
