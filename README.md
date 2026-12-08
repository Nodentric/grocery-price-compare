# Grocery Price Compare

Add the groceries you need to buy and compare their prices at four Sri
Lankan supermarkets — Keells, Cargills, Arpico and SPAR — with per-store
basket totals and the cheapest store highlighted, so you can see at a
glance where your whole basket costs least.

This is a standalone app built for Vercel. It is a plain Vite + React
app (JavaScript, no TypeScript, no Bun, no Muse SDK), with a Vercel
serverless function for live price fetching. Your basket is saved in
the browser's localStorage — no database is needed.

## How it works

- Add grocery items with a quantity and an optional brand/size note, or
  tap a Staples chip (Rice 1kg, White sugar 1kg, Milk powder 400g, …).
- Prices are fetched live from each supermarket's own online store:
  SPAR (`spar2u.lk`, Shopify) and Arpico (`myarpico.com`, OpenCart) are
  read directly by the serverless function in `api/prices.js`.
- Keells and Cargills block plain automated access (Cloudflare /
  session-gated sites), so they are shown as **unavailable** with a link
  to check on their own sites. **A price is never invented** — if a
  fetch fails, that store shows "Couldn't fetch" / "No match" and the
  totals say "checked so far" until all four stores resolve.
- Each item shows the matched product, price, pack size and a link to
  the store, with alternative matches you can swap in ("Use this").
- Refresh one item or the whole basket. Totals use the highlighted
  match for each item.

## Deploy on Vercel

1. In Vercel, **Add New → Project → Import** this GitHub repository.
2. Framework preset: **Vite** (Vercel detects it from `vercel.json`).
3. Build command: `npm run build`
4. Output directory: `dist`
5. Deploy. No environment variables are needed for v1.

The API route is `GET /api/prices?item=Rice%201kg` — it returns JSON
with a `stores` object for `spar`, `arpico`, `keells` and `cargills`.

## Run locally

```bash
npm install
npm run dev        # http://localhost:5173 (API route needs `vercel dev`)
npm run build      # builds the client into dist/
npm run preview    # serves the built client
```

To test the price API locally, use the Vercel CLI:

```bash
npx vercel dev
# then open http://localhost:3000/api/prices?item=Rice%201kg
```

## Layout

- `src/App.jsx` — the whole UI (basket, verdict, add form, store rows)
- `src/styles.css` — paper-grey / ink + one deep green theme, dark mode
- `src/main.jsx` — React entry point
- `api/prices.js` — Vercel serverless function (Node) that fetches
  SPAR + Arpico live and returns Keells/Cargills as unavailable
- `vercel.json` — Vite framework, `npm run build`, output `dist`

## Known limits

- Keells and Cargills cannot be fetched by a plain serverless function;
  they need a real browser (which Vercel functions don't provide). Their
  prices are therefore unavailable in this build, with a link out to
  each store's own search. If those two ever publish an accessible
  search API, `api/prices.js` is the one file to extend.
- SPAR and Arpico prices depend on those sites' current search-page
  markup; if a site redesigns, the parsers in `api/prices.js` may need
  updating. A failed parse returns "Couldn't fetch", never a fake price.
