/**
 * Review requests: the decisions, with no database or Twilio in them.
 *
 * Salesforce reports upcoming closings (the upcoming-closings webhook). Three
 * days before a closing the agent is texted a tap link asking whether the
 * client had a 5-star experience; on a yes, the day after closing the agent
 * is texted a message to copy and paste to the client (Jeff, 2026-12-04).
 * Everything here is pure so it can be tested by date.
 */

export const ASK_DAYS_BEFORE_CLOSING = 3;
/**
 * A closing first heard of this long after it happened is too old to ask
 * about, and one this long gone gets no more texts (pastGivingUp).
 */
export const GIVE_UP_DAYS_AFTER_CLOSING = 14;
/** How many times an unanswered question is followed up on its own, one a day. */
export const MAX_AUTO_FOLLOW_UPS = 3;

/** The follow-ups a closing's question has had so far. */
export interface FollowUps {
  /** Sent by the hourly run. */
  auto: number;
  /** Sent by hand from the Reviews page. */
  manual: number;
  /** When the latest of either kind went out. */
  lastAt: string | null;
  lastKind: "auto" | "manual" | null;
}

export const NO_FOLLOW_UPS: FollowUps = { auto: 0, manual: 0, lastAt: null, lastKind: null };

/** Tallies follow-up rows (oldest or newest first, either way). */
export function tallyFollowUps(rows: { kind: "auto" | "manual"; sent_at: string }[]): FollowUps {
  const tally: FollowUps = { ...NO_FOLLOW_UPS };
  for (const r of rows) {
    tally[r.kind]++;
    if (!tally.lastAt || r.sent_at > tally.lastAt) {
      tally.lastAt = r.sent_at;
      tally.lastKind = r.kind;
    }
  }
  return tally;
}

/**
 * Whether the frontlines team can send a follow-up by hand: the agent was
 * asked, hasn't answered, hasn't been taken manual, and can still be texted
 * a working link.
 */
export function canFollowUp(row: ReviewRequestRow, ctx: RowContext): boolean {
  return !!row.asked_at && !row.answer && !row.went_manual_at && !blockerFor(row, ctx);
}

/**
 * Whether the frontlines team can take a closing manual: the agent was asked
 * and hasn't answered, so there are follow-ups to call off. (Whether the
 * agent can be texted doesn't matter for stopping.)
 */
export function canGoManual(row: ReviewRequestRow): boolean {
  return !!row.asked_at && !row.answer && !row.went_manual_at;
}

export interface ReviewRequestRow {
  id: string;
  salesforce_opportunity_id: string;
  salesforce_account_id: string | null;
  salesforce_contact_id: string | null;
  client_first_name: string | null;
  client_last_name: string | null;
  client_phone: string | null;
  closing_date: string; // "YYYY-MM-DD"
  lead_source: string | null;
  location_id: string | null;
  salesforce_owner_id: string | null;
  salesforce_owner_name: string | null;
  agent_id: string | null;
  token: string;
  last_seen_at: string;
  asked_at: string | null;
  reminded_at: string | null;
  /**
   * When the frontlines team took this closing manual: the agent is handling
   * the review outside the texts, so no more follow-ups go out.
   */
  went_manual_at: string | null;
  answer: "yes" | "no" | null;
  answered_at: string | null;
  salesforce_synced_at: string | null;
  salesforce_sync_error: string | null;
  request_sent_at: string | null;
  last_error: string | null;
  created_at: string;
}

/** "YYYY-MM-DD" in Eastern time for an instant. */
export function etDate(when: Date | string): string {
  const d = typeof when === "string" ? new Date(when) : when;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** The hour (0-23) in Eastern time for an instant. */
export function etHour(when: Date): number {
  const hour = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    hourCycle: "h23",
  }).format(when);
  return Number(hour);
}

function dayNumber(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Whole days from `from` to `to`, both "YYYY-MM-DD"; negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

/**
 * A closing date as Salesforce or Zapier might write it, as "YYYY-MM-DD":
 * "2026-12-18", "2026-12-18T00:00:00.000Z", "12/18/2026". Null when unreadable.
 */
export function parseClosingDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) return valid(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(text);
  if (us) return valid(Number(us[3]), Number(us[1]), Number(us[2]));
  return null;
}

