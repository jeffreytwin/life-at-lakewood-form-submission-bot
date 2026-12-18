"use client";

/**
 * Site joins and positive hand raises on the Overview page (Jeff,
 * 2026-12-14): one card per number, each site's count and all sites
 * together for the dates picked in the dropdown above them on the right (today,
 * yesterday, the last 7 or 30 days, this month, last month, this year or
 * a custom range), from the Salesforce reports the Zap sends every half
 * hour, as often as the chart above them (Jeff, 2026-12-18;
 * /api/internal/site-metrics). The page first asks with no range and
 * takes the one it is answered with: Today once the daily reports are
 * connected, This month before then. Each site carries its color from
 * across the hub. Until a number's first report arrives, its card says so
 * rather than showing zeros. Refresh, in each card's lower right, asks
 * Salesforce for all of them now (/api/internal/site-metrics/refresh). The
 * cards sit below the hand raise distribution chart (Jeff, 2026-12-15).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  RANGE_LABELS,
  RANGES,
  type MetricSummary,
  type RangeName,
  type SiteMetricsSummary,
} from "@/lib/site-metrics/summary";
import { siteColors } from "./listings/format";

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

/** A count, or a dash when it isn't known for these dates. */
const shown = (n: number | null) => (n === null ? "—" : n.toLocaleString("en-US"));

/**
 * A site's color across the hub, by its domain: "Life At Lakewood" is
 * lifeatlakewood.com's purple (as the Reviews page does it).
 */
const siteColor = (name: string) => siteColors(`${name.toLowerCase().replace(/[^a-z]/g, "")}.com`)?.solid ?? null;

/** "site_joins_days:Life At Parrish" → "Life At Parrish (daily)". */
const feedName = (feed: string) => `${feed.slice(feed.indexOf(":") + 1)}${feed.includes("_days:") ? " (daily)" : ""}`;

const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

function SiteMetricCard({
  label,
  data,
  failed,
  rangeName,
  refreshButton,
}: {
  label: string;
  data: MetricSummary | undefined;
  failed: boolean;
  rangeName: string;
  /** Sits in the card's lower right, whichever card is taller. */
  refreshButton: React.ReactNode;
}) {
  // Bars are each site's share of the card's largest count.
  const largest = Math.max(0, ...(data?.sites ?? []).map((s) => s.count ?? 0));
  return (
    <div className="card" style={{ display: "flex", flexDirection: "column" }}>
      <div className="card-header">
        <h3>{label}</h3>
        {data?.ready && data.syncedAt && <span className="text-muted text-sm">As of {asOf(data.syncedAt)}</span>}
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
                <th style={{ width: "40%" }} aria-hidden="true" />
                <th style={NUM}>{rangeName}</th>
              </tr>
            </thead>
            <tbody>
              {data.sites.map((s) => {
                const color = siteColor(s.site);
                const share = s.count && largest > 0 ? (s.count / largest) * 100 : 0;
                return (
                  <tr key={s.site}>
                    <td style={{ whiteSpace: "nowrap" }}>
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
                      <span style={{ color: color ?? undefined, fontWeight: 500 }}>{s.site}</span>
                    </td>
                    <td aria-hidden="true">
                      <div style={{ height: 4, borderRadius: 2, background: "var(--bg-input)", overflow: "hidden" }}>
                        <div
                          style={{
                            width: `${share}%`,
                            height: "100%",
                            borderRadius: 2,
                            background: color ?? "var(--text-muted)",
                          }}
                        />
                      </div>
                    </td>
                    <td style={NUM}>{shown(s.count)}</td>
                  </tr>
                );
              })}
              <tr style={{ fontWeight: 600, color: "var(--text-heading)" }}>
                <td>{data.total.site}</td>
                <td />
                <td style={NUM}>{shown(data.total.count)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      {data?.ready && data.awaitingDaily && (
        <p className="text-muted text-sm" style={{ marginTop: 8 }}>
          Day-by-day numbers arrive once the daily Salesforce reports are connected.
        </p>
      )}
      {data && data.errors.length > 0 && (
        <p className="text-muted text-sm" style={{ marginTop: 8 }} title={data.errors.map((e) => e.error).join("\n")}>
          The latest report didn&apos;t come through for {data.errors.map((e) => feedName(e.feed)).join(", ")}; showing
          the last good numbers.
        </p>
      )}
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "auto", paddingTop: 12 }}>{refreshButton}</div>
    </div>
  );
}

