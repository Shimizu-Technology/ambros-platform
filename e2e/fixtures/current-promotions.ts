import type { Page, Route } from "@playwright/test";

// Synthetic rows for the Current Guam promotions feed (`GET /api/v1/public/promotions`, p2.03).

const DAY_MS = 24 * 3600 * 1000;

export interface PromotionRow {
  id: number;
  slug: string;
  title: string;
  summary: string;
  kicker: string;
  brands: { name: string; slug: string }[];
  starts_at: string;
  ends_at: string;
  timezone: string;
  hero: { url: string | null; alt_text: string } | null;
  official_rules_markdown: string;
  sase_amoe_instructions: string;
  is_raffle_demo: boolean;
  raffle_demo_notice: string | null;
  eligibility_note: string;
  share_advisory: string;
  is_sample: boolean;
  og: {
    title: string;
    description: string;
    image_url: string | null;
    image_alt: string;
    default_card: boolean;
  };
}

export function promotionRow(
  id: number,
  overrides: Partial<PromotionRow> = {},
  now = Date.now(),
): PromotionRow {
  const title = overrides.title ?? `Synthetic promotion ${id}`;
  return {
    id,
    slug: `synthetic-promo-${id}`,
    title,
    summary: "Scan your 12-pack codes to enter the synthetic drawing.",
    kicker: "Synthetic Island Lager 01 × Synthetic Island Light 01",
    brands: [
      { name: "Synthetic Island Lager 01", slug: "synthetic-beer-01" },
      { name: "Synthetic Island Light 01", slug: "synthetic-light-01" },
    ],
    starts_at: new Date(now - DAY_MS).toISOString(),
    ends_at: new Date(now + 20 * DAY_MS).toISOString(),
    timezone: "Pacific/Guam",
    hero: null,
    official_rules_markdown:
      "**NO PURCHASE NECESSARY TO ENTER OR WIN.** Synthetic e2e rules for Guam residents 21 or older.\n\n_Template wording. Ambros counsel approves the final official rules before a live launch._",
    sase_amoe_instructions:
      "Free entry by mail (no purchase necessary): hand-print your name and mailing address on a 3 × 5 inch card and mail it with a self-addressed stamped envelope (SASE).",
    is_raffle_demo: true,
    raffle_demo_notice: "Demo — Official Rules / AMOE required before live launch",
    eligibility_note: "Rewards are for Guam residents 21 and older.",
    share_advisory: "Please don't share with anyone under 21",
    is_sample: true,
    og: {
      title: `${title} · Current Guam`,
      description: "21+ · Enjoy responsibly.",
      image_url: null,
      image_alt: "Current Guam. 21+ · Enjoy responsibly.",
      default_card: true,
    },
    ...overrides,
  };
}

/** Serves the promotions feed (call after any catch-all abort route: later routes win). */
export async function stubPromotionsFeed(
  page: Page,
  rows: PromotionRow[] | (() => PromotionRow[]),
) {
  await page.route("**/api/v1/public/promotions", (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ promotions: typeof rows === "function" ? rows() : rows }),
    }),
  );
}
