import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "update", "delete", "in", "gte", "order", "limit", "match", "not", "is", "or"]) chain[m] = () => chain;
  chain.maybeSingle = async () => ({ data: null, error: null });
  chain.insert = async () => ({ error: null });
  chain.upsert = async () => ({ error: null });
  chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve);
  return { supabase: { from: () => chain } };
});
// Claude, asked for the pictures, lists the five the page pre-loads.
const claudeSaw = vi.hoisted(() => ({ photos: [] as string[], tour: undefined as string | undefined }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = {
      create: async () => ({
        content: [
          {
            type: "tool_use",
            id: "t1",
            name: "report_plan_page",
            input: { description: "A one-story home with a study and a retreat.", photoImages: claudeSaw.photos, virtualTourUrl: claudeSaw.tour },
          },
        ],
        usage: { input_tokens: 1, output_tokens: 1 },
        stop_reason: "tool_use",
      }),
    };
  },
}));

import {
  isWeekleyPage,
  weekleyCards,
  weekleyCommunityPage,
  weekleyDrawings,
  weekleyDrawingsFor,
  weekleyFacts,
  weekleyPageData,
  weekleyPictures,
  weekleyTour,
} from "@/lib/floorplans/extractors/weekley";
import { readPlanPageWithClaude } from "@/lib/floorplans/extractors/claude-extract";
import { onePerPicture, pictureKey } from "@/lib/floorplans/extractors/plan-page";
import type { NormalizedPlan } from "@/lib/floorplans/types";

process.env.ANTHROPIC_API_KEY = "test";

// The Radke at Lakeview Crossing – Classic Series as its page carries it
// (2026-12-01), pruned: eight photos in the carousel, five of them also
// pre-loaded for its spinner; the data lists the community's other plans
// and the one Radke for sale, whose plan carries the Radke's drawing.
const site = "https://www.davidweekleyhomes.com";
const asset = (id: string) => `https://assetcontentdeliveryapi.davidweekleyhomes.com/${id}`;
const media = (kind: string, id: string) => `${site}/media/${kind}/${id}.jpg`;
const radke: [string, string][] = [
  [media("ElevationPhoto", "8f50898d"), "The Radke - A Exterior"],
  [media("ElevationRendering", "01dfe894"), "The Radke - A Exterior"],
  [media("ElevationRendering", "338e1fa0"), "The Radke - B Exterior"],
  [media("InteriorPhoto", "8583d6bd"), "The Radke - Study"],
  [media("InteriorPhoto", "6f3433a1"), "The Radke - Kitchen"],
  [media("InteriorPhoto", "5afca4d7"), "The Radke - Family Room"],
  [media("InteriorPhoto", "000322b5"), "The Radke - Owner&#39;s Bath"],
  [media("InteriorPhoto", "48776456"), "The Radke - Owner&#39;s Retreat"],
];
const preloaded = [radke[6], radke[7], radke[0], radke[1], radke[2]];
const pic = (Url: string, Caption: string) => ({ Url, Caption });
const colston = {
  Id: "FloorPlans/85446",
  Name: "Colston",
  InteriorPhotos: [pic(media("InteriorPhoto", "f57d7ce7"), "The Colston - Study")],
  FloorPlanImages: [pic(asset("mRpQIE"), "1st Floor")],
};
const radkeHome = {
  Id: "showcases/106023",
  OrderedPhotos: [pic(asset("TCuWvt"), "Exterior Front"), pic(asset("lMNj3N"), "Kitchen")],
  JobSpecificFloorPlanImages: [pic(asset("nTAwDr"), "1st Floor")],
  FloorPlanImages: [pic(asset("nTAwDr"), "1st Floor")],
  FloorPlan: {
    Id: "FloorPlans/85445",
    PlanMaster: { Id: "PlanMasters/32547", FloorPlanImages: [pic(asset("B5prBX"), "1st Floor")] },
    InteriorPhotos: radke.slice(3).map(([u, c]) => pic(u, c)),
    FloorPlanImages: [pic(asset("UTvlOj"), "1st Floor")],
  },
};
const page = (data: object, slides: [string, string][], opts: { preload?: [string, string][]; drawing?: string } = {}) => `<html><body>
  <div id="maingraphic" class="floorplan hometour main-graphic-container">
    <div class="pre-loaded-images-container">
      ${(opts.preload ?? []).map(([u]) => `<img class="pre-loaded-image" src="${u}?h=800" />`).join("\n")}
    </div>
    <div class="carousel-wrapper ">
      ${slides.map(([u, t]) => `<div class="carousel-image-wrapper">\n<img src="${u}?h=800" title="${t}" />\n</div>`).join("\n")}
    </div>
  </div>
  <h2 class="plan-name-label">The Radke</h2>
  <p>${"A one-story home with a study, a retreat, an owner's retreat and a three car garage. ".repeat(10)}</p>
  <h1>More plans in this community</h1>
  <h2>The Colston</h2><img alt="The Colston - E Exterior" data-src="${media("ElevationPhoto", "d770462f")}?w=400" />
  ${opts.drawing ? `<ul><li><a href="#tab-0">1st Floor</a></li></ul><div id="tab-0" class="floor-plan-image">
