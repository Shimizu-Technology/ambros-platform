import { AMBROS_PALETTE } from "@ambros/ui-tokens";

export function App() {
  return (
    <main
      className="min-h-screen flex flex-col justify-center px-6 py-16"
      style={{ backgroundColor: AMBROS_PALETTE.stone, color: AMBROS_PALETTE.black }}
    >
      <div
        className="mx-auto max-w-2xl rounded-lg border p-8 space-y-3"
        style={{
          backgroundColor: AMBROS_PALETTE.white,
          borderColor: AMBROS_PALETTE.hairline,
        }}
      >
        <p
          className="text-xs font-semibold uppercase tracking-[0.2em]"
          style={{ color: AMBROS_PALETTE.crimson }}
        >
          Ambros Platform · Admin
        </p>
        <h1 className="text-2xl font-bold tracking-tight">Staff Administration Portal</h1>
        <p className="text-sm opacity-75">
          Preview shell initialized. Clerk authentication and 5-role RBAC ship in Phase 1.
        </p>
      </div>
    </main>
  );
}
