// Vercel serverless function: GET /api/prices?item=Rice%201kg
//
// Fetches live prices from the supermarkets' own online stores:
//   - SPAR (spar2u.lk, Shopify) and Arpico (myarpico.com, OpenCart)
//     are read directly from their public search pages.
//   - Keells and Cargills block plain automated access (Cloudflare /
//     session-gated sites), so they are returned as `unavailable` with
//     a link to the store's own search page. A price is NEVER invented.
//
// Response shape:
//   { item, fetchedAt, stores: { spar: {status, quotes, searchUrl},
//     arpico: {...}, keells: {...}, cargills: {...} } }
// status: "found" | "not_found" | "failed" | "unavailable"
// quote:  { productName, priceLkr, unitLabel, productUrl, inStock, fetchedAt }

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

async function fetchText(url, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": UA, Accept: "text/html,application/json" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function tokens(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

function scoreMatch(query, productName) {
  const q = tokens(query);
  if (q.length === 0) return 0;
  const p = tokens(productName);
  let hits = 0;
  for (const qt of q) {
    if (p.some((pt) => pt === qt || pt.startsWith(qt) || qt.startsWith(pt))) hits++;
  }
  return hits / q.length;
}

const SIZE_RE = /(\d+(?:\.\d+)?\s?(?:kg|g|ml|l|litre|liter|pcs|pack|eggs?|s)\b)/i;

function sizeFromName(name) {
  const m = name.match(SIZE_RE);
  return m?.[1] ? m[1].replace(/\s+/, " ").trim() : null;
}

function rankCandidates(query, raw, minScore = 0.5) {
  return raw
    .map((c) => ({ c, s: scoreMatch(query, c.productName) }))
    .filter(({ s }) => s >= minScore)
    .sort((a, b) => b.s - a.s || a.c.productName.length - b.c.productName.length)
    .slice(0, 3)
    .map(({ c }) => c);
}

// --- SPAR: Shopify suggest JSON first, then the search HTML --------------
async function fetchSpar(query) {
  const fetchedAt = new Date().toISOString();
  // 1) Shopify predictive-search JSON (light, structured)
  try {
    const url = `https://spar2u.lk/search/suggest.json?q=${encodeURIComponent(
      query,
    )}&resources[type]=product&resources[limit]=10`;
    const text = await fetchText(url, 15000);
    const data = JSON.parse(text);
    const products = data?.resources?.results?.products ?? [];
    const raw = products
      .map((p) => {
        const price = parseFloat(String(p.price ?? "").replace(/,/g, ""));
        if (!p.title || !Number.isFinite(price) || price <= 0) return null;
        return {
          productName: String(p.title).replace(/\s+/g, " ").trim(),
          priceLkr: price,
          unitLabel: sizeFromName(String(p.title)),
          productUrl: p.url ? `https://spar2u.lk${String(p.url).split("?")[0]}` : null,
          inStock: true,
          fetchedAt,
        };
      })
      .filter(Boolean);
    const ranked = rankCandidates(query, raw);
    if (ranked.length > 0) return ranked;
  } catch {
    // Fall through to the HTML search page.
  }
  // 2) HTML search page (the parser proven against the live site)
  const url = `https://spar2u.lk/search?q=${encodeURIComponent(query)}&type=product`;
  const html = await fetchText(url);
  const byPath = new Map();
  const cardRe =
    /<a\s+href="(\/products\/[^"?]+)[^"]*"[^>]*?class="full-unstyled-link"[^>]*>\s*([^<]{2,120}?)\s*<\/a>/g;
  let m;
  while ((m = cardRe.exec(html)) !== null) {
    const path = m[1];
    const name = (m[2] ?? "").replace(/\s+/g, " ").trim();
    if (!path || !name) continue;
    const seg = html.slice(m.index, m.index + 8000);
    const priceM = seg.match(/price-item--regular">\s*Rs\s*([\d,]+(?:\.\d{2})?)/);
    if (!priceM?.[1]) continue;
    const price = parseFloat(priceM[1].replace(/,/g, ""));
    if (!Number.isFinite(price) || price <= 0) continue;
    byPath.set(path, {
      productName: name,
      priceLkr: price,
      unitLabel: sizeFromName(name),
      productUrl: `https://spar2u.lk${path}`,
      inStock: true,
      fetchedAt,
    });
    if (byPath.size >= 24) break;
  }
  return rankCandidates(query, [...byPath.values()]);
}

// --- Arpico: OpenCart search page ----------------------------------------
async function fetchArpico(query) {
  const fetchedAt = new Date().toISOString();
  const url = `https://myarpico.com/index.php?route=product/search&search=${encodeURIComponent(
    query,
  )}&limit=24`;
  const html = await fetchText(url);
  const out = [];
  const titleRe =
    /<h4 class="product-title"><a href="([^"]+)">([^<]{2,120})<\/a><\/h4>/g;
  let m;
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
      fetchedAt,
    });
    if (out.length >= 16) break;
  }
  return rankCandidates(query, out);
}

const STORE_SEARCH = {
  spar: (q) => `https://spar2u.lk/search?q=${encodeURIComponent(q)}&type=product`,
  arpico: (q) =>
    `https://myarpico.com/index.php?route=product/search&search=${encodeURIComponent(q)}&limit=24`,
  keells: (q) => `https://www.keellssuper.com/search?query=${encodeURIComponent(q)}`,
  cargills: (q) => `https://cargillsonline.com/search?query=${encodeURIComponent(q)}`,
};

const UNAVAILABLE = {
  keells: "Keells blocks automated price checks, so this price can't be fetched here. Check it on Keells' own site.",
  cargills:
    "Cargills blocks automated price checks, so this price can't be fetched here. Check it on Cargills' own site.",
};

export default async function handler(req, res) {
  const item = String(req.query?.item ?? "").trim().slice(0, 80);
  if (!item) {
    res.status(400).json({ error: "Pass ?item=, e.g. /api/prices?item=Rice%201kg" });
    return;
  }

  const fetchedAt = new Date().toISOString();
  const stores = {};

  const jobs = [
    ["spar", () => fetchSpar(item)],
    ["arpico", () => fetchArpico(item)],
  ];
  const results = await Promise.allSettled(jobs.map(([, fn]) => fn()));
  results.forEach((r, i) => {
    const store = jobs[i][0];
    const searchUrl = STORE_SEARCH[store](item);
    if (r.status === "fulfilled" && r.value.length > 0) {
      stores[store] = { status: "found", quotes: r.value, searchUrl, checkedAt: fetchedAt };
    } else if (r.status === "fulfilled") {
      stores[store] = {
        status: "not_found",
        quotes: [],
        searchUrl,
        checkedAt: fetchedAt,
        message: `No match for "${item}" in that store's online catalogue.`,
      };
    } else {
      stores[store] = {
        status: "failed",
        quotes: [],
        searchUrl,
        checkedAt: fetchedAt,
        message: "That store's site didn't respond. Try Refresh.",
      };
    }
  });

  for (const store of ["keells", "cargills"]) {
    stores[store] = {
      status: "unavailable",
      quotes: [],
      searchUrl: STORE_SEARCH[store](item),
      checkedAt: fetchedAt,
      message: UNAVAILABLE[store],
    };
  }

  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({ item, fetchedAt, stores });
}
