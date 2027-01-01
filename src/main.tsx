import '@fontsource-variable/archivo/standard.css';
import './style.css';
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import type { Group, HotelId, Me, Purchase, Role } from '../shared/types';
import { api, currency, hotelFilter, tick, useAction, useData, useLiveUpdates, useRoute } from './lib';
import { ErrorNote, Field, Icon, MeContext, Toast } from './ui';
import { Pos } from './hotel/Pos';
import { SalesPage } from './hotel/Sales';
import { Hotels } from './hub/Hotels';
import { Overview } from './hub/Overview';
import { Reports } from './hub/Reports';
import { Finder } from './Finder';
import { FoodFilter } from './Plate';
import { MenuPage } from './Menu';
import { PurchasesPage } from './Purchases';
import { StockPage } from './Stock';

interface Public { group: Group; logins: { username: string; role: Role; hotel_id: HotelId | null; name: string | null; address: string | null }[] }
/** Three doors. Open one and the password is inside. */
function Login({ onDone }: { onDone: () => void }) {
  const { data, error } = useData<Public>('/public'), [who, setWho] = useState('hub'), [password, setPassword] = useState('demo'), act = useAction();
  if (!data) return <main className="doors"><ErrorNote>{error}</ErrorNote></main>;
  return <main className="doors" aria-label={`Sign in to ${data.group.name}`}>{data.logins.map((l) => { const on = who === l.username; return <section key={l.username} className={on ? 'on' : ''} data-h={l.hotel_id ?? 0}>
    <button className="door" aria-expanded={on} onClick={() => { setWho(l.username); act.setError(''); }}><span>{l.hotel_id ? l.address : data.group.name}</span><strong>{l.name ?? 'Main hub'}</strong></button>
    {on && <form onSubmit={(e) => { e.preventDefault(); void act.run(async () => { await api('/login', 'POST', { username: who, password }); location.hash = ''; onDone(); }); }}>
      <Field label="Password" hint="Demo password: demo"><input autoFocus type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field><ErrorNote>{act.error}</ErrorNote><button className="big" disabled={act.busy}>Sign in</button></form>}</section>; })}</main>;
}

function Shell({ me, signOut }: { me: Me; signOut: () => void }) {
  const [page, sub] = useRoute(), hub = me.role === 'hub';
  const { data: waiting } = useData<Purchase[]>(hub ? '/purchases?status=pending' : null);
  const nav: [string, string][] = hub ? [['', 'Overview'], ['purchases', 'Purchases'], ['stock', 'Stock'], ['menus', 'Menus'], ['reports', 'Reports'], ['hotels', 'Hotels']] : [['', 'POS'], ['stock', 'Stock'], ['recipes', 'Recipes'], ['sales', 'Sales']];
  const at = nav.some((n) => n[0] === page) ? page : '';
  const icon = (k: string) => (k === 'recipes' ? 'menus' : k === 'sales' ? 'reports' : k || (hub ? 'overview' : 'pos')), [find, setFind] = useState(false);
  useEffect(() => { const f = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog')) { e.preventDefault(); setFind(true); } }; addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);
  const go = Math.max(0, nav.findIndex((n) => n[0] === at));
  return <>
    <header className="rail" data-h={me.hotelId ?? 0} style={{ '--i': go, '--n': nav.length } as CSSProperties}><strong>{hub ? 'Main hub' : me.hotels[0].name}</strong>
      <nav><span className="mark" />{nav.map(([k, l]) => <a key={k} href={`#/${k}`} aria-current={at === k ? 'page' : undefined}><Icon name={icon(k)} />{l}{k === 'purchases' && !!waiting?.length && <span className="badge" key={waiting.length}>{waiting.length}</span>}</a>)}</nav>
      <button className="find-btn" title="Ctrl+K" onClick={() => setFind(true)}><Icon name="find" />Find</button>
      <button onClick={() => { void api('/logout', 'POST').finally(signOut); }}><Icon name="out" />Sign out</button></header>
    <main key={at} className={!hub && at === '' ? 'full' : 'page'} data-h={me.hotelId ?? 0}>
      {hub ? { '': <Overview />, purchases: <PurchasesPage />, stock: <StockPage />, menus: <MenuPage key={sub} initial={Number(sub)} />, reports: <Reports tab={sub} />, hotels: <Hotels /> }[at] : { '': <Pos />, stock: <StockPage />, recipes: <MenuPage key={sub} initial={Number(sub)} />, sales: <SalesPage /> }[at]}
    </main>{find && <Finder nav={nav.map(([k, l]) => [k, l, icon(k)])} onClose={() => setFind(false)} />}</>;
}

function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined), n = tick.use();
  const load = useCallback(() => { api<Me>('/me').then((m) => { currency.set(m.group.currency); setMe(m); }, () => setMe(null)); }, []);
  useEffect(load, [load, n]);
  useEffect(() => { const f = () => setMe(null); addEventListener('signed-out', f); return () => removeEventListener('signed-out', f); }, []);
  useEffect(() => { document.title = !me ? 'Sign in' : me.role === 'hub' ? 'Main hub' : me.hotels[0].name; if (!me) hotelFilter.set(0); }, [me]);
  useLiveUpdates(!!me);
  if (me === undefined) return null;
  return <>{me ? <MeContext value={me}><Shell key={me.username} me={me} signOut={() => setMe(null)} /></MeContext> : <Login onDone={load} />}<FoodFilter /><Toast /></>;
}
createRoot(document.getElementById('root')!).render(<App />);
