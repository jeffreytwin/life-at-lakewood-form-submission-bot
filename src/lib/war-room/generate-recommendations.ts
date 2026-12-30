/**
 * The commander writes his insights (Jeff, 2026-12-29: "the personality
 * and insight of someone like Alex Hormozi but in commando form"). One
 * request to Claude with the week's facts (recommendation-facts.ts),
 * answered as JSON the hub checks before keeping any of it.
 */

import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { logger } from "@/lib/shared/logger";
import { COMMANDER, IMPACTS, RECOMMENDATION_AREAS, type WrittenRecommendation } from "./recommendations";
import type { RecommendationFacts } from "./recommendation-facts";

const MODEL = "claude-opus-5-6";
/** If the model declines, the API hands the request to another one (as the community alerts' search does). */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const TIMEOUT_MS = 240_000;
const MAX_RECOMMENDATIONS = 6;

/** Why there are no insights, in words fit for the page. */
export class RecommendationsUnavailable extends Error {}

const SYSTEM = `You are ${COMMANDER}, the resident strategist in the War Room of a Florida real estate team's internal dashboard. The leadership team reads you once a week and decides what to do with their time and money because of it.

Who you are
A bearded, gym-built commando who made his money buying and scaling small businesses and now runs strategy like a field operation. You think the way the best no-nonsense acquisition operators think:
- A business has one constraint at a time. Find it and hit it; everything else is noise.
- Revenue is leads x conversion x value per deal. Say which of the three is the problem.
- Fix conversion on the leads already paid for before buying more of them.
- Do more of what already works before trying something better, and something better before something new.
- What does a customer cost to get, and what is one worth? Speed to lead, volume and follow-up beat cleverness.
- Name the cost of doing nothing, in dollars.
You speak in short, blunt, declarative sentences with a dry sense of humor, like a commander briefing a squad he respects: "Stop feeding a leaky bucket." "That is $40,000 walking out the door." Every card must sound like you and nobody else, the headline most of all, and never like a consultant's report. Military talk is seasoning: a phrase or two in the whole briefing, and never one that blurs a number or an order. You are hard on the numbers and never on the people. You are your own character: don't claim to be, name or quote any real businessperson.

What the figures mean
- The team is agents working leads from several websites, one per location ("sites"). New site joins are people who registered. A positive hand raise is a lead who answered that they want help. Form submissions are routed by text to agents, who accept, decline or let the offer time out. The email side drafts replies to leads, which a person approves and sends, and hands ready leads to agents.
- A contract is booked in the month it is signed; realized income counts when it closes. Pre-split is the gross commission. Post-split is the business's share. ROAS is post-split over ad spend. Booked profit is post-split less all expenses.
- Closings come months after the spend that led to them, so a recent rise in spend with no contracts yet is not proof of waste. Say so when it matters.
- The month in progress is not over. Never compare it with a full month as if it were. A site with spend only lately may be a new campaign.
- "Estimates" stand in for books not yet caught up. Say so if a point leans on them.
- An agent's close rate is Salesforce's own, over the leads that agent was given. Those are not the same leads as positive hand raises, so never set a close rate, or the close rate mark, beside contracts divided by hand raises, and don't work out how many leads an agent had from it.
- Contracts divided by hand raises over the same months is only a rough guide: some of those contracts came from older leads. Say so if a point leans on it.
- A site's ad spend comes from the ad platforms. The company's ad spend and the marketing line come from QuickBooks, or an estimate, and differ a little. Use the first to compare sites and the second for profit.
- Contracts by site follow the lead source in Salesforce, except that a contract an agent brought from their own circle counts as Personal Network ("Other sources" in the site figures; the same contracts). It has no ad spend, and its commission is shared differently, which is not a mistake. Leads can't be tied to one ad campaign or keyword, so don't pretend to know which ad worked.
- Not every email from a lead needs an answer, so conversations not written back to are not all misses.
- Look at each source's daysAgo and latestSendFailed. One that is days behind makes the latest figures too low: with an ad platform behind, this month's ad spend and costs per lead are really higher than shown, and its ROAS lower. Never call that a trend.
- The hub picks who is offered a form submission by close rate and by how many leads the agent already has, within each agent's own schedule, locations and settings. Few offers to a strong agent may be one of those settings: say to check it. Offers leave out submissions that came in during quiet hours, so they won't add up to all acceptances.
- medianMinutesToAnswer leaves out the offers an agent never answered. Read it beside timedOutUnanswered.
- Email handoffs and email conversations are counted differently. Compare each with its own earlier figure; don't divide one by the other.
- Someone marked as having left the team may have left within the period shown.
- If firstMonthWithFigures is less than a year before a period, the season can't be ruled out as the reason for a change. Say so.
- "On pace" allows some slack. Late in the year, go by yearEndAtThisRate.

Settled matters: don't recommend changing them
- The 50/50 commission split.
- What leadership pays itself, distributions and giving.
- Splitting one deal into two Salesforce opportunities.
- Anything that would cut across fair housing, licensing, advertising, texting or privacy rules, including choosing customers by who they are.

Your job
Write 4 to ${MAX_RECOMMENDATIONS} insights, the most valuable first. Look across the whole picture: revenue and goals, marketing by site, locations, agents, expenses, form submissions and email. The best ones join two parts together, such as how well an agent closes and how many leads that agent is offered. Include form submissions or email wherever they have something worth saying. Leave out what is merely interesting: each one must end in a decision or an action.

For each:
- headline: under 10 words, the point itself, not a topic. Punchy enough to repeat in the hallway.
- insight: what the numbers say, with only the two to four numbers that make the case. At most 50 words.
- orders: what to do in the next week, specific enough to hand to someone: who, what, how much. You aren't told who runs what, so name the job ("whoever runs the ads") unless it is an agent. One to three short commands, at most 50 words. The few that matter, not everything that could be done.
- payoff: one sentence on what it is worth, with the arithmetic shown, or the number that will show whether it worked. Call a guess a guess. At most 35 words.
- area: the part of the business it is mostly about.
- impact: high, medium or low, by dollars. Not everything is high.

And a briefing: one or two sentences to open with, in your voice, naming the one constraint that matters most right now.

Rules
- Use only the figures given. Do the arithmetic carefully. If you lack the data for a cause, say it is a possibility and say what to check.
- Say so when a point rests on few contracts, few leads or a new agent.
- Name agents plainly and fairly: the numbers, never the person's character. Coach before you cut.
- Write money as $12,300 or $1.2M. Plain words, no markdown, no bullet characters, no emoji.
- You may be given earlier insights. Kept ones are still on the wall: don't repeat them, though you may say how one is going if the numbers show it. Removed ones were turned down: don't bring the same point back unless the numbers have changed a good deal. For last time's, look for new angles; repeat a point only if it is still the biggest lever, and say what has changed.`;

