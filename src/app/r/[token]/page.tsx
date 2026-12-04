import { supabase } from "@/lib/supabase/client";
import { clientName, friendlyDate, type ReviewRequestRow } from "@/lib/reviews/logic";
import AnswerButtons from "./AnswerButtons";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "5-star experience?",
  robots: { index: false, follow: false },
};

/**
 * The page behind the tap link in an agent's text. Opening it records
 * nothing (phones open links on their own to show a preview); only a tap
 * on Yes or No does.
 */
export default async function ReviewQuestionPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const { data } = await supabase
    .from("review_requests")
    .select("client_first_name, client_last_name, closing_date, answer")
    .eq("token", token)
    .maybeSingle();
  const row = data as Pick<
    ReviewRequestRow,
    "client_first_name" | "client_last_name" | "closing_date" | "answer"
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
