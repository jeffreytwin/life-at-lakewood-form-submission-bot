// David Weekley's plan and home pages, whose pictures are read off the
// page's own data (Jeff, 2026-12-01).
//
// A Weekley page puts its gallery under no heading, in no lightbox and in
// no block named a gallery: a carousel in #maingraphic, whose first five
// slides are also written out as "pre-loaded" images for the spinner. None
// of the general readers found it, so Claude was asked for the pictures,
// and it listed the five pre-loaded ones. The Radke at Lakeview Crossing
// came to the queue with five photos of eight — no study, kitchen or
// family room — and without its floor plan.
//
// The page says outright which pictures are its own: `window.pageData`
// carries `imageUrls`, the carousel's pictures in the carousel's order, on a
// plan's page and a home's alike.
//
// A plan's page draws its floor plan with a planner of Weekley's, from a
// drawing on a canvas several times its size; the cropped drawing the site
// shows elsewhere ("1st Floor") is in the data, found by the plan's id
// (`planId`). A plan's own page lists only the other plans, so its drawing
// is there only under a home of the plan that is for sale; the community's
// page lists every plan, and gives the same drawing for each. A home's page
// draws its drawings in its markup (".floor-plan-image"), which the general
// reader finds (drawingsMarked).

import { logger } from "@/lib/shared/logger";
import { documentBase, pictureKey, type PageImage } from "@/lib/floorplans/extractors/plan-page";

/** Whether a page is David Weekley's: its pictures and drawings are read by this module. */
export function isWeekleyPage(url: string | null | undefined): boolean {
  try {
    return /(^|\.)davidweekleyhomes\.com$/i.test(new URL(url ?? "").hostname);
  } catch {
    return false;
  }
}

type Data = Record<string, unknown>;
const asRecord = (v: unknown): Data => (v && typeof v === "object" && !Array.isArray(v) ? (v as Data) : {});

/** The page's own data, `window.pageData = {…}`, or null where it has none or it does not parse. Pure; exported for tests. */
export function weekleyPageData(html: string): Data | null {
  const at = html.search(/window\.pageData\s*=\s*\{/);
  if (at < 0) return null;
  const start = html.indexOf("{", at);
  // To the brace that closes the object, outside its strings.
  let depth = 0;
  let quoted = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      try {
        return asRecord(JSON.parse(html.slice(start, i + 1)));
      } catch {
        return null;
      }
    }
  }
  return null;
}

const decoded = (s: string) =>
  s
    .replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, "&")
    .trim();

/** Every { Url, Caption } the data holds, by picture: what Weekley calls each picture. */
function captionsIn(data: unknown, out = new Map<string, string>(), depth = 0): Map<string, string> {
  if (depth > 12 || !data || typeof data !== "object") return out;
  if (Array.isArray(data)) {
    for (const item of data) captionsIn(item, out, depth + 1);
    return out;
  }
  const record = data as Data;
  if (typeof record.Url === "string" && typeof record.Caption === "string" && record.Caption.trim()) {
    const key = pictureKey(record.Url);
    if (!out.has(key)) out.set(key, decoded(record.Caption));
  }
  for (const value of Object.values(record)) captionsIn(value, out, depth + 1);
  return out;
}

/** The titles the carousel gives its slides ("The Radke - Study"), by picture. */
function carouselTitles(html: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of html.matchAll(/<div\b[^>]*\bclass=["'][^"']*\bcarousel-image-wrapper\b[^"']*["'][^>]*>\s*(<img\b[^>]*>)/gi)) {
    const src = m[1].match(/\ssrc\s*=\s*["']([^"']+)["']/i)?.[1];
    const title = m[1].match(/\stitle\s*=\s*["']([^"']*)["']/i)?.[1];
    if (src && title?.trim()) out.set(pictureKey(decoded(src)), decoded(title));
  }
  return out;
}

/**
 * The page's own photos, whole and in the carousel's order: the data's
 * `imageUrls`, each with what the page calls it — the carousel's title
 * ("The Radke - Study"), failing that the data's caption ("Kitchen").
 * Empty for a page without the data, for the general readers to try. Pure;
 * exported for tests.
 */
export function weekleyPictures(html: string, pageUrl: string): PageImage[] {
  const data = weekleyPageData(html);
  const urls = Array.isArray(data?.imageUrls) ? data.imageUrls.filter((u): u is string => typeof u === "string" && Boolean(u.trim())) : [];
  if (!urls.length) return [];
  const baseUrl = documentBase(html, pageUrl);
  const titles = carouselTitles(html);
  const captions = captionsIn(data);
  const seen = new Set<string>();
  const out: PageImage[] = [];
  for (const url of urls) {
    let src: string;
    try {
      src = new URL(decoded(url), baseUrl).href;
    } catch {
      continue;
    }
    const key = pictureKey(src);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ src, alt: titles.get(key) ?? captions.get(key) ?? "" });
  }
  return out;
}

