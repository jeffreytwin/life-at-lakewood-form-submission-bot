import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// The seed generator is plain ESM so it can be run from the shell; the test
// checks it against Jeff's draft of 2026-11-30 and the migrations it feeds.
import { sarasotaVillages, sarasotaVillagesSql } from "../../../scripts/listings-sarasota-villages.mjs";
import { matchVillage } from "@/lib/listings/classify";
import type { VillageWithTerms } from "@/lib/listings/types";

interface Village { name: string; slug: string; itemId: string | null; pageUrl: string; display: Record<string, string>; terms: string[] }
const villages = sarasotaVillages() as unknown as Village[];
const byName = (name: string) => villages.find((v) => v.name === name)!;

/** The neighborhoods as classify would hold them. */
const asVillages: VillageWithTerms[] = villages.map((v) => ({
  id: v.slug,
  site_id: "sarasota",
  name: v.name,
  wix_slug: v.slug,
  wix_item_id: v.itemId,
  page_url: v.pageUrl,
  display: v.display,
  active: true,
  active_listing_count: 0,
  zero_since: null,
  terms: v.terms.map((t) => ({ term: t, street_term: null, exclude_term: null })),
}));
const villageOf = (subdivision: string) => matchVillage(subdivision, null, asVillages)?.name ?? null;

const migration = (file: string) => readFileSync(join(__dirname, "../../../supabase/migrations", file), "utf8").replace(/\r\n/g, "\n");
/** A migration without its comment lines: what it runs. */
const statements = (file: string) =>
  migration(file)
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");

describe("Sarasota neighborhoods seed", () => {
  it("is the draft's 12 neighborhoods, each with its page and no Wix item yet", () => {
    expect(villages.map((v) => [v.name, v.slug])).toEqual([
      ["Skye Ranch", "skye-ranch"],
      ["Grand Park", "grand-park"],
      ["Lakeview Crossing", "lakeview-crossing"],
      ["Sageleaf", "sageleaf"],
      ["Hawkstone", "hawkstone"],
      ["Artistry", "artistry"],
      ["Palmer Ranch", "palmer-ranch"],
      ["Promenade Estates", "promenade-estates"],
      ["Esplanade on Palmer Ranch", "esplanade-on-palmer-ranch"],
      ["Hammock Preserve", "hammock-preserve"],
      ["Sunrise Preserve", "sunrise-preserve"],
      ["Talon Preserve", "talon-preserve"],
    ]);
    for (const v of villages) {
      // The Parrish and Wellen Park URL shape.
      expect(v.pageUrl).toBe(`https://www.lifeatsarasota.com/neighborhood/${v.slug}`);
      // The Wix copy still holds Parrish's neighborhood items: nothing to point at.
      expect(v.itemId).toBeNull();
      expect(v.display).toEqual({});
      expect(v.terms.length).toBeGreaterThan(0);
    }
    // The draft's TOTAL row is a sum, not a neighborhood.
    expect(villages.some((v) => /total/i.test(v.name))).toBe(false);
  });

  it("keeps the draft's terms as written", () => {
    expect(byName("Skye Ranch").terms).toEqual(["skye ranch"]);
    expect(byName("Grand Park").terms).toEqual(["grand park", "lt ranch"]);
    expect(byName("Palmer Ranch").terms).toEqual(["palmer ranch", "stoneybrook", "turtle rock", "prestancia", "silver oak", "sandhill preserve"]);
    expect(byName("Promenade Estates").terms).toEqual(["promenade estates", "promenade/palmer"]);
    expect(byName("Esplanade on Palmer Ranch").terms).toEqual(["esplanade on palmer", "esplanade palmer", "esplanade/palmer", "legacy estates"]);
    for (const name of ["Lakeview Crossing", "Sageleaf", "Hawkstone", "Artistry", "Hammock Preserve", "Sunrise Preserve", "Talon Preserve"]) {
      expect(byName(name).terms).toEqual([name.toLowerCase()]);
    }
  });

  it("keeps terms lowercase and unique across the site (one term, one neighborhood)", () => {
    const all = villages.flatMap((v) => v.terms);
    expect(all).toHaveLength(22);
    expect(new Set(all).size).toBe(all.length);
    for (const t of all) expect(t).toBe(t.trim().toLowerCase());
  });
});

