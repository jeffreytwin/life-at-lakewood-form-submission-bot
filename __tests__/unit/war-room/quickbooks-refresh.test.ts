import { describe, it, expect, vi, beforeEach } from "vitest";
import { quickbooksRefreshConfigured, requestQuickbooksRefresh } from "@/lib/war-room/quickbooks-refresh";

const HOOK = "https://hooks.example.test/catch/1/quickbooks/";

beforeEach(() => {
  delete process.env.ZAPIER_QUICKBOOKS_REFRESH_HOOK;
});

describe("asking for QuickBooks' expenses now", () => {
  it("asks for nothing until the Zap's hook address is set", async () => {
    const fetchImpl = vi.fn();
    expect(quickbooksRefreshConfigured()).toBe(false);
    expect(await requestQuickbooksRefresh({ fetchImpl: fetchImpl as unknown as typeof fetch })).toEqual({ configured: false, requested: false, error: null });
    process.env.ZAPIER_QUICKBOOKS_REFRESH_HOOK = "   ";
    expect(quickbooksRefreshConfigured()).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts to the Zap's hook, and says it was taken", async () => {
    process.env.ZAPIER_QUICKBOOKS_REFRESH_HOOK = ` ${HOOK} `;
    expect(quickbooksRefreshConfigured()).toBe(true);
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    expect(await requestQuickbooksRefresh({ fetchImpl: fetchImpl as unknown as typeof fetch })).toEqual({ configured: true, requested: true, error: null });
    const [url, init] = (fetchImpl.mock.calls as unknown as [string, RequestInit][])[0];
    expect(url).toBe(HOOK);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ requested_by: "war-room-refresh" });
  });

  it("says why when the Zap refuses or can't be reached, without throwing", async () => {
    const refused = vi.fn(async () => new Response("nope", { status: 500 }));
    expect(await requestQuickbooksRefresh({ hook: HOOK, fetchImpl: refused as unknown as typeof fetch })).toEqual({
      configured: true,
      requested: false,
      error: "The QuickBooks Zap answered 500",
    });
    const down = vi.fn(async () => {
      throw new Error("fetch failed");
    });
    expect(await requestQuickbooksRefresh({ hook: HOOK, fetchImpl: down as unknown as typeof fetch })).toEqual({ configured: true, requested: false, error: "fetch failed" });
  });
});
