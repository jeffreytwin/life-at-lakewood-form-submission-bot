// Keeps each village's price and square footage ranges in the site's
// villages collection true to what is for sale (Jeff, 2026-10-26). The
// numbers come from the pipeline's own mirrors of the two Wix collections
// (fp_floor_plans is Floor Plans V2 as written, ls_site_listings the live
// Homes for Sale rows), so a run costs one read of the villages collection
// and a write per village whose range moved. Runs after a floor plan sync
// cycle completes, after approved plans are written, after a listings run
// that changed rows, and on its own cron as a safety net; every run is
// idempotent and writes only what differs. Off until
// system_settings.village_ranges_enabled is true; the preview (dry run)
// works regardless. A site that is switched off is never read or written,
// preview included (loadVillageRows, switchedOff).

import { supabase } from "@/lib/supabase/client";
import { logger } from "@/lib/shared/logger";
import { errorMessage } from "@/lib/shared/errors";
import { selectAll } from "@/lib/listings/db";
import {
  getDataCollection,
  queryAllItems,
  updateDataCollection,
  updateItem,
  type WixCollectionField,
  type WixDataItem,
  type WixItemData,
} from "@/lib/wix/client";
import {
  aggregateVillageRanges,
  applyVillageAliases,
  noAvailabilityFields,
  rangeFields,
  RANGE_BOOLEAN_KEYS,
  RANGE_FIELD_KEYS,
  RANGE_TAG_KEYS,
  sameFieldValue,
  villageKey,
  type RangeFields,
  type VillageRange,
  type VillageRangeProfile,
  type VillageRow,
} from "@/lib/villages/ranges";
import { LAKEWOOD_PROFILE, PARRISH_PROFILE, SARASOTA_PROFILE, WELLEN_PARK_PROFILE } from "@/lib/villages/profiles";

/** A site whose villages collection carries the range fields: which collection, spelled how (profiles.ts). */
export interface VillageRangeTarget {
  domain: string;
  collectionId: string;
  profile: VillageRangeProfile;
}

/**
 * Lakewood's villages live in AmenitiesbyVillage; Wellen Park's and
 * Parrish's in their HousesforSale-DynamicPages ("Neighborhoods"), each in
 * its own words. Sarasota's Wix site is a copy of Parrish's, so it is
 * Parrish's collection and words.
 */
export const VILLAGE_RANGE_TARGETS: VillageRangeTarget[] = [
  { domain: "lifeatlakewood.com", collectionId: "AmenitiesbyVillage", profile: LAKEWOOD_PROFILE },
  { domain: "lifeinwellenpark.com", collectionId: "HousesforSale-DynamicPages", profile: WELLEN_PARK_PROFILE },
  { domain: "lifeatparrish.com", collectionId: "HousesforSale-DynamicPages", profile: PARRISH_PROFILE },
  { domain: "lifeatsarasota.com", collectionId: "HousesforSale-DynamicPages", profile: SARASOTA_PROFILE },
];

/**
 * Fields a collection may not have yet, by the site's key for each; added
 * on the first run that finds one missing. The square footage text and the
 * two availability flags; the rest the collections have always had.
 */
export function addedFields(profile: VillageRangeProfile): WixCollectionField[] {
  const out: WixCollectionField[] = [];
  const sqft = profile.fields.squareFootageRange;
  if (sqft) out.push({ key: sqft, displayName: sqft === "squareFeet" ? "Square Feet" : "Square Footage Range", type: "TEXT" });
  const flag = profile.fields.hasListingsOrNewConstruction;
  if (flag) out.push({ key: flag, displayName: "Has Listings or New Construction", type: "BOOLEAN" });
  const build = profile.fields.hasNewConstruction;
  if (build) out.push({ key: build, displayName: "Has New Construction", type: "BOOLEAN" });
  return out;
}

export interface PlannedUpdate {
  itemId: string;
  title: string;
  village: string;
  plans: number;
  listings: number;
  /** The changed fields as the item has them, by the site's keys. */
  before: Record<string, unknown>;
  /** The changed fields as they will be written, by the site's keys. */
  after: Record<string, unknown>;
  /** The site's keys of the fields written. */
  changed: string[];
}

