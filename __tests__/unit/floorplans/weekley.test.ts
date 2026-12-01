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
const claudeSaw = vi.hoisted(() => ({ photos: [] as string[] }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = {
      create: async () => ({
        content: [
          {
            type: "tool_use",
            id: "t1",
            name: "report_plan_page",
            input: { description: "A one-story home with a study and a retreat.", photoImages: claudeSaw.photos },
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
  weekleyCommunityPage,
  weekleyDrawings,
  weekleyDrawingsFor,
  weekleyPageData,
  weekleyPictures,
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
