/**
 * The hub's pull of Google Ads spend (Jeff, 2026-12-28): each ad account's
 * spend by month, from January of last year to today, written to
 * wr_ad_spend under the site the account is named for. It runs in the
 * daily update (cron/salesforce-reports), on the War Room's Refresh button
 * (internal/war-room/refresh) and once right after connecting.
 *
 * An account is matched to its site by name ("Life At Lakewood"), as the
 * spend sent to webhooks/war-room/ad-spend is. An account named for no
 * site is left out and listed in `unmatched`, rather than given a row of
 * its own: the login may see accounts that are nothing to do with the
 * sites. Meta and Microsoft are untouched; they still come by hand.
 */

import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { SITES } from "@/lib/site-metrics/parse-metric-report";
import { easternDate } from "@/lib/war-room/metrics";
import {
  GOOGLE_ADS_FEED,
  adSpendFeed,
  getGoogleAdsRefreshToken,
  recordSyncError,
  recordSyncSuccess,
  replaceAdSpend,
} from "@/lib/war-room/store";
import { accessToken, listAccounts, monthlyCost, type AdsAccount } from "./client";

export interface GoogleAdsPull {
  /** False until someone has signed the hub in to Google Ads; nothing is asked for then */
  connected: boolean;
  /** The sites whose spend was written, with the accounts it came from */
  synced: { site: string; accounts: string[]; months: number }[];
  /** Accounts the sign-in can see that are named for no site: left out */
  unmatched: string[];
  /** Accounts that couldn't be read, and why */
  failed: { account: string; error: string }[];
  /** Why nothing at all came through; null when something did, or when not connected */
  error: string | null;
}

/** "Life At Lakewood" and "Life at lakewood" are the same site. */
const key = (name: string) => name.toLowerCase().replace(/[^a-z]/g, "");

/**
 * The site an ad account is named for: the same name, or failing that the
 * one site whose name is inside the account's or the other way round
 * ("Life At Lakewood - Search", "Wellen Park"). Null when none or more
 * than one fits.
 */
export function siteForAccount(account: string, sites: readonly string[] = SITES): string | null {
  const name = key(account);
  if (!name) return null;
  const same = sites.find((s) => key(s) === name);
  if (same) return same;
  // A fragment too short to mean a site ("Life") matches nothing.
  const near = name.length < 6 ? [] : sites.filter((s) => name.includes(key(s)) || key(s).includes(name));
  return near.length === 1 ? near[0] : null;
}

/** Every month from January of last year to this one, in order: "2025-01" … "2026-12". */
export function pullMonths(today: string): string[] {
  const year = Number(today.slice(0, 4));
  const months: string[] = [];
  for (let y = year - 1; y <= year; y++) {
    for (let m = 1; m <= 12; m++) {
      const month = `${y}-${String(m).padStart(2, "0")}`;
      if (month <= today.slice(0, 7)) months.push(month);
    }
  }
  return months;
}

const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * Pull the spend now. Never throws: what went wrong is in the answer and
 * kept in wr_syncs (GOOGLE_ADS_FEED), where the War Room's freshness line
 * reads it. A site is only written when every account named for it was
 * read, so a failure never leaves a month short.
 */
export async function pullGoogleAdsSpend(options: { now?: Date; fetchImpl?: typeof fetch } = {}): Promise<GoogleAdsPull> {
  const send = options.fetchImpl ?? fetch;
  const pull: GoogleAdsPull = { connected: false, synced: [], unmatched: [], failed: [], error: null };
  const note = async (write: Promise<void>) => {
    try {
      await write;
    } catch (error) {
      logger.warn("Google Ads pull: noting the sync failed", { error: describeError(error) });
    }
  };
  try {
    const refreshToken = await getGoogleAdsRefreshToken();
    if (!refreshToken) return pull;
    pull.connected = true;

    const token = await accessToken(refreshToken, send);
    const { accounts, failed } = await listAccounts(token, send);
    pull.failed.push(...failed);

    const bySite = new Map<string, AdsAccount[]>();
    for (const account of accounts) {
      const site = siteForAccount(account.name);
      if (!site) pull.unmatched.push(account.name);
      else bySite.set(site, [...(bySite.get(site) ?? []), account]);
    }
    if (bySite.size === 0) {
      const seen = accounts.map((a) => a.name);
      throw new Error(
        seen.length > 0
          ? `None of the Google Ads accounts this sign-in can see is named for a site: ${seen.join(", ")}`
          : failed.length > 0
            ? `No Google Ads account could be read: ${failed[0].error}`
            : "This sign-in can't see any Google Ads account",
      );
    }

    const today = easternDate(options.now ?? new Date());
    const months = pullMonths(today);
    await Promise.all(
      [...bySite.entries()].map(async ([site, siteAccounts]) => {
        try {
          const costs = await Promise.all(siteAccounts.map((a) => monthlyCost(token, a, `${months[0]}-01`, today, send)));
          // Every month, zeros included, so a month with nothing spent is still reported.
          const rows = months.map((month) => ({ month, cost: cents(costs.reduce((sum, c) => sum + (c.get(month) ?? 0), 0)) }));
          await replaceAdSpend("google_ads", site, rows);
          await note(recordSyncSuccess(adSpendFeed("google_ads", site), rows.length));
          pull.synced.push({ site, accounts: siteAccounts.map((a) => a.name), months: rows.length });
        } catch (error) {
          const why = describeError(error);
          pull.failed.push({ account: site, error: why });
          await note(recordSyncError(adSpendFeed("google_ads", site), `Reading Google Ads failed: ${why}`));
        }
      }),
    );
    pull.synced.sort((a, b) => a.site.localeCompare(b.site));
    if (pull.synced.length === 0) throw new Error(`No site's spend could be read: ${pull.failed[0]?.error ?? "unknown"}`);

    await note(recordSyncSuccess(GOOGLE_ADS_FEED, pull.synced.length));
    const short = pull.failed.filter((f) => bySite.has(f.account));
    if (short.length > 0) {
      await note(recordSyncError(GOOGLE_ADS_FEED, `Not read: ${short.map((f) => `${f.account} (${f.error})`).join("; ")}`));
    }
    logger.info("Google Ads pull: spend synced", {
      sites: pull.synced.map((s) => s.site),
      unmatched: pull.unmatched,
      failed: pull.failed,
    });
  } catch (error) {
    pull.error = describeError(error);
    logger.error("Google Ads pull failed", { error: pull.error });
    await note(recordSyncError(GOOGLE_ADS_FEED, pull.error));
  }
  return pull;
}
