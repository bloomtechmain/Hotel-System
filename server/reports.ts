import type { DayRow, HotelId, ItemReportRow, OrderDetail, OrderLine, OrderSummary, RecipeChangeRow, RecipeLine, StockDraw, StockReportRow, SummaryReport, Totals } from '../shared/types.ts';
import { AppError, day, versionLines } from './core.ts';
import type { DB } from './db.ts';

export interface Range { from: string; to: string }
export function range(from?: string, to?: string): Range {
  const ok = (s?: string): s is string => !!s && /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s));
  if (!ok(from) || !ok(to) || from > to) throw new AppError('Choose a valid date range');
  return { from, to };
}
const start = (r: Range) => `${r.from} 00:00:00`;
const end = (r: Range) => `${r.to} 23:59:59`;
const shift = (d: string, n: number) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return day(x); };
const pair = (h: number[]) => [h[0], h[1] ?? h[0]] as const;

function totals(db: DB, h: number, r: Range): Totals {
  const o = db.get<Totals>(`SELECT COALESCE(SUM(subtotal),0) revenue, COUNT(*) orders, COALESCE(SUM(service),0) service, COALESCE(SUM(tax),0) tax
    FROM orders WHERE hotel_id = ? AND status = 'paid' AND ts BETWEEN ? AND ?`, h, start(r), end(r))!;
  const c = db.get<{ c: number }>(`SELECT COALESCE(SUM(l.cogs),0) c FROM order_lines l JOIN orders o ON o.id = l.order_id
    WHERE o.hotel_id = ? AND o.status = 'paid' AND o.ts BETWEEN ? AND ?`, h, start(r), end(r))!.c;
  const waste = db.get<{ c: number }>(`SELECT COALESCE(SUM(-qty * unit_cost),0) c FROM movements WHERE hotel_id = ? AND kind = 'adjust' AND ts BETWEEN ? AND ?`, h, start(r), end(r))!.c;
  return { ...o, cogs: c, waste };
}

export function summary(db: DB, hotelIds: number[], r: Range): SummaryReport {
  const days = Math.round((Date.parse(r.to) - Date.parse(r.from)) / 864e5) + 1;
  const prev = { from: shift(r.from, -days), to: shift(r.from, -1) };
  const bucket = days === 1 ? 'hour' : 'day';
  const rows = db.all<{ b: string; hotel_id: number; v: number }>(
    `SELECT substr(ts, ?, ?) b, hotel_id, SUM(subtotal) v FROM orders WHERE status = 'paid' AND ts BETWEEN ? AND ? GROUP BY b, hotel_id`,
    bucket === 'hour' ? 12 : 1, bucket === 'hour' ? 2 : 10, start(r), end(r));
  const today = day();
  const keys = bucket === 'hour' ? Array.from({ length: 18 }, (_, i) => String(i + 6).padStart(2, '0'))
    : Array.from({ length: days }, (_, i) => shift(r.from, i)).filter((d) => d <= today);
  const val = new Map(rows.map((x) => [`${x.b}|${x.hotel_id}`, x.v]));
  return {
    ...r, prev_from: prev.from, prev_to: prev.to, bucket,
    hotels: hotelIds.map((h) => ({ hotel_id: h as HotelId, now: totals(db, h, r), prev: totals(db, h, prev) })),
    series: keys.map((k) => ({ bucket: k, h1: (hotelIds.includes(1) && val.get(`${k}|1`)) || 0, h2: (hotelIds.includes(2) && val.get(`${k}|2`)) || 0 })),
  };
}

export const daily = (db: DB, h: number[], r: Range) => db.all<DayRow>(
  `SELECT substr(o.ts, 1, 10) day, o.hotel_id, COUNT(*) orders, SUM(o.subtotal) revenue, SUM((SELECT SUM(cogs) FROM order_lines WHERE order_id = o.id)) cogs
   FROM orders o WHERE o.status = 'paid' AND o.hotel_id IN (?,?) AND o.ts BETWEEN ? AND ? GROUP BY day, o.hotel_id ORDER BY day DESC, o.hotel_id`, ...pair(h), start(r), end(r));

/** One row per dish *per recipe version*, read from what was recorded at the time of sale. */
export const itemReport = (db: DB, h: number[], r: Range) => db.all<ItemReportRow>(
  `SELECT o.hotel_id, l.item_id, l.version_id, v.version, m.name, m.category, l.unit_price, SUM(l.qty) qty, SUM(l.qty * l.unit_price) revenue, SUM(l.cogs) cogs
   FROM order_lines l JOIN orders o ON o.id = l.order_id JOIN recipe_versions v ON v.id = l.version_id JOIN menu_items m ON m.id = l.item_id
   WHERE o.status = 'paid' AND o.hotel_id IN (?,?) AND o.ts BETWEEN ? AND ?
   GROUP BY l.version_id ORDER BY o.hotel_id, m.name, v.version`, ...pair(h), start(r), end(r));

