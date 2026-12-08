import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ExternalLink,
  Loader2,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import { api, type ApiResponse } from "./api";
import type { Actions } from "../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();

type Basket = ApiResponse<typeof api, "getBasket">;
type BasketItem = Basket["items"][number];
type StoreData = BasketItem["stores"][number];
type StoreKey = StoreData["store"];

// Store identity is a small monogram in a muted brand tint — the brand
// colour never carries meaning on its own and never becomes body text.
const STORE_META: Record<
  StoreKey,
  { name: string; short: string; color: string; home: string }
> = {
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

const STORE_ORDER: StoreKey[] = ["keells", "cargills", "arpico", "spar"];

const QUICK_ADD = [
  "Rice 1kg",
  "White sugar 1kg",
  "Milk powder 400g",
  "Dhal 1kg",
  "Eggs 10",
  "Bread",
  "Coconut oil 1L",
  "Tea 400g",
];

function rs(n: number): string {
  return `Rs ${n.toLocaleString("en-LK", { maximumFractionDigits: n % 1 === 0 ? 0 : 2 })}`;
}

function timeAgo(iso: string | null): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
}

const iconBtn =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition-colors hover:bg-[var(--surface-alt)] hover:text-[var(--text)]";

export function App() {
  const queryClient = useQueryClient();
  const basket = useQuery({
    queryKey: ["basket"],
    queryFn: () => api.getBasket({}),
    refetchInterval: (query) =>
      query.state.data?.anyPending ? 4000 : false,
  });

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["basket"] });

  const refreshAll = useMutation({
    mutationFn: async () => await api.refreshAllPrices({}),
    onSuccess: invalidate,
  });

  const data = basket.data;
  const hasItems = (data?.items.length ?? 0) > 0;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto w-full max-w-[680px] px-5 pb-safe">
        {/* Verdict */}
        {data && hasItems && (
          <Verdict
            data={data}
            onRefresh={() => refreshAll.mutate()}
            refreshing={refreshAll.isPending}
          />
        )}

        {/* Add item */}
        <AddItemForm onAdded={invalidate} compact={hasItems} />

        {/* Basket */}
        {basket.isPending && (
          <p className="flex items-center gap-2 py-10 text-sm text-[var(--dim)]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading your basket…
          </p>
        )}
        {basket.error && (
          <p className="py-10 text-sm text-red-600">
            Couldn't load your basket. Pull to retry or reopen the page.
          </p>
        )}
        {data && !hasItems && (
          <div className="py-10">
            <p className="text-[17px] font-semibold">Your basket is empty</p>
            <p className="mt-1 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
              Add an item above and you'll see today's prices from Keells,
              Cargills, Arpico and SPAR side by side.
            </p>
          </div>
        )}
        {data && hasItems && (
          <section aria-label="Your basket and prices" className="pb-12">
            <div className="flex items-baseline justify-between border-b border-[var(--border)] pb-2.5">
              <h2 className="text-[15px] font-semibold">Your basket</h2>
              <span className="text-xs text-[var(--dim)]">
                {data.items.length} item{data.items.length > 1 ? "s" : ""}
              </span>
            </div>
            <div>
              {data.items.map((item) => (
                <ItemCard key={item.id} item={item} onChanged={invalidate} />
              ))}
            </div>
            <p className="mt-6 max-w-prose text-xs leading-relaxed text-[var(--dim)]">
              Prices come from each supermarket's own online store and change
              during the day — check the store before you buy. Totals use the
              highlighted match for each item.
            </p>
          </section>
        )}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Verdict({
  data,
  onRefresh,
  refreshing,
}: {
  data: Basket;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const ranked = [...data.totals].sort((a, b) => {
    if (a.totalLkr == null) return 1;
    if (b.totalLkr == null) return -1;
    return a.totalLkr - b.totalLkr;
  });
  const complete = ranked.filter((t) => t.complete && t.totalLkr != null);
  const maxTotal =
    complete.length > 0
      ? Math.max(...complete.map((t) => t.totalLkr ?? 0))
      : Math.max(...ranked.map((t) => t.totalLkr ?? 0), 1);
  const winner = data.cheapestStore
    ? ranked.find((t) => t.store === data.cheapestStore)
    : null;
  const saving =
    winner && complete.length > 1
      ? (complete[complete.length - 1]?.totalLkr ?? 0) - (winner.totalLkr ?? 0)
      : 0;
  const finalVerdict = data.allStoresComplete && !data.anyPending;

  return (
    <section
      aria-label="Basket totals by supermarket"
      className="border-b border-[var(--border)] pt-6 pb-5"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          {winner && winner.totalLkr != null ? (
            <>
              <p className="text-[13px] text-[var(--dim)]">
                {finalVerdict
                  ? "Cheapest for your whole basket"
                  : `Cheapest so far · ${complete.length} of 4 stores priced`}
              </p>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
                <p className="text-[28px] font-bold leading-8 tracking-tight">
                  {STORE_META[winner.store].name}
                </p>
                <p className="tnum text-[28px] font-bold leading-8 tracking-tight">
                  {rs(winner.totalLkr)}
                </p>
              </div>
              {saving > 0 && (
                <p className="mt-1 text-sm text-[var(--dim)]">
                  You save{" "}
                  <span className="font-semibold text-[var(--accent)]">
                    {rs(saving)}
                  </span>{" "}
                  vs the priciest store{finalVerdict ? "" : " checked so far"}
                </p>
              )}
            </>
          ) : (
            <>
              <p className="text-[13px] text-[var(--dim)]">Basket totals</p>
              <p className="mt-1 text-[22px] font-bold leading-7 tracking-tight">
                {data.anyPending
                  ? "Fetching today's prices…"
                  : "Some items couldn't be priced everywhere"}
              </p>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          aria-label="Refresh all prices"
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-sm font-medium transition-colors hover:bg-[var(--surface-alt)] disabled:opacity-50"
        >
          <RefreshCw
            className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
          />
          Refresh
        </button>
      </div>

      {/* Ranked totals: one ink, one accent. Longer bar = costs more;
          the winner is the short green bar, named in the headline above. */}
      <div className="mt-5">
        {ranked.map((t) => {
          const meta = STORE_META[t.store];
          const isWinner = data.cheapestStore === t.store;
          const pct =
            t.totalLkr != null && maxTotal > 0
              ? Math.max(4, Math.round((t.totalLkr / maxTotal) * 100))
              : 0;
          return (
            <div
              key={t.store}
              className="grid grid-cols-[92px_1fr_auto] items-center gap-3 py-2"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: meta.color }}
                />
                <span className="truncate text-[13px] font-semibold">
                  {meta.short}
                </span>
              </span>
              <span className="h-[3px] overflow-hidden rounded-full bg-[var(--surface-alt)]">
                <span
                  className="block h-full rounded-full"
                  style={{
                    width: `${pct}%`,
                    backgroundColor: isWinner
                      ? "var(--accent)"
                      : "var(--text)",
                    opacity: isWinner ? 1 : 0.25,
                  }}
                />
              </span>
              <span className="flex items-baseline gap-2.5">
                <span className="tnum text-[15px] font-semibold">
                  {t.totalLkr != null ? rs(t.totalLkr) : "—"}
                </span>
                <span className="w-12 text-right text-[11px] text-[var(--dim)]">
                  {t.itemCount > 0
                    ? `${t.pricedCount}/${t.itemCount} items`
                    : ""}
                </span>
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------

function AddItemForm({
  onAdded,
  compact,
}: {
  onAdded: () => void;
  compact: boolean;
}) {
  const [name, setName] = useState("");
  const [qty, setQty] = useState("1");
  const [note, setNote] = useState("");
  const [showNote, setShowNote] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = useMutation({
    mutationFn: async (input: {
      name: string;
      quantity: number;
      unitNote?: string;
    }) => await api.addItem(input),
    onSuccess: () => {
      setName("");
      setQty("1");
      setNote("");
      setShowNote(false);
      setError(null);
      onAdded();
    },
    onError: (e) => setError(e.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Type what you need to buy first.");
      return;
    }
    const quantity = Number(qty);
    add.mutate({
      name: name.trim(),
      quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
      ...(note.trim() ? { unitNote: note.trim() } : {}),
    });
  };

  const quickAdd = (label: string) => {
    setError(null);
    add.mutate({ name: label, quantity: 1 });
  };

  return (
    <section aria-label="Add an item" className={compact ? "py-6" : "py-8"}>
      <form onSubmit={submit}>
        {/* One unified field: item, quantity and the action read as a
            single control instead of three disconnected boxes. */}
        <div className="flex items-stretch gap-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-1.5 transition-colors focus-within:border-[var(--accent)]">
          <input
            {...FIELDS.addItem.name}
            aria-label="Item to buy"
            placeholder="e.g. Samba rice 5kg"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="min-w-0 flex-1 bg-transparent px-2.5 text-base outline-none placeholder:text-[var(--dim)]"
          />
          <span aria-hidden="true" className="my-1 w-px bg-[var(--border)]" />
          <input
            {...FIELDS.addItem.quantity}
            aria-label="Quantity"
            inputMode="decimal"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            className="tnum w-11 shrink-0 bg-transparent text-center text-base outline-none"
          />
          <button
            type="submit"
            disabled={add.isPending}
            className="flex shrink-0 items-center gap-1 rounded-[10px] bg-[var(--accent)] px-4 font-semibold text-[var(--on-accent)] transition-opacity disabled:opacity-50"
          >
            {add.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plus className="h-4 w-4" />
            )}
            Add
          </button>
        </div>

        {showNote ? (
          <input
            {...FIELDS.addItem.unitNote}
            aria-label="Note, brand or size preference (optional)"
            placeholder="Brand or size preference (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            autoFocus
            className="mt-2 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
          />
        ) : (
          <button
            type="button"
            onClick={() => setShowNote(true)}
            className="mt-2 flex items-center gap-1 px-1 text-[13px] font-medium text-[var(--dim)] transition-colors hover:text-[var(--text)]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add a brand or size note
          </button>
        )}
        {error && (
          <p role="alert" className="mt-2 text-sm text-red-600">
            {error}
          </p>
        )}
      </form>

      <div className="mt-4 flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs font-medium text-[var(--dim)]">
          Staples
        </span>
        {QUICK_ADD.map((label) => (
          <button
            key={label}
            type="button"
            onClick={() => quickAdd(label)}
            disabled={add.isPending}
            aria-label={`Add ${label} to basket`}
            className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-[13px] transition-colors hover:bg-[var(--surface-alt)] disabled:opacity-50"
          >
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------

function ItemCard({
  item,
  onChanged,
}: {
  item: BasketItem;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState(item.name);
  const [editNote, setEditNote] = useState(item.unitNote ?? "");
  const [editError, setEditError] = useState<string | null>(null);

  const update = useMutation({
    mutationFn: async (input: Parameters<typeof api.updateItem>[0]) =>
      await api.updateItem(input),
    onSuccess: () => {
      setEditing(false);
      setEditError(null);
      onChanged();
    },
    onError: (e) => setEditError(e.message),
  });
  const remove = useMutation({
    mutationFn: async () => await api.removeItem({ id: item.id }),
    onSuccess: onChanged,
    onError: (e) => setEditError(e.message),
  });
  const refresh = useMutation({
    mutationFn: async () => await api.refreshItem({ id: item.id }),
    onSuccess: onChanged,
  });

  // Cheapest selected price for this item, to highlight the winning row.
  const selectedPrices = item.stores
    .map((s) => s.quotes.find((q) => q.isSelected))
    .filter((q) => q != null)
    .map((q) => q.priceLkr);
  const cheapest =
    selectedPrices.length > 1 ? Math.min(...selectedPrices) : null;

  return (
    <article className="border-b border-[var(--border)] py-5 last:border-b-0">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 pt-1">
          {editing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!editName.trim()) {
                  setEditError("The item needs a name.");
                  return;
                }
                update.mutate({
                  id: item.id,
                  name: editName.trim(),
                  unitNote: editNote.trim() ? editNote.trim() : null,
                });
              }}
            >
              <input
                {...FIELDS.updateItem.name}
                aria-label="Item name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-base outline-none focus:border-[var(--accent)]"
              />
              <input
                {...FIELDS.updateItem.unitNote}
                aria-label="Note, brand or size preference"
                placeholder="Brand or size preference (optional)"
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
              />
              {editError && (
                <p role="alert" className="mt-1 text-sm text-red-600">
                  {editError}
                </p>
              )}
              <div className="mt-2 flex gap-2">
                <button
                  type="submit"
                  disabled={update.isPending}
                  className="flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50"
                >
                  <Check className="h-4 w-4" /> Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="flex items-center gap-1 rounded-lg border border-[var(--border)] px-3.5 py-1.5 text-sm"
                >
                  <X className="h-4 w-4" /> Cancel
                </button>
              </div>
            </form>
          ) : (
            <>
              <h3 className="truncate text-[17px] font-semibold leading-6">
                {item.name}
              </h3>
              {item.unitNote && (
                <p className="truncate text-[13px] text-[var(--dim)]">
                  {item.unitNote}
                </p>
              )}
            </>
          )}
        </div>
        {!editing && (
          <div className="flex shrink-0 items-center gap-0.5">
            <div
              className="mr-1 flex h-9 items-center rounded-full border border-[var(--border)] bg-[var(--surface)]"
              aria-label={`Quantity for ${item.name}`}
            >
              <button
                type="button"
                aria-label={`Decrease quantity of ${item.name}`}
                onClick={() =>
                  item.quantity > 1 &&
                  update.mutate({ id: item.id, quantity: item.quantity - 1 })
                }
                className="flex h-full w-8 items-center justify-center disabled:opacity-40"
                disabled={item.quantity <= 1}
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="tnum min-w-5 text-center text-sm font-semibold">
                {item.quantity}
              </span>
              <button
                type="button"
                aria-label={`Increase quantity of ${item.name}`}
                onClick={() =>
                  update.mutate({ id: item.id, quantity: item.quantity + 1 })
                }
                className="flex h-full w-8 items-center justify-center"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
            <button
              type="button"
              aria-label={`Edit ${item.name}`}
              onClick={() => {
                setEditName(item.name);
                setEditNote(item.unitNote ?? "");
                setEditing(true);
              }}
              className={iconBtn}
            >
              <Pencil className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label={`Refresh prices for ${item.name}`}
              onClick={() => refresh.mutate()}
              disabled={refresh.isPending}
              className={`${iconBtn} disabled:opacity-50`}
            >
              <RefreshCw
                className={`h-4 w-4 ${refresh.isPending ? "animate-spin" : ""}`}
              />
            </button>
            <button
              type="button"
              aria-label={`Remove ${item.name} from basket`}
              onClick={() => remove.mutate()}
              disabled={remove.isPending}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition-colors hover:bg-red-500/10 hover:text-red-600 disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {!editing && (
        <div className="mt-2 divide-y divide-[var(--border)]">
          {STORE_ORDER.map((key) => {
            const store = item.stores.find((s) => s.store === key);
            if (!store) return null;
            return (
              <StoreRow
                key={key}
                itemName={item.name}
                store={store}
                isCheapest={
                  cheapest != null &&
                  store.quotes.find((q) => q.isSelected)?.priceLkr === cheapest
                }
                onChanged={onChanged}
              />
            );
          })}
        </div>
      )}
    </article>
  );
}

// ---------------------------------------------------------------------------

function StoreRow({
  itemName,
  store,
  isCheapest,
  onChanged,
}: {
  itemName: string;
  store: StoreData;
  isCheapest: boolean;
  onChanged: () => void;
}) {
  const [showAlts, setShowAlts] = useState(false);
  const meta = STORE_META[store.store];
  const selected = store.quotes.find((q) => q.isSelected);
  const alts = store.quotes.filter((q) => !q.isSelected);
  const highlighted = isCheapest && selected != null;

  const select = useMutation({
    mutationFn: async (quoteId: number) =>
      await api.selectQuote({ quoteId }),
    onSuccess: () => {
      setShowAlts(false);
      onChanged();
    },
  });

  return (
    <div
      className={`-mx-2 flex gap-3 px-2 py-3 ${
        highlighted ? "rounded-xl bg-[var(--accent-soft)]" : ""
      }`}
    >
      <span
        aria-hidden="true"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-alt)] text-[13px] font-bold"
        style={{ color: meta.color }}
      >
        {meta.short.charAt(0)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <a
            href={meta.home}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 text-[13px] font-semibold"
            aria-label={`Open ${meta.name} online store`}
          >
            {meta.short}
            <ExternalLink className="h-3 w-3 text-[var(--dim)]" />
            {highlighted && (
              <span className="ml-1.5 rounded-full border border-[var(--accent)] px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-[var(--accent)]">
                Lowest
              </span>
            )}
          </a>
          {selected && (
            <span className="tnum shrink-0 text-base font-semibold leading-5">
              {rs(selected.priceLkr)}
            </span>
          )}
          {store.status === "pending" && (
            <span className="flex shrink-0 items-center gap-1.5 text-[13px] text-[var(--dim)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Checking
            </span>
          )}
          {(store.status === "not_found" || store.status === "failed") && (
            <span className="shrink-0 text-[13px] text-[var(--dim)]">
              {store.status === "not_found" ? "No match" : "Couldn't fetch"}
            </span>
          )}
          {store.status === "none" && (
            <span className="shrink-0 text-[13px] text-[var(--dim)]">
              Not checked
            </span>
          )}
        </div>

        {(store.status === "not_found" || store.status === "failed") &&
          store.checkedAt && (
            <p className="mt-0.5 text-xs text-[var(--dim)]">
              Checked {timeAgo(store.checkedAt)}
            </p>
          )}

        {selected && (
          <div className="mt-0.5">
            {selected.productUrl ? (
              <a
                href={selected.productUrl}
                target="_blank"
                rel="noreferrer"
                className="text-sm leading-snug underline-offset-2 hover:underline"
              >
                {selected.productName}
              </a>
            ) : (
              <p className="text-sm leading-snug">{selected.productName}</p>
            )}
            <p className="mt-0.5 text-xs text-[var(--dim)]">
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
                  className="mt-1.5 flex items-center gap-0.5 text-xs font-medium text-[var(--accent)]"
                >
                  {alts.length} other match{alts.length > 1 ? "es" : ""}
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${showAlts ? "rotate-180" : ""}`}
                  />
                </button>
                {showAlts && (
                  <ul className="mt-1.5 space-y-1.5">
                    {alts.map((q) => (
                      <li
                        key={q.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-[var(--surface)] px-2.5 py-2"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-sm">
                            {q.productName}
                          </span>
                          <span className="tnum block text-xs text-[var(--dim)]">
                            {q.unitLabel ?? ""} · {rs(q.priceLkr)}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => select.mutate(q.id)}
                          disabled={select.isPending}
                          aria-label={`Use ${q.productName} at ${meta.name} for ${itemName}`}
                          className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[var(--accent)] disabled:opacity-50"
                        >
                          Use this
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
