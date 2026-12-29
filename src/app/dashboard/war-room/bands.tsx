"use client";

/**
 * The War Room's lower bands (Jeff, 2026-12-15): the month-by-month chart
 * under Mission Status, what each site spent and brought in, where the
 * money went, how each agent is doing, and how fresh each source is.
 * They follow the period picked in Mission Status; the arithmetic is in
 * lib/war-room/bands.ts.
 */

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import {
  OTHER_SOURCES,
  personKey,
  sumExpenses,
  sumSetAside,
  SET_ASIDE_LABELS,
  AGENT_GOAL_KINDS,
  agentPerformance,
  CLOSE_RATE_MARK,
  CLOSE_RATE_WELL_BELOW,
  closeRateStanding,
  contractGoalsTotal,
  goalSettingNames,
  locationPerformance,
  monthExpenses,
  sumPeople,
  type AgentGoal,
  type AgentGoalKind,
  type AgentRow,
  type AgentStanding,
  type SetAsideMonth,
  sumSites,
  type ExpenseMonth,
  type FeedFreshness,
  type LocationDeal,
  type LocationRow,
  type MonthContract,
  type PersonMonth,
  type PersonTotals,
  type SiteMonth,
  type SiteTotals,
} from "@/lib/war-room/bands";
import type { ExpenseItem } from "@/lib/war-room/expense-items";
import { agentObservations, closeRateMedians, insightFacts, type GeneratedInsight, type MedianRate } from "@/lib/war-room/insights";
import { EXPENSE_LABELS, expectedCloseDate, hasClosed, isClosedWon, monthLabel } from "@/lib/war-room/metrics";
import type { MonthMetrics } from "@/lib/war-room/sample-metrics";
import { siteColors } from "../listings/format";
import { againstLastGoal, money } from "./cards";
import { YearTabs, goalYears, readGoals, useYearDrafts } from "./goal-years";
import { BreakdownIcon, MegaphoneIcon, PinIcon, WalletIcon } from "./icons";
import { MoneyInput, dollarsTyped, formatDollars } from "./money-input";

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

// ============================================================
// SORTING A TABLE BY A COLUMN
// ============================================================

type SortDir = "asc" | "desc";
interface Sort<K extends string> {
  key: K;
  dir: SortDir;
}

/** A column heading sorts by it; again turns it round; a third time goes back to the table's own order. */
function useSort<K extends string>() {
  const [sort, setSort] = useState<Sort<K> | null>(null);
  const toggle = (key: K, first: SortDir) =>
    setSort((s) => (s?.key !== key ? { key, dir: first } : s.dir === first ? { key, dir: first === "asc" ? "desc" : "asc" } : null));
  return [sort, toggle] as const;
}

/** `rows` in the order picked; a row with nothing in that column (null) goes last either way. */
function inOrder<T, K extends string>(rows: T[], sort: Sort<K> | null, value: (row: T, key: K) => number | string | null): T[] {
  if (!sort) return rows;
  return [...rows].sort((a, b) => {
    const x = value(a, sort.key);
    const y = value(b, sort.key);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    const c = typeof x === "string" || typeof y === "string" ? String(x).localeCompare(String(y)) : x - y;
    return sort.dir === "asc" ? c : -c;
  });
}

function SortTh<K extends string>({
  k,
  sort,
  onSort,
  first = "desc",
  text = false,
  title,
  children,
}: {
  k: K;
  sort: Sort<K> | null;
  onSort: (key: K, first: SortDir) => void;
  /** Which way the first click sorts: biggest first, or for a cost or a time, smallest first */
  first?: SortDir;
  /** A column of names: left-aligned */
  text?: boolean;
  title?: string;
  children: React.ReactNode;
}) {
  const on = sort?.key === k;
  return (
    <th style={text ? undefined : NUM} title={title} aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className={`wr-sort${on ? " wr-sort-on" : ""}`} onClick={() => onSort(k, first)}>
        {children}
        <span className="wr-sort-mark" aria-hidden="true">
          {on ? (sort.dir === "asc" ? "▲" : "▼") : "↕"}
        </span>
      </button>
    </th>
  );
}

/** A site's color across the hub, by its domain (as the Overview's site cards do it). */
const siteColor = (name: string) => siteColors(`${name.toLowerCase().replace(/[^a-z]/g, "")}.com`)?.solid ?? null;

// ============================================================
// MONTH BY MONTH: BOOKED, RECEIVED, SPENT
// ============================================================

// Three series, checked for the hub's dark cards (dataviz validator: color-blind
// separation, contrast on #1a1d27). Each series keeps its color wherever it shows.
const SERIES = [
  { key: "booked", label: "Booked (post-split)", color: "#338ced" },
  // Realized income (Jeff, 2026-12-29): what the closings that have closed brought in.
  { key: "received", label: "Realized income", color: "#00b894" },
  { key: "spent", label: "Spent", color: "#e76624" },
] as const;

/** A round number at or above `n` for the top of the axis: 150,000 for 142,939. */
function axisTop(n: number): number {
  if (n <= 0) return 1;
  const step = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * step >= n) return m * step;
  return 10 * step;
}

/**
 * "Booked profit +$40K" in green, "Booked loss −$12K" in red: the words and
 * the sign say it as well as the color. `est` marks one that counts what is
 * still expected, as the tiles above the chart do.
 */
function Result({ label, amount, est = false }: { label: string; amount: number; est?: boolean }) {
  const tone = amount > 0 ? "wr-good" : amount < 0 ? "wr-bad" : "";
  return (
    <div className="wr-chart-tip-row">
      <span>
        {label} {amount < 0 ? "loss" : "profit"}
        {est && " · est."}
      </span>
      <b className={tone}>
        {amount > 0 ? "+" : ""}
        {money(amount)}
      </b>
    </div>
  );
}

/** A month's profit in green with a plus, or its loss in red with a minus; nothing for a month with no money either way. */
function ResultCell({ amount }: { amount: number }) {
  return (
    <td style={NUM} className={amount > 0 ? "wr-good" : amount < 0 ? "wr-bad" : undefined}>
      {amount === 0 ? "—" : `${amount > 0 ? "+" : ""}${money(amount)}`}
    </td>
  );
}

