import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

// What the store was asked to do, and how many QuickBooks amounts it says it holds.
const state = vi.hoisted(() => ({
  held: 0,
  replaced: null as { months: string[]; rows: { month: string; category: string; amount: number }[] } | null,
  successes: [] as number[],
  errors: [] as string[],
  income: null as { month: string; amount: number }[] | null,
  setAside: null as { month: string; kind: string; amount: number }[] | null,
  items: null as { month: string; line: string; amount: number }[] | null,
}));

vi.mock("@/lib/war-room/store", () => ({
  EXPENSES_FEED: "quickbooks_expenses",
  countQuickbooksExpenses: vi.fn(async () => state.held),
  replaceQuickbooksExpenses: vi.fn(
    async (months: string[], rows: { month: string; category: string; amount: number }[]) => {
      state.replaced = { months, rows };
      return { removed: 0 };
    },
  ),
  replaceIncome: vi.fn(async (_months: string[], rows: { month: string; amount: number }[]) => {
    state.income = rows;
  }),
  replaceExpenseItems: vi.fn(async (_months: string[], items: { month: string; line: string; amount: number }[]) => {
    state.items = items;
  }),
  replaceSetAside: vi.fn(async (_months: string[], rows: { month: string; kind: string; amount: number }[]) => {
    state.setAside = rows;
  }),
  recordSyncSuccess: vi.fn(async (_feed: string, n: number) => {
    state.successes.push(n);
  }),
  recordSyncError: vi.fn(async (_feed: string, message: string) => {
    state.errors.push(message);
  }),
}));

import { POST } from "@/app/api/webhooks/war-room/expenses/route";
import { NextRequest } from "next/server";

const SECRET = "test-secret";
const report = () =>
  JSON.parse(readFileSync(path.resolve(__dirname, "../../fixtures/war-room/quickbooks-profit-and-loss.json"), "utf8"));

function send(body: unknown) {
  return POST(
    new NextRequest("http://localhost/api/webhooks/war-room/expenses", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
  );
}

/** The report with every amount blanked. */
function emptyReport() {
  const text = JSON.stringify(report()).replace(/"value":"-?\d[\d.]*"/g, '"value":""');
  return JSON.parse(text);
}

beforeEach(() => {
  process.env.ZAPIER_UPCOMING_CLOSINGS_WEBHOOK_SECRET = ` ${SECRET} `;
  Object.assign(state, { held: 0, replaced: null, successes: [], errors: [], income: null });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T15:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("POST /api/webhooks/war-room/expenses", () => {
  it("refuses a wrong secret", async () => {
    const res = await send({ webhook_secret: "nope", report: report() });
    expect(res.status).toBe(401);
    expect(state.replaced).toBeNull();
  });

  it("refuses a send with no report", async () => {
    const res = await send({ webhook_secret: SECRET });
    expect(res.status).toBe(400);
  });

  it("stores the report's months and says what it did", async () => {
    const res = await send({ webhook_secret: SECRET, report: JSON.stringify(report()) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.months).toEqual({ from: "2026-01", through: "2026-02" });
    expect(state.replaced?.months).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(state.replaced?.rows.find((r) => r.month === "2026-01" && r.category === "marketing")?.amount).toBe(30000.1);
    // Charitable contributions are left off the dashboard.
    expect(state.replaced?.rows.some((r) => r.category === "charity")).toBe(false);
    // They are kept apart instead, with the taxes: January's 5,000 of giving and 9,100 of taxes.
    expect(state.setAside?.find((r) => r.month === "2026-01" && r.kind === "charity")?.amount).toBe(5000);
    expect(state.setAside?.find((r) => r.month === "2026-01" && r.kind === "taxes")?.amount).toBe(9100);
    expect(state.successes).toEqual([state.replaced?.rows.length]);
    expect(state.errors).toEqual([]);
    // The same report's income is kept for realized profit.
    expect(state.income).toEqual([
      { month: "2026-01", amount: 90000 },
      { month: "2026-02", amount: 85000 },
    ]);
  });

  it("leaves out months still to come", async () => {
    vi.setSystemTime(new Date("2026-01-20T15:00:00Z"));
    const res = await send({ webhook_secret: SECRET, report: report() });
    expect(res.status).toBe(200);
    expect(state.replaced?.months).toEqual(["2026-01"]);
    expect(state.replaced?.rows.every((r) => r.month === "2026-01")).toBe(true);
    expect((await res.json()).problems.join(" ")).toContain("dated after this month");
  });

  it("refuses a report that doesn't add up, and keeps what is stored", async () => {
    const r = report();
    r.Rows.Row.find((s: { group?: string }) => s.group === "Expenses").Summary.ColData[1].value = "1.00";
    const res = await send({ webhook_secret: SECRET, report: r });
    expect(res.status).toBe(422);
    expect(state.replaced).toBeNull();
    expect(state.errors).toHaveLength(1);
  });

  it("refuses an empty report while QuickBooks amounts are held", async () => {
    state.held = 40;
    const res = await send({ webhook_secret: SECRET, report: emptyReport() });
    expect(res.status).toBe(422);
    expect(state.replaced).toBeNull();
    expect(state.errors[0]).toContain("40 QuickBooks amounts");
  });

  it("takes an empty report when nothing from QuickBooks is held", async () => {
    const res = await send({ webhook_secret: SECRET, report: emptyReport() });
    expect(res.status).toBe(200);
    expect(state.replaced?.rows).toEqual([]);
  });
});
