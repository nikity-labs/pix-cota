import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import {
  encodeFunctionData,
  getAddress,
  isAddress,
  isAddressEqual,
  keccak256,
  parseAbi,
  stringToHex,
} from "viem";
import type { Address, Hex } from "viem";
import { unitsPerShare } from "../shared/fund";
import { createDb } from "./db";
import { orders } from "./db/schema";
import { sealSubscriptionEvidence } from "./pqc";

const abi = parseAbi([
  "function issuer() view returns (address)",
  "function subscribe(address holder, uint256 units, bytes32 paymentId)",
  "function subscriptionBlocks(bytes32 paymentId) view returns (uint256)",
  "event Subscribed(bytes32 indexed paymentId, address indexed holder, uint256 units)",
]);

type Subscription = { orderId: string };
const wallet = () => import("./wallet");
const retries = { retries: { limit: 15, delay: "5 seconds", backoff: "linear" } } as const;
const sealRetries = { retries: { limit: 1, delay: "1 second", backoff: "constant" } } as const;
const confirmationPollMs = 1_000;
const confirmationChecks = 4;

async function hasSecondConfirmation(
  readBlockNumber: () => Promise<bigint>,
  block: bigint,
  remaining = confirmationChecks,
): Promise<boolean> {
  if ((await readBlockNumber()) > block) return true;
  if (remaining <= 1) return false;
  await new Promise<void>((resolve) => {
    setTimeout(resolve, confirmationPollMs);
  });
  return hasSecondConfirmation(readBlockNumber, block, remaining - 1);
}

export function issuerConfigured(env: Env) {
  return (
    !!env.FUND_SHARE_ADDRESS &&
    isAddress(env.FUND_SHARE_ADDRESS) &&
    /^0x[0-9a-fA-F]{64}$/.test(env.ISSUER_PRIVATE_KEY ?? "") &&
    !!env.PIMLICO_API_KEY
  );
}

export async function startSubscription(env: Env, orderId: string, retry = false) {
  const { errors } = await env.SUBSCRIPTIONS.createBatch({
    instances: [{ id: orderId, params: { orderId } }],
  });
  if (errors.some(({ code }) => code !== 10405)) throw new Error("Could not queue share issuance");
  if (retry && errors.length) {
    const instance = await env.SUBSCRIPTIONS.get(orderId);
    const { status } = await instance.status();
    if (status === "errored" || status === "terminated") await instance.restart();
  }
}

async function issue(env: Env, address: Address, holder: Address, units: bigint, paymentId: Hex) {
  const { publicClient } = await import("../shared/kernel");
  const reference = { address, abi } as const;
  let block = await publicClient.readContract({
    ...reference,
    functionName: "subscriptionBlocks",
    args: [paymentId],
  });

  if (block === 0n) {
    if (!issuerConfigured(env)) throw new Error("Base Sepolia issuer is not configured");
    try {
      const client = await (
        await wallet()
      ).sponsoredKernel(env.PIMLICO_API_KEY, `0x${env.ISSUER_PRIVATE_KEY.slice(2)}`);
      // Derive a nonce lane from the payment ID to reduce contention between purchases.
      const nonce = await client.account.getNonce({ key: BigInt(`0x${paymentId.slice(2, 6)}`) });
      const hash = await client.sendUserOperation({
        nonce,
        calls: [
          {
            to: address,
            data: encodeFunctionData({
              abi,
              functionName: "subscribe",
              args: [holder, units, paymentId],
            }),
            value: 0n,
          },
        ],
      });
      const { success, receipt } = await client.waitForUserOperationReceipt({
        hash,
        pollingInterval: confirmationPollMs,
        timeout: 25_000,
      });
      if (!success) throw new Error("Issuer UserOperation reverted");
      block = receipt.blockNumber;
    } catch (error) {
      // oxlint-disable-next-line preserve-caught-error -- Pimlico URLs contain a secret.
      throw new Error(
        String(error)
          .replaceAll(env.PIMLICO_API_KEY, "[redacted]")
          .replaceAll(env.ISSUER_PRIVATE_KEY, "[redacted]"),
      );
    }
  }

  // The indexed payment exists exactly once. Its stored block lets retries recover the original
  // transaction even if the issuer lost the bundler response or D1 failed after the mint.
  if (!(await hasSecondConfirmation(() => publicClient.getBlockNumber({ cacheTime: 0 }), block)))
    throw new Error("Waiting for a second Base Sepolia confirmation");
  const [log] = await publicClient.getContractEvents({
    ...reference,
    eventName: "Subscribed",
    args: { paymentId, holder },
    fromBlock: block,
    toBlock: block,
    strict: true,
  });
  if (
    !log?.transactionHash ||
    log.removed ||
    log.args.units !== units ||
    !isAddressEqual(log.args.holder, holder)
  )
    throw new Error("Share issuance event is not confirmed");
  return log.transactionHash;
}

