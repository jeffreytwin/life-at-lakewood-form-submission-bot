import { supabase } from "@/lib/supabase/client";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { etDate } from "./logic";

/**
 * Each location's standing on Google: its rating and how many reviews it
 * has, asked of Google's Places API once a day and kept, so the Reviews
 * page can also say how many reviews a location has gained (Jeff,
 * 2026-12-04).
 *
 * A location's Google profile is found from the review link the frontlines
 * team already keeps for it. The link carries the profile's number, and a
 * search for the location by name is only believed when Google's own link
 * for the result carries the same number, so one location can never be
 * shown another's reviews.
 */

const PLACES = "https://places.googleapis.com/v1";

/**
 * The Google profile number inside a review link such as
 * https://g.page/r/CRTw0_fakvjWEB0/review. The code after /r/ is a small
 * packed record whose first field is that number. Null for any other link.
 */
export function profileNumberFromReviewLink(link: string | null | undefined): string | null {
  const code = /\/r\/([A-Za-z0-9_-]+)/.exec(link ?? "")?.[1];
  if (!code) return null;
  const bytes = Buffer.from(code, "base64url");
  // 0x09 marks field 1 as eight bytes, lowest first.
  if (bytes.length < 9 || bytes[0] !== 0x09) return null;
  return bytes.readBigUInt64LE(1).toString();
}

/** The profile number in a Google Maps link ("…?cid=154902…"), if it has one. */
export function profileNumberFromMapsLink(link: string | null | undefined): string | null {
  return /[?&]cid=(\d+)/.exec(link ?? "")?.[1] ?? null;
}

interface FoundPlace {
  id?: string;
  googleMapsUri?: string;
  rating?: number;
  userRatingCount?: number;
}

/** Of Google's search results, the one that is this profile; null when none is. */
export function pickPlace(places: FoundPlace[], profileNumber: string): FoundPlace | null {
  return places.find((p) => profileNumberFromMapsLink(p.googleMapsUri) === profileNumber) ?? null;
}

export function googleConnected(): boolean {
  return !!process.env.GOOGLE_PLACES_API_KEY?.trim();
}

async function google(path: string, fields: string, body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(`${PLACES}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": process.env.GOOGLE_PLACES_API_KEY!.trim(),
      "X-Goog-FieldMask": fields,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const said = (json.error as { message?: string } | undefined)?.message;
    throw new Error(`Google answered ${response.status}${said ? `: ${said}` : ""}`);
  }
  return json;
}

export interface ReputationResult {
  location: string;
  outcome: "updated" | "no_link" | "not_found" | "failed";
  rating?: number | null;
  reviewCount?: number;
  detail?: string;
}

export interface ReputationRun {
  connected: boolean;
  results: ReputationResult[];
}

/**
 * Asks Google for every location's rating and review count and keeps
 * today's answer. A location with no review link has no profile to ask
 * about. One location failing never stops the others.
 */
export async function refreshReputation(now: Date = new Date()): Promise<ReputationRun> {
  if (!googleConnected()) return { connected: false, results: [] };

  const { data, error } = await supabase
    .from("locations")
    .select("id, name, review_link, google_place_id")
    .order("name");
  if (error) throw error;

  const results: ReputationResult[] = [];
  for (const loc of data ?? []) {
    const name = loc.name as string;
    const profileNumber = profileNumberFromReviewLink(loc.review_link as string | null);
    if (!profileNumber) {
      results.push({ location: name, outcome: "no_link" });
      continue;
    }
    try {
      let place: FoundPlace | null = null;
      if (loc.google_place_id) {
        const found = (await google(
          `/places/${loc.google_place_id}`,
          "id,googleMapsUri,rating,userRatingCount"
        )) as FoundPlace;
        // The review link may have been changed to another profile since.
        if (profileNumberFromMapsLink(found.googleMapsUri) === profileNumber) place = found;
      }
      if (!place) {
        const search = await google(
          "/places:searchText",
          "places.id,places.googleMapsUri,places.rating,places.userRatingCount",
          { textQuery: `${name} Florida` }
        );
        place = pickPlace((search.places as FoundPlace[] | undefined) ?? [], profileNumber);
        if (place?.id) {
          await supabase.from("locations").update({ google_place_id: place.id }).eq("id", loc.id);
        }
      }
      if (!place) {
        results.push({
          location: name,
          outcome: "not_found",
          detail: "Google's search didn't return the profile behind this review link",
        });
        continue;
      }

      const row = {
        location_id: loc.id,
        source: "google",
        checked_on: etDate(now),
        rating: place.rating ?? null,
        review_count: place.userRatingCount ?? 0,
      };
      const { error: saveError } = await supabase
        .from("review_reputation")
        .upsert(row, { onConflict: "location_id,source,checked_on" });
      if (saveError) throw saveError;
      results.push({
        location: name,
        outcome: "updated",
        rating: row.rating,
        reviewCount: row.review_count,
      });
    } catch (lookupError) {
      logger.error("Reputation check failed", { location: name, error: describeError(lookupError) });
      results.push({ location: name, outcome: "failed", detail: describeError(lookupError) });
    }
  }
  return { connected: true, results };
}

export interface LocationReputation {
  location_id: string;
  rating: number | null;
  review_count: number;
  checked_on: string;
  /** Reviews gained over about the last thirty days; null until there is that much history. */
  gained_30d: number | null;
}

/** The latest reading per location, with the gain over the last thirty days. */
export async function loadReputation(now: Date = new Date()): Promise<LocationReputation[]> {
  const since = etDate(new Date(now.getTime() - 45 * 86_400_000));
  const { data, error } = await supabase
    .from("review_reputation")
    .select("location_id, rating, review_count, checked_on")
    .eq("source", "google")
    .gte("checked_on", since)
    .order("checked_on", { ascending: true });
  if (error) throw error;

  const monthAgo = etDate(new Date(now.getTime() - 30 * 86_400_000));
  const byLocation = new Map<string, { location_id: string; rating: number | null; review_count: number; checked_on: string }[]>();
  for (const row of data ?? []) {
    const list = byLocation.get(row.location_id as string) ?? [];
    list.push({
      location_id: row.location_id as string,
      rating: row.rating === null ? null : Number(row.rating),
      review_count: row.review_count as number,
      checked_on: row.checked_on as string,
    });
    byLocation.set(row.location_id as string, list);
  }

  return [...byLocation.values()].map((readings) => {
    const latest = readings[readings.length - 1];
    // The last reading from a month ago or earlier is the one to count from.
    const baseline = [...readings].reverse().find((r) => r.checked_on <= monthAgo);
    return { ...latest, gained_30d: baseline ? latest.review_count - baseline.review_count : null };
  });
}
