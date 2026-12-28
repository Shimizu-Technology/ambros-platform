import { HAFAGOLF_URL } from "../lib/config";
import { DAY_MS, guamDay, guamTime, startOfGuamDay, weekendFriday } from "../lib/time";
import type {
  Catalog,
  CurrentEvent,
  PickupStore,
  PickupWindow,
  PromotionsPayload,
  RewardItem,
} from "./types";

/**
 * Demo data for the screens whose API ships in a later ticket (events p2.02, drops and
 * promotions p2.03, QR claims p2.05, shop and pickup p2.06). Synthetic content from the round 3
 * mockups. Dates are built relative to "now" in Pacific/Guam, so the preview always shows a
 * coming weekend, an upcoming drop and future draw dates instead of going stale.
 */

export const DEMO_MEMBER_POINTS = 85;
export const DEMO_RULES_LABEL = "Demo — Official Rules / AMOE required before live launch";

const HAFAPASS_DEMO_URL =
  "https://hafapass.shimizu-technology.com/?utm_source=current-guam&utm_medium=referral";

const iso = (at: number) => new Date(at).toISOString();

/** Demo copy for the promo sheet. Real promos carry the admin's rules (p2.03). */
const DEMO_RULES =
  "**NO PURCHASE NECESSARY TO ENTER OR WIN.** Demo promotion: open to Guam residents 21 or older.\n\n_Demo wording. Ambros counsel approves the final official rules before a live launch._";
const DEMO_FREE_ENTRY =
  "Free entry by mail: hand-print your name, mailing address and phone number on a 3 × 5 inch card and mail it with a self-addressed stamped envelope (SASE). Demo address to be confirmed.";

function at(dayStart: number, hour: number, minute = 0): number {
  const d = guamDay(dayStart);
  return guamTime(d.year, d.month, d.day, hour, minute);
}

/** The demo items' sizes (live items carry their own from the API). */
const DEMO_SIZES = ["S", "M", "L", "XL", "2XL"];

