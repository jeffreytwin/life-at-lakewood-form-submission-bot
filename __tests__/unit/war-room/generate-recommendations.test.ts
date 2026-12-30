import { describe, it, expect, vi } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { RecommendationsUnavailable, generateRecommendations, readRecommendations } from "@/lib/war-room/generate-recommendations";
import type { RecommendationFacts } from "@/lib/war-room/recommendation-facts";

// Made-up figures.
const FACTS = { today: "2026-11-30", monthInProgress: "2026-11", company: { year: 2026 } } as unknown as RecommendationFacts;
const NOTHING_EARLIER = { kept: [], removed: [], lastTime: [] };
const insight = (over: Record<string, unknown> = {}) => ({
  area: "Marketing",
  impact: "high",
  headline: " Stop buying leads you ignore ",
  insight: "Ten joins, no calls.",
  orders: "Call all ten by Friday.",
  payoff: "One contract is $9,000.",
  ...over,
});
const answer = (insights: unknown[], briefing = " Listen up. ") => JSON.stringify({ briefing, insights });

const reply = (text: string, over: Record<string, unknown> = {}) => ({
  model: "claude-opus-5-6",
  stop_reason: "end_turn",
  content: [{ type: "thinking", thinking: "" }, { type: "text", text }],
  usage: { input_tokens: 900, output_tokens: 300 },
  ...over,
});

/** A stand-in for the SDK's client: what it was asked, and what it answers. */
function fakeClient(result: unknown) {
  const stream = vi.fn((...asked: [params: unknown, options: unknown]) => ({
    asked,
    finalMessage: async () => {
      if (result instanceof Error) throw result;
      return result;
    },
  }));
  return { client: { beta: { messages: { stream } } } as unknown as Anthropic, stream };
}

describe("reading the commander's answer", () => {
  it("keeps the whole insights, trimmed, and drops one with a part missing", () => {
    const read = readRecommendations(answer([insight(), insight({ orders: " " })]));
    expect(read.briefing).toBe("Listen up.");
    expect(read.recommendations).toEqual([{ ...insight(), headline: "Stop buying leads you ignore" }]);
  });

  it("shows no more than six", () => {
    expect(readRecommendations(answer(Array.from({ length: 9 }, () => insight()))).recommendations).toHaveLength(6);
  });

  it("refuses what isn't JSON, isn't the shape asked for, or has nothing in it", () => {
    expect(() => readRecommendations("Drop and give me twenty")).toThrow(RecommendationsUnavailable);
    expect(() => readRecommendations(answer([insight({ area: "Astrology" })]))).toThrow("wasn't in the shape asked for");
    expect(() => readRecommendations(answer([]))).toThrow("no insights");
  });
});

describe("asking for a briefing", () => {
  it("sends the facts and the insights before these, and asks for JSON", async () => {
    const { client, stream } = fakeClient(reply(answer([insight()])));
    const result = await generateRecommendations(FACTS, { kept: ["Kept one: do it"], removed: ["Removed one: don't"], lastTime: [] }, client);
    expect(result.model).toBe("claude-opus-5-6");
    expect(result.recommendations).toHaveLength(1);

    expect(stream).toHaveBeenCalledTimes(1);
    const [params, options] = stream.mock.calls[0] as [Record<string, unknown>, Record<string, unknown>];
    expect(params).toMatchObject({ model: "claude-opus-5-6", betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" });
    // This model takes neither.
    expect(params).not.toHaveProperty("thinking");
    expect(params).not.toHaveProperty("temperature");
    expect(params.output_config).toMatchObject({ effort: "high", format: { type: "json_schema", schema: { required: ["briefing", "insights"], additionalProperties: false } } });
    const { content } = (params.messages as { content: string }[])[0];
    expect(content).toContain('"today":"2026-11-30"');
    expect(content).toContain("Kept by leadership:\n- Kept one: do it");
    expect(content).toContain("Removed by leadership:\n- Removed one: don't");
    expect(content).not.toContain("Last time's");
    expect(options).toMatchObject({ maxRetries: 1 });
  });

  it("holds to what leadership has settled, and claims to be nobody else", async () => {
    const { client, stream } = fakeClient(reply(answer([insight()])));
    await generateRecommendations(FACTS, NOTHING_EARLIER, client);
    const system = String((stream.mock.calls[0][0] as { system: string }).system);
    expect(system).toContain("Major Leverage");
    expect(system).toContain("The 50/50 commission split.");
    expect(system).toContain("Splitting one deal into two Salesforce opportunities.");
    expect(system).toContain("don't claim to be, name or quote any real businessperson");
    expect(system).not.toMatch(/hormozi/i);
  });

  it("gives the page a reason when Claude declines or is cut short", async () => {
    const ask = (r: unknown) => generateRecommendations(FACTS, NOTHING_EARLIER, fakeClient(r).client);
    await expect(ask(reply("", { stop_reason: "refusal", content: [] }))).rejects.toThrow("declined");
    await expect(ask(reply("{", { stop_reason: "max_tokens" }))).rejects.toThrow("cut short (max_tokens)");
    await expect(ask(reply(answer([insight()]), { stop_reason: "schema_enforcement_failed" }))).rejects.toThrow(RecommendationsUnavailable);
  });

  it("puts the API's errors in words, and lets anything else through as it is", async () => {
    const ask = (r: unknown) => generateRecommendations(FACTS, NOTHING_EARLIER, fakeClient(r).client);
    const api = (Class: new (...args: never[]) => Error, status: number) => new (Class as unknown as new (s: number, e: unknown, m: string, h: Headers) => Error)(status, {}, "x", new Headers());
    await expect(ask(api(Anthropic.AuthenticationError, 401))).rejects.toThrow("key was refused");
    await expect(ask(api(Anthropic.RateLimitError, 429))).rejects.toThrow("busy");
    await expect(ask(api(Anthropic.InternalServerError, 500))).rejects.toThrow("returned an error (500)");
    await expect(ask(new Anthropic.APIConnectionError({ message: "down" }))).rejects.toThrow("couldn't be reached");
    await expect(ask(new TypeError("a bug"))).rejects.toThrow(TypeError);
  });
});
