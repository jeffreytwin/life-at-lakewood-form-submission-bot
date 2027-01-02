import { afterEach, describe, it, expect, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({ supabase: {} }));
vi.mock("@/lib/twilio/client", () => ({
  getTwilioClient: vi.fn(),
  getTwilioPhoneNumber: vi.fn(),
}));

import {
  JEFF_ASLEEP_LINE,
  JEFF_DAYTIME_LINES,
  autoApprovedDraftReadyText,
  draftReadyText,
  jeffAwayLine,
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
    expect(autoApprovedDraftReadyText("Life in Wellen Park", "Dan DeNoble", michelle, JEFF_ASLEEP_LINE)).toBe(
      "Life in Wellen Park Draft Ready (Dan DeNoble)\n\n" +
        "Owned by Michelle Klamrzynski - CC'd on this draft\n\n" +
        "Jeff is likely sleeping - please review the draft carefully before sending"
    );
  });

  it("leaves an unowned auto-approved text as it was", () => {
    expect(autoApprovedDraftReadyText("Life in Wellen Park", "Dan DeNoble", null, JEFF_ASLEEP_LINE)).toBe(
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

describe("where Jeff is when a draft is auto-approved", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is asleep in quiet hours", () => {
    expect(jeffAwayLine(true)).toBe("Jeff is likely sleeping");
  });

  it("can be any of the daytime lines otherwise, and never asleep", () => {
    const random = vi.spyOn(Math, "random");
    const n = JEFF_DAYTIME_LINES.length;
    const seen = JEFF_DAYTIME_LINES.map((_, i) => {
      random.mockReturnValue((i + 0.5) / n);
      return jeffAwayLine(false);
    });
    expect(seen).toEqual([...JEFF_DAYTIME_LINES]);
    expect(seen).not.toContain(JEFF_ASLEEP_LINE);
    random.mockReturnValue(0.999999);
    expect(jeffAwayLine(false)).toBe(JEFF_DAYTIME_LINES[n - 1]);
  });

  it("has at least 20 different lines that read on into the warning", () => {
    expect(new Set(JEFF_DAYTIME_LINES).size).toBe(JEFF_DAYTIME_LINES.length);
    expect(JEFF_DAYTIME_LINES.length).toBeGreaterThanOrEqual(20);
    for (const line of JEFF_DAYTIME_LINES) {
      // Plain characters only, so the text keeps the cheaper SMS encoding.
      expect(line).toMatch(/^Jeff is [A-Za-z0-9 ,'()]*[A-Za-z0-9)]$/);
    }
  });

  it("still asks for a careful review", () => {
    expect(autoApprovedDraftReadyText("Sarasota", "Jane Doe", null, JEFF_DAYTIME_LINES[0])).toBe(
      "Sarasota Draft Ready (Jane Doe)\n\n" +
        "Jeff is out saving the world before bedtime - please review the draft carefully before sending"
    );
  });
});
