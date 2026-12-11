// Quick move-ins the way Wellen Park and Parrish file them (read from their
// FloorPlans collections, 2026-09-19; docs/WIX_COLLECTIONS.md "Quick
// move-ins"): a quick move-in is its own row, named by its street address,
// carrying little more than a price, one picture, a description and the
// name of the base plan it is built from (relatedFloorPlanQuickMoveInOnly).
// The base plan's row carries the "quick move-ins available" flag, the
// badge and the status dot, and the site lists the quick move-ins under it.
//
// This module ties each quick move-in to its base plan and marks the base
// plans that have one. It runs on every engine's output, so an engine only
// has to record what it knows: the builder's plan id, the plan's name.

import { normKey, type NormalizedPlan, type RelatedPlanMatch } from "@/lib/floorplans/types";

/** The badge the freelancers put on every base plan with quick move-ins (the same file on Wellen Park and Parrish). */
export const QUICK_MOVE_IN_BADGE = "https://static.wixstatic.com/media/28c2d7_1e474c9af37440efa879388e9827b4a9~mv2.png";
/** The status dot beside the plan's name: one colour with quick move-ins, another without. */
export const STATUS_DOT_QUICK_MOVE_INS = "https://static.wixstatic.com/media/d0be81_f345a9c85f234f6b8f240bbdefa0ed9b~mv2.png";
export const STATUS_DOT_NEW_CONSTRUCTION = "https://static.wixstatic.com/media/d0be81_ad8e51464ee34d4b86f4b80584e8367a~mv2.png";

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

/** The builder's own id for the plan a model is built from, when the engine recorded one (Toll: masterPlanID). */
function planIdOf(p: NormalizedPlan): string {
  const raw = p.raw ?? {};
  return text(raw.masterPlanID ?? raw.planId ?? raw.basePlanId);
}

/** The base plan's name as the engine saw it (Toll: modelName; Mattamy and the MPC engine: raw.relatedPlan). */
function relatedNameOf(p: NormalizedPlan): string {
  return text(p.relatedPlanName) || text(p.raw?.relatedPlan);
}

const PLAN_CODE = String.raw`[A-Za-z]{0,3}\d{2,5}[A-Za-z]?`;

/**
 * A related name that gives the plan's code and its name together, taken
 * apart: David Weekley's homes say "F034 (The Benton)" and "F008 - The
 * Truman" (North River Ranch, 2026-09-23). Null for a name that is not
 * written that way. Exported for tests.
 */
export function codeAndName(named: string): { code: string; name: string } | null {
  const lead = named.match(new RegExp(String.raw`^(?:plan\s+)?(${PLAN_CODE})\s*(?:[-–—:]\s*|\(\s*)(.+?)\s*\)?$`, "i"));
  if (lead && /[a-z]{3}/i.test(lead[2])) return { code: lead[1], name: lead[2] };
  const tail = named.match(new RegExp(String.raw`^(.+?)\s*(?:[-–—:]\s*|\(\s*)(?:plan\s+)?(${PLAN_CODE})\s*\)?$`, "i"));
  if (tail && /[a-z]{3}/i.test(tail[1])) return { code: tail[2], name: tail[1] };
  // A lettered code and the name with only a space between: David Weekley's
  // "F158 Brendlyn", read off a home page that heads it "Plan #F158 The
  // Brendlyn" (Jeff, 2026-10-07). Only a code with a letter: "1970 Plan"
  // or a street number is no code.
  const spaced = named.match(/^(?:plan\s+)?([A-Za-z]{1,3}\d{2,5}[A-Za-z]?)\s+(.+)$/i);
  if (spaced && /[a-z]{3}/i.test(spaced[2])) return { code: spaced[1], name: spaced[2] };
  return null;
}

