// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { applyNoindex } from "./noindex";

const robots = () => document.head.querySelector('meta[name="robots"]')?.getAttribute("content");

describe("applyNoindex", () => {
  afterEach(() => {
    document.head.innerHTML = "";
  });

  it("leaves a robots tag that already says noindex exactly as it is", () => {
    document.head.innerHTML = '<meta name="robots" content="noindex,nofollow">';
    const undo = applyNoindex(document);
    expect(robots()).toBe("noindex,nofollow");
    undo();
    expect(robots()).toBe("noindex,nofollow");
  });

  it("sets noindex over an indexable tag and puts it back, or adds and removes its own", () => {
    document.head.innerHTML = '<meta name="robots" content="index,follow">';
    const undo = applyNoindex(document);
    expect(robots()).toBe("noindex");
    undo();
    expect(robots()).toBe("index,follow");

    document.head.innerHTML = "";
    const undoAdded = applyNoindex(document);
    expect(robots()).toBe("noindex");
    undoAdded();
    expect(robots()).toBeUndefined();
  });
});
