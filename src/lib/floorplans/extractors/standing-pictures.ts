// A drawing whose address no longer answers. A plan is written with every
// picture its record lists or not at all (writeback.ts, PicturesMissing),
// so one dead address keeps the whole plan off the site: Neal's Eventide 4,
// Endless Summer 4 and Sea Mist at Vistera of Venice were approved twice
// and failed twice on "drawing 1" (Jeff, 2026-12-03). Neal's page draws the
// drawing through an image service that had nothing for those files, and
// names the file itself beside it for its own script to fall back on
// (plan-page.ts, pictureFallbacks). A run does the same: where a page
// gives a drawing a second address, the first is asked for, and if it is
// gone and the second answers with a picture, the second is the drawing.
//
// Only a drawing the page gives a second address for is asked about — one
// request for a plan's page, not one for each of its thirty photos — and
// only an address that is plainly gone is replaced: an address that timed
// out or answered oddly stands, since the next night can ask again and a
// drawing swapped on a hiccup would come to the queue as a change.

import { logger } from "@/lib/shared/logger";
import { withoutQuery } from "@/lib/floorplans/extractors/plan-page";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

/** What an address answered: a picture, plainly nothing (404, 410), or something nobody can build on. */
export type PictureAnswer = "picture" | "gone" | "unknown";

export type PictureCheck = (url: string) => Promise<PictureAnswer>;

/** Asks an address for its picture and reads only how it answered. */
export const askForPicture: PictureCheck = async (url) => {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": UA, accept: "image/avif,image/webp,image/*,*/*;q=0.8" },
      redirect: "follow",
      signal: AbortSignal.timeout(10_000),
    });
    // The answer's first line is all that is wanted; the picture is not read.
    void res.body?.cancel().catch(() => undefined);
    if (res.status === 404 || res.status === 410) return "gone";
    if (res.ok && /^image\//i.test(res.headers.get("content-type") ?? "")) return "picture";
    return "unknown";
  } catch {
    return "unknown";
  }
};

/**
 * A plan's drawings, each at an address that answers where the page gives
 * the means to tell: a drawing with a second address whose first is gone
 * is given at its second, if that one answers with a picture. Every other
 * drawing is returned as it came, in the order it came.
 */
export async function standingDrawings(
  drawings: string[],
  fallbacks: Map<string, string>,
  ask: PictureCheck = askForPicture
): Promise<string[]> {
  if (!fallbacks.size) return drawings;
  const out: string[] = [];
  for (const drawing of drawings) {
    const second = fallbacks.get(withoutQuery(drawing));
    let standing = drawing;
    if (second && (await ask(drawing)) === "gone" && (await ask(second)) === "picture") {
      logger.info("Drawing read at the page's second address; its first is gone", { first: drawing, second });
      standing = second;
    }
    if (!out.includes(standing)) out.push(standing);
  }
  return out;
}
