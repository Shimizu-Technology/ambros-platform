import { AMBROS_PALETTE } from "@ambros/ui-tokens";

export function App() {
  return (
    <main
      className="min-h-screen flex flex-col justify-center px-6 py-16"
      style={{ backgroundColor: AMBROS_PALETTE.black, color: AMBROS_PALETTE.white }}
    >
      <div className="mx-auto max-w-3xl space-y-4">
        <p
          className="text-xs font-semibold uppercase tracking-[0.2em]"
          style={{ color: AMBROS_PALETTE.crimson }}
        >
          Ambros Inc. · Est. 1949
        </p>
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
          Generations Serving Oceania.
        </h1>
        <p className="text-base opacity-80">
          Preview shell initialized. Full corporate web experience ships in Phase 1.
        </p>
      </div>
    </main>
  );
}
