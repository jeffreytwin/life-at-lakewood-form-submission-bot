"use client";

/**
 * The War Room's lower bands (Jeff, 2026-12-15): the month-by-month chart
 * under Mission Status, what each site spent and brought in, what each
 * salesperson booked, where the money went, and how fresh each source is.
 * They follow the period picked in Mission Status; the arithmetic is in
 * lib/war-room/bands.ts.
 */

import { useEffect, useMemo, useState } from "react";
import {
  OTHER_SOURCES,
  personKey,
  sumExpenses,
  sumSetAside,
  SET_ASIDE_LABELS,
  type SetAsideMonth,
  sumPeople,
  sumSites,
  type ExpenseMonth,
  type FeedFreshness,
  type PersonMonth,
  type SiteMonth,
  type SiteTotals,
} from "@/lib/war-room/bands";
import { EXPENSE_LABELS, monthLabel } from "@/lib/war-room/metrics";
import type { MonthMetrics } from "@/lib/war-room/sample-metrics";
import { siteColors } from "../listings/format";
import { money } from "./cards";
import { BreakdownIcon, SignalIcon } from "./icons";

const NUM: React.CSSProperties = { textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };

const count = (n: number) => n.toLocaleString("en-US");
/** "$42" or "$1,204": a cost per join or per hand raise. */
const each = (n: number | null) => (n === null ? "—" : `$${Math.round(n).toLocaleString("en-US")}`);
const dash = (n: number, shown: string) => (n === 0 ? "—" : shown);

/** "Dec 15, 12:51 PM" in Eastern time. */
const asOf = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

/** A site's color across the hub, by its domain (as the Overview's site cards do it). */
const siteColor = (name: string) => siteColors(`${name.toLowerCase().replace(/[^a-z]/g, "")}.com`)?.solid ?? null;

// ============================================================
// MONTH BY MONTH: BOOKED, RECEIVED, SPENT
// ============================================================

// Three series, checked for the hub's dark cards (dataviz validator: color-blind
// separation, contrast on #1a1d27). Each series keeps its color wherever it shows.
const SERIES = [
  { key: "booked", label: "Booked (post-split)", color: "#338ced" },
  { key: "received", label: "Income received", color: "#00b894" },
  { key: "spent", label: "Spent", color: "#e76624" },
] as const;

/** A round number at or above `n` for the top of the axis: 150,000 for 142,939. */
function axisTop(n: number): number {
  if (n <= 0) return 1;
  const step = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * step >= n) return m * step;
  return 10 * step;
}

