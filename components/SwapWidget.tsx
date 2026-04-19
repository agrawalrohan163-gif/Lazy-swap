"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { formatUnits, isAddress, parseUnits } from "ethers";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "react-hot-toast";
import { useAccount, useBalance } from "wagmi";
import { ChainSelector } from "./ChainSelector.js";
import { TokenSelector } from "./TokenSelector.js";
import {
  getNativeToken,
  getTokensByChain,
  NATIVE_TOKEN_ADDRESS,
  type Token,
} from "../lib/tokens.js";

type LifiGasCost = {
  amountUSD?: string;
};

type LifiStep = {
  tool?: string;
  toolDetails?: {
    name?: string;
  };
  action?: {
    fromToken?: {
      symbol?: string;
    };
    toToken?: {
      symbol?: string;
    };
  };
};

type LifiQuote = {
  estimate?: {
    toAmount?: string;
    executionDuration?: number;
    fromAmountUSD?: string;
    gasCosts?: LifiGasCost[];
  };
  includedSteps?: LifiStep[];
  routes?: Array<unknown>;
};

type QuoteCacheEntry = {
  timestamp: number;
  quote: LifiQuote;
};

const FROM_CHAIN_DEFAULT = 11155111;
const TO_CHAIN_DEFAULT = 80002;
const QUOTE_CACHE_WINDOW_MS = 30_000;

const PRICE_BY_SYMBOL: Record<string, number> = {
  ETH: 3200,
  WETH: 3200,
  MATIC: 0.8,
  WMATIC: 0.8,
  USDC: 1,
};

const toNumber = (value: string | undefined): number => {
  if (!value) {
    return 0;
  }
  const numericValue = Number(value);
  return Number.isFinite(numericValue) ? numericValue : 0;
};

const shortenAddress = (address: string): string => {
  if (!isAddress(address)) {
    return address;
  }
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
};

const formatUsd = (value: number): string =>
  value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const formatTokenAmount = (value: string, decimals: number): string => {
  try {
    const formatted = formatUnits(BigInt(value), decimals);
    const numericValue = Number(formatted);
    if (!Number.isFinite(numericValue)) {
      return formatted;
    }
    return numericValue.toLocaleString(undefined, {
      minimumFractionDigits: 0,
      maximumFractionDigits: 6,
    });
  } catch {
    return "0";
  }
};

const resolveTokenForChain = (chainId: number, preferredSymbol: string): Token => {
  const availableTokens = getTokensByChain(chainId);
  const bySymbol = availableTokens.find((token) => token.symbol === preferredSymbol);
  if (bySymbol) {
    return bySymbol;
  }

  const nativeToken = getNativeToken(chainId);
  if (nativeToken) {
    return nativeToken;
  }

  return availableTokens[0];
};

