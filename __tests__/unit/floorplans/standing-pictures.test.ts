import { describe, expect, it, vi } from "vitest";
import { standingDrawings, type PictureAnswer } from "@/lib/floorplans/extractors/standing-pictures";

const first = "https://images.nealcommunities.com/wp-content/uploads/2022/10/Eventide-4-scaled.webp";
const second = "https://www.nealcommunities.com/wp-content/uploads/2022/10/Eventide-4-scaled.webp";
const other = "https://images.nealcommunities.com/wp-content/uploads/2024/02/18084657/bright-meadow-2-floorplan.jpg";

/** An asker that answers each address as told, and "unknown" for one it was not told about. */
const asker = (answers: Record<string, PictureAnswer>) => vi.fn(async (url: string): Promise<PictureAnswer> => answers[url] ?? "unknown");

describe("standingDrawings: a drawing at an address that answers (Neal's Vistera plans, 2026-12-03)", () => {
  it("gives a drawing at the page's second address when its first is gone and the second is a picture", async () => {
    const ask = asker({ [`${first}?auto=format%2Ccompress`]: "gone", [second]: "picture" });
    const got = await standingDrawings([`${first}?auto=format%2Ccompress`, other], new Map([[first, second]]), ask);
    expect(got).toEqual([second, other]);
    // The drawing the page gives no second address for is not asked about.
    expect(ask.mock.calls.map((c) => c[0])).toEqual([`${first}?auto=format%2Ccompress`, second]);
  });

  it("finds the second address whether or not the drawing came with its query", async () => {
    const ask = asker({ [first]: "gone", [second]: "picture" });
    expect(await standingDrawings([first], new Map([[first, second]]), ask)).toEqual([second]);
  });

  it("leaves a drawing whose first address answers, and does not ask for its second", async () => {
    const ask = asker({ [first]: "picture" });
    expect(await standingDrawings([first], new Map([[first, second]]), ask)).toEqual([first]);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("leaves a drawing whose first address timed out or answered oddly: only a plain 404 is gone", async () => {
    const ask = asker({ [second]: "picture" });
    expect(await standingDrawings([first], new Map([[first, second]]), ask)).toEqual([first]);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("leaves a drawing whose second address is gone too, for the write to name (Sea Glass)", async () => {
    const ask = asker({ [first]: "gone", [second]: "gone" });
    expect(await standingDrawings([first], new Map([[first, second]]), ask)).toEqual([first]);
  });

  it("asks nothing of a page that gives no second addresses", async () => {
    const ask = asker({});
    expect(await standingDrawings([first, other], new Map(), ask)).toEqual([first, other]);
    expect(ask).not.toHaveBeenCalled();
  });

  it("gives a drawing once where its second address was already among the drawings", async () => {
    const ask = asker({ [first]: "gone", [second]: "picture" });
    expect(await standingDrawings([first, second], new Map([[first, second]]), ask)).toEqual([second]);
  });
});
