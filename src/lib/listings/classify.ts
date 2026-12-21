// Does a site show this listing, and in which village? Pure; ported from the
// classify step of the Longboat Key pipeline (backend/sync/pipeline.jsw).
//
// Outcomes:
//   eligible   - Active, an allowed property type, in the site's market,
//                MLS display rights intact, not new construction (unless the
//                site shows it), a whole home (not a share of one, and not
//                a boat rack or a garage condo), a garage count the home
//                could hold, and a village term matches.
//   ineligible - one of those failed; `reason` is the removal reason code the
//                site listing carries if the site currently holds it. For a
//                listing the site never held it simply means "do not add".
//   hold       - nothing can be decided (a blank city on an hourly run); a
//                held listing keeps whatever state it has.
//
// City is filtered here because MLSGrid replication queries do not allow a
// city filter server-side: the hourly pull is MLS-wide.

import type { ReasonCode, VillageWithTerms } from "@/lib/listings/types";

/** RESO PropertyType values a site displays when its row names none (lowercased); ls_sites.property_types decides per site. */
export const ALLOWED_PROPERTY_TYPES = new Set(["residential", "land"]);

export interface ClassifyListing {
  listing_id: string;
  standard_status: string | null;
  property_type: string | null;
  property_sub_type: string | null;
  city: string | null;
  postal_city: string | null;
  subdivision: string | null;
  street_text: string | null;
  mlg_can_view: boolean | null;
  /** RESO NewConstructionYN; null when the record does not say. */
  new_construction?: boolean | null;
  /**
   * What the record says of the home itself, for the three checks Jeff asked
   * for on 2026-12-21. A field left out (undefined) is not judged, so a
   * caller that does not load it rules nothing out by accident; null is the
   * record saying nothing, which for bedrooms is how the MLS files a
   * listing that is not a home (notAHome).
   */
  bedrooms?: number | null;
  living_area?: number | null;
  /** RESO GarageSpaces and Ownership; read from `raw` when not given. */
  garage_spaces?: unknown;
  ownership?: unknown;
  raw?: Record<string, unknown> | null;
}

export interface ClassifyContext {
  /** MLS City / PostalCity values that count as this site's market. */
  marketCities: string[];
  /** RESO PropertyType values the site shows; ALLOWED_PROPERTY_TYPES when absent. */
  propertyTypes?: string[];
  /** Builder listings (NewConstructionYN true) are excluded unless this is set; Jeff, 2026-09-16: off on every site. */
  showNewConstruction?: boolean;
  villages: VillageWithTerms[];
  /** Whether the site currently holds the listing (staged or live). */
  known: boolean;
  /** Full runs may treat a blank city on a held listing as a removal. */
  mode: "incremental" | "full";
}

export type ClassifyOutcome =
  | { kind: "eligible"; village: VillageWithTerms }
  | { kind: "ineligible"; reason: ReasonCode; detail: string }
  | { kind: "hold"; detail: string };

/**
 * The village whose term the subdivision contains. The longest matching term
 * wins (plan decision 5); a term with a street qualifier only matches when
 * the street text contains it too, and a term with an exclusion does not
 * match when the subdivision also contains that.
 *
 * The exclusion exists because longest-wins can only settle a contest
 * between two neighborhoods on the site. Wellen Park's rule is "preserve is
 * The Preserve, unless it is Kensington's" -- and Kensington is not a
 * neighborhood here, so there is nothing for a longer term to beat.
 */
export function matchVillage(
  subdivision: string | null,
  street: string | null,
  villages: VillageWithTerms[]
): VillageWithTerms | null {
  const needle = (subdivision ?? "").toLowerCase();
  if (!needle) return null;
  const streetLower = (street ?? "").toLowerCase();
  let best: { village: VillageWithTerms; length: number; qualified: boolean } | null = null;
  for (const village of villages) {
    if (village.active === false) continue;
    for (const { term, street_term, exclude_term } of village.terms) {
      if (!term || !needle.includes(term)) continue;
      if (street_term && !streetLower.includes(street_term)) continue;
      if (exclude_term && needle.includes(exclude_term)) continue;
      const candidate = { village, length: term.length, qualified: !!street_term };
      if (
        !best ||
        candidate.length > best.length ||
        (candidate.length === best.length && candidate.qualified && !best.qualified)
      ) {
        best = candidate;
      }
    }
  }
  return best?.village ?? null;
}

