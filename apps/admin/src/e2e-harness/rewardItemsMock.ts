import { AdminApiError, type AdminApiClient } from "../lib/api";
import type { AdminRewardItem, AdminRewardItemInput } from "../types/admin";

// The Rewards shop's items on synthetic data, for e2e/admin-rewards-*.spec.ts (slice R1a). It
// mirrors the API's answers: HTML in a description is refused in plain words, a restock applies a
// relative change to the stock it finds and refuses going below zero, and the list carries the
// Overview's low-stock number and whether the shop shows each item. Slice R6: the type can't
// change after an item is made, a drawing needs a draw date, and a restock needs a reason.

const T = "2026-12-10T00:00:00Z";
const BRAND = { id: 1, name: "Synthetic Island Sparkling Water", slug: "synthetic-sparkling" };

function picture(fill: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="${fill}"/><circle cx="200" cy="200" r="110" fill="#ffffff" opacity="0.55"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function item(id: number, overrides: Partial<AdminRewardItem>): AdminRewardItem {
  const base: AdminRewardItem = {
    id,
    slug: `synthetic-item-${id}`,
    title: `Synthetic item ${id}`,
    short_name: `item ${id}`,
    description: "Synthetic description.",
    kind: "merch",
    category: "hats",
    also_in: [],
    brand_id: null,
    brand: null,
    points_cost: 100,
    sizes: [],
    stock_qty: 10,
    out_of_stock: false,
    per_member_limit: null,
    draw_at: null,
    official_rules_url: null,
    sase_amoe_instructions: null,
    entries_open: null,
    is_new: false,
    on_ladder: false,
    image_path: null,
    image_alt: null,
    media_id: null,
    image_framed: false,
    image: { path: null, url: null, alt: `Synthetic item ${id}`, framed: false },
    position: id * 10,
    active: true,
    is_sample: false,
    raffle_notice: null,
    prize_content_attested: true,
    publicly_visible: true,
    updated_at: T,
  };
  const next = { ...base, ...overrides };
  next.out_of_stock = next.kind === "merch" && next.stock_qty <= 0;
  return next;
}

const SEED: AdminRewardItem[] = [
  item(1, {
    slug: "synthetic-cap",
    title: "Synthetic embroidered island cap with an adjustable strap and long name",
    short_name: "Island cap",
    brand_id: BRAND.id,
    brand: BRAND,
    points_cost: 120,
    stock_qty: 12,
    per_member_limit: 1,
    is_new: true,
    // Photo 1 of the harness library (mediaMock.ts).
    media_id: 1,
    image: { path: null, url: picture("#c9b79c"), alt: "Synthetic cap", framed: false },
  }),
  item(2, {
    slug: "synthetic-holiday-tee",
    title: "Synthetic holiday tee",
    short_name: "holiday tee",
    category: "shirts",
    also_in: ["holiday"],
    sizes: ["S", "M", "L"],
    points_cost: 165,
    stock_qty: 3,
    image_framed: true,
    image: { path: null, url: null, alt: "Synthetic tee", framed: true },
  }),
  item(3, {
    slug: "synthetic-beach-towel",
    title: "Synthetic beach towel",
    short_name: "beach towel",
    category: "outdoor",
    points_cost: 90,
    stock_qty: 0,
    active: false,
    publicly_visible: false,
  }),
  item(4, {
    slug: "synthetic-canopy-drawing",
    title: "Synthetic canopy prize drawing",
    short_name: "canopy",
    kind: "raffle",
    category: "raffle",
    points_cost: 20,
    stock_qty: 1,
    draw_at: "2027-01-20T09:00:00Z",
    raffle_notice: "Synthetic demo notice",
  }),
];

const HTML = /<[!?]|<\/?[A-Za-z][A-Za-z0-9-]*(?:[ \t\r\n\f/][^>]*)?>/;

function refuse(
  message: string,
  code = "validation_failed",
  details?: Record<string, string[]>,
): never {
  throw new AdminApiError({ status: 422, error: "validation_failed", code, message, details });
}

export function createRewardItemsMock(): Partial<AdminApiClient> {
  let items = SEED.map((i) => ({ ...i }));
  let nextId = 100;
  // Restocks already applied, by request key (the API keeps them in the activity log).
  const applied = new Map<string, { change: number; before: number }>();

  // `creating`: a new item picks its type; a saved item's type is fixed.
  function apply(
    target: AdminRewardItem,
    input: Partial<AdminRewardItemInput>,
    creating = false,
  ): AdminRewardItem {
    if (input.description && HTML.test(input.description)) {
      refuse("Description can only be plain words. Take out anything between < and >.");
    }
    if (!creating && input.kind !== undefined && input.kind !== target.kind) {
      refuse(
        "Type can't change once the item is made. Make a new item of the other type instead.",
        "kind_locked",
      );
    }
    const kind = input.kind ?? target.kind;
    const drawAt = input.draw_at !== undefined ? input.draw_at : target.draw_at;
    if (kind === "raffle" && !drawAt) {
      refuse(
        "Draw date is needed for a prize drawing: pick the day the winners are drawn",
        "validation_failed",
        {
          draw_at: ["is needed for a prize drawing"],
        },
      );
    }
    const next = item(target.id, {
      ...target,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      ...(input.short_name !== undefined ? { short_name: input.short_name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.kind !== undefined ? { kind: input.kind } : {}),
      ...(input.category !== undefined
        ? { category: input.category as AdminRewardItem["category"] }
        : {}),
      ...(input.also_in !== undefined ? { also_in: input.also_in } : {}),
      ...(input.points_cost !== undefined ? { points_cost: input.points_cost } : {}),
      ...(input.stock_qty !== undefined ? { stock_qty: input.stock_qty } : {}),
      ...(input.per_member_limit !== undefined ? { per_member_limit: input.per_member_limit } : {}),
      ...(input.sizes !== undefined ? { sizes: input.sizes } : {}),
      ...(input.draw_at !== undefined ? { draw_at: input.draw_at } : {}),
      ...(input.image_framed !== undefined ? { image_framed: input.image_framed } : {}),
      ...(input.is_new !== undefined ? { is_new: input.is_new } : {}),
      ...(input.on_ladder !== undefined ? { on_ladder: input.on_ladder } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
      ...(input.prize_content_attested !== undefined
        ? { prize_content_attested: input.prize_content_attested }
        : {}),
      updated_at: new Date().toISOString(),
    });
    next.publicly_visible = next.active;
    next.image = { ...next.image, framed: next.image_framed };
    return next;
  }

  return {
    listRewardItems: async () => ({
      reward_items: items.map((i) => ({ ...i })),
      eligible_brands: [BRAND],
      categories: [{ id: "hats", label: "Hats" }],
      restock_reasons: [
        { id: "shipment_received", label: "Shipment received" },
        { id: "damaged", label: "Damaged" },
        { id: "event_giveaway", label: "Event giveaway" },
        { id: "count_fix", label: "Inventory count fix" },
        { id: "other", label: "Other" },
      ],
      raffle_notice: "Synthetic demo notice",
      low_stock_at: 5,
      description_max: 300,
      prize_attestation_text:
        "This prize is not an alcoholic beverage, a voucher for alcohol, or a tobacco or nicotine product.",
      prize_check_required: false,
      bookable_store_count: 7,
      platform_mode: "preview",
      can_manage: true,
    }),
    createRewardItem: async (input) => {
      const created = apply(item(nextId++, { kind: input.kind }), input, true);
      items = [...items, created];
      return { reward_item: created };
    },
    updateRewardItem: async (id, input) => {
      const found = items.find((i) => i.id === id);
      if (!found)
        throw new AdminApiError({
          status: 404,
          error: "not_found",
          code: "reward_item_not_found",
          message: "Item not found.",
        });
      const updated = apply(found, input);
      items = items.map((i) => (i.id === id ? updated : i));
      return { reward_item: updated };
    },
    deleteRewardItem: async (id) => {
      items = items.filter((i) => i.id !== id);
      return { deleted: true, id };
    },
    restockRewardItem: async (id, change, requestKey, why) => {
      if (!why?.reason) refuse("Pick why the stock is changing.", "reason_required");
      if (why.reason === "other" && !why.note?.trim())
        refuse("Add a short note to say why.", "note_required");
      const found = items.find((i) => i.id === id)!;
      const prior = requestKey ? applied.get(`${id}:${requestKey}`) : undefined;
      if (prior) {
        return {
          reward_item: { ...found },
          change: prior.change,
          stock_before: prior.before,
          replayed: true,
        };
      }
      const before = found.stock_qty;
      if (before + change < 0) {
        refuse(
          `There ${before === 1 ? "is" : "are"} only ${before} in stock, so you can take away at most ${before}.`,
          "stock_below_zero",
          { stock_qty: [String(before)] },
        );
      }
      const updated = item(id, {
        ...found,
        stock_qty: before + change,
        updated_at: new Date().toISOString(),
      });
      items = items.map((i) => (i.id === id ? updated : i));
      if (requestKey) applied.set(`${id}:${requestKey}`, { change, before });
      return { reward_item: updated, change, stock_before: before };
    },
  };
}
