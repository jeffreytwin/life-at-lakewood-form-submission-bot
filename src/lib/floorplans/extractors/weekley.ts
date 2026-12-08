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
//
// On 2026-12-08 Weekley's pages were drawn anew, and the data moved: no
// `window.pageData`, but a `data-configuration` on the page's own block
// ("qmi-page-vue-container" for a home, "floorplan-page-vue-container" for a
// plan, "community-page-vue-container" for a community), holding the plan or
// home the page is for (`QuickMoveIn`, `FloorPlan`), its `Photos`, its
// `FloorPlanImages` and its tour, and a card for each other plan and home.
// The strip of facts changed its order with it, so no page's own counts
// were read and every count came from the community page's cards, which a
// reading pairs the wrong way round; and the first "Virtual Tour" link on
// the page was now another plan's card's. The Truman at North River Ranch
// came to the queue with 2 bedrooms for 3, a 1 car garage for 2, and the
// Peppermill's photo slideshow as its tour (Jeff, 2026-12-08). The counts
// and the tour are read off the data too (weekleyFacts, weekleyTour,
// weekleyCards).

import { logger } from "@/lib/shared/logger";
import { documentBase, pictureKey, type PageImage } from "@/lib/floorplans/extractors/plan-page";
import { asTour, bathsOf } from "@/lib/floorplans/standardize";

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

