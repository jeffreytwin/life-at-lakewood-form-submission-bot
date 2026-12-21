import { beforeEach, describe, expect, it, vi } from "vitest";

type Item = { id: string; data: Record<string, unknown> };
const collections: Record<string, Item[]> = {};

vi.mock("@/lib/wix/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/wix/client")>();
  return {
    ...actual,
    // No schema to read: the default collections (Builders, HousesforSale-DynamicPages).
    getDataCollection: vi.fn(async () => null),
    // Wix's read: drafts only when asked for, a title filter of $eq or $contains, paging.
    queryItems: vi.fn(async (_site: string, collectionId: string, options: { filter?: { title?: { $eq?: string; $contains?: string } }; limit?: number; offset?: number; includeDrafts?: boolean } = {}) => {
      let items = (collections[collectionId] ?? []).filter((it) => options.includeDrafts || it.data._publishStatus !== "DRAFT");
      const title = options.filter?.title;
      if (title?.$eq != null) items = items.filter((it) => it.data.title === title.$eq);
      if (title?.$contains != null) items = items.filter((it) => String(it.data.title).includes(title.$contains!));
      const offset = options.offset ?? 0;
      return { items: items.slice(offset, offset + (options.limit ?? 100)), total: items.length };
    }),
  };
});

import { referenceIdOf, referencesFor, VILLAGE_PAGES, villagePageOf } from "@/lib/floorplans/wix-references";
import { SARASOTA_PROFILE } from "@/lib/villages/profiles";

describe("referenceIdOf: the Builders and villages items a row points at", () => {
  beforeEach(() => {
    collections.Builders = [
      { id: "pulte", data: { title: "Pulte Homes", _publishStatus: "PUBLISHED" } },
      { id: "richmond", data: { title: "Richmond American Homes", _publishStatus: "DRAFT" } },
    ];
    collections.Villages = [
      { id: "dwe", data: { title: "Del Webb Explore" } },
      { id: "dws", data: { title: "Del Webb Sunchase" } },
      { id: "nrr", data: { title: "North River Ranch" } },
    ];
  });

  it("finds a builder Parrish keeps as a draft (Richmond American Homes)", async () => {
    expect(await referenceIdOf("parrish", "Builders", "Richmond American Homes")).toBe("richmond");
  });

  it("takes a published item over a draft of the same name", async () => {
    collections.Builders.unshift({ id: "pulte-draft", data: { title: "Pulte Homes", _publishStatus: "DRAFT" } });
    expect(await referenceIdOf("parrish-2", "Builders", "Pulte Homes")).toBe("pulte");
  });

  it("files a community under the neighborhood its name begins with (Del Webb Explore)", async () => {
    expect(await referenceIdOf("parrish", "Villages", "Del Webb Explore North River Ranch")).toBe("dwe");
    expect(await referenceIdOf("parrish", "Villages", "North River Ranch")).toBe("nrr");
    expect(await referenceIdOf("parrish", "Villages", "Riversong")).toBeNull();
  });
});

describe("a community shown on another neighborhood's page (Jeff, 2026-09-28)", () => {
  beforeEach(() => {
    collections.Builders = [{ id: "westbay", data: { title: "Homes by WestBay" } }];
    collections["HousesforSale-DynamicPages"] = [
      { id: "crosswind", data: { title: "Crosswind" } },
      { id: "crosswind-point", data: { title: "Crosswind Point" } },
      { id: "crosswind-ranch", data: { title: "Crosswind Ranch" } },
      { id: "dwe", data: { title: "Del Webb Explore" } },
      { id: "nrr", data: { title: "North River Ranch" } },
    ];
  });

  it("knows Crosswind Point and Crosswind Ranch are shown on Crosswind's, and Del Webb Explore North River Ranch on Del Webb Explore's", () => {
    expect(villagePageOf("Crosswind Point")).toBe("Crosswind");
    expect(villagePageOf("crosswind ranch")).toBe("Crosswind");
    expect(villagePageOf("Del Webb Explore North River Ranch")).toBe("Del Webb Explore");
    expect(villagePageOf("North River Ranch")).toBeNull();
  });

  it("points their rows at that page, though a page is named like them", async () => {
    const site = { wix_site_id: "parrish-pages", wix_collection_id: "FloorPlansV2" };
    expect(await referencesFor(site, "Homes by WestBay", "Crosswind Point")).toEqual({ builderId: "westbay", villageId: "crosswind" });
    expect(await referencesFor(site, "Homes by WestBay", "Crosswind Ranch")).toEqual({ builderId: "westbay", villageId: "crosswind" });
    expect((await referencesFor(site, "Pulte Homes", "North River Ranch")).villageId).toBe("nrr");
  });
});

