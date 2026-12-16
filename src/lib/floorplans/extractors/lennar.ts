// Lennar extractor (json_api): community pages embed Apollo state in
// __NEXT_DATA__ (props.pageProps.initialApolloState). PlanType entities are
// base plans; HomesiteType entities are quick move-in inventory referencing
// their plan. Supports params.url or params.urls[] (series/collection pages
// merged, deduped by planKey).
//
// A community page carries a plan in brief — its hero picture and the
// first of its elevations (the cache key is `elevationImages({"first":1})`,
// which is why a plan used to arrive with one picture and no drawing).
// Each plan's own page carries it whole: every elevation, a walkthrough of
// named rooms each with its picture, the floor plan drawings, the builder's
// overview, the garages and the tour (Prosperity Lakes, 2026-09-23). So
// every plan's page is read too — a plain fetch and a parse, no model.

import { classifyRoom, orderGallery, type GalleryInput } from "@/lib/floorplans/gallery-order";
import { showablePicture, standardHomeType, unaddressedHomesNamed } from "@/lib/floorplans/standardize";
import { type NormalizedPlan, normKey } from "@/lib/floorplans/types";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

type ApolloEntity = Record<string, unknown>;
type Apollo = Record<string, ApolloEntity>;

const money = (n: unknown) =>
  typeof n === "number" && n > 0 ? "$" + n.toLocaleString("en-US") : null;

/** An image node's address, however Lennar nests it: {url}, {image: {url}}, or a floor's {default: {image: {url}}}. */
const imgUrl = (node: unknown): string | null => {
  const n = node as { image?: { url?: string }; url?: string; default?: { image?: { url?: string } } } | null;
  return n?.image?.url ?? n?.url ?? n?.default?.image?.url ?? null;
};

/** A field of an Apollo entity, including one cached under arguments: `elevationImages({"first":1})`. */
function field(e: ApolloEntity, name: string): unknown {
  if (e[name] !== undefined) return e[name];
  const key = Object.keys(e).find((k) => k.startsWith(`${name}(`));
  return key ? e[key] : undefined;
}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * A plan's starting price, or none where Lennar shows words in its place.
 * A plan not yet priced carries `customPrice: "Coming Soon"`, which the site
 * shows instead of the price, and a stand-in `startingPrice` that is not
 * one: $999,999 on every plan at Prosperity Lakes and Seaire, $51,000 on
 * Calusa Country Club's (2026-10-02). Exported for tests.
 */
export function planPrice(e: ApolloEntity): number | null {
  if (typeof e.customPrice === "string" && e.customPrice.trim()) return null;
  const n = e.startingPrice;
  return typeof n === "number" && n > 0 && n !== 999_999 ? n : null;
}

/**
 * What a community says it builds — its `types` and its name ("The
 * Townhomes", "Veranda Condominiums", "Coach Homes") — as the site's home
 * type. Exported for tests.
 */
export function communityHomeType(community: ApolloEntity | undefined): string | null {
  if (!community) return null;
  const types = list(community.types)
    .map((t) => (typeof t === "string" ? t : typeof t === "object" && t ? Object.values(t).filter((v) => typeof v === "string").join(" ") : ""))
    .join(" ")
    .replace(/_/g, " ");
  // The collection's name first: "Coach Homes" says more than "Single Family".
  const name = String(community.name ?? "");
  // Lennar's condominiums go by the names of their buildings: the "Veranda"
  // and "Terrace" collections at Calusa Country Club (2026-09-23).
  const condominium = /\b(veranda|terrace)\b/i.test(name) ? "Condominium" : null;
  return standardHomeType(name) ?? condominium ?? standardHomeType(types);
}

/**
 * A plan's pictures in the site's order: the first elevation leads (the
 * front of the house), then each room of the walkthrough by its name, the
 * hero where it is not already one of them, and the other elevations last.
 * Exported for tests.
 */
