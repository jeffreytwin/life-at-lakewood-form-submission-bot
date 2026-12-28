import { describe, it, expect, vi, beforeEach } from "vitest";
import type { EmailAccount } from "@/lib/supabase/types";
import type { MatchedContact } from "@/lib/gmail/sync-inbox";

const state = vi.hoisted(() => ({
  /** Draft rows handed to supabase.insert, so the test can inspect what was persisted. */
  insertedDrafts: [] as Record<string, unknown>[],
  autoApprove: false,
  /** Bodies of the texts sent to the draft success phones. */
  texts: [] as string[],
}));

const ROSTER = [
  {
    id: "agent-chris",
    name: "Chris Kern",
    email: "chris@lifeatlakewood.com",
    gender: "male",
    salesforce_user_id: "005CHRIS",
  },
  {
    id: "agent-liz",
    name: "Liz Gasich",
    email: "liz@lifeatlakewood.com",
    gender: "female",
    salesforce_user_id: "005LIZ",
  },
  {
    id: "agent-michelle",
    name: "Michelle Klamrzynski",
    email: "michelle@lifeatlakewood.com",
    gender: "female",
    salesforce_user_id: "005MICHELLE",
  },
  // The frontlines phone the draft texts go to; nobody a reply could CC.
  {
    id: "agent-front",
    name: "Frontlines",
    email: null,
    gender: null,
    salesforce_user_id: null,
    draft_success_phone: "+15551112222",
  },
];

vi.mock("@/lib/supabase/client", () => {
  const chain = (table: string) => {
    const c: Record<string, unknown> = {};
    for (const m of ["select", "eq", "order", "limit", "ilike", "update", "upsert", "in"]) {
      c[m] = vi.fn(() => c);
    }
    c.insert = vi.fn((row: Record<string, unknown>) => {
      if (table === "email_drafts") state.insertedDrafts.push(row);
      return c;
    });
    // Serves the draft insert, the candidate's email/gender lookup, the
    // location name and the auto-approve setting in one shape.
    c.single = vi.fn(async () => ({
      data: {
        id: "draft-1",
        email: "chris@lifeatlakewood.com",
        gender: null,
        name: "Life At Lakewood",
        auto_approve_drafts: state.autoApprove,
      },
      error: null,
    }));
    c.maybeSingle = vi.fn(async () => ({ data: null, error: null }));
    // The conversation-thread and roster queries await the builder directly.
    c.then = (resolve: (v: unknown) => unknown) =>
      resolve({
        data:
          table === "email_messages"
            ? [
                {
                  direction: "inbound",
                  from_email: "dan@example.com",
                  body_text: "$250-$350k",
                  received_at: "2026-12-24T16:11:53Z",
                },
              ]
            : table === "agents"
              ? ROSTER
              : [],
        error: null,
      });
    return c;
  };
  return { supabase: { from: vi.fn((t: string) => chain(t)) } };
});

vi.mock("@/lib/ai/draft-generator", () => ({ generateDraft: vi.fn() }));
// The phrase and name matching is the real thing; only the model call that
// rewrites a body is stubbed.
vi.mock("@/lib/ai/handoff-reconciler", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/handoff-reconciler")>()),
  rewriteHandoffBody: vi.fn(),
}));
vi.mock("@/lib/routing/select-handoff-agent", () => ({
  selectHandoffAgent: vi.fn().mockResolvedValue({
    agentId: "agent-chris",
    agentName: "Chris Kern",
  }),
}));
vi.mock("@/lib/gmail/client", () => ({
  getMessage: vi.fn(),
  getHeader: vi.fn(),
  extractBodyText: vi.fn(),
  extractBodyHtml: vi.fn(),
  listMessages: vi.fn(),
  listHistory: vi.fn(),
  getProfile: vi.fn(),
}));
vi.mock("@/lib/twilio/client", () => ({
  getTwilioPhoneNumber: () => "+15550000000",
  getTwilioClient: () => ({
    messages: {
      create: async ({ body }: { body: string }) => {
        state.texts.push(body);
      },
    },
  }),
}));

import { generateAndStoreDraft } from "@/lib/gmail/sync-inbox";
import { generateDraft } from "@/lib/ai/draft-generator";
import { rewriteHandoffBody } from "@/lib/ai/handoff-reconciler";
import { selectHandoffAgent } from "@/lib/routing/select-handoff-agent";