export default function SiteMetricsCards() {
  const [summary, setSummary] = useState<SiteMetricsSummary | null>(null);
  const [failed, setFailed] = useState(false);
  // The dropdown's choice; null until the first answer says which range it gave.
  const [choice, setChoice] = useState<RangeName | null>(null);
  const [custom, setCustom] = useState({ from: "", to: "" });
  // "asking" while Salesforce is being asked and the reports are on their way.
  const [pull, setPull] = useState<"idle" | "asking" | "failed">("idle");

  // What to ask for: no range at first; a custom range only once both dates
  // are filled in and in order (null: nothing to ask yet).
  const query =
    choice === null
      ? ""
      : choice !== "custom"
        ? `?range=${choice}`
        : isDay(custom.from) && isDay(custom.to) && custom.from <= custom.to
          ? `?range=custom&from=${custom.from}&to=${custom.to}`
          : null;
  // The query reads go by; and the one the numbers on screen came from.
  const queryRef = useRef<string | null>(query);
  const [loaded, setLoaded] = useState<string | null>(null);

  const refresh = useCallback(() => {
    const asked = queryRef.current;
    if (asked === null) return;
    fetch(`/api/internal/site-metrics${asked}`)
      .then((r) => r.json())
      .then((data) => {
        // An answer for dates no longer picked is dropped.
        if (queryRef.current !== asked) return;
        if (data.error) {
          setFailed(true);
          return;
        }
        setSummary(data);
        setFailed(false);
        if (asked === "") {
          // The first answer picks the range; these numbers already are it.
          setLoaded(`?range=${data.range}`);
          setChoice((c) => c ?? data.range);
        } else {
          setLoaded(asked);
        }
      })
      .catch(() => setFailed(true));
  }, []);

  // A new choice is read at once (unless its numbers are already on screen).
  useEffect(() => {
    queryRef.current = query;
    if (query !== null && query !== loaded) refresh();
  }, [query, loaded, refresh]);

  useEffect(() => {
    // The reports come every half hour; this picks each one up within five minutes.
    const interval = setInterval(refresh, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [refresh]);

  const pick = (value: RangeName) => {
    // A custom range starts from the dates on screen.
    if (value === "custom" && summary && !custom.from && !custom.to) setCustom({ from: summary.from, to: summary.to });
    setChoice(value);
  };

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
  // The numbers on screen are for other dates while the new ones load.
  const behind = choice !== null && query !== null && summary !== null && loaded !== query;
  // One pull refreshes both numbers, so either card's button does the same thing.
  const refreshButton = (
    <button
      className="btn btn-secondary btn-sm"
      onClick={pullNow}
      disabled={pull === "asking"}
      title="Ask Salesforce for the latest site joins and hand raises now"
    >
      {pull === "asking" ? "Refreshing..." : pull === "failed" ? "Refresh failed, try again" : "Refresh"}
    </button>
  );
  // The count column's heading: the range's name, or plain "Count" for a custom one.
  const rangeName = !summary ? "" : summary.range === "custom" ? "Count" : RANGE_LABELS[summary.range];
  return (
    <div className="mb-4">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 8,
        }}
      >
        {choice === "custom" && (
          <>
            <input
              type="date"
              className="form-input"
              style={{ width: "auto", fontSize: 12, padding: "4px 8px" }}
              aria-label="From"
              value={custom.from}
              max={custom.to || undefined}
              onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))}
            />
            <span className="text-muted text-sm">to</span>
            <input
              type="date"
              className="form-input"
              style={{ width: "auto", fontSize: 12, padding: "4px 8px" }}
              aria-label="To"
              value={custom.to}
              min={custom.from || undefined}
              onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))}
            />
          </>
        )}
        {/* Sized and placed like the Overview's own dates dropdown above. */}
        <select
          className="form-input"
          style={{ width: "auto", fontSize: 12, padding: "4px 8px" }}
          aria-label="Dates for site joins and hand raises"
          value={choice ?? ""}
          disabled={choice === null}
          onChange={(e) => pick(e.target.value as RangeName)}
        >
          {choice === null && <option value="">Loading...</option>}
          {RANGES.map((r) => (
            <option key={r} value={r}>
              {RANGE_LABELS[r]}
            </option>
          ))}
        </select>
      </div>
      <div className="grid-2" style={{ opacity: behind ? 0.6 : 1, transition: "opacity 0.15s" }}>
        <SiteMetricCard
          label="Site Joins"
          data={byMetric("site_joins")}
          failed={failed}
          rangeName={rangeName}
          refreshButton={refreshButton}
        />
        <SiteMetricCard
          label="Positive Hand Raises"
          data={byMetric("hand_raises")}
          failed={failed}
          rangeName={rangeName}
          refreshButton={refreshButton}
        />
      </div>
    </div>
  );
}
