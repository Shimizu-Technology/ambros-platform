// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ContactDeskDirectory, DivisionDesks } from "./ContactDeskDirectory";
import { LeadershipRow } from "./LeadershipRow";
import {
  deskChannels,
  desksForCategory,
  mailtoHref,
  telHref,
  type PublicContactDesk,
} from "../lib/contactDesks";
import type { PublicLeadershipProfile } from "../lib/leadership";

// Synthetic desks. Numbers use the never-assigned 000 exchange (not real lines).
function desk(overrides: Partial<PublicContactDesk>): PublicContactDesk {
  return {
    id: 1,
    slug: "synthetic-desk",
    name: "Synthetic Desk",
    description: null,
    hours_text: null,
    branch: { slug: "guam-hq", name: "Synthetic Guam", territory_code: "GU" },
    brand_category_slugs: [],
    phone: null,
    whatsapp_e164: null,
    email: null,
    main_line_phone: null,
    display_contact_name: null,
    is_demo_placeholder: false,
    position: 0,
    ...overrides,
  };
}

const BEER = desk({
  id: 1,
  slug: "beer-wine",
  name: "Beer & Wine",
  brand_category_slugs: ["beer", "wine", "liquor"],
  phone: "+1 671 000 0101",
  whatsapp_e164: "+16710000101",
  hours_text: "Mon–Fri 8–5",
  is_demo_placeholder: true,
});
const JUICE = desk({
  id: 2,
  slug: "juice",
  name: "Juice & Non-Alcoholic",
  brand_category_slugs: ["non-alcoholic"],
  email: "juice@example.test",
});
const SAIPAN = desk({
  id: 3,
  slug: "marpac-general",
  name: "MarPac general desk",
  branch: { slug: "saipan-marpac", name: "Synthetic Saipan", territory_code: "MP" },
  main_line_phone: "+1 (670) 000-1974",
});

afterEach(cleanup);

describe("desk channels", () => {
  it("returns only the channels that are set, each as a working link", () => {
    expect(deskChannels(BEER).map((c) => [c.kind, c.href])).toEqual([
      ["phone", "tel:+16710000101"],
      ["whatsapp", "https://wa.me/16710000101"],
    ]);
    expect(deskChannels(JUICE).map((c) => c.href)).toEqual(["mailto:juice@example.test"]);
    expect(deskChannels(SAIPAN).map((c) => [c.kind, c.href])).toEqual([
      ["main_line", "tel:+16700001974"],
    ]);
    expect(deskChannels(desk({}))).toEqual([]);
  });

  it("drops malformed values instead of rendering a broken link", () => {
    const bad = desk({
      phone: "call us",
      whatsapp_e164: "671-000",
      email: "javascript:alert(1)",
      main_line_phone: "477-1826",
    });
    expect(deskChannels(bad)).toEqual([]);
  });

  it("links a branch main line stored in the local +1 style, and encodes the mailbox", () => {
    expect(telHref("(671) 000-1949")).toBe("tel:+16710001949");
    expect(telHref("1 671 000 1949")).toBe("tel:+16710001949");
    expect(telHref("+680 000 0108")).toBe("tel:+6800000108");
    expect(telHref("000-1949")).toBeNull();
    expect(mailtoHref("desk@example.test")).toBe("mailto:desk@example.test");
    expect(mailtoHref("sales#orders@example.test")).toBe("mailto:sales%23orders@example.test");
    expect(mailtoHref("a?b@example.test")).toBe("mailto:a%3Fb@example.test");
  });

  // The shared rules (@ambros/contact-links): an extension now dials through, and a + anywhere
  // but the start is not a phone number.
  it("dials a desk extension and refuses a misplaced +", () => {
    const withExt = desk({ phone: "+1 671 000 0202 ext. 12" });
    const call = deskChannels(withExt).find((channel) => channel.kind === "phone");
    expect(call?.href).toBe("tel:+16710000202;ext=12");
    expect(call?.value).toBe("+1 671 000 0202 ext. 12");
    expect(telHref("671+000-0202")).toBeNull();
  });

  it("matches desks to a division", () => {
    expect(desksForCategory([BEER, JUICE, SAIPAN], "wine").map((d) => d.slug)).toEqual([
      "beer-wine",
    ]);
    expect(desksForCategory([BEER, JUICE, SAIPAN], "tobacco")).toEqual([]);
  });
});

