/** One run of the AI Recommendations, from the numbers to the stored insights: the Monday job's and the button's. */

import { describeError } from "@/lib/shared/describe-error";
import { logger } from "@/lib/shared/logger";
import { RecommendationsUnavailable, generateRecommendations } from "./generate-recommendations";
import { loadRecommendationFacts } from "./recommendation-facts";
import { earlierRecommendations, failRun, finishRun } from "./recommendations-store";

/** Carries out a run already started (startRun). Never throws: a failure is kept on the run, for the page to show. */
export async function carryOutRun(runId: string, now = new Date()): Promise<{ ok: boolean; count: number; error?: string }> {
  try {
    const [facts, earlier] = await Promise.all([
      loadRecommendationFacts(now, (what, error) =>
        logger.warn(`War Room recommendations: reading ${what} failed`, { error: describeError(error) }),
      ),
      earlierRecommendations(now),
    ]);
    if (!facts) throw new RecommendationsUnavailable("The War Room still has sample figures. There is nothing real to go on yet.");
    const result = await generateRecommendations(facts, earlier);
    await finishRun(runId, result);
    return { ok: true, count: result.recommendations.length };
  } catch (error) {
    const known = error instanceof RecommendationsUnavailable;
    if (known) logger.warn("War Room: no recommendations", { reason: error.message });
    else logger.error("War Room: writing recommendations failed", { error: describeError(error) });
    const reason = known ? error.message : "Something went wrong writing the insights. Try again.";
    await failRun(runId, reason).catch((e) => logger.error("War Room: marking a run failed didn't take", { error: describeError(e) }));
    return { ok: false, count: 0, error: reason };
  }
}