/** A list of pictures in the data, as its addresses. */
const urlsOf = (list: unknown): string[] =>
  Array.isArray(list) ? list.map((item) => asRecord(item).Url).filter((u): u is string => typeof u === "string" && Boolean(u.trim())) : [];

/** The first object in the data whose Id is this one. */
function withId(data: unknown, id: string, depth = 0): Data | null {
  if (depth > 12 || !data || typeof data !== "object") return null;
  if (Array.isArray(data)) {
    for (const item of data) {
      const found = withId(item, id, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const record = data as Data;
  if (record.Id === id) return record;
  for (const value of Object.values(record)) {
    const found = withId(value, id, depth + 1);
    if (found) return found;
  }
  return null;
}

/** The drawings the data gives the plan or home with this id: a home's own where it has them, else the community's of the plan, else the plan's. */
function drawingsWithId(data: unknown, id: string): string[] {
  const own = withId(data, id);
  if (!own) return [];
  for (const list of [own.JobSpecificFloorPlanImages, own.FloorPlanImagesOverride, own.FloorPlanImages, asRecord(own.PlanMaster).FloorPlanImages]) {
    const urls = urlsOf(list);
    if (urls.length) return [...new Set(urls)];
  }
  return [];
}

/**
 * The drawings the page's data gives the plan or home the page is for,
 * found by the page's `planId` ("FloorPlans/85445" for a plan,
 * "showcases/106023" for a home). A page's data lists only the other plans
 * and homes, so a plan's drawing is there only under a home of the plan
 * that is for sale, and a home's own seldom at all. Pure; exported for tests.
 */
export function weekleyDrawings(html: string): string[] {
  const data = weekleyPageData(html);
  return data && typeof data.planId === "string" ? drawingsWithId(data, data.planId) : [];
}

/** The community's page a plan's page sits under: its address, less the plan's own name. Pure; exported for tests. */
export function weekleyCommunityPage(planUrl: string): string | null {
  try {
    const url = new URL(planUrl);
    const parts = url.pathname.replace(/\/+$/, "").split("/");
    // /new-homes/<state>/<market>/<city>/<community>/<plan>
    if (parts[1]?.toLowerCase() !== "new-homes" || parts.length < 7) return null;
    url.pathname = parts.slice(0, -1).join("/");
    url.search = "";
    url.hash = "";
    return url.href;
  } catch {
    return null;
  }
}

type PageReader = (url: string) => Promise<{ url: string; html: string }>;

/** A community's page, read once for all its plans: a run reads its plans' pages one after another. */
const communityReads = new WeakMap<PageReader, Map<string, { at: number; page: Promise<string> }>>();
const COMMUNITY_READ_KEPT_MS = 30 * 60_000;

function communityHtml(read: PageReader, url: string): Promise<string> {
  const reads = communityReads.get(read) ?? new Map<string, { at: number; page: Promise<string> }>();
  communityReads.set(read, reads);
  const kept = reads.get(url);
  if (kept && Date.now() - kept.at < COMMUNITY_READ_KEPT_MS) return kept.page;
  const page = read(url).then((p) => p.html);
  // A read that failed is not kept: the next plan asks again.
  page.catch(() => reads.delete(url));
  reads.set(url, { at: Date.now(), page });
  return page;
}

/**
 * The page's own floor plan drawings. A plan's are its drawings in its own
 * page's data, failing those in its community's page's data — the same
 * drawing either way, so a home of the plan coming up for sale or selling
 * changes nothing. A home's are its data's, where it has them. Empty where
 * neither gives any, for the general reader's look at the markup.
 */
export async function weekleyDrawingsFor(html: string, pageUrl: string, read: PageReader): Promise<string[]> {
  const own = weekleyDrawings(html);
  if (own.length) return own;
  const id = weekleyPageData(html)?.planId;
  const community = typeof id === "string" && /^FloorPlans\//i.test(id) ? weekleyCommunityPage(pageUrl) : null;
  if (!community) return [];
  try {
    return drawingsWithId(weekleyPageData(await communityHtml(read, community)), id as string);
  } catch (error) {
    logger.warn("David Weekley's community page could not be read for a plan's drawing", {
      url: community,
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}
