"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  monthElapsed,
  previousPeriodMonths,
  type ExpenseMonth,
  type FeedFreshness,
  type PersonMonth,
  type SiteMonth,
} from "@/lib/war-room/bands";
import {
  PERIOD_LABELS,
  buildBriefing,
  goalProgress,
  monthRangeLabel,
  monthsInPeriod,
  periodTotals,
  yearElapsed,
  type BreakdownRow,
  type BriefingLine,
  type GoalTarget,
  type StatusPeriod,
} from "@/lib/war-room/metrics";
import type { MonthMetrics } from "@/lib/war-room/sample-metrics";
import { ExpensesBand, FreshnessLine, MoneyChart, PeopleBand, SitesBand } from "./bands";
import { GoalsCard, StatusCard, money } from "./cards";
import { ToneIcon } from "./icons";

/**
 * War Room (Jeff, 2026-11-07), laid out as a leadership dashboard since
 * 2026-12-15, top to bottom: the day's briefing; the year against its
 * goals; the period's money, booked and realized, with the months charted;
 * what each site spent and brought in; what each salesperson booked; where
 * the money went; and how fresh each source is. The to-do list (Current
 * Objectives) came off the page that day: it is a to-do list, not a
 * dashboard. Its tasks are still stored.
 *
 * Booked numbers come from the Salesforce report, expenses and income from
 * QuickBooks, ad spend from the ad platforms; sample figures until the
 * Salesforce report first comes through.
 */

/** The lower bands' figures, month by month (/api/internal/war-room/bands). */
interface Bands {
  sites: string[];
  siteMonths: SiteMonth[];
  peopleMonths: PersonMonth[];
  expenseMonths: ExpenseMonth[];
  feeds: FeedFreshness[];
}

interface Summary {
  year: number;
  goals: GoalTarget[];
  goalsError: string | null;
  months: MonthMetrics[];
  sample: boolean;
  /** When the Salesforce report last came through */
  syncedAt: string | null;
  /** Why its latest send was refused */
  syncError: string | null;
  /** Last month with expenses entered ("2026-08"); null: none yet. Not used with the sample. */
  expensesThrough: string | null;
  /** When QuickBooks' expenses last came through; null: never */
  expensesSyncedAt: string | null;
  /** Why QuickBooks' latest send was refused */
  expensesSyncError: string | null;
  bySite: BreakdownRow[];
  bySalesperson: BreakdownRow[];
  leadsToday: number | null;
}

const BANNER_KEY = "war-room-banner-hidden";