function valid(y: number, m: number, d: number): string | null {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** True/false as Zapier might send it; null when it said nothing readable. */
export function parseBool(value: unknown): boolean | null {
  if (value === true || value === false) return value;
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    if (["true", "yes", "1", "checked"].includes(lower)) return true;
    if (["false", "no", "0", "unchecked", ""].includes(lower)) return false;
  }
  return null;
}

/**
 * Whether a closing is one of ours to ask about: the account's lead source
 * names one of the "Life" sites and it did not come from the agent's
 * personal network.
 */
export function isEligible(leadSource: string | null, personalNetwork: boolean | null): boolean {
  if (personalNetwork === true) return false;
  return !!leadSource && /\blife\b/i.test(leadSource);
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * The location a lead source names ("Life At Lakewood", or a longer value
 * that contains it). The longest name wins so one location's name inside
 * another's can't steal the match. Null when none is named.
 */
export function matchLocation<T extends { name: string }>(
  leadSource: string | null,
  locations: T[]
): T | null {
  if (!leadSource) return null;
  const source = squash(leadSource);
  const hits = locations.filter((l) => squash(l.name) && source.includes(squash(l.name)));
  hits.sort((a, b) => b.name.length - a.name.length);
  return hits[0] ?? null;
}

/**
 * The order the locations are shown in on the Reviews pages (Jeff,
 * 2026-12-05). One not named here follows them, by name.
 */
export const LOCATION_ORDER = [
  "Life At Lakewood",
  "Life in Wellen Park",
  "Life At Parrish",
  "Life in Longboat Key",
  "Life At Sarasota",
];

export function inLocationOrder<T extends { name: string }>(locations: T[]): T[] {
  const places = LOCATION_ORDER.map(squash);
  const place = (l: T) => {
    const at = places.indexOf(squash(l.name));
    return at === -1 ? places.length : at;
  };
  return [...locations].sort((a, b) => place(a) - place(b) || a.name.localeCompare(b.name));
}

export function clientName(row: Pick<ReviewRequestRow, "client_first_name" | "client_last_name">): string {
  return `${row.client_first_name ?? ""} ${row.client_last_name ?? ""}`.trim() || "your client";
}

/** "Friday, December 18" for a "YYYY-MM-DD". */
export function friendlyDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

export type Blocker = "no_location" | "no_review_link" | "no_agent" | "no_phone";

export interface RowContext {
  /** The matched location's review link, if it has one. */
  reviewLink: string | null;
  /** Whether the owner is an active agent in the Hub. */
  hasAgent: boolean;
  /** Whether that agent has a mobile number. */
  hasPhone: boolean;
}

/** What stops a closing from being worked, if anything. */
export function blockerFor(row: Pick<ReviewRequestRow, "location_id">, ctx: RowContext): Blocker | null {
  if (!row.location_id) return "no_location";
  if (!ctx.reviewLink) return "no_review_link";
  if (!ctx.hasAgent) return "no_agent";
  if (!ctx.hasPhone) return "no_phone";
  return null;
}

/**
 * Whether Salesforce still stands behind this closing date. Before the
 * closing, the report has to have carried it yesterday or today; a closing
 * that dropped off (cancelled, pushed out) is left alone. After the closing
 * it only has to have still been there the day before it closed, so a report
 * that stops listing closed deals doesn't stop the day-after text.
 */
export function stillReported(row: Pick<ReviewRequestRow, "closing_date" | "last_seen_at">, today: string): boolean {
  const seen = etDate(row.last_seen_at);
  const mustBeSeenBy = daysBetween(today, row.closing_date) >= 0 ? today : row.closing_date;
  return daysBetween(seen, mustBeSeenBy) <= 1;
}

/**
 * Whether an ask already sent should be forgotten, given the closing date
 * the report now carries: the agent hasn't answered and the closing is more
 * than three days out again, which only a moved date does. Agents correct a
 * wrong closing date when the first text shows it to them (Jeff, 2026-12-05);
 * starting over gets them a fresh question naming the right date, and all
 * its follow-ups, when the real closing nears. An answer already given
 * stands, and a closing the frontlines team took manual stays with them.
 */
export function shouldStartOver(
  row: Pick<ReviewRequestRow, "asked_at" | "answer" | "went_manual_at">,
  closingDate: string,
  today: string
): boolean {
  if (!row.asked_at || row.answer || row.went_manual_at) return false;
  return daysBetween(today, closingDate) > ASK_DAYS_BEFORE_CLOSING;
}

/**
 * Whether a closing is too long gone to text anyone about. A yes counts
 * from the day it was given when that is the later of the two: an agent who
 * says yes and then corrects the closing date to weeks back is still owed
 * the review texts.
 */
export function pastGivingUp(
  row: Pick<ReviewRequestRow, "closing_date" | "answer" | "answered_at">,
  today: string
): boolean {
  let from = row.closing_date;
  if (row.answer === "yes" && row.answered_at && etDate(row.answered_at) > from) {
    from = etDate(row.answered_at);
  }
  return daysBetween(from, today) > GIVE_UP_DAYS_AFTER_CLOSING;
}

export type Step = "ask" | "remind" | "send_request" | null;

/**
 * The next text this closing is due, as of `today` (Eastern "YYYY-MM-DD").
 *  - ask: within three days of closing and never asked.
 *  - remind: asked on an earlier day and still unanswered. One a day (a
 *    follow-up sent by hand counts as that day's), three in all, and none
 *    once the closing has been taken manual.
 *  - send_request: answered yes and the closing was yesterday or earlier.
 * Nothing is due once the closing is too long gone (pastGivingUp).
 */
export function nextStep(
  row: ReviewRequestRow,
  today: string,
  ctx: RowContext,
  followUps: FollowUps = NO_FOLLOW_UPS
): Step {
  if (row.request_sent_at || row.answer === "no") return null;
  if (blockerFor(row, ctx)) return null;
  if (!stillReported(row, today)) return null;

  const daysToClosing = daysBetween(today, row.closing_date);
  if (pastGivingUp(row, today)) return null;

  if (row.answer === "yes") return daysToClosing <= -1 ? "send_request" : null;

  if (daysToClosing > ASK_DAYS_BEFORE_CLOSING) return null;
  if (!row.asked_at) return "ask";
  if (row.went_manual_at) return null;
  if (etDate(row.asked_at) >= today) return null;
  if (followUps.auto >= MAX_AUTO_FOLLOW_UPS) return null;
  if (followUps.lastAt && etDate(followUps.lastAt) >= today) return null;
  return "remind";
}

/**
 * Whether an answer already given can still be changed to the other one.
 * Agents can change their minds (Jeff, 2026-12-04), until changing it could
 * no longer be honoured: a yes can be taken back through the closing day,
 * because the next morning the client is emailed and the agent is texted
 * the review request. A no can become a yes for as long as we would still
 * have asked.
 */
export function canChangeAnswer(
  row: Pick<ReviewRequestRow, "answer" | "closing_date" | "request_sent_at">,
  today: string
): boolean {
  if (!row.answer || row.request_sent_at) return false;
  const daysToClosing = daysBetween(today, row.closing_date);
  if (row.answer === "yes") return daysToClosing >= 0;
  return daysToClosing >= -GIVE_UP_DAYS_AFTER_CLOSING;
}

export type Stage =
  | "blocked"
  | "dropped"
  | "scheduled"
  | "waiting"
  | "manual"
  | "no"
  | "yes_before_closing"
  | "yes_text_due"
  | "yes_expired"
  | "sent"
  | "expired";

/** Where a closing stands, for the Reviews page. */
export function stageOf(row: ReviewRequestRow, today: string, ctx: RowContext): Stage {
  if (row.request_sent_at) return "sent";
  if (row.answer === "no") return "no";
  const daysToClosing = daysBetween(today, row.closing_date);
  if (row.answer === "yes") {
    // The run has given up on it, so the page can't say the texts are coming.
    if (pastGivingUp(row, today)) return "yes_expired";
    if (blockerFor(row, ctx)) return "blocked";
    return daysToClosing <= -1 ? "yes_text_due" : "yes_before_closing";
  }
  if (row.asked_at && row.went_manual_at) return "manual";
  if (daysToClosing < -GIVE_UP_DAYS_AFTER_CLOSING) return "expired";
  if (!stillReported(row, today)) return "dropped";
  if (blockerFor(row, ctx)) return "blocked";
  return row.asked_at ? "waiting" : "scheduled";
}

// The wording the agents already knew from the Salesforce and ActiveCampaign
// version of this (Jeff, 2026-12-04). Three texts, in this order.
export const DEFAULT_INSTRUCTIONS_TEXT =
  "According to our records, {client_name} is closed!  \u{1F389}\n\n" +
  "Getting this client to leave a review is critical. Please copy and paste the following text to this person...";

export const DEFAULT_CLIENT_TEXT =
  "\u{1F389} Congratulations on your closing, {client_first}! \n\n" +
  "When you have a moment, can you help me out by leaving a review? It would mean a lot to me! \n\n" +
  "Here's the link: \n{review_link}\n\n" +
  "\u{1F31F} Thank you so much!";

/** Sent only when Salesforce gave us the client's number. */
export const DEFAULT_PHONE_TEXT =
  "(in case you don't have {client_name}'s phone number)\n{client_phone}";

export const TEMPLATE_FIELDS = [
  "client_first",
  "client_name",
  "client_phone",
  "agent_first",
  "location",
  "review_link",
] as const;

export type TemplateValues = Record<(typeof TEMPLATE_FIELDS)[number], string>;

/** Fills {placeholders}; one it does not know is left as written. */
export function renderTemplate(template: string, values: TemplateValues): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? values[key as keyof TemplateValues] : whole
  );
}