/**
 * A share of a home, not the home: the MLS files these as Residential with
 * Ownership "Fractional". Life At Sarasota carried six at The Residences on
 * Siesta Key Beach, $20,000 to $80,000 for a sixteenth or an eighth (Jeff,
 * 2026-12-21: "filter out anything that is fractional ownership").
 *
 * The Ownership field alone decides. The remarks do not: "a fraction of the
 * cost" is an ordinary condo at $549,000, and "includes 1/14" is a fee-simple
 * house with a share of a dock.
 */
export function isFractionalOwnership(ownership: unknown): boolean {
  return typeof ownership === "string" && /fraction|time[\s-]?share/i.test(ownership);
}

/** A garage count is only questioned from here up: one to four is any ordinary home. */
export const GARAGE_CHECK_FROM = 5;
/** Fewer square feet of home than this per garage space, and the count is a typing mistake. */
export const MIN_SQFT_PER_GARAGE_SPACE = 125;
/** With no living area to measure against, a count above this is not believed. */
export const MAX_GARAGE_SPACES_UNMEASURED = 20;

/**
 * A garage count the home could not hold (Jeff, 2026-12-21: "a 33 car garage
 * for 770 Palm Avenue Unit 1603 is obviously a mistake ... the 12 car garage
 * is real and should be on the website").
 *
 * Big counts are real on big homes, so the count is weighed against the
 * living area rather than capped. As the MLS had them that day, the mistakes
 * were 2,319 spaces on a 1,316 sq ft house, 33 on a 1,284 sq ft condo (39
 * sq ft of home a space), 30 on a 2,112 sq ft house (70) and 25 on a 2,165
 * sq ft condo (87). The real ones started at 193: eight spaces on a 1,541
 * sq ft house, ten in a 60x40 garage beside a 2,144 sq ft one (214), twelve
 * at 4205 Higel Avenue's 7,003 (584), fifteen on Longboat Key's 11,257 (750).
 * 125 sits in the gap.
 */
export function implausibleGarageSpaces(garageSpaces: unknown, livingArea: number | null | undefined): boolean {
  const spaces = typeof garageSpaces === "number" ? garageSpaces : typeof garageSpaces === "string" && garageSpaces.trim() ? Number(garageSpaces) : NaN;
  if (!Number.isFinite(spaces) || spaces < GARAGE_CHECK_FROM) return false;
  if (typeof livingArea === "number" && livingArea > 0) return livingArea / spaces < MIN_SQFT_PER_GARAGE_SPACE;
  return spaces > MAX_GARAGE_SPACES_UNMEASURED;
}

/** RESO PropertySubType values that are Residential in the MLS and not somewhere to live (lowercased). */
export const NOT_A_HOME_SUB_TYPES = new Set(["dock-rackominium", "garage condo"]);

/** The MLS's "Condo - Hotel", however it is spaced. */
const isCondoHotel = (subType: string): boolean => /^condo\s*-?\s*hotel$/i.test(subType);

/**
 * Why a listing that is not land is not a home, or null when it is one.
 *
 * Jeff, 2026-12-21, first asked for every listing with no bedrooms to go,
 * then for a rule that keeps studios. The MLS tells the two apart itself:
 * it files a studio as 0 bedrooms, with a bathroom and a living area, and
 * leaves the count blank for what was never a home. In the engine's pool
 * that day every blank was a boat rack ("Dock-Rackominium", 86) or a garage
 * condo (20), and every 0 was a studio condo (15) or a condo-hotel room
 * (6), bar one garage condo filed as 0. So the sub type decides for those
 * two, and a blank count for anything else; a 0 is a studio and stays.
 *
 * Except a hotel room (Jeff, the same day: "rule out the hotel-condo rooms
 * too"): a "Condo - Hotel" with 0 bedrooms, which was six 348 sq ft rooms
 * at the Ramada, $89,000 to $155,000. The sub type alone does not decide
 * that one. A Condo - Hotel with bedrooms is a resort condo, and eight were
 * live: Casa del Mar and The Resort at Longboat Key Club on Longboat Key,
 * The Beach Club at Siesta Key, up to $2,295,000.
 *
 * Pure; exported for tests.
 */
