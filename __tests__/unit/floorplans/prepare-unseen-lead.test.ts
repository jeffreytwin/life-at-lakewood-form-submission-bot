import { beforeEach, describe, expect, it, vi } from "vitest";

// Neal's 6246 Dry Tortugas Drive at Grand Park (Jeff, 2026-12-02): the home's
// page leads with the home's own elevation, which nobody had looked at, and
// follows it with the plan's stock renderings, looked at in October for
// another home. The stock rendering seen to be the front took the lead.
const at = (name: string) => `https://cdn.example.com/neal/${name}.jpg`;
const own = at("vision-3-33-2962-elevation-c1");
const stock = at("vision-33-2956-elevation-i2");
const left = at("vision-33-2956-elevation-c1");
const right = at("vision-33-2956-elevation-i1");
const rooms: Record<string, string> = { [stock]: "front", [left]: "exterior", [right]: "exterior" };

// What fp_photo_rooms remembers; nothing else is read here.
vi.mock("@/lib/supabase/client", () => {
  const query = (table: string) => {
    let urls: string[] = [];
    const chain: Record<string, unknown> = {};
    for (const step of ["select", "eq", "match", "is", "order", "limit"]) chain[step] = () => chain;
    chain.in = (_column: string, values: string[]) => {
      urls = values;
      return chain;
    };
    chain.maybeSingle = async () => ({ data: null, error: null });
    chain.then = (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
      resolve({
        data: table === "fp_photo_rooms" ? urls.filter((u) => rooms[u]).map((u) => ({ source_url: u, room: rooms[u] })) : [],
        error: null,
      });
    return chain;
  };
  return { supabase: { from: (table: string) => query(table) } };
});

// The look itself: what Claude says of the pictures it is shown.
const { look } = vi.hoisted(() => ({ look: vi.fn<(urls: string[]) => Promise<Map<string, string | null>>>(async () => new Map()) }));
vi.mock("@/lib/floorplans/photo-rooms", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/floorplans/photo-rooms")>();
  return { ...actual, labelPhotos: (urls: string[]) => look(urls) };
});

import { fieldChanges, type CanonicalRecord } from "@/lib/floorplans/diff";
import { preparePlans } from "@/lib/floorplans/sync";
import type { NormalizedPlan } from "@/lib/floorplans/types";

const scope = { site: { id: "site" }, community: { id: "community", name: "Grand Park" }, builder: { id: "builder", name: "Neal Communities" } };

const home = (galleryImages: string[]): NormalizedPlan => ({
  planKey: "6246-dry-tortugas-drive",
  name: "6246 Dry Tortugas Drive",
  price: 700000,
  priceDisplay: "$700,000",
  beds: "3",
  baths: "3",
  sqft: 2962,
  garages: "3 car",
  homeType: "Single Family Home",
  quickMoveIn: true,
  comingSoon: false,
  sourceUrl: "https://nealcommunities.com/new-homes/grand-park/vision/6246-dry-tortugas-drive-vision-2-676/",
  galleryImages,
  blueprintImages: [],
});

const run = async (plans: NormalizedPlan[], known = new Map<string, Partial<NormalizedPlan> | null>()) =>
  preparePlans(plans, scope, { rewordDescriptions: false, known, lookAtLeads: true });

describe("a home's own lead picture nobody has looked at, beside a picture seen to be the front", () => {
  beforeEach(() => look.mockClear());

  it("is looked at by the run, and leads when it shows the front", async () => {
    look.mockResolvedValueOnce(new Map([[own, "front"]]));
    const [read] = await run([home([own, stock, left, right])]);
    expect(look).toHaveBeenCalledTimes(1);
    expect(look).toHaveBeenCalledWith([own]);
    expect(read.galleryImages).toEqual([own, stock, left, right]);
  });

  it("gives way when the look says it is not the front, or the look fails", async () => {
    look.mockResolvedValueOnce(new Map([[own, "other"]]));
    expect((await run([home([own, stock, left, right])]))[0].galleryImages[0]).toBe(stock);
    // A request that failed says nothing about the picture (labelPhotos leaves it out).
    look.mockResolvedValueOnce(new Map());
    expect((await run([home([own, stock, left, right])]))[0].galleryImages[0]).toBe(stock);
  });

  it("is not looked at unless the caller asks: the connection check writes nothing", async () => {
    const [read] = await preparePlans([home([own, stock, left, right])], scope, { rewordDescriptions: false, known: new Map() });
    expect(look).not.toHaveBeenCalled();
    expect(read.galleryImages[0]).toBe(stock);
  });

  it("costs no look where the lead was seen already, and none past the run's time", async () => {
    await run([home([stock, own, left, right])]);
    expect(look).not.toHaveBeenCalled();
    await preparePlans([home([own, stock, left, right])], scope, { rewordDescriptions: false, known: new Map(), lookAtLeads: true, deadline: Date.now() - 1 });
    expect(look).not.toHaveBeenCalled();
  });

  it("leaves a home the site already shows as it is: the record's lead keeps the lead (eight homes, 2026-10-14)", async () => {
    const live = { ...home([stock, own, left, right]) };
    // Its page's lead is looked at all the same, once, and seen to be the front...
    look.mockResolvedValueOnce(new Map([[own, "front"]]));
    const [read] = await run([home([own, stock, left, right])], new Map([[live.planKey, live]]));
    expect(look).toHaveBeenCalledWith([own]);
    // ...and no change is proposed to a row nothing changed on.
    expect(read.galleryImages).toEqual(live.galleryImages);
    expect(fieldChanges(live as CanonicalRecord, read).map((c) => c.label)).not.toContain("photos");
  });
});
