import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Agent, Lead } from "@/lib/supabase/types";

/** The location row the router reads; each test sets its testing_mode. */
const db = vi.hoisted(() => ({
  location: { id: "loc-lbk", name: "Life in Longboat Key" } as Record<string, unknown>,
}));

vi.mock("@/lib/supabase/queries/leads", () => ({
  createLead: vi.fn(),
  checkDuplicateLead: vi.fn().mockResolvedValue(false),
  updateLeadStatus: vi.fn(),
  findAssignedLeadForRecord: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/supabase/queries/agents", () => ({
  getFrontlinesAgent: vi.fn(),
  getAgentBySalesforceUserId: vi.fn().mockResolvedValue(null),
  getAgentById: vi.fn(),
  getAgentByName: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/supabase/queries/audit-log", () => ({
  logAuditEvent: vi.fn(),
}));
vi.mock("@/lib/twilio/send-sms", () => ({
  sendOwnedByNotification: vi.fn(),
  sendExistingOwnerNotification: vi.fn(),
  sendUnavailableOwnerNotification: vi.fn(),
}));
vi.mock("@/lib/routing/quiet-hours", () => ({
  getQuietHoursSettings: vi.fn().mockResolvedValue({ quiet_hours_enabled: false }),
  isInQuietHours: vi.fn().mockReturnValue(false),
  getEffectiveQuietHoursEnd: vi.fn().mockReturnValue("08:00"),
}));
vi.mock("@/lib/routing/state-machine", () => ({
  startRouting: vi.fn(),
}));
vi.mock("@/lib/supabase/client", () => {
  const chain = (table: string) => {
    const c: Record<string, unknown> = {};
    for (const m of ["select", "eq", "insert", "update", "in", "order", "limit"]) {
      c[m] = vi.fn().mockReturnValue(c);
    }
    c.single = vi.fn().mockImplementation(async () => ({
      data: table === "locations" ? db.location : { routing_enabled: true },
      error: null,
    }));
    c.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
    return c;
  };
  return { supabase: { from: vi.fn((table: string) => chain(table)) } };
});

import { routeLead } from "@/lib/routing/router";
import { createLead, updateLeadStatus } from "@/lib/supabase/queries/leads";
import {
  getAgentBySalesforceUserId,
  getAgentByName,
  getFrontlinesAgent,
} from "@/lib/supabase/queries/agents";
import { logAuditEvent } from "@/lib/supabase/queries/audit-log";
import {
  sendExistingOwnerNotification,
  sendOwnedByNotification,
  sendUnavailableOwnerNotification,
} from "@/lib/twilio/send-sms";
import { startRouting } from "@/lib/routing/state-machine";

const frontlines = {
  id: "agent-frontlines",
  name: "Frontlines",
  phone: "+15550000009",
  is_active: true,
  is_frontlines: true,
} as Agent;

const activeAgent = {
  id: "agent-lynn",
  name: "Lynn Brown",
  phone: "+15550000001",
  is_active: true,
  is_frontlines: false,
} as Agent;

function payload(overrides: Record<string, unknown> = {}) {
  return {
    location: "Life in Longboat Key",
    form_name: "Contact Form (True Monthly Fees)",
    first_name: "Test",
    last_name: "Person",
    salesforce_record_id: "00QUp00000TESTAAA",
    salesforce_owner_id: "0058b00000G8FKnAAN",
    is_master_agent_owned: true,
    webhook_secret: "secret",
    ...overrides,
  } as never;
}

function expectNobodyTexted() {
  expect(startRouting).not.toHaveBeenCalled();
  expect(sendExistingOwnerNotification).not.toHaveBeenCalled();
  expect(sendOwnedByNotification).not.toHaveBeenCalled();
  expect(sendUnavailableOwnerNotification).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  db.location = { id: "loc-lbk", name: "Life in Longboat Key", testing_mode: true };
  // Hand back the row as it was written, so the status under test is the
  // one the router chose.
  vi.mocked(createLead).mockImplementation(
    async (lead) => ({ id: "lead-new", ...lead }) as Lead
  );
  vi.mocked(getFrontlinesAgent).mockResolvedValue(frontlines);
  vi.mocked(getAgentBySalesforceUserId).mockResolvedValue(null);
  vi.mocked(getAgentByName).mockResolvedValue(null);
});

describe("routeLead: a location in testing mode", () => {
  it("saves the submission as a test and routes it to nobody", async () => {
    const result = await routeLead(payload());

    expect(result).toEqual({ status: "test", leadId: "lead-new" });
    expect(createLead).toHaveBeenCalledWith(
      expect.objectContaining({ routing_status: "test", location_id: "loc-lbk" })
    );
    expectNobodyTexted();
    expect(updateLeadStatus).not.toHaveBeenCalled();
  });

  it("says so in the audit log", async () => {
    await routeLead(payload());

    expect(logAuditEvent).toHaveBeenCalledTimes(1);
    expect(logAuditEvent).toHaveBeenCalledWith(
      "lead_received",
      expect.objectContaining({
        leadId: "lead-new",
        details: expect.objectContaining({ routing_decision: "testing_mode" }),
      })
    );
  });

  it("texts no existing owner, though Salesforce names an active agent", async () => {
    vi.mocked(getAgentBySalesforceUserId).mockResolvedValue(activeAgent);

    const result = await routeLead(payload({ is_master_agent_owned: false }));

    expect(result.status).toBe("test");
    expectNobodyTexted();
  });

  it("texts no frontlines, though the owner is off the roster or offboarded", async () => {
    const unresolvedOwner = await routeLead(payload({ is_master_agent_owned: false }));
    const offboarded = await routeLead(
      payload({ previous_agent_offboarded: "Kathryn W. Plosica" })
    );

    expect(unresolvedOwner.status).toBe("test");
    expect(offboarded.status).toBe("test");
    expectNobodyTexted();
  });
});

describe("routeLead: testing mode off", () => {
  it("routes as usual when the switch is off", async () => {
    db.location = { id: "loc-lbk", name: "Life in Longboat Key", testing_mode: false };

    const result = await routeLead(payload());

    expect(result.status).toBe("routing");
    expect(createLead).toHaveBeenCalledWith(
      expect.objectContaining({ routing_status: "pending" })
    );
    expect(startRouting).toHaveBeenCalledTimes(1);
  });

  it("routes as usual for a location row with no testing_mode column yet", async () => {
    db.location = { id: "loc-lbk", name: "Life in Longboat Key" };

    const result = await routeLead(payload());

    expect(result.status).toBe("routing");
    expect(startRouting).toHaveBeenCalledTimes(1);
  });

  it("routes as usual when the location is not one the hub knows", async () => {
    db.location = null as never;

    const result = await routeLead(payload({ location: "Somewhere Else" }));

    expect(result.status).toBe("routing");
    expect(startRouting).toHaveBeenCalledTimes(1);
  });
});
