import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "update", "delete", "in", "gte", "order", "limit", "match", "not", "is", "or"]) chain[m] = () => chain;
  chain.maybeSingle = async () => ({ data: null, error: null });
  chain.insert = async () => ({ error: null });
  chain.upsert = async () => ({ error: null });
  chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve);
  return { supabase: { from: () => chain } };
});
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = {
      create: async () => ({
        content: [{ type: "tool_use", id: "t1", name: "report_plan_page", input: { description: "A two-story home." } }],
        usage: { input_tokens: 1, output_tokens: 1 },
        stop_reason: "tool_use",
      }),
    };
  },
}));

import { readPlanPages } from "@/lib/floorplans/extractors/claude-extract";
import { isPerryPage, perryHomePicture } from "@/lib/floorplans/extractors/perry";
import type { NormalizedPlan } from "@/lib/floorplans/types";

process.env.ANTHROPIC_API_KEY ??= "test";

const URL_ =
  "https://www.perryhomes.com/new-homes/florida/southwest-florida/magnolia-bay/magnolia-bay-50/262-holly-bank-avenue";
const at = (version: string, id: string) => `https://res.cloudinary.com/perryhomes/image/upload/${version}/${id}.jpg`;
const E1 = at("v1729625778", "3024F_E1_web_s9r28u");
const E30 = at("v1765927429", "3024F_E30_web_tuh2i4");
const OWN = at("v1797952541", "3024F_E30_web_tuh2i4");
const ROOM = at("v1798646549", "13026CamelotLane-02_wd3blj");
/** The home's picture as the community's list draws it. */
const CARD = "https://res.cloudinary.com/perryhomes/image/upload/f_auto,c_limit,w_2048,q_auto/3024F_E30_web_tuh2i4";

const record = (url: string, type: string) =>
  String.raw`{\"public_id\":\"${url.split("/").pop()!.replace(".jpg", "")}\",\"secure_url\":\"${url}\",\"width\":2048,\"metadata\":{\"active\":\"active\",\"design_id\":\"3024F\",\"type\":[\"${type}\"]},\"format\":\"jpg\"}`;

// 262 Holly Bank Avenue's page (read off the live page, 2027-01-01): the
// design's elevations, then the home's own record with its own pictures.
const design = String.raw`\"designConnection\":{\"edges\":[{\"node\":{\"title\":\"3024F\",\"images\":[${record(E1, "elevation")},${record(E30, "elevation")}]}}]}`;
const home = String.raw`\"home_title\":\"262 Holly Bank Avenue\",\"warehouse_id\":\"20374.50\",\"design_id\":\"3024F\",\"taxonomies\":[{\"taxonomy_uid\":\"site\"}],\"images\":[${record(OWN, "elevation")},${record(ROOM, "interior")}]`;
const words = `<p>${"The two-story front porch welcomes you into the entryway of this home. ".repeat(12)}</p>`;
const page = (data: string) =>
  `<html><body><h1>262 Holly Bank Avenue</h1>${words}<script>self.__next_f.push([1,"${data}"])</script></body></html>`;

describe("perryHomePicture", () => {
  it("is the home's own elevation, not the first of its design's", () => {
    expect(perryHomePicture(page(`${design},${home}`))).toBe(OWN);
  });

  it("is found where the page's data breaks off in the middle of the record", () => {
    const cut = home.indexOf("secure_url") + 4;
    const broken = `${home.slice(0, cut)}"])</script><script>self.__next_f.push([1,"${home.slice(cut)}`;
    expect(perryHomePicture(page(`${design},${broken}`))).toBe(OWN);
  });

  it("is nothing where the home has no pictures of its own", () => {
    expect(perryHomePicture(page(design))).toBeNull();
    expect(perryHomePicture(page(String.raw`\"warehouse_id\":\"20374.50\",\"images\":[],${design}`))).toBeNull();
  });
});

describe("isPerryPage", () => {
  it("knows Perry's pages", () => {
    expect(isPerryPage(URL_)).toBe(true);
    expect(isPerryPage("https://www.notperryhomes.com/a")).toBe(false);
    expect(isPerryPage(null)).toBe(false);
  });
});

describe("a Perry home read off its page", () => {
  const listed = (galleryImages: string[], quickMoveIn = true) =>
    ({
      planKey: "262-holly-bank-avenue",
      name: "262 Holly Bank Avenue",
      price: 789900,
      priceDisplay: "$789,900",
      beds: "5",
      baths: "4.5",
      sqft: 3241,
      garages: "3 car",
      homeType: null,
      quickMoveIn,
      comingSoon: false,
      sourceUrl: URL_,
      galleryImages,
      blueprintImages: [],
      relatedPlanName: "3024F",
    }) as NormalizedPlan;
  const read = async (plan: NormalizedPlan) =>
    (await readPlanPages([plan], { read: async (url: string) => ({ html: page(`${design},${home}`), url }), atOnce: 1 }))[0];

  it("leads with the home's own picture, as the list spells it", async () => {
    const got = await read(listed([CARD]));
    expect(got.galleryImages[0]).toBe(CARD);
    expect(got.leadPicture).toBe(CARD);
    expect(got.galleryImages).toContain(E1);
  });

  it("leads with it where the list gave another elevation, or none", async () => {
    for (const given of [[E1], []]) {
      const got = await read(listed(given));
      expect(got.galleryImages[0]).toMatch(/3024F_E30_web_tuh2i4/);
      expect(got.galleryImages.filter((u) => /E30/.test(u))).toHaveLength(1);
    }
  });

  it("states nothing for a floor plan", async () => {
    expect((await read(listed([E1], false))).leadPicture).toBeUndefined();
  });
});
