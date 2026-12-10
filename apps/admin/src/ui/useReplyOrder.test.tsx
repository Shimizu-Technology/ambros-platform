// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { StaleReplyError, useReplyOrder } from "./useReplyOrder";

afterEach(cleanup);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}

describe("useReplyOrder", () => {
  it("two overlapping loads of one list on a first-in-first-out network: the older stops quietly", async () => {
    const { result } = renderHook(() => useReplyOrder());
    const first = deferred<string>();
    const second = deferred<string>();
    const fetch = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);

    const older = result.current.loadLatest("list", fetch);
    const newer = result.current.loadLatest("list", fetch);
    first.resolve("old rows");
    second.resolve("new rows");

    expect(await older).toBeNull();
    expect(await newer).toEqual({ ok: true, value: "new rows" });
    // Two requests, not six: the older load neither retried nor reported an error.
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("a narrower load during a full load doesn't stop the full load: it reads again and finishes", async () => {
    const { result } = renderHook(() => useReplyOrder());
    const fullFirst = deferred<string>();
    const fetchAll = vi
      .fn()
      .mockImplementationOnce(() => fullFirst.promise)
      .mockResolvedValue("everything, read again");
    const fetchList = vi.fn().mockResolvedValue("one list");

    const full = result.current.loadLatest("*", fetchAll);
    const narrow = result.current.loadLatest("list", fetchList);
    expect(await narrow).toEqual({ ok: true, value: "one list" });
    fullFirst.resolve("everything, first read");

    // Not null: the full load still owns its loading state, so it must finish.
    expect(await full).toEqual({ ok: true, value: "everything, read again" });
    expect(fetchAll).toHaveBeenCalledTimes(2);
  });

  it("when the older load stops quietly and the newer one fails, the failure still comes through", async () => {
    const { result } = renderHook(() => useReplyOrder());
    const older = deferred<string>();
    const offline = new TypeError("offline");
    const fetch = vi
      .fn()
      .mockImplementationOnce(() => older.promise)
      .mockImplementationOnce(() => Promise.reject(offline));

    const first = result.current.loadLatest("list", fetch);
    const second = result.current.refreshLatest("list", fetch, vi.fn());
    await expect(second).rejects.toBe(offline);
    older.resolve("old rows");
    expect(await first).toBeNull();
  });

  it("a load overtaken by a write fetches again, and gives up after three tries", async () => {
    const { result } = renderHook(() => useReplyOrder());
    const fetch = vi.fn(async () => {
      // Every read is overtaken by a write that starts while it is out.
      result.current.begin("write");
      return "rows";
    });
    const outcome = await result.current.loadLatest("list", fetch);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(outcome).toEqual({ ok: false, error: expect.any(StaleReplyError) });
  });

  it("a load overtaken once by a write succeeds on its next read", async () => {
    const { result } = renderHook(() => useReplyOrder());
    let calls = 0;
    const fetch = vi.fn(async () => {
      calls += 1;
      if (calls === 1) result.current.begin("write");
      return `read ${calls}`;
    });
    expect(await result.current.loadLatest("list", fetch)).toEqual({ ok: true, value: "read 2" });
  });

  it("after the screen unmounts, a load neither applies nor retries", async () => {
    const { result, unmount } = renderHook(() => useReplyOrder());
    const reply = deferred<string>();
    const fetch = vi.fn(() => reply.promise);
    const apply = vi.fn();
    const refreshing = result.current.refreshLatest("list", fetch, apply);
    unmount();
    reply.resolve("rows");
    await refreshing;
    expect(apply).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("refreshLatest throws the fetch error, so the list can say the reload failed", async () => {
    const { result } = renderHook(() => useReplyOrder());
    const offline = new TypeError("offline");
    await expect(
      result.current.refreshLatest("list", () => Promise.reject(offline), vi.fn()),
    ).rejects.toBe(offline);
  });

  it("a move reply survives a later write or reload, but not a later move of the same list", () => {
    const { result } = renderHook(() => useReplyOrder());
    const { begin, isCurrent } = result.current;

    const move = begin("order");
    begin("write");
    expect(isCurrent(move)).toBe(true);
    begin("order", "island:9");
    expect(isCurrent(move)).toBe(true);
    begin("order");
    expect(isCurrent(move)).toBe(false);

    const islandMove = begin("order", "island:1");
    begin("load", "*");
    begin("load", "island:1");
    expect(isCurrent(islandMove)).toBe(true);
  });
});
