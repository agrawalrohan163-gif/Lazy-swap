import type { SwapRecord } from "../swapFsm";

type Primitive = string | number | boolean | undefined | null;

const getSwapMock = jest.fn<Promise<SwapRecord | null>, [string]>();
const transitionMock = jest.fn<Promise<SwapRecord>, [string, SwapRecord["state"], Partial<SwapRecord>?]>();
const getExpiredPendingSwapsMock = jest.fn<Promise<SwapRecord[]>, []>();

const getRoutesMock = jest.fn<Promise<Array<Record<string, unknown>>>, [Record<string, unknown>]>();
const getProviderMock = jest.fn();
const getEscrowContractMock = jest.fn();

const confirmationQueueAddMock = jest.fn<Promise<unknown>, [string, unknown, Record<string, unknown>]>();
const refundQueueAddMock = jest.fn<Promise<unknown>, [string, unknown, Record<string, unknown>]>();

const sqlMock = jest.fn<
  Promise<{ rows: Array<Record<string, unknown>> }>,
  [TemplateStringsArray, ...Primitive[]]
>(async () => ({ rows: [] }));

const ethersIdMock = jest.fn((value: string) => `mocked-${value}`);

jest.mock("ethers", () => ({
  id: (value: string) => ethersIdMock(value),
}));

jest.mock("../swapFsm", () => ({
  getSwap: (...args: [string]) => getSwapMock(...args),
  transition: (...args: [string, SwapRecord["state"], Partial<SwapRecord>?]) => transitionMock(...args),
  getExpiredPendingSwaps: () => getExpiredPendingSwapsMock(),
}));

jest.mock("../lifi", () => ({
  getRoutes: (...args: [Record<string, unknown>]) => getRoutesMock(...args),
}));

jest.mock("../providers", () => ({
  getProvider: (...args: [number]) => getProviderMock(...args),
  getEscrowContract: (...args: [number]) => getEscrowContractMock(...args),
}));

jest.mock("../queues", () => ({
  confirmationQueue: { add: (...args: [string, unknown, Record<string, unknown>]) => confirmationQueueAddMock(...args) },
  refundQueue: { add: (...args: [string, unknown, Record<string, unknown>]) => refundQueueAddMock(...args) },
  redisConnection: {},
}));

jest.mock("@vercel/postgres", () => ({
  sql: (...args: [TemplateStringsArray, ...Primitive[]]) => sqlMock(...args),
}));

import { processConfirmationJob } from "../../workers/confirmationWorker";
import { processRefundJob } from "../../workers/refundWorker";
import { runTtlExpiryIteration } from "../../workers/ttlExpiryWorker";

const noopSleep = async (): Promise<void> => {};

const makeSwap = (overrides: Partial<SwapRecord> = {}): SwapRecord => ({
  swapId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  state: "DETECTED",
  inputToken: "0x0000000000000000000000000000000000000000",
  inputChainId: 11155111,
  outputToken: "0x0000000000000000000000000000000000000002",
  outputChainId: 80002,
  fromAmount: "1000",
  destinationAddress: "0x0000000000000000000000000000000000000003",
  slippageBps: 50,
  depositAddress: "0x0000000000000000000000000000000000000aaa",
  quote: { estimate: { toAmount: "900" } },
  depositTxHash: "0xdeposit",
  depositBlockNumber: 10,
  depositBlockHash: "0xblockhash",
  destinationTxHash: null,
  refundTxHash: null,
  failureReason: null,
  createdAt: Date.now(),
  expiresAt: Date.now() + 1_800_000,
  detectedAt: Date.now(),
  completedAt: null,
  refundedAt: null,
  confirmations: 0,
  ...overrides,
});

const buildProvider = (overrides?: Partial<Record<string, unknown>>) => ({
  getBlockNumber: jest.fn(async () => 20),
  getBlock: jest.fn(async () => ({ hash: "0xblockhash" })),
  getTransactionReceipt: jest.fn(async () => ({ status: 1, hash: "0xreceipt", logs: [] })),
  getTransaction: jest.fn(async () => ({ value: 1000n })),
  ...overrides,
});

