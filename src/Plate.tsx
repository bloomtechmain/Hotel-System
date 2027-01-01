import type { RecipeLine } from '../shared/types';

const COLORS: [RegExp, string][] = [
  [/coffee/i, '#53301f'], [/tea\b/i, '#a35a23'], [/rice/i, '#f1e6c4'], [/chicken/i, '#e0a765'], [/mince/i, '#96482f'], [/sirloin|beef|steak/i, '#84352d'], [/bacon|ham|pork/i, '#d15f4c'], [/bass|fish|tuna/i, '#a9bcc4'], [/prawn|crab/i, '#f2805d'],
  [/egg/i, '#ffc21f'], [/butter/i, '#ffe07a'], [/milk/i, '#f2ede2'], [/cream/i, '#f6e8cb'], [/ched|cheese/i, '#f49d15'], [/spaghetti|pasta|noodle/i, '#ecc76f'], [/flour/i, '#e2d3b3'], [/sugar/i, '#fbf6ea'],
  [/oil/i, '#cfae2a'], [/soy/i, '#3d2318'], [/tomato/i, '#d3351f'], [/chocolate|cocoa/i, '#472719'], [/bun|bread|sourdough/i, '#c98846'], [/potato/i, '#e3bd58'], [/onion/i, '#c99fc0'], [/garlic/i, '#e9dcc4'],
  [/veg|carrot|bean/i, '#569a40'], [/salad|leaf|lettuce/i, '#78b945'], [/lemon|lime/i, '#f6dc34'], [/orange|juice/i, '#ff9417'],
];
const SPARE = ['#7ca6a0', '#b78b5e', '#c46f7c', '#8f9f4d', '#6d86ad'];
export const foodColor = (name: string) => COLORS.find(([r]) => r.test(name))?.[1] ?? SPARE[[...name].reduce((t, c) => t + c.charCodeAt(0), 0) % SPARE.length];

/** Rough grams for things counted in pieces, so an egg takes a sensible share of the plate. */
const PIECE: [RegExp, number][] = [[/egg/i, 55], [/bun/i, 70], [/slice/i, 45], [/lemon/i, 90], [/tea/i, 12]];
const grams = (l: RecipeLine) => (l.unit === 'pcs' ? l.qty * (PIECE.find(([r]) => r.test(l.name))?.[1] ?? 50) : l.qty);

/** A dish seen from above, drawn from its recipe. Slices are ingredients by weight; drinks are drawn as a cup. */
export function Plate({ lines, drink, hot, onHot, className = '' }: { lines: RecipeLine[]; drink?: boolean; hot?: number | null; onHot?: (id: number | null) => void; className?: string }) {
  const parts = lines.filter((l) => l.qty > 0).map((l) => ({ l, g: Math.max(grams(l), 0) }));
  const total = parts.reduce((t, p) => t + p.g, 0) || 1;
  const shares = parts.map((p) => Math.max(p.g / total, 0.018)), sum = shares.reduce((a, b) => a + b, 0);
  let from = 0;
  const arcs = parts.map((p, i) => { const s = (shares[i] / sum) * 100, a = { ...p, s, from }; from += s; return a; });
  const ev = (id: number) => onHot && { onPointerEnter: () => onHot(id), onPointerLeave: () => onHot(null) };
  const cls = (id: number) => (hot == null ? '' : hot === id ? 'hot' : 'dim');
  if (drink) {
    // Rings: the biggest part fills the cup, the rest sits on top like crema.
    const rings = [...arcs].sort((a, b) => b.s - a.s); let used = 0;
    return <svg className={`plate ${className}`} viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="58" className="rim" /><circle cx="60" cy="60" r="44" className="well" /><rect x="92" y="53" width="24" height="14" rx="7" className="handle" />
      <circle cx="60" cy="60" r="39" className="cup" /><g className="food">{rings.map((a) => { const r = 34 * Math.sqrt(Math.max(0, 1 - used / 100)); used += a.s; return <circle key={a.l.ingredient_id} cx="60" cy="60" r={r} fill={foodColor(a.l.name)} className={`ring ${cls(a.l.ingredient_id)}`} {...ev(a.l.ingredient_id)} />; })}</g></svg>;
  }
  return <svg className={`plate ${className}`} viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="58" className="rim" /><circle cx="60" cy="60" r="46" className="well" />
    <g className="food" transform="rotate(-90 60 60)">{arcs.map((a) => <circle key={a.l.ingredient_id} cx="60" cy="60" r="20.5" pathLength="100" className={`slice ${cls(a.l.ingredient_id)}`} stroke={foodColor(a.l.name)} strokeDasharray={`${a.s + 0.4} 100`} strokeDashoffset={-a.from} {...ev(a.l.ingredient_id)} />)}</g></svg>;
}
/** One shared filter that roughens the edges, so food looks served and not plotted. Mounted once by the app. */
export const FoodFilter = () => <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true"><filter id="served" filterUnits="userSpaceOnUse" x="0" y="0" width="120" height="120"><feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="2" seed="4" /><feDisplacementMap in="SourceGraphic" scale="7" xChannelSelector="R" yChannelSelector="G" /></filter></svg>;
export const isDrink = (category: string) => /drink|coffee|tea|juice|beverage/i.test(category);
