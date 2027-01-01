/** Three months of trading, played through the real purchase, FIFO and order code. */
import type { OrderType, Payment, Unit } from '../shared/types.ts';
import { adjustStock, createItem, day, onHand, placeOrder, postPurchase, reportPurchase, saveVersion, setPassword, stamp, versionLines } from './core.ts';
import type { DB } from './db.ts';

export const DEMO_PASSWORD = 'demo';

/** Turns the cost figures below into LKR cents per g, ml or piece (chicken 0.78 becomes LKR 1,170 a kg). */
const COST_SCALE = 150;
// name, unit, category, relative cost per unit, supplier, pack size
const ING: [string, Unit, string, number, string, number][] = [
  ['Chicken breast', 'g', 'Meat & fish', 0.78, 'Hillside Butchers', 1000], ['Beef mince', 'g', 'Meat & fish', 0.95, 'Hillside Butchers', 1000],
  ['Beef sirloin', 'g', 'Meat & fish', 2.1, 'Hillside Butchers', 1000], ['Bacon', 'g', 'Meat & fish', 1.1, 'Hillside Butchers', 500],
  ['Sea bass fillet', 'g', 'Meat & fish', 1.9, 'Quayside Fish Co.', 500], ['Prawns', 'g', 'Meat & fish', 1.65, 'Quayside Fish Co.', 500],
  ['Eggs', 'pcs', 'Dairy & eggs', 24, 'Valley Dairy', 30], ['Butter', 'g', 'Dairy & eggs', 0.9, 'Valley Dairy', 500],
  ['Milk', 'ml', 'Dairy & eggs', 0.12, 'Valley Dairy', 1000], ['Cream', 'ml', 'Dairy & eggs', 0.52, 'Valley Dairy', 1000],
  ['Cheddar', 'g', 'Dairy & eggs', 0.98, 'Valley Dairy', 500], ['Basmati rice', 'g', 'Dry goods', 0.24, 'Northgate Cash & Carry', 5000],
  ['Spaghetti', 'g', 'Dry goods', 0.21, 'Northgate Cash & Carry', 1000], ['Flour', 'g', 'Dry goods', 0.11, 'Northgate Cash & Carry', 5000],
  ['Sugar', 'g', 'Dry goods', 0.13, 'Northgate Cash & Carry', 1000], ['Cooking oil', 'ml', 'Dry goods', 0.29, 'Northgate Cash & Carry', 5000],
  ['Soy sauce', 'ml', 'Dry goods', 0.55, 'Northgate Cash & Carry', 1000], ['Tinned tomatoes', 'g', 'Dry goods', 0.23, 'Northgate Cash & Carry', 2000],
  ['Dark chocolate', 'g', 'Dry goods', 1.35, 'Northgate Cash & Carry', 1000], ['Burger bun', 'pcs', 'Bakery', 42, 'Miller Street Bakery', 12],
  ['Sourdough slice', 'pcs', 'Bakery', 28, 'Miller Street Bakery', 16], ['Potatoes', 'g', 'Produce', 0.14, 'Greenfield Produce', 5000],
  ['Onions', 'g', 'Produce', 0.13, 'Greenfield Produce', 2000], ['Garlic', 'g', 'Produce', 0.75, 'Greenfield Produce', 250],
  ['Mixed vegetables', 'g', 'Produce', 0.34, 'Greenfield Produce', 1000], ['Salad leaves', 'g', 'Produce', 0.92, 'Greenfield Produce', 500],
  ['Lemons', 'pcs', 'Produce', 32, 'Greenfield Produce', 12], ['Coffee beans', 'g', 'Drinks', 1.75, 'Corner Roasters', 1000],
  ['Tea bags', 'pcs', 'Drinks', 6, 'Corner Roasters', 80], ['Orange juice', 'ml', 'Drinks', 0.28, 'Valley Dairy', 1000],
];
// price is in whole rupees
type Dish = [name: string, category: string, price: number, weight: number, recipe: Record<string, number>];
const MENU: Record<1 | 2, Dish[]> = {
  1: [
    ['Full breakfast', 'Breakfast', 1250, 5, { Eggs: 2, Bacon: 90, 'Sourdough slice': 2, Butter: 15, 'Tinned tomatoes': 80, 'Cooking oil': 15 }],
    ['Eggs on toast', 'Breakfast', 790, 4, { Eggs: 2, 'Sourdough slice': 2, Butter: 15, Milk: 20 }],
    ['Chicken fried rice', 'Mains', 1450, 9, { 'Chicken breast': 180, 'Basmati rice': 160, Eggs: 1, 'Mixed vegetables': 80, 'Soy sauce': 20, 'Cooking oil': 25, Garlic: 6 }],
    ['Prawn fried rice', 'Mains', 1690, 6, { Prawns: 140, 'Basmati rice': 160, Eggs: 1, 'Mixed vegetables': 80, 'Soy sauce': 20, 'Cooking oil': 25, Garlic: 6 }],
    ['Pan-fried sea bass', 'Mains', 2350, 5, { 'Sea bass fillet': 200, Potatoes: 220, Butter: 25, Lemons: 0.5, 'Salad leaves': 40 }],
    ['Sirloin steak and chips', 'Mains', 2890, 5, { 'Beef sirloin': 250, Potatoes: 280, Butter: 20, 'Cooking oil': 40, 'Salad leaves': 30 }],
    ['Spaghetti bolognese', 'Mains', 1490, 6, { Spaghetti: 130, 'Beef mince': 150, 'Tinned tomatoes': 160, Onions: 50, Garlic: 5, 'Cooking oil': 15 }],
    ['Chicken salad', 'Lighter', 1190, 4, { 'Chicken breast': 130, 'Salad leaves': 90, Lemons: 0.25, 'Cooking oil': 15 }],
    ['Chocolate pudding', 'Desserts', 850, 5, { 'Dark chocolate': 60, Butter: 35, Sugar: 45, Eggs: 1, Flour: 35, Cream: 40 }],
    ['Lemon posset', 'Desserts', 720, 3, { Cream: 140, Sugar: 35, Lemons: 0.5 }],
    ['Flat white', 'Drinks', 420, 9, { 'Coffee beans': 18, Milk: 160 }], ['Pot of tea', 'Drinks', 350, 5, { 'Tea bags': 2, Milk: 40 }],
    ['Orange juice', 'Drinks', 390, 4, { 'Orange juice': 250 }],
  ],
  2: [
    ['Bacon roll', 'Breakfast', 590, 7, { Bacon: 80, 'Burger bun': 1, Butter: 10 }],
    ['Cheese omelette', 'Breakfast', 820, 4, { Eggs: 3, Cheddar: 50, Butter: 15, Milk: 20 }],
    ['House burger', 'Mains', 1290, 10, { 'Beef mince': 180, 'Burger bun': 1, Cheddar: 30, Onions: 25, 'Salad leaves': 15, Potatoes: 200, 'Cooking oil': 35 }],
    ['Chicken burger', 'Mains', 1190, 7, { 'Chicken breast': 160, 'Burger bun': 1, Flour: 25, 'Salad leaves': 15, Potatoes: 200, 'Cooking oil': 45 }],
    ['Chicken fried rice', 'Mains', 1150, 8, { 'Chicken breast': 140, 'Basmati rice': 180, Eggs: 1, 'Mixed vegetables': 70, 'Soy sauce': 20, 'Cooking oil': 25, Garlic: 4 }],
    ['Spaghetti bolognese', 'Mains', 1220, 5, { Spaghetti: 140, 'Beef mince': 120, 'Tinned tomatoes': 180, Onions: 50, Garlic: 5, 'Cooking oil': 15 }],
    ['Loaded chips', 'Lighter', 750, 6, { Potatoes: 320, Cheddar: 60, Bacon: 40, 'Cooking oil': 45 }],
    ['Pancakes', 'Desserts', 690, 4, { Flour: 90, Milk: 140, Eggs: 1, Butter: 20, Sugar: 25 }],
    ['Coffee', 'Drinks', 320, 11, { 'Coffee beans': 16, Milk: 60 }], ['Tea', 'Drinks', 260, 5, { 'Tea bags': 1, Milk: 30 }],
    ['Orange juice', 'Drinks', 340, 4, { 'Orange juice': 250 }],
  ],
};
// months back, day of month, hotel, dish, new price in rupees, ingredient changes, note
const CHANGES: [number, number, 1 | 2, string, number, Record<string, number>, string][] = [
  [2, 18, 1, 'Flat white', 450, {}, 'Coffee price rise'],
  [1, 5, 1, 'Chicken fried rice', 1450, { 'Chicken breast': 160, 'Mixed vegetables': 100 }, 'Less chicken, more vegetables'],
  [1, 14, 2, 'House burger', 1390, { 'Beef mince': 200, Cheddar: 40 }, 'Bigger patty, price up'],
  [1, 22, 1, 'Sirloin steak and chips', 3050, { 'Beef sirloin': 225 }, 'Supplier now cuts at 225 g'],
  [0, 3, 2, 'Chicken fried rice', 1190, { 'Basmati rice': 160 }, 'Too much rice coming back on plates'],
  [0, 9, 1, 'Chicken fried rice', 1520, { 'Chicken breast': 170 }, 'Portion size complaints'],
];

