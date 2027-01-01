import { useEffect, useRef, useState } from 'react';
import type { MenuItem } from '../shared/types';
import { hotelFilter, period, periods, useData } from './lib';
import { isDrink, Plate } from './Plate';
import { Dialog, HotelTag, Icon, useMe } from './ui';

/** Ctrl+K: type a few letters to jump to a screen, a dish or a month's report. */
export function Finder({ nav, onClose }: { nav: [string, string, string][]; onClose: () => void }) {
  const hub = useMe().role === 'hub', { data: menu } = useData<MenuItem[]>('/menu');
  const [q, setQ] = useState(''), [at, setAt] = useState(0), list = useRef<HTMLUListElement>(null);
  const go = (hash: string) => { location.hash = hash; onClose(); };
  const all = [
    ...nav.map(([k, l, icon]) => ({ key: `p${k}`, text: l, kind: 'Screen', pic: <Icon name={icon} />, run: () => go(`#/${k}`) })),
    ...(hub ? periods().slice(2).map((p) => ({ key: `r${p.key}`, text: `Sales report, ${p.label}`, kind: 'Report', pic: <Icon name="reports" />, run: () => { period.set(p); go('#/reports/dishes'); } })) : []),
    ...(menu ?? []).map((m) => ({ key: `m${m.id}`, text: m.name, kind: <HotelTag id={m.hotel_id} />, pic: <Plate lines={m.lines} drink={isDrink(m.category)} />, run: () => { if (hub) hotelFilter.set(m.hotel_id); go(`#/${hub ? 'menus' : 'recipes'}/${m.id}`); } })),
  ];
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), hits = all.filter((x) => words.every((w) => x.text.toLowerCase().includes(w))).slice(0, 40);
  const i = Math.min(at, hits.length - 1);
  useEffect(() => { list.current?.children[i]?.scrollIntoView({ block: 'nearest' }); }, [i]);
  return <Dialog title="Find anything" onClose={onClose}>
    <input autoFocus type="search" className="find" aria-label="Find a screen, dish or report" placeholder="Try “burger” or “november”" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }}
      onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(hits.length - 1, i + 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(0, i - 1)); } else if (e.key === 'Enter') hits[i]?.run(); }} />
    <ul className="hits" ref={list}>{hits.map((x, k) => <li key={x.key}><button className={k === i ? 'on' : ''} onPointerMove={() => setAt(k)} onClick={x.run}>{x.pic}<span>{x.text}</span><small>{x.kind}</small></button></li>)}</ul>
    {!hits.length && <p className="muted">Nothing matches “{q}”.</p>}
  </Dialog>;
}
