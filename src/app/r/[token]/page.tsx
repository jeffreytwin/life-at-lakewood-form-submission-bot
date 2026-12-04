import { supabase } from "@/lib/supabase/client";
import {
  canChangeAnswer,
  clientName,
  etDate,
  friendlyDate,
  type ReviewRequestRow,
} from "@/lib/reviews/logic";
import AnswerButtons from "./AnswerButtons";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "5-star experience?",
  robots: { index: false, follow: false },
};

/**
 * The page behind the Yes and No links in an agent's text. The page itself
 * records nothing when fetched (phones fetch links on their own to show a
 * preview): the answer in the link is sent by the browser once the page is
 * actually on someone's screen (AnswerButtons).
 */
export default async function ReviewQuestionPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ a?: string }>;
}) {
  const { token } = await params;
  const { a } = await searchParams;
  const { data } = await supabase
    .from("review_requests")
    .select("client_first_name, client_last_name, closing_date, answer, request_sent_at")
    .eq("token", token)
    .maybeSingle();
  const row = data as Pick<
    ReviewRequestRow,
    "client_first_name" | "client_last_name" | "closing_date" | "answer" | "request_sent_at"
  > | null;

  return (
    <main
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
    >
      <div className="card" style={{ width: "100%", maxWidth: 420, padding: 28, textAlign: "center" }}>
        {row ? (
          <AnswerButtons
            token={token}
            client={clientName(row)}
            closing={friendlyDate(row.closing_date)}
            initialAnswer={row.answer}
            initialLocked={!!row.answer && !canChangeAnswer(row, etDate(new Date()))}
            tapped={a === "yes" || a === "no" ? a : null}
          />
        ) : (
          <>
            <h1 style={{ fontSize: 20, color: "var(--text-heading)", marginBottom: 8 }}>
              This link isn&apos;t working
            </h1>
            <p className="text-muted">Let the frontlines team know and they&apos;ll sort it out.</p>
          </>
        )}
      </div>
    </main>
  );
}
