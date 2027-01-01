import { useState } from 'react';
import type { Hotel } from '../../shared/types';
import { api, notify, useAction } from '../lib';
import { ErrorNote, Field, useMe } from '../ui';

function HotelForm({ h }: { h: Hotel }) {
  const act = useAction(), [f, setF] = useState<Record<string, string>>(() => ({ ...Object.fromEntries(Object.entries(h).map(([k, v]) => [k, String(v)])), password: '' }));
  const input = (k: string, props = {}) => <input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} />;
  return <form className="sheet hotel-form" data-h={h.id} onSubmit={(e) => { e.preventDefault(); void act.run(async () => { await api(`/hotels/${h.id}`, 'PATCH', f); setF({ ...f, password: '' }); notify(`${f.name} saved`); }); }}>
    <h2>{h.name}</h2>
    <div className="grid2"><Field label="Hotel name">{input('name')}</Field><Field label="Receipt code" hint="Starts every order number">{input('code', { maxLength: 5 })}</Field>
      <Field label="Address">{input('address')}</Field><Field label="Phone">{input('phone')}</Field>
      <Field label="Service charge %">{input('service_pct', { inputMode: 'decimal' })}</Field><Field label="Tax %">{input('tax_pct', { inputMode: 'decimal' })}</Field>
      <Field label="Tables">{input('tables', { inputMode: 'numeric' })}</Field><Field label="Rooms">{input('rooms', { inputMode: 'numeric' })}</Field>
      <Field label="Manager">{input('manager')}</Field><Field label="New password" hint="Leave empty to keep the current one">{input('password', { type: 'password', autoComplete: 'new-password' })}</Field></div>
    <Field label="Receipt footer">{input('receipt_footer')}</Field>
    <ErrorNote>{act.error}</ErrorNote><button className="primary" disabled={act.busy}>Save {h.name}</button>
  </form>;
}
export function Hotels() {
  const { hotels, group } = useMe(), act = useAction(), [g, setG] = useState(group);
  return <>
    <div className="head"><div><h1>Hotels</h1><p>This system runs two hotels. Changes apply to new orders only.</p></div></div>
    <div className="pair">{hotels.map((h) => <HotelForm key={h.id} h={h} />)}</div>
    <form className="sheet hotel-form" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { await api('/group', 'PATCH', g); notify('Group settings saved'); }); }}><h2>Group</h2>
      <div className="grid4"><Field label="Group name"><input value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} /></Field><Field label="Currency symbol"><input maxLength={4} value={g.currency} onChange={(e) => setG({ ...g, currency: e.target.value })} /></Field></div>
      <ErrorNote>{act.error}</ErrorNote><button disabled={act.busy}>Save group</button></form>
  </>;
}