export function notAHome(listing: Pick<ClassifyListing, "property_sub_type" | "bedrooms">): string | null {
  const subType = (listing.property_sub_type ?? "").trim();
  if (NOT_A_HOME_SUB_TYPES.has(subType.toLowerCase())) {
    return `Not a home: the MLS files it as a ${subType}; the site shows places to live`;
  }
  if (isCondoHotel(subType) && listing.bedrooms === 0) {
    return `Not a home: a hotel room (the MLS files it as a ${subType} with 0 bedrooms); a ${subType} with a bedroom is shown`;
  }
  if (listing.bedrooms === null) {
    return `Not a home: the MLS gives no bedroom count${subType ? ` for this ${subType}` : ""}, as it does for a boat rack or a garage (a studio is filed as 0 and is shown)`;
  }
  return null;
}

export function classifyListing(listing: ClassifyListing, ctx: ClassifyContext): ClassifyOutcome {
  if (listing.mlg_can_view === false) {
    return {
      kind: "ineligible",
      reason: "mls_revoked",
      detail: "MLS revoked display rights for this listing (MlgCanView is false)",
    };
  }

  const cityRaw = listing.city || listing.postal_city || "";
  const market = ctx.marketCities.map((c) => c.toLowerCase());
  if (!market.includes(cityRaw.toLowerCase())) {
    if (!cityRaw && ctx.known && ctx.mode !== "full") {
      return { kind: "hold", detail: "City is missing from the MLS record; left as is until the nightly full run" };
    }
    return {
      kind: "ineligible",
      reason: "city_change",
      detail: cityRaw
        ? `City is "${cityRaw}", outside the site's market`
        : "City is missing from the MLS record (cannot confirm it is in the site's market)",
    };
  }

  if ((listing.standard_status ?? "").toLowerCase() !== "active") {
    return {
      kind: "ineligible",
      reason: "status_change",
      detail: `Status is ${listing.standard_status || "unknown"}`,
    };
  }

  const propertyType = (listing.property_type ?? "").toLowerCase();
  const allowed = ctx.propertyTypes?.length ? new Set(ctx.propertyTypes.map((t) => t.toLowerCase())) : ALLOWED_PROPERTY_TYPES;
  if (!allowed.has(propertyType)) {
    return {
      kind: "ineligible",
      reason: "property_type",
      detail: `Property type is ${listing.property_type || "unknown"}${listing.property_sub_type ? ` / ${listing.property_sub_type}` : ""} (the site shows ${[...allowed].join(", ")})`,
    };
  }

  if (listing.new_construction === true && !ctx.showNewConstruction) {
    return {
      kind: "ineligible",
      reason: "new_construction",
      detail: "New construction (the MLS flags it NewConstructionYN); the site shows resale listings only",
    };
  }

  const ownership = listing.ownership ?? listing.raw?.Ownership;
  if (isFractionalOwnership(ownership)) {
    return {
      kind: "ineligible",
      reason: "fractional_ownership",
      detail: `Fractional ownership (the MLS files its Ownership as "${String(ownership)}"): a share of a home, not the home`,
    };
  }

  // Land has no bedrooms to count and is not judged by this.
  const whyNotAHome = propertyType === "land" ? null : notAHome(listing);
  if (whyNotAHome) return { kind: "ineligible", reason: "not_a_home", detail: whyNotAHome };

  const garageSpaces = listing.garage_spaces ?? listing.raw?.GarageSpaces;
  if (implausibleGarageSpaces(garageSpaces, listing.living_area)) {
    return {
      kind: "ineligible",
      reason: "garage_count",
      detail: `Garage count looks like a mistake in the MLS record: ${String(garageSpaces)} spaces${listing.living_area ? ` for ${listing.living_area.toLocaleString("en-US")} sq ft of home` : ""}; kept off the site until the record is corrected`,
    };
  }

  const village = matchVillage(listing.subdivision, listing.street_text, ctx.villages);
  if (!village) {
    return {
      kind: "ineligible",
      reason: "no_village",
      detail: `Subdivision "${listing.subdivision ?? ""}" matches no village term`,
    };
  }

  return { kind: "eligible", village };
}