const account = {
  id: "acct-1",
  email_address: "info@lifeatlakewood.com",
  location_id: null,
} as unknown as EmailAccount;

function contact(overrides: Partial<MatchedContact> = {}): MatchedContact {
  return {
    id: "c-1",
    salesforce_id: "00Q1",
    email: "dan@example.com",
    first_name: "Dan",
    last_name: "DeNoble",
    phone: null,
    budget: null,
    timeline: null,
    property_interest: null,
    lead_status: null,
    location_name: "Life At Lakewood",
    salesforce_owner_id: null,
    salesforce_owner_name: null,
    previous_agent_offboarded: null,
    is_master_agent_owned: true,
    ...overrides,
  } as MatchedContact;
}

const ownedByMichelle = () =>
  contact({
    salesforce_owner_id: "005MICHELLE",
    salesforce_owner_name: "Michelle Klamrzynski",
    is_master_agent_owned: false,
  });

/** What the model writes when it copies a handoff out of the training examples. */
const CCING_LIZ =
  "Thanks Dan! We'll get you some options right away.\n\n" +
  "I'm CCing Liz Gasich. She's a teammate, a realtor, and someone who specializes in the area.\n\nLynn";
const CCING_MICHELLE = CCING_LIZ.replace("Liz Gasich", "Michelle Klamrzynski");
const PLAIN_REPLY = "Sounds good Dan! What is your price range?\n\nLynn";

function modelWrites(bodyText: string) {
  vi.mocked(generateDraft).mockResolvedValue({
    bodyText,
    modelUsed: "test-model",
    promptTokens: 1,
    completionTokens: 1,
  });
}

async function draftFor(c: MatchedContact) {
  await generateAndStoreDraft(account, "thread-1", "Wellen Park homes", null, c);
  return state.insertedDrafts.at(-1);
}

beforeEach(() => {
  vi.clearAllMocks();
  state.insertedDrafts.length = 0;
  state.texts.length = 0;
  state.autoApprove = false;
  modelWrites(PLAIN_REPLY);
  vi.mocked(rewriteHandoffBody).mockResolvedValue(CCING_MICHELLE);
});

