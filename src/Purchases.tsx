import { useState } from 'react';
import type { HotelId, Ingredient, Purchase } from '../shared/types';
import { amount, api, bulk, currency, cents, fmtDate, fmtTime, hotelFilter, money, notify, num, qty, scale, today, useAction, useData } from './lib';
import { Dialog, Empty, ErrorNote, Field, HotelFilter, HotelTag, Loading, QtyInput, Seg, useMe } from './ui';

export const Status = ({ s }: { s: Purchase['status'] }) => <span className={`status ${s}`}>{{ pending: 'Waiting for hub', posted: 'In stock', rejected: 'Sent back' }[s]}</span>;

interface Draft { id: string; qty: string; s: number; cost: string }
/** Hotels use this to tell the hub what they bought. The hub can also enter one on a hotel's behalf. */
export function PurchaseForm({ onClose }: { onClose: () => void }) {
  const me = useMe(), act = useAction(), { data: ings } = useData<Ingredient[]>('/ingredients');
  const [f, setF] = useState({ hotel_id: (me.hotelId ?? (hotelFilter.get() || 1)) as HotelId, supplier: '', invoice_no: '', bought_on: today(), note: '' });
  const [lines, setLines] = useState<Draft[]>([{ id: '', qty: '', s: 0, cost: '' }]);
  const line = (i: number, p: Partial<Draft>) => setLines(lines.map((l, k) => (k === i ? { ...l, ...p } : l)));
  const total = lines.reduce((t, l) => t + (cents(l.cost) || 0), 0);
  const save = () => act.run(async () => {
    const used = lines.filter((l) => l.id || l.qty || l.cost);
    await api('/purchases', 'POST', { ...f, lines: used.map((l) => { const u = ings!.find((x) => x.id === Number(l.id)); return { ingredient_id: Number(l.id), qty: Number(l.qty) * (u ? scale(u.unit, l.s).k : 1), cost: cents(l.cost) }; }) });
    notify(me.role === 'hub' ? 'Purchase saved. Post it to add the stock.' : 'Sent to the main hub'); onClose();
  });
  return (
    <Dialog wide title={me.role === 'hub' ? 'Enter a purchase' : 'Report a purchase'} onClose={onClose}
      footer={<><ErrorNote>{act.error}</ErrorNote><span className="push">Invoice total <b>{money(total)}</b></span><button className="primary" disabled={act.busy || !ings} onClick={save}>{me.role === 'hub' ? 'Save purchase' : 'Send to main hub'}</button></>}>
      {me.role === 'hotel' && <p className="muted">Stock goes up once the main hub has checked this against the invoice.</p>}
      <div className="grid4">
        {me.role === 'hub' && <Field label="Hotel"><select value={f.hotel_id} onChange={(e) => setF({ ...f, hotel_id: Number(e.target.value) as HotelId })}>{me.hotels.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select></Field>}
        <Field label="Supplier"><input autoFocus value={f.supplier} onChange={(e) => setF({ ...f, supplier: e.target.value })} /></Field>
        <Field label="Invoice number"><input value={f.invoice_no} onChange={(e) => setF({ ...f, invoice_no: e.target.value })} /></Field>
        <Field label="Bought on"><input type="date" max={today()} value={f.bought_on} onChange={(e) => setF({ ...f, bought_on: e.target.value })} /></Field>
      </div>
      <table className="edit"><thead><tr><th>Ingredient</th><th>Quantity</th><th>Cost for the lot</th><th /></tr></thead><tbody>
        {lines.map((l, i) => { const u = ings?.find((x) => x.id === Number(l.id)); return <tr key={i}>
          <td><select aria-label="Ingredient" value={l.id} onChange={(e) => line(i, { id: e.target.value })}><option value="">Choose…</option>{ings?.filter((x) => String(x.id) === l.id || !lines.some((o) => o.id === String(x.id))).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></td>
          <td><QtyInput label="Quantity" unit={u?.unit} value={l.qty} s={l.s} onChange={(v) => line(i, { qty: v.value, s: v.s })} /></td>
          <td><input aria-label="Cost" inputMode="decimal" placeholder="0.00" value={l.cost} onChange={(e) => line(i, { cost: e.target.value })} /></td>
          <td><button type="button" className="quiet" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, k) => k !== i))}>Remove</button></td></tr>; })}
      </tbody></table>
      <button type="button" onClick={() => setLines([...lines, { id: '', qty: '', s: 0, cost: '' }])}>Add another item</button>
      <Field label="Note for the hub" className="gap"><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    </Dialog>
  );
}

