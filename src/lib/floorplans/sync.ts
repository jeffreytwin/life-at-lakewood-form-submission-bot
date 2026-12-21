// Sync core: runs one builder×community connection — extract, guard, diff
// against canonical plans, and queue pending changes. Used by the manual
// "Run scraper" button during builder onboarding and by the nightly loop.
//
// Guardrails enforced here:
// - Zero-result scrapes are failures: no diff, no removals, failure counted.
// - Removals require the plan to have been missing across runs (last_seen_at
//   older than 24h) AND a scrape covering >= 60% of the last known count.
//   A bunch at once is queued flagged as suspicious and checked again an
//   hour later: withdrawn if read again, else flagged double-checked
//   (removal-recheck.ts).
// - Rejections stick: a change identical to a rejected row is not re-queued.
// - A new plan or home with no price is not queued until it has one.
// - User-edited fields (manual overrides) are never proposed for reversion,
//   and the record an approved update writes keeps them (diff.ts).
// - Galleries are diffed too (photos and blueprints, in order), so a
//   builder's photo changes reach the site instead of freezing at the add.

import { withoutCommunityPictures } from "@/lib/floorplans/community-pictures";
import { withoutCommunityTour } from "@/lib/floorplans/community-tours";
import { supabase } from "@/lib/supabase/client";
import { logger } from "@/lib/shared/logger";
import { type NormalizedPlan } from "@/lib/floorplans/types";
import { extractTollBrothers, readTollPlanPage } from "@/lib/floorplans/extractors/toll-brothers";
import { extractWithClaude, extractWithRender } from "@/lib/floorplans/extractors/claude-extract";
import { extractLennar } from "@/lib/floorplans/extractors/lennar";
import { extractMeritage } from "@/lib/floorplans/extractors/meritage";
import { extractTaylorMorrison, readTaylorPlanPage } from "@/lib/floorplans/extractors/taylor-morrison";
import { extractMiHomes, isMiHomesPage } from "@/lib/floorplans/extractors/mi-homes";
import { extractMattamy } from "@/lib/floorplans/extractors/mattamy";
import { extractDrb } from "@/lib/floorplans/extractors/drb";
import { extractDrHorton } from "@/lib/floorplans/extractors/drhorton";
import { extractPulteGroup } from "@/lib/floorplans/extractors/pulte";
import { extractMpcAggregator } from "@/lib/floorplans/extractors/mpc-aggregator";
import { extractWestBay } from "@/lib/floorplans/extractors/westbay";
import { extractKb } from "@/lib/floorplans/extractors/kb";
import { extractHighland } from "@/lib/floorplans/extractors/highland";
import { extractStanleyMartin } from "@/lib/floorplans/extractors/stanley-martin";
import { extractArHomes } from "@/lib/floorplans/extractors/arhomes";
import { extractCardel } from "@/lib/floorplans/extractors/cardel";
import { comparedFields, fieldChanges, mergeForUpdate, splitOnItsOwn, withDescriptionFrom, withPlainDescription, withPriceFrom, type CanonicalRecord } from "@/lib/floorplans/diff";
import { withKnownTours } from "@/lib/floorplans/tours";
import { decideRemovals, doubleCheckedFlag, recheckTime, suspiciousFlag, type RemovalDecision } from "@/lib/floorplans/removal-recheck";
import { goneModels, withoutDeadTours } from "@/lib/floorplans/dead-tours";
import { refusedTours, withoutRefusedTours } from "@/lib/floorplans/tour-review";
import { alreadyFiled, filedAsBefore, knownRecordsOf, type FiledHome } from "@/lib/floorplans/home-identity";
import { linkQuickMoveIns, withLinksAsRead, withPlanPicturesOnHomes, withPlanTypesOnHomes, withQuickMoveInPictures, withQuickMoveInPrices } from "@/lib/floorplans/quick-move-ins";
import { countAfterShortfall, countKept, countToMeet, describeCoverage, shortSinceAfter } from "@/lib/floorplans/coverage";
import { withRememberedScore } from "@/lib/floorplans/scores";
import { builderDefaults, standardizePlan, withFiledPlanKeys, withPlanNamePrefix } from "@/lib/floorplans/standardize";
import { NAMED_PICTURE_BUILDERS, withoutBadges, withoutBanners, withoutOtherPlansPictures } from "@/lib/floorplans/stray-pictures";
import { withoutSoldHomes } from "@/lib/floorplans/sold-homes";
import { SERIES_BUILDERS, withSeriesLabels } from "@/lib/floorplans/series-labels";
import { homesOfPlan, keptForTheirHomes, withFormerPictures, withStandIns, type StandInRule } from "@/lib/floorplans/stand-ins";
import { fetchOrRender, planPageCandidates, withPlanPageDescription } from "@/lib/floorplans/stand-in-pages";
import { heldUntilPriced, rejectionStillApplies } from "@/lib/floorplans/approval";
import { neutralizeDescriptions, withDescriptions } from "@/lib/floorplans/description";
import { inKnownOrder, withKnownSpellings, withScrapedPictures } from "@/lib/floorplans/pictures";
import { AUTO_RUN } from "@/lib/floorplans/run-state";
import { runContext, withRunContext } from "@/lib/floorplans/run-context";
import { runTotals } from "@/lib/floorplans/ai-usage";
import { labelPhotos, rememberedRooms, unseenLeads, withLookedAtRooms } from "@/lib/floorplans/photo-rooms";
import { listedPictures, picturesOnWix, unwrittenPictureChanges } from "@/lib/floorplans/pictures-on-wix";
import { CONFIRMED_LABELS, confirmChanges, keepSightings, loadSightings, waitingValues, type Confirmation, type Sighting } from "@/lib/floorplans/confirm-reads";
import { runFileBudget, withSameFilesAsRecord } from "@/lib/floorplans/same-files";

type Extractor = (params: Record<string, unknown>) => Promise<NormalizedPlan[]>;

// Lee Wetherington's real site (lwhomes.com; leewetherington.com is an
// empty JS shell) lists all its for-sale homes on one shared /listings/
// page — routed through the generic Claude engine with the community
// pinned in the hint so each connection only sees its own homes. That page
// now draws its homes after it loads ("carries no prices or sizes without
// its scripts", 2026-09-23), so it is read through the browser.
const extractLeeWetherington: Extractor = (params) => {
  const communityName = String(params.communityName ?? "");
  const shortName = communityName.split(/\s*-\s*/).pop() ?? communityName;
  return extractWithRender({
    url: typeof params.url === "string" && params.url ? params.url : "https://lwhomes.com/listings/",
    hint: `The page lists Lee Wetherington homes across several communities. Only report homes/plans located in the "${shortName}" community; ignore every other community. If none are listed for it, report an empty list.`,
  });
};

// Builder-specific engines take precedence (bespoke json_api parsers);
// everything else falls back to its extraction_method's generic engine.
const BUILDER_EXTRACTORS: Record<string, Extractor> = {
  "Toll Brothers": extractTollBrothers,
  Lennar: extractLennar,
  "Meritage Homes": extractMeritage,
  "Taylor Morrison": extractTaylorMorrison,
  "Mattamy Homes": extractMattamy,
  "DRB Homes": extractDrb,
  "D.R. Horton": extractDrHorton,
  // PulteGroup's brands share one site and its feeds (pulte.ts); Del Webb's
  // communities are filed under Pulte Homes. DiVosta is a builder of its
  // own, as Centex is (Jeff, 2026-12-21: Talon Preserve is DiVosta's, and
  // Del Webb stays under Pulte); divosta.com serves the same two feeds.
  "Pulte Homes": extractPulteGroup,
  "Centex Homes": extractPulteGroup,
  "DiVosta Homes": extractPulteGroup,
  "Lee Wetherington": extractLeeWetherington,
  // WestBay's pages draw their plans from its own feeds (westbay.ts).
  "Homes by WestBay": extractWestBay,
  // KB writes every plan card's record into its page (kb.ts).
  "KB Home": extractKb,
  // AR Homes' plans are listed by village on Lakewood Ranch's home finder and read off arhomes.com (arhomes.ts).
  "Arthur Rutenberg": extractArHomes,
  // Cardel's homes for sale are on Florida's quick move-ins page (cardel.ts).
  "Cardel Homes": extractCardel,
  // Highland's pages post to a feed for their plans and homes (highland.ts).
  "Highland Homes": extractHighland,
  // Stanley Martin's pages are drawn from its own feeds, its floor plans
  // only behind a tab a browser would have to click (stanley-martin.ts).
  "Stanley Martin": extractStanleyMartin,
  // Builders that block their own sites — sourced from the master-planned-
  // community aggregators instead (a different origin, so the blocks don't
  // apply). Wellen Park (default) is server-rendered and covers ICI (Oakbend
  // + Palmera). Communities that live in Lakewood Ranch (M/I
  // Sweetwater/Nautique, Neal Signature) need extractor_params.source =
  // "lakewoodranch" once that site's client-rendered list is reachable.
  // An M/I connection whose url is M/I's own page is read off M/I's plan
  // feed (mi-homes.ts): Seaire and Creeks Edge at Twin Rivers, on no such
  // list, and Palmera, whose Wellen Park listing served a stale copy of
  // M/I's homes, prices and pictures one night (Jeff, 2026-10-07).
  "M/I Homes": (params) => (isMiHomesPage(params.url) ? extractMiHomes(params) : extractMpcAggregator(params)),
  "ICI Homes": extractMpcAggregator,
  "Neal Signature Homes": extractMpcAggregator,
};

