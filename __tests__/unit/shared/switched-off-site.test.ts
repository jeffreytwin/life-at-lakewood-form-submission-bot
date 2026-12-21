// A site that is switched off is left alone (Life At Sarasota, 2026-11-30).
//
// The fifth site's rows are added inactive, while its Wix site is still a
// copy of Life At Parrish holding Parrish's listings, floor plans and
// neighborhoods. Several jobs walk a list of sites kept in code, or every
// row of fp_sites, rather than the active ones. Each test here runs one of
// those jobs against a database that has the Sarasota rows switched off and
// checks two things: Wix is never called with Sarasota's site id, and no
// alert is raised for it. Each then switches the site on and checks the job
// does reach it, so the flag is shown to be what holds it back.

import { beforeEach, describe, expect, it, vi } from "vitest";

const SARASOTA = "lifeatsarasota.com";
const SARASOTA_WIX = "10c25891-bfdc-4f8e-9fb3-33ae860eaccc";

type Row = Record<string, unknown>;

const h = vi.hoisted(() => {
  const state = {
    tables: {} as Record<string, Record<string, unknown>[]>,
    /** Every insert, update and delete, in order. */
    writes: [] as { table: string; op: string; values?: unknown }[],
    /** Every call to the Wix client that names a site. */
    wix: [] as { fn: string; siteId: string }[],
    /** Requests sent to Claude. */
    claude: [] as unknown[],
  };
  return state;
});

/** A stand-in for the Supabase client: tables held in memory, filtered by eq / in / is / not, every write recorded. */
function fakeFrom(table: string) {
  let rows: Row[] = [...(h.tables[table] ?? [])];
  let inserted: Row | null = null;
  const result = () => ({ data: rows, error: null });
  const q: Record<string, unknown> = {};
  const pass = () => q;
  Object.assign(q, {
    select: pass,
    order: pass,
    limit: pass,
    or: pass,
    gte: pass,
    ilike: pass,
    eq: (col: string, value: unknown) => {
      rows = rows.filter((r) => r[col] === value);
      return q;
    },
    in: (col: string, values: unknown[]) => {
      rows = rows.filter((r) => values.includes(r[col]));
      return q;
    },
    is: (col: string, value: unknown) => {
      rows = rows.filter((r) => (r[col] ?? null) === value);
      return q;
    },
    not: (col: string, _op: string, value: unknown) => {
      rows = rows.filter((r) => (r[col] ?? null) !== value);
      return q;
    },
    range: (from: number, to: number) => {
      rows = rows.slice(from, to + 1);
      return q;
    },
    insert: (values: Row | Row[]) => {
      h.writes.push({ table, op: "insert", values });
      inserted = { id: `new-${table}`, ...(Array.isArray(values) ? values[0] : values) };
      rows = [inserted];
      return q;
    },
    update: (values: Row) => {
      h.writes.push({ table, op: "update", values });
      return q;
    },
    delete: () => {
      h.writes.push({ table, op: "delete" });
      rows = [];
      return q;
    },
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    single: async () => ({ data: rows[0] ?? inserted, error: null }),
    then: (resolve: (value: { data: Row[]; error: null }) => unknown) => resolve(result()),
  });
  return q;
}

vi.mock("@/lib/supabase/client", () => ({ supabase: { from: (table: string) => fakeFrom(table) } }));

vi.mock("@/lib/wix/client", async (original) => {
  const actual = await original<typeof import("@/lib/wix/client")>();
  const call =
    <T>(fn: string, answer: T) =>
    async (siteId: string) => {
      h.wix.push({ fn, siteId });
      return answer;
    };
  return {
    ...actual,
    getDataCollection: call("getDataCollection", { id: "c", fields: [] }),
    updateDataCollection: call("updateDataCollection", { id: "c", fields: [] }),
    queryItems: call("queryItems", { items: [] }),
    queryAllItems: call("queryAllItems", []),
    getItem: call("getItem", null),
    insertItem: call("insertItem", { id: "made", data: {} }),
    updateItem: call("updateItem", { id: "made", data: {} }),
    removeItem: call("removeItem", undefined),
    importMediaFromUrl: call("importMediaFromUrl", null),
    listMediaFolders: call("listMediaFolders", []),
    listMediaFiles: call("listMediaFiles", { files: [] }),
    getMediaFile: call("getMediaFile", null),
    findMediaFolder: call("findMediaFolder", null),
    deleteMediaFiles: call("deleteMediaFiles", []),
    bulkInsertItems: call("bulkInsertItems", { results: [] }),
    bulkUpdateItems: call("bulkUpdateItems", { results: [] }),
    bulkSaveItems: call("bulkSaveItems", { results: [] }),
    bulkRemoveItems: call("bulkRemoveItems", { results: [] }),
  };
});

