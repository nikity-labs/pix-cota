import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { and, eq, isNull } from "drizzle-orm";
import { http, isAddressEqual, keccak256, parseAbi, stringToHex } from "viem";
import { createBundlerClient } from "viem/account-abstraction";
import { unitsPerShare } from "../shared/fund";
import { redemptionAbi, redemptionId, redemptionOperationHash } from "../shared/redemption";
import {
  eligiblePixSubscriptionOrderIds,
  hasRejectedRedemptionAudit,
  recordVerificationRejection,
  recordVerifiedRedemption,
  releaseCustodyPayout,
  type VerifiedRedemption,
} from "./custody";
import { createDb } from "./db";
import { custodyPayouts, redemptions } from "./db/schema";
import { sealRedemptionEvidence } from "./pqc";

type Redemption = typeof redemptions.$inferSelect;
type RedemptionJob = { id: string };
const retries = { retries: { limit: 12, delay: "5 seconds", backoff: "linear" } } as const;
const sealRetries = { retries: { limit: 1, delay: "1 second", backoff: "constant" } } as const;
const rejected = "rejected" as const;
const subscriptionAbi = parseAbi([
  "function subscriptionBlocks(bytes32 paymentId) view returns (uint256)",
]);

export async function redemptionRejected(env: Env, id: string): Promise<boolean | null> {
  if (await hasRejectedRedemptionAudit(env, id)) return true;
  try {
    const instance = await env.REDEMPTIONS.get(id);
    const status = await instance.status();
    if (status.status === "unknown") return null;
    return status.output === rejected;
  } catch {
    return null;
  }
}

export async function startRedemption(env: Env, id: string) {
  if (await hasRejectedRedemptionAudit(env, id)) return false;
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

async function confirmRedemption(
  env: Env,
  order: Redemption,
): Promise<VerifiedRedemption | typeof rejected | null> {
  const { chain, entryPoint, publicClient } = await import("../shared/kernel");
  const target = { address: order.contract, abi: redemptionAbi } as const;
  const requestId = redemptionId(order.id);
  const block = await publicClient.readContract({
    ...target,
    functionName: "redemptionBlocks",
    args: [order.holder, requestId],
  });

  const eligibleOrderIds = await eligiblePixSubscriptionOrderIds(env, order);
  if (!eligibleOrderIds.length) {
    await recordVerificationRejection(
      env,
      order.id,
      "ineligible-holder",
      "Cotista sem aplicação Pix confirmada elegível para receber resgate nesta conta.",
      block === 0n ? undefined : { eventBlock: Number(block) },
    );
    return rejected;
  }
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
  const eligibleAtRedemptionBlock = await Promise.all(
    eligibleOrderIds.map(async (orderId) =>
      publicClient.readContract({
        address: order.contract,
        abi: subscriptionAbi,
        functionName: "subscriptionBlocks",
        args: [keccak256(stringToHex(orderId))],
        blockNumber: block,
      }),
    ),
  );
  if (
    !eligibleAtRedemptionBlock.some(
      (subscriptionBlock) => subscriptionBlock > 0n && subscriptionBlock < block,
    )
  ) {
    await recordVerificationRejection(
      env,
      order.id,
      "ineligible-at-block",
      "Nenhuma aplicação Pix elegível existia antes do bloco do resgate.",
      { eventBlock: Number(block) },
    );
    return rejected;
  }
  const [events, blockPrice] = await Promise.all([
    publicClient.getContractEvents({
      ...target,
      eventName: "Redeemed",
      args: { requestId, holder: order.holder },
      fromBlock: block,
      toBlock: block,
      strict: true,
    }),
    publicClient.readContract({
      ...target,
      functionName: "sharePriceCents",
      blockNumber: block,
    }),
  ]);
  if (!events.length || events.some((event) => event.removed))
    throw new Error("Waiting for a stable redemption event");
  const [event] = events;
  const meta = {
    eventBlock: Number(block),
    ...(event?.transactionHash ? { txHash: event.transactionHash } : {}),
  };
  if (
    events.length !== 1 ||
    !event?.transactionHash ||
    event.blockNumber !== block ||
    !isAddressEqual(event.address, order.contract) ||
    event.args.requestId !== requestId ||
    !isAddressEqual(event.args.holder, order.holder) ||
    event.args.units !== BigInt(order.units) ||
    event.args.priceCents !== blockPrice ||
    event.args.priceCents * event.args.units !== BigInt(order.amountCents) * BigInt(unitsPerShare)
  ) {
    const priceMismatch = Boolean(event && event.args.priceCents !== blockPrice);
    await recordVerificationRejection(
      env,
      order.id,
      priceMismatch ? "price-mismatch" : "event-mismatch",
      priceMismatch
        ? "Valor da cota no evento Redeemed diverge do preço vigente no contrato neste bloco."
        : "Evento Redeemed não corresponde aos dados autorizados pelo cotista.",
      meta,
    );
    return rejected;
  }
  return {
    txHash: event.transactionHash,
    blockNumber: Number(block),
    priceCents: Number(blockPrice),
  };
}

export class RedeemShares extends WorkflowEntrypoint<Env, RedemptionJob> {
  override async run({ payload: { id } }: WorkflowEvent<RedemptionJob>, step: WorkflowStep) {
    const db = createDb(this.env.DB);
    const order = await db.select().from(redemptions).where(eq(redemptions.id, id)).get();
    if (!order?.signed || order.paidAt) return null;
    await db
      .update(redemptions)
      .set({ failed: false })
      .where(and(eq(redemptions.id, id), isNull(redemptions.paidAt)));

    try {
      const verified = await step.do("Verify redemption for custody payout", retries, () =>
        confirmRedemption(this.env, order),
      );
      if (verified === rejected) return rejected;
      if (!verified) {
        await step.do("Audit rejected custody payout", retries, async () => {
          await recordVerificationRejection(
            this.env,
            id,
            "reverted",
            "Operação revertida na Base Sepolia antes da emissão do evento Redeemed.",
          );
        });
        return rejected;
      }
      await step.do("Audit confirmed redemption event", retries, async () => {
        await recordVerifiedRedemption(this.env, order, verified);
      });
      await step.do("Release simulated custody payout", retries, async () => {
        await releaseCustodyPayout(this.env, order, verified);
      });
      try {
        await step.do("Seal verified redemption with ML-DSA-65", sealRetries, async () => {
          const [redemption, payout] = await Promise.all([
            db.select().from(redemptions).where(eq(redemptions.id, id)).get(),
            db.select().from(custodyPayouts).where(eq(custodyPayouts.redemptionId, id)).get(),
          ]);
          if (!redemption || !payout) throw new Error("Verified redemption evidence was not found");
          await sealRedemptionEvidence(this.env, redemption, payout);
        });
      } catch (error) {
        console.error("The optional post-quantum redemption seal was unavailable", error);
      }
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