const METHOD_EXTRACTORS: Record<string, Extractor> = {
  fetch_claude: extractWithClaude,
  // Builders whose pages carry nothing without their scripts (Richmond
  // American's Blazor site): the same engine, read through a browser.
  render_claude: extractWithRender,
  // A master-planned community's own listings (mpc-aggregator.ts), for a
  // connection whose builder's site will not be read: Neal Signature's
  // Everly is behind a bot challenge, and Wellen Park lists its homes
  // (2026-09-23). extractor_params.url is then the listing page, and
  // builderSlug the builder as the listing names it.
  mpc_aggregator: extractMpcAggregator,
};

// Builders whose extractor works from API ids rather than a page URL —
// URL auto-discovery is skipped (their pages block non-browser fetches,
// which would fail discovery's verification step and abort the run).
export const URLLESS_BUILDERS = new Set([
  "Meritage Homes", "DRB Homes", "Lee Wetherington",
  "M/I Homes", "ICI Homes", "Neal Signature Homes",
]);

/**
 * How a run's 300 seconds are spent. The builder's pages are read for the
 * first 210; a page not started by then is left for the next run (the
 * plan says its page went unread, and the diff keeps what an earlier run
 * found — diff.ts). Descriptions are reworded until 250; the rest is the
 * comparing and queueing. Before this a big community simply ran out of
 * time and the whole run was lost: Perry's Star Farms read for 306
 * seconds, and a first run would then have reworded thirty-odd
 * descriptions one after another on top (2026-09-23).
 */
export const RUN_READ_MS = 210_000;
export const RUN_PREPARE_MS = 250_000;

/** The reading time a second try needs left in the run: a page drawn in a browser and read by Claude, with room to spare. */
export const RETRY_NEEDS_MS = 60_000;
/** How long a second try waits, so a page that was slow to draw has had time to. */
const RETRY_PAUSE_MS = 5_000;

/**
 * Whether a run that read nothing, or failed reading, has the time to read
 * once more before it counts as a failure. Pure; exported for tests.
 */
export function timeForAnotherRead(startedAt: number, now = Date.now()): boolean {
  return startedAt + RUN_READ_MS - now >= RETRY_NEEDS_MS + RETRY_PAUSE_MS;
}

/**
 * The builder's plans, read a second time where the first read found none
 * or failed and the run has the time. Neal Signature's Waterbury Park was
 * drawn once without its plan cards (a list read of 1.5 seconds that found
 * nothing, where the same page gave four plans that afternoon), the run
 * counted it a failure, and nothing tried again until the next night —
 * the alert went up on one bad draw (Jeff, 2026-09-30: "shouldn't this try
 * to self-heal"). A page that is broken fails twice and alerts as before.
 * Exported for tests.
 */
export async function readTwice(
  read: () => Promise<NormalizedPlan[]>,
  startedAt: number,
  where: { builder: string; community: string },
  pause: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
): Promise<NormalizedPlan[]> {
  let first: NormalizedPlan[] | null = null;
  let failure: unknown = null;
  try {
    first = await read();
    if (first.length > 0) return first;
  } catch (error) {
    failure = error;
  }
  if (!timeForAnotherRead(startedAt)) {
    if (failure) throw failure;
    return first ?? [];
  }
  logger.warn("A run read no plans; reading once more before it counts as a failure", {
    ...where,
    error: failure instanceof Error ? failure.message : failure ? String(failure) : null,
  });
  await pause(RETRY_PAUSE_MS);
  return read();
}

/** Builders read through a browser though their method says otherwise: their own engine renders. */
const BROWSER_BUILDERS = new Set(["Lee Wetherington"]);

/**
 * Whether a builder's run renders pages in a browser. Such runs share one
 * browser per process and take minutes, so the nightly loop starts one only
 * with most of a tick left, and never two at once.
 */
export function readsThroughBrowser(builderName: string, method: string | null, params?: Record<string, unknown> | null): boolean {
  const engine = connectionEngine(params);
  if (engine) return engine === "render_claude";
  return method === "render_claude" || BROWSER_BUILDERS.has(builderName);
}

export function resolveExtractor(builderName: string, method: string | null): Extractor | null {
  return BUILDER_EXTRACTORS[builderName] ?? (method ? METHOD_EXTRACTORS[method] : null) ?? null;
}

/**
 * The engine one connection is read with, where it differs from its
 * builder's: extractor_params.engine. M/I's Wellen Park homes come from
 * Wellen Park's own listings, but its Lakewood Ranch communities are on no
 * such list and are read off M/I's pages in a browser (Sweetwater,
 * Nautique at Waterside; 2026-09-23).
 */
function connectionEngine(params?: Record<string, unknown> | null): string | null {
  const engine = params?.engine;
  return typeof engine === "string" && METHOD_EXTRACTORS[engine] ? engine : null;
}

/** The extractor for one connection: its own engine if it names one, else its builder's. */
export function extractorFor(builderName: string, method: string | null, params?: Record<string, unknown> | null): Extractor | null {
  const engine = connectionEngine(params);
  return engine ? METHOD_EXTRACTORS[engine] : resolveExtractor(builderName, method);
}

/** Whether a connection is read from ids rather than a page: its builder's engine needs none, and it names no engine of its own. */
export function readsWithoutPage(builderName: string, params?: Record<string, unknown> | null): boolean {
  return URLLESS_BUILDERS.has(builderName) && !connectionEngine(params);
}

export interface RunResult {
  /** partial: plans came back, but far fewer than last time (coverage.ts); counted as a failure, removals held. */
  status: "ok" | "partial" | "failed" | "skipped";
  detail: string;
  plans?: number;
  queued?: number;
}

async function setRunStatus(
  connectionId: string,
  status: string,
  planCount: number | null,
  failed: boolean,
  extra: Record<string, unknown> = {}
) {
  const updates: Record<string, unknown> = {
    ...extra,
    last_run_at: new Date().toISOString(),
    last_run_status: status.slice(0, 300),
  };
  if (planCount != null) updates.last_plan_count = planCount;
  if (failed) {
    const { data } = await supabase
      .from("fp_builder_communities")
      .select("consecutive_failures")
      .eq("id", connectionId)
      .single();
    updates.consecutive_failures = (data?.consecutive_failures ?? 0) + 1;
  } else {
    updates.consecutive_failures = 0;
  }
  await supabase.from("fp_builder_communities").update(updates).eq("id", connectionId);
}

/** What a run spent on Claude, as the connection's row keeps it (ai-usage.ts); nothing where the tally cannot be read. */
async function spentOn(runId: string): Promise<Record<string, unknown>> {
  const totals = await runTotals(runId);
  return totals ? { last_run_reads: totals.reads, last_run_cached: totals.cached, last_run_cost_cents: totals.costCents } : {};
}

interface ChangeAsked {
  siteId: string;
  communityId: string;
  builderId: string;
  planKey: string;
  changeType: "add" | "update" | "remove";
  fieldChanged?: string;
  newValue?: string | null;
  proposedRecord?: NormalizedPlan | null;
}

