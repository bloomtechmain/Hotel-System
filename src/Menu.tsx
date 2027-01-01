import { useState } from 'react';
import type { HotelId, Ingredient, MenuItem, RecipeLine, RecipeVersion, StockRow, Unit } from '../shared/types';
import { amount, api, cents, currency, fmtDate, hotelFilter, money, notify, num, pct, qty, recipeDiff, useAction, useData } from './lib';
import { foodColor, isDrink, Plate } from './Plate';
import { Dialog, Empty, ErrorNote, Field, Loading, Rolling, Seg, useMe } from './ui';

/** Selling price split into what the food costs and what is left. */
function PriceBar({ price, cost, partial }: { price: number; cost: number; partial?: string[] }) {
  const over = cost > price;
  return <div className="pricebar"><div className="pb" aria-hidden="true"><i className={over ? 'over' : ''} style={{ width: `${price > 0 ? Math.min(100, (cost / price) * 100) : 0}%` }} /></div>
    <dl><div><dt>Food cost</dt><dd><Rolling value={cost} format={(v) => amount(v, 0)} /> <small>{pct(cost, price)}</small></dd></div><div><dt>Left after food</dt><dd className={over ? 'badc' : ''}><Rolling value={price - cost} format={(v) => amount(v, 0)} /></dd></div></dl>
    {partial && partial.length > 0 && <p className="muted small-print">No cost known yet for {partial.join(', ')}.</p>}</div>;
}
function Lines({ lines, hot, setHot }: { lines: RecipeLine[]; hot: number | null; setHot: (id: number | null) => void }) {
  return <ul className="ings">{lines.map((l) => <li key={l.ingredient_id} className={hot === l.ingredient_id ? 'hot' : ''} onPointerEnter={() => setHot(l.ingredient_id)} onPointerLeave={() => setHot(null)}><i style={{ background: foodColor(l.name) }} /><span>{l.name}</span><b>{qty(l.qty, l.unit)}</b></li>)}</ul>;
}

interface Draft { id: number; qty: string; max: number }
const reach = (q: number, u: Unit) => (u === 'pcs' ? Math.max(4, Math.ceil(q * 2)) : Math.max(50, Math.ceil((q * 2) / 10) * 10));
const grain = (max: number, u: Unit) => (u === 'pcs' ? 0.25 : max <= 100 ? 1 : 5);

