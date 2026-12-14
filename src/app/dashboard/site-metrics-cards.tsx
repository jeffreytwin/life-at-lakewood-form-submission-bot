"use client";

/**
 * Site joins and positive hand raises on the Overview page (Jeff,
 * 2026-12-14): one card per number, every site's this month, last month
 * and year to date and all sites together, from the Salesforce reports
 * the Zap sends daily (/api/internal/site-metrics). Until a number's first
 * report arrives, its card says so rather than showing zeros. Refresh asks
 * Salesforce for all of them now (/api/internal/site-metrics/refresh).
 */

import { useCallback, useEffect, useState } from "react";
import type { MetricSummary, SiteMetricsSummary } from "@/lib/site-metrics/summary";

const NUM: React.CSSProperties = { textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };

/** "Dec 14, 7:02 AM" in Eastern time. */
const asOf = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

/** A site's count, or a dash when its report has never come through. */
const shown = (n: number | null, synced: boolean) => (!synced || n === null ? "—" : n.toLocaleString("en-US"));

function SiteMetricCard({
  label,
  data,
  failed,
  action,
}: {
  label: string;
  data: MetricSummary | undefined;
  failed: boolean;
  action?: React.ReactNode;
}) {
  return (
    <div className="card">
      <div className="card-header">
        <h3>{label}</h3>
        <span style={{ display: "flex", alignItems: "center", gap: 12 }}>
          {data?.ready && data.syncedAt && <span className="text-muted text-sm">As of {asOf(data.syncedAt)}</span>}
          {action}
        </span>
      </div>
      {!data ? (
        <p className="text-muted text-sm">{failed ? "Couldn't load these numbers" : "Loading..."}</p>
      ) : !data.ready ? (
        <p className="text-muted text-sm">Arrives with the Salesforce reports</p>
      ) : (
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Site</th>
                <th style={NUM}>This Month</th>
                <th style={NUM}>Last Month</th>
                <th style={NUM}>Year to Date</th>
              </tr>
            </thead>
            <tbody>
              {data.sites.map((s) => (
                <tr key={s.site}>
                  <td>{s.site}</td>
                  <td style={NUM}>{shown(s.thisMonth, !!s.syncedAt)}</td>
                  <td style={NUM}>{shown(s.lastMonth, !!s.syncedAt)}</td>
                  <td style={NUM}>{shown(s.yearToDate, !!s.syncedAt)}</td>
                </tr>
              ))}
              <tr style={{ fontWeight: 600, color: "var(--text-heading)" }}>
                <td>{data.total.site}</td>
                <td style={NUM}>{shown(data.total.thisMonth, true)}</td>
                <td style={NUM}>{shown(data.total.lastMonth, true)}</td>
                <td style={NUM}>{shown(data.total.yearToDate, true)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      {data && data.errors.length > 0 && (
        <p className="text-muted text-sm" style={{ marginTop: 8 }} title={data.errors.map((e) => e.error).join("\n")}>
          The latest report didn&apos;t come through for{" "}
          {data.errors.map((e) => e.feed.slice(e.feed.indexOf(":") + 1)).join(", ")}; showing the last good numbers.
        </p>
      )}
    </div>
  );
}

export default function SiteMetricsCards() {
  const [summary, setSummary] = useState<SiteMetricsSummary | null>(null);
  const [failed, setFailed] = useState(false);
  // "asking" while Salesforce is being asked and the reports are on their way.
  const [pull, setPull] = useState<"idle" | "asking" | "failed">("idle");

  const refresh = useCallback(() => {
    fetch("/api/internal/site-metrics")
      .then((r) => r.json())
      .then((data) => {
        if (data.error) setFailed(true);
        else {
          setSummary(data);
          setFailed(false);
        }
      })
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    refresh();
    // The reports come daily; a few refreshes an hour is plenty.
    const interval = setInterval(refresh, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [refresh]);

  // The reports come back through the Zap over the next several seconds, so
  // the numbers are read again a few times before the button frees up.
  const pullNow = useCallback(async () => {
    setPull("asking");
    try {
      const r = await fetch("/api/internal/site-metrics/refresh", { method: "POST" });
      if (!r.ok) throw new Error(String(r.status));
      for (const wait of [8000, 12000, 20000]) {
        await new Promise((done) => setTimeout(done, wait));
        refresh();
      }
      setPull("idle");
    } catch {
      setPull("failed");
    }
  }, [refresh]);

  const byMetric = (metric: MetricSummary["metric"]) => summary?.metrics.find((m) => m.metric === metric);
  return (
    <div className="grid-2 mb-4">
      <SiteMetricCard
        label="Site Joins"
        data={byMetric("site_joins")}
        failed={failed}
        action={
          <button
            className="btn btn-secondary btn-sm"
            onClick={pullNow}
            disabled={pull === "asking"}
            title="Ask Salesforce for the latest site joins and hand raises now"
          >
            {pull === "asking" ? "Refreshing..." : pull === "failed" ? "Refresh failed, try again" : "Refresh"}
          </button>
        }
      />
      <SiteMetricCard label="Positive Hand Raises" data={byMetric("hand_raises")} failed={failed} />
    </div>
  );
}
