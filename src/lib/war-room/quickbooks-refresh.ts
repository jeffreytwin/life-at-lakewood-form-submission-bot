/**
 * Asking for QuickBooks' expenses now (Jeff, 2026-12-29: a button that
 * updates the expense numbers). They come once a night from a Zap that
 * runs on a timer (webhooks/war-room/expenses), and the hub can't start
 * that one. So a second Zap does the same QuickBooks steps when the hub
 * asks: a copy of the nightly Zap whose trigger is a Catch Hook in place
 * of the schedule, posting to the same webhook. Its hook address is in
 * ZAPIER_QUICKBOOKS_REFRESH_HOOK.
 *
 * The War Room's Refresh button asks it along with the Salesforce reports
 * (internal/war-room/refresh). The expenses arrive some seconds later at
 * the webhook, not in the answer to the request. Until the address is
 * set, nothing is asked for and the button is as it was.
 */

export interface QuickbooksRefresh {
  /** False until ZAPIER_QUICKBOOKS_REFRESH_HOOK is set: nothing was asked for */
  configured: boolean;
  /** Whether the Zap took the request */
  requested: boolean;
  /** Why it didn't, when it was asked and didn't */
  error: string | null;
}

const hookAddress = (given?: string) => (given ?? process.env.ZAPIER_QUICKBOOKS_REFRESH_HOOK ?? "").trim();

/** Whether there is a Zap to ask: what the page goes by to say Refresh brings QuickBooks too. */
export const quickbooksRefreshConfigured = (): boolean => hookAddress() !== "";

/** Ask the Zap to pull QuickBooks' expenses now. Never throws. */
export async function requestQuickbooksRefresh(options: { hook?: string; fetchImpl?: typeof fetch } = {}): Promise<QuickbooksRefresh> {
  const hook = hookAddress(options.hook);
  if (!hook) return { configured: false, requested: false, error: null };
  try {
    const response = await (options.fetchImpl ?? fetch)(hook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requested_by: "war-room-refresh" }),
    });
    if (!response.ok) throw new Error(`The QuickBooks Zap answered ${response.status}`);
    return { configured: true, requested: true, error: null };
  } catch (error) {
    return { configured: true, requested: false, error: error instanceof Error ? error.message : String(error) };
  }
}
