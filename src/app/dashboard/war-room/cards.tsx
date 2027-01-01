"use client";

import { useEffect, useState } from "react";
import { emitLeadEvent } from "@/lib/lead-events";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_LABELS,
  GOAL_LABELS,
  GOAL_METRICS,
  PERIOD_LABELS,
  addDays,
  easternDate,
  monthLabel,
  monthRangeLabel,
  shortDate,
  type BreakdownRow,
  type ExpenseCategory,
  type ExpenseEntry,
  type ExpenseProjection,
  type GoalMetric,
  type GoalProgress,
  type GoalTarget,
  type PeriodOutlook,
  type PeriodTotals,
  type CustomRange,
  type StatusPeriod,
} from "@/lib/war-room/metrics";
import type { TaskPriority, WarRoomTask } from "@/lib/war-room/store";
import { YearTabs, goalYears, readGoals, useYearDrafts } from "./goal-years";
import { BreakdownIcon, ChecklistIcon, GoalIcon, SignalIcon, TargetIcon } from "./icons";
import { MoneyInput, dollarsTyped, formatDollars } from "./money-input";

// ============================================================
// FORMATTING
// ============================================================

/** $2.50M, $700K, $950 */
export function money(n: number): string {
  const sign = n < 0 ? "−" : "";
  const a = Math.abs(n);
  if (a >= 1_000_000) return `${sign}$${(a / 1_000_000).toFixed(2)}M`;
  if (a >= 1_000) return `${sign}$${Math.round(a / 1_000)}K`;
  return `${sign}$${Math.round(a)}`;
}

/** $40,347: every dollar, for the expenses window. */
const dollars = (n: number) => `${n < 0 ? "−" : ""}$${Math.round(Math.abs(n)).toLocaleString("en-US")}`;

const isMoney = (m: GoalMetric) => m !== "transactions";
const fmtGoal = (m: GoalMetric, n: number) => (isMoney(m) ? money(n) : Math.round(n).toLocaleString());
const pct = (x: number) => `${Math.round(x * 100)}%`;

const SAMPLE_TITLE = "Sample numbers until the Salesforce booked commission report first comes through";

function SampleChip({ show }: { show: boolean }) {
  return show ? (
    <span className="wr-sample" title={SAMPLE_TITLE}>
      Sample data
    </span>
  ) : null;
}

/** "Dec 14, 3:05 PM" in Eastern time. */
function asOf(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  });
}

/** Where the numbers come from, and the last send's failure if it failed. */
export interface NumbersSource {
  sample: boolean;
  syncedAt: string | null;
  syncError: string | null;
  /** When QuickBooks' expenses last came through; null or absent: never */
  expensesSyncedAt?: string | null;
  /** Why QuickBooks' latest send was refused */
  expensesSyncError?: string | null;
}

// ============================================================
// BIG GOALS
// ============================================================

/**
 * The year's big goals against how the year is going, with a tab for next
 * year's (Jeff, 2026-12-19): what has been set for it, each beside this
 * year's goal, since there is nothing to measure it against until it begins.
 */
export function GoalsCard({
  year,
  goals,
  targets,
  sample,
  loading,
  error,
  onSaved,
  previous = null,
}: {
  /** The year in progress */
  year: number;
  goals: GoalProgress[];
  targets: GoalTarget[];
  sample: boolean;
  loading: boolean;
  error: string | null;
  onSaved: () => void;
  /**
   * Last year against its goals, as it ended (Jeff, 2027-01-01: "so I can
   * see 2026"): a tab of its own before this year's. Null or left out when
   * the hub holds nothing for it.
   */
  previous?: { year: number; goals: GoalProgress[] } | null;
}) {
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState(year);
  const years = [...(previous ? [previous.year] : []), ...goalYears(year)];
  // The year in progress once the year turns, whatever was picked before it.
  const shown = years.includes(picked) ? picked : year;
  const ended = previous !== null && shown === previous.year;
  // Next year's goals, read when its tab is first opened and again after a save.
  const [upcoming, setUpcoming] = useState<{ year: number; targets: GoalTarget[] } | null>(null);
  const [upcomingError, setUpcomingError] = useState<string | null>(null);
  const [saves, setSaves] = useState(0);
  useEffect(() => {
    // This year's and last year's come with the page: only a year to come is read here.
    if (shown <= year) return;
    let live = true;
    readGoals<GoalTarget>("/api/internal/war-room/goals", shown)
      .then((read) => {
        if (!live) return;
        setUpcoming({ year: shown, targets: read });
        setUpcomingError(null);
      })
      .catch((e) => live && setUpcomingError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [shown, year, saves]);
  const next = upcoming?.year === shown ? upcoming.targets : null;

  return (
    <section className="card wr-card">
      <div className="wr-card-head">
        <span className="wr-card-icon">
          <TargetIcon />
        </span>
        <h3>Big Goals ({shown})</h3>
        <YearTabs years={years} year={shown} onYear={setPicked} inHead />
        <SampleChip show={sample && shown === year} />
        <button className="btn btn-secondary btn-sm wr-head-btn" onClick={() => setEditing(true)} disabled={loading || error !== null}>
          ✎ Edit Goals
        </button>
      </div>
      {ended ? (
        <EndedGoals year={shown} goals={previous.goals} />
      ) : shown !== year ? (
        upcomingError ? (
          <div className="wr-error">Couldn&apos;t load {shown}&apos;s goals: {upcomingError}</div>
        ) : next === null ? (
          <div className="wr-empty">Loading…</div>
        ) : next.length === 0 ? (
          <div className="wr-empty">
            No goals set for {shown} yet.{" "}
            <button className="wr-link" onClick={() => setEditing(true)}>
              Set them
            </button>
          </div>
        ) : (
          <UpcomingGoals year={shown} thisYear={year} targets={next} current={targets} />
        )
      ) : error ? (
        <div className="wr-error">Couldn&apos;t load goals: {error}</div>
      ) : loading ? (
        <div className="wr-empty">Loading…</div>
      ) : goals.length === 0 ? (
        <div className="wr-empty">
          No goals set for {year}.{" "}
          <button className="wr-link" onClick={() => setEditing(true)}>
            Set them
          </button>
        </div>
      ) : (
        <ul className="wr-goals">
          {goals.map((g) => (
            <GoalRow key={g.metric} goal={g} />
          ))}
        </ul>
      )}
      {editing && (
        <EditGoalsModal
          year={year}
          // Goals are set for the year in progress and the next: from last year's tab the window opens on this year's.
          openOn={ended ? year : shown}
          targets={targets}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setSaves((n) => n + 1);
            onSaved();
          }}
        />
      )}
    </section>
  );
}

