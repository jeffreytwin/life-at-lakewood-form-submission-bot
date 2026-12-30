/**
 * Frontlines Hub - Daily Pull of Meta Ad Spend (War Room)
 *
 * The code of the Zap's "Code by Zapier (Run Javascript)" step. Once a day
 * it asks Meta for the Life At Lakewood ad account's spend by month
 * (January of last year to today) and sends it to the Frontlines Hub, for
 * the War Room's ad spend by site (Jeff, 2026-12-29). Zapier has no
 * ready-made step that reads Meta ad spend, so this step asks Meta itself.
 *
 * It only reads spend. It changes nothing in the ad account.
 *
 * The step's Input Data holds two secrets, typed into Zapier and never
 * saved in this repository:
 *   meta_token  a read-only (ads_read) access token of a system user in
 *               the Life At Lakewood business portfolio
 *   hub_key     the ad spend feed's key (the hub keeps only its fingerprint)
 */
const AD_ACCOUNT_ID = '250202801502486';
const ACCOUNT_NAME = 'Life At Lakewood';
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

// Every month from January of last year to this one, starting at zero, so
// a month with nothing spent is still reported.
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
let next = `https://graph.facebook.com/${GRAPH_VERSION}/act_${AD_ACCOUNT_ID}/insights?${query}`;
// A page of results names the next one; a few pages at most are expected.
for (let page = 0; next && page < 10; page++) {
  const reply = await fetch(next);
  const body = await reply.json().catch(() => ({}));
  if (!reply.ok || body.error) {
    const why = body.error ? `${body.error.message} (code ${body.error.code})` : 'no explanation given';
    throw new Error(`Meta did not return the spend (${reply.status}): ${why}`);
  }
  for (const row of body.data || []) {
    const month = String(row.date_start || '').slice(0, 7);
    if (month in cost) cost[month] += Number(row.spend) || 0;
  }
  next = body.paging && body.paging.next ? body.paging.next : null;
}

const months = Object.keys(cost)
  .sort()
  .map((name) => ({ month: name, cost: Math.round(cost[name] * 100) / 100 }));

const sent = await fetch(HUB_URL, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ key: hubKey, source: 'meta_ads', account: ACCOUNT_NAME, months }),
});
const answer = await sent.text();
if (sent.status !== 200) {
  throw new Error(`The Frontlines Hub did not accept the spend (${sent.status}): ${answer}`);
}

output = {
  account: ACCOUNT_NAME,
  months_sent: months.length,
  hub_answered: sent.status,
  this_month_so_far: cost[thisMonth],
};
