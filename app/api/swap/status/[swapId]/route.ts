import { sql } from "@vercel/postgres";
import { getSwap, type SwapRecord, type SwapState } from "../../../../../lib/swapFsm.js";
import { checkRateLimit } from "../../../../../lib/rateLimit.js";

type SwapHistoryRow = {
  swap_id: string;
  state: SwapState;
  input_chain_id: number;
  deposit_tx_hash: string | null;
  destination_tx_hash: string | null;
  refund_tx_hash: string | null;
  failure_reason: string | null;
  created_at: string | Date;
  completed_at: string | Date | null;
  refunded_at: string | Date | null;
  from_amount: string;
  to_amount: string | null;
  destination: string;
  input_token: string;
  output_token: string;
  output_chain_id: number;
  depositor: string;
};

type RouteContext = {
  params: Promise<{
    swapId: string;
  }>;
};

type StatusSwapRecord = SwapRecord & {
  toAmount?: string | null;
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const toMillis = (value: string | Date): number => {
  if (value instanceof Date) {
    return value.getTime();
  }
  return new Date(value).getTime();
};

const mapHistoryRowToSwapRecord = (row: SwapHistoryRow): StatusSwapRecord => ({
  swapId: row.swap_id,
  state: row.state,
  inputToken: row.input_token,
  inputChainId: Number(row.input_chain_id),
  outputToken: row.output_token,
  outputChainId: Number(row.output_chain_id),
  fromAmount: row.from_amount,
  destinationAddress: row.destination,
  slippageBps: 0,
  depositAddress: "",
  quote: null,
  depositTxHash: row.deposit_tx_hash,
  depositBlockNumber: null,
  depositBlockHash: null,
  destinationTxHash: row.destination_tx_hash,
  refundTxHash: row.refund_tx_hash,
  failureReason: row.failure_reason,
  createdAt: toMillis(row.created_at),
  expiresAt: toMillis(row.created_at),
  detectedAt: null,
  completedAt: row.completed_at ? toMillis(row.completed_at) : null,
  refundedAt: row.refunded_at ? toMillis(row.refunded_at) : null,
  confirmations: 0,
  toAmount: row.to_amount,
});

const getConfirmationsRequired = (chainId: number): number => {
  if (chainId === 11155111) {
    return 12;
  }
  if (chainId === 80002) {
    return 6;
  }
  return 0;
};

export async function GET(req: Request, context: RouteContext): Promise<Response> {
  const rateLimitResponse = await checkRateLimit(req);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  const { swapId } = await context.params;
  if (!UUID_REGEX.test(swapId)) {
    return Response.json({ error: "Invalid swap ID" }, { status: 400 });
  }

  let swap: StatusSwapRecord | null = await getSwap(swapId);
  if (!swap) {
    const result = await sql<SwapHistoryRow>`SELECT * FROM swap_history WHERE swap_id = ${swapId} LIMIT 1`;
    const row = result.rows[0];

    if (!row) {
      return Response.json({ error: "Swap not found" }, { status: 404 });
    }

    swap = mapHistoryRowToSwapRecord(row);
  }

  const confirmationsRequired = getConfirmationsRequired(swap.inputChainId);
  const estimatedOutputFromQuote =
    (swap.quote as { estimate?: { toAmount?: string } } | null)?.estimate?.toAmount ?? null;
  const estimatedOutput = estimatedOutputFromQuote ?? swap.toAmount ?? null;

  const response = Response.json({
    swapId: swap.swapId,
    state: swap.state,
    inputToken: swap.inputToken,
    inputChainId: swap.inputChainId,
    outputToken: swap.outputToken,
    outputChainId: swap.outputChainId,
    fromAmount: swap.fromAmount,
    destinationAddress: swap.destinationAddress,
    depositAddress: swap.depositAddress,
    confirmations: swap.confirmations ?? 0,
    confirmationsRequired,
    depositTxHash: swap.depositTxHash ?? null,
    destinationTxHash: swap.destinationTxHash ?? null,
    refundTxHash: swap.refundTxHash ?? null,
    estimatedOutput,
    failureReason: swap.failureReason ?? null,
    createdAt: new Date(swap.createdAt).toISOString(),
    expiresAt: new Date(swap.expiresAt).toISOString(),
    completedAt: swap.completedAt ? new Date(swap.completedAt).toISOString() : null,
  });

  response.headers.set("Cache-Control", "no-store");
  return response;
}