/** A page's `window.pageData = {…}`, as its pages carried their data until 2026-12-08. */
function scriptData(html: string): Data | null {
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

const ENTITIES: Record<string, string> = { quot: '"', amp: "&", apos: "'", lt: "<", gt: ">", nbsp: " " };
/** An attribute's value as it was written, each entity read once: "&amp;rsquo;" is "&rsquo;". */
const attributeText = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

/** A page's `data-configuration="{…}"`, as its pages carry their data since. */
function configuredData(html: string): Data | null {
  for (const m of html.matchAll(/\sdata-configuration\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    try {
      const data = asRecord(JSON.parse(attributeText(m[1] ?? m[2] ?? "")));
      if (Object.keys(data).length) return data;
    } catch {
      // not this one
    }
  }
  return null;
}

/** The page's own data, or null where it has none or it does not parse. Pure; exported for tests. */
export function weekleyPageData(html: string): Data | null {
  return scriptData(html) ?? configuredData(html);
}

const decoded = (s: string) =>
  s
    .replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, "&")
    .trim();

/** Every { Url, Caption } the data holds, by picture: what Weekley calls each picture. A picture's address may be given from the site's root ("/media/…"). */
function captionsIn(data: unknown, baseUrl: string, out = new Map<string, string>(), depth = 0): Map<string, string> {
  if (depth > 12 || !data || typeof data !== "object") return out;
  if (Array.isArray(data)) {
    for (const item of data) captionsIn(item, baseUrl, out, depth + 1);
    return out;
  }
  const record = data as Data;
  if (typeof record.Url === "string" && typeof record.Caption === "string" && record.Caption.trim()) {
    let key: string | null = null;
    try {
      key = pictureKey(new URL(record.Url, baseUrl).href);
    } catch {
      // no address to know it by
    }
    if (key && !out.has(key)) out.set(key, decoded(record.Caption));
  }
  for (const value of Object.values(record)) captionsIn(value, baseUrl, out, depth + 1);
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

/** The pictures the data lists as the page's own: `imageUrls`, or since 2026-12-08 its `Photos`, less any that is a video. */
function ownPictures(data: Data | null): string[] {
  const urls = Array.isArray(data?.imageUrls) ? data.imageUrls : null;
  if (urls) return urls.filter((u): u is string => typeof u === "string" && Boolean(u.trim()));
  const photos = Array.isArray(data?.Photos) ? data.Photos.map(asRecord) : [];
  return urlsOf(photos.filter((p) => p.IsFeaturedVideo !== true && !p.VimeoVideoNumber));
}

/**
 * The page's own photos, whole and in the carousel's order: the data's
 * `imageUrls` or `Photos`, each with what the page calls it — the
 * carousel's title ("The Radke - Study"), failing that the data's caption
 * ("Kitchen"). Empty for a page without the data, for the general readers
 * to try. Pure; exported for tests.
 */
export function weekleyPictures(html: string, pageUrl: string): PageImage[] {
  const data = weekleyPageData(html);
  const urls = ownPictures(data);
  if (!urls.length) return [];
  const baseUrl = documentBase(html, pageUrl);
  const titles = carouselTitles(html);
  const captions = captionsIn(data, baseUrl);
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
 * that is for sale, and a home's own seldom at all. A page drawn since
 * 2026-12-08 lists its own drawings outright, in floor order here. Pure;
 * exported for tests.
 */
export function weekleyDrawings(html: string): string[] {
  const data = weekleyPageData(html);
  if (!data) return [];
  if (typeof data.planId === "string") return drawingsWithId(data, data.planId);
  // Since 2026-12-08 the page's own drawings are a list of their own, the
  // upper floor first as often as not; a plan's and a home's alike.
  const own = Array.isArray(data.FloorPlanImages) ? data.FloorPlanImages.map(asRecord) : [];
  const floor = (d: Data) => Number(/^\s*(\d+)(?:st|nd|rd|th)\s+floor\b/i.exec(String(d.Caption ?? ""))?.[1] ?? Infinity);
  return [...new Set(urlsOf([...own].sort((a, b) => floor(a) - floor(b))))];
}

export interface WeekleyCounts {
  beds: string;
  baths: string;
  garages: string;
}

/** A count as the data gives it: 3, 2.0, "3", "3 - 4", or { Minimum: 2, Maximum: 3 }. Its larger end, and how the page would write it. */
function countOf(value: unknown): { top: number; written: string } | null {
  const range = asRecord(value);
  const ends = (typeof value === "number" ? [value] : typeof value === "string" ? (value.match(/\d+(?:\.\d+)?/g) ?? []).map(Number) : [range.Minimum, range.Maximum])
    .filter((n): n is number => typeof n === "number" && Number.isFinite(n));
  if (!ends.length) return null;
  const low = Math.min(...ends);
  const top = Math.max(...ends);
  return { top, written: low === top ? String(top) : `${low} - ${top}` };
}

/** The counts an entry of the data gives the plan or home it is: null without its bedrooms and full baths. */
function countsOf(entry: Data): WeekleyCounts | null {
  const beds = countOf(entry.Bedrooms);
  const full = countOf(entry.FullBaths);
  const baths = full ? bathsOf(full.top, countOf(entry.HalfBaths)?.top ?? null) : null;
  if (!beds || !beds.top || !baths) return null;
  return { beds: String(beds.top), baths, garages: countOf(entry.Garages)?.written ?? "" };
}

/** The plan or home the page is for, as its data holds it. */
function ownEntry(data: Data | null): Data | null {
  for (const key of ["QuickMoveIn", "FloorPlan"]) {
    const entry = asRecord(data?.[key]);
    if (Object.keys(entry).length) return entry;
  }
  return null;
}

/**
 * The bedrooms, bathrooms and garage of the plan or home the page is for,
 * from its data: a count given as a range is its larger end, and the garage
 * is kept as the page would write it ("2 - 3") for standardGarages to take
 * the larger end of, as the strip of facts was read (standardize.ts,
 * weekleyCounts). Null for a page without the data. Pure; exported for tests.
 */
export function weekleyFacts(html: string): WeekleyCounts | null {
  const own = ownEntry(weekleyPageData(html));
  return own ? countsOf(own) : null;
}

/**
 * The tour of the home the page is for: what its data names
 * (`VirtualTourUrl`), where that is a tour at all — Weekley gives some a
 * slideshow of photographs, which is not (standardize.ts, asTour).
 * `{ tour: null }` where the page names none, or is a plan's: a plan's
 * page names a tour too (`VirtualTour`), but it is the community's, the
 * model home's, the same on every plan's page — The Benton, The Bradson and
 * The Zander at North River Ranch each came to the queue with The
 * Sanborn's (Jeff, 2026-12-08). A plan's own tour is the one on its card
 * (weekleyCards). Null for a page without the data. The links the page
 * draws under "Virtual Tour" are its cards' for other plans and homes,
 * never its own. Pure; exported for tests.
 */
export function weekleyTour(html: string): { tour: string | null } | null {
  const data = weekleyPageData(html);
  if (!ownEntry(data)) return null;
  const named = Object.keys(asRecord(data?.QuickMoveIn)).length && typeof data?.VirtualTourUrl === "string" ? data.VirtualTourUrl : null;
  return { tour: asTour(named) };
}

/** A page's address as the data's `Token` gives it: its path, without a closing slash, in small letters. */
function pathOf(url: string | null | undefined): string | null {
  try {
    return new URL(url ?? "", "https://www.davidweekleyhomes.com").pathname.replace(/\/+$/, "").toLowerCase() || null;
  } catch {
    return null;
  }
}

/** What the data behind a card gives its plan or home: its counts, and its own tour or none. */
export type WeekleyCard = WeekleyCounts & { tour: string | null };

function cardsIn(data: unknown, out: Map<string, WeekleyCard>, depth = 0): void {
  if (depth > 12 || !data || typeof data !== "object") return;
  if (Array.isArray(data)) {
    for (const item of data) cardsIn(item, out, depth + 1);
    return;
  }
  const record = data as Data;
  const path = typeof record.Token === "string" ? pathOf(record.Token) : null;
  const counts = path ? countsOf(record) : null;
  if (path && counts && !out.has(path)) {
    const tour = [record.VirtualTour, record.AlternateVirtualTour].map((u) => asTour(typeof u === "string" ? u : null)).find(Boolean) ?? null;
    out.set(path, { ...counts, tour });
  }
  for (const value of Object.values(record)) cardsIn(value, out, depth + 1);
}

/**
 * The counts and the tour a page's data gives each plan and home it shows
 * a card for, for looking up by the card's link. The card's tour is the
 * plan's own, where the plan's page names only the community's (weekleyTour). A community page's cards print each
 * number after its label — "Stories 2 Bedrooms 3 Full Baths 2 Half Bath 1
 * Car Garage 2" — and a reading of the townhomes' gave every one of them 2
 * bedrooms and a 1 car garage (North River Ranch, Jeff 2026-12-08); the
 * data behind the cards says which number is which. Pure; exported for tests.
 */
export function weekleyCards(html: string): (url: string | null | undefined) => WeekleyCard | null {
  const cards = new Map<string, WeekleyCard>();
  cardsIn(weekleyPageData(html), cards);
  return (url) => cards.get(pathOf(url) ?? "") ?? null;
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
