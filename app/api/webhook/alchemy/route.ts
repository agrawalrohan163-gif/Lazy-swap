import crypto from "node:crypto";
import { transition, getSwapByDepositAddress } from "../../../../lib/swapFsm.js";
import { confirmationQueue } from "../../../../lib/queues.js";

type AlchemyActivity = {
  toAddress?: string;
  value?: string;
  hash?: string;
  blockNum?: string | number;
  asset?: string;
};

type AlchemyWebhookPayload = {
  event?: {
    activity?: AlchemyActivity[];
  };
  activity?: AlchemyActivity[];
};

const getPartialIp = (ip: string): string => {
  if (ip.includes(".")) {
    const parts = ip.split(".");
    return parts.length >= 2 ? `${parts[0]}.${parts[1]}.*.*` : `${ip}.*`;
  }

  if (ip.includes(":")) {
    const segments = ip.split(":");
    return `${segments.slice(0, 2).join(":")}::*`;
  }

  return ip;
};

const getRequestIp = (req: Request): string => {
  const forwarded = req.headers.get("x-forwarded-for");
  if (!forwarded) {
    return "anonymous";
  }
  return forwarded.split(",")[0]?.trim() || "anonymous";
};

const parseBlockNumber = (blockNum: string | number | undefined): number => {
  if (typeof blockNum === "number") {
    return blockNum;
  }

  if (typeof blockNum === "string") {
    if (blockNum.startsWith("0x")) {
      return Number.parseInt(blockNum, 16);
    }
    return Number.parseInt(blockNum, 10);
  }

  return Number.NaN;
};

const getActivity = (payload: AlchemyWebhookPayload): AlchemyActivity | null => {
  const fromEvent = payload.event?.activity;
  if (Array.isArray(fromEvent) && fromEvent.length > 0) {
    return fromEvent[0] ?? null;
  }

  if (Array.isArray(payload.activity) && payload.activity.length > 0) {
    return payload.activity[0] ?? null;
  }

  return null;
};

const isValidSignature = (rawBody: string, providedSignature: string | null): boolean => {
  const signingKey = process.env.ALCHEMY_WEBHOOK_SIGNING_KEY;
  if (!signingKey || !providedSignature) {
    return false;
  }

  const expectedHex = crypto.createHmac("sha256", signingKey).update(rawBody).digest("hex");
  const normalizedProvided = providedSignature.startsWith("sha256=")
    ? providedSignature.slice("sha256=".length)
    : providedSignature;

  const expectedBuffer = Buffer.from(expectedHex, "hex");
  const providedBuffer = Buffer.from(normalizedProvided, "hex");

  if (expectedBuffer.length !== providedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, providedBuffer);
};

export async function POST(req: Request): Promise<Response> {
  const rawBody = await req.text();
  const signature = req.headers.get("x-alchemy-signature");

  if (!isValidSignature(rawBody, signature)) {
    const ip = getRequestIp(req);
    console.error("Invalid Alchemy signature attempt", {
      timestamp: new Date().toISOString(),
      ip: getPartialIp(ip),
    });
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }

  const parsedBody = JSON.parse(rawBody) as AlchemyWebhookPayload;
  const activity = getActivity(parsedBody);

  if (!activity) {
    return Response.json({ status: "unknown_address" });
  }

  const toAddress = (activity.toAddress ?? "").toLowerCase();
  const value = activity.value ?? "0";
  const hash = activity.hash ?? "";
  const blockNum = parseBlockNumber(activity.blockNum);
  const asset = activity.asset ?? "";

  if (!toAddress || !hash || Number.isNaN(blockNum)) {
    return Response.json({ status: "unknown_address" });
  }

  const swap = await getSwapByDepositAddress(toAddress);
  if (!swap) {
    return Response.json({ status: "unknown_address" });
  }

  if (swap.state !== "PENDING") {
    return Response.json({ status: "already_processed" });
  }

  try {
    await transition(swap.swapId, "DETECTED", {
      depositTxHash: hash,
      depositBlockNumber: blockNum,
      depositBlockHash: null,
      detectedAt: Date.now(),
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("Lock not acquired")) {
      return Response.json({ status: "lock_contention" });
    }

    console.error("Alchemy webhook transition failed", {
      swapId: swap.swapId,
      toAddress,
      hash,
      blockNum,
      value,
      asset,
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return Response.json({ error: "State transition failed" }, { status: 500 });
  }

  await confirmationQueue.add(
    "confirmations",
    { swapId: swap.swapId, depositBlockNumber: blockNum, depositTxHash: hash },
    { jobId: swap.swapId, removeOnComplete: true, removeOnFail: false }
  );

  return Response.json({ status: "queued", swapId: swap.swapId });
}
