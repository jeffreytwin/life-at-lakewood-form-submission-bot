// Arthur Rutenberg (AR Homes) extractor. Nothing here asks Claude.
//
// AR Homes put up a new website on 2026-12-17 (Jeff: "having a failure
// with Arthur Rutenberg in Waterside - Wild Blue as well"). Until then a
// community's page named its record in WordPress, the record listed the
// community's plans, and each plan's and home's own record gave its
// counts, photographs and drawing. On the new site those records answer
// with no fields at all, a community's page shows its model home and no
// plans, and every page moved (/builder/nelson-homes-inc/… to
// /custom-homes/florida/…). The builder's own "Home Designs" page lists
// every design AR draws, 62 of them, not the ones it builds in a village.
//
// So the plans are read where they are still listed by village: Lakewood
// Ranch's home finder, which already gave their prices ("Homes From $…",
// Jeff 2026-09-28: the prices arhomes.com showed included the lot and a
// pool package). A card there is a plan where AR has a design by its
// name:
//
//   https://www.arhomes.com/home-designs/<name>/
//
// and that page gives its counts ("Design Features"), its photographs
// (the page's sliders), its drawing ("View Floor Plan") and its tour. A
// card AR has no design for is a home, not a plan ("Lago Showcase Home –
// Lot #435"), and is left out.
//
// The quick move-ins are the builder's homes on offer (Jeff, 2026-10-09:
// "an area where we can see quick move-in homes in Wild Blue"). The
// community's page links its builder ("Meet The Builder",
// /custom-homes/florida/sarasota/91/), whose "Where We Build" page lists
// them as cards with a price and an address. Each home's own page has its
// counts, photographs and drawing, and says where it stands.

import { bathsOf } from "@/lib/floorplans/standardize";
import { streetOf } from "@/lib/floorplans/extractors/cardel";
import { isTourUrl, tourLinkIn, tourUrlIn } from "@/lib/floorplans/extractors/claude-extract";
import { parseHotelCards, sameVillage } from "@/lib/floorplans/extractors/mpc-aggregator";
import { type NormalizedPlan, normKey } from "@/lib/floorplans/types";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

/** Where AR's plans are listed by village, with a price: Lakewood Ranch's home finder, AR only. extractor_params.priceList overrides. */
export const AR_PRICE_LIST = "https://lakewoodranch.com/home-finder/?build%5B%5D=34701&home-search=Search+Homes&submitted=1";

/** A plan as Lakewood Ranch lists it: its name, its price where it gives one, and its page there. */
export interface ListedPrice {
  name: string;
  price: number | null;
  page: string | null;
}

/** What a design's or a home's own page on arhomes.com says of it. */
export interface ArPage {
  name: string | null;
  sqft: number | null;
  beds: number | null;
  baths: string | null;
  garages: number | null;
  photos: string[];
  drawings: string[];
  tour: string | null;
  /** The page's own words, for telling where a home stands. */
  text: string;
}

/** A home as the builder's "Where We Build" page lists it. */
export interface ArHomeCard {
  title: string;
  price: number | null;
  address: string;
  link: string;
}

const decode = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const number = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};
const words = (html: string) =>
  decode(html.replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " "));

/** A plan's name without its article or its number: "The Avila 1427" is the Avila. */
const planName = (name: string) => normKey(decode(name).replace(/^\s*the\s+/i, "").replace(/\s+\d{3,5}$/, ""));

/**
 * The plans Lakewood Ranch's home finder lists in a village: its cards
 * name each plan, say "Homes From $…" (parseHotelCards) and link the
 * plan's page there, which carries its tour where AR's does not (Jeff,
 * 2026-09-28). A home already built is left out; a plan is priced as a
 * plan. Pure; exported for tests.
 */
export function listedPrices(html: string, village: string): ListedPrice[] {
  const wanted = normKey(village);
  return parseHotelCards(html, "https://lakewoodranch.com")
    .filter((c) => (normKey(c.village.replace(/[–—]/g, "-")) === wanted || sameVillage(c.village, village)) && !c.plan.quickMoveIn)
    .map((c) => ({ name: c.plan.name, price: c.plan.price || null, page: c.plan.sourceUrl }));
}

/** AR's page for a design, from the name Lakewood Ranch lists it by: "The Talise II 1746" is …/home-designs/talise-ii/. Pure; exported for tests. */
export function designPage(siteUrl: string, name: string): string | null {
  const slug = planName(name);
  return slug ? new URL(`/home-designs/${slug}/`, siteUrl).href : null;
}

