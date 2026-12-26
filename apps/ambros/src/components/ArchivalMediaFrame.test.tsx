// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ArchivalMediaFrame, inferMediaFraming } from "./ArchivalMediaFrame";

afterEach(cleanup);

it.each(["marpac-logo.png", "shimbros-logo.png", "sopac-logo.png"])(
  "applies the island logo size limit to %s",
  (file) => {
    const objectKey = `archive/${file}`;
    expect(inferMediaFraming(objectKey)).toMatchObject({
      presentation: "mark_light",
      islandLogo: true,
    });
    render(<ArchivalMediaFrame objectKey={objectKey} url="/image.png" alt="Island crest" />);
    expect(
      screen.getByRole("img", { name: "Island crest" }).classList.contains("island-logo"),
    ).toBe(true);
  },
);