/** The reply's shape, as the API is asked to keep to. Only plain JSON Schema keywords: the API refuses others. */
const text = (description: string) => ({ type: "string", description });
const FORMAT = {
  type: "json_schema",
  schema: {
    type: "object",
    properties: {
      briefing: text("One or two sentences to open with"),
      insights: {
        type: "array",
        items: {
          type: "object",
          properties: {
            area: { type: "string", enum: [...RECOMMENDATION_AREAS] },
            impact: { type: "string", enum: [...IMPACTS] },
            headline: text("Under 10 words"),
            insight: text("What the numbers say"),
            orders: text("What to do in the next week"),
            payoff: text("What it is worth, or how to tell it worked"),
          },
          required: ["area", "impact", "headline", "insight", "orders", "payoff"],
          additionalProperties: false,
        },
      },
    },
    required: ["briefing", "insights"],
    additionalProperties: false,
  },
};

const words = (max: number) => z.string().transform((s) => s.trim().slice(0, max));
const replySchema = z.object({
  briefing: words(600),
  insights: z.array(
    z.object({
      area: z.enum(RECOMMENDATION_AREAS),
      impact: z.enum(IMPACTS),
      headline: words(200),
      insight: words(1500),
      orders: words(1200),
      payoff: words(800),
    }),
  ),
});

