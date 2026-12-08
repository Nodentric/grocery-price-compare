import { useEffect, useMemo, useState } from "react";

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

const STORE_ORDER = ["keells", "cargills", "arpico", "spar"];

const STORE_META = {
  keells: {
    name: "Keells",
    short: "Keells",
    color: "#1e8e4f",
    home: "https://www.keellssuper.com/",
  },
  cargills: {
    name: "Cargills Food City",
    short: "Cargills",
    color: "#c8102e",
    home: "https://cargillsonline.com/",
  },
  arpico: {
    name: "Arpico",
    short: "Arpico",
    color: "#1d6fb8",
    home: "https://myarpico.com/",
  },
  spar: {
    name: "SPAR",
    short: "SPAR",
    color: "#007a33",
    home: "https://spar2u.lk/",
  },
};

const QUICK_ADD = [
  "Rice 1kg",
  "White sugar 1kg",
  "Milk powder 400g",
  "Dhal 1kg",
  "Eggs 10",
  "Bread",
  "Coconut oil 1L",
  "Tea 400g",
  "Chicken 1kg",
  "Chilli powder 100g",
];

const STORAGE_KEY = "gpc-basket-v1";

function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function emptyStores() {
  const out = {};
  for (const s of STORE_ORDER) out[s] = { status: "none", quotes: [], checkedAt: null };
  return out;
}

function rs(n) {
  return `Rs ${Number(n).toLocaleString("en-LK", {
    maximumFractionDigits: Number(n) % 1 === 0 ? 0 : 2,
  })}`;
}

