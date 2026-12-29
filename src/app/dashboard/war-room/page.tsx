"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  monthElapsed,
  previousPeriodMonths,
  type ExpenseMonth,
  type FeedFreshness,
  type LocationDeal,
  type AgentGoal,
  type AgentStanding,
  type PersonMonth,
  type SetAsideMonth,
  type SiteMonth,
} from "@/lib/war-room/bands";
import {
  PERIOD_LABELS,
  goalProgress,
  monthsInPeriod,
  periodOutlook,
  periodTotals,
  yearElapsed,
  type BreakdownRow,
  type GoalTarget,
  type StatusPeriod,
} from "@/lib/war-room/metrics";
import type { MonthMetrics } from "@/lib/war-room/sample-metrics";
import { BannerFx } from "./banner-fx";
import { AgentPerformanceBand, ExpectedClosings, ExpensesBand, FreshnessLine, LocationPerformanceBand, MoneyChart, SitesBand } from "./bands";
import { GoalsCard, StatusCard } from "./cards";

/**
 * War Room (Jeff, 2026-11-07), laid out as a leadership dashboard since
 * 2026-12-15, top to bottom: the art; the year against its
 * goals; the period's money, booked and realized, with the months charted;
 * how each location did (Location Performance, since 2026-12-29); what
 * each site spent and brought in; where the money went; how each
 * agent is doing (Agent Performance, on a line of its own since
 * 2026-12-18); and how fresh each source is. The to-do list (Current
 * Objectives) came off the page that day: it is a to-do list, not a
 * dashboard. Its tasks are still stored.
 *
 * Booked numbers and income come from the Salesforce report, expenses from
 * QuickBooks and never the other way round (Jeff, 2026-12-29), ad spend
 * from the ad platforms; sample figures until the Salesforce report first
 * comes through.
 */

/** The lower bands' figures, month by month (/api/internal/war-room/bands). */
interface Bands {
  sites: string[];
  siteMonths: SiteMonth[];
  /** The year's booked contracts one by one, for Location Performance; left out by a hub on a version before them */
  locationDeals?: LocationDeal[];
  peopleMonths: PersonMonth[];
  /** These two are left out by a hub still on a version before them */
  agents?: AgentStanding[];
  agentGoals?: AgentGoal[];
  expenseMonths: ExpenseMonth[];
  setAsideMonths: SetAsideMonth[];
  feeds: FeedFreshness[];
  /** Whether the hub is signed in to Google Ads, and why its latest pull failed; left out by a hub on a version before it */
  googleAds?: { connected: boolean; error: string | null };
  /** Whether Refresh can ask for QuickBooks' expenses too; left out by a hub on a version before it */
  quickbooksRefresh?: boolean;
}

interface Summary {
  year: number;
  goals: GoalTarget[];
  goalsError: string | null;
  months: MonthMetrics[];
  /** The months that haven't begun, through next December, with the closings on their calendar; none with the sample */
  upcoming?: MonthMetrics[];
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

  // The Refresh button under the bands (Jeff, 2026-12-18): asks Salesforce
  // for the booked contracts now. The report comes back through the Zap
  // over the next several seconds, so the numbers are read again a few
  // times before the button frees up; if the report never arrives, it says so.
  // The same press reads Google Ads spend (Jeff, 2026-12-28), which is
  // already written when the request answers, and asks for QuickBooks'
  // expenses (Jeff, 2026-12-29), which take their Zap a while longer than
  // the Salesforce reports: the page reads again after them.
  const [contractsPull, setContractsPull] = useState<{ state: "idle" | "asking" | "failed"; note?: string | null }>({
    state: "idle",
  });
  const pullContracts = useCallback(async () => {
    setContractsPull({ state: "asking" });
    const read = () =>
      fetch("/api/internal/war-room")
        .then((x) => x.json())
        .catch(() => null) as Promise<{ syncedAt?: string | null; syncError?: string | null } | null>;
    try {
      const before = (await read())?.syncedAt ?? null;
      const r = await fetch("/api/internal/war-room/refresh", { method: "POST" });
      const data = await r.json().catch(() => null);
      const adsError =
        data?.googleAds?.connected && typeof data.googleAds.error === "string"
          ? `Google Ads spend wasn't read: ${data.googleAds.error}`
          : null;
      const expensesError =
        data?.quickbooks?.configured && !data.quickbooks.requested
          ? `QuickBooks wasn't asked: ${typeof data.quickbooks.error === "string" ? data.quickbooks.error : "its Zap didn't answer"}`
          : null;
      // QuickBooks' Zap runs several steps: its expenses land after the Salesforce reports have.
      if (data?.quickbooks?.requested) {
        for (const wait of [45_000, 90_000]) setTimeout(() => void Promise.all([loadSummary(), loadBands()]), wait);
      }
      if (!r.ok) {
        // The ad spend may have come through all the same.
        void loadBands();
        setContractsPull({ state: "failed", note: typeof data?.error === "string" ? data.error : null });
        return;
      }
      let latest: Awaited<ReturnType<typeof read>> = null;
      let arrived = false;
      for (const wait of [8000, 12000, 20000]) {
        await new Promise((done) => setTimeout(done, wait));
        latest = await read();
        if (latest?.syncedAt && latest.syncedAt !== before) {
          arrived = true;
          break;
        }
      }
      await Promise.all([loadSummary(), loadBands()]);
      setContractsPull(
        arrived
          ? adsError || expensesError
            ? { state: "failed", note: [adsError, expensesError].filter(Boolean).join(" ") }
            : { state: "idle" }
          : {
              state: "failed",
              note: latest?.syncError
                ? `Salesforce's report was refused: ${latest.syncError}`
                : "Asked, but the report hasn't come back yet. Check again in a minute.",
            },
      );
    } catch {
      setContractsPull({ state: "failed" });
    }
  }, [loadSummary, loadBands]);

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

