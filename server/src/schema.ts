// Drizzle schema for Grocery Price Compare.
//
// basket_items: the user's own shopping list (name as typed, quantity).
// price_quotes: candidate product matches fetched from a store's own
//   catalogue for one basket item; exactly one per (item, store) is
//   flagged selected and drives the totals.
// price_checks: per (item, store) fetch outcome so the UI can show
//   found / not found / pending / failed honestly, with when it ran.

import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const basketItems = sqliteTable("basket_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  quantity: real("quantity").notNull().default(1),
  unitNote: text("unit_note"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const priceQuotes = sqliteTable("price_quotes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  basketItemId: integer("basket_item_id")
    .notNull()
    .references(() => basketItems.id, { onDelete: "cascade" }),
  store: text("store", {
    enum: ["keells", "cargills", "arpico", "spar"],
  }).notNull(),
  productName: text("product_name").notNull(),
  priceLkr: real("price_lkr").notNull(),
  unitLabel: text("unit_label"),
  productUrl: text("product_url"),
  inStock: integer("in_stock", { mode: "boolean" }).notNull().default(true),
  isSelected: integer("is_selected", { mode: "boolean" })
    .notNull()
    .default(false),
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const priceChecks = sqliteTable("price_checks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  basketItemId: integer("basket_item_id")
    .notNull()
    .references(() => basketItems.id, { onDelete: "cascade" }),
  store: text("store", {
    enum: ["keells", "cargills", "arpico", "spar"],
  }).notNull(),
  status: text("status", {
    enum: ["pending", "found", "not_found", "failed"],
  }).notNull(),
  message: text("message"),
  checkedAt: integer("checked_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
