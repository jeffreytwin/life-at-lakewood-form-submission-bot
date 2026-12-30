"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { COMMANDER, type Recommendation, type RecommendationBoard } from "@/lib/war-room/recommendations";
import { FoldHead, useFold } from "./bands";
import { MedalIcon } from "./icons";

/**
 * AI Recommendations (Jeff, 2026-12-29): the commander's briefing on every
 * War Room number and on the form submissions and emails, one insight to a
 * card. He writes a new one each Monday morning, and at the New Briefing
 * button. An insight is kept, which holds it here through later briefings,
 * or removed, which can be undone for thirty days; one left alone gives
 * way to the next briefing's.
 */

const PATH = "/api/internal/war-room/recommendations";
/** How often a run at work is looked in on */
const POLL_MS = 5000;

type Pose = "idle" | "talking" | "thinking";

const POSE_ALT: Record<Pose, string> = {
  idle: `${COMMANDER}, a bearded commando in a red headband, hands on his hips`,
  talking: `${COMMANDER}, a bearded commando in a red headband, talking with one finger raised`,
  thinking: `${COMMANDER}, a bearded commando in a red headband, hand to his beard, thinking`,
};

function Commander({ pose }: { pose: Pose }) {
  return (
    <figure className="wr-co">
      <picture>
        <source media="(prefers-reduced-motion: reduce)" srcSet={`/war-room/commander/${pose}.png`} />
        <img src={`/war-room/commander/${pose}.gif`} alt={POSE_ALT[pose]} width={336} height={396} />
      </picture>
      <figcaption>{COMMANDER}</figcaption>
    </figure>
  );
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });

const IMPACT_LABELS = { high: "High impact", medium: "Medium impact", low: "Low impact" } as const;

function InsightCard({
  insight: r,
  busy,
  onStatus,
}: {
  insight: Recommendation;
  busy: boolean;
  onStatus: (id: string, status: "open" | "kept" | "removed") => void;
}) {
  const kept = r.status === "kept";
  return (
    <li className={`wr-rec${kept ? " wr-rec-kept" : ""}`}>
      <div className="wr-rec-top">
        <span className="wr-rec-area">{r.area}</span>
        <span className={`wr-chip wr-chip-${r.impact}`}>{IMPACT_LABELS[r.impact]}</span>
        {kept && <span className="wr-rec-date">Kept, from {day(r.createdAt)}</span>}
      </div>
      <h4>{r.headline}</h4>
      <p>{r.insight}</p>
      <dl>
        <dt>Orders</dt>
        <dd>{r.orders}</dd>
        <dt>Payoff</dt>
        <dd>{r.payoff}</dd>
      </dl>
      <div className="wr-rec-actions">
        <button
          type="button"
          className={`btn btn-sm ${kept ? "wr-rec-keep-on" : "btn-secondary"}`}
          aria-pressed={kept}
          aria-label={`Keep: ${r.headline}`}
          title={kept ? "Let it go when the next briefing comes in" : "Hold on to it through later briefings"}
          disabled={busy}
          onClick={() => onStatus(r.id, kept ? "open" : "kept")}
        >
          {kept ? "✓ Kept" : "Keep"}
        </button>
        <button type="button" className="btn btn-sm btn-secondary" aria-label={`Remove: ${r.headline}`} disabled={busy} onClick={() => onStatus(r.id, "removed")}>
          Remove
        </button>
      </div>
    </li>
  );
}

