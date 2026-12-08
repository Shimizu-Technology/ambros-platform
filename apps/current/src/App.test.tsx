import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { App } from "./App";

describe("apps/current shell", () => {
  it("renders the Current GUAM heading and 21+ notice", () => {
    const html = renderToStaticMarkup(<App />);
    expect(html).toContain("Current GUAM");
    expect(html).toContain("21+");
  });
});
