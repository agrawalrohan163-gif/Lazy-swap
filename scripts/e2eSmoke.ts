import crypto from "node:crypto";
import { config as loadEnv } from "dotenv";
import { isAddress } from "ethers";

loadEnv({ path: ".env.local" });
loadEnv();

type InitiateResponse = {
  swapId: string;
  depositAddress: string;
  estimatedOutput: string | null;
  expiresAt: string;
  fees: unknown;
};

type StatusResponse = {
  state: string;
  expiresAt?: string;
  depositTxHash?: string | null;
  depositBlockNumber?: number | null;
};

const BASE_URL = "http://localhost:3000";
const AMOUNT_WEI = "10000000000000000";

const sleep = async (ms: number): Promise<void> => {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
};

const getRequiredEnv = (key: string): string => {
  const value = process.env[key];
  if (!value || value.trim().length === 0) {
    throw new Error(`Missing required env var: ${key}`);
  }
  return value.trim();
};

const requestJson = async <T>(url: string, init?: RequestInit): Promise<{ status: number; body: T }> => {
  const response = await fetch(url, init);
  const body = (await response.json()) as T;
  return { status: response.status, body };
};

const pollStatus = async (
  swapId: string,
  expectedState: string,
  attempts: number,
  intervalMs: number
): Promise<StatusResponse> => {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const { status, body } = await requestJson<StatusResponse>(`${BASE_URL}/api/swap/status/${swapId}`);
    if (status >= 400) {
      throw new Error(`Status endpoint returned HTTP ${status}`);
    }

    console.log(`[POLL ${attempt}/${attempts}] state=${body.state}`);
    if (body.state === expectedState) {
      return body;
    }
    await sleep(intervalMs);
  }

  throw new Error(`Timed out waiting for state=${expectedState}`);
};

const getSwapFromUpstash = async (swapId: string): Promise<Record<string, unknown> | null> => {
  const upstashUrl = getRequiredEnv("UPSTASH_REDIS_REST_URL").replace(/\/+$/, "");
  const upstashToken = getRequiredEnv("UPSTASH_REDIS_REST_TOKEN");
  const key = encodeURIComponent(`swap:${swapId}`);

  const response = await fetch(`${upstashUrl}/get/${key}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${upstashToken}`,
    },
  });

  if (!response.ok) {
    throw new Error(`Upstash GET failed with HTTP ${response.status}`);
  }

  const payload = (await response.json()) as { result?: unknown };
  if (payload.result === null || payload.result === undefined) {
    return null;
  }

  if (typeof payload.result === "string") {
    try {
      return JSON.parse(payload.result) as Record<string, unknown>;
    } catch {
      return { raw: payload.result };
    }
  }

  if (typeof payload.result === "object") {
    return payload.result as Record<string, unknown>;
  }

  return { raw: payload.result };
};

async function main(): Promise<void> {
  console.log("SRDex E2E Smoke Test (PENDING -> DETECTED)");

  const destinationAddress = getRequiredEnv("PLATFORM_FEE_RECIPIENT");
  const webhookSigningKey = getRequiredEnv("ALCHEMY_WEBHOOK_SIGNING_KEY");

  if (!isAddress(destinationAddress)) {
    throw new Error("PLATFORM_FEE_RECIPIENT must be a valid address for e2e smoke test");
  }

  console.log("\nSTEP 1 - Initiate swap");
  const initiatePayload = {
    inputToken: "0x0000000000000000000000000000000000000000",
    inputChainId: 11155111,
    outputToken: "0x0000000000000000000000000000000000000000",
    outputChainId: 80002,
    fromAmount: AMOUNT_WEI,
    destinationAddress,
    slippageBps: 50,
  };

  const initiate = await requestJson<InitiateResponse | { error: string }>(`${BASE_URL}/api/swap/initiate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(initiatePayload),
  });

  if (initiate.status !== 200) {
    throw new Error(`Swap initiate failed (HTTP ${initiate.status}): ${JSON.stringify(initiate.body)}`);
  }

  const initiateBody = initiate.body as InitiateResponse;
  console.log(`swapId: ${initiateBody.swapId}`);
  console.log(`depositAddress: ${initiateBody.depositAddress}`);
  console.log(`estimatedOutput: ${String(initiateBody.estimatedOutput)}`);
  console.log(`expiresAt: ${initiateBody.expiresAt}`);
  console.log(`fees: ${JSON.stringify(initiateBody.fees)}`);

  console.log("\nSTEP 2 - Confirm PENDING status");
  const pendingStatus = await pollStatus(initiateBody.swapId, "PENDING", 10, 1000);
  console.log(`state: ${pendingStatus.state}`);
  console.log(`expiresAt: ${pendingStatus.expiresAt ?? "n/a"}`);

  console.log("\nSTEP 3 - Simulate Alchemy webhook");
  const webhookPayload = {
    webhookId: "test",
    id: "test-event-1",
    createdAt: new Date().toISOString(),
    type: "ADDRESS_ACTIVITY",
    event: {
      activity: [
        {
          fromAddress: "0x0000000000000000000000000000000000000001",
          toAddress: initiateBody.depositAddress,
          blockNum: `0x${(1000000).toString(16)}`,
          hash: `0x${"a".repeat(64)}`,
          value: 0.01,
          asset: "ETH",
          category: "external",
        },
      ],
    },
  };
  const webhookBody = JSON.stringify(webhookPayload);
  const webhookSignature = crypto.createHmac("sha256", webhookSigningKey).update(webhookBody).digest("hex");

  const webhook = await requestJson<Record<string, unknown>>(`${BASE_URL}/api/webhook/alchemy`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Alchemy-Signature": webhookSignature,
    },
    body: webhookBody,
  });
  console.log(`webhook status: ${webhook.status}`);
  console.log(`webhook body: ${JSON.stringify(webhook.body)}`);

  console.log("\nSTEP 4 - Poll until DETECTED");
  const detectedStatus = await pollStatus(initiateBody.swapId, "DETECTED", 10, 2000);
  console.log(`state transition confirmed: PENDING -> ${detectedStatus.state}`);

  console.log("\nSTEP 5 - Verify swap record in Redis");
  const redisSwap = await getSwapFromUpstash(initiateBody.swapId);
  if (!redisSwap) {
    throw new Error("Swap record not found in Redis");
  }
  console.log(`state: ${String(redisSwap.state ?? "unknown")}`);
  console.log(`depositTxHash: ${String(redisSwap.depositTxHash ?? "null")}`);
  console.log(`depositBlockNumber: ${String(redisSwap.depositBlockNumber ?? "null")}`);

  console.log("\nSTEP 6 - Summary");
  console.log("E2E smoke test complete. Pipeline verified: PENDING -> DETECTED.");
  console.log(
    "To complete the full flow (DETECTED -> COMPLETE), fund the owner wallet and run a real testnet deposit."
  );
  console.log(`Deposit address: ${initiateBody.depositAddress}`);
  console.log(`Deposit amount (wei): ${AMOUNT_WEI}`);
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : "Unknown error";
  console.error(`[FAIL] ${message}`);
  process.exitCode = 1;
});
