import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ExpensesBand, MoneyChart, PeopleBand } from "@/app/dashboard/war-room/bands";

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

  it("lists each salesperson's deal size and commission, with a tag beside those who have one", () => {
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
    const band = (rows: ReturnType<typeof person>[]) =>
      renderToStaticMarkup(
        createElement(PeopleBand, {
          rows,
          agents: [
            { name: "ada  park", inactive: false, rookie: true },
            { name: "Ben Ortiz", inactive: true, rookie: false },
          ],
          months: ["2026-11"],
          periodLabel: "Last Month",
          loading: false,
        }),
      );
    const html = band([person("Ada Park", 1200000, 18000, 2), person("Ben Ortiz", 900000, 15000, 2), person("Cy Lane", 800000, 9000, 1)]);
    expect(html).toContain("Avg Deal Size");
    expect(html).toContain("Commission to Agent");
    expect(html).not.toContain("Hand Raises");
    expect(html).not.toContain("Response");
    // $1,200,000 over two contracts; $18,000 to the agent.
    expect(html).toContain("$600K");
    expect(html).toContain("$18K");
    const row = (name: string) => html.slice(html.indexOf(`>${name}<`), html.indexOf("</tr>", html.indexOf(`>${name}<`)));
    expect(row("Ada Park")).toContain("Rookie");
    expect(row("Ada Park")).not.toContain("Inactive");
    expect(row("Ben Ortiz")).toContain("Inactive");
    expect(row("Ben Ortiz")).not.toContain("Rookie");
    // Not on the Agents page: no tag.
    expect(row("Cy Lane")).not.toContain("wr-tag");
    expect(html).not.toContain("fills in the next time");

    // Before the report has sent the column, it is blank and the table says why.
    const before = band([person("Ada Park", 1200000, 0, 0)]);
    expect(before).toContain("fills in the next time the Salesforce report comes through");
  });
});
