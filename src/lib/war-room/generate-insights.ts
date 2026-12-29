/**
 * Generate insights (Jeff, 2026-12-29): the Agent Performance table, as
 * the page shows it, sent to Claude for a handful of fresh observations.
 * One request, answered as JSON the hub checks before showing. Nothing is
 * stored on the hub: the page keeps what comes back in the browser until
 * Clear insights is pressed.
 */

import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { logger } from "@/lib/shared/logger";
import type { GeneratedInsight, InsightFacts } from "./insights";

const MODEL = "claude-opus-5-6";
/** If the model declines, the API hands the request to another one (as the community alerts' search does). */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const TIMEOUT_MS = 90_000;
const MAX_INSIGHTS = 6;

/** Why no insights came back, in words fit for the page. */
export class InsightsUnavailable extends Error {}

const SYSTEM = `You are an analyst reading the Agent Performance table of a real estate team's leadership dashboard. The leadership team will read what you write, on the dashboard, under the table.

What the figures mean:
- A contract is "booked" in the month it was signed. Contracts, post-split, commission and deal size are for the period named; close rates are Salesforce's, over the last 12 months and over all time, whatever the period.
- Post-split is the business's share of the commission on an agent's contracts. Commission to agent is the agent's share.
- The team holds agents to a close rate mark (given as closeRateMarkPct). A rookie is in their first 12 months; a veteran is any other active agent; an inactive agent has left the team.
- A goal is for the calendar year, in contracts or in commission to the agent, and pace compares the year so far with the share of the year gone by.

Write 4 to ${MAX_INSIGHTS} insights that someone running this team would want pointed out: patterns across agents, outliers, where volume and close rate disagree, how rookies compare with veterans, concentration of the money in a few people, who is far ahead of or behind a goal. Prefer what takes a moment's thought to see over what the table already says in one cell.

Rules:
- Use only the figures given. Do the arithmetic carefully and state the numbers you rely on. Do not guess at causes you have no data for; where a cause is a possibility, say it is one.
- Say so when a comparison rests on very few contracts or a very new agent.
- Name people plainly and fairly. These are colleagues: describe the numbers, not the person.
- Each insight is a short headline (under 12 words) and one or two sentences of detail. Plain words, no jargon, no bullet characters, no markdown.
- If earlier insights are listed, find different angles rather than repeating them.`;

/** The reply's shape, as the API is asked to keep to. Only plain JSON Schema keywords: the API refuses others. */
const FORMAT = {
  type: "json_schema",
  schema: {
    type: "object",
    properties: {
      insights: {
        type: "array",
        items: {
          type: "object",
          properties: {
            headline: { type: "string", description: "Under 12 words" },
            detail: { type: "string", description: "One or two sentences, with the numbers relied on" },
          },
          required: ["headline", "detail"],
          additionalProperties: false,
        },
      },
    },
    required: ["insights"],
    additionalProperties: false,
  },
} as const;

const replySchema = z.object({
  insights: z.array(z.object({ headline: z.string(), detail: z.string() })),
});

let shared: Anthropic | null = null;
function getClient(): Anthropic {
  if (!shared) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new InsightsUnavailable("The hub has no Claude key set (ANTHROPIC_API_KEY), so it can't ask for insights.");
    shared = new Anthropic({ apiKey });
  }
  return shared;
}

/** The checked insights in a reply's text: trimmed, empty ones dropped, no more than the page shows. */
export function readInsights(text: string): GeneratedInsight[] {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new InsightsUnavailable("Claude's answer couldn't be read. Try again.");
  }
  const parsed = replySchema.safeParse(json);
  if (!parsed.success) throw new InsightsUnavailable("Claude's answer wasn't in the shape asked for. Try again.");
  const insights = parsed.data.insights
    .map((i) => ({ headline: i.headline.trim().slice(0, 200), detail: i.detail.trim().slice(0, 1200) }))
    .filter((i) => i.headline && i.detail)
    .slice(0, MAX_INSIGHTS);
  if (insights.length === 0) throw new InsightsUnavailable("Claude came back with no insights. Try again.");
  return insights;
}

/**
 * Fresh insights on the table. `previous` are the headlines already on
 * the page, so a second press looks elsewhere. Throws InsightsUnavailable
 * with a reason for the page when there are none to show.
 */
export async function generateInsights(facts: InsightFacts, previous: string[] = [], client?: Anthropic): Promise<GeneratedInsight[]> {
  const anthropic = client ?? getClient();
  const content =
    `The Agent Performance table for ${facts.period} (${facts.year}), as JSON. Money is in whole dollars; rates are percentages.\n\n` +
    `${JSON.stringify(facts)}\n\n` +
    (previous.length > 0 ? `Insights already shown, to steer away from:\n${previous.map((h) => `- ${h}`).join("\n")}\n\n` : "") +
    `Write the insights.`;
  const params = {
    model: MODEL,
    max_tokens: 16000,
    betas: [FALLBACK_BETA],
    // The SDK's types predate the fallbacks parameter; it is sent as given.
    fallbacks: "default",
    output_config: { effort: "medium", format: FORMAT },
    system: SYSTEM,
    messages: [{ role: "user", content }],
  } as unknown as Anthropic.Beta.MessageCreateParamsNonStreaming;

  const started = Date.now();
  let response: Anthropic.Beta.BetaMessage;
  try {
    response = await anthropic.beta.messages.stream(params, { timeout: TIMEOUT_MS, maxRetries: 1 }).finalMessage();
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      throw new InsightsUnavailable("The hub's Claude key was refused. It needs checking in Vercel.");
    }
    if (error instanceof Anthropic.RateLimitError) throw new InsightsUnavailable("Claude is busy right now. Try again in a minute.");
    if (error instanceof Anthropic.APIConnectionError) throw new InsightsUnavailable("Claude couldn't be reached, or took too long. Try again.");
    if (error instanceof Anthropic.APIError) throw new InsightsUnavailable(`Claude returned an error (${error.status ?? "no status"}). Try again.`);
    throw error;
  }
  logger.info("War Room: insights generated", {
    model: response.model,
    stop: response.stop_reason,
    input: response.usage.input_tokens,
    output: response.usage.output_tokens,
    ms: Date.now() - started,
  });

  // The SDK's stop reasons predate some the API now sends, so this is read as text.
  const stop = String(response.stop_reason);
  if (stop === "refusal") throw new InsightsUnavailable("Claude declined to comment on this table.");
  if (stop !== "end_turn") throw new InsightsUnavailable(`Claude's answer was cut short (${stop}). Try again.`);
  const text = response.content.find((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")?.text ?? "";
  return readInsights(text);
}
