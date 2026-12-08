"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { Location } from "@/lib/supabase/types";

const CHANGE_EVENT = "testing-mode-changed";

/** The Locations page calls this after flipping a switch, so the notice follows. */
export function announceTestingModeChange() {
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** "A", "A and B", "A, B and C". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * A reminder on every dashboard page while any location is in testing mode.
 *
 * Testing mode holds back real form submissions too, so a switch left on by
 * accident would quietly cost leads. The notice names the locations and links
 * to the page where the switch is.
 */
export default function TestingModeNotice() {
  const [names, setNames] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;

    function load() {
      fetch("/api/internal/locations")
        .then((r) => r.json())
        .then((data) => {
          if (cancelled || !Array.isArray(data)) return;
          setNames(
            (data as Location[])
              .filter((l) => l.testing_mode === true)
              .map((l) => l.name)
          );
        })
        .catch(() => {});
    }

    load();
    // Someone else may have flipped a switch; coming back to the tab re-checks.
    window.addEventListener(CHANGE_EVENT, load);
    window.addEventListener("focus", load);
    return () => {
      cancelled = true;
      window.removeEventListener(CHANGE_EVENT, load);
      window.removeEventListener("focus", load);
    };
  }, []);

  if (names.length === 0) return null;

  return (
    <Link
      href="/dashboard/locations"
      className="testing-mode-notice"
      title="Form submissions from these locations are saved as Test and not routed. Click to open Locations."
    >
      <span className="dot" />
      <span>
        Testing mode on for {joinNames(names)}: submissions are not routed
      </span>
    </Link>
  );
}
