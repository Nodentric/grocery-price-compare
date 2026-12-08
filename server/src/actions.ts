// Actions for Grocery Price Compare.
//
// The user's basket lives in basket_items. For each item we fetch the
// current price from each supermarket's own store:
//   - SPAR (spar2u.lk, Shopify) and Arpico (myarpico.com, OpenCart) are
//     fetched directly server-side from their public search pages.
//   - Keells (keellssuper.com) and Cargills (cargillsonline.com) sit
//     behind JS apps / bot checks that block plain HTTP, so a browsing
//     agent task reads them and saves results via saveAgentPrices.
// Every quote is stored with the store's own product name, price (LKR),
// and the time it was fetched; nothing is invented or carried over.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, eq } from "drizzle-orm";
import * as schema from "./schema";

const STORES = ["keells", "cargills", "arpico", "spar"] as const;
type Store = (typeof STORES)[number];
const AGENT_STORES: Store[] = ["keells", "cargills"];

const STORE_NAMES: Record<Store, string> = {
  keells: "Keells",
  cargills: "Cargills Food City",
  arpico: "Arpico",
  spar: "SPAR",
};

// ---------------------------------------------------------------------------
// Fetch helpers
// ---------------------------------------------------------------------------

async function fetchText(url: string, timeoutMs = 25000): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
        Accept: "text/html,application/json",
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

/** Fraction of query tokens found in the product name (prefix-tolerant). */
function scoreMatch(query: string, productName: string): number {
  const q = tokens(query);
  if (q.length === 0) return 0;
  const p = tokens(productName);
  let hits = 0;
  for (const qt of q) {
    if (p.some((pt) => pt === qt || pt.startsWith(qt) || qt.startsWith(pt))) {
      hits++;
    }
  }
  return hits / q.length;
}

const SIZE_RE =
  /(\d+(?:\.\d+)?\s?(?:kg|g|ml|l|litre|liter|pcs|pack|eggs?|s)\b)/i;

function sizeFromName(name: string): string | null {
  const m = name.match(SIZE_RE);
  const size = m?.[1];
  return size ? size.replace(/\s+/, " ").trim() : null;
}

interface Candidate {
  productName: string;
  priceLkr: number;
  unitLabel: string | null;
  productUrl: string | null;
  inStock: boolean;
}

function rankCandidates(
  query: string,
  raw: Candidate[],
  minScore = 0.5,
): Candidate[] {
  return raw
    .map((c) => ({ c, s: scoreMatch(query, c.productName) }))
    .filter(({ s }) => s >= minScore)
    .sort((a, b) => b.s - a.s || a.c.productName.length - b.c.productName.length)
    .slice(0, 3)
    .map(({ c }) => c);
}

// --- SPAR: Shopify storefront search page (server-rendered cards) ---------
async function fetchSpar(query: string): Promise<Candidate[]> {
  const url = `https://spar2u.lk/search?q=${encodeURIComponent(query)}&type=product`;
  const html = await fetchText(url);
  const byPath = new Map<string, Candidate>();
  const cardRe =
    /<a\s+href="(\/products\/[^"?]+)[^"]*"[^>]*?class="full-unstyled-link"[^>]*>\s*([^<]{2,120}?)\s*<\/a>/g;
  let m: RegExpExecArray | null;
  while ((m = cardRe.exec(html)) !== null) {
    const path = m[1];
    const name = (m[2] ?? "").replace(/\s+/g, " ").trim();
    if (!path || !name) continue;
    const seg = html.slice(m.index, m.index + 8000);
    const priceM = seg.match(
      /price-item--regular">\s*Rs\s*([\d,]+(?:\.\d{2})?)/,
    );
    const priceText = priceM?.[1];
    if (!priceText) continue;
    const price = parseFloat(priceText.replace(/,/g, ""));
    if (!Number.isFinite(price) || price <= 0) continue;
    byPath.set(path, {
      productName: name,
      priceLkr: price,
      unitLabel: sizeFromName(name),
      productUrl: `https://spar2u.lk${path}`,
      inStock: true,
    });
    if (byPath.size >= 24) break;
  }
  return rankCandidates(query, [...byPath.values()]);
}

