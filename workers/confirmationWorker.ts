import { Worker, type Job } from "bullmq";
import { id } from "ethers";
import { sql } from "@vercel/postgres";
import { getRoutes, type LifiRoute } from "../lib/lifi.js";
import { confirmationQueue, refundQueue, redisConnection } from "../lib/queues.js";
import { getEscrowContract, getProvider } from "../lib/providers.js";
import { getSwap, transition, type SwapRecord } from "../lib/swapFsm.js";

export type ConfirmationJobData = {
  swapId: string;
  depositBlockNumber: number;
  depositTxHash: string;
};

type LifiStatusResponse = {
  status?: string;
  receiving?: {
    txHash?: string;
  };
};

const NATIVE_TOKEN_ADDRESS = "0x0000000000000000000000000000000000000000";
const TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55aebd3f6d40";
const BRIDGE_POLL_INTERVAL_MS = 15_000;
const BRIDGE_MAX_ATTEMPTS = 20;

const getThreshold = (chainId: number): number => (chainId === 11155111 ? 12 : 6);

const parseHexAddress = (topic: string): string => `0x${topic.slice(26)}`.toLowerCase();

const queueRefund = async (swapId: string): Promise<void> => {
  await refundQueue.add(
    "refund",
    { swapId },
    {
      jobId: `refund-${swapId}`,
      attempts: 5,
      backoff: { type: "exponential", delay: 60_000 },
      removeOnComplete: true,
      removeOnFail: false,
    }
  );
};

const markFailedAndQueueRefund = async (swapId: string, reason: string): Promise<void> => {
  await transition(swapId, "FAILED", { failureReason: reason });
  await queueRefund(swapId);
};

const getApprovalAddress = (routes: LifiRoute[]): string | null => {
  const firstRoute = routes[0];
  if (!firstRoute || !Array.isArray(firstRoute.steps) || firstRoute.steps.length === 0) {
    return null;
  }

  const firstStep = firstRoute.steps[0] as {
    estimate?: { approvalAddress?: unknown };
  };
  const approvalAddress = firstStep.estimate?.approvalAddress;
  return typeof approvalAddress === "string" && approvalAddress.length > 0 ? approvalAddress : null;
};

const getBridgeTool = (routes: LifiRoute[]): string | null => {
  const firstRoute = routes[0];
  if (!firstRoute || !Array.isArray(firstRoute.steps) || firstRoute.steps.length === 0) {
    return null;
  }

  const firstStep = firstRoute.steps[0] as { tool?: unknown };
  return typeof firstStep.tool === "string" && firstStep.tool.length > 0 ? firstStep.tool : null;
};

const fetchLifiStatus = async (
  txHash: string,
  bridge: string,
  fromChain: number,
  toChain: number
): Promise<LifiStatusResponse> => {
  const url = new URL("https://li.quest/v1/status");
  url.searchParams.set("txHash", txHash);
  url.searchParams.set("bridge", bridge);
  url.searchParams.set("fromChain", String(fromChain));
  url.searchParams.set("toChain", String(toChain));

  const response = await fetch(url.toString(), { method: "GET" });
  if (!response.ok) {
    throw new Error(`LI.FI status request failed: ${response.status}`);
  }

  return (await response.json()) as LifiStatusResponse;
};

const waitForBridgeCompletion = async (
  txHash: string,
  bridge: string,
  fromChain: number,
  toChain: number,
  sleep: (ms: number) => Promise<void>
): Promise<{ destinationTxHash: string | null; status: "DONE" | "FAILED" | "TIMEOUT" }> => {
  for (let attempt = 0; attempt < BRIDGE_MAX_ATTEMPTS; attempt += 1) {
    const statusPayload = await fetchLifiStatus(txHash, bridge, fromChain, toChain);
    if (statusPayload.status === "DONE") {
      const destinationTxHash = statusPayload.receiving?.txHash ?? null;
      return { destinationTxHash, status: "DONE" };
    }

    if (statusPayload.status === "FAILED") {
      return { destinationTxHash: null, status: "FAILED" };
    }

    await sleep(BRIDGE_POLL_INTERVAL_MS);
  }

  return { destinationTxHash: null, status: "TIMEOUT" };
};

