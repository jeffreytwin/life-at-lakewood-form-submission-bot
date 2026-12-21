import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  cleanSubdivision,
  DISMISS_QUIET_DAYS,
  groupHomes,
  isQuiet,
  lakewoodRanchHomes,
  MIN_MLS_HOMES,
  mlsHomes,
  pageKeys,
  placeKey,
  SITE_SOURCES,
  titleCase,
  wellenParkHomes,
} from "@/lib/community-alerts/new-neighborhoods";
import type { VillageWithTerms } from "@/lib/listings/types";

describe("placeKey", () => {
  it("reads Wellen Park's home-finder names as the engines' names", () => {
    expect(placeKey("esplanade")).toBe(placeKey("Esplanade at Wellen Park"));
    expect(placeKey("wellen-park-golf-country-club")).toBe(placeKey("Wellen Park Country Club"));
    expect(placeKey("boca-royale")).toBe(placeKey("Boca Royale"));
  });

  it("reads Lakewood Ranch's village names as the engines' names", () => {
    expect(placeKey("Waterside – Wild Blue")).toBe(placeKey("Waterside - Wild Blue"));
  });

  it("keeps a different neighborhood different", () => {
    expect(placeKey("Star Farms East")).not.toBe(placeKey("Star Farms"));
    expect(placeKey("Waterbury Park")).not.toBe(placeKey("Waterbury"));
  });

  it("is empty for a name that is only the place", () => {
    expect(placeKey("WELLEN PARK")).toBe("");
    expect(placeKey("Lakewood Ranch")).toBe("");
  });

  it("keeps Sarasota in a name, the fifth site notwithstanding", () => {
    // The keys are stored on alerts, the ignore list and the watch list. Wellen Park's
    // Sarasota National has had its key since before there was a Sarasota site.
    expect(placeKey("Sarasota National")).toContain("sarasota");
    expect(placeKey("Sarasota National")).not.toBe(placeKey("National"));
    expect(placeKey("SARASOTA")).not.toBe("");
    expect(placeKey("Artistry Sarasota")).not.toBe(placeKey("Artistry"));
  });
});

describe("pageKeys: the neighborhoods a site has a page for", () => {
  const sarasota = [
    { name: "Skye Ranch", wix_slug: "skye-ranch" },
    { name: "Grand Park", wix_slug: "grand-park" },
  ];

  it("counts a village by its name and by its page's slug", () => {
    const pages = pageKeys([{ name: "Crosswind", wix_slug: "crosswind-point" }]);
    expect(pages.has(placeKey("Crosswind"))).toBe(true);
    expect(pages.has(placeKey("Crosswind Point"))).toBe(true);
  });

  it("counts Taylor Morrison's three Skye Ranch communities as on Skye Ranch's page (Jeff, 2026-11-30)", () => {
    const pages = pageKeys(sarasota);
    for (const community of ["Esplanade at Skye Ranch", "Cassia at Skye Ranch", "The Towns at Skye Ranch"]) {
      expect(pages.has(placeKey(community))).toBe(true);
      // The floor plans are grouped under the community's own name: that group is not a new neighborhood.
      expect(pages.has(groupHomes([{ neighborhood: community, builder: "Taylor Morrison", price: 500_000 }])[0].key)).toBe(true);
    }
  });

  it("counts The Towns at Tiburon as on Tiburon's page (2026-12-21)", () => {
    const pages = pageKeys([...sarasota, { name: "Tiburon", wix_slug: "tiburon" }]);
    expect(pages.has(placeKey("The Towns at Tiburon"))).toBe(true);
    expect(pages.has(groupHomes([{ neighborhood: "The Towns at Tiburon", builder: "Taylor Morrison", price: 274_079 }])[0].key)).toBe(true);
    // Not on a site without Tiburon's page.
    expect(pageKeys(sarasota).has(placeKey("The Towns at Tiburon"))).toBe(false);
  });

  it("does not count a community whose page the site lacks, or another community at the same place", () => {
    expect(pageKeys([{ name: "Grand Park", wix_slug: "grand-park" }]).has(placeKey("Cassia at Skye Ranch"))).toBe(false);
    const pages = pageKeys(sarasota);
    expect(pages.has(placeKey("Lakehouse Cove at Skye Ranch"))).toBe(false);
    expect(pages.has(placeKey("Crosswind Ranch"))).toBe(false);
  });

  it("counts Parrish's Crosswind Ranch and Del Webb Explore North River Ranch where their pages are", () => {
    const pages = pageKeys([{ name: "Crosswind", wix_slug: "crosswind-point" }, { name: "Del Webb Explore", wix_slug: null }]);
    expect(pages.has(placeKey("Crosswind Ranch"))).toBe(true);
    expect(pages.has(placeKey("Del Webb Explore North River Ranch"))).toBe(true);
    expect(pages.has(placeKey("North River Ranch"))).toBe(false);
  });
});