// --- Arpico: OpenCart search page ------------------------------------------
async function fetchArpico(query: string): Promise<Candidate[]> {
  const url = `https://myarpico.com/index.php?route=product/search&search=${encodeURIComponent(query)}&limit=24`;
  const html = await fetchText(url);
  const out: Candidate[] = [];
  const titleRe =
    /<h4 class="product-title"><a href="([^"]+)">([^<]{2,120})<\/a><\/h4>/g;
  let m: RegExpExecArray | null;
  while ((m = titleRe.exec(html)) !== null) {
    const href = (m[1] ?? "").replace(/&amp;/g, "&");
    const name = (m[2] ?? "").replace(/\s+/g, " ").trim();
    if (!name) continue;
    const seg = html.slice(m.index, m.index + 3000);
    const priceM =
      seg.match(/price-new">\s*₨\s*([\d,]+(?:\.\d{2})?)/) ??
      seg.match(/class="price">\s*₨\s*([\d,]+(?:\.\d{2})?)/);
    if (!priceM || !priceM[1]) continue;
    const price = parseFloat(priceM[1].replace(/,/g, ""));
    if (!Number.isFinite(price) || price <= 0) continue;
    out.push({
      productName: name,
      priceLkr: price,
      unitLabel: sizeFromName(name),
      productUrl: href || null,
      inStock: true,
    });
    if (out.length >= 16) break;
  }
  return rankCandidates(query, out);
}

// ---------------------------------------------------------------------------
// Persistence helpers
// ---------------------------------------------------------------------------

type Db = ReturnType<Ctx["db"]>;

async function saveStoreResult(
  db: Db,
  itemId: number,
  store: Store,
  status: "found" | "not_found" | "failed",
  candidates: Candidate[],
  message: string | null,
): Promise<void> {
  const now = new Date();
  await db
    .delete(schema.priceQuotes)
    .where(
      and(
        eq(schema.priceQuotes.basketItemId, itemId),
        eq(schema.priceQuotes.store, store),
      ),
    );
  await db
    .delete(schema.priceChecks)
    .where(
      and(
        eq(schema.priceChecks.basketItemId, itemId),
        eq(schema.priceChecks.store, store),
      ),
    );
  if (status === "found") {
    for (const [i, c] of candidates.entries()) {
      await db.insert(schema.priceQuotes).values({
        basketItemId: itemId,
        store,
        productName: c.productName,
        priceLkr: c.priceLkr,
        unitLabel: c.unitLabel,
        productUrl: c.productUrl,
        inStock: c.inStock,
        isSelected: i === 0,
        fetchedAt: now,
      });
    }
  }
  await db.insert(schema.priceChecks).values({
    basketItemId: itemId,
    store,
    status,
    message,
    checkedAt: now,
  });
}

async function markPending(db: Db, itemId: number, store: Store): Promise<void> {
  await db
    .delete(schema.priceChecks)
    .where(
      and(
        eq(schema.priceChecks.basketItemId, itemId),
        eq(schema.priceChecks.store, store),
      ),
    );
  await db.insert(schema.priceChecks).values({
    basketItemId: itemId,
    store,
    status: "pending",
    message: null,
    checkedAt: new Date(),
  });
}

/** Fetch SPAR + Arpico directly for one item. Never throws. */
async function refreshDirectStores(
  db: Db,
  item: { id: number; name: string },
): Promise<void> {
  const jobs: [Store, () => Promise<Candidate[]>][] = [
    ["spar", () => fetchSpar(item.name)],
    ["arpico", () => fetchArpico(item.name)],
  ];
  await Promise.all(
    jobs.map(async ([store, fn]) => {
      try {
        const candidates = await fn();
        if (candidates.length > 0) {
          await saveStoreResult(db, item.id, store, "found", candidates, null);
        } else {
          await saveStoreResult(
            db,
            item.id,
            store,
            "not_found",
            [],
            `No match for “${item.name}” in ${STORE_NAMES[store]}'s online catalogue.`,
          );
        }
      } catch (e) {
        await saveStoreResult(
          db,
          item.id,
          store,
          "failed",
          [],
          `${STORE_NAMES[store]}'s site didn't respond. Try Refresh.`,
        );
        console.error(`fetch ${store} for "${item.name}" failed`, e);
      }
    }),
  );
}

