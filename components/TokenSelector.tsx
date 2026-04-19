"use client";

import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { useBalance } from "wagmi";
import { NATIVE_TOKEN_ADDRESS, type Token } from "../lib/tokens.js";

type TokenSelectorProps = {
  tokens: Token[];
  selectedToken: Token;
  walletAddress?: `0x${string}`;
  onSelect: (token: Token) => void;
  label?: string;
};

type TokenBalanceProps = {
  token: Token;
  walletAddress?: `0x${string}`;
};

function formatBalance(value: string): string {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) {
    return value;
  }

  return numericValue.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  });
}

function TokenBalance({ token, walletAddress }: TokenBalanceProps): JSX.Element {
  const isNativeToken = token.address.toLowerCase() === NATIVE_TOKEN_ADDRESS.toLowerCase();
  const { data, isLoading } = useBalance({
    address: walletAddress,
    chainId: token.chainId,
    token: isNativeToken ? undefined : (token.address as `0x${string}`),
    query: {
      enabled: Boolean(walletAddress),
    },
  });

  if (!walletAddress) {
    return <span className="text-xs text-slate-500">-</span>;
  }

  if (isLoading) {
    return <span className="text-xs text-slate-500">...</span>;
  }

  if (!data) {
    return <span className="text-xs text-slate-500">0</span>;
  }

  return <span className="text-xs text-slate-400">{formatBalance(data.formatted)}</span>;
}

export function TokenSelector({
  tokens,
  selectedToken,
  walletAddress,
  onSelect,
  label,
}: TokenSelectorProps): JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const filteredTokens = useMemo(() => {
    const normalizedQuery = searchTerm.trim().toLowerCase();
    if (!normalizedQuery) {
      return tokens;
    }

    return tokens.filter(
      (token) =>
        token.symbol.toLowerCase().includes(normalizedQuery) ||
        token.name.toLowerCase().includes(normalizedQuery)
    );
  }, [searchTerm, tokens]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setHighlightedIndex(0);
    searchRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent): void => {
      if (!containerRef.current) {
        return;
      }
      const target = event.target as Node;
      if (!containerRef.current.contains(target)) {
        setIsOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (filteredTokens.length === 0) {
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % filteredTokens.length);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlightedIndex((prev) => (prev - 1 + filteredTokens.length) % filteredTokens.length);
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const token = filteredTokens[highlightedIndex];
      if (token) {
        onSelect(token);
        setIsOpen(false);
        setSearchTerm("");
      }
    }
  };

  return (
    <div className="relative w-full" ref={containerRef}>
      {label ? <p className="mb-2 text-xs uppercase tracking-wide text-slate-400">{label}</p> : null}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="flex w-full items-center justify-between rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-left text-sm text-slate-100 transition hover:border-slate-600"
      >
        <span className="flex items-center gap-2">
          <img src={selectedToken.logoURI} alt={selectedToken.symbol} className="h-6 w-6 rounded-full" />
          <span>{selectedToken.symbol}</span>
        </span>
        <span className="text-slate-400">v</span>
      </button>

      {isOpen ? (
        <div className="absolute z-40 mt-2 w-full rounded-xl border border-slate-700 bg-slate-900 p-2 shadow-lg shadow-black/30">
          <input
            ref={searchRef}
            type="text"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder="Search token"
            className="mb-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-500"
          />

          <div className="max-h-64 space-y-1 overflow-y-auto">
            {filteredTokens.length === 0 ? (
              <p className="px-2 py-3 text-sm text-slate-500">No matching tokens</p>
            ) : (
              filteredTokens.map((token, index) => (
                <button
                  key={`${token.chainId}-${token.address}`}
                  type="button"
                  onClick={() => {
                    onSelect(token);
                    setIsOpen(false);
                    setSearchTerm("");
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2 py-2 text-left transition ${
                    index === highlightedIndex ? "bg-slate-800" : "hover:bg-slate-800/70"
                  }`}
                  onMouseEnter={() => setHighlightedIndex(index)}
                >
                  <span className="flex items-center gap-2">
                    <img src={token.logoURI} alt={token.symbol} className="h-6 w-6 rounded-full" />
                    <span>
                      <span className="block text-sm font-medium text-slate-100">{token.symbol}</span>
                      <span className="block text-xs text-slate-400">{token.name}</span>
                    </span>
                  </span>
                  <TokenBalance token={token} walletAddress={walletAddress} />
                </button>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}


