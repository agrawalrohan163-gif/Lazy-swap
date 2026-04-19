"use client";

import { useState } from "react";

type TxHashProps = {
  hash: string;
  chainId: number;
  label?: string;
};

const getExplorerUrl = (hash: string, chainId: number): string | null => {
  if (chainId === 11155111) {
    return `https://sepolia.etherscan.io/tx/${hash}`;
  }
  if (chainId === 80002) {
    return `https://amoy.polygonscan.com/tx/${hash}`;
  }
  return null;
};

const shortenHash = (hash: string): string => `${hash.slice(0, 6)}...${hash.slice(-4)}`;

export function TxHash({ hash, chainId, label }: TxHashProps): JSX.Element {
  const [isCopied, setIsCopied] = useState(false);
  const explorerUrl = getExplorerUrl(hash, chainId);

  const copyHash = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(hash);
      setIsCopied(true);
      window.setTimeout(() => setIsCopied(false), 2_000);
    } catch {
      setIsCopied(false);
    }
  };

  return (
    <div className="flex items-center gap-2">
      {label ? <span className="text-xs text-slate-400">{label}</span> : null}
      {explorerUrl ? (
        <a
          href={explorerUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm font-medium text-indigo-300 underline-offset-2 hover:text-indigo-200 hover:underline"
        >
          {shortenHash(hash)}
        </a>
      ) : (
        <span className="text-sm font-medium text-slate-200">{shortenHash(hash)}</span>
      )}
      <button
        type="button"
        onClick={() => {
          void copyHash();
        }}
        className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-700 text-slate-300 transition hover:border-indigo-400 hover:text-indigo-200"
        aria-label="Copy transaction hash"
      >
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-current" aria-hidden="true">
          <path d="M8 8V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-4v-2h4V4H10v4H8Zm-6 4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V12Zm2 0v10h10V12H4Z" />
        </svg>
      </button>
      {isCopied ? <span className="text-xs text-emerald-300">Copied!</span> : null}
    </div>
  );
}