describe("Sarasota neighborhood terms do not take each other's listings", () => {
  it("files every term under its own neighborhood", () => {
    for (const v of villages) for (const t of v.terms) expect(villageOf(t.toUpperCase())).toBe(v.name);
  });

  it("keeps every Skye Ranch subdivision in Skye Ranch, Esplanade and Cassia included", () => {
    for (const subdivision of [
      "SKYE RANCH NEIGHBORHOOD FOUR NORTH",
      "ESPLANADE AT SKYE RANCH",
      "ESPLANADE AT SKYE RANCH PH 2",
      "CASSIA AT SKYE RANCH",
      "SKYE RANCH TOWNHOMES",
      "SKYE RANCH NBRHD 2",
    ]) {
      expect(villageOf(subdivision)).toBe("Skye Ranch");
    }
  });

  it("gives Esplanade on Palmer Ranch its own listings, over the Palmer Ranch catch-all", () => {
    expect(villageOf("ESPLANADE ON PALMER RANCH")).toBe("Esplanade on Palmer Ranch");
    expect(villageOf("ESPLANADE ON PALMER RANCH PH 1")).toBe("Esplanade on Palmer Ranch");
    expect(villageOf("ESPLANADE PALMER RANCH")).toBe("Esplanade on Palmer Ranch");
    expect(villageOf("ESPLANADE/PALMER RANCH PH 2")).toBe("Esplanade on Palmer Ranch");
    expect(villageOf("LEGACY ESTATES ON PALMER RANCH")).toBe("Esplanade on Palmer Ranch");
  });

  it("never takes an Esplanade that is someone else's", () => {
    // No bare "esplanade" term: Skye Ranch's stays Skye Ranch's, Siesta Key's is nobody's.
    expect(villages.flatMap((v) => v.terms)).not.toContain("esplanade");
    expect(villageOf("ESPLANADE AT SKYE RANCH")).toBe("Skye Ranch");
    expect(villageOf("ESPLANADE BY SIESTA KEY")).toBeNull();
    expect(villageOf("ESPLANADE AT ARTISAN LAKES")).toBeNull();
  });

  it("gives the named Palmer Ranch communities their own listings where the MLS adds the master community's name", () => {
    expect(villageOf("PROMENADE ESTATES AT PALMER RANCH")).toBe("Promenade Estates");
    expect(villageOf("PROMENADE/PALMER RANCH PH 1")).toBe("Promenade Estates");
    expect(villageOf("HAMMOCK PRESERVE AT PALMER RANCH PH 1A")).toBe("Hammock Preserve");
    expect(villageOf("SUNRISE PRESERVE AT PALMER RANCH PH 3")).toBe("Sunrise Preserve");
    expect(villageOf("TALON PRESERVE ON PALMER RANCH PH 2")).toBe("Talon Preserve");
  });

  it("leaves the rest of Palmer Ranch to the catch-all, the other preserves' names notwithstanding", () => {
    expect(villageOf("PALMER RANCH PARCEL 9B")).toBe("Palmer Ranch");
    expect(villageOf("SANDHILL PRESERVE")).toBe("Palmer Ranch");
    expect(villageOf("STONEYBROOK AT PALMER RANCH")).toBe("Palmer Ranch");
    expect(villageOf("TURTLE ROCK")).toBe("Palmer Ranch");
    expect(villageOf("PRESTANCIA")).toBe("Palmer Ranch");
    expect(villageOf("SILVER OAK UNIT 1")).toBe("Palmer Ranch");
  });

  it("files LT Ranch and Longleaf under Grand Park, and nothing of the site's under two neighborhoods at once", () => {
    expect(villageOf("LT RANCH NEIGHBORHOOD ONE")).toBe("Grand Park");
    expect(villageOf("LONGLEAF AT GRAND PARK")).toBe("Grand Park");
    // A subdivision that is exactly one neighborhood's term matches no other neighborhood's term.
    for (const v of villages) {
      for (const t of v.terms) {
        const others = villages.filter((o) => o !== v).flatMap((o) => o.terms.filter((ot) => t.includes(ot)));
        expect(others, `"${t}" also contains another neighborhood's term`).toEqual([]);
      }
    }
  });

  it("leaves a Sarasota subdivision that is none of these off the site", () => {
    expect(villageOf("LAKEWOOD RANCH COUNTRY CLUB VILLAGE")).toBeNull();
    expect(villageOf("SARASOTA NATIONAL")).toBeNull();
    expect(villageOf("WATERSIDE AT LAKEWOOD RANCH")).toBeNull();
  });
});