export function planGallery(e: ApolloEntity): { urls: string[]; meta: NonNullable<NormalizedPlan["galleryMeta"]> } {
  const items: GalleryInput[] = [];
  const elevations = list(field(e, "elevationImages"))
    .map((el) => ({ src: imgUrl(el), caption: String((el as { title?: string })?.title ?? "") || null }))
    .filter((el): el is { src: string; caption: string | null } => Boolean(el.src));
  if (elevations[0]) items.push({ src: elevations[0].src, kind: "primary", caption: elevations[0].caption });
  const walkthrough = field(e, "walkthrough") as { allRooms?: unknown[] } | null | undefined;
  for (const room of list(walkthrough?.allRooms)) {
    const r = room as { name?: string; content?: { hero?: unknown; roomImageGallery?: unknown[] } };
    const name = String(r.name ?? "");
    const kind = classifyRoom(name);
    for (const picture of [r.content?.hero, ...list(r.content?.roomImageGallery)]) {
      const src = imgUrl(picture);
      if (src) items.push({ src, caption: name || null, room: kind });
    }
  }
  const hero = imgUrl(field(e, "heroImage"));
  if (hero) {
    const alt = String((field(e, "heroImage") as { alt?: string } | null)?.alt ?? "");
    items.push({ src: hero, caption: alt || null });
  }
  for (const el of elevations.slice(1)) items.push({ src: el.src, kind: "exterior", caption: el.caption });
  const ordered = orderGallery(items);
  return { urls: ordered.urls, meta: ordered.meta };
}

/** A plan's floor plan drawings: each floor's drawing, then its reversed version. Exported for tests. */
export function planDrawings(e: ApolloEntity): string[] {
  const out: string[] = [];
  for (const floor of list(field(e, "floorplans"))) {
    const f = floor as { default?: unknown; reversed?: unknown };
    for (const src of [imgUrl(f.default) ?? imgUrl(floor), imgUrl(f.reversed)]) {
      if (src && !out.includes(src)) out.push(src);
    }
  }
  return out;
}

/**
 * The words Lennar shows in place of a home's price: "Mid $700K", "Low
 * $800K". Each "Coming soon" home at Calusa Country Club carries them, and
 * beside them a `price` that is its plan's starting price and not its own:
 * 20414 Hawking Place went to the site at $607,999 where Lennar says "High
 * $700K" (Jeff, 2026-11-18). Exported for tests.
 */
export function priceWording(e: ApolloEntity): string | null {
  const words = typeof e.formattedPrice === "string" ? e.formattedPrice.trim() : "";
  return words || null;
}

/**
 * A home's own price, or none where Lennar words it instead (priceWording):
 * the number beside the words is not the home's, so no plan takes it for
 * its own and the price that replaces it goes to a person.
 */
function homePrice(e: ApolloEntity): number | null {
  if (priceWording(e)) return null;
  return typeof e.price === "number" && e.price > 0 ? e.price
    : typeof e.wasPrice === "number" && e.wasPrice > 0 ? e.wasPrice : null;
}

export function plansFromPage(apollo: Apollo, pagePath: string): NormalizedPlan[] {
  const out: NormalizedPlan[] = [];
  const planNames = new Map<string, string>();
  const planTypes = new Map<string, string | null>();

  for (const [key, e] of Object.entries(apollo)) {
    if (!key.startsWith("PlanType:")) continue;
    const url = String(e.url ?? "");
    if (!url.startsWith(pagePath)) continue; // only this community's plans
    const name = String(e.name ?? "").trim();
    if (!name) continue;
    planNames.set(key, name);
    const communityRef = (e.community as { __ref?: string } | null)?.__ref;
    const homeType = communityHomeType(communityRef ? apollo[communityRef] : undefined);
    planTypes.set(key, homeType);
    const gallery = planGallery(e);
    const garages = e.garages != null ? String(e.garages) : null;
    const tour = typeof e.virtualTourUrl === "string" && e.virtualTourUrl ? e.virtualTourUrl : null;
    const price = planPrice(e);
    out.push({
      planKey: normKey(name),
      name,
      price,
      priceDisplay: money(price),
      beds: e.beds != null ? String(e.beds) : "",
      baths: e.halfBaths ? `${e.baths}.5` : e.baths != null ? String(e.baths) : "",
      sqft: typeof e.sqft === "number" ? e.sqft : null,
      garages: garages ? `${garages} car` : null,
      homeType,
      quickMoveIn: false,
      comingSoon: String(e.status ?? "").toLowerCase().includes("coming"),
      sourceUrl: `https://www.lennar.com${url}`,
      description: typeof e.overview === "string" && e.overview.trim() ? e.overview.trim() : null,
      virtualTourUrl: tour,
      galleryImages: gallery.urls,
      galleryMeta: gallery.meta,
      blueprintImages: planDrawings(e),
      raw: { lennarId: e.id, planId: key, homesOnOffer: typeof e.availableHomesitesCount === "number" ? e.availableHomesitesCount : null },
    });
  }

  for (const [key, e] of Object.entries(apollo)) {
    if (!key.startsWith("HomesiteType:")) continue;
    const planRef = (e.plan as { __ref?: string } | null)?.__ref;
    const planName = planRef ? planNames.get(planRef) : null;
    if (!planName) continue; // only homesites for this community's plans
    // A homesite Lennar has not given an address yet (Calusa Country Club's
    // four "COMING_SOON" lots, 2026-11-18) is named for its plan and its lot
    // (unaddressedHomesNamed), and keyed by Lennar's number for it: the key
    // those four were first filed under, so each stays the row it is.
    const address = String(e.address ?? e.streetAddress ?? "").trim();
    const unaddressed = address ? null : String(e.id ?? key.slice("HomesiteType:".length));
    const lot = typeof e.number === "string" || typeof e.number === "number" ? String(e.number).trim() : "";
    const name = address || `${planName} (Quick Move-In ${unaddressed})`;
    const price = homePrice(e);
    const worded = priceWording(e);
    // A home with no photo of its own is given Lennar's "Coming Soon"
    // stand-in, which is not the home: it is led by its plan's pictures
    // instead (withPlanPictures; Jeff, 2026-09-24).
    const own = imgUrl(e.elevationImage);
    const photo = own && showablePicture(own) ? own : null;
    out.push({
      planKey: normKey(name),
      name,
      price,
      priceDisplay: worded ?? money(price),
      beds: e.beds != null ? String(e.beds) : "",
      baths: e.halfBaths ? `${e.baths}.5` : e.baths != null ? String(e.baths) : "",
      sqft: typeof e.sqft === "number" ? e.sqft : null,
      garages: null,
      homeType: planRef ? planTypes.get(planRef) ?? null : null,
      quickMoveIn: true,
      comingSoon: false,
      sourceUrl: e.url ? `https://www.lennar.com${e.url}` : null,
      galleryImages: photo ? [photo] : [],
      blueprintImages: [],
      raw: { lennarId: e.id, relatedPlan: planName, planId: planRef, ...(unaddressed ? { unaddressed, ...(lot ? { lot } : {}), lotComingSoon: /coming/i.test(String(e.status ?? "")) } : {}) },
    });
  }
  return unaddressedHomesNamed(out);
}

