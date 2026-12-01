import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { and, eq, isNull } from "drizzle-orm";
import { http, isAddressEqual, type Hex } from "viem";
import { createBundlerClient } from "viem/account-abstraction";
import { unitsPerShare } from "../shared/fund";
import { redemptionAbi, redemptionId, redemptionOperationHash } from "../shared/redemption";
import { createDb } from "./db";
import { redemptions } from "./db/schema";

type Redemption = typeof redemptions.$inferSelect;
type RedemptionJob = { id: string };
const retries = { retries: { limit: 12, delay: "5 seconds", backoff: "linear" } } as const;
const rejected = "rejected";

export async function redemptionRejected(env: Env, id: string) {
  const instance = await env.REDEMPTIONS.get(id);
  return (await instance.status()).output === rejected;
}

export async function startRedemption(env: Env, id: string) {
  const { errors } = await env.REDEMPTIONS.createBatch({ instances: [{ id, params: { id } }] });
  if (errors.some(({ code }) => code !== 10405)) throw new Error("Could not queue redemption");
  if (errors.length) {
    const instance = await env.REDEMPTIONS.get(id);
    const { status, output } = await instance.status();
    if (output === rejected) return false;
    if (status === "errored" || status === "terminated") {
      await createDb(env.DB)
        .update(redemptions)
        .set({ failed: false })
        .where(and(eq(redemptions.id, id), isNull(redemptions.paidAt)));
      await instance.restart();
    }
  }
  return true;
}

async function confirmRedemption(env: Env, order: Redemption): Promise<Hex | null> {
  const { chain, entryPoint, publicClient } = await import("../shared/kernel");
  const target = { address: order.contract, abi: redemptionAbi } as const;
  const requestId = redemptionId(order.id);
  const block = await publicClient.readContract({
    ...target,
    functionName: "redemptionBlocks",
    args: [order.holder, requestId],
  });

  if (block === 0n) {
    const client = createBundlerClient({
      chain,
      transport: http(`https://api.pimlico.io/v2/base-sepolia/rpc?apikey=${env.PIMLICO_API_KEY}`),
    });
    const hash = redemptionOperationHash(order.operation);
    let receipt;
    try {
      receipt = await client.request({ method: "eth_getUserOperationReceipt", params: [hash] });
      if (!receipt)
        await client.request({
          method: "eth_sendUserOperation",
          params: [order.operation, entryPoint.address],
        });
    } catch {
      // A previous attempt may already be pending. The indexed event is the source of truth.
      throw new Error("Redemption has not been confirmed by the network");
    }
    if (
      receipt?.success === false &&
      receipt.userOpHash === hash &&
      (await publicClient.getBlockNumber({ cacheTime: 0 })) > BigInt(receipt.receipt.blockNumber)
    )
      return null;
    throw new Error("Waiting for redemption confirmation");
  }

  if ((await publicClient.getBlockNumber({ cacheTime: 0 })) <= block)
    throw new Error("Waiting for a second Base Sepolia confirmation");
  const [event] = await publicClient.getContractEvents({
    ...target,
    eventName: "Redeemed",
    args: { requestId, holder: order.holder },
    fromBlock: block,
    toBlock: block,
    strict: true,
  });
  if (
    !event?.transactionHash ||
    event.removed ||
    !isAddressEqual(event.address, order.contract) ||
    event.args.requestId !== requestId ||
    !isAddressEqual(event.args.holder, order.holder) ||
    event.args.units !== BigInt(order.units) ||
    event.args.priceCents * event.args.units !== BigInt(order.amountCents) * BigInt(unitsPerShare)
  )
    throw new Error("Redemption event does not match the authorized amount");
  return event.transactionHash;
}

export class RedeemShares extends WorkflowEntrypoint<Env, RedemptionJob> {
  override async run({ payload: { id } }: WorkflowEvent<RedemptionJob>, step: WorkflowStep) {
    const db = createDb(this.env.DB);
    const order = await db.select().from(redemptions).where(eq(redemptions.id, id)).get();
    if (!order?.signed || order.paidAt) return null;
    await db.update(redemptions).set({ failed: false }).where(eq(redemptions.id, id));

    try {
      const txHash = await step.do("Submit and verify redemption", retries, () =>
        confirmRedemption(this.env, order),
      );
      if (!txHash) {
        await step.do("Record rejected redemption", retries, async () => {
          await db.update(redemptions).set({ failed: true }).where(eq(redemptions.id, id));
        });
        return rejected;
      }
      await step.do("Record confirmed redemption", retries, async () => {
        await db.update(redemptions).set({ txHash }).where(eq(redemptions.id, id));
      });
      await step.do("Record simulated Pix once", retries, async () => {
        // This row is the simulated payout receipt. Its primary key is also the contract request ID.
        await db
          .update(redemptions)
          .set({ paidAt: new Date() })
          .where(and(eq(redemptions.id, id), isNull(redemptions.paidAt)));
      });
    } catch (error) {
      await db
        .update(redemptions)
        .set({ failed: true })
        .where(and(eq(redemptions.id, id), isNull(redemptions.paidAt)));
      throw error;
    }
    return null;
  }
}
