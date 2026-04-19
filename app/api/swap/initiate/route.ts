import { isAddress } from "ethers";
import { createSwap } from "../../../../lib/swapFsm.js";
import { getQuote, type LifiQuote } from "../../../../lib/lifi.js";
import { checkRateLimit } from "../../../../lib/rateLimit.js";

type InitiateSwapRequestBody = {
  inputToken: string;
  inputChainId: number;
  outputToken: string;
  outputChainId: number;
  fromAmount: string;
  destinationAddress: string;
  slippageBps: number;
};

const SUPPORTED_CHAINS = new Set([11155111, 80002]);
const NATIVE_TOKEN_ADDRESS = "0x0000000000000000000000000000000000000000";
const MAX_REQUEST_BYTES = 10 * 1024;

function getVaultAddress(chainId: number): string {
  if (chainId === 11155111) {
    const address = process.env.NEXT_PUBLIC_ESCROW_VAULT_SEPOLIA;
    if (!address) {
      throw new Error("Missing NEXT_PUBLIC_ESCROW_VAULT_SEPOLIA");
    }
    return address;
  }

  if (chainId === 80002) {
    const address = process.env.NEXT_PUBLIC_ESCROW_VAULT_AMOY;
    if (!address) {
      throw new Error("Missing NEXT_PUBLIC_ESCROW_VAULT_AMOY");
    }
    return address;
  }

  throw new Error(`Unsupported chainId: ${chainId}`);
}

const getRequiredField = <K extends keyof InitiateSwapRequestBody>(
  body: Partial<InitiateSwapRequestBody>,
  field: K
): InitiateSwapRequestBody[K] | null => {
  const value = body[field];
  if (value === undefined || value === null || value === "") {
    return null;
  }
  return value as InitiateSwapRequestBody[K];
};

const parseAmount = (value: string): bigint | null => {
  try {
    return BigInt(value);
  } catch {
    return null;
  }
};

const isValidTokenAddress = (value: string): boolean =>
  value.toLowerCase() === NATIVE_TOKEN_ADDRESS || isAddress(value);

const parseUsd = (value: unknown): number => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
};

const computeTotalFeeUSD = (quote: LifiQuote, fromAmount: string): string => {
  const estimate = quote.estimate ?? {};
  const gasCostUsd = parseUsd(estimate.gasCosts?.[0]?.amountUSD);
  const fromAmountUsdFromQuote = parseUsd(estimate.fromAmountUSD);
  const fromAmountFallback = Number(fromAmount) / 1e18;
  const fromAmountUsd = fromAmountUsdFromQuote > 0 ? fromAmountUsdFromQuote : fromAmountFallback;
  const platformFeeBps = Number(process.env.PLATFORM_FEE_BPS ?? 10);
  const lpFeeBps = 5;

  const platformFeeUsd = (fromAmountUsd * platformFeeBps) / 10000;
  const lpFeeUsd = (fromAmountUsd * lpFeeBps) / 10000;

  return (gasCostUsd + platformFeeUsd + lpFeeUsd).toFixed(6);
};

export async function registerAlchemyWebhook(address: string, chainId: number): Promise<void> {
  const authToken = process.env.ALCHEMY_WEBHOOK_AUTH_TOKEN;
  if (!authToken) {
    throw new Error("Missing ALCHEMY_WEBHOOK_AUTH_TOKEN");
  }

  const webhookId =
    chainId === 11155111 ? process.env.ALCHEMY_WEBHOOK_ID_SEPOLIA : process.env.ALCHEMY_WEBHOOK_ID_AMOY;

  if (!webhookId) {
    throw new Error("Missing Alchemy webhook ID for chain");
  }

  const response = await fetch("https://dashboard.alchemy.com/api/update-webhook-addresses", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Alchemy-Token": authToken,
    },
    body: JSON.stringify({
      webhook_id: webhookId,
      addresses_to_add: [address],
      addresses_to_remove: [],
    }),
  });

  if (!response.ok) {
    throw new Error(`Alchemy webhook update failed with status ${response.status}`);
  }
}

