import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const contract = (id: string, month: string, agent: string | null, postSplit: number) => ({
  id,
  month,
  client: `Client ${id}`,
  opportunity: `Opportunity ${id}`,
  agent,
  site: "Life At Lakewood",
  stage: "Escrow",
  closingDate: null,
  dealSize: 640000,
  preSplit: postSplit * 2,
  postSplit,
  agentCommission: postSplit,
});

const state = vi.hoisted(() => ({ asked: [] as string[][], closingsAsked: [] as string[][], fail: false }));

vi.mock("@/lib/war-room/store", () => ({
  listOpenClosings: vi.fn(async (months: string[]) => {
    state.closingsAsked.push(months);
    if (state.fail) throw new Error("relation wr_contracts does not exist");
    return [{ ...contract("006X", "2026-10", "Ada Park", 4200), closingDate: "2026-12-23" }];
  }),
  listMonthContracts: vi.fn(async (months: string[]) => {
    state.asked.push(months);
    if (state.fail) throw new Error("relation wr_contracts does not exist");
    return [
      contract("006A", "2026-11", "Ada Park", 9600),
      contract("006B", "2026-11", "Ben Ortiz", 7000),
      contract("006C", "2026-10", "ada  park", 5000),
      contract("006D", "2026-10", null, 4000),
    ].filter((c) => months.includes(c.month));
  }),
}));

import { GET } from "@/app/api/internal/war-room/contracts/route";

const get = (query: string) => GET(new NextRequest(`http://localhost/api/internal/war-room/contracts${query}`));
const ids = async (res: Response) => ((await res.json()).contracts as { id: string }[]).map((c) => c.id);

beforeEach(() => {
  state.asked = [];
  state.closingsAsked = [];
  state.fail = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/internal/war-room/contracts", () => {
  it("gives the contracts booked in the month asked for, everyone's", async () => {
    const res = await get("?month=2026-11");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.month).toBe("2026-11");
    expect(body.contracts.map((c: { id: string }) => c.id)).toEqual(["006A", "006B"]);
    expect(body.contracts[0]).toEqual(contract("006A", "2026-11", "Ada Park", 9600));
    expect(state.asked).toEqual([["2026-11"]]);
    // A month with nothing booked is an empty list, not an error.
    expect(await (await get("?month=2026-02")).json()).toEqual({ month: "2026-02", contracts: [] });
  });

  it("gives one salesperson's contracts over several months, however their name is spaced or cased", async () => {
    const res = await get("?months=2026-10,2026-11&agent=Ada%20Park");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ months: ["2026-10", "2026-11"], agent: "Ada Park" });
    expect(body.contracts.map((c: { id: string }) => c.id)).toEqual(["006A", "006C"]);
    expect(state.asked).toEqual([["2026-10", "2026-11"]]);
    // Only the months asked for.
    expect(await ids(await get("?months=2026-11&agent=ADA%20PARK"))).toEqual(["006A"]);
    // The contracts Salesforce names no one on go by "Not set", as on the table.
    expect(await ids(await get("?months=2026-10,2026-11&agent=Not%20set"))).toEqual(["006D"]);
    // Someone with none.
    expect(await ids(await get("?months=2026-10,2026-11&agent=Cy%20Lane"))).toEqual([]);
    // Several months without a name: everyone's.
    expect(await ids(await get("?months=2026-10,2026-11"))).toEqual(["006A", "006B", "006C", "006D"]);
  });

  it("refuses anything that isn't a month, too many months, and no name where one is asked for, without reading", async () => {
    const tooMany = Array.from({ length: 25 }, (_, i) => `20${String(10 + i)}-01`).join(",");
    for (const query of [
      "",
      "?month=2026",
      "?month=2026-13",
      "?month=2026-00",
      "?month=2026-1",
      "?month=nov",
      "?month=2026-11-01",
      "?months=",
      "?months=2026-11,nov",
      `?months=${tooMany}`,
      "?months=2026-11&agent=",
      "?months=2026-11&agent=%20",
    ]) {
      expect((await get(query)).status).toBe(400);
    }
    expect(state.asked).toEqual([]);
  });

  it("gives the unclosed closings of the months asked for, with today's date to tell the lapsed ones by", async () => {
    const res = await get("?closing=2026-12,2027-01");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.closing).toEqual(["2026-12", "2027-01"]);
    expect(body.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body.contracts).toEqual([{ ...contract("006X", "2026-10", "Ada Park", 4200), closingDate: "2026-12-23" }]);
    expect(state.closingsAsked).toEqual([["2026-12", "2027-01"]]);
    // It is its own question: the contracts booked in a month are not read for it.
    expect(state.asked).toEqual([]);
    for (const query of ["?closing=", "?closing=2026", "?closing=2026-13", "?closing=2026-12,dec"]) {
      expect((await get(query)).status).toBe(400);
    }
    state.fail = true;
    const failed = await get("?closing=2026-12");
    expect(failed.status).toBe(500);
    expect((await failed.json()).error).toContain("wr_contracts");
  });

  it("says so when the contracts can't be read", async () => {
    state.fail = true;
    const res = await get("?month=2026-11");
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("wr_contracts");
  });
});