export function MoneyChart({ months }: { months: MonthMetrics[] }) {
  const [hover, setHover] = useState<string | null>(null);
  const hasReceived = months.some((m) => m.realizedIncome !== undefined);
  const data = months.map((m) => {
    const spent = m.adSpend + m.otherExpenses;
    return {
      month: m.month,
      booked: m.postSplit,
      received: m.realizedIncome ?? 0,
      spent,
      estimated: Math.min(spent, Math.max(0, m.projectedExpenses ?? 0)),
    };
  });
  if (data.length === 0) return null;
  const series = SERIES.filter((s) => s.key !== "received" || hasReceived);
  const top = axisTop(Math.max(...data.flatMap((d) => [d.booked, d.received, d.spent])));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * top);
  const shown = data.find((d) => d.month === hover) ?? null;
  const anyEstimate = data.some((d) => d.estimated > 0);
  const height = 170;

  return (
    <div className="wr-chart" aria-label="Booked, received and spent, month by month">
      <div className="wr-chart-top">
        <div className="wr-chart-legend">
          {series.map((s) => (
            <span key={s.key}>
              <i style={{ background: s.color }} aria-hidden="true" />
              {s.label}
            </span>
          ))}
          {anyEstimate && (
            <span>
              <i className="wr-chart-hatch" style={{ color: SERIES[2].color }} aria-hidden="true" />
              Estimated
            </span>
          )}
        </div>
        {/* What the bars under the pointer stand for, in the page's own text color. */}
        <div className="wr-chart-readout" aria-live="polite">
          {shown
            ? `${monthLabel(shown.month)}: booked ${money(shown.booked)}${hasReceived ? `, received ${money(shown.received)}` : ""}, spent ${money(shown.spent)}${shown.estimated > 0 ? ` (${money(shown.estimated)} estimated)` : ""}`
            : "Point at a month for its numbers"}
        </div>
      </div>
      <div className="wr-chart-plot" style={{ height }}>
        {ticks.map((t) => (
          <div key={t} className="wr-chart-tick" style={{ bottom: `${(t / top) * 100}%` }}>
            <span>{money(t)}</span>
          </div>
        ))}
        <div className="wr-chart-months">
          {data.map((d) => (
            <div
              key={d.month}
              className={`wr-chart-month${hover === d.month ? " wr-chart-month-on" : ""}`}
              onMouseEnter={() => setHover(d.month)}
              onMouseLeave={() => setHover((h) => (h === d.month ? null : h))}
              onFocus={() => setHover(d.month)}
              onBlur={() => setHover((h) => (h === d.month ? null : h))}
              tabIndex={0}
              aria-label={`${monthLabel(d.month)}: booked ${money(d.booked)}${hasReceived ? `, received ${money(d.received)}` : ""}, spent ${money(d.spent)}`}
            >
              <div className="wr-chart-bars">
                {series.map((s) => {
                  const value = d[s.key];
                  const estimated = s.key === "spent" ? d.estimated : 0;
                  return (
                    <div key={s.key} className="wr-chart-bar" style={{ height: `${Math.max(0, (value / top) * 100)}%` }}>
                      {estimated > 0 && value > 0 && (
                        <i className="wr-chart-hatch" style={{ color: s.color, height: `${(estimated / value) * 100}%` }} />
                      )}
                      <i style={{ background: s.color, flex: 1 }} />
                    </div>
                  );
                })}
              </div>
              <span className="wr-chart-label">{monthLabel(d.month).slice(0, 3)}</span>
            </div>
          ))}
        </div>
      </div>
      <details className="wr-chart-table">
        <summary>Show these months as a table</summary>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Month</th>
                <th style={NUM}>Booked (post-split)</th>
                {hasReceived && <th style={NUM}>Income received</th>}
                <th style={NUM}>Spent</th>
                {anyEstimate && <th style={NUM}>Of which estimated</th>}
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.month}>
                  <td>{monthLabel(d.month)}</td>
                  <td style={NUM}>{money(d.booked)}</td>
                  {hasReceived && <td style={NUM}>{money(d.received)}</td>}
                  <td style={NUM}>{money(d.spent)}</td>
                  {anyEstimate && <td style={NUM}>{dash(d.estimated, money(d.estimated))}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

// ============================================================
// SITES
// ============================================================

export function SitesBand({
  rows,
  months,
  order,
  periodLabel,
  loading,
}: {
  rows: SiteMonth[] | null;
  /** The period's months */
  months: string[];
  order: readonly string[];
  periodLabel: string;
  loading: boolean;
}) {
  const { sites, total } = useMemo(() => sumSites(rows ?? [], months, order), [rows, months, order]);
  const line = (s: SiteTotals, isTotal = false) => {
    const color = isTotal || s.site === OTHER_SOURCES ? null : siteColor(s.site);
    return (
      <tr key={s.site} style={isTotal ? { fontWeight: 600, color: "var(--text-heading)" } : undefined}>
        <td style={{ whiteSpace: "nowrap" }}>
          {!isTotal && (
            <span
              aria-hidden="true"
              style={{
                display: "inline-block",
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: color ?? "var(--text-muted)",
                marginRight: 8,
                verticalAlign: "middle",
              }}
            />
          )}
          <span style={{ color: color ?? undefined, fontWeight: isTotal ? 600 : 500 }}>{s.site}</span>
        </td>
        <td style={NUM}>{dash(s.adSpend, money(s.adSpend))}</td>
        <td style={NUM}>{dash(s.joins, count(s.joins))}</td>
        <td style={NUM}>{each(s.costPerJoin)}</td>
        <td style={NUM}>{dash(s.handRaises, count(s.handRaises))}</td>
        <td style={NUM}>{each(s.costPerHandRaise)}</td>
        <td style={NUM}>{dash(s.contracts, count(s.contracts))}</td>
        <td style={NUM}>{dash(s.postSplit, money(s.postSplit))}</td>
        <td style={NUM}>{s.roas === null ? "—" : `${s.roas.toFixed(1)}x`}</td>
      </tr>
    );
  };
  return (
    <section className="card wr-card">
      <div className="wr-card-head">
        <span className="wr-card-icon">
          <BreakdownIcon />
        </span>
        <h3>Sites</h3>
        <span className="wr-band-period">{periodLabel}</span>
      </div>
      {loading ? (
        <div className="wr-empty">Loading…</div>
      ) : (
        <>
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Site</th>
                  <th style={NUM} title="Google, Meta and Microsoft ads together">
                    Ad Spend
                  </th>
                  <th style={NUM} title="New members: each person counted once, on the day they first joined">
                    Site Joins
                  </th>
                  <th style={NUM}>Cost / Join</th>
                  <th style={NUM} title="Positive hand raises">
                    Hand Raises
                  </th>
                  <th style={NUM}>Cost / Hand Raise</th>
                  <th style={NUM} title="Contracts booked from the site">
                    Contracts
                  </th>
                  <th style={NUM}>Post-Split</th>
                  <th style={NUM} title="Pre-split revenue ÷ ad spend">
                    ROAS
                  </th>
                </tr>
              </thead>
              <tbody>
                {sites.map((s) => line(s))}
                {line(total, true)}
              </tbody>
            </table>
          </div>
          <p className="wr-status-foot">
            Ad spend is Google, Meta and Microsoft ads together, as each platform reports it. Site joins are new members
            only. ROAS is pre-split revenue ÷ ad spend. A contract counts for the site its client came from.
          </p>
        </>
      )}
    </section>
  );
}

// ============================================================
// PEOPLE
// ============================================================

interface AgentHandRaises {
  agentName: string;
  leadCount: number;
}
interface AgentResponse {
  agentName: string;
  avgMinutes: number;
  responseCount: number;
}

/** "54s", "1m 12s", "2h 5m". */
function duration(minutes: number): string {
  const seconds = Math.round(minutes * 60);
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return seconds % 60 === 0 ? `${m}m` : `${m}m ${seconds % 60}s`;
  return m % 60 === 0 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function PeopleBand({
  rows,
  months,
  periodLabel,
  loading,
}: {
  rows: PersonMonth[] | null;
  months: string[];
  periodLabel: string;
  loading: boolean;
}) {
  // Hand raises this month and response times come from the Overview's own
  // sources; either one missing just leaves its column blank.
  const [handRaises, setHandRaises] = useState<AgentHandRaises[]>([]);
  const [responses, setResponses] = useState<AgentResponse[]>([]);
  useEffect(() => {
    let live = true;
    fetch("/api/internal/lead-distribution")
      .then((r) => r.json())
      .then((d) => live && Array.isArray(d?.distribution) && setHandRaises(d.distribution))
      .catch(() => {});
    fetch("/api/internal/response-times?range=30d")
      .then((r) => r.json())
      .then((d) => live && Array.isArray(d?.agentStats) && setResponses(d.agentStats))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const people = useMemo(() => {
    const booked = sumPeople(rows ?? [], months);
    const raises = new Map(handRaises.map((h) => [personKey(h.agentName), h]));
    const times = new Map(responses.map((r) => [personKey(r.agentName), r]));
    const listed = new Set(booked.map((b) => personKey(b.name)));
    // Everyone who booked in the period, then anyone else who took hand raises this month.
    const others = handRaises
      .filter((h) => !listed.has(personKey(h.agentName)))
      .sort((a, b) => b.leadCount - a.leadCount)
      .map((h) => ({ name: h.agentName, contracts: 0, preSplit: 0, postSplit: 0 }));
    return [...booked, ...others].map((p) => ({
      ...p,
      handRaises: raises.get(personKey(p.name))?.leadCount ?? null,
      response: times.get(personKey(p.name)) ?? null,
    }));
  }, [rows, months, handRaises, responses]);

  return (
    <section className="card wr-card">
      <div className="wr-card-head">
        <span className="wr-card-icon">
          <BreakdownIcon />
        </span>
        <h3>People</h3>
        <span className="wr-band-period">{periodLabel}</span>
      </div>
      {loading ? (
        <div className="wr-empty">Loading…</div>
      ) : people.length === 0 ? (
        <div className="wr-empty">No contracts booked in this period yet.</div>
      ) : (
        <>
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Salesperson</th>
                  <th style={NUM} title="Contracts booked in the period">
                    Contracts
                  </th>
                  <th style={NUM}>Post-Split</th>
                  <th style={NUM} title="Hand raises received this month, from Salesforce">
                    Hand Raises
                  </th>
                  <th style={NUM} title="Average time to accept a form submission, last 30 days">
                    Response
                  </th>
                </tr>
              </thead>
              <tbody>
                {people.map((p) => (
                  <tr key={p.name}>
                    <td>{p.name}</td>
                    <td style={NUM}>{dash(p.contracts, count(p.contracts))}</td>
                    <td style={NUM}>{dash(p.postSplit, money(p.postSplit))}</td>
                    <td style={NUM}>{p.handRaises === null ? "—" : count(p.handRaises)}</td>
                    <td style={NUM}>{p.response && p.response.responseCount > 0 ? duration(p.response.avgMinutes) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="wr-status-foot">
            Contracts and post-split follow the period above. Hand raises are this month&apos;s, and response time is
            the last 30 days, whatever the period.
          </p>
        </>
      )}
    </section>
  );
}

// ============================================================
// WHERE THE MONEY GOES
// ============================================================

/** Whether the expenses have a period before to be held against: the set-aside rows compare only when they do. */
const compared0 = (previous: string[], rows: ExpenseMonth[] | null) => previous.length > 0 && (rows ?? []).some((r) => previous.includes(r.month));

export function ExpensesBand({
  rows,
  setAside,
  months,
  previous,
  periodLabel,
  partMonth,
  loading,
}: {
  rows: ExpenseMonth[] | null;
  /** Giving, taxes and distributions: shown apart, not counted as expenses */
  setAside: SetAsideMonth[] | null;
  months: string[];
  /** The period it is held against; empty: nothing to compare */
  previous: string[];
  periodLabel: string;
  /** The period ends in a month still in progress, so "before" was a full one */
  partMonth: boolean;
  loading: boolean;
}) {
  const totals = useMemo(() => sumExpenses(rows ?? [], months, previous), [rows, months, previous]);
  const aside = useMemo(() => sumSetAside(setAside ?? [], months, compared0(previous, rows) ? previous : []), [setAside, months, previous, rows]);
  const asideSum = aside.reduce((s, t) => s + t.amount, 0);
  const largest = Math.max(0, ...totals.map((t) => t.amount));
  const sum = totals.reduce((s, t) => s + t.amount, 0);
  const before = totals.every((t) => t.previous === null) ? null : totals.reduce((s, t) => s + (t.previous ?? 0), 0);
  const compared = before !== null;
  const beforeLabel = previous.length === 0 ? "" : previous.length === 1 ? monthLabel(previous[0]) : "The quarter before";
  const change = (now: number, then: number | null) => {
    if (then === null) return "—";
    if (then === 0) return now === 0 ? "—" : "new";
    const delta = (now - then) / Math.abs(then);
    return `${delta >= 0 ? "+" : "−"}${Math.round(Math.abs(delta) * 100)}%`;
  };
  return (
    <section className="card wr-card">
      <div className="wr-card-head">
        <span className="wr-card-icon">
          <SignalIcon />
        </span>
        <h3>Where The Money Goes</h3>
        <span className="wr-band-period">{periodLabel}</span>
      </div>
      {loading ? (
        <div className="wr-empty">Loading…</div>
      ) : totals.length === 0 ? (
        <div className="wr-empty">No expenses for this period yet.</div>
      ) : (
        <>
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Category</th>
                  <th style={{ width: "30%" }} aria-hidden="true" />
                  <th style={NUM}>Spent</th>
                  {compared && <th style={NUM}>{beforeLabel}</th>}
                  {compared && <th style={NUM}>Change</th>}
                </tr>
              </thead>
              <tbody>
                {totals.map((t) => (
                  <tr key={t.category}>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {EXPENSE_LABELS[t.category]}
                      {t.estimated && (
                        <span className="wr-est" title="Part of this is an estimate while QuickBooks is behind">
                          est.
                        </span>
                      )}
                    </td>
                    <td aria-hidden="true">
                      <div className="wr-share">
                        <div style={{ width: `${largest > 0 ? Math.max(0, (t.amount / largest) * 100) : 0}%` }} />
                      </div>
                    </td>
                    <td style={NUM}>{money(t.amount)}</td>
                    {compared && <td style={NUM}>{t.previous === null ? "—" : money(t.previous)}</td>}
                    {compared && <td style={NUM}>{change(t.amount, t.previous)}</td>}
                  </tr>
                ))}
                <tr style={{ fontWeight: 600, color: "var(--text-heading)" }}>
                  <td>All expenses</td>
                  <td />
                  <td style={NUM}>{money(sum)}</td>
                  {compared && <td style={NUM}>{money(before ?? 0)}</td>}
                  {compared && <td style={NUM}>{change(sum, before)}</td>}
                </tr>
              </tbody>
              {aside.length > 0 && (
                <tbody className="wr-aside">
                  <tr>
                    <th colSpan={compared ? 5 : 3} scope="colgroup">
                      Not counted as expenses
                    </th>
                  </tr>
                  {aside.map((t) => (
                    <tr key={t.kind}>
                      <td style={{ whiteSpace: "nowrap" }}>{SET_ASIDE_LABELS[t.kind]}</td>
                      <td />
                      <td style={NUM}>{money(t.amount)}</td>
                      {compared && <td style={NUM}>{t.previous === null ? "—" : money(t.previous)}</td>}
                      {compared && <td style={NUM}>{change(t.amount, t.previous)}</td>}
                    </tr>
                  ))}
                  <tr style={{ fontWeight: 600, color: "var(--text-heading)" }}>
                    <td>All set aside</td>
                    <td />
                    <td style={NUM}>{money(asideSum)}</td>
                    {compared && <td style={NUM}>{money(aside.reduce((s, t) => s + (t.previous ?? 0), 0))}</td>}
                    {compared && <td style={NUM} />}
                  </tr>
                </tbody>
              )}
            </table>
          </div>
          <p className="wr-status-foot">
            From QuickBooks. Marketing is the ad platforms only; anything else filed under Advertising &amp;
            Marketing is sorted by who was paid. Payroll is leadership pay, which QuickBooks books as contractor
            payments and, for Lynn, as a monthly draw. Distributions, taxes and charitable giving are not costs of
            running the business, so they sit below the line and don&apos;t count toward expenses or profit.
            {compared && partMonth && " The month in progress is held against a full one, so it reads low until the month ends."}
          </p>
        </>
      )}
    </section>
  );
}

// ============================================================
// HOW FRESH EACH SOURCE IS
// ============================================================

export function FreshnessLine({ feeds }: { feeds: FeedFreshness[] | null }) {
  if (!feeds || feeds.length === 0) return null;
  return (
    <p className="wr-freshness">
      {feeds.map((f, i) => (
        <span key={f.label} className={f.error ? "wr-freshness-bad" : undefined} title={f.error ?? undefined}>
          {i > 0 && <span aria-hidden="true"> · </span>}
          {f.label}: {f.asOf ? asOf(f.asOf) : "not connected yet"}
          {f.error ? " (latest send failed)" : ""}
        </span>
      ))}
    </p>
  );
}
