import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "update", "delete", "in", "gte", "order", "limit", "match", "not", "is", "or"]) chain[m] = () => chain;
  chain.maybeSingle = async () => ({ data: null, error: null });
  chain.insert = async () => ({ error: null });
  chain.upsert = async () => ({ error: null });
  chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve);
  return { supabase: { from: () => chain } };
});
// Claude, asked for the page's drawings and nothing of its photographs,
// and reading "Floor plan 1 of 5" above the carousel, gives every slide.
const claudeSaid = vi.hoisted(() => ({ blueprints: [] as string[], askedForPhotos: [] as boolean[] }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = {
      create: async (request: { tools: { input_schema: { properties: Record<string, unknown> } }[] }) => {
        claudeSaid.askedForPhotos.push("photoImages" in request.tools[0].input_schema.properties);
        return {
          content: [{ type: "tool_use", id: "t1", name: "report_plan_page", input: { blueprintImages: claudeSaid.blueprints, address: "2326 Anders Drive" } }],
          usage: { input_tokens: 1, output_tokens: 1 },
          stop_reason: "tool_use",
        };
      },
    };
  },
}));

import { richmondHeroPictures, richmondHomeGallery } from "@/lib/floorplans/extractors/richmond";
import { readPlanPages } from "@/lib/floorplans/extractors/claude-extract";
import { standInPlan } from "@/lib/floorplans/stand-ins";
import { withPlanPagePictures } from "@/lib/floorplans/stand-in-pages";
import type { NormalizedPlan } from "@/lib/floorplans/types";

process.env.ANTHROPIC_API_KEY = "test";

const site = "https://www.richmondamerican.com";
const community = `${site}/florida/tampa-new-homes/parrish/estates-at-rivers-edge`;
const homeUrl = `${community}/fraser/35630000-0085/`;
const planUrl = `${community}/fraser/`;
const media = (id: number, ext = "jpg") => `${site}/content/plans/media-${id}.${ext}`;

// 2326 Anders Drive, a Fraser at Estates at Rivers Edge, as the browser
// drew its page on 2026-12-12, pruned: thirty-seven photographs of the
// house in the carousel it opens on (five kept here), under a "Floor plan"
// button and a count, then the plan's model gallery under a heading.
const own: [number, string, string][] = [
  [262258, "jpg", "Exterior"],
  [262259, "jpg", "Exterior"],
  [262262, "jpg", "Entry"],
  [262266, "jpg", "Kitchen"],
  [262269, "jpeg", "Kitchen"],
];
const model: [number, string][] = [
  [133093, "Bedroom"],
  [133094, "Dining Room"],
  [133096, "Living Room"],
  [133098, "Kitchen"],
];
const slide = ([id, ext, room]: [number, string, string], i: number) =>
  `<div class="carousel-slide u-width-100 u-height-100 ${i ? "hidden" : "active"}"><picture>` +
  `<source type="image/webp" srcset="${media(id, "webp")}"><source type="image/jpg" srcset="${media(id, ext)}"><!--!-->\n` +
  `<img src="${media(id, ext)}" alt="${room} of the Fraser floor plan" title="${room}" width="900" height="527" loading="lazy"></picture></div>`;
const hero = (slides: [number, string, string][]) =>
  `<div class="community-info__feature-img mb-0"><div class="community-info__hero u-relative mb-0"><div class="u-absolute u-width-100 u-height-100 ">` +
  `<button type="button" class="save-gallery u-btn-clear btn__save btn__save--unselected" aria-label="Add listing to favorites"></button>` +
  `<a class="media-pill-btn u-absolute"><!--!--><img src="/images/icons/ifp-icon.svg" class="media-pill-btn__icon" alt="" width="16" height="16"><!--!--><span>Floor plan</span></a>` +
  `<p class="u-absolute main-image-pagination"><b>1 of ${slides.length}</b></p></div>` +
  `<div class="carousel-container u-relative u-width-100 u-height-100">${slides.map(slide).join("")}</div>` +
  `<button class="carousel-prev">❮</button><button class="carousel-next">❯</button></div></div>`;
const words =
  "Discover this impressive Fraser home. Included features: a charming covered entry; an inviting kitchen offering a roomy pantry, " +
  "a center island and an adjacent dining area; a generous great room; a central laundry; a handsome primary suite showcasing an " +
  "expansive walk-in closet and a private bath with double sinks; a convenient tech center; a drop zone and a covered patio. This " +
  "could be your dream home! Ready for move-in now at Estates at Rivers Edge. 2326 Anders Drive, Parrish, FL, 34219. Estimated with " +
  "a 30-year FHA fixed-rate loan. Want to know more about a neighborhood? Our local experts are here to help.";
const homePage = (slides: [number, string, string][]) =>
  `<html><head><base href="/"></head><body><h1 class="mb-0">Fraser: Lot 85</h1><h2 class="mb-0">$339,999</h2>${hero(slides)}` +
  `<h5>$339,999</h5><h4>1,700</h4><p>Approx. sq. ft. 3 Bed 2 Bath 2 Car Garage</p><p>${words}</p>` +
  `<h2>Fraser model gallery</h2>` +
  model.map(([id, room]) => `<div class="media__card"><img src="${media(id, "webp")}" alt="${room} of the Fraser floor plan"><small>${room}</small></div>`).join("") +
  `<h2>Interactive community map</h2><img src="/images/woman-on-phone.jpg" alt=""></body></html>`;
