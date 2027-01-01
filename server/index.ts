import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { createApp } from './app.ts';
import { DB } from './db.ts';
import { seedBase, seedDemo, seedFast } from './seed.ts';

const db = new DB(process.env.DB_FILE ?? 'data/hotel.db');
if (db.isNew) {
  console.log('Creating three months of demo data...');
  seedFast(db, () => { seedBase(db); seedDemo(db); });
}
const app = new Hono();
app.route('/', createApp(db));
app.use('*', serveStatic({ root: './dist' }));

const port = Number(process.env.PORT ?? 4000);
const hostname = process.env.HOST ?? '127.0.0.1';
serve({ fetch: app.fetch, port, hostname }, () => console.log(`Hotel hub running at http://${hostname === '0.0.0.0' ? 'localhost' : hostname}:${port}`));