<img src="${opts.drawing}" alt="1st Floor" />
</div>` : ""}
  <div id="ifp" data-community="3961" data-design-services-url="https://design.davidweekleyhomes.com" data-plan="F059"></div>
  <script>
    window.pageData= ${JSON.stringify(data)};
  </script>
</body></html>`;

const planUrl = `${site}/new-homes/fl/sarasota/sarasota/lakeview-crossing-classic-series/radke`;
const homeUrl = `${site}/homes-ready-soon/fl/sarasota/sarasota/lakeview-crossing-classic-series/39610018`;
const planData = {
  planName: "The Radke",
  planNumber: "F059",
  planId: "FloorPlans/85445",
  jobNumber: "",
  imageUrls: radke.map(([u]) => u),
  floorplans: [colston],
  quickMoveIns: [radkeHome],
};
const planPage = page(planData, radke, { preload: preloaded });
// The Radke with no home for sale: its page's data has no drawing of it.
const soldOutPage = page({ ...planData, quickMoveIns: [] }, radke, { preload: preloaded });
// The community's page lists every plan, with its drawing.
const communityUrl = `${site}/new-homes/fl/sarasota/sarasota/lakeview-crossing-classic-series`;
const communityPage = page(
  {
    communityName: "Lakeview Crossing – Classic Series",
    imageUrls: [],
    floorplans: [
      colston,
      { Id: "FloorPlans/85445", Name: "Radke", FloorPlanImagesOverride: [pic(asset("UTvlOj"), "1st Floor")], FloorPlanImages: [pic(asset("UTvlOj"), "1st Floor")] },
    ],
    quickMoveIns: [],
  },
  []
);
/** A reader serving the pages above, saying which it was asked for. */
const reader = (pages: Record<string, string>, asked: string[] = []) => async (url: string) => {
  asked.push(url);
  if (!(url in pages)) throw new Error(`not found: ${url}`);
  return { url, html: pages[url] };
};
const homeData = {
  planName: "The Radke",
  planId: "showcases/106023",
  jobNumber: "39610018",
  imageUrls: [asset("TCuWvt"), media("ElevationRendering", "01dfe894"), asset("lMNj3N")],
  // A home's page lists the community's plans and its other homes, not itself.
  floorplans: [colston, radkeHome.FloorPlan],
  quickMoveIns: [{ Id: "showcases/102284", JobSpecificFloorPlanImages: [pic(asset("7b8Z6D"), "1st Floor")] }],
  // Its own captions are in the data under its plan's other homes' lists, or none.
  captions: radkeHome.OrderedPhotos,
};
const homePage = page(homeData, homeData.imageUrls.map((u) => [u, ""]), { drawing: asset("nTAwDr") });

afterEach(() => {
  claudeSaw.photos = [];
  claudeSaw.tour = undefined;
});