function timeAgo(iso) {
  if (!iso) return "";
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

function searchUrl(store, itemName) {
  const q = encodeURIComponent(itemName);
  if (store === "spar") return `https://spar2u.lk/search?q=${q}&type=product`;
  if (store === "arpico")
    return `https://myarpico.com/index.php?route=product/search&search=${q}&limit=24`;
  if (store === "keells") return `https://www.keellssuper.com/search?query=${q}`;
  return `https://cargillsonline.com/search?query=${q}`;
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export function App() {
  const [items, setItems] = useState(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [busyIds, setBusyIds] = useState({});

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      /* storage full / unavailable — basket still works for this session */
    }
  }, [items]);

  const fetchPrices = async (item) => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== item.id) return it;
        const stores = {};
        for (const s of STORE_ORDER) {
          stores[s] = { ...(it.stores?.[s] ?? { quotes: [] }), status: "pending" };
        }
        return { ...it, stores };
      }),
    );
    try {
      const res = await fetch(`/api/prices?item=${encodeURIComponent(item.name)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setItems((prev) =>
        prev.map((it) => {
          if (it.id !== item.id) return it;
          const stores = {};
          for (const s of STORE_ORDER) {
            const got = data.stores?.[s];
            stores[s] = got
              ? {
                  status: got.status,
                  quotes: (got.quotes ?? []).map((q, i) => ({ ...q, isSelected: i === 0 })),
                  checkedAt: got.checkedAt ?? data.fetchedAt ?? null,
                  message: got.message ?? null,
                  searchUrl: got.searchUrl ?? searchUrl(s, item.name),
                }
              : { status: "failed", quotes: [], checkedAt: new Date().toISOString(), message: "That store's site didn't respond. Try Refresh.", searchUrl: searchUrl(s, item.name) };
          }
          return { ...it, stores };
        }),
      );
    } catch {
      // The API route isn't available (e.g. plain static preview): never
      // invent prices — mark the fetchable stores failed and the blocked
      // stores unavailable, both with a link to check on the store's site.
      setItems((prev) =>
        prev.map((it) => {
          if (it.id !== item.id) return it;
          const stores = {};
          for (const s of STORE_ORDER) {
            stores[s] = {
              status: s === "keells" || s === "cargills" ? "unavailable" : "failed",
              quotes: it.stores?.[s]?.quotes ?? [],
              checkedAt: new Date().toISOString(),
              message:
                s === "keells" || s === "cargills"
                  ? "This store blocks automated price checks. Check it on the store's own site."
                  : "Prices couldn't be fetched right now. Try Refresh.",
              searchUrl: searchUrl(s, item.name),
            };
          }
          return { ...it, stores };
        }),
      );
    }
  };

  const addItem = async (name, quantity, note) => {
    const item = {
      id: uid(),
      name: name.trim(),
      quantity: Math.max(1, Number(quantity) || 1),
      note: note?.trim() || "",
      createdAt: new Date().toISOString(),
      stores: emptyStores(),
    };
    setItems((prev) => [...prev, item]);
    await fetchPrices(item);
    return item;
  };

  const refreshItem = async (item) => {
    setBusyIds((b) => ({ ...b, [item.id]: true }));
    try {
      await fetchPrices(item);
    } finally {
      setBusyIds((b) => ({ ...b, [item.id]: false }));
    }
  };

  const refreshAll = async () => {
    if (items.length === 0 || refreshingAll) return;
    setRefreshingAll(true);
    try {
      for (const item of items) await fetchPrices(item);
    } finally {
      setRefreshingAll(false);
    }
  };

  const updateItem = (id, patch, refetch = false) => {
    let next = null;
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        next = { ...it, ...patch };
        return next;
      }),
    );
    if (refetch && next) fetchPrices(next);
  };

  const removeItem = (id) => setItems((prev) => prev.filter((it) => it.id !== id));

  const selectQuote = (itemId, store, index) => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it;
        const storeData = it.stores[store];
        if (!storeData) return it;
        return {
          ...it,
          stores: {
            ...it.stores,
            [store]: {
              ...storeData,
              quotes: storeData.quotes.map((q, i) => ({ ...q, isSelected: i === index })),
            },
          },
        };
      }),
    );
  };

  const totals = useMemo(() => {
    return STORE_ORDER.map((store) => {
      let sum = 0;
      let priced = 0;
      for (const item of items) {
        const sel = item.stores?.[store]?.quotes?.find((q) => q.isSelected);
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
  }, [items]);

  const anyPending = items.some((it) =>
    STORE_ORDER.some((s) => it.stores?.[s]?.status === "pending"),
  );
  const pricedStores = totals.filter((t) => t.totalLkr != null);
  const allComplete = items.length > 0 && totals.every((t) => t.complete);
  const winner =
    pricedStores.length > 0
      ? [...pricedStores].sort((a, b) => a.totalLkr - b.totalLkr)[0]
      : null;
  const priciest =
    pricedStores.length > 1
      ? [...pricedStores].sort((a, b) => b.totalLkr - a.totalLkr)[0]
      : null;
  const saving = winner && priciest ? priciest.totalLkr - winner.totalLkr : 0;

  return (
    <div className="page">
      <main className="wrap">
        {items.length > 0 && (
          <section aria-label="Basket totals by supermarket" className="verdict">
            <div className="verdict-top">
              <div style={{ minWidth: 0 }}>
                {winner ? (
                  <>
                    <p className="verdict-label">
                      {allComplete && !anyPending
                        ? "Cheapest for your whole basket"
                        : `Cheapest so far · ${pricedStores.length} of 4 stores priced`}
                    </p>
                    <div className="verdict-head">
                      <p className="verdict-name">{STORE_META[winner.store].name}</p>
                      <p className="verdict-total tnum">{rs(winner.totalLkr)}</p>
                    </div>
                    {saving > 0 && (
                      <p className="verdict-save">
                        You save <strong>{rs(saving)}</strong> vs the priciest store
                        {allComplete ? "" : " checked so far"}
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <p className="verdict-label">Basket totals</p>
                    <p className="verdict-head" style={{ fontSize: 22, fontWeight: 700, lineHeight: "28px" }}>
                      {anyPending ? "Fetching today's prices…" : "Some items couldn't be priced everywhere"}
                    </p>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={refreshAll}
                disabled={refreshingAll || items.length === 0}
                aria-label="Refresh all prices"
                className="btn-refresh"
              >
                <span className={refreshingAll ? "spin" : ""} aria-hidden="true">↻</span>
                Refresh
              </button>
            </div>

            <div className="bars">
              {[...totals]
                .sort((a, b) => {
                  if (a.totalLkr == null) return 1;
                  if (b.totalLkr == null) return -1;
                  return a.totalLkr - b.totalLkr;
                })
                .map((t) => {
                  const meta = STORE_META[t.store];
                  const isWinner = winner?.store === t.store;
                  const maxTotal = Math.max(...totals.map((x) => x.totalLkr ?? 0), 1);
                  const pct = t.totalLkr != null ? Math.max(4, Math.round((t.totalLkr / maxTotal) * 100)) : 0;
                  return (
                    <div key={t.store} className="bar-row">
                      <span className="bar-store">
                        <span aria-hidden="true" className="dot" style={{ backgroundColor: meta.color }} />
                        <span>{meta.short}</span>
                      </span>
                      <span className="bar-track">
                        <span
                          className="bar-fill"
                          style={{
                            width: `${pct}%`,
                            backgroundColor: isWinner ? "var(--accent)" : "var(--text)",
                            opacity: isWinner ? 1 : 0.25,
                          }}
                        />
                      </span>
                      <span className="bar-value">
                        <span className="bar-total tnum">{t.totalLkr != null ? rs(t.totalLkr) : "—"}</span>
                        <span className="bar-count">
                          {t.itemCount > 0 ? `${t.pricedCount}/${t.itemCount} items` : ""}
                        </span>
                      </span>
                    </div>
                  );
                })}
            </div>
          </section>
        )}

        <AddItemForm onAdd={addItem} />

        {items.length === 0 && (
          <div className="empty">
            <h2>Your basket is empty</h2>
            <p>
              Add an item above and you&apos;ll see today&apos;s prices from Keells,
              Cargills, Arpico and SPAR side by side.
            </p>
          </div>
        )}

        {items.length > 0 && (
          <section aria-label="Your basket and prices">
            <div className="basket-head">
              <h2>Your basket</h2>
              <span>
                {items.length} item{items.length > 1 ? "s" : ""}
              </span>
            </div>
            <div>
              {items.map((item) => (
                <ItemCard
                  key={item.id}
                  item={item}
                  busy={!!busyIds[item.id]}
                  onUpdate={updateItem}
                  onRemove={removeItem}
                  onRefresh={() => refreshItem(item)}
                  onSelectQuote={selectQuote}
                />
              ))}
            </div>
            <p className="footnote">
              Prices come from each supermarket&apos;s own online store and change
              during the day — check the store before you buy. Totals use the
              highlighted match for each item. Keells and Cargills block
              automated price checks, so their prices are shown as unavailable
              here with a link to check on their own sites — never guessed.
              Your basket is saved in this browser only.
            </p>
          </section>
        )}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------------

function AddItemForm({ onAdd }) {
  const [name, setName] = useState("");
  const [qty, setQty] = useState("1");
  const [note, setNote] = useState("");
  const [showNote, setShowNote] = useState(false);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Type what you need to buy first.");
      return;
    }
    setError(null);
    setAdding(true);
    try {
      await onAdd(name, qty, note);
      setName("");
      setQty("1");
      setNote("");
      setShowNote(false);
    } finally {
      setAdding(false);
    }
  };

  const quickAdd = async (label) => {
    setError(null);
    setAdding(true);
    try {
      await onAdd(label, 1, "");
    } finally {
      setAdding(false);
    }
  };

  return (
    <section aria-label="Add an item" className="add-section">
      <form onSubmit={submit}>
        <div className="add-field">
          <input
            aria-label="Item to buy"
            placeholder="e.g. Samba rice 5kg"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="item-input"
          />
          <span aria-hidden="true" className="add-divider" />
          <input
            aria-label="Quantity"
            inputMode="decimal"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            className="qty-input tnum"
          />
          <button type="submit" disabled={adding} className="btn-add">
            {adding ? <span className="spin" aria-hidden="true">↻</span> : <span aria-hidden="true">+</span>}
            Add
          </button>
        </div>

        {showNote ? (
          <input
            aria-label="Note, brand or size preference (optional)"
            placeholder="Brand or size preference (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            autoFocus
            className="note-input"
          />
        ) : (
          <button type="button" onClick={() => setShowNote(true)} className="note-toggle">
            <span aria-hidden="true">+</span> Add a brand or size note
          </button>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </form>

      <div className="staples">
        <span className="staples-label">Staples</span>
        {QUICK_ADD.map((label) => (
          <button
            key={label}
            type="button"
            onClick={() => quickAdd(label)}
            disabled={adding}
            aria-label={`Add ${label} to basket`}
            className="chip"
          >
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------

function ItemCard({ item, busy, onUpdate, onRemove, onRefresh, onSelectQuote }) {
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState(item.name);
  const [editNote, setEditNote] = useState(item.note ?? "");
  const [editError, setEditError] = useState(null);

  const selectedPrices = STORE_ORDER.map(
    (s) => item.stores?.[s]?.quotes?.find((q) => q.isSelected)?.priceLkr,
  ).filter((p) => p != null);
  const cheapest = selectedPrices.length > 1 ? Math.min(...selectedPrices) : null;

  const saveEdit = (e) => {
    e.preventDefault();
    if (!editName.trim()) {
      setEditError("The item needs a name.");
      return;
    }
    const renamed = editName.trim() !== item.name;
    onUpdate(item.id, { name: editName.trim(), note: editNote.trim() }, renamed);
    setEditing(false);
    setEditError(null);
  };

  return (
    <article className="item">
      <div className="item-top">
        <div className="item-title">
          {editing ? (
            <form onSubmit={saveEdit} className="edit-form">
              <input
                aria-label="Item name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
              />
              <input
                aria-label="Note, brand or size preference"
                placeholder="Brand or size preference (optional)"
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                className="note"
              />
              {editError && (
                <p role="alert" className="error">
                  {editError}
                </p>
              )}
              <div className="edit-row">
                <button type="submit" className="btn-save">
                  ✓ Save
                </button>
                <button type="button" onClick={() => setEditing(false)} className="btn-cancel">
                  ✕ Cancel
                </button>
              </div>
            </form>
          ) : (
            <>
              <h3>{item.name}</h3>
              {item.note && <p>{item.note}</p>}
            </>
          )}
        </div>
        {!editing && (
          <div className="item-actions">
            <div className="qty-pill" aria-label={`Quantity for ${item.name}`}>
              <button
                type="button"
                aria-label={`Decrease quantity of ${item.name}`}
                onClick={() => item.quantity > 1 && onUpdate(item.id, { quantity: item.quantity - 1 })}
                disabled={item.quantity <= 1}
              >
                −
              </button>
              <span className="tnum">{item.quantity}</span>
              <button
                type="button"
                aria-label={`Increase quantity of ${item.name}`}
                onClick={() => onUpdate(item.id, { quantity: item.quantity + 1 })}
              >
                +
              </button>
            </div>
            <button
              type="button"
              aria-label={`Edit ${item.name}`}
              onClick={() => {
                setEditName(item.name);
                setEditNote(item.note ?? "");
                setEditing(true);
              }}
              className="icon-btn"
            >
              ✎
            </button>
            <button
              type="button"
              aria-label={`Refresh prices for ${item.name}`}
              onClick={onRefresh}
              disabled={busy}
              className="icon-btn"
            >
              <span className={busy ? "spin" : ""}>↻</span>
            </button>
            <button
              type="button"
              aria-label={`Remove ${item.name} from basket`}
              onClick={() => onRemove(item.id)}
              className="icon-btn danger"
            >
              ×
            </button>
          </div>
        )}
      </div>

      {!editing && (
        <div className="stores">
          {STORE_ORDER.map((key) => {
            const store = item.stores?.[key] ?? { status: "none", quotes: [] };
            if (store.status === "pending") {
              return (
                <div key={key} className="pending-line">
                  <span className="monogram" style={{ color: STORE_META[key].color }}>
                    {STORE_META[key].short.charAt(0)}
                  </span>
                  <span className="store-link">{STORE_META[key].short}</span>
                  <span className="store-status">
                    <span className="spin" aria-hidden="true">↻</span> Checking…
                  </span>
                </div>
              );
            }
            return (
              <StoreRow
                key={key}
                itemName={item.name}
                storeKey={key}
                store={store}
                isCheapest={
                  cheapest != null &&
                  store.quotes?.find((q) => q.isSelected)?.priceLkr === cheapest
                }
                onSelectQuote={(index) => onSelectQuote(item.id, key, index)}
              />
            );
          })}
        </div>
      )}
    </article>
  );
}

// ---------------------------------------------------------------------------

function StoreRow({ itemName, storeKey, store, isCheapest, onSelectQuote }) {
  const [showAlts, setShowAlts] = useState(false);
  const meta = STORE_META[storeKey];
  const selected = store.quotes?.find((q) => q.isSelected);
  const alts = (store.quotes ?? []).filter((q) => !q.isSelected);
  const highlighted = isCheapest && selected != null;
  const search = store.searchUrl ?? searchUrl(storeKey, itemName);

  return (
    <div className={`store-row${highlighted ? " lowest" : ""}`}>
      <span aria-hidden="true" className="monogram" style={{ color: meta.color }}>
        {meta.short.charAt(0)}
      </span>
      <div className="store-body">
        <div className="store-head">
          <a href={meta.home} target="_blank" rel="noreferrer" className="store-link" aria-label={`Open ${meta.name} online store`}>
            {meta.short}
            <span className="ext" aria-hidden="true">↗</span>
            {highlighted && <span className="lowest-tag">Lowest</span>}
          </a>
          {selected && <span className="store-price tnum">{rs(selected.priceLkr)}</span>}
          {!selected && store.status !== "pending" && (
            <span className="store-status">
              {store.status === "not_found"
                ? "No match"
                : store.status === "failed"
                  ? "Couldn't fetch"
                  : store.status === "unavailable"
                    ? "Unavailable"
                    : "Not checked"}
            </span>
          )}
        </div>

        {selected && (
          <div style={{ marginTop: 2 }}>
            {selected.productUrl ? (
              <a href={selected.productUrl} target="_blank" rel="noreferrer" className="product-link">
                {selected.productName}
              </a>
            ) : (
              <p className="product-name">{selected.productName}</p>
            )}
            <p className="product-meta">
              {selected.unitLabel ? `${selected.unitLabel} · ` : ""}
              {!selected.inStock ? "out of stock · " : ""}
              updated {timeAgo(selected.fetchedAt)}
            </p>
            {alts.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setShowAlts((v) => !v)}
                  aria-expanded={showAlts}
                  aria-label={`Other matches at ${meta.name} for ${itemName}`}
                  className="alts-toggle"
                >
                  {alts.length} other match{alts.length > 1 ? "es" : ""} {showAlts ? "▴" : "▾"}
                </button>
                {showAlts && (
                  <ul className="alt-list">
                    {alts.map((q, i) => {
                      const idx = (store.quotes ?? []).indexOf(q);
                      return (
                        <li key={idx}>
                          <span style={{ minWidth: 0 }}>
                            <span className="alt-name">{q.productName}</span>
                            <span className="alt-price tnum">
                              {q.unitLabel ? `${q.unitLabel} · ` : ""}
                              {rs(q.priceLkr)}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectQuote(idx);
                              setShowAlts(false);
                            }}
                            aria-label={`Use ${q.productName} at ${meta.name} for ${itemName}`}
                            className="btn-use"
                          >
                            Use this
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </div>
        )}

        {!selected && (store.status === "not_found" || store.status === "failed" || store.status === "unavailable") && (
          <p className="store-note">
            {store.message ?? "No price available."}{" "}
            <a href={search} target="_blank" rel="noreferrer">
              Search on {meta.short}’s site
            </a>
            {store.checkedAt ? ` · checked ${timeAgo(store.checkedAt)}` : ""}
          </p>
        )}
      </div>
    </div>
  );
}
