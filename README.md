# Hotel hub demo

One main hub and exactly two hotels. TypeScript throughout: React (Vite) client, Hono API, SQLite file.
Needs Node 22.13 or newer.

    npm install
    npm start        # http://localhost:4000

The first start creates three months of demo trading, dated up to now. `npm run reset` wipes `data/` and
creates it again; stop the server first, and do this before a demo so "today" has sales.

Sample prices are in LKR. The hub can change the currency label under Hotels; amounts are not converted.

| Login | Password | Sees |
| --- | --- | --- |
| Main hub | demo | Everything: overview, purchases, stock, menus, reports, hotel settings |
| Lakeside Hotel | demo | POS, stock, recipes, own sales and profit |
| Station Hotel | demo | POS, stock, recipes, own sales and profit |

To use it from other devices on the same network, set `HOST=0.0.0.0` (PowerShell: `$env:HOST='0.0.0.0'; npm start`)
and change the hotel passwords first, under Hotels. This is a demo: put HTTPS in front of it before real use.

**Vercel is for showing the demo only.** `vercel.json` builds it with `server/vercel-build.ts`. Vercel keeps no files, so the
data lives in memory and goes back to fresh sample data at any time. For real use, run `npm start` on a host with a permanent disk.

## How it works

- **Purchases.** A hotel reports what it bought. Stock does not move until the hub checks the notice and adds it.
- **FIFO.** Every delivery is a batch with its own unit cost. Each sale draws from the oldest batch by purchase date, and the exact cost is stored on the sale.
- **Weighted average.** Chosen per item when the hub adds it under Stock. Each receipt resets the item's open batches to the new average cost, per hotel. The method is fixed once the item has held stock.
- **Recipe versions.** Changing a recipe or price adds a version from that moment on; old versions are read-only in the database. Each sale points at its version, so past reports do not change.
- **Two hotels.** The database refuses a third hotel or a deletion, and the API has no route for either. The hub can configure both.
- **Hotel access** is enforced on the server. Hotels see their own sales and profit under Sales. They get no batch costs, hub reports or data from the other hotel.
- **Voids** (hub only) return stock to the same batches and remove the sale from its original date's report.

## On screen

- **Till.** Tap a key to add a dish, `/` to search. Tables and rooms can each hold a running order. Running orders live in that till's browser until paid, so a second till does not see them, and stock only moves on payment.
- **Plates** are drawn from the recipe by weight, so they change when the recipe does. New ingredients get a spare colour; add one in `src/Plate.tsx`.
- **Chart.** Click a day to open it, drag to zoom. `Ctrl+K` finds any screen, dish or monthly report.

## Code

`server/core.ts` business rules, `server/reports.ts` reports, `server/app.ts` API and access, `server/db.ts` schema,
`src/hub` and `src/hotel` screens. `npm test` runs the rule tests, `npm run dev` runs with live reload on port 5173.
