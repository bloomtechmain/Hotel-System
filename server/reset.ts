import { rmSync } from 'node:fs';
import { DB } from './db.ts';
import { seedBase, seedDemo, seedFast } from './seed.ts';

for (const s of ['', '-wal', '-shm']) rmSync(`data/hotel.db${s}`, { force: true });
const db = new DB('data/hotel.db');
seedFast(db, () => { seedBase(db); seedDemo(db); });
console.log('Demo data reset.');