/**
 * Whether an identical change was rejected and the rejection still holds:
 * rejections stick, but for a price. A price read off the builder is
 * proposed whenever it differs from the record, at a value rejected before
 * or not (Jeff, 2026-10-15: "It's important that we reflect the current
 * price from the builder"); one rejected before goes to a person rather
 * than being approved on its own (runConnection).
 *
 * A price taken away is not the builder's price, and its rejection sticks:
 * Homes by Towne shows Banyan only as "Low $500s", which is read as no
 * price (statedPrice), and the queue proposed $502,900 → nothing every
 * night, rejected each morning (Jeff, 2026-11-13). Once the page gives a
 * price again, that price is proposed as any other.
 */
export async function stillRejected(args: ChangeAsked): Promise<boolean> {
  if (args.changeType === "update" && args.fieldChanged === "price" && !priceTakenAway(args.newValue)) return false;
  return rejectedBefore(args);
}

/** Whether a price change proposes no price at all. Pure; exported for tests. */
export function priceTakenAway(newValue: string | null | undefined): boolean {
  return !newValue?.trim();
}

/** Whether an identical change was rejected, and the rejection still holds for it. */
async function rejectedBefore(args: ChangeAsked): Promise<boolean> {
  const fieldKey = args.fieldChanged ?? null;
  // Identical = same plan + change type + field + proposed new value. A
  // rejected new plan comes back once the builder fills in something it
  // lacked (approval.ts, rejectionStillApplies): a plan rejected for
  // having no bedrooms is queued again when it has them.
  let rejectedQuery = supabase
    .from("fp_pending_changes")
    .select("id, proposed_record")
    .eq("site_id", args.siteId)
    .eq("community_id", args.communityId)
    .eq("builder_id", args.builderId)
    .eq("plan_key", args.planKey)
    .eq("change_type", args.changeType)
    .eq("status", "rejected")
    .limit(1);
  rejectedQuery = fieldKey === null
    ? rejectedQuery.is("field_changed", null)
    : rejectedQuery.eq("field_changed", fieldKey);
  rejectedQuery = args.newValue == null
    ? rejectedQuery.is("new_value", null)
    : rejectedQuery.eq("new_value", args.newValue);
  const { data: rejected } = await rejectedQuery;
  const holds = (rejected ?? []).some(
    (r) => args.changeType !== "add" || rejectionStillApplies(r.proposed_record, args.proposedRecord)
  );
  return holds;
}

/**
 * A pending change the run no longer finds is out of date: the builder put
 * the price back, or the run reads the page the way the record already has
 * it (a description read without its closing sentence, 2026-09-25). One
 * that nobody has touched is taken off the queue; one a person edited
 * stays for them to decide.
 */
async function withdrawOutdated(
  ids: { siteId: string; communityId: string; builderId: string; planKey: string },
  compared: string[],
  changes: { label: string }[],
  current: NormalizedPlan
): Promise<void> {
  const found = new Set(changes.map((c) => c.label));
  const outdated = compared.filter((label) => !found.has(label));
  if (!outdated.length) return;
  const { data: rows } = await supabase
    .from("fp_pending_changes")
    .select("id, proposed_record")
    .match({ site_id: ids.siteId, community_id: ids.communityId, builder_id: ids.builderId, plan_key: ids.planKey, change_type: "update", status: "pending" })
    .in("field_changed", outdated);
  const already = new Set(current.userEditedFields ?? []);
  const untouched = (rows ?? []).filter((r) => {
    const edited = (r.proposed_record as NormalizedPlan | null)?.userEditedFields ?? [];
    return edited.every((f) => already.has(f));
  });
  if (!untouched.length) return;
  const { error } = await supabase.from("fp_pending_changes").delete().in("id", untouched.map((r) => r.id));
  if (error) logger.warn("Outdated pending changes could not be withdrawn", { planKey: ids.planKey, error: error.message });
}

/** A change that was taken: approved by a person or on its own, written or about to be. */
const TAKEN_STATUSES = ["approved", "approving", "synced", "synced_draft"];

/**
 * Whether a price is one the plan had before and moved off: a change of
 * its price from this very value was taken. Such a price goes to a person
 * rather than being approved on its own (runConnection). A builder does
 * take a price back, when an offer ends; so does a list that is not the
 * live one. Wellen Park's old copy of its listings carried the prices of
 * September, and three times (11-12, 11-16, 12-17) the 2 am run wrote
 * Kelli back to $880,900 from $910,900 and Breckenridge to $1,014,900
 * from $1,044,900 at ICI's Palmera, on the site until a run of the live
 * list put them right in the day (Jeff, 2026-12-17). Waiting in the
 * queue, such a price is withdrawn by the next run that reads the record's
 * own again (withdrawOutdated). Exported for tests.
 */
export async function priceHadBefore(args: {
  siteId: string;
  communityId: string;
  builderId: string;
  planKey: string;
  newValue: string | null | undefined;
}): Promise<boolean> {
  const price = args.newValue?.trim();
  if (!price) return false;
  const { data } = await supabase
    .from("fp_pending_changes")
    .select("id")
    .match({
      site_id: args.siteId, community_id: args.communityId, builder_id: args.builderId,
      plan_key: args.planKey, change_type: "update", field_changed: "price", old_value: price,
    })
    .in("status", TAKEN_STATUSES)
    .limit(1);
  return (data ?? []).length > 0;
}

/** Whether anything of the plan's other than its price is waiting for a person. */
async function othersWaiting(ids: { siteId: string; communityId: string; builderId: string; planKey: string }): Promise<boolean> {
  const { data } = await supabase
    .from("fp_pending_changes")
    .select("id, field_changed")
    .match({ site_id: ids.siteId, community_id: ids.communityId, builder_id: ids.builderId, plan_key: ids.planKey })
    .in("status", ["pending", "approving"])
    .limit(5);
  return (data ?? []).some((r) => r.field_changed !== "price");
}

/**
 * A change approved without a review: recorded as approved, for the sync
 * tick to write to Wix (applyAutoApproved). One waiting per plan and field.
 */
async function approveOnItsOwn(args: {
  siteId: string;
  communityId: string;
  builderId: string;
  planKey: string;
  fieldChanged: string;
  oldValue: string | null;
  newValue: string | null;
  proposedRecord: NormalizedPlan;
  wixRecordId: string;
  floorPlanId: string;
  runId: string;
}): Promise<void> {
  const row = {
    site_id: args.siteId,
    community_id: args.communityId,
    builder_id: args.builderId,
    floor_plan_id: args.floorPlanId,
    plan_key: args.planKey,
    change_type: "update",
    field_changed: args.fieldChanged,
    old_value: args.oldValue,
    new_value: args.newValue,
    proposed_record: args.proposedRecord,
    wix_record_id: args.wixRecordId,
    run_id: `${AUTO_RUN}${args.runId}`,
    status: "approved",
    updated_at: new Date().toISOString(),
  };
  const { data: waiting } = await supabase
    .from("fp_pending_changes")
    .select("id")
    .match({ site_id: args.siteId, community_id: args.communityId, builder_id: args.builderId, plan_key: args.planKey, field_changed: args.fieldChanged, status: "approved" })
    .like("run_id", `${AUTO_RUN}%`)
    .maybeSingle();
  const { error } = waiting
    ? await supabase.from("fp_pending_changes").update(row).eq("id", waiting.id)
    : await supabase.from("fp_pending_changes").insert(row);
  if (error) logger.warn("Change approved without review could not be recorded", { planKey: args.planKey, error: error.message });
}

/**
 * A pending addition of a plan the builder still gives no price, taken off
 * the queue: new plans wait for a price before a person sees them
 * (heldUntilPriced). One a person has priced in the edit overlay stays.
 */
async function withdrawUnpricedAdd(ids: { siteId: string; communityId: string; builderId: string; planKey: string }): Promise<void> {
  const { data: adds } = await supabase
    .from("fp_pending_changes")
    .select("id, proposed_record")
    .match({ site_id: ids.siteId, community_id: ids.communityId, builder_id: ids.builderId, plan_key: ids.planKey, change_type: "add", status: "pending" });
  const stale = (adds ?? []).filter((a) => heldUntilPriced(a.proposed_record));
  if (!stale.length) return;
  const { error } = await supabase.from("fp_pending_changes").delete().in("id", stale.map((a) => a.id));
  if (error) logger.warn("Addition of a plan with no price could not be withdrawn", { planKey: ids.planKey, error: error.message });
}