const isAmountWithinTolerance = (expected: bigint, actual: bigint): boolean => {
  const tolerance = (expected * 10n) / 10_000n;
  const diff = expected > actual ? expected - actual : actual - expected;
  return diff <= tolerance;
};

const validateDepositAmount = async (swap: SwapRecord): Promise<boolean> => {
  if (!swap.depositTxHash) {
    return false;
  }

  const provider = getProvider(swap.inputChainId);
  const receipt = await provider.getTransactionReceipt(swap.depositTxHash);
  if (!receipt) {
    return false;
  }

  const expectedAmount = BigInt(swap.fromAmount);

  if (swap.inputToken.toLowerCase() === NATIVE_TOKEN_ADDRESS) {
    const tx = await provider.getTransaction(swap.depositTxHash);
    if (!tx) {
      return false;
    }

    return isAmountWithinTolerance(expectedAmount, tx.value);
  }

  const expectedToken = swap.inputToken.toLowerCase();
  const expectedTo = swap.depositAddress.toLowerCase();
  let matchedAmount = 0n;

  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== expectedToken) {
      continue;
    }
    if (!Array.isArray(log.topics) || log.topics.length < 3) {
      continue;
    }
    if (log.topics[0]?.toLowerCase() !== TRANSFER_TOPIC) {
      continue;
    }

    const toAddress = parseHexAddress(log.topics[2] ?? "");
    if (toAddress !== expectedTo) {
      continue;
    }

    if (!log.data) {
      continue;
    }

    try {
      matchedAmount += BigInt(log.data);
    } catch {
      continue;
    }
  }

  return matchedAmount === expectedAmount;
};

const writeCompleteHistory = async (
  swap: SwapRecord,
  destinationTxHash: string | null
): Promise<void> => {
  const toAmount =
    (swap.quote as { estimate?: { toAmount?: string } } | null)?.estimate?.toAmount ?? null;
  const platformFee = Number(process.env.PLATFORM_FEE_BPS ?? "10");

  await sql`
    INSERT INTO swap_history (
      swap_id, state, input_token, input_chain_id, output_token, output_chain_id,
      from_amount, to_amount, depositor, destination, deposit_tx_hash, destination_tx_hash,
      platform_fee, created_at, completed_at
    ) VALUES (
      ${swap.swapId},
      ${"COMPLETE"},
      ${swap.inputToken},
      ${swap.inputChainId},
      ${swap.outputToken},
      ${swap.outputChainId},
      ${swap.fromAmount},
      ${toAmount},
      ${swap.destinationAddress},
      ${swap.destinationAddress},
      ${swap.depositTxHash},
      ${destinationTxHash},
      ${platformFee},
      ${new Date(swap.createdAt).toISOString()},
      ${new Date().toISOString()}
    )
    ON CONFLICT (swap_id) DO UPDATE SET
      state = EXCLUDED.state,
      destination_tx_hash = EXCLUDED.destination_tx_hash,
      completed_at = EXCLUDED.completed_at,
      to_amount = EXCLUDED.to_amount;
  `;
};

const sleep = async (ms: number): Promise<void> => {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
};

