// A quick move-in that stands in for its floor plan (Jeff, 2026-09-20).
// Quick move-ins only show on the sites under their base plan, so a home of
// a plan the builder no longer lists has nowhere to appear. A person asks
// for the plan to be created from the home (the queue's edit overlay), the
// decision is remembered (fp_stand_in_plans, migration 069), and every Run
// builds the plan again from the homes that name it, so it follows their
// prices and pictures and leaves through the removal queue when the last of
// them sells. A real plan of the same name, once the builder lists it again,
// takes the same row and the rule goes quiet. No IO here; sync.ts and the
// stand-in route call these.

import { normKey, type NormalizedPlan } from "@/lib/floorplans/types";
import { bareKey, codeAndName } from "@/lib/floorplans/quick-move-ins";

export interface StandInRule {
  /** The floor plan's key: what a real plan of the same name would carry. */
  planKey: string;
  planName: string;
  /** The quick move-in the person clicked on, kept so a home the engine gave no plan name still counts. */
  sourcePlanKey: string;
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

/** The base plan's name as the engine or a person recorded it on a quick move-in. */
export function relatedNameOf(p: NormalizedPlan): string {
  return text(p.relatedPlanName) || text(p.raw?.relatedPlan);
}

/** The quick move-ins that belong to the rule's plan: named for it, or the one the rule was made from. */
export function homesOfPlan(rule: StandInRule, plans: NormalizedPlan[]): NormalizedPlan[] {
  return plans.filter((p) => {
    if (!p.quickMoveIn) return false;
    if (p.planKey === rule.sourcePlanKey) return true;
    // A home may give its plan's code with the name: "F008 - The Truman" (quick-move-ins.ts).
    const named = relatedNameOf(p);
    return normKey(named) === rule.planKey || normKey(codeAndName(named)?.name ?? "") === rule.planKey;
  });
}

const priceOf = (p: NormalizedPlan): number | null =>
  typeof p.price === "number" && Number.isFinite(p.price) && p.price > 0 ? p.price : null;

/**
 * The floor plan its homes stand in for: the pictures, drawings and tour
 * of the home with the most photos, its specs, the description of the home
 * the plan was made from, and the lowest of the homes' prices (it is the only home of the plan left, or the cheapest).
 * Drawings from the other homes follow. No score: a person sets it, or the
 * remembered one comes back (scores.ts). Null without a home.
 */
export function standInPlan(rule: StandInRule, homes: NormalizedPlan[]): NormalizedPlan | null {
  if (!homes.length) return null;
  const richest = [...homes].sort((a, b) => b.galleryImages.length - a.galleryImages.length)[0];
  const priced = homes.filter((h) => priceOf(h) !== null).sort((a, b) => priceOf(a)! - priceOf(b)!);
  const cheapest = priced[0] ?? null;
  const source = homes.find((h) => h.planKey === rule.sourcePlanKey);
  const pick = <T>(order: (NormalizedPlan | undefined)[], value: (h: NormalizedPlan) => T | null | undefined): T | null => {
    for (const h of order) {
      const v = h ? value(h) : null;
      if (v !== null && v !== undefined && v !== "") return v;
    }
    return null;
  };
  const first = <T>(value: (h: NormalizedPlan) => T | null | undefined): T | null => pick([richest, ...homes], value);
  const blueprintImages = [...new Set(homes.flatMap((h) => h.blueprintImages))];
  const { relatedPlanKey: _k, relatedPlanName: _n, relatedPlanMatch: _m, ...base } = richest;
  void _k; void _n; void _m;
  return {
    ...base,
    planKey: rule.planKey,
    name: rule.planName,
    price: cheapest ? priceOf(cheapest) : null,
    priceDisplay: cheapest?.priceDisplay ?? null,
    beds: first((h) => h.beds) ?? "",
    baths: first((h) => h.baths) ?? "",
    sqft: first((h) => h.sqft),
    garages: first((h) => h.garages),
    homeType: first((h) => h.homeType),
    quickMoveIn: false,
    comingSoon: false,
    galleryImages: richest.galleryImages,
    galleryMeta: richest.galleryMeta,
    blueprintImages: [...richest.blueprintImages, ...blueprintImages.filter((u) => !richest.blueprintImages.includes(u))],
    // The home the plan was made from speaks for it, whichever home has the
    // most photos tonight: taking the richest one's text had the plan's
    // description change hands between its homes from run to run (Adams'
    // 2200, 2026-09-28). The plan's own page, where there is one, has the
    // last word (stand-in-pages.ts).
    description: pick([source, richest, ...homes], (h) => h.description),
    virtualTourUrl: first((h) => h.virtualTourUrl),
    virtualTourImage: first((h) => h.virtualTourImage),
    hasQuickMoveIns: true,
    score: null,
    userEditedFields: [],
    standInFor: homes.map((h) => h.name),
    raw: { ...(richest.raw ?? {}), standInFor: homes.map((h) => h.name) },
  };
}

/**
 * A run's plans with the stand-in plans added: one for each rule whose plan
 * the builder does not list and whose homes are on offer. Each such home is
 * given the plan's name where the engine gave none, so linkQuickMoveIns ties
 * it to the stand-in. A rule whose plan the builder lists again does
 * nothing; one whose homes have all sold adds nothing, and the plan then
 * leaves through the removal queue.
 */
export function withStandIns(plans: NormalizedPlan[], rules: StandInRule[]): { plans: NormalizedPlan[]; standIns: NormalizedPlan[] } {
  if (!rules.length) return { plans, standIns: [] };
  const listed = new Set(plans.filter((p) => !p.quickMoveIn).map((p) => p.planKey));
  const named = new Map<string, string>();
  const standIns: NormalizedPlan[] = [];
  for (const rule of rules) {
    if (listed.has(rule.planKey)) continue;
    const homes = homesOfPlan(rule, plans);
    const plan = standInPlan(rule, homes);
    if (!plan) continue;
    standIns.push(plan);
    // A home named for the plan links by that name; the home the rule was
    // made from links by the rule's name whatever the engine called its plan.
    for (const h of homes) if (normKey(relatedNameOf(h)) !== rule.planKey) named.set(h.planKey, rule.planName);
  }
  const withNames = plans.map((p) =>
    named.has(p.planKey) ? { ...p, relatedPlanName: named.get(p.planKey), raw: { ...(p.raw ?? {}), relatedPlan: named.get(p.planKey) } } : p
  );
  return { plans: [...withNames, ...standIns], standIns };
}

/**
 * A stand-in plan coming back to the site with what the site last showed
 * of it, where that is more than the run found: the record the plan had
 * when it was removed. Richmond American's Fraser at Estates at Rivers
 * Edge left the site with fourteen pictures and a video, and came back
 * through the queue, twice, with the one rendering its home's page shows:
 * a stand-in's own page is read after every other page of the run, and
 * Richmond's pages, drawn in a browser with a tab to press for each
 * gallery, had seconds left (Jeff, 2026-12-08: "should have way more
 * interior pictures"). The pictures are the plan's own, as the builder's
 * page gave them or a person left them; the price, the specs and the
 * words stay the run's. Only for a plan the site does not have now: one
 * it has is compared with its record like any other (diff.ts). Pure.
 */
export function withFormerPictures(standIn: NormalizedPlan, former: Partial<NormalizedPlan> | null | undefined): NormalizedPlan {
  if (!former) return standIn;
  const pictures = (former.galleryImages ?? []).filter((u) => typeof u === "string" && u);
  const drawings = (former.blueprintImages ?? []).filter((u) => typeof u === "string" && u);
  const more = pictures.length > standIn.galleryImages.length;
  const tour = text(former.virtualTourUrl);
  return {
    ...standIn,
    ...(more ? { galleryImages: pictures, galleryMeta: former.galleryMeta ?? {} } : {}),
    blueprintImages: standIn.blueprintImages.length ? standIn.blueprintImages : drawings,
    // Not where the plan's page said it has no tour (Richmond's videos, richmond.ts).
    ...(!standIn.virtualTourUrl && tour && standIn.tourStated !== true
      ? { virtualTourUrl: tour, virtualTourImage: former.virtualTourImage ?? standIn.virtualTourImage ?? null, tourStated: former.tourStated ?? standIn.tourStated }
      : {}),
  };
}

/** The folder a page sits in: ".../star-farms-at-lakewood-ranch-60/3638f" is in ".../star-farms-at-lakewood-ranch-60". */
function folderOf(url: string | null | undefined): string | null {
  const m = text(url).toLowerCase().match(/^(https?:\/\/[^?#]+?)\/[^/?#]+\/?(?:[?#].*)?$/);
  return m ? m[1] : null;
}

/** How many of the site's records in one folder say its page went unread, when a run reads none of them. */
const UNREAD_FOLDER_RECORDS = 3;

/**
 * The folders of the builder's site that hold several of the site's plans
 * and homes and none of what the run read: a page the run did not read,
 * or that drew without its cards, rather than plans the builder dropped
 * one by one. Pure; exported for tests.
 */
export function unreadFolders(plans: NormalizedPlan[], known: Map<string, Partial<NormalizedPlan> | null>): Set<string> {
  const read = new Set(plans.map((p) => folderOf(p.sourceUrl)).filter((f): f is string => f !== null));
  const filed = new Map<string, number>();
  for (const rec of known.values()) {
    const folder = folderOf(rec?.sourceUrl);
    if (folder) filed.set(folder, (filed.get(folder) ?? 0) + 1);
  }
  return new Set([...filed].filter(([folder, count]) => count >= UNREAD_FOLDER_RECORDS && !read.has(folder)).map(([folder]) => folder));
}

/**
 * A floor plan the site has and the builder has stopped listing stays for
 * as long as a home built from it is on offer (Jeff, 2026-12-08): quick
 * move-ins only show under their floor plan, so removing the plan hid its
 * homes. Neal dropped the White Star and the Meadow Brook from Windward
 * with a home of each still for sale, Richmond American the Tourmaline,
 * the Palm and the Fraser from Estates at Rivers Edge with four, and each
 * removal went through the queue with nothing to say so; eleven homes on
 * the sites were listed under no plan at all.
 *
 * The plan is kept as the site has it, pictures and words and all, at the
 * lowest of its homes' prices: nobody asked for it to be built again from
 * a home, only for it not to leave. It needs no rule (a rule's plan is
 * `rules`' business, above) and nothing remembered: the run that finds
 * the last home gone reads no home naming it, and the plan comes up for
 * removal as before. Only a home the run tied to no plan keeps one: a
 * home whose plan the builder renamed, and that linkQuickMoveIns found
 * under the new name, follows it there.
 *
 * A plan whose own part of the builder's site the run did not read is
 * not one the builder stopped listing, and keeps the site's price. Perry
 * lists Star Farms on four pages, one for each lot width; the 60' page
 * drew once without a single card, and the 3638F, listed there at
 * $1,142,900, was kept for the one home of it the 75' page showed and
 * proposed at that home's $1,534,900 (Jeff, 2026-12-17: "3638F from Perry
 * Homes is incorrect on price"). The run read nothing the site has from
 * that page's folder, twenty plans and five homes of them (unreadFolders).
 *
 * `known` is the connection's records by plan key (preparePlans). Returns
 * the kept plans, to be added to the run's and linked. Pure.
 */
export function keptForTheirHomes(
  plans: NormalizedPlan[],
  known: Map<string, Partial<NormalizedPlan> | null> | undefined,
  rules: StandInRule[] = []
): NormalizedPlan[] {
  if (!known?.size) return [];
  const listed = new Set(plans.filter((p) => !p.quickMoveIn).map((p) => p.planKey));
  const ruled = new Set(rules.flatMap((r) => [r.planKey, r.sourcePlanKey]));
  // A plan's record by its name without "The" or "Plan" as well: Adams' homes say "1970" of "Plan 1970".
  const byBare = new Map<string, string | null>();
  for (const [key, rec] of known) {
    if (!rec || rec.quickMoveIn) continue;
    const bare = bareKey(text(rec.name));
    if (bare) byBare.set(bare, byBare.has(bare) && byBare.get(bare) !== key ? null : key);
  }
  const homesOf = new Map<string, NormalizedPlan[]>();
  for (const home of plans) {
    if (!home.quickMoveIn || home.relatedPlanKey || ruled.has(home.planKey)) continue;
    const named = relatedNameOf(home);
    if (!named) continue;
    const names = [named, codeAndName(named)?.name ?? ""].filter(Boolean);
    const key =
      names.map((n) => normKey(n)).find((k) => known.get(k) && !known.get(k)?.quickMoveIn) ??
      names.map((n) => byBare.get(bareKey(n))).find(Boolean);
    if (!key || listed.has(key) || ruled.has(key)) continue;
    homesOf.set(key, [...(homesOf.get(key) ?? []), home]);
  }
  const unread = unreadFolders(plans, known);
  const kept: NormalizedPlan[] = [];
  for (const [key, homes] of homesOf) {
    const record = known.get(key);
    if (!record || !text(record.name)) continue;
    // Its own page's folder unread, the plan was not looked for: the site's price stands.
    const looked = !unread.has(folderOf(record.sourceUrl) ?? "");
    const cheapest = looked ? (homes.filter((h) => priceOf(h) !== null).sort((a, b) => priceOf(a)! - priceOf(b)!)[0] ?? null) : null;
    kept.push({
      ...(record as NormalizedPlan),
      planKey: key,
      name: text(record.name),
      // The site's price for it until now, where no home of it is priced.
      price: cheapest ? priceOf(cheapest) : (record.price ?? null),
      priceDisplay: cheapest ? (cheapest.priceDisplay ?? null) : (record.priceDisplay ?? null),
      beds: record.beds ?? "",
      baths: record.baths ?? "",
      sqft: record.sqft ?? null,
      garages: record.garages ?? null,
      homeType: record.homeType ?? null,
      quickMoveIn: false,
      comingSoon: false,
      sourceUrl: record.sourceUrl ?? null,
      galleryImages: record.galleryImages ?? [],
      blueprintImages: record.blueprintImages ?? [],
      hasQuickMoveIns: true,
      relatedPlanKey: null,
      relatedPlanName: null,
    });
  }
  return kept;
}