/** Queue one change unless an identical one was rejected or already pending. */
/** Pending additions of homes the site already has under another name (alreadyFiled), taken out of the queue. */
async function withdrawRefiledAdds(ids: { siteId: string; communityId: string; builderId: string }, filed: FiledHome[]): Promise<void> {
  const { data: adds } = await supabase
    .from("fp_pending_changes")
    .select("id, plan_key, proposed_record")
    .match({ site_id: ids.siteId, community_id: ids.communityId, builder_id: ids.builderId, change_type: "add", status: "pending" });
  const stale = (adds ?? []).filter((a) => alreadyFiled({ ...(a.proposed_record as NormalizedPlan), planKey: a.plan_key }, filed));
  if (!stale.length) return;
  const { error } = await supabase.from("fp_pending_changes").delete().in("id", stale.map((a) => a.id));
  if (error) logger.warn("Additions of homes already on the site could not be withdrawn", { error: error.message });
  else logger.info("Withdrew additions of homes already on the site", { keys: stale.map((a) => a.plan_key) });
}

/**
 * The pending removals, of those given, for plans the run still read: the
 * builder lists the plan again, so its removal no longer holds. Pure;
 * exported for tests.
 */
export function outdatedRemovals<T extends { plan_key: string }>(removals: T[], scrapedKeys: Set<string>): T[] {
  return removals.filter((r) => scrapedKeys.has(r.plan_key));
}

/**
 * Pending removals of plans the run read, taken off the queue: a plan the
 * builder lists again is not one to remove. Lennar's "Future release"
 * plans were left out of runs for an afternoon and their removals queued,
 * then kept after all (Jeff, 2026-10-09); the queue held them until a
 * person rejected each, and a rejection sticks (stillRejected).
 */
async function withdrawOutdatedRemovals(ids: { siteId: string; communityId: string; builderId: string }, scrapedKeys: Set<string>): Promise<void> {
  const { data: removals } = await supabase
    .from("fp_pending_changes")
    .select("id, plan_key")
    .match({ site_id: ids.siteId, community_id: ids.communityId, builder_id: ids.builderId, change_type: "remove", status: "pending" });
  const stale = outdatedRemovals(removals ?? [], scrapedKeys);
  if (!stale.length) return;
  const { error } = await supabase.from("fp_pending_changes").delete().in("id", stale.map((r) => r.id));
  if (error) logger.warn("Removals of plans the builder still lists could not be withdrawn", { error: error.message });
  else logger.info("Withdrew removals of plans the builder still lists", { keys: stale.map((r) => r.plan_key) });
}

export async function queueChange(args: {
  siteId: string;
  communityId: string;
  builderId: string;
  planKey: string;
  changeType: "add" | "update" | "remove";
  fieldChanged?: string;
  oldValue?: string | null;
  newValue?: string | null;
  proposedRecord?: NormalizedPlan | null;
  wixRecordId?: string | null;
  floorPlanId?: string | null;
  runId: string;
  /** A note for the person who reviews the change (removal-recheck.ts); left as it is when not given. */
  reviewFlag?: string;
}): Promise<boolean> {
  const fieldKey = args.fieldChanged ?? null;
  if (await stillRejected(args)) return false;

  // Dedupe against an existing pending row for the same logical change.
  let pendingQuery = supabase
    .from("fp_pending_changes")
    .select("id")
    .eq("site_id", args.siteId)
    .eq("community_id", args.communityId)
    .eq("builder_id", args.builderId)
    .eq("plan_key", args.planKey)
    .in("status", ["pending", "approving"]);
  pendingQuery = fieldKey === null
    ? pendingQuery.is("field_changed", null)
    : pendingQuery.eq("field_changed", fieldKey);
  const { data: existing } = await pendingQuery.maybeSingle();

  const row = {
    site_id: args.siteId,
    community_id: args.communityId,
    builder_id: args.builderId,
    floor_plan_id: args.floorPlanId ?? null,
    plan_key: args.planKey,
    change_type: args.changeType,
    field_changed: fieldKey,
    old_value: args.oldValue ?? null,
    new_value: args.newValue ?? null,
    proposed_record: args.proposedRecord ?? null,
    wix_record_id: args.wixRecordId ?? null,
    run_id: args.runId,
    updated_at: new Date().toISOString(),
    ...(args.reviewFlag ? { review_flag: args.reviewFlag } : {}),
  };
  if (existing) {
    await supabase.from("fp_pending_changes").update(row).eq("id", existing.id);
  } else {
    const { error } = await supabase.from("fp_pending_changes").insert(row);
    if (error) throw new Error(`queue insert: ${error.message}`);
  }
  return true;
}

/** Engines that can read one plan's own page in full: what a stand-in plan built from a home gets (stand-ins.ts). */
const PAGE_READERS: Record<string, (plan: NormalizedPlan) => Promise<NormalizedPlan>> = {
  "Toll Brothers": readTollPlanPage,
  "Taylor Morrison": readTaylorPlanPage,
};

/** The plan with everything its own page adds, when the builder's engine can read one; unchanged otherwise. */
export async function readPlanInFull(builderName: string, plan: NormalizedPlan): Promise<NormalizedPlan> {
  const reader = PAGE_READERS[builderName];
  return reader ? reader(plan) : plan;
}

/** How long a stand-in's own page may take to read where the caller set no deadline. */
const STAND_IN_PAGE_MS = 90_000;

/**
 * A stand-in plan read in full: its builder's own reader where there is
 * one (Toll's model page, Taylor's), then its own page's description where
 * that page can be found (stand-in-pages.ts). Past the deadline the page
 * is left unread rather than read in a hurry.
 */
export async function readStandInInFull(
  builderName: string,
  plan: NormalizedPlan,
  listed: NormalizedPlan[],
  homes: NormalizedPlan[],
  deadline: number
): Promise<NormalizedPlan> {
  if (PAGE_READERS[builderName]) return readPlanInFull(builderName, plan);
  const candidates = planPageCandidates(plan, listed, homes);
  if (!candidates.length) return plan;
  if (Date.now() >= deadline) return { ...plan, pageUnread: true };
  return withPlanPageDescription(plan, candidates, fetchOrRender(deadline));
}

interface PlanScopeIds {
  site_id: string;
  community_id: string;
  builder_id: string;
}

/**
 * The stand-in rules for a connection (fp_stand_in_plans): the plans a
 * person asked to build from their quick move-ins. A table that cannot be
 * read costs the rules, never the run.
 */
export async function loadStandInRules(scope: PlanScopeIds): Promise<StandInRule[]> {
  const { data, error } = await supabase
    .from("fp_stand_in_plans")
    .select("plan_key, plan_name, source_plan_key")
    .match(scope);
  if (error) {
    logger.warn("Stand-in rules could not be read", { scope, error: error.message });
    return [];
  }
  return (data ?? []).map((r) => ({ planKey: r.plan_key, planName: r.plan_name, sourcePlanKey: r.source_plan_key }));
}

/**
 * The records of plans the site had and has no longer, by plan key: the
 * latest removed of each (fp_floor_plans keeps a removed plan's row). Not
 * a home's record. Records that cannot be read cost the pictures, never
 * the run.
 */
export async function loadFormerRecords(scope: PlanScopeIds, planKeys: string[]): Promise<Map<string, Partial<NormalizedPlan>>> {
  const former = new Map<string, Partial<NormalizedPlan>>();
  if (!planKeys.length) return former;
  const { data, error } = await supabase
    .from("fp_floor_plans")
    .select("plan_key, record, removed_at")
    .match(scope)
    .in("plan_key", planKeys)
    .order("removed_at", { ascending: false });
  if (error) {
    logger.warn("Removed plans' records could not be read", { scope, error: error.message });
    return former;
  }
  for (const row of (data ?? []) as { plan_key: string; record: Partial<NormalizedPlan> | null; removed_at: string | null }[]) {
    if (!row.removed_at || !row.record || row.record.quickMoveIn || former.has(row.plan_key)) continue;
    former.set(row.plan_key, row.record);
  }
  return former;
}

/**
 * The most lead pictures one run looks at itself (preparePlans): three
 * requests side by side, fifteen pictures apiece (photo-rooms.ts). A
 * community turned on with more homes than that has the rest looked at by
 * its next run.
 */
const LEADS_LOOKED_AT_PER_RUN = 45;

/** How long a run waits on that look, and never past the time it has to prepare its plans. */
const LEAD_LOOK_MS = 60_000;