export async function processConfirmationJob(
  data: ConfirmationJobData,
  options?: { sleep?: (ms: number) => Promise<void> }
): Promise<void> {
  const swap = await getSwap(data.swapId);
  if (!swap) {
    console.warn(`Confirmation job for missing swap: ${data.swapId}`);
    return;
  }

  if (swap.state !== "DETECTED") {
    console.warn(`Stale confirmation job for swap ${data.swapId} in state ${swap.state}`);
    return;
  }

  try {
    const provider = getProvider(swap.inputChainId);
    const currentBlock = await provider.getBlockNumber();
    const confirmations = currentBlock - data.depositBlockNumber;

    await transition(swap.swapId, "DETECTED", { confirmations });

    const block = await provider.getBlock(data.depositBlockNumber);
    if (!block?.hash) {
      await markFailedAndQueueRefund(swap.swapId, "Deposit block not found");
      return;
    }

    if (swap.depositBlockHash === null) {
      await transition(swap.swapId, "DETECTED", { depositBlockHash: block.hash, confirmations });
    } else if (block.hash !== swap.depositBlockHash) {
      console.error(`REORG DETECTED for swap ${swap.swapId} at block ${data.depositBlockNumber}`);
      await transition(swap.swapId, "PENDING", {
        depositBlockHash: null,
        confirmations: 0,
        depositTxHash: null,
      });
      throw new Error("Reorg detected - swap reset to PENDING");
    }

    const threshold = getThreshold(swap.inputChainId);
    if (confirmations < threshold) {
      throw new Error("REQUEUE");
    }

    try {
      await transition(swap.swapId, "VALIDATING");
    } catch (error) {
      console.warn(`Unable to transition swap ${swap.swapId} to VALIDATING`, error);
      return;
    }

    const receipt = swap.depositTxHash
      ? await provider.getTransactionReceipt(swap.depositTxHash)
      : null;

    if (!receipt) {
      await markFailedAndQueueRefund(swap.swapId, "Receipt not found");
      return;
    }

    const amountValid = await validateDepositAmount(swap);
    if (!amountValid) {
      await markFailedAndQueueRefund(swap.swapId, "Amount mismatch");
      return;
    }

    let routes: LifiRoute[];
    try {
      routes = await getRoutes({
        fromChainId: swap.inputChainId,
        toChainId: swap.outputChainId,
        fromToken: swap.inputToken,
        toToken: swap.outputToken,
        fromAmount: swap.fromAmount,
        slippageBps: swap.slippageBps,
      });
    } catch (error) {
      if (error instanceof Error && error.message === "NO_ROUTE") {
        await markFailedAndQueueRefund(swap.swapId, "No route available");
        return;
      }
      await markFailedAndQueueRefund(swap.swapId, "Routing error");
      return;
    }

    await transition(swap.swapId, "EXECUTING");

    const lifiRouterAddress = getApprovalAddress(routes);
    const bridgeTool = getBridgeTool(routes);
    if (!lifiRouterAddress || !bridgeTool) {
      await markFailedAndQueueRefund(swap.swapId, "Routing error");
      return;
    }

    let executionHash: string;
    try {
      const contract = getEscrowContract(swap.inputChainId);
      const swapIdBytes32 = id(swap.swapId);
      const tx = await contract.execute(swapIdBytes32, lifiRouterAddress);
      const executionReceipt = await tx.wait(1);

      if (!executionReceipt || executionReceipt.status === 0) {
        await markFailedAndQueueRefund(swap.swapId, "Contract execution failed");
        return;
      }

      executionHash = executionReceipt.hash;
    } catch {
      await markFailedAndQueueRefund(swap.swapId, "Contract execution failed");
      return;
    }

    const bridgeStatus = await waitForBridgeCompletion(
      executionHash,
      bridgeTool,
      swap.inputChainId,
      swap.outputChainId,
      options?.sleep ?? sleep
    );

    if (bridgeStatus.status === "FAILED") {
      await markFailedAndQueueRefund(swap.swapId, "Bridge transfer failed");
      return;
    }

    if (bridgeStatus.status === "TIMEOUT") {
      await markFailedAndQueueRefund(swap.swapId, "Bridge timeout");
      return;
    }

    await transition(swap.swapId, "COMPLETE", {
      destinationTxHash: bridgeStatus.destinationTxHash,
      completedAt: Date.now(),
    });

    await writeCompleteHistory(swap, bridgeStatus.destinationTxHash);
  } catch (error) {
    if (error instanceof Error && error.message === "REQUEUE") {
      await confirmationQueue.add("confirm", data, {
        delay: 15_000,
        jobId: `${swap.swapId}-${Date.now()}`,
        removeOnComplete: true,
        removeOnFail: false,
      });
      return;
    }
    throw error;
  }
}

export function startConfirmationWorker(): Worker<ConfirmationJobData> {
  return new Worker<ConfirmationJobData>(
    "confirmations",
    async (job: Job<ConfirmationJobData>) => {
      await processConfirmationJob(job.data);
    },
    {
      connection: redisConnection,
      concurrency: 3,
      removeOnComplete: { count: 0 },
      removeOnFail: { count: 1_000_000 },
    }
  );
}
