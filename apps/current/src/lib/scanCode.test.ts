import { afterEach, describe, expect, it, vi } from "vitest";
import { captureScanCodeFromUrl, setPendingScanCode, takePendingScanCode } from "./scanCode";

afterEach(() => setPendingScanCode(null));

const CODE = "7K2M9QXR4HTW3N8DPZ6V1BC5JE0A";

describe("captureScanCodeFromUrl", () => {
  it("takes the code from /scan#code= and strips it from the address bar", () => {
    const history = { replaceState: vi.fn() };
    expect(captureScanCodeFromUrl({ pathname: "/scan", hash: `#code=${CODE}` }, history)).toBe(
      CODE,
    );
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/scan");
    expect(takePendingScanCode()).toBe(CODE);
    expect(takePendingScanCode()).toBeNull();
  });

  it("treats /scan/ like /scan", () => {
    const history = { replaceState: vi.fn() };
    expect(captureScanCodeFromUrl({ pathname: "/scan/", hash: `#code=${CODE}` }, history)).toBe(
      CODE,
    );
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/scan");
  });

  it("takes the code from an in-app /s/:code path", () => {
    const history = { replaceState: vi.fn() };
    expect(captureScanCodeFromUrl({ pathname: `/s/${CODE}`, hash: "" }, history)).toBe(CODE);
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/scan");
  });

  it("leaves every other URL alone", () => {
    const history = { replaceState: vi.fn() };
    expect(captureScanCodeFromUrl({ pathname: "/scan", hash: "" }, history)).toBeNull();
    expect(captureScanCodeFromUrl({ pathname: "/events", hash: "#code=X" }, history)).toBeNull();
    expect(history.replaceState).not.toHaveBeenCalled();
  });

  it("strips an empty #code= too, without keeping anything", () => {
    const history = { replaceState: vi.fn() };
    expect(captureScanCodeFromUrl({ pathname: "/scan", hash: "#code=" }, history)).toBeNull();
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/scan");
  });
});