/**
 * What a run makes of the plans its extractor read, before anything is
 * compared or queued: the site's standard fields, quick move-ins tied to
 * their plans, stand-ins, descriptions. Reads settings and stand-in rules
 * but writes nothing, so the connection check (scripts/floorplan-
 * connection-check.ts) sees exactly what a run would queue.
 */
export async function preparePlans(
  scraped: NormalizedPlan[],
  scope: { site: { id: string }; community: { id: string; name: string }; builder: { id: string; name: string } },
  opts: {
    rewordDescriptions?: boolean;
    deadline?: number;
    /** The records the connection already has, by plan key: their pictures' addresses are kept (withKnownSpellings). */
    known?: Map<string, Partial<NormalizedPlan> | null>;
    /** The rows those records come from, so a home read under another name finds its own (knownRecordsOf). */
    filed?: FiledHome[];
    /**
     * Whether a builder's own lead picture nobody has looked at may be
     * looked at here, where a picture already seen to be the front would
     * take its place (photo-rooms.ts, unseenLeads). A run asks for it; the
     * connection check does not, and so still writes nothing.
     */
    lookAtLeads?: boolean;
  } = {}
): Promise<NormalizedPlan[]> {
  const { site, community, builder } = scope;
  // A home the builder marks sold is not on offer: left out, it comes up
  // for removal (sold-homes.ts).
  let plans = withoutSoldHomes(scraped);
  // Every plan reads the way the site files it (one of five home types,
  // the larger end of a bed or bath range; standardize.ts), then each
  // quick move-in learns its base plan and each base plan learns whether
  // it has any (the Wellen Park / Parrish way, quick-move-ins.ts).
  // A base plan the builder gave no price takes its cheapest quick
  // move-in's until the builder prices it (Jeff, 2026-09-20).
  const link = (list: NormalizedPlan[]) => withQuickMoveInPictures(withQuickMoveInPrices(linkQuickMoveIns(list)));
  // The home type of a plan whose builder's pages do not say: the
  // community's setting, then the builder's (Builder Connections; Jeff,
  // 2026-09-22: Stock builds single-family homes and its pages name no type
  // at all; 2026-10-14: set per community, and never guessed).
  const [{ data: settings }, { data: connection }] = await Promise.all([
    supabase.from("fp_builders").select("engine_config").eq("id", builder.id).maybeSingle(),
    supabase.from("fp_builder_communities").select("home_type").match({ builder_id: builder.id, community_id: community.id }).maybeSingle(),
  ]);
  const defaults = builderDefaults(settings?.engine_config as Record<string, unknown> | null, connection?.home_type);
  // A plan the builder keeps (stand-ins.ts), read before linking so a plan
  // named by its number takes the key it is filed under.
  const rules = await loadStandInRules({ site_id: site.id, community_id: community.id, builder_id: builder.id });
  // As read, before linking: a second link once the stand-ins are in starts from these (withLinksAsRead).
  // One key for a plan however the page names it that night: Adams' "1512"
  // is its "Plan 1512" (standardize.ts, withFiledPlanKeys).
  const taken = new Set([...(opts.known?.keys() ?? []), ...(opts.filed ?? []).map((f) => f.plan_key), ...rules.map((r) => r.planKey)]);
  const asRead = withFiledPlanKeys(plans.map((plan) => standardizePlan(plan, defaults)), builder.name, taken);
  plans = link(asRead);
  // The community's own pictures, filed in every plan's gallery, are taken
  // back out (community-pictures.ts).
  plans = withoutCommunityPictures(plans);
  // Nor a badge (Newsweek's "Most Trustworthy"), nor a page's banner, nor,
  // where a builder's pages show the community's other plans, their
  // pictures (stray-pictures.ts).
  plans = withoutBanners(withoutBadges(plans));
  if (NAMED_PICTURE_BUILDERS.has(builder.name)) plans = withoutOtherPlansPictures(plans);
  // A plan the builder no longer lists but a person asked to keep, built
  // from its homes on offer (stand-ins.ts): each is read from the home's own
  // page so it carries every picture, then linked like the rest.
  const listed = plans.filter((p) => !p.quickMoveIn);
  const standIns = withStandIns(plans, rules);
  if (standIns.standIns.length) {
    const deadline = opts.deadline ?? Date.now() + STAND_IN_PAGE_MS;
    const filled = await Promise.all(
      standIns.standIns.map(async (p) => {
        const rule = rules.find((r) => r.planKey === p.planKey);
        const homes = rule ? homesOfPlan(rule, plans) : [];
        try {
          return await readStandInInFull(builder.name, p, listed, homes, deadline);
        } catch (err) {
          logger.warn("Stand-in plan page could not be read", { planKey: p.planKey, error: err instanceof Error ? err.message : String(err) });
          return p;
        }
      })
    );
    // One the site does not have now comes back with what it last showed
    // of the plan, where the run found less (stand-ins.ts, withFormerPictures).
    const back = filled.filter((p) => !opts.known?.get(p.planKey)).map((p) => p.planKey);
    const former = back.length ? await loadFormerRecords({ site_id: site.id, community_id: community.id, builder_id: builder.id }, back) : new Map();
    const pictured = filled.map((p) => withFormerPictures(p, former.get(p.planKey)));
    const standInKeys = new Set(pictured.map((p) => p.planKey));
    plans = link(withLinksAsRead([...standIns.plans.filter((p) => !standInKeys.has(p.planKey)), ...pictured], asRead));
  }
  // And a plan the site has, that the builder has stopped listing with a
  // home of it still on offer, stays as it is at that home's price: its
  // homes show nowhere without it (stand-ins.ts, keptForTheirHomes).
  const kept = keptForTheirHomes(plans, opts.known, rules);
  if (kept.length) {
    logger.info("Plans the builder no longer lists kept for their homes", { builder: builder.name, community: community.name, keys: kept.map((p) => p.planKey) });
    plans = link(withLinksAsRead([...plans, ...kept], asRead));
  }
  // Every plan named the builder's way, its homes' base plans with it
  // (standardize.ts, withPlanNamePrefix): Adams' "1970" is "Plan 1970".
  // And a tour on every plan is the page's, not theirs (community-tours.ts).
  plans = withoutCommunityTour(withPlanNamePrefix(plans, builder.name));
  // A home the builder shows no picture of carries its plan's, once the
  // plan's gallery is cleaned (quick-move-ins.ts, withPlanPicturesOnHomes).
  // And a home it gives no home type is its plan's (withPlanTypesOnHomes).
  plans = withPlanTypesOnHomes(withPlanPicturesOnHomes(plans), opts.known, defaults.homeType);

  // The record each plan is known by: the one its key names, or, for a home
  // read under another name than it is filed by, the home it is
  // (home-identity.ts, knownRecordsOf).
  const knownAs = knownRecordsOf(plans, opts.known, opts.filed);

  // A photo the record already has keeps the address it has there, and so
  // what was learned about it (pictures.ts).
  if (opts.known) plans = plans.map((p, i) => withKnownSpellings(p, knownAs[i]));

  // Photos the record already has keep the record's order, in every
  // gallery, rather than the page's order that night (pictures.ts,
  // inKnownOrder); a photo it does not have comes in where the page put
  // it. In a gallery nobody has looked at the page's lead stays in front;
  // in one the rooms put in order, the rooms decide what leads (below).
  // This used to hold only a gallery the rooms put in order, and a small
  // one — five photos or fewer are never looked at (sort-queue.ts) —
  // followed the page: David Weekley's Waterway and ICI's Egret VIII were
  // proposed as their own photos in another order (2026-10-11, 10-13).
  if (opts.known) plans = plans.map((p, i) => inKnownOrder(p, knownAs[i]));

  // Photos someone has already looked at are put in the site's order by
  // what they show (photo-rooms.ts); the builder's file names say nothing
  // for most of them. Only remembered answers are used here, so the order
  // is the same every run and no reordering is proposed night after night;
  // the looking itself happens in the background (sort-queue.ts). Within a
  // room the photos keep the order they came in, the record's. A table
  // that cannot be read costs the order, never the run.
  try {
    const looked = await rememberedRooms(plans.flatMap((p) => p.galleryImages));
    // The one look a run takes itself: a builder's own lead nobody has
    // looked at, in a gallery where a picture already seen to be the front
    // would lead instead (unseenLeads). Few on any night, each once ever,
    // and the answer is remembered, so the order is still the same every
    // run. A look that fails leaves the order as it was. A home the site
    // already shows keeps the lead its record has either way (below).
    const lookFor = Math.min(LEAD_LOOK_MS, (opts.deadline ?? Infinity) - Date.now());
    if (opts.lookAtLeads && looked.size && lookFor > 0) {
      const leads = unseenLeads(plans, looked).slice(0, LEADS_LOOKED_AT_PER_RUN);
      if (leads.length) {
        // Waited on only so long: a look that outlasts it is remembered
        // when it lands, and the next run orders by it.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const seen = await Promise.race([
          labelPhotos(leads).catch(() => null),
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), lookFor);
          }),
        ]);
        clearTimeout(timer);
        for (const lead of leads) if (seen?.has(lead)) looked.set(lead, seen.get(lead) ?? null);
      }
    }
    if (looked.size) {
      plans = plans.map((p, i) => {
        const sorted = withLookedAtRooms(p, looked);
        if (sorted === p || !opts.known) return sorted;
        // A gallery the rooms put in order: the front the record leads with
        // keeps the lead, and the page's lead is ordered as the rest are.
        // Kept in front, the page's lead put another picture of the front
        // first, one the site has always shown further back: eight homes
        // came up as "1 photo → 1 photo" with nothing changed on their
        // pages (M/I's 3685 142nd Terrace East, Neal's 13916 Painted Loop,
        // 2026-10-14), and a bedroom the page showed first moved within
        // the bedrooms (D.R. Horton's Jordyn II, 2026-09-28).
        return withLookedAtRooms(inKnownOrder(p, knownAs[i], { pageLead: false }), looked);
      });
    }
  } catch (err) {
    logger.warn("Remembered photo rooms could not be applied", { error: err instanceof Error ? err.message : String(err) });
  }

  // A description's entities as the characters they stand for: the site
  // shows "today&rsquo;s" as typed (diff.ts, withPlainDescription).
  plans = plans.map(withPlainDescription);

  // A base plan whose builder writes no description gets one from its own
  // fields (Jeff, 2026-09-21: Stock Luxury Homes writes none at all), and
  // a description that speaks as the builder ("we", "our") is reworded in
  // the third person, once per text (description.ts).
  plans = withDescriptions(plans, community.name);
  if (opts.rewordDescriptions !== false) plans = await neutralizeDescriptions(plans, builder.name, opts.deadline);
  return plans;
}