export function MoneyChart({
  months,
  expenses,
}: {
  months: MonthMetrics[];
  /** Spending by month and category, for the window a month opens; null while it is still being read */
  expenses?: ExpenseMonth[] | null;
}) {
  const [hover, setHover] = useState<string | null>(null);
  // The month opened up: its contracts and its expenses (Jeff, 2026-12-19).
  const [opened, setOpened] = useState<string | null>(null);
  const openedMonth = opened ? months.find((m) => m.month === opened) : undefined;
  // Months that haven't begun (next year's) have only what their closings are expected to bring in.
  const ahead = months.length > 0 && months.every((m) => m.upcoming);
  const anyExpected = months.some((m) => (m.expectedIncome ?? 0) > 0);
  const hasReceived = months.some((m) => m.realizedIncome !== undefined) || anyExpected;
  const data = months.map((m) => {
    const spent = m.adSpend + m.otherExpenses;
    return {
      month: m.month,
      booked: m.postSplit,
      // Post-split on the month's closings that have closed, as Salesforce has them: never QuickBooks' income (Jeff, 2026-12-29).
      received: m.realizedIncome ?? 0,
      // The part of it from closings past their date that Salesforce doesn't have as Closed - Won: counted as closed all the same.
      unmarked: Math.max(0, m.unmarkedIncome ?? 0),
      unmarkedClosings: m.unmarkedClosings ?? 0,
      spent,
      // The part of spent that is still expected: what QuickBooks is behind on, and the rest of the month in progress.
      estimated: Math.min(spent, Math.max(0, m.projectedExpenses ?? 0)),
      // On top of what has closed: the closings still to come (Jeff, 2026-12-21).
      expected: Math.max(0, m.expectedIncome ?? 0),
      expectedClosings: m.expectedClosings ?? 0,
      upcoming: m.upcoming === true,
    };
  });
  // Nothing to draw: no months, or months to come with no closing on the calendar.
  if (data.length === 0 || (ahead && !anyExpected)) return null;
  const series = SERIES.filter((s) => (ahead ? s.key === "received" : s.key !== "received" || hasReceived));
  const top = axisTop(Math.max(...data.flatMap((d) => [d.booked, d.received + d.expected, d.spent])));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * top);
  const anyEstimate = data.some((d) => d.estimated > 0);
  const anyUnmarked = !ahead && data.some((d) => d.unmarked > 0);
  const height = 170;

  return (
    <div className="wr-chart" aria-label={ahead ? "Income expected from the closings to come, month by month" : "Booked, income from closings and spent, month by month"}>
      <div className="wr-chart-top">
        <div className="wr-chart-legend">
          {!ahead &&
            series.map((s) => (
              <span key={s.key}>
                <i style={{ background: s.color }} aria-hidden="true" />
                {s.label}
              </span>
            ))}
          {anyExpected && (
            <span>
              <i className="wr-chart-hatch" style={{ color: SERIES[1].color }} aria-hidden="true" />
              Income still expected
            </span>
          )}
          {anyEstimate && (
            <span>
              <i className="wr-chart-hatch" style={{ color: SERIES[2].color }} aria-hidden="true" />
              Expenses estimated
            </span>
          )}
        </div>
        <div>{ahead ? "Point at a month for its number, click it for its closings" : "Point at a month for its numbers, click it for what is behind them"}</div>
      </div>
      <div className="wr-chart-plot" style={{ height }}>
        {ticks.map((t) => (
          <div key={t} className="wr-chart-tick" style={{ bottom: `${(t / top) * 100}%` }}>
            <span>{money(t)}</span>
          </div>
        ))}
        <div className="wr-chart-months">
          {data.map((d, i) => (
            <div
              key={d.month}
              className={`wr-chart-month${hover === d.month ? " wr-chart-month-on" : ""}`}
              onMouseEnter={() => setHover(d.month)}
              onMouseLeave={() => setHover((h) => (h === d.month ? null : h))}
              onFocus={() => setHover(d.month)}
              onBlur={() => setHover((h) => (h === d.month ? null : h))}
              onClick={() => setOpened(d.month)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                setOpened(d.month);
              }}
              role="button"
              tabIndex={0}
              aria-label={
                d.upcoming
                  ? d.expectedClosings === 0
                    ? `${monthLabel(d.month)}: no closings on the calendar yet`
                    : `${monthLabel(d.month)}: ${money(d.expected)} expected from ${count(d.expectedClosings)} ${d.expectedClosings === 1 ? "closing" : "closings"} to come. Open for the closings`
                  : `${monthLabel(d.month)}: booked ${money(d.booked)}${hasReceived ? `, income ${money(d.received + d.expected)}` : ""}${
                      d.expected > 0 ? ` of which ${money(d.expected)} still expected` : ""
                    }, expenses ${money(d.spent)}${d.estimated > 0 ? ` of which ${money(d.estimated)} estimated` : ""}. Open for its contracts and expenses`
              }
            >
              <div className="wr-chart-bars">
                {series.map((s) => {
                  // Hatched on top of the bar: the part of spending that is estimated, the income still expected.
                  const estimated = s.key === "spent" ? d.estimated : s.key === "received" ? d.expected : 0;
                  const value = d[s.key] + (s.key === "received" ? d.expected : 0);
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
              {hover === d.month && (
                // Beside the month, on whichever side has the room.
                <div className={`wr-chart-tip ${i < data.length / 2 ? "wr-chart-tip-after" : "wr-chart-tip-before"}`} role="tooltip">
                  <div className="wr-chart-tip-title">{monthLabel(d.month)}</div>
                  {d.upcoming ? (
                    <>
                      <div className="wr-chart-tip-row">
                        <span>
                          <i className="wr-chart-hatch" style={{ color: SERIES[1].color }} aria-hidden="true" />
                          Income expected
                        </span>
                        <b>{money(d.expected)}</b>
                      </div>
                      <div className="wr-chart-tip-row wr-chart-tip-sub">
                        <span>Closings on the calendar</span>
                        <b>{count(d.expectedClosings)}</b>
                      </div>
                    </>
                  ) : (
                    <>
                      {/* One line each for income and for expenses, what is expected or estimated counted in, and a note
                          under the results saying how much of each that is (Jeff, 2026-12-21: it reads easier). What the
                          spending is made of is a click away, so it isn't listed here. */}
                      {series.map((s) => (
                        <div key={s.key} className="wr-chart-tip-row">
                          <span>
                            <i style={{ background: s.color }} aria-hidden="true" />
                            {s.key === "received" ? "Realized income" : s.key === "spent" ? "Expenses" : s.label}
                          </span>
                          <b>{money(d[s.key] + (s.key === "received" ? d.expected : 0))}</b>
                        </div>
                      ))}
                      {/* Both follow from the lines above: booked less expenses, income less expenses. */}
                      <div className="wr-chart-tip-result">
                        <Result label="Booked" amount={d.booked - d.spent} est={d.estimated > 0} />
                        {hasReceived && <Result label="Realized" amount={d.received + d.expected - d.spent} est={d.estimated > 0 || d.expected > 0} />}
                      </div>
                      {(d.expected > 0 || d.unmarked > 0 || d.estimated > 0) && (
                        <p className="wr-chart-tip-note">
                          {d.expected > 0 && `Income includes ${money(d.expected)} still expected. `}
                          {d.unmarked > 0 &&
                            `Income counts ${money(d.unmarked)} from ${count(d.unmarkedClosings)} ${d.unmarkedClosings === 1 ? "closing" : "closings"} past ${d.unmarkedClosings === 1 ? "its" : "their"} date, not marked Closed - Won. `}
                          {d.estimated > 0 && `Expenses include ${money(d.estimated)} estimated.`}
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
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
                {!ahead && <th style={NUM}>Booked (post-split)</th>}
                {!ahead && hasReceived && (
                  <th style={NUM} title="Post-split on the month's closings, by Estimated Close Date in Salesforce: those that have closed, and those still to come">
                    Realized Income
                  </th>
                )}
                {ahead && <th style={NUM}>Closings to come</th>}
                {anyExpected && (
                  <th style={NUM} title="Post-split on the closings still to come: not received yet">
                    {ahead ? "Income expected" : "Of which expected"}
                  </th>
                )}
                {anyUnmarked && (
                  <th style={NUM} title="Post-split on closings whose date has gone by without being marked Closed - Won in Salesforce: counted as closed">
                    Of which not marked closed
                  </th>
                )}
                {!ahead && (
                  <th style={NUM} title="What QuickBooks has for the month, and what is estimated on top of it">
                    Expenses
                  </th>
                )}
                {anyEstimate && (
                  <th style={NUM} title="What QuickBooks looks behind on, and the rest of the month in progress">
                    Of which estimated
                  </th>
                )}
                {!ahead && (
                  <th style={NUM} title="Booked (post-split) less expenses">
                    Booked Profit / Loss
                  </th>
                )}
                {!ahead && hasReceived && (
                  <th style={NUM} title="Income less expenses">
                    Realized Profit / Loss
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.month}>
                  <td>
                    <button
                      type="button"
                      className="wr-line-open"
                      title={d.upcoming ? "See its closings" : "See its contracts and expenses"}
                      onClick={() => setOpened(d.month)}
                    >
                      {monthLabel(d.month)}
                    </button>
                  </td>
                  {!ahead && <td style={NUM}>{money(d.booked)}</td>}
                  {!ahead && hasReceived && <td style={NUM}>{money(d.received + d.expected)}</td>}
                  {ahead && <td style={NUM}>{dash(d.expectedClosings, count(d.expectedClosings))}</td>}
                  {anyExpected && <td style={NUM}>{dash(d.expected, money(d.expected))}</td>}
                  {anyUnmarked && <td style={NUM}>{dash(d.unmarked, money(d.unmarked))}</td>}
                  {!ahead && <td style={NUM}>{money(d.spent)}</td>}
                  {anyEstimate && <td style={NUM}>{dash(d.estimated, money(d.estimated))}</td>}
                  {!ahead && <ResultCell amount={d.booked - d.spent} />}
                  {!ahead && hasReceived && <ResultCell amount={d.received + d.expected - d.spent} />}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      {/* A month that hasn't begun has no contracts or expenses to open: its closings are what is behind it. */}
      {openedMonth &&
        (openedMonth.upcoming ? (
          <ExpectedClosings months={[openedMonth.month]} label={monthLabel(openedMonth.month)} onClose={() => setOpened(null)} />
        ) : (
          <MonthDetail month={openedMonth} expenses={expenses ?? null} onClose={() => setOpened(null)} />
        ))}
    </div>
  );
}

/** "Dec 23, 2026" from "2026-12-23". */
const fullDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Closings in a table, soonest first until a heading is clicked, with what they add up to for the business. */
function ClosingsTable({ closings }: { closings: MonthContract[] }) {
  type ClosingKey = "closing" | "client" | "agent" | "stage" | "dealSize" | "postSplit";
  const [sort, onSort] = useSort<ClosingKey>();
  const listed = inOrder(closings, sort, (c, key) => (key === "closing" ? expectedCloseDate(c) : c[key]));
  return (
    <div className="table-wrapper wr-month-table">
      <table>
        <thead>
          <tr>
            <SortTh k="closing" sort={sort} onSort={onSort} first="asc" text title="Estimated Close Date in Salesforce">
              Est. Closing
            </SortTh>
            <SortTh k="client" sort={sort} onSort={onSort} first="asc" text>
              Client
            </SortTh>
            <SortTh k="agent" sort={sort} onSort={onSort} first="asc" text>
              Agent
            </SortTh>
            <SortTh k="stage" sort={sort} onSort={onSort} first="asc" text>
              Stage
            </SortTh>
            <SortTh k="dealSize" sort={sort} onSort={onSort} title="The home's price: Offering Amount in Salesforce">
              Deal Size
            </SortTh>
            <SortTh k="postSplit" sort={sort} onSort={onSort} title="The business's share">
              Post-Split
            </SortTh>
          </tr>
        </thead>
        <tbody>
          {listed.map((c) => (
            <tr key={c.id}>
              <td style={{ whiteSpace: "nowrap" }}>{expectedCloseDate(c) ? fullDate(expectedCloseDate(c)!) : "—"}</td>
              <td>
                {c.client || <span className="text-muted">No name</span>}
                {c.opportunity && c.opportunity !== c.client && <div className="wr-month-sub">{c.opportunity}</div>}
              </td>
              <td>{c.agent || "—"}</td>
              <td>{c.stage || "—"}</td>
              <td style={NUM}>{c.dealSize === null ? "—" : money(c.dealSize)}</td>
              <td style={NUM}>{exact(c.postSplit)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={5}>
              {count(closings.length)} {closings.length === 1 ? "closing" : "closings"}
            </td>
            <td style={NUM}>{exact(closings.reduce((s, c) => s + c.postSplit, 0))}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/**
 * The closings behind the income a period still expects (Jeff,
 * 2026-12-21): every contract expected to close in `months` (by its
 * Estimated Close Date) that Salesforce doesn't have down as Closed - Won. The ones dated today or
 * later are what is expected. The ones whose date has gone by without
 * being marked Closed - Won are listed apart: they count as closed, and
 * as income (Jeff, 2026-12-29; metrics.ts, hasClosed). The ones Salesforce
 * has as Closed - Won are folded away under them. Read when the window
 * opens.
 */
export function ExpectedClosings({ months, label, onClose }: { months: string[]; label: string; onClose: () => void }) {
  const wanted = months.join(",");
  const [read, setRead] = useState<{ wanted: string; today: string; contracts: MonthContract[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    if (wanted === "") return;
    let live = true;
    fetch(`/api/internal/war-room/contracts?closing=${wanted}`)
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw new Error(data?.error ?? `HTTP ${r.status}`);
        if (live) setRead({ wanted, today: String(data.today ?? ""), contracts: Array.isArray(data.contracts) ? data.contracts : [] });
      })
      .catch((e) => live && setFailed(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [wanted]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const shown = wanted === "" ? { today: "", contracts: [] } : read?.wanted === wanted ? read : null;
  const dated = (shown?.contracts ?? []).filter((c) => expectedCloseDate(c) !== null);
  const today = shown?.today ?? "";
  const toCome = dated.filter((c) => !hasClosed(c, today));
  // Closed without Salesforce saying so, and closed as Salesforce has it.
  const unmarked = dated.filter((c) => hasClosed(c, today) && !isClosedWon(c.stage));
  const marked = dated.filter((c) => isClosedWon(c.stage));

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wr-month" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`Closings, ${label}`}>
        <div className="wr-entries-head">
          <h3>
            Closings
            <span>{label}</span>
          </h3>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
        {failed ? (
          <div className="wr-error">Couldn&apos;t load the closings: {failed}</div>
        ) : shown === null ? (
          <div className="wr-empty">Loading…</div>
        ) : (
          <>
            <h4 className="wr-month-part">
              Still to come
              <span>
                {count(toCome.length)} {toCome.length === 1 ? "closing" : "closings"}, the income still expected
              </span>
            </h4>
            {toCome.length === 0 ? (
              <div className="wr-empty">No closings on the calendar from today on.</div>
            ) : (
              <ClosingsTable closings={toCome} />
            )}
            <p className="wr-status-foot">
              The income expected is the post-split on these: contracts with an Estimated Close Date of today or later that Salesforce
              doesn&apos;t have as Closed - Won, as its Commission Check Schedule report counts them. It moves when an estimated date does, and a
              contract that falls through comes off it.
            </p>
            {unmarked.length > 0 && (
              <>
                <h4 className="wr-month-part">
                  Date gone by, not marked closed
                  <span>
                    {count(unmarked.length)} {unmarked.length === 1 ? "closing" : "closings"}, counted as closed
                  </span>
                </h4>
                <ClosingsTable closings={unmarked} />
                <p className="wr-status-foot">
                  Each of these has an Estimated Close Date before today and a stage other than Closed - Won. A closing past its date is taken
                  as closed, since stages aren&apos;t always kept up in Salesforce, so its post-split counts as income. One that slipped needs its
                  date moved in Salesforce to come off.
                </p>
              </>
            )}
            {marked.length > 0 && (
              <details className="wr-chart-table">
                <summary>
                  Marked Closed - Won: {count(marked.length)} {marked.length === 1 ? "closing" : "closings"},{" "}
                  {money(marked.reduce((s, c) => s + c.postSplit, 0))}
                </summary>
                <ClosingsTable closings={marked} />
              </details>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * A month of the chart, opened up (Jeff, 2026-12-19): the contracts behind
 * what was booked, each with whose it is and what it is worth, and the
 * month's spending by category. A category opens the QuickBooks entries
 * behind it, as on Where The Money Goes. The contracts are read when the
 * window opens; the spending is what the page already holds.
 */
export function MonthDetail({ month: m, expenses, onClose }: { month: MonthMetrics; expenses: ExpenseMonth[] | null; onClose: () => void }) {
  const [contracts, setContracts] = useState<MonthContract[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [line, setLine] = useState<OpenLine | null>(null);
  // The month's closings: closed, still to come, and the ones counted as closed without being marked so (Jeff, 2026-12-21, 2026-12-29).
  const [closingsOpen, setClosingsOpen] = useState(false);
  const expectedClosings = m.expectedClosings ?? 0;
  const unmarkedClosings = m.unmarkedClosings ?? 0;
  type ContractKey = "client" | "agent" | "site" | "stage" | "dealSize" | "preSplit" | "postSplit";
  const [sort, onSort] = useSort<ContractKey>();
  const label = monthLabel(m.month);

  useEffect(() => {
    let live = true;
    fetch(`/api/internal/war-room/contracts?month=${m.month}`)
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw new Error(data?.error ?? `HTTP ${r.status}`);
        if (live) setContracts(Array.isArray(data.contracts) ? data.contracts : []);
      })
      .catch((e) => live && setFailed(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [m.month]);

  // Escape closes this window, unless a category's entries or the closings are open over it: then it closes those.
  const lineOpen = line !== null || closingsOpen;
  useEffect(() => {
    if (lineOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, lineOpen]);

  const listed = inOrder(contracts ?? [], sort, (c, key) => c[key]);
  const sum = (key: "preSplit" | "postSplit") => (contracts ?? []).reduce((s, c) => s + c[key], 0);
  const spending = expenses ? monthExpenses(expenses, m.month) : null;
  const spent = (spending ?? []).reduce((s, t) => s + t.amount, 0);
  // What the month counts as spent: what QuickBooks has, and what is still expected (Jeff, 2026-12-21).
  const shownSpent = m.adSpend + m.otherExpenses;
  const stillExpected = Math.min(shownSpent, Math.max(0, m.projectedExpenses ?? 0));
  const result = m.postSplit - shownSpent;
  const realized = m.realizedIncome === undefined ? null : m.realizedIncome + (m.expectedIncome ?? 0) - shownSpent;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wr-month" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`${label}: contracts and expenses`}>
        <div className="wr-entries-head">
          <h3>{label}</h3>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="wr-month-tiles">
          <div>
            <span>Booked (post-split)</span>
            <b>{money(m.postSplit)}</b>
          </div>
          {/* Income and expenses each as one figure, what is expected or estimated counted in; the line under the tiles says how much that is. */}
          {(m.realizedIncome !== undefined || expectedClosings > 0) && (
            <div>
              <span>{expectedClosings > 0 ? "Realized income · est." : "Realized income"}</span>
              <b>{money((m.realizedIncome ?? 0) + (m.expectedIncome ?? 0))}</b>
            </div>
          )}
          <div>
            <span>{stillExpected > 0 ? "Expenses · est." : "Expenses"}</span>
            <b>{money(shownSpent)}</b>
          </div>
          <div>
            <span>
              Booked {result < 0 ? "loss" : "profit"}
              {stillExpected > 0 && " · est."}
            </span>
            <b className={result > 0 ? "wr-good" : result < 0 ? "wr-bad" : undefined}>
              {result > 0 ? "+" : ""}
              {money(result)}
            </b>
          </div>
          {realized !== null && (
            <div>
              <span>
                Realized {realized < 0 ? "loss" : "profit"}
                {(stillExpected > 0 || expectedClosings > 0) && " · est."}
              </span>
              <b className={realized > 0 ? "wr-good" : realized < 0 ? "wr-bad" : undefined}>
                {realized > 0 ? "+" : ""}
                {money(realized)}
              </b>
            </div>
          )}
        </div>

        {(m.realizedIncome !== undefined || stillExpected > 0) && (
          <p className="wr-status-foot">
            {expectedClosings > 0 &&
              `Income includes ${money(m.expectedIncome ?? 0)} still expected from ${count(expectedClosings)} ${expectedClosings === 1 ? "closing" : "closings"} to come in the month: not received yet. `}
            {stillExpected > 0 && `Expenses include ${money(stillExpected)} estimated. `}
            {unmarkedClosings > 0 &&
              `Income counts ${count(unmarkedClosings)} ${unmarkedClosings === 1 ? "closing" : "closings"} past ${unmarkedClosings === 1 ? "its" : "their"} date and not marked Closed - Won in Salesforce (${money(m.unmarkedIncome ?? 0)}): taken as closed. `}
            {m.realizedIncome !== undefined && (
              <button type="button" className="wr-link" onClick={() => setClosingsOpen(true)}>
                See the closings
              </button>
            )}
          </p>
        )}

        <h4 className="wr-month-part">
          Revenue
          <span>
            {contracts === null
              ? "contracts booked in the month"
              : `${count(contracts.length)} ${contracts.length === 1 ? "contract" : "contracts"} booked in the month`}
          </span>
        </h4>
        {failed ? (
          <div className="wr-error">Couldn&apos;t load the contracts: {failed}</div>
        ) : contracts === null ? (
          <div className="wr-empty">Loading…</div>
        ) : contracts.length === 0 ? (
          <div className="wr-empty">No contracts booked in {label}.</div>
        ) : (
          <div className="table-wrapper wr-month-table">
            <table>
              <thead>
                <tr>
                  <SortTh k="client" sort={sort} onSort={onSort} first="asc" text>
                    Client
                  </SortTh>
                  <SortTh k="agent" sort={sort} onSort={onSort} first="asc" text>
                    Agent
                  </SortTh>
                  <SortTh k="site" sort={sort} onSort={onSort} first="asc" text title="The site the client came from">
                    Site
                  </SortTh>
                  <SortTh k="stage" sort={sort} onSort={onSort} first="asc" text>
                    Stage
                  </SortTh>
                  <SortTh k="dealSize" sort={sort} onSort={onSort} title="The home's price: Offering Amount in Salesforce">
                    Deal Size
                  </SortTh>
                  <SortTh k="preSplit" sort={sort} onSort={onSort} title="Gross commission before the agent's split">
                    Pre-Split
                  </SortTh>
                  <SortTh k="postSplit" sort={sort} onSort={onSort} title="The business's share: what the chart's Booked bar adds up">
                    Post-Split
                  </SortTh>
                </tr>
              </thead>
              <tbody>
                {listed.map((c) => (
                  <tr key={c.id}>
                    <td>
                      {c.client || <span className="text-muted">No name</span>}
                      {c.opportunity && c.opportunity !== c.client && <div className="wr-month-sub">{c.opportunity}</div>}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>{c.agent || <span className="text-muted">Not set</span>}</td>
                    <td>{c.site || "—"}</td>
                    <td>{c.stage || "—"}</td>
                    <td style={NUM}>{c.dealSize === null ? "—" : money(c.dealSize)}</td>
                    <td style={NUM}>{exact(c.preSplit)}</td>
                    <td style={NUM}>{exact(c.postSplit)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={5}>
                    {count(contracts.length)} {contracts.length === 1 ? "contract" : "contracts"}
                  </td>
                  <td style={NUM}>{exact(sum("preSplit"))}</td>
                  <td style={NUM}>{exact(sum("postSplit"))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        <p className="wr-status-foot">
          A contract counts in the month it was signed, closed or not.
          {m.realizedIncome !== undefined &&
            ` Income (${money(m.realizedIncome)} closed) is the post-split on the closings dated in ${label}, by Estimated Close Date in Salesforce, whenever they were signed.`}
        </p>

        <h4 className="wr-month-part">
          Expenses
          <span>by category; open one for the entries behind it</span>
        </h4>
        {spending === null ? (
          <div className="wr-empty">Loading…</div>
        ) : spending.length === 0 ? (
          <div className="wr-empty">No expenses entered for {label} yet.</div>
        ) : (
          <div className="table-wrapper wr-month-table">
            <table>
              <thead>
                <tr>
                  <th>Category</th>
                  <th style={NUM}>Spent</th>
                  <th style={NUM}>Share</th>
                </tr>
              </thead>
              <tbody>
                {spending.map((t) => (
                  <tr key={t.category}>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <button
                        type="button"
                        className="wr-line-open"
                        title="See the entries behind this line"
                        onClick={() => setLine({ line: t.category, label: EXPENSE_LABELS[t.category], shown: t.amount, estimated: t.estimated })}
                      >
                        {EXPENSE_LABELS[t.category]}
                      </button>
                      {t.estimated && (
                        <span className="wr-est" title="Part of this is still expected: QuickBooks is behind, or the month isn't over">
                          est.
                        </span>
                      )}
                    </td>
                    <td style={NUM}>{exact(t.amount)}</td>
                    <td style={NUM}>{spent > 0 ? `${Math.round((t.amount / spent) * 100)}%` : "—"}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>
                    {count(spending.length)} {spending.length === 1 ? "category" : "categories"}
                  </td>
                  <td style={NUM}>{exact(spent)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {(m.projectedExpenses ?? 0) > 0 && (
          <p className="wr-status-foot">
            {money(m.projectedExpenses ?? 0)} of this is estimated: what QuickBooks looks behind on for the month, and for a month in
            progress the rest of it, at the usual figures. The profit above counts it. Only QuickBooks&apos; own entries are listed behind a
            category.
          </p>
        )}
      </div>
      {line && (
        // Over this window; a click in it is not a click outside this one.
        <div onClick={(e) => e.stopPropagation()}>
          <LineEntries open={line} months={[m.month]} periodLabel={label} onClose={() => setLine(null)} />
        </div>
      )}
      {closingsOpen && (
        <div onClick={(e) => e.stopPropagation()}>
          <ExpectedClosings months={[m.month]} label={label} onClose={() => setClosingsOpen(false)} />
        </div>
      )}
    </div>
  );
}

// ============================================================
// SECTIONS THAT FOLD
// ============================================================

/**
 * A section that folds down to its title (Jeff, 2026-12-19): Ad Spend,
 * Where The Money Goes and Agent Performance are folded when the page
 * loads, and open at a click on the title bar. Folded, the body is hidden
 * and not dropped, so what was sorted or picked in it is as it was left.
 */
function useFold() {
  const [open, setOpen] = useState(false);
  return { open, bodyId: useId(), toggle: () => setOpen((o) => !o) };
}

type Fold = ReturnType<typeof useFold>;

/** The title bar of a folding section: the title is the button, and a click anywhere else on the bar that isn't on a control does the same. */
function FoldHead({ fold, icon, title, children }: { fold: Fold; icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div
      className="wr-card-head wr-fold-head"
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest("button, a, input, select, label")) fold.toggle();
      }}
    >
      <h3>
        <button type="button" className="wr-fold" aria-expanded={fold.open} aria-controls={fold.bodyId} onClick={fold.toggle}>
          <span className="wr-card-icon">{icon}</span>
          {title}
          <svg className="wr-fold-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m9 5 7 7-7 7" />
          </svg>
        </button>
      </h3>
      {children}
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
  type SiteKey = "site" | "adSpend" | "joins" | "costPerJoin" | "handRaises" | "costPerHandRaise" | "contracts" | "postSplit" | "roas";
  const [sort, onSort] = useSort<SiteKey>();
  const listed = inOrder(sites, sort, (s, key) => s[key]);
  const fold = useFold();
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
    <section className={`card wr-card${fold.open ? "" : " wr-folded"}`}>
      {/* It was Sites (Jeff, 2026-12-19). */}
      <FoldHead fold={fold} icon={<MegaphoneIcon />} title="Ad Spend">
        <span className="wr-band-period">{periodLabel}</span>
      </FoldHead>
      <div id={fold.bodyId} hidden={!fold.open}>
        {loading ? (
          <div className="wr-empty">Loading…</div>
        ) : (
          <>
            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <SortTh k="site" sort={sort} onSort={onSort} first="asc" text>
                      Site
                    </SortTh>
                    <SortTh k="adSpend" sort={sort} onSort={onSort} title="Google, Meta and Microsoft ads together">
                      Ad Spend
                    </SortTh>
                    <SortTh k="joins" sort={sort} onSort={onSort} title="New members: each person counted once, on the day they first joined">
                      Site Joins
                    </SortTh>
                    <SortTh k="costPerJoin" sort={sort} onSort={onSort} first="asc">
                      Cost / Join
                    </SortTh>
                    <SortTh k="handRaises" sort={sort} onSort={onSort} title="Positive hand raises">
                      Hand Raises
                    </SortTh>
                    <SortTh k="costPerHandRaise" sort={sort} onSort={onSort} first="asc">
                      Cost / Hand Raise
                    </SortTh>
                    <SortTh k="contracts" sort={sort} onSort={onSort} title="Contracts booked from the site">
                      Contracts
                    </SortTh>
                    <SortTh k="postSplit" sort={sort} onSort={onSort}>
                      Post-Split
                    </SortTh>
                    <SortTh k="roas" sort={sort} onSort={onSort} title="Post-split revenue ÷ ad spend">
                      ROAS
                    </SortTh>
                  </tr>
                </thead>
                <tbody>
                  {listed.map((s) => line(s))}
                  {line(total, true)}
                </tbody>
              </table>
            </div>
            <p className="wr-status-foot">
              Ad spend is Google, Meta and Microsoft ads together, as each platform reports it. Site joins are new members
              only. ROAS is post-split revenue ÷ ad spend. A contract counts for the site its client came from.
            </p>
          </>
        )}
      </div>
    </section>
  );
}

// ============================================================
// LOCATION PERFORMANCE
// ============================================================

/** "69%" from 0.69, "−12%" from −0.12: a share of post-split. */
const share = (x: number | null) => (x === null ? "—" : `${x < 0 ? "−" : ""}${Math.round(Math.abs(x) * 100)}%`);

/** A typical figure: the median shown, the average a hover away (Jeff, 2026-12-29). */
function Typical({ median: mid, average, of, what, show }: { median: number | null; average: number | null; of: string; what: string; show: (n: number) => string }) {
  if (mid === null || average === null) return <td style={NUM}>—</td>;
  return (
    <td style={NUM} title={`Median ${what} ${show(mid)}, average ${show(average)}, over ${of}`}>
      {show(mid)}
    </td>
  );
}

/**
 * Location Performance (Jeff, 2026-12-29): for each place a client came
 * from, what was booked, the typical deal, what its ads cost and what
 * that left, over the period picked. Some of it is also on the Ad Spend
 * table below, which Jeff is fine with: this one is about the money, that
 * one about the leads. The arithmetic is locationPerformance
 * (lib/war-room/bands.ts).
 */
export function LocationPerformanceBand({
  deals,
  siteMonths,
  months,
  order,
  periodLabel,
  loading,
}: {
  /** The year's booked contracts, one by one; null while they are being read, or from a hub on a version before them */
  deals: LocationDeal[] | null;
  /** Each site's months, for its ad spend */
  siteMonths: SiteMonth[] | null;
  /** The period's months */
  months: string[];
  order: readonly string[];
  periodLabel: string;
  loading: boolean;
}) {
  const { rows, total } = useMemo(
    () => locationPerformance({ deals: deals ?? [], siteMonths: siteMonths ?? [], months, order }),
    [deals, siteMonths, months, order],
  );
  type LocationKey = "location" | "contracts" | "medianDealSize" | "medianPostSplit" | "medianAgentCommission" | "postSplit" | "adSpend" | "profit" | "roas" | "margin";
  const [sort, onSort] = useSort<LocationKey>();
  const listed = inOrder(rows, sort, (r, key) => r[key]);
  const fold = useFold();
  const line = (r: LocationRow, isTotal = false) => {
    const color = isTotal ? null : siteColor(r.location);
    const contracts = `${count(r.contracts)} ${r.contracts === 1 ? "contract" : "contracts"}`;
    return (
      <tr key={r.location} style={isTotal ? { fontWeight: 600, color: "var(--text-heading)" } : undefined}>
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
          <span style={{ color: color ?? undefined, fontWeight: isTotal ? 600 : 500 }}>{r.location}</span>
        </td>
        <td style={NUM}>{dash(r.contracts, count(r.contracts))}</td>
        <Typical
          median={r.medianDealSize}
          average={r.averageDealSize}
          what="deal size"
          of={r.dealSizes === r.contracts ? contracts : `the ${count(r.dealSizes)} of ${contracts} with an Offering Amount`}
          show={money}
        />
        <Typical median={r.medianPostSplit} average={r.averagePostSplit} what="post-split" of={contracts} show={(n) => each(n)} />
        {/* In place of pre-split booked (Jeff, 2026-12-29): what a contract here typically pays its agent. */}
        <Typical
          median={r.medianAgentCommission}
          average={r.averageAgentCommission}
          what="commission to the agent"
          of={r.agentCommissions === r.contracts ? contracts : `the ${count(r.agentCommissions)} of ${contracts} with a Commission to Agent`}
          show={(n) => each(n)}
        />
        <td style={NUM}>{dash(r.postSplit, money(r.postSplit))}</td>
        <td style={NUM}>{dash(r.adSpend, money(r.adSpend))}</td>
        {/* Nothing booked and nothing spent: nothing to say. A profit is green (Jeff, 2026-12-29); a loss is red, with its sign. */}
        <td style={NUM} className={r.profit > 0 ? "wr-good" : r.profit < 0 ? "wr-bad" : undefined}>
          {r.contracts === 0 && r.adSpend === 0 ? "—" : money(r.profit)}
        </td>
        <td style={NUM}>{r.roas === null ? "—" : `${r.roas.toFixed(1)}x`}</td>
        <td style={NUM} className={r.margin !== null && r.margin < 0 ? "wr-bad" : undefined}>
          {share(r.margin)}
        </td>
      </tr>
    );
  };
  return (
    <section className={`card wr-card${fold.open ? "" : " wr-folded"}`}>
      <FoldHead fold={fold} icon={<PinIcon />} title="Location Performance">
        <span className="wr-band-period">{periodLabel}</span>
      </FoldHead>
      <div id={fold.bodyId} hidden={!fold.open}>
        {loading || deals === null ? (
          <div className="wr-empty">Loading…</div>
        ) : (
          <>
            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <SortTh k="location" sort={sort} onSort={onSort} first="asc" text title="Where the client came from: a site, or another source">
                      Location
                    </SortTh>
                    <SortTh k="contracts" sort={sort} onSort={onSort} title="Contracts booked from the location in the period">
                      Contracts
                    </SortTh>
                    <SortTh k="medianDealSize" sort={sort} onSort={onSort} title="The middle home price (Offering Amount) of its contracts. Point at a figure for the average">
                      Median Deal Size
                    </SortTh>
                    <SortTh k="medianPostSplit" sort={sort} onSort={onSort} title="The middle post-split commission per contract. Point at a figure for the average">
                      Median Post-Split
                    </SortTh>
                    <SortTh k="medianAgentCommission" sort={sort} onSort={onSort} title="The middle commission to the agent per contract. Point at a figure for the average">
                      Median Agent Commission
                    </SortTh>
                    <SortTh k="postSplit" sort={sort} onSort={onSort} title="Booked: the business's share on its contracts">
                      Post-Split Booked
                    </SortTh>
                    <SortTh k="adSpend" sort={sort} onSort={onSort} title="Google, Meta and Microsoft ads together">
                      Ad Spend
                    </SortTh>
                    <SortTh k="profit" sort={sort} onSort={onSort} title="Post-split booked less ad spend. Agents' and corporate overhead isn't kept by location, so none is taken off">
                      Location Profit
                    </SortTh>
                    <SortTh k="roas" sort={sort} onSort={onSort} title="Post-split booked ÷ ad spend">
                      ROAS
                    </SortTh>
                    <SortTh k="margin" sort={sort} onSort={onSort} title="Location profit ÷ post-split booked: the share of the business's money left after the ads">
                      Profit Margin
                    </SortTh>
                  </tr>
                </thead>
                <tbody>
                  {listed.map((r) => line(r))}
                  {line(total, true)}
                </tbody>
              </table>
            </div>
            <p className="wr-status-foot">
              Booked numbers: a contract counts for the location its client came from, in the month it was signed. Deal size, post-split and agent
              commission are medians; point at one for the average. Location profit is post-split booked less ad spend, before agents&apos; and corporate overhead;
              profit margin is that as a share of post-split booked. Ads paid for in one month book contracts in later ones, so a short period reads
              rougher than This Year. Ad spend is only as recent as each platform&apos;s last update (below).
            </p>
          </>
        )}
      </div>
    </section>
  );
}

// ============================================================
// AGENT PERFORMANCE
// ============================================================

/** "4.1%" from 0.041. */
const pct = (rate: number | null) => (rate === null ? "—" : `${(rate * 100).toFixed(1)}%`);

/** "4%" from 0.04, for the mark a close rate is held to. */
const mark = (rate: number) => `${+(rate * 100).toFixed(1)}%`;

/** A close rate, yellow slightly below the mark and red well below it (closeRateStanding, lib/war-room/bands.ts). */
function CloseRate({ rate }: { rate: number | null }) {
  const standing = closeRateStanding(rate);
  return (
    <td
      style={NUM}
      className={standing ? `wr-rate-${standing}` : undefined}
      title={
        standing === "near"
          ? `Slightly below the ${mark(CLOSE_RATE_MARK)} mark`
          : standing === "low"
            ? `Well below the ${mark(CLOSE_RATE_MARK)} mark: under ${mark(CLOSE_RATE_WELL_BELOW)}`
            : undefined
      }
    >
      {pct(rate)}
    </td>
  );
}

/** Where the browser keeps the insights Claude wrote, until they are cleared. */
const INSIGHTS_KEY = "wr-agent-insights";

interface KeptInsights {
  insights: GeneratedInsight[];
  /** When they were written, and for which period */
  at: string;
  period: string;
}

function readKeptInsights(): KeptInsights | null {
  try {
    const kept = JSON.parse(localStorage.getItem(INSIGHTS_KEY) ?? "null") as KeptInsights | null;
    return kept && Array.isArray(kept.insights) && kept.insights.every((i) => typeof i?.headline === "string" && typeof i?.detail === "string") ? kept : null;
  } catch {
    return null;
  }
}

/**
 * Insights under the Agent Performance table (Jeff, 2026-12-29): the
 * median close rates, what the table's own numbers say, and whatever
 * Claude wrote the last time Generate insights was pressed. Those are
 * kept in this browser until Clear insights, and say which period they
 * were written for: they don't follow the period picker.
 */
export function AgentInsights({ rows, agents, periodLabel, year }: { rows: AgentRow[]; agents: AgentStanding[]; periodLabel: string; year: number }) {
  const medians = useMemo(() => closeRateMedians(agents), [agents]);
  const observations = useMemo(() => agentObservations(rows, agents), [rows, agents]);
  const [kept, setKept] = useState<KeptInsights | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setKept(readKeptInsights()), []);

  const keep = (next: KeptInsights | null) => {
    setKept(next);
    try {
      if (next) localStorage.setItem(INSIGHTS_KEY, JSON.stringify(next));
      else localStorage.removeItem(INSIGHTS_KEY);
    } catch {
      /* a private window: shown, not kept */
    }
  };

  async function generate() {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/internal/war-room/insights", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ facts: insightFacts({ rows, agents, period: periodLabel, year }), previous: kept?.insights.map((i) => i.headline) ?? [] }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok || !Array.isArray(data?.insights)) throw new Error(data?.error ?? `HTTP ${r.status}`);
      keep({ insights: data.insights, at: data.generatedAt ?? new Date().toISOString(), period: periodLabel });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const tile = (label: string, m: MedianRate, who: string) => (
    <div
      className="wr-tile"
      title={
        m.agents === 0
          ? undefined
          : `The middle 12-month close rate of ${who}` + (m.rateAllTime === null ? "" : `. Their median overall close rate is ${pct(m.rateAllTime)}`)
      }
    >
      <div className="wr-tile-label">{label}</div>
      <div className="wr-tile-value">{pct(m.rate12m)}</div>
      <div className="wr-tile-note">{m.agents === 0 ? "None right now" : who}</div>
    </div>
  );
  const people = (n: number, one: string) => `${count(n)} ${n === 1 ? one : `${one}s`}`;

  return (
    <div className="wr-insights">
      <h4>Insights</h4>
      <div className="wr-tiles wr-insight-tiles">
        {tile("Median 12-Month Close Rate", medians.all, people(medians.all.agents, "active agent"))}
        {tile("Median Rookie Close Rate", medians.rookies, people(medians.rookies.agents, "rookie"))}
        {tile("Median Veteran Close Rate", medians.veterans, people(medians.veterans.agents, "veteran"))}
      </div>
      {observations.length > 0 && (
        <ul className="wr-insight-list">
          {observations.map((o) => (
            <li key={o}>{o}</li>
          ))}
        </ul>
      )}
      <div className="wr-insight-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={generate} disabled={busy || rows.length === 0}>
          {busy ? "Thinking…" : "Generate insights"}
        </button>
        {kept && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => keep(null)} disabled={busy}>
            Clear insights
          </button>
        )}
        {kept && (
          <span className="wr-insight-when">
            Written by Claude for {kept.period},{" "}
            {new Date(kept.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
          </span>
        )}
      </div>
      {error && <div className="wr-error">Couldn&apos;t generate insights: {error}</div>}
      {kept && (
        <ul className="wr-insight-list wr-insight-generated">
          {kept.insights.map((i) => (
            <li key={i.headline}>
              <b>{i.headline}</b> {i.detail}
            </li>
          ))}
        </ul>
      )}
      <p className="wr-status-foot">
        Medians are of the active agents&apos; 12-month close rates; a veteran is any active agent past their first 12 months. The points above them are
        worked out from this table and follow the period. Generate insights sends this table to Claude for a fresh read; what comes back is kept in this
        browser until cleared, and is a starting point to check, not a finding.
      </p>
    </div>
  );
}

const PACE_WORD = { ahead: "Ahead", on_pace: "On pace", behind: "Behind" } as const;

const GOAL_KIND_LABELS: Record<AgentGoalKind, string> = { contracts: "Contracts", commission: "Agent commission" };

/** A goal, or progress toward one, as its kind counts: "24" contracts, "$250K" of commission. */
const goalAmount = (kind: AgentGoalKind, n: number) => (kind === "commission" ? money(n) : count(n));

/** A salesperson's picture, or their initial with none. */
function Avatar({ name, photo }: { name: string; photo: string | null }) {
  return (
    <span className="wr-avatar" aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {photo ? <img src={photo} alt="" loading="lazy" /> : name.charAt(0).toUpperCase()}
    </span>
  );
}

/**
 * Agent Performance (Jeff, 2026-12-18; it was People): everyone who booked
 * in the period and every active agent, on a line of its own under Where
 * the Money Goes. The arithmetic is agentPerformance (lib/war-room/bands.ts).
 */
export function AgentPerformanceBand({
  rows,
  agents,
  goals,
  months,
  year,
  yearShare,
  periodLabel,
  loading,
  onGoalsSaved,
  nextYear = false,
}: {
  rows: PersonMonth[] | null;
  /** The Agents page's salespeople; someone who books and isn't among them has no picture, tags or close rates */
  agents: AgentStanding[];
  /** Each salesperson's goal for the year: contracts, or commission to the agent */
  goals: AgentGoal[];
  months: string[];
  year: number;
  /** The share of the year gone by, 0–1 */
  yearShare: number;
  periodLabel: string;
  loading: boolean;
  onGoalsSaved: () => void;
  /** The period picked is next year: the table shows next year's goals, as its tab does */
  nextYear?: boolean;
}) {
  const people = useMemo(
    () =>
      agentPerformance({
        people: rows ?? [],
        months,
        yearMonths: Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`),
        agents,
        goals,
        yearShare,
      }),
    [rows, months, year, agents, goals, yearShare],
  );
  type AgentKey =
    | "name"
    | "contracts"
    | "closeRate12m"
    | "closeRateAllTime"
    | "postSplit"
    | "agentCommission"
    | "goal"
    | "pace"
    | "avgDealSize";
  const [sort, onSort] = useSort<AgentKey>();
  // Goals are of two kinds, so the Goal column sorts contracts goals together and commission goals together.
  const listed = inOrder(people, sort, (p, key) =>
    key === "pace"
      ? (p.pace?.progress ?? null)
      : key === "goal"
        ? p.goal && (p.goal.kind === "commission" ? 1e6 + p.goal.target : p.goal.target)
        : p[key],
  );
  const [editing, setEditing] = useState(false);
  const fold = useFold();
  // People who have left are off the table until asked for (Jeff, 2026-12-29); the totals count them either way.
  const [showInactive, setShowInactive] = useState(false);
  const inactive = people.filter((p) => p.standing?.inactive);
  const visible = showInactive ? listed : listed.filter((p) => !p.standing?.inactive);
  // The agent whose contracts are open, for the period shown (Jeff, 2026-12-19).
  const [openAgent, setOpenAgent] = useState<string | null>(null);

  // A tab for next year, as on Big Goals (Jeff, 2026-12-19): its goals, read when the tab is first opened and again after a save.
  const [picked, setPicked] = useState(year);
  const shown = nextYear ? year + 1 : goalYears(year).includes(picked) ? picked : year;
  const [upcoming, setUpcoming] = useState<{ year: number; goals: AgentGoal[] } | null>(null);
  const [upcomingError, setUpcomingError] = useState<string | null>(null);
  const [saves, setSaves] = useState(0);
  useEffect(() => {
    if (shown === year) return;
    let live = true;
    readGoals<AgentGoal>("/api/internal/war-room/agent-goals", shown)
      .then((read) => {
        if (!live) return;
        setUpcoming({ year: shown, goals: read });
        setUpcomingError(null);
      })
      .catch((e) => live && setUpcomingError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [shown, year, saves]);
  const nextGoals = upcoming?.year === shown ? upcoming.goals : null;
  const yearTotals = useMemo(
    () => sumPeople(rows ?? [], Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`)),
    [rows, year],
  );

  const booked = people.filter((p) => p.contracts > 0);
  // The totals under the table (Jeff, 2026-12-19: to judge the volume by): the period's contracts, and the year's contracts goals.
  const totalContracts = people.reduce((sum, p) => sum + p.contracts, 0);
  // And the money (Jeff, 2026-12-29): what the business kept, and what went to the agents, on those contracts.
  const totalPostSplit = people.reduce((sum, p) => sum + p.postSplit, 0);
  const totalAgentCommission = people.some((p) => p.agentCommission !== null) ? people.reduce((sum, p) => sum + (p.agentCommission ?? 0), 0) : null;
  const hiddenContracts = showInactive ? 0 : inactive.reduce((sum, p) => sum + p.contracts, 0);
  const goalsTotal = contractGoalsTotal(people.map((p) => p.goal));
  // Contracts booked in the period by people who are left off this table, and so off its total.
  const offTable = sumPeople(rows ?? [], months).reduce((sum, p) => sum + p.contracts, 0) - totalContracts;
  // Until the Salesforce report has sent the column once, it is blank for everyone.
  const noAgentCommission = booked.length > 0 && booked.every((p) => p.agentCommission === null);
  const noOverallRate = agents.length > 0 && agents.every((a) => a.closeRateAllTime === null);

  return (
    <section className={`card wr-card${fold.open ? "" : " wr-folded"}`}>
      <FoldHead fold={fold} icon={<BreakdownIcon />} title="Agent Performance">
        {/* The year tabs and Edit Goals belong to the table: folded, they are hidden with it (.wr-folded, globals.css). */}
        {/* With next year as the period, the period is the year: no tabs to pick it by. */}
        {!nextYear && <YearTabs years={goalYears(year)} year={shown} onYear={setPicked} inHead />}
        {/* The period is this year's: next year's tab has none. */}
        <span className="wr-band-period">{shown === year || nextYear ? periodLabel : ""}</span>
        <button className="btn btn-secondary btn-sm" onClick={() => setEditing(true)} disabled={loading || people.length === 0}>
          ✎ Edit Goals
        </button>
      </FoldHead>
      <div id={fold.bodyId} hidden={!fold.open}>
        {loading ? (
          <div className="wr-empty">Loading…</div>
        ) : shown !== year ? (
          upcomingError ? (
            <div className="wr-error">Couldn&apos;t load {shown}&apos;s goals: {upcomingError}</div>
          ) : nextGoals === null ? (
            <div className="wr-empty">Loading…</div>
          ) : (
            <UpcomingAgentGoals year={shown} thisYear={year} people={people} goals={nextGoals} yearTotals={yearTotals} onSet={() => setEditing(true)} />
          )
        ) : people.length === 0 ? (
          <div className="wr-empty">No contracts booked in this period yet.</div>
        ) : (
          <>
            <div className="table-wrapper">
              <table className="wr-agents">
                <thead>
                  <tr>
                    <SortTh k="name" sort={sort} onSort={onSort} first="asc" text>
                      Agent
                    </SortTh>
                    <SortTh k="contracts" sort={sort} onSort={onSort} title="Contracts booked in the period">
                      Contracts
                    </SortTh>
                    <SortTh k="closeRate12m" sort={sort} onSort={onSort} title="Close rate over the last 12 months, from Salesforce">
                      12-Mo Close
                    </SortTh>
                    <SortTh k="closeRateAllTime" sort={sort} onSort={onSort} title="Close rate over all time, from Salesforce">
                      Overall Close
                    </SortTh>
                    <SortTh k="postSplit" sort={sort} onSort={onSort}>
                      Post-Split
                    </SortTh>
                    <SortTh
                      k="agentCommission"
                      sort={sort}
                      onSort={onSort}
                      title="Commission to Agent on the contracts booked in the period"
                    >
                      Commission to Agent
                    </SortTh>
                    <SortTh
                      k="goal"
                      sort={sort}
                      onSort={onSort}
                      title={`The goal for ${year}: contracts to book, or commission to the agent; set with Edit Goals`}
                    >
                      {year} Goal
                    </SortTh>
                    <SortTh
                      k="pace"
                      sort={sort}
                      onSort={onSort}
                      title={`${year} so far against the goal, held to the share of the year gone by`}
                    >
                      Pace
                    </SortTh>
                    <SortTh
                      k="avgDealSize"
                      sort={sort}
                      onSort={onSort}
                      title="The average Offering Amount of the contracts booked in the period"
                    >
                      Avg Deal Size
                    </SortTh>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((p) => (
                    <tr key={p.name}>
                      <td>
                        <span className="wr-person">
                          <Avatar name={p.name} photo={p.standing?.photo ?? null} />
                          <button type="button" className="wr-line-open" title={`See ${p.name}'s contracts for the period`} onClick={() => setOpenAgent(p.name)}>
                            {p.name}
                          </button>
                          {p.standing?.inactive && (
                            <span className="wr-tag wr-tag-inactive" title="No longer with the team: marked Inactive on the Agents page">
                              Inactive
                            </span>
                          )}
                          {p.standing?.rookie && (
                            <span className="wr-tag wr-tag-rookie" title="In their first 12 months, by the start date on the Agents page (their Created Date in Salesforce)">
                              Rookie
                            </span>
                          )}
                        </span>
                      </td>
                      <td style={NUM}>{dash(p.contracts, count(p.contracts))}</td>
                      <CloseRate rate={p.closeRate12m} />
                      <CloseRate rate={p.closeRateAllTime} />
                      <td style={NUM}>{dash(p.postSplit, money(p.postSplit))}</td>
                      <td style={NUM}>{p.agentCommission === null ? "—" : money(p.agentCommission)}</td>
                      <td style={NUM} title={p.goal ? GOAL_KIND_LABELS[p.goal.kind] : undefined}>
                        {p.goal ? goalAmount(p.goal.kind, p.goal.target) : "—"}
                      </td>
                      <td
                        style={NUM}
                        title={
                          p.goal && p.pace
                            ? `${goalAmount(p.goal.kind, p.pace.booked)} of ${goalAmount(p.goal.kind, p.goal.target)} ${
                                p.goal.kind === "commission" ? "in commission to the agent" : "booked"
                              } in ${year}; at this rate the year ends at ${goalAmount(p.goal.kind, Math.round(p.pace.projected))}`
                            : p.goal
                              ? "Commission to Agent hasn't come through from Salesforce yet"
                              : undefined
                        }
                      >
                        {p.goal && p.pace ? (
                          <>
                            {goalAmount(p.goal.kind, p.pace.booked)} / {goalAmount(p.goal.kind, p.goal.target)}
                            {/* Reached or passed: lit up as the Big Goals' bars are (Jeff, 2026-12-19). */}
                            {p.pace.progress >= 1 ? (
                              <span className="wr-agent-pace wr-agent-pace-met">Goal met</span>
                            ) : (
                              <span className={`wr-agent-pace wr-agent-pace-${p.pace.status}`}>{PACE_WORD[p.pace.status]}</span>
                            )}
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td style={NUM}>{p.avgDealSize === null ? "—" : money(p.avgDealSize)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>Totals</td>
                    <td style={NUM} title="Contracts booked in the period by everyone on this table">
                      {count(totalContracts)}
                    </td>
                    <td colSpan={2} />
                    <td style={NUM} title="Post-split on those contracts: the business's share">
                      {dash(totalPostSplit, money(totalPostSplit))}
                    </td>
                    <td style={NUM} title="Commission to the agents on those contracts">
                      {totalAgentCommission === null ? "—" : money(totalAgentCommission)}
                    </td>
                    <td
                      style={NUM}
                      title={
                        goalsTotal.agents === 0
                          ? undefined
                          : `The ${year} contracts goals of ${goalsTotal.agents === 1 ? "one agent" : `${goalsTotal.agents} agents`}, added up` +
                            (goalsTotal.inCommission > 0
                              ? `. ${goalsTotal.inCommission === 1 ? "One goal is" : `${goalsTotal.inCommission} goals are`} in commission and not counted`
                              : "")
                      }
                    >
                      {goalsTotal.agents === 0 ? "—" : count(goalsTotal.contracts)}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
            {inactive.length > 0 && (
              <div className="wr-table-actions">
                <button type="button" className="btn btn-secondary btn-sm" aria-pressed={showInactive} onClick={() => setShowInactive((on) => !on)}>
                  {showInactive ? "Hide" : "Show"} {count(inactive.length)} inactive {inactive.length === 1 ? "agent" : "agents"}
                </button>
              </div>
            )}
            <p className="wr-status-foot">
              {hiddenContracts > 0 &&
                `The totals include ${count(hiddenContracts)} ${hiddenContracts === 1 ? "contract" : "contracts"} booked by ${inactive.length === 1 ? "an agent who has" : "agents who have"} left, hidden above. `}
              {offTable > 0 &&
                `The totals leave out ${count(offTable)} ${offTable === 1 ? "contract" : "contracts"} booked in the period by people who aren't on this table. `}
              Only people on Salesforce&apos;s Close Rate (Trailing 12 Months) report are listed. Open an agent for their contracts in the period.
              Contracts, post-split, commission and deal size follow the period above. Close rates are
              Salesforce&apos;s, whatever the period: yellow slightly below {mark(CLOSE_RATE_MARK)}, red under{" "}
              {mark(CLOSE_RATE_WELL_BELOW)}. Goal and pace are for {year}: contracts booked, or commission to the agent,
              so far against the goal.
              {noOverallRate && " Overall close rate arrives with its Salesforce report."}
              {noAgentCommission && " Commission to Agent fills in the next time the Salesforce report comes through."}
            </p>
            <AgentInsights rows={people} agents={agents} periodLabel={periodLabel} year={year} />
          </>
        )}
      </div>
      {editing && (
        <EditAgentGoalsModal
          year={year}
          openOn={shown}
          people={people}
          goals={goals}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setSaves((n) => n + 1);
            onGoalsSaved();
          }}
        />
      )}
      {openAgent && <AgentContracts name={openAgent} months={months} periodLabel={periodLabel} onClose={() => setOpenAgent(null)} />}
    </section>
  );
}

/**
 * Next year's goals for the agents, before the year has begun (Jeff,
 * 2026-12-19): each beside this year's goal, and what the agent has done
 * so far this year in what the new goal counts. No pace is given: nothing
 * has been booked in it. The agents who have left are not listed
 * (goalSettingNames).
 */
export function UpcomingAgentGoals({
  year,
  thisYear,
  people,
  goals,
  yearTotals,
  onSet,
}: {
  year: number;
  thisYear: number;
  /** Everyone on this year's table, with their goal for it */
  people: Pick<AgentRow, "name" | "standing" | "goal">[];
  /** The goals set for `year`, everyone's */
  goals: AgentGoal[];
  /** Each salesperson's contracts and commission over this year so far */
  yearTotals: PersonTotals[];
  onSet: () => void;
}) {
  const next = new Map(goals.filter((g) => g.target > 0).map((g) => [personKey(g.name), g]));
  const soFar = new Map(yearTotals.map((t) => [personKey(t.name), t]));
  const names = new Set(goalSettingNames(people, year, thisYear));
  const listed = people.filter((p) => names.has(p.name));
  const leftOut = people.length - listed.length;
  const anySet = listed.some((p) => next.has(personKey(p.name)));
  // The totals under the table, in contracts: to judge the volume by (Jeff, 2026-12-19).
  const nextTotal = contractGoalsTotal(listed.map((p) => next.get(personKey(p.name))));
  const beforeTotal = contractGoalsTotal(listed.map((p) => p.goal));
  const bookedSoFar = listed.reduce((sum, p) => sum + (soFar.get(personKey(p.name))?.contracts ?? 0), 0);
  // One total is only held against the other when both count the same agents: with a goal not set yet, or
  // one moved to commission, the difference would be the missing agent and not a change of goal.
  const counted = (goalOf: (p: (typeof listed)[number]) => { kind: AgentGoalKind; target: number } | null | undefined) =>
    listed
      .filter((p) => goalOf(p)?.kind === "contracts" && (goalOf(p)?.target ?? 0) > 0)
      .map((p) => personKey(p.name))
      .join("|");
  const sameAgents = counted((p) => next.get(personKey(p.name))) === counted((p) => p.goal);

  if (listed.length === 0) return <div className="wr-empty">No active agents to set {year} goals for.</div>;
  return (
    <>
      {!anySet && (
        <div className="wr-empty" style={{ paddingBottom: 8 }}>
          No agent goals set for {year} yet.{" "}
          <button className="wr-link" onClick={onSet}>
            Set them
          </button>
        </div>
      )}
      <div className="table-wrapper">
        <table className="wr-agents">
          <thead>
            <tr>
              <th>Agent</th>
              <th style={NUM} title={`The goal for ${year}: contracts to book, or commission to the agent`}>
                {year} Goal
              </th>
              <th style={NUM}>{thisYear} Goal</th>
              <th style={NUM} title={`The ${year} goal against the ${thisYear} one, when both count the same thing`}>
                Change
              </th>
              <th style={NUM} title={`${thisYear} so far, in what the ${year} goal counts: contracts booked, or commission to the agent`}>
                {thisYear} So Far
              </th>
            </tr>
          </thead>
          <tbody>
            {listed.map((p) => {
              const goal = next.get(personKey(p.name)) ?? null;
              const before = p.goal;
              // In what the new goal counts; with none set, what this year's does; with neither, contracts.
              const kind = goal?.kind ?? before?.kind ?? "contracts";
              const done = soFar.get(personKey(p.name));
              const doneAmount = kind === "commission" ? (done ? done.agentCommission : 0) : (done?.contracts ?? 0);
              return (
                <tr key={p.name}>
                  <td>
                    <span className="wr-person">
                      <Avatar name={p.name} photo={p.standing?.photo ?? null} />
                      {p.name}
                      {p.standing?.rookie && <span className="wr-tag wr-tag-rookie">Rookie</span>}
                    </span>
                  </td>
                  <td style={NUM} title={goal ? GOAL_KIND_LABELS[goal.kind] : undefined}>
                    {goal ? <b>{goalAmount(goal.kind, goal.target)}</b> : "—"}
                  </td>
                  <td style={NUM} title={before ? GOAL_KIND_LABELS[before.kind] : undefined}>
                    {before ? goalAmount(before.kind, before.target) : "—"}
                  </td>
                  <td style={NUM}>
                    {goal && before
                      ? goal.kind === before.kind
                        ? againstLastGoal(goal.target, before.target).replace(/ on$| as$/, "")
                        : "A different kind"
                      : "—"}
                  </td>
                  <td style={NUM}>{doneAmount === null ? "—" : goalAmount(kind, doneAmount)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td>Total contracts</td>
              <td style={NUM} title={`The ${year} contracts goals, added up`}>
                {nextTotal.agents === 0 ? "—" : count(nextTotal.contracts)}
              </td>
              <td style={NUM} title={`The ${thisYear} contracts goals, added up`}>
                {beforeTotal.agents === 0 ? "—" : count(beforeTotal.contracts)}
              </td>
              <td
                style={NUM}
                title={
                  nextTotal.agents > 0 && beforeTotal.agents > 0 && !sameAgents
                    ? `The two totals don't count the same agents, so one isn't held against the other`
                    : undefined
                }
              >
                {nextTotal.agents > 0 && beforeTotal.agents > 0 && sameAgents
                  ? againstLastGoal(nextTotal.contracts, beforeTotal.contracts).replace(/ on$| as$/, "")
                  : "—"}
              </td>
              <td style={NUM} title={`Contracts booked in ${thisYear} so far by everyone listed`}>
                {count(bookedSoFar)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="wr-status-foot">
        {year}&apos;s goals are measured from January 1. {thisYear} So Far is in what the {year} goal counts: contracts
        booked, or commission to the agent. The totals count contracts: a goal in commission isn&apos;t in them
        {nextTotal.inCommission > 0 && ` (${nextTotal.inCommission} for ${year})`}.
        {leftOut > 0 && ` ${leftOut === 1 ? "One agent who is" : `${leftOut} agents who are`} no longer active ${leftOut === 1 ? "isn't" : "aren't"} listed.`}
      </p>
    </>
  );
}

/**
 * An agent's contracts for the period the page is showing (Jeff,
 * 2026-12-19): each with its client, the month it was booked, its site
 * and stage, the deal size, and what it is worth before the split, to the
 * business and to the agent, with totals. Read when the window opens.
 */
export function AgentContracts({ name, months, periodLabel, onClose }: { name: string; months: string[]; periodLabel: string; onClose: () => void }) {
  const [contracts, setContracts] = useState<MonthContract[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  type ContractKey = "client" | "month" | "site" | "stage" | "dealSize" | "preSplit" | "postSplit" | "agentCommission";
  const [sort, onSort] = useSort<ContractKey>();
  const wanted = months.join(",");

  useEffect(() => {
    // A period with no months in it (last month, in January) has no contracts to ask for.
    if (wanted === "") return;
    let live = true;
    fetch(`/api/internal/war-room/contracts?months=${wanted}&agent=${encodeURIComponent(name)}`)
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw new Error(data?.error ?? `HTTP ${r.status}`);
        if (live) setContracts(Array.isArray(data.contracts) ? data.contracts : []);
      })
      .catch((e) => live && setFailed(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [name, wanted]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const shown = wanted === "" ? [] : contracts;
  const listed = inOrder(shown ?? [], sort, (c, key) => c[key]);
  const total = (key: "preSplit" | "postSplit") => (shown ?? []).reduce((s, c) => s + c[key], 0);
  const withCommission = (shown ?? []).filter((c) => c.agentCommission !== null);
  const commission = withCommission.reduce((s, c) => s + (c.agentCommission ?? 0), 0);
  const without = (shown ?? []).length - withCommission.length;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wr-month" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`${name}: contracts, ${periodLabel}`}>
        <div className="wr-entries-head">
          <h3>
            {name}
            <span>{periodLabel}</span>
          </h3>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
        {failed ? (
          <div className="wr-error">Couldn&apos;t load the contracts: {failed}</div>
        ) : shown === null ? (
          <div className="wr-empty">Loading…</div>
        ) : shown.length === 0 ? (
          <div className="wr-empty">No contracts booked by {name} in this period.</div>
        ) : (
          <>
            <div className="table-wrapper wr-month-table">
              <table>
                <thead>
                  <tr>
                    <SortTh k="client" sort={sort} onSort={onSort} first="asc" text>
                      Client
                    </SortTh>
                    <SortTh k="month" sort={sort} onSort={onSort} text title="The month the contract was signed">
                      Booked
                    </SortTh>
                    <SortTh k="site" sort={sort} onSort={onSort} first="asc" text title="The site the client came from">
                      Site
                    </SortTh>
                    <SortTh k="stage" sort={sort} onSort={onSort} first="asc" text>
                      Stage
                    </SortTh>
                    <SortTh k="dealSize" sort={sort} onSort={onSort} title="The home's price: Offering Amount in Salesforce">
                      Deal Size
                    </SortTh>
                    <SortTh k="preSplit" sort={sort} onSort={onSort} title="Gross commission before the split">
                      Pre-Split
                    </SortTh>
                    <SortTh k="postSplit" sort={sort} onSort={onSort} title="The business's share">
                      Post-Split
                    </SortTh>
                    <SortTh k="agentCommission" sort={sort} onSort={onSort} title="The agent's share">
                      Commission to Agent
                    </SortTh>
                  </tr>
                </thead>
                <tbody>
                  {listed.map((c) => (
                    <tr key={c.id}>
                      <td>
                        {c.client || <span className="text-muted">No name</span>}
                        {c.opportunity && c.opportunity !== c.client && <div className="wr-month-sub">{c.opportunity}</div>}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>{monthLabel(c.month)}</td>
                      <td>{c.site || "—"}</td>
                      <td>{c.stage || "—"}</td>
                      <td style={NUM}>{c.dealSize === null ? "—" : money(c.dealSize)}</td>
                      <td style={NUM}>{exact(c.preSplit)}</td>
                      <td style={NUM}>{exact(c.postSplit)}</td>
                      <td style={NUM}>{c.agentCommission === null ? "—" : exact(c.agentCommission)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={5}>
                      {count(shown.length)} {shown.length === 1 ? "contract" : "contracts"}
                    </td>
                    <td style={NUM}>{exact(total("preSplit"))}</td>
                    <td style={NUM}>{exact(total("postSplit"))}</td>
                    <td style={NUM}>{withCommission.length === 0 ? "—" : exact(commission)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="wr-status-foot">
              A contract counts in the month it was signed, closed or not.
              {without > 0 &&
                ` ${without === 1 ? "One contract has" : `${count(without)} contracts have`} no commission to the agent in Salesforce yet, so the total leaves ${without === 1 ? "it" : "them"} out.`}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

/** What the goals window holds for a year. */
interface AgentGoalsDraft {
  /** By the name listed: the kind picked and the number typed */
  values: Record<string, { kind: AgentGoalKind; target: string }>;
  /** Goals held for people who aren't listed, kept as they are */
  others: AgentGoal[];
}

const agentGoalsDraft = (names: string[], goals: AgentGoal[]): AgentGoalsDraft => {
  const set = new Map(goals.filter((g) => g.target > 0).map((g) => [personKey(g.name), g]));
  const listed = new Set(names.map((name) => personKey(name)));
  return {
    values: Object.fromEntries(
      names.map((name) => {
        const goal = set.get(personKey(name));
        // A commission goal is written as money, a contracts goal as the number it is.
        const shown = goal ? (goal.kind === "commission" ? formatDollars(String(goal.target)) : String(goal.target)) : "";
        return [name, { kind: goal?.kind ?? "contracts", target: shown }];
      }),
    ),
    others: goals.filter((g) => !listed.has(personKey(g.name))),
  };
};

/**
 * Each listed salesperson's goal for a year: a kind (contracts, or
 * commission to the agent) and its number. The year is picked at the top:
 * the one in progress, or the next, whose goals are set before it begins
 * (Jeff, 2026-12-19). A save writes every year that was changed. Who is
 * listed is goalSettingNames (lib/war-room/bands.ts): everyone on the
 * table for the year in progress, and for the next year not the agents who
 * have left. Goals held for people who aren't listed (someone with no
 * contracts in the period who is no longer active) are kept as they are,
 * since a save replaces the year's goals.
 */
function EditAgentGoalsModal({
  year: thisYear,
  openOn,
  people,
  goals: thisYearGoals,
  onClose,
  onSaved,
}: {
  /** The year in progress, which the table shows */
  year: number;
  /** The year the window opens on: the tab the card is showing */
  openOn?: number;
  /** Everyone on the table */
  people: Pick<AgentRow, "name" | "standing">[];
  /** The year in progress's goals, everyone's */
  goals: AgentGoal[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const namesFor = (y: number) => goalSettingNames(people, y, thisYear);
  const { year, pickYear, draft, drafts, dirtyYears, loadError, edit } = useYearDrafts(
    thisYear,
    agentGoalsDraft(namesFor(thisYear), thisYearGoals),
    async (y) => agentGoalsDraft(namesFor(y), await readGoals<AgentGoal>("/api/internal/war-room/agent-goals", y)),
    openOn,
  );
  const names = namesFor(year);
  const typedTotal = contractGoalsTotal(draft ? names.map((name) => draft.values[name]) : []);
  // Said under the list, so a missing name isn't a puzzle.
  const leftOut = people.length - names.length;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (name: string, change: Partial<{ kind: AgentGoalKind; target: string }>) =>
    edit((d) => {
      const next = { ...d.values[name], ...change };
      // A number already typed follows the kind picked: money for commission, a plain number for contracts.
      if (change.kind) next.target = change.kind === "commission" ? formatDollars(next.target) : next.target.replace(/[^\d.]/g, "");
      return { ...d, values: { ...d.values, [name]: next } };
    });

  async function save() {
    const changed: { year: number; goals: AgentGoal[] }[] = [];
    for (const y of dirtyYears) {
      const goals: AgentGoal[] = [...drafts[y].others];
      for (const name of namesFor(y)) {
        const { kind, target: raw } = drafts[y].values[name] ?? { kind: "contracts" as const, target: "" };
        if (raw.trim() === "") continue;
        const target = dollarsTyped(raw);
        if (kind === "contracts" ? !Number.isInteger(target) || target <= 0 : !(target > 0)) {
          // Shown on the year it belongs to.
          pickYear(y);
          setError(
            kind === "contracts"
              ? `${name}: enter a whole number of contracts above zero, or leave it blank`
              : `${name}: enter a dollar amount above zero, or leave it blank`,
          );
          return;
        }
        goals.push({ name, kind, target });
      }
      changed.push({ year: y, goals });
    }
    if (changed.length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      for (const body of changed) {
        const r = await fetch("/api/internal/war-room/agent-goals", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(`${changed.length > 1 ? `${body.year}: ` : ""}${data?.error ?? `HTTP ${r.status}`}`);
      }
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  }

  return (
    // No closing on a click outside the window (Jeff, 2026-12-19): that threw away what was typed. Cancel and Save close it.
    <div className="modal-overlay">
      <div className="modal" role="dialog" aria-modal="true" aria-label={`${year} agent goals`}>
        <h3>{year} Agent Goals</h3>
        <YearTabs
          years={goalYears(thisYear)}
          year={year}
          onYear={(y) => {
            setError(null);
            pickYear(y);
          }}
          disabled={saving}
        />
        <p className="text-muted text-sm" style={{ marginBottom: 16 }}>
          Each agent&apos;s goal for {year} is one or the other: contracts to book, or commission to the agent in whole
          dollars ($250,000). Leave one blank to remove it.
          {year > thisYear && ` The table measures against these from January 1, ${year}.`}
          {leftOut > 0 &&
            ` ${leftOut === 1 ? "One agent who is" : `${leftOut} agents who are`} no longer active ${leftOut === 1 ? "isn't" : "aren't"} listed for ${year}.`}
        </p>
        {!draft ? (
          !loadError && <div className="wr-empty">Loading…</div>
        ) : names.length === 0 ? (
          <div className="wr-empty">No active agents to set {year} goals for.</div>
        ) : (
          <div className="wr-agent-goals">
            {names.map((name, i) => {
              const v = draft.values[name] ?? { kind: "contracts" as const, target: "" };
              return (
                <div className="wr-agent-goal" key={name}>
                  <label htmlFor={`agent-goal-${i}`}>{name}</label>
                  <select
                    className="form-input"
                    aria-label={`${name}: kind of goal`}
                    value={v.kind}
                    onChange={(e) => set(name, { kind: e.target.value as AgentGoalKind })}
                  >
                    {AGENT_GOAL_KINDS.map((kind) => (
                      <option key={kind} value={kind}>
                        {GOAL_KIND_LABELS[kind]}
                      </option>
                    ))}
                  </select>
                  {v.kind === "commission" ? (
                    <MoneyInput
                      id={`agent-goal-${i}`}
                      className="form-input"
                      placeholder="$"
                      value={v.target}
                      onChange={(typed) => set(name, { target: typed })}
                    />
                  ) : (
                    <input
                      id={`agent-goal-${i}`}
                      className="form-input"
                      inputMode="numeric"
                      placeholder="Contracts"
                      value={v.target}
                      onChange={(e) => set(name, { target: e.target.value })}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
        {draft && names.length > 0 && (
          // What is typed so far, added up as it is typed: to judge the volume by (Jeff, 2026-12-19).
          <div className="wr-agent-goals-total" aria-live="polite">
            <span>Total contracts for {year}</span>
            <b>{count(typedTotal.contracts)}</b>
            <span className="text-muted">
              {typedTotal.agents === 1 ? "one agent" : `${typedTotal.agents} agents`}
              {typedTotal.inCommission > 0 &&
                ` · ${typedTotal.inCommission === 1 ? "one goal" : `${typedTotal.inCommission} goals`} in commission not counted`}
            </span>
          </div>
        )}
        {loadError && <div className="wr-error">{loadError}</div>}
        {error && <div className="wr-error">{error}</div>}
        <div className="modal-actions">
          <button className="btn btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={save} disabled={saving || !draft}>
            {saving ? "Saving…" : "Save Goals"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// WHERE THE MONEY GOES
// ============================================================

/** "$4,195.55": an entry to the cent. */
const exact = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** "Jan 13" from "2026-01-13". */
const shortDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** A line being looked into: which, what it is called, and what the table shows for it. */
interface OpenLine {
  line: string;
  label: string;
  shown: number;
  estimated: boolean;
}

/**
 * The QuickBooks entries behind one line, for the period picked (Jeff,
 * 2026-12-15). Read when it opens; sortable like the tables behind it.
 */
function LineEntries({ open, months, periodLabel, onClose }: { open: OpenLine; months: string[]; periodLabel: string; onClose: () => void }) {
  const [items, setItems] = useState<ExpenseItem[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  type EntryKey = "date" | "payee" | "memo" | "account" | "amount";
  const [sort, onSort] = useSort<EntryKey>();
  const wanted = months.join(",");

  useEffect(() => {
    let live = true;
    fetch(`/api/internal/war-room/expense-items?line=${encodeURIComponent(open.line)}&months=${wanted}`)
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw new Error(data?.error ?? `HTTP ${r.status}`);
        if (live) setItems(Array.isArray(data.items) ? data.items : []);
      })
      .catch((e) => live && setFailed(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [open.line, wanted]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const listed = inOrder(items ?? [], sort, (i, key) => (key === "payee" ? i.payee || null : key === "memo" ? i.memo || null : i[key]));
  const total = (items ?? []).reduce((s, i) => s + i.amount, 0);
  const apart = items !== null && Math.abs(total - open.shown) >= 1;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wr-entries" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`${open.label} entries`}>
        <div className="wr-entries-head">
          <h3>
            {open.label}
            <span>{periodLabel}</span>
          </h3>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
        {failed ? (
          <div className="wr-error">Couldn&apos;t load the entries: {failed}</div>
        ) : items === null ? (
          <div className="wr-empty">Loading…</div>
        ) : items.length === 0 ? (
          <div className="wr-empty">
            {open.estimated
              ? "QuickBooks has no entries for this line in the period yet: the figure is an estimate."
              : "No entries for this line in the period. They are kept from the next QuickBooks pull on."}
          </div>
        ) : (
          <>
            <div className="table-wrapper wr-entries-table">
              <table>
                <thead>
                  <tr>
                    <SortTh k="date" sort={sort} onSort={onSort} text>
                      Date
                    </SortTh>
                    <SortTh k="payee" sort={sort} onSort={onSort} first="asc" text>
                      Paid To
                    </SortTh>
                    <SortTh k="memo" sort={sort} onSort={onSort} first="asc" text>
                      Memo
                    </SortTh>
                    <SortTh k="account" sort={sort} onSort={onSort} first="asc" text title="Where QuickBooks files it">
                      QuickBooks Account
                    </SortTh>
                    <SortTh k="amount" sort={sort} onSort={onSort}>
                      Amount
                    </SortTh>
                  </tr>
                </thead>
                <tbody>
                  {listed.map((i, n) => (
                    <tr key={`${i.date}|${i.payee}|${i.amount}|${n}`}>
                      <td style={{ whiteSpace: "nowrap" }}>{shortDate(i.date)}</td>
                      <td>{i.payee || <span className="text-muted">No name</span>}</td>
                      <td className="wr-entries-memo">{i.memo || "—"}</td>
                      <td>{i.account || "—"}</td>
                      <td style={NUM}>{exact(i.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="wr-entries-total">
              <span>
                {count(items.length)} {items.length === 1 ? "entry" : "entries"}
              </span>
              <b>{exact(total)}</b>
            </p>
            {apart && (
              <p className="wr-status-foot">
                {open.estimated
                  ? `The line shows ${money(open.shown)} because part of it is still expected: QuickBooks is behind, or the month isn't over. Only QuickBooks' own entries are listed.`
                  : `The line shows ${money(open.shown)}; these entries add up to ${exact(total)}.`}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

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
  const [open, setOpen] = useState<OpenLine | null>(null);
  const fold = useFold();
  type ExpenseKey = "category" | "amount" | "previous" | "change";
  const [sort, onSort] = useSort<ExpenseKey>();
  const listed = inOrder(totals, sort, (t, key) =>
    key === "category"
      ? EXPENSE_LABELS[t.category]
      : key === "change"
        ? t.previous === null || t.previous === 0
          ? null
          : (t.amount - t.previous) / Math.abs(t.previous)
        : t[key],
  );
  const change = (now: number, then: number | null) => {
    if (then === null) return "—";
    if (then === 0) return now === 0 ? "—" : "new";
    const delta = (now - then) / Math.abs(then);
    return `${delta >= 0 ? "+" : "−"}${Math.round(Math.abs(delta) * 100)}%`;
  };
  return (
    <section className={`card wr-card${fold.open ? "" : " wr-folded"}`}>
      <FoldHead fold={fold} icon={<WalletIcon />} title="Where The Money Goes">
        <span className="wr-band-period">{periodLabel}</span>
      </FoldHead>
      <div id={fold.bodyId} hidden={!fold.open}>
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
                    <SortTh k="category" sort={sort} onSort={onSort} first="asc" text>
                      Category
                    </SortTh>
                    <th style={{ width: "30%" }} aria-hidden="true" />
                    <SortTh k="amount" sort={sort} onSort={onSort}>
                      Spent
                    </SortTh>
                    {compared && (
                      <SortTh k="previous" sort={sort} onSort={onSort}>
                        {beforeLabel}
                      </SortTh>
                    )}
                    {compared && (
                      <SortTh k="change" sort={sort} onSort={onSort}>
                        Change
                      </SortTh>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {listed.map((t) => (
                    <tr key={t.category}>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <button
                          type="button"
                          className="wr-line-open"
                          title="See the entries behind this line"
                          onClick={() => setOpen({ line: t.category, label: EXPENSE_LABELS[t.category], shown: t.amount, estimated: t.estimated })}
                        >
                          {EXPENSE_LABELS[t.category]}
                        </button>
                        {t.estimated && (
                          <span className="wr-est" title="Part of this is still expected: QuickBooks is behind, or the month isn't over">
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
                        <td style={{ whiteSpace: "nowrap" }}>
                          <button
                            type="button"
                            className="wr-line-open"
                            title="See the entries behind this line"
                            onClick={() => setOpen({ line: t.kind, label: SET_ASIDE_LABELS[t.kind], shown: t.amount, estimated: false })}
                          >
                            {SET_ASIDE_LABELS[t.kind]}
                          </button>
                        </td>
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
              From QuickBooks. Marketing is the ad platforms and yard signs; anything else filed under Advertising
              &amp; Marketing is sorted by who was paid. Meals are food while working or travelling. Payroll is leadership pay, which QuickBooks books as contractor
              payments and, for Lynn, as a monthly draw. Distributions, taxes and charitable giving are not costs of
              running the business, so they sit below the line and don&apos;t count toward expenses or profit. A
              recurring 2026 entry in QuickBooks that is not a real payment is left out until it is removed from the
              books.
              {compared && partMonth && " The month in progress is held against a full one, so it reads low until the month ends."}
              {" "}Click a line to see the entries behind it.
            </p>
          </>
        )}
      </div>
      {open && <LineEntries open={open} months={months} periodLabel={periodLabel} onClose={() => setOpen(null)} />}
    </section>
  );
}

// ============================================================
// HOW FRESH EACH SOURCE IS
// ============================================================

/** Where the Connect Google Ads button sends the browser (lib/google-ads/connect.ts). */
const GOOGLE_ADS_CONNECT = "/api/internal/war-room/google-ads/connect";

export function FreshnessLine({
  feeds,
  contractsPull,
  onPullContracts,
  googleAds,
  googleAdsNote,
  quickbooksToo = false,
}: {
  feeds: FeedFreshness[] | null;
  /** Where a press of Refresh stands; `note` says why one didn't go through */
  contractsPull?: { state: "idle" | "asking" | "failed"; note?: string | null };
  /** Asks Salesforce for the booked contracts now; without it there is no button */
  onPullContracts?: () => void;
  /**
   * Whether the hub is signed in to Google Ads, whose spend it reads itself
   * (Jeff, 2026-12-28), and why its latest pull failed. Not signed in, or
   * failing: a button to sign in. Signed in: Refresh reads the spend too.
   * Null or left out: nothing about Google Ads is offered.
   */
  googleAds?: { connected: boolean; error: string | null } | null;
  /** How a sign-in just finished went, said once */
  googleAdsNote?: { ok: boolean; text: string } | null;
  /** Refresh asks for QuickBooks' expenses too (Jeff, 2026-12-29): there is a Zap to ask (lib/war-room/quickbooks-refresh.ts) */
  quickbooksToo?: boolean;
}) {
  if (!feeds || feeds.length === 0) return null;
  const adsToo = !!googleAds?.connected;
  // What a press of Refresh brings, in words: "A", "A and B", "A, B and C".
  const brings = ["Salesforce contracts", ...(quickbooksToo ? ["QuickBooks expenses"] : []), ...(adsToo ? ["Google Ads spend"] : [])];
  const listed = brings.length === 1 ? brings[0] : `${brings.slice(0, -1).join(", ")} and ${brings[brings.length - 1]}`;
  return (
    <div className="wr-freshness">
      <p>
        {feeds.map((f, i) => (
          <span key={f.label} className={f.error ? "wr-freshness-bad" : undefined} title={f.error ?? undefined}>
            {i > 0 && <span aria-hidden="true"> · </span>}
            {f.label}: {f.asOf ? asOf(f.asOf) : "not connected yet"}
            {f.error ? " (latest send failed)" : ""}
          </span>
        ))}
      </p>
      {(onPullContracts || googleAds) && (
        <p className="wr-freshness-pull">
          {onPullContracts && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onPullContracts}
              disabled={contractsPull?.state === "asking"}
              title={
                brings.length > 1
                  ? `Ask now for the ${listed}, rather than waiting for the daily updates${quickbooksToo ? ". QuickBooks takes up to a minute longer than the rest" : ""}`
                  : "Ask Salesforce for the booked contracts now, rather than waiting for tonight's send"
              }
            >
              {contractsPull?.state === "asking" ? "Refreshing..." : `Refresh ${listed}`}
            </button>
          )}
          {googleAds && (!googleAds.connected || googleAds.error) && (
            <>
              {" "}
              <a
                className="btn btn-secondary btn-sm"
                href={GOOGLE_ADS_CONNECT}
                title={
                  googleAds.connected
                    ? `The latest read of Google Ads failed: ${googleAds.error}`
                    : "Sign the hub in to Google Ads, so it reads each site's spend in the daily update and on Refresh"
                }
              >
                {googleAds.connected ? "Reconnect Google Ads" : "Connect Google Ads"}
              </a>
            </>
          )}
          {contractsPull?.state === "failed" && (
            <span className="wr-freshness-bad"> {contractsPull.note ?? "Refresh failed, try again"}</span>
          )}
        </p>
      )}
      {googleAdsNote && (
        <p className={googleAdsNote.ok ? undefined : "wr-freshness-bad"} role="status">
          {googleAdsNote.text}
        </p>
      )}
    </div>
  );
}