describe("where each site's new neighborhoods are read", () => {
  it("reads Sarasota from the MLS, as Parrish, and the two master-planned communities from their home finders", () => {
    expect(SITE_SOURCES).toEqual({
      "lifeatlakewood.com": "lakewoodranch",
      "lifeinwellenpark.com": "wellenpark",
      "lifeatparrish.com": "mls",
      "lifeatsarasota.com": "mls",
    });
  });
});

describe("cleanSubdivision", () => {
  it("drops the county's code, the note and the phase", () => {
    expect(cleanSubdivision("3458 - STRAND AT CEDAR GROVE")).toBe("STRAND AT CEDAR GROVE");
    expect(cleanSubdivision("4556; REAGAN LANDING --- PRELIM")).toBe("REAGAN LANDING");
    expect(cleanSubdivision("SEAFLOWER PH I SUBPH IA AND IB-1 PB82/60")).toBe("SEAFLOWER");
    expect(cleanSubdivision("GRAND PARK PHASE 2")).toBe("GRAND PARK");
    expect(cleanSubdivision("WATERCOLOR PLACE I")).toBe("WATERCOLOR PLACE");
  });

  it("leaves a plain name alone", () => {
    expect(cleanSubdivision("RIVER PRESERVE ESTATES")).toBe("RIVER PRESERVE ESTATES");
  });
});

describe("titleCase", () => {
  it("spells a slug or a shouted name as a name", () => {
    expect(titleCase("wellen-park-golf-country-club")).toBe("Wellen Park Golf Country Club");
    expect(titleCase("RIVER PRESERVE ESTATES")).toBe("River Preserve Estates");
  });
});

describe("groupHomes", () => {
  it("gathers the homes into neighborhoods, with their builders and prices", () => {
    const groups = groupHomes([
      { neighborhood: "RIVER PRESERVE ESTATES", builder: null, price: 694_990 },
      { neighborhood: "THE RIVER PRESERVE ESTATES", builder: null, price: 1_100_000 },
      { neighborhood: "RIVER PRESERVE ESTATES", builder: "Neal", price: null },
      { neighborhood: "GOLD STAR RANCHES", builder: null, price: 925_000 },
    ]);
    expect(groups[0]).toEqual({
      key: placeKey("River Preserve Estates"),
      name: "River Preserve Estates",
      homes: 3,
      builders: ["Neal"],
      priceLow: 694_990,
      priceHigh: 1_100_000,
    });
    expect(groups[1].name).toBe("Gold Star Ranches");
  });

  it("leaves out a name that is only the place", () => {
    expect(groupHomes([{ neighborhood: "WELLEN PARK", builder: null, price: 1 }])).toEqual([]);
  });
});

describe("wellenParkHomes", () => {
  it("reads every card's neighborhood and builder", () => {
    const html = readFileSync(join(__dirname, "../../fixtures/floorplans/wellenpark-cards.html"), "utf8");
    const homes = wellenParkHomes(html);
    expect(homes.map((h) => h.neighborhood)).toEqual(["palmera", "sunstone", "palmera"]);
    expect(homes.map((h) => h.builder)).toEqual(["homes-by-towne", "mattamy-homes", "mi-homes"]);
  });
});