describe("ContactDeskDirectory", () => {
  it("shows a shared line once, with a request for each desk and a route for other questions", () => {
    const desks = [BEER, JUICE].map((entry) => ({ ...entry, main_line_phone: "(671) 000-0100" }));
    render(<ContactDeskDirectory state={{ status: "ok", desks }} />);
    expect(screen.getByRole("link", { name: /Main line/ }).textContent).toBe(
      "Main line (671) 000-0100",
    );
    expect(screen.getByText(/Ask for the Beer & Wine desk/)).toBeTruthy();
    expect(screen.getByText(/Ask for the Juice & Non-Alcoholic desk/)).toBeTruthy();
    expect(screen.getByText(/infant formula, jerky or tobacco/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Email Juice/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Call Beer/ })).toBeTruthy();
  });

  it("groups desks by island, links each set channel, labels demo numbers and stays text only", () => {
    render(<ContactDeskDirectory state={{ status: "ok", desks: [BEER, JUICE, SAIPAN] }} />);
    const directory = screen.getByTestId("contact-desk-directory");
    expect(
      within(directory)
        .getAllByRole("heading", { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(["Synthetic Guam 2 desks", "Synthetic Saipan 1 desk"]);

    // Compact: Guam starts open, every other island sits behind its own 44px disclosure.
    const guamToggle = screen.getByTestId("desk-group-toggle-guam-hq");
    const saipanToggle = screen.getByTestId("desk-group-toggle-saipan-marpac");
    expect(guamToggle.getAttribute("aria-expanded")).toBe("true");
    expect(saipanToggle.getAttribute("aria-expanded")).toBe("false");
    const saipanPanel = document.getElementById(saipanToggle.getAttribute("aria-controls")!)!;
    expect(saipanPanel.hidden).toBe(true);
    fireEvent.click(saipanToggle);
    expect(saipanToggle.getAttribute("aria-expanded")).toBe("true");
    expect(saipanPanel.hidden).toBe(false);
    expect(within(saipanPanel).getByRole("link", { name: /main line/i }).textContent).toBe(
      "Main line " + SAIPAN.main_line_phone,
    );

    const beer = screen.getByTestId("desk-beer-wine");
    // Spec v8 §4.0: no 21+ tag on any desk.
    expect(beer.querySelector(".tag21")).toBeNull();
    expect(beer.textContent).not.toContain("21+");
    expect(within(beer).getByTestId("desk-demo-beer-wine").textContent).toMatch(/demo number/i);
    expect(
      within(beer)
        .getByRole("link", { name: /Call Beer & Wine/ })
        .getAttribute("href"),
    ).toBe("tel:+16710000101");
    const wa = within(beer).getByRole("link", { name: /WhatsApp/ });
    expect(wa.getAttribute("href")).toBe("https://wa.me/16710000101");
    expect(wa.getAttribute("rel")).toContain("noopener");
    expect(within(beer).queryByRole("link", { name: /Email/ })).toBeNull();

    const juice = screen.getByTestId("desk-juice");
    expect(within(juice).queryByTestId("desk-demo-juice")).toBeNull();
    expect(within(juice).getAllByRole("link")).toHaveLength(1);

    expect(
      within(screen.getByTestId("desk-marpac-general")).getByRole("link").getAttribute("href"),
    ).toBe("tel:+16700001974");

    // Text only: no images anywhere.
    expect(directory.querySelectorAll("img")).toHaveLength(0);
  });

  it("shows a calm error with retry, a loading state, and nothing when there are no desks", () => {
    const { rerender } = render(
      <ContactDeskDirectory
        state={{ status: "error", desks: [], message: "Directory down." }}
        onRetry={() => {}}
      />,
    );
    expect(screen.getByTestId("desks-error").textContent).toContain("Directory down.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();

    rerender(<ContactDeskDirectory state={{ status: "loading", desks: [] }} />);
    expect(screen.getByTestId("desks-loading")).toBeTruthy();

    rerender(<ContactDeskDirectory state={{ status: "ok", desks: [] }} />);
    expect(screen.queryByTestId("contact-desk-directory")).toBeNull();
  });

  it("shows the matching desk for a division, and nothing for an unmatched one", () => {
    const { rerender } = render(
      <DivisionDesks
        desks={[BEER, JUICE]}
        categorySlugs={["beer", "wine"]}
        testId="division-desk"
      />,
    );
    const block = screen.getByTestId("division-desk");
    expect(within(block).getByTestId("desk-beer-wine")).toBeTruthy();
    expect(within(block).queryByTestId("desk-juice")).toBeNull();
    expect(block.querySelectorAll("img")).toHaveLength(0);

    rerender(
      <DivisionDesks
        desks={[BEER, JUICE]}
        categorySlugs={["specialty-other"]}
        testId="division-desk"
      />,
    );
    expect(screen.queryByTestId("division-desk")).toBeNull();
  });
});

describe("LeadershipRow", () => {
  const profiles: PublicLeadershipProfile[] = [
    {
      id: 1,
      slug: "leader-one",
      name: "Synthetic Leader One",
      title: "General Manager",
      generation_label: "Third generation",
      position: 1,
      photo: {
        id: 9,
        object_key: "poc-v1/synthetic/leader.jpg",
        url: "https://media.ambros-e2e.invalid/poc-v1/synthetic/leader.jpg",
        alt_text: "Synthetic portrait",
        license_status: "needs_rights",
        usage_scope: "archival_corporate",
      },
    },
    {
      id: 2,
      slug: "leader-two",
      name: "Synthetic Leader Two",
      title: "Branch Manager",
      generation_label: null,
      position: 2,
      photo: {
        id: 10,
        object_key: "poc-v1/synthetic/insecure.jpg",
        url: "http://insecure.invalid/leader.jpg",
        alt_text: "Insecure",
        license_status: "needs_rights",
        usage_scope: "archival_corporate",
      },
    },
  ];

  it("renders a ruled row of names and titles, with https portraits only", () => {
    render(<LeadershipRow initialProfiles={profiles} />);
    const row = screen.getByTestId("leadership-row");
    expect(within(row).getByText("Synthetic Leader One")).toBeTruthy();
    expect(within(row).getByText("Third generation")).toBeTruthy();
    const images = row.querySelectorAll("img");
    expect(images).toHaveLength(1);
    expect(images[0]!.getAttribute("alt")).toBe("Portrait of Synthetic Leader One");
  });

  it("renders nothing without profiles", () => {
    render(<LeadershipRow initialProfiles={[]} />);
    expect(screen.queryByTestId("leadership-row")).toBeNull();
  });
});