describe("workers", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    jest.clearAllMocks();

    getSwapMock.mockImplementation(async (swapId: string) => makeSwap({ swapId }));
    transitionMock.mockImplementation(
      async (swapId: string, toState: SwapRecord["state"], patch?: Partial<SwapRecord>) =>
        makeSwap({ swapId, state: toState, ...patch })
    );
    getExpiredPendingSwapsMock.mockResolvedValue([]);
    getRoutesMock.mockResolvedValue([
      { steps: [{ tool: "mock-bridge", estimate: { approvalAddress: "0x0000000000000000000000000000000000000abc" } }] },
    ]);
    getProviderMock.mockReturnValue(buildProvider({ getBlockNumber: jest.fn(async () => 30) }));
    getEscrowContractMock.mockReturnValue({
      execute: jest.fn(async () => ({ wait: jest.fn(async () => ({ status: 1, hash: "0xexec" })) })),
      refund: jest.fn(async () => ({ wait: jest.fn(async () => ({ hash: "0xrefund" })) })),
    });
    confirmationQueueAddMock.mockResolvedValue({});
    refundQueueAddMock.mockResolvedValue({});
    sqlMock.mockResolvedValue({ rows: [] });
    globalThis.fetch = jest.fn(async () =>
      new Response(JSON.stringify({ status: "DONE", receiving: { txHash: "0xdestination" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    ) as unknown as typeof fetch;
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  describe("confirmation worker", () => {
    it("requeues job with 15s delay when confirmations < threshold", async () => {
      const provider = buildProvider({ getBlockNumber: jest.fn(async () => 15) });
      getProviderMock.mockReturnValue(provider);
      getSwapMock.mockResolvedValue(makeSwap({ confirmations: 0, depositBlockHash: "0xblockhash" }));

      await processConfirmationJob(
        { swapId: "swap1", depositBlockNumber: 10, depositTxHash: "0xdeposit" },
        { sleep: noopSleep }
      );

      expect(confirmationQueueAddMock).toHaveBeenCalledWith(
        "confirm",
        { swapId: "swap1", depositBlockNumber: 10, depositTxHash: "0xdeposit" },
        expect.objectContaining({ delay: 15000 })
      );
    });

    it("stores depositBlockHash on first confirmation check", async () => {
      getSwapMock.mockResolvedValue(makeSwap({ swapId: "swap2", depositBlockHash: null }));
      const provider = buildProvider({ getBlockNumber: jest.fn(async () => 11) });
      getProviderMock.mockReturnValue(provider);

      await processConfirmationJob(
        { swapId: "swap2", depositBlockNumber: 10, depositTxHash: "0xdeposit" },
        { sleep: noopSleep }
      );

      expect(transitionMock).toHaveBeenCalledWith("swap2", "DETECTED", expect.objectContaining({ depositBlockHash: "0xblockhash" }));
    });

    it("detects reorg when block hash changes and resets swap to PENDING", async () => {
      getSwapMock.mockResolvedValue(makeSwap({ swapId: "swap3", depositBlockHash: "0xold" }));
      const provider = buildProvider({ getBlock: jest.fn(async () => ({ hash: "0xnew" })) });
      getProviderMock.mockReturnValue(provider);

      await expect(
        processConfirmationJob(
          { swapId: "swap3", depositBlockNumber: 10, depositTxHash: "0xdeposit" },
          { sleep: noopSleep }
        )
      ).rejects.toThrow("Reorg detected - swap reset to PENDING");

      expect(transitionMock).toHaveBeenCalledWith(
        "swap3",
        "PENDING",
        expect.objectContaining({ depositBlockHash: null, confirmations: 0, depositTxHash: null })
      );
    });

    it("transitions VALIDATING -> FAILED when LI.FI returns NO_ROUTE", async () => {
      getRoutesMock.mockRejectedValueOnce(new Error("NO_ROUTE"));

      await processConfirmationJob(
        { swapId: "swap4", depositBlockNumber: 10, depositTxHash: "0xdeposit" },
        { sleep: noopSleep }
      );

      expect(transitionMock).toHaveBeenCalledWith("swap4", "FAILED", expect.objectContaining({ failureReason: "No route available" }));
      expect(refundQueueAddMock).toHaveBeenCalled();
    });

    it("transitions VALIDATING -> FAILED when amount mismatch detected", async () => {
      const provider = buildProvider({
        getBlockNumber: jest.fn(async () => 30),
        getTransaction: jest.fn(async () => ({ value: 100n })),
      });
      getProviderMock.mockReturnValue(provider);

      await processConfirmationJob(
        { swapId: "swap5", depositBlockNumber: 10, depositTxHash: "0xdeposit" },
        { sleep: noopSleep }
      );

      expect(transitionMock).toHaveBeenCalledWith("swap5", "FAILED", expect.objectContaining({ failureReason: "Amount mismatch" }));
      expect(refundQueueAddMock).toHaveBeenCalled();
    });

    it("transitions EXECUTING -> FAILED when contract.execute() throws", async () => {
      getEscrowContractMock.mockReturnValue({
        execute: jest.fn(async () => {
          throw new Error("boom");
        }),
      });

      await processConfirmationJob(
        { swapId: "swap6", depositBlockNumber: 10, depositTxHash: "0xdeposit" },
        { sleep: noopSleep }
      );

      expect(transitionMock).toHaveBeenCalledWith(
        "swap6",
        "FAILED",
        expect.objectContaining({ failureReason: "Contract execution failed" })
      );
      expect(refundQueueAddMock).toHaveBeenCalled();
    });

    it("transitions EXECUTING -> FAILED when LI.FI bridge status is FAILED", async () => {
      globalThis.fetch = jest.fn(async () =>
        new Response(JSON.stringify({ status: "FAILED" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      ) as unknown as typeof fetch;

      await processConfirmationJob(
        { swapId: "swap7", depositBlockNumber: 10, depositTxHash: "0xdeposit" },
        { sleep: noopSleep }
      );

      expect(transitionMock).toHaveBeenCalledWith(
        "swap7",
        "FAILED",
        expect.objectContaining({ failureReason: "Bridge transfer failed" })
      );
      expect(refundQueueAddMock).toHaveBeenCalled();
    });

    it("transitions EXECUTING -> FAILED when bridge polling times out (20 attempts)", async () => {
      globalThis.fetch = jest.fn(async () =>
        new Response(JSON.stringify({ status: "PENDING" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      ) as unknown as typeof fetch;

      await processConfirmationJob(
        { swapId: "swap8", depositBlockNumber: 10, depositTxHash: "0xdeposit" },
        { sleep: noopSleep }
      );

      expect(globalThis.fetch).toHaveBeenCalledTimes(20);
      expect(transitionMock).toHaveBeenCalledWith(
        "swap8",
        "FAILED",
        expect.objectContaining({ failureReason: "Bridge timeout" })
      );
      expect(refundQueueAddMock).toHaveBeenCalled();
    });

    it("writes to Postgres and transitions to COMPLETE on success", async () => {
      await processConfirmationJob(
        { swapId: "swap9", depositBlockNumber: 10, depositTxHash: "0xdeposit" },
        { sleep: noopSleep }
      );

      expect(transitionMock).toHaveBeenCalledWith(
        "swap9",
        "COMPLETE",
        expect.objectContaining({ destinationTxHash: "0xdestination" })
      );
      expect(sqlMock).toHaveBeenCalledTimes(1);
    });

    it("enqueues refund job on every FAILED transition path", async () => {
      getRoutesMock.mockRejectedValueOnce(new Error("NO_ROUTE"));

      await processConfirmationJob(
        { swapId: "swap10", depositBlockNumber: 10, depositTxHash: "0xdeposit" },
        { sleep: noopSleep }
      );

      expect(refundQueueAddMock).toHaveBeenCalledWith(
        "refund",
        { swapId: "swap10" },
        expect.objectContaining({ jobId: "refund-swap10" })
      );
    });
  });

  describe("refund worker", () => {
    const makeJob = (swapId: string, attempts = 5, attemptsMade = 0) =>
      ({
        data: { swapId },
        opts: { attempts },
        attemptsMade,
      } as unknown as import("bullmq").Job<{ swapId: string }>);

    it("returns without action if swap is null", async () => {
      getSwapMock.mockResolvedValueOnce(null);

      await processRefundJob(makeJob("refund1"));

      expect(getEscrowContractMock).not.toHaveBeenCalled();
    });

    it("returns without action if swap state is not FAILED or EXPIRED", async () => {
      getSwapMock.mockResolvedValueOnce(makeSwap({ state: "COMPLETE" }));

      await processRefundJob(makeJob("refund2"));

      expect(getEscrowContractMock).not.toHaveBeenCalled();
    });

    it("calls contract.refund() with correct bytes32 swapId", async () => {
      const swap = makeSwap({ swapId: "refund3", state: "FAILED" });
      getSwapMock.mockResolvedValueOnce(swap);
      const refundMock = jest.fn(async () => ({ wait: jest.fn(async () => ({ hash: "0xhash3" })) }));
      getEscrowContractMock.mockReturnValueOnce({ refund: refundMock });

      await processRefundJob(makeJob("refund3"));

      expect(ethersIdMock).toHaveBeenCalledWith("refund3");
      expect(refundMock).toHaveBeenCalledWith("mocked-refund3");
    });

    it("transitions to REFUNDED and stores refundTxHash on success", async () => {
      const swap = makeSwap({ swapId: "refund4", state: "EXPIRED" });
      getSwapMock.mockResolvedValueOnce(swap);
      getEscrowContractMock.mockReturnValueOnce({
        refund: jest.fn(async () => ({ wait: jest.fn(async () => ({ hash: "0xrefund4" })) })),
      });

      await processRefundJob(makeJob("refund4"));

      expect(transitionMock).toHaveBeenCalledWith(
        "refund4",
        "REFUNDED",
        expect.objectContaining({ refundTxHash: "0xrefund4" })
      );
    });

    it("throws on contract failure so BullMQ retries", async () => {
      const swap = makeSwap({ swapId: "refund5", state: "FAILED" });
      getSwapMock.mockResolvedValueOnce(swap);
      getEscrowContractMock.mockReturnValueOnce({
        refund: jest.fn(async () => {
          throw new Error("refund-failed");
        }),
      });

      await expect(processRefundJob(makeJob("refund5", 5, 0))).rejects.toThrow("refund-failed");
    });
  });

  describe("ttl expiry worker", () => {
    it("calls getExpiredPendingSwaps and transitions each to EXPIRED", async () => {
      getExpiredPendingSwapsMock.mockResolvedValueOnce([
        makeSwap({ swapId: "ttl1", state: "PENDING" }),
        makeSwap({ swapId: "ttl2", state: "PENDING" }),
      ]);

      await runTtlExpiryIteration();

      expect(transitionMock).toHaveBeenCalledWith("ttl1", "EXPIRED");
      expect(transitionMock).toHaveBeenCalledWith("ttl2", "EXPIRED");
    });

    it("enqueues refund job for each expired swap with correct jobId", async () => {
      getExpiredPendingSwapsMock.mockResolvedValueOnce([makeSwap({ swapId: "ttl3", state: "PENDING" })]);

      await runTtlExpiryIteration();

      expect(refundQueueAddMock).toHaveBeenCalledWith(
        "refund",
        { swapId: "ttl3" },
        expect.objectContaining({ jobId: "refund-ttl3" })
      );
    });

    it("continues processing remaining swaps if one transition throws", async () => {
      getExpiredPendingSwapsMock.mockResolvedValueOnce([
        makeSwap({ swapId: "ttl4", state: "PENDING" }),
        makeSwap({ swapId: "ttl5", state: "PENDING" }),
      ]);
      transitionMock.mockRejectedValueOnce(new Error("ttl-failure"));

      await runTtlExpiryIteration();

      expect(refundQueueAddMock).toHaveBeenCalledWith(
        "refund",
        { swapId: "ttl5" },
        expect.objectContaining({ jobId: "refund-ttl5" })
      );
    });
  });
});