// The districts' zone files are fetched from their own servers; the scan only needs something to ask.
vi.mock("@/lib/school-zones/districts", async (original) => {
  const actual = await original<typeof import("@/lib/school-zones/districts")>();
  return { ...actual, SchoolZones: { load: async () => ({ sources: [], problems: [], lookup: async () => null }) } };
});

vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    beta = {
      messages: {
        stream: (params: unknown) => {
          h.claude.push(params);
          return {
            finalMessage: async () => ({
              stop_reason: "tool_use",
              usage: { input_tokens: 1, output_tokens: 1 },
              content: [{ type: "tool_use", id: "t", name: "report_neighborhoods", input: { neighborhoods: [] } }],
            }),
          };
        },
      },
    };
  },
}));

import { checkAllFlags } from "@/lib/floorplans/qmi-flags";
import { scanNewNeighborhoods, siteContext, SITE_SOURCES } from "@/lib/community-alerts/new-neighborhoods";
import { PLACES, scanAnnouncements } from "@/lib/community-alerts/announcements";
import { addWatch } from "@/lib/community-alerts/watch-list";
import { feeSites, raiseFeeCheck } from "@/lib/community-alerts/hoa-cdd";
import { runSchoolZoneScan, SCHOOL_TARGETS, siteIds } from "@/lib/school-zones/scan";
import { loadVillageRows, switchedOff, syncVillageRanges, VILLAGE_RANGE_TARGETS } from "@/lib/villages/sync";

/** The database as it stands once migrations 093 to 095 are applied: Sarasota's rows there, and off. Parrish is on, beside it. */
function seed(sarasotaOn: { fp?: boolean; ls?: boolean } = {}) {
  h.tables = {
    fp_sites: [
      { id: "fp-parrish", name: "Parrish", domain: "lifeatparrish.com", wix_site_id: "wix-parrish", wix_collection_id: "FloorPlansV2", active: true },
      { id: "fp-sarasota", name: "Sarasota", domain: SARASOTA, wix_site_id: SARASOTA_WIX, wix_collection_id: "FloorPlansV2", active: sarasotaOn.fp === true },
    ],
    ls_sites: [
      { id: "ls-sarasota", domain: SARASOTA, wix_site_id: SARASOTA_WIX, market_cities: ["Sarasota", "Nokomis"], property_types: ["Residential"], active: sarasotaOn.ls === true },
    ],
    // A new-build community with a plan in Wix: something for the ranges and the scans to find, were they to look.
    fp_communities: [{ id: "c-skye", site_id: "fp-sarasota", name: "Skye Ranch", fp_builder_communities: [] }],
    fp_floor_plans: [
      { id: "p1", site_id: "fp-sarasota", community_id: "c-skye", price: 649900, sqft: 2100, beds: 3, baths: 2, removed_at: null, wix_record_id: "w1", fp_builders: { name: "Taylor Morrison" } },
    ],
    // A page listed for the HOA/CDD check, and a name on the watch list.
    ca_fee_pages: [{ id: "page-1", site_id: "fp-sarasota", label: "Skye Ranch fees", url: "https://www.lifeatsarasota.com/post/fees", hoa: true, cdd: true, created_at: "2026-11-30T12:00:00Z" }],
    ca_watch_list: [],
    ca_alerts: [],
    ca_ignored_neighborhoods: [],
    ca_school_scans: [],
    ls_villages: [],
    ls_village_terms: [],
    ls_site_listings: [],
    ls_listings: [],
    fp_qmi_flag_log: [],
    system_settings: [{ id: 1, village_ranges_enabled: true }],
  };
  h.writes = [];
  h.wix = [];
  h.claude = [];
}

const sarasotaWixCalls = () => h.wix.filter((c) => c.siteId === SARASOTA_WIX);
const alertsRaised = () => h.writes.filter((w) => w.table === "ca_alerts" && w.op === "insert").map((w) => w.values as Row);
const sarasotaAlerts = () => alertsRaised().filter((a) => a.site_id === "fp-sarasota");

beforeEach(() => {
  seed();
  process.env.ANTHROPIC_API_KEY = "test-key";
});

