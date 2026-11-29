import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { Address } from "viem";
import { sharePriceCents } from "../../shared/fund";
import { user } from "./auth-schema";

export * from "./auth-schema";

export const orders = sqliteTable(
  "orders",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    amountCents: integer("amount_cents").notNull(),
    sharePriceCents: integer("share_price_cents").notNull().default(sharePriceCents),
    pixPaidAt: integer("pix_paid_at", { mode: "timestamp_ms" }),
    shareHolder: text("share_holder").$type<Address>(),
    shareContract: text("share_contract").$type<Address>(),
    shareTxHash: text("share_tx_hash"),
    signedInAt: integer("signed_in_at", { mode: "timestamp_ms" }),
    issuedAt: integer("issued_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [index("orders_userId_idx").on(table.userId)],
);

// One Kernel smart account per user, created on first use. A demo account's wallet is owned by
// `demoKey`, its own server-held key encrypted with WALLET_KEY_SECRET; a passkey account's by its
// passkey (`demoKey` null). The address is stored so it's derived (an RPC call) only once.
export const wallets = sqliteTable("wallets", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  address: text("address").$type<Address>().notNull(),
  demoKey: text("demo_key"),
});
