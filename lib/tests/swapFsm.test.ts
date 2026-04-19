type SetOptions = {
  ex?: number;
  nx?: boolean;
};

type ScanOptions = {
  match?: string;
  count?: number;
};

type ScanResponse = [string, string[]];

type StoredEntry = {
  value: unknown;
  expiresAtMs: number | null;
};

const store = new Map<string, StoredEntry>();

const isEntryExpired = (key: string): boolean => {
  const entry = store.get(key);
  if (!entry || entry.expiresAtMs === null) {
    return false;
  }

  if (Date.now() >= entry.expiresAtMs) {
    store.delete(key);
    return true;
  }

  return false;
};

const cloneValue = <T>(value: T): T => structuredClone(value);

const redisMock = {
  set: jest.fn<Promise<"OK" | null>, [string, unknown, SetOptions?]>(async (key, value, options) => {
    isEntryExpired(key);

    if (options?.nx === true && store.has(key)) {
      return null;
    }

    const expiresAtMs = typeof options?.ex === "number" ? Date.now() + options.ex * 1000 : null;
    store.set(key, { value: cloneValue(value), expiresAtMs });
    return "OK";
  }),
  get: jest.fn<Promise<unknown>, [string]>(async (key) => {
    if (isEntryExpired(key)) {
      return null;
    }

    const entry = store.get(key);
    return entry ? cloneValue(entry.value) : null;
  }),
  ttl: jest.fn<Promise<number>, [string]>(async (key) => {
    if (isEntryExpired(key) || !store.has(key)) {
      return -2;
    }

    const entry = store.get(key);
    if (!entry || entry.expiresAtMs === null) {
      return -1;
    }

    const seconds = Math.ceil((entry.expiresAtMs - Date.now()) / 1000);
    return seconds > 0 ? seconds : -2;
  }),
  del: jest.fn<Promise<number>, [string]>(async (key) => {
    const existed = store.delete(key);
    return existed ? 1 : 0;
  }),
  scan: jest.fn<Promise<ScanResponse>, [string, ScanOptions?]>(async (cursor, options) => {
    if (cursor !== "0") {
      return ["0", []];
    }

    const allKeys = Array.from(store.keys()).filter((key) => !isEntryExpired(key));
    const match = options?.match ?? "*";
    const count = options?.count ?? allKeys.length;

    const prefix = match.endsWith("*") ? match.slice(0, -1) : match;
    const matchingKeys = allKeys.filter((key) => key.startsWith(prefix));
    return ["0", matchingKeys.slice(0, count)];
  }),
};

jest.mock("../redis", () => ({
  redis: redisMock,
}));

import {
  createSwap,
  getExpiredPendingSwaps,
  getSwap,
  getSwapByDepositAddress,
  transition,
  type SwapRecord,
  type SwapState,
} from "../swapFsm";

const buildSwapInput = (
  swapId: string,
  overrides: Partial<Omit<SwapRecord, "state" | "confirmations">> = {}
): Omit<SwapRecord, "state" | "confirmations"> => {
  const now = Date.now();
  return {
    swapId,
    inputToken: "0xinput",
    inputChainId: 11155111,
    outputToken: "0xoutput",
    outputChainId: 80002,
    fromAmount: "1000000000000000000",
    destinationAddress: "0xdestination",
    slippageBps: 50,
    depositAddress: `0xdeposit-${swapId}`,
    quote: null,
    depositTxHash: null,
    depositBlockNumber: null,
    depositBlockHash: null,
    destinationTxHash: null,
    refundTxHash: null,
    failureReason: null,
    createdAt: now,
    expiresAt: now + 1_800_000,
    detectedAt: null,
    completedAt: null,
    refundedAt: null,
    ...overrides,
  };
};

const createSwapInState = async (swapId: string, targetState: SwapState): Promise<void> => {
  await createSwap(buildSwapInput(swapId));

  switch (targetState) {
    case "PENDING":
      return;
    case "DETECTED":
      await transition(swapId, "DETECTED");
      return;
    case "VALIDATING":
      await transition(swapId, "DETECTED");
      await transition(swapId, "VALIDATING");
      return;
    case "EXECUTING":
      await transition(swapId, "DETECTED");
      await transition(swapId, "VALIDATING");
      await transition(swapId, "EXECUTING");
      return;
    case "COMPLETE":
      await transition(swapId, "DETECTED");
      await transition(swapId, "VALIDATING");
      await transition(swapId, "EXECUTING");
      await transition(swapId, "COMPLETE");
      return;
    case "FAILED":
      await transition(swapId, "DETECTED");
      await transition(swapId, "VALIDATING");
      await transition(swapId, "FAILED");
      return;
    case "EXPIRED":
      await transition(swapId, "EXPIRED");
      return;
    case "REFUNDED":
      await transition(swapId, "DETECTED");
      await transition(swapId, "VALIDATING");
      await transition(swapId, "FAILED");
      await transition(swapId, "REFUNDED");
      return;
  }
};

