"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { onLeadEvent } from "@/lib/lead-events";
import { siteColors, type SiteColors } from "../listings/format";

type Stage =
  | "blocked"
  | "dropped"
  | "scheduled"
  | "waiting"
  | "no"
  | "yes_before_closing"
  | "yes_text_due"
  | "sent"
  | "expired";

type Blocker = "no_location" | "no_review_link" | "no_agent" | "no_phone" | null;

interface ReviewRow {
  id: string;
  client_first_name: string | null;
  client_last_name: string | null;
  closing_date: string;
  lead_source: string | null;
  agent_name: string | null;
  location_name: string | null;
  asked_at: string | null;
  answer: "yes" | "no" | null;
  answered_at: string | null;
  salesforce_synced_at: string | null;
  salesforce_sync_error: string | null;
  request_sent_at: string | null;
  last_error: string | null;
  stage: Stage;
  blocker: Blocker;
  follow_ups: { auto: number; manual: number; lastAt: string | null; lastKind: "auto" | "manual" | null };
  can_follow_up: boolean;
}

interface ReviewLocation {
  id: string;
  name: string;
  review_link: string | null;
}

interface Reputation {
  location_id: string;
  rating: number | null;
  review_count: number;
  checked_on: string;
  gained_30d: number | null;
}

/**
 * A location's colour, the one its site carries everywhere else in the Hub
 * ("Life At Lakewood" is lifeatlakewood.com's purple).
 */
function locationColors(name: string | null | undefined): SiteColors | null {
  return name ? siteColors(`${name.toLowerCase().replace(/[^a-z]/g, "")}.com`) : null;
}

/** Five stars, filled to the rating. */
function Stars({ rating, color }: { rating: number; color: string }) {
  const width = `${Math.max(0, Math.min(5, rating)) * 20}%`;
  return (
    <span
      aria-label={`${rating} out of 5`}
      style={{ position: "relative", display: "inline-block", fontSize: 18, lineHeight: 1, letterSpacing: 2 }}
    >
      <span style={{ color: "var(--border)" }}>★★★★★</span>
      <span style={{ position: "absolute", left: 0, top: 0, width, overflow: "hidden", whiteSpace: "nowrap", color }}>
        ★★★★★
      </span>
    </span>
  );
}

interface ReviewData {
  today: string;
  settings: {
    reviews_enabled: boolean;
    review_instructions_text: string | null;
    review_client_text: string | null;
    review_phone_text: string | null;
    review_skip_owners: string[];
  };
  defaults: { instructions: string; client: string; phone: string };
  locations: ReviewLocation[];
  reputation: Reputation[];
  google_connected: boolean;
  requests: ReviewRow[];
}

const FILTERS = [
  { key: "upcoming", label: "Upcoming closings" },
  { key: "waiting", label: "Waiting on the agent" },
  { key: "yes", label: "Answered yes" },
  { key: "no", label: "Answered no" },
  { key: "all", label: "Everything" },
] as const;

type FilterKey = (typeof FILTERS)[number]["key"];

function shortDate(date: string): string {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });
}

function shortDateET(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
  });
}

function askDate(closing: string): string {
  const [y, m, d] = closing.split("-").map(Number);
  return shortDate(new Date(Date.UTC(y, m - 1, d - 3)).toISOString());
}

function name(row: ReviewRow): string {
  return `${row.client_first_name ?? ""} ${row.client_last_name ?? ""}`.trim() || "Unnamed client";
}

function blockerText(row: ReviewRow): string {
  switch (row.blocker) {
    case "no_location":
      return `Lead source "${row.lead_source ?? ""}" doesn't match a location`;
    case "no_review_link":
      return `${row.location_name} has no review link yet`;
    case "no_agent":
      return `${row.agent_name ?? "The owner"} isn't an active agent in the Hub`;
    case "no_phone":
      return `${row.agent_name ?? "The agent"} has no mobile number`;
    default:
      return "";
  }
}

/** "2 follow-ups, last Dec 5 (by hand)", or nothing when there were none. */
function followUpText(row: ReviewRow): string {
  const f = row.follow_ups;
  const total = f.auto + f.manual;
  if (total === 0 || !f.lastAt) return "";
  return `${total} follow-up${total === 1 ? "" : "s"}, last ${shortDateET(f.lastAt)}${
    f.lastKind === "manual" ? " (by hand)" : ""
  }`;
}

