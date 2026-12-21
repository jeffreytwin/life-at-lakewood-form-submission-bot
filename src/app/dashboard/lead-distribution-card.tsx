"use client";

/**
 * "Overall Hand Raise Distribution This Month": each agent's hand raises
 * this month, from Salesforce (/api/internal/lead-distribution), read again
 * every five minutes. On the Overview page and, since 2026-12-15, under the
 * drafts on Email Drafts, where Jeff checks it when CCing an agent: there
 * only while a draft is waiting.
 */

import { useCallback, useEffect, useState } from "react";

interface LeadDistEntry {
  agentName: string;
  leadCount: number;
}

interface LeadDistribution {
  distribution: LeadDistEntry[];
  asOf: string | null;
}

export default function LeadDistributionCard({ style }: { style?: React.CSSProperties }) {
  const [leadDist, setLeadDist] = useState<LeadDistribution | null>(null);
  const [leadDistLoading, setLeadDistLoading] = useState(true);

  // "Loading" only shows before the first answer, so it is never set back to true.
  const refreshLeadDist = useCallback(() => {
    fetch("/api/internal/lead-distribution")
      .then((r) => r.json())
      .then((data) => {
        if (!data.error) setLeadDist(data);
      })
      .catch(() => {})
      .finally(() => setLeadDistLoading(false));
  }, []);

  useEffect(() => {
    refreshLeadDist();
    const interval = setInterval(refreshLeadDist, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [refreshLeadDist]);

  return (
    <div className="card mb-4" style={style}>
      <div className="card-header">
        <h3>Overall Hand Raise Distribution This Month</h3>
        {leadDist?.asOf && (
          <span className="text-muted text-sm">
            As of{" "}
            {new Date(leadDist.asOf).toLocaleString("en-US", {
              timeZone: "America/New_York",
              hour: "numeric",
              minute: "2-digit",
              hour12: true,
            })}
          </span>
        )}
      </div>
      {leadDistLoading && !leadDist ? (
        <div className="empty-state" style={{ padding: "32px 20px" }}>
          <p>Loading from Salesforce...</p>
        </div>
      ) : !leadDist ? (
        <div className="empty-state" style={{ padding: "32px 20px" }}>
          <p>
            Could not load lead distribution data.
          </p>
        </div>
      ) : leadDist.distribution.length === 0 ? (
        // Styled like the drafts' ready-for-incoming state (Jeff, 2026-10-01).
        <div className="mission-complete">
          <div className="mission-complete-title">READY TO TRACK HAND RAISES</div>
          <p>This month&apos;s hand raise distribution will appear here as forms come in.</p>
        </div>
      ) : (
        <LeadDistributionChart data={leadDist.distribution} />
      )}
    </div>
  );
}

/* ── Bar Chart Component ─────────────────────────────────────── */

function LeadDistributionChart({ data }: { data: LeadDistEntry[] }) {
  const maxCount = Math.max(...data.map((d) => d.leadCount), 1);
  // Round the y-axis ceiling up to the nearest multiple of 5
  const yCeil = Math.ceil(maxCount / 5) * 5;
  const ticks: number[] = [];
  for (let i = 0; i <= yCeil; i += 5) ticks.push(i);

  const barColor = "#4ade80"; // green matching the Salesforce report
  const chartHeight = 220;

  return (
    <div className="chart-mobile-scroll">
      <div
        className="chart-mobile-scroll-inner"
        style={{ position: "relative", ["--chart-bar-count" as string]: data.length }}
      >
      {/* Y-axis labels + grid lines */}
      <div
        style={{
          position: "relative",
          marginLeft: 40,
          marginRight: 12,
          height: chartHeight,
        }}
      >
        {ticks.map((tick) => {
          const bottom = (tick / yCeil) * 100;
          return (
            <div key={tick} style={{ position: "absolute", bottom: `${bottom}%`, left: -40, right: 0 }}>
              <span
                className="text-muted"
                style={{
                  position: "absolute",
                  left: 0,
                  top: -7,
                  fontSize: 11,
                  width: 30,
                  textAlign: "right",
                }}
              >
                {tick}
              </span>
              <div
                style={{
                  marginLeft: 36,
                  borderTop: "1px solid var(--border)",
                  opacity: tick === 0 ? 0.6 : 0.3,
                }}
              />
            </div>
          );
        })}

        {/* Bars */}
        <div
          style={{
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "space-around",
            height: "100%",
            marginLeft: 36,
            position: "relative",
            zIndex: 1,
          }}
        >
          {data.map((d) => {
            const pct = (d.leadCount / yCeil) * 100;
            return (
              <div
                key={d.agentName}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "flex-end",
                  flex: 1,
                  maxWidth: 64,
                  height: "100%",
                }}
              >
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    color: "var(--text-heading)",
                    marginBottom: 4,
                  }}
                >
                  {d.leadCount}
                </span>
                <div
                  style={{
                    width: "60%",
                    minWidth: 28,
                    height: `${pct}%`,
                    background: barColor,
                    borderRadius: "4px 4px 0 0",
                    transition: "height 0.3s ease",
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* X-axis labels */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-around",
          marginLeft: 76,
          marginRight: 12,
          marginTop: 8,
        }}
      >
        {data.map((d) => (
          <div
            key={d.agentName}
            style={{
              flex: 1,
              maxWidth: 64,
              textAlign: "center",
              fontSize: 11,
              color: "var(--text-muted)",
              lineHeight: 1.3,
              overflow: "hidden",
            }}
          >
            {d.agentName.split(" ").map((part, i) => (
              <div key={i}>{part}</div>
            ))}
          </div>
        ))}
      </div>

      <div
        className="text-muted"
        style={{ textAlign: "center", fontSize: 11, marginTop: 12 }}
      >
        Lead Owner
      </div>
      </div>
    </div>
  );
}
