/** Builds the demo for Vercel in its Build Output format: the pages as static files and the API as one function. */
import { randomBytes } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { build } from 'vite';

const out = '.vercel/output', fn = `${out}/functions/api.func`;
const json = (file: string, data: unknown) => writeFileSync(file, JSON.stringify(data, null, 2));
rmSync(out, { recursive: true, force: true });

await build({ logLevel: 'warn', build: { outDir: `${out}/static` } });
await build({
  configFile: false, logLevel: 'warn', publicDir: false,
  define: { __DEMO_SECRET__: JSON.stringify(randomBytes(32).toString('hex')) },
  ssr: { noExternal: true },
  build: { ssr: 'server/vercel.ts', outDir: fn, target: 'node24', rollupOptions: { output: { entryFileNames: 'index.mjs' } } },
});
json(`${fn}/.vc-config.json`, { runtime: 'nodejs24.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, supportsResponseStreaming: true, supportsCancellation: true, maxDuration: 300 });
json(`${out}/config.json`, { version: 3, routes: [{ handle: 'filesystem' }, { src: '/api/.*', dest: '/api' }] });