describe("the lists that name Life At Sarasota", () => {
  it("has it wherever Parrish is, read and written the way Parrish is", () => {
    expect(SITE_SOURCES[SARASOTA]).toBe(SITE_SOURCES["lifeatparrish.com"]);
    expect(PLACES[SARASOTA]).toBe("Sarasota, Florida (Sarasota County)");
    for (const targets of [SCHOOL_TARGETS, VILLAGE_RANGE_TARGETS]) {
      const sarasota = targets.find((t) => t.domain === SARASOTA)!;
      const parrish = targets.find((t) => t.domain === "lifeatparrish.com")!;
      expect(sarasota.collectionId).toBe(parrish.collectionId);
      expect(sarasota.profile.fields).toEqual(parrish.profile.fields);
      expect(sarasota.profile.buildColors).toEqual(parrish.profile.buildColors);
      // Parrish's own village aliases are not Sarasota's: its own are the three Skye Ranch communities and Tiburon's townhomes.
      for (const alias of Object.keys(parrish.profile.villageAliases)) expect(sarasota.profile.villageAliases[alias]).toBeUndefined();
      expect(new Set(Object.values(sarasota.profile.villageAliases))).toEqual(new Set(["Skye Ranch", "Tiburon"]));
    }
    // Every site that is scanned for new neighborhoods has a place to search announcements for.
    for (const domain of Object.keys(SITE_SOURCES)) expect(PLACES[domain]).toBeTruthy();
  });
});

describe("the quick move-in flag check (cron floorplan-qmi-flags, four times a day)", () => {
  it("reads the sites that are on and never the one that is off", async () => {
    const checks = await checkAllFlags({ reason: "scheduled check" });
    expect(checks.map((c) => c.site)).toEqual(["Parrish"]);
    expect(h.wix.some((c) => c.siteId === "wix-parrish")).toBe(true);
    expect(sarasotaWixCalls()).toEqual([]);
    expect(h.writes.some((w) => (w.values as Row | undefined)?.site_id === "fp-sarasota")).toBe(false);
  });

  it("reads it once it is switched on", async () => {
    seed({ fp: true });
    const checks = await checkAllFlags({ reason: "scheduled check" });
    expect(checks.map((c) => c.site).sort()).toEqual(["Parrish", "Sarasota"]);
    expect(sarasotaWixCalls().map((c) => c.fn)).toContain("queryAllItems");
  });
});

describe("the new-neighborhood scan (cron community-scan, daily)", () => {
  it("has no context for a site that is off, so nothing of it is read and nothing raised", async () => {
    expect(await siteContext(SARASOTA)).toBeNull();
    const scan = await scanNewNeighborhoods();
    expect(scan.sources.filter((s) => s.site === SARASOTA)).toEqual([]);
    expect(scan.raised).toEqual([]);
    expect(sarasotaAlerts()).toEqual([]);
    expect(h.wix).toEqual([]);
  });

  it("refuses a watch on it while it is off", async () => {
    const outcome = await addWatch({ site: SARASOTA, name: "Talon Preserve" });
    expect(outcome).toMatchObject({ ok: false, status: 400 });
    expect(h.writes.filter((w) => w.table === "ca_watch_list")).toEqual([]);
  });

  it("reads it once it is switched on: the floor plans with no page raise the alert", async () => {
    seed({ fp: true });
    expect(await siteContext(SARASOTA)).toMatchObject({ fpSiteId: "fp-sarasota", domain: SARASOTA });
    const scan = await scanNewNeighborhoods();
    expect(scan.sources.filter((s) => s.site === SARASOTA).length).toBeGreaterThan(0);
    expect(sarasotaAlerts().map((a) => a.name)).toEqual(["Skye Ranch"]);
  });
});

describe("the announcement search (cron community-announcements, weekly)", () => {
  it("asks Claude nothing about a site that is off", async () => {
    // Parrish is on in this database; only it is searched.
    const scan = await scanAnnouncements();
    expect(scan.places.map((p) => p.site)).toEqual(["lifeatparrish.com"]);
    expect(h.claude).toHaveLength(1);
    expect(JSON.stringify(h.claude[0])).not.toContain("Sarasota");
    expect(sarasotaAlerts()).toEqual([]);
  });

  it("searches it once it is switched on", async () => {
    seed({ fp: true });
    const scan = await scanAnnouncements();
    expect(scan.places.map((p) => p.site).sort()).toEqual(["lifeatparrish.com", SARASOTA].sort());
    expect(h.claude.some((request) => JSON.stringify(request).includes("Sarasota, Florida (Sarasota County)"))).toBe(true);
  });
});