/**
 * The Yes and No links, one tap each, and the sign-off the agents know from
 * the text this replaces (Jeff, 2026-12-04). The links sit in the middle of
 * the text, never at its end: a phone draws a preview for a link that ends
 * a message, and a preview opens the link.
 */
function answerLinks(link: string): string {
  return (
    `Yes: ${link}?a=yes\n\nNo: ${link}?a=no\n\n` +
    "If you're having trouble, email or text Jeff Brown.\n\nThe Life At Lakewood Team"
  );
}

export function askText(agentFirst: string, row: ReviewRequestRow, link: string): string {
  return (
    `Hey ${agentFirst}!\n\n` +
    `Your closing for ${clientName(row)} is coming up on ${friendlyDate(row.closing_date)}.\n\n` +
    `Did they have a 5-star experience? Just tap one:\n\n${answerLinks(link)}`
  );
}

/**
 * The follow-up names the closing date too, so an agent who corrected it by
 * a day or two sees the Hub has the new one.
 */
export function reminderText(agentFirst: string, row: ReviewRequestRow, link: string): string {
  return (
    `Hey ${agentFirst}, quick reminder!\n\n` +
    `Did ${clientName(row)} (closing ${friendlyDate(row.closing_date)}) have a 5-star experience? ` +
    `Just tap one:\n\n${answerLinks(link)}`
  );
}

/**
 * Whether a browser's name is a machine's: link previews and scanners open
 * every link in a text, and their opening one must not count as an answer.
 * (An iPhone's preview calls itself facebookexternalhit and Twitterbot.)
 */
export function looksAutomated(userAgent: string | null): boolean {
  if (!userAgent) return true;
  return /bot|crawl|spider|preview|facebookexternalhit|whatsapp|slack|scan|headless|curl|python|http-?client/i.test(
    userAgent
  );
}

/**
 * A client's phone number the one way agents see it, "(224) 622-6722",
 * however Salesforce had it typed (Jeff, 2026-12-04). A number that isn't
 * a plain US one (an extension, another country) is left as written rather
 * than guessed at.
 */
export function formatPhone(value: string | null | undefined): string | null {
  const written = (value ?? "").trim();
  if (!written) return null;
  let digits = written.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  if (digits.length !== 10) return written;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

export function firstName(fullName: string | null | undefined): string {
  return (fullName ?? "").trim().split(/\s+/)[0] || "there";
}
