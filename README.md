# Grocery Price Compare

A grocery price comparison app for Sri Lanka. Add the items you need to buy
and it shows the price of each item at four supermarkets — Keells, Cargills,
Arpico and SPAR — with per-store basket totals and the cheapest store
highlighted, so you can see at a glance where your whole basket costs least.

## How it works

- Add grocery items to your basket (with quantity and an optional note).
- Prices are fetched from each supermarket's own online store: SPAR and
  Arpico are read directly; Keells and Cargills, whose sites block plain
  automated access, are read by a browsing agent.
- Each item shows the matched product, price, pack size and a link to the
  store, with alternative matches you can swap in.
- Prices refresh daily and on demand (Refresh button / per-item refresh).
- Keells and Cargills prices can take a while to arrive; a check that does
  not resolve within 10 minutes becomes a retryable timed-out state rather
  than an invented price.

## Important: this will NOT run as-is on GitHub Pages

This is a Muse full-stack app (a "space"), not a static site. It is a React
client (`client/`) plus server actions (`server/src/actions.ts`) backed by a
database (Drizzle schema and migrations in `drizzle/`), with a scheduled
daily price refresh. It needs its server, database and scheduled refresh to
run, so it cannot be deployed by serving the files from GitHub Pages or any
other static host.

This repository is a **code backup** of the app as built in Muse.

## Tech

- TypeScript, React 19, Tailwind CSS 4, Recharts, TanStack Query
- Server: Bun, Drizzle ORM
- Package manager: Bun 1.3.10 (`bun run typecheck`, `bun run build`)

## Layout

- `client/` — React client (entry `client/src/App.tsx`)
- `server/src/` — server actions and database schema
- `drizzle/` — SQL migrations
- `AGENTS.md` — notes for the Muse builder that maintains this artifact