describe("the HOA/CDD check (cron hoa-cdd, January and October)", () => {
  it("raises nothing for a site that is off, pages listed or not, and does not offer it for a new page", async () => {
    const result = await raiseFeeCheck(["hoa", "cdd"], "cron", new Date("2027-01-15T13:47:00Z"));
    expect([...result.raised, ...result.added, ...result.noPages]).not.toContain(SARASOTA);
    expect(sarasotaAlerts()).toEqual([]);
    expect(await feeSites()).toEqual(["lifeatparrish.com"]);
  });

  it("raises its check once it is switched on, for the pages listed", async () => {
    seed({ fp: true });
    const result = await raiseFeeCheck(["hoa", "cdd"], "cron", new Date("2027-01-15T13:47:00Z"));
    expect(result.raised).toContain(SARASOTA);
    expect(sarasotaAlerts()).toHaveLength(1);
  });
});

describe("the school zone scan (cron school-zones, each October, and the Hub's button)", () => {
  it("passes over a site that is off before reading its Wix site", async () => {
    expect(await siteIds(SARASOTA)).toMatchObject({ fpSiteId: "fp-sarasota", wixSiteId: SARASOTA_WIX, switchedOn: false });
    const scan = await runSchoolZoneScan("cron");
    expect(scan.sites.map((s) => s.domain)).not.toContain(SARASOTA);
    expect(sarasotaWixCalls()).toEqual([]);
    expect(sarasotaAlerts()).toEqual([]);
  });

  it("passes over a site that is not in the Hub yet, without an error on the scan", async () => {
    // Before the migrations are applied: the code names Sarasota and the database does not.
    h.tables.fp_sites = h.tables.fp_sites.filter((r) => r.domain !== SARASOTA);
    h.tables.ls_sites = [];
    const scan = await runSchoolZoneScan("cron");
    expect(scan.sites.filter((s) => s.domain === SARASOTA)).toEqual([]);
    expect(sarasotaWixCalls()).toEqual([]);
  });

  it("reads it once it is switched on", async () => {
    seed({ fp: true });
    const scan = await runSchoolZoneScan("cron");
    expect(scan.sites.map((s) => s.domain)).toContain(SARASOTA);
    expect(sarasotaWixCalls().map((c) => c.fn)).toContain("getDataCollection");
  });
});

describe("the village ranges sync (cron village-ranges, every two hours, and after each sync)", () => {
  it("reads and writes nothing of a site that is off, though it has plans for sale", async () => {
    expect(await loadVillageRows(SARASOTA)).toEqual({ rows: [], wixSiteId: null, switchedOff: true });
    const results = await syncVillageRanges({ trigger: "cron" });
    const sarasota = results.find((r) => r.domain === SARASOTA)!;
    expect(sarasota.skipped).toBe("site is switched off; nothing read or written");
    expect(sarasota.written).toEqual([]);
    expect(sarasotaWixCalls()).toEqual([]);
  });

  it("does not preview it either", async () => {
    const [preview] = await syncVillageRanges({ domain: SARASOTA, dryRun: true, trigger: "preview" });
    expect(preview.skipped).toBe("site is switched off; nothing read or written");
    expect(sarasotaWixCalls()).toEqual([]);
  });

  it("reads it once it is switched on", async () => {
    seed({ fp: true });
    const [preview] = await syncVillageRanges({ domain: SARASOTA, dryRun: true, trigger: "preview" });
    expect(preview.skipped).toBeUndefined();
    expect(preview.plan.villages).toBe(1);
    expect(sarasotaWixCalls().map((c) => c.fn)).toEqual(expect.arrayContaining(["getDataCollection", "queryAllItems"]));
  });

  it("goes by the new-build row's flag where the site has one, and the listings row's only where it has no other", () => {
    expect(switchedOff({ active: false }, { active: true })).toBe(true);
    expect(switchedOff({ active: false }, null)).toBe(true);
    // The four live sites: on in the new-build engine, whatever their listings row says.
    expect(switchedOff({ active: true }, { active: false })).toBe(false);
    expect(switchedOff({ active: true }, null)).toBe(false);
    // A site with listings only.
    expect(switchedOff(null, { active: false })).toBe(true);
    expect(switchedOff(null, { active: true })).toBe(false);
    // In neither table: not off, only without a Wix site id (and skipped for that).
    expect(switchedOff(null, null)).toBe(false);
  });

  it("skips a site that is in neither table, as before the migrations are applied", async () => {
    h.tables.fp_sites = h.tables.fp_sites.filter((r) => r.domain !== SARASOTA);
    h.tables.ls_sites = [];
    const [result] = await syncVillageRanges({ domain: SARASOTA, trigger: "manual" });
    expect(result.skipped).toBe("site has no wix_site_id");
    expect(sarasotaWixCalls()).toEqual([]);
  });
});
