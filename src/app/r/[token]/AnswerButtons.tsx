"use client";

import { useState } from "react";

type Answer = "yes" | "no" | null;

const big: React.CSSProperties = {
  flex: 1,
  padding: "18px 0",
  fontSize: 18,
  fontWeight: 700,
  justifyContent: "center",
};

export default function AnswerButtons({
  token,
  client,
  closing,
  initialAnswer,
}: {
  token: string;
  client: string;
  closing: string;
  initialAnswer: Answer;
}) {
  const [answer, setAnswer] = useState<Answer>(initialAnswer);
  const [sending, setSending] = useState<Answer>(null);
  const [error, setError] = useState<string | null>(null);

  async function send(choice: "yes" | "no") {
    setSending(choice);
    setError(null);
    try {
      const res = await fetch(`/api/reviews/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answer: choice }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Something went wrong");
      setAnswer(data.answer);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setSending(null);
    }
  }

  if (answer === "yes") {
    return (
      <>
        <h1 style={{ fontSize: 22, color: "var(--text-heading)", marginBottom: 10 }}>Great, thank you!</h1>
        <p className="text-muted">
          The day after {client} closes, we&apos;ll text you a review request you can copy and
          paste to them.
        </p>
      </>
    );
  }

  return (
    <>
      <p className="text-muted" style={{ marginBottom: 6 }}>
        Closing {closing}
      </p>
      <h1 style={{ fontSize: 22, color: "var(--text-heading)", marginBottom: 22, lineHeight: 1.3 }}>
        Did {client} have a 5-star experience?
      </h1>
      {answer === "no" && (
        <p className="text-muted" style={{ marginBottom: 16 }}>
          Thanks, got it. We won&apos;t ask them for a review. If that changes, tap Yes.
        </p>
      )}
      <div style={{ display: "flex", gap: 12 }}>
        <button className="btn btn-primary" style={big} disabled={!!sending} onClick={() => send("yes")}>
          {sending === "yes" ? "..." : "Yes"}
        </button>
        {answer !== "no" && (
          <button className="btn btn-secondary" style={big} disabled={!!sending} onClick={() => send("no")}>
            {sending === "no" ? "..." : "No"}
          </button>
        )}
      </div>
      {error && (
        <p style={{ color: "var(--danger)", marginTop: 14 }}>{error}. Please try again.</p>
      )}
    </>
  );
}