describe("Skye Ranch: one neighborhood page, three Taylor Morrison communities (Jeff, 2026-11-30)", () => {
  const COMMUNITIES = ["Esplanade at Skye Ranch", "Cassia at Skye Ranch", "The Towns at Skye Ranch"];

  beforeEach(() => {
    collections.Builders = [{ id: "taylor-morrison", data: { title: "Taylor Morrison" } }];
    // As the site has it: a "Skye Ranch" item and none named after the three.
    collections["HousesforSale-DynamicPages"] = [
      { id: "skye-ranch", data: { title: "Skye Ranch" } },
      { id: "grand-park", data: { title: "Grand Park" } },
      { id: "palmer-ranch", data: { title: "Esplanade on Palmer Ranch" } },
    ];
  });

  it("knows each of the three is shown on Skye Ranch's page, however the name is cased or spaced", () => {
    for (const community of COMMUNITIES) expect(villagePageOf(community)).toBe("Skye Ranch");
    expect(villagePageOf("ESPLANADE AT SKYE RANCH")).toBe("Skye Ranch");
    expect(villagePageOf(" the towns at  skye ranch ")).toBe("Skye Ranch");
    expect(VILLAGE_PAGES).toMatchObject(Object.fromEntries(COMMUNITIES.map((c) => [c, "Skye Ranch"])));
  });

  it("maps those three and nothing near them", () => {
    expect(villagePageOf("Skye Ranch")).toBeNull();
    expect(villagePageOf("Esplanade on Palmer Ranch")).toBeNull();
    expect(villagePageOf("Esplanade")).toBeNull();
    expect(villagePageOf("Cassia")).toBeNull();
    expect(villagePageOf("Towns at Skye Ranch")).toBeNull();
  });

  it("points their rows at Skye Ranch's page", async () => {
    const site = { wix_site_id: "sarasota-pages", wix_collection_id: "FloorPlansV2" };
    for (const community of COMMUNITIES) {
      expect(await referencesFor(site, "Taylor Morrison", community)).toEqual({ builderId: "taylor-morrison", villageId: "skye-ranch" });
    }
    expect((await referencesFor(site, "Taylor Morrison", "Grand Park")).villageId).toBe("grand-park");
  });

  it("finds no page for one of their names on its own, which is why they are set out", async () => {
    for (const community of COMMUNITIES) {
      expect(await referenceIdOf("sarasota-own-names", "HousesforSale-DynamicPages", community)).toBeNull();
    }
  });

  it("folds the same three into the Skye Ranch row of the village ranges", () => {
    const skye = Object.entries(VILLAGE_PAGES).filter(([, page]) => page === "Skye Ranch");
    expect(skye.map(([community]) => community).sort()).toEqual([...COMMUNITIES].sort());
    for (const [community, page] of skye) expect(SARASOTA_PROFILE.villageAliases[community]).toBe(page);
    // Sarasota's other alias is Tiburon's townhomes (below); nothing else is folded.
    expect(Object.keys(SARASOTA_PROFILE.villageAliases).sort()).toEqual([...COMMUNITIES, "The Towns at Tiburon"].sort());
  });
});

describe("Tiburon: one neighborhood page, Taylor Morrison's homes and its townhomes (2026-12-21)", () => {
  beforeEach(() => {
    collections.Builders = [{ id: "taylor-morrison", data: { title: "Taylor Morrison" } }];
    // As the site has it: a "Tiburon" item and none named after the townhomes.
    collections["HousesforSale-DynamicPages"] = [
      { id: "tiburon", data: { title: "Tiburon" } },
      { id: "skye-ranch", data: { title: "Skye Ranch" } },
    ];
  });

  it("knows the townhomes are shown on Tiburon's page, and maps nothing near them", () => {
    expect(villagePageOf("The Towns at Tiburon")).toBe("Tiburon");
    expect(villagePageOf(" the towns at  tiburon ")).toBe("Tiburon");
    expect(villagePageOf("Tiburon")).toBeNull();
    expect(villagePageOf("Towns at Tiburon")).toBeNull();
  });

  it("points both communities' rows at Tiburon's page", async () => {
    const site = { wix_site_id: "sarasota-tiburon", wix_collection_id: "FloorPlansV2" };
    expect(await referencesFor(site, "Taylor Morrison", "The Towns at Tiburon")).toEqual({ builderId: "taylor-morrison", villageId: "tiburon" });
    expect(await referencesFor(site, "Taylor Morrison", "Tiburon")).toEqual({ builderId: "taylor-morrison", villageId: "tiburon" });
  });

  it("finds no page for the townhomes' name on its own, which is why it is set out", async () => {
    expect(await referenceIdOf("sarasota-tiburon-own", "HousesforSale-DynamicPages", "The Towns at Tiburon")).toBeNull();
  });

  it("folds the townhomes into the Tiburon row of the village ranges", () => {
    expect(SARASOTA_PROFILE.villageAliases["The Towns at Tiburon"]).toBe("Tiburon");
  });
});
