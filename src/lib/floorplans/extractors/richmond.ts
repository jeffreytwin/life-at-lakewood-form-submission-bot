// Richmond American's plan pages, whose tours are videos (Jeff, 2026-10-10:
// "there are virtual tours - just in video form. I'd like to use the
// Youtube link if provided"). A plan page's gallery has three tabs:
// "Interactive Tours", ML3DS's interactive floor plans
// (secure.ml3ds-cloud.com/#/floorplan/560074), which are not tours;
// "Video", a YouTube walk-through of the model (The Ammolite at Estates at
// River's Edge: youtube.com/embed/PNbfr1zcjlg); and "Renderings". The
// video is drawn only once its tab is pressed, so the browser presses it
// and keeps what it showed (render.ts, keepVideos). A home's page has no
// tabs: its photo gallery ends with its plan's videos (14518 Banks Court,
// a Slate, shows the Slate's two), and the first is its tour, as on the
// plan's page. Every one is a walk-through of the plan ("The Slate Floor
// Plan by Richmond American"). Only Richmond's pages: a YouTube video is
// taken for a tour here and on Medallion's (medallion.ts), nowhere else.
//
// And then not the videos either (Jeff, 2026-12-08: "essentially a
// slideshow and then they put their contact info at the end. Let's remove
// these as virtual tours"). A Richmond page's tour is one on a host that
// serves tours, where it shows one, and otherwise it has none: said
// outright (tourStated), so a video already on a record is proposed off
// it and the general reader does not take the video up again. Pure.
//
// A home's page opens on a carousel of the house itself, under no heading
// that says gallery: 2326 Anders Drive, a Fraser, shows thirty-seven
// photographs there, "Exterior of the Fraser floor plan" to "Patio of the
// Fraser floor plan", beneath a "Floor plan" button and "1 of 37". Further
// down, under "Fraser model gallery", are the thirteen pictures of the
// plan's model. The model's gallery was read as the page's first, the
// house's own photographs as nobody's, and Claude, asked only for the
// page's drawings and reading "Floor plan 1 of 37" above them, gave all
// thirty-seven as floor plans. A home's drawings are never compared, so
// nothing showed until the Fraser, a plan built from that home
// (stand-ins.ts), came to the queue with thirty-six blueprints (Jeff,
// 2026-12-12: "the 36 photos all went into the blueprints area"). The
// carousel is the home's gallery, and no slide of it is a drawing.

import { documentBase, firstGallery, imageAddress, pictureKey, type PageImage, type PlanPageGallery } from "@/lib/floorplans/extractors/plan-page";

/** Whether a page is Richmond American's. */
export function isRichmondPage(url: string | null | undefined): boolean {
  try {
    return /(^|\.)richmondamerican\.com$/i.test(new URL(url ?? "").hostname);
  } catch {
    return false;
  }
}

/**
 * The plan's tour: a tour on a host that serves tours where the page has
 * one (`tour3d`, found by the general reader), and none otherwise — never
 * the YouTube video its "Video" tab plays, nor the interactive floor plan.
 * Exported for tests.
 */
export function richmondTour(_html: string, tour3d: string | null): { tour: string | null } {
  return { tour: tour3d };
}

/**
 * The pictures at the top of a Richmond page, in the order it shows them:
 * the carousel of a home's own photographs, or the one elevation a plan's
 * page leads with. They sit in the page's "community-info__hero", which
 * ends where the next heading begins (the price, under it). The icon on
 * its "Floor plan" button is no picture of the house. Pure; exported for
 * tests.
 */
export function richmondHeroPictures(html: string, pageUrl: string): PageImage[] {
  const at = html.search(/\bclass\s*=\s*["'][^"']*\bcommunity-info__hero\b/i);
  if (at < 0) return [];
  const rest = html.slice(at);
  const end = rest.search(/<h[1-6]\b/i);
  const hero = end < 0 ? rest : rest.slice(0, end);
  const baseUrl = documentBase(html, pageUrl);
  const seen = new Set<string>();
  const pictures: PageImage[] = [];
  for (const [tag] of hero.matchAll(/<img\b[^>]*>/gi)) {
    const src = imageAddress(tag);
    if (!src || src.startsWith("data:") || /\.svg(?:[?#]|$)/i.test(src)) continue;
    let url: string;
    try {
      url = new URL(src.replace(/&amp;/gi, "&"), baseUrl).href;
    } catch {
      continue;
    }
    if (seen.has(pictureKey(url))) continue;
    seen.add(pictureKey(url));
    const alt = tag.match(/\salt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    pictures.push({ src: url, alt: (alt?.[1] ?? alt?.[2] ?? "").trim() });
  }
  return pictures;
}

/**
 * A home's gallery: the photographs of the house in the carousel its page
 * opens on, where it shows more than one, and the model's gallery under
 * them a later gallery, whose pictures are the plan's and not this
 * house's. Null where the carousel holds a single picture — the rendering
 * a home not yet built is listed with — and the page is read as any other
 * (plan-page.ts, firstGallery). Pure; exported for tests.
 */
export function richmondHomeGallery(html: string, pageUrl: string): PlanPageGallery | null {
  const own = richmondHeroPictures(html, pageUrl);
  if (own.length < 2) return null;
  const mine = new Set(own.map((image) => pictureKey(image.src)));
  const model = firstGallery(html, pageUrl);
  const drop = new Set([...model.drop, ...model.first.map((image) => image.src)].filter((src) => !mine.has(pictureKey(src))));
  return { first: own, drop };
}
