import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({ asked: [] as string[], fail: false }));

vi.mock("@/lib/war-room/store", () => ({
  listMonthContracts: vi.fn(async (month: string) => {
    state.asked.push(month);
    if (state.fail) throw new Error("relation wr_contracts does not exist");
    return month === "2026-11"
      ? [{ id: "006A", client: "Rosa Field", opportunity: "Field - Lot 12", agent: "Ada Park", site: "Life At Lakewood", stage: "Escrow", closingDate: null, dealSize: 640000, preSplit: 19200, postSplit: 9600 }]
      : [];
  }),
}));

import { GET } from "@/app/api/internal/war-room/contracts/route";

const get = (query: string) => GET(new NextRequest(`http://localhost/api/internal/war-room/contracts${query}`));

beforeEach(() => {
  state.asked = [];
  state.fail = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/internal/war-room/contracts", () => {
  it("gives the contracts booked in the month asked for", async () => {
    const res = await get("?month=2026-11");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      month: "2026-11",
      contracts: [
        { id: "006A", client: "Rosa Field", opportunity: "Field - Lot 12", agent: "Ada Park", site: "Life At Lakewood", stage: "Escrow", closingDate: null, dealSize: 640000, preSplit: 19200, postSplit: 9600 },
      ],
    });
    // A month with nothing booked is an empty list, not an error.
    expect(await (await get("?month=2026-02")).json()).toEqual({ month: "2026-02", contracts: [] });
  });

  it("refuses anything that isn't a month, without reading", async () => {
    for (const query of ["", "?month=2026", "?month=2026-13", "?month=2026-00", "?month=2026-1", "?month=nov", "?month=2026-11-01"]) {
      expect((await get(query)).status).toBe(400);
    }
    expect(state.asked).toEqual([]);
  });

  it("says so when the contracts can't be read", async () => {
    state.fail = true;
    const res = await get("?month=2026-11");
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("wr_contracts");
  });
});
