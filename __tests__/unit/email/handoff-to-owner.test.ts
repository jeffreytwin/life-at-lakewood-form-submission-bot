import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const state = vi.hoisted(() => ({
  thread: {} as Record<string, unknown>,
  agent: {} as Record<string, unknown>,
  /** Every write, as [table, operation, values]. */
  writes: [] as [string, string, Record<string, unknown>][],
  handoffTexts: [] as string[],
}));

vi.mock("@/lib/supabase/client", () => {
  function from(table: string) {
    const q: Record<string, unknown> = {
      select: () => q,
      eq: () => q,
      update: (values: Record<string, unknown>) => {
        state.writes.push([table, "update", values]);
        return q;
      },
      insert: (values: Record<string, unknown>) => {
        state.writes.push([table, "insert", values]);
        return q;
      },
      single: async () =>
        table === "agents"
          ? { data: state.agent, error: null }
          : {
              data: {
                id: "draft-1",
                thread_id: "thread-1",
                status: "sent",
                subject: "Re: Wellen Park homes",
                sent_at: "2026-12-24T16:14:53Z",
                agent_handoff_id: "agent-michelle",
                agent_handoff_transferred: false,
                email_threads: state.thread,
                email_accounts: {
                  id: "acct-1",
                  email_address: "lynn@example.com",
                  display_name: null,
                  location_id: "loc-1",
                  locations: { id: "loc-1", name: "Life in Wellen Park" },
                },
              },
              error: null,
            },
      maybeSingle: async () => ({ data: null, error: null }),
      then: (res: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(res),
    };
    return q;
  }
  return { supabase: { from } };
});

vi.mock("@/lib/twilio/send-sms", () => ({
  sendHandoffNotification: vi.fn(async (_phone: string, first: string) => {
    state.handoffTexts.push(first);
  }),
}));

import { triggerAgentHandoff } from "@/lib/gmail/trigger-handoff";

const fetchMock = vi.fn(async () => ({ ok: true, status: 200, text: async () => "" }));

beforeEach(() => {
  process.env.ZAPIER_CHANGE_OWNER_EMAIL = "https://hooks.example.com/owner";
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  state.writes.length = 0;
  state.handoffTexts.length = 0;
  state.agent = {
    id: "agent-michelle",
    name: "Michelle Klamrzynski",
    email: "michelle@example.com",
    phone: "+15551110000",
    salesforce_user_id: "005MICHELLE",
    is_preferred: true,
  };
  state.thread = {
    id: "thread-1",
    subject: "Wellen Park homes",
    sender_email: "dan@example.com",
    sender_name: "Dan DeNoble",
    salesforce_lead_id: "00Q1",
    provider_thread_id: "gmail-thread-1",
    salesforce_owner_id: null,
    salesforce_owner_name: "Lynn Brown",
    is_master_agent_owned: true,
    previous_agent_offboarded: null,
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const wrote = (table: string) => state.writes.filter(([t]) => t === table);

describe("handoff on send — the agent already owns the lead", () => {
  it("counts a new lead and spends the agent's preference on a real handoff", async () => {
    const result = await triggerAgentHandoff("draft-1");

    expect(result.success).toBe(true);
    expect(state.handoffTexts).toEqual(["Michelle"]);
    expect(wrote("monthly_lead_counts")).toHaveLength(1);
    expect(wrote("agents")).toEqual([["agents", "update", { is_preferred: false }]]);
  });

  it("tells the owner but counts nothing when they are brought back in on their own lead", async () => {
    state.thread.salesforce_owner_id = "005MICHELLE";
    state.thread.salesforce_owner_name = "Michelle Klamrzynski";
    state.thread.is_master_agent_owned = false;

    const result = await triggerAgentHandoff("draft-1");

    expect(result.success).toBe(true);
    // They still hear about it, and the draft is still marked transferred.
    expect(state.handoffTexts).toEqual(["Michelle"]);
    expect(wrote("email_drafts")[0][2]).toMatchObject({ agent_handoff_transferred: true });
    // It is not a lead received.
    expect(wrote("monthly_lead_counts")).toEqual([]);
    expect(wrote("agents")).toEqual([]);
  });

  it("still counts a handoff of a lead somebody else owns", async () => {
    // A deliberate reassignment from the dashboard.
    state.thread.salesforce_owner_id = "005CHRIS";
    state.thread.salesforce_owner_name = "Chris Kern";
    state.thread.is_master_agent_owned = false;

    await triggerAgentHandoff("draft-1");

    expect(wrote("monthly_lead_counts")).toHaveLength(1);
  });
});
