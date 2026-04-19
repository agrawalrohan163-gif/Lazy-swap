import { SwapWidget } from "../components/SwapWidget.js";

export default function HomePage(): JSX.Element {
  return (
    <div className="min-h-[calc(100vh-5rem)] bg-[radial-gradient(circle_at_top,rgba(30,41,59,0.8),rgba(2,6,23,1))] px-4 py-10 sm:px-6">
      <div className="mx-auto flex min-h-[calc(100vh-10rem)] w-full max-w-6xl flex-col items-center justify-center">
        <p className="mb-4 text-sm text-slate-400 sm:text-base">Swap tokens across any chain</p>
        <SwapWidget />
      </div>
    </div>
  );
}
