import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MenuItem, SummaryReport } from '../shared/types.ts';
import { createApp } from '../server/app.ts';
import * as core from '../server/core.ts';
import { DB } from '../server/db.ts';
import * as reports from '../server/reports.ts';
import { seedBase } from '../server/seed.ts';

function setup() {
  const db = new DB(':memory:');
  seedBase(db);
  const rice = db.run(`INSERT INTO ingredients (name, unit, category) VALUES ('Rice','g','Dry')`);
  const egg = db.run(`INSERT INTO ingredients (name, unit, category) VALUES ('Egg','pcs','Dairy')`);
  const deliver = (hotel: number, ing: number, qty: number, cost: number, on: string) =>
    core.postPurchase(db, core.reportPurchase(db, hotel, { supplier: 'S', bought_on: on, lines: [{ ingredient_id: ing, qty, cost }] }, 'lakeside', `${on} 08:00:00`), 'hub', {}, `${on} 09:00:00`);
  const item = core.createItem(db, { hotel_id: 1, name: 'Fried rice', category: 'Mains', price: 1000, lines: [{ ingredient_id: rice, qty: 100 }, { ingredient_id: egg, qty: 1 }] }, 'hub', '2026-01-01 05:00:00');
  const ver = () => db.get<{ id: number }>('SELECT id FROM recipe_versions WHERE item_id = ? ORDER BY version DESC', item)!.id;
  const sell = (qty: number, ts: string) => core.placeOrder(db, 1, { type: 'table', place: '1', payment: 'cash', lines: [{ item_id: item, version_id: ver(), qty }] }, 'lakeside', ts);
  return { db, rice, egg, item, deliver, sell, ver };
}

test('a reported purchase does not touch stock until the hub posts it', () => {
  const { db, rice } = setup();
  const id = core.reportPurchase(db, 1, { supplier: 'S', bought_on: '2026-01-02', lines: [{ ingredient_id: rice, qty: 500, cost: 500 }] }, 'lakeside');
  assert.equal(core.onHand(db, 1, rice), 0);
  core.postPurchase(db, id, 'hub', { lines: [{ ingredient_id: rice, qty: 450, cost: 500 }] });
  assert.equal(core.onHand(db, 1, rice), 450);
  assert.equal(core.onHand(db, 2, rice), 0);
  assert.equal(core.purchases(db, [1])[0].lines[0].qty_reported, 500);
  assert.throws(() => core.postPurchase(db, id, 'hub'), /already posted/);
});

test('stock leaves oldest batch first and a sale can span two batches at two costs', () => {
  const { db, rice, egg, deliver, sell } = setup();
  deliver(1, rice, 1000, 2000, '2026-01-05'); // 2c/g, posted first but newer
  deliver(1, rice, 150, 150, '2026-01-02'); //   1c/g, older
  deliver(1, egg, 10, 100, '2026-01-02');
  const o = reports.orderDetail(db, [1], sell(2, '2026-01-06 12:00:00'), true);
  assert.equal(o.cogs, 150 * 1 + 50 * 2 + 2 * 10);
  assert.deepEqual(core.stock(db, [1], true).find((s) => s.id === rice)!.batches.map((b) => b.qty_left), [950]);
});

test('an order short of stock is refused and leaves nothing behind', () => {
  const { db, rice, egg, deliver, sell } = setup();
  deliver(1, rice, 1000, 1000, '2026-01-02'); deliver(1, egg, 1, 10, '2026-01-02');
  assert.throws(() => sell(2, '2026-01-03 12:00:00'), /Not enough stock: Egg/);
  assert.equal(core.onHand(db, 1, rice), 1000);
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM orders')!.n, 0);
});

