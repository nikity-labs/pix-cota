import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { Address } from "viem";
import type { RpcUserOperation } from "viem/account-abstraction";
import { sharePriceCents } from "../../shared/fund";
import { passkey, user } from "./auth-schema";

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
    pixPayerAccount: text("pix_payer_account"),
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

export const redemptions = sqliteTable(
  "redemptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    units: integer("units").notNull(),
    amountCents: integer("amount_cents").notNull(),
    pixPayerAccount: text("pix_payer_account").notNull(),
    contract: text("contract").$type<Address>().notNull(),
    holder: text("holder").$type<Address>().notNull(),
    operation: text("operation", { mode: "json" }).$type<RpcUserOperation>().notNull(),
    signed: integer("signed", { mode: "boolean" }).notNull().default(false),
    txHash: text("tx_hash"),
    paidAt: integer("paid_at", { mode: "timestamp_ms" }),
    failed: integer("failed", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("redemptions_userId_idx").on(table.userId)],
);

// Idempotent simulated custody payout orders. Keyed by redemptionId so a redemption never pays twice.
export const custodyPayouts = sqliteTable(
  "custody_payouts",
  {
    redemptionId: text("redemption_id")
      .primaryKey()
      .references(() => redemptions.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    amountCents: integer("amount_cents").notNull(),
    destinationAccount: text("destination_account").notNull(),
    custodyAccount: text("custody_account").notNull(),
    endToEndId: text("end_to_end_id").notNull().unique(),
    txHash: text("tx_hash").notNull(),
    eventBlock: integer("event_block").notNull(),
    verifiedPriceCents: integer("verified_price_cents").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("custody_payouts_userId_idx").on(table.userId)],
);

export const redemptionAuditLogs = sqliteTable(
  "redemption_audit_logs",
  {
    id: text("id").primaryKey(),
    redemptionId: text("redemption_id")
      .notNull()
      .references(() => redemptions.id, { onDelete: "cascade" }),
    step: text("step").notNull(),
    status: text("status").notNull(),
    detail: text("detail").notNull(),
    txHash: text("tx_hash"),
    eventBlock: integer("event_block"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("redemption_audit_logs_redemptionId_idx").on(table.redemptionId)],
);

export const evaluatorRateLimits = sqliteTable("evaluator_rate_limits", {
  id: text("id").primaryKey(),
  windowStartMs: integer("window_start_ms").notNull(),
  requestCount: integer("request_count").notNull(),
});

// Self-contained post-quantum evidence. The public key is stored with each proof so key rotation
// does not invalidate historical receipts. The signing seed is kept separately, encrypted at rest.
export const pqcSeals = sqliteTable(
  "pqc_seals",
  {
    resourceId: text("resource_id").primaryKey(),
    kind: text("kind").notNull(),
    algorithm: text("algorithm").notNull(),
    payload: text("payload").notNull(),
    publicKey: text("public_key").notNull(),
    publicKeyFingerprint: text("public_key_fingerprint").notNull(),
    signature: text("signature").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("pqc_seals_kind_idx").on(table.kind)],
);

export const pqcSigners = sqliteTable("pqc_signers", {
  id: text("id").primaryKey(),
  encryptedSeed: text("encrypted_seed").notNull(),
  publicKey: text("public_key").notNull(),
  publicKeyFingerprint: text("public_key_fingerprint").notNull().unique(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

// One Kernel smart account per user, created on first use. A demo account's wallet is owned by
// `demoKey`, its own server-held key encrypted with WALLET_KEY_SECRET; a passkey account's by its
// passkey (`demoKey` null). The address is stored so it's derived (an RPC call) only once.
export const wallets = sqliteTable("wallets", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  address: text("address").$type<Address>().notNull(),
  demoKey: text("demo_key"),
  passkeyId: text("passkey_id").references(() => passkey.id, { onDelete: "restrict" }),
});
