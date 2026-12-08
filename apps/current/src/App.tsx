import { AGE_GATE_MIN_AGE } from "@ambros/age-gate";
import { CURRENT_GUAM_PALETTE } from "@ambros/ui-tokens";

const IS_PREVIEW = typeof __AGE_GATE_PREVIEW__ !== "undefined" && __AGE_GATE_PREVIEW__;

const PREVIEW_TABS = [
  { label: "This Week", detail: "Weekend events & island nights" },
  { label: "Promos", detail: "21+ giveaways & sweepstakes" },
  { label: "Scan", detail: "12-pack QR points scanner" },
  { label: "Rewards", detail: "Merch drops & 7 pickup stores" },
] as const;

export function App() {
  return (
    <div
      className="min-h-screen flex flex-col"
      style={{
        backgroundColor: CURRENT_GUAM_PALETTE.surface,
        color: CURRENT_GUAM_PALETTE.charcoal,
      }}
    >
      {/* Direction D ("Island App") Sunlit White Header */}
      <header className="border-b border-black/10 bg-white">
        <div className="mx-auto flex h-16 max-w-2xl items-center justify-between px-5">
          <div className="flex items-center gap-2.5">
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: CURRENT_GUAM_PALETTE.teal }}
              aria-hidden="true"
            />
            <span className="text-lg font-extrabold tracking-tight">Current GUAM</span>
          </div>
          <span
            className="rounded-full px-3 py-1 text-xs font-semibold"
            style={{
              backgroundColor: CURRENT_GUAM_PALETTE.mint,
              color: CURRENT_GUAM_PALETTE.charcoal,
              border: `1px solid ${CURRENT_GUAM_PALETTE.teal}`,
            }}
          >
            {AGE_GATE_MIN_AGE}+ · Enjoy Responsibly
          </span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-5 py-10 space-y-6">
        <div className="rounded-2xl border border-black/8 bg-white p-6 sm:p-8 shadow-sm space-y-5">
          <div className="space-y-2">
            <p className="m-0 text-xs font-bold uppercase tracking-[0.16em] text-neutral-500">
              Standalone Consumer App · Guam 21+
            </p>
            <h1 className="m-0 text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight">
              Guam&rsquo;s weekend guide, promos &amp; 12-pack rewards.
            </h1>
            <p className="m-0 text-sm sm:text-base leading-relaxed text-neutral-600">
              Current Guam runs on its own dedicated site powered by the shared Ambros Oceania
              platform. The full mobile-first Island App launches next.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1">
            {PREVIEW_TABS.map((tab) => (
              <div
                key={tab.label}
                className="rounded-xl border border-black/8 p-3.5"
                style={{ backgroundColor: CURRENT_GUAM_PALETTE.surface }}
              >
                <p className="m-0 text-sm font-bold">{tab.label}</p>
                <p className="m-0 mt-1 text-xs text-neutral-600">{tab.detail}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-4 text-xs text-neutral-500">
            <a
              href="https://ambros.shimizu-technology.com"
              className="font-semibold text-neutral-800 underline underline-offset-4 hover:text-black"
            >
              ← Return to Ambros Inc.
            </a>
            {IS_PREVIEW && (
              <button
                type="button"
                data-ag-reset
                className="cursor-pointer border-0 bg-transparent p-0 text-xs font-medium text-neutral-600 underline underline-offset-4 hover:text-black"
              >
                Reset age gate
              </button>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
