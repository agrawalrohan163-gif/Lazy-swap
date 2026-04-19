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

const checkRateLimitMock = jest.fn<Promise<Response | null>, [Request]>();
const getQuoteMock = jest.fn<Promise<JsonObject>, [JsonObject]>();
const sqlMock = jest.fn<
  Promise<{ rows: Array<Record<string, unknown>> }>,
  [TemplateStringsArray, ...Primitive[]]
>(async () => ({ rows: [] }));
const confirmationQueueAddMock = jest.fn<Promise<unknown>, [string, unknown, JsonObject]>(async () => ({}));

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
  checkRateLimit: (...args: [Request]) => checkRateLimitMock(...args),
}));

jest.mock("../lifi", () => ({
  getQuote: (...args: [JsonObject]) => getQuoteMock(...args),
}));

import { POST as initiatePost } from "../../app/api/swap/initiate/route";
import { POST as webhookPost } from "../../app/api/webhook/alchemy/route";
import { GET as statusGet } from "../../app/api/swap/status/[swapId]/route";
import { GET as historyGet } from "../../app/api/swap/history/route";
import { createSwap, transition } from "../swapFsm";

type InitiateBody = {
  inputToken: string;
  inputChainId: number;
  outputToken: string;
  outputChainId: number;
  fromAmount: string;
  destinationAddress: string;
  slippageBps: number;
};

const parseJson = async (response: Response): Promise<JsonObject> => (await response.json()) as JsonObject;

const buildInitiateRequest = (
  overrides: Partial<InitiateBody> = {},
  headers: Record<string, string> = {}
): Request => {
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
    headers: {
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
};

const makeWebhookRequest = (body: string, signature: string | null): Request => {
  const nextHeaders: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": "203.0.113.12",
  };

  if (signature !== null) {
    nextHeaders["x-alchemy-signature"] = signature;
  }

  return new Request("http://localhost/api/webhook/alchemy", {
    method: "POST",
    headers: nextHeaders,
    body,
  });
};