/** A picture at the size WordPress keeps it whole: its widest in a srcset, else its own address. */
function pictureOf(tag: string): string | null {
  const set = tag.match(/\b(?:data-lazy-srcset|srcset)=["']([^"']+)["']/i)?.[1];
  const widest = [...(set ?? "").matchAll(/(\S+)\s+(\d+)w/g)].sort((a, b) => Number(b[2]) - Number(a[2]))[0]?.[1];
  const own = tag.match(/\bdata-lazy-src=["']([^"']+)["']/i)?.[1] ?? tag.match(/\bsrc=["']([^"']+)["']/i)?.[1];
  const address = widest ?? own ?? null;
  return address && /^https?:\/\//i.test(address) ? decode(address) : null;
}

/**
 * One picture under whichever of its sizes and kinds of file a page
 * shows: ".../Atwater_Kitchen2-768x512.webp" and "…-scaled.webp" are
 * Atwater_Kitchen2, and Talise's page shows its Elev_S as a .jpg and as a
 * .webp.
 */
const pictureKey = (address: string) => address.replace(/(?:-(?:\d{2,4}x\d{2,4}|scaled))?\.[a-z]+$/i, "").toLowerCase();

/**
 * What a design's or a home's page says of it. The page is laid out in
 * blocks (arh-slider or arh-hero-image, arh-design-features,
 * arh-banner-image, …) and a few dialogs. The photographs are the
 * gallery's at the top, a slider on one page (Atwater) and a picture with
 * a strip under it on another (Eventide), and the slider of
 * "Architectural Styles" below, each once however many sizes of it the
 * page shows; the banner repeats the first and the marble backgrounds are
 * the site's.
 * The drawing is in the "floorPlan" dialog and the tour in the
 * "virtualTour" one. Lazy pictures keep their address in data-lazy-src,
 * with a copy in a <noscript> that is not read twice. Pure; exported for
 * tests.
 */