export async function POST(req: Request): Promise<Response> {
  const rateLimitResponse = await checkRateLimit(req);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const contentLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
      return Response.json({ error: "Payload too large" }, { status: 413 });
    }
  }

  const rawBody = (await req.json()) as Partial<InitiateSwapRequestBody>;

  const requiredFields: Array<keyof InitiateSwapRequestBody> = [
    "inputToken",
    "inputChainId",
    "outputToken",
    "outputChainId",
    "fromAmount",
    "destinationAddress",
    "slippageBps",
  ];

  for (const field of requiredFields) {
    if (getRequiredField(rawBody, field) === null) {
      return Response.json({ error: `Missing required field: ${field}` }, { status: 400 });
    }
  }

  const body: InitiateSwapRequestBody = {
    inputToken: String(rawBody.inputToken),
    inputChainId: Number(rawBody.inputChainId),
    outputToken: String(rawBody.outputToken),
    outputChainId: Number(rawBody.outputChainId),
    fromAmount: String(rawBody.fromAmount),
    destinationAddress: String(rawBody.destinationAddress),
    slippageBps: Number(rawBody.slippageBps),
  };

  if (!isValidTokenAddress(body.inputToken) || !isValidTokenAddress(body.outputToken)) {
    return Response.json({ error: "Invalid token address" }, { status: 400 });
  }

  if (!Number.isInteger(body.inputChainId) || !Number.isInteger(body.outputChainId)) {
    return Response.json({ error: "Invalid chain ID" }, { status: 400 });
  }

  if (!SUPPORTED_CHAINS.has(body.inputChainId) || !SUPPORTED_CHAINS.has(body.outputChainId)) {
    return Response.json({ error: "Unsupported chain" }, { status: 400 });
  }

  if (!isAddress(body.destinationAddress)) {
    return Response.json({ error: "Invalid destination address" }, { status: 400 });
  }

  if (!Number.isFinite(body.slippageBps) || body.slippageBps < 0 || body.slippageBps > 3000) {
    return Response.json({ error: "Invalid slippage" }, { status: 400 });
  }

  const amount = parseAmount(body.fromAmount);
  if (amount === null) {
    return Response.json({ error: "Invalid amount" }, { status: 400 });
  }

  const minAmount = BigInt(process.env.MIN_DEPOSIT_WEI ?? "5000000000000000");
  const maxAmount = BigInt(process.env.MAX_DEPOSIT_WEI ?? "10000000000000000000");
  if (amount < minAmount || amount > maxAmount) {
    return Response.json({ error: "Amount out of range" }, { status: 400 });
  }

  let quote: LifiQuote;
  try {
    quote = await getQuote({
      fromChainId: body.inputChainId,
      toChainId: body.outputChainId,
      fromToken: body.inputToken,
      toToken: body.outputToken,
      fromAmount: body.fromAmount,
      slippageBps: body.slippageBps,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "NO_ROUTE") {
      return Response.json({ error: "No route available for this token pair" }, { status: 400 });
    }
    return Response.json({ error: "Routing service unavailable" }, { status: 502 });
  }

  const swapId = crypto.randomUUID();
  const depositAddress = getVaultAddress(body.inputChainId);
  const expiresAt = Date.now() + 1_800_000;

  await createSwap({
    swapId,
    inputToken: body.inputToken,
    inputChainId: body.inputChainId,
    outputToken: body.outputToken,
    outputChainId: body.outputChainId,
    fromAmount: body.fromAmount,
    destinationAddress: body.destinationAddress,
    slippageBps: body.slippageBps,
    depositAddress,
    quote,
    depositTxHash: null,
    depositBlockNumber: null,
    depositBlockHash: null,
    destinationTxHash: null,
    refundTxHash: null,
    failureReason: null,
    createdAt: Date.now(),
    expiresAt,
    detectedAt: null,
    completedAt: null,
    refundedAt: null,
  });

  registerAlchemyWebhook(depositAddress, body.inputChainId).catch((error) => {
    console.error("Alchemy webhook registration failed", {
      chainId: body.inputChainId,
      depositAddress,
      error: error instanceof Error ? error.message : "Unknown error",
    });
  });

  const gasCostUSD = quote.estimate?.gasCosts?.[0]?.amountUSD ?? "0";

  return Response.json({
    swapId,
    depositAddress,
    depositToken: body.inputToken,
    depositAmount: body.fromAmount,
    estimatedOutput: quote.estimate?.toAmount ?? null,
    estimatedTimeSeconds: quote.estimate?.executionDuration ?? null,
    expiresAt: new Date(expiresAt).toISOString(),
    fees: {
      gasCostUSD,
      platformFeeBps: Number(process.env.PLATFORM_FEE_BPS ?? 10),
      lpFeeBps: 5,
      totalFeeUSD: computeTotalFeeUSD(quote, body.fromAmount),
    },
    route: quote.includedSteps ?? [],
  });
}
