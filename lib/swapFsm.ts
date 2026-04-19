import { redis } from "./redis.js";

export type SwapState =
  | "PENDING"
  | "DETECTED"
  | "VALIDATING"
  | "EXECUTING"
  | "COMPLETE"
  | "FAILED"
  | "EXPIRED"
  | "REFUNDED";

export type SwapRecord = {
  swapId: string;
  state: SwapState;
  inputToken: string;
  inputChainId: number;
  outputToken: string;
  outputChainId: number;
  fromAmount: string;
  destinationAddress: string;
  slippageBps: number;
  depositAddress: string;
  quote: object | null;
  depositTxHash: string | null;
  depositBlockNumber: number | null;
  depositBlockHash: string | null;
  destinationTxHash: string | null;
  refundTxHash: string | null;
  failureReason: string | null;
  createdAt: number;
  expiresAt: number;
  detectedAt: number | null;
  completedAt: number | null;
  refundedAt: number | null;
  confirmations: number;
};

const LOCK_TTL_SECONDS = 30;
const TERMINAL_TTL_SECONDS = 86400;
const SCAN_LIMIT = 100;

const validTransitions: Record<SwapState, ReadonlyArray<SwapState>> = {
  PENDING: ["DETECTED", "EXPIRED"],
  DETECTED: ["PENDING", "DETECTED", "VALIDATING"],
  VALIDATING: ["EXECUTING", "FAILED"],
  EXECUTING: ["COMPLETE", "FAILED"],
  COMPLETE: [],
  FAILED: ["REFUNDED"],
  EXPIRED: ["REFUNDED"],
  REFUNDED: [],
};

const swapKey = (swapId: string): string => `swap:${swapId}`;
const lockKey = (swapId: string): string => `lock:swap:${swapId}`;
const depositAddressKey = (depositAddress: string): string => `addr:${depositAddress}`;

const isTerminalState = (state: SwapState): boolean =>
  state === "COMPLETE" || state === "FAILED" || state === "REFUNDED";

const isTransitionAllowed = (from: SwapState, to: SwapState): boolean => validTransitions[from].includes(to);

const parseScanResult = (result: unknown): [string, string[]] => {
  if (!Array.isArray(result) || result.length !== 2) {
    return ["0", []];
  }

  const [cursorRaw, keysRaw] = result;
  const cursor = typeof cursorRaw === "string" ? cursorRaw : "0";
  const keys = Array.isArray(keysRaw) ? keysRaw.filter((k): k is string => typeof k === "string") : [];

  return [cursor, keys];
};

export async function createSwap(data: Omit<SwapRecord, "state" | "confirmations">): Promise<SwapRecord> {
  const ttlSeconds = Math.floor((data.expiresAt - Date.now()) / 1000);

  const swap: SwapRecord = {
    ...data,
    state: "PENDING",
    confirmations: 0,
  };

  await redis.set(swapKey(data.swapId), swap, { ex: ttlSeconds });
  await redis.set(depositAddressKey(data.depositAddress), data.swapId);

  return swap;
}

export async function getSwap(swapId: string): Promise<SwapRecord | null> {
  const value = await redis.get<SwapRecord>(swapKey(swapId));
  return value ?? null;
}

export async function getSwapByDepositAddress(depositAddress: string): Promise<SwapRecord | null> {
  const linkedSwapId = await redis.get<string>(depositAddressKey(depositAddress));
  if (typeof linkedSwapId !== "string" || linkedSwapId.length === 0) {
    return null;
  }

  return getSwap(linkedSwapId);
}

export async function transition(
  swapId: string,
  toState: SwapState,
  patch: Partial<SwapRecord> = {}
): Promise<SwapRecord> {
  const lockAcquired = await redis.set(lockKey(swapId), "1", { nx: true, ex: LOCK_TTL_SECONDS });
  if (lockAcquired === null) {
    throw new Error("Lock not acquired - transition already in progress");
  }

  try {
    const current = await getSwap(swapId);
    if (!current) {
      throw new Error("Swap not found");
    }

    if (!isTransitionAllowed(current.state, toState)) {
      throw new Error(`Invalid transition: ${current.state} -> ${toState}`);
    }

    const updated: SwapRecord = {
      ...current,
      ...patch,
      state: toState,
    };

    const key = swapKey(swapId);
    if (isTerminalState(toState)) {
      await redis.set(key, updated, { ex: TERMINAL_TTL_SECONDS });
    } else {
      const ttlSeconds = await redis.ttl(key);
      if (ttlSeconds > 0) {
        await redis.set(key, updated, { ex: ttlSeconds });
      } else {
        await redis.set(key, updated);
      }
    }

    return updated;
  } finally {
    await redis.del(lockKey(swapId));
  }
}

export async function deleteDepositAddressMapping(depositAddress: string): Promise<void> {
  await redis.del(depositAddressKey(depositAddress));
}

export async function getExpiredPendingSwaps(): Promise<SwapRecord[]> {
  const keys: string[] = [];
  let cursor = "0";
  let scanned = 0;

  do {
    const [nextCursor, batchKeys] = parseScanResult(
      await redis.scan(cursor, { match: "swap:*", count: Math.min(SCAN_LIMIT - scanned, SCAN_LIMIT) })
    );

    const remaining = SCAN_LIMIT - scanned;
    const limitedBatch = batchKeys.slice(0, remaining);
    keys.push(...limitedBatch);

    scanned += limitedBatch.length;
    cursor = nextCursor;
  } while (cursor !== "0" && scanned < SCAN_LIMIT);

  if (keys.length === 0) {
    return [];
  }

  const now = Date.now();
  const swaps: Array<SwapRecord | null> = await Promise.all(keys.map((key) => redis.get<SwapRecord>(key)));

  return swaps.filter(
    (swap): swap is SwapRecord => swap !== null && swap.state === "PENDING" && swap.expiresAt < now
  );
}