/**
 * The plan a home names only by its code, as the home's own page heads it:
 * David Weekley's home pages read "Plan #F019 The Bingley II From
 * $369,990" where the list gave the home's plan as "F019", and a plan the
 * community no longer offers (North River Ranch's townhomes are built on
 * the Truman, the Bingley II and the Magbee II, which only their homes
 * show) had nothing to be named by but its code (Jeff, 2026-10-03). Given
 * as "F019 - The Bingley II", the code and the name both, for
 * codeAndName; the related name as it was where the page does not head
 * the home so. Pure; exported for tests.
 */
export function relatedNameFromPage(related: string | null | undefined, pageText: string): string | null {
  const named = (related ?? "").trim();
  if (!new RegExp(String.raw`^(?:plan\s*#?\s*)?${PLAN_CODE}$`, "i").test(named)) return named || null;
  const code = named.replace(/^plan\s*#?\s*/i, "");
  const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const heading = pageText.match(
    new RegExp(String.raw`\bPlan\s*#\s*${escaped}\s+((?:the\s+)?[A-Z][\w'’&.-]*(?:\s+(?:[A-Z][\w'’&.-]*|[IVX]{1,4}|\d{1,2}))*?)\s+(?:From\b|\$|Sq\b|Call\b|Price\b)`)
  );
  return heading && /[a-z]{3}/i.test(heading[1]) ? `${code} - ${heading[1]}` : named;
}

/**
 * A home's plan without the elevation the home was built with: Perry's
 * cards read "Design 3638F E-1", "Design 3638F E-70" and "Design 3479F
 * E-30" over homes of its 3638F and 3479F. A reading gave the design
 * alone for months and then, one morning, the elevation with it, and six
 * homes at Star Farms came up to be refiled under plans the community does
 * not have (Jeff, 2026-12-11). Only an elevation written Perry's way, at
 * the end: "Cedar 2" and "Type E" are names. Exported for tests.
 */
export function withoutElevation(named: string): string {
  return named.replace(/[\s,·–—-]+E-\d{1,3}[A-Za-z]?\s*$/i, "").trim() || named.trim();
}

/**
 * A quick move-in's own name without the lot it stands on: SimplyDwell
 * names them for the plan and the homesite, "Hawthorne Homesite 42",
 * "Buttonwood Homesite 145" (Jeff, 2026-09-22). An address is left whole —
 * nothing in "17547 Palmiste Dr" looks like a homesite.
 */
export function planNameOf(name: string): string {
  return name
    .replace(/[\s,·–—-]*\b(?:home ?site|lot|residence|unit)\b\s*#?\s*\d+[A-Za-z]?\b.*$/i, "")
    .replace(/[\s,·–—-]*#\s*\d+[A-Za-z]?\s*$/, "")
    .trim();
}

/**
 * Whether two plan keys name the same plan though the builder spelled one
 * of them differently: SimplyDwell's "Hawthorne Homesite 42" stands on the
 * plan it calls "Hawthorn". One key has to be the other's beginning, and
 * the tail it adds no more than two letters, so "Cedar" and "Cedar 2" stay
 * apart.
 */
export function nearlySameKey(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length < 5 || !long.startsWith(short)) return false;
  return /^[a-z]{1,2}$/.test(long.slice(short.length));
}

/**
 * A plan's name without the word a builder puts in front of it: Adams
 * lists "Plan 1512" and prints "FLOORPLAN 1512" on the homes built from it
 * (2026-09-23); David Weekley's "The Waterway" is its "Waterway".
 */
export function bareKey(name: string): string {
  return normKey(name.replace(/^\s*(?:(?:the|plan|model|design|floor ?plan)\b\s*[-:#]?\s*)+/i, ""));
}

/** A URL with no query, no fragment and one trailing slash, so two spellings of a page compare equal. */
function canonicalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    u.search = "";
    u.hash = "";
    if (!u.pathname.endsWith("/")) u.pathname += "/";
    return u.href;
  } catch {
    return null;
  }
}

/**
 * The page a page sits under: SimplyDwell gives each quick move-in a page
 * beneath its plan's, ".../hawthorn-broadleaf/hawthorne-homesite-42/". The
 * surest tie there is, and it does not care how the builder spelled the
 * name.
 */
function parentUrl(url: string | null | undefined): string | null {
  const canonical = canonicalUrl(url);
  if (!canonical) return null;
  try {
    const u = new URL(canonical);
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    u.pathname = `/${parts.slice(0, -1).join("/")}/`;
    return u.href;
  } catch {
    return null;
  }
}

/**
 * Ties every quick move-in in a run to its base plan and flags the base
 * plans that have at least one. In order: the engine's own key, the
 * builder's plan id, the base plan's name where the engine read one, the
 * page the quick move-in's page sits under, and last its own name with the
 * homesite taken off it — exactly, then allowing the builder a letter or
 * two ("Hawthorne Homesite 42" stands on "Hawthorn"). Last, a home that
 * names no plan at all is tied to the one plan of the run with its square
 * footage (and its bedrooms, where both say): Wellen Park lists M/I's
 * homes by address alone, and "17966 Broadleaf Loop", 2,425 sq ft, is the
 * Palm, the only plan of that size (2026-09-23). A quick move-in
 * whose base plan is not in the run keeps the engine's name for it and is
 * marked unmatched, so the review queue can say so. Pure; order and the
 * other fields are kept.
 */
export function linkQuickMoveIns(plans: NormalizedPlan[]): NormalizedPlan[] {
  const bases = plans.filter((p) => !p.quickMoveIn);
  const byKey = new Map(bases.map((b) => [b.planKey, b] as const));
  // Bare names that point at one plan only.
  const byBare = new Map<string, NormalizedPlan | null>();
  for (const b of bases) {
    const bare = bareKey(b.name);
    if (bare) byBare.set(bare, byBare.has(bare) ? null : b);
  }
  const byPlanId = new Map<string, NormalizedPlan>();
  for (const b of bases) {
    const id = planIdOf(b);
    if (id && !byPlanId.has(id)) byPlanId.set(id, b);
  }
  // The same codes spelled any way: "F057", "f057", "F-057".
  const byCode = new Map<string, NormalizedPlan>();
  for (const [id, b] of byPlanId) byCode.set(normKey(id).replace(/-/g, ""), b);
  // A page two plans share says nothing about either, so it is dropped:
  // every plan of a builder whose list is one page would share that page.
  const byUrl = new Map<string, NormalizedPlan | null>();
  for (const b of bases) {
    const url = canonicalUrl(b.sourceUrl);
    if (!url) continue;
    byUrl.set(url, byUrl.has(url) ? null : b);
  }
  const children = new Map<string, number>();

  const linked = plans.map((p) => {
    if (!p.quickMoveIn) return p;
    let base: NormalizedPlan | undefined;
    let matchedBy: RelatedPlanMatch = "unmatched";
    if (p.relatedPlanKey && byKey.has(p.relatedPlanKey)) {
      base = byKey.get(p.relatedPlanKey);
      matchedBy = "extractor";
    }
    if (!base) {
      const id = planIdOf(p);
      if (id && byPlanId.has(id)) {
        base = byPlanId.get(id);
        matchedBy = "plan-id";
      }
    }
    const split = codeAndName(relatedNameOf(p));
    // The plan as the home names it, then without the elevation it was
    // built with (Perry's "3638F E-1"): a plan really named so is found first.
    const plain = withoutElevation(relatedNameOf(p));
    if (!base) {
      // A home that names its plan by the plan's code (David Weekley).
      for (const code of [relatedNameOf(p), split?.code ?? "", plain].map((c) => normKey(c).replace(/-/g, ""))) {
        if (code && byCode.has(code)) {
          base = byCode.get(code);
          matchedBy = "plan-id";
          break;
        }
      }
    }
    for (const name of [relatedNameOf(p), split?.name ?? "", plain]) {
      if (base || !name) continue;
      if (byKey.has(normKey(name))) {
        base = byKey.get(normKey(name));
        matchedBy = "plan-name";
      } else if (byBare.get(bareKey(name))) {
        base = byBare.get(bareKey(name)) ?? undefined;
        matchedBy = "plan-name";
      } else {
        // A name the plan's own begins with, word for word, where it begins
        // only one: Cardel's homes say "Sylvan Paired Home" of the plan it
        // lists as the Sylvan Paired Villa, and three homes at North River
        // Ranch named a plan the site does not have (Jeff, 2026-10-02).
        const key = normKey(name);
        const longer = key ? bases.filter((b) => normKey(b.name).startsWith(`${key}-`)) : [];
        if (longer.length === 1) {
          base = longer[0];
          matchedBy = "plan-name";
        }
      }
    }
    if (!base) {
      const parent = parentUrl(p.sourceUrl);
      const above = parent && parent !== canonicalUrl(p.sourceUrl) ? byUrl.get(parent) : null;
      if (above) {
        base = above;
        matchedBy = "plan-page";
      }
    }
    if (!base) {
      // The quick move-in's own name, less the homesite it stands on.
      const own = normKey(planNameOf(p.name));
      if (own && own !== p.planKey) {
        const exact = byKey.get(own);
        const near = exact ? [exact] : bases.filter((b) => nearlySameKey(b.planKey, own));
        // Only when it points at one plan: a near miss that fits two is a guess.
        if (near.length === 1) {
          base = near[0];
          matchedBy = "plan-name";
        }
      }
    }
    // A plan's code is no name: David Weekley's homes say "F057" where its
    // plans are "The Wagoner" (Palmera, 2026-09-23), so the footage is asked.
    const named = plain;
    const codeOnly = /^[a-z]{0,3}\d{2,5}[a-z]?$/i.test(named.replace(/\s+/g, ""));
    if (!base && (!named || codeOnly) && typeof p.sqft === "number" && p.sqft > 0) {
      // Only when the footage points at one plan: two plans that size is a guess.
      const beds = (v: unknown) => (/^\d+$/.test(text(v)) ? text(v) : null);
      const sized = bases.filter(
        (b) => b.sqft === p.sqft && !(beds(b.beds) && beds(p.beds) && beds(b.beds) !== beds(p.beds))
      );
      if (sized.length === 1) {
        base = sized[0];
        matchedBy = "plan-facts";
      }
    }
    if (base) children.set(base.planKey, (children.get(base.planKey) ?? 0) + 1);
    return {
      ...p,
      relatedPlanKey: base?.planKey ?? null,
      // A home whose plan is not among the community's keeps the plan's
      // name, not its code ("F008 - The Truman" is The Truman), and not
      // the elevation of the home ("3638F E-1" is 3638F).
      relatedPlanName: base?.name ?? (split?.name || plain || null),
      relatedPlanMatch: matchedBy,
    };
  });

  return linked.map((p) => (p.quickMoveIn ? p : { ...p, hasQuickMoveIns: (children.get(p.planKey) ?? 0) > 0 }));
}

/**
 * The plans and homes with each home's tie to its plan as the builder's
 * pages gave it, undoing an earlier linkQuickMoveIns, so that a second
 * pass ties it afresh. A run links its homes, then adds the stand-in plans
 * a person asked to keep, and links again; the second pass took the first
 * pass's answer as the builder's own. Neal's 18014 Meandering Palms
 * Crossing names its plan "Vision", the stand-in kept for it; the first
 * pass, before the stand-in was there, tied it to the one plan whose name
 * begins with that, "Vision 3", and renamed its plan to match, so the
 * second kept Vision 3 and proposed it (Jeff, 2026-10-06). A home `asRead`
 * does not have is left as it is. Pure.
 */
export function withLinksAsRead(plans: NormalizedPlan[], asRead: NormalizedPlan[]): NormalizedPlan[] {
  const before = new Map(asRead.filter((p) => p.quickMoveIn).map((p) => [p.planKey, p] as const));
  return plans.map((p) => {
    const read = p.quickMoveIn ? before.get(p.planKey) : undefined;
    if (!read) return p;
    return { ...p, relatedPlanKey: read.relatedPlanKey, relatedPlanName: read.relatedPlanName, relatedPlanMatch: read.relatedPlanMatch };
  });
}

const hasPrice = (p: NormalizedPlan): boolean =>
  typeof p.price === "number" && Number.isFinite(p.price) && p.price > 0 && text(p.priceDisplay) !== "";

/**
 * A base plan the builder gave no price takes the price of its cheapest
 * quick move-in until the builder prices it (Jeff, 2026-09-20), and says
 * which home it came from. A plan with its own price carries none of that,
 * so a price that arrives clears the marker on the next run. Runs after
 * linkQuickMoveIns; pure.
 */
export function withQuickMoveInPrices(plans: NormalizedPlan[]): NormalizedPlan[] {
  const cheapest = new Map<string, NormalizedPlan>();
  for (const p of plans) {
    if (!p.quickMoveIn || !p.relatedPlanKey || !hasPrice(p)) continue;
    const best = cheapest.get(p.relatedPlanKey);
    if (!best || (p.price as number) < (best.price as number)) cheapest.set(p.relatedPlanKey, p);
  }
  return plans.map((p) => {
    if (p.quickMoveIn) return p;
    // Explicit null, so a marker on the canonical record is cleared by the merge.
    if (hasPrice(p)) return { ...p, priceFromHome: null };
    const home = cheapest.get(p.planKey);
    if (!home) return { ...p, priceFromHome: null };
    return { ...p, price: home.price, priceDisplay: home.priceDisplay, priceFromHome: home.name };
  });
}

/**
 * A base plan the builder shows no picture of takes those of its homes
 * with the most, and the size and garage its homes give where it gives
 * none, until the builder shows its own — the way a plan with no price
 * takes its cheapest home's. Amber Creek is sold out but for one Mayport,
 * whose card is all the page says of the plan; the home's page carries
 * thirty-one pictures (Ryan Homes, 2026-09-23). Runs after
 * linkQuickMoveIns; pure.
 */
export function withQuickMoveInPictures(plans: NormalizedPlan[]): NormalizedPlan[] {
  const richest = new Map<string, NormalizedPlan>();
  for (const p of plans) {
    if (!p.quickMoveIn || !p.relatedPlanKey || !p.galleryImages.length) continue;
    const best = richest.get(p.relatedPlanKey);
    if (!best || p.galleryImages.length > best.galleryImages.length) richest.set(p.relatedPlanKey, p);
  }
  return plans.map((p) => {
    if (p.quickMoveIn || p.galleryImages.length) return p;
    const home = richest.get(p.planKey);
    if (!home) return p;
    return {
      ...p,
      galleryImages: home.galleryImages,
      galleryMeta: home.galleryMeta,
      blueprintImages: p.blueprintImages.length ? p.blueprintImages : home.blueprintImages,
      sqft: p.sqft ?? home.sqft,
      garages: p.garages ?? home.garages,
      virtualTourUrl: p.virtualTourUrl ?? home.virtualTourUrl ?? null,
    };
  });
}

/**
 * A quick move-in the builder shows no picture of takes its base plan's,
 * and the plan's drawings and tour where it has none — the other way from
 * withQuickMoveInPictures, and what Lennar's homes were already given
 * (lennar.ts, withPlanPictures). Starlight lists its homes as rows of a
 * table on the plan's page, an address and a price and nothing more, and
 * all four at Oakfield Lakes went to the queue without a picture while the
 * page above them showed the plan's seventeen (Jeff, 2026-10-06). A home
 * with a picture of its own keeps its gallery as it is. Runs after
 * linkQuickMoveIns and after the plans' galleries are cleaned, so a home
 * is given what its plan will carry; pure.
 */
export function withPlanPicturesOnHomes(plans: NormalizedPlan[]): NormalizedPlan[] {
  const byKey = new Map(plans.filter((p) => !p.quickMoveIn).map((p) => [p.planKey, p] as const));
  return plans.map((home) => {
    if (!home.quickMoveIn || home.galleryImages.length || !home.relatedPlanKey) return home;
    const plan = byKey.get(home.relatedPlanKey);
    if (!plan?.galleryImages.length) return home;
    return {
      ...home,
      galleryImages: plan.galleryImages,
      galleryMeta: plan.galleryMeta,
      blueprintImages: home.blueprintImages.length ? home.blueprintImages : plan.blueprintImages,
      virtualTourUrl: home.virtualTourUrl ?? plan.virtualTourUrl ?? null,
    };
  });
}

/**
 * A home the builder gives no home type is the type of the floor plan it
 * is built from (Jeff, 2026-10-14): a home on the Foxtail plan is a
 * townhome because Foxtail is. The plan as this run read it, else as the
 * site has it (`known`, by plan key), else the community's or builder's
 * setting (`fallback`); with none of them the home waits in the queue for
 * a person to choose. A home whose own page names a type keeps it. Runs
 * after linkQuickMoveIns; pure.
 */
export function withPlanTypesOnHomes(
  plans: NormalizedPlan[],
  known?: Map<string, Partial<NormalizedPlan> | null>,
  fallback?: string | null
): NormalizedPlan[] {
  const byKey = new Map(plans.filter((p) => !p.quickMoveIn).map((p) => [p.planKey, p] as const));
  return plans.map((home) => {
    if (!home.quickMoveIn || home.homeType) return home;
    const key = home.relatedPlanKey ?? null;
    const planType = key ? (byKey.get(key)?.homeType ?? known?.get(key)?.homeType ?? null) : null;
    const homeType = planType ?? fallback ?? null;
    return homeType ? { ...home, homeType } : home;
  });
}

/**
 * The price bracket tag the site filters on: "$400s" for $419,990, "1M"
 * for $1,149,000 and "2M" for $2,450,000 (one "1M+" held too many of
 * Wellen Park's and Lakewood Ranch's plans to help; Jeff, 2026-10-08),
 * "Custom Pricing" when the builder gives no price (Wellen Park's
 * wording), nothing under $100k. The million tags carry no "$": the site's
 * price dropdown lists its tags in alphabetical order, and "$1M" came
 * before "$200s" where "1M" comes after "$900s" (Jeff, 2026-10-08).
 */
export function priceTagOf(price: number | null | undefined): string | null {
  if (price == null || !Number.isFinite(price) || price <= 0) return "Custom Pricing";
  if (price >= 1_000_000) return `${Math.floor(price / 1_000_000)}M`;
  if (price < 100_000) return null;
  return `$${Math.floor(price / 100_000)}00s`;
}

/**
 * The fields that say whether a base plan has quick move-ins, exactly as the
 * freelancers keep them: the boolean, the "QUICK MOVE-INS BELOW" banner text,
 * the badge picture and the status dot, plus the price bracket tag. A quick
 * move-in row carries none of these (they are blank on Wellen Park and Parrish).
 */
export function basePlanMarkers(rec: {
  quickMoveIn: boolean;
  hasQuickMoveIns?: boolean;
  price: number | null;
}): Record<string, unknown> {
  if (rec.quickMoveIn) return {};
  const has = rec.hasQuickMoveIns === true;
  const tag = priceTagOf(rec.price);
  return {
    quickMoveInAvailable: has,
    newConstructionOrMoveIn: has ? "QUICK MOVE-INS BELOW" : "NEW CONSTRUCTION",
    constructionDot: has ? STATUS_DOT_QUICK_MOVE_INS : STATUS_DOT_NEW_CONSTRUCTION,
    quickMoveInImage: has ? QUICK_MOVE_IN_BADGE : null,
    floorPlanPriceTags: tag ? [tag] : [],
  };
}