test('changing a recipe leaves last month\'s report exactly as it was', () => {
  const { db, rice, egg, item, deliver, sell } = setup();
  deliver(1, rice, 5000, 5000, '2026-01-02'); deliver(1, egg, 100, 1000, '2026-01-02');
  sell(3, '2026-01-10 12:00:00');
  const jan = { from: '2026-01-01', to: '2026-01-31' };
  const snap = () => JSON.stringify([reports.itemReport(db, [1], jan), reports.stockReport(db, [1], jan), reports.summary(db, [1], jan).hotels]);
  const before = snap();
  core.saveVersion(db, item, { price: 1500, lines: [{ ingredient_id: rice, qty: 300 }], note: 'x' }, 'hub', '2026-02-01 05:00:00');
  deliver(1, rice, 1000, 9000, '2026-02-02');
  sell(1, '2026-02-03 12:00:00');
  const feb = reports.itemReport(db, [1], { from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual([feb[0].version, feb[0].unit_price, feb[0].cogs], [2, 1500, 300]);
  assert.equal(snap(), before);
  assert.equal(core.history(db, item, false)[1].lines[0].qty, 100);
  assert.throws(() => db.raw.exec('UPDATE recipe_versions SET price = 1'), /read-only/);
  assert.throws(() => db.raw.exec('DELETE FROM recipe_lines'), /read-only/);
});

test('a late-posted purchase does not change the closing stock of a past month', () => {
  const { db, rice, deliver } = setup();
  deliver(1, rice, 100, 100, '2026-01-02');
  const late = core.reportPurchase(db, 1, { supplier: 'S', bought_on: '2026-01-30', lines: [{ ingredient_id: rice, qty: 700, cost: 700 }] }, 'lakeside', '2026-02-02 08:00:00');
  core.postPurchase(db, late, 'hub', {}, '2026-02-02 09:00:00');
  assert.equal(reports.stockReport(db, [1], { from: '2026-01-01', to: '2026-01-31' })[0].closing, 100);
  assert.equal(reports.stockReport(db, [1], { from: '2026-02-01', to: '2026-02-28' })[0].closing, 800);
});

test('voiding returns stock to the same batches and drops the sale from reports', () => {
  const { db, rice, egg, deliver, sell } = setup();
  deliver(1, rice, 150, 150, '2026-01-02'); deliver(1, rice, 1000, 2000, '2026-01-05'); deliver(1, egg, 10, 100, '2026-01-02');
  const id = sell(2, '2026-01-06 12:00:00');
  core.voidOrder(db, id, '2026-01-06 13:00:00');
  assert.deepEqual(core.stock(db, [1], true).find((s) => s.id === rice)!.batches.map((b) => b.qty_left), [150, 1000]);
  assert.equal(reports.itemReport(db, [1], { from: '2026-01-01', to: '2026-01-31' }).length, 0);
  assert.throws(() => core.voidOrder(db, id), /already void/);
});

test('a new stock item starts with its initial stock and no purchase', () => {
  const { db, rice } = setup();
  const line = (hotel_id: number, qty = 0, cost = 0) => ({ hotel_id, qty, cost, reorder_level: 50 });
  const add = (name: string, hotels: ReturnType<typeof line>[], unit = 'g') => core.addStockItem(db, { name, unit, category: 'Dry', hotels }, '2026-01-05 10:00:00');
  const id = add('Salt', [line(1, 2000, 500), line(2)]);
  const row = (h: number) => core.stock(db, [h], true).find((s) => s.id === id)!;
  assert.deepEqual([row(1).on_hand, row(1).value, row(1).reorder_level, row(1).batches[0].supplier], [2000, 500, 50, 'Initial stock']);
  assert.deepEqual([row(2).on_hand, row(2).batches.length], [0, 0]);
  assert.equal(core.purchases(db, [1, 2]).length, 0);
  const r = reports.stockReport(db, [1], { from: '2026-01-01', to: '2026-01-31' })[0];
  assert.deepEqual([r.received, r.adjusted, r.closing], [2000, 0, 2000]);
  core.adjustStock(db, { hotelId: 1, ingredientId: id, counted: 2100, reason: 'Count' });
  assert.equal(row(1).batches[1].supplier, 'Count correction');
  assert.equal(add('rice', [line(1, 10, 10)]), rice); // listed by a recipe, never stocked
  assert.equal(core.onHand(db, 1, rice), 10);
  assert.throws(() => add('salt', [line(1)]), /already has Salt/);
  assert.throws(() => add('Rice', [line(2)], 'ml'), /different unit/);
  assert.throws(() => add('Pepper', [line(1, 5, 5), line(2, 5, NaN)]), /Enter the cost/);
  assert.equal(db.get(`SELECT 1 FROM ingredients WHERE name = 'Pepper'`), undefined); // nothing half-saved
});

test('a weighted average item is costed at the average, FIFO items are not', () => {
  const { db, deliver } = setup();
  const make = (name: string, method: 'fifo' | 'average') => {
    const id = core.addStockItem(db, { name, unit: 'g', category: 'Dry', method, hotels: [{ hotel_id: 1, qty: 100, cost: 100, reorder_level: 0 }] }, '2026-01-02 08:00:00');
    deliver(1, id, 300, 900, '2026-01-03'); // 100 at 1c, 300 at 3c: average 2.5c
    const item = core.createItem(db, { hotel_id: 1, name, category: 'Mains', price: 5000, lines: [{ ingredient_id: id, qty: 100 }] }, 'hub', '2026-01-03 10:00:00');
    const version_id = db.get<{ id: number }>('SELECT id FROM recipe_versions WHERE item_id = ?', item)!.id;
    const order = core.placeOrder(db, 1, { type: 'table', place: '1', payment: 'cash', lines: [{ item_id: item, version_id, qty: 1 }] }, 'lakeside', '2026-01-04 12:00:00');
    return { id, item, order, cogs: reports.orderDetail(db, [1], order, true).cogs };
  };
  const row = (id: number) => core.stock(db, [1], true).find((s) => s.id === id)!;
  const fifo = make('Flour', 'fifo'), avg = make('Salt', 'average');
  assert.deepEqual([fifo.cogs, row(fifo.id).value], [100, 900]);
  assert.deepEqual([avg.cogs, row(avg.id).value], [250, 750]);
  assert.equal(core.menu(db, [1], true).find((m) => m.id === avg.item)!.cost, 250);
  core.adjustStock(db, { hotelId: 1, ingredientId: avg.id, counted: 400, reason: 'Count' }); // found stock comes in at the average
  assert.equal(row(avg.id).value, 1000);
  deliver(1, avg.id, 400, 3000, '2026-01-05'); // 800 worth 4000: 5c
  assert.ok(row(avg.id).batches.every((b) => b.unit_cost === 5));
  core.voidOrder(db, avg.order); // returns 100 at the 2.5c it was sold for
  assert.deepEqual([row(avg.id).on_hand, Math.round(row(avg.id).value! * 1e6) / 1e6], [900, 4250]);
  deliver(2, avg.id, 10, 90, '2026-01-05'); // the other hotel has its own average
  assert.equal(core.stock(db, [2], true).find((s) => s.id === avg.id)!.batches[0].unit_cost, 9);
  assert.throws(() => core.addStockItem(db, { name: 'Flour', unit: 'g', category: 'Dry', method: 'average', hotels: [{ hotel_id: 2, qty: 1, cost: 1, reorder_level: 0 }] }), /costed the other way/);
});

test('a count or price correction can go to a chosen batch', () => {
  const { db, rice, egg, deliver, sell } = setup();
  deliver(1, rice, 1000, 1000, '2026-01-02'); deliver(1, rice, 1000, 2000, '2026-01-03'); deliver(1, egg, 10, 100, '2026-01-02');
  const batches = () => core.stock(db, [1], true).find((s) => s.id === rice)!.batches;
  const [old, recent] = batches().map((b) => b.id), at = { hotelId: 1, ingredientId: rice, reason: 'Count' };
  const left = () => batches().map((b) => b.qty_left);
  core.adjustStock(db, { ...at, counted: 1700, batchId: recent });
  assert.deepEqual(left(), [1000, 700]);
  core.adjustStock(db, { ...at, counted: 1900, batchId: old });
  assert.deepEqual(left(), [1200, 700]);
  assert.throws(() => core.adjustStock(db, { ...at, counted: 1000, batchId: recent }), /not have enough/);
  assert.throws(() => core.adjustStock(db, { hotelId: 2, ingredientId: rice, reason: 'x', counted: 5, batchId: old }), /no stock left/);
  core.adjustStock(db, { ...at, counted: 1800 }); // automatic is still oldest first
  assert.deepEqual(left(), [1100, 700]);

  const sale = sell(1, '2026-01-06 12:00:00'), cogs = () => reports.orderDetail(db, [1], sale, true).cogs;
  assert.equal(cogs(), 110);
  core.setBatchPrice(db, { ...at, batchId: old, unitCost: 5 });
  assert.deepEqual(batches().map((b) => b.unit_cost), [5, 2]);
  assert.equal(cogs(), 110); // what was sold keeps its cost
  assert.equal(reports.orderDetail(db, [1], sell(1, '2026-01-07 12:00:00'), true).cogs, 510);
  core.setBatchPrice(db, { ...at, unitCost: 3 });
  assert.deepEqual(batches().map((b) => b.unit_cost), [3, 3]);
  assert.throws(() => core.setBatchPrice(db, { ...at, batchId: old, unitCost: NaN }), /Enter a price/);
  assert.throws(() => core.setBatchPrice(db, { ...at, hotelId: 2, batchId: old, unitCost: 1 }), /no stock left/);

  const salt = core.addStockItem(db, { name: 'Salt', unit: 'g', category: 'Dry', method: 'average', hotels: [{ hotel_id: 1, qty: 10, cost: 10, reorder_level: 0 }] }, '2026-01-02 08:00:00');
  deliver(1, salt, 10, 30, '2026-01-03');
  const rows = () => core.stock(db, [1], true).find((s) => s.id === salt)!.batches;
  core.setBatchPrice(db, { hotelId: 1, ingredientId: salt, batchId: rows()[0].id, unitCost: 4 });
  assert.deepEqual(rows().map((b) => b.unit_cost), [4, 4]); // one price for an average item
});

test('the cashier can leave out service or tax', () => {
  const { db, rice, egg, item, deliver, ver } = setup();
  deliver(1, rice, 1000, 1000, '2026-01-02'); deliver(1, egg, 10, 100, '2026-01-02');
  const bill = (x: { service?: boolean; tax?: boolean }) => {
    const o = reports.orderDetail(db, [1], core.placeOrder(db, 1, { type: 'takeaway', payment: 'cash', ...x, lines: [{ item_id: item, version_id: ver(), qty: 1 }] }, 'lakeside'), false);
    return [o.service, o.tax, o.total];
  };
  assert.deepEqual(bill({}), [100, 88, 1188]); // 10% service, then 8% tax
  assert.deepEqual(bill({ service: false, tax: true }), [0, 80, 1080]);
  assert.deepEqual(bill({ service: true, tax: false }), [100, 0, 1100]);
  assert.deepEqual(bill({ service: false, tax: false }), [0, 0, 1000]);
});

test('there are always exactly two hotels', () => {
  const { db } = setup();
  assert.throws(() => db.raw.exec(`INSERT INTO hotels VALUES (3,'X','X','','','',0,0,1,1,'')`), /CHECK/);
  assert.throws(() => db.raw.exec('DELETE FROM hotels WHERE id = 2'), /cannot be removed/);
});

test('API: a hotel sees only itself, no costs, and no hub actions', async () => {
  const { db, item, rice, egg, deliver, ver } = setup();
  deliver(1, rice, 1000, 1000, '2026-01-02'); deliver(1, egg, 10, 100, '2026-01-02'); deliver(2, rice, 77, 77, '2026-01-02');
  const app = createApp(db);
  const login = async (username: string) => {
    const r = await app.request('/api/login', { method: 'POST', body: JSON.stringify({ username, password: 'demo' }) });
    const Cookie = r.headers.get('set-cookie')!.split(';')[0];
    return (path: string, method = 'GET', body?: unknown) => app.request(`/api${path}`, { method, headers: { Cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  };
  assert.equal((await app.request('/api/stock')).status, 401);
  assert.equal((await app.request('/api/login', { method: 'POST', body: JSON.stringify({ username: 'hub', password: 'no' }) })).status, 401);
  const lake = await login('lakeside'), station = await login('station'), hub = await login('hub');

  const stock = await (await lake('/stock?hotel=2')).text();
  assert.ok(stock.includes('"hotel_id":1') && !stock.includes('"hotel_id":2') && !/unit_cost|value/.test(stock));
  const menu = await (await lake('/menu')).json() as MenuItem[];
  assert.equal(menu[0].cost, undefined);
  assert.equal(menu[0].portions, 10);
  assert.equal((await station(`/menu/${item}/history`)).status, 404);
  for (const p of ['summary', 'items', 'stock', 'recipes']) assert.equal((await lake(`/reports/${p}?from=2026-01-01&to=2026-01-31`)).status, 403);
  for (const [p, m] of [['/stock/items', 'POST'], ['/stock/adjust', 'POST'], ['/stock/level', 'PUT'], ['/stock/price', 'PUT'], [`/menu/${item}/versions`, 'POST'], ['/menu', 'POST'], ['/purchases/1/post', 'POST'], ['/purchases/1/reject', 'POST'], ['/orders/1/void', 'POST'], ['/hotels/1', 'PATCH'], ['/group', 'PATCH'], ['/ingredients', 'POST'], [`/menu/${item}`, 'PATCH']])
    assert.equal((await lake(p, m, {})).status, 403, `${m} ${p}`);

  const order = { type: 'table', place: '3', payment: 'card', lines: [{ item_id: item, version_id: ver(), qty: 1 }] };
  const placed = await lake('/orders', 'POST', order);
  assert.equal(placed.status, 201);
  const receipt = await placed.json() as { id: number; total: number };
  const today = core.day(), span = `from=${today}&to=${today}`, get = async (who: typeof lake, p: string) => (await who(p)).json();
  assert.deepEqual(await get(lake, `/sales/days?hotel=2&${span}`), [{ day: today, hotel_id: 1, orders: 1, revenue: 1000, cogs: 110 }]);
  for (const p of ['days', 'items']) assert.deepEqual(await get(station, `/sales/${p}?hotel=1&${span}`), []);
  const other = await get(station, `/sales/summary?hotel=1&${span}`) as SummaryReport;
  assert.deepEqual([other.hotels.map((x) => [x.hotel_id, x.now.revenue]), other.series.some((x) => x.h1)], [[[2, 0]], false]);
  assert.equal((await get(hub, `/sales/days?${span}`) as unknown[]).length, 1);
  assert.equal(receipt.total, 1188); // 1000 + 10% service, then 8% tax
  assert.equal((await station(`/orders/${receipt.id}`)).status, 404);
  assert.equal((await station('/orders', 'POST', order)).status, 404);
  assert.equal((await hub(`/menu/${item}/versions`, 'POST', { price: 1100, lines: [{ ingredient_id: rice, qty: 100 }] })).status, 201);
  assert.equal((await lake('/orders', 'POST', order)).status, 409); // stale price

  assert.equal((await hub('/hotels', 'POST', { name: 'Third' })).status, 404);
  assert.equal((await hub('/hotels/2', 'DELETE')).status, 404);
  const cfg = { name: 'Renamed', code: 'REN', tax_pct: 5, service_pct: 0, tables: 4, rooms: 2, password: 'newpass' };
  assert.equal((await hub('/hotels/2', 'PATCH', cfg)).status, 200);
  assert.equal((await station('/me')).status, 401); // password change signs the hotel out
});