describe("David Weekley's pages (the Radke at Lakeview Crossing, Jeff 2026-12-01)", () => {
  it("knows David Weekley's pages", () => {
    expect(isWeekleyPage(planUrl)).toBe(true);
    expect(isWeekleyPage("https://davidweekleyhomes.com/new-homes/fl")).toBe(true);
    expect(isWeekleyPage("https://www.ashtonwoods.com/tampa")).toBe(false);
    expect(isWeekleyPage(null)).toBe(false);
  });

  it("reads the page's own data, strings and all", () => {
    expect(weekleyPageData(planPage)?.planId).toBe("FloorPlans/85445");
    expect(weekleyPageData(page({ planId: "x", note: 'a "quoted" } brace' }, []))?.note).toBe('a "quoted" } brace');
    expect(weekleyPageData("<html><body>no data</body></html>")).toBeNull();
  });

  it("takes all eight of the plan's photos, in the carousel's order, with the carousel's titles", () => {
    const pictures = weekleyPictures(planPage, planUrl);
    expect(pictures.map((p) => p.src)).toEqual(radke.map(([u]) => u));
    expect(pictures.map((p) => p.alt)).toEqual(radke.map(([, t]) => t.replace("&#39;", "'")));
  });

  it("leaves the community's other plans' and the home's pictures", () => {
    const keys = new Set(weekleyPictures(planPage, planUrl).map((p) => pictureKey(p.src)));
    for (const other of [media("InteriorPhoto", "f57d7ce7"), media("ElevationPhoto", "d770462f"), asset("TCuWvt"), asset("lMNj3N")]) {
      expect(keys.has(pictureKey(other))).toBe(false);
    }
  });

  it("gives a home's photos the captions its data gives them", () => {
    const pictures = weekleyPictures(homePage, homeUrl);
    expect(pictures.map((p) => p.src)).toEqual(homeData.imageUrls);
    expect(pictures[0].alt).toBe("Exterior Front");
    expect(pictures[2].alt).toBe("Kitchen");
  });

  it("leaves a page without the data to the general readers", () => {
    expect(weekleyPictures("<html><body><img src='x.jpg'></body></html>", planUrl)).toEqual([]);
    expect(weekleyDrawings("<html></html>")).toEqual([]);
  });

  it("finds the page's own drawings by its id: the plan's, or the home's own", () => {
    expect(weekleyDrawings(planPage)).toEqual([asset("UTvlOj")]);
    // A home's page draws its own; its data names only the others'.
    expect(weekleyDrawings(homePage)).toEqual([]);
    expect(weekleyDrawings(page({ ...homeData, quickMoveIns: [radkeHome] }, []))).toEqual([asset("nTAwDr")]);
    // A plan with no home for sale is not in its own page's data.
    expect(weekleyDrawings(soldOutPage)).toEqual([]);
  });

  it("knows a plan's community page", () => {
    expect(weekleyCommunityPage(planUrl)).toBe(communityUrl);
    expect(weekleyCommunityPage(`${planUrl}/?utm=1`)).toBe(communityUrl);
    expect(weekleyCommunityPage(homeUrl)).toBeNull();
    expect(weekleyCommunityPage(`${site}/new-homes/fl/sarasota`)).toBeNull();
  });

  it("gives a plan its own page's drawing, and asks nothing more", async () => {
    const asked: string[] = [];
    expect(await weekleyDrawingsFor(planPage, planUrl, reader({}, asked))).toEqual([asset("UTvlOj")]);
    expect(asked).toEqual([]);
  });

  it("gives a plan with no home for sale the same drawing, from its community's page, read once for all its plans", async () => {
    const asked: string[] = [];
    const read = reader({ [communityUrl]: communityPage }, asked);
    expect(await weekleyDrawingsFor(soldOutPage, planUrl, read)).toEqual([asset("UTvlOj")]);
    expect(await weekleyDrawingsFor(soldOutPage, planUrl, read)).toEqual([asset("UTvlOj")]);
    expect(asked).toEqual([communityUrl]);
  });

  it("gives nothing where the community's page cannot be read, and never asks it for a home", async () => {
    expect(await weekleyDrawingsFor(soldOutPage, planUrl, reader({}))).toEqual([]);
    const asked: string[] = [];
    expect(await weekleyDrawingsFor(homePage, homeUrl, reader({ [communityUrl]: communityPage }, asked))).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("counts a picture asked for at two sizes as one (the Radke home's front)", () => {
    expect(pictureKey(`${asset("TCuWvt")}?w=400`)).toBe(pictureKey(`${asset("TCuWvt")}?h=800`));
    expect(pictureKey(`${asset("TCuWvt")}?w=400`)).not.toBe(pictureKey(`${asset("lMNj3N")}?w=400`));
    // A query that says which picture it is still does.
    expect(pictureKey("https://example.com/image?id=1&w=400")).not.toBe(pictureKey("https://example.com/image?id=2&w=400"));
    expect(pictureKey("https://example.com/image?id=1&w=400")).toBe(pictureKey("https://example.com/image?id=1&h=800"));
    expect(onePerPicture([`${asset("TCuWvt")}?w=400`, `${asset("TCuWvt")}?h=800`]).photos).toEqual([`${asset("TCuWvt")}?h=800`]);
  });

  it("brings the Radke to the queue with all eight photos and its floor plan", async () => {
    claudeSaw.photos = preloaded.map(([u]) => `${u}?h=800`);
    const plan: NormalizedPlan = {
      planKey: "radke",
      name: "The Radke",
      price: 694_990,
      priceDisplay: "$694,990",
      beds: "4",
      baths: "3",
      sqft: 2_998,
      garages: "3",
      homeType: null,
      quickMoveIn: false,
      comingSoon: false,
      sourceUrl: planUrl,
      galleryImages: [`${radke[1][0]}?w=400`],
      blueprintImages: [],
      description: null,
    };
    const out = await readPlanPageWithClaude(plan, reader({ [planUrl]: soldOutPage, [communityUrl]: communityPage }));
    expect(new Set(out.galleryImages.map(pictureKey))).toEqual(new Set(radke.map(([u]) => pictureKey(u))));
    expect(out.galleryImages).toHaveLength(8);
    expect(out.blueprintImages).toEqual([asset("UTvlOj")]);
  });

  it("brings a home with every photo once and the drawing its page draws", async () => {
    const home: NormalizedPlan = {
      planKey: "39610018",
      name: "6811 Heron Meadow Drive",
      relatedPlanName: "The Radke",
      price: 814_990,
      priceDisplay: "$814,990",
      beds: "4",
      baths: "3",
      sqft: 2_998,
      garages: "3",
      homeType: null,
      quickMoveIn: true,
      comingSoon: false,
      sourceUrl: homeUrl,
      // The list's front, 400 wide: the same picture as the gallery's first.
      galleryImages: [`${asset("TCuWvt")}?w=400`],
      blueprintImages: [],
      description: null,
    };
    const asked: string[] = [];
    const out = await readPlanPageWithClaude(home, reader({ [homeUrl]: homePage }, asked));
    expect(out.galleryImages.map(pictureKey).sort()).toEqual(homeData.imageUrls.map(pictureKey).sort());
    expect(out.blueprintImages).toEqual([asset("nTAwDr")]);
    expect(asked).toEqual([homeUrl]);
  });
});

// The pages as Weekley drew them anew on 2026-12-08, pruned: the data is a
// `data-configuration` on the page's own block, and under it the page
// draws a card for each of the community's other plans and homes, each
// number after its label and each with its own "Virtual Tour" link.
const slideshow = "https://149.photos/tours/david-weekley-tampa/9db6cd8a-db96-11f0-abb8-42010a40001f";
const peppermillTour = "https://my.matterport.com/show/?m=KHeB2nH1HdG";
const townhomes = `${site}/new-homes/fl/tampa/parrish/north-river-ranch-townhomes`;
const trumanUrl = `${site}/homes-ready-soon/fl/tampa/parrish/north-river-ranch-townhomes/39550020`;
const peppermillUrl = `${townhomes}/peppermill`;
const attribute = (data: object) => JSON.stringify(data).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const range = (n: number) => ({ Minimum: n, Maximum: n });
const photo = (Url: string, Caption: string, more: object = {}) => ({ Url, SchemelessUrl: Url, Caption, IsFeaturedVideo: false, VimeoVideoNumber: null, SortOrder: 0, ...more });
const homeCard = (job: string, plan: string, address: string, beds: number, full: number, half: number) => ({
  Id: `showcases/${job}`,
  Token: `/homes-ready-soon/fl/tampa/parrish/north-river-ranch-townhomes/${job}`,
  PlanMasterName: plan,
  Bedrooms: beds,
  FullBaths: full,
  HalfBaths: half,
  Garages: 2.0,
  Stories: 2.0,
  VirtualTour: null,
  AlternateVirtualTour: null,
  FullAddress: `${address}, Parrish, FL 34219`,
});
const planCard = (name: string, tour: string | null) => ({
  Id: `FloorPlans/${name}`,
  Token: `/new-homes/fl/tampa/parrish/north-river-ranch-townhomes/${name.toLowerCase()}`,
  PlanMasterName: name,
  Stories: range(2),
  Bedrooms: range(3),
  FullBaths: range(2),
  HalfBaths: range(1),
  Garages: range(2),
  VirtualTour: tour,
});
const bingleyHome = homeCard("39550021", "Bingley II", "10736 Oak Bend Drive", 4, 3, 0);
const trumanHome = homeCard("39550020", "Truman", "10732 Oak Bend Drive", 3, 2, 1);
const cards = (others: { Token: string; PlanMasterName: string; VirtualTour: string | null }[]) =>
  others
    .map(
      (c) => `<div class="card"><a href="${c.Token}">The ${c.PlanMasterName}</a>
    <div class="spec-col"><span class="spec-label">Stories</span><span class="spec-value">2</span></div>
    <div class="spec-col"><span class="spec-label">Bedrooms</span><span class="spec-value">3</span></div>
    <div class="spec-col"><span class="spec-label">Full Baths</span><span class="spec-value">2</span></div>
    <div class="spec-col"><span class="spec-label">Half Bath</span><span class="spec-value">1</span></div>
    <div class="spec-col"><span class="spec-label">Car Garage</span><span class="spec-value">2</span></div>
    <div class="card-actions"><button>Share</button>${c.VirtualTour ? `<a class="action-button virtual-tour-button" href="${c.VirtualTour}" target="_blank"><i></i> Virtual Tour</a>` : ""}</div></div>`
    )
    .join("\n");
const drawnAnew = (id: string, data: object, strip: string, others: Parameters<typeof cards>[0]) => `<html><body>
  <div id="${id}" data-configuration="${attribute(data)}">
    <h1>The Truman</h1><div class="specs">${strip}</div>
    <h2>Overview</h2><p>${"A two story townhome with a retreat upstairs and a two car garage. ".repeat(10)}</p>
    ${cards(others)}
  </div>
</body></html>`;
const trumanData = {
  ScriptBundleName: "qmiPageServer",
  QuickMoveIn: {
    Id: "showcases/91762",
    Token: "/homes-ready-soon/fl/tampa/parrish/north-river-ranch-townhomes/39550020",
    PlanNumber: "F008",
    PlanName: "Truman",
    Address: "10732 Oak Bend Drive, Parrish, FL 34219",
    ContentBlock: "<p>The owner&rsquo;s retreat is upstairs.</p>",
    Stories: 2.0,
    Bedrooms: 3,
    FullBaths: 2,
    HalfBaths: 1,
    Garages: 2.0,
  },
  VirtualTourUrl: null,
  QuickMoveInsInCommunity: [bingleyHome],
  FloorPlansInCommunity: [planCard("Zorley", null), planCard("Peppermill", slideshow)],
  Photos: [
    photo("/media/ElevationRendering/5939c85e.jpg", "The Truman - A Exterior"),
    photo("/media/ElevationRendering/f23075e0.jpg", "The Truman"),
    photo("https://vimeo.com/1231793560", "A walk through", { IsFeaturedVideo: true }),
  ],
  FloorPlanImages: [pic(asset("Aves4T"), "2nd Floor"), pic(asset("VNI7iB"), "1st Floor")],
};
const trumanStrip = "<span>3</span> bedrooms <span>2</span> full baths <span>1</span> half bath <span>2</span> stories <span>2</span> car garage";
const trumanPage = drawnAnew("qmi-page-vue-container", trumanData, trumanStrip, [...trumanData.QuickMoveInsInCommunity, ...trumanData.FloorPlansInCommunity]);
const peppermillData = {
  ScriptBundleName: "floorplanPageServer",
  FloorPlan: { Id: "FloorPlans/90235", Token: "/new-homes/fl/tampa/parrish/north-river-ranch-townhomes/peppermill", PlanName: "Peppermill", Stories: "2", Bedrooms: "3", FullBaths: "2", HalfBaths: "1", Garages: "2" },
  VirtualTour: peppermillTour,
  Photos: [photo("/media/ElevationRendering/be647b86.jpg", "The Peppermill - G Exterior")],
  QuickMoveInsInCommunity: [bingleyHome, trumanHome],
  FloorPlansInCommunity: [planCard("Zorley", null)],
  FloorPlanImages: [pic(asset("IUWlE6"), "2nd Floor"), pic(asset("gYfXGe"), "1st Floor")],
};
const peppermillPage = drawnAnew("floorplan-page-vue-container", peppermillData, "Sq Ft 1791 3 Bedrooms 2 Bathrooms 1 Half Baths 2 Stories 2 Car Garage", [
  ...peppermillData.QuickMoveInsInCommunity,
  ...peppermillData.FloorPlansInCommunity,
]);
const townhomesData = {
  ScriptBundleName: "communityPageServer",
  Qmi: [bingleyHome, trumanHome],
  FloorPlans: [planCard("Zorley", null), planCard("Peppermill", slideshow)],
};
const townhomesPage = drawnAnew("community-page-vue-container", townhomesData, "", [...townhomesData.Qmi, ...townhomesData.FloorPlans]);
const withOwn = (own: object) => drawnAnew("floorplan-page-vue-container", { FloorPlan: { Id: "FloorPlans/1", ...own } }, "", []);

describe("David Weekley's pages drawn anew (The Truman at North River Ranch, Jeff 2026-12-08)", () => {
  it("reads the data off the page's own block, each entity once", () => {
    const data = weekleyPageData(trumanPage);
    expect((data?.QuickMoveIn as { PlanName: string }).PlanName).toBe("Truman");
    expect((data?.QuickMoveIn as { ContentBlock: string }).ContentBlock).toBe("<p>The owner&rsquo;s retreat is upstairs.</p>");
    expect(weekleyPageData('<div data-configuration="not json"></div>')).toBeNull();
  });

  it("takes the home's counts from its own data: 3 bedrooms, 2.5 baths, a 2 car garage", () => {
    expect(weekleyFacts(trumanPage)).toEqual({ beds: "3", baths: "2.5", garages: "2" });
    expect(weekleyFacts(peppermillPage)).toEqual({ beds: "3", baths: "2.5", garages: "2" });
  });

  it("takes the larger end of a count given as a range, and keeps the garage's range as written", () => {
    // The Crab Creek at Palmera and The Boundary at Vistera of Venice.
    expect(weekleyFacts(withOwn({ Bedrooms: "4", FullBaths: "3 - 4", HalfBaths: "1", Garages: "3" }))).toEqual({ beds: "4", baths: "4.5", garages: "3" });
    expect(weekleyFacts(withOwn({ Bedrooms: "3", FullBaths: "2", HalfBaths: null, Garages: "2 - 3" }))).toEqual({ beds: "3", baths: "2", garages: "2 - 3" });
    expect(weekleyFacts(withOwn({ Bedrooms: range(3), FullBaths: { Minimum: 2, Maximum: 3 }, HalfBaths: range(0), Garages: range(2) }))).toEqual({ beds: "3", baths: "3", garages: "2" });
  });

  it("gives no counts for a page without them, or for a community's page, which is for no one plan", () => {
    expect(weekleyFacts(withOwn({ PlanName: "Truman" }))).toBeNull();
    expect(weekleyFacts(townhomesPage)).toBeNull();
    expect(weekleyFacts("<html></html>")).toBeNull();
    expect(weekleyFacts(planPage)).toBeNull();
  });

  it("names the page's own tour, never one on a card for another plan", () => {
    // The Truman's home names none, though the Peppermill's card links one.
    expect(trumanPage).toContain(`href="${slideshow}"`);
    expect(weekleyTour(trumanPage)).toEqual({ tour: null });
    // A home's own tour is its page's (7249 Meadowshade Court at Lakeview Crossing).
    const rubytail = "https://my.matterport.com/show/?m=5dawBwiFB9p";
    expect(weekleyTour(drawnAnew("qmi-page-vue-container", { ...trumanData, VirtualTourUrl: rubytail }, trumanStrip, []))).toEqual({ tour: rubytail });
    // A page with no data says nothing either way.
    expect(weekleyTour(planPage)).toBeNull();
    expect(weekleyTour(townhomesPage)).toBeNull();
  });

  it("does not take the tour a plan's page names, which is the community's (The Sanborn's on The Benton, The Bradson and The Zander)", () => {
    // The Peppermill's page names the townhomes' model's tour, as every plan's page there does.
    expect(peppermillData.VirtualTour).toBe(peppermillTour);
    expect(weekleyTour(peppermillPage)).toEqual({ tour: null });
  });

  it("does not take a slideshow of photographs for a tour (2833 Marrakesh Lane at Gracewater)", () => {
    const home = drawnAnew("qmi-page-vue-container", { ...trumanData, VirtualTourUrl: "https://149.photos/tours/david-weekley-tampa/a3313da3-e353-11ef-a624-42010a400007" }, trumanStrip, []);
    expect(weekleyTour(home)).toEqual({ tour: null });
  });

  it("takes the page's photos from its data, whole, with their captions and without its videos", () => {
    const pictures = weekleyPictures(trumanPage, trumanUrl);
    expect(pictures).toEqual([
      { src: `${site}/media/ElevationRendering/5939c85e.jpg`, alt: "The Truman - A Exterior" },
      { src: `${site}/media/ElevationRendering/f23075e0.jpg`, alt: "The Truman" },
    ]);
  });

  it("takes the page's own drawings, the first floor first", () => {
    expect(weekleyDrawings(trumanPage)).toEqual([asset("VNI7iB"), asset("Aves4T")]);
    expect(weekleyDrawings(peppermillPage)).toEqual([asset("gYfXGe"), asset("IUWlE6")]);
    expect(weekleyDrawings(townhomesPage)).toEqual([]);
  });

  it("knows each card's counts by its link, whichever way the card prints them", () => {
    const card = weekleyCards(townhomesPage);
    expect(card(trumanUrl)).toEqual({ beds: "3", baths: "2.5", garages: "2", tour: null });
    expect(card(`${site}/homes-ready-soon/fl/tampa/parrish/north-river-ranch-townhomes/39550021/`)).toEqual({ beds: "4", baths: "3", garages: "2", tour: null });
    // The Peppermill's card links the slideshow, which is no tour.
    expect(card(`${peppermillUrl}?utm=1`)).toEqual({ beds: "3", baths: "2.5", garages: "2", tour: null });
    expect(card(`${townhomes}/radke`)).toBeNull();
    // Each plan's card carries its own tour (the garden series at North River Ranch).
    const benton = "https://my.matterport.com/show/?m=a89WoAC1z8u";
    const garden = drawnAnew("community-page-vue-container", { VirtualTour: "https://my.matterport.com/show/?m=zu2ru5x8Btk", FloorPlans: [planCard("Benton", benton), planCard("Zorley", null)] }, "", []);
    expect(weekleyCards(garden)(`${townhomes}/benton`)?.tour).toBe(benton);
    expect(weekleyCards(garden)(`${townhomes}/zorley`)?.tour).toBeNull();
    expect(card(null)).toBeNull();
    expect(weekleyCards("<html></html>")(trumanUrl)).toBeNull();
  });

  // What the list's reading of the townhomes' cards gave 10732 Oak Bend Drive.
  const misread: NormalizedPlan = {
    planKey: "10732-oak-bend-drive",
    name: "10732 Oak Bend Drive",
    relatedPlanName: "F008",
    price: 339_990,
    priceDisplay: "$339,990",
    beds: "2",
    baths: "3 Full Baths 2 Half Bath",
    sqft: 1_980,
    garages: "1 Car Garage",
    homeType: null,
    quickMoveIn: true,
    comingSoon: false,
    sourceUrl: trumanUrl,
    galleryImages: [],
    blueprintImages: [],
    description: null,
    virtualTourUrl: null,
  };

  it("brings the Truman's home to the queue with 3 bedrooms, a 2 car garage and no tour", async () => {
    // Claude, reading the text, takes the Peppermill card's link for the page's tour.
    claudeSaw.tour = slideshow;
    const out = await readPlanPageWithClaude(misread, reader({ [trumanUrl]: trumanPage }));
    expect(out.beds).toBe("3");
    expect(out.baths).toBe("2.5");
    expect(out.garages).toBe("2");
    expect(out.virtualTourUrl).toBeNull();
    expect(out.galleryImages.map(pictureKey)).toEqual(trumanData.Photos.slice(0, 2).map((p) => pictureKey(`${site}${p.Url}`)));
    expect(out.blueprintImages).toEqual([asset("VNI7iB"), asset("Aves4T")]);
  });

  it("keeps a plan's own card's tour, not the community's its page names (The Benton at North River Ranch)", async () => {
    const benton = "https://my.matterport.com/show/?m=a89WoAC1z8u";
    const listed: NormalizedPlan = { ...misread, planKey: "the-benton", name: "The Benton", relatedPlanName: null, quickMoveIn: false, sourceUrl: peppermillUrl, virtualTourUrl: benton };
    const out = await readPlanPageWithClaude(listed, reader({ [peppermillUrl]: peppermillPage }));
    expect(out.virtualTourUrl).toBe(benton);
    expect(out.beds).toBe("3");
    expect(out.garages).toBe("2");
    // And none where its card has none: the community's is not its own.
    expect((await readPlanPageWithClaude({ ...listed, virtualTourUrl: null }, reader({ [peppermillUrl]: peppermillPage }))).virtualTourUrl).toBeNull();
  });

  it("keeps the tour of a plan's own card where its page names none (The Radke's)", async () => {
    const radkeTour = "https://my.matterport.com/show/?m=Fif6sVpW1JZ";
    const page = drawnAnew("floorplan-page-vue-container", { ...peppermillData, VirtualTour: null }, "", peppermillData.FloorPlansInCommunity.map((c) => ({ ...c, VirtualTour: slideshow })));
    const listed: NormalizedPlan = { ...misread, planKey: "the-radke", name: "The Radke", relatedPlanName: null, quickMoveIn: false, sourceUrl: peppermillUrl, virtualTourUrl: radkeTour };
    expect((await readPlanPageWithClaude(listed, reader({ [peppermillUrl]: page }))).virtualTourUrl).toBe(radkeTour);
    // And none at all where the card's is the slideshow.
    expect((await readPlanPageWithClaude({ ...listed, virtualTourUrl: slideshow }, reader({ [peppermillUrl]: page }))).virtualTourUrl).toBeNull();
  });
});
