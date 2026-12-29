import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Where the War Room's income is read from (Jeff, 2026-12-29): the
 * Commission Check Schedule's closings and no other report's. A stand-in
 * for the database that says which tables were read.
 */
const db = vi.hoisted(() => ({
  read: [] as string[],
  closings: [] as Record<string, unknown>[],
  sync: null as { synced_at: string | null; row_count: number | null; error: string | null } | null,
  fail: null as string | null,
}));

vi.mock("@/lib/supabase/client", () => {
  const query = (table: string) => {
    db.read.push(table);
    const rows = table === "wr_closings" ? db.closings : [];
    const result = () => (db.fail === table ? { data: null, error: { message: `${table} is unreachable` } } : { data: rows, error: null });
    const q: Record<string, unknown> = {};
    for (const step of ["select", "or", "eq", "in", "gte", "lte", "order", "not"]) q[step] = () => q;
    q.range = async () => result();
    q.maybeSingle = async () => (db.fail === table ? { data: null, error: { message: `${table} is unreachable` } } : { data: table === "wr_syncs" ? db.sync : null, error: null });
    return q;
  };
  return { supabase: { from: query } };
});

import { listClosings, listMonthClosings } from "@/lib/war-room/store";

const closing = (id: string, estimated: string | null, closingDate: string | null, commission: number, stage = "Escrow") => ({
  salesforce_opportunity_id: id,
  opportunity_name: `Opportunity ${id}`,
  account_name: `Client ${id}`,
  owner_name: "Ada Park",
  lead_source: "Life At Lakewood",
  stage,
  estimated_close_date: estimated,
  closing_date: closingDate,
  offering_amount: null,
  revenue: null,
  owner_commission: commission,
  agent_commission: null,
});

beforeEach(() => {
  db.read = [];
  db.fail = null;
  db.sync = { synced_at: "2026-12-29T18:05:00Z", row_count: 3, error: null };
  db.closings = [closing("006A", "2026-01-14", "2026-01-14", 9000, "Closed - Won"), closing("006B", "2026-12-30", null, 6000), closing("006C", "2027-02-10", null, 8000)];
});

describe("the closings income is read from", () => {
  it("are the Commission Check Schedule's, this year's and next year's, and the booked contracts are never read for them", async () => {
    const closings = await listClosings("2026-01-01", "2027-12-31");
    expect(closings?.map((c) => [c.estimatedCloseDate, c.ownerCommission, c.stage])).toEqual([
      ["2026-01-14", 9000, "Closed - Won"],
      ["2026-12-30", 6000, "Escrow"],
      ["2027-02-10", 8000, "Escrow"],
    ]);
    expect(db.read).not.toContain("wr_contracts");
    expect(db.read.sort()).toEqual(["wr_closings", "wr_syncs"]);
  });

  it("are not known until the schedule has come through once, which is not the same as none", async () => {
    db.sync = null;
    db.closings = [];
    expect(await listClosings("2026-01-01", "2027-12-31")).toBeNull();
    db.sync = { synced_at: null, row_count: null, error: "The report is missing: Commission to Business Owner" };
    expect(await listClosings("2026-01-01", "2027-12-31")).toBeNull();
    // Come through with nothing in it: none.
    db.sync = { synced_at: "2027-01-02T10:19:00Z", row_count: 0, error: null };
    expect(await listClosings("2026-01-01", "2027-12-31")).toEqual([]);
  });

  it("says so when the schedule's closings can't be read, with nothing else put in their place", async () => {
    db.fail = "wr_closings";
    await expect(listClosings("2026-01-01", "2027-12-31")).rejects.toMatchObject({ message: "wr_closings is unreachable" });
    expect(db.read).not.toContain("wr_contracts");
  });

  it("lists a month's closings from the schedule alone, soonest first", async () => {
    const listed = await listMonthClosings(["2026-12", "2027-02"]);
    expect(listed.map((c) => [c.id, c.estimatedCloseDate, c.postSplit, c.client])).toEqual([
      ["006B", "2026-12-30", 6000, "Client 006B"],
      ["006C", "2027-02-10", 8000, "Client 006C"],
    ]);
    expect(db.read).toEqual(["wr_closings"]);
    expect(await listMonthClosings([])).toEqual([]);
  });
});