describe("swapFsm", () => {
  beforeEach(() => {
    store.clear();
    jest.clearAllMocks();
  });

  describe("valid transitions", () => {
    const validCases: Array<[SwapState, SwapState]> = [
      ["PENDING", "DETECTED"],
      ["PENDING", "EXPIRED"],
      ["DETECTED", "PENDING"],
      ["DETECTED", "VALIDATING"],
      ["VALIDATING", "EXECUTING"],
      ["VALIDATING", "FAILED"],
      ["EXECUTING", "COMPLETE"],
      ["EXECUTING", "FAILED"],
      ["FAILED", "REFUNDED"],
      ["EXPIRED", "REFUNDED"],
    ];

    test.each(validCases)("%s -> %s", async (fromState, toState) => {
      const swapId = `valid-${fromState}-${toState}`;
      await createSwapInState(swapId, fromState);
      await expect(transition(swapId, toState)).resolves.toHaveProperty("state", toState);
    });
  });

  describe("invalid transitions", () => {
    const invalidCases: Array<[SwapState, SwapState]> = [
      ["PENDING", "EXECUTING"],
      ["PENDING", "COMPLETE"],
      ["COMPLETE", "PENDING"],
      ["COMPLETE", "FAILED"],
      ["REFUNDED", "PENDING"],
      ["FAILED", "EXECUTING"],
      ["DETECTED", "COMPLETE"],
    ];

    test.each(invalidCases)("%s -> %s throws", async (fromState, toState) => {
      const swapId = `invalid-${fromState}-${toState}`;
      await createSwapInState(swapId, fromState);
      await expect(transition(swapId, toState)).rejects.toThrow(`Invalid transition: ${fromState} -> ${toState}`);
    });
  });

  it("throws when lock is already present", async () => {
    const swapId = "lock-contention";
    await createSwap(buildSwapInput(swapId));
    await redisMock.set(`lock:swap:${swapId}`, "1", { nx: true, ex: 30 });

    await expect(transition(swapId, "DETECTED")).rejects.toThrow("Lock not acquired");
  });

  describe("createSwap", () => {
    it("creates swap with PENDING state and confirmations 0", async () => {
      const created = await createSwap(buildSwapInput("create-defaults"));
      expect(created.state).toBe("PENDING");
      expect(created.confirmations).toBe(0);
    });

    it("sets Redis TTL based on expiresAt", async () => {
      const now = 1_700_000_000_000;
      const nowSpy = jest.spyOn(Date, "now").mockReturnValue(now);

      try {
        const expiresAt = now + 2_499_000;
        await createSwap(buildSwapInput("create-ttl", { expiresAt }));

        const firstSetCall = redisMock.set.mock.calls[0];
        const options = firstSetCall[2];
        expect(options?.ex).toBe(Math.floor((expiresAt - now) / 1000));
      } finally {
        nowSpy.mockRestore();
      }
    });

    it("stores addr:{depositAddress} mapping", async () => {
      const input = buildSwapInput("create-mapping");
      await createSwap(input);

      const mappedSwapId = await redisMock.get(`addr:${input.depositAddress}`);
      expect(mappedSwapId).toBe(input.swapId);
    });
  });

  describe("getSwap", () => {
    it("returns null when swap key does not exist", async () => {
      await expect(getSwap("missing-swap")).resolves.toBeNull();
    });

    it("returns stored swap record when key exists", async () => {
      const input = buildSwapInput("existing-swap");
      await createSwap(input);

      const found = await getSwap(input.swapId);
      expect(found).not.toBeNull();
      expect(found?.swapId).toBe(input.swapId);
    });
  });

  describe("getSwapByDepositAddress", () => {
    it("returns null when address mapping does not exist", async () => {
      await expect(getSwapByDepositAddress("0xmissing")).resolves.toBeNull();
    });

    it("returns swap via address lookup", async () => {
      const input = buildSwapInput("address-lookup");
      await createSwap(input);

      const found = await getSwapByDepositAddress(input.depositAddress);
      expect(found?.swapId).toBe(input.swapId);
    });
  });

  describe("patch handling", () => {
    it("merges patch fields into updated swap", async () => {
      const swapId = "patch-merge";
      await createSwap(buildSwapInput(swapId));

      const updated = await transition(swapId, "DETECTED", {
        depositTxHash: "0xabc123",
        depositBlockNumber: 99,
        depositBlockHash: "0xblock",
        detectedAt: 1234567890,
      });

      expect(updated.depositTxHash).toBe("0xabc123");
      expect(updated.depositBlockNumber).toBe(99);
      expect(updated.depositBlockHash).toBe("0xblock");
      expect(updated.detectedAt).toBe(1234567890);
    });

    it("stores depositTxHash when transitioning PENDING -> DETECTED", async () => {
      const swapId = "patch-deposit-hash";
      await createSwap(buildSwapInput(swapId));

      await transition(swapId, "DETECTED", { depositTxHash: "0xdetectedtx" });

      const stored = await getSwap(swapId);
      expect(stored?.depositTxHash).toBe("0xdetectedtx");
      expect(stored?.state).toBe("DETECTED");
    });
  });

  it("returns only expired PENDING swaps from scan", async () => {
    const now = Date.now();
    const expiredSwap: SwapRecord = {
      ...buildSwapInput("expired-one", { expiresAt: now - 1_000 }),
      state: "PENDING",
      confirmations: 0,
    };
    const activeSwap: SwapRecord = {
      ...buildSwapInput("active-one", { expiresAt: now + 60_000 }),
      state: "PENDING",
      confirmations: 0,
    };
    const detectedSwap: SwapRecord = {
      ...buildSwapInput("detected-one", { expiresAt: now - 1_000 }),
      state: "DETECTED",
      confirmations: 1,
    };

    await redisMock.set("swap:expired-one", expiredSwap);
    await redisMock.set("swap:active-one", activeSwap);
    await redisMock.set("swap:detected-one", detectedSwap);

    const expired = await getExpiredPendingSwaps();
    expect(expired.map((swap) => swap.swapId)).toEqual(["expired-one"]);
  });
});