function RecipeEditor({ item, hotelId, categories, onDone, onCancel }: { item?: MenuItem; hotelId: HotelId; categories: string[]; onDone: (id?: number) => void; onCancel: () => void }) {
  const { data: ings } = useData<Ingredient[]>('/ingredients'), { data: stock } = useData<StockRow[]>(`/stock?hotel=${hotelId}`), act = useAction();
  const [name, setName] = useState(''), [category, setCategory] = useState(''), [price, setPrice] = useState(item ? String(item.price / 100) : ''), [note, setNote] = useState('');
  const [ds, setDs] = useState<Draft[]>(item ? item.lines.map((l) => ({ id: l.ingredient_id, qty: String(l.qty), max: reach(l.qty, l.unit) })) : []), [hot, setHot] = useState<number | null>(null), [adding, setAdding] = useState(false);
  if (!ings || !stock) return <Loading />;
  const ing = (id: number) => ings.find((x) => x.id === id)!, lines: RecipeLine[] = ds.filter((d) => ings.some((x) => x.id === d.id)).map((d) => ({ ingredient_id: d.id, name: ing(d.id).name, unit: ing(d.id).unit, qty: Number(d.qty) || 0 }));
  const unit = new Map(stock.filter((s) => s.batches[0]).map((s) => [s.id, s.batches[0].unit_cost!])), cost = lines.reduce((t, l) => t + l.qty * (unit.get(l.ingredient_id) ?? 0), 0);
  const set = (id: number, q: string) => setDs(ds.map((d) => (d.id === id ? { ...d, qty: q } : d))), p = cents(price), diff = item ? recipeDiff(item.lines, lines) : [];
  const save = () => act.run(async () => {
    if (Number.isNaN(p)) throw new Error('Enter a selling price');
    const body = { price: p, note, lines: ds.map((d) => ({ ingredient_id: d.id, qty: Number(d.qty) })) };
    if (item) { await api(`/menu/${item.id}/versions`, 'POST', body); notify(`Saved as version ${item.version + 1}`); onDone(); }
    else { const r = await api<{ id: number }>('/menu', 'POST', { ...body, hotel_id: hotelId, name, category }); notify('Dish added to the menu'); onDone(r.id); }
  });
  return <div className="dish">
    <div className="dish-side"><Plate lines={lines} drink={isDrink(item?.category ?? category)} hot={hot} onHot={setHot} className="big-plate" /><PriceBar price={p || 0} cost={cost} partial={lines.filter((l) => !unit.has(l.ingredient_id)).map((l) => l.name)} /></div>
    <div className="dish-main editor">
      {item ? <h2>{item.name}</h2> : <><h2>New dish</h2><div className="grid2"><Field label="Dish name"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Category"><input list="cats" value={category} onChange={(e) => setCategory(e.target.value)} /><datalist id="cats">{categories.map((c) => <option key={c} value={c} />)}</datalist></Field></div></>}
      <Field label={`Selling price, ${currency.get()}`}><input className="price-in" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
      <ul className="sliders">{lines.map((l, i) => { const d = ds[i]; return <li key={l.ingredient_id} className={hot === l.ingredient_id ? 'hot' : ''} onPointerEnter={() => setHot(l.ingredient_id)} onPointerLeave={() => setHot(null)}><span className="nm"><i style={{ background: foodColor(l.name) }} />{l.name}</span>
        <input type="range" aria-label={`${l.name} amount`} min={0} max={d.max} step={grain(d.max, l.unit)} value={Math.min(d.max, Number(d.qty) || 0)} style={{ '--c': foodColor(l.name), '--p': `${Math.min(100, ((Number(d.qty) || 0) / d.max) * 100)}%` } as React.CSSProperties} onChange={(e) => set(d.id, e.target.value)} />
        <span className="affix"><input aria-label={`${l.name} quantity`} inputMode="decimal" value={d.qty} onChange={(e) => set(d.id, e.target.value)} /><i>{l.unit}</i></span><button type="button" className="quiet" aria-label={`Remove ${l.name}`} onClick={() => { setDs(ds.filter((x) => x.id !== d.id)); setHot(null); }}>×</button></li>; })}</ul>
      <div className="inline"><select aria-label="Add an ingredient" value="" onChange={(e) => { const x = ing(Number(e.target.value)); setDs([...ds, { id: x.id, qty: x.unit === 'pcs' ? '1' : '50', max: x.unit === 'pcs' ? 4 : 300 }]); }}><option value="">Add an ingredient…</option>{ings.filter((x) => !ds.some((d) => d.id === x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select><button type="button" className="link" onClick={() => setAdding(true)}>Not in the list?</button></div>
      {item && <><Field label="Reason for the change"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {(diff.length > 0 || p !== item.price) && <p className="changes">{[...(p !== item.price && !Number.isNaN(p) ? [`Price ${amount(item.price, 0)} → ${amount(p, 0)}`] : []), ...diff].map((d) => <span key={d}>{d}</span>)}</p>}
        <p className="muted small-print">Applies to new orders only. Past sales keep version {item.version}, so old reports do not move.</p></>}
      <ErrorNote>{act.error}</ErrorNote><div className="inline"><button className="primary big" disabled={act.busy} onClick={save}>{item ? `Save version ${item.version + 1}` : 'Add dish'}</button><button className="big" onClick={onCancel}>Cancel</button></div>
    </div>{adding && <IngredientDialog known={ings} onClose={() => setAdding(false)} />}</div>;
}

function IngredientDialog({ known, onClose }: { known: Ingredient[]; onClose: () => void }) {
  const act = useAction(), [f, setF] = useState<{ name: string; unit: Unit; category: string }>({ name: '', unit: 'g', category: '' });
  return <Dialog title="New ingredient" onClose={onClose} footer={<><ErrorNote>{act.error}</ErrorNote><button className="primary" disabled={act.busy} onClick={() => act.run(async () => { await api('/ingredients', 'POST', f); notify(`${f.name} added to the list`); onClose(); })}>Add ingredient</button></>}>
    <Field label="Name"><input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
    <div className="grid2"><Field label="Measured in"><select value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value as Unit })}><option value="g">Weight (g, kg)</option><option value="ml">Volume (ml, L)</option><option value="pcs">Pieces</option></select></Field>
      <Field label="Category"><input list="icats" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /><datalist id="icats">{[...new Set(known.map((k) => k.category))].map((c) => <option key={c} value={c} />)}</datalist></Field></div></Dialog>;
}

/** The dish as it is now, with every earlier version one tap away. The plate morphs between them. */
function DishView({ item, onEdit }: { item: MenuItem; onEdit: () => void }) {
  const hub = useMe().role === 'hub', act = useAction(), { data: vs } = useData<RecipeVersion[]>(`/menu/${item.id}/history`), [hot, setHot] = useState<number | null>(null), [pickId, setPickId] = useState<number | null>(null);
  const old = [...(vs ?? [])].reverse(), v = old.find((x) => x.id === pickId) ?? old.at(-1), prev = v && old[old.indexOf(v) - 1], past = !!v && v.effective_to !== null, lines = v?.lines ?? item.lines, price = v?.price ?? item.price;
  return <div className="dish">
    <div className="dish-side"><Plate lines={lines} drink={isDrink(item.category)} hot={hot} onHot={setHot} className="big-plate" />{hub && !past && <PriceBar price={item.price} cost={item.cost!} />}</div>
    <div className="dish-main"><div className="head inner"><div><h2>{item.name}</h2><p>{item.category}{!item.active && ', off the menu'}</p></div><strong className="dish-price"><small>{currency.get()}</small> <Rolling value={price} format={(n) => amount(n, price % 100 ? 2 : 0)} /></strong></div>
      <div className="versions" role="group" aria-label="Recipe versions">{old.map((x) => <button key={x.id} aria-pressed={x === v} onClick={() => setPickId(x.id)}><b>Version {x.version}</b><span>{x.effective_to ? `${fmtDate(x.effective_from)}` : 'In use now'}</span></button>)}</div>
      {v && <div className="vnote" key={v.id}><p>{past ? <><b>{fmtDate(v.effective_from)} to {fmtDate(v.effective_to!)}.</b> </> : <><b>Since {fmtDate(v.effective_from)}.</b> </>}{v.note}</p>
        {prev && <p className="changes">{[...(prev.price !== v.price ? [`Price ${amount(prev.price, 0)} → ${amount(v.price, 0)}`] : []), ...recipeDiff(prev.lines, v.lines)].map((d) => <span key={d}>{d}</span>)}</p>}
        {hub && <p className="muted small-print">{num(v.sold!)} sold on this version, {money(v.revenue!, 0)} in sales{v.sold! > 0 && `, ${pct(v.cogs!, v.revenue!)} food cost`}</p>}</div>}
      <Lines lines={lines} hot={hot} setHot={setHot} />
      <p className="muted small-print">{past ? 'This is an old recipe, kept for past reports.' : `Stock on hand makes ${num(item.portions)} more.`}</p><ErrorNote>{act.error}</ErrorNote>
      {hub && <div className="inline">{past ? <button className="big" onClick={() => setPickId(null)}>Back to the current recipe</button> : <button className="primary big" onClick={onEdit}>Change recipe or price</button>}<button className="big" disabled={act.busy} onClick={() => act.run(() => api(`/menu/${item.id}`, 'PATCH', { active: !item.active }))}>{item.active ? 'Take off menu' : 'Put back on menu'}</button></div>}
    </div></div>;
}

export function MenuPage({ initial }: { initial?: number }) {
  const me = useMe(), hub = me.role === 'hub', f = hotelFilter.use(), h = (hub ? f || 1 : me.hotelId!) as HotelId, { data, error, stale } = useData<MenuItem[]>(`/menu?hotel=${h}`);
  const [sel, setSel] = useState<number | null>(initial || null), [mode, setMode] = useState<'view' | 'edit' | 'new'>('view'), pick = (id: number) => { setSel(id); setMode('view'); };
  if (!data || stale) return <><div className="head"><h1>{hub ? 'Menus' : 'Recipes'}</h1></div><Loading error={error} /></>;
  const item = data.find((m) => m.id === sel) ?? data[0], cats = [...new Set(data.map((m) => m.category))];
  return <>
    <div className="head"><h1>{hub ? 'Menus' : 'Recipes'}</h1>{hub && <div className="inline"><Seg label="Hotel" value={h} onChange={(v) => { hotelFilter.set(v); setSel(null); setMode('view'); }} options={me.hotels.map((x) => ({ value: x.id, label: <span className="htag" data-h={x.id}>{x.name}</span> }))} /><button className="primary" onClick={() => setMode('new')}>Add a dish</button></div>}</div>
    <div className="shelf" role="group" aria-label="Dishes">{cats.map((c, i) => <div key={c} data-c={i % 6}><h3>{c}</h3><div>{data.filter((m) => m.category === c).map((m) => <button key={m.id} className={m.active ? '' : 'inactive'} aria-pressed={mode !== 'new' && m.id === item?.id} onClick={() => pick(m.id)}><Plate lines={m.lines} drink={isDrink(m.category)} /><span>{m.name}</span></button>)}</div></div>)}</div>
    <section className="sheet detail">{mode === 'new' ? <RecipeEditor hotelId={h} categories={cats} onCancel={() => setMode('view')} onDone={(id) => { setMode('view'); setSel(id ?? null); }} /> : !item ? <Empty>No dishes yet.</Empty> : mode === 'edit' ? <RecipeEditor key={item.id} item={item} hotelId={h} categories={cats} onCancel={() => setMode('view')} onDone={() => setMode('view')} /> : <DishView key={item.id} item={item} onEdit={() => setMode('edit')} />}</section></>;
}
