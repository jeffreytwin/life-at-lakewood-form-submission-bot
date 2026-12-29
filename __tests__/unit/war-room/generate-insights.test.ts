import { describe, it, expect, vi } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { InsightsUnavailable, generateInsights, readInsights } from "@/lib/war-room/generate-insights";
import type { InsightFacts } from "@/lib/war-room/insights";

// Made-up figures.
const FACTS: InsightFacts = {
  period: "This Year",
  year: 2026,
  agents: [
    { name: "Ada Park", status: "veteran", contracts: 10, postSplit: 60000, agentCommission: 55000, avgDealSize: 500000, closeRate12mPct: 6, closeRateAllTimePct: 5, goal: "8 contracts for 2026", pace: "goal met" },
  ],
  totals: { contracts: 10, postSplit: 60000, agentCommission: 55000 },
  medianCloseRate12mPct: { allActive: 6, rookies: null, veterans: 6 },
  closeRateMarkPct: 4,
};

const reply = (text: string, over: Record<string, unknown> = {}) => ({
  model: "claude-opus-5-6",
  stop_reason: "end_turn",
  content: [{ type: "thinking", thinking: "" }, { type: "text", text }],
  usage: { input_tokens: 900, output_tokens: 300 },
  ...over,
});

/** A stand-in for the SDK's client: what it was asked, and what it answers. */
function fakeClient(answer: unknown) {
  const stream = vi.fn((...asked: [params: unknown, options: unknown]) => ({
    asked,
    finalMessage: async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    },
  }));
  return { client: { beta: { messages: { stream } } } as unknown as Anthropic, stream };
}

const GOOD = JSON.stringify({
  insights: [
    { headline: " Ada carries the team ", detail: "She booked all 10 contracts." },
    { headline: "", detail: "Dropped: no headline." },
  ],
});

describe("reading Claude's answer", () => {
  it("keeps the insights that have a headline and a detail, trimmed", () => {
    expect(readInsights(GOOD)).toEqual([{ headline: "Ada carries the team", detail: "She booked all 10 contracts." }]);
  });

  it("shows no more than six, and cuts an overlong one", () => {
    const many = { insights: Array.from({ length: 9 }, (_, i) => ({ headline: `Point ${i}`, detail: "x".repeat(2000) })) };
    const read = readInsights(JSON.stringify(many));
    expect(read).toHaveLength(6);
    expect(read[0].detail).toHaveLength(1200);
  });

  it("refuses what isn't JSON, isn't the shape asked for, or has nothing in it", () => {
    expect(() => readInsights("Here are some thoughts")).toThrow(InsightsUnavailable);
    expect(() => readInsights(JSON.stringify({ insights: "none" }))).toThrow("wasn't in the shape asked for");
    expect(() => readInsights(JSON.stringify({ insights: [] }))).toThrow("no insights");
  });
});

describe("asking Claude for insights", () => {
  it("sends the table once, asks for JSON, and returns what comes back", async () => {
    const { client, stream } = fakeClient(reply(GOOD));
    const insights = await generateInsights(FACTS, ["Rookies trail veterans"], client);
    expect(insights).toEqual([{ headline: "Ada carries the team", detail: "She booked all 10 contracts." }]);

    expect(stream).toHaveBeenCalledTimes(1);
    const [params, options] = stream.mock.calls[0] as [Record<string, unknown>, Record<string, unknown>];
    expect(params.model).toBe("claude-opus-5-6");
    // If the model declines, the API hands the request to another one.
    expect(params.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(params.fallbacks).toBe("default");
    // No thinking setting and no sampling settings: this model takes neither.
    expect(params).not.toHaveProperty("thinking");
    expect(params).not.toHaveProperty("temperature");
    const config = params.output_config as { effort: string; format: { type: string; schema: { required: string[]; additionalProperties: boolean } } };
    expect(config.effort).toBe("medium");
    expect(config.format.type).toBe("json_schema");
    expect(config.format.schema).toMatchObject({ required: ["insights"], additionalProperties: false });
    // The table itself, and the headlines already on the page to steer away from.
    const messages = params.messages as { role: string; content: string }[];
    expect(messages).toHaveLength(1);
    expect(messages[0].content).toContain('"name":"Ada Park"');
    expect(messages[0].content).toContain("The Agent Performance table for This Year (2026)");
    expect(messages[0].content).toContain("- Rookies trail veterans");
    expect(String(params.system)).toContain("Use only the figures given");
    expect(options).toMatchObject({ maxRetries: 1 });
  });

  it("says nothing of earlier insights when there are none", async () => {
    const { client, stream } = fakeClient(reply(GOOD));
    await generateInsights(FACTS, [], client);
    expect((stream.mock.calls[0][0] as { messages: { content: string }[] }).messages[0].content).not.toContain("already shown");
  });

  it("gives the page a reason when Claude declines or is cut short", async () => {
    await expect(generateInsights(FACTS, [], fakeClient(reply("", { stop_reason: "refusal", content: [] })).client)).rejects.toThrow("declined");
    await expect(generateInsights(FACTS, [], fakeClient(reply(GOOD.slice(0, 20), { stop_reason: "max_tokens" })).client)).rejects.toThrow("cut short (max_tokens)");
    // The API says the answer never matched the shape asked for: thrown away, not read.
    await expect(generateInsights(FACTS, [], fakeClient(reply(GOOD, { stop_reason: "schema_enforcement_failed" })).client)).rejects.toThrow(InsightsUnavailable);
    await expect(generateInsights(FACTS, [], fakeClient(reply("not json")).client)).rejects.toThrow("couldn't be read");
  });

  it("puts the API's errors in words, and lets anything else through as it is", async () => {
    const api = (Class: new (...args: never[]) => Error, status: number) => new (Class as unknown as new (s: number, e: unknown, m: string, h: Headers) => Error)(status, {}, "x", new Headers());
    await expect(generateInsights(FACTS, [], fakeClient(api(Anthropic.AuthenticationError, 401)).client)).rejects.toThrow("key was refused");
    await expect(generateInsights(FACTS, [], fakeClient(api(Anthropic.RateLimitError, 429)).client)).rejects.toThrow("busy");
    await expect(generateInsights(FACTS, [], fakeClient(api(Anthropic.InternalServerError, 500)).client)).rejects.toThrow("returned an error (500)");
    await expect(generateInsights(FACTS, [], fakeClient(new Anthropic.APIConnectionError({ message: "down" })).client)).rejects.toThrow("couldn't be reached");
    await expect(generateInsights(FACTS, [], fakeClient(new TypeError("a bug")).client)).rejects.toThrow(TypeError);
  });
});
