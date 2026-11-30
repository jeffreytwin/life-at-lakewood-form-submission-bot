import { describe, expect, it } from "vitest";
import { flagFixes, linkFixes, markersFor, priceTagFixes, shownPrice } from "@/lib/floorplans/qmi-flags";
import type { WixDataItem } from "@/lib/wix/client";

let n = 0;
const row = (data: Record<string, unknown>): WixDataItem => ({ id: `item-${++n}`, dataCollectionId: "FloorPlansV2", data });
const plan = (name: string, has: boolean, over: Record<string, unknown> = {}) =>
  row({ floorPlanName: name, builder: "Lennar", village: "Calusa Country Club", ...markersFor(has), ...over });
const home = (address: string, under: string, over: Record<string, unknown> = {}) =>
  row({ floorPlanName: address, builder: "Lennar", village: "Calusa Country Club", relatedFloorPlanQuickMoveInOnly: under, ...over });

describe("quick move-in flags (Jeff, 2026-09-25)", () => {
  it("sets the flag on a floor plan with a quick move-in under it, and clears it on one without", () => {
    // Calusa Country Club: Bromelia II had a home and no flag; Napoli Grande a flag and no home.
    const bromelia = plan("Bromelia II", false);
    const napoli = plan("The Napoli Grande", true);
    const { fixes, problems } = flagFixes([bromelia, napoli, home("123 Palm Way", "Bromelia II")]);
    expect(problems).toEqual([]);
    expect(fixes).toEqual([
      expect.objectContaining({ itemId: bromelia.id, has: true, homes: 1 }),
      expect.objectContaining({ itemId: napoli.id, has: false, homes: 0 }),
    ]);
  });

  it("leaves a floor plan alone when its flag is right, however Wix spells the pictures", () => {
    const right = plan("Bromelia II", true, {
      constructionDot: "wix:image://v1/d0be81_f345a9c85f234f6b8f240bbdefa0ed9b~mv2.png/dot.png#originWidth=20&originHeight=20",
      quickMoveInImage: "wix:image://v1/28c2d7_1e474c9af37440efa879388e9827b4a9~mv2.png/badge.png#originWidth=90&originHeight=30",
    });
    expect(flagFixes([right, home("123 Palm Way", "bromelia ii")]).fixes).toEqual([]);
  });

  it("counts only published quick move-ins, of the same builder and community", () => {
    const palm = plan("Palm", true);
    const fixes = flagFixes([
      palm,
      home("1 Draft St", "Palm", { _publishStatus: "DRAFT" }),
      home("2 Elsewhere St", "Palm", { village: "Everly" }),
    ]).fixes;
    expect(fixes).toEqual([expect.objectContaining({ itemId: palm.id, has: false })]);
  });

  it("puts right the banner, badge and dot that do not go with the flag", () => {
    const halfway = plan("Jubilee", true, { newConstructionOrMoveIn: "NEW CONSTRUCTION" });
    expect(flagFixes([halfway, home("9 Jubilee Ct", "Jubilee")]).fixes).toEqual([expect.objectContaining({ itemId: halfway.id, has: true })]);
  });

  it("reports a quick move-in it cannot place, and a name two floor plans share, instead of guessing", () => {
    const a = plan("Sanctuary", false);
    const b = plan("Sanctuary", false);
    const { fixes, problems } = flagFixes([a, b, home("5 Oak Ln", "Sanctuary"), home("7 Oak Ln", "Sancturay")]);
    expect(fixes).toEqual([]);
    expect(problems.map((p) => p.kind).sort()).toEqual(["no-plan", "same-name", "same-name"]);
  });

  it("adds no markers to a row that shows none and has nothing under it (it may be a home missing its floor plan)", () => {
    const bare = row({ floorPlanName: "2207 Anders Drive", builder: "Richmond American Homes", village: "Estates at Rivers Edge" });
    expect(flagFixes([bare]).fixes).toEqual([]);
  });
});

