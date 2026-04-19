import { Worker, type Job } from "bullmq";
import { id } from "ethers";
import { sql } from "@vercel/postgres";
import { redisConnection } from "../lib/queues.js";
import { getEscrowContract } from "../lib/providers.js";
import { getSwap, transition } from "../lib/swapFsm.js";

export type RefundJobData = {
  swapId: string;
};

const writeRefundHistory = async (
  swapId: string,
  refundTxHash: string,
  refundedAt: number
): Promise<void> => {
  await sql`
    INSERT INTO swap_history (swap_id, state, refund_tx_hash, refunded_at)
    VALUES (${swapId}, ${"REFUNDED"}, ${refundTxHash}, ${new Date(refundedAt).toISOString()})
    ON CONFLICT (swap_id) DO UPDATE SET
      state = EXCLUDED.state,
      refund_tx_hash = EXCLUDED.refund_tx_hash,
      refunded_at = EXCLUDED.refunded_at;
  `;
};

export async function processRefundJob(job: Job<RefundJobData>): Promise<void> {
  const swap = await getSwap(job.data.swapId);
  if (!swap) {
    console.warn(`Refund job for missing swap: ${job.data.swapId}`);
    return;
  }

  if (swap.state !== "FAILED" && swap.state !== "EXPIRED") {
    console.warn(`Refund job for swap in unexpected state: ${swap.state}`);
    return;
  }

  try {
    const contract = getEscrowContract(swap.inputChainId);
    const swapIdBytes32 = id(swap.swapId);
    const tx = await contract.refund(swapIdBytes32);
    const receipt = await tx.wait(1);

    const refundedAt = Date.now();
    await transition(swap.swapId, "REFUNDED", {
      refundTxHash: receipt.hash,
      refundedAt,
    });
    await writeRefundHistory(swap.swapId, receipt.hash, refundedAt);
  } catch (error) {
    const configuredAttempts = job.opts.attempts ?? 1;
    if (job.attemptsMade + 1 >= configuredAttempts) {
      console.error(`MANUAL REFUND REQUIRED for swapId: ${job.data.swapId}`);
    }
    throw error;
  }
}

export function startRefundWorker(): Worker<RefundJobData> {
  return new Worker<RefundJobData>(
    "refunds",
    async (job: Job<RefundJobData>) => {
      await processRefundJob(job);
    },
    {
      connection: redisConnection,
      concurrency: 2,
      removeOnComplete: { count: 0 },
      removeOnFail: { count: 1_000_000 },
    }
  );
}