/** Ask a browsing agent to read Keells + Cargills for the given items. */
async function spawnAgentFetch(
  ctx: Ctx,
  db: Db,
  items: { id: number; name: string }[],
): Promise<void> {
  if (items.length === 0) return;
  for (const item of items) {
    for (const store of AGENT_STORES) {
      await markPending(db, item.id, store);
    }
  }
  const list = items.map((i) => `- itemId ${i.id}: "${i.name}"`).join("\n");
  const message = [
    "You are fetching live grocery prices from two Sri Lankan supermarket websites that block automated HTTP clients. Use your browser tools only; do not sign in and do not buy anything.",
    "",
    "For EACH item below, do BOTH stores:",
    list,
    "",
    "Store 1: Keells — https://www.keellssuper.com/ — use its search for the item name.",
    "Store 2: Cargills — https://cargillsonline.com/ — use its search for the item name.",
    "",
    "For each item + store, pick the closest-matching product a shopper would mean (prefer the common pack size; for a generic name like 'rice' pick the standard 1kg option). Record: the exact product name shown, its price in Sri Lankan Rupees (a number, no commas), the pack size/unit if shown (e.g. '1kg', '400g', '1L'), and the full product page URL you read the price on. You may include up to 3 candidate matches per item + store, best match first.",
    "If a store's search shows no matching product, report status not_found for that pair. If a site will not load after a genuine attempt, report status failed. Never guess or estimate a price — only report prices you actually saw on the page.",
    "",
    "Report every item + store pair in ONE call to the save action, with results shaped as: { itemId, store: 'keells' | 'cargills', status: 'found' | 'not_found' | 'failed', candidates: [{ productName, priceLkr, unitLabel, productUrl, inStock }] }.",
  ].join("\n");
  const dedupeKey = `agent-prices:${items
    .map((i) => i.id)
    .sort((a, b) => a - b)
    .join(",")}`;
  const res = await ctx.agent.spawnTask(message, {
    expectsAction: "saveAgentPrices",
    dedupeKey,
  });
  if (!res.ok) {
    for (const item of items) {
      for (const store of AGENT_STORES) {
        await saveStoreResult(
          db,
          item.id,
          store,
          "failed",
          [],
          `${STORE_NAMES[store]} price check couldn't start. Try Refresh.`,
        );
      }
    }
  }
}

/** Full refresh for one item: direct stores inline, agent stores async. */
async function refreshItemAll(
  ctx: Ctx,
  db: Db,
  item: { id: number; name: string },
): Promise<void> {
  await refreshDirectStores(db, item);
  await spawnAgentFetch(ctx, db, [item]);
}

// ---------------------------------------------------------------------------
// Response shapes
// ---------------------------------------------------------------------------

const quoteOut = z.object({
  id: z.number(),
  productName: z.string(),
  priceLkr: z.number(),
  unitLabel: z.string().nullable(),
  productUrl: z.string().nullable(),
  inStock: z.boolean(),
  isSelected: z.boolean(),
  fetchedAt: z.string(),
});

const storeOut = z.object({
  store: z.enum(STORES),
  status: z.enum(["pending", "found", "not_found", "failed", "none"]),
  message: z.string().nullable(),
  checkedAt: z.string().nullable(),
  quotes: z.array(quoteOut),
});

const basketResponse = z.object({
  items: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      quantity: z.number(),
      unitNote: z.string().nullable(),
      createdAt: z.string(),
      stores: z.array(storeOut),
    }),
  ),
  totals: z.array(
    z.object({
      store: z.enum(STORES),
      totalLkr: z.number().nullable(),
      pricedCount: z.number(),
      itemCount: z.number(),
      complete: z.boolean(),
    }),
  ),
  cheapestStore: z.enum(STORES).nullable(),
  allStoresComplete: z.boolean(),
  anyPending: z.boolean(),
});

type BasketResponse = z.infer<typeof basketResponse>;

