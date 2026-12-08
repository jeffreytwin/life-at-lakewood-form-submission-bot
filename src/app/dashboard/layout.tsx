"use client";

import { useState } from "react";
import Sidebar from "@/components/Sidebar";
import RoutingToggle from "@/components/RoutingToggle";
import TestingModeNotice from "@/components/TestingModeNotice";
import StatusSoundMonitor from "@/components/StatusSoundMonitor";
import PixelFireworks from "@/components/PixelFireworks";
import EmailDraftSoundMonitor from "@/components/EmailDraftSoundMonitor";
import ListingsAlertMonitor from "@/components/ListingsAlertMonitor";
import CampaignAlertMonitor from "@/components/CampaignAlertMonitor";
import BuilderAlertMonitor from "@/components/BuilderAlertMonitor";
import CommunityAlertMonitor from "@/components/CommunityAlertMonitor";
import ReviewAnswerMonitor from "@/components/ReviewAnswerMonitor";
import ApprovalWritesNote from "@/components/ApprovalWritesNote";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="app-layout">
      {/* Mobile header with hamburger */}
      <header className="mobile-header">
        <button
          className="hamburger-btn"
          onClick={() => setMobileOpen(true)}
          aria-label="Open menu"
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="3" y1="6" x2="21" y2="6" />
            <line x1="3" y1="12" x2="21" y2="12" />
            <line x1="3" y1="18" x2="21" y2="18" />
          </svg>
        </button>
        <span className="mobile-header-title">Life at Lakewood</span>
      </header>
      <Sidebar mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
      <main className="main-content">{children}</main>
      <RoutingToggle />
      <TestingModeNotice />
      <StatusSoundMonitor />
      <PixelFireworks />
      <EmailDraftSoundMonitor />
      <ListingsAlertMonitor />
      <CampaignAlertMonitor />
      <BuilderAlertMonitor />
      <CommunityAlertMonitor />
      <ReviewAnswerMonitor />
      <ApprovalWritesNote />
    </div>
  );
}
