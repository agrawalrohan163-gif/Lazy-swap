"use client";

import { formatUnits } from "ethers";
import Link from "next/link";
import { useRouter, useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { StatusBadge } from "../../../components/StatusBadge.js";
import { TxHash } from "../../../components/TxHash.js";
import { getToken } from "../../../lib/tokens.js";
import type { SwapState } from "../../../lib/swapFsm.js";

type SwapStatusResponse = {
  swapId: string;
  state: SwapState;
  inputToken: string;
  inputChainId: number;
  outputToken: string;
  outputChainId: number;
  fromAmount: string;
  destinationAddress: string;
  depositAddress: string;
  confirmations: number;
  confirmationsRequired: number;
  depositTxHash: string | null;
  destinationTxHash: string | null;
  refundTxHash: string | null;
  estimatedOutput: string | null;
  failureReason: string | null;
  createdAt: string;
  expiresAt: string;
  completedAt: string | null;
};

type StepState = "completed" | "active" | "pending";

const TERMINAL_STATES: ReadonlyArray<SwapState> = ["COMPLETE", "FAILED", "REFUNDED"];

const CHAIN_NAMES: Record<number, string> = {
  11155111: "Ethereum Sepolia",
  80002: "Polygon Amoy",
};

const getChainName = (chainId: number): string => CHAIN_NAMES[chainId] ?? `Chain ${chainId}`;

const formatDateTime = (value: string): string => {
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

const formatAmount = (value: string | null, decimals: number): string => {
  if (!value) {
    return "-";
  }
  try {
    const normalized = Number(formatUnits(BigInt(value), decimals));
    return normalized.toLocaleString(undefined, {
      minimumFractionDigits: 0,
      maximumFractionDigits: 6,
    });
  } catch {
    return "-";
  }
};

const getActiveStepIndex = (state: SwapState): number => {
  if (state === "PENDING") {
    return 0;
  }
  if (state === "DETECTED") {
    return 1;
  }
  if (state === "VALIDATING") {
    return 2;
  }
  if (state === "EXECUTING") {
    return 3;
  }
  return 4;
};

const getStepState = (index: number, activeIndex: number, state: SwapState): StepState => {
  if (state === "COMPLETE") {
    return "completed";
  }
  if (index < activeIndex) {
    return "completed";
  }
  if (index === activeIndex) {
    return "active";
  }
  return "pending";
};

const StepIndicator = ({ stepState }: { stepState: StepState }): JSX.Element => {
  if (stepState === "completed") {
    return (
      <div className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-500 text-white">
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-current" aria-hidden="true">
          <path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z" />
        </svg>
      </div>
    );
  }

  if (stepState === "active") {
    return (
      <div className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-indigo-400">
        <div className="h-2.5 w-2.5 animate-pulse rounded-full bg-indigo-400" />
      </div>
    );
  }

  return <div className="h-6 w-6 rounded-full border border-slate-600 bg-slate-800" />;
};

const Skeleton = (): JSX.Element => (
  <div className="w-full max-w-[520px] rounded-2xl border border-slate-800 bg-slate-900/80 p-6 shadow-2xl shadow-black/40">
    <div className="space-y-4">
      <div className="h-6 w-40 animate-pulse rounded bg-slate-800" />
      <div className="h-4 w-28 animate-pulse rounded bg-slate-800" />
      <div className="space-y-3">
        <div className="h-14 animate-pulse rounded-xl bg-slate-800" />
        <div className="h-14 animate-pulse rounded-xl bg-slate-800" />
        <div className="h-14 animate-pulse rounded-xl bg-slate-800" />
      </div>
      <div className="h-32 animate-pulse rounded-xl bg-slate-800" />
    </div>
  </div>
);

export default function StatusPage(): JSX.Element {
  const router = useRouter();
  const params = useParams<{ swapId: string }>();
  const swapId = params?.swapId ?? "";

  const [swap, setSwap] = useState<SwapStatusResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isNotFound, setIsNotFound] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [lastUpdatedAgoSeconds, setLastUpdatedAgoSeconds] = useState(0);
  const [isShareCopied, setIsShareCopied] = useState(false);

  const fetchStatus = useCallback(async (): Promise<void> => {
    if (!swapId) {
      return;
    }

    try {
      const response = await fetch(`/api/swap/status/${swapId}`, {
        method: "GET",
        cache: "no-store",
      });

      if (response.status === 404) {
        setIsNotFound(true);
        setIsLoading(false);
        return;
      }

      if (!response.ok) {
        throw new Error(`STATUS_HTTP_${response.status}`);
      }

      const payload = (await response.json()) as SwapStatusResponse;
      setSwap(payload);
      setIsNotFound(false);
      setIsReconnecting(false);
      setIsLoading(false);
      setLastUpdatedAt(Date.now());
      setLastUpdatedAgoSeconds(0);
    } catch {
      setIsReconnecting(true);
      setIsLoading(false);
    }
  }, [swapId]);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  useEffect(() => {
    if (!swapId || isNotFound) {
      return;
    }

    if (swap && TERMINAL_STATES.includes(swap.state)) {
      return;
    }

    const intervalId = window.setInterval(() => {
      void fetchStatus();
    }, 5_000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [fetchStatus, isNotFound, swap, swapId]);

  useEffect(() => {
    if (!lastUpdatedAt) {
      return;
    }

    const timerId = window.setInterval(() => {
      const elapsed = Math.max(0, Math.floor((Date.now() - lastUpdatedAt) / 1000));
      setLastUpdatedAgoSeconds(elapsed);
    }, 1_000);

    return () => {
      window.clearInterval(timerId);
    };
  }, [lastUpdatedAt]);

  const inputToken = useMemo(() => {
    if (!swap) {
      return null;
    }
    return getToken(swap.inputToken, swap.inputChainId);
  }, [swap]);

  const outputToken = useMemo(() => {
    if (!swap) {
      return null;
    }
    return getToken(swap.outputToken, swap.outputChainId);
  }, [swap]);

  const estimatedReceiveText = useMemo(() => {
    if (!swap || !swap.estimatedOutput || !outputToken) {
      return "-";
    }
    const formatted = formatAmount(swap.estimatedOutput, outputToken.decimals);
    return `${formatted} ${outputToken.symbol}`;
  }, [outputToken, swap]);

  const sharePage = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setIsShareCopied(true);
      window.setTimeout(() => setIsShareCopied(false), 2_000);
    } catch {
      setIsShareCopied(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex min-h-[calc(100vh-5rem)] items-center justify-center px-4 py-10">
        <Skeleton />
      </div>
    );
  }

  if (isNotFound) {
    return (
      <div className="flex min-h-[calc(100vh-5rem)] items-center justify-center px-4 py-10">
        <div className="w-full max-w-[520px] rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-center">
          <p className="text-lg font-semibold text-red-200">Swap not found</p>
          <p className="mt-2 text-sm text-red-100/80">
            The provided swap ID could not be located in SRDex.
          </p>
          <Link href="/" className="mt-4 inline-flex text-sm text-indigo-300 hover:text-indigo-200">
            Back to Swap
          </Link>
        </div>
      </div>
    );
  }

  if (!swap) {
    return (
      <div className="flex min-h-[calc(100vh-5rem)] items-center justify-center px-4 py-10">
        <div className="w-full max-w-[520px] rounded-2xl border border-slate-700 bg-slate-900/80 p-6 text-center">
          <p className="text-lg font-semibold text-slate-100">Unable to load swap status</p>
        </div>
      </div>
    );
  }

  const activeStepIndex = getActiveStepIndex(swap.state);
  const showStepper = swap.state !== "FAILED" && swap.state !== "EXPIRED" && swap.state !== "REFUNDED";
  const showConfirmations = swap.state === "DETECTED" || swap.state === "VALIDATING";
  const confirmationProgress =
    swap.confirmationsRequired > 0
      ? Math.min(100, Math.max(0, (swap.confirmations / swap.confirmationsRequired) * 100))
      : 0;

  return (
    <div className="flex min-h-[calc(100vh-5rem)] items-center justify-center px-4 py-10">
      <div className="w-full max-w-[520px] rounded-2xl border border-slate-800 bg-slate-900/80 p-6 shadow-2xl shadow-black/40">
        <section className="mb-6">
          <div className="flex items-start justify-between">
            <div>
              <Link href="/" className="text-lg font-bold tracking-tight">
                <span className="font-mono text-indigo-400">SR</span>
                <span className="font-mono text-white">Dex</span>
              </Link>
              <h1 className="mt-2 text-2xl font-semibold text-slate-100">Swap Status</h1>
            </div>
            <button
              type="button"
              onClick={() => {
                void sharePage();
              }}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 transition hover:border-indigo-400 hover:text-indigo-200"
            >
              {isShareCopied ? "Copied!" : "Copy URL"}
            </button>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <StatusBadge state={swap.state} />
            {isReconnecting ? <span className="text-xs text-amber-300">Reconnecting...</span> : null}
            {lastUpdatedAt ? (
              <span className="text-xs text-slate-400">Last updated {lastUpdatedAgoSeconds}s ago</span>
            ) : null}
          </div>
        </section>

        {showStepper ? (
          <section className="mb-6 rounded-xl border border-slate-800 bg-slate-900 p-4">
            <div className="space-y-4">
              {[
                "Deposit Awaited",
                "Deposit Detected",
                `Confirming (${swap.confirmations} / ${swap.confirmationsRequired})`,
                "Executing",
                "Complete",
              ].map((label, index) => {
                const stepState = getStepState(index, activeStepIndex, swap.state);
                return (
                  <div key={label} className="flex items-center gap-3">
                    <StepIndicator stepState={stepState} />
                    <span className="text-sm text-slate-200">{label}</span>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {showConfirmations ? (
          <section className="mb-6 rounded-xl border border-slate-800 bg-slate-900 p-4">
            <p className="text-sm font-medium text-slate-200">Waiting for confirmations</p>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-indigo-500 transition-all duration-500"
                style={{ width: `${confirmationProgress}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-slate-400">
              {swap.confirmations} of {swap.confirmationsRequired} confirmations
            </p>
          </section>
        ) : null}

        <section className="mb-6 rounded-xl border border-slate-800 bg-slate-900 p-4">
          <p className="mb-3 text-sm font-semibold text-slate-100">Transaction details</p>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <span className="text-slate-400">From</span>
              <span className="text-right text-slate-100">
                {inputToken ? `${inputToken.symbol} on ${getChainName(swap.inputChainId)}` : "-"}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-400">To</span>
              <span className="text-right text-slate-100">
                {outputToken ? `${outputToken.symbol} on ${getChainName(swap.outputChainId)}` : "-"}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-400">Estimated receive</span>
              <span className="text-right text-slate-100">{estimatedReceiveText}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-400">Deposit tx</span>
              {swap.depositTxHash ? (
                <TxHash hash={swap.depositTxHash} chainId={swap.inputChainId} />
              ) : (
                <span className="text-slate-500">-</span>
              )}
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-400">Destination tx</span>
              {swap.destinationTxHash ? (
                <TxHash hash={swap.destinationTxHash} chainId={swap.outputChainId} />
              ) : (
                <span className="text-slate-500">-</span>
              )}
            </div>
            {swap.refundTxHash ? (
              <div className="flex justify-between gap-3">
                <span className="text-slate-400">Refund tx</span>
                <TxHash hash={swap.refundTxHash} chainId={swap.inputChainId} />
              </div>
            ) : null}
            <div className="flex justify-between gap-3">
              <span className="text-slate-400">Created</span>
              <span className="text-right text-slate-100">{formatDateTime(swap.createdAt)}</span>
            </div>
            {swap.state === "PENDING" ? (
              <div className="flex justify-between gap-3">
                <span className="text-slate-400">Expires</span>
                <span className="text-right text-slate-100">{formatDateTime(swap.expiresAt)}</span>
              </div>
            ) : null}
          </div>
        </section>

        {swap.state === "FAILED" ? (
          <section className="mb-6 rounded-xl border border-red-500/30 bg-red-500/10 p-4">
            <p className="text-sm font-semibold text-red-200">Swap Failed</p>
            <p className="mt-2 text-sm text-red-100">
              Reason: {swap.failureReason ?? "Unknown error"}
            </p>
            <p className="mt-2 text-xs text-red-100/90">
              Your funds will be automatically refunded to your deposit address. This typically takes
              5-15 minutes.
            </p>
            {swap.refundTxHash ? (
              <div className="mt-3">
                <TxHash hash={swap.refundTxHash} chainId={swap.inputChainId} label="Refund tx" />
              </div>
            ) : null}
          </section>
        ) : null}

        {swap.state === "EXPIRED" ? (
          <section className="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
            <p className="text-sm font-semibold text-amber-200">Swap Expired</p>
            <p className="mt-2 text-xs text-amber-100/90">
              Deposit window expired. Refund processing is underway.
            </p>
          </section>
        ) : null}

        {swap.state === "REFUNDED" ? (
          <section className="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
            <p className="text-sm font-semibold text-amber-200">Funds Refunded</p>
            <p className="mt-2 text-xs text-amber-100/90">Your deposit has been returned to your wallet.</p>
            {swap.refundTxHash ? (
              <div className="mt-3">
                <TxHash hash={swap.refundTxHash} chainId={swap.inputChainId} label="Refund tx" />
              </div>
            ) : null}
          </section>
        ) : null}

        {swap.state === "COMPLETE" ? (
          <section className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
            <p className="text-sm font-semibold text-emerald-200">Swap Complete</p>
            {swap.destinationTxHash ? (
              <div className="mt-3">
                <TxHash hash={swap.destinationTxHash} chainId={swap.outputChainId} label="Destination tx" />
              </div>
            ) : null}
            <button
              type="button"
              onClick={() => router.push("/")}
              className="mt-4 rounded-lg bg-indigo-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-400"
            >
              Swap again
            </button>
          </section>
        ) : null}
      </div>
    </div>
  );
}
