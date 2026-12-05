import { describe, it, expect } from "vitest";
import {
  formatPhone,
  canChangeAnswer,
  blockerFor,
  daysBetween,
  etDate,
  etHour,
  askText,
  canFollowUp,
  canGoManual,
  tallyFollowUps,
  isEligible,
  inLocationOrder,
  looksAutomated,
  matchLocation,
  nextStep,
  pastGivingUp,
  reminderText,
  shouldStartOver,
  parseBool,
  parseClosingDate,
  renderTemplate,
  stageOf,
  stillReported,
  type ReviewRequestRow,
  type RowContext,
} from "@/lib/reviews/logic";

const ready: RowContext = { reviewLink: "https://g.page/r/x/review", hasAgent: true, hasPhone: true };

/** Noon Eastern on a date, as an ISO instant. */
const noon = (date: string) => `${date}T17:00:00.000Z`;

function row(over: Partial<ReviewRequestRow> = {}): ReviewRequestRow {
  return {
    id: "r1",
    salesforce_opportunity_id: "006A",
    salesforce_account_id: "001A",
    salesforce_contact_id: "003A",
    client_first_name: "Pat",
    client_last_name: "Lee",
    client_phone: "(941) 555-0100",
    closing_date: "2026-12-18",
    lead_source: "Life At Lakewood",
    location_id: "loc1",
    salesforce_owner_id: "005A",
    salesforce_owner_name: "Sam Agent",
    agent_id: "a1",
    token: "tok",
    last_seen_at: noon("2026-12-15"),
    asked_at: null,
    reminded_at: null,
    went_manual_at: null,
    answer: null,
    answered_at: null,
    salesforce_synced_at: null,
    salesforce_sync_error: null,
    request_sent_at: null,
    last_error: null,
    created_at: noon("2026-12-01"),
    ...over,
  };
}

describe("dates", () => {
  it("reads the Eastern date and hour, not UTC's", () => {
    const lateEvening = new Date("2026-12-05T02:30:00Z"); // 9:30pm Dec 4 Eastern
    expect(etDate(lateEvening)).toBe("2026-12-04");
    expect(etHour(lateEvening)).toBe(21);
  });

  it("counts days across a month end", () => {
    expect(daysBetween("2026-12-30", "2027-01-02")).toBe(3);
    expect(daysBetween("2026-12-18", "2026-12-15")).toBe(-3);
  });

  it("parses the ways Salesforce writes a date", () => {
    expect(parseClosingDate("2026-12-18")).toBe("2026-12-18");
    expect(parseClosingDate("2026-12-18T00:00:00.000Z")).toBe("2026-12-18");
    expect(parseClosingDate("12/8/2026")).toBe("2026-12-08");
    expect(parseClosingDate("2026-02-30")).toBeNull();
    expect(parseClosingDate("soon")).toBeNull();
    expect(parseClosingDate(undefined)).toBeNull();
  });
});

describe("isEligible", () => {
  it("takes a Life lead source that is not personal network", () => {
    expect(isEligible("Life in Wellen Park", false)).toBe(true);
    expect(isEligible("Life At Lakewood", null)).toBe(true);
  });
  it("leaves out personal network and other sources", () => {
    expect(isEligible("Life At Lakewood", true)).toBe(false);
    expect(isEligible("Zillow", false)).toBe(false);
    expect(isEligible("Lifestyle Magazine", false)).toBe(false);
    expect(isEligible(null, false)).toBe(false);
  });
  it("reads Zapier's string booleans", () => {
    expect(parseBool("True")).toBe(true);
    expect(parseBool("false")).toBe(false);
    expect(parseBool("")).toBe(false);
    expect(parseBool("maybe")).toBeNull();
  });
});

describe("matchLocation", () => {
  const locations = [
    { name: "Life At Lakewood" },
    { name: "Life in Wellen Park" },
    { name: "Life At Sarasota" },
  ];
  it("finds the location a lead source names, whatever the case", () => {
    expect(matchLocation("life in wellen park", locations)?.name).toBe("Life in Wellen Park");
    expect(matchLocation("Website - Life At Lakewood", locations)?.name).toBe("Life At Lakewood");
  });
  it("matches nothing rather than falling back to another location", () => {
    expect(matchLocation("Life At Parrish", locations)).toBeNull();
    expect(matchLocation(null, locations)).toBeNull();
  });
});

