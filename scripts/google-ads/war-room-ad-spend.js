/**
 * Frontlines Hub - Monthly Ad Spend (War Room)
 *
 * Runs every hour in each Google Ads account and sends the account's spend
 * by month (January of last year to today) to the Frontlines Hub, for the
 * War Room's ad spend by site, Location Performance, and its estimate of
 * Marketing while QuickBooks is behind.
 *
 * It only reads spend. It changes nothing in this account.
 *
 * The hub can also read Google Ads spend itself (src/lib/google-ads/
 * pull.ts, built 2026-12-28), but that needs Google's approval of the
 * hub's own access, which was still waiting on brand verification on
 * 2026-12-29. Until then this script is how the spend arrives (Jeff,
 * 2026-12-29). The hub keeps the spend under the site the account is
 * named for, and refuses an account named for no site.
 *
 * HUB_KEY is this feed's key: it is pasted into the copy in Google Ads and
 * never saved in this repository (the hub keeps only its fingerprint).
 */
var HUB_URL = 'https://life-at-lakewood-form-submission-bo.vercel.app/api/webhooks/war-room/ad-spend';
var HUB_KEY = 'PASTE_KEY_HERE';

function main() {
  var account = AdsApp.currentAccount();
  var zone = account.getTimeZone();
  var now = new Date();
  var year = Number(Utilities.formatDate(now, zone, 'yyyy'));
  var today = Utilities.formatDate(now, zone, 'yyyy-MM-dd');
  var thisMonth = today.slice(0, 7);

  // Every month from January of last year to this one, starting at zero,
  // so a month with nothing spent is still reported.
  var cost = {};
  for (var y = year - 1; y <= year; y++) {
    for (var m = 1; m <= 12; m++) {
      var name = y + '-' + (m < 10 ? '0' + m : m);
      if (name <= thisMonth) cost[name] = 0;
    }
  }

  var rows = AdsApp.search(
    'SELECT segments.month, metrics.cost_micros FROM customer ' +
      "WHERE segments.date BETWEEN '" + (year - 1) + "-01-01' AND '" + today + "'"
  );
  while (rows.hasNext()) {
    var row = rows.next();
    var month = String(row.segments.month).slice(0, 7);
    if (month in cost) cost[month] += Number(row.metrics.costMicros) / 1000000;
  }

  var months = Object.keys(cost).sort().map(function (name) {
    return { month: name, cost: Math.round(cost[name] * 100) / 100 };
  });

  var response = UrlFetchApp.fetch(HUB_URL, {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    payload: JSON.stringify({ key: HUB_KEY, account: account.getName(), months: months })
  });
  var code = response.getResponseCode();
  Logger.log(account.getName() + ': sent ' + months.length + ' months, the hub answered ' + code);
  Logger.log('This month so far: $' + cost[thisMonth].toFixed(2));
  if (code !== 200) {
    throw new Error('The Frontlines Hub did not accept the spend (' + code + '): ' + response.getContentText());
  }
}