export function readArPage(html: string): ArPage {
  const main = (html.match(/<main\b[\s\S]*?<\/main>/i)?.[0] ?? html).replace(/<noscript>[\s\S]*?<\/noscript>/gi, "");
  // Each block, and each dialog, from where it opens to where the next does.
  const marks = [...main.matchAll(/<(?:div|section)\b[^>]*\bclass=["'](arh-[a-z0-9-]+)[\s"']|<dialog\b[^>]*\bid=["']([A-Za-z0-9_-]+)["']/gi)].map((m) => ({
    at: m.index ?? 0,
    name: m[1] ? m[1].toLowerCase() : `dialog:${m[2]}`,
  }));
  const blockAt = (at: number) => marks.filter((m) => m.at <= at).pop()?.name ?? "";
  const photos: string[] = [];
  const drawings: string[] = [];
  const seen = new Set<string>();
  for (const m of main.matchAll(/<img\b[^>]*>/gi)) {
    const address = pictureOf(m[0]);
    if (!address) continue;
    const block = blockAt(m.index ?? 0);
    const list = /^arh-(?:slider|hero-image)$/.test(block) ? photos : /^dialog:floor-?plan$/i.test(block) ? drawings : null;
    if (!list || seen.has(pictureKey(address))) continue;
    seen.add(pictureKey(address));
    list.push(address);
  }
  // A tour's address as the markup writes it: "…?logo=1&#038;info=1".
  const tour = tourUrlIn(main);
  const features = words(main.match(/class=["']arh-design-features[\s\S]*?<\/ul>/i)?.[0] ?? main);
  const title = html.match(/<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i)?.[1] ?? html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  return {
    name: decode(title).replace(/\s+[-–|]\s+AR Homes.*$/i, "").trim() || null,
    sqft: number(features.match(/([\d,]+)\s+(?:Living\s+)?Sq\.?\s*Ft/i)?.[1]),
    beds: number(features.match(/(\d+)\s+Bedrooms?\b/i)?.[1]),
    baths: bathsOf(number(features.match(/(\d+)\s+Bathrooms?\b/i)?.[1]), number(features.match(/(\d+)\s+Half[-\s]Bath/i)?.[1])),
    garages: number(features.match(/(\d+)\s+Car\s+Garage/i)?.[1]),
    photos,
    drawings,
    tour: tour ? decode(tour) : null,
    text: words(main),
  };
}

/** One plan, listed and priced as Lakewood Ranch has it, with what AR's page for its design says. Pure; exported for tests. */
export function normalizeArPlan(listed: ListedPrice, page: ArPage, pageUrl: string): NormalizedPlan | null {
  // The name Lakewood Ranch lists it by, which found its page; AR's own
  // heading is "Atwater" on one page and "The Talise Plan" on another.
  const name = decode(listed.name).replace(/^\s*the\s+/i, "").replace(/\s+\d{3,5}$/, "").trim() || page.name;
  if (!name) return null;
  const price = listed.price ?? null;
  return {
    planKey: normKey(name),
    name,
    price,
    priceDisplay: price ? "$" + price.toLocaleString("en-US") : null,
    beds: page.beds ? String(page.beds) : "",
    baths: page.baths ?? "",
    sqft: page.sqft,
    garages: page.garages ? `${page.garages} car` : null,
    // AR's pages name no kind of home: the connection's or builder's setting says (sync.ts).
    homeType: null,
    quickMoveIn: false,
    comingSoon: false,
    sourceUrl: pageUrl,
    galleryImages: page.photos,
    blueprintImages: page.drawings,
    description: null,
    virtualTourUrl: page.tour,
    // Its page on Lakewood Ranch's site, read for a tour where AR's is silent.
    ...(listed.page ? { raw: { listedPage: listed.page } } : {}),
  };
}

/**
 * The builder's "Where We Build" page, from the link a community's page
 * gives its builder: ".../custom-homes/florida/sarasota/91/?from_property=…"
 * → ".../custom-homes/florida/sarasota/91/where-we-build/". Pure;
 * exported for tests.
 */
export function whereWeBuildPage(communityHtml: string, communityUrl: string): string | null {
  const link = communityHtml.match(/href=["']([^"']*\/custom-homes\/[a-z-]+\/[a-z-]+\/\d+\/)[^"']*["']/i)?.[1];
  return link ? new URL("where-we-build/", new URL(link, communityUrl)).href : null;
}

/**
 * The homes a "Where We Build" page lists: a card each, with its title
 * ("Custom Lago"), its price where it has one, its address and its own
 * page. The page lists the builder's communities and lots as cards too;
 * a home's card links an available home or a model home. Pure; exported
 * for tests.
 */
export function homeCardsIn(html: string): ArHomeCard[] {
  const out: ArHomeCard[] = [];
  for (const card of html.split(/<div\b[^>]*\bid=["']gmw-single-post-\d+["']/i).slice(1)) {
    const link = card.match(/class=["']arh-geo-card__link["'][^>]*\bhref=["']([^"']+)["']/i)?.[1] ?? card.match(/\bhref=["']([^"']+)["'][^>]*class=["']arh-geo-card__link["']/i)?.[1];
    if (!link || !/\/(?:available-homes|model-homes)\//i.test(link)) continue;
    const part = (cls: string) => words(card.match(new RegExp(`class=["']arh-geo-card__${cls}["'][^>]*>([\\s\\S]*?)</(?:h3|p)>`, "i"))?.[1] ?? "");
    const address = part("address") || decode(card.match(/\bdata-address=["']([^"']+)["']/i)?.[1] ?? "");
    const link_ = decode(link);
    if (!out.some((h) => h.link === link_)) out.push({ title: part("title"), price: number(part("price")), address, link: link_ });
  }
  return out;
}

/**
 * Whether a home stands in the village: its page's address names the
 * place (".../available-homes/custom-lago-at-wild-blue/"), or its page
 * does in its own words ("The home sits in Wild Blue at Lakewood Ranch").
 * The place is the village as this site knows it, its last part where it
 * has two: "Waterside - Wild Blue" is Wild Blue. Pure; exported for
 * tests.
 */
export function homeIsIn(link: string, pageText: string, village: string): boolean {
  const place = normKey(village.split(/\s+[-–—]\s+/).pop() ?? "");
  if (!place) return false;
  const named = (text: string) => `-${normKey(text)}-`.includes(`-${place}-`);
  return named(link.replace(/^https?:\/\/[^/]+/i, "").replace(/\//g, " ")) || named(pageText);
}

/** The plan a home is built from, as its title names it: "Custom Lago" and "Lago Model at Wild Blue" are the Lago. */
const homePlanName = (title: string) =>
  decode(title)
    .replace(/\s+at\s+.+$/i, "")
    .replace(/^\s*custom\s+/i, "")
    .replace(/\s+model(?:\s+home)?\s*$/i, "")
    .trim();

/**
 * One home as a quick move-in, named by its street address: its price
 * and address off its card, the rest off its own page. A home with no
 * price is left out: a model home is shown without one, and the old site
 * kept a home it had sold at $0 (Creekside Model at Holliday Farms). Pure;
 * exported for tests.
 */
export function normalizeArHome(card: ArHomeCard, page: ArPage): NormalizedPlan | null {
  const address = card.address.trim();
  if (!address || !card.price) return null;
  const name = streetOf(address);
  return {
    planKey: normKey(name),
    name,
    price: card.price,
    priceDisplay: "$" + card.price.toLocaleString("en-US"),
    beds: page.beds ? String(page.beds) : "",
    baths: page.baths ?? "",
    sqft: page.sqft,
    garages: page.garages ? `${page.garages} car` : null,
    // AR's pages name no kind of home: the connection's or builder's setting says (sync.ts).
    homeType: null,
    quickMoveIn: true,
    comingSoon: false,
    relatedPlanName: homePlanName(card.title) || null,
    sourceUrl: card.link,
    galleryImages: page.photos,
    blueprintImages: page.drawings,
    description: null,
  };
}

/**
 * The tour a plan's page offers: one embedded in it, or behind the link it
 * labels "Virtual Tour" — Eventide's page has one and the record did not
 * say (Jeff, 2026-09-28). A link that is a tour is taken as it is; one to
 * a page of the builder's own is read for the tour it holds. Null when the
 * page offers none. Exported for tests.
 */
export async function planTour(pageUrl: string, read: (url: string) => Promise<string>): Promise<string | null> {
  const html = await read(pageUrl);
  const embedded = tourUrlIn(html);
  if (embedded) return embedded;
  const link = tourLinkIn(html);
  if (!link) return null;
  if (isTourUrl(link)) return link;
  try {
    return tourUrlIn(await read(link));
  } catch {
    return null;
  }
}

async function getText(address: string): Promise<string> {
  const res = await fetch(address, { headers: { "user-agent": UA, accept: "text/html" }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`fetch ${address}: ${res.status}`);
  return res.text();
}

/** A page's text, or null where the site has no such page. Any other failure stops the run. */
async function getPage(address: string): Promise<string | null> {
  const res = await fetch(address, { headers: { "user-agent": UA, accept: "text/html" }, signal: AbortSignal.timeout(30_000) });
  if (res.status === 404 || res.status === 410) return null;
  if (!res.ok) throw new Error(`fetch ${address}: ${res.status}`);
  return res.text();
}

/** Runs `fn` over the items a few at a time, keeping order. */
async function fewAtATime<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += 4) out.push(...(await Promise.all(items.slice(i, i + 4).map(fn))));
  return out;
}

/**
 * The village's homes on offer, from its builder's "Where We Build" page.
 * A page that cannot be read stops the run, as the plans' list does: read
 * as no homes, every home would be proposed away.
 */
async function communityHomes(wherePage: string, village: string): Promise<NormalizedPlan[]> {
  const cards = homeCardsIn(await getText(wherePage)).filter((c) => c.price && c.address);
  const homes = await fewAtATime(cards, async (card) => {
    const html = await getPage(card.link);
    if (html === null) return null;
    const page = readArPage(html);
    return homeIsIn(card.link, page.text, village) ? normalizeArHome(card, page) : null;
  });
  return homes.filter((h): h is NormalizedPlan => h !== null);
}

export async function extractArHomes(params: { url?: string; priceList?: string; communityName?: string }): Promise<NormalizedPlan[]> {
  if (!params.url) throw new Error("this extractor requires extractor_params.url (the community's page)");
  const village = params.communityName ?? "";
  // The community's page, at whichever address: the old ones lead to the new.
  const communityHtml = await getText(params.url);
  const wherePage = whereWeBuildPage(communityHtml, params.url);
  // Without its builder's page the homes cannot be read, and read as none
  // every home would be proposed away.
  if (!wherePage) throw new Error(`${params.url} links no builder's page (/custom-homes/<state>/<city>/<number>/)`);
  // A list that cannot be read, or lists nothing for the village, stops
  // the run: read as no plans, every plan would be proposed away.
  const priceList = params.priceList || AR_PRICE_LIST;
  const listed = listedPrices(await getText(priceList), village);
  if (!listed.length) throw new Error(`${priceList} lists no Arthur Rutenberg plans in ${village || "the village"}`);
  // Each listed plan's design on AR's site. A card AR has no design for is
  // not a plan, and is left out.
  const read = await fewAtATime(listed, async (card) => {
    const pageUrl = designPage(params.url as string, card.name);
    const html = pageUrl ? await getPage(pageUrl) : null;
    if (!pageUrl || html === null) return null;
    return normalizeArPlan(card, readArPage(html), pageUrl);
  });
  const plans = read.filter((p): p is NormalizedPlan => p !== null).filter((p, i, all) => all.findIndex((q) => q.planKey === p.planKey) === i);
  if (!plans.length) throw new Error(`arhomes.com has no design page for any of the ${listed.length} plans ${priceList} lists in ${village || "the village"}`);
  // A tour AR's page does not carry, from the plan's page on Lakewood
  // Ranch's site. A page that cannot be read costs the tour, never the plan,
  // and a run that finds none does not take a working tour away (diff.ts).
  const out = await fewAtATime(plans, async (plan) => {
    if (plan.virtualTourUrl) return plan;
    const listedPage = typeof plan.raw?.listedPage === "string" ? plan.raw.listedPage : null;
    const tour = listedPage ? await planTour(listedPage, getText).catch(() => null) : null;
    return tour ? { ...plan, virtualTourUrl: tour } : plan;
  });
  out.push(...(await communityHomes(wherePage, village)));
  return out;
}
