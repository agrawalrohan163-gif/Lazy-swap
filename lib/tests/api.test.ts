import { createHmac } from "node:crypto";
import type { SwapRecord } from "../swapFsm";

process.env.REDIS_URL = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";
process.env.NEXT_PUBLIC_ESCROW_VAULT_SEPOLIA =
  process.env.NEXT_PUBLIC_ESCROW_VAULT_SEPOLIA ?? "0x0000000000000000000000000000000000000AAA";
process.env.NEXT_PUBLIC_ESCROW_VAULT_AMOY =
  process.env.NEXT_PUBLIC_ESCROW_VAULT_AMOY ?? "0x0000000000000000000000000000000000000BBB";
process.env.ALCHEMY_WEBHOOK_SIGNING_KEY = process.env.ALCHEMY_WEBHOOK_SIGNING_KEY ?? "test-signing-key";
process.env.ALCHEMY_WEBHOOK_AUTH_TOKEN = process.env.ALCHEMY_WEBHOOK_AUTH_TOKEN ?? "alchemy-token";
process.env.ALCHEMY_WEBHOOK_ID_SEPOLIA = process.env.ALCHEMY_WEBHOOK_ID_SEPOLIA ?? "webhook-sepolia";
process.env.ALCHEMY_WEBHOOK_ID_AMOY = process.env.ALCHEMY_WEBHOOK_ID_AMOY ?? "webhook-amoy";
process.env.PLATFORM_FEE_BPS = process.env.PLATFORM_FEE_BPS ?? "10";
process.env.MIN_DEPOSIT_WEI = process.env.MIN_DEPOSIT_WEI ?? "5000000000000000";
process.env.MAX_DEPOSIT_WEI = process.env.MAX_DEPOSIT_WEI ?? "10000000000000000000";

type Primitive = string | number | boolean | undefined | null;
type JsonObject = Record<string, unknown>;

const checkRateLimitMock = jest.fn<Promise<Response | null>, [Request]>();
const getQuoteMock = jest.fn<Promise<JsonObject>, [JsonObject]>();
const getRoutesMock = jest.fn<Promise<unknown[]>, [JsonObject]>();
const createSwapMock = jest.fn<Promise<SwapRecord>, [Omit<SwapRecord, "state" | "confirmations">]>();
const getSwapMock = jest.fn<Promise<SwapRecord | null>, [string]>();
const getSwapByDepositAddressMock = jest.fn<Promise<SwapRecord | null>, [string]>();
const transitionMock = jest.fn<Promise<SwapRecord>, [string, SwapRecord["state"], Partial<SwapRecord>?]>();

const sqlMock = jest.fn<
  Promise<{ rows: Array<Record<string, unknown>> }>,
  [TemplateStringsArray, ...Primitive[]]
>(async () => ({ rows: [] }));

const confirmationQueueAddMock = jest.fn<
  Promise<unknown>,
  [string, { swapId: string; depositBlockNumber: number; depositTxHash: string }, JsonObject]
>(async () => ({}));

jest.mock("@upstash/ratelimit", () => {
  class MockRatelimit {
    static slidingWindow = jest.fn(() => ({ type: "sliding-window" }));
    public limit = jest.fn(async () => ({ success: true }));
    constructor() {
      return this;
    }
  }

  return { Ratelimit: MockRatelimit };
});

jest.mock("ioredis", () => {
  const RedisMock = jest.fn().mockImplementation(() => ({}));
  return { __esModule: true, default: RedisMock, Redis: RedisMock };
});

jest.mock("bullmq", () => {
  const QueueMock = jest.fn().mockImplementation(() => ({
    add: confirmationQueueAddMock,
  }));
  return { Queue: QueueMock };
});

jest.mock("@vercel/postgres", () => ({
  sql: (...args: [TemplateStringsArray, ...Primitive[]]) => sqlMock(...args),
}));

jest.mock("../rateLimit", () => ({
  checkRateLimit: checkRateLimitMock,
}));

jest.mock("../lifi", () => ({
  getQuote: getQuoteMock,
  getRoutes: getRoutesMock,
}));

jest.mock("../swapFsm", () => ({
  createSwap: createSwapMock,
  getSwap: getSwapMock,
  getSwapByDepositAddress: getSwapByDepositAddressMock,
  transition: transitionMock,
}));