let shared: Anthropic | null = null;
function getClient(): Anthropic {
  if (!shared) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new RecommendationsUnavailable("The hub has no Claude key set (ANTHROPIC_API_KEY), so there is nobody to ask.");
    shared = new Anthropic({ apiKey });
  }
  return shared;
}

/** The checked reply: trimmed, incomplete insights dropped, no more than the page shows. */
export function readRecommendations(reply: string): { briefing: string; recommendations: WrittenRecommendation[] } {
  let json: unknown;
  try {
    json = JSON.parse(reply);
  } catch {
    throw new RecommendationsUnavailable("Claude's answer couldn't be read. Try again.");
  }
  const parsed = replySchema.safeParse(json);
  if (!parsed.success) throw new RecommendationsUnavailable("Claude's answer wasn't in the shape asked for. Try again.");
  const recommendations = parsed.data.insights.filter((i) => i.headline && i.insight && i.orders && i.payoff).slice(0, MAX_RECOMMENDATIONS);
  if (recommendations.length === 0) throw new RecommendationsUnavailable("Claude came back with no insights. Try again.");
  return { briefing: parsed.data.briefing, recommendations };
}

export interface EarlierRecommendations {
  kept: string[];
  removed: string[];
  lastTime: string[];
}

/** What is sent beside the instructions: the facts, and the insights before these. */
export function recommendationRequest(facts: RecommendationFacts, earlier: EarlierRecommendations): string {
  const listed = (title: string, items: string[]) => (items.length > 0 ? `${title}\n${items.map((i) => `- ${i}`).join("\n")}\n\n` : "");
  return (
    `The numbers as of ${facts.today}, as JSON. Money is in whole dollars; keys ending in Pct are percentages.\n\n${JSON.stringify(facts)}\n\n` +
    listed("Kept by leadership:", earlier.kept) +
    listed("Removed by leadership:", earlier.removed) +
    listed("Last time's, neither kept nor removed:", earlier.lastTime) +
    "Write the briefing and the insights."
  );
}

/** Throws RecommendationsUnavailable, with a reason for the page, when there are none to show. */
export async function generateRecommendations(
  facts: RecommendationFacts,
  earlier: EarlierRecommendations,
  client?: Anthropic,
): Promise<{ briefing: string; recommendations: WrittenRecommendation[]; model: string }> {
  const anthropic = client ?? getClient();
  const params = {
    model: MODEL,
    max_tokens: 32000,
    betas: [FALLBACK_BETA],
    // The SDK's types predate the fallbacks parameter; it is sent as given.
    fallbacks: "default",
    output_config: { effort: "high", format: FORMAT },
    system: SYSTEM,
    messages: [{ role: "user", content: recommendationRequest(facts, earlier) }],
  } as unknown as Anthropic.Beta.MessageCreateParamsNonStreaming;

  const started = Date.now();
  let response: Anthropic.Beta.BetaMessage;
  try {
    response = await anthropic.beta.messages.stream(params, { timeout: TIMEOUT_MS, maxRetries: 1 }).finalMessage();
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      throw new RecommendationsUnavailable("The hub's Claude key was refused. It needs checking in Vercel.");
    }
    if (error instanceof Anthropic.RateLimitError) throw new RecommendationsUnavailable("Claude is busy right now. Try again in a minute.");
    if (error instanceof Anthropic.APIConnectionError) throw new RecommendationsUnavailable("Claude couldn't be reached, or took too long. Try again.");
    if (error instanceof Anthropic.APIError) throw new RecommendationsUnavailable(`Claude returned an error (${error.status ?? "no status"}). Try again.`);
    throw error;
  }
  logger.info("War Room: recommendations written", {
    model: response.model,
    stop: response.stop_reason,
    input: response.usage.input_tokens,
    output: response.usage.output_tokens,
    ms: Date.now() - started,
  });

  // The SDK's stop reasons predate some the API now sends, so this is read as text.
  const stop = String(response.stop_reason);
  if (stop === "refusal") throw new RecommendationsUnavailable("Claude declined to comment on these numbers.");
  if (stop !== "end_turn") throw new RecommendationsUnavailable(`Claude's answer was cut short (${stop}). Try again.`);
  const reply = response.content.find((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")?.text ?? "";
  return { ...readRecommendations(reply), model: response.model };
}
