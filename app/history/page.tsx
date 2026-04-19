"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { formatUnits } from "ethers";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useAccount } from "wagmi";
import { StatusBadge } from "../../components/StatusBadge.js";
import { getToken } from "../../lib/tokens.js";
import type { SwapState } from "../../lib/swapFsm.js";

type HistorySwapRecord = {
  swapId: string;
  state: SwapState;
  inputToken: string | null;
  inputChainId: number | null;
  outputToken: string | null;
  outputChainId: number | null;
  fromAmount: string | null;
  toAmount: string | null;
  destinationAddress: string | null;
  depositTxHash: string | null;
  destinationTxHash: string | null;
  refundTxHash: string | null;
  failureReason: string | null;
  createdAt: string | null;
  completedAt: string | null;
  refundedAt: string | null;
};

const CHAIN_NAMES: Record<number, string> = {
  11155111: "Ethereum Sepolia",
  80002: "Polygon Amoy",
};

const formatDateTime = (value: string | null): string => {
  if (!value) {
    return "-";
  }
  const date = new Date(value);
  const datePart = date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const timePart = date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${datePart} - ${timePart}`;
};

const formatTokenAmount = (
  rawAmount: string | null,
  tokenAddress: string | null,
  chainId: number | null
): string => {
  if (!rawAmount || !tokenAddress || !chainId) {
    return "-";
  }

  const token = getToken(tokenAddress, chainId);
  if (!token) {
    return "-";
  }

  try {
    const normalizedAmount = Number(formatUnits(BigInt(rawAmount), token.decimals));
    const amount = normalizedAmount.toLocaleString(undefined, {
      minimumFractionDigits: 0,
      maximumFractionDigits: 6,
    });
    return `${amount} ${token.symbol}`;
  } catch {
    return "-";
  }
};

const getChainName = (chainId: number | null): string => {
  if (!chainId) {
    return "-";
  }
  return CHAIN_NAMES[chainId] ?? `Chain ${chainId}`;
};

const LoadingSkeleton = (): JSX.Element => (
  <div className="space-y-3">
    {[1, 2, 3].map((key) => (
      <div key={key} className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <div className="h-4 w-32 animate-pulse rounded bg-slate-800" />
        <div className="mt-3 h-4 w-52 animate-pulse rounded bg-slate-800" />
        <div className="mt-2 h-4 w-48 animate-pulse rounded bg-slate-800" />
      </div>
    ))}
  </div>
);

export default function HistoryPage(): JSX.Element {
  const { address, isConnected } = useAccount();
  const [swaps, setSwaps] = useState<HistorySwapRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isConnected || !address) {
      setSwaps([]);
      setIsLoading(false);
      setErrorMessage(null);
      return;
    }

    let cancelled = false;

    const loadHistory = async (): Promise<void> => {
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const response = await fetch(`/api/swap/history?address=${address}`, {
          method: "GET",
          cache: "no-store",
        });

        if (!response.ok) {
          throw new Error(`HISTORY_HTTP_${response.status}`);
        }

        const payload = (await response.json()) as HistorySwapRecord[];
        if (!cancelled) {
          setSwaps(payload);
        }
      } catch {
        if (!cancelled) {
          setErrorMessage("Unable to load swap history");
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void loadHistory();

    return () => {
      cancelled = true;
    };
  }, [address, isConnected]);

  const countLabel = useMemo(() => `Showing ${swaps.length} swaps`, [swaps.length]);

  if (!isConnected) {
    return (
      <div className="flex min-h-[calc(100vh-5rem)] items-center justify-center px-4 py-10">
        <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900/80 p-8 text-center">
          <p className="text-lg font-semibold text-slate-100">Connect your wallet to view swap history</p>
          <div className="mt-4 flex justify-center">
            <ConnectButton />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto min-h-[calc(100vh-5rem)] w-full max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-semibold text-slate-100">Swap History</h1>
      <p className="mt-2 text-sm text-slate-400">{countLabel}</p>

      {isLoading ? (
        <div className="mt-6">
          <LoadingSkeleton />
        </div>
      ) : null}

      {errorMessage ? (
        <div className="mt-6 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200">
          {errorMessage}
        </div>
      ) : null}

      {!isLoading && !errorMessage && swaps.length === 0 ? (
        <div className="mt-6 rounded-xl border border-slate-800 bg-slate-900 p-6 text-sm text-slate-300">
          <span>No swaps yet. </span>
          <Link href="/" className="text-indigo-300 hover:text-indigo-200">
            Make your first swap -&gt;
          </Link>
        </div>
      ) : null}

      {!isLoading && !errorMessage && swaps.length > 0 ? (
        <div className="mt-6 space-y-3">
          {swaps.map((swap) => (
            <div
              key={swap.swapId}
              className="rounded-xl border border-slate-800 bg-slate-900 p-4 transition hover:border-slate-700"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <p className="text-xs text-slate-400">{formatDateTime(swap.createdAt)}</p>
                <StatusBadge state={swap.state} />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                <span className="text-slate-200">
                  From: {formatTokenAmount(swap.fromAmount, swap.inputToken, swap.inputChainId)} on{" "}
                  {getChainName(swap.inputChainId)}
                </span>
                <span className="text-slate-500">-&gt;</span>
                <span className="text-slate-200">
                  To: {formatTokenAmount(swap.toAmount, swap.outputToken, swap.outputChainId)} on{" "}
                  {getChainName(swap.outputChainId)}
                </span>
              </div>
              <div className="mt-3">
                <Link
                  href={`/status/${swap.swapId}`}
                  className="text-sm font-medium text-indigo-300 hover:text-indigo-200"
                >
                  View
                </Link>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