describe("lakewoodRanchHomes", () => {
  const hotel = (name: string, village: string) => `
  <div class="hotel ">
    <div class="hotel-photo relative" style="background-image:url(https://lakewoodranch.com/wp-content/uploads/a.jpg);">
      <a class="full-link" href="https://lakewoodranch.com/homes/x/"></a>
    </div>
    <p class="subhead mb-10"><em>Single-Family Home</em></p>
    <h4 class="coral bold no-btm">${name}</h4>
    <h4 class="dark-grey mb-10">Homes From $1,368,000</h4>
    <p class="no-btm"><strong>Village: </strong>${village}</p>
    <p><strong>Builder: </strong>Lee Wetherington Homes</p>
  </div>`;

  it("reads the village and builder each card spells out", () => {
    const homes = lakewoodRanchHomes(
      `<div class="hotels">${hotel("Azure", "Waterside &#8211; Wild Blue")}${hotel("Pine", "Hawkstone")}</div><footer></footer>`,
      "https://lakewoodranch.com"
    );
    expect(homes).toHaveLength(2);
    expect(placeKey(homes[0].neighborhood)).toBe(placeKey("Waterside - Wild Blue"));
    expect(homes[1]).toEqual({ neighborhood: "Hawkstone", builder: "Lee Wetherington Homes", price: 1_368_000 });
  });

  it("files a village the finder renamed under the name the site knows it by (Jeff, 2026-11-19)", () => {
    const homes = lakewoodRanchHomes(
      `<div class="hotels">${hotel("Azure", "New Homes of Wildblue at Waterside")}${hotel("Oak", "Star Farms Homes")}${hotel("Pine", "New Homes of Hawkstone")}</div><footer></footer>`,
      "https://lakewoodranch.com",
      ["Waterside - Wild Blue", "Waterside - Shellstone", "Star Farms"]
    );
    expect(homes.map((h) => h.neighborhood)).toEqual(["Waterside - Wild Blue", "Star Farms", "Hawkstone"]);
  });
});

describe("mlsHomes", () => {
  const villages = [
    { id: "v1", name: "Twin Rivers", active: true, terms: [{ term: "twin rivers", street_term: null, exclude_term: null }] },
  ] as unknown as VillageWithTerms[];

  it("keeps the listings no listings-engine term takes, by cleaned subdivision", () => {
    const homes = mlsHomes(
      [
        { subdivision: "TWIN RIVERS PH 2", street_text: null, list_price: 500_000 },
        { subdivision: "RIVER PRESERVE ESTATES", street_text: null, list_price: 700_000 },
        { subdivision: null, street_text: null, list_price: 1 },
      ],
      villages
    );
    expect(homes).toEqual([{ neighborhood: "RIVER PRESERVE ESTATES", builder: null, price: 700_000 }]);
  });

  it("asks for more than a lot or two before a subdivision is a neighborhood", () => {
    expect(MIN_MLS_HOMES).toBeGreaterThanOrEqual(3);
  });
});

describe("isQuiet", () => {
  const now = new Date("2026-10-17T12:00:00Z").getTime();
  const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();

  it("keeps an ignored name quiet for good", () => {
    expect(isQuiet("k", { ignored: new Set(["k"]), closed: [], now })).toBe(true);
  });

  it("keeps a finished one quiet for good", () => {
    expect(isQuiet("k", { ignored: new Set(), closed: [{ subject_key: "k", status: "done", resolved_at: daysAgo(400) }], now })).toBe(true);
  });

  it("keeps a dismissed one quiet for a while, then asks again", () => {
    const dismissed = (d: number) => [{ subject_key: "k", status: "dismissed", resolved_at: daysAgo(d) }];
    expect(isQuiet("k", { ignored: new Set(), closed: dismissed(2), now })).toBe(true);
    expect(isQuiet("k", { ignored: new Set(), closed: dismissed(DISMISS_QUIET_DAYS + 1), now })).toBe(false);
  });

  it("is not quiet for a name never seen", () => {
    expect(isQuiet("k", { ignored: new Set(["other"]), closed: [], now })).toBe(false);
  });
});
