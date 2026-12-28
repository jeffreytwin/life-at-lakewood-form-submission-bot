import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({ supabase: {} }));
vi.mock("@/lib/twilio/client", () => ({
  getTwilioClient: vi.fn(),
  getTwilioPhoneNumber: vi.fn(),
}));

import {
  autoApprovedDraftReadyText,
  draftReadyText,
  ownerNoteText,
  reminderText,
  updatedDraftReadyText,
} from "@/lib/email/draft-texts";

const michelle = { name: "Michelle Klamrzynski", ccd: true };

describe("draft ready texts — who already owns the lead", () => {
  it("says nothing for an unowned lead", () => {
    expect(ownerNoteText(null)).toBe("");
    expect(draftReadyText("Life in Wellen Park", "Dan DeNoble")).toBe(
      "Life in Wellen Park Draft Ready (Dan DeNoble)"
    );
    expect(draftReadyText(null, null)).toBe("Draft Ready");
  });

  it("names the owner and says whether they are CC'd", () => {
    expect(ownerNoteText(michelle)).toBe("Owned by Michelle Klamrzynski - CC'd on this draft");
    expect(ownerNoteText({ ...michelle, ccd: false })).toBe(
      "Owned by Michelle Klamrzynski - NOT CC'd on this draft"
    );
  });

  it("marks an offboarded owner, who cannot be CC'd", () => {
    expect(ownerNoteText({ name: "Kathryn W. Plosica", ccd: false, offboarded: true })).toBe(
      "Owned by Kathryn W. Plosica (offboarded)"
    );
  });

  it("puts the owner straight under the headline of an auto-approved draft", () => {
    // The person reading this sends from Gmail and never sees the dashboard
    // badge, so the owner must not trail a long warning.
    expect(autoApprovedDraftReadyText("Life in Wellen Park", "Dan DeNoble", michelle)).toBe(
      "Life in Wellen Park Draft Ready (Dan DeNoble)\n\n" +
        "Owned by Michelle Klamrzynski - CC'd on this draft\n\n" +
        "Jeff is likely sleeping - please review the draft carefully before sending"
    );
  });

  it("leaves an unowned auto-approved text as it was", () => {
    expect(autoApprovedDraftReadyText("Life in Wellen Park", "Dan DeNoble", null)).toBe(
      "Life in Wellen Park Draft Ready (Dan DeNoble)\n\n" +
        "Jeff is likely sleeping - please review the draft carefully before sending"
    );
  });

  it("carries the owner on a manual approval, a re-approval and a reminder", () => {
    const note = "Owned by Michelle Klamrzynski - CC'd on this draft";
    expect(draftReadyText("Sarasota", "Jane Doe", michelle)).toBe(
      `Sarasota Draft Ready (Jane Doe)\n\n${note}`
    );
    expect(updatedDraftReadyText("Sarasota", "Jane Doe", michelle)).toBe(
      `Sarasota Updated Draft Ready (Jane Doe)\n\n${note}`
    );
    expect(reminderText("Sarasota", "Jane Doe", michelle)).toBe(
      `Reminder: Sarasota Draft Ready (Jane Doe) — still waiting to be sent.\n\n${note}`
    );
  });

  it("keeps the reminder wording for an unowned lead", () => {
    expect(reminderText(null, "Jane Doe")).toBe(
      "Reminder: Draft Ready (Jane Doe) — still waiting to be sent."
    );
  });
});
