import { describe, it, expect, vi, beforeEach } from "vitest";

// One fake draft row; the supabase mock reads and updates it.
const state = vi.hoisted(() => ({
  draft: null as Record<string, unknown> | null,
  agents: [] as Record<string, unknown>[],
  gmailDraftExists: true,
  deleted: [] as string[],
  texts: [] as string[],
}));

vi.mock("@/lib/supabase/client", () => {
  function from(table: string) {
    let update: Record<string, unknown> | null = null;
    const filters: [string, unknown][] = [];
    const matches = () =>
      !!state.draft && filters.every(([k, v]) => state.draft![k] === v);
    const run = () => {
      if (table === "agents") return { data: state.agents, error: null };
      if (update) {
        if (!matches()) return { data: [], error: null };
        Object.assign(state.draft!, update);
        return { data: [{ id: state.draft!.id }], error: null };
      }
      return { data: state.draft, error: state.draft ? null : { message: "none" } };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      update: (u: Record<string, unknown>) => ((update = u), q),
      eq: (k: string, v: unknown) => {
        if (table === "email_drafts") filters.push([k, v]);
        return q;
      },
      single: () => Promise.resolve(run()),
      then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
    };
    return q;
  }
  return { supabase: { from } };
});

vi.mock("@/lib/gmail/client", () => ({
  draftExists: vi.fn(async () => state.gmailDraftExists),
  deleteDraft: vi.fn(async (_a: string, _c: unknown, id: string) => {
    state.deleted.push(id);
  }),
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

import { POST } from "@/app/api/internal/email-hub/drafts/[id]/unapprove/route";
import { holdText, updatedDraftReadyText, disregardText } from "@/lib/email/draft-texts";

const call = () =>
  POST({} as never, { params: Promise.resolve({ id: "d1" }) });

beforeEach(() => {
  state.draft = {
    id: "d1",
    status: "approved",
    approved_at: "2026-12-03T12:00:00Z",
    unapproved_at: null,
    provider_draft_id: "gmail-1",
    email_account_id: "acct-1",
    email_accounts: { id: "acct-1", credentials: { refresh_token: "x" } },
    email_threads: { sender_name: "Jane Doe", sender_email: "jane@example.com" },
  };
  state.agents = [{ id: "a1", name: "Front", draft_success_phone: "+15551112222" }];
  state.gmailDraftExists = true;
  state.deleted = [];
  state.texts = [];
});

describe("draft hold texts", () => {
  it("names the lead in the hold text", () => {
    expect(holdText("Jane Doe")).toBe(
      "HOLD UP - don't send that latest draft for Jane Doe. It's been unapproved by the frontlines team."
    );
  });

  it("still reads right with no lead name", () => {
    expect(holdText(null)).toBe(
      "HOLD UP - don't send that latest draft. It's been unapproved by the frontlines team."
    );
    expect(disregardText(null)).toBe("Disregard - the draft has been discarded. Nothing to send.");
  });

  it("marks a re-approval as an updated draft", () => {
    expect(updatedDraftReadyText("Sarasota", "Jane Doe")).toBe(
      "Sarasota Updated Draft Ready (Jane Doe)"
    );
    expect(updatedDraftReadyText(null, null)).toBe("Updated Draft Ready");
  });
});

describe("POST unapprove", () => {
  it("pulls the draft from Gmail, puts it on hold and texts frontlines", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(state.deleted).toEqual(["gmail-1"]);
    expect(state.draft).toMatchObject({
      status: "drafted",
      approved_at: null,
      provider_draft_id: null,
    });
    expect(state.draft!.unapproved_at).toBeTruthy();
    expect(state.texts).toEqual([holdText("Jane Doe")]);
    expect((await res.json()).sms_sent).toBe(true);
  });

  it("refuses when the Gmail draft is already gone (already sent)", async () => {
    state.gmailDraftExists = false;
    const res = await call();
    expect(res.status).toBe(409);
    expect(state.draft!.status).toBe("approved");
    expect(state.deleted).toEqual([]);
    expect(state.texts).toEqual([]);
  });

  it("refuses a draft that isn't approved", async () => {
    state.draft!.status = "drafted";
    const res = await call();
    expect(res.status).toBe(400);
    expect(state.texts).toEqual([]);
  });

  it("holds a draft that never reached Gmail without touching Gmail", async () => {
    state.draft!.provider_draft_id = null;
    const res = await call();
    expect(res.status).toBe(200);
    expect(state.deleted).toEqual([]);
    expect(state.draft!.status).toBe("drafted");
    expect(state.texts).toHaveLength(1);
  });
});
