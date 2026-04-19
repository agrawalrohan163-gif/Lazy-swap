"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type ChainOption = {
  chainId: number;
  name: string;
  iconUrl: string;
};

const CHAIN_OPTIONS: ChainOption[] = [
  {
    chainId: 11155111,
    name: "Ethereum Sepolia",
    iconUrl: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/info/logo.png",
  },
  {
    chainId: 80002,
    name: "Polygon Amoy",
    iconUrl: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/polygon/info/logo.png",
  },
];

type ChainSelectorProps = {
  value: number;
  onChange: (chainId: number) => void;
  label?: string;
};

export function ChainSelector({ value, onChange, label }: ChainSelectorProps): JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const selectedChain = useMemo<ChainOption>(() => {
    const selected = CHAIN_OPTIONS.find((chain) => chain.chainId === value);
    return selected ?? CHAIN_OPTIONS[0];
  }, [value]);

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

  return (
    <div className="relative w-full" ref={containerRef}>
      {label ? <p className="mb-2 text-xs uppercase tracking-wide text-slate-400">{label}</p> : null}
      <button
        type="button"
        className="flex w-full items-center justify-between rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-left text-sm text-slate-100 transition hover:border-slate-600"
        onClick={() => setIsOpen((prev) => !prev)}
      >
        <span className="flex items-center gap-2">
          <img src={selectedChain.iconUrl} alt={selectedChain.name} className="h-5 w-5 rounded-full" />
          <span>{selectedChain.name}</span>
        </span>
        <span className="text-slate-400">{isOpen ? "^" : "v"}</span>
      </button>

      {isOpen ? (
        <div className="absolute z-40 mt-2 w-full rounded-xl border border-slate-700 bg-slate-900 p-1 shadow-lg shadow-black/30">
          {CHAIN_OPTIONS.map((chain) => (
            <button
              key={chain.chainId}
              type="button"
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-200 transition hover:bg-slate-800"
              onClick={() => {
                onChange(chain.chainId);
                setIsOpen(false);
              }}
            >
              <img src={chain.iconUrl} alt={chain.name} className="h-5 w-5 rounded-full" />
              <span>{chain.name}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

