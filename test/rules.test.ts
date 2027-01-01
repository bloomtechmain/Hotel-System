import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MenuItem } from '../shared/types.ts';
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
  for (const [p, m] of [['/stock/adjust', 'POST'], ['/stock/level', 'PUT'], [`/menu/${item}/versions`, 'POST'], ['/menu', 'POST'], ['/purchases/1/post', 'POST'], ['/purchases/1/reject', 'POST'], ['/orders/1/void', 'POST'], ['/hotels/1', 'PATCH'], ['/group', 'PATCH'], ['/ingredients', 'POST'], [`/menu/${item}`, 'PATCH']])
    assert.equal((await lake(p, m, {})).status, 403, `${m} ${p}`);

  const order = { type: 'table', place: '3', payment: 'card', lines: [{ item_id: item, version_id: ver(), qty: 1 }] };
  const placed = await lake('/orders', 'POST', order);
  assert.equal(placed.status, 201);
  const receipt = await placed.json() as { id: number; total: number };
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
