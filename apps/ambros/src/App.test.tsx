import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { App } from "./App";

describe("apps/ambros shell", () => {
  it("renders the Ambros Inc. heading", () => {
    const html = renderToStaticMarkup(<App />);
    expect(html).toContain("Ambros Inc.");
    expect(html).toContain("Generations Serving Oceania.");
  });
});