function PurchaseDialog({ p, onClose }: { p: Purchase; onClose: () => void }) {
  const { role } = useMe(), act = useAction(), edit = role === 'hub' && p.status === 'pending';
  const [ls, setLs] = useState(p.lines.map((l) => ({ ...l, s: 0, q: String(l.qty / bulk(l.unit).k), c: (l.cost / 100).toFixed(2) })));
  const [note, setNote] = useState('');
  const post = () => act.run(async () => {
    await api(`/purchases/${p.id}/post`, 'POST', { note, lines: ls.map((l) => ({ ingredient_id: l.ingredient_id, qty: Number(l.q) * scale(l.unit, l.s).k, cost: cents(l.c) })) });
    notify('Stock added'); onClose();
  });
  const back = () => act.run(async () => { await api(`/purchases/${p.id}/reject`, 'POST', { reason: note }); notify('Sent back to the hotel'); onClose(); });
  return (
    <Dialog wide title={`${p.supplier}${p.invoice_no ? `, ${p.invoice_no}` : ''}`} onClose={onClose}
      footer={edit && <><ErrorNote>{act.error}</ErrorNote><button className="danger" disabled={act.busy} onClick={back}>Send back</button><button className="primary" disabled={act.busy} onClick={post}>Add to stock</button></>}>
      <p className="meta"><HotelTag id={p.hotel_id} /><span>Bought {fmtDate(p.bought_on)}</span><span>Reported by {p.created_by}, {fmtDate(p.created_at)} {fmtTime(p.created_at)}</span><Status s={p.status} /></p>
      {p.note && <p>Note from hotel: {p.note}</p>}
      <table className={edit ? 'edit' : ''}><thead><tr><th>Ingredient</th><th className={edit ? '' : 'n'}>Quantity</th><th className={edit ? '' : 'n'}>Cost for the lot</th><th className="n">Unit cost</th></tr></thead><tbody>
        {ls.map((l, i) => { const b = bulk(l.unit), big = (Number(l.q) * scale(l.unit, l.s).k) / b.k, set = (x: object) => setLs(ls.map((o, k) => (k === i ? { ...o, ...x } : o))); return <tr key={l.ingredient_id}><td>{l.name}</td>
          {edit ? <><td><QtyInput label={`${l.name} quantity`} unit={l.unit} value={l.q} s={l.s} base={l.qty} onChange={(v) => set({ q: v.value, s: v.s })} /></td><td><input aria-label={`${l.name} cost`} inputMode="decimal" value={l.c} onChange={(e) => set({ c: e.target.value })} /></td></>
            : <><td className="n">{qty(l.qty, l.unit)}{l.qty !== l.qty_reported && <small className="block muted">hotel reported {qty(l.qty_reported, l.unit)}</small>}</td><td className="n">{money(l.cost)}</td></>}
          <td className="n">{big > 0 ? `${money(cents(l.c) / big)} / ${b.label}` : '–'}</td></tr>; })}
      </tbody><tfoot><tr><td>Total</td><td /><td className={edit ? '' : 'n'}>{money(ls.reduce((t, l) => t + (cents(l.c) || 0), 0))}</td><td /></tr></tfoot></table>
      {edit ? <Field label="Note to hotel" hint="Required if you send it back." className="gap"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        : p.decided_at && <p className="muted">{p.status === 'posted' ? 'Added to stock' : 'Sent back'} by {p.decided_by}, {fmtDate(p.decided_at)} {fmtTime(p.decided_at)}.{p.hub_note && ` “${p.hub_note}”`}</p>}
    </Dialog>
  );
}

export const PurchaseSearch = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <input type="search" aria-label="Find a purchase by supplier, invoice or item" placeholder="Find a purchase" value={value} onChange={(e) => onChange(e.target.value)} />;

/** `find` keeps purchases where every word appears in the supplier, invoice number, items or date. */
export function PurchaseList({ query, limit, find = '' }: { query: string; limit?: number; find?: string }) {
  const { role } = useMe(), { data, error } = useData<Purchase[]>(`/purchases?${query}`);
  const [open, setOpen] = useState<Purchase | null>(null);
  if (!data) return <Loading error={error} />;
  if (!data.length) return <Empty>No purchases here.</Empty>;
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = data.filter((p) => { const text = [p.supplier, p.invoice_no, fmtDate(p.bought_on), ...p.lines.map((l) => l.name)].join(' ').toLowerCase(); return words.every((w) => text.includes(w)); });
  return <>
    {!shown.length ? <Empty>No purchases match “{find.trim()}”.</Empty> : <div className="scroll"><table className="rows"><thead><tr>{role === 'hub' && <th>Hotel</th>}<th>Bought</th><th>Supplier</th><th>Invoice</th><th>Items</th><th className="n">Total, {currency.get()}</th><th>Status</th><th /></tr></thead><tbody>
      {shown.slice(0, limit).map((p) => <tr key={p.id}>{role === 'hub' && <td><HotelTag id={p.hotel_id} /></td>}<td>{fmtDate(p.bought_on)}</td><td>{p.supplier}</td><td>{p.invoice_no || '–'}</td>
        <td className="clip">{p.lines.map((l) => l.name).join(', ')}</td><td className="n">{amount(p.total)}</td><td><Status s={p.status} /></td>
        <td className="n"><button className={role === 'hub' && p.status === 'pending' ? 'primary small' : 'small'} onClick={() => setOpen(p)}>{role === 'hub' && p.status === 'pending' ? 'Check and add' : 'View'}</button></td></tr>)}
    </tbody></table></div>}
    {open && <PurchaseDialog p={open} onClose={() => setOpen(null)} />}
  </>;
}

export function PurchasesPage() {
  const h = hotelFilter.use(), [status, setStatus] = useState(''), [q, setQ] = useState(''), [form, setForm] = useState(false);
  const { data: waiting } = useData<Purchase[]>(`/purchases?status=pending&hotel=${h}`);
  return <>
    <div className="head"><div><h1>Purchases</h1><p>{waiting ? (waiting.length ? `${num(waiting.length)} waiting to be checked and added to stock` : 'Nothing waiting') : ' '}</p></div><button className="primary" onClick={() => setForm(true)}>Enter a purchase</button></div>
    <div className="filters"><HotelFilter /><Seg label="Status" value={status} onChange={setStatus} options={[{ value: '', label: 'All' }, { value: 'pending', label: 'Waiting' }, { value: 'posted', label: 'In stock' }, { value: 'rejected', label: 'Sent back' }]} /><PurchaseSearch value={q} onChange={setQ} /></div>
    <section className="sheet"><PurchaseList query={`hotel=${h}&status=${status}`} find={q} /></section>
    {form && <PurchaseForm onClose={() => setForm(false)} />}
  </>;
}