const ITEMS: RewardItem[] = [
  {
    id: "raffle-canopy",
    name: "Budweiser 10′ × 10′ Canopy",
    shortName: "canopy",
    points: 20,
    category: "raffle",
    image: { path: "merch/raffle-canopy.webp", alt: "Red Budweiser pop-up canopy" },
  },
  {
    id: "raffle-cooler",
    name: "Budweiser CSR Rolling Cooler Cart",
    shortName: "cooler cart",
    points: 20,
    category: "raffle",
    image: { path: "merch/raffle-cooler.webp", alt: "Red rolling cooler cart" },
  },
  {
    id: "raffle-speaker",
    name: "Bud Light Super Bowl LXI Speaker",
    shortName: "speaker",
    points: 20,
    category: "raffle",
    image: { path: "merch/raffle-speaker.webp", alt: "Blue Bud Light speaker" },
  },
  {
    id: "fokai-bucket-seat",
    name: "Budweiser × Fōkai Bucket Seat",
    shortName: "bucket seat",
    points: 20,
    category: "drop",
    made: 12,
    image: { path: "merch/fokai-bucket-seat.jpg", alt: "Red camo bucket seat", framed: true },
  },
  {
    id: "fokai-towel",
    name: "Budweiser × Fōkai Mini Towel",
    shortName: "Fōkai towel",
    points: 40,
    category: "outdoor",
    image: { path: "merch/fokai-towel.jpg", alt: "Red camo Fōkai towel on the sand", framed: true },
  },
  {
    id: "bl-trucker",
    name: "Bud Light Trucker Hat",
    shortName: "trucker hat",
    points: 80,
    category: "hats",
    image: { path: "merch/bl-trucker.webp", alt: "Blue and white Bud Light trucker hat" },
  },
  {
    id: "fokai-umbrella",
    name: "Budweiser × Fōkai Umbrella",
    shortName: "Fōkai umbrella",
    points: 100,
    category: "outdoor",
    made: 60,
    perMemberLimit: 1,
    image: { path: "merch/fokai-umbrella.jpg", alt: "Red camo Fōkai beach umbrella", framed: true },
  },
  {
    id: "bud-stein",
    name: "Budweiser 150th Holiday Stein",
    shortName: "holiday stein",
    points: 120,
    category: "holiday",
    isNew: true,
    image: { path: "merch/bud-stein.webp", alt: "Budweiser holiday stein" },
  },
  {
    id: "bud-winter-hat",
    name: "Budweiser Winter 2026 Hat",
    shortName: "winter hat",
    points: 130,
    category: "hats",
    isNew: true,
    image: { path: "merch/bud-winter-hat.webp", alt: "Cream Budweiser cap with a red brim" },
  },
  {
    id: "bl-summer-tee",
    name: "Bud Light Easy To Drink T-Shirt",
    shortName: "Bud Light tee",
    points: 130,
    category: "shirts",
    hasSizes: true,
    sizes: DEMO_SIZES,
    image: { path: "merch/bl-summer-tee.webp", alt: "Bud Light T-shirt" },
  },
  {
    id: "bl-nfl-hat",
    name: "Bud Light × NFL Snapback Hat",
    shortName: "NFL snapback",
    points: 130,
    category: "hats",
    image: { path: "merch/bl-nfl-hat-r4.webp", alt: "Bud Light NFL snapback hat" },
  },
  {
    id: "bud-holiday-tee",
    name: "Budweiser Holiday Can T-Shirt",
    shortName: "holiday tee",
    points: 140,
    category: "shirts",
    isNew: true,
    alsoIn: ["holiday"],
    hasSizes: true,
    sizes: DEMO_SIZES,
    image: { path: "merch/bud-holiday-tee.webp", alt: "Budweiser holiday can T-shirt" },
  },
  {
    id: "bl-nfl-tee",
    name: "Bud Light × NFL T-Shirt",
    shortName: "NFL tee",
    points: 140,
    category: "shirts",
    hasSizes: true,
    sizes: DEMO_SIZES,
    image: { path: "merch/bl-nfl-tee.webp", alt: "Bud Light NFL T-shirt" },
  },
  {
    id: "bud-corduroy-hat",
    name: "Budweiser 150th Corduroy Hat",
    shortName: "corduroy hat",
    points: 160,
    category: "hats",
    image: { path: "merch/bud-corduroy-hat-r4.webp", alt: "Cream Budweiser corduroy hat" },
  },
  {
    id: "mich-golf-tee",
    name: "Michelob Ultra Golf Club T-Shirt",
    shortName: "golf tee",
    points: 165,
    category: "shirts",
    hasSizes: true,
    sizes: DEMO_SIZES,
    image: { path: "merch/mich-golf-tee.webp", alt: "Michelob Ultra golf T-shirt" },
  },
  {
    id: "bad-day-hat",
    name: "Bad Day To Be A Budweiser Hat",
    shortName: "Bad Day hat",
    points: 175,
    category: "hats",
    image: { path: "merch/bad-day-hat.webp", alt: "Budweiser cap" },
  },
  {
    id: "mich-umbrella",
    name: "Michelob Ultra 62″ MVP Umbrella",
    shortName: "MVP umbrella",
    points: 185,
    category: "outdoor",
    isNew: true,
    image: { path: "merch/mich-umbrella.webp", alt: "Michelob Ultra golf umbrella" },
  },
  {
    id: "bud-henley",
    name: "Budweiser Baseball Henley",
    shortName: "henley",
    points: 220,
    category: "shirts",
    hasSizes: true,
    sizes: DEMO_SIZES,
    image: { path: "merch/bud-henley.webp", alt: "Budweiser baseball henley" },
  },
  {
    id: "king-grill-tee",
    name: "Budweiser King Of The Grill T-Shirt",
    shortName: "grill tee",
    points: 240,
    category: "shirts",
    hasSizes: true,
    sizes: DEMO_SIZES,
    image: { path: "merch/king-grill-tee.webp", alt: "Budweiser King of the Grill T-shirt" },
  },
];

export const DEMO_STORES: PickupStore[] = [
  { id: "parks", name: "Park’s Market", weekdays: [1, 3, 5, 6] },
  { id: "ncs", name: "NCS Market", weekdays: [2, 4, 6] },
  { id: "maxi", name: "Maxi Mart", weekdays: [1, 2, 3, 4, 5] },
  { id: "papa-niyoc", name: "Papa Niyoc", area: "Inalåhan", weekdays: [3, 6] },
  { id: "hafa-adai", name: "Hafa Adai Market", weekdays: [4, 5, 6, 0] },
  { id: "day-buy-day", name: "Day Buy Day", area: "Piti", weekdays: [1, 3, 5] },
  { id: "kimchee", name: "Agat Kimchee Store", area: "Hågat", weekdays: [2, 5, 0] },
];

export const PICKUP_WINDOWS: PickupWindow[] = [
  { id: "am", label: "10 AM – 12 PM" },
  { id: "mid", label: "1 – 3 PM" },
  { id: "pm", label: "4 – 6 PM" },
];

export interface DemoFixtures {
  events: CurrentEvent[];
  promotions: PromotionsPayload;
  catalog: Catalog;
  stores: PickupStore[];
}