function StageBadge({ row }: { row: ReviewRow }) {
  switch (row.stage) {
    case "blocked":
      return <span className="badge badge-warning">Skipped</span>;
    case "dropped":
      return <span className="badge badge-muted">Off the Salesforce report</span>;
    case "scheduled":
      return <span className="badge badge-muted">Asking {askDate(row.closing_date)}</span>;
    case "waiting":
      return (
        <span className="badge badge-info">
          Asked {row.asked_at ? shortDateET(row.asked_at) : ""}, no answer yet
        </span>
      );
    case "no":
      return <span className="badge badge-muted">No</span>;
    case "yes_before_closing":
      return <span className="badge badge-success">Yes</span>;
    case "yes_text_due":
      return <span className="badge badge-success">Yes, text going out</span>;
    case "sent":
      return <span className="badge badge-success">Yes, review text sent</span>;
    case "expired":
      return <span className="badge badge-muted">Never answered</span>;
  }
}

export default function ReviewsPage() {
  const [data, setData] = useState<ReviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>("upcoming");
  const [links, setLinks] = useState<Record<string, string>>({});
  const [instructions, setInstructions] = useState("");
  const [clientText, setClientText] = useState("");
  const [phoneText, setPhoneText] = useState("");
  const [skipOwners, setSkipOwners] = useState("");
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch("/api/internal/reviews")
      .then((r) => r.json())
      .then((d) => {
        if (d.error) {
          setError(d.error);
          return;
        }
        setError(null);
        setData(d);
        setLinks(Object.fromEntries(d.locations.map((l: ReviewLocation) => [l.id, l.review_link ?? ""])));
        setInstructions(d.settings.review_instructions_text ?? d.defaults.instructions);
        setClientText(d.settings.review_client_text ?? d.defaults.client);
        setPhoneText(d.settings.review_phone_text ?? d.defaults.phone);
        setSkipOwners((d.settings.review_skip_owners ?? []).join("\n"));
      })
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // An answer the character just celebrated shows up in the tables too.
  useEffect(
    () =>
      onLeadEvent((event) => {
        if (event.type === "review_yes" || event.type === "review_no") load();
      }),
    [load]
  );

  async function checkGoogle() {
    setSaving("google");
    try {
      const res = await fetch("/api/internal/reviews/reputation", { method: "POST" });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error ?? "Google check failed");
      const problems = (out.results ?? []).filter(
        (r: { outcome: string }) => r.outcome === "failed" || r.outcome === "not_found"
      );
      if (problems.length > 0) {
        alert(
          problems
            .map((r: { location: string; detail?: string }) => `${r.location}: ${r.detail ?? "not found"}`)
            .join("\n")
        );
      }
      load();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Google check failed");
    } finally {
      setSaving(null);
    }
  }

  async function followUp(row: ReviewRow) {
    if (!confirm(`Text ${row.agent_name ?? "the agent"} the 5-star question for ${name(row)} again now?`)) {
      return;
    }
    setSaving(`follow-${row.id}`);
    try {
      const res = await fetch(`/api/internal/reviews/${row.id}/follow-up`, { method: "POST" });
      if (!res.ok) throw new Error((await res.json()).error ?? "Follow-up failed");
      load();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Follow-up failed");
    } finally {
      setSaving(null);
    }
  }

  async function patch(url: string, body: unknown, key: string) {
    setSaving(key);
    try {
      const res = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Save failed");
      load();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(null);
    }
  }

  const requests = useMemo(() => data?.requests ?? [], [data]);
  const today = data?.today ?? "";

  const attention = useMemo(
    () =>
      requests.filter(
        (r) =>
          (r.stage === "blocked" && r.closing_date >= today) ||
          (r.answer && !r.salesforce_synced_at) ||
          (r.last_error && !r.request_sent_at && r.closing_date >= today)
      ),
    [requests, today]
  );

  const shown = useMemo(() => {
    switch (filter) {
      case "upcoming":
        return requests.filter((r) => r.closing_date >= today).reverse();
      case "waiting":
        return requests.filter((r) => r.stage === "waiting");
      case "yes":
        return requests.filter((r) => r.answer === "yes");
      case "no":
        return requests.filter((r) => r.answer === "no");
      default:
        return requests;
    }
  }, [requests, filter, today]);

  const byAgent = useMemo(() => {
    const tally = new Map<
      string,
      { asked: number; yes: number; no: number; silent: number; followUps: number }
    >();
    for (const r of requests) {
      if (!r.asked_at) continue;
      const key = r.agent_name ?? "Unknown";
      const t = tally.get(key) ?? { asked: 0, yes: 0, no: 0, silent: 0, followUps: 0 };
      t.asked++;
      t.followUps += r.follow_ups.auto + r.follow_ups.manual;
      if (r.answer === "yes") t.yes++;
      else if (r.answer === "no") t.no++;
      else if (r.closing_date < today) t.silent++;
      tally.set(key, t);
    }
    return [...tally.entries()].sort((a, b) => b[1].asked - a[1].asked);
  }, [requests, today]);

  if (error && !data) {
    return (
      <>
        <div className="page-header">
          <h2>Reviews</h2>
        </div>
        <div className="card">
          <div className="empty-state">
            <h3>Error</h3>
            <p>{error}</p>
          </div>
        </div>
      </>
    );
  }

  if (!data) {
    return (
      <div className="page-header">
        <h2>Reviews</h2>
        <p>Loading...</p>
      </div>
    );
  }

  const enabled = data.settings.reviews_enabled;
  const asked = requests.filter((r) => r.asked_at);
  const count = (answer: "yes" | "no") => requests.filter((r) => r.answer === answer).length;

  return (
    <>
      <div className="page-header">
        <h2>Reviews</h2>
        <p>
          Three days before a closing, the agent is texted a Yes link and a No link asking whether the
          client had a 5-star experience, and followed up with once a day (three times at most)
          until they answer. On a yes, the client gets the review email, and the day after closing
          the agent is texted a message to copy and paste to them.
        </p>
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-header" style={{ marginBottom: 0 }}>
          <div>
            <h3>
              <span className={`status-dot ${enabled ? "active" : "inactive"}`} />
              Review texts are {enabled ? "on" : "off"}
            </h3>
            <p className="text-muted text-sm" style={{ marginTop: 4 }}>
              {enabled
                ? "Agents are being texted between 9am and 7pm Eastern."
                : "Closings are still collected below, but no agent is texted until this is turned on."}
            </p>
          </div>
          <button
            className={`btn ${enabled ? "btn-secondary" : "btn-primary"}`}
            disabled={saving === "switch"}
            onClick={() => {
              if (
                enabled ||
                confirm("Turn review texts on? Agents with a closing in the next three days will be texted at the next hourly run.")
              ) {
                patch("/api/internal/reviews", { reviews_enabled: !enabled }, "switch");
              }
            }}
          >
            {enabled ? "Turn off" : "Turn on"}
          </button>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-header">
          <h3>Online reputation</h3>
          {data.google_connected && (
            <button className="btn btn-secondary btn-sm" disabled={saving === "google"} onClick={checkGoogle}>
              {saving === "google" ? "Checking..." : "Check Google now"}
            </button>
          )}
        </div>
        {!data.google_connected && (
          <p className="text-muted text-sm" style={{ marginBottom: 14 }}>
            Google isn&apos;t connected yet, so there are no ratings to show. It needs a Google
            Places API key saved in Vercel as GOOGLE_PLACES_API_KEY.
          </p>
        )}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12 }}>
          {data.locations.map((loc) => {
            const colors = locationColors(loc.name);
            const rep = data.reputation.find((r) => r.location_id === loc.id);
            return (
              <div
                key={loc.id}
                style={{
                  background: colors?.tint ?? "var(--bg-input)",
                  border: "1px solid var(--border)",
                  borderLeft: `3px solid ${colors?.accent ?? "var(--border)"}`,
                  borderRadius: "var(--radius)",
                  padding: 14,
                }}
              >
                <div style={{ fontWeight: 600, color: colors?.solid ?? "var(--text-heading)", marginBottom: 2 }}>
                  {loc.name}
                </div>
                <div className="text-muted text-sm" style={{ marginBottom: 10 }}>
                  Google
                </div>
                {!loc.review_link ? (
                  <div className="text-muted text-sm">No Google profile yet</div>
                ) : !rep ? (
                  <div className="text-muted text-sm">
                    {data.google_connected ? "Not checked yet" : "Waiting on Google"}
                  </div>
                ) : (
                  <>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                      <span style={{ fontSize: 28, fontWeight: 700, color: "var(--text-heading)" }}>
                        {rep.rating === null ? "–" : rep.rating.toFixed(1)}
                      </span>
                      {rep.rating !== null && <Stars rating={rep.rating} color={colors?.solid ?? "var(--warning)"} />}
                    </div>
                    <div style={{ marginTop: 6 }}>
                      {rep.review_count.toLocaleString()} review{rep.review_count === 1 ? "" : "s"}
                    </div>
                    <div className="text-muted text-sm" style={{ marginTop: 4 }}>
                      {rep.gained_30d === null
                        ? "Tracking since " + shortDate(rep.checked_on)
                        : `${rep.gained_30d >= 0 ? "+" : ""}${rep.gained_30d} in the last 30 days`}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">Upcoming closings</div>
          <div className="stat-value">{requests.filter((r) => r.closing_date >= today).length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Waiting on the agent</div>
          <div className="stat-value">{requests.filter((r) => r.stage === "waiting").length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Answered yes</div>
          <div className="stat-value">{count("yes")}</div>
          <div className="stat-sub">of {asked.length} asked, last 6 months</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Answered no</div>
          <div className="stat-value">{count("no")}</div>
          <div className="stat-sub">of {asked.length} asked, last 6 months</div>
        </div>
      </div>

      {attention.length > 0 && (
        <div className="card" style={{ marginBottom: 20 }}>
          <div className="card-header">
            <h3>Needs attention ({attention.length})</h3>
          </div>
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Closing</th>
                  <th>Client</th>
                  <th>Agent</th>
                  <th>What&apos;s wrong</th>
                </tr>
              </thead>
              <tbody>
                {attention.map((r) => (
                  <tr key={r.id}>
                    <td>{shortDate(r.closing_date)}</td>
                    <td style={{ fontWeight: 600 }}>{name(r)}</td>
                    <td>{r.agent_name ?? "Unknown"}</td>
                    <td>
                      {r.stage === "blocked"
                        ? `${blockerText(r)}, so no one was asked.`
                        : r.answer && !r.salesforce_synced_at
                          ? `The ${r.answer} hasn't reached Salesforce${r.answer === "yes" ? ", so the review email won't send" : ""} (${r.salesforce_sync_error ?? "still trying"}).`
                          : `A text failed to send: ${r.last_error}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-header">
          <h3>Closings</h3>
          <select
            className="form-input"
            style={{ width: "auto" }}
            value={filter}
            onChange={(e) => setFilter(e.target.value as FilterKey)}
          >
            {FILTERS.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
        {shown.length === 0 ? (
          <div className="empty-state">
            <h3>Nothing here</h3>
            <p>
              {requests.length === 0
                ? "No closings have come in from Salesforce yet."
                : "No closings match this view."}
            </p>
          </div>
        ) : (
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Closing</th>
                  <th>Client</th>
                  <th>Agent</th>
                  <th>Location</th>
                  <th>5-star question</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr
                    key={r.id}
                    style={{
                      background: locationColors(r.location_name)?.tint,
                      boxShadow: `inset 3px 0 0 ${locationColors(r.location_name)?.accent ?? "transparent"}`,
                    }}
                  >
                    <td>{shortDate(r.closing_date)}</td>
                    <td style={{ fontWeight: 600 }}>{name(r)}</td>
                    <td>{r.agent_name ?? "Unknown"}</td>
                    <td style={{ color: locationColors(r.location_name)?.solid }}>
                      {r.location_name ?? <span className="text-muted">{r.lead_source}</span>}
                    </td>
                    <td>
                      <StageBadge row={r} />
                      {r.stage === "blocked" && (
                        <div className="text-muted text-sm" style={{ marginTop: 4 }}>
                          {blockerText(r)}
                        </div>
                      )}
                      {r.answered_at && (
                        <span className="text-muted text-sm" style={{ marginLeft: 8 }}>
                          answered {shortDateET(r.answered_at)}
                        </span>
                      )}
                      {followUpText(r) && (
                        <div className="text-muted text-sm" style={{ marginTop: 4 }}>
                          {followUpText(r)}
                        </div>
                      )}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {r.can_follow_up && (
                        <button
                          className="btn btn-secondary btn-sm"
                          disabled={saving === `follow-${r.id}`}
                          onClick={() => followUp(r)}
                        >
                          {saving === `follow-${r.id}` ? "Sending..." : "Follow up"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {byAgent.length > 0 && (
        <div className="card" style={{ marginBottom: 20 }}>
          <div className="card-header">
            <h3>How agents answer (last 6 months)</h3>
          </div>
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Asked</th>
                  <th>Yes</th>
                  <th>No</th>
                  <th>Never answered</th>
                  <th>Follow-ups sent</th>
                </tr>
              </thead>
              <tbody>
                {byAgent.map(([agent, t]) => (
                  <tr key={agent}>
                    <td style={{ fontWeight: 600 }}>{agent}</td>
                    <td>{t.asked}</td>
                    <td>{t.yes}</td>
                    <td>{t.no}</td>
                    <td>{t.silent}</td>
                    <td>{t.followUps}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-header">
          <h3>Review link for each location</h3>
        </div>
        <p className="text-muted text-sm" style={{ marginBottom: 14 }}>
          A location without a link is skipped: its agents aren&apos;t asked and its closings show
          under Needs attention.
        </p>
        {data.locations.map((loc) => {
          const changed = (links[loc.id] ?? "").trim() !== (loc.review_link ?? "");
          return (
            <div key={loc.id} className="form-group">
              <label style={{ color: locationColors(loc.name)?.solid }}>{loc.name}</label>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  className="form-input"
                  value={links[loc.id] ?? ""}
                  placeholder="No review link yet"
                  onChange={(e) => setLinks({ ...links, [loc.id]: e.target.value })}
                />
                <button
                  className="btn btn-primary"
                  disabled={!changed || saving === loc.id}
                  onClick={() =>
                    patch(
                      "/api/internal/locations",
                      { id: loc.id, review_link: (links[loc.id] ?? "").trim() || null },
                      loc.id
                    )
                  }
                >
                  {saving === loc.id ? "Saving..." : "Save"}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-header">
          <h3>Owners to skip</h3>
        </div>
        <p className="text-muted text-sm" style={{ marginBottom: 14 }}>
          People who own closings in Salesforce but should never be texted about a review. One
          name per line, written as Salesforce shows the Account Owner. Their closings are left
          out from the next daily report on.
        </p>
        <div className="form-group">
          <textarea
            className="form-input"
            style={{ fontFamily: "inherit", lineHeight: 1.5 }}
            rows={3}
            value={skipOwners}
            onChange={(e) => setSkipOwners(e.target.value)}
          />
        </div>
        <button
          className="btn btn-primary"
          disabled={
            saving === "skip" ||
            skipOwners.trim() === (data.settings.review_skip_owners ?? []).join("\n")
          }
          onClick={() =>
            patch("/api/internal/reviews", { review_skip_owners: skipOwners.split("\n") }, "skip")
          }
        >
          {saving === "skip" ? "Saving..." : "Save"}
        </button>
      </div>

      <div className="card">
        <div className="card-header">
          <h3>The three texts an agent gets the day after closing</h3>
        </div>
        <p className="text-muted text-sm" style={{ marginBottom: 14 }}>
          These fill in on their own: {"{client_first}"}, {"{client_name}"}, {"{client_phone}"}, {"{agent_first}"},{" "}
          {"{location}"}, {"{review_link}"}.
        </p>
        <div className="form-group">
          <label>1. Instructions for the agent</label>
          <textarea
            className="form-input"
            style={{ fontFamily: "inherit", lineHeight: 1.5 }}
            rows={4}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </div>
        <div className="form-group">
          <label>2. The message they copy and paste to the client</label>
          <textarea
            className="form-input"
            style={{ fontFamily: "inherit", lineHeight: 1.5 }}
            rows={7}
            value={clientText}
            onChange={(e) => setClientText(e.target.value)}
          />
          {!clientText.includes("{review_link}") && (
            <p style={{ color: "var(--warning)", marginTop: 6 }} className="text-sm">
              This message has no {"{review_link}"}, so the client won&apos;t get a link.
            </p>
          )}
        </div>
        <div className="form-group">
          <label>3. The client&apos;s phone number (skipped when Salesforce has none)</label>
          <textarea
            className="form-input"
            style={{ fontFamily: "inherit", lineHeight: 1.5 }}
            rows={3}
            value={phoneText}
            onChange={(e) => setPhoneText(e.target.value)}
          />
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            className="btn btn-primary"
            disabled={saving === "texts"}
            onClick={() =>
              patch(
                "/api/internal/reviews",
                {
                  review_instructions_text:
                    instructions === data.defaults.instructions ? null : instructions,
                  review_client_text: clientText === data.defaults.client ? null : clientText,
                  review_phone_text: phoneText === data.defaults.phone ? null : phoneText,
                },
                "texts"
              )
            }
          >
            {saving === "texts" ? "Saving..." : "Save texts"}
          </button>
          <button
            className="btn btn-secondary"
            onClick={() => {
              setInstructions(data.defaults.instructions);
              setClientText(data.defaults.client);
              setPhoneText(data.defaults.phone);
            }}
          >
            Reset to the standard wording
          </button>
        </div>
      </div>
    </>
  );
}