describe("a row's builder and neighborhood links (Jeff, 2026-09-28)", () => {
  const found = { builderId: "richmond", villageId: "crosswind" };
  const parrish = (data: Record<string, unknown>) => row({ floorPlanName: "Fraser", builder: "Richmond American Homes", village: "Estates at Rivers Edge", ...data });

  it("sets a link a row is missing", () => {
    const blank = parrish({ builder1: "", villages: null });
    expect(linkFixes([blank], () => ({ builderId: "richmond", villageId: "rivers-edge" }))).toEqual([
      expect.objectContaining({ itemId: blank.id, builder1: "richmond", villages: "rivers-edge" }),
    ]);
  });

  it("moves a Crosswind Point or Crosswind Ranch row to Crosswind's page", () => {
    const point = row({ floorPlanName: "Aspen", builder: "Homes by WestBay", village: "Crosswind Point", builder1: "westbay", villages: "crosswind-point" });
    const ranch = row({ floorPlanName: "Birch", builder: "Homes by WestBay", village: "Crosswind Ranch", builder1: "westbay", villages: { _id: "crosswind-ranch" } });
    const fixes = linkFixes([point, ranch], () => ({ builderId: "westbay", villageId: "crosswind" }));
    expect(fixes).toEqual([
      expect.objectContaining({ itemId: point.id, villages: "crosswind" }),
      expect.objectContaining({ itemId: ranch.id, villages: "crosswind" }),
    ]);
    expect(fixes.every((f) => f.builder1 === undefined)).toBe(true);
  });

  it("sets a Skye Ranch community's row to Skye Ranch's page, and moves one pointing elsewhere (Jeff, 2026-11-30)", () => {
    const skye = (village: string, villages: unknown) => row({ floorPlanName: "Farnese", builder: "Taylor Morrison", village, builder1: "taylor-morrison", villages });
    const blank = skye("Esplanade at Skye Ranch", null);
    const elsewhere = skye("Cassia at Skye Ranch", "grand-park");
    const right = skye("The Towns at Skye Ranch", "skye-ranch");
    const fixes = linkFixes([blank, elsewhere, right], () => ({ builderId: "taylor-morrison", villageId: "skye-ranch" }));
    expect(fixes).toEqual([
      expect.objectContaining({ itemId: blank.id, village: "Esplanade at Skye Ranch", villages: "skye-ranch" }),
      expect.objectContaining({ itemId: elsewhere.id, village: "Cassia at Skye Ranch", villages: "skye-ranch" }),
    ]);
  });

  it("keeps each Skye Ranch community's quick move-ins under its own floor plans", () => {
    // The same plan name in two of the three: a home is counted for its own community's plan only.
    const esplanade = row({ floorPlanName: "Farnese", builder: "Taylor Morrison", village: "Esplanade at Skye Ranch", ...markersFor(false) });
    const cassia = row({ floorPlanName: "Farnese", builder: "Taylor Morrison", village: "Cassia at Skye Ranch", ...markersFor(false) });
    const sold = row({ floorPlanName: "9104 Bernini Pl", builder: "Taylor Morrison", village: "Esplanade at Skye Ranch", relatedFloorPlanQuickMoveInOnly: "Farnese" });
    const { fixes, problems } = flagFixes([esplanade, cassia, sold]);
    expect(problems).toEqual([]);
    expect(fixes).toEqual([expect.objectContaining({ itemId: esplanade.id, has: true, homes: 1 })]);
  });

  it("leaves a link set by hand, one already right, and a name that finds nothing", () => {
    const byHand = parrish({ builder1: "richmond-2", villages: "rivers-edge-2" });
    const right = row({ floorPlanName: "Aspen", builder: "Homes by WestBay", village: "Crosswind Point", builder1: "westbay", villages: "crosswind" });
    const unknown = parrish({ builder1: "", villages: "" });
    expect(linkFixes([byHand], () => found)).toEqual([]);
    expect(linkFixes([right], () => ({ builderId: "westbay", villageId: "crosswind" }))).toEqual([]);
    expect(linkFixes([unknown], () => ({ builderId: null, villageId: null }))).toEqual([]);
  });
});

describe("a row's million-dollar price tag (Jeff, 2026-10-08)", () => {
  const priced = (price: unknown, tags: unknown) => row({ floorPlanName: "Cassia", builder: "Toll Brothers", village: "Wysteria", floorPlanPrice: price, floorPlanPriceTags: tags });

  it("reads the price a row shows", () => {
    expect(shownPrice("$1,149,990")).toBe(1_149_990);
    expect(shownPrice("From $2,450,000")).toBe(2_450_000);
    expect(shownPrice("$1.2M")).toBe(1_200_000);
    expect(shownPrice("$1,149,990 - $1,300,000")).toBe(1_149_990);
    expect(shownPrice("Custom Pricing")).toBeNull();
    expect(shownPrice(null)).toBeNull();
  });

  it("sets a 1M+ tag to the bracket the row's price is in", () => {
    const one = priced("$1,149,990", ["1M+"]);
    const two = priced("$2,450,000", ["1M+"]);
    const oldTwo = priced("$3,100,000", ["2M+"]);
    expect(priceTagFixes([one, two, oldTwo])).toEqual([
      expect.objectContaining({ itemId: one.id, from: ["1M+"], to: ["1M"] }),
      expect.objectContaining({ itemId: two.id, from: ["1M+"], to: ["2M"] }),
      expect.objectContaining({ itemId: oldTwo.id, from: ["2M+"], to: ["3M"] }),
    ]);
  });

  it("drops the $ from a $1M tag, which sorted before $200s in the site's dropdown", () => {
    const dollar = priced("$1,149,990", ["$1M"]);
    expect(priceTagFixes([dollar])).toEqual([expect.objectContaining({ itemId: dollar.id, from: ["$1M"], to: ["1M"] })]);
  });

  it("leaves a row whose tag is already its bracket, whose tag is under a million, or whose price cannot be read", () => {
    expect(
      priceTagFixes([
        priced("$1,149,990", ["1M"]),
        priced("$849,990", ["$800s"]),
        priced("Call for pricing", ["1M+"]),
        priced("$949,990", ["1M+"]),
        priced("$1,500,000", undefined),
      ])
    ).toEqual([]);
  });

  it("keeps a row's other tags", () => {
    const both = priced("$2,100,000", ["Custom Pricing", "1M+"]);
    expect(priceTagFixes([both])).toEqual([expect.objectContaining({ to: ["Custom Pricing", "2M"] })]);
  });
});
