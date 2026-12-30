import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({ supabase: {} }));

import { frontLineFigures, type AttemptRow, type DraftRow, type FrontLineRows, type LeadRow } from "@/lib/war-room/front-line-facts";

// Made-up people and times. The latest four weeks are 2 to 30 November.
const NOW = new Date("2026-11-30T17:00:00Z");
const lead = (id: string, created_at: string, over: Partial<LeadRow> = {}): LeadRow => ({
  id,
  created_at,
  routing_status: "accepted",
  form_name: "Contact",
  timeline: null,
  arrived_during_quiet_hours: false,
  location: "Lakewood",
  ...over,
});
const attempt = (lead_id: string, agent: string | null, status: string, minutes: number): AttemptRow => ({
  lead_id,
  agent,
  status,
  created_at: "2026-11-20T15:00:00Z",
  updated_at: new Date(Date.parse("2026-11-20T15:00:00Z") + minutes * 60_000).toISOString(),
});
const draft = (over: Partial<DraftRow>): DraftRow => ({
  thread_id: "t1",
  status: "sent",
  created_at: "2026-11-20T15:01:00Z",
  sent_at: "2026-11-20T15:21:00Z",
  agent_handoff_transferred: false,
  agent_handoff_transferred_at: null,
  agent: null,
  ...over,
});
const NONE: FrontLineRows = { leads: [], acceptances: [], attempts: [], drafts: [], messages: [] };

describe("form submission figures", () => {
  const { formSubmissions } = frontLineFigures(
    {
      ...NONE,
      leads: [
        lead("a", "2026-11-20T15:00:00Z"),
        lead("b", "2026-11-21T15:00:00Z", { location: "Parrish", timeline: "Now" }),
        lead("night", "2026-11-22T04:00:00Z", { arrived_during_quiet_hours: true }),
        lead("bad", "2026-11-22T15:00:00Z", { routing_status: "bad_data" }),
        lead("test", "2026-11-22T16:00:00Z", { routing_status: "test" }),
        lead("old", "2026-10-20T15:00:00Z", { routing_status: "owned_by_other", location: null }),
      ],
      acceptances: [
        { lead_id: "a", created_at: "2026-11-20T15:10:00Z" },
        // Accepted again later: the first is the one that counts.
        { lead_id: "a", created_at: "2026-11-20T19:00:00Z" },
        { lead_id: "b", created_at: "2026-11-21T15:30:00Z" },
        { lead_id: "night", created_at: "2026-11-22T14:00:00Z" },
      ],
      attempts: [
        attempt("a", "Ada Park", "accepted", 4),
        attempt("b", "Ada Park", "timed_out", 15),
        attempt("b", "Ben Ortiz", "declined", 6),
        // Never sent, and one held for the morning: neither is an offer to be timed.
        attempt("b", "Ben Ortiz", "queued", 1),
        attempt("night", "Ben Ortiz", "accepted", 600),
      ],
    },
    NOW,
  );

  it("counts real submissions in each window, without tests, and bad data apart", () => {
    expect(formSubmissions.last28Days).toMatchObject({ submissions: 3, badDataSubmissions: 1, acceptedByAnAgent: 3, arrivedInQuietHours: 1 });
    expect(formSubmissions.last28Days.bySite).toEqual({ Lakewood: 2, Parrish: 1 });
    expect(formSubmissions.the28DaysBefore).toMatchObject({ submissions: 1, alreadyOwnedByAnAgent: 1, bySite: { "No site": 1 } });
  });

  it("times acceptance from the first one, and leaves quiet hours out", () => {
    // 10 and 30 minutes.
    expect(formSubmissions.last28Days).toMatchObject({ medianMinutesToAcceptance: 20, acceptancesTimed: 2 });
    expect(formSubmissions.the28DaysBefore.medianMinutesToAcceptance).toBeNull();
  });

  it("says how each agent answers offers", () => {
    expect(formSubmissions.last28Days.offersToAgents).toEqual({
      made: 3,
      accepted: 1,
      declined: 1,
      timedOutUnanswered: 1,
      byAgent: [
        { agent: "Ada Park", offers: 2, accepted: 1, declined: 0, timedOutUnanswered: 1, medianMinutesToAnswer: 4 },
        { agent: "Ben Ortiz", offers: 1, accepted: 0, declined: 1, timedOutUnanswered: 0, medianMinutesToAnswer: 6 },
      ],
    });
  });
});

describe("email figures", () => {
  it("counts conversations and how soon each was written back to", () => {
    const { email } = frontLineFigures(
      {
        ...NONE,
        messages: [
          { thread_id: "t1", direction: "inbound", received_at: "2026-11-20T15:00:00Z" },
          { thread_id: "t1", direction: "outbound", received_at: "2026-11-20T15:21:00Z" },
          { thread_id: "t1", direction: "inbound", received_at: "2026-11-20T18:00:00Z" },
          // Nobody wrote back to this one.
          { thread_id: "t2", direction: "inbound", received_at: "2026-11-25T15:00:00Z" },
        ],
        drafts: [
          draft({}),
          draft({ thread_id: "t2", status: "discarded", sent_at: null, created_at: "2026-11-25T15:01:00Z" }),
          draft({ agent_handoff_transferred: true, agent_handoff_transferred_at: "2026-11-21T15:00:00Z", agent: "Ada Park", sent_at: "2026-10-20T15:00:00Z", created_at: "2026-10-20T14:00:00Z" }),
        ],
      },
      NOW,
    );
    expect(email.last28Days).toEqual({
      emailsReceivedFromLeads: 3,
      conversationsWithLeads: 2,
      conversationsWrittenBackTo: 1,
      medianMinutesToFirstReply: 21,
      repliesSentFromHub: 1,
      draftsDiscarded: 1,
      medianMinutesFromDraftToSent: 20,
      handoffsToAgents: 1,
      handoffsByAgent: { "Ada Park": 1 },
    });
    expect(email.the28DaysBefore.repliesSentFromHub).toBe(1);
  });
});