/**
 * What a second reading of a connection is of: the plans an earlier run
 * held for one (confirm-reads.ts), and their pages, to be read afresh.
 * Null where nothing is held, or the table cannot be read.
 */
async function secondReadingOf(scope: { site_id: string; community_id: string; builder_id: string }): Promise<{ sightings: Map<string, Map<string, Sighting>>; pages: Set<string> } | null> {
  const sightings = await loadSightings(scope);
  if (!sightings?.size) return null;
  const { data } = await supabase
    .from("fp_floor_plans")
    .select("plan_key, record")
    .match(scope)
    .is("removed_at", null)
    .in("plan_key", [...sightings.keys()]);
  const pages = new Set<string>();
  for (const row of data ?? []) {
    const record = row.record as { sourceUrl?: unknown; raw?: { planPageUrl?: unknown } } | null;
    for (const url of [record?.sourceUrl, record?.raw?.planPageUrl]) if (typeof url === "string" && url) pages.add(url);
  }
  return { sightings, pages };
}

export async function runConnection(connectionId: string): Promise<RunResult> {
  const startedAt = Date.now();
  const { data: conn, error } = await supabase
    .from("fp_builder_communities")
    .select(
      "id, active, extractor_params, last_plan_count, last_run_status, last_run_at, onboarded_at, removals_held, removal_recheck_at, short_since, fp_builders:builder_id(id, name, active, extraction_method), fp_communities:community_id(id, name, site_id, fp_sites:site_id(id, name, domain))"
    )
    .eq("id", connectionId)
    .single();
  if (error || !conn) return { status: "failed", detail: error?.message ?? "connection not found" };

  const builder = conn.fp_builders as unknown as {
    id: string; name: string; active: boolean; extraction_method: string | null;
  };
  const community = conn.fp_communities as unknown as {
    id: string; name: string; fp_sites: { id: string; name: string | null; domain: string };
  };
  const site = community.fp_sites;

  if (!conn.active || !builder.active) {
    return { status: "skipped", detail: "connection or builder is paused" };
  }
  let params = (conn.extractor_params ?? {}) as Record<string, unknown>;
  const extractor = extractorFor(builder.name, builder.extraction_method, params);
  if (!extractor) {
    await setRunStatus(conn.id, "no extractor available for this builder yet", null, true);
    return { status: "failed", detail: `no extractor available for ${builder.name} (${builder.extraction_method ?? "unclassified"})` };
  }

  // Auto-discover the community page URL on first run if not configured.
  if (!params.url && !readsWithoutPage(builder.name, params)) {
    const { data: builderRow } = await supabase
      .from("fp_builders")
      .select("base_url, engine_config")
      .eq("id", builder.id)
      .single();
    const { discoverCommunityUrl } = await import("@/lib/floorplans/discover-url");
    // The site's market ("Lakewood Ranch") keeps a same-named community
    // elsewhere from being picked (Toll's Monterey in California, 2026-09-20).
    const url = builderRow
      ? await discoverCommunityUrl(builderRow, community.name, site.name ? [site.name] : [])
      : null;
    if (!url) {
      await setRunStatus(conn.id, "could not auto-discover page URL — set it via Edit URL", null, true);
      return { status: "failed", detail: `could not auto-discover a ${builder.name} page for ${community.name}; set the URL manually` };
    }
    params = { ...params, url };
    await supabase
      .from("fp_builder_communities")
      .update({ extractor_params: params })
      .eq("id", conn.id);
  }

  const runId = `manual-${Date.now()}`;
  // Every Claude call under this run is written down against it (ai-usage.ts),
  // under whoever asked for the run: the nightly tick, a Sync now, a Run.
  const asked = runContext();
  const scope = { site_id: site.id, community_id: community.id, builder_id: builder.id };
  // A second reading the same night (confirm-reads.ts): only the plans an
  // earlier run held are compared, their pages read afresh.
  const again = asked?.secondReading ? await secondReadingOf(scope) : null;
  if (asked?.secondReading && !again) return { status: "skipped", detail: "nothing waiting for a second reading" };
  return withRunContext(
    {
      source: asked?.source ?? "run",
      connectionId: conn.id,
      runId,
      builder: builder.name,
      community: community.name,
      ...(again ? { secondReading: { freshPages: again.pages, freshPlans: new Set(again.sightings.keys()) } } : {}),
    },
    async () => {
      const read = () =>
        extractor({
          ...params,
          communityName: community.name,
          builderName: builder.name,
          runDeadline: startedAt + RUN_READ_MS,
          ...(SERIES_BUILDERS.has(builder.name) ? { keepSeriesApart: true } : {}),
        });
      let plans: NormalizedPlan[];
      try {
        plans = await readTwice(read, startedAt, { builder: builder.name, community: community.name });
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        // A second reading that fails leaves the first run's status, and what
        // it held waits for the next night's run.
        if (again) {
          logger.warn("Second reading failed; what was held waits for the next run", { builder: builder.name, community: community.name, error: detail });
          return { status: "failed", detail };
        }
        await setRunStatus(conn.id, `error: ${detail}`, null, true, await spentOn(runId));
        return { status: "failed", detail };
      }

      // Zero-result guard: treat as scrape failure, never as "everything removed".
      if (plans.length === 0) {
        if (again) {
          logger.warn("Second reading read no plans; what was held waits for the next run", { builder: builder.name, community: community.name });
          return { status: "failed", detail: "extractor returned zero plans on a second reading" };
        }
        await setRunStatus(conn.id, "zero results (treated as failure)", null, true);
        return { status: "failed", detail: "extractor returned zero plans; skipping diff" };
      }
      const { data: canonical, error: canonicalError } = await supabase
        .from("fp_floor_plans")
        .select("id, plan_key, wix_record_id, record, last_seen_at, created_at")
        .eq("site_id", site.id)
        .eq("community_id", community.id)
        .eq("builder_id", builder.id)
        .is("removed_at", null);
      // Known-plans guard: if the plans already on file cannot be read, stop.
      // Diffing against an empty list would queue every plan as a new add,
      // duplicating plans that are already in Wix (Monarch Acres, 2026-10-13).
      if (canonicalError || !canonical) {
        const detail = `could not read known plans: ${canonicalError?.message ?? "no data returned"}`;
        if (again) {
          logger.warn("Second reading could not read known plans; what was held waits for the next run", { builder: builder.name, community: community.name, error: detail });
          return { status: "failed", detail };
        }
        await setRunStatus(conn.id, `error: ${detail}`, null, true, await spentOn(runId));
        return { status: "failed", detail };
      }
      const canonicalByKey = new Map((canonical ?? []).map((c) => [c.plan_key, c]));
      // A plan sold in two series is named for its series, every night alike,
      // and so is the plan its homes are built from (series-labels.ts). A
      // label the connection has used before, queued or filed, is kept.
      if (SERIES_BUILDERS.has(builder.name) && typeof params.url === "string") {
        const { data: queuedKeys } = await supabase
          .from("fp_pending_changes")
          .select("plan_key")
          .eq("site_id", site.id)
          .eq("community_id", community.id)
          .eq("builder_id", builder.id);
        plans = withSeriesLabels(
          plans,
          params.url,
          [...canonicalByKey.keys(), ...(queuedKeys ?? []).map((r) => r.plan_key as string)],
          (canonical ?? []).map((c) => ({ ...((c.record ?? {}) as Partial<NormalizedPlan>), planKey: c.plan_key }))
        );
      }
      plans = await preparePlans(plans, { site, community, builder }, {
        deadline: startedAt + RUN_PREPARE_MS,
        lookAtLeads: true,
        known: new Map((canonical ?? []).map((c) => [c.plan_key, c.record as Partial<NormalizedPlan> | null])),
        filed: canonical ?? [],
      });
      // A tour link dropped as one that does not work (Lennar's own, since
      // 2026-09-25) gives way to the working tour with its number, where a
      // record of the community already shows it (tours.ts).
      plans = withKnownTours(plans, (canonical ?? []).map((c) => (c.record as NormalizedPlan | null)?.virtualTourUrl));
      // And a Matterport tour whose model is gone comes off (dead-tours.ts).
      plans = withoutDeadTours(plans, await goneModels(plans));
      // Nor does a tour a person took off a plan in the weekly review come
      // back with the builder's page (tour-review.ts).
      plans = withoutRefusedTours(plans, await refusedTours({ site_id: site.id, community_id: community.id, builder_id: builder.id }));
      // A home read under another name than it was filed by is that home, not
      // a new one (home-identity.ts).
      plans = filedAsBefore(plans, canonical ?? []);
      const scrapedKeys = new Set(plans.map((p) => p.planKey));
      // Scores set in the Hub outlive the plans (a Reset removes those): a
      // plan queued again comes back with the score it had.
      const { data: rememberedRows } = await supabase
        .from("fp_plan_scores")
        .select("plan_key, score")
        .match({ site_id: site.id, community_id: community.id, builder_id: builder.id });
      const remembered = new Map((rememberedRows ?? []).map((r) => [r.plan_key, Number(r.score)] as const));
      // What earlier runs read and no run has read again yet (confirm-reads.ts);
      // null when that cannot be read, and then nothing is held.
      const sightings = again ? again.sightings : await loadSightings(scope);
      // The fetches a run may make to tell one file from another (same-files.ts).
      const fileBudget = runFileBudget(startedAt);

      let queued = 0;
      let held = 0;
      // New plans a person has refused: read, and neither queued nor filed.
      let refused = 0;
      let unconfirmed = 0;
      let confirmed = 0;

      for (const read of plans) {
        let plan = read;
        // A second reading is of the plans held, and nothing else.
        if (again && !again.sightings.get(plan.planKey)?.size) continue;
        const existing = canonicalByKey.get(plan.planKey);
        if (!existing) {
          if (again) continue;
          // A new plan or home with no price waits out of the queue until
          // the builder prices it (approval.ts, heldUntilPriced).
          if (heldUntilPriced(plan)) {
            held += 1;
            await withdrawUnpricedAdd({ siteId: site.id, communityId: community.id, builderId: builder.id, planKey: plan.planKey });
            continue;
          }
          if (
            await queueChange({
              siteId: site.id, communityId: community.id, builderId: builder.id,
              planKey: plan.planKey, changeType: "add", newValue: plan.priceDisplay,
              proposedRecord: withScrapedPictures(withRememberedScore(plan, remembered), plan), runId,
            })
          ) queued += 1;
          else refused += 1;
          continue;
        }

        // Known plan: mark seen, then diff field-by-field (scalars and both
        // galleries). The rules live in diff.ts: a field a person edited is
        // never proposed for reversion, and the merged record an approval
        // writes keeps every such field.
        await supabase
          .from("fp_floor_plans")
          .update({ last_seen_at: new Date().toISOString() })
          .eq("id", existing.id);
        const current = (existing.record ?? {}) as CanonicalRecord;
        // A picture at a new address that is byte for byte the file the
        // record has is the record's picture (same-files.ts).
        plan = await withSameFilesAsRecord(current, plan, site.id, fileBudget);
        // A field whose change was rejected keeps its value in the record any
        // other approved change writes (mergeForUpdate).
        const ids = { siteId: site.id, communityId: community.id, builderId: builder.id, planKey: plan.planKey, changeType: "update" as const };
        const changes = fieldChanges(current, plan);
        const rejected = new Set<keyof NormalizedPlan>();
        for (const change of changes) {
          if (await stillRejected({ ...ids, fieldChanged: change.label, newValue: change.newValue })) rejected.add(change.field);
        }
        // A description, photos or drawings read differently from the record
        // wait for a second run to read them the same way (confirm-reads.ts):
        // held, they are neither queued nor written with another change.
        // On a second reading, only the fields held are compared: the rest
        // the first run already queued or approved.
        const open = changes.filter((c) => !rejected.has(c.field) && (!again || CONFIRMED_LABELS.has(c.label)));
        const compared = comparedFields(current, plan).filter((label) => !again || CONFIRMED_LABELS.has(label));
        const planIds = { ...scope, plan_key: plan.planKey };
        const seen = sightings?.get(plan.planKey) ?? new Map<string, Sighting>();
        const waiting = open.some((c) => CONFIRMED_LABELS.has(c.label)) ? await waitingValues(planIds) : new Map<string, string | null>();
        const unheld: Confirmation = { confirmed: open, held: [], remember: [], interrupted: [], forget: [] };
        let gate: Confirmation = sightings ? confirmChanges(open, compared, seen, waiting, runId, Date.now(), { secondReading: Boolean(again) }) : unheld;
        if (gate.remember.length || gate.interrupted.length || gate.forget.length) {
          // What would be held but cannot be remembered is queued now.
          if (!(await keepSightings(planIds, gate, runId))) gate = unheld;
        }
        unconfirmed += gate.held.length;
        if (again) confirmed += gate.confirmed.length;
        const heldLabels = new Set(gate.held.map((c) => c.label));
        const kept = new Set<keyof NormalizedPlan>([...rejected, ...gate.held.map((c) => c.field)]);
        const merged = withScrapedPictures(withRememberedScore(mergeForUpdate(current, plan, kept), remembered), plan);
        // Approved without a review, and written on their own: a quick move-in's
        // description, and a price that moved by a fifth or less when it is all
        // that changed (splitOnItsOwn). Whether it is all is decided on what
        // the run read, held or not: a price that moved with photos held for a
        // second reading goes to a person, as it did.
        const split = splitOnItsOwn(current, plan, open, Boolean(existing.wix_record_id));
        const onItsOwn = split.onItsOwn.filter((c) => !heldLabels.has(c.label));
        const reviewed = split.reviewed.filter((c) => !heldLabels.has(c.label));
        // Pictures the plan lists that never reached its row (pictures-on-wix.ts):
        // proposed so that approving writes the plan whole. Before the outdated
        // ones are withdrawn, so one still waiting is kept, not queued afresh.
        if (existing.wix_record_id && !again) {
          const proposedLabels = new Set([...onItsOwn, ...reviewed, ...gate.held].map((c) => c.label));
          for (const change of unwrittenPictureChanges(merged, await picturesOnWix(site.id, listedPictures(merged)), proposedLabels)) {
            if (!(await stillRejected({ ...ids, fieldChanged: change.label, newValue: change.newValue }))) reviewed.push(change);
          }
        }
        // A change held for a second reading still differs from the record:
        // what is waiting for it in the queue stays.
        await withdrawOutdated(ids, compared, [...reviewed, ...gate.held], current);
        // Nor with anything of the plan's still waiting for a person from an
        // earlier run: then the price waits with it. Nor at a price a person
        // rejected before: it is proposed again (stillRejected), but to them.
        // Nor at a price the plan had before and moved off (priceHadBefore).
        const price = onItsOwn.find((c) => c.field === "priceDisplay");
        if (
          price &&
          ((await othersWaiting(ids)) ||
            (await rejectedBefore({ ...ids, fieldChanged: price.label, newValue: price.newValue })) ||
            (await priceHadBefore({ ...ids, newValue: price.newValue })))
        ) {
          onItsOwn.splice(onItsOwn.indexOf(price), 1);
          reviewed.push(price);
        }
        for (const change of onItsOwn) {
          await approveOnItsOwn({
            siteId: site.id, communityId: community.id, builderId: builder.id,
            planKey: plan.planKey, fieldChanged: change.label,
            oldValue: change.oldValue, newValue: change.newValue,
            proposedRecord: change.field === "description" ? withDescriptionFrom(current, plan) : withPriceFrom(current, plan),
            wixRecordId: existing.wix_record_id!, floorPlanId: existing.id, runId,
          });
        }
        for (const change of reviewed) {
          if (
            await queueChange({
              siteId: site.id, communityId: community.id, builderId: builder.id,
              planKey: plan.planKey, changeType: "update", fieldChanged: change.label,
              oldValue: change.oldValue, newValue: change.newValue,
              proposedRecord: merged, wixRecordId: existing.wix_record_id,
              floorPlanId: existing.id, runId,
            })
          ) queued += 1;
        }
      }

      // A second reading ends here: the first run's status stands, with what
      // the second reading made of what it held.
      if (again) {
        const was = (conn.last_run_status ?? "").replace(/, \d+ waiting for a second reading/, "");
        const detail = `${was}, ${confirmed} confirmed on a second reading${unconfirmed ? `, ${unconfirmed} still waiting` : ""}`;
        await supabase.from("fp_builder_communities").update({ last_run_status: detail.slice(0, 300) }).eq("id", conn.id);
        logger.info("Second reading done", { builder: builder.name, community: community.name, confirmed, queued, stillWaiting: unconfirmed });
        return { status: "ok", detail };
      }

      // An addition queued by an earlier run for a home the site already has,
      // under the name that run read, is withdrawn (home-identity.ts).
      await withdrawRefiledAdds({ siteId: site.id, communityId: community.id, builderId: builder.id }, canonical ?? []);
      // A removal queued for a plan this run read again is withdrawn.
      await withdrawOutdatedRemovals({ siteId: site.id, communityId: community.id, builderId: builder.id }, scrapedKeys);

      // Removal guard: plan must have been missing since before this run
      // (last_seen_at > 24h old) and the scrape must cover >= 60% of the last
      // known plan count. A bunch of removals at once is queued flagged as
      // suspicious and checked again an hour later (removal-recheck.ts).
      const toMeet = countToMeet(conn.last_plan_count, conn.onboarded_at);
      const coverage = describeCoverage(plans.length, toMeet);
      let removals: RemovalDecision | null = null;
      if (coverage.ok) {
        const cutoff = Date.now() - 24 * 60 * 60 * 1000;
        const missing = (canonical ?? []).filter(
          (c) => !scrapedKeys.has(c.plan_key) && c.last_seen_at && new Date(c.last_seen_at).getTime() <= cutoff
        );
        const isHome = (c: { record: unknown }) => (c.record as NormalizedPlan | null)?.quickMoveIn === true;
        const asMissing = (list: typeof missing) => list.map((c) => ({ key: c.plan_key, quickMoveIn: isHome(c) }));
        // Removals already in the queue keep their flag and are not counted again.
        const { data: queuedRemovals } = missing.length
          ? await supabase
              .from("fp_pending_changes")
              .select("plan_key")
              .match({ site_id: site.id, community_id: community.id, builder_id: builder.id, change_type: "remove" })
              .in("status", ["pending", "approving"])
          : { data: [] };
        removals = decideRemovals(
          asMissing(missing),
          { plans: (canonical ?? []).filter((c) => !isHome(c)).length, homes: (canonical ?? []).filter(isHome).length },
          { keys: conn.removals_held as string[] | null, recheckAt: conn.removal_recheck_at as string | null },
          new Set((queuedRemovals ?? []).map((r) => r.plan_key as string))
        );
        const suspicious = new Set(removals.suspicious);
        const confirmed = new Set(removals.confirmed);
        const suspiciousNote = suspicious.size && removals.recheckAt
          ? suspiciousFlag(asMissing(missing.filter((c) => suspicious.has(c.plan_key))), removals.recheckAt)
          : undefined;
        const confirmedNote = confirmed.size && conn.removal_recheck_at
          ? doubleCheckedFlag(asMissing(missing.filter((c) => confirmed.has(c.plan_key))), conn.removal_recheck_at as string)
          : undefined;
        for (const c of missing) {
          const reviewFlag = suspicious.has(c.plan_key) ? suspiciousNote : confirmed.has(c.plan_key) ? confirmedNote : undefined;
          if (
            await queueChange({
              siteId: site.id, communityId: community.id, builderId: builder.id,
              planKey: c.plan_key, changeType: "remove",
              oldValue: (c.record as NormalizedPlan | null)?.priceDisplay ?? null,
              wixRecordId: c.wix_record_id, floorPlanId: c.id, runId,
              ...(reviewFlag ? { reviewFlag } : {}),
            })
          ) queued += 1;
        }
        if (suspicious.size) {
          logger.warn("Removals queued as suspicious: too many at once to trust one reading", {
            builder: builder.name, community: community.name, keys: removals.suspicious, recheckAt: removals.recheckAt,
          });
        }
      }

      // A shortfall is the usual sign of a builder page that changed shape, so
      // it is recorded as a failure and shows up wherever failures do (the
      // Floor Plans banner, Builder Connections, the digest).
      // The count the next run is held to: a rise made of plans a person
      // refused is left out of it (coverage.ts, countKept).
      const kept = countKept(plans.length, refused, toMeet);
      const heldNote =
        `${held ? `, ${held} new held until priced` : ""}${unconfirmed ? `, ${unconfirmed} waiting for a second reading` : ""}` +
        (kept < plans.length ? `, ${plans.length - kept} refused before and not counted` : "");
      const recheckNote =
        (removals?.confirmed.length ? `, ${removals.confirmed.length} removals double-checked` : "") +
        (removals?.hold.length && removals.recheckAt ? `, ${removals.hold.length} removals to check again at ${recheckTime(removals.recheckAt)}` : "");
      const detail = coverage.ok
        ? `ok: ${plans.length} plans, ${queued} changes queued${recheckNote}${heldNote}`
        : `${coverage.detail}; ${queued} changes queued${heldNote}`;
      // A short run leaves the count it was held to for the next run, until
      // the shortfall has lasted from one night to the next (coverage.ts).
      // A run whose removals wait for a re-check does not lower it either: the
      // page may not have drawn in full.
      const count = coverage.ok
        ? removals?.hold.length ? Math.max(kept, conn.last_plan_count ?? 0) : kept
        : countAfterShortfall(plans.length, conn.short_since as string | null);
      // What waits for a re-check goes with the run's status; a short run decides nothing about it.
      const hold = removals ? { removals_held: removals.hold.length ? removals.hold : null, removal_recheck_at: removals.recheckAt } : {};
      // A short run that lowers the count has been short a night; the run after it starts afresh.
      const shortSince = count != null && !coverage.ok ? null : shortSinceAfter(coverage.ok, conn.short_since as string | null);
      await setRunStatus(conn.id, detail, count, !coverage.ok, { ...(await spentOn(runId)), ...hold, short_since: shortSince });
      // First successful run marks the connection nightly-eligible.
      await supabase
        .from("fp_builder_communities")
        .update({ onboarded_at: new Date().toISOString() })
        .eq("id", conn.id)
        .is("onboarded_at", null);
      logger.info("Floor plan connection run complete", {
        connectionId, builder: builder.name, community: community.name, plans: plans.length, queued, held,
      });
      return { status: coverage.ok ? "ok" : "partial", detail, plans: plans.length, queued };
    }
  );
}