export interface VillageRangePlan {
  domain: string;
  collectionId: string;
  /** Items in the collection. */
  items: number;
  /** Villages with at least one plan or listing. */
  villages: number;
  /** Items whose fields differ from the range and will be written. */
  updates: PlannedUpdate[];
  /** Items already saying what the range says. */
  unchanged: string[];
  /** Villages with homes for sale but no item of that name: nothing to write to. */
  unmatchedVillages: string[];
  /**
   * Items with nothing for sale right now. Their ranges are left as they
   * are; the one write they get sets the availability flags false and the
   * Build Your Home colour grey (among `updates` when any differs).
   */
  itemsWithoutAvailability: string[];
}

function titleOf(item: WixDataItem, profile: VillageRangeProfile): string {
  for (const key of profile.titleKeys) {
    const value = item.data?.[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return item.id;
}

/** Items by every name they carry; a published item wins over a draft of the same name. */
function indexItems(items: WixDataItem[], profile: VillageRangeProfile): Map<string, WixDataItem> {
  const index = new Map<string, WixDataItem>();
  for (const item of items) {
    for (const key of profile.titleKeys) {
      const value = item.data?.[key];
      if (typeof value !== "string" || !value.trim()) continue;
      const k = villageKey(value);
      const held = index.get(k);
      if (!held || (held.data?._publishStatus === "DRAFT" && item.data?._publishStatus !== "DRAFT")) index.set(k, item);
    }
  }
  return index;
}

/** The range fields an item carries, read by the site's keys into the logical fields; a logical field the site lacks is absent. */
function currentFields(item: WixDataItem, profile: VillageRangeProfile): Partial<RangeFields> {
  const out: Record<string, string | string[] | boolean> = {};
  for (const key of RANGE_FIELD_KEYS) {
    const wixKey = profile.fields[key];
    if (!wixKey) continue;
    const value = item.data?.[wixKey];
    if (value === undefined || value === null) continue;
    if (RANGE_BOOLEAN_KEYS.has(key)) out[key] = value === true || value === "true";
    else if (RANGE_TAG_KEYS.has(key)) out[key] = Array.isArray(value) ? value.map(String) : [String(value)];
    else out[key] = String(value);
  }
  return out as Partial<RangeFields>;
}

/** The logical fields `after` says, as the site's keys, leaving out the fields the site lacks. */
function toSiteFields(after: Partial<RangeFields>, keys: Array<keyof RangeFields>, profile: VillageRangeProfile): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const wixKey = profile.fields[key];
    if (wixKey && after[key] !== undefined) out[wixKey] = after[key];
  }
  return out;
}

/** Every village name an item carries, as matched. */
function itemKeys(item: WixDataItem, profile: VillageRangeProfile): string[] {
  const keys: string[] = [];
  for (const key of profile.titleKeys) {
    const value = item.data?.[key];
    if (typeof value === "string" && value.trim()) keys.push(villageKey(value));
  }
  return keys;
}

/**
 * What a run would write: each item matched to its village by name, the
 * fields the range says against the fields the item has. Pure; exported
 * for tests and the preview.
 */
