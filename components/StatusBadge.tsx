import type { SwapState } from "../lib/swapFsm.js";

type StatusBadgeProps = {
  state: SwapState;
};

const STATUS_STYLES: Record<SwapState, { label: string; className: string }> = {
  PENDING: { label: "Pending", className: "bg-slate-700/70 text-slate-200 border-slate-600" },
  DETECTED: { label: "Detected", className: "bg-blue-500/15 text-blue-200 border-blue-400/40" },
  VALIDATING: { label: "Confirming", className: "bg-blue-500/15 text-blue-200 border-blue-400/40" },
  EXECUTING: { label: "Executing", className: "bg-indigo-500/15 text-indigo-200 border-indigo-400/40" },
  COMPLETE: { label: "Complete", className: "bg-emerald-500/15 text-emerald-200 border-emerald-400/40" },
  FAILED: { label: "Failed", className: "bg-red-500/15 text-red-200 border-red-400/40" },
  EXPIRED: { label: "Expired", className: "bg-amber-500/15 text-amber-200 border-amber-400/40" },
  REFUNDED: { label: "Refunded", className: "bg-amber-500/15 text-amber-200 border-amber-400/40" },
};

export function StatusBadge({ state }: StatusBadgeProps): JSX.Element {
  const style = STATUS_STYLES[state];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${style.className}`}
    >
      {style.label}
    </span>
  );
}