describe("draft generation — handoffs on a lead that already has an owner", () => {
  it("never picks a new agent when Salesforce names an owner", async () => {
    await draftFor(ownedByMichelle());

    expect(selectHandoffAgent).not.toHaveBeenCalled();
  });

  it("never picks a new agent when the owner was offboarded", async () => {
    await draftFor(contact({ previous_agent_offboarded: "Kathryn W. Plosica" }));

    expect(selectHandoffAgent).not.toHaveBeenCalled();
  });

  it("tells the model who owns the lead instead of offering someone to hand it to", async () => {
    // Left unsaid, the model copies a teammate out of the training examples.
    await draftFor(ownedByMichelle());

    const input = vi.mocked(generateDraft).mock.calls[0][0];
    expect(input.agentHandoff).toBeUndefined();
    expect(input.leadOwner).toEqual({
      ownerName: "Michelle Klamrzynski",
      canCc: true,
      ownerGender: "female",
    });
  });

  it("turns a handoff to someone else into a handoff to the owner", async () => {
    // Dan DeNoble, 24 Dec 2026: Michelle's lead, and the draft went out
    // saying "I'm CCing Liz Gasich" with nobody CC'd.
    modelWrites(CCING_LIZ);

    const row = await draftFor(ownedByMichelle());

    expect(rewriteHandoffBody).toHaveBeenCalledWith(
      expect.objectContaining({
        fromAgent: expect.objectContaining({ id: "agent-liz" }),
        toAgent: expect.objectContaining({ id: "agent-michelle" }),
      })
    );
    expect(row?.body_text).toBe(CCING_MICHELLE);
    expect(row?.cc_emails).toEqual(["michelle@lifeatlakewood.com"]);
    expect(row?.agent_handoff_id).toBe("agent-michelle");
  });

  it("CCs the owner when the draft brings the owner in", async () => {
    modelWrites(CCING_MICHELLE);

    const row = await draftFor(ownedByMichelle());

    expect(rewriteHandoffBody).not.toHaveBeenCalled();
    expect(row?.body_text).toBe(CCING_MICHELLE);
    expect(row?.cc_emails).toEqual(["michelle@lifeatlakewood.com"]);
    expect(row?.agent_handoff_id).toBe("agent-michelle");
  });

  it("leaves the owner off an ordinary reply", async () => {
    const row = await draftFor(ownedByMichelle());

    expect(row?.cc_emails).toEqual([]);
    expect(row?.agent_handoff_id).toBeNull();
  });

  it("leaves the owner off when a handoff phrase names nobody", async () => {
    // "reach out to you" reads as a handoff to the phrase matcher.
    modelWrites("I'll reach out to you tomorrow with a few options.\n\nLynn");

    const row = await draftFor(ownedByMichelle());

    expect(rewriteHandoffBody).not.toHaveBeenCalled();
    expect(row?.cc_emails).toEqual([]);
    expect(row?.agent_handoff_id).toBeNull();
  });

  it("CCs nobody when the owner is not someone a reply can CC", async () => {
    modelWrites(CCING_LIZ);

    const row = await draftFor(
      contact({ salesforce_owner_name: "Leslie Heath", is_master_agent_owned: false })
    );

    expect(vi.mocked(generateDraft).mock.calls[0][0].leadOwner).toEqual({
      ownerName: "Leslie Heath",
      canCc: false,
      ownerGender: null,
    });
    expect(row?.cc_emails).toEqual([]);
    expect(row?.agent_handoff_id).toBeNull();
  });

  it("refuses an explicitly passed handoff agent who is not the owner", async () => {
    // agent_handoff_id is what makes sending the reply rewrite the
    // Salesforce owner, so on an owned lead it may only be the owner's.
    modelWrites(CCING_LIZ);

    await generateAndStoreDraft(account, "thread-1", "Wellen Park homes", null, ownedByMichelle(), {
      agentId: "agent-liz",
      agentName: "Liz Gasich",
      agentEmail: "liz@lifeatlakewood.com",
      agentGender: "female",
    });

    const row = state.insertedDrafts.at(-1);
    expect(row?.cc_emails).toEqual(["michelle@lifeatlakewood.com"]);
    expect(row?.agent_handoff_id).toBe("agent-michelle");
  });

  it("still selects a candidate for a genuinely unowned lead", async () => {
    await draftFor(contact());

    expect(selectHandoffAgent).toHaveBeenCalled();
    const input = vi.mocked(generateDraft).mock.calls[0][0];
    expect(input.leadOwner).toBeUndefined();
    expect(input.agentHandoff?.agentName).toBe("Chris Kern");
  });
});

describe("auto-approved draft text — who already owns the lead", () => {
  beforeEach(() => {
    state.autoApprove = true;
  });

  it("names the owner right under the headline and says they are CC'd", async () => {
    modelWrites(CCING_MICHELLE);

    await draftFor(ownedByMichelle());

    expect(state.texts).toEqual([
      "Draft Ready (Dan DeNoble)\n\n" +
        "Owned by Michelle Klamrzynski - CC'd on this draft\n\n" +
        "Jeff is likely sleeping - please review the draft carefully before sending",
    ]);
  });

  it("says the owner is not CC'd on an ordinary reply", async () => {
    await draftFor(ownedByMichelle());

    expect(state.texts).toEqual([
      "Draft Ready (Dan DeNoble)\n\n" +
        "Owned by Michelle Klamrzynski - NOT CC'd on this draft\n\n" +
        "Jeff is likely sleeping - please review the draft carefully before sending",
    ]);
  });

  it("warns when the draft says someone is CC'd and nobody is", async () => {
    modelWrites(CCING_LIZ);

    await draftFor(contact({ previous_agent_offboarded: "Kathryn W. Plosica" }));

    expect(state.texts).toEqual([
      "Draft Ready (Dan DeNoble)\n\n" +
        "Owned by Kathryn W. Plosica (offboarded)\n\n" +
        "Jeff is likely sleeping - please review the draft carefully before sending\n\n" +
        "This draft mentions CCing a teammate, but nobody is CC'd - fix that before sending",
    ]);
  });

  it("leaves the text for an unowned lead as it was", async () => {
    await draftFor(contact());

    expect(state.texts).toEqual([
      "Draft Ready (Dan DeNoble)\n\n" +
        "Jeff is likely sleeping - please review the draft carefully before sending",
    ]);
  });
});
