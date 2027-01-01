/** Business rules: purchases, FIFO stock, recipe versions, orders. No HTTP in here. */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Batch, CostMethod, Hotel, HotelId, Ingredient, MenuItem, OrderType, Payment, Purchase, PurchaseLine, RecipeLine, RecipeVersion, StockRow } from '../shared/types.ts';
import type { DB } from './db.ts';

export class AppError extends Error {
  constructor(message: string, readonly status: 400 | 401 | 403 | 404 | 409 = 400) { super(message); }
}
const fail = (m: string, s?: 400 | 401 | 403 | 404 | 409): never => { throw new AppError(m, s); };

const p2 = (n: number) => String(n).padStart(2, '0');
export const day = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const stamp = (d = new Date()) => `${day(d)} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
const r6 = (n: number) => Math.round(n * 1e6) / 1e6;

// ---- passwords
export function setPassword(db: DB, username: string, password: string) {
  const salt = randomBytes(16).toString('hex');
  db.run('UPDATE users SET salt = ?, hash = ? WHERE username = ?', salt, scryptSync(password, salt, 32).toString('hex'), username);
}
export function checkPassword(password: string, salt: string, hash: string) {
  return timingSafeEqual(scryptSync(password, salt, 32), Buffer.from(hash, 'hex'));
}

// ---- hotels
export const hotels = (db: DB) => db.all<Hotel>('SELECT * FROM hotels ORDER BY id');
const hotel = (db: DB, id: number) => db.get<Hotel>('SELECT * FROM hotels WHERE id = ?', id) ?? fail('Hotel not found', 404);

// ---- stock
export const onHand = (db: DB, hotelId: number, ingredientId: number) =>
  r6(db.get<{ q: number | null }>('SELECT SUM(qty_left) q FROM batches WHERE hotel_id = ? AND ingredient_id = ? AND qty_left > 0', hotelId, ingredientId)?.q ?? 0);

const isAverage = (db: DB, ingredientId: number) => db.get<{ method: CostMethod }>('SELECT method FROM ingredients WHERE id = ?', ingredientId)?.method === 'average';
/** Weighted average items carry one cost: whenever stock comes in, every open batch is set to the new average.
 *  Batches still empty oldest first, and what was paid stays on the purchase and the 'in' movement. */
function settleAverage(db: DB, hotelId: number, ingredientId: number) {
  if (!isAverage(db, ingredientId)) return;
  const s = db.get<{ q: number | null; v: number }>('SELECT SUM(qty_left) q, SUM(qty_left * unit_cost) v FROM batches WHERE hotel_id = ? AND ingredient_id = ? AND qty_left > 0', hotelId, ingredientId)!;
  if (s.q) db.run('UPDATE batches SET unit_cost = ? WHERE hotel_id = ? AND ingredient_id = ? AND qty_left > 0', s.v / s.q, hotelId, ingredientId);
}

function addBatch(db: DB, b: { hotelId: number; ingredientId: number; purchaseId: number | null; receivedOn: string; qty: number; unitCost: number; kind: 'in' | 'adjust'; reason?: string; ts: string }) {
  const id = db.run('INSERT INTO batches (hotel_id, ingredient_id, purchase_id, received_on, qty_in, qty_left, unit_cost) VALUES (?,?,?,?,?,?,?)',
    b.hotelId, b.ingredientId, b.purchaseId, b.receivedOn, b.qty, b.qty, b.unitCost);
  db.run('INSERT INTO movements (batch_id, hotel_id, ingredient_id, kind, qty, unit_cost, reason, ts) VALUES (?,?,?,?,?,?,?,?)',
    id, b.hotelId, b.ingredientId, b.kind, b.qty, b.unitCost, b.reason ?? '', b.ts);
  db.run('INSERT OR IGNORE INTO stock_levels (hotel_id, ingredient_id) VALUES (?,?)', b.hotelId, b.ingredientId);
  settleAverage(db, b.hotelId, b.ingredientId);
}

/** Take `qty` from the oldest batches first, or from one chosen batch. Returns the exact cost of what was taken, in cents. */
function consumeFifo(db: DB, a: { hotelId: number; ingredientId: number; qty: number; kind: 'sale' | 'adjust'; batchId?: number | null; orderId?: number; reason?: string; ts: string }) {
  let need = r6(a.qty), cost = 0;
  const open = db.all<{ id: number; qty_left: number; unit_cost: number }>(
    'SELECT id, qty_left, unit_cost FROM batches WHERE hotel_id = ? AND ingredient_id = ? AND qty_left > 0 AND id = COALESCE(?, id) ORDER BY received_on, id', a.hotelId, a.ingredientId, a.batchId ?? null);
  for (const b of open) {
    if (need <= 0) break;
    const take = Math.min(need, b.qty_left);
    db.run('UPDATE batches SET qty_left = ? WHERE id = ?', r6(b.qty_left - take), b.id);
    db.run('INSERT INTO movements (batch_id, hotel_id, ingredient_id, kind, qty, unit_cost, order_id, reason, ts) VALUES (?,?,?,?,?,?,?,?,?)',
      b.id, a.hotelId, a.ingredientId, a.kind, -take, b.unit_cost, a.orderId ?? null, a.reason ?? '', a.ts);
    cost += take * b.unit_cost;
    need = r6(need - take);
  }
  if (need > 0) fail('Not enough stock', 409);
  return cost;
}

/** A batch that still has stock, checked to belong to this hotel and item. */
const openBatch = (db: DB, a: { hotelId: number; ingredientId: number }, batchId: number) =>
  db.get<{ id: number; qty_left: number; unit_cost: number }>('SELECT id, qty_left, unit_cost FROM batches WHERE id = ? AND hotel_id = ? AND ingredient_id = ? AND qty_left > 0', batchId, a.hotelId, a.ingredientId)
    ?? fail('That batch has no stock left. Close this and choose again', 409);

/** Without `batchId` a shortage comes off the oldest batches and a surplus becomes a new batch. */
export function adjustStock(db: DB, a: { hotelId: number; ingredientId: number; counted: number; reason: string; batchId?: number | null; ts?: string }) {
  if (!a.reason.trim()) fail('Give a reason for the adjustment');
  if (!(a.counted >= 0)) fail('The counted quantity cannot be negative');
  const ts = a.ts ?? stamp();
  return db.tx(() => {
    hotel(db, a.hotelId);
    const diff = r6(a.counted - onHand(db, a.hotelId, a.ingredientId));
    if (diff === 0) fail('The count matches the current stock, so there is nothing to change');
    const b = a.batchId == null ? null : openBatch(db, a, a.batchId);
    if (b && diff < 0 && b.qty_left < -diff) fail('That batch does not have enough left. Choose another batch, or oldest first');
    if (b && diff > 0) {
      db.run('UPDATE batches SET qty_left = ROUND(qty_left + ?, 6), qty_in = MAX(qty_in, ROUND(qty_left + ?, 6)) WHERE id = ?', diff, diff, b.id);
      db.run(`INSERT INTO movements (batch_id, hotel_id, ingredient_id, kind, qty, unit_cost, reason, ts) VALUES (?,?,?,'adjust',?,?,?,?)`, b.id, a.hotelId, a.ingredientId, diff, b.unit_cost, a.reason, ts);
    } else if (diff < 0) consumeFifo(db, { ...a, qty: -diff, kind: 'adjust', ts });
    else {
      const last = db.get<{ unit_cost: number }>('SELECT unit_cost FROM batches WHERE hotel_id = ? AND ingredient_id = ? ORDER BY (? AND qty_left > 0) DESC, received_on DESC, id DESC LIMIT 1', a.hotelId, a.ingredientId, isAverage(db, a.ingredientId) ? 1 : 0); // average items: the current average, if any is left
      if (!last) fail('This hotel has never stocked this ingredient. Record a purchase instead');
      addBatch(db, { ...a, purchaseId: null, receivedOn: ts.slice(0, 10), qty: diff, unitCost: last!.unit_cost, kind: 'adjust', ts });
    }
  });
}

/** Corrects what the stock on hand cost, in cents per g, ml or piece: one batch, or all of them without `batchId`.
 *  Sales already made keep the cost they were saved with. Weighted average items have a single cost, so all batches change. */
export function setBatchPrice(db: DB, a: { hotelId: number; ingredientId: number; batchId?: number | null; unitCost: number; ts?: string }) {
  if (!(Number.isFinite(a.unitCost) && a.unitCost >= 0)) fail('Enter a price of zero or more');
  const ts = a.ts ?? stamp();
  return db.tx(() => {
    hotel(db, a.hotelId);
    const one = a.batchId == null || isAverage(db, a.ingredientId) ? null : openBatch(db, a, a.batchId);
    const batches = one ? [one] : db.all<{ id: number; unit_cost: number }>('SELECT id, unit_cost FROM batches WHERE hotel_id = ? AND ingredient_id = ? AND qty_left > 0', a.hotelId, a.ingredientId);
    if (!batches.length) fail('There is no stock to price', 409);
    for (const b of batches) {
      db.run('UPDATE batches SET unit_cost = ? WHERE id = ?', a.unitCost, b.id);
      // Moves no stock. It is there as a record of the change.
      db.run(`INSERT INTO movements (batch_id, hotel_id, ingredient_id, kind, qty, unit_cost, reason, ts) VALUES (?,?,?,'adjust',0,?,?,?)`, b.id, a.hotelId, a.ingredientId, a.unitCost, `Price changed from ${b.unit_cost}`, ts);
    }
  });
}

export interface StockItemInput { name: string; unit: string; category: string; method?: CostMethod; hotels: { hotel_id: number; qty: number; cost: number; reorder_level: number }[] }

/** Puts an item on the stock list of one or both hotels, with any stock they already hold. `cost` is for the whole quantity, in cents.
 *  The opening batch is an 'in' movement without a purchase. An ingredient that exists but is not stocked at the hotel yet is reused. */
export function addStockItem(db: DB, input: StockItemInput, ts = stamp()) {
  const name = String(input.name ?? '').trim(), category = String(input.category ?? '').trim();
  if (!name || !category || !['g', 'ml', 'pcs'].includes(input.unit)) fail('Enter a name, unit and category');
  if (input.method !== undefined && !['fifo', 'average'].includes(input.method)) fail('Choose FIFO or weighted average');
  if (!Array.isArray(input.hotels) || !input.hotels.length) fail('Choose a hotel');
  return db.tx(() => {
    const known = db.get<Ingredient>('SELECT * FROM ingredients WHERE name = ?', name);
    if (known && known.unit !== input.unit) fail(`${known.name} already exists with a different unit`, 409);
    const id = known?.id ?? db.run('INSERT INTO ingredients (name, unit, category, method) VALUES (?,?,?,?)', name, input.unit, category, input.method ?? 'fifo');
    if (known && input.method && input.method !== known.method) {
      if (db.get('SELECT 1 FROM batches WHERE ingredient_id = ?', id)) fail(`${known.name} is already costed the other way`, 409);
      db.run('UPDATE ingredients SET method = ? WHERE id = ?', input.method, id);
    }
    for (const l of input.hotels) {
      const h = hotel(db, l.hotel_id);
      // A recipe lists its ingredients at zero, so a listed item can still get its initial stock until the first batch arrives.
      const listed = db.get('SELECT 1 FROM stock_levels WHERE hotel_id = ? AND ingredient_id = ?', h.id, id);
      if (listed && (l.qty === 0 || db.get('SELECT 1 FROM batches WHERE hotel_id = ? AND ingredient_id = ?', h.id, id))) fail(`${h.name} already has ${known?.name ?? name} on its stock list`, 409);
      if (!(Number.isFinite(l.qty) && l.qty >= 0)) fail('The initial stock must be zero or more');
      if (!(Number.isFinite(l.reorder_level) && l.reorder_level >= 0)) fail('The reorder level must be zero or more');
      if (l.qty > 0 && !(Number.isInteger(l.cost) && l.cost >= 0)) fail('Enter the cost of the initial stock');
      db.run('INSERT INTO stock_levels (hotel_id, ingredient_id, reorder_level) VALUES (?,?,?) ON CONFLICT DO UPDATE SET reorder_level = excluded.reorder_level', h.id, id, l.reorder_level);
      if (l.qty > 0) addBatch(db, { hotelId: h.id, ingredientId: id, purchaseId: null, receivedOn: ts.slice(0, 10), qty: l.qty, unitCost: l.cost / l.qty, kind: 'in', reason: 'Initial stock', ts });
    }
    return id;
  });
}

export function stock(db: DB, hotelIds: number[], withCost: boolean): StockRow[] {
  return hotelIds.flatMap((h) => {
    const batches = db.all<Batch & { ingredient_id: number; unit_cost: number }>(
      `SELECT b.id, b.ingredient_id, b.received_on, b.qty_in, b.qty_left, b.unit_cost, COALESCE(p.invoice_no, '') invoice_no, COALESCE(p.supplier, CASE WHEN EXISTS (SELECT 1 FROM movements m WHERE m.hotel_id = b.hotel_id AND m.ingredient_id = b.ingredient_id AND m.batch_id = b.id AND m.kind = 'in')
         THEN 'Initial stock' ELSE 'Count correction' END) supplier
       FROM batches b LEFT JOIN purchases p ON p.id = b.purchase_id WHERE b.hotel_id = ? AND b.qty_left > 0 ORDER BY b.received_on, b.id`, h);
    const by = Map.groupBy(batches, (b) => b.ingredient_id);
    return db.all<Ingredient & { reorder_level: number }>(
      `SELECT i.*, s.reorder_level FROM stock_levels s JOIN ingredients i ON i.id = s.ingredient_id WHERE s.hotel_id = ? ORDER BY i.category, i.name`, h)
      .map((i): StockRow => {
        const own = by.get(i.id) ?? [];
        return {
          ...i, hotel_id: h as HotelId, on_hand: r6(own.reduce((t, b) => t + b.qty_left, 0)),
          batches: own.map(({ ingredient_id: _, unit_cost, ...b }) => (withCost ? { ...b, unit_cost } : b)),
          ...(withCost && { value: own.reduce((t, b) => t + b.qty_left * b.unit_cost, 0) }),
        };
      });
  });
}

// ---- purchases: the hotel buys and reports, the hub posts it into stock
export interface PurchaseInput { supplier: string; invoice_no?: string; bought_on: string; note?: string; lines: { ingredient_id: number; qty: number; cost: number }[] }

function checkPurchaseLines(db: DB, lines: PurchaseInput['lines']) {
  if (!Array.isArray(lines) || !lines.length) fail('Add at least one item');
  if (new Set(lines.map((l) => l.ingredient_id)).size !== lines.length) fail('Each ingredient can appear once per purchase');
  for (const l of lines) {
    if (!db.get('SELECT 1 FROM ingredients WHERE id = ?', l.ingredient_id)) fail('Unknown ingredient');
    if (!(Number.isFinite(l.qty) && l.qty > 0)) fail('Quantities must be above zero');
    if (!(Number.isInteger(l.cost) && l.cost >= 0)) fail('Enter the cost of every item');
  }
}

export function reportPurchase(db: DB, hotelId: number, input: PurchaseInput, user: string, ts = stamp()) {
  if (!input.supplier?.trim()) fail('Enter the supplier');
  if (!/^\d{4}-\d\d-\d\d$/.test(input.bought_on ?? '')) fail('Enter the purchase date');
  if (input.bought_on > ts.slice(0, 10)) fail('The purchase date is in the future');
  return db.tx(() => {
    hotel(db, hotelId);
    checkPurchaseLines(db, input.lines);
    const id = db.run(`INSERT INTO purchases (hotel_id, supplier, invoice_no, bought_on, note, status, created_at, created_by) VALUES (?,?,?,?,?,'pending',?,?)`,
      hotelId, input.supplier.trim(), input.invoice_no?.trim() ?? '', input.bought_on, input.note?.trim() ?? '', ts, user);
    for (const l of input.lines) db.run('INSERT INTO purchase_lines VALUES (?,?,?,?,?)', id, l.ingredient_id, l.qty, l.qty, l.cost);
    return id;
  });
}

const pendingPurchase = (db: DB, id: number) => {
  const p = db.get<Purchase>('SELECT * FROM purchases WHERE id = ?', id) ?? fail('Purchase not found', 404);
  if (p.status !== 'pending') fail(`This purchase was already ${p.status}`, 409);
  return p;
};

/** `lines` lets the hub correct what the hotel reported; the reported quantity is kept alongside. */
export function postPurchase(db: DB, id: number, user: string, opts: { lines?: PurchaseInput['lines']; note?: string } = {}, ts = stamp()) {
  return db.tx(() => {
    const p = pendingPurchase(db, id);
    if (opts.lines) {
      checkPurchaseLines(db, opts.lines);
      for (const l of opts.lines) db.run('UPDATE purchase_lines SET qty = ?, cost = ? WHERE purchase_id = ? AND ingredient_id = ?', l.qty, l.cost, id, l.ingredient_id);
    }
    // Batches age by purchase date, but the stock movement is dated when the hub posts it,
    // so a late notice never alters a month that has already been reported.
    for (const l of db.all<{ ingredient_id: number; qty: number; cost: number }>('SELECT * FROM purchase_lines WHERE purchase_id = ?', id))
      addBatch(db, { hotelId: p.hotel_id, ingredientId: l.ingredient_id, purchaseId: id, receivedOn: p.bought_on, qty: l.qty, unitCost: l.cost / l.qty, kind: 'in', ts });
    db.run(`UPDATE purchases SET status = 'posted', decided_at = ?, decided_by = ?, hub_note = ? WHERE id = ?`, ts, user, opts.note?.trim() ?? '', id);
    return p.hotel_id;
  });
}

export function rejectPurchase(db: DB, id: number, user: string, reason: string, ts = stamp()) {
  if (!reason?.trim()) fail('Tell the hotel why it was sent back');
  const p = pendingPurchase(db, id);
  db.run(`UPDATE purchases SET status = 'rejected', decided_at = ?, decided_by = ?, hub_note = ? WHERE id = ?`, ts, user, reason.trim(), id);
  return p.hotel_id;
}

export function purchases(db: DB, hotelIds: number[], f: { status?: string; from?: string; to?: string } = {}): Purchase[] {
  const rows = db.all<Purchase>(
    `SELECT p.*, (SELECT SUM(cost) FROM purchase_lines WHERE purchase_id = p.id) total FROM purchases p
     WHERE hotel_id IN (?, ?) AND (? = '' OR status = ?) AND bought_on >= ? AND bought_on <= ?
     ORDER BY status = 'pending' DESC, created_at DESC, id DESC LIMIT 400`,
    hotelIds[0], hotelIds[1] ?? hotelIds[0], f.status ?? '', f.status ?? '', f.from ?? '0', f.to ?? '9');
  return rows.map((p) => ({
    ...p, lines: db.all<PurchaseLine>('SELECT l.ingredient_id, i.name, i.unit, l.qty, l.qty_reported, l.cost FROM purchase_lines l JOIN ingredients i ON i.id = l.ingredient_id WHERE l.purchase_id = ? ORDER BY i.name', p.id),
  }));
}

// ---- menu and recipe versions
export const versionLines = (db: DB, versionId: number) =>
  db.all<RecipeLine>('SELECT l.ingredient_id, i.name, i.unit, l.qty FROM recipe_lines l JOIN ingredients i ON i.id = l.ingredient_id WHERE l.version_id = ? ORDER BY l.rowid', versionId);

export interface VersionInput { price: number; note?: string; lines: { ingredient_id: number; qty: number }[] }

function insertVersion(db: DB, itemId: number, v: VersionInput, user: string, ts: string) {
  if (!(Number.isInteger(v.price) && v.price > 0)) fail('Enter a selling price');
  if (!Array.isArray(v.lines) || !v.lines.length) fail('A recipe needs at least one ingredient');
  if (new Set(v.lines.map((l) => l.ingredient_id)).size !== v.lines.length) fail('Each ingredient can appear once per recipe');
  const item = db.get<{ hotel_id: number }>('SELECT hotel_id FROM menu_items WHERE id = ?', itemId) ?? fail('Menu item not found', 404);
  const n = (db.get<{ v: number | null }>('SELECT MAX(version) v FROM recipe_versions WHERE item_id = ?', itemId)?.v ?? 0) + 1;
  const id = db.run('INSERT INTO recipe_versions (item_id, version, price, note, created_by, effective_from) VALUES (?,?,?,?,?,?)', itemId, n, v.price, v.note?.trim() ?? '', user, ts);
  for (const l of v.lines) {
    if (!(Number.isFinite(l.qty) && l.qty > 0)) fail('Every ingredient needs a quantity above zero');
    if (!db.get('SELECT 1 FROM ingredients WHERE id = ?', l.ingredient_id)) fail('Unknown ingredient');
    db.run('INSERT INTO recipe_lines VALUES (?,?,?)', id, l.ingredient_id, l.qty);
    db.run('INSERT OR IGNORE INTO stock_levels (hotel_id, ingredient_id) VALUES (?,?)', item.hotel_id, l.ingredient_id);
  }
  return id;
}

export function createItem(db: DB, i: VersionInput & { hotel_id: number; name: string; category: string }, user: string, ts = stamp()) {
  if (!i.name?.trim() || !i.category?.trim()) fail('Enter a name and a category');
  return db.tx(() => {
    hotel(db, i.hotel_id);
    if (db.get('SELECT 1 FROM menu_items WHERE hotel_id = ? AND name = ? COLLATE NOCASE', i.hotel_id, i.name.trim())) fail('This hotel already has a dish with that name', 409);
    const id = db.run('INSERT INTO menu_items (hotel_id, name, category) VALUES (?,?,?)', i.hotel_id, i.name.trim(), i.category.trim());
    insertVersion(db, id, { ...i, note: i.note || 'First version' }, user, ts);
    return id;
  });
}

/** A recipe or price change never edits the old version. It adds a new one that applies from now on. */
export function saveVersion(db: DB, itemId: number, v: VersionInput, user: string, ts = stamp()) {
  return db.tx(() => {
    const cur = db.get<{ id: number; price: number }>('SELECT id, price FROM recipe_versions WHERE item_id = ? ORDER BY version DESC LIMIT 1', itemId) ?? fail('Menu item not found', 404);
    const key = (ls: { ingredient_id: number; qty: number }[]) => ls.map((l) => `${l.ingredient_id}:${l.qty}`).sort().join();
    if (cur.price === v.price && key(versionLines(db, cur.id)) === key(v.lines ?? [])) fail('Nothing changed, so no new version was saved');
    return insertVersion(db, itemId, v, user, ts);
  });
}

/** What one portion would cost right now, drawing from the oldest batches. */
function portionCost(lines: RecipeLine[], stockBy: Map<number, StockRow>, lastCost: Map<number, number>) {
  return lines.reduce((sum, l) => {
    let need = l.qty, c = 0;
    for (const b of stockBy.get(l.ingredient_id)?.batches ?? []) {
      const t = Math.min(need, b.qty_left);
      c += t * b.unit_cost!; need -= t;
      if (need <= 0) break;
    }
    return sum + c + need * (lastCost.get(l.ingredient_id) ?? 0);
  }, 0);
}
const lastCosts = (db: DB, h: number) => new Map(db.all<{ ingredient_id: number; unit_cost: number }>(
  'SELECT ingredient_id, unit_cost FROM batches WHERE hotel_id = ? ORDER BY received_on, id', h).map((r) => [r.ingredient_id, r.unit_cost]));

export function menu(db: DB, hotelIds: number[], withCost: boolean): MenuItem[] {
  return hotelIds.flatMap((h) => {
    const stockBy = new Map(stock(db, [h], true).map((s) => [s.id, s]));
    const last = withCost ? lastCosts(db, h) : new Map<number, number>();
    return db.all<Omit<MenuItem, 'lines' | 'portions'>>(
      `SELECT m.*, v.id version_id, v.version, v.price, v.effective_from FROM menu_items m
       JOIN recipe_versions v ON v.item_id = m.id AND v.version = (SELECT MAX(version) FROM recipe_versions WHERE item_id = m.id)
       WHERE m.hotel_id = ? ORDER BY m.id`, h).map((m) => {
      const lines = versionLines(db, m.version_id);
      const portions = Math.min(...lines.map((l) => Math.floor(r6((stockBy.get(l.ingredient_id)?.on_hand ?? 0) / l.qty))));
      return { ...m, lines, portions, ...(withCost && { cost: portionCost(lines, stockBy, last) }) };
    });
  });
}

export function history(db: DB, itemId: number, withCost: boolean): RecipeVersion[] {
  const vs = db.all<Omit<RecipeVersion, 'lines' | 'effective_to'>>('SELECT id, version, price, note, created_by, effective_from FROM recipe_versions WHERE item_id = ? ORDER BY version DESC', itemId);
  return vs.map((v, i) => ({
    ...v, effective_to: vs[i - 1]?.effective_from ?? null, lines: versionLines(db, v.id),
    ...(withCost && db.get<{ sold: number; revenue: number; cogs: number }>(
      `SELECT COALESCE(SUM(l.qty),0) sold, COALESCE(SUM(l.qty * l.unit_price),0) revenue, COALESCE(SUM(l.cogs),0) cogs
       FROM order_lines l JOIN orders o ON o.id = l.order_id WHERE l.version_id = ? AND o.status = 'paid'`, v.id)),
  }));
}

// ---- orders
/** The cashier can leave out the service charge or the tax. Both are added unless `service` or `tax` is false. */
export interface OrderInput { type: OrderType; place?: string; payment: Payment; service?: boolean; tax?: boolean; lines: { item_id: number; version_id: number; qty: number }[] }

export function placeOrder(db: DB, hotelId: number, input: OrderInput, user: string, ts = stamp()) {
  if (!['table', 'room', 'takeaway'].includes(input.type) || !['cash', 'card', 'room'].includes(input.payment)) fail('Invalid order');
  if (input.payment === 'room' && input.type !== 'room') fail('Only room orders can be charged to a room');
  const place = input.type === 'takeaway' ? '' : String(input.place ?? '').trim();
  if (input.type !== 'takeaway' && !place) fail(`Choose a ${input.type} number`);
  if (!Array.isArray(input.lines) || !input.lines.length) fail('The order is empty');
  if (new Set(input.lines.map((l) => l.item_id)).size !== input.lines.length) fail('Invalid order');

  return db.tx(() => {
    const h = hotel(db, hotelId);
    const need = new Map<number, { name: string; qty: number }>();
    const lines = input.lines.map((l) => {
      if (!(Number.isInteger(l.qty) && l.qty > 0 && l.qty < 1000)) fail('Invalid quantity');
      const m = db.get<{ name: string; active: number }>('SELECT name, active FROM menu_items WHERE id = ? AND hotel_id = ?', l.item_id, hotelId) ?? fail('That dish is not on this menu', 404);
      const v = db.get<{ id: number; price: number }>('SELECT id, price FROM recipe_versions WHERE item_id = ? ORDER BY version DESC LIMIT 1', l.item_id)!;
      if (!m.active) fail(`${m.name} is off the menu`, 409);
      if (v.id !== l.version_id) fail(`${m.name} was just updated by the hub. Check the new price and charge again`, 409);
      const recipe = versionLines(db, v.id);
      for (const r of recipe) {
        const n = need.get(r.ingredient_id) ?? { name: r.name, qty: 0 };
        n.qty = r6(n.qty + r.qty * l.qty);
        need.set(r.ingredient_id, n);
      }
      return { ...l, name: m.name, price: v.price, recipe };
    });
    const short = [...need].filter(([id, n]) => onHand(db, hotelId, id) < n.qty).map(([, n]) => n.name);
    if (short.length) fail(`Not enough stock: ${short.join(', ')}`, 409);

    const subtotal = lines.reduce((t, l) => t + l.price * l.qty, 0);
    const service = input.service === false ? 0 : Math.round((subtotal * h.service_pct) / 100);
    const tax = input.tax === false ? 0 : Math.round(((subtotal + service) * h.tax_pct) / 100);
    const seq = (db.get<{ s: number | null }>('SELECT MAX(seq) s FROM orders WHERE hotel_id = ?', hotelId)?.s ?? 0) + 1;
    const id = db.run('INSERT INTO orders (hotel_id, seq, no, ts, type, place, payment, subtotal, service, tax, total, cashier) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      hotelId, seq, `${h.code}-${String(seq).padStart(5, '0')}`, ts, input.type, place, input.payment, subtotal, service, tax, subtotal + service + tax, user);
    for (const l of lines) {
      let cogs = 0;
      for (const r of l.recipe) cogs += consumeFifo(db, { hotelId, ingredientId: r.ingredient_id, qty: r.qty * l.qty, kind: 'sale', orderId: id, ts });
      db.run('INSERT INTO order_lines (order_id, item_id, version_id, name, qty, unit_price, cogs) VALUES (?,?,?,?,?,?,?)', id, l.item_id, l.version_id, l.name, l.qty, l.price, cogs);
    }
    return id;
  });
}

/** Voiding puts the stock back into the same batches it came from. */
export function voidOrder(db: DB, id: number, ts = stamp()) {
  return db.tx(() => {
    const o = db.get<{ hotel_id: number; status: string }>('SELECT hotel_id, status FROM orders WHERE id = ?', id) ?? fail('Order not found', 404);
    if (o.status === 'void') fail('This order is already void', 409);
    for (const m of db.all<{ batch_id: number; ingredient_id: number; qty: number; unit_cost: number }>(`SELECT * FROM movements WHERE order_id = ? AND kind = 'sale'`, id)) {
      // The average may have moved since the sale, so the stock comes back at the cost it left with.
      if (isAverage(db, m.ingredient_id)) db.run('UPDATE batches SET unit_cost = (qty_left * unit_cost + ? * ?) / (qty_left + ?) WHERE id = ?', -m.qty, m.unit_cost, -m.qty, m.batch_id);
      db.run('UPDATE batches SET qty_left = ROUND(qty_left + ?, 6) WHERE id = ?', -m.qty, m.batch_id);
      settleAverage(db, o.hotel_id, m.ingredient_id);
      db.run(`INSERT INTO movements (batch_id, hotel_id, ingredient_id, kind, qty, unit_cost, order_id, ts) VALUES (?,?,?,'void',?,?,?,?)`, m.batch_id, o.hotel_id, m.ingredient_id, -m.qty, m.unit_cost, id, ts);
    }
    db.run(`UPDATE orders SET status = 'void' WHERE id = ?`, id);
    return o.hotel_id;
  });
}
