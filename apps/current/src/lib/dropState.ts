import type { DropPromotion, Promotion, PromotionsPayload } from "../data/types";

/**
 * The featured drop's state, from data:
 *   before: now is earlier than `startsAt` → countdown (Pacific/Guam release time) + Notify me
 *   live:   between `startsAt` and `endsAt` with stock left → "N of M left" + Redeem
 *   over:   past `endsAt` or sold out → the hero hands off to the next drop, else the latest promotion
 */
export type DropPhase = "before" | "live" | "over";

const ms = (value: string) => Date.parse(value);

export function dropPhase(drop: DropPromotion, now: number): DropPhase {
  if (now < ms(drop.startsAt)) return "before";
  if (now >= ms(drop.endsAt) || drop.stockLeft <= 0) return "over";
  return "live";
}

export interface Countdown {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  totalMs: number;
}

export function countdownTo(target: number, now: number): Countdown {
  const totalMs = Math.max(0, target - now);
  const s = Math.floor(totalMs / 1000);
  return {
    days: Math.floor(s / 86400),
    hours: Math.floor(s / 3600) % 24,
    minutes: Math.floor(s / 60) % 60,
    seconds: s % 60,
    totalMs,
  };
}

export type Hero =
  | { kind: "drop"; drop: DropPromotion; phase: "before" | "live" }
  | { kind: "promotion"; promotion: Promotion; endedDrop: DropPromotion | null }
  | { kind: "none"; endedDrop: DropPromotion | null };

/**
 * Picks what the Drop tab's hero shows. The featured drop is the earliest drop that is not over.
 * `override` (demo only) forces the featured drop's phase so a preview can show every state.
 */
export function resolveHero(
  payload: PromotionsPayload,
  now: number,
  override: DropPhase | null = null,
): Hero {
  const drops = [...payload.drops].sort((a, b) => ms(a.startsAt) - ms(b.startsAt));
  const featured = override
    ? (drops.find((d) => dropPhase(d, now) !== "over") ?? drops[0] ?? null)
    : null;

  if (featured && override && override !== "over") {
    return { kind: "drop", drop: featured, phase: override };
  }

  // With the "over" override, the featured drop counts as finished; the rest use their dates.
  const ended = (d: DropPromotion) =>
    (override === "over" && d === featured) || dropPhase(d, now) === "over";
  const open = drops.filter((d) => !ended(d));
  const next = open[0];
  if (next) {
    const phase = dropPhase(next, now);
    return { kind: "drop", drop: next, phase: phase === "live" ? "live" : "before" };
  }

  const endedDrop = [...drops].filter(ended).sort((a, b) => ms(b.endsAt) - ms(a.endsAt))[0] ?? null;
  const promotion = latestPromotion(payload.promotions, now);
  if (promotion) return { kind: "promotion", promotion, endedDrop };
  return { kind: "none", endedDrop };
}

/** A featured countdown takes priority. An ended demo drop must stay out even before its real date. */
export function nextRelease(payload: PromotionsPayload, hero: Hero, now: number) {
  if (hero.kind === "drop" && hero.phase === "before") return hero.drop;
  const current = hero.kind === "drop" ? hero.drop : hero.endedDrop;
  return (
    [...payload.drops, ...payload.promotions]
      .filter((p) => p !== current && ms(p.startsAt) > now && ms(p.endsAt) > ms(p.startsAt))
      .sort((a, b) => ms(a.startsAt) - ms(b.startsAt))[0] ?? null
  );
}

/** The most recently started promotion that is still running. */
export function latestPromotion(promotions: Promotion[], now: number): Promotion | null {
  return (
    promotions
      .filter((p) => ms(p.startsAt) <= now && now < ms(p.endsAt))
      .sort((a, b) => ms(b.startsAt) - ms(a.startsAt))[0] ?? null
  );
}

/** Running promotions for the Drop tab's promo rows (at most `limit`), excluding the hero's. */
export function promoRows(
  promotions: Promotion[],
  now: number,
  excludeId: string | null,
  limit = 2,
): Promotion[] {
  return promotions
    .filter((p) => p.id !== excludeId && ms(p.startsAt) <= now && now < ms(p.endsAt))
    .sort((a, b) => ms(b.startsAt) - ms(a.startsAt))
    .slice(0, limit);
}
