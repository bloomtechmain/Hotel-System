import { Fragment, useState, type CSSProperties } from 'react';
import type { StockRow } from '../shared/types';
import { amount, api, bulk, currency, fmtDate, hotelFilter, money, notify, num, qty, useAction, useData } from './lib';
import { Dialog, Empty, ErrorNote, Field, Flash, HotelFilter, HotelTag, Loading, Seg, useMe } from './ui';
import { PurchaseForm, PurchaseList } from './Purchases';

export const isLow = (s: StockRow) => s.on_hand < s.reorder_level;

function CountDialog({ row, onClose }: { row: StockRow; onClose: () => void }) {
  const b = bulk(row.unit), act = useAction();
  const [count, setCount] = useState(String(row.on_hand / b.k)), [reason, setReason] = useState(''), [level, setLevel] = useState(String(row.reorder_level / b.k));
  const base = { hotel_id: row.hotel_id, ingredient_id: row.id };
  const diff = count.trim() === '' ? NaN : Number(count) * b.k - row.on_hand;
  return (
    <Dialog title={row.name} onClose={onClose}>
      <p className="meta"><HotelTag id={row.hotel_id} /><span>{qty(row.on_hand, row.unit)} on hand</span></p>
      <form onSubmit={(e) => { e.preventDefault(); void act.run(async () => { if (Number.isNaN(diff)) throw new Error('Enter the counted quantity'); await api('/stock/adjust', 'POST', { ...base, counted: Number(count) * b.k, reason }); notify('Stock corrected'); onClose(); }); }}>
        <h3>Correct the count</h3>
        <div className="grid2"><Field label="Counted quantity"><span className="affix"><input inputMode="decimal" value={count} onChange={(e) => setCount(e.target.value)} /><i>{b.label}</i></span></Field>
          <Field label="Reason"><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Spoiled, stocktake…" /></Field></div>
        <button className="primary" disabled={act.busy}>{diff ? `Record ${diff > 0 ? '+' : '−'}${qty(Math.abs(diff), row.unit)}` : 'Record count'}</button>
      </form>
      <form className="split" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { await api('/stock/level', 'PUT', { ...base, reorder_level: level.trim() === '' ? -1 : Number(level) * b.k }); notify('Reorder level saved'); onClose(); }); }}>
        <h3>Reorder level</h3>
        <div className="inline"><Field label="Show as low below"><span className="affix"><input inputMode="decimal" value={level} onChange={(e) => setLevel(e.target.value)} /><i>{b.label}</i></span></Field><button disabled={act.busy}>Save level</button></div>
      </form>
      <ErrorNote>{act.error}</ErrorNote>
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
        <tr className={o ? 'open' : ''}><td><b>{r.name}</b><small className="block muted">{r.category}</small></td>{both && <td><HotelTag id={r.hotel_id} /></td>}<td className="wide-col"><Shelf r={r} onOpen={() => setOpen(o ? '' : key)} /></td>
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
  const [tab, setTab] = useState<'stock' | 'purchases'>('stock'), [show, setShow] = useState<'all' | 'low'>('all'), [q, setQ] = useState(''), [form, setForm] = useState(false);
  const low = data?.filter(isLow).length ?? 0;
  const rows = data?.filter((r) => (show === 'all' || isLow(r)) && r.name.toLowerCase().includes(q.trim().toLowerCase()));
  return <>
    <div className="head"><div><h1>Stock</h1><p>{data ? `${low ? `${num(low)} below reorder level` : 'Everything is above its reorder level'}${hub ? `, ${money(data.reduce((t, r) => t + r.value!, 0), 0)} held` : ''}` : ' '}</p></div>{!hub && <button className="primary" onClick={() => setForm(true)}>Report a purchase</button>}</div>
    <div className="filters">
      {hub ? <HotelFilter /> : <Seg label="View" value={tab} onChange={setTab} options={[{ value: 'stock', label: 'On hand' }, { value: 'purchases', label: 'Our purchases' }]} />}
      {tab === 'stock' && <><Seg label="Show" value={show} onChange={setShow} options={[{ value: 'all', label: 'All' }, { value: 'low', label: 'Low only' }]} /><input type="search" aria-label="Find an ingredient" placeholder="Find an ingredient" value={q} onChange={(e) => setQ(e.target.value)} /></>}
    </div>
    <section className="sheet">{tab === 'purchases' ? <PurchaseList query="" /> : rows ? <><p className="key-line"><i /> Each block is a delivery. The dashed line is the reorder level.</p><StockTable rows={rows} /></> : <Loading error={error} />}</section>
    {form && <PurchaseForm onClose={() => { setForm(false); setTab('purchases'); }} />}
  </>;
}