const baseSwapInput = (
  swapId: string,
  overrides: Partial<Omit<SwapRecord, "state" | "confirmations">> = {}
): Omit<SwapRecord, "state" | "confirmations"> => {
  const now = Date.now();
  return {
    swapId,
    inputToken: "0x0000000000000000000000000000000000000001",
    inputChainId: 11155111,
    outputToken: "0x0000000000000000000000000000000000000002",
    outputChainId: 80002,
    fromAmount: "1000000000000000000",
    destinationAddress: "0x0000000000000000000000000000000000000003",
    slippageBps: 50,
    depositAddress: "0x0000000000000000000000000000000000000aaa",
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

describe("security hardening", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    store.clear();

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
    sqlMock.mockResolvedValue({ rows: [] });
    confirmationQueueAddMock.mockResolvedValue({});

    globalThis.fetch = jest.fn(async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    ) as unknown as typeof fetch;
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  it("webhook returns 401 for missing signature header", async () => {
    const payload = JSON.stringify({ event: { activity: [] } });
    const response = await webhookPost(makeWebhookRequest(payload, null));
    const body = await parseJson(response);

    expect(response.status).toBe(401);
    expect(body.error).toBe("Invalid signature");
  });

  it("webhook returns 401 for incorrect signature", async () => {
    const payload = JSON.stringify({ event: { activity: [] } });
    const response = await webhookPost(makeWebhookRequest(payload, "deadbeef"));
    const body = await parseJson(response);

    expect(response.status).toBe(401);
    expect(body.error).toBe("Invalid signature");
  });

  it("webhook returns 401 for tampered body", async () => {
    const originalBody = JSON.stringify({
      event: {
        activity: [
          {
            toAddress: "0x0000000000000000000000000000000000000AaA",
            hash: "0xabc",
            blockNum: "0x64",
          },
        ],
      },
    });
    const tamperedBody = JSON.stringify({
      event: {
        activity: [
          {
            toAddress: "0x0000000000000000000000000000000000000AaA",
            hash: "0xdef",
            blockNum: "0x64",
          },
        ],
      },
    });
    const signature = createHmac("sha256", process.env.ALCHEMY_WEBHOOK_SIGNING_KEY ?? "")
      .update(originalBody)
      .digest("hex");

    const response = await webhookPost(makeWebhookRequest(tamperedBody, signature));
    const body = await parseJson(response);

    expect(response.status).toBe(401);
    expect(body.error).toBe("Invalid signature");
  });

  it("initiate returns 400 for inputToken that fails isAddress()", async () => {
    const response = await initiatePost(buildInitiateRequest({ inputToken: "not-an-address" }));
    const body = await parseJson(response);

    expect(response.status).toBe(400);
    expect(body.error).toBe("Invalid token address");
  });

  it("initiate returns 400 for slippageBps > 3000", async () => {
    const response = await initiatePost(buildInitiateRequest({ slippageBps: 3001 }));
    const body = await parseJson(response);

    expect(response.status).toBe(400);
    expect(body.error).toBe("Invalid slippage");
  });

  it("initiate returns 400 for slippageBps < 0", async () => {
    const response = await initiatePost(buildInitiateRequest({ slippageBps: -1 }));
    const body = await parseJson(response);

    expect(response.status).toBe(400);
    expect(body.error).toBe("Invalid slippage");
  });

  it("initiate returns 400 for non-integer chainId", async () => {
    const response = await initiatePost(buildInitiateRequest({ inputChainId: 11155111.5 }));
    const body = await parseJson(response);

    expect(response.status).toBe(400);
    expect(body.error).toBe("Invalid chain ID");
  });

  it("initiate returns 400 for unsupported chainId", async () => {
    const response = await initiatePost(buildInitiateRequest({ inputChainId: 1 }));
    const body = await parseJson(response);

    expect(response.status).toBe(400);
    expect(body.error).toBe("Unsupported chain");
  });

  it("initiate returns 400 for destinationAddress failing isAddress()", async () => {
    const response = await initiatePost(buildInitiateRequest({ destinationAddress: "invalid" }));
    const body = await parseJson(response);

    expect(response.status).toBe(400);
    expect(body.error).toBe("Invalid destination address");
  });

  it("initiate returns 400 for fromAmount below MIN_DEPOSIT_WEI", async () => {
    const response = await initiatePost(buildInitiateRequest({ fromAmount: "4999999999999999" }));
    const body = await parseJson(response);

    expect(response.status).toBe(400);
    expect(body.error).toBe("Amount out of range");
  });

  it("initiate returns 400 for fromAmount above MAX_DEPOSIT_WEI", async () => {
    const response = await initiatePost(buildInitiateRequest({ fromAmount: "10000000000000000001" }));
    const body = await parseJson(response);

    expect(response.status).toBe(400);
    expect(body.error).toBe("Amount out of range");
  });

  it("status route returns 429 when rate limit exceeded", async () => {
    checkRateLimitMock.mockResolvedValueOnce(Response.json({ error: "Too many requests" }, { status: 429 }));

    const response = await statusGet(
      new Request("http://localhost/api/swap/status/11111111-1111-4111-8111-111111111111"),
      {
        params: Promise.resolve({ swapId: "11111111-1111-4111-8111-111111111111" }),
      }
    );
    const body = await parseJson(response);

    expect(response.status).toBe(429);
    expect(body.error).toBe("Too many requests");
  });

  it("history route returns 400 for invalid wallet address", async () => {
    const response = await historyGet(new Request("http://localhost/api/swap/history?address=not-an-address"));
    const body = await parseJson(response);

    expect(response.status).toBe(400);
    expect(body.error).toBe("Invalid wallet address");
  });

  it("history route returns 429 when rate limit exceeded", async () => {
    checkRateLimitMock.mockResolvedValueOnce(Response.json({ error: "Too many requests" }, { status: 429 }));

    const response = await historyGet(
      new Request("http://localhost/api/swap/history?address=0x0000000000000000000000000000000000000001")
    );
    const body = await parseJson(response);

    expect(response.status).toBe(429);
    expect(body.error).toBe("Too many requests");
  });

  it("FSM transition throws when lock cannot be acquired", async () => {
    const swapId = "99999999-9999-4999-8999-999999999999";
    await createSwap(baseSwapInput(swapId));
    await redisMock.set(`lock:swap:${swapId}`, "1", { nx: true, ex: 30 });

    await expect(transition(swapId, "DETECTED")).rejects.toThrow("Lock not acquired");
  });
});
