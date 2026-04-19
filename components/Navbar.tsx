"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { usePathname } from "next/navigation";

const navLinkClass = (isActive: boolean): string =>
  `border-b-2 px-1 py-1 text-sm font-medium transition ${
    isActive
      ? "border-indigo-400 text-indigo-300"
      : "border-transparent text-slate-300 hover:border-slate-500 hover:text-white"
  }`;

export function Navbar(): JSX.Element {
  const pathname = usePathname();

  const isSwapActive = pathname === "/";
  const isHistoryActive = pathname.startsWith("/history");

  return (
    <header className="fixed inset-x-0 top-0 z-50 border-b border-slate-800 bg-slate-900/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-6">
          <Link href="/" className="text-xl font-bold tracking-tight">
            <span className="font-mono text-indigo-400">SR</span>
            <span className="font-mono text-white">Dex</span>
          </Link>
          <nav className="flex items-center gap-3">
            <Link href="/" className={navLinkClass(isSwapActive)}>
              Swap
            </Link>
            <Link href="/history" className={navLinkClass(isHistoryActive)}>
              History
            </Link>
          </nav>
        </div>
        <ConnectButton />
      </div>
    </header>
  );
}