// The plan's own page leads with one elevation, in no carousel.
const planPage =
  `<html><head><base href="/"></head><body><h1>Fraser floor plan</h1><h2>Estates at Rivers Edge</h2>` +
  `<div class="community-info__feature-img"><div class="community-info__hero u-relative "><button type="button" class="save-gallery"></button>` +
  `<picture><source type="image/webp" srcset="${media(61019, "webp")}"><img src="${media(61019)}" alt="Exterior L of the Fraser plan" width="900" height="527"></picture></div></div>` +
  `<h2>$339,999 starting price</h2><h2>Gallery</h2></body></html>`;

const home: NormalizedPlan = {
  planKey: "2326-anders-drive",
  name: "2326 Anders Drive",
  relatedPlanName: "Fraser",
  price: 339_999,
  priceDisplay: "$339,999",
  beds: "3",
  baths: "2",
  sqft: 1_700,
  garages: "2",
  homeType: null,
  quickMoveIn: true,
  comingSoon: false,
  sourceUrl: homeUrl,
  // The list's picture of the home: the front its carousel opens on.
  galleryImages: [media(262258)],
  blueprintImages: [],
  description: null,
};
const reader = (html: string) => async (url: string) => ({ html, url });
const readHome = async (plan: NormalizedPlan, html: string) => (await readPlanPages([plan], { read: reader(html), atOnce: 1 }))[0];

describe("the pictures a Richmond page opens on", () => {
  it("are a home's carousel, in its order, without the Floor plan button's icon", () => {
    const pictures = richmondHeroPictures(homePage(own), homeUrl);
    expect(pictures.map((p) => p.src)).toEqual(own.map(([id, ext]) => media(id, ext)));
    expect(pictures[2].alt).toBe("Entry of the Fraser floor plan");
  });

  it("are a plan's one elevation", () => {
    expect(richmondHeroPictures(planPage, planUrl)).toEqual([{ src: media(61019), alt: "Exterior L of the Fraser plan" }]);
  });

  it("are none on a page that has not drawn", () => {
    expect(richmondHeroPictures(`<html><body><h1>&nbsp;</h1><h2>Interactive community map</h2></body></html>`, homeUrl)).toEqual([]);
  });
});

describe("a Richmond home's gallery", () => {
  it("is the carousel of the house itself, and the model's gallery a later one", () => {
    const gallery = richmondHomeGallery(homePage(own), homeUrl);
    expect(gallery?.first.map((p) => p.src)).toEqual(own.map(([id, ext]) => media(id, ext)));
    expect([...(gallery?.drop ?? [])].sort()).toEqual(model.map(([id]) => media(id, "webp")).sort());
  });

  it("is left to the page's headings where the carousel holds the one rendering of a home not yet built", () => {
    expect(richmondHomeGallery(homePage([own[0]]), homeUrl)).toBeNull();
    expect(richmondHomeGallery(planPage, planUrl)).toBeNull();
  });
});

describe("2326 Anders Drive, whose photographs went to the queue as the Fraser's blueprints (Jeff, 2026-12-12)", () => {
  beforeEach(() => {
    claudeSaid.blueprints = own.map(([id, ext]) => media(id, ext));
    claudeSaid.askedForPhotos = [];
  });

  it("brings the home with its own photographs, the front leading, and no drawing", async () => {
    const out = await readHome(home, homePage(own));
    // The gallery is read off the page, so Claude is not asked for it.
    expect(claudeSaid.askedForPhotos).toEqual([false]);
    expect(out.blueprintImages).toEqual([]);
    expect(out.galleryImages[0]).toBe(media(262258));
    expect([...out.galleryImages].sort()).toEqual(own.map(([id, ext]) => media(id, ext)).sort());
    expect(out.galleryMeta?.[media(262258)]?.kind).toBe("primary");
    expect(out.galleryMeta?.[media(262266)]).toMatchObject({ room: "kitchen", caption: "Kitchen of the Fraser floor plan" });
    // The other picture of the front trails with the outside views.
    expect(out.galleryImages.at(-1)).toBe(media(262259));
  });

  it("gives the plan built from the home those photographs and no blueprint", async () => {
    const read = await readHome(home, homePage(own));
    const standIn = standInPlan({ planKey: "fraser", planName: "Fraser", sourcePlanKey: home.planKey }, [read])!;
    expect(standIn.blueprintImages).toEqual([]);
    expect(standIn.galleryImages).toHaveLength(own.length);
    // The plan's own page, with fewer pictures and no drawing, changes neither.
    const page = { ...standIn, galleryImages: [media(61019), media(133093, "webp")], blueprintImages: [] };
    expect(withPlanPagePictures(standIn, page)).toMatchObject({ galleryImages: standIn.galleryImages, blueprintImages: [] });
  });

  it("takes no drawing from a carousel of one either, whatever picture the list led with", async () => {
    claudeSaid.blueprints = [media(262258)];
    const out = await readHome({ ...home, galleryImages: [media(61019)] }, homePage([own[0]]));
    expect(out.blueprintImages).toEqual([]);
  });

  it("still takes a drawing the page shows somewhere else", async () => {
    const drawing = `${site}/content/plans/fraser-floor-plan.png`;
    claudeSaid.blueprints = [...own.map(([id, ext]) => media(id, ext)), drawing];
    const out = await readHome(home, homePage(own));
    expect(out.blueprintImages).toEqual([drawing]);
  });
});