export default function WarRoomPage() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [bands, setBands] = useState<Bands | null>(null);
  const [bandsFailed, setBandsFailed] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  // The year so far is the leadership view; the shorter periods are a click away (Jeff, 2026-12-15).
  const [period, setPeriod] = useState<StatusPeriod>("ytd");
  const [bannerHidden, setBannerHidden] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const loadSummary = useCallback(async () => {
    try {
      const r = await fetch("/api/internal/war-room");
      const data = await r.json();
      if (!r.ok) throw new Error(data?.error ?? `HTTP ${r.status}`);
      setSummary(data);
      setNow(new Date());
      setSummaryError(null);
    } catch (e) {
      // Keep the last numbers on screen if a refresh fails.
      setSummaryError(`Couldn't load: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, []);

  const loadBands = useCallback(async () => {
    try {
      const r = await fetch("/api/internal/war-room/bands");
      const data = await r.json();
      if (!r.ok) throw new Error(data?.error ?? `HTTP ${r.status}`);
      setBands(data);
      setBandsFailed(false);
    } catch {
      // The last figures stay on screen; with none yet, the bands say so.
      setBandsFailed(true);
    }
  }, []);

  useEffect(() => {
    loadSummary();
    loadBands();
    // Today's form submissions keep counting while the page is open; the
    // bands are a heavier read of numbers that change a few times a day.
    const interval = setInterval(loadSummary, 60_000);
    const slow = setInterval(loadBands, 5 * 60_000);
    return () => {
      clearInterval(interval);
      clearInterval(slow);
    };
  }, [loadSummary, loadBands]);

  useEffect(() => {
    try {
      setBannerHidden(localStorage.getItem(BANNER_KEY) === "1");
    } catch {
      /* private window: the banner shows */
    }
  }, []);

  function toggleBanner() {
    const next = !bannerHidden;
    setBannerHidden(next);
    try {
      localStorage.setItem(BANNER_KEY, next ? "1" : "0");
    } catch {
      /* not remembered, still toggled */
    }
  }

  // Real profit counts only the months with expenses entered; the sample has them all.
  const goals = useMemo(
    () =>
      summary
        ? goalProgress(
            summary.goals,
            summary.months,
            yearElapsed(summary.year, now),
            summary.sample ? undefined : { expensesThrough: summary.expensesThrough, now },
          )
        : [],
    [summary, now],
  );

  const totals = useMemo(
    () =>
      summary
        ? periodTotals(monthsInPeriod(summary.months, period, now), summary.sample ? undefined : summary.expensesThrough)
        : null,
    [summary, period, now],
  );

  // The period's months, and the ones it is held against, for the lower bands.
  const periodMonths = useMemo(
    () => (summary ? monthsInPeriod(summary.months, period, now).map((m) => m.month) : []),
    [summary, period, now],
  );
  const previousMonths = useMemo(() => previousPeriodMonths(period, now), [period, now]);

  const briefing = useMemo<BriefingLine[]>(() => {
    if (!summary) return [];
    const notes: BriefingLine[] = [];
    if (!summary.sample) {
      // Estimates standing in for QuickBooks, over the year so far.
      const year = periodTotals(summary.months, summary.expensesThrough);
      if (year.projectedExpenses > 0) {
        notes.push({
          tone: "warn",
          text: `QuickBooks behind for ${monthRangeLabel(year.projectedMonths)}: ${money(year.projectedExpenses)} estimated`,
        });
      }
      if (summary.syncError) notes.push({ tone: "danger", text: "The Salesforce report's last send failed" });
      if (summary.expensesSyncError) notes.push({ tone: "danger", text: "The QuickBooks report's last send failed" });
    }
    return buildBriefing({ goals, leadsToday: summary.leadsToday, notes, now });
  }, [summary, goals, now]);

  const briefingList = (
    <ul className="wr-briefing-list">
      {briefing.map((line, i) => (
        <li key={i} className={`wr-tone-${line.tone}`}>
          <ToneIcon tone={line.tone} />
          <span title={line.text}>{line.text}</span>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="wr">
      {bannerHidden ? (
        <header className="wr-header-slim">
          <div className="wr-title">
            <h2>
              <span className="wr-bracket">[</span>WAR ROOM<span className="wr-bracket">]</span>
            </h2>
            <p>STRATEGY / GOALS / EXECUTION</p>
          </div>
          <div className="wr-header-actions">
            <span className="wr-op-active">
              <span className="wr-op-dot" /> OPERATION ACTIVE
            </span>
            <button className="wr-banner-toggle" onClick={toggleBanner}>
              Show art
            </button>
          </div>
        </header>
      ) : (
        <section className="wr-banner" aria-label="War Room">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/war-room/war-room-banner.webp"
            alt="The team around a map table of Lakewood Ranch, Wellen Park and Parrish"
            width={1920}
            height={780}
          />
          <div className="wr-title wr-title-over">
            <h2>
              <span className="wr-bracket">[</span>WAR ROOM<span className="wr-bracket">]</span>
            </h2>
            <p>STRATEGY / GOALS / EXECUTION</p>
          </div>
          <div className="wr-banner-corner">
            <span className="wr-op-active">
              <span className="wr-op-dot" /> OPERATION ACTIVE
            </span>
            <button className="wr-banner-toggle" onClick={toggleBanner}>
              Hide art
            </button>
          </div>
          {/* Written onto the art's own briefing screen; below the banner on narrow screens. */}
          <div className="wr-briefing-over" aria-live="polite">
            {briefingList}
          </div>
        </section>
      )}

      <div className={`card wr-briefing-card${bannerHidden ? " wr-briefing-card-always" : ""}`}>
        <div className="wr-card-title">Mission Briefing</div>
        {briefingList}
      </div>

      <div className="wr-stack">
        <div className="wr-goals-wide">
          <GoalsCard
            year={summary?.year ?? now.getFullYear()}
            goals={goals}
            targets={summary?.goals ?? []}
            sample={summary?.sample ?? true}
            loading={!summary && !summaryError}
            error={summary?.goalsError ?? (summary ? null : summaryError)}
            onSaved={loadSummary}
          />
        </div>
        <StatusCard
          totals={totals}
          error={summary ? null : summaryError}
          period={period}
          onPeriod={setPeriod}
          source={{
            sample: summary?.sample ?? true,
            syncedAt: summary?.syncedAt ?? null,
            syncError: summary?.syncError ?? null,
            expensesSyncedAt: summary?.expensesSyncedAt ?? null,
            expensesSyncError: summary?.expensesSyncError ?? null,
          }}
          year={summary?.year ?? now.getFullYear()}
          now={now}
          onExpensesSaved={() => {
            loadSummary();
            loadBands();
          }}
          chart={summary && !summary.sample ? <MoneyChart months={summary.months} /> : null}
        />
        {/* The bands below are real numbers only: nothing to show beside sample figures. */}
        {summary && !summary.sample && (
          <>
            {bandsFailed && !bands && <div className="wr-error">Couldn&apos;t load the sites, people and expenses.</div>}
            <SitesBand
              rows={bands?.siteMonths ?? null}
              months={periodMonths}
              order={bands?.sites ?? []}
              periodLabel={PERIOD_LABELS[period]}
              loading={!bands && !bandsFailed}
            />
            <div className="wr-two">
              <PeopleBand
                rows={bands?.peopleMonths ?? null}
                months={periodMonths}
                periodLabel={PERIOD_LABELS[period]}
                loading={!bands && !bandsFailed}
              />
              <ExpensesBand
                rows={bands?.expenseMonths ?? null}
                months={periodMonths}
                previous={previousMonths}
                periodLabel={PERIOD_LABELS[period]}
                partMonth={period !== "last_month" && monthElapsed(now) < 1}
                loading={!bands && !bandsFailed}
              />
            </div>
            <FreshnessLine feeds={bands?.feeds ?? null} />
          </>
        )}
      </div>
    </div>
  );
}