describe("inLocationOrder", () => {
  const names = (list: { name: string }[]) => list.map((l) => l.name);
  it("puts the locations in the order the Reviews pages show them", () => {
    const byName = [
      { name: "Life At Lakewood" },
      { name: "Life At Parrish" },
      { name: "Life At Sarasota" },
      { name: "Life in Longboat Key" },
      { name: "Life in Wellen Park" },
    ];
    expect(names(inLocationOrder(byName))).toEqual([
      "Life At Lakewood",
      "Life in Wellen Park",
      "Life At Parrish",
      "Life in Longboat Key",
      "Life At Sarasota",
    ]);
  });
  it("puts a location it doesn't know after the rest, by name", () => {
    const list = [{ name: "Life in Venice" }, { name: "Life At Sarasota" }, { name: "Life At Bradenton" }];
    expect(names(inLocationOrder(list))).toEqual(["Life At Sarasota", "Life At Bradenton", "Life in Venice"]);
  });
});

describe("blockerFor", () => {
  it("names what is missing, location first", () => {
    expect(blockerFor(row({ location_id: null }), ready)).toBe("no_location");
    expect(blockerFor(row(), { ...ready, reviewLink: null })).toBe("no_review_link");
    expect(blockerFor(row(), { ...ready, hasAgent: false, hasPhone: false })).toBe("no_agent");
    expect(blockerFor(row(), { ...ready, hasPhone: false })).toBe("no_phone");
    expect(blockerFor(row(), ready)).toBeNull();
  });
});

describe("stillReported", () => {
  it("wants the report to have carried an upcoming closing yesterday or today", () => {
    expect(stillReported(row({ last_seen_at: noon("2026-12-14") }), "2026-12-15")).toBe(true);
    expect(stillReported(row({ last_seen_at: noon("2026-12-13") }), "2026-12-15")).toBe(false);
  });
  it("after closing, only wants it to have been there the day before closing", () => {
    expect(stillReported(row({ last_seen_at: noon("2026-12-17") }), "2026-12-19")).toBe(true);
    expect(stillReported(row({ last_seen_at: noon("2026-12-16") }), "2026-12-19")).toBe(false);
  });
});

