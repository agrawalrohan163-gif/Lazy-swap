import { isAddress } from "ethers";
import { sql } from "@vercel/postgres";
import type { SwapState } from "../../../../lib/swapFsm.js";
import { checkRateLimit } from "../../../../lib/rateLimit.js";

type SwapHistoryRow = {
  swap_id: string;
  state: SwapState;
  input_token: string | null;
  input_chain_id: number | null;
  output_token: string | null;
  output_chain_id: number | null;
  from_amount: string | null;
  to_amount: string | null;
  destination: string | null;
  deposit_tx_hash: string | null;
  destination_tx_hash: string | null;
  refund_tx_hash: string | null;
  failure_reason: string | null;
  created_at: string | Date | null;
  completed_at: string | Date | null;
  refunded_at: string | Date | null;
};

const toIsoString = (value: string | Date | null): string | null => {
  if (value === null) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return new Date(value).toISOString();
};

export async function GET(req: Request): Promise<Response> {
  const rateLimitResponse = await checkRateLimit(req);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  const requestUrl = new URL(req.url);
  const address = requestUrl.searchParams.get("address");
  if (!address || !isAddress(address)) {
    return Response.json({ error: "Invalid wallet address" }, { status: 400 });
  }

  const result = await sql<SwapHistoryRow>`
    SELECT *
    FROM swap_history
    WHERE LOWER(depositor) = LOWER(${address})
    ORDER BY created_at DESC
    LIMIT 50
  `;

  const swaps = result.rows.map((row) => ({
    swapId: row.swap_id,
    state: row.state,
    inputToken: row.input_token,
    inputChainId: row.input_chain_id,
    outputToken: row.output_token,
    outputChainId: row.output_chain_id,
    fromAmount: row.from_amount,
    toAmount: row.to_amount,
    destinationAddress: row.destination,
    depositTxHash: row.deposit_tx_hash,
    destinationTxHash: row.destination_tx_hash,
    refundTxHash: row.refund_tx_hash,
    failureReason: row.failure_reason,
    createdAt: toIsoString(row.created_at),
    completedAt: toIsoString(row.completed_at),
    refundedAt: toIsoString(row.refunded_at),
  }));

  return Response.json(swaps);
}