export function planVillageUpdates(target: VillageRangeTarget, items: WixDataItem[], ranges: VillageRange[]): VillageRangePlan {
  const { profile } = target;
  const index = indexItems(items, profile);
  const plan: VillageRangePlan = {
    domain: target.domain,
    collectionId: target.collectionId,
    items: items.length,
    villages: ranges.length,
    updates: [],
    unchanged: [],
    unmatchedVillages: [],
    itemsWithoutAvailability: [],
  };
  const matched = new Set<string>();
  for (const range of ranges) {
    const item = index.get(range.key);
    if (!item) {
      plan.unmatchedVillages.push(range.village);
      continue;
    }
    matched.add(item.id);
    const after = rangeFields(range, profile);
    const before = currentFields(item, profile);
    const changed = RANGE_FIELD_KEYS.filter(
      (key) => profile.fields[key] && after[key] !== undefined && !sameFieldValue(before[key], after[key])
    );
    if (changed.length === 0) {
      plan.unchanged.push(titleOf(item, profile));
      continue;
    }
    plan.updates.push({
      itemId: item.id,
      title: titleOf(item, profile),
      village: range.village,
      plans: range.plans,
      listings: range.listings,
      before: toSiteFields(before, changed, profile),
      after: toSiteFields(after, changed, profile),
      changed: changed.map((key) => profile.fields[key] as string),
    });
  }
  // Items no range reached have nothing for sale: their ranges stay as
  // they are, the availability flag goes false so the villages page can
  // hide them, and the Build Your Home button goes grey. A second item of
  // a village that has a range (a draft copy, say) is not one of these:
  // it is left alone entirely.
  const rangeKeys = new Set(ranges.map((r) => r.key));
  for (const item of items) {
    if (matched.has(item.id)) continue;
    if (itemKeys(item, profile).some((k) => rangeKeys.has(k))) continue;
    plan.itemsWithoutAvailability.push(titleOf(item, profile));
    const before = currentFields(item, profile);
    const after = noAvailabilityFields(profile);
    const changed = RANGE_FIELD_KEYS.filter(
      (key) => profile.fields[key] && after[key] !== undefined && !sameFieldValue(before[key], after[key])
    );
    if (changed.length === 0) continue;
    plan.updates.push({
      itemId: item.id,
      title: titleOf(item, profile),
      village: titleOf(item, profile),
      plans: 0,
      listings: 0,
      before: toSiteFields(before, changed, profile),
      after: toSiteFields(after, changed, profile),
      changed: changed.map((key) => profile.fields[key] as string),
    });
  }
  plan.updates.sort((a, b) => a.title.localeCompare(b.title));
  plan.unchanged.sort();
  plan.itemsWithoutAvailability.sort();
  return plan;
}

interface FpSiteRow {
  id: string;
  wix_site_id: string | null;
  active: boolean | null;
}

/**
 * Whether a site is switched off, from its rows in the two sites tables:
 * its new-build row's flag where it has one, as every site here does; its
 * listings row's for a site with listings only. A site in neither is not
 * off, only without a Wix site id. Pure; exported for tests.
 */
export function switchedOff(fpSite: { active: boolean | null } | null, lsSite: { active: boolean | null } | null): boolean {
  if (fpSite) return fpSite.active === false;
  return lsSite ? lsSite.active === false : false;
}

/**
 * The rows a site's ranges are read from: its Floor Plans V2 rows that are
 * in Wix and not removed, and its live Homes for Sale rows. Also the Wix
 * site id, from whichever sites table has it. For a site that is switched
 * off: no rows and no Wix site id, so there is nothing to read it with.
 */
