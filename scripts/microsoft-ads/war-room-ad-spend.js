/**
 * Frontlines Hub - Monthly Ad Spend (War Room), Microsoft Advertising
 *
 * Runs on a schedule in each Microsoft Advertising account and sends the
 * account's spend by month (January of last year to today) to the
 * Frontlines Hub, for the War Room's ad spend by site. It is the Microsoft
 * twin of scripts/google-ads/war-room-ad-spend.js (Jeff, 2026-12-29).
 *
 * It only reads spend. It changes nothing in this account.
 *
 * Microsoft's scripts have no report by month, so the spend is added up
 * campaign by campaign, one month at a time. The hub keeps the spend under
 * the site the account is named for, and refuses an account named for no
 * site.
 *
 * HUB_KEY is the ad spend feed's key: it is pasted into the copy in
 * Microsoft Advertising and never saved in this repository (the hub keeps
 * only its fingerprint).
 */
var HUB_URL = 'https://life-at-lakewood-form-submission-bo.vercel.app/api/webhooks/war-room/ad-spend';
var HUB_KEY = 'PASTE_KEY_HERE';

// How far behind UTC "today" is taken to be. The accounts run on Central
// time (six hours behind in winter, five in summer); six keeps the date
// from ever running ahead of the account's own.
var HOURS_BEHIND_UTC = 6;

function main() {
  var account = typeof AdsApp.currentAccount === 'function' ? AdsApp.currentAccount() : AdsApp.currentAccount;
  var name = account.getName();

  var now = new Date(Date.now() - HOURS_BEHIND_UTC * 60 * 60 * 1000);
  var year = now.getUTCFullYear();
  var thisMonth = now.getUTCMonth() + 1;
  var today = now.getUTCDate();

  // Every month from January of last year to this one, so a month with
  // nothing spent is still reported.
  var months = [];
  var notes = [];
  for (var y = year - 1; y <= year; y++) {
    for (var m = 1; m <= 12; m++) {
      if (y === year && m > thisMonth) break;
      var lastDay = y === year && m === thisMonth ? today : new Date(Date.UTC(y, m, 0)).getUTCDate();
      var from = { year: y, month: m, day: 1 };
      var to = { year: y, month: m, day: lastDay };

      // Spend by campaign id, so a campaign that more than one list
      // returns is counted once.
      var byCampaign = {};
      addSpend(byCampaign, 'campaigns', from, to, notes);
      addSpend(byCampaign, 'shoppingCampaigns', from, to, notes);
      addSpend(byCampaign, 'performanceMaxCampaigns', from, to, notes);

      var cost = 0;
      for (var id in byCampaign) cost += byCampaign[id];
      months.push({ month: y + '-' + (m < 10 ? '0' + m : m), cost: Math.round(cost * 100) / 100 });
    }
  }

  var lines = [];
  for (var i = 0; i < months.length; i++) lines.push(months[i].month + ': $' + months[i].cost.toFixed(2));
  Logger.log(name + ', spend by month:\n' + lines.join('\n') + (notes.length ? '\n' + notes.join('\n') : ''));

  var response = UrlFetchApp.fetch(HUB_URL, {
    method: 'POST',
    contentType: 'application/json',
    muteHttpExceptions: true,
    payload: JSON.stringify({ key: HUB_KEY, source: 'microsoft_ads', account: name, months: months })
  });
  var code = response.getResponseCode();
  Logger.log(name + ': sent ' + months.length + ' months, the hub answered ' + code);
  if (code !== 200) {
    throw new Error('The Frontlines Hub did not accept the spend (' + code + '): ' + response.getContentText());
  }
}

/**
 * Adds each campaign's spend for the dates to byCampaign. A kind of
 * campaign this account's scripts can't list is noted once and left out.
 */
function addSpend(byCampaign, kind, from, to, notes) {
  try {
    if (typeof AdsApp[kind] !== 'function') return;
    var campaigns = AdsApp[kind]().forDateRange(from, to).get();
    while (campaigns.hasNext()) {
      var campaign = campaigns.next();
      byCampaign[String(campaign.getId())] = Number(campaign.getStats().getCost()) || 0;
    }
  } catch (error) {
    var note = 'Left out ' + kind + ': ' + error;
    if (notes.indexOf(note) === -1) notes.push(note);
  }
}