export function buildDemoFixtures(now: number): DemoFixtures {
  const today = startOfGuamDay(now);
  const fri = weekendFriday(now);
  const sat = fri + DAY_MS;
  const sun = fri + 2 * DAY_MS;
  const mon = fri + 3 * DAY_MS;

  let release = at(fri, 18);
  if (release <= now) release = at(today + 2 * DAY_MS, 18);

  const events: CurrentEvent[] = [
    {
      id: "promo-night",
      title: "Promo team night",
      startsAt: iso(at(today, 19)),
      timeLabel: "7–10 PM",
      venue: "Tower of London",
      area: "Tumon",
      priceLabel: "Free",
      adultOnly: true,
      isGiveaway: true,
      photo: { path: "photos/promo-team.jpg", alt: "The Current Guam promo team at a bar night" },
      body: "The Current Guam promo team is in the house. Bring your 12-pack codes, scan them with us, and spin for merch.",
      source: "curated",
      link: { type: "calendar", label: "Add to calendar" },
    },
    {
      id: "oak-smoke",
      title: "Oak & Smoke at Beans & Barrels",
      startsAt: iso(at(fri, 18)),
      timeLabel: "6–9 PM",
      venue: "Beans & Barrels",
      priceLabel: "$65",
      adultOnly: true,
      body: "Bourbon pairings with Guam BBQ. Seats are limited, so tickets are sold through HåfaPass, with an ID check at the door.",
      source: "hafapass",
      link: { type: "hafapass", label: "Get tickets on HåfaPass", url: HAFAPASS_DEMO_URL },
    },
    {
      id: "friday-out",
      title: "Friday night out",
      startsAt: iso(at(fri, 21)),
      timeLabel: "9 PM – late",
      venue: "Tumon",
      priceLabel: "From $15",
      adultOnly: true,
      photo: { path: "photos/nightlife.jpg", alt: "A packed dance floor on a Tumon night out" },
      body: "Doors at 9. Tickets, the guest list and the 21+ ID check all run through HåfaPass.",
      source: "hafapass",
      link: { type: "hafapass", label: "Get tickets on HåfaPass", url: HAFAPASS_DEMO_URL },
    },
    {
      id: "golf",
      title: "Michelob Ultra Guam Golf Invitational",
      startsAt: iso(at(sat, 7)),
      timeLabel: "7 AM shotgun",
      venue: "Country Club of the Pacific",
      area: "Yona",
      priceLabel: "Invite",
      adultOnly: true,
      photo: {
        path: "photos/golf-crew.jpg",
        alt: "A crew in matching white shirts at the golf course",
      },
      body: "Promo winners and their crews tee off for the invitational round. Register your foursome and pick your tee time on HafaGolf.",
      source: "hafagolf",
      link: { type: "hafagolf", label: "Register on HafaGolf", url: HAFAGOLF_URL },
    },
    {
      id: "drop-popup",
      title: "Fōkai drop pop-up",
      startsAt: iso(at(sat, 10)),
      timeLabel: "10 AM – 1 PM",
      venue: "Hafa Adai Market",
      priceLabel: "Free",
      adultOnly: false,
      isDrop: true,
      isFree: true,
      photo: {
        path: "photos/fokai-umbrella-wide.jpg",
        alt: "The red camo Fōkai umbrella on a Guam beach",
      },
      body: "The promo team brings the Fōkai drop to the store. Pick up a reserved umbrella with your ID, see the bucket seat up close, and scan your packs on the spot. No alcohol is served.",
      source: "curated",
      link: { type: "calendar", label: "Add to calendar" },
    },
    {
      id: "wine-bakery",
      title: "Wine × bakery afternoon",
      startsAt: iso(at(sat, 14)),
      timeLabel: "2–5 PM",
      venue: "Hagåtña",
      priceLabel: "Free",
      adultOnly: true,
      isGiveaway: true,
      isFree: true,
      body: "A local pairing afternoon: wines with fresh pastries. Taste, then enter the giveaway at the table.",
      source: "curated",
      link: { type: "calendar", label: "Add to calendar" },
    },
    {
      id: "cleanup",
      title: "i*recycle beach cleanup",
      startsAt: iso(at(sun, 7)),
      timeLabel: "7–10 AM",
      venue: "Ypao Beach Park",
      area: "Tumon",
      priceLabel: "Free",
      adultOnly: false,
      isFree: true,
      photo: {
        path: "photos/guam-letters.jpg",
        alt: "Friends posing on the big GUAM letters by the beach",
      },
      body: "Ambros i*recycle crews bring the bags, gloves and water. Everyone is welcome. Stay for breakfast at the pavilion.",
      source: "curated",
      link: { type: "calendar", label: "Add to calendar" },
    },
    {
      id: "nfl",
      title: "Bud Light NFL Watch Party",
      startsAt: iso(at(mon, 8)),
      timeLabel: "Kickoff 8 AM",
      venue: "Tamuning",
      priceLabel: "Free",
      adultOnly: true,
      isGiveaway: true,
      photo: {
        path: "photos/nfl-winners.jpg",
        alt: "Winners holding a Bud Light Guam to NFL Game ticket",
      },
      body: "Bucket specials all game and a live drawing for the Super Bowl LXI Flyaway. Sunday’s games air Monday morning on Guam.",
      source: "curated",
      link: { type: "calendar", label: "Add to calendar" },
    },
  ];

  const draw = (days: number) => iso(at(today + days * DAY_MS, 19));
  const items = ITEMS.map((item) => {
    if (item.id === "raffle-canopy") return { ...item, drawAt: draw(10) };
    if (item.id === "fokai-bucket-seat") return { ...item, drawAt: draw(10) };
    if (item.id === "raffle-cooler") return { ...item, drawAt: draw(22) };
    if (item.id === "raffle-speaker") return { ...item, drawAt: draw(52) };
    return item;
  });

  const promotions: PromotionsPayload = {
    drops: [
      {
        id: "drop-04",
        kind: "drop",
        number: "04",
        name: "The Fōkai drop",
        headline: ["The Fōkai", "drop"],
        collab: "Budweiser × Fōkai",
        tagline: "Red camo beach gear, made for Guam. Gone when it’s gone.",
        startsAt: iso(release),
        endsAt: iso(release + 14 * DAY_MS),
        heroPhoto: {
          path: "photos/fokai-umbrella-wide.jpg",
          alt: "The red camo Fōkai umbrella on a Guam beach",
          width: 800,
          height: 533,
        },
        leadItemId: "fokai-umbrella",
        drawItemId: "fokai-bucket-seat",
        stockTotal: 60,
        stockLeft: 42,
        perMemberLimit: 1,
      },
    ],
    promotions: [
      {
        id: "nfl-flyaway",
        kind: "promotion",
        slug: "nfl-flyaway",
        brands: ["Bud Light"],
        rules: DEMO_RULES,
        freeEntry: DEMO_FREE_ENTRY,
        raffleNotice: "Demo — Official Rules / AMOE required before live launch",
        kicker: "Giveaway · Bud Light",
        title: "Super Bowl LXI Flyaway",
        line: "Scan to enter the live drawing at Monday’s watch party.",
        startsAt: iso(today - 6 * DAY_MS),
        endsAt: iso(mon + 12 * 3600 * 1000),
        photo: {
          path: "photos/nfl-winners.jpg",
          alt: "Winners holding a Bud Light Guam to NFL Game ticket",
        },
      },
      {
        id: "spin-night",
        kind: "promotion",
        slug: "spin-night",
        brands: ["Budweiser", "Bud Light"],
        rules: DEMO_RULES,
        freeEntry: DEMO_FREE_ENTRY,
        kicker: "In store · All Bud Family",
        title: "Scan & spin with the promo team",
        line: "Bring your 12-pack codes to a promo night and spin for merch.",
        startsAt: iso(today - 12 * DAY_MS),
        endsAt: iso(today + 30 * DAY_MS),
        photo: { path: "photos/promo-team.jpg", alt: "The Current Guam promo team at a bar night" },
      },
    ],
    pastDrops: [
      {
        number: "03",
        itemId: "bad-day-hat",
        endedAt: iso(today - 33 * DAY_MS),
        note: "Gone in 2 days",
      },
      {
        number: "02",
        itemId: "bl-nfl-hat",
        endedAt: iso(today - 68 * DAY_MS),
        note: "Gone in 3 days",
      },
      {
        number: "01",
        itemId: "king-grill-tee",
        endedAt: iso(today - 117 * DAY_MS),
        note: "Gone in 5 days",
      },
    ],
  };

  const catalog: Catalog = {
    pointsPerPack: 10,
    items,
    ladderIds: ["raffle-canopy", "fokai-towel", "bl-trucker", "bud-stein", "bud-corduroy-hat"],
    raffleIds: ["raffle-canopy", "raffle-cooler", "raffle-speaker"],
    categories: [
      { id: "new", label: "Featured" },
      { id: "hats", label: "Hats" },
      { id: "shirts", label: "Shirts" },
      { id: "outdoor", label: "Outdoor" },
      { id: "holiday", label: "Holiday" },
      { id: "raffle", label: "Prize drawings" },
      { id: "all", label: "All" },
    ],
  };

  return { events, promotions, catalog, stores: DEMO_STORES };
}