import { POST as initiatePost } from "../../app/api/swap/initiate/route";
import { POST as webhookPost } from "../../app/api/webhook/alchemy/route";
import { GET as statusGet } from "../../app/api/swap/status/[swapId]/route";

const baseSwap = (overrides: Partial<SwapRecord> = {}): SwapRecord => ({
  swapId: "11111111-1111-4111-8111-111111111111",
  state: "PENDING",
  inputToken: "0x0000000000000000000000000000000000000001",
  inputChainId: 11155111,
  outputToken: "0x0000000000000000000000000000000000000002",
  outputChainId: 80002,
  fromAmount: "1000000000000000000",
  destinationAddress: "0x0000000000000000000000000000000000000003",
  slippageBps: 50,
  depositAddress: "0x0000000000000000000000000000000000000aaa",
  quote: {
    estimate: {
      toAmount: "900000000000000000",
      executionDuration: 120,
      gasCosts: [{ amountUSD: "1.50" }],
      fromAmountUSD: "100",
    },
    includedSteps: [{ tool: "mock-bridge" }],
  },
  depositTxHash: null,
  depositBlockNumber: null,
  depositBlockHash: null,
  destinationTxHash: null,
  refundTxHash: null,
  failureReason: null,
  createdAt: Date.now(),
  expiresAt: Date.now() + 1_800_000,
  detectedAt: null,
  completedAt: null,
  refundedAt: null,
  confirmations: 0,
  ...overrides,
});

type InitiateBody = {
  inputToken: string;
  inputChainId: number;
  outputToken: string;
  outputChainId: number;
  fromAmount: string;
  destinationAddress: string;
  slippageBps: number;
};

const buildInitiateRequest = (overrides: Partial<InitiateBody> = {}): Request => {
  const body: InitiateBody = {
    inputToken: "0x0000000000000000000000000000000000000001",
    inputChainId: 11155111,
    outputToken: "0x0000000000000000000000000000000000000002",
    outputChainId: 80002,
    fromAmount: "1000000000000000000",
    destinationAddress: "0x0000000000000000000000000000000000000003",
    slippageBps: 50,
    ...overrides,
  };

  return new Request("http://localhost/api/swap/initiate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
};

const parseJson = async (response: Response): Promise<JsonObject> => (await response.json()) as JsonObject;

const buildWebhookRequest = (payload: JsonObject, validSignature: boolean): Request => {
  const body = JSON.stringify(payload);
  const computedSignature = createHmac("sha256", process.env.ALCHEMY_WEBHOOK_SIGNING_KEY ?? "")
    .update(body)
    .digest("hex");
  const signature = validSignature ? computedSignature : "deadbeef";

  return new Request("http://localhost/api/webhook/alchemy", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-alchemy-signature": signature,
      "x-forwarded-for": "203.0.113.12",
    },
    body,
  });
};

