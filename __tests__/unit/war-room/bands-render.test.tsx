import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentContracts, AgentPerformanceBand, ExpectedClosings, ExpensesBand, FreshnessLine, LocationPerformanceBand, MoneyChart, MonthDetail, SitesBand, UpcomingAgentGoals } from "@/app/dashboard/war-room/bands";
import { BannerFx } from "@/app/dashboard/war-room/banner-fx";
import { EndedGoals, GoalsCard, StatusCard, UpcomingGoals } from "@/app/dashboard/war-room/cards";
import { periodTotals, type GoalProgress, type PeriodOutlook } from "@/lib/war-room/metrics";

describe("the bands, rendered", () => {
  it("shows each location's booked money, typical deal, ad spend and what that left", () => {
    const band = (over: Record<string, unknown> = {}) =>
      renderToStaticMarkup(
        createElement(LocationPerformanceBand, {
          deals: [
            { month: "2026-11", source: "Life At Lakewood", dealSize: 400000, preSplit: 12000, postSplit: 6000, agentCommission: 6000 },
            { month: "2026-11", source: "Life At Lakewood", dealSize: 2000000, preSplit: 60000, postSplit: 30000, agentCommission: 30000 },
            { month: "2026-11", source: "Life At Lakewood", dealSize: 500000, preSplit: 14000, postSplit: 7000 },
            { month: "2026-11", source: "Personal Network", dealSize: null, preSplit: 9000, postSplit: 2000 },
          ],
          siteMonths: [
            { month: "2026-11", site: "Life At Lakewood", adSpend: 8600, joins: 0, handRaises: 0, contracts: 3, preSplit: 86000, postSplit: 43000 },
            { month: "2026-11", site: "Life At Sarasota", adSpend: 500, joins: 0, handRaises: 0, contracts: 0, preSplit: 0, postSplit: 0 },
          ],
          months: ["2026-11"],
          order: ["Life At Lakewood", "Life At Sarasota"],
          periodLabel: "Last Month",
          loading: false,
          ...over,
        } as never),
      );
    const html = band();
    expect(html).toContain("Location Performance");
    expect(html).toContain("Last Month");
    for (const heading of ["Location", "Contracts", "Median Deal Size", "Median Post-Split", "Median Agent Commission", "Post-Split Booked", "Ad Spend", "Location Profit", "ROAS", "Profit Margin"]) {
      expect(html).toContain(`>${heading}<`);
    }
    // Lakewood: 3 contracts; the median deal with the average a hover away; 43,000 post-split less 8,600 of ads is 34,400 (a profit, in green), 5.0x and 80%.
    expect(html).toMatch(/Life At Lakewood<\/span><\/td><td[^>]*>3<\/td><td[^>]*title="Median deal size \$500K, average \$967K, over 3 contracts">\$500K<\/td><td[^>]*title="Median post-split \$7,000, average \$14,333, over 3 contracts">\$7,000<\/td><td[^>]*title="Median commission to the agent \$18,000, average \$18,000, over the 2 of 3 contracts with a Commission to Agent">\$18,000<\/td><td[^>]*>\$43K<\/td><td[^>]*>\$9K<\/td><td[^>]*class="wr-good">\$34K<\/td><td[^>]*>5\.0x<\/td><td[^>]*>80%<\/td>/);
    // Pre-split booked came off the table for the agents' typical commission (Jeff, 2026-12-29).
    expect(html).not.toContain("Pre-Split Booked");
    // Advertised, nothing booked: the spend is a loss, said in red with its minus sign, and there is no margin to give.
    expect(html).toMatch(/Life At Sarasota<\/span><\/td><td[^>]*>—<\/td><td[^>]*>—<\/td><td[^>]*>—<\/td><td[^>]*>—<\/td><td[^>]*>—<\/td><td[^>]*>\$500<\/td><td[^>]*class="wr-bad">−\$500<\/td><td[^>]*>0\.0x<\/td><td[^>]*>—<\/td>/);
    // Not advertised, and its one contract has no price: everything booked is left, with no ROAS or margin.
    expect(html).toMatch(/Personal Network<\/span><\/td><td[^>]*>1<\/td><td[^>]*>—<\/td><td[^>]*>\$2,000<\/td><td[^>]*>—<\/td><td[^>]*>\$2K<\/td><td[^>]*>—<\/td><td[^>]*class="wr-good">\$2K<\/td><td[^>]*>—<\/td><td[^>]*>—<\/td>/);
    expect(html).toContain("All locations");
    // A profit is green (Jeff, 2026-12-29), the total's too; only the profit column is coloured.
    expect(html.match(/class="wr-good"/g)).toHaveLength(3);
    // It is location profit, and the note says what it leaves in (Jeff, 2026-12-29).
    expect(html).toContain("Location profit is post-split booked less ad spend, before agents&#x27; and corporate overhead");
    // Waiting on the contracts.
    expect(band({ deals: null })).toContain("Loading…");
  });

  it("reads Google Ads spend on Refresh once signed in, and never asks to connect it", () => {
    const feeds = [
      { label: "Salesforce contracts", asOf: "2026-12-28T17:24:12Z" },
      { label: "Google Ads", asOf: "2026-12-15T17:49:09Z" },
    ];
    const line = (googleAds: { connected: boolean; error: string | null } | null) =>
      renderToStaticMarkup(createElement(FreshnessLine, { feeds, onPullContracts: () => {}, googleAds }));

    // The button to connect it came off (Jeff, 2026-12-29), signed in or not.
    const html = [line(null), line({ connected: false, error: null }), line({ connected: true, error: "Token has been expired or revoked." })];
    for (const each of html) {
      expect(each).not.toMatch(/connect Google Ads/i);
      expect(each).not.toContain("/google-ads/connect");
    }
    expect(html[1]).toContain(">Refresh Salesforce contracts<");
    expect(line({ connected: true, error: null })).toContain(">Refresh Salesforce contracts and Google Ads spend<");
  });

  it("shows each line as something to open, the set-aside section, and profit or loss by month", () => {
    const html = renderToStaticMarkup(
      createElement(ExpensesBand, {
        rows: [
          { month: "2026-11", category: "marketing", amount: 400, estimated: true },
          { month: "2026-11", category: "meals", amount: 40, estimated: false },
          { month: "2026-10", category: "meals", amount: 10, estimated: false },
        ],
        setAside: [{ month: "2026-11", kind: "taxes", amount: 90 }],
        months: ["2026-11"],
        previous: ["2026-10"],
        periodLabel: "Last Month",
        partMonth: false,
        loading: false,
      }),
    );
    expect(html).toContain("wr-line-open");
    expect(html).toContain("Meals");
    expect(html).toContain("Not counted as expenses");
    const chart = renderToStaticMarkup(
      createElement(MoneyChart, {
        months: [
          { month: "2026-01", contracts: 1, closings: 0, preSplit: 100, postSplit: 50, adSpend: 20, otherExpenses: 40, profit: -10, realizedIncome: 80 } as never,
        ],
      }),
    );
    expect(chart).toContain("Booked Profit / Loss");
    expect(chart).toContain("wr-bad");
    expect(chart).toContain("wr-good");
  });

  it("lists each agent with their picture, tags, close rates, goal and pace", () => {
    const person = (name: string, offeringTotal: number, agentCommission: number, agentCommissionCount: number) => ({
      month: "2026-11",
      name,
      contracts: 2,
      preSplit: 30000,
      postSplit: 12000,
      offeringTotal,
      offeringCount: 2,
      agentCommission,
      agentCommissionCount,
    });
    const agent = (name: string, over: { inactive?: boolean; rookie?: boolean; closeRateAllTime?: number | null } = {}) => ({
      name,
      inactive: false,
      rookie: false,
      photo: `https://photos.example/${name.replace(/\W/g, "")}.jpg`,
      closeRate12m: 0.0411,
      closeRateAllTime: null,
      ...over,
    });
    const band = (rows: ReturnType<typeof person>[], agents = [agent("ada  park", { rookie: true }), agent("Ben Ortiz"), agent("Di Moss"), agent("Eve Stone", { inactive: true })]) =>
      renderToStaticMarkup(
        createElement(AgentPerformanceBand, {
          rows,
          agents,
          goals: [
            { name: "Ada Park", kind: "contracts", target: 4 },
            { name: "Ben Ortiz", kind: "commission", target: 40000 },
            { name: "Di Moss", kind: "commission", target: 90000 },
          ],
          months: ["2026-11"],
          year: 2026,
          yearShare: 0.5,
          periodLabel: "Last Month",
          loading: false,
          onGoalsSaved: () => {},
        }),
      );
    const html = band([person("Ada Park", 1200000, 18000, 2), person("Ben Ortiz", 900000, 15000, 2), person("Cy Lane", 800000, 9000, 1), person("Eve Stone", 500000, 7000, 1)]);
    expect(html).toContain("Agent Performance");
    // The columns, left to right.
    const headings = [...html.matchAll(/<th[^>]*><button[^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(headings).toEqual([
      "Agent", "Contracts", "12-Mo Close", "Overall Close", "Post-Split", "Commission to Agent", "2026 Goal", "Pace", "Avg Deal Size",
    ]);
    const row = (name: string) => html.slice(html.indexOf(`>${name}<`) - 400, html.indexOf("</tr>", html.indexOf(`>${name}<`)));
    // Ada: her picture, 4.1% over twelve months, two of four booked.
    expect(row("Ada Park")).toContain("https://photos.example/adapark.jpg");
    expect(row("Ada Park")).toContain("4.1%");
    expect(row("Ada Park")).toContain("2 / 4");
    expect(row("Ada Park")).toContain("On pace");
    expect(row("Ada Park")).toContain("$600K");
    expect(row("Ada Park")).toContain("Rookie");
    expect(row("Ben Ortiz")).not.toContain("Rookie");
    // Eve has left: off the table until asked for (Jeff, 2026-12-29), with a button to show her, and still in the totals.
    const table = html.slice(html.indexOf("<tbody>"), html.indexOf("</tbody>"));
    expect(table).not.toContain("Eve Stone");
    expect(table).not.toContain("Inactive");
    expect(html).toMatch(/<button type="button" class="btn btn-secondary btn-sm" aria-pressed="false">Show 1 inactive agent<\/button>/);
    expect(html).toContain("The totals include 2 contracts booked by an agent who has left, hidden above.");
    const foot = html.slice(html.indexOf("<tfoot>"), html.indexOf("</tfoot>"));
    expect([...foot.matchAll(/<td[^>]*>([^<]*)/g)].map((m) => m[1]).slice(0, 2)).toEqual(["Totals", "6"]);
    // The insights and their medians are gone (Jeff, 2026-12-29).
    expect(html).not.toMatch(/insights|Median/i);
    // Ben's goal is commission to the agent: $15,000 of $40,000 with half the year gone.
    expect(row("Ben Ortiz")).toContain("$15K / $40K");
    expect(row("Ben Ortiz")).toContain("Behind");
    // Cy booked and is no agent on the close rate report: he doesn't show up (Jeff, 2026-12-29), and the note says his contracts are left out.
    expect(html).not.toContain("Cy Lane");
    expect(html).toContain("The totals leave out 2 contracts booked in the period by people who aren&#x27;t on this table.");
    expect(html).toContain("Only people on Salesforce&#x27;s Close Rate (Trailing 12 Months) report are listed.");
    // An active agent with no contracts in the period is still listed.
    expect(html).toContain(">Di Moss<");
    expect(html).not.toContain("fills in the next time");
    expect(html).toContain("Overall close rate arrives with its Salesforce report");
    // Hand raises are off this table (Jeff, 2026-12-18).
    expect(html).not.toContain("Hand Raises");
    expect(html).not.toContain("Hand raises");

    // Before the report has sent the column, it is blank and the table says why;
    // a commission goal shows, with no pace to give yet.
    const before = band([person("Ada Park", 1200000, 0, 0), person("Ben Ortiz", 900000, 0, 0)]);
    expect(before).toContain("fills in the next time the Salesforce report comes through");
    const benBefore = before.slice(before.indexOf(">Ben Ortiz<"), before.indexOf("</tr>", before.indexOf(">Ben Ortiz<")));
    expect(benBefore).toContain("$40K");
    expect(benBefore).not.toContain("wr-agent-pace");
    // A goal reached or passed says so, lit up, in place of the pace word (Jeff, 2026-12-19).
    const met = band([person("Ada Park", 1200000, 18000, 2), person("Ada Park", 1200000, 18000, 2), person("Ben Ortiz", 900000, 15000, 2)]);
    const adaMet = met.slice(met.indexOf(">Ada Park<"), met.indexOf("</tr>", met.indexOf(">Ada Park<")));
    expect(adaMet).toContain("4 / 4");
    expect(adaMet).toContain('wr-agent-pace-met">Goal met<');
    expect(adaMet).not.toContain("Ahead");
    expect(met.slice(met.indexOf(">Ben Ortiz<"), met.indexOf("</tr>", met.indexOf(">Ben Ortiz<")))).not.toContain("Goal met");
    // Once the overall close rates have come through, they show and the note goes.
    const after = band([person("Ada Park", 1200000, 18000, 2)], [agent("Ada Park", { closeRateAllTime: 0.0362 })]);
    expect(after).toContain("3.6%");
    // A close rate slightly under 4% is marked yellow, one well under it red, and 4.1% not at all (Jeff, 2026-12-19).
    expect(after).toMatch(/<td[^>]*class="wr-rate-near"[^>]*>3\.6%<\/td>/);
    expect(after).toMatch(/<td style="[^"]*">4\.1%<\/td>/);
    const low = band([person("Ada Park", 1200000, 18000, 2)], [{ ...agent("Ada Park", { closeRateAllTime: 0.0088 }), closeRate12m: 0.0275 }]);
    expect(low).toMatch(/<td[^>]*class="wr-rate-low"[^>]*>2\.8%<\/td>/);
    expect(low).toMatch(/<td[^>]*class="wr-rate-low"[^>]*>0\.9%<\/td>/);
    expect(low).toContain("yellow slightly below 4%, red under 3%");
    expect(after).not.toContain("Overall close rate arrives");
  });

  it("lights a Big Goal's bar up once the goal is reached, and not before", () => {
    const goal = (over: Partial<GoalProgress>): GoalProgress => ({
      metric: "transactions",
      label: "Booked Contracts",
      target: 100,
      stretchTarget: null,
      actual: 50,
      progress: 0.5,
      expected: 0.5,
      pace: "on_pace",
      projected: 100,
      ...over,
    });
    const card = (goals: GoalProgress[]) =>
      renderToStaticMarkup(
        createElement(GoalsCard, { year: 2026, goals, targets: [], sample: false, loading: false, error: null, onSaved: () => {} }),
      );
    const rows = (html: string) => html.split("<li ").slice(1);

    const [short, exact, past, stretch, unmeasured] = rows(
      card([
        goal({ actual: 99, progress: 0.99, pace: "ahead" }),
        goal({ metric: "pre_split", label: "Pre-Split Booked Revenue", actual: 100, progress: 1, pace: "ahead" }),
        goal({ metric: "post_split", label: "Post-Split Booked Revenue", actual: 130, progress: 1.3, pace: "ahead", stretchTarget: 150 }),
        goal({ metric: "profit", label: "Booked Profit", actual: 160, progress: 1.6, pace: "ahead", stretchTarget: 150, countedThrough: "2026-11" }),
        // No expenses entered: the profit goal can't be measured, so it can't be met.
        goal({ metric: "profit", label: "Booked Profit", actual: 0, progress: 0, countedThrough: null }),
      ]),
    );
    expect(short).not.toContain("wr-goal-met");
    // Fireworks are for a goal met: three small bursts of twelve sparks, hidden from screen readers.
    expect(short).not.toContain("wr-fireworks");
    expect(exact).toContain('<span class="wr-fireworks" aria-hidden="true">');
    expect(exact.split('class="wr-burst"').length - 1).toBe(3);
    expect(exact.split("<i ").length - 1).toBe(36);
    expect(unmeasured).not.toContain("wr-fireworks");
    expect(short).toContain("Ahead of pace");
    expect(short).toContain("wr-bar-pace");
    for (const row of [exact, past, stretch]) {
      expect(row).toContain("wr-goal-met");
      // The bar is full, never past its track, and the pace mark is gone.
      expect(row).toContain('style="width:100%"');
      expect(row).not.toContain("wr-bar-pace");
      expect(row).not.toContain("Ahead of pace");
    }
    expect(exact).toContain("Goal met");
    expect(past).toContain("Goal met");
    expect(past).toContain("130%");
    expect(stretch).toContain("Stretch goal met");
    expect(unmeasured).not.toContain("wr-goal-met");
  });

  it("has a tab for next year on Big Goals, and opens on the year in progress", () => {
    const html = renderToStaticMarkup(
      createElement(GoalsCard, { year: 2026, goals: [], targets: [], sample: false, loading: false, error: null, onSaved: () => {} }),
    );
    expect(html).toContain("Big Goals (2026)");
    const tabs = [...html.matchAll(/<button type="button" role="tab" aria-selected="(true|false)"[^>]*>(\d{4})</g)].map((m) => `${m[2]}:${m[1]}`);
    expect(tabs).toEqual(["2026:true", "2027:false"]);
    expect(html).toContain("No goals set for 2026.");
  });

  it("holds the agents to last year's goals when last year is the period, with nothing left to set", () => {
    const band = (over: Record<string, unknown> = {}) =>
      renderToStaticMarkup(
        createElement(AgentPerformanceBand, {
          rows: [{ month: "2026-03", name: "Ada Park", contracts: 3, volume: 1500000, preSplit: 45000, postSplit: 20000, agentCommission: 25000 }],
          agents: [{ name: "Ada Park", photoUrl: null, rookie: false, inactive: false, closeRate12m: 0.05, closeRateAllTime: 0.04 }],
          goals: [{ name: "Ada Park", kind: "contracts", target: 4 }],
          months: Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`),
          year: 2026,
          yearShare: 1,
          periodLabel: "Last Year",
          loading: false,
          onGoalsSaved: () => {},
          ...over,
        } as never),
      );
    const html = band({ ended: true });
    // The year is over: where it ended against its goal, in place of a pace.
    expect([...html.matchAll(/<th[^>]*><button[^>]*>([^<]+)</g)].map((m) => m[1])).toContain("Result");
    expect(html).toContain(">2026 Goal<");
    expect(html).toContain("3 / 4");
    expect(html).toContain(">75%<");
    expect(html).not.toContain("Behind");
    expect(html).not.toContain("at this rate");
    expect(html).toContain("Goal and result are for 2026");
    // Goals are set for this year and next: no year tabs and no Edit Goals on last year's.
    expect(html).not.toContain('role="tab"');
    expect(html).not.toContain("Edit Goals");
    // The same table for the year in progress keeps them.
    const live = band();
    expect(live).toContain('role="tab"');
    expect(live).toContain("Edit Goals");
    expect([...live.matchAll(/<th[^>]*><button[^>]*>([^<]+)</g)].map((m) => m[1])).toContain("Pace");
  });

  it("has a tab for last year on Big Goals once the hub holds it, and shows how the year ended", () => {
    const goal = (over: Partial<GoalProgress>): GoalProgress => ({
      metric: "transactions",
      label: "Booked Contracts",
      target: 200,
      stretchTarget: null,
      actual: 170,
      progress: 0.85,
      expected: 1,
      pace: "behind",
      projected: 170,
      ...over,
    });
    const ended = [goal({}), goal({ metric: "post_split", label: "Post-Split Booked Revenue", target: 100, actual: 120, progress: 1.2, pace: "ahead", projected: 120 })];
    const html = renderToStaticMarkup(
      createElement(GoalsCard, { year: 2027, goals: [], targets: [], sample: false, loading: false, error: null, onSaved: () => {}, previous: { year: 2026, goals: ended } }),
    );
    // Last year's tab comes first; the card still opens on the year in progress.
    const tabs = [...html.matchAll(/<button type="button" role="tab" aria-selected="(true|false)"[^>]*>(\d{4})</g)].map((m) => `${m[2]}:${m[1]}`);
    expect(tabs).toEqual(["2026:false", "2027:true", "2028:false"]);
    expect(html).toContain("Big Goals (2027)");

    const [missed, met] = renderToStaticMarkup(createElement(EndedGoals, { year: 2026, goals: ended })).split("<li ").slice(1);
    // Where the year ended: no pace, no pace mark and nothing it is on track for.
    expect(missed).toContain("<strong>170</strong> / 200");
    expect(missed).toContain("Ended at 85% of the goal");
    expect(missed).not.toContain("on track for");
    expect(missed).not.toContain("wr-bar-pace");
    expect(missed).not.toContain("Behind pace");
    expect(met).toContain("wr-goal-met");
    expect(met).toContain("Goal met");
    expect(met).not.toContain("on track for");
    expect(renderToStaticMarkup(createElement(EndedGoals, { year: 2026, goals: [] }))).toContain("No goals were set for 2026.");
  });

  it("shows next year's goals beside this year's, with nothing measured yet", () => {
    const html = renderToStaticMarkup(
      createElement(UpcomingGoals, {
        year: 2027,
        thisYear: 2026,
        targets: [
          { metric: "transactions", target: 200, stretchTarget: null },
          { metric: "pre_split", target: 2800000, stretchTarget: null },
          { metric: "post_split", target: 1402000, stretchTarget: null },
          { metric: "profit", target: 700000, stretchTarget: 1200000 },
        ],
        current: [
          { metric: "transactions", target: 175, stretchTarget: null },
          { metric: "pre_split", target: 2800000, stretchTarget: null },
          { metric: "post_split", target: 1400000, stretchTarget: null },
        ],
      }),
    );
    const [contracts, preSplit, postSplit, profit] = html.split("<li ").slice(1);
    expect(contracts).toContain("<strong>200</strong>");
    expect(contracts).toContain("Up 14% on 2026&#x27;s goal of 175");
    expect(preSplit).toContain("The same as 2026&#x27;s goal of $2.80M");
    // A change too small to round to a percent is not called none.
    expect(postSplit).toContain("Up under 1% on 2026&#x27;s goal of $1.40M");
    expect(profit).toContain("2027 goal · stretch $1.20M");
    expect(profit).toContain("No 2026 goal to hold it against");
    // Nothing has been booked in it: no filled bar, no pace, no percent.
    expect(html).not.toContain("wr-bar-fill");
    for (const word of ["Ahead", "On pace", "Behind", "on track", "wr-bar-pace"]) expect(html).not.toContain(word);
    expect(html).not.toContain("wr-goal-met");
    expect(html.split("Starts Jan 1").length - 1).toBe(4);
  });

  it("lays the art's lights over the picture, each at its own spot, out of a screen reader's way", () => {
    const html = renderToStaticMarkup(createElement(BannerFx));
    expect(html).toContain('<div class="wr-banner-fx" aria-hidden="true">');
    expect(html.split("wr-fx-pin").length - 1).toBe(3);
    expect(html.split("wr-fx-light").length - 1).toBe(5);
    // Steam off both coffees: three wisps a mug.
    expect(html.split("wr-fx-steam").length - 1).toBe(2);
    expect(html.split("<i ").length - 1).toBe(6);
    // Lakewood Ranch's pin: 1028 of 2000 across, 322 of 813 down.
    expect(html).toMatch(/left:51\.4%;top:39\.6\d*%/);
    // Every spot is inside the picture.
    for (const [, left, top] of html.matchAll(/left:([\d.]+)%;top:([\d.]+)%/g)) {
      expect(Number(left)).toBeGreaterThan(0);
      expect(Number(left)).toBeLessThan(100);
      expect(Number(top)).toBeGreaterThan(0);
      expect(Number(top)).toBeLessThan(100);
    }
  });

  it("makes each month of the chart something to open, by mouse or keyboard", () => {
    const html = renderToStaticMarkup(
      createElement(MoneyChart, {
        months: [{ month: "2026-01", contracts: 1, closings: 0, preSplit: 100, postSplit: 50, adSpend: 20, otherExpenses: 40, profit: -10 } as never],
        expenses: [],
      }),
    );
    expect(html).toContain("click it for what is behind them");
    expect(html).toMatch(/class="wr-chart-month"[^>]*role="button"[^>]*tabindex="0"/);
    expect(html).toContain("Open for its contracts and expenses");
    // The table under the chart opens a month too.
    expect(html).toMatch(/<button type="button" class="wr-line-open"[^>]*>Jan 2026<\/button>/);
    // Nothing is open until a month is picked.
    expect(html).not.toContain("wr-month");
  });

  it("opens a month into its numbers, its contracts and its spending by category", () => {
    const month = { month: "2026-11", contracts: 3, closings: 2, preSplit: 61500, postSplit: 27400, adSpend: 18000, otherExpenses: 21350.5, profit: -11950.5, realizedIncome: 31000, projectedExpenses: 4000 };
    const html = renderToStaticMarkup(
      createElement(MonthDetail, {
        month: month as never,
        expenses: [
          { month: "2026-11", category: "payroll", amount: 14200, estimated: false },
          { month: "2026-11", category: "marketing", amount: 18000, estimated: true },
          { month: "2026-11", category: "software", amount: 4150.5, estimated: false },
          { month: "2026-11", category: "travel", amount: 3000, estimated: false },
          // Another month's spending is no part of this one.
          { month: "2026-10", category: "gifts", amount: 999, estimated: false },
        ],
        onClose: () => {},
      }),
    );
    expect(html).toContain("<h3>Nov 2026</h3>");
    // Booked less everything spent, what is still expected included: a loss, said in words and in red, and marked as an estimate.
    expect(html).toContain("<span>Booked loss · est.</span>");
    expect(html).toMatch(/<b class="wr-bad">−\$12K<\/b>/);
    expect(html).toContain("<span>Realized income</span>");
    // Income is Salesforce's closings, never QuickBooks' income (Jeff, 2026-12-29).
    expect(html).not.toContain("QuickBooks records");
    expect(html).toContain("Income ($31K closed) is the post-split on the closings dated in Nov 2026, by Estimated Close Date in Salesforce");
    // Expenses are one figure, the estimate counted in, and the line under the tiles says how much of it that is.
    expect(html).toMatch(/<span>Expenses · est.<\/span><b>\$39K<\/b>/);
    expect(html).toContain("Expenses include $4K estimated.");
    expect(html).not.toContain("Spend still expected");
    // Realized counts the same spending: 31,000 − 39,350.50.
    expect(html).toMatch(/<span>Realized loss · est.<\/span><b class="wr-bad">−\$8K<\/b>/);
    // The contracts are read when the window opens.
    expect(html).toContain("contracts booked in the month");
    expect(html).toContain("Loading…");
    // Spending by category, biggest first, each something to open, adding up to the month.
    const categories = [...html.matchAll(/class="wr-line-open"[^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(categories).toEqual(["Marketing (ad spend)", "Payroll", "Software", "Travel"]);
    expect(html).not.toContain("Gifts");
    expect(html).toContain("$39,350.50");
    expect(html).toContain("4 categories");
    expect(html).toContain("est.");
    expect(html).toContain("$4K of this is estimated");

    // Before the spending has been read, and with none entered.
    const waiting = renderToStaticMarkup(createElement(MonthDetail, { month: month as never, expenses: null, onClose: () => {} }));
    expect(waiting.split("Loading…").length - 1).toBe(2);
    const none = renderToStaticMarkup(
      createElement(MonthDetail, { month: { ...month, realizedIncome: undefined, projectedExpenses: 0 } as never, expenses: [], onClose: () => {} }),
    );
    expect(none).toContain("No expenses entered for Nov 2026 yet.");
    expect(none).not.toContain("Realized income");
  });

  it("has a tab for next year on Agent Performance, and makes each agent's name something to open", () => {
    const html = renderToStaticMarkup(
      createElement(AgentPerformanceBand, {
        rows: [{ month: "2026-11", name: "Ada Park", contracts: 2, preSplit: 30000, postSplit: 12000, offeringTotal: 1200000, offeringCount: 2, agentCommission: 18000, agentCommissionCount: 2 }],
        agents: [{ name: "Ada Park", inactive: false, rookie: false, photo: null, closeRate12m: 0.05, closeRateAllTime: null }],
        goals: [],
        months: ["2026-11"],
        year: 2026,
        yearShare: 0.9,
        periodLabel: "Last Month",
        loading: false,
        onGoalsSaved: () => {},
      }),
    );
    const tabs = [...html.matchAll(/<button type="button" role="tab" aria-selected="(true|false)"[^>]*>(\d{4})</g)].map((m) => `${m[2]}:${m[1]}`);
    expect(tabs).toEqual(["2026:true", "2027:false"]);
    // On this year's tab the period shows, and the name opens the agent's contracts.
    expect(html).toContain("Last Month");
    expect(html).toMatch(/<button type="button" class="wr-line-open" title="See Ada Park&#x27;s contracts for the period">Ada Park<\/button>/);
    expect(html).toContain("Open an agent for their contracts in the period.");
  });

  it("shows next year's agent goals beside this year's, and what each has done so far", () => {
    const standing = (name: string, over: { inactive?: boolean; rookie?: boolean } = {}) => ({ name, inactive: false, rookie: false, photo: null, closeRate12m: null, closeRateAllTime: null, ...over });
    const totals = (name: string, contracts: number, agentCommission: number | null) => ({ name, contracts, preSplit: 0, postSplit: 0, avgDealSize: null, agentCommission });
    const table = (goals: { name: string; kind: "contracts" | "commission"; target: number }[]) =>
      renderToStaticMarkup(
        createElement(UpcomingAgentGoals, {
          year: 2027,
          thisYear: 2026,
          people: [
            { name: "Ada Park", standing: standing("Ada Park"), goal: { kind: "contracts", target: 30 } },
            { name: "Ben Ortiz", standing: standing("Ben Ortiz", { rookie: true }), goal: { kind: "contracts", target: 20 } },
            { name: "Cy Lane", standing: standing("Cy Lane"), goal: null },
            { name: "Di Moss", standing: standing("Di Moss", { inactive: true }), goal: { kind: "contracts", target: 12 } },
            { name: "Not set", standing: null, goal: null },
          ],
          goals,
          yearTotals: [totals("ada  park", 33, 310000), totals("Ben Ortiz", 20, 262000), totals("Di Moss", 6, 60000)],
          onSet: () => {},
        }),
      );
    const html = table([
      { name: "Ada Park", kind: "contracts", target: 36 },
      { name: "ben ortiz", kind: "commission", target: 300000 },
      // A goal held for someone who has left is not shown.
      { name: "Di Moss", kind: "contracts", target: 15 },
    ]);
    const headings = [...html.matchAll(/<th[^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(headings).toEqual(["Agent", "2027 Goal", "2026 Goal", "Change", "2026 So Far"]);
    const row = (name: string) => {
      const at = html.indexOf(`</span>${name}`);
      return [...html.slice(at, html.indexOf("</tr>", at)).matchAll(/<td[^>]*>(?:<b>)?([^<]*)/g)].map((m) => m[1]);
    };
    // Contracts again: up a fifth, with her contracts so far.
    expect(row("Ada Park")).toEqual(["36", "30", "Up 20%", "33"]);
    // A commission goal where it was contracts: no percent to give, and so far in commission.
    expect(row("Ben Ortiz")).toEqual(["$300K", "20", "A different kind", "$262K"]);
    // No goal either year, nothing booked.
    expect(row("Cy Lane")).toEqual(["—", "—", "—", "0"]);
    // Gone: not listed, and the note says so. Someone not on the Agents page stays.
    expect(html).not.toContain("Di Moss");
    expect(html).toContain("One agent who is no longer active isn&#x27;t listed.");
    expect(html).toContain("</span>Not set");
    expect(html).not.toContain("No agent goals set for 2027 yet.");
    expect(html).not.toContain("wr-agent-pace");

    expect(table([])).toContain("No agent goals set for 2027 yet.");
  });

  it("opens an agent into their contracts for the period, read when the window opens", () => {
    const html = renderToStaticMarkup(
      createElement(AgentContracts, { name: "Ada Park", months: ["2026-10", "2026-11"], periodLabel: "This Quarter", onClose: () => {} }),
    );
    expect(html).toContain('aria-label="Ada Park: contracts, This Quarter"');
    expect(html).toMatch(/<h3>Ada Park<span>This Quarter<\/span><\/h3>/);
    expect(html).toContain("Loading…");
    // A period with no months in it has nothing to ask for.
    const empty = renderToStaticMarkup(createElement(AgentContracts, { name: "Ada Park", months: [], periodLabel: "Last Month", onClose: () => {} }));
    expect(empty).toContain("No contracts booked by Ada Park in this period.");
  });

  it("totals the contracts under the agents' table, and under next year's goals", () => {
    const person = (name: string, contracts: number) => ({ month: "2026-11", name, contracts, preSplit: 0, postSplit: contracts * 6000, offeringTotal: 0, offeringCount: 0, agentCommission: 0, agentCommissionCount: 0 });
    const agent = (name: string) => ({ name, inactive: false, rookie: false, photo: null, closeRate12m: 0.05, closeRateAllTime: null });
    const html = renderToStaticMarkup(
      createElement(AgentPerformanceBand, {
        // Lynn Brown books and is left off this table.
        rows: [person("Ada Park", 7), person("Ben Ortiz", 5), person("Lynn Brown", 3)],
        agents: [agent("Ada Park"), agent("Ben Ortiz"), agent("Cy Lane")],
        goals: [
          { name: "Ada Park", kind: "contracts", target: 30 },
          { name: "Ben Ortiz", kind: "commission", target: 250000 },
          { name: "Cy Lane", kind: "contracts", target: 24 },
        ],
        months: ["2026-11"],
        year: 2026,
        yearShare: 0.9,
        periodLabel: "Last Month",
        loading: false,
        onGoalsSaved: () => {},
      }),
    );
    const foot = html.slice(html.indexOf("<tfoot>"), html.indexOf("</tfoot>"));
    const cells = [...foot.matchAll(/<td[^>]*>([^<]*)/g)].map((m) => m[1]);
    // Twelve contracts on the table; the two contracts goals come to 54.
    // And the money (Jeff, 2026-12-29): $72,000 post-split; no commission to the agents has come through here.
    expect(cells).toEqual(["Totals", "12", "", "$72K", "—", "54", ""]);
    // Nobody on the table has left: nothing to show or hide.
    expect(html).not.toContain("inactive agent");
    expect(foot).toContain("The 2026 contracts goals of 2 agents, added up. One goal is in commission and not counted");
    expect(html).toContain("The totals leave out 3 contracts booked in the period by people who aren&#x27;t on this table.");

    const standing = (name: string) => ({ name, inactive: false, rookie: false, photo: null, closeRate12m: null, closeRateAllTime: null });
    const totals = (name: string, contracts: number) => ({ name, contracts, preSplit: 0, postSplit: 0, avgDealSize: null, agentCommission: null });
    const next = renderToStaticMarkup(
      createElement(UpcomingAgentGoals, {
        year: 2027,
        thisYear: 2026,
        people: [
          { name: "Ada Park", standing: standing("Ada Park"), goal: { kind: "contracts", target: 30 } },
          { name: "Ben Ortiz", standing: standing("Ben Ortiz"), goal: { kind: "commission", target: 250000 } },
          { name: "Cy Lane", standing: standing("Cy Lane"), goal: { kind: "contracts", target: 20 } },
        ],
        goals: [
          { name: "Ada Park", kind: "contracts", target: 36 },
          { name: "Ben Ortiz", kind: "commission", target: 300000 },
          { name: "Cy Lane", kind: "contracts", target: 24 },
        ],
        yearTotals: [totals("Ada Park", 33), totals("Ben Ortiz", 20), totals("Cy Lane", 12)],
        onSet: () => {},
      }),
    );
    const nextFoot = next.slice(next.indexOf("<tfoot>"), next.indexOf("</tfoot>"));
    // 36 + 24 against 30 + 20, with 65 booked so far by the three of them.
    expect([...nextFoot.matchAll(/<td[^>]*>([^<]*)/g)].map((m) => m[1])).toEqual(["Total contracts", "60", "50", "Up 20%", "65"]);
    expect(next).toContain("a goal in commission isn&#x27;t in them (1 for 2027).");

    // With a goal not set for next year yet, the totals count different agents: no percentage between them.
    const partly = renderToStaticMarkup(
      createElement(UpcomingAgentGoals, {
        year: 2027,
        thisYear: 2026,
        people: [
          { name: "Ada Park", standing: standing("Ada Park"), goal: { kind: "contracts", target: 30 } },
          { name: "Cy Lane", standing: standing("Cy Lane"), goal: { kind: "contracts", target: 20 } },
        ],
        goals: [{ name: "Ada Park", kind: "contracts", target: 36 }],
        yearTotals: [],
        onSet: () => {},
      }),
    );
    const partlyFoot = partly.slice(partly.indexOf("<tfoot>"), partly.indexOf("</tfoot>"));
    expect([...partlyFoot.matchAll(/<td[^>]*>([^<]*)/g)].map((m) => m[1])).toEqual(["Total contracts", "36", "50", "—", "0"]);
    expect(partlyFoot).toContain("don&#x27;t count the same agents");
  });

  it("folds Ad Spend, Where The Money Goes and Agent Performance down to their titles when the page loads", () => {
    const sites = renderToStaticMarkup(
      createElement(SitesBand, {
        rows: [{ month: "2026-11", site: "Life at Lakewood", adSpend: 500, joins: 20, handRaises: 4, contracts: 1, preSplit: 9000, postSplit: 6000 }],
        months: ["2026-11"],
        order: ["Life at Lakewood"],
        periodLabel: "Last Month",
        loading: false,
      }),
    );
    const expenses = renderToStaticMarkup(
      createElement(ExpensesBand, {
        rows: [{ month: "2026-11", category: "meals", amount: 40, estimated: false }],
        setAside: [],
        months: ["2026-11"],
        previous: [],
        periodLabel: "Last Month",
        partMonth: false,
        loading: false,
      }),
    );
    const agents = renderToStaticMarkup(
      createElement(AgentPerformanceBand, {
        rows: [{ month: "2026-11", name: "Ada Park", contracts: 2, preSplit: 30000, postSplit: 12000, offeringTotal: 1200000, offeringCount: 2, agentCommission: 18000, agentCommissionCount: 2 }],
        agents: [{ name: "Ada Park", inactive: false, rookie: false, photo: null, closeRate12m: 0.05, closeRateAllTime: null }],
        goals: [],
        months: ["2026-11"],
        year: 2026,
        yearShare: 0.9,
        periodLabel: "Last Month",
        loading: false,
        onGoalsSaved: () => {},
      }),
    );
    for (const [html, title] of [
      [sites, "Ad Spend"],
      [expenses, "Where The Money Goes"],
      [agents, "Agent Performance"],
    ]) {
      // The title is the button that opens it, and it says the section is shut.
      const button = html.match(/<h3><button type="button" class="wr-fold" aria-expanded="(true|false)" aria-controls="([^"]+)">.*?<\/button><\/h3>/);
      expect(button?.[0]).toContain(title);
      expect(button?.[1]).toBe("false");
      // The button names the body it opens, and the body is hidden.
      expect(html).toContain(`<div id="${button?.[2]}" hidden="">`);
      expect(html).toContain('class="card wr-card wr-folded"');
      // The period still shows on the folded bar.
      expect(html).toContain("Last Month");
    }
    // The section that was Sites.
    expect(sites).not.toContain(">Sites<");
  });

  it("shows the income still expected beside what has closed, and counts it in realized profit", () => {
    const received = { month: "2026-12", contracts: 4, closings: 2, preSplit: 80000, postSplit: 40000, adSpend: 9000, otherExpenses: 6000, profit: 25000, realizedIncome: 41000 };
    // The month in progress carries what its closings to come are expected to bring in.
    const month = { ...received, expectedIncome: 45254, expectedClosings: 8 };
    const outlook: PeriodOutlook = { expectedIncome: 45254, expectedClosings: 8, expectedMonths: ["2026-12"], through: "2026-12-31", unmarkedIncome: 36877, unmarkedClosings: 5, unmarkedMonths: ["2026-12"] };
    const card = (over: Record<string, unknown> = {}) =>
      renderToStaticMarkup(
        createElement(StatusCard, {
          totals: periodTotals([month]),
          error: null,
          period: "month",
          onPeriod: () => {},
          source: { sample: false, syncedAt: null, syncError: null },
          year: 2026,
          now: new Date("2026-12-21T15:00:00Z"),
          onExpensesSaved: () => {},
          outlook,
          ...over,
        } as never),
      );
    const html = card();
    // Income is one figure, 41,000 closed and 45,254 expected, and the line under it says how much is expected and opens the closings.
    expect(html).toMatch(/Realized Income · est.<\/div><div class="wr-tile-value wr-tile-green">\$86K<\/div><button type="button" class="wr-tile-more"[^>]*>includes \$45K still expected<\/button>/);
    expect(html).not.toContain(">Realized Income<");
    // The booked figures are named as booked (Jeff, 2026-12-29).
    for (const label of ["Booked Contracts", "Pre-Split (Booked)", "Post-Split (Booked)"]) expect(html).toContain(`<div class="wr-tile-label">${label}</div>`);
    // The periods, in order; Custom only where there are months to pick from.
    expect([...html.matchAll(/<option value="([a-z_]+)"/g)].map((m) => m[1])).toEqual(["month", "last_month", "quarter", "last_quarter", "ytd", "next_year"]);
    expect(html).toContain('<option value="last_quarter">Last Quarter</option>');
    expect(html).not.toContain('type="month"');
    // Last Year (Jeff, 2027-01-01) is offered once the hub holds last year's months, after This Year.
    const withLastYear = card({ hasLastYear: true });
    expect([...withLastYear.matchAll(/<option value="([a-z_]+)"/g)].map((m) => m[1])).toEqual(["month", "last_month", "quarter", "last_quarter", "ytd", "last_year", "next_year"]);
    expect(withLastYear).toContain('<option value="last_year">Last Year</option>');
    // No income figure is QuickBooks' (Jeff, 2026-12-29).
    expect(html).not.toMatch(/income[^.]*QuickBooks|QuickBooks records/i);
    expect(html).toContain("What is expected is post-split from 8 closings to come by Dec 31.");
    // A closing past its date counts as closed, and the card says how much of the income that is.
    expect(html).toContain("Income counts 5 closings ($37K) with a date already gone by that aren&#x27;t marked Closed - Won in Salesforce: taken as closed.");
    // Realized profit counts it, and says so: 41,000 + 45,254 − 15,000.
    expect(html).toMatch(/Realized Profit · est.<\/div><div class="wr-tile-value wr-tile-green">\$71K<\/div>/);
    expect(html).toContain("Realized profit $71K: income of $86K, less the same expenses. Income is the $41K post-split on closings that have closed, from Salesforce, and $45K still expected this month.");
    // Next Year is in the list of periods.
    expect(html).toContain('<option value="next_year">Next Year</option>');
    // The year so far goes by This Year in the list (Jeff, 2026-12-29); it was Year to Date.
    expect(html).toContain('<option value="ytd">This Year</option>');
    expect(html).not.toContain("Year to Date");
    // Nothing expected: nothing said.
    const none = card({ totals: periodTotals([received]), outlook: { ...outlook, expectedIncome: 0, expectedClosings: 0, expectedMonths: [], unmarkedIncome: 0, unmarkedClosings: 0, unmarkedMonths: [] } });
    expect(none).not.toContain("wr-tile-more");
    expect(none).not.toContain("expected");
    // Then realized profit is closed less spent, and no estimate: 41,000 − 15,000.
    expect(none).toMatch(/Realized Profit<\/div><div class="wr-tile-value wr-tile-green">\$26K<\/div>/);
    // A year to date in June expects closings to the year's end; realized profit counts only June's.
    const june = card({ outlook: { ...outlook, expectedIncome: 120000, expectedClosings: 20 } });
    expect(june).toContain("By Dec 31, $120K post-split is expected from 20 closings to come; income counts only this month&#x27;s part.");
    // Nothing expected this month, but closings later in the period: income is what has closed, with the rest beside it.
    const later = card({ totals: periodTotals([received]) });
    expect(later).toMatch(/Realized Income<\/div><div class="wr-tile-value wr-tile-green">\$41K<\/div><button type="button" class="wr-tile-more"[^>]*>\+ \$45K expected by Dec 31 · 8 closings<\/button>/);
    expect(later).toContain("Still expected by Dec 31: $45K post-split from 8 closings to come. It is not in income.");
    expect(card({ totals: periodTotals([received]), outlook: null })).not.toContain("wr-tile-more");
    // One closing, in the singular.
    expect(card({ outlook: { ...outlook, expectedClosings: 1, unmarkedClosings: 1 } })).toContain("Income counts 1 closing ($37K) with a date already gone by that isn&#x27;t marked");
  });

  it("offers a custom range of months, with two month boxes while it is picked", () => {
    const month = { month: "2026-11", contracts: 4, closings: 2, preSplit: 80000, postSplit: 40000, adSpend: 9000, otherExpenses: 6000, profit: 25000, realizedIncome: 41000 };
    const card = (over: Record<string, unknown> = {}) =>
      renderToStaticMarkup(
        createElement(StatusCard, {
          totals: periodTotals([month]),
          error: null,
          period: "custom",
          onPeriod: () => {},
          custom: { range: { from: "2026-10", to: "2026-11" }, min: "2026-01", max: "2027-12", onChange: () => {} },
          source: { sample: false, syncedAt: null, syncError: null },
          year: 2026,
          now: new Date("2026-12-21T15:00:00Z"),
          onExpensesSaved: () => {},
          outlook: null,
          ...over,
        } as never),
      );
    const html = card();
    expect(html).toContain('<option value="custom" selected="">Custom</option>');
    // From and to, by the month, held to the months there are figures for.
    expect(html).toMatch(/<input type="month" class="form-input" aria-label="From month" min="2026-01" max="2027-12" value="2026-10"\/>/);
    expect(html).toMatch(/<input type="month" class="form-input" aria-label="To month" min="2026-01" max="2027-12" value="2026-11"\/>/);
    expect(html).toContain("Whole months");
    // Another period picked: Custom is still in the list, without its boxes.
    const other = card({ period: "last_quarter" });
    expect(other).toContain('<option value="custom">Custom</option>');
    expect(other).toContain('<option value="last_quarter" selected="">Last Quarter</option>');
    expect(other).not.toContain('type="month"');
    // A range with no month begun yet reads as Next Year does: what is on its calendar, named for its months.
    const ahead = card({
      totals: periodTotals([]),
      notBegun: "Jan–Mar 2027",
      outlook: { expectedIncome: 161704, expectedClosings: 18, expectedMonths: ["2027-01", "2027-02", "2027-03"], through: "2027-03-31", unmarkedIncome: 0, unmarkedClosings: 0, unmarkedMonths: [] },
    });
    expect(ahead).toContain("Closings Scheduled");
    expect(ahead).toContain("Jan–Mar 2027 hasn&#x27;t begun");
    expect(ahead).toContain("18 closings with an Estimated Close Date in Jan–Mar 2027");
    expect(ahead).not.toContain("Booked Contracts");
  });

  it("shows next year as what is already on its calendar, and nothing booked or spent", () => {
    const html = renderToStaticMarkup(
      createElement(StatusCard, {
        totals: periodTotals([]),
        error: null,
        period: "next_year",
        onPeriod: () => {},
        source: { sample: false, syncedAt: null, syncError: null },
        year: 2026,
        now: new Date("2026-12-21T15:00:00Z"),
        onExpensesSaved: () => {},
        outlook: { expectedIncome: 85947, expectedClosings: 6, expectedMonths: ["2027-01", "2027-02"], through: "2027-12-31", lapsedIncome: 0, lapsedClosings: 0, lapsedMonths: [] },
      } as never),
    );
    expect(html).toMatch(/Closings Scheduled<\/div><div class="wr-tile-value">6<\/div><button type="button" class="wr-tile-more">See the closings<\/button>/);
    expect(html).toMatch(/Income Expected<\/div><div class="wr-tile-value wr-tile-green">\$86K<\/div>/);
    expect(html).toContain("2027 hasn&#x27;t begun, so nothing is booked, received or spent in it yet.");
    expect(html).toContain("6 closings with an Estimated Close Date in 2027");
    for (const gone of ["Pre-Split", "Post-Split", "Ad Spend", "Booked Profit", "View expenses", "Enter expenses"]) expect(html).not.toContain(gone);
  });

  it("draws the income still expected on top of what has closed, and next year's months as expected only", () => {
    const month = (m: string, over: Record<string, unknown> = {}) => ({ month: m, contracts: 2, closings: 1, preSplit: 40000, postSplit: 20000, adSpend: 5000, otherExpenses: 3000, profit: 12000, realizedIncome: 30000, ...over });
    const chart = renderToStaticMarkup(createElement(MoneyChart, { months: [month("2026-11"), month("2026-12", { expectedIncome: 10000, expectedClosings: 2 })] as never }));
    expect(chart).toContain("Income still expected");
    // Income is one figure with what is expected in it: 30,000 + 10,000.
    expect(chart).toContain("Dec 2026: booked $20K, income $40K of which $10K still expected, expenses $8K. Open for its contracts and expenses");
    // The December bar is received plus expected, 40,000 of an axis of 40,000, with the expected quarter hatched.
    expect(chart).toMatch(/<div class="wr-chart-bar" style="height:100%"><i class="wr-chart-hatch" style="color:#00b894;height:25%"><\/i>/);
    expect(chart).toContain(">Of which expected</th>");
    // December's row: booked, income with the expected in it, how much of it is expected, expenses, then booked and realized results.
    expect(chart).toMatch(/Dec 2026<\/button><\/td><td[^>]*>\$20K<\/td><td[^>]*>\$40K<\/td><td[^>]*>\$10K<\/td><td[^>]*>\$8K<\/td><td[^>]*class="wr-good">\+\$12K<\/td><td[^>]*class="wr-good">\+\$32K<\/td>/);
    // Without anything expected the chart draws no hatched part and has no column for it.
    const plain = renderToStaticMarkup(createElement(MoneyChart, { months: [month("2026-11")] as never }));
    expect(plain).not.toContain("wr-chart-hatch");
    expect(plain).not.toContain(">Of which expected</th>");
    expect(plain).not.toContain(">Of which estimated</th>");
    expect(plain).not.toContain(">Of which not marked closed</th>");
    // The legend names the income for what it is: closings that have closed.
    expect(plain).toContain("Realized income");
    expect(plain).not.toContain("Income received");
    expect(plain).toContain(">Realized Income</th>");

    // Closings past their date that Salesforce doesn't have as Closed - Won are in the income, and the table says how much of it they are.
    const unmarked = renderToStaticMarkup(createElement(MoneyChart, { months: [month("2026-11", { unmarkedIncome: 12000, unmarkedClosings: 3 })] as never }));
    expect(unmarked).toContain(">Of which not marked closed</th>");
    expect(unmarked).toMatch(/Nov 2026<\/button><\/td><td[^>]*>\$20K<\/td><td[^>]*>\$30K<\/td><td[^>]*>\$12K<\/td><td[^>]*>\$8K<\/td>/);

    // Estimated expenses: one figure with the estimate in it, how much of it is estimated, and both profits counting all of it.
    const spending = renderToStaticMarkup(createElement(MoneyChart, { months: [month("2026-12", { adSpend: 9000, otherExpenses: 7000, projectedExpenses: 6000, expectedIncome: 10000, expectedClosings: 2 })] as never }));
    expect(spending).toContain("Dec 2026: booked $20K, income $40K of which $10K still expected, expenses $16K of which $6K estimated. Open for its contracts and expenses");
    expect(spending).toContain(">Of which estimated</th>");
    // Expenses 16,000 with 6,000 estimated; booked 20,000 − 16,000; realized 30,000 + 10,000 − 16,000.
    expect(spending).toMatch(/<td[^>]*>\$16K<\/td><td[^>]*>\$6K<\/td><td[^>]*class="wr-good">\+\$4K<\/td><td[^>]*class="wr-good">\+\$24K<\/td>/);
    // The spent bar is the whole 16,000 with the expected 6,000 hatched on top.
    expect(spending).toMatch(/<i class="wr-chart-hatch" style="color:#e76624;height:37.5%"><\/i>/);

    const ahead = (m: string, over: Record<string, unknown> = {}) => ({ month: m, contracts: 0, closings: 0, preSplit: 0, postSplit: 0, adSpend: 0, otherExpenses: 0, profit: 0, upcoming: true, ...over });
    const next = renderToStaticMarkup(createElement(MoneyChart, { months: [ahead("2027-01", { expectedIncome: 23657, expectedClosings: 2 }), ahead("2027-02")] as never }));
    expect(next).toContain("Jan 2027: $24K expected from 2 closings to come. Open for the closings");
    expect(next).toContain("Feb 2027: no closings on the calendar yet");
    expect(next).toContain("Point at a month for its number, click it for its closings");
    expect(next).toContain(">Closings to come</th>");
    for (const gone of ["Booked (post-split)", "Spent", "Profit / Loss"]) expect(next).not.toContain(gone);
    // Months to come with no closing on the calendar: nothing to draw.
    expect(renderToStaticMarkup(createElement(MoneyChart, { months: [ahead("2027-01"), ahead("2027-02")] as never }))).toBe("");

    // This year's chart runs on through the months to come (Jeff, 2027-01-01): the month in progress as it is, then
    // each later month with only what its closings are expected to bring in.
    const year = renderToStaticMarkup(
      createElement(MoneyChart, { months: [month("2027-01", { expectedIncome: 10000, expectedClosings: 2 }), ahead("2027-02", { expectedIncome: 50000, expectedClosings: 4 }), ahead("2027-03")] as never }),
    );
    expect(year).toContain("Booked (post-split)");
    expect(year).toContain("Income still expected");
    expect(year).toContain("Jan 2027: booked $20K, income $40K of which $10K still expected, expenses $8K. Open for its contracts and expenses");
    expect(year).toContain("Feb 2027: $50K expected from 4 closings to come. Open for the closings");
    expect(year).toContain("Mar 2027: no closings on the calendar yet");
    // February's bar is all expected income: the whole of it hatched, at the top of a $50K axis.
    expect(year).toMatch(/<div class="wr-chart-bar" style="height:100%"><i class="wr-chart-hatch" style="color:#00b894;height:100%"><\/i>/);
    // In the table a month to come has its expected income and dashes elsewhere: no $0 booked or spent, no profit with nothing against it.
    expect(year).toMatch(/Feb 2027<\/button><\/td><td[^>]*>—<\/td><td[^>]*>\$50K<\/td><td[^>]*>\$50K<\/td><td[^>]*>—<\/td><td[^>]*>—<\/td><td[^>]*>—<\/td><\/tr>/);
    expect(year).toMatch(/Mar 2027<\/button><\/td>(<td[^>]*>—<\/td>){6}<\/tr>/);
    expect(year).toMatch(/Jan 2027<\/button><\/td><td[^>]*>\$20K<\/td><td[^>]*>\$40K<\/td><td[^>]*>\$10K<\/td><td[^>]*>\$8K<\/td><td[^>]*class="wr-good">\+\$12K<\/td><td[^>]*class="wr-good">\+\$32K<\/td>/);
  });

  it("opens the closings in a window that reads them when it opens, and a month's from the month", () => {
    const html = renderToStaticMarkup(createElement(ExpectedClosings, { months: ["2026-12"], label: "This Month", onClose: () => {} }));
    expect(html).toContain('aria-label="Closings, This Month"');
    expect(html).toMatch(/<h3>Closings<span>This Month<\/span><\/h3>/);
    expect(html).toContain("Loading…");
    // No months to ask about: nothing to wait for.
    expect(renderToStaticMarkup(createElement(ExpectedClosings, { months: [], label: "Last Month", onClose: () => {} }))).toContain("No closings on the calendar from today on.");
    const detail = renderToStaticMarkup(
      createElement(MonthDetail, {
        month: { month: "2026-12", contracts: 1, closings: 0, preSplit: 100, postSplit: 50, adSpend: 20, otherExpenses: 40, profit: -10, realizedIncome: 80, expectedIncome: 45254, expectedClosings: 8, unmarkedIncome: 36877, unmarkedClosings: 5 } as never,
        expenses: [],
        onClose: () => {},
      }),
    );
    // Income is one figure: 80 closed and 45,254 expected.
    expect(detail).toMatch(/<span>Realized income · est.<\/span><b>\$45K<\/b>/);
    expect(detail).not.toContain("Income still expected</span>");
    expect(detail).toContain("Income includes $45K still expected from 8 closings to come in the month: not received yet.");
    expect(detail).toContain("Income counts 5 closings past their date and not marked Closed - Won in Salesforce ($37K): taken as closed.");
    expect(detail).toContain("See the closings");
  });

  it("shows next year's goals on Agent Performance when next year is the period, with no tabs to pick it by", () => {
    const html = renderToStaticMarkup(
      createElement(AgentPerformanceBand, {
        rows: [],
        agents: [{ name: "Ada Park", inactive: false, rookie: false, photo: null, closeRate12m: 0.05, closeRateAllTime: null }],
        goals: [],
        months: ["2027-01"],
        year: 2026,
        yearShare: 0.97,
        periodLabel: "Next Year",
        loading: false,
        onGoalsSaved: () => {},
        nextYear: true,
      }),
    );
    expect(html).not.toContain('role="tab"');
    expect(html).toContain("Next Year");
    // Next year's goals are read when it shows; this year's table isn't drawn.
    expect(html).not.toContain("12-Mo Close");
  });
});
