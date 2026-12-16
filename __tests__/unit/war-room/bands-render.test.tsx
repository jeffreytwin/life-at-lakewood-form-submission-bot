import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ExpensesBand, MoneyChart } from "@/app/dashboard/war-room/bands";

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
});