describe("Phase 3 API routes", () => {
  const originalFetch = globalThis.fetch;
  let consoleErrorSpy: jest.SpyInstance<void, unknown[]>;

  beforeEach(() => {
    jest.clearAllMocks();

    checkRateLimitMock.mockResolvedValue(null);
    getQuoteMock.mockResolvedValue({
      estimate: {
        toAmount: "900000000000000000",
        executionDuration: 120,
        gasCosts: [{ amountUSD: "1.50" }],
        fromAmountUSD: "100",
      },
      includedSteps: [{ tool: "mock-bridge" }],
    });
    getRoutesMock.mockResolvedValue([]);
    createSwapMock.mockResolvedValue(baseSwap());
    getSwapMock.mockResolvedValue(null);
    getSwapByDepositAddressMock.mockResolvedValue(null);
    transitionMock.mockResolvedValue(baseSwap({ state: "DETECTED" }));
    sqlMock.mockResolvedValue({ rows: [] });
    confirmationQueueAddMock.mockResolvedValue({});

    const fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  describe("/api/swap/initiate", () => {
    it("returns 400 if destinationAddress is invalid", async () => {
      const response = await initiatePost(buildInitiateRequest({ destinationAddress: "invalid" }));
      const body = await parseJson(response);

      expect(response.status).toBe(400);
      expect(body.error).toBe("Invalid destination address");
    });

    it("returns 400 if fromAmount is out of range", async () => {
      const response = await initiatePost(buildInitiateRequest({ fromAmount: "1" }));
      const body = await parseJson(response);

      expect(response.status).toBe(400);
      expect(body.error).toBe("Amount out of range");
    });

    it("returns 400 if chainId is unsupported", async () => {
      const response = await initiatePost(buildInitiateRequest({ inputChainId: 1 }));
      const body = await parseJson(response);

      expect(response.status).toBe(400);
      expect(body.error).toBe("Unsupported chain");
    });

    it("returns 400 with NO_ROUTE message when LI.FI returns no route", async () => {
      getQuoteMock.mockRejectedValueOnce(new Error("NO_ROUTE"));

      const response = await initiatePost(buildInitiateRequest());
      const body = await parseJson(response);

      expect(response.status).toBe(400);
      expect(body.error).toBe("No route available for this token pair");
    });

    it("returns 502 when LI.FI throws unexpected error", async () => {
      getQuoteMock.mockRejectedValueOnce(new Error("network_down"));

      const response = await initiatePost(buildInitiateRequest());
      const body = await parseJson(response);

      expect(response.status).toBe(502);
      expect(body.error).toBe("Routing service unavailable");
    });

    it("returns 200 with correct shape when all inputs are valid", async () => {
      const uuid = "22222222-2222-4222-8222-222222222222";
      const randomUuidSpy = jest.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(uuid);

      try {
        const response = await initiatePost(buildInitiateRequest());
        const body = await parseJson(response);

        expect(response.status).toBe(200);
        expect(body.swapId).toBe(uuid);
        expect(body.depositAddress).toBe(process.env.NEXT_PUBLIC_ESCROW_VAULT_SEPOLIA);
        expect(body.depositToken).toBe("0x0000000000000000000000000000000000000001");
        expect(body.depositAmount).toBe("1000000000000000000");
        expect(body.fees).toEqual(
          expect.objectContaining({
            gasCostUSD: "1.50",
            platformFeeBps: 10,
            lpFeeBps: 5,
          })
        );

        expect(createSwapMock).toHaveBeenCalledTimes(1);
        expect(createSwapMock.mock.calls[0][0].depositAddress).toBe(
          process.env.NEXT_PUBLIC_ESCROW_VAULT_SEPOLIA
        );
      } finally {
        randomUuidSpy.mockRestore();
      }
    });

    it("returns 429 when rate limit exceeded", async () => {
      checkRateLimitMock.mockResolvedValueOnce(Response.json({ error: "Too many requests" }, { status: 429 }));

      const response = await initiatePost(buildInitiateRequest());
      const body = await parseJson(response);

      expect(response.status).toBe(429);
      expect(body.error).toBe("Too many requests");
    });
  });

  describe("/api/webhook/alchemy", () => {
    const webhookPayload: JsonObject = {
      event: {
        activity: [
          {
            toAddress: "0x0000000000000000000000000000000000000AaA",
            value: "1.0",
            hash: "0xabc123",
            blockNum: "12345",
            asset: "ETH",
          },
        ],
      },
    };

    it("returns 401 if signature is invalid", async () => {
      const response = await webhookPost(buildWebhookRequest(webhookPayload, false));
      const body = await parseJson(response);

      expect(response.status).toBe(401);
      expect(body.error).toBe("Invalid signature");
    });

    it("returns 200 with unknown_address if deposit address not found", async () => {
      getSwapByDepositAddressMock.mockResolvedValueOnce(null);

      const response = await webhookPost(buildWebhookRequest(webhookPayload, true));
      const body = await parseJson(response);

      expect(response.status).toBe(200);
      expect(body.status).toBe("unknown_address");
    });

    it("returns 200 with already_processed if swap is not PENDING", async () => {
      getSwapByDepositAddressMock.mockResolvedValueOnce(baseSwap({ state: "COMPLETE" }));

      const response = await webhookPost(buildWebhookRequest(webhookPayload, true));
      const body = await parseJson(response);

      expect(response.status).toBe(200);
      expect(body.status).toBe("already_processed");
    });

    it("returns 200 with lock_contention if transition throws lock error", async () => {
      getSwapByDepositAddressMock.mockResolvedValueOnce(baseSwap({ state: "PENDING" }));
      transitionMock.mockRejectedValueOnce(new Error("Lock not acquired - transition already in progress"));

      const response = await webhookPost(buildWebhookRequest(webhookPayload, true));
      const body = await parseJson(response);

      expect(response.status).toBe(200);
      expect(body.status).toBe("lock_contention");
    });

    it("returns 200 with queued and correct swapId on success", async () => {
      const swap = baseSwap({ swapId: "33333333-3333-4333-8333-333333333333", state: "PENDING" });
      getSwapByDepositAddressMock.mockResolvedValueOnce(swap);
      transitionMock.mockResolvedValueOnce(baseSwap({ swapId: swap.swapId, state: "DETECTED" }));

      const response = await webhookPost(buildWebhookRequest(webhookPayload, true));
      const body = await parseJson(response);

      expect(response.status).toBe(200);
      expect(body.status).toBe("queued");
      expect(body.swapId).toBe(swap.swapId);
    });

    it("enqueues BullMQ job with correct jobId on success", async () => {
      const swap = baseSwap({ swapId: "44444444-4444-4444-8444-444444444444", state: "PENDING" });
      getSwapByDepositAddressMock.mockResolvedValueOnce(swap);
      transitionMock.mockResolvedValueOnce(baseSwap({ swapId: swap.swapId, state: "DETECTED" }));

      await webhookPost(buildWebhookRequest(webhookPayload, true));

      expect(confirmationQueueAddMock).toHaveBeenCalledWith(
        "confirmations",
        { swapId: swap.swapId, depositBlockNumber: 12345, depositTxHash: "0xabc123" },
        { jobId: swap.swapId, removeOnComplete: true, removeOnFail: false }
      );
    });
  });

  describe("/api/swap/status/[swapId]", () => {
    const validSwapId = "55555555-5555-4555-8555-555555555555";

    it("returns 400 for invalid UUID", async () => {
      const response = await statusGet(new Request("http://localhost/api/swap/status/invalid"), {
        params: { swapId: "not-a-uuid" },
      });
      const body = await parseJson(response);

      expect(response.status).toBe(400);
      expect(body.error).toBe("Invalid swap ID");
    });

    it("returns 404 if swap not in Redis or Postgres", async () => {
      getSwapMock.mockResolvedValueOnce(null);
      sqlMock.mockResolvedValueOnce({ rows: [] });

      const response = await statusGet(new Request(`http://localhost/api/swap/status/${validSwapId}`), {
        params: { swapId: validSwapId },
      });
      const body = await parseJson(response);

      expect(response.status).toBe(404);
      expect(body.error).toBe("Swap not found");
    });

    it("returns correct state and confirmation count from Redis", async () => {
      getSwapMock.mockResolvedValueOnce(
        baseSwap({
          swapId: validSwapId,
          state: "DETECTED",
          confirmations: 3,
          inputChainId: 11155111,
          depositTxHash: "0xsource",
        })
      );

      const response = await statusGet(new Request(`http://localhost/api/swap/status/${validSwapId}`), {
        params: { swapId: validSwapId },
      });
      const body = await parseJson(response);

      expect(response.status).toBe(200);
      expect(body.state).toBe("DETECTED");
      expect(body.confirmations).toBe(3);
      expect(body.confirmationsRequired).toBe(12);
      expect(body.depositTxHash).toBe("0xsource");
    });

    it("returns 429 when rate limit exceeded", async () => {
      checkRateLimitMock.mockResolvedValueOnce(Response.json({ error: "Too many requests" }, { status: 429 }));

      const response = await statusGet(new Request(`http://localhost/api/swap/status/${validSwapId}`), {
        params: { swapId: validSwapId },
      });
      const body = await parseJson(response);

      expect(response.status).toBe(429);
      expect(body.error).toBe("Too many requests");
    });

    it("sets Cache-Control: no-store header", async () => {
      getSwapMock.mockResolvedValueOnce(baseSwap({ swapId: validSwapId, state: "COMPLETE" }));

      const response = await statusGet(new Request(`http://localhost/api/swap/status/${validSwapId}`), {
        params: { swapId: validSwapId },
      });

      expect(response.headers.get("Cache-Control")).toBe("no-store");
    });
  });
});
