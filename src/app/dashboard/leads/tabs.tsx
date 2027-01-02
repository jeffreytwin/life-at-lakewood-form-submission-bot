"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Simulation sits with the section it tests rather than on the menu as a
// page of its own (Jeff, 2027-01-01).
const TABS = [
  { href: "/dashboard/leads", label: "Submissions" },
  { href: "/dashboard/leads/simulate", label: "Simulate" },
];

export default function FormSubmissionTabs() {
  const pathname = usePathname();
  return (
    <div style={{ display: "flex", gap: 8, marginBottom: 20, flexWrap: "wrap" }}>
      {TABS.map((tab) => (
        <Link key={tab.href} href={tab.href} className={`btn btn-sm ${pathname === tab.href ? "btn-primary" : "btn-secondary"}`}>
          {tab.label}
        </Link>
      ))}
    </div>
  );
}
