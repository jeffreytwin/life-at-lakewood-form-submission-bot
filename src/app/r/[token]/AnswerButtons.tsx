"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import PixelFireworks from "@/components/PixelFireworks";
import { emitLeadEvent } from "@/lib/lead-events";

type Answer = "yes" | "no" | null;

const big: React.CSSProperties = {
  flex: 1,
  padding: "18px 0",
  fontSize: 18,
  fontWeight: 700,
  justifyContent: "center",
};

/**
 * The agent's answer. `tapped` is the link they opened (Yes or No): it is
 * sent as their answer as soon as the page is on a screen, so one tap in
 * the text is all it takes. A page loaded where nobody can see it (a link
 * preview) sends nothing, and if the server won't take an answer sent that
 * way the buttons are shown instead.
 */
export default function AnswerButtons({
  token,
  client,
  closing,
  initialAnswer,
  initialLocked,
  tapped,
}: {
  token: string;
  client: string;
  closing: string;
  initialAnswer: Answer;
  /** An answer was given and it is too late to change it. */
  initialLocked: boolean;
  tapped: "yes" | "no" | null;
}) {
  // The same answer twice changes nothing, and neither does one that came
  // too late to change.
  const willSend = !!tapped && !initialLocked && initialAnswer !== tapped;
  const [locked, setLocked] = useState(initialLocked);
  const [answer, setAnswer] = useState<Answer>(initialAnswer);
  const [sending, setSending] = useState<Answer>(willSend ? tapped : null);
  const [error, setError] = useState<string | null>(null);
  const sent = useRef(false);

  const send = useCallback(
    async (choice: "yes" | "no", auto: boolean) => {
      setSending(choice);
      setError(null);
      try {
        const res = await fetch(`/api/reviews/${token}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ answer: choice, auto }),
        });
        const data = await res.json();
        if (res.status === 409 && data.confirm) return;
        if (!res.ok) throw new Error(data.error ?? "Something went wrong");
        setAnswer(data.answer);
        setLocked(data.locked === true);
        if (data.locked) return;
        // The dashboard's celebration (fireworks, or the holiday's own), with
        // no character ("done" is the plain celebrate-this event): a thank-you for answering, whichever way (Jeff, 2026-12-04).
        emitLeadEvent({ type: "done", leadName: client });
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something went wrong");
      } finally {
        setSending(null);
      }
    },
    [token, client],
  );

  useEffect(() => {
    if (!willSend || !tapped) return;
    const sendWhenSeen = () => {
      if (sent.current || document.visibilityState !== "visible") return;
      sent.current = true;
      document.removeEventListener("visibilitychange", sendWhenSeen);
      send(tapped, true);
    };
    sendWhenSeen();
    document.addEventListener("visibilitychange", sendWhenSeen);
    return () => document.removeEventListener("visibilitychange", sendWhenSeen);
  }, [willSend, tapped, send]);

  return (
    <>
      <PixelFireworks />
      {content()}
    </>
  );

  function content() {
    if (answer === "yes") {
      return (
        <>
          <h1
            style={{
              fontSize: 22,
              color: "var(--text-heading)",
              marginBottom: 10,
            }}
          >
            Got it: Yes. Thank you!
          </h1>
          <p className="text-muted">
            The day after {client} closes, we&apos;ll text you a review request
            you can copy and paste to them.
          </p>
          {locked ? (
            tapped === "no" && (
              <p className="text-muted" style={{ marginTop: 12 }}>
                You answered Yes earlier and it&apos;s too late to change it
                here. If that&apos;s wrong, let the frontlines team know.
              </p>
            )
          ) : (
            <button
              className="btn btn-secondary"
              style={{ justifyContent: "center", width: "100%", marginTop: 18 }}
              disabled={!!sending}
              onClick={() => send("no", false)}
            >
              {sending === "no" ? "..." : "Changed your mind? Change to No"}
            </button>
          )}
          {error && (
            <p style={{ color: "var(--danger)", marginTop: 14 }}>
              {error}. Please try again.
            </p>
          )}
        </>
      );
    }

    if (answer === "no") {
      return (
        <>
          <h1
            style={{
              fontSize: 22,
              color: "var(--text-heading)",
              marginBottom: 10,
            }}
          >
            Got it: No. Thank you!
          </h1>
          <p className="text-muted" style={{ marginBottom: 18 }}>
            We won&apos;t ask {client} for a review.
          </p>
          {locked && tapped === "yes" && (
            <p className="text-muted">
              You answered No earlier and it&apos;s too late to change it
              here. If that&apos;s wrong, let the frontlines team know.
            </p>
          )}
          {!locked && (
            <button
              className="btn btn-secondary"
              style={{ justifyContent: "center", width: "100%" }}
              disabled={!!sending}
              onClick={() => send("yes", false)}
            >
              {sending === "yes" ? "..." : "Changed your mind? Change to Yes"}
            </button>
          )}
          {error && (
            <p style={{ color: "var(--danger)", marginTop: 14 }}>
              {error}. Please try again.
            </p>
          )}
        </>
      );
    }

    return (
      <>
        <p className="text-muted" style={{ marginBottom: 6 }}>
          Closing {closing}
        </p>
        <h1
          style={{
            fontSize: 22,
            color: "var(--text-heading)",
            marginBottom: 22,
            lineHeight: 1.3,
          }}
        >
          Did {client} have a 5-star experience?
        </h1>
        <div style={{ display: "flex", gap: 12 }}>
          <button
            className="btn btn-primary"
            style={big}
            disabled={!!sending}
            onClick={() => send("yes", false)}
          >
            {sending === "yes" ? "Saving..." : "Yes"}
          </button>
          <button
            className="btn btn-secondary"
            style={big}
            disabled={!!sending}
            onClick={() => send("no", false)}
          >
            {sending === "no" ? "Saving..." : "No"}
          </button>
        </div>
        {error && (
          <p style={{ color: "var(--danger)", marginTop: 14 }}>
            {error}. Please try again.
          </p>
        )}
      </>
    );
  }
}
