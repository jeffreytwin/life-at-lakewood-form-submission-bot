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
// Claude reads the page's own strip of facts.
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = {
      create: async () => ({
        content: [
          {
            type: "tool_use",
            id: "t1",
            name: "report_plan_page",
            input: { description: "A two-level home with a den and a bonus room.", beds: "4 Bed + Den + Bonus Room", baths: "3 Bath" },
          },
        ],
        usage: { input_tokens: 1, output_tokens: 1 },
        stop_reason: "tool_use",
      }),
    };
  },
}));

import { readPlanPageWithClaude, type PageReader } from "@/lib/floorplans/extractors/claude-extract";
import type { NormalizedPlan } from "@/lib/floorplans/types";

process.env.ANTHROPIC_API_KEY = "test";

/**
 * Jeff, 2026-12-18: "the Aviso said it was 4 bathrooms when it's actually
 * 3." Homes by Towne's page says "3 Bath"; the viewer it embeds says "3-4
 * Bathrooms" with every option taken, and the site showed the top of that
 * range. A night the page went unread the list's 3 was proposed, and the
 * viewer's 4 again the night after. The page's own count is the plan's.
 */
const url = "https://homesbytowne.com/florida/shellstone-at-waterside/aviso";
const viewer = "https://apps.zondavirtual.com/alphaplan/index.html?plan=034eda1e-be91-4d49-b8cf-6bcd727d1e88";
const page = `<html><body><main>
  <h1>Aviso</h1>
  <p>Base Price: $1,101,900</p>
  <ul><li>3,733 SF</li><li>4 Bed + Den + Bonus Room</li><li>3 Bath</li><li>2 Levels</li><li>3 Car Garage</li></ul>
  <p>The Aviso is a two-level home with a den and a bonus room, a covered lanai and a three car garage at Shellstone at Waterside.</p>
  <p>The first floor opens from a covered entry into a great room, a dining room and a kitchen with an island, with the owner's suite at the back of the house and a den beside the foyer. Upstairs a bonus room looks over the great room, with a bedroom and a full bath of its own. Shellstone at Waterside is on the lakes of Lakewood Ranch, a short way from Waterside Place, with two amenity centers, pools, courts for tennis and pickleball, and trails along the water.</p>
  <iframe src="${viewer}"></iframe>
</main></body></html>`;

const aviso: NormalizedPlan = {
  planKey: "aviso",
  name: "Aviso",
  price: 1_101_900,
  priceDisplay: "$1,101,900",
  // As the community page's card gave them.
  beds: "4",
  baths: "3",
  sqft: 3_733,
  garages: "3 car",
  homeType: null,
  quickMoveIn: false,
  comingSoon: false,
  sourceUrl: url,
  galleryImages: [],
  blueprintImages: [],
  description: null,
};

const read: PageReader = async (address) => ({ html: page, url: address });

describe("a Homes by Towne plan's counts (Jeff, 2026-12-18)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("are the ones its page states, not the top of its viewer's range", async () => {
    // The viewer's own data, were it asked: "3-4" bathrooms.
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (input: unknown) => {
      asked.push(String(input));
      return new Response(JSON.stringify({ CombinedName: "Aviso", Bedrooms: "4", Bathrooms: "3-4" }), { status: 200 });
    });
    const out = await readPlanPageWithClaude(aviso, read);
    // The page was read, not left as the list gave it.
    expect(out.description).toContain("den and a bonus room");
    expect(out.baths).toBe("3");
    expect(out.beds).toBe("4");
    expect(asked.filter((a) => /zondavirtual/i.test(a))).toEqual([]);
  });
});
