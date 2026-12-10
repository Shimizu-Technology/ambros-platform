// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { OpenOnSite } from "./OpenOnSite";
import { ScreenHeader } from "./ScreenHeader";

const BASES = { ambros: "https://ambros.example.test", current: null };

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("OpenOnSite", () => {
  it("opens the public page in a new tab, safely, with plain words", () => {
    render(
      <OpenOnSite
        page={{ site: "ambros", path: "/brands/island-water" }}
        name="Island Water"
        bases={BASES}
      />,
    );
    const link = screen.getByRole("link", { name: /^See it on the website/ });
    expect(link.getAttribute("href")).toBe("https://ambros.example.test/brands/island-water");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.textContent).toContain("Island Water");
    expect(link.textContent).toContain("opens in a new tab");
    expect(link.className).toContain("min-h-11");
  });

  it("shows nothing when that site's address isn't set", () => {
    const { container } = render(
      <OpenOnSite page={{ site: "current", path: "/events" }} bases={BASES} />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("shows nothing for a record the public can't see", () => {
    const { container } = render(<OpenOnSite page={null} bases={BASES} />);
    expect(container.innerHTML).toBe("");
  });

  it("reads the site address from the build settings", () => {
    vi.stubEnv("VITE_AMBROS_SITE_URL", "https://ambros.example.test/");
    render(<ScreenHeader section="brands" />);
    expect(screen.getByRole("link", { name: /^See it on the website/ }).getAttribute("href")).toBe(
      "https://ambros.example.test/brands",
    );
  });

  it("leaves the header link out when the address isn't set, and on screens with no public page", () => {
    vi.stubEnv("VITE_AMBROS_SITE_URL", "");
    render(<ScreenHeader section="brands" />);
    expect(screen.queryByRole("link", { name: /See it on the website/ })).toBeNull();
    cleanup();

    vi.stubEnv("VITE_AMBROS_SITE_URL", "https://ambros.example.test");
    render(<ScreenHeader section="inquiries" />);
    expect(screen.queryByRole("link", { name: /See it on the website/ })).toBeNull();
  });
});