export async function loadVillageRows(domain: string): Promise<{ rows: VillageRow[]; wixSiteId: string | null; switchedOff: boolean }> {
  const rows: VillageRow[] = [];
  let wixSiteId: string | null = null;

  const [{ data: fpSite, error: fpSiteError }, { data: lsSite, error: lsSiteError }] = await Promise.all([
    supabase.from("fp_sites").select("id, wix_site_id, active").eq("domain", domain).maybeSingle(),
    supabase.from("ls_sites").select("id, wix_site_id, active").eq("domain", domain).maybeSingle(),
  ]);
  if (fpSiteError) throw new Error(`load floor plan site: ${errorMessage(fpSiteError)}`);
  if (lsSiteError) throw new Error(`load listings site: ${errorMessage(lsSiteError)}`);
  if (switchedOff(fpSite as FpSiteRow | null, lsSite as FpSiteRow | null)) return { rows: [], wixSiteId: null, switchedOff: true };

  if (fpSite) {
    const site = fpSite as FpSiteRow;
    wixSiteId = site.wix_site_id ?? wixSiteId;
    const [plans, communities] = await Promise.all([
      selectAll<FpPlanRow>("load floor plans", (from, to) =>
        supabase
          .from("fp_floor_plans")
          .select("community_id, price, sqft, beds, baths, home_type:record->>homeType, garages:record->>garages")
          .eq("site_id", site.id)
          .is("removed_at", null)
          .not("wix_record_id", "is", null)
          .order("id")
          .range(from, to)
      ),
      selectAll<{ id: string; name: string }>("load communities", (from, to) =>
        supabase.from("fp_communities").select("id, name").eq("site_id", site.id).order("id").range(from, to)
      ),
    ]);
    const nameOf = new Map(communities.map((c) => [c.id, c.name]));
    for (const plan of plans) {
      const village = nameOf.get(plan.community_id);
      if (!village) continue;
      rows.push({
        village,
        source: "plan",
        price: numberOrNull(plan.price),
        sqft: numberOrNull(plan.sqft),
        beds: numberOrNull(plan.beds),
        baths: numberOrNull(plan.baths),
        garages: garageCount(plan.garages),
        homeType: plan.home_type,
      });
    }
  }

  if (lsSite) {
    const site = lsSite as FpSiteRow;
    wixSiteId = wixSiteId ?? site.wix_site_id ?? null;
    const [siteListings, villages] = await Promise.all([
      selectAll<{ listing_id: string; village_id: string | null }>("load live listings", (from, to) =>
        supabase
          .from("ls_site_listings")
          .select("listing_id, village_id")
          .eq("site_id", site.id)
          .eq("state", "live")
          .is("removed_at", null)
          .order("id")
          .range(from, to)
      ),
      selectAll<{ id: string; name: string }>("load villages", (from, to) =>
        supabase.from("ls_villages").select("id, name").eq("site_id", site.id).order("id").range(from, to)
      ),
    ]);
    const villageOf = new Map(villages.map((v) => [v.id, v.name]));
    const ids = [...new Set(siteListings.map((l) => l.listing_id))];
    const listingOf = new Map<string, LsListingRow>();
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const { data, error } = await supabase
        .from("ls_listings")
        .select(
          "listing_id, list_price, living_area, bedrooms, bathrooms, property_sub_type, garage_spaces:raw->>GarageSpaces, garage_yn:raw->>GarageYN, baths_full:raw->>BathroomsFull, baths_half:raw->>BathroomsHalf"
        )
        .in("listing_id", chunk);
      if (error) throw new Error(`load listings: ${errorMessage(error)}`);
      for (const l of (data ?? []) as LsListingRow[]) listingOf.set(l.listing_id, l);
    }
    for (const sl of siteListings) {
      const village = sl.village_id ? villageOf.get(sl.village_id) : undefined;
      const listing = listingOf.get(sl.listing_id);
      if (!village || !listing) continue;
      rows.push({
        village,
        source: "listing",
        price: numberOrNull(listing.list_price),
        sqft: numberOrNull(listing.living_area),
        beds: numberOrNull(listing.bedrooms),
        baths: listingBaths(listing),
        garages: listingGarages(listing),
        homeType: listing.property_sub_type,
      });
    }
  }

  return { rows, wixSiteId, switchedOff: false };
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

interface FpPlanRow {
  community_id: string;
  price: number | string | null;
  sqft: number | null;
  beds: number | string | null;
  baths: number | string | null;
  /** record.homeType: the builder's words ("Attached Villa"). */
  home_type: string | null;
  /** record.garages: "2 car", "3-car", "2". */
  garages: string | null;
}

interface LsListingRow {
  listing_id: string;
  list_price: number | string | null;
  living_area: number | string | null;
  bedrooms: number | string | null;
  /** BathroomsTotalInteger: full and half baths counted alike, so the raw full/half pair is preferred. */
  bathrooms: number | string | null;
  property_sub_type: string | null;
  garage_spaces: string | null;
  garage_yn: string | null;
  baths_full: string | null;
  baths_half: string | null;
}

