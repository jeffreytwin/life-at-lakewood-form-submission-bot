import { beforeEach, describe, expect, it, vi } from "vitest";

// The taken changes of price on file, and what the lookup asked for.
let onFile: { old_value: string; status: string }[] = [];
let asked: { match?: Record<string, unknown>; statuses?: string[] } = {};
const chain: Record<string, unknown> = {};
chain.select = () => chain;
chain.limit = () => chain;
chain.match = (filter: Record<string, unknown>) => {
  asked.match = filter;
  return chain;
};
chain.in = (_column: string, statuses: string[]) => {
  asked.statuses = statuses;
  return chain;
};
chain.then = (done: (r: unknown) => unknown) =>
  done({
    data: onFile.filter((r) => r.old_value === asked.match?.old_value && (asked.statuses ?? []).includes(r.status)).map(() => ({ id: "c1" })),
    error: null,
  });
vi.mock("@/lib/supabase/client", () => ({ supabase: { from: () => chain } }));

const { priceHadBefore } = await import("@/lib/floorplans/sync");

const kelli = { siteId: "s", communityId: "palmera", builderId: "ici", planKey: "kelli" };

beforeEach(() => {
  onFile = [];
  asked = {};
});

// ICI Homes at Palmera (Jeff, 2026-12-17): Wellen Park's old copy of its
// listings wrote Kelli back to $880,900 from $910,900 at 2 am, three times.
describe("a price the plan had before goes to a person", () => {
  it("knows a price a taken change moved the plan off", async () => {
    onFile = [{ old_value: "$880,900", status: "synced" }];
    expect(await priceHadBefore({ ...kelli, newValue: "$880,900" })).toBe(true);
    expect(asked.match).toMatchObject({ plan_key: "kelli", change_type: "update", field_changed: "price", old_value: "$880,900" });
  });

  it("counts a change approved and not yet written", async () => {
    onFile = [{ old_value: "$880,900", status: "approved" }];
    expect(await priceHadBefore({ ...kelli, newValue: " $880,900 " })).toBe(true);
  });

  it("lets a price the plan never had go on its own", async () => {
    onFile = [{ old_value: "$880,900", status: "synced" }];
    expect(await priceHadBefore({ ...kelli, newValue: "$920,900" })).toBe(false);
  });

  it("does not count a change a person rejected, or one still waiting", async () => {
    onFile = [
      { old_value: "$880,900", status: "rejected" },
      { old_value: "$880,900", status: "pending" },
    ];
    expect(await priceHadBefore({ ...kelli, newValue: "$880,900" })).toBe(false);
  });

  it("has nothing to say of a price taken away", async () => {
    onFile = [{ old_value: "", status: "synced" }];
    expect(await priceHadBefore({ ...kelli, newValue: "" })).toBe(false);
    expect(await priceHadBefore({ ...kelli, newValue: null })).toBe(false);
  });
});
