import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({ supabase: {} }));

import { buildSystemPrompt } from "@/lib/ai/prompts";

const base = {
  locationName: "Life in Wellen Park",
  trainingExamples: [],
  conversationThread: "From: dan@example.com\n$250-$350k",
};

const liz = { agentName: "Liz Gasich", agentEmail: "liz@example.com", agentGender: "female" as const };

describe("draft prompt — a lead that already has an agent", () => {
  it("names the owner as the only teammate the reply may bring in", () => {
    const prompt = buildSystemPrompt({
      ...base,
      leadOwner: { ownerName: "Michelle Klamrzynski", canCc: true, ownerGender: "female" },
    });

    expect(prompt).toContain("## This Lead Already Has an Agent");
    expect(prompt).toContain("Michelle Klamrzynski is already this lead's agent");
    expect(prompt).toContain("you're CCing Michelle Klamrzynski");
    expect(prompt).toContain("she/her/hers");
  });

  it("never offers another agent alongside the owner", () => {
    const prompt = buildSystemPrompt({
      ...base,
      agentHandoff: liz,
      leadOwner: { ownerName: "Michelle Klamrzynski", canCc: true },
    });

    expect(prompt).not.toContain("Liz Gasich");
    expect(prompt).not.toContain("## Available Agent for Handoff");
  });

  it("forbids any handoff when the owner cannot be CC'd", () => {
    const prompt = buildSystemPrompt({
      ...base,
      leadOwner: { ownerName: "Kathryn W. Plosica", canCc: false },
    });

    expect(prompt).toContain("already belongs to Kathryn W. Plosica");
    expect(prompt).toContain("Do not hand this lead off");
    expect(prompt).not.toContain("you're CCing");
  });

  it("offers the pre-selected agent for an unowned lead, as before", () => {
    const prompt = buildSystemPrompt({ ...base, agentHandoff: liz });

    expect(prompt).toContain("## Available Agent for Handoff");
    expect(prompt).toContain("Liz Gasich");
    expect(prompt).not.toContain("## This Lead Already Has an Agent");
  });
});
