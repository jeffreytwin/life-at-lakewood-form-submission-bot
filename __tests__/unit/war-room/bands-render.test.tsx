import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentPerformanceBand, ExpensesBand, MoneyChart } from "@/app/dashboard/war-room/bands";

describe("the bands, rendered", () => {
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

  it("lists each agent with their picture, tags, hand raises, close rates, goal and pace", () => {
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
    const band = (rows: ReturnType<typeof person>[], agents = [agent("ada  park", { rookie: true }), agent("Ben Ortiz", { inactive: true }), agent("Di Moss")]) =>
      renderToStaticMarkup(
        createElement(AgentPerformanceBand, {
          rows,
          agents,
          handRaises: [
            { month: "2026-11", name: "Ada Park", count: 41 },
            { month: "2026-10", name: "Ada Park", count: 900 },
          ],
          handRaisesSince: "2026-03",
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
    const html = band([person("Ada Park", 1200000, 18000, 2), person("Ben Ortiz", 900000, 15000, 2), person("Cy Lane", 800000, 9000, 1)]);
    expect(html).toContain("Agent Performance");
    // The columns, left to right.
    const headings = [...html.matchAll(/<th[^>]*><button[^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(headings).toEqual([
      "Agent", "Hand Raises", "Contracts", "12-Mo Close", "Overall Close", "Post-Split", "Commission to Agent", "2026 Goal", "Pace", "Avg Deal Size",
    ]);
    const row = (name: string) => html.slice(html.indexOf(`>${name}<`) - 400, html.indexOf("</tr>", html.indexOf(`>${name}<`)));
    // Ada: her picture, 41 hand raises in the period, 4.1% over twelve months, two of four booked.
    expect(row("Ada Park")).toContain("https://photos.example/adapark.jpg");
    expect(row("Ada Park")).toContain(">41<");
    expect(row("Ada Park")).toContain("4.1%");
    expect(row("Ada Park")).toContain("2 / 4");
    expect(row("Ada Park")).toContain("On pace");
    expect(row("Ada Park")).toContain("$600K");
    expect(row("Ada Park")).toContain("Rookie");
    expect(row("Ben Ortiz")).toContain("Inactive");
    expect(row("Ben Ortiz")).not.toContain("Rookie");
    // Ben's goal is commission to the agent: $15,000 of $40,000 with half the year gone.
    expect(row("Ben Ortiz")).toContain("$15K / $40K");
    expect(row("Ben Ortiz")).toContain("Behind");
    // Not on the Agents page: an initial for a picture, no tag.
    expect(row("Cy Lane")).toContain(">C</span>");
    expect(row("Cy Lane")).not.toContain("wr-tag ");
    // An active agent with no contracts in the period is still listed.
    expect(html).toContain(">Di Moss<");
    expect(html).not.toContain("fills in the next time");
    expect(html).toContain("Overall close rate arrives with its Salesforce report");
    expect(html).not.toContain("Hand raises by agent are held from");

    // Before the report has sent the column, it is blank and the table says why;
    // a commission goal shows, with no pace to give yet.
    const before = band([person("Ada Park", 1200000, 0, 0), person("Ben Ortiz", 900000, 0, 0)]);
    expect(before).toContain("fills in the next time the Salesforce report comes through");
    const benBefore = before.slice(before.indexOf(">Ben Ortiz<"), before.indexOf("</tr>", before.indexOf(">Ben Ortiz<")));
    expect(benBefore).toContain("$40K");
    expect(benBefore).not.toContain("wr-agent-pace");
    // Once the overall close rates have come through, they show and the note goes.
    const after = band([person("Ada Park", 1200000, 18000, 2)], [agent("Ada Park", { closeRateAllTime: 0.0362 })]);
    expect(after).toContain("3.6%");
    expect(after).not.toContain("Overall close rate arrives");
  });
});