describe("Sarasota migrations", () => {
  it("094 is the generator's output, idempotent and keyed by the site domain", () => {
    const sql = sarasotaVillagesSql() as string;
    expect(sql).toContain("WHERE domain = 'lifeatsarasota.com'");
    expect(sql).toContain("ON CONFLICT (site_id, name) DO UPDATE");
    expect(sql).toContain("ON CONFLICT DO NOTHING");
    expect(sql).toContain("('Esplanade on Palmer Ranch', 'esplanade on palmer')");
    expect(sql).toContain("('Skye Ranch', 'skye-ranch', NULL::text, 'https://www.lifeatsarasota.com/neighborhood/skye-ranch', '{}'::jsonb)");
    expect(migration("094_sarasota_villages.sql")).toContain(sql);
  });

  it("093 adds the listings site switched off, in shadow mode, with Parrish's settings", () => {
    const sql = statements("093_sarasota_site.sql");
    expect(sql).toContain("'Life At Sarasota', 'lifeatsarasota.com', '10c25891-bfdc-4f8e-9fb3-33ae860eaccc'");
    // Shadow collection, live collection, neighborhoods collection: the copy carries Parrish's ids.
    expect(sql).toContain("'HousesforSale2', 'HousesforSale', 'HousesforSale-DynamicPages'");
    // Market, property types, and new construction hidden (the site has its own new-build section).
    expect(sql).toContain("ARRAY['Sarasota', 'Nokomis'], ARRAY['Residential'], false,");
    expect(sql).toContain("'shadow', 'shorthand', 'standard', '{}'::jsonb,");
    // Inactive, and the folder its photos are to go in.
    expect(sql).toContain("false, 'SarasotaListingPhotos'");
    expect(sql).toContain("ON CONFLICT (domain) DO NOTHING");
    // Nothing but the one insert: no other site's row is touched.
    expect(sql.match(/\b(INSERT|UPDATE|DELETE|ALTER|DROP)\b/g)).toEqual(["INSERT"]);
  });

  it("095 adds the new-build site switched off, as the other three are defined", () => {
    const sql = statements("095_sarasota_floor_plan_site.sql");
    expect(sql).toContain("INSERT INTO fp_sites (name, domain, wix_site_id, wix_collection_id, legacy_collection_id, active, insert_publish_mode)");
    expect(sql).toContain("('Sarasota', 'lifeatsarasota.com', '10c25891-bfdc-4f8e-9fb3-33ae860eaccc', 'FloorPlansV2', 'FloorPlans', false, 'published')");
    expect(sql).toContain("ON CONFLICT (domain) DO NOTHING");
    expect(sql.match(/\b(INSERT|UPDATE|DELETE|ALTER|DROP)\b/g)).toEqual(["INSERT"]);
  });

  it("adds no lead-routing location and changes no agent", () => {
    for (const file of ["093_sarasota_site.sql", "094_sarasota_villages.sql", "095_sarasota_floor_plan_site.sql"]) {
      expect(statements(file)).not.toMatch(/\b(locations|agents|agent_locations)\b/);
    }
  });
});
