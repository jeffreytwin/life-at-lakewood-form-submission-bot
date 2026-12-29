/**
 * Keeping the Commission Check Schedule's closings for the War Room (Jeff,
 * 2026-12-29: it is the basis for all realized income). One piece of work
 * for the two ways the report arrives:
 * - every night, in the send that drives the review texts
 *   (webhooks/upcoming-closings), which already carries the whole report;
 * - on the War Room's Refresh button, through the relay Zap, to a webhook
 *   of its own (webhooks/war-room/closings).
 *
 * The schedule is grouped by the month a closing is expected in and
 * doesn't give the day (parse-closing-schedule.ts). Where the booked
 * report has the same contract, its Estimated Close Date gives the day,
 * when it falls in the schedule's month; a closing neither can date keeps
 * the month's last day, and counts as closed once the month is over.
 *
 * A report that can't be read is refused and the reason kept for the War
 * Room's freshness line, the stored closings untouched. So is one with no
 * closings at all while closings are held for its dates, unless it is
 * January, when a new year's report can start out empty.
 */

import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { parseClosingSchedule, type ParsedClosingSchedule } from "./parse-closing-schedule";
import { easternParts } from "./sample-metrics";
import {
  CLOSINGS_FEED,
  bookedEstimatedCloseDates,
  countScheduledClosings,
  recordSyncError,
  recordSyncSuccess,
  replaceScheduledClosings,
  saveClosingScheduleReportId,
} from "./store";

export interface ClosingScheduleSync {
  /** False when the report was refused or couldn't be saved; `error` says why */
  ok: boolean;
  /** 422: the report itself is the trouble. 500: saving it was. */
  status: 200 | 422 | 500;
  error: string | null;
  closings: number;
  removed: number;
  /** The dates the report was taken to cover */
  window: { from: string; to: string } | null;
  problems: string[];
  /** The headings the report has, to put a missing one right */
  columns: string[];
}

/** Kept on the War Room page; a failure to keep it is only logged. */
async function noteFailure(message: string): Promise<void> {
  try {
    await recordSyncError(CLOSINGS_FEED, message);
  } catch (error) {
    logger.error("War Room: recording a closing schedule failure failed", { message, error: describeError(error) });
  }
}

/** Reads the report and keeps its closings. Never throws. */
export async function syncClosingSchedule(report: unknown, now: Date = new Date()): Promise<ClosingScheduleSync> {
  let parsed: ParsedClosingSchedule;
  try {
    parsed = parseClosingSchedule(report);
  } catch (error) {
    // Nothing a report holds should stop the send it arrived in (the review texts ride on the same one).
    parsed = { rows: [], window: null, monthOnly: [], problems: [], error: `The report couldn't be read: ${describeError(error)}`, columns: [], reportId: null };
  }
  const outcome = (over: Partial<ClosingScheduleSync>): ClosingScheduleSync => ({
    ok: false,
    status: 422,
    error: null,
    closings: 0,
    removed: 0,
    window: parsed.window,
    problems: parsed.problems,
    columns: parsed.columns,
    ...over,
  });
  try {
    let refusal = parsed.error;
    if (!refusal && parsed.rows.length === 0 && parsed.window && easternParts(now).month !== 1) {
      const held = await countScheduledClosings(parsed.window);
      if (held > 0) refusal = `The report has no closings, but ${held} are held for ${parsed.window.from} to ${parsed.window.to}; kept them`;
    }
    if (refusal) {
      logger.error("War Room: closing schedule refused", { error: refusal, columns: parsed.columns, problems: parsed.problems });
      await noteFailure(refusal);
      return outcome({ error: refusal });
    }

    // The day within the month, from the booked report, for the closings the schedule only gives a month for.
    if (parsed.monthOnly.length > 0) {
      let undated = parsed.monthOnly.length;
      try {
        const known = await bookedEstimatedCloseDates(parsed.monthOnly.map((c) => c.id));
        const byId = new Map(parsed.rows.map((r) => [r.salesforce_opportunity_id, r]));
        for (const { id, month } of parsed.monthOnly) {
          const day = known.get(id);
          const row = byId.get(id);
          if (row && day?.startsWith(`${month}-`)) {
            row.estimated_close_date = day;
            undated--;
          }
        }
      } catch (error) {
        logger.warn("War Room: reading the booked report's Estimated Close Dates failed", { error: describeError(error) });
      }
      if (undated > 0) {
        parsed.problems.push(
          `${undated} ${undated === 1 ? "closing has" : "closings have"} only a month to go by (no Closing Date in it, and not in the booked report): taken as the month's last day`,
        );
      }
    }

    const { removed } = await replaceScheduledClosings(parsed.window, parsed.rows);
    await recordSyncSuccess(CLOSINGS_FEED, parsed.rows.length);
    // The report's own id, for the War Room's Refresh button (relay.ts,
    // closingScheduleReport). Not being able to keep it doesn't undo the sync.
    if (parsed.reportId) {
      await saveClosingScheduleReportId(parsed.reportId).catch((error) =>
        logger.warn("War Room: keeping the closing schedule report's id failed", { error: describeError(error) }),
      );
    }
    logger.info("War Room: closing schedule synced", { closings: parsed.rows.length, removed, window: parsed.window, problems: parsed.problems });
    return outcome({ ok: true, status: 200, closings: parsed.rows.length, removed });
  } catch (error) {
    const why = `Saving the report failed: ${describeError(error)}`;
    logger.error("War Room: closing schedule sync failed", { error: describeError(error) });
    await noteFailure(why);
    return outcome({ status: 500, error: why });
  }
}
