/**
 * Frontlines Hub - Daily Pull of Meta Ad Spend (War Room)
 *
 * The code of the Zap's "Code by Zapier (Run Javascript)" step. Once a day
 * it asks Meta for each site's ad account's spend by month (January of
 * last year to today) and sends it to the Frontlines Hub, for the War
 * Room's ad spend by site (Jeff, 2026-12-29). Zapier has no ready-made
 * step that reads Meta ad spend, so this step asks Meta itself.
 *
 * It only reads spend. It changes nothing in the ad accounts.
 *
 * All four of the portfolio's site accounts are asked (Jeff, 2026-12-30),
 * though only Life At Lakewood's was spending then: an account with
 * nothing spent reports zeros, and starts showing the day its ads go on.
 * A new ad account needs adding to ACCOUNTS here and to the system user
 * "Ad Spend Reader" in Meta Business settings (View performance).
 *
 * The step's Input Data holds two secrets, typed into Zapier and never
 * saved in this repository:
 *   meta_token  a read-only (ads_read) access token of the system user
 *               "Ad Spend Reader" in the Life At Lakewood business portfolio
 *   hub_key     the ad spend feed's key (the hub keeps only its fingerprint)
 */
const ACCOUNTS = [
  { id: '250202801502486', name: 'Life At Lakewood' },
  { id: '1307571123829632', name: 'Life in Wellen Park' },
  { id: '1362784008115847', name: 'Life At Parrish' },
  { id: '1097769655655437', name: 'Life in Longboat Key' },
];
const GRAPH_VERSION = 'v27.0';
const HUB_URL = 'https://life-at-lakewood-form-submission-bo.vercel.app/api/webhooks/war-room/ad-spend';

const token = String(inputData.meta_token || '').trim();
const hubKey = String(inputData.hub_key || '').trim();
if (!token || !hubKey) {
  throw new Error("This step's Input Data needs both meta_token and hub_key.");
}

// Today as the business sees it (Florida), as 2026-12-29.
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const year = Number(today.slice(0, 4));
const thisMonth = today.slice(0, 7);

/** One account's spend by month, every month from January of last year named. */
async function monthsFor(account) {
  // Starting at zero, so a month with nothing spent is still reported.
  const cost = {};
  for (let y = year - 1; y <= year; y++) {
    for (let m = 1; m <= 12; m++) {
      const name = `${y}-${String(m).padStart(2, '0')}`;
      if (name <= thisMonth) cost[name] = 0;
    }
  }
  const query = new URLSearchParams({
    fields: 'spend',
    level: 'account',
    time_increment: 'monthly',
    time_range: JSON.stringify({ since: `${year - 1}-01-01`, until: today }),
    limit: '100',
    access_token: token,
  });
  let next = `https://graph.facebook.com/${GRAPH_VERSION}/act_${account.id}/insights?${query}`;
  // A page of results names the next one; a few pages at most are expected.
  for (let page = 0; next && page < 10; page++) {
    const reply = await fetch(next);
    const body = await reply.json().catch(() => ({}));
    if (!reply.ok || body.error) {
      const why = body.error ? `${body.error.message} (code ${body.error.code})` : 'no explanation given';
      throw new Error(`Meta did not return ${account.name}'s spend (${reply.status}): ${why}`);
    }
    for (const row of body.data || []) {
      const month = String(row.date_start || '').slice(0, 7);
      if (month in cost) cost[month] += Number(row.spend) || 0;
    }
    next = body.paging && body.paging.next ? body.paging.next : null;
  }
  return Object.keys(cost)
    .sort()
    .map((name) => ({ month: name, cost: Math.round(cost[name] * 100) / 100 }));
}

// Every account is tried, so one that fails doesn't hold back the others;
// the step still fails at the end, so the failure shows in Zapier.
const sent = [];
const failed = [];
for (const account of ACCOUNTS) {
  try {
    const months = await monthsFor(account);
    const reply = await fetch(HUB_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: hubKey, source: 'meta_ads', account: account.name, months }),
    });
    const answer = await reply.text();
    if (reply.status !== 200) {
      throw new Error(`The Frontlines Hub did not accept ${account.name}'s spend (${reply.status}): ${answer}`);
    }
    sent.push(`${account.name}: ${months.length} months, this month so far $${months[months.length - 1].cost.toFixed(2)}`);
  } catch (error) {
    failed.push(String(error && error.message ? error.message : error));
  }
}
if (failed.length) {
  throw new Error(`${failed.join(' | ')}${sent.length ? ` | Sent: ${sent.join('; ')}` : ''}`);
}

output = { accounts_sent: sent.length, sent: sent.join('; ') };