function rng(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Structure only: group, two hotels, three logins. */
export function seedBase(db: DB) {
  db.run(`INSERT INTO settings VALUES (1, 'Lakeside & Station Hotels', 'LKR')`);
  const h = 'INSERT INTO hotels VALUES (?,?,?,?,?,?,?,?,?,?,?)';
  db.run(h, 1, 'Lakeside Hotel', 'LKS', '4 Shore Road', '555 0141', 'Priya Nair', 8, 10, 18, 32, 'Thank you for dining with us.');
  db.run(h, 2, 'Station Hotel', 'STN', '27 Platform Street', '555 0178', 'Tom Becker', 8, 5, 12, 24, 'Safe travels. See you next time.');
  for (const [u, role, hid] of [['hub', 'hub', null], ['lakeside', 'hotel', 1], ['station', 'hotel', 2]] as const) {
    db.run(`INSERT INTO users VALUES (?,?,?,'','')`, u, role, hid);
    setPassword(db, u, DEMO_PASSWORD);
  }
}

export function seedDemo(db: DB, now = new Date()) {
  const rand = rng(20417);
  const at = (d: string, min: number) => `${d} ${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.floor(min % 60)).padStart(2, '0')}:${String(Math.floor(rand() * 60)).padStart(2, '0')}`;
  const nowTs = stamp(now), today = day(now);
  const first = new Date(now.getFullYear(), now.getMonth() - 2, 1, 12);
  const firstTs = `${day(first)} 05:00:00`;
  const ing = new Map(ING.map((i) => [i[0], { id: db.run('INSERT INTO ingredients (name, unit, category) VALUES (?,?,?)', i[0], i[1], i[2]), cost: i[3] * COST_SCALE, supplier: i[4], pack: i[5] }]));
  const byId = new Map([...ing.values()].map((i) => [i.id, i]));
  const items = new Map<string, number>();
  const perDay = { 1: 23, 2: 19 };

  const daily: Record<1 | 2, Map<number, number>> = { 1: new Map(), 2: new Map() };
  for (const h of [1, 2] as const) {
    const w = MENU[h].reduce((t, d) => t + d[3], 0);
    for (const [name, category, price, weight, recipe] of MENU[h]) {
      const lines = Object.entries(recipe).map(([n, qty]) => ({ ingredient_id: ing.get(n)!.id, qty }));
      items.set(`${h}|${name}`, createItem(db, { hotel_id: h, name, category, price: price * 100, lines, note: 'Opening menu' }, 'hub', firstTs));
      for (const l of lines) daily[h].set(l.ingredient_id, (daily[h].get(l.ingredient_id) ?? 0) + (l.qty * weight / w) * perDay[h] * 2.9);
    }
    for (const [id, use] of daily[h]) {
      const step = byId.get(id)!.pack / 2;
      db.run('UPDATE stock_levels SET reorder_level = ? WHERE hotel_id = ? AND ingredient_id = ?', Math.max(step, Math.round((use * 2) / step) * step), h, id);
    }
  }
  const user = { 1: 'lakeside', 2: 'station' };
  let invoice = 4100;
  const buy = (h: 1 | 2, ids: number[], d: string, factor: number, daysOfStock: number, ts: string) =>
    [...Map.groupBy(ids, (id) => byId.get(id)!.supplier)].map(([supplier, group]) => reportPurchase(db, h, {
      supplier, bought_on: d, invoice_no: `INV-${invoice++}`,
      lines: group.map((id) => {
        const i = byId.get(id)!;
        const qty = Math.ceil((daily[h].get(id)! * daysOfStock) / i.pack) * i.pack;
        return { ingredient_id: id, qty, cost: Math.round(qty * i.cost * factor * (0.96 + rand() * 0.08)) };
      }),
    }, user[h], ts));

  const totalDays = Math.round((new Date(`${today}T12:00:00`).getTime() - first.getTime()) / 864e5);
  for (let n = 0; n <= totalDays; n++) {
    const date = new Date(first); date.setDate(first.getDate() + n);
    const d = day(date), weekend = [0, 5, 6].includes(date.getDay());
    for (const [back, dom, h, dish, price, diff, note] of CHANGES) {
      const when = `${day(new Date(now.getFullYear(), now.getMonth() - back, dom))} 05:30:00`;
      if (when.slice(0, 10) !== d || when > nowTs) continue;
      const id = items.get(`${h}|${dish}`)!;
      const cur = db.get<{ id: number }>('SELECT id FROM recipe_versions WHERE item_id = ? ORDER BY version DESC LIMIT 1', id)!;
      const change = new Map(Object.entries(diff).map(([k, v]) => [ing.get(k)!.id, v]));
      saveVersion(db, id, { price: price * 100, note, lines: versionLines(db, cur.id).map((l) => ({ ingredient_id: l.ingredient_id, qty: change.get(l.ingredient_id) ?? l.qty })) }, 'hub', when);
    }
    for (const h of [1, 2] as const) {
      const inflation = 1 + (n / 92) * 0.09;
      const low = [...daily[h].keys()].filter((id) => onHand(db, h, id) < daily[h].get(id)! * 2.6);
      // The last two days are left un-restocked so the demo opens with real decisions waiting.
      if (low.length && (n === 0 || n < totalDays - 1) && at(d, 400) < nowTs)
        for (const id of buy(h, low, d, inflation, n === 0 ? 7 + rand() * 6 : 8, at(d, 370))) postPurchase(db, id, 'hub', {}, at(d, 400));

      const count = Math.round(perDay[h] * (weekend ? 1.3 : 0.9) * (0.85 + rand() * 0.3));
      const times = Array.from({ length: count }, () => { const r = rand(); return r < 0.2 ? 435 + rand() * 170 : r < 0.55 ? 700 + rand() * 165 : 1070 + rand() * 220; }).sort((a, b) => a - b);
      for (const t of times) {
        const ts = at(d, t);
        if (ts >= nowTs) break;
        const morning = t < 620;
        const pool = MENU[h].filter((m) => (morning ? ['Breakfast', 'Drinks'].includes(m[1]) : m[1] !== 'Breakfast'));
        const weight = pool.reduce((s, m) => s + m[3], 0);
        const cart = new Map<number, number>();
        for (let k = 1 + Math.floor(rand() * 3); k > 0; k--) {
          let r = rand() * weight;
          const m = pool.find((x) => (r -= x[3]) <= 0) ?? pool[0];
          const id = items.get(`${h}|${m[0]}`)!;
          cart.set(id, (cart.get(id) ?? 0) + (rand() < 0.35 ? 2 : 1));
        }
        const r = rand();
        const type: OrderType = r < 0.66 ? 'table' : r < 0.86 ? 'room' : 'takeaway';
        const payment: Payment = type === 'room' ? 'room' : rand() < 0.68 ? 'card' : 'cash';
        const place = type === 'table' ? String(1 + Math.floor(rand() * (h === 1 ? 18 : 12))) : type === 'room' ? String(101 + Math.floor(rand() * (h === 1 ? 32 : 24))) : '';
        const lines = [...cart].map(([item_id, qty]) => ({ item_id, qty, version_id: db.get<{ id: number }>('SELECT id FROM recipe_versions WHERE item_id = ? ORDER BY version DESC LIMIT 1', item_id)!.id }));
        try { placeOrder(db, h, { type, place, payment, lines }, user[h], ts); } catch { /* out of stock that evening */ }
      }
      if (n % 9 === 4 && at(d, 1330) < nowTs) {
        const perishable = ['Salad leaves', 'Milk', 'Mixed vegetables', 'Cream'].map((x) => ing.get(x)!.id).filter((id) => daily[h].has(id) && onHand(db, h, id) > 400);
        const id = perishable[Math.floor(rand() * perishable.length)];
        if (id) adjustStock(db, { hotelId: h, ingredientId: id, counted: onHand(db, h, id) - 100 - Math.round(rand() * 6) * 50, reason: 'Spoiled, thrown away', ts: at(d, 1325) });
      }
    }
  }
  // Notices waiting for the hub right now.
  for (const h of [1, 2] as const) {
    const low = [...daily[h].keys()].filter((id) => onHand(db, h, id) < daily[h].get(id)! * 2.6);
    const groups = [...Map.groupBy(low, (id) => byId.get(id)!.supplier).values()].sort((a, b) => b.length - a.length).slice(0, h === 1 ? 2 : 1);
    for (const g of groups) buy(h, g, today, 1.09, 8, nowTs);
  }
}

/** Batch the whole seed into one transaction: placeOrder etc. open their own, so nest with savepoints. */
export function seedFast(db: DB, fn: () => void) {
  const tx = db.tx.bind(db);
  tx(() => {
    db.tx = (inner) => {
      db.raw.exec('SAVEPOINT s');
      try { const r = inner(); db.raw.exec('RELEASE s'); return r; }
      catch (e) { db.raw.exec('ROLLBACK TO s; RELEASE s'); throw e; }
    };
    try { fn(); } finally { db.tx = tx; }
  });
}