describe("nextStep", () => {
  it("waits until three days before closing, then asks", () => {
    expect(nextStep(row({ last_seen_at: noon("2026-12-14") }), "2026-12-14", ready)).toBeNull();
    expect(nextStep(row(), "2026-12-15", ready)).toBe("ask");
  });

  it("still asks a closing first heard of after it happened", () => {
    const late = row({ last_seen_at: noon("2026-12-19") });
    expect(nextStep(late, "2026-12-19", ready)).toBe("ask");
  });

  it("asks no one when the location has no link or the agent can't be texted", () => {
    expect(nextStep(row(), "2026-12-15", { ...ready, reviewLink: null })).toBeNull();
    expect(nextStep(row(), "2026-12-15", { ...ready, hasPhone: false })).toBeNull();
  });

  it("leaves a closing that dropped off the report alone", () => {
    expect(nextStep(row({ last_seen_at: noon("2026-12-12") }), "2026-12-15", ready)).toBeNull();
  });

  it("follows a closing date that moved", () => {
    const moved = row({ closing_date: "2026-12-28", last_seen_at: noon("2026-12-15") });
    expect(nextStep(moved, "2026-12-15", ready)).toBeNull();
  });

  it("follows up once a day while unanswered, three times in all, never on the day it asked", () => {
    const asked = row({ asked_at: noon("2026-12-15"), last_seen_at: noon("2026-12-18") });
    const sent = (...days: string[]) =>
      tallyFollowUps(days.map((d) => ({ kind: "auto" as const, sent_at: noon(d) })));
    expect(nextStep(asked, "2026-12-15", ready)).toBeNull();
    expect(nextStep(asked, "2026-12-16", ready)).toBe("remind");
    expect(nextStep(asked, "2026-12-16", ready, sent("2026-12-16"))).toBeNull();
    expect(nextStep(asked, "2026-12-17", ready, sent("2026-12-16"))).toBe("remind");
    expect(
      nextStep(asked, "2026-12-19", ready, sent("2026-12-16", "2026-12-17", "2026-12-18"))
    ).toBeNull();
  });

  it("counts a follow-up sent by hand as that day's, but not toward the three", () => {
    const asked = row({ asked_at: noon("2026-12-15"), last_seen_at: noon("2026-12-18") });
    const byHand = tallyFollowUps([{ kind: "manual", sent_at: noon("2026-12-16") }]);
    expect(byHand).toMatchObject({ auto: 0, manual: 1, lastKind: "manual" });
    expect(nextStep(asked, "2026-12-16", ready, byHand)).toBeNull();
    expect(nextStep(asked, "2026-12-17", ready, byHand)).toBe("remind");
  });

  it("stops following up once the agent answers", () => {
    const answered = row({ asked_at: noon("2026-12-15"), answer: "no", last_seen_at: noon("2026-12-17") });
    expect(nextStep(answered, "2026-12-17", ready)).toBeNull();
  });

  it("lets the frontlines team follow up by hand only on an unanswered ask that can be texted", () => {
    expect(canFollowUp(row({ asked_at: noon("2026-12-15") }), ready)).toBe(true);
    expect(canFollowUp(row(), ready)).toBe(false);
    expect(canFollowUp(row({ asked_at: noon("2026-12-15"), answer: "yes" }), ready)).toBe(false);
    expect(canFollowUp(row({ asked_at: noon("2026-12-15") }), { ...ready, hasPhone: false })).toBe(false);
  });

  it("sends the copy-and-paste text the day after closing on a yes", () => {
    const yes = row({
      asked_at: noon("2026-12-15"),
      answer: "yes",
      last_seen_at: noon("2026-12-17"),
    });
    expect(nextStep(yes, "2026-12-18", ready)).toBeNull();
    expect(nextStep(yes, "2026-12-19", ready)).toBe("send_request");
    expect(nextStep({ ...yes, request_sent_at: noon("2026-12-19") }, "2026-12-20", ready)).toBeNull();
  });

  it("sends nothing after a no, or for a yes whose closing fell through", () => {
    const no = row({ asked_at: noon("2026-12-15"), answer: "no", last_seen_at: noon("2026-12-18") });
    expect(nextStep(no, "2026-12-19", ready)).toBeNull();
    const fellThrough = row({ answer: "yes", last_seen_at: noon("2026-12-15") });
    expect(nextStep(fellThrough, "2026-12-19", ready)).toBeNull();
  });

  it("gives up two weeks after closing", () => {
    const old = row({ last_seen_at: noon("2026-12-18") });
    expect(nextStep(old, "2027-01-02", ready)).toBeNull();
  });

  it("still sends a yes its texts when the closing date is corrected to weeks back", () => {
    // Said yes on the 16th, then the date was corrected to November 20.
    const corrected = row({
      closing_date: "2026-11-20",
      asked_at: noon("2026-12-15"),
      answer: "yes",
      answered_at: noon("2026-12-16"),
      last_seen_at: noon("2026-12-17"),
    });
    expect(pastGivingUp(corrected, "2026-12-17")).toBe(false);
    expect(nextStep(corrected, "2026-12-17", ready)).toBe("send_request");
    expect(stageOf(corrected, "2026-12-17", ready)).toBe("yes_text_due");
    // Two weeks after the yes, it has had its chance.
    expect(nextStep(corrected, "2026-12-30", ready)).toBe("send_request");
    expect(nextStep(corrected, "2026-12-31", ready)).toBeNull();
    expect(stageOf(corrected, "2026-12-31", ready)).toBe("yes_expired");
  });

  it("does not stretch the two weeks for a closing nobody answered", () => {
    const silent = row({ closing_date: "2026-11-20", asked_at: noon("2026-12-15") });
    expect(pastGivingUp(silent, "2026-12-17")).toBe(true);
    expect(stageOf(silent, "2026-12-17", ready)).toBe("expired");
  });
});

