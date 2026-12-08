DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE basket_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 1,
  unit_note TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE price_quotes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  basket_item_id INTEGER NOT NULL REFERENCES basket_items(id) ON DELETE CASCADE,
  store TEXT NOT NULL,
  product_name TEXT NOT NULL,
  price_lkr REAL NOT NULL,
  unit_label TEXT,
  product_url TEXT,
  in_stock INTEGER NOT NULL DEFAULT 1,
  is_selected INTEGER NOT NULL DEFAULT 0,
  fetched_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE price_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  basket_item_id INTEGER NOT NULL REFERENCES basket_items(id) ON DELETE CASCADE,
  store TEXT NOT NULL,
  status TEXT NOT NULL,
  message TEXT,
  checked_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX price_quotes_item_idx ON price_quotes (basket_item_id, store);
--> statement-breakpoint
CREATE INDEX price_checks_item_idx ON price_checks (basket_item_id, store);