export const stockReport = (db: DB, h: number[], r: Range) => db.all<StockReportRow>(
  `WITH p (start, h1, h2, until) AS (VALUES (?, ?, ?, ?))
   SELECT x.hotel_id, x.ingredient_id, i.name, i.unit, i.category,
     ROUND(SUM(CASE WHEN x.ts < p.start THEN x.qty ELSE 0 END), 3) opening,
     ROUND(SUM(CASE WHEN x.ts >= p.start AND x.kind = 'in' THEN x.qty ELSE 0 END), 3) received,
     ROUND(SUM(CASE WHEN x.ts >= p.start AND x.kind IN ('sale','void') THEN -x.qty ELSE 0 END), 3) sold,
     ROUND(SUM(CASE WHEN x.ts >= p.start AND x.kind = 'adjust' THEN x.qty ELSE 0 END), 3) adjusted,
     ROUND(SUM(x.qty), 3) closing,
     SUM(CASE WHEN x.ts >= p.start AND x.kind IN ('sale','void') THEN -x.qty * x.unit_cost ELSE 0 END) used_cost,
     SUM(CASE WHEN x.ts >= p.start AND x.kind = 'adjust' THEN x.qty * x.unit_cost ELSE 0 END) adjusted_cost
   FROM movements x JOIN ingredients i ON i.id = x.ingredient_id CROSS JOIN p
   WHERE x.hotel_id IN (p.h1, p.h2) AND x.ts <= p.until GROUP BY x.hotel_id, x.ingredient_id ORDER BY x.hotel_id, i.category, i.name`,
  start(r), ...pair(h), end(r));

export function recipeChanges(db: DB, h: number[], r: Range): RecipeChangeRow[] {
  type Row = Omit<RecipeChangeRow, 'lines' | 'prev_lines'> & { id: number; prev_id: number };
  return db.all<Row>(
    `SELECT v.id, p.id prev_id, m.hotel_id, v.item_id, m.name, v.version, v.note, v.created_by, v.effective_from, v.price, p.price prev_price
     FROM recipe_versions v JOIN recipe_versions p ON p.item_id = v.item_id AND p.version = v.version - 1 JOIN menu_items m ON m.id = v.item_id
     WHERE m.hotel_id IN (?,?) AND v.effective_from BETWEEN ? AND ? ORDER BY v.effective_from DESC`, ...pair(h), start(r), end(r))
    .map(({ id, prev_id, ...x }) => ({ ...x, lines: versionLines(db, id) as RecipeLine[], prev_lines: versionLines(db, prev_id) }));
}

export function orders(db: DB, h: number[], r: Range, withCost: boolean, limit = 300): OrderSummary[] {
  return db.all<OrderSummary & { cogs: number }>(
    `SELECT o.*, SUM(l.qty) items, SUM(l.cogs) cogs, GROUP_CONCAT(l.qty || ' × ' || l.name, char(10)) what FROM orders o JOIN order_lines l ON l.order_id = o.id
     WHERE o.hotel_id IN (?,?) AND o.ts BETWEEN ? AND ? GROUP BY o.id ORDER BY o.ts DESC, o.id DESC LIMIT ?`, ...pair(h), start(r), end(r), limit)
    .map(({ cogs, ...o }) => (withCost ? { ...o, cogs } : o));
}

export function orderDetail(db: DB, h: number[], id: number, withCost: boolean): OrderDetail {
  const o = db.get<OrderDetail>('SELECT o.*, (SELECT SUM(qty) FROM order_lines WHERE order_id = o.id) items FROM orders o WHERE id = ? AND hotel_id IN (?,?)', id, ...pair(h));
  if (!o) throw new AppError('Order not found', 404);
  const lines = db.all<OrderLine & { cogs: number }>('SELECT l.item_id, l.name, v.version, l.qty, l.unit_price, l.cogs FROM order_lines l JOIN recipe_versions v ON v.id = l.version_id WHERE l.order_id = ? ORDER BY l.id', id);
  if (!withCost) return { ...o, lines: lines.map(({ cogs: _, ...l }) => l) };
  const draws = db.all<StockDraw>(
    `SELECT i.name ingredient, i.unit, b.id batch_id, b.received_on, -SUM(m.qty) qty, m.unit_cost FROM movements m
     JOIN batches b ON b.id = m.batch_id JOIN ingredients i ON i.id = m.ingredient_id
     WHERE m.order_id = ? AND m.kind = 'sale' GROUP BY b.id ORDER BY i.name, b.received_on, b.id`, id);
  return { ...o, cogs: lines.reduce((t, l) => t + l.cogs, 0), lines, draws };
}