export function SwapWidget(): JSX.Element {
  const router = useRouter();
  const { address, isConnected } = useAccount();
  const { openConnectModal } = useConnectModal();

  const [fromChainId, setFromChainId] = useState<number>(FROM_CHAIN_DEFAULT);
  const [toChainId, setToChainId] = useState<number>(TO_CHAIN_DEFAULT);
  const [fromToken, setFromToken] = useState<Token>(resolveTokenForChain(FROM_CHAIN_DEFAULT, "ETH"));
  const [toToken, setToToken] = useState<Token>(resolveTokenForChain(TO_CHAIN_DEFAULT, "MATIC"));
  const [amount, setAmount] = useState("");
  const [isDirectionAnimating, setIsDirectionAnimating] = useState(false);
  const [quote, setQuote] = useState<LifiQuote | null>(null);
  const [isQuoteLoading, setIsQuoteLoading] = useState(false);
  const [hasNoRoute, setHasNoRoute] = useState(false);
  const [isFeeBreakdownOpen, setIsFeeBreakdownOpen] = useState(false);
  const [selectedSlippage, setSelectedSlippage] = useState(1);
  const [customSlippage, setCustomSlippage] = useState("");
  const [destinationAddress, setDestinationAddress] = useState("");
  const [isEditingDestination, setIsEditingDestination] = useState(false);
  const [destinationError, setDestinationError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const quoteCacheRef = useRef<Map<string, QuoteCacheEntry>>(new Map());

  const { data: fromBalance, isLoading: isBalanceLoading } = useBalance({
    address,
    chainId: fromChainId,
    token:
      fromToken.address.toLowerCase() === NATIVE_TOKEN_ADDRESS.toLowerCase()
        ? undefined
        : (fromToken.address as `0x${string}`),
    query: {
      enabled: Boolean(address),
    },
  });

  const fromChainTokens = useMemo(() => getTokensByChain(fromChainId), [fromChainId]);
  const toChainTokens = useMemo(() => getTokensByChain(toChainId), [toChainId]);

  useEffect(() => {
    if (!address) {
      return;
    }

    if (!destinationAddress || !isEditingDestination) {
      setDestinationAddress(address);
      setDestinationError(null);
    }
  }, [address, destinationAddress, isEditingDestination]);

  const customSlippageNumber = Number(customSlippage);
  const hasCustomSlippage =
    customSlippage.trim().length > 0 && Number.isFinite(customSlippageNumber) && customSlippageNumber > 0;
  const slippagePercent = hasCustomSlippage ? customSlippageNumber : selectedSlippage;
  const slippageBps = Math.round(slippagePercent * 100);

  const amountNumber = Number(amount);
  const fromTokenUsdPrice = PRICE_BY_SYMBOL[fromToken.symbol] ?? 0;
  const amountUsd = Number.isFinite(amountNumber) ? amountNumber * fromTokenUsdPrice : 0;

  const estimatedOutput = useMemo(() => {
    const toAmount = quote?.estimate?.toAmount;
    if (!toAmount) {
      return null;
    }
    return `~${formatTokenAmount(toAmount, toToken.decimals)} ${toToken.symbol}`;
  }, [quote, toToken.decimals, toToken.symbol]);

  const routeSymbols = useMemo(() => {
    const fallback = [fromToken.symbol, toToken.symbol];
    if (!quote?.includedSteps || quote.includedSteps.length === 0) {
      return fallback;
    }

    const symbols: string[] = [];
    for (const step of quote.includedSteps) {
      const fromSymbol = step.action?.fromToken?.symbol;
      const toSymbol = step.action?.toToken?.symbol;

      if (symbols.length === 0 && fromSymbol) {
        symbols.push(fromSymbol);
      }

      if (toSymbol) {
        symbols.push(toSymbol);
      }
    }

    if (symbols.length === 0) {
      return fallback;
    }

    return symbols.filter((symbol, index) => symbol !== symbols[index - 1]);
  }, [quote, fromToken.symbol, toToken.symbol]);

  const routeTools = useMemo(() => {
    if (!quote?.includedSteps || quote.includedSteps.length === 0) {
      return [];
    }

    return quote.includedSteps.map((step) => step.toolDetails?.name ?? step.tool ?? "Route");
  }, [quote]);

  const estimatedTimeMinutes = useMemo(() => {
    const seconds = quote?.estimate?.executionDuration;
    if (!seconds || seconds <= 0) {
      return null;
    }
    return Math.max(1, Math.round(seconds / 60));
  }, [quote]);

  const networkGasUsd = toNumber(quote?.estimate?.gasCosts?.[0]?.amountUSD);
  const quoteFromAmountUsd = toNumber(quote?.estimate?.fromAmountUSD);
  const feeBaseUsd = quoteFromAmountUsd > 0 ? quoteFromAmountUsd : amountUsd;
  const lpFeeUsd = feeBaseUsd * 0.0005;
  const platformFeeUsd = feeBaseUsd * 0.001;
  const totalFeesUsd = networkGasUsd + lpFeeUsd + platformFeeUsd;

  const fromBalanceDisplay = useMemo(() => {
    if (!fromBalance) {
      return "0";
    }

    const numericValue = Number(fromBalance.formatted);
    if (!Number.isFinite(numericValue)) {
      return fromBalance.formatted;
    }

    return numericValue.toLocaleString(undefined, {
      minimumFractionDigits: 0,
      maximumFractionDigits: 6,
    });
  }, [fromBalance]);

  useEffect(() => {
    if (!amount || Number(amount) <= 0) {
      setQuote(null);
      setHasNoRoute(false);
      setIsQuoteLoading(false);
      return;
    }

    let normalizedAmount: string;
    try {
      normalizedAmount = parseUnits(amount, fromToken.decimals).toString();
    } catch {
      setQuote(null);
      setHasNoRoute(false);
      setIsQuoteLoading(false);
      return;
    }

    const cacheKey = [
      fromChainId,
      toChainId,
      fromToken.address.toLowerCase(),
      toToken.address.toLowerCase(),
      normalizedAmount,
      slippageBps,
    ].join(":");

    const cachedQuote = quoteCacheRef.current.get(cacheKey);
    if (cachedQuote && Date.now() - cachedQuote.timestamp < QUOTE_CACHE_WINDOW_MS) {
      setQuote(cachedQuote.quote);
      setHasNoRoute(false);
      setIsQuoteLoading(false);
      return;
    }

    const abortController = new AbortController();
    const timeoutId = window.setTimeout(async () => {
      try {
        setIsQuoteLoading(true);
        setHasNoRoute(false);

        const url = new URL("https://li.quest/v1/quote");
        url.searchParams.set("fromChain", String(fromChainId));
        url.searchParams.set("toChain", String(toChainId));
        url.searchParams.set("fromToken", fromToken.address);
        url.searchParams.set("toToken", toToken.address);
        url.searchParams.set("fromAmount", normalizedAmount);
        url.searchParams.set("slippage", (slippageBps / 10000).toString());
        url.searchParams.set("integrator", "srdex");

        const response = await fetch(url.toString(), {
          signal: abortController.signal,
        });

        if (response.status === 404) {
          setQuote(null);
          setHasNoRoute(true);
          return;
        }

        if (!response.ok) {
          setQuote(null);
          return;
        }

        const nextQuote = (await response.json()) as LifiQuote;
        if (Array.isArray(nextQuote.routes) && nextQuote.routes.length === 0) {
          setQuote(null);
          setHasNoRoute(true);
          return;
        }

        quoteCacheRef.current.set(cacheKey, {
          timestamp: Date.now(),
          quote: nextQuote,
        });
        setQuote(nextQuote);
        setHasNoRoute(false);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setQuote(null);
        setHasNoRoute(false);
      } finally {
        setIsQuoteLoading(false);
      }
    }, 500);

    return () => {
      abortController.abort();
      window.clearTimeout(timeoutId);
    };
  }, [
    amount,
    fromChainId,
    toChainId,
    fromToken.address,
    fromToken.decimals,
    toToken.address,
    slippageBps,
  ]);

  const destinationIsInvalid =
    destinationAddress.trim().length === 0 || !isAddress(destinationAddress.trim());
  const amountIsEmpty = amount.trim().length === 0 || Number(amount) <= 0;

  const actionLabel = useMemo(() => {
    if (!isConnected) {
      return "Connect Wallet";
    }
    if (amountIsEmpty) {
      return "Enter amount";
    }
    if (isQuoteLoading) {
      return "Fetching route...";
    }
    if (hasNoRoute) {
      return "No route available";
    }
    if (destinationIsInvalid) {
      return "Invalid destination";
    }
    if (isSubmitting) {
      return "Swapping...";
    }
    return "Swap";
  }, [amountIsEmpty, destinationIsInvalid, hasNoRoute, isConnected, isQuoteLoading, isSubmitting]);

  const isActionDisabled =
    isSubmitting ||
    (isConnected &&
      (amountIsEmpty || isQuoteLoading || hasNoRoute || destinationIsInvalid || quote === null));

  const validateDestination = (value: string): boolean => {
    const trimmed = value.trim();
    if (trimmed.length === 0 || !isAddress(trimmed)) {
      setDestinationError("Invalid destination address");
      return false;
    }

    setDestinationError(null);
    return true;
  };

  const handleFromChainChange = (nextChainId: number): void => {
    setFromChainId(nextChainId);
    setFromToken(resolveTokenForChain(nextChainId, "ETH"));
  };

  const handleToChainChange = (nextChainId: number): void => {
    setToChainId(nextChainId);
    setToToken(resolveTokenForChain(nextChainId, "MATIC"));
  };

  const handleFlipDirection = (): void => {
    setIsDirectionAnimating(true);
    window.setTimeout(() => setIsDirectionAnimating(false), 250);

    const nextFromChainId = toChainId;
    const nextToChainId = fromChainId;
    const nextFromToken = resolveTokenForChain(nextFromChainId, toToken.symbol);
    const nextToToken = resolveTokenForChain(nextToChainId, fromToken.symbol);

    setFromChainId(nextFromChainId);
    setToChainId(nextToChainId);
    setFromToken(nextFromToken);
    setToToken(nextToToken);
  };

  const handleSwap = async (): Promise<void> => {
    if (!isConnected) {
      openConnectModal?.();
      return;
    }

    if (isActionDisabled) {
      return;
    }

    if (!validateDestination(destinationAddress)) {
      return;
    }

    setIsSubmitting(true);
    try {
      const fromAmount = parseUnits(amount, fromToken.decimals).toString();
      const response = await fetch("/api/swap/initiate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          inputToken: fromToken.address,
          inputChainId: fromChainId,
          outputToken: toToken.address,
          outputChainId: toChainId,
          fromAmount,
          destinationAddress: destinationAddress.trim(),
          slippageBps,
        }),
      });

      const payload = (await response.json()) as { swapId?: string; error?: string };

      if (!response.ok || !payload.swapId) {
        throw new Error(payload.error ?? "Unable to initiate swap");
      }

      toast.success("SRDex swap initiated successfully");
      router.push(`/status/${payload.swapId}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to initiate swap";
      toast.error(`SRDex swap failed: ${message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="w-full max-w-xl rounded-2xl border border-slate-800 bg-slate-900/80 p-5 shadow-2xl shadow-black/40 sm:p-6">
      <div className="space-y-4">
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <p className="mb-3 text-sm font-semibold text-slate-200">You send</p>
          <div className="space-y-3">
            <ChainSelector value={fromChainId} onChange={handleFromChainChange} label="From chain" />
            <TokenSelector
              tokens={fromChainTokens}
              selectedToken={fromToken}
              walletAddress={address}
              onSelect={setFromToken}
              label="Token"
            />
            <div>
              <p className="mb-2 text-xs uppercase tracking-wide text-slate-400">Amount</p>
              <input
                type="number"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder="0.0"
                min="0"
                step="any"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-lg text-slate-100 outline-none transition focus:border-indigo-500"
              />
              <div className="mt-2 flex items-center justify-between text-xs text-slate-400">
                <span>${formatUsd(amountUsd)}</span>
                <span>
                  Balance:{" "}
                  {isBalanceLoading ? "..." : `${fromBalanceDisplay} ${fromToken.symbol}`}
                </span>
              </div>
            </div>
          </div>
        </section>

        <div className="flex justify-center">
          <button
            type="button"
            onClick={handleFlipDirection}
            className={`flex h-10 w-10 items-center justify-center rounded-full border border-slate-700 bg-slate-900 text-lg text-slate-200 transition-transform duration-300 hover:border-indigo-500 ${
              isDirectionAnimating ? "rotate-180" : ""
            }`}
            aria-label="Swap direction"
          >
            {"\u2195"}
          </button>
        </div>

        <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <p className="mb-3 text-sm font-semibold text-slate-200">You receive</p>
          <div className="space-y-3">
            <ChainSelector value={toChainId} onChange={handleToChainChange} label="To chain" />
            <TokenSelector
              tokens={toChainTokens}
              selectedToken={toToken}
              walletAddress={address}
              onSelect={setToToken}
              label="Token"
            />
            <div className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-3">
              {isQuoteLoading ? (
                <div className="space-y-2">
                  <div className="h-5 w-2/3 animate-pulse rounded bg-slate-800" />
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-400" />
                    <span>Fetching quote...</span>
                  </div>
                </div>
              ) : hasNoRoute ? (
                <p className="text-sm text-red-400">No route available</p>
              ) : estimatedOutput ? (
                <p className="text-lg font-semibold text-slate-100">{estimatedOutput}</p>
              ) : (
                <p className="text-sm text-slate-500">Enter amount to fetch route</p>
              )}
            </div>
          </div>
        </section>

        {quote ? (
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
            <p className="mb-3 text-sm font-semibold text-slate-200">Route</p>
            <div className="flex flex-wrap items-center gap-2">
              {routeSymbols.map((symbol, index) => (
                <div key={`${symbol}-${index}`} className="flex items-center gap-2">
                  {index > 0 ? <span className="text-slate-500">-&gt;</span> : null}
                  <span className="rounded-full border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-medium text-slate-100">
                    {symbol}
                  </span>
                </div>
              ))}
            </div>
            {routeTools.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-400">
                {routeTools.map((toolName, index) => (
                  <span key={`${toolName}-${index}`} className="rounded-full bg-slate-800 px-2 py-1">
                    {toolName}
                  </span>
                ))}
              </div>
            ) : null}
            {estimatedTimeMinutes ? (
              <p className="mt-3 text-xs text-slate-400">Estimated time: ~{estimatedTimeMinutes} min</p>
            ) : null}
          </section>
        ) : null}

        <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <button
            type="button"
            className="flex w-full items-center justify-between text-sm font-semibold text-slate-200"
            onClick={() => setIsFeeBreakdownOpen((prev) => !prev)}
          >
            <span>Fee breakdown</span>
            <span className="text-slate-400">{isFeeBreakdownOpen ? "^" : "v"}</span>
          </button>

          {isFeeBreakdownOpen ? (
            <div className="mt-3 space-y-2 text-sm text-slate-300">
              <div className="flex items-center justify-between">
                <span>Network gas</span>
                <span>${formatUsd(networkGasUsd)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span>LP fee (0.05%)</span>
                <span>${formatUsd(lpFeeUsd)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Platform fee (0.1%)</span>
                <span>${formatUsd(platformFeeUsd)}</span>
              </div>
              <div className="flex items-center justify-between border-t border-slate-700 pt-2 font-medium text-slate-100">
                <span>Total fees</span>
                <span>${formatUsd(totalFeesUsd)}</span>
              </div>
            </div>
          ) : null}
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <p className="mb-3 text-sm font-semibold text-slate-200">Slippage</p>
          <div className="flex flex-wrap items-center gap-2">
            {[0.5, 1, 3].map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  setSelectedSlippage(value);
                  setCustomSlippage("");
                }}
                className={`rounded-full border px-3 py-1 text-sm transition ${
                  !hasCustomSlippage && selectedSlippage === value
                    ? "border-indigo-400 bg-indigo-500/20 text-indigo-200"
                    : "border-slate-700 text-slate-300 hover:border-slate-500"
                }`}
              >
                {value}%
              </button>
            ))}
            <input
              type="number"
              value={customSlippage}
              onChange={(event) => setCustomSlippage(event.target.value)}
              min="0"
              step="0.1"
              placeholder="Custom"
              className="w-24 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-100 outline-none transition focus:border-indigo-500"
            />
          </div>
          {hasCustomSlippage && customSlippageNumber > 2 ? (
            <p className="mt-2 text-xs text-orange-400">
              High slippage - you may receive significantly less
            </p>
          ) : null}
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-semibold text-slate-200">Destination address</p>
            <button
              type="button"
              className="text-xs text-indigo-300 hover:text-indigo-200"
              onClick={() => {
                setIsEditingDestination((prev) => !prev);
                setDestinationError(null);
              }}
            >
              {isEditingDestination ? "Done" : "Edit"}
            </button>
          </div>

          {isEditingDestination ? (
            <input
              type="text"
              value={destinationAddress}
              onChange={(event) => setDestinationAddress(event.target.value)}
              onBlur={() => {
                validateDestination(destinationAddress);
              }}
              className={`w-full rounded-xl border bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none transition ${
                destinationError ? "border-red-500" : "border-slate-700 focus:border-indigo-500"
              }`}
              placeholder="0x..."
            />
          ) : (
            <div className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200">
              {destinationAddress ? shortenAddress(destinationAddress) : "Connect wallet to autofill"}
            </div>
          )}

          {destinationError ? <p className="mt-2 text-xs text-red-400">{destinationError}</p> : null}
        </section>

        <button
          type="button"
          onClick={handleSwap}
          disabled={isActionDisabled}
          className={`w-full rounded-xl px-4 py-3 text-sm font-semibold text-white transition ${
            isActionDisabled
              ? "cursor-not-allowed bg-indigo-400/60"
              : "bg-indigo-500 hover:bg-indigo-400 active:bg-indigo-600"
          }`}
        >
          {actionLabel}
        </button>
      </div>
    </div>
  );
}




