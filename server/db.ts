import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const METHOD_COLUMN = `method TEXT NOT NULL DEFAULT 'fifo' CHECK (method IN ('fifo','average'))`;
const SCHEMA = `
CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL, currency TEXT NOT NULL);

-- The group runs exactly two hotels. The CHECK and the triggers hold that rule even
-- if someone writes to the database without going through the API.
CREATE TABLE hotels (
  id INTEGER PRIMARY KEY CHECK (id IN (1, 2)),
  name TEXT NOT NULL, code TEXT NOT NULL UNIQUE, address TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
  manager TEXT NOT NULL DEFAULT '', tax_pct REAL NOT NULL, service_pct REAL NOT NULL,
  tables INTEGER NOT NULL, rooms INTEGER NOT NULL, receipt_footer TEXT NOT NULL DEFAULT '');
CREATE TRIGGER hotels_keep_two BEFORE DELETE ON hotels BEGIN SELECT RAISE(ABORT, 'Hotels cannot be removed'); END;

CREATE TABLE users (
  username TEXT PRIMARY KEY, role TEXT NOT NULL CHECK (role IN ('hub','hotel')),
  hotel_id INTEGER REFERENCES hotels(id), salt TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE sessions (token TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES users(username), expires INTEGER NOT NULL);

CREATE TABLE ingredients (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  unit TEXT NOT NULL CHECK (unit IN ('g','ml','pcs')), category TEXT NOT NULL,
  ${METHOD_COLUMN});
CREATE TABLE stock_levels (
  hotel_id INTEGER NOT NULL REFERENCES hotels(id), ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  reorder_level REAL NOT NULL DEFAULT 0, PRIMARY KEY (hotel_id, ingredient_id));

CREATE TABLE menu_items (
  id INTEGER PRIMARY KEY, hotel_id INTEGER NOT NULL REFERENCES hotels(id),
  name TEXT NOT NULL, category TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, UNIQUE (hotel_id, name));

-- Price and recipe are saved together as an immutable version. A sale points at the version it used.
CREATE TABLE recipe_versions (
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES menu_items(id), version INTEGER NOT NULL,
  price INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, effective_from TEXT NOT NULL,
  UNIQUE (item_id, version));
CREATE TABLE recipe_lines (
  version_id INTEGER NOT NULL REFERENCES recipe_versions(id), ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty REAL NOT NULL CHECK (qty > 0), PRIMARY KEY (version_id, ingredient_id));
CREATE TRIGGER rv_no_update BEFORE UPDATE ON recipe_versions BEGIN SELECT RAISE(ABORT, 'Recipe versions are read-only'); END;
CREATE TRIGGER rv_no_delete BEFORE DELETE ON recipe_versions BEGIN SELECT RAISE(ABORT, 'Recipe versions are read-only'); END;
CREATE TRIGGER rl_no_update BEFORE UPDATE ON recipe_lines BEGIN SELECT RAISE(ABORT, 'Recipe versions are read-only'); END;
CREATE TRIGGER rl_no_delete BEFORE DELETE ON recipe_lines BEGIN SELECT RAISE(ABORT, 'Recipe versions are read-only'); END;

CREATE TABLE purchases (
  id INTEGER PRIMARY KEY, hotel_id INTEGER NOT NULL REFERENCES hotels(id), supplier TEXT NOT NULL,
  invoice_no TEXT NOT NULL DEFAULT '', bought_on TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pending','posted','rejected')), created_at TEXT NOT NULL, created_by TEXT NOT NULL,
  decided_at TEXT, decided_by TEXT, hub_note TEXT NOT NULL DEFAULT '');
CREATE TABLE purchase_lines (
  purchase_id INTEGER NOT NULL REFERENCES purchases(id), ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty_reported REAL NOT NULL, qty REAL NOT NULL, cost INTEGER NOT NULL, PRIMARY KEY (purchase_id, ingredient_id));

-- One row per delivery per ingredient. FIFO draws from the oldest row that still has stock.
CREATE TABLE batches (
  id INTEGER PRIMARY KEY, hotel_id INTEGER NOT NULL REFERENCES hotels(id), ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  purchase_id INTEGER REFERENCES purchases(id), received_on TEXT NOT NULL,
  qty_in REAL NOT NULL, qty_left REAL NOT NULL CHECK (qty_left >= 0), unit_cost REAL NOT NULL);
CREATE INDEX batches_fifo ON batches (hotel_id, ingredient_id, received_on, id) WHERE qty_left > 0;

CREATE TABLE orders (
  id INTEGER PRIMARY KEY, hotel_id INTEGER NOT NULL REFERENCES hotels(id), seq INTEGER NOT NULL, no TEXT NOT NULL, ts TEXT NOT NULL,
  type TEXT NOT NULL, place TEXT NOT NULL, payment TEXT NOT NULL, subtotal INTEGER NOT NULL, service INTEGER NOT NULL,
  tax INTEGER NOT NULL, total INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'paid', cashier TEXT NOT NULL, UNIQUE (hotel_id, seq));
CREATE INDEX orders_ts ON orders (ts);
CREATE TABLE order_lines (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), item_id INTEGER NOT NULL REFERENCES menu_items(id),
  version_id INTEGER NOT NULL REFERENCES recipe_versions(id), name TEXT NOT NULL, qty INTEGER NOT NULL,
  unit_price INTEGER NOT NULL, cogs REAL NOT NULL);
CREATE INDEX order_lines_order ON order_lines (order_id);
CREATE INDEX order_lines_version ON order_lines (version_id);

-- Every change to stock, signed: + in, - out. On-hand at any past moment is a sum over this table.
CREATE TABLE movements (
  id INTEGER PRIMARY KEY, batch_id INTEGER NOT NULL REFERENCES batches(id), hotel_id INTEGER NOT NULL, ingredient_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('in','sale','void','adjust')), qty REAL NOT NULL, unit_cost REAL NOT NULL,
  order_id INTEGER REFERENCES orders(id), reason TEXT NOT NULL DEFAULT '', ts TEXT NOT NULL);
CREATE INDEX movements_scope ON movements (hotel_id, ingredient_id, ts);
CREATE INDEX movements_order ON movements (order_id);
`;

export class DB {
  readonly raw: DatabaseSync;
  readonly isNew: boolean;
  private cache = new Map<string, StatementSync>();

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;');
    this.isNew = !this.raw.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'hotels'`).get();
    if (this.isNew) this.raw.exec(SCHEMA);
    // Databases made before the cost method existed: everything in them is FIFO.
    else if (!this.raw.prepare(`SELECT 1 FROM pragma_table_info('ingredients') WHERE name = 'method'`).get()) this.raw.exec(`ALTER TABLE ingredients ADD COLUMN ${METHOD_COLUMN}`);
  }
  private stmt(sql: string) {
    let s = this.cache.get(sql);
    if (!s) this.cache.set(sql, (s = this.raw.prepare(sql)));
    return s;
  }
  all<T>(sql: string, ...p: SQLInputValue[]) { return this.stmt(sql).all(...p) as T[]; }
  get<T>(sql: string, ...p: SQLInputValue[]) { return this.stmt(sql).get(...p) as T | undefined; }
  run(sql: string, ...p: SQLInputValue[]) { return Number(this.stmt(sql).run(...p).lastInsertRowid); }
  tx<T>(fn: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.raw.exec('COMMIT'); return r; }
    catch (e) { this.raw.exec('ROLLBACK'); throw e; }
  }
}