/** The Apollo state a Lennar page carries. */
async function apolloOf(url: string): Promise<{ apollo: Apollo; path: string; html: string }> {
  const res = await fetch(url, {
    headers: { "user-agent": UA, accept: "text/html" },
    redirect: "follow",
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`fetch ${url}: ${res.status}`);
  const html = await res.text();
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error(`no __NEXT_DATA__ at ${url}`);
  const apollo = JSON.parse(m[1])?.props?.pageProps?.initialApolloState;
  if (!apollo) throw new Error(`no initialApolloState at ${url}`);
  return { apollo, path: new URL(res.url || url).pathname, html };
}

/**
 * The pages one level beneath a community that a page links to: its
 * series. A community Lennar has split into collections keeps no plans of
 * its own, and its old address sends a visitor to the region's page —
 * Aurora became "Townhomes" and "Patio Homes", Lorraine Lakes "Executive",
 * "Estate" and "Manor" homes (2026-09-23). Exported for tests.
 */
export function seriesLinks(html: string, communityPath: string): string[] {
  const path = communityPath.replace(/\/+$/, "");
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const out = new Set<string>();
  for (const m of html.matchAll(new RegExp(`${escaped}/([a-z0-9][a-z0-9-]*)(?=[\\\\"'?#])`, "g"))) {
    out.add(`https://www.lennar.com${path}/${m[1]}`);
  }
  return [...out];
}

/**
 * The first level beneath a community of every link that goes deeper: the
 * series a home's or a plan's address sits in. Stillwater's own page
 * stopped linking to its Executive Homes once it had a plan of its own,
 * and the only word of them left was the city's page listing their homes
 * at ".../executive-homes/maria/23403600099" (2026-11-21). A plan's
 * address is such a level too, where the community keeps its plans
 * itself, so what is found is a place to look and not yet a series
 * (isSeriesPage). Exported for tests.
 */
export function seriesAbove(html: string, communityPath: string): string[] {
  const path = communityPath.replace(/\/+$/, "");
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const out = new Set<string>();
  for (const m of html.matchAll(new RegExp(`${escaped}/([a-z0-9][a-z0-9-]*)/[a-z0-9]`, "g"))) {
    out.add(`https://www.lennar.com${path}/${m[1]}`);
  }
  return [...out];
}

/**
 * A community's series pages: those the page it landed on links to, and
 * those the city's page lists beneath it (a region's page may show only
 * some of them), then those either page only reaches into (seriesAbove).
 */
async function seriesOf(target: string, landing: string): Promise<string[]> {
  const path = new URL(target).pathname.replace(/\/+$/, "");
  const parent = path.slice(0, path.lastIndexOf("/"));
  let city = "";
  try {
    const res = await fetch(`https://www.lennar.com${parent}`, {
      headers: { "user-agent": UA, accept: "text/html" },
      redirect: "follow",
      signal: AbortSignal.timeout(30_000),
    });
    if (res.ok) city = await res.text();
  } catch {
    // The landing page's links are all there is.
  }
  return [...new Set([...seriesLinks(landing, path), ...seriesLinks(city, path), ...seriesAbove(landing, path), ...seriesAbove(city, path)])];
}

/**
 * Whether a page is one of a community's series: a collection with an
 * address of its own. A plan's page and a home's page sit one level
 * beneath a community too, and carry their community at its own address,
 * not theirs. Exported for tests.
 */
export function isSeriesPage(apollo: Apollo, pagePath: string): boolean {
  const path = pagePath.replace(/\/+$/, "");
  return Object.entries(apollo).some(
    ([key, e]) => key.startsWith("CommunityType:") && String(e.url ?? "").replace(/\/+$/, "") === path
  );
}

/** Runs `fn` over the items a few at a time, keeping order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

/**
 * The plan as its own page carries it, or none where the page read is not
 * the plan's. An address Lennar has taken down sends a visitor up to the
 * series and on to the community, and the community's page carries every
 * plan in brief: one elevation, one drawing, no garages. The day Lennar
 * took its Sarasota / Manatee market off its site, Calusa Country Club's
 * page was still being served from a kept copy while its plans' pages led
 * back to it, the brief was taken for the whole, and the queue proposed
 * taking the garages off 28 plans (Jeff, 2026-12-16). A plan's own page
 * carries the plan at the page's address. By Lennar's id first: a page may
 * carry another plan of the same name from another collection
 * (preferredPlan). Pure; exported for tests.
 */
export function planOnOwnPage(onPage: NormalizedPlan[], plan: NormalizedPlan, pagePath: string): NormalizedPlan | undefined {
  const at = pagePath.replace(/\/+$/, "");
  const pathOf = (url: string | null | undefined) => {
    try {
      return url ? new URL(url).pathname.replace(/\/+$/, "") : "";
    } catch {
      return "";
    }
  };
  const own = onPage.filter((p) => !p.quickMoveIn && pathOf(p.sourceUrl) === at);
  return own.find((p) => p.raw?.planId && p.raw.planId === plan.raw?.planId) ?? own.find((p) => p.planKey === plan.planKey);
}

/**
 * A base plan with what its own page adds: the whole gallery, the
 * drawings, the overview, the garages and the tour. The community page's
 * facts stand; a page that will not load, or that leads somewhere else
 * than the plan (planOnOwnPage), leaves the plan as the list had it,
 * marked unread so the diff keeps what an earlier run found.
 */
async function withPlanPage(plan: NormalizedPlan): Promise<NormalizedPlan> {
  if (plan.quickMoveIn || !plan.sourceUrl) return plan;
  try {
    const { apollo, path } = await apolloOf(plan.sourceUrl);
    const whole = planOnOwnPage(plansFromPage(apollo, path), plan, path);
    if (!whole) return { ...plan, pageUnread: true };
    return {
      ...plan,
      galleryImages: whole.galleryImages.length ? whole.galleryImages : plan.galleryImages,
      galleryMeta: whole.galleryImages.length ? whole.galleryMeta : plan.galleryMeta,
      blueprintImages: whole.blueprintImages.length ? whole.blueprintImages : plan.blueprintImages,
      description: plan.description ?? whole.description ?? null,
      garages: plan.garages ?? whole.garages,
      virtualTourUrl: plan.virtualTourUrl ?? whole.virtualTourUrl ?? null,
      homeType: plan.homeType ?? whole.homeType,
    };
  } catch {
    return { ...plan, pageUnread: true };
  }
}

/**
 * Of two plans of one name in a community, the one that is for sale. A
 * community's collections may each have a plan of the name: Prosperity
 * Lakes' Estates show their Columbia as "MODEL ONLY", with no price, and
 * its Manors sell theirs from $358,490 with two homes on it; the first
 * read was kept, and the site showed the model at a home's price (Jeff,
 * 2026-10-03). A priced plan wins over an unpriced one, then the one with
 * more homes on offer; otherwise the first read stays. Pure; exported for
 * tests.
 */
export function preferredPlan(kept: NormalizedPlan | undefined, next: NormalizedPlan): NormalizedPlan {
  if (!kept || kept.quickMoveIn || next.quickMoveIn) return kept ?? next;
  if (kept.price == null && next.price != null) return next;
  if (kept.price != null && next.price == null) return kept;
  const homes = (p: NormalizedPlan) => Number(p.raw?.homesOnOffer ?? 0);
  return homes(next) > homes(kept) ? next : kept;
}

export async function extractLennar(params: {
  url?: string;
  urls?: string[];
}): Promise<NormalizedPlan[]> {
  const targets = params.urls?.length ? params.urls : params.url ? [params.url] : [];
  if (!targets.length) throw new Error("lennar extractor requires extractor_params.url");
  const byKey = new Map<string, NormalizedPlan>();
  const keep = (plans: NormalizedPlan[]) => {
    for (const plan of plans) byKey.set(plan.planKey, preferredPlan(byKey.get(plan.planKey), plan));
  };
  for (const target of targets) {
    const { apollo, path, html } = await apolloOf(target);
    const plans = plansFromPage(apollo, path);
    keep(plans);
    // A community with no plans of its own has been split into series. One
    // with plans may still keep a series beside them: Stillwater took the
    // Richmond and its three homes onto its own page when the Manor Homes
    // closed, and left the Executive Homes' nine on theirs, so a run that
    // stopped at the first page read 4 of 13 (2026-11-21). The links
    // beneath such a community are mostly its own plans' pages, so those
    // are passed over and the rest are kept only where they are a series.
    // What the community's page gave stands: a series adds the plans and
    // homes the page lacks and replaces none, so a community that read
    // whole from its own page reads as it did.
    const own = new Set(plans.map((p) => p.sourceUrl));
    const given = new Set(plans.map((p) => p.planKey));
    const beneath = (await seriesOf(target, html)).filter((link) => !own.has(link)).slice(0, 8);
    const split = plans.length === 0;
    for (const series of beneath) {
      try {
        const page = await apolloOf(series);
        if (!split && !isSeriesPage(page.apollo, page.path)) continue;
        keep(plansFromPage(page.apollo, page.path).filter((p) => !given.has(p.planKey)));
      } catch {
        // A series page that will not load is left for the next run.
      }
    }
  }
  // Counted again over the whole community: its series are read a page each.
  return unaddressedHomesNamed(withPlanPictures(await mapLimit([...byKey.values()], 6, withPlanPage)));
}

/**
 * Each home with its plan's pictures after its own. A homesite's page shows
 * the home's elevation and then its plan's whole gallery ("+13 photos" on
 * 6028 Mound Key Run, whose plan, The Princeton, has twelve), and carries
 * nothing else; the plan's page has already been read, so the home is
 * given what it shows without reading its page (Calusa Country Club,
 * 2026-09-23). The plan's drawings and tour are the home's too. A home
 * whose plan's page went unread is unread with it: what it takes from that
 * page is unknown this run, and the brief it is given in its place is not
 * the home's pictures changed (20115 Trout Terrace, 2026-12-16). Exported
 * for tests.
 */
export function withPlanPictures(plans: NormalizedPlan[]): NormalizedPlan[] {
  const byId = new Map(plans.filter((p) => !p.quickMoveIn && p.raw?.planId).map((p) => [String(p.raw!.planId), p]));
  return plans.map((found) => {
    if (!found.quickMoveIn) return found;
    const plan = found.raw?.planId ? byId.get(String(found.raw.planId)) : undefined;
    const home = plan?.pageUnread ? { ...found, pageUnread: true } : found;
    if (!plan?.galleryImages.length) return home;
    const own = home.galleryImages[0];
    const galleryImages = [...new Set([...(own ? [own] : []), ...plan.galleryImages])];
    const galleryMeta: NonNullable<NormalizedPlan["galleryMeta"]> = {};
    for (const src of galleryImages) {
      const meta = plan.galleryMeta?.[src];
      // The home's own front leads; the plan's front is one of its elevations
      // here, unless the home has no front of its own and the plan's leads.
      if (src === own) galleryMeta[src] = { caption: null, room: "primary", kind: "primary" };
      else if (meta?.kind === "primary" && own) galleryMeta[src] = { ...meta, room: "exterior", kind: "exterior" };
      else if (meta) galleryMeta[src] = meta;
    }
    return {
      ...home,
      galleryImages,
      galleryMeta,
      blueprintImages: home.blueprintImages.length ? home.blueprintImages : plan.blueprintImages,
      virtualTourUrl: home.virtualTourUrl ?? plan.virtualTourUrl ?? null,
      description: home.description ?? plan.description ?? null,
    };
  });
}
