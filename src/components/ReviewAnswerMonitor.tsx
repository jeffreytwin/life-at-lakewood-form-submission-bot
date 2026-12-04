"use client";

import { useCallback, useEffect, useRef } from "react";
import { emitLeadEvent } from "@/lib/lead-events";

interface ReviewSnapshot {
  id: string;
  client_first_name: string | null;
  client_last_name: string | null;
  agent_name: string | null;
  answer: "yes" | "no" | null;
}

const ANSWER_SOUND = "/sounds/metal-gear-victory.mp3";

/**
 * Watches for an agent answering the 5-star question and has the character
 * celebrate it, yes or no alike: an answer is what was asked for, and a no
 * is nobody's fault (Jeff, 2026-12-04). An answer later changed to the other
 * is celebrated again.
 */
export default function ReviewAnswerMonitor() {
  const known = useRef<Map<string, string> | null>(null);

  const poll = useCallback(async () => {
    try {
      const r = await fetch("/api/internal/reviews");
      const data = await r.json();
      if (data.error || !Array.isArray(data.requests)) return;
      const answered = (data.requests as ReviewSnapshot[]).filter((row) => row.answer);

      // First load: learn what is already answered, celebrate nothing.
      if (known.current === null) {
        known.current = new Map(answered.map((row) => [row.id, row.answer as string]));
        return;
      }

      const fresh = answered.filter((row) => known.current!.get(row.id) !== row.answer);
      known.current = new Map(answered.map((row) => [row.id, row.answer as string]));
      // One celebration at a time; a yes speaks first.
      const one = fresh.find((row) => row.answer === "yes") ?? fresh[0];
      if (!one) return;

      const audio = new Audio(ANSWER_SOUND);
      audio.volume = 0.6;
      audio.play().catch(() => {});
      emitLeadEvent({
        type: one.answer === "yes" ? "review_yes" : "review_no",
        leadName:
          `${one.client_first_name ?? ""} ${one.client_last_name ?? ""}`.trim() || "their client",
        agentName: one.agent_name ?? undefined,
      });
    } catch {
      // Network error: try again next time.
    }
  }, []);

  useEffect(() => {
    poll();
    const interval = setInterval(poll, 20000);
    const onVisible = () => {
      if (document.visibilityState === "visible") poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [poll]);

  return null;
}