/**
 * A year that is over against its goals (Jeff, 2027-01-01: "so I can see
 * 2026"): each bar where the year ended, with no pace and nothing it is
 * on track for.
 */
export function EndedGoals({ year, goals }: { year: number; goals: GoalProgress[] }) {
  if (goals.length === 0) return <div className="wr-empty">No goals were set for {year}.</div>;
  return (
    <ul className="wr-goals">
      {goals.map((g) => (
        <GoalRow key={g.metric} goal={g} ended />
      ))}
    </ul>
  );
}

/** "Up 14% on", "Down 5% on" or "The same as": a goal against the one before it. */
export function againstLastGoal(target: number, before: number): string {
  if (target === before) return "The same as";
  const change = Math.abs(target - before) / before;
  const size = change < 0.005 ? "under 1%" : `${Math.round(change * 100)}%`;
  return `${target > before ? "Up" : "Down"} ${size} on`;
}

/**
 * A year's goals before the year has begun: what each is set to, and how
 * that stands against this year's goal. No bar is filled and no pace is
 * given: nothing has been booked in it yet.
 */
export function UpcomingGoals({
  year,
  thisYear,
  targets,
  current,
}: {
  year: number;
  thisYear: number;
  targets: GoalTarget[];
  /** This year's goals, to hold next year's against */
  current: GoalTarget[];
}) {
  return (
    <ul className="wr-goals">
      {targets.map((t) => {
        const before = current.find((c) => c.metric === t.metric);
        return (
          <li className="wr-goal wr-goal-upcoming" key={t.metric}>
            <span className="wr-goal-icon">
              <GoalIcon metric={t.metric} />
            </span>
            <div className="wr-goal-body">
              <div className="wr-goal-top">
                <div>
                  <div className="wr-goal-label">{GOAL_LABELS[t.metric]}</div>
                  <div className="wr-goal-sub">
                    {year} goal{t.stretchTarget ? ` · stretch ${fmtGoal(t.metric, t.stretchTarget)}` : ""}
                  </div>
                </div>
                <div className="wr-goal-nums">
                  <strong>{fmtGoal(t.metric, t.target)}</strong>
                </div>
              </div>
              <div className="wr-bar" aria-hidden="true" />
              <div className="wr-goal-foot">
                <span className="wr-pace-text">
                  {before
                    ? `${againstLastGoal(t.target, before.target)} ${thisYear}'s goal of ${fmtGoal(t.metric, before.target)}`
                    : `No ${thisYear} goal to hold it against`}
                </span>
                <span className="wr-goal-pct">Starts Jan 1</span>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const PACE_TEXT = { ahead: "Ahead of pace", on_pace: "On pace", behind: "Behind pace" } as const;

/** Where along the bar each burst goes off (%), and how long after the bar shows (s). */
const BURSTS = [
  { at: 20, delay: 0.2 },
  { at: 57, delay: 0.55 },
  { at: 90, delay: 0.9 },
];
const SPARKS_PER_BURST = 12;
/** Mostly white, with the bar's own pale tints. */
const SPARK_COLORS = ["#ffffff", "#fff4c4", "#ffffff", "#c9eeff", "#ffffff", "#ffd0f0"];

/**
 * The few small fireworks a met goal sets off when its bar first shows
 * (Jeff, 2026-12-19: nothing too big). Drawn once: they play when the row
 * appears, on loading the page or when a goal is reached while it is open,
 * and not again on the page's minute-by-minute refresh. The motion is in
 * globals.css (.wr-fireworks); a spark is only told which way to fly and how far.
 */
function GoalFireworks() {
  return (
    <span className="wr-fireworks" aria-hidden="true">
      {BURSTS.map((burst, b) => (
        <span key={b} className="wr-burst" style={{ left: `${burst.at}%`, "--delay": `${burst.delay}s` } as React.CSSProperties}>
          {Array.from({ length: SPARKS_PER_BURST }, (_, i) => {
            // Evenly round the burst, each burst turned a little, every other spark thrown further.
            const turn = (360 * i) / SPARKS_PER_BURST + b * 11;
            const reach = i % 2 === 0 ? 40 : 24;
            return (
              <i
                key={i}
                style={{ "--r": `${turn}deg`, "--d": `${reach}px`, "--c": SPARK_COLORS[(i + b) % SPARK_COLORS.length] } as React.CSSProperties}
              />
            );
          })}
        </span>
      ))}
    </span>
  );
}

function GoalRow({ goal: g, ended = false }: { goal: GoalProgress; /** The year is over: where it ended, not where it is heading */ ended?: boolean }) {
  const fill = Math.min(1, g.progress);
  // The goal is reached, or passed (Jeff, 2026-12-19): the bar lights up, white and rainbow (globals.css, .wr-goal-met).
  const met = g.progress >= 1 && g.countedThrough !== null;
  const metText = g.stretchTarget && g.actual >= g.stretchTarget ? "Stretch goal met" : "Goal met";
  const stretchNote = g.stretchTarget ? ` (stretch ${fmtGoal(g.metric, g.stretchTarget)})` : "";
  // Profit counts only the months with expenses entered (metrics.ts, goalProgress).
  const expensesNote =
    g.countedThrough === undefined
      ? ""
      : g.countedThrough === null
        ? " · No expenses entered yet"
        : ` · Expenses entered through ${monthLabel(g.countedThrough)}`;
  // Some of those expenses are still expected: QuickBooks is behind, or the month isn't over (metrics.ts, projectExpenses).
  const projectedNote = g.projectedExpenses ? ` · includes ${money(g.projectedExpenses)} of expenses still expected` : "";
  return (
    <li className={`wr-goal wr-pace-${g.pace}${met ? " wr-goal-met" : ""}`}>
      <span className="wr-goal-icon">
        <GoalIcon metric={g.metric} />
      </span>
      <div className="wr-goal-body">
        <div className="wr-goal-top">
          <div>
            <div className="wr-goal-label">{g.label}</div>
            <div className="wr-goal-sub">
              Goal {fmtGoal(g.metric, g.target)}
              {stretchNote}
              {expensesNote}
              {projectedNote}
            </div>
          </div>
          <div className="wr-goal-nums">
            <strong>{fmtGoal(g.metric, g.actual)}</strong> / {fmtGoal(g.metric, g.target)}
          </div>
        </div>
        <div
          className="wr-bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(g.progress * 100)}
          aria-label={`${g.label}: ${pct(g.progress)} of goal`}
        >
          <div className="wr-bar-fill" style={{ width: `${fill * 100}%` }} />
          {met && <GoalFireworks />}
          {/* The pace mark has nothing left to say once the goal is met. */}
          {!met && g.expected > 0 && g.expected < 1 && (
            <div className="wr-bar-pace" style={{ left: `${g.expected * 100}%` }} title={`Today's pace mark: ${pct(g.expected)} of the year is gone`} />
          )}
        </div>
        <div className="wr-goal-foot">
          <span className="wr-pace-text">
            {g.countedThrough === null
              ? "Measured once expenses are entered"
              : ended
                ? met
                  ? metText
                  : `Ended at ${pct(g.progress)} of the goal`
                : `${met ? metText : PACE_TEXT[g.pace]} · on track for ${fmtGoal(g.metric, g.projected)}`}
          </span>
          <span className="wr-goal-pct">{pct(g.progress)}</span>
        </div>
      </div>
    </li>
  );
}

type GoalValues = Record<GoalMetric, { target: string; stretch: string }>;

/** A year's goals as the window's boxes hold them: dollar goals written as money, blank where none is set. */
const goalValues = (targets: GoalTarget[]): GoalValues =>
  Object.fromEntries(
    GOAL_METRICS.map((m) => {
      const t = targets.find((x) => x.metric === m);
      const shown = (n: number) => (isMoney(m) ? formatDollars(String(n)) : String(n));
      return [m, { target: t ? shown(t.target) : "", stretch: t?.stretchTarget ? shown(t.stretchTarget) : "" }];
    }),
  ) as GoalValues;

/**
 * The year's goals, and next year's (Jeff, 2026-12-19): the year is picked
 * at the top, and a save writes every year that was changed.
 */
function EditGoalsModal({
  year: thisYear,
  openOn,
  targets,
  onClose,
  onSaved,
}: {
  /** The year in progress, which the page shows */
  year: number;
  /** The year the window opens on: the tab the card is showing */
  openOn?: number;
  targets: GoalTarget[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { year, pickYear, draft: values, drafts, dirtyYears, loadError, edit } = useYearDrafts(
    thisYear,
    goalValues(targets),
    async (y) => goalValues(await readGoals<GoalTarget>("/api/internal/war-room/goals", y)),
    openOn,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const num = dollarsTyped;

  async function save() {
    const changed: { year: number; goals: GoalTarget[] }[] = [];
    for (const y of dirtyYears) {
      const goals: GoalTarget[] = [];
      for (const m of GOAL_METRICS) {
        const v = drafts[y][m];
        if (v.target.trim() === "") continue;
        const target = num(v.target);
        const stretch = v.stretch.trim() === "" ? null : num(v.stretch);
        if (!(target > 0) || (stretch !== null && !(stretch > 0))) {
          // Shown on the year it belongs to.
          pickYear(y);
          setError(`${GOAL_LABELS[m]}: enter a number above zero, or leave it blank`);
          return;
        }
        goals.push({ metric: m, target, stretchTarget: stretch });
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
        const r = await fetch("/api/internal/war-room/goals", {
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
      <div className="modal" role="dialog" aria-modal="true" aria-label={`${year} goals`}>
        <h3>{year} Goals</h3>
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
          Dollar goals in whole dollars ($2,800,000). Leave a goal blank to remove it.
          {year > thisYear && ` The War Room measures against these from January 1, ${year}.`}
        </p>
        {!values
          ? !loadError && <div className="wr-empty">Loading…</div>
          : GOAL_METRICS.map((m) => (
              <div className="form-row" key={m}>
                <div className="form-group">
                  <label htmlFor={`goal-${m}`}>{GOAL_LABELS[m]}</label>
                  {isMoney(m) ? (
                    <MoneyInput
                      id={`goal-${m}`}
                      className="form-input"
                      value={values[m].target}
                      placeholder="$"
                      onChange={(typed) => edit((v) => ({ ...v, [m]: { ...v[m], target: typed } }))}
                    />
                  ) : (
                    <input
                      id={`goal-${m}`}
                      className="form-input"
                      inputMode="numeric"
                      value={values[m].target}
                      placeholder="Contracts"
                      onChange={(e) => edit((v) => ({ ...v, [m]: { ...v[m], target: e.target.value } }))}
                    />
                  )}
                </div>
                <div className="form-group">
                  <label htmlFor={`stretch-${m}`}>Stretch (optional)</label>
                  {isMoney(m) ? (
                    <MoneyInput
                      id={`stretch-${m}`}
                      className="form-input"
                      value={values[m].stretch}
                      placeholder="$"
                      onChange={(typed) => edit((v) => ({ ...v, [m]: { ...v[m], stretch: typed } }))}
                    />
                  ) : (
                    <input
                      id={`stretch-${m}`}
                      className="form-input"
                      inputMode="numeric"
                      value={values[m].stretch}
                      onChange={(e) => edit((v) => ({ ...v, [m]: { ...v[m], stretch: e.target.value } }))}
                    />
                  )}
                </div>
              </div>
            ))}
        {loadError && <div className="wr-error">{loadError}</div>}
        {error && <div className="wr-error">{error}</div>}
        <div className="modal-actions">
          <button className="btn btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={save} disabled={saving || !values}>
            {saving ? "Saving…" : "Save Goals"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// CURRENT OBJECTIVES (TO-DOS)
// ============================================================

/** Open tasks shown before "View all". */
const TASKS_SHOWN = 7;

const PRIORITY_LABEL: Record<TaskPriority, string> = { high: "High", medium: "Medium", low: "Low" };

export function TasksCard({
  tasks,
  loadError,
  now,
  onChange,
}: {
  tasks: WarRoomTask[] | null;
  loadError: string | null;
  now: Date;
  onChange: () => Promise<void> | void;
}) {
  const [adding, setAdding] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A checkbox flips at once; the list catches up when the save lands.
  const [optimistic, setOptimistic] = useState<Record<string, boolean>>({});

  const today = easternDate(now);
  const list = tasks ?? [];
  const isDone = (t: WarRoomTask) => optimistic[t.id] ?? t.doneAt !== null;
  const visible = showAll ? list : list.slice(0, TASKS_SHOWN);

  async function send(id: string, method: "PATCH" | "DELETE", body?: object) {
    setBusy(id);
    setError(null);
    try {
      const r = await fetch(`/api/internal/war-room/tasks/${id}`, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data?.error ?? `HTTP ${r.status}`);
      await onChange();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setOptimistic((o) => {
        const rest = { ...o };
        delete rest[id];
        return rest;
      });
      setBusy(null);
    }
  }

  async function toggle(t: WarRoomTask) {
    const done = !isDone(t);
    setOptimistic((o) => ({ ...o, [t.id]: done }));
    const ok = await send(t.id, "PATCH", { done });
    if (ok && done) emitLeadEvent({ type: "war_room_task_done", leadName: t.title });
  }

  function remove(t: WarRoomTask) {
    if (!window.confirm(`Delete "${t.title}"?`)) return;
    send(t.id, "DELETE");
  }

  return (
    <section className="card wr-card">
      <div className="wr-card-head">
        <span className="wr-card-icon">
          <ChecklistIcon />
        </span>
        <h3>Current Objectives</h3>
        <button className="btn btn-primary btn-sm wr-head-btn" onClick={() => setAdding((a) => !a)}>
          {adding ? "Cancel" : "+ Add Task"}
        </button>
      </div>

      {adding && (
        <AddTaskForm
          today={today}
          onAdded={async () => {
            setAdding(false);
            await onChange();
          }}
        />
      )}
      {error && <div className="wr-error">{error}</div>}

      {loadError && <div className="wr-error">{loadError}</div>}
      {tasks === null ? (
        loadError ? null : <div className="wr-empty">Loading…</div>
      ) : list.length === 0 ? (
        <div className="wr-empty">No tasks yet. Add the first objective.</div>
      ) : (
        <ul className="wr-tasks">
          {visible.map((t) => {
            const done = isDone(t);
            const overdue = !done && t.dueDate !== null && t.dueDate < today;
            return (
              <li key={t.id} className={`wr-task${done ? " wr-task-done" : ""}`}>
                <input
                  type="checkbox"
                  className="wr-check"
                  checked={done}
                  disabled={busy === t.id}
                  onChange={() => toggle(t)}
                  aria-label={`Mark "${t.title}" ${done ? "not done" : "done"}`}
                />
                <span className="wr-task-title">{t.title}</span>
                <span className={`wr-task-due${overdue ? " wr-overdue" : ""}`} title={overdue ? "Overdue" : undefined}>
                  {t.dueDate ? (t.dueDate === today ? "Today" : shortDate(t.dueDate)) : ""}
                </span>
                <span className={`wr-chip ${done ? "wr-chip-done" : `wr-chip-${t.priority}`}`}>
                  {done ? "Complete" : PRIORITY_LABEL[t.priority]}
                </span>
                <button className="wr-task-del" onClick={() => remove(t)} disabled={busy === t.id} aria-label={`Delete "${t.title}"`} title="Delete">
                  ×
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {list.length > TASKS_SHOWN && (
        <button className="wr-link wr-view-all" onClick={() => setShowAll((s) => !s)}>
          {showAll ? "Show fewer" : `View all ${list.length} tasks →`}
        </button>
      )}
    </section>
  );
}

function AddTaskForm({ today, onAdded }: { today: string; onAdded: () => void }) {
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState(addDays(today, 7));
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const r = await fetch("/api/internal/war-room/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.trim(), dueDate: dueDate || null, priority }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data?.error ?? `HTTP ${r.status}`);
      onAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <form className="wr-add-task" onSubmit={submit}>
      <input
        className="form-input wr-add-title"
        placeholder="What needs doing?"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        autoFocus
        maxLength={300}
        aria-label="Task"
      />
      <input className="form-input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} aria-label="Due date" />
      <select className="form-input" value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)} aria-label="Priority">
        <option value="high">High</option>
        <option value="medium">Medium</option>
        <option value="low">Low</option>
      </select>
      <button className="btn btn-primary btn-sm" type="submit" disabled={saving || !title.trim()}>
        {saving ? "Adding…" : "Add"}
      </button>
      {error && <div className="wr-error wr-add-error">{error}</div>}
    </form>
  );
}

// ============================================================
// MISSION STATUS
// ============================================================

export function StatusCard({
  totals,
  error,
  period,
  onPeriod,
  custom,
  hasLastYear = false,
  notBegun = null,
  source,
  year,
  now,
  onExpensesSaved,
  chart,
  outlook = null,
  onOpenClosings,
}: {
  totals: PeriodTotals | null;
  error: string | null;
  period: StatusPeriod;
  onPeriod: (p: StatusPeriod) => void;
  /**
   * The Custom period's months (Jeff, 2026-12-29), first and last, with the
   * earliest and latest there are figures for: two month boxes show beside
   * the list while Custom is picked. Without it, Custom isn't offered.
   */
  custom?: { range: CustomRange; min: string; max: string; onChange: (range: CustomRange) => void };
  /** The hub holds last year's months: Last Year is offered. Without it, it isn't. */
  hasLastYear?: boolean;
  /**
   * A period with no month begun yet, in words ("Jan–Mar 2027"): nothing is
   * booked or spent in it, as with Next Year. Null or left out otherwise.
   */
  notBegun?: string | null;
  /** What the period still expects from the closings on the calendar; null with the sample figures */
  outlook?: PeriodOutlook | null;
  /** Opens the closings behind what is expected */
  onOpenClosings?: () => void;
  source: NumbersSource;
  year: number;
  now: Date;
  onExpensesSaved: () => void;
  /** The month-by-month chart, under the tiles */
  chart?: React.ReactNode;
}) {
  const { sample, syncedAt, syncError } = source;
  const expensesSyncedAt = source.expensesSyncedAt ?? null;
  const expensesSyncError = source.expensesSyncError ?? null;
  const [editingExpenses, setEditingExpenses] = useState(false);
  // Estimates stand in while QuickBooks is behind, and for the rest of the month in progress (metrics.ts,
  // projectExpenses): say so wherever they count.
  const projected = !sample && totals && totals.projectedExpenses > 0 ? totals : null;
  const projectedMonths = projected ? monthRangeLabel(projected.projectedMonths) : "";
  const thisMonth = easternDate(now).slice(0, 7);
  // Why they are expected: the month isn't over, QuickBooks is behind on earlier ones, or both.
  const projectedWhy = !projected
    ? ""
    : projected.projectedMonths.every((m) => m === thisMonth)
      ? "the rest of the month, at the usual figures"
      : projected.projectedMonths.includes(thisMonth)
        ? "what QuickBooks looks behind on, and the rest of the month in progress, at the usual figures"
        : "what QuickBooks looks behind on, at the usual figures";
  const adSpendProjected = projected !== null && projected.projectedAdSpend > 0;
  const adSpendNote = adSpendProjected
    ? `Includes ${money(projected.projectedAdSpend)} still expected for ${projectedMonths}: ${projectedWhy}`
    : undefined;
  // The income still expected this month counts toward realized profit, as the expenses still expected do (Jeff, 2026-12-21).
  const realizedExpected = totals?.realizedExpected ?? 0;
  // What the closings still to come are expected to bring in (Jeff, 2026-12-21): beside what has been received, never added into it.
  const expected = outlook && outlook.expectedClosings > 0 ? outlook : null;
  // Counted as closed because their date has gone by, though Salesforce doesn't have them as Closed - Won (Jeff, 2026-12-29).
  const unmarked = outlook && outlook.unmarkedClosings > 0 ? outlook : null;
  const closingsWord = (n: number) => `${n.toLocaleString()} ${n === 1 ? "closing" : "closings"}`;
  const by = outlook?.through ? shortDate(outlook.through) : "";
  const expectedSub = expected ? (
    <button type="button" className="wr-tile-more" onClick={onOpenClosings} title="See the closings behind this">
      + {money(expected.expectedIncome)} expected by {by} · {closingsWord(expected.expectedClosings)}
    </button>
  ) : null;
  const upcoming = period === "next_year" || notBegun !== null;
  // What hasn't begun, in words: next year, or a custom range of months to come.
  const nextYear = period === "next_year" ? String(year + 1) : (notBegun ?? String(year + 1));
  const tiles: { label: string; value: string; tone?: string; title?: string; sub?: React.ReactNode }[] = !totals
    ? []
    : upcoming
      ? // Nothing is booked, received or spent in a year that hasn't begun: only what is on its calendar.
        [
          {
            label: "Closings Scheduled",
            value: (outlook?.expectedClosings ?? 0).toLocaleString(),
            title: `Contracts signed so far with an Estimated Close Date in ${nextYear}`,
            sub:
              outlook && outlook.expectedClosings > 0 ? (
                <button type="button" className="wr-tile-more" onClick={onOpenClosings}>
                  See the closings
                </button>
              ) : null,
          },
          {
            label: "Income Expected",
            value: money(outlook?.expectedIncome ?? 0),
            tone: "green",
            title: `Post-split on the closings expected in ${nextYear}, by Estimated Close Date: expected, not received`,
          },
        ]
      : [
          // Named for what they count (Jeff, 2026-12-29): booked, from the booked report, as against what has closed.
          { label: "Booked Contracts", value: totals.contracts.toLocaleString(), title: "Contracts booked (executed) in the period" },
          { label: "Pre-Split (Booked)", value: money(totals.preSplit), tone: "green", title: "Gross commission on contracts signed in the period" },
          { label: "Post-Split (Booked)", value: money(totals.postSplit), tone: "green", title: "Booked: your share on contracts signed in the period, closed or not" },
          ...(totals.realizedIncome !== null
            ? [
                // One figure for income, as for expenses (Jeff, 2026-12-21): what the closings that have closed brought
                // in, as Salesforce has them, and what this month's closings to come are still expected to. The line
                // under it says how much of it that is. Never QuickBooks' income (Jeff, 2026-12-29).
                realizedExpected > 0
                  ? {
                      // Realized income (Jeff, 2026-12-29: it was Income), "est." while part of it is still to come.
                      label: "Realized Income · est.",
                      value: money(totals.realizedIncome + realizedExpected),
                      tone: "green",
                      title: `The ${money(totals.realizedIncome)} post-split on the period's closings that have closed, from Salesforce, and the ${money(realizedExpected)} still expected this month from closings to come`,
                      sub: (
                        <button type="button" className="wr-tile-more" onClick={onOpenClosings} title="See the closings behind this">
                          includes {money(realizedExpected)} still expected
                        </button>
                      ),
                    }
                  : {
                      label: "Realized Income",
                      value: money(totals.realizedIncome),
                      tone: "green",
                      title:
                        "Post-split on the period's closings that have closed, from Salesforce: marked Closed - Won, or with an Estimated Close Date gone by" +
                        (expected ? ". What is expected later is not in this figure" : ""),
                      sub: expectedSub,
                    },
              ]
            : expected
              ? [
                  {
                    label: "Income Expected",
                    value: money(expected.expectedIncome),
                    tone: "green",
                    title: "Post-split on the closings still to come: expected, not received",
                    sub: expectedSub,
                  },
                ]
              : []),
          { label: adSpendProjected ? "Ad Spend · est." : "Ad Spend", value: money(totals.adSpend), tone: "violet", title: adSpendNote },
          {
            label: projected ? "Expenses · est." : "Expenses",
            value: money(totals.expenses),
            tone: "violet",
            title: "Ad spend and every other expense for the period" + (projected ? ". Part of it is still expected" : ""),
          },
          // Profit two ways (Jeff, 2026-12-15): on what is booked, and on what has closed.
          ...(totals.profit !== null
            ? [
                {
                  label: projected ? "Booked Profit · est." : "Booked Profit",
                  value: money(totals.profit),
                  tone: "green",
                  title:
                    "Post-split on contracts signed in the period, closed or not, less ad spend and other expenses" +
                    (projected ? ". The expenses still expected are counted" : ""),
                },
              ]
            : []),
          ...(totals.realizedProfit !== null && totals.realizedIncome !== null
            ? [
                {
                  label: projected || realizedExpected > 0 ? "Realized Profit · est." : "Realized Profit",
                  value: money(totals.realizedProfit),
                  tone: "green",
                  title:
                    `Post-split on the period's closings that have closed (${money(totals.realizedIncome)})` +
                    (realizedExpected > 0 ? `, and the ${money(realizedExpected)} still expected this month` : "") +
                    ", less the same expenses" +
                    (projected ? ". The expenses still expected are counted" : ""),
                },
              ]
            : []),
        ];
  return (
    <section className="card wr-card">
      <div className="wr-card-head">
        <span className="wr-card-icon">
          <SignalIcon />
        </span>
        <h3>Mission Status</h3>
        <SampleChip show={sample} />
        <div className="wr-period">
          {period === "custom" && custom && (
            <span className="wr-period-range" title="Whole months: booked contracts and QuickBooks' expenses are kept by the month">
              <input
                type="month"
                className="form-input"
                aria-label="From month"
                value={custom.range.from}
                min={custom.min}
                max={custom.max}
                onChange={(e) => e.target.value && custom.onChange({ ...custom.range, from: e.target.value })}
              />
              <span aria-hidden="true">to</span>
              <input
                type="month"
                className="form-input"
                aria-label="To month"
                value={custom.range.to}
                min={custom.min}
                max={custom.max}
                onChange={(e) => e.target.value && custom.onChange({ ...custom.range, to: e.target.value })}
              />
            </span>
          )}
          <select className="form-input" value={period} onChange={(e) => onPeriod(e.target.value as StatusPeriod)} aria-label="Period">
            {(Object.keys(PERIOD_LABELS) as StatusPeriod[])
              .filter((p) => (p !== "custom" || custom) && (p !== "last_year" || hasLastYear))
              .map((p) => (
                <option key={p} value={p}>
                  {PERIOD_LABELS[p]}
                </option>
              ))}
          </select>
        </div>
      </div>
      {error ? (
        <div className="wr-error">{error}</div>
      ) : !totals ? (
        <div className="wr-empty">Loading…</div>
      ) : (
        <>
          <div className="wr-tiles wr-tiles-wide">
            {tiles.map((t) => (
              <div key={t.label} className="wr-tile" title={t.title}>
                <div className="wr-tile-label">{t.label}</div>
                <div className={`wr-tile-value${t.tone ? ` wr-tile-${t.tone}` : ""}`}>{t.value}</div>
                {t.sub}
              </div>
            ))}
          </div>
          {chart}
          {upcoming ? (
            <div className="wr-status-foot">
              {nextYear} hasn&apos;t begun, so nothing is booked, received or spent in it yet.{" "}
              {outlook && outlook.expectedClosings > 0
                ? `What shows is already on its calendar: ${closingsWord(outlook.expectedClosings)} with an Estimated Close Date in ${nextYear}, from contracts signed so far, and the post-split they are expected to bring in, as Salesforce's Commission Check Schedule report has it. It grows as contracts are signed and moves when an estimated date does.`
                : `No contract signed so far has an Estimated Close Date in ${nextYear}.`}
              {sample ? " Real numbers arrive with the Salesforce Zap." : syncedAt && ` From Salesforce as of ${asOf(syncedAt)}.`}
            </div>
          ) : (
            <div className="wr-status-foot">
              {totals.profit === null
                ? "No expenses entered for the period yet, so no profit to show."
                : `Booked profit ${money(totals.profit)}: post-split on contracts signed in the period, less ad spend and other expenses.`}
              {totals.realizedProfit !== null &&
                totals.realizedIncome !== null &&
                (realizedExpected > 0
                  ? ` Realized profit ${money(totals.realizedProfit)}: income of ${money(totals.realizedIncome + realizedExpected)}, less the same expenses. Income is the ${money(totals.realizedIncome)} post-split on closings that have closed, from Salesforce, and ${money(realizedExpected)} still expected this month.`
                  : ` Realized profit ${money(totals.realizedProfit)}: the ${money(totals.realizedIncome)} post-split on closings that have closed, from Salesforce, less the same expenses.`)}
              {expected &&
                (realizedExpected <= 0
                  ? ` Still expected by ${by}: ${money(expected.expectedIncome)} post-split from ${closingsWord(expected.expectedClosings)} to come. It is not in income.`
                  : realizedExpected < expected.expectedIncome - 1
                    ? ` By ${by}, ${money(expected.expectedIncome)} post-split is expected from ${closingsWord(expected.expectedClosings)} to come; income counts only this month's part.`
                    : ` What is expected is post-split from ${closingsWord(expected.expectedClosings)} to come by ${by}.`)}
              {unmarked &&
                ` Income counts ${closingsWord(unmarked.unmarkedClosings)} (${money(unmarked.unmarkedIncome)}) with a date already gone by that ${unmarked.unmarkedClosings === 1 ? "isn't" : "aren't"} marked Closed - Won in Salesforce: taken as closed.`}
              {projected && ` Expenses include ${money(projected.projectedExpenses)} estimated for ${projectedMonths}: ${projectedWhy}.`}
              {!sample && totals.profitThrough && ` Expenses entered through ${monthLabel(totals.profitThrough)}: profit and ROAS count to then.`}
              {sample
                ? " Real numbers arrive with the Salesforce Zap."
                : syncedAt && ` Booked numbers and income from Salesforce as of ${asOf(syncedAt)}.`}
              {!sample && expensesSyncedAt && ` Expenses from QuickBooks as of ${asOf(expensesSyncedAt)}.`}{" "}
              <button className="wr-link" onClick={() => setEditingExpenses(true)}>
                {expensesSyncedAt ? "View expenses" : "Enter expenses"}
              </button>
            </div>
          )}
        </>
      )}
      {syncError && (
        <div className="wr-error" style={{ marginTop: 12, marginBottom: 0 }}>
          The Salesforce report&apos;s last send was refused: {syncError.replace(/\.?$/, ".")}
          {!sample && syncedAt && ` Showing the numbers from ${asOf(syncedAt)}.`}
        </div>
      )}
      {expensesSyncError && (
        <div className="wr-error" style={{ marginTop: 12, marginBottom: 0 }}>
          The QuickBooks report&apos;s last send was refused: {expensesSyncError.replace(/\.?$/, ".")}
          {expensesSyncedAt && ` Showing the expenses from ${asOf(expensesSyncedAt)}.`}
        </div>
      )}
      {editingExpenses && (
        <EditExpensesModal
          year={year}
          now={now}
          fromQuickbooks={!!expensesSyncedAt}
          onClose={() => setEditingExpenses(false)}
          onSaved={() => {
            setEditingExpenses(false);
            onExpensesSaved();
          }}
        />
      )}
    </section>
  );
}

/** Months of `year` that have begun, by `now`. */
function monthsBegun(year: number, now: Date): string[] {
  const today = easternDate(now);
  const thisYear = Number(today.slice(0, 4));
  const last = year < thisYear ? 12 : year === thisYear ? Number(today.slice(5, 7)) : 0;
  return Array.from({ length: last }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
}

function EditExpensesModal({
  year,
  now,
  fromQuickbooks,
  onClose,
  onSaved,
}: {
  year: number;
  now: Date;
  /** The expenses come from QuickBooks: a change made here lasts until its next send. */
  fromQuickbooks: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const months = monthsBegun(year, now);
  // A month's expenses are known once it's over: last month to start with.
  const [month, setMonth] = useState(months[Math.max(0, months.length - 2)] ?? "");
  const [entries, setEntries] = useState<ExpenseEntry[] | null>(null);
  const [projections, setProjections] = useState<ExpenseProjection[]>([]);
  const [values, setValues] = useState<Record<ExpenseCategory, string> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/internal/war-room/expenses?year=${year}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data?.error ?? `HTTP ${r.status}`);
        if (live) {
          setEntries(data.expenses ?? []);
          setProjections(data.projections ?? []);
        }
      })
      .catch((e) => live && setError(`Couldn't load expenses: ${e instanceof Error ? e.message : String(e)}`));
    return () => {
      live = false;
    };
  }, [year]);

  // The month's saved amounts, filled in when the month or the list changes.
  useEffect(() => {
    if (!entries) return;
    setValues(
      Object.fromEntries(
        EXPENSE_CATEGORIES.map((c) => {
          const e = entries.find((x) => x.month === month && x.category === c);
          return [c, e ? String(e.amount) : ""];
        }),
      ) as Record<ExpenseCategory, string>,
    );
  }, [entries, month]);

  const num = (s: string) => Number(s.replace(/[$,\s]/g, ""));

  async function save() {
    if (!values) return;
    const amounts: Record<string, number | null> = {};
    for (const c of EXPENSE_CATEGORIES) {
      const v = values[c].trim();
      if (v === "") {
        amounts[c] = null;
        continue;
      }
      const n = num(v);
      // Below zero is a refund, as QuickBooks shows one.
      if (!Number.isFinite(n)) {
        setError(`${EXPENSE_LABELS[c]}: enter a dollar amount, or leave it blank`);
        return;
      }
      amounts[c] = n;
    }
    setSaving(true);
    setError(null);
    try {
      const r = await fetch("/api/internal/war-room/expenses", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month, amounts }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data?.error ?? `HTTP ${r.status}`);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  }

  const total = values ? EXPENSE_CATEGORIES.reduce((s, c) => s + (num(values[c]) || 0), 0) : 0;
  const monthProjections = projections.filter((p) => p.month === month);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`${year} expenses`}>
        <h3>Expenses</h3>
        <p className="text-muted text-sm" style={{ marginTop: -12, marginBottom: 16 }}>
          {fromQuickbooks
            ? "These come from QuickBooks every morning, sorted by account. Taxes are left off. A change made here lasts until the next QuickBooks pull: to change a number for good, change it in QuickBooks."
            : "Whole dollars for the month. Marketing is the ad spend. Leave a category blank if it has nothing yet: profit counts through the last month with any expense entered."}
        </p>
        {months.length === 0 ? (
          <div className="wr-empty">{year} hasn&apos;t begun.</div>
        ) : (
          <>
            <div className="form-group">
              <label htmlFor="expenses-month">Month</label>
              <select id="expenses-month" className="form-input" value={month} onChange={(e) => setMonth(e.target.value)}>
                {months.map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                  </option>
                ))}
              </select>
            </div>
            {!values ? (
              !error && <div className="wr-empty">Loading…</div>
            ) : (
              <div className="form-row">
                {EXPENSE_CATEGORIES.map((c) => (
                  <div className="form-group" key={c}>
                    <label htmlFor={`expense-${c}`}>{EXPENSE_LABELS[c]}</label>
                    <input
                      id={`expense-${c}`}
                      className="form-input"
                      inputMode="decimal"
                      value={values[c]}
                      placeholder="Dollars"
                      onChange={(e) => setValues({ ...values, [c]: e.target.value })}
                    />
                  </div>
                ))}
              </div>
            )}
            {values && <p className="text-muted text-sm">Total {money(total)}</p>}
            {values && monthProjections.length > 0 && (
              <p className="text-muted text-sm">
                {/* The month in progress is counted whole (Jeff, 2026-12-21); one that is over, only where QuickBooks is behind. */}
                {monthProjections.some((p) => p.wholeMonth)
                  ? `${monthLabel(month)} isn't over. The War Room counts the whole month's estimate for `
                  : `QuickBooks looks behind for ${monthLabel(month)}. Until it catches up, the War Room uses an estimate for `}
                {monthProjections
                  .map(
                    (p) =>
                      `${EXPENSE_LABELS[p.category]}: ${dollars(p.estimate)} ${p.wholeMonth ? "where QuickBooks has" : "instead of"} ${dollars(p.actual)}${
                        p.wholeMonth ? " so far" : ""
                      }${
                        p.adSpend === undefined
                          ? " (the usual figure)"
                          : p.wholeMonth
                            ? ` (Google Ads spend at the rate it is running, ${dollars(p.adSpend)}, plus the usual other marketing)`
                            : ` (Google Ads spend of ${dollars(p.adSpend)} plus the usual other marketing)`
                      }`,
                  )
                  .join("; ")}
                . The numbers above are what QuickBooks has.
              </p>
            )}
          </>
        )}
        {error && <div className="wr-error">{error}</div>}
        <div className="modal-actions">
          <button className="btn btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={save} disabled={saving || !values || months.length === 0}>
            {saving ? "Saving…" : "Save Expenses"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// BY SITE / BY SALESPERSON
// ============================================================

export function BreakdownCard({
  year,
  bySite,
  bySalesperson,
  sample,
  loading,
}: {
  year: number;
  bySite: BreakdownRow[];
  bySalesperson: BreakdownRow[];
  sample: boolean;
  loading: boolean;
}) {
  return (
    <section className="card wr-card">
      <div className="wr-card-head">
        <span className="wr-card-icon">
          <BreakdownIcon />
        </span>
        <h3>Booked {year}</h3>
      </div>
      {loading ? (
        <div className="wr-empty">Loading…</div>
      ) : sample ? (
        <div className="wr-empty">By site and by salesperson arrive with the Salesforce report.</div>
      ) : (
        <>
          <BreakdownTable heading="Site" rows={bySite} />
          <div style={{ height: 16 }} />
          <BreakdownTable heading="Salesperson" rows={bySalesperson} />
        </>
      )}
    </section>
  );
}

const NUM: React.CSSProperties = { textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };

function BreakdownTable({ heading, rows }: { heading: string; rows: BreakdownRow[] }) {
  return (
    <div className="table-wrapper">
      <table>
        <thead>
          <tr>
            <th>{heading}</th>
            <th style={NUM} title="Contracts booked">
              Contracts
            </th>
            <th style={NUM}>Pre-Split</th>
            <th style={NUM}>Post-Split</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={4} className="text-muted">
                No contracts booked yet.
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={r.name}>
                <td>{r.name}</td>
                <td style={NUM}>{r.contracts.toLocaleString()}</td>
                <td style={NUM}>{money(r.preSplit)}</td>
                <td style={NUM}>{money(r.postSplit)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
