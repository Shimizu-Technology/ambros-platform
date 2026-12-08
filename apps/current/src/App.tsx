import { AGE_GATE_MIN_AGE } from "@ambros/age-gate";
import { CURRENT_GUAM_PALETTE } from "@ambros/ui-tokens";

export function App() {
  return (
    <main
      className="min-h-screen flex flex-col justify-center px-6 py-16"
      style={{
        backgroundColor: CURRENT_GUAM_PALETTE.surface,
        color: CURRENT_GUAM_PALETTE.charcoal,
      }}
    >
      <div
        className="mx-auto max-w-xl rounded-2xl p-8 space-y-4 shadow-sm"
        style={{ backgroundColor: CURRENT_GUAM_PALETTE.white }}
      >
        <span
          className="inline-block rounded-full px-3 py-1 text-xs font-semibold"
          style={{
            backgroundColor: CURRENT_GUAM_PALETTE.mint,
            color: CURRENT_GUAM_PALETTE.charcoal,
          }}
        >
          {AGE_GATE_MIN_AGE}+ · Enjoy Responsibly
        </span>
        <h1 className="text-3xl font-bold tracking-tight">Current GUAM</h1>
        <p className="text-sm opacity-75">
          Preview shell initialized. Events, promotions, and rewards PWA ship in Phase 2.
        </p>
      </div>
    </main>
  );
}
