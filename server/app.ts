import { randomBytes } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { streamSSE } from 'hono/streaming';
import type { Group, HotelId, Ingredient, Me, Role } from '../shared/types.ts';
import * as core from './core.ts';
import { AppError } from './core.ts';
import type { DB } from './db.ts';
import * as reports from './reports.ts';

interface User { username: string; role: Role; hotel_id: HotelId | null }
type Env = { Variables: { user: User } };
type C = Context<Env>;
// Request bodies are untyped input; the functions in core.ts check them.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = (c: Context): Promise<any> => c.req.json();
const SESSION_MS = 12 * 3600e3;

export function createApp(db: DB) {
  const app = new Hono<Env>().basePath('/api');
  const listeners = new Set<{ user: User; send: () => void }>();
  const changed = (hotelId?: number) => { for (const l of listeners) if (!hotelId || l.user.role === 'hub' || l.user.hotel_id === hotelId) l.send(); };
  const group = () => db.get<Group>('SELECT name, currency FROM settings')!;

  app.onError((e, c) => {
    if (e instanceof AppError) return c.json({ error: e.message }, e.status);
    if (e instanceof SyntaxError) return c.json({ error: 'Invalid request' }, 400);
    console.error(e);
    return c.json({ error: 'Something went wrong on the server' }, 500);
  });
  app.notFound((c) => c.json({ error: 'Not found' }, 404));

  // ---- open to everyone
  app.get('/public', (c) => c.json({
    group: group(),
    logins: db.all('SELECT u.username, u.role, u.hotel_id, h.name, h.address FROM users u LEFT JOIN hotels h ON h.id = u.hotel_id ORDER BY u.hotel_id'),
  }));
  app.post('/login', async (c) => {
    const { username, password } = await body(c);
    const u = db.get<User & { salt: string; hash: string }>('SELECT * FROM users WHERE username = ?', String(username));
    if (!u || !core.checkPassword(String(password), u.salt, u.hash)) throw new AppError('That password is not right', 401);
    const token = randomBytes(32).toString('hex');
    db.run('DELETE FROM sessions WHERE expires < ?', Date.now());
    db.run('INSERT INTO sessions VALUES (?,?,?)', token, u.username, Date.now() + SESSION_MS);
    setCookie(c, 'sid', token, { httpOnly: true, sameSite: 'Strict', path: '/', maxAge: SESSION_MS / 1000 });
    return c.json({ ok: true });
  });
  app.post('/logout', (c) => {
    db.run('DELETE FROM sessions WHERE token = ?', getCookie(c, 'sid') ?? '');
    deleteCookie(c, 'sid');
    return c.json({ ok: true });
  });

  // ---- everything below needs a login
  app.use('*', async (c, next) => {
    const user = db.get<User>('SELECT u.username, u.role, u.hotel_id FROM sessions s JOIN users u ON u.username = s.username WHERE s.token = ? AND s.expires > ?', getCookie(c, 'sid') ?? '', Date.now());
    if (!user) throw new AppError('Please sign in', 401);
    c.set('user', user);
    await next();
  });
  const isHub = (c: C) => c.get('user').role === 'hub';
  const hubOnly = (c: C) => { if (!isHub(c)) throw new AppError('Only the main hub can do this', 403); };
  /** Hotels always get their own id here, whatever they ask for. */
  const scope = (c: C): number[] => {
    const u = c.get('user');
    if (u.role === 'hotel') return [u.hotel_id!];
    const h = Number(c.req.query('hotel'));
    return h === 1 || h === 2 ? [h] : [1, 2];
  };
  const id = (c: C) => Number(c.req.param('id'));
  const rng = (c: C) => reports.range(c.req.query('from'), c.req.query('to'));

  app.get('/me', (c) => {
    const u = c.get('user');
    const all = core.hotels(db);
    return c.json({ username: u.username, role: u.role, hotelId: u.hotel_id, group: group(), hotels: u.role === 'hub' ? all : all.filter((h) => h.id === u.hotel_id) } satisfies Me);
  });
  app.get('/events', (c) => streamSSE(c, async (s) => {
    const me = { user: c.get('user'), send: () => void s.writeSSE({ data: 'changed' }) };
    listeners.add(me);
    s.onAbort(() => { listeners.delete(me); });
    while (!s.aborted) { await s.writeSSE({ event: 'ping', data: '' }); await s.sleep(25000); }
    listeners.delete(me);
  }));

  // ---- shared by hotels and hub (cost figures go to the hub only)
  app.get('/ingredients', (c) => c.json(db.all<Ingredient>('SELECT i.*, EXISTS (SELECT 1 FROM batches WHERE ingredient_id = i.id) stocked FROM ingredients i ORDER BY category, name')));
  app.get('/menu', (c) => c.json(core.menu(db, scope(c), isHub(c))));
  app.get('/menu/:id/history', (c) => {
    const item = db.get<{ hotel_id: number }>('SELECT hotel_id FROM menu_items WHERE id = ?', id(c));
    if (!item || !scope(c).includes(item.hotel_id)) throw new AppError('Menu item not found', 404);
    return c.json(core.history(db, id(c), isHub(c)));
  });
  app.get('/stock', (c) => c.json(core.stock(db, scope(c), isHub(c))));
  app.get('/purchases', (c) => c.json(core.purchases(db, scope(c), c.req.query())));
  app.post('/purchases', async (c) => {
    const b = await body(c), u = c.get('user');
    const h = u.role === 'hub' ? Number(b.hotel_id) : u.hotel_id!;
    const pid = core.reportPurchase(db, h, b, u.username);
    changed(h);
    return c.json({ id: pid }, 201);
  });
  app.get('/orders', (c) => {
    // A hotel till only lists today's orders. History belongs to the hub's reports.
    const r = isHub(c) ? rng(c) : { from: core.day(), to: core.day() };
    return c.json(reports.orders(db, scope(c), r, isHub(c)));
  });
  app.get('/orders/:id', (c) => c.json(reports.orderDetail(db, scope(c), id(c), isHub(c))));
  app.post('/orders', async (c) => {
    const u = c.get('user');
    if (u.role !== 'hotel') throw new AppError('Orders are taken at the hotels', 403);
    const oid = core.placeOrder(db, u.hotel_id!, await body(c), u.username);
    changed(u.hotel_id!);
    return c.json(reports.orderDetail(db, [u.hotel_id!], oid, false), 201);
  });

  // Sales and profit. `scope` keeps a hotel to its own figures; the full reports below stay with the hub.
  app.get('/sales/summary', (c) => c.json(reports.summary(db, scope(c), rng(c))));
  app.get('/sales/items', (c) => c.json(reports.itemReport(db, scope(c), rng(c))));
  app.get('/sales/days', (c) => c.json(reports.daily(db, scope(c), rng(c))));

  // ---- hub only
  app.post('/ingredients', async (c) => {
    hubOnly(c);
    const b = await body(c);
    if (!b.name?.trim() || !b.category?.trim() || !['g', 'ml', 'pcs'].includes(b.unit)) throw new AppError('Enter a name, unit and category');
    if (db.get('SELECT 1 FROM ingredients WHERE name = ?', b.name.trim())) throw new AppError('That ingredient already exists', 409);
    const iid = db.run('INSERT INTO ingredients (name, unit, category) VALUES (?,?,?)', b.name.trim(), b.unit, b.category.trim());
    changed();
    return c.json({ id: iid }, 201);
  });
  app.post('/menu', async (c) => { hubOnly(c); const b = await body(c); const iid = core.createItem(db, b, c.get('user').username); changed(b.hotel_id); return c.json({ id: iid }, 201); });
  app.post('/menu/:id/versions', async (c) => { hubOnly(c); const v = core.saveVersion(db, id(c), await body(c), c.get('user').username); changed(); return c.json({ id: v }, 201); });
  app.patch('/menu/:id', async (c) => { hubOnly(c); const b = await body(c); db.run('UPDATE menu_items SET active = ? WHERE id = ?', b.active ? 1 : 0, id(c)); changed(); return c.json({ ok: true }); });
  app.post('/purchases/:id/post', async (c) => { hubOnly(c); changed(core.postPurchase(db, id(c), c.get('user').username, await body(c))); return c.json({ ok: true }); });
  app.post('/purchases/:id/reject', async (c) => { hubOnly(c); changed(core.rejectPurchase(db, id(c), c.get('user').username, (await body(c)).reason)); return c.json({ ok: true }); });
  app.post('/stock/items', async (c) => { hubOnly(c); const iid = core.addStockItem(db, await body(c)); changed(); return c.json({ id: iid }, 201); });
  app.post('/stock/adjust', async (c) => {
    hubOnly(c);
    const b = await body(c);
    core.adjustStock(db, { hotelId: b.hotel_id, ingredientId: b.ingredient_id, counted: b.counted, reason: String(b.reason ?? ''), batchId: b.batch_id });
    changed(b.hotel_id);
    return c.json({ ok: true });
  });
  app.put('/stock/price', async (c) => {
    hubOnly(c);
    const b = await body(c);
    core.setBatchPrice(db, { hotelId: b.hotel_id, ingredientId: b.ingredient_id, batchId: b.batch_id, unitCost: b.unit_cost });
    changed(b.hotel_id);
    return c.json({ ok: true });
  });
  app.put('/stock/level', async (c) => {
    hubOnly(c);
    const b = await body(c);
    if (!(b.reorder_level >= 0)) throw new AppError('Enter a reorder level');
    db.run('UPDATE stock_levels SET reorder_level = ? WHERE hotel_id = ? AND ingredient_id = ?', b.reorder_level, b.hotel_id, b.ingredient_id);
    changed(b.hotel_id);
    return c.json({ ok: true });
  });
  app.post('/orders/:id/void', (c) => { hubOnly(c); changed(core.voidOrder(db, id(c))); return c.json({ ok: true }); });

  // There is deliberately no route to create or delete a hotel. The two that exist can only be configured.
  app.patch('/hotels/:id', async (c) => {
    hubOnly(c);
    const b = await body(c);
    if (![1, 2].includes(id(c))) throw new AppError('Hotel not found', 404);
    const str = (k: string) => String(b[k] ?? '').trim();
    const num = (k: string, max: number, label: string) => { const n = Number(b[k]); if (b[k] === '' || !(n >= 0 && n <= max)) throw new AppError(`${label} must be between 0 and ${max}`); return n; };
    if (!str('name')) throw new AppError('Enter a hotel name');
    if (!/^[A-Z0-9]{2,5}$/.test(str('code'))) throw new AppError('The receipt code must be 2 to 5 capital letters or digits');
    if (db.get('SELECT 1 FROM hotels WHERE code = ? AND id <> ?', str('code'), id(c))) throw new AppError('The other hotel already uses that receipt code', 409);
    if (b.password && String(b.password).length < 4) throw new AppError('Use at least 4 characters for the password');
    db.run('UPDATE hotels SET name=?, code=?, address=?, phone=?, manager=?, tax_pct=?, service_pct=?, tables=?, rooms=?, receipt_footer=? WHERE id=?',
      str('name'), str('code'), str('address'), str('phone'), str('manager'), num('tax_pct', 100, 'Tax'), num('service_pct', 100, 'Service charge'),
      Math.round(num('tables', 200, 'Tables')), Math.round(num('rooms', 500, 'Rooms')), str('receipt_footer'), id(c));
    if (b.password) {
      const { username } = db.get<{ username: string }>('SELECT username FROM users WHERE hotel_id = ?', id(c))!;
      core.setPassword(db, username, String(b.password));
      db.run('DELETE FROM sessions WHERE username = ?', username);
    }
    changed();
    return c.json({ ok: true });
  });
  app.patch('/group', async (c) => {
    hubOnly(c);
    const b = await body(c);
    if (!b.name?.trim() || !b.currency?.trim()) throw new AppError('Enter a group name and a currency symbol');
    db.run('UPDATE settings SET name = ?, currency = ?', b.name.trim(), b.currency.trim().slice(0, 4));
    changed();
    return c.json({ ok: true });
  });

  app.get('/reports/summary', (c) => { hubOnly(c); return c.json(reports.summary(db, scope(c), rng(c))); });
  app.get('/reports/items', (c) => { hubOnly(c); return c.json(reports.itemReport(db, scope(c), rng(c))); });
  app.get('/reports/stock', (c) => { hubOnly(c); return c.json(reports.stockReport(db, scope(c), rng(c))); });
  app.get('/reports/recipes', (c) => { hubOnly(c); return c.json(reports.recipeChanges(db, scope(c), rng(c))); });
  return app;
}