  // Back from Google's sign-in (the Connect Google Ads button): how it went,
  // said once, and the address tidied so a reload doesn't say it again.
  const [adsConnect, setAdsConnect] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get("google_ads");
    if (!result) return;
    const detail = params.get("detail");
    setAdsConnect(
      result === "connected"
        ? { ok: true, text: `Google Ads connected. ${detail ?? ""}`.trim() }
        : result === "denied"
          ? { ok: false, text: "Google Ads wasn't connected: the sign-in was cancelled." }
          : { ok: false, text: `Google Ads: ${detail ?? "connecting failed. Try again."}` },
    );
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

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

  // The year's months so far and the ones to come: next year, as a period, is made of the latter (Jeff, 2026-12-21).
  const allMonths = useMemo(() => (summary ? [...summary.months, ...(summary.upcoming ?? [])] : []), [summary]);

  const totals = useMemo(
    () =>
      summary ? periodTotals(monthsInPeriod(allMonths, period, now), summary.sample ? undefined : summary.expensesThrough) : null,
    [summary, allMonths, period, now],
  );

  // What the period still expects from the closings on the calendar, and the window that lists them.
  const outlook = useMemo(() => (summary && !summary.sample ? periodOutlook(allMonths, period, now) : null), [summary, allMonths, period, now]);
  const [closingsOpen, setClosingsOpen] = useState(false);
  const closingMonths = useMemo(() => (outlook ? [...new Set([...outlook.unmarkedMonths, ...outlook.expectedMonths])].sort() : []), [outlook]);

  // The period's months: the chart draws them (Jeff, 2026-12-19: it follows the period picked, as the tiles
  // above it do), and the lower bands add them up, against the ones before.
  const chartMonths = useMemo(() => (summary ? monthsInPeriod(allMonths, period, now) : []), [summary, allMonths, period, now]);
  const periodMonths = useMemo(() => chartMonths.map((m) => m.month), [chartMonths]);
  const previousMonths = useMemo(() => previousPeriodMonths(period, now), [period, now]);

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
            src="/war-room/war-room-banner-v4.jpg"
            alt="The team around a map table, with Parrish, Lakewood Ranch and Wellen Park marked on a map of Florida"
            width={2000}
            height={813}
          />
          <BannerFx />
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
        </section>
      )}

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
          chart={summary && !summary.sample ? <MoneyChart months={chartMonths} expenses={bands?.expenseMonths ?? null} /> : null}
          outlook={outlook}
          onOpenClosings={() => setClosingsOpen(true)}
        />
        {/* The bands below are real numbers only: nothing to show beside sample figures. */}
        {summary && !summary.sample && (
          <>
            {bandsFailed && !bands && <div className="wr-error">Couldn&apos;t load the sites, expenses and agents.</div>}
            {/* What each location booked and what its ads left (Jeff, 2026-12-29), above the leads they bought. */}
            <LocationPerformanceBand
              deals={bands ? (bands.locationDeals ?? []) : null}
              siteMonths={bands?.siteMonths ?? null}
              months={periodMonths}
              order={bands?.sites ?? []}
              periodLabel={PERIOD_LABELS[period]}
              loading={!bands && !bandsFailed}
            />
            <SitesBand
              rows={bands?.siteMonths ?? null}
              months={periodMonths}
              order={bands?.sites ?? []}
              periodLabel={PERIOD_LABELS[period]}
              loading={!bands && !bandsFailed}
            />
            <ExpensesBand
              rows={bands?.expenseMonths ?? null}
              setAside={bands?.setAsideMonths ?? null}
              months={periodMonths}
              previous={previousMonths}
              periodLabel={PERIOD_LABELS[period]}
              partMonth={period !== "last_month" && monthElapsed(now) < 1}
              loading={!bands && !bandsFailed}
            />
            {/* On a line of its own, under where the money goes (Jeff, 2026-12-18). */}
            <AgentPerformanceBand
              rows={bands?.peopleMonths ?? null}
              agents={bands?.agents ?? []}
              goals={bands?.agentGoals ?? []}
              months={periodMonths}
              year={summary.year}
              yearShare={yearElapsed(summary.year, now)}
              periodLabel={PERIOD_LABELS[period]}
              loading={!bands && !bandsFailed}
              onGoalsSaved={loadBands}
              nextYear={period === "next_year"}
            />
            <FreshnessLine
              feeds={bands?.feeds ?? null}
              contractsPull={contractsPull}
              onPullContracts={pullContracts}
              googleAds={bands?.googleAds ?? null}
              quickbooksToo={bands?.quickbooksRefresh === true}
              googleAdsNote={adsConnect}
            />
          </>
        )}
        {closingsOpen && <ExpectedClosings months={closingMonths} label={PERIOD_LABELS[period]} onClose={() => setClosingsOpen(false)} />}
      </div>
    </div>
  );
}