describe("shouldStartOver", () => {
  const asked = { asked_at: noon("2026-12-15") };

  it("forgets an unanswered ask once the closing moves back out of its three days", () => {
    expect(shouldStartOver(row(asked), "2026-12-28", "2026-12-16")).toBe(true);
    expect(shouldStartOver(row(asked), "2026-12-20", "2026-12-16")).toBe(true);
  });

  it("keeps the ask when the date didn't move, moved a little, or moved into the past", () => {
    expect(shouldStartOver(row(asked), "2026-12-18", "2026-12-16")).toBe(false);
    expect(shouldStartOver(row(asked), "2026-12-19", "2026-12-16")).toBe(false);
    expect(shouldStartOver(row(asked), "2026-12-10", "2026-12-16")).toBe(false);
  });

  it("leaves alone a closing never asked about, answered, or taken manual", () => {
    expect(shouldStartOver(row(), "2026-12-28", "2026-12-16")).toBe(false);
    expect(shouldStartOver(row({ ...asked, answer: "yes" }), "2026-12-28", "2026-12-16")).toBe(false);
    expect(shouldStartOver(row({ ...asked, answer: "no" }), "2026-12-28", "2026-12-16")).toBe(false);
    expect(
      shouldStartOver(row({ ...asked, went_manual_at: noon("2026-12-16") }), "2026-12-28", "2026-12-16")
    ).toBe(false);
  });

  it("is asked afresh, with all its follow-ups, when the new date nears", () => {
    // What the intake leaves behind: the new date and no ask on record.
    const startedOver = row({ closing_date: "2026-12-28", last_seen_at: noon("2026-12-25") });
    expect(stageOf({ ...startedOver, last_seen_at: noon("2026-12-20") }, "2026-12-20", ready)).toBe(
      "scheduled"
    );
    expect(nextStep({ ...startedOver, last_seen_at: noon("2026-12-24") }, "2026-12-24", ready)).toBeNull();
    expect(nextStep(startedOver, "2026-12-25", ready)).toBe("ask");
  });
});

describe("going manual", () => {
  const asked = { asked_at: noon("2026-12-15") };
  const manual = { ...asked, went_manual_at: noon("2026-12-16") };

  it("can be done once the agent was asked and hasn't answered", () => {
    expect(canGoManual(row(asked))).toBe(true);
    expect(canGoManual(row())).toBe(false);
    expect(canGoManual(row({ ...asked, answer: "no" }))).toBe(false);
    expect(canGoManual(row(manual))).toBe(false);
  });

  it("stops the follow-ups, automatic and by hand", () => {
    const seen = { last_seen_at: noon("2026-12-17") };
    expect(nextStep(row({ ...asked, ...seen }), "2026-12-17", ready)).toBe("remind");
    expect(nextStep(row({ ...manual, ...seen }), "2026-12-17", ready)).toBe(null);
    expect(canFollowUp(row(manual), ready)).toBe(false);
  });

  it("still sends the day-after text if the agent then answers yes", () => {
    expect(
      nextStep(row({ ...manual, answer: "yes", last_seen_at: noon("2026-12-18") }), "2026-12-19", ready)
    ).toBe("send_request");
  });

  it("shows as manual, even long after the closing", () => {
    expect(stageOf(row(manual), "2026-12-17", ready)).toBe("manual");
    expect(stageOf(row(manual), "2027-01-05", ready)).toBe("manual");
    expect(stageOf(row({ ...manual, answer: "yes" }), "2026-12-17", ready)).toBe("yes_before_closing");
  });
});

describe("stageOf", () => {
  it("says where a closing stands", () => {
    expect(stageOf(row({ last_seen_at: noon("2026-12-10") }), "2026-12-10", ready)).toBe("scheduled");
    expect(stageOf(row({ asked_at: noon("2026-12-15") }), "2026-12-15", ready)).toBe("waiting");
    expect(stageOf(row(), "2026-12-15", { ...ready, reviewLink: null })).toBe("blocked");
    expect(stageOf(row({ last_seen_at: noon("2026-12-10") }), "2026-12-15", ready)).toBe("dropped");
    expect(stageOf(row({ answer: "no" }), "2026-12-15", ready)).toBe("no");
    expect(stageOf(row({ answer: "yes" }), "2026-12-16", ready)).toBe("yes_before_closing");
    expect(stageOf(row({ answer: "yes" }), "2026-12-19", ready)).toBe("yes_text_due");
    expect(
      stageOf(row({ answer: "yes", request_sent_at: noon("2026-12-19") }), "2026-12-20", ready)
    ).toBe("sent");
    expect(stageOf(row({ asked_at: noon("2026-12-15") }), "2027-01-05", ready)).toBe("expired");
  });
});