async function buildBasket(db: Db): Promise<BasketResponse> {
  const items = await db
    .select()
    .from(schema.basketItems)
    .orderBy(asc(schema.basketItems.id));
  const quotes = await db.select().from(schema.priceQuotes);
  const checks = await db.select().from(schema.priceChecks);

  let anyPending = false;
  const PENDING_TIMEOUT_MS = 10 * 60 * 1000;
  const outItems = items.map((item) => {
    const stores = STORES.map((store): z.infer<typeof storeOut> => {
      const check = checks.find(
        (c) => c.basketItemId === item.id && c.store === store,
      );
      // A check left pending too long (the browsing agent never reported
      // back) resolves to a failed state the user can retry, so no store
      // cell spins forever.
      const stalePending =
        check?.status === "pending" &&
        Date.now() - check.checkedAt.getTime() > PENDING_TIMEOUT_MS;
      if (check?.status === "pending" && !stalePending) anyPending = true;
      const storeQuotes = quotes
        .filter((q) => q.basketItemId === item.id && q.store === store)
        .sort((a, b) => Number(b.isSelected) - Number(a.isSelected));
      return {
        store,
        status: !check ? "none" : stalePending ? "failed" : check.status,
        message: stalePending
          ? "That check timed out — tap Refresh to try again."
          : (check?.message ?? null),
        checkedAt: check ? check.checkedAt.toISOString() : null,
        quotes: storeQuotes.map((q) => ({
          id: q.id,
          productName: q.productName,
          priceLkr: q.priceLkr,
          unitLabel: q.unitLabel,
          productUrl: q.productUrl,
          inStock: q.inStock,
          isSelected: q.isSelected,
          fetchedAt: q.fetchedAt.toISOString(),
        })),
      };
    });
    return {
      id: item.id,
      name: item.name,
      quantity: item.quantity,
      unitNote: item.unitNote,
      createdAt: item.createdAt.toISOString(),
      stores,
    };
  });

  const totals = STORES.map((store) => {
    let sum = 0;
    let priced = 0;
    for (const item of items) {
      const sel = quotes.find(
        (q) =>
          q.basketItemId === item.id && q.store === store && q.isSelected,
      );
      if (sel) {
        sum += sel.priceLkr * item.quantity;
        priced++;
      }
    }
    return {
      store,
      totalLkr: priced > 0 ? Math.round(sum * 100) / 100 : null,
      pricedCount: priced,
      itemCount: items.length,
      complete: items.length > 0 && priced === items.length,
    };
  });

  const completeTotals = totals.filter((t) => t.complete && t.totalLkr != null);
  const cheapestStore =
    completeTotals.length > 0
      ? completeTotals.reduce((a, b) =>
          (a.totalLkr ?? Infinity) <= (b.totalLkr ?? Infinity) ? a : b,
        ).store
      : null;
  const allStoresComplete =
    totals.length > 0 && totals.every((t) => t.complete);

  return { items: outItems, totals, cheapestStore, allStoresComplete, anyPending };
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export const Actions = {
  getBasket: defineAction({
    description:
      "Returns the user's grocery basket with the latest fetched prices from Keells, Cargills, Arpico and SPAR, per-store totals and the cheapest store.",
    request: z.object({}),
    response: basketResponse,
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      return buildBasket(db);
    },
  }),

  addItem: defineAction({
    description:
      "Adds one grocery item to the basket and fetches its current prices from all four supermarkets.",
    request: z.object({
      name: z.string().trim().min(1).max(80),
      quantity: z.number().positive().max(999).default(1),
      unitNote: z.string().trim().max(40).optional(),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const inserted = await db
        .insert(schema.basketItems)
        .values({
          name: args.name,
          quantity: args.quantity,
          unitNote: args.unitNote ?? null,
        })
        .returning({ id: schema.basketItems.id });
      const row = inserted[0];
      if (!row) throw new Error("addItem: insert returned no rows");
      await refreshItemAll(ctx, db, { id: row.id, name: args.name });
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateItem: defineAction({
    description:
      "Edits a basket item's quantity or note, or renames it (a rename re-fetches prices for the new name).",
    request: z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(1).max(80).optional(),
      quantity: z.number().positive().max(999).optional(),
      unitNote: z.string().trim().max(40).nullable().optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.basketItems)
        .where(eq(schema.basketItems.id, args.id));
      const item = existing[0];
      if (!item) throw new Error("That item is no longer in your basket.");
      const renamed = args.name !== undefined && args.name !== item.name;
      await db
        .update(schema.basketItems)
        .set({
          ...(args.name !== undefined ? { name: args.name } : {}),
          ...(args.quantity !== undefined ? { quantity: args.quantity } : {}),
          ...(args.unitNote !== undefined ? { unitNote: args.unitNote } : {}),
        })
        .where(eq(schema.basketItems.id, args.id));
      if (renamed && args.name) {
        await db
          .delete(schema.priceQuotes)
          .where(eq(schema.priceQuotes.basketItemId, args.id));
        await db
          .delete(schema.priceChecks)
          .where(eq(schema.priceChecks.basketItemId, args.id));
        await refreshItemAll(ctx, db, { id: args.id, name: args.name });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  removeItem: defineAction({
    description: "Removes one item and its prices from the basket.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.priceQuotes)
        .where(eq(schema.priceQuotes.basketItemId, args.id));
      await db
        .delete(schema.priceChecks)
        .where(eq(schema.priceChecks.basketItemId, args.id));
      await db
        .delete(schema.basketItems)
        .where(eq(schema.basketItems.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  selectQuote: defineAction({
    description:
      "Chooses which matched product counts for an item at a store (when several matches were found).",
    request: z.object({ quoteId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.priceQuotes)
        .where(eq(schema.priceQuotes.id, args.quoteId));
      const quote = rows[0];
      if (!quote) throw new Error("That price match no longer exists.");
      await db
        .update(schema.priceQuotes)
        .set({ isSelected: false })
        .where(
          and(
            eq(schema.priceQuotes.basketItemId, quote.basketItemId),
            eq(schema.priceQuotes.store, quote.store),
          ),
        );
      await db
        .update(schema.priceQuotes)
        .set({ isSelected: true })
        .where(eq(schema.priceQuotes.id, args.quoteId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  refreshItem: defineAction({
    description:
      "Re-fetches the current prices for one basket item from all four supermarkets.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.basketItems)
        .where(eq(schema.basketItems.id, args.id));
      const item = rows[0];
      if (!item) throw new Error("That item is no longer in your basket.");
      await refreshItemAll(ctx, db, { id: item.id, name: item.name });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  refreshAllPrices: defineAction({
    description:
      "Re-fetches current prices for every basket item from Keells, Cargills, Arpico and SPAR. Runs daily on a schedule and from the Refresh button.",
    request: z.object({}),
    response: z.object({ itemCount: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const items = await db
        .select()
        .from(schema.basketItems)
        .orderBy(asc(schema.basketItems.id));
      for (const item of items) {
        await refreshDirectStores(db, { id: item.id, name: item.name });
      }
      await spawnAgentFetch(
        ctx,
        db,
        items.map((i) => ({ id: i.id, name: i.name })),
      );
      ctx.invalidateQueries();
      return { itemCount: items.length };
    },
  }),

  saveAgentPrices: defineAction({
    description:
      "Saves Keells and Cargills prices read from the stores' own websites by the browsing agent task.",
    request: z.object({
      results: z
        .array(
          z.object({
            itemId: z.number().int().positive(),
            store: z.enum(["keells", "cargills"]),
            status: z.enum(["found", "not_found", "failed"]),
            candidates: z
              .array(
                z.object({
                  productName: z.string().trim().min(1).max(200),
                  priceLkr: z.number().positive().max(10_000_000),
                  unitLabel: z.string().trim().max(60).nullable().optional(),
                  productUrl: z.string().trim().max(1000).nullable().optional(),
                  inStock: z.boolean().default(true),
                }),
              )
              .max(5)
              .default([]),
          }),
        )
        .min(1)
        .max(200),
    }),
    response: z.object({ saved: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      let saved = 0;
      for (const r of args.results) {
        const itemRows = await db
          .select({ id: schema.basketItems.id })
          .from(schema.basketItems)
          .where(eq(schema.basketItems.id, r.itemId));
        if (itemRows.length === 0) continue;
        const candidates: Candidate[] = r.candidates.map((c) => ({
          productName: c.productName,
          priceLkr: c.priceLkr,
          unitLabel: c.unitLabel ?? sizeFromName(c.productName),
          productUrl: c.productUrl ?? null,
          inStock: c.inStock,
        }));
        const status =
          r.status === "found" && candidates.length === 0
            ? "not_found"
            : r.status;
        await saveStoreResult(
          db,
          r.itemId,
          r.store,
          status,
          candidates.slice(0, 3),
          status === "not_found"
            ? `No match found in ${STORE_NAMES[r.store]}'s online store.`
            : status === "failed"
              ? `${STORE_NAMES[r.store]}'s site couldn't be read this time. Try Refresh.`
              : null,
        );
        saved++;
      }
      ctx.invalidateQueries();
      return { saved };
    },
  }),
} satisfies ActionsModule;