export class SubscribeOrder extends WorkflowEntrypoint<Env, Subscription> {
  override async run({ payload: { orderId } }: WorkflowEvent<Subscription>, step: WorkflowStep) {
    const target = await step.do("Load paid order and reserve recipient", retries, async () => {
      const db = createDb(this.env.DB);
      const order = await db.select().from(orders).where(eq(orders.id, orderId)).get();
      if (!order?.pixPaidAt || order.shareTxHash) return null;
      const units = BigInt(order.amountCents) * BigInt(unitsPerShare);
      const price = BigInt(order.sharePriceCents);
      if (price <= 0n || units % price !== 0n) throw new Error("Order is not exactly divisible");
      if (order.shareContract && order.shareHolder)
        return { address: order.shareContract, holder: order.shareHolder, units: units / price };

      if (!issuerConfigured(this.env)) throw new Error("Base Sepolia issuer is not configured");
      const address = getAddress(this.env.FUND_SHARE_ADDRESS);
      const { publicClient } = await import("../shared/kernel");
      const { getWallet, signingAccount } = await wallet();
      const [expected, signer, { address: holder }] = await Promise.all([
        publicClient.readContract({ abi, address, functionName: "issuer" }),
        signingAccount(`0x${this.env.ISSUER_PRIVATE_KEY.slice(2)}`),
        getWallet(this.env, order.userId),
      ]);
      if (!isAddressEqual(expected, signer.address)) throw new Error("Fund issuer does not match");
      const [saved] = await db
        .update(orders)
        .set({ shareContract: address, shareHolder: holder })
        .where(
          and(eq(orders.id, orderId), isNotNull(orders.pixPaidAt), isNull(orders.shareContract)),
        )
        .returning({ address: orders.shareContract, holder: orders.shareHolder });
      const current =
        saved ??
        (await db
          .select({ address: orders.shareContract, holder: orders.shareHolder })
          .from(orders)
          .where(eq(orders.id, orderId))
          .get());
      if (!current?.address || !current.holder) throw new Error("Share recipient was not saved");
      return { address: current.address, holder: current.holder, units: units / price };
    });
    if (!target) return;

    const hash = await step.do("Issue and verify shares", retries, () =>
      issue(this.env, target.address, target.holder, target.units, keccak256(stringToHex(orderId))),
    );
    await step.do("Save verified receipt", retries, async () => {
      await createDb(this.env.DB)
        .update(orders)
        .set({ shareTxHash: hash, issuedAt: new Date() })
        .where(
          and(eq(orders.id, orderId), isNotNull(orders.pixPaidAt), isNull(orders.shareTxHash)),
        );
    });
    try {
      await step.do("Seal verified receipt with ML-DSA-65", sealRetries, async () => {
        const order = await createDb(this.env.DB)
          .select()
          .from(orders)
          .where(eq(orders.id, orderId))
          .get();
        if (!order) throw new Error("Verified subscription receipt was not found");
        await sealSubscriptionEvidence(this.env, order);
      });
    } catch (error) {
      console.error("The optional post-quantum receipt seal was unavailable", error);
    }
  }
}
