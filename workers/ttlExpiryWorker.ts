import { refundQueue } from "../lib/queues.js";
import { getExpiredPendingSwaps, transition } from "../lib/swapFsm.js";

export async function runTtlExpiryIteration(): Promise<void> {
  const expiredSwaps = await getExpiredPendingSwaps();

  for (const swap of expiredSwaps) {
    try {
      await transition(swap.swapId, "EXPIRED");
      await refundQueue.add(
        "refund",
        { swapId: swap.swapId },
        {
          jobId: `refund-${swap.swapId}`,
          attempts: 5,
          backoff: { type: "exponential", delay: 60_000 },
          removeOnComplete: true,
          removeOnFail: false,
        }
      );
      console.log(`Expired and queued refund for swap: ${swap.swapId}`);
    } catch (error) {
      console.error(`Failed to expire swap ${swap.swapId}:`, error);
    }
  }
}

export function startTtlExpiryWorker(): void {
  setInterval(async () => {
    await runTtlExpiryIteration();
  }, 60_000);
}
