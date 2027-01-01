/** Demo only. Vercel keeps no files, so every server instance makes its own sample data in memory and loses it when it
 *  stops. For real use run `npm start` on a host with a permanent disk. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { getRequestListener } from '@hono/node-server';
import { Hono } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { createApp } from './app.ts';
import { DB } from './db.ts';
import { seedBase, seedDemo, seedFast } from './seed.ts';

// Vercel runs in UTC. Without this, a purchase dated today in Sri Lanka is "in the future" until 05:30.
process.env.TZ = 'Asia/Colombo';

declare const __DEMO_SECRET__: string; // made fresh by each build, see vercel-build.ts
const sign = (sid: string, username: string, expires: string) => createHmac('sha256', __DEMO_SECRET__).update(`${sid}|${username}|${expires}`).digest('hex');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const db = new DB(':memory:');
seedFast(db, () => { seedBase(db); seedDemo(db); });

/** Requests can land on an instance that never saw the login, so a signed ticket lets it accept the session.
 *  Once an instance knows a session it is never restored there, so signing out or changing a password still ends it. */
const known = new Set<string>();
const app = new Hono();
app.use('*', async (c, next) => {
  const sid = getCookie(c, 'sid'), [username = '', expires = '', mac = ''] = (getCookie(c, 'ticket') ?? '').split('.');
  if (sid && !known.has(sid)) {
    known.add(sid);
    if (Number(expires) > Date.now() && same(mac, sign(sid, username, expires)) && db.get('SELECT 1 FROM users WHERE username = ?', username))
      db.run('INSERT OR IGNORE INTO sessions VALUES (?,?,?)', sid, username, Number(expires));
  }
  await next();
  const fresh = c.req.path === '/api/login' && c.res.ok && /(?:^|, )sid=([0-9a-f]+)/.exec(c.res.headers.get('set-cookie') ?? '')?.[1];
  if (fresh) {
    known.add(fresh);
    const s = db.get<{ username: string; expires: number }>('SELECT username, expires FROM sessions WHERE token = ?', fresh)!;
    setCookie(c, 'ticket', `${s.username}.${s.expires}.${sign(fresh, s.username, String(s.expires))}`, { httpOnly: true, secure: true, sameSite: 'Strict', path: '/', maxAge: Math.round((s.expires - Date.now()) / 1000) });
  }
});
app.route('/', createApp(db));

export default getRequestListener(app.fetch);