export function AiRecommendations() {
  const fold = useFold(true);
  const [board, setBoard] = useState<RecommendationBoard | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [removedOpen, setRemovedOpen] = useState(false);
  const [talking, setTalking] = useState(false);
  const saidRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch(PATH);
      const data = await r.json();
      if (!r.ok) throw new Error(data?.error ?? `HTTP ${r.status}`);
      setBoard(data);
      setProblem(null);
      return true;
    } catch (e) {
      // What was on screen stays there.
      setProblem(`Couldn't load the recommendations: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // While a briefing is being written, look in on it. A look that fails is tried again.
  const running = starting || board?.running === true;
  useEffect(() => {
    if (!board?.running) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [board?.running, load]);

  // He talks for about as long as his briefing takes to read, once for each briefing.
  const briefing = board?.briefing ?? null;
  const briefedAt = board?.briefedAt ?? null;
  useEffect(() => {
    if (!briefing || saidRef.current === briefedAt) return;
    saidRef.current = briefedAt;
    setTalking(true);
  }, [briefing, briefedAt]);
  useEffect(() => {
    if (!talking) return;
    const timer = setTimeout(() => setTalking(false), Math.min(20_000, 3000 + (briefing?.length ?? 0) * 40));
    return () => clearTimeout(timer);
  }, [talking, briefing]);

  async function newBriefing() {
    setStarting(true);
    setProblem(null);
    try {
      const r = await fetch(PATH, { method: "POST" });
      // 409: one is already being written, which is what was asked for.
      if (!r.ok && r.status !== 409) {
        const data = await r.json().catch(() => null);
        throw new Error(data?.error ?? `HTTP ${r.status}`);
      }
      await load();
    } catch (e) {
      setProblem(`Couldn't start a briefing: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setStarting(false);
    }
  }

  async function setStatus(id: string, status: "open" | "kept" | "removed") {
    setBusyId(id);
    try {
      const r = await fetch(`${PATH}/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
      if (!r.ok) {
        const data = await r.json().catch(() => null);
        throw new Error(data?.error ?? `HTTP ${r.status}`);
      }
      await load();
    } catch (e) {
      setProblem(`That wasn't saved: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusyId(null);
    }
  }

  const insights = board ? [...board.kept, ...board.open] : [];
  const removed = board?.removed ?? [];
  const words = !board
    ? problem
      ? "Comms are down. Try again in a minute."
      : "Stand by."
    : running
      ? "Quiet. I'm going through every number you've got: the money, the ads, the agents, the forms, the inbox. Give me a few minutes."
      : (briefing ?? "I haven't seen your numbers yet. Press New Briefing and I'll tell you what's leaking money and what to do about it.");

  return (
    <section className={`card wr-card${fold.open ? "" : " wr-folded"}`}>
      <FoldHead fold={fold} icon={<MedalIcon />} title="AI Recommendations">
        <span className="wr-band-period">{briefedAt ? `Briefed ${day(briefedAt)} · new every Monday` : "New every Monday"}</span>
        <button type="button" className="btn btn-sm btn-primary" disabled={running || !board} onClick={newBriefing}>
          {running ? "Writing…" : "New Briefing"}
        </button>
      </FoldHead>
      <div id={fold.bodyId} hidden={!fold.open}>
        {problem && <div className="wr-error" role="alert">{problem}</div>}
        {!running && board?.error && <div className="wr-error" role="alert">The last briefing didn&apos;t come through: {board.error}</div>}
        <div className="wr-brief">
          <Commander pose={running ? "thinking" : talking ? "talking" : "idle"} />
          <div className="wr-bubble" aria-live="polite">
            <p>{words}</p>
          </div>
        </div>
        {insights.length > 0 && (
          <ul className="wr-recs">
            {insights.map((r) => (
              <InsightCard key={r.id} insight={r} busy={busyId !== null} onStatus={setStatus} />
            ))}
          </ul>
        )}
        {board && !running && briefing && insights.length === 0 && (
          <div className="wr-empty">Every insight from this briefing has been removed.</div>
        )}
        {removed.length > 0 && (
          <div className="wr-rec-removed">
            <button type="button" className="wr-link" aria-expanded={removedOpen} onClick={() => setRemovedOpen((o) => !o)}>
              {removedOpen ? "Hide removed" : `Show removed (${removed.length})`}
            </button>
            {removedOpen && (
              <ul>
                {removed.map((r) => (
                  <li key={r.id}>
                    <span>{r.headline}</span>
                    <button type="button" className="wr-link" aria-label={`Put back: ${r.headline}`} disabled={busyId !== null} onClick={() => setStatus(r.id, "open")}>
                      Put back
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