describe("renderTemplate", () => {
  it("fills what it knows and leaves the rest as written", () => {
    const values = {
      client_first: "Pat",
      client_name: "Pat Lee",
      client_phone: "(941) 555-0100",
      agent_first: "Sam",
      location: "Life At Lakewood",
      review_link: "https://g.page/r/x/review",
    };
    expect(renderTemplate("Hi {client_first}: {review_link} {unknown}", values)).toBe(
      "Hi Pat: https://g.page/r/x/review {unknown}"
    );
  });
});

describe("the question text", () => {
  it("carries a Yes link and a No link, and does not end on a link", () => {
    const text = askText("Sam", row(), "https://hub.example/r/tok");
    expect(text).toContain("Yes: https://hub.example/r/tok?a=yes");
    expect(text).toContain("No: https://hub.example/r/tok?a=no");
    expect(text.trimEnd().endsWith("The Life At Lakewood Team")).toBe(true);
  });

  it("names the closing date in the follow-up too, as the Hub now has it", () => {
    const text = reminderText("Sam", row({ closing_date: "2026-12-21" }), "https://hub.example/r/tok");
    expect(text).toContain("Did Pat Lee (closing Monday, December 21) have a 5-star experience?");
    expect(text).toContain("Yes: https://hub.example/r/tok?a=yes");
    expect(text.trimEnd().endsWith("The Life At Lakewood Team")).toBe(true);
  });
});

describe("looksAutomated", () => {
  it("knows a link preview from a phone's browser", () => {
    const iphone =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
    const android =
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
    expect(looksAutomated(iphone)).toBe(false);
    expect(looksAutomated(android)).toBe(false);
    expect(
      looksAutomated(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0"
      )
    ).toBe(true);
    expect(looksAutomated("Googlebot/2.1")).toBe(true);
    expect(looksAutomated(null)).toBe(true);
  });
});

describe("canChangeAnswer", () => {
  const closing = "2026-12-18";
  it("has nothing to change before an answer", () => {
    expect(canChangeAnswer(row({ closing_date: closing }), "2026-12-16")).toBe(false);
  });
  it("lets a yes be taken back through the closing day", () => {
    const yes = row({ closing_date: closing, answer: "yes" });
    expect(canChangeAnswer(yes, "2026-12-16")).toBe(true);
    expect(canChangeAnswer(yes, "2026-12-18")).toBe(true);
    expect(canChangeAnswer(yes, "2026-12-19")).toBe(false);
  });
  it("lets a no become a yes for as long as we would still ask", () => {
    const no = row({ closing_date: closing, answer: "no" });
    expect(canChangeAnswer(no, "2026-12-19")).toBe(true);
    expect(canChangeAnswer(no, "2027-01-01")).toBe(true);
    expect(canChangeAnswer(no, "2027-01-02")).toBe(false);
  });
  it("locks once the review request has gone to the agent", () => {
    const sent = row({ closing_date: closing, answer: "yes", request_sent_at: "2026-12-19T15:00:00Z" });
    expect(canChangeAnswer(sent, "2026-12-18")).toBe(false);
  });
});

describe("formatPhone", () => {
  it("writes a US number one way, however it was typed", () => {
    for (const typed of ["224-622-6722", "224 622-6722", "2246226722", "(224) 622-6722", "+1 224.622.6722", "1-224-622-6722"]) {
      expect(formatPhone(typed)).toBe("(224) 622-6722");
    }
  });
  it("leaves a number it can't be sure of as written", () => {
    expect(formatPhone("224-622-6722 x14")).toBe("224-622-6722 x14");
    expect(formatPhone("+44 20 7946 0958")).toBe("+44 20 7946 0958");
  });
  it("has nothing for no number", () => {
    expect(formatPhone(null)).toBeNull();
    expect(formatPhone("  ")).toBeNull();
  });
});