/** The first number in a garage text ("2 car", "3-Car Garage"); null when there is none. Exported for tests. */
export function garageCount(text: string | null | undefined): number | null {
  const m = (text ?? "").match(/\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/**
 * Bathrooms as a buyer counts them: full baths plus a half for each half
 * bath (2 full + 1 half is 2.5). The MLS total integer counts a half as a
 * whole, so it is the fallback only.
 */
export function listingBaths(l: Pick<LsListingRow, "bathrooms" | "baths_full" | "baths_half">): number | null {
  const full = numberOrNull(l.baths_full);
  if (full !== null) return full + 0.5 * (numberOrNull(l.baths_half) ?? 0);
  return numberOrNull(l.bathrooms);
}

/**
 * GarageSpaces when the listing gives it; 0 when it says there is no
 * garage; otherwise unknown. A listing that says it has a garage with 0
 * spaces contradicts itself (14310 Lilac Sky Terrace in Aurora, 2026-10-26:
 * GarageYN true, GarageSpaces 0, every neighbor 1 or 2) and is unknown
 * too, so an agent's blank never puts "0 Car" on a village.
 */
export function listingGarages(l: Pick<LsListingRow, "garage_spaces" | "garage_yn">): number | null {
  const spaces = numberOrNull(l.garage_spaces);
  const hasGarage = String(l.garage_yn ?? "").toLowerCase();
  if (spaces !== null && spaces > 0) return spaces;
  if (hasGarage === "false") return 0;
  if (spaces === 0 && hasGarage !== "true") return 0;
  return null;
}

export interface VillageRangeSyncResult {
  domain: string;
  collectionId: string;
  dryRun: boolean;
  /** The collection's field list gained a missing field (or would, on a dry run). */
  fieldAdded: boolean;
  plan: VillageRangePlan;
  /** Items written; on a dry run, none. */
  written: string[];
  /** Items whose write Wix refused, with the reason. */
  failed: Array<{ title: string; error: string }>;
  skipped?: string;
}

export interface SyncVillageRangesOptions {
  /** One site; every target when omitted. */
  domain?: string;
  /** Compute and compare, write nothing. */
  dryRun?: boolean;
  trigger: string;
}

/** Whether the collection lacks any of addedFields(profile); adds the missing ones (unless dryRun). */
async function ensureFields(wixSiteId: string, collectionId: string, profile: VillageRangeProfile, dryRun: boolean): Promise<boolean> {
  const collection = await getDataCollection(wixSiteId, collectionId);
  if (!collection) throw new Error(`${collectionId} not found on the site`);
  const have = new Set(collection.fields.map((f) => f.key));
  const missing = addedFields(profile).filter((f) => !have.has(f.key));
  if (missing.length === 0) return false;
  if (!dryRun) {
    await updateDataCollection(wixSiteId, { ...collection, fields: [...collection.fields, ...missing.map((f) => ({ ...f }))] });
    logger.info("Village ranges: fields added", { collectionId, fields: missing.map((f) => f.key) });
  }
  return true;
}

async function syncOne(target: VillageRangeTarget, dryRun: boolean): Promise<VillageRangeSyncResult> {
  const { rows, wixSiteId, switchedOff: off } = await loadVillageRows(target.domain);
  const ranges = aggregateVillageRanges(applyVillageAliases(rows, target.profile));
  const base = { domain: target.domain, collectionId: target.collectionId, dryRun, fieldAdded: false, written: [], failed: [] };
  const emptyPlan: VillageRangePlan = {
    domain: target.domain,
    collectionId: target.collectionId,
    items: 0,
    villages: ranges.length,
    updates: [],
    unchanged: [],
    unmatchedVillages: [],
    itemsWithoutAvailability: [],
  };
  // Before anything of the site's is read: a site that is off may hold
  // another site's content (a new site starts as a copy).
  if (off) return { ...base, plan: emptyPlan, skipped: "site is switched off; nothing read or written" };
  if (!wixSiteId) return { ...base, plan: emptyPlan, skipped: "site has no wix_site_id" };
  // An empty mirror is a broken read, not a market with nothing for sale:
  // writing from it would blank every village.
  if (ranges.length === 0) return { ...base, plan: emptyPlan, skipped: "no plans or listings loaded; nothing written" };

  const fieldAdded = await ensureFields(wixSiteId, target.collectionId, target.profile, dryRun);
  const items = await queryAllItems(wixSiteId, target.collectionId, { includeDrafts: true });
  const plan = planVillageUpdates(target, items, ranges);
  const result: VillageRangeSyncResult = { ...base, fieldAdded, plan };
  if (dryRun) return result;

  for (const update of plan.updates) {
    const item = items.find((i) => i.id === update.itemId);
    if (!item) continue;
    try {
      await updateItem(wixSiteId, target.collectionId, update.itemId, writePayload(item, update.after));
      result.written.push(update.title);
    } catch (error) {
      result.failed.push({ title: update.title, error: errorMessage(error) });
    }
  }
  logger.info("Village ranges written", {
    domain: target.domain,
    collectionId: target.collectionId,
    written: result.written.length,
    failed: result.failed.length,
    unchanged: plan.unchanged.length,
    unmatchedVillages: plan.unmatchedVillages,
  });
  return result;
}

/**
 * What a full-item update (PUT) sends for a row: the row as read, minus
 * Wix's own fields, plus the changed ones. One of Wix's fields is kept:
 * _publishStatus. An update that leaves it out publishes the row (Jeff,
 * 2026-10-27: several draft villages went live on a run), so a draft stays
 * a draft and a published row stays published. Exported for tests.
 */
export function writePayload(item: WixDataItem, after: Record<string, unknown>): WixItemData {
  const kept = Object.fromEntries(Object.entries(item.data ?? {}).filter(([k]) => !k.startsWith("_")));
  const status = item.data?._publishStatus;
  return { ...kept, ...after, ...(status ? { _publishStatus: status } : {}) };
}

/** Runs the sync for one site or all of them. Does not consult the enabled flag: the caller decides. */
export async function syncVillageRanges(opts: SyncVillageRangesOptions): Promise<VillageRangeSyncResult[]> {
  const targets = opts.domain ? VILLAGE_RANGE_TARGETS.filter((t) => t.domain === opts.domain) : VILLAGE_RANGE_TARGETS;
  if (opts.domain && targets.length === 0) throw new Error(`no village ranges target for ${opts.domain}`);
  const results: VillageRangeSyncResult[] = [];
  for (const target of targets) results.push(await syncOne(target, opts.dryRun === true));
  if (!opts.dryRun) await recordRun(opts.trigger, results);
  return results;
}

/** What the last run did, kept in system_settings for the status endpoint. */
export interface VillageRangesState {
  lastRunAt?: string;
  lastTrigger?: string;
  lastResults?: Array<{
    domain: string;
    written: number;
    failed: number;
    unchanged: number;
    unmatchedVillages: string[];
    skipped?: string;
  }>;
}

async function recordRun(trigger: string, results: VillageRangeSyncResult[]): Promise<void> {
  const state: VillageRangesState = {
    lastRunAt: new Date().toISOString(),
    lastTrigger: trigger,
    lastResults: results.map((r) => ({
      domain: r.domain,
      written: r.written.length,
      failed: r.failed.length,
      unchanged: r.plan.unchanged.length,
      unmatchedVillages: r.plan.unmatchedVillages,
      ...(r.skipped ? { skipped: r.skipped } : {}),
    })),
  };
  const { error } = await supabase.from("system_settings").update({ village_ranges_state: state }).eq("id", 1);
  if (error) logger.warn("Village ranges: state not recorded", { error: errorMessage(error) });
}

/**
 * The hook the syncs call when they finish: runs when the switch is on,
 * never throws (a range that did not update must not fail the sync that
 * called it). Returns what happened, for the caller's own summary.
 */
export async function refreshVillageRanges(trigger: string): Promise<{ skipped?: string; written?: number; failed?: number }> {
  try {
    const { data: settings, error } = await supabase.from("system_settings").select("village_ranges_enabled").eq("id", 1).single();
    if (error || !settings) return { skipped: "no settings row" };
    if (!settings.village_ranges_enabled) return { skipped: "village ranges disabled" };
    const results = await syncVillageRanges({ trigger });
    return {
      written: results.reduce((n, r) => n + r.written.length, 0),
      failed: results.reduce((n, r) => n + r.failed.length, 0),
    };
  } catch (error) {
    logger.error("Village ranges refresh failed", { trigger, error: errorMessage(error) });
    return { skipped: `failed: ${errorMessage(error)}` };
  }
}
