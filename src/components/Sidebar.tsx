"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { onFailedCount, clearFailed, onLeadEvent } from "@/lib/lead-events";

const navItems = [
  { href: "/dashboard", label: "Overview", icon: "\u2302" },
  { href: "/dashboard/leads", label: "Form Submissions", icon: "\u2630" },
  { href: "/dashboard/email-hub/drafts", label: "Email", icon: "\u2709" },
  { href: "/dashboard/floor-plans", label: "Floor Plans", icon: "\u25A6" },
  { href: "/dashboard/listings", label: "Listings", icon: "\u2616" },
  { href: "/dashboard/community-alerts", label: "Community Alerts", icon: "\u2691" },
  { href: "/dashboard/agents", label: "Agents", icon: "\u263A" },
  { href: "/dashboard/reviews", label: "Reviews", icon: "\u2605" },
];

export default function Sidebar({
  mobileOpen,
  onClose,
}: {
  mobileOpen: boolean;
  onClose: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [failedBadge, setFailedBadge] = useState(0);
  const [draftCount, setDraftCount] = useState(0);
  const [floorPlanCount, setFloorPlanCount] = useState(0);
  const [listingErrorCount, setListingErrorCount] = useState(0);
  const [campaignAlertCount, setCampaignAlertCount] = useState(0);
  const [builderErrorCount, setBuilderErrorCount] = useState(0);
  const [communityAlertCount, setCommunityAlertCount] = useState(0);

  useEffect(() => {
    return onFailedCount(setFailedBadge);
  }, []);

  // Clear failed count when user is on the leads page
  useEffect(() => {
    if (pathname === "/dashboard/leads") {
      clearFailed();
    }
  }, [pathname]);

  // Poll for pending draft count
  useEffect(() => {
    function fetchDraftCount() {
      fetch("/api/internal/email-hub/drafts?status=drafted&is_simulation=false&limit=50")
        .then((r) => r.json())
        .then((data) => {
          if (Array.isArray(data)) setDraftCount(data.length);
        })
        .catch(() => {});
    }
    fetchDraftCount();
    const interval = setInterval(fetchDraftCount, 15_000);
    return () => clearInterval(interval);
  }, []);

  // Poll for pending floor plan change count
  useEffect(() => {
    function fetchFloorPlanCount() {
      // The badge counts plans, all of them: a list capped at two hundred
      // rows read "200" with more waiting (Jeff, 2026-09-26).
      fetch("/api/internal/floorplans/changes?status=pending&count=plans")
        .then((r) => r.json())
        .then((data) => {
          if (typeof data?.plans === "number") setFloorPlanCount(data.plans);
        })
        .catch(() => {});
    }
    fetchFloorPlanCount();
    const interval = setInterval(fetchFloorPlanCount, 30_000);
    // The queue emptied: the badge goes with the fireworks, not up to half a minute later.
    const unsub = onLeadEvent((event) => {
      if (event.type === "floorplans_cleared") fetchFloorPlanCount();
    });
    return () => {
      clearInterval(interval);
      unsub();
    };
  }, []);

  // Poll for open email campaign alerts: a tracked floor plan changed on a site
  useEffect(() => {
    function fetchCampaignAlerts() {
      fetch("/api/internal/floorplans/tasks")
        .then((r) => r.json())
        .then((data) => {
          if (Array.isArray(data)) setCampaignAlertCount(data.length);
        })
        .catch(() => {});
    }
    fetchCampaignAlerts();
    const interval = setInterval(fetchCampaignAlerts, 30_000);
    return () => clearInterval(interval);
  }, []);

  // Poll for builder connections whose last run failed and nobody dismissed
  // (Jeff, 2026-09-22): a broken connection is a number on the menu, the
  // same as a pending change or a campaign alert.
  useEffect(() => {
    function fetchBuilderErrors() {
      fetch("/api/internal/floorplans/connections/troubled")
        .then((r) => r.json())
        .then((data) => {
          setBuilderErrorCount(typeof data?.count === "number" ? data.count : 0);
        })
        .catch(() => {});
    }
    fetchBuilderErrors();
    const interval = setInterval(fetchBuilderErrors, 30_000);
    return () => clearInterval(interval);
  }, []);

  // Poll for listing errors nobody has dismissed yet
  useEffect(() => {
    function fetchListingErrorCount() {
      fetch("/api/internal/listings/errors?limit=0")
        .then((r) => r.json())
        .then((data) => {
          setListingErrorCount(typeof data?.count === "number" ? data.count : 0);
        })
        .catch(() => {});
    }
    fetchListingErrorCount();
    const interval = setInterval(fetchListingErrorCount, 30_000);
    return () => clearInterval(interval);
  }, []);

  // Poll for open community alerts: a neighborhood sold out or turned up
  // new, and its website to-do list is not finished (Jeff, 2026-10-17).
  useEffect(() => {
    function fetchCommunityAlerts() {
      fetch("/api/internal/community-alerts?count=1")
        .then((r) => r.json())
        .then((data) => {
          setCommunityAlertCount(typeof data?.count === "number" ? data.count : 0);
        })
        .catch(() => {});
    }
    fetchCommunityAlerts();
    const interval = setInterval(fetchCommunityAlerts, 30_000);
    // An alert marked complete: the badge goes with the fireworks.
    const unsub = onLeadEvent((event) => {
      if (event.type === "community_sold_out_done" || event.type === "community_new_neighborhood_done" || event.type === "community_schools_done" || event.type === "community_fee_check_done") fetchCommunityAlerts();
    });
    return () => {
      clearInterval(interval);
      unsub();
    };
  }, []);

  async function handleLogout() {
    await fetch("/api/internal/logout", { method: "POST" });
    router.push("/login");
  }

  function isActive(href: string) {
    if (href === "/dashboard") return pathname === href;
    // The campaign is a tab of Floor Plans (Jeff, 2026-09-21), so Floor
    // Plans is lit for it too.
    return pathname?.startsWith(href) ?? false;
  }

  return (
    <>
      {/* Mobile overlay */}
      {mobileOpen && (
        <div className="sidebar-overlay" onClick={onClose} />
      )}
      <aside className={`sidebar${mobileOpen ? " sidebar-open" : ""}`}>
        <div className="sidebar-brand">
          <img
            src="/logo.png"
            alt="Life at Lakewood"
            style={{ width: 48, height: 48, marginBottom: 8 }}
          />
          <h1>Life At Lakewood</h1>
        </div>
        <ul className="sidebar-nav">
          {navItems.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                className={isActive(item.href) ? "active" : ""}
                onClick={onClose}
                style={{ position: "relative" }}
              >
                <span className="nav-icon">{item.icon}</span>
                {item.label}
                <span className="nav-badges">
                {item.href === "/dashboard/leads" && failedBadge > 0 && (
                  <span className="nav-badge">{failedBadge}</span>
                )}
                {item.href === "/dashboard/email-hub/drafts" && draftCount > 0 && (
                  <span className="nav-badge">{draftCount}</span>
                )}
                {item.href === "/dashboard/floor-plans" && floorPlanCount > 0 && (
                  <span className="nav-badge">{floorPlanCount}</span>
                )}
                {item.href === "/dashboard/floor-plans" && campaignAlertCount > 0 && (
                  <span
                    className="nav-badge"
                    style={{ background: "var(--warning, #b45309)" }}
                    title="Email campaign alerts: a tracked floor plan changed — see the Email Campaign tab"
                  >
                    {campaignAlertCount}
                  </span>
                )}
                {item.href === "/dashboard/floor-plans" && builderErrorCount > 0 && (
                  <span
                    className="nav-badge"
                    style={{ background: "var(--danger, #ef4444)" }}
                    title="Builder connections whose last run failed — see the Builder Connections tab"
                  >
                    {builderErrorCount}
                  </span>
                )}
                {item.href === "/dashboard/listings" && listingErrorCount > 0 && (
                  <span className="nav-badge">{listingErrorCount}</span>
                )}
                {item.href === "/dashboard/community-alerts" && communityAlertCount > 0 && (
                  <span
                    className="nav-badge"
                    style={{ background: "var(--warning, #b45309)" }}
                    title="Open community alerts: a neighborhood needs website work"
                  >
                    {communityAlertCount}
                  </span>
                )}
                </span>
              </Link>
            </li>
          ))}
          <li>
            <Link
              href="/dashboard/simulation"
              className={isActive("/dashboard/simulation") || pathname === "/dashboard/simulate" || pathname === "/dashboard/email-hub/simulate" ? "active" : ""}
              onClick={onClose}
            >
              <span className="nav-icon">{"\u2699"}</span>
              Simulation
            </Link>
          </li>
          <li>
            <Link
              href="/dashboard/war-room"
              className={isActive("/dashboard/war-room") ? "active" : ""}
              onClick={onClose}
            >
              <span className="nav-icon">{"\u25CE"}</span>
              War Room
            </Link>
          </li>
        </ul>
        <div className="sidebar-footer">
          <Link
            href="/dashboard/settings"
            className={`sidebar-logout${pathname?.startsWith("/dashboard/settings") || pathname?.startsWith("/dashboard/locations") ? " sidebar-footer-active" : ""}`}
            onClick={onClose}
          >
            <span className="nav-icon">{"\u2699"}</span>
            Settings
          </Link>
          <button onClick={handleLogout} className="sidebar-logout">
            <span className="nav-icon">{"\u2190"}</span>
            Log Out
          </button>
        </div>
      </aside>
    </>
  );
}
