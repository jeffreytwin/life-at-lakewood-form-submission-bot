import { describe, it, expect } from "vitest";
import { leaderFor, NAMED_DISTRIBUTIONS, PHANTOM_ENTRIES, splitLeadershipPay } from "@/lib/war-room/leadership";
import type { ExpenseEntry } from "@/lib/war-room/metrics";
import { parseQuickbooksDetail } from "@/lib/war-room/parse-quickbooks-detail";
import { parseQuickbooksLedger } from "@/lib/war-room/parse-quickbooks-ledger";

const column = (title: string, key: string) => ({ ColTitle: title, ColType: "String", MetaData: [{ Name: "ColKey", Value: key }] });
const line = (date: string, name: string, amount: string) => ({
  ColData: [{ value: date }, { value: "Expense", id: "1" }, { value: name, id: name ? "9" : "" }, { value: amount }],
  type: "Data",
});
const account = (name: string, rows: unknown[]) => ({
  Header: { ColData: [{ value: name, id: "5" }, { value: "" }, { value: "" }, { value: "" }] },
  Rows: { Row: rows },
  Summary: { ColData: [{ value: `Total for ${name}` }, { value: "" }, { value: "" }, { value: "0" }] },
  type: "Section",
});

// Made-up payments in the shape QuickBooks' API returns the detail report.
const detail = () => ({
  Header: { ReportName: "ProfitAndLossDetail", StartPeriod: "2026-01-01", EndPeriod: "2026-12-31" },
  Columns: {
    Column: [column("Date", "tx_date"), column("Transaction Type", "txn_type"), column("Name", "name"), column("Amount", "subt_nat_amount")],
  },
  Rows: {
    Row: [
      {
        Header: { ColData: [{ value: "Ordinary Income/Expenses" }] },
        Rows: {
          Row: [
            { Header: { ColData: [{ value: "Income" }] }, Rows: { Row: [account("Services", [line("2026-01-07", "", "9000.00")])] }, type: "Section" },
            {
              Header: { ColData: [{ value: "Expenses" }] },
              Rows: {
                Row: [
                  account("Contractors", [
                    line("2026-01-01", "Jeff Brown", "5000.00"),
                    line("2026-01-03", "Jeff Brown", "5000.00"),
                    line("2026-01-05", "Steve Example", "4000.00"),
                    line("2026-01-20", "Pixel Studio", "750.00"),
                    line("2026-02-01", "Jeffrey Brown", "10000.00"),
                    line("2026-02-05", "Steve Example", "4000.00"),
                    line("2026-02-06", "Lynn Brown", "5000.00"),
                  ]),
                  account("Car & Truck", [account("Vehicle Insurance", [line("2026-01-09", "Steve Example", "120.00")])]),
                ],
              },
              type: "Section",
            },
          ],
        },
        type: "Section",
      },
    ],
  },
});

describe("parseQuickbooksDetail", () => {
  it("reads each expense payment with its account and payee, and no income", () => {
    const parsed = parseQuickbooksDetail(detail());
    expect(parsed.error).toBeNull();
    expect(parsed.payments).toHaveLength(8);
    expect(parsed.payments[0]).toEqual({
      month: "2026-01",
      date: "2026-01-01",
      account: ["Contractors"],
      sorting: "contractors",
      payee: "Jeff Brown",
      amount: 5000,
    });
    expect(parsed.payments.find((p) => p.account.length === 2)).toMatchObject({ account: ["Car & Truck", "Vehicle Insurance"], sorting: "auto" });
  });

  it("reads the memo when the report carries one", () => {
    const withMemo = detail();
    withMemo.Columns.Column.splice(3, 0, column("Memo/Description", "memo"));
    const contractors = (withMemo.Rows.Row[0].Rows.Row[1].Rows.Row[0] as { Rows: { Row: { ColData: { value: string }[] }[] } }).Rows.Row;
    for (const r of contractors) r.ColData.splice(3, 0, { value: "Zelle payment to someone 123" });
    const parsed = parseQuickbooksDetail(withMemo);
    expect(parsed.payments[0]).toMatchObject({ payee: "Jeff Brown", memo: "Zelle payment to someone 123", amount: 5000 });
    // Without the column there is no memo, and nothing else changes.
    expect(parseQuickbooksDetail(detail()).payments[0].memo).toBeUndefined();
  });

  it("finds the report as text inside a Zap's envelope, and refuses anything else", () => {
    expect(parseQuickbooksDetail({ response: { body: JSON.stringify(detail()) } }).payments).toHaveLength(8);
    expect(parseQuickbooksDetail({ Header: { ReportName: "ProfitAndLoss" }, Rows: {}, Columns: {} }).error).toContain("No QuickBooks");
  });
});

describe("splitLeadershipPay", () => {
  const expenses: ExpenseEntry[] = [
    { month: "2026-01", category: "contractors", amount: 14750 },
    { month: "2026-01", category: "payroll", amount: 300 },
    { month: "2026-01", category: "auto", amount: 120 },
    { month: "2026-02", category: "contractors", amount: 19000 },
  ];
  const months = ["2026-01", "2026-02"];
  const amount = (list: ExpenseEntry[], month: string, category: string) => list.find((e) => e.month === month && e.category === category)?.amount;

  it("knows the leadership team by the name on the payment", () => {
    expect(leaderFor("Jeffrey Brown")).toBe("Jeff");
    expect(leaderFor("Beverly Lynn Brown")).toBe("Lynn");
    expect(leaderFor("Steven Example")).toBe("Steve");
    expect(leaderFor("Stephan Example")).toBe("Steve");
    expect(leaderFor("Pixel Studio")).toBeNull();
  });

  it("moves their contractor payments to payroll and leaves other contractors alone", () => {
    const split = splitLeadershipPay({ expenses, payments: parseQuickbooksDetail(detail()).payments, months });
    // January: Jeff's two 5,000s and Steve's 4,000 move; Pixel Studio's 750 stays.
    expect(amount(split.expenses, "2026-01", "contractors")).toBe(750);
    expect(amount(split.expenses, "2026-01", "payroll")).toBe(300 + 14000);
    // February: Jeff's single 10,000 is his month's pay, Steve's 4,000 and Lynn's 5,000 move too.
    expect(amount(split.expenses, "2026-02", "contractors")).toBeUndefined();
    expect(amount(split.expenses, "2026-02", "payroll")).toBe(19000);
    // A payment to Steve from another account is not pay.
    expect(amount(split.expenses, "2026-01", "auto")).toBe(120);
    expect(split.moved).toEqual([
      { person: "Jeff", amount: 20000 },
      { person: "Steve", amount: 8000 },
      { person: "Lynn", amount: 5000 },
    ]);
    expect(split.distributions).toEqual([]);
    expect(split.contractorPayees[0]).toEqual({ payee: "Jeff Brown", total: 10000, person: "Jeff" });
  });

  it("adds nothing QuickBooks' expenses don't have", () => {
    const split = splitLeadershipPay({ expenses, payments: parseQuickbooksDetail(detail()).payments, months });
    const total = (list: ExpenseEntry[]) => list.reduce((s, e) => s + e.amount, 0);
    // Lynn isn't among January's expenses: nothing is put there for her.
    expect(total(split.expenses)).toBe(total(expenses));
  });

  it("leaves a distribution to someone on the team off the dashboard", () => {
    const payments = [
      ...parseQuickbooksDetail(detail()).payments,
      { month: "2026-02", date: "2026-02-20", account: ["Contractors"], sorting: "contractors" as const, payee: "Stephan Example", amount: 20000 },
    ];
    const withBonus = expenses.map((e) => (e.month === "2026-02" && e.category === "contractors" ? { ...e, amount: 39000 } : e));
    const split = splitLeadershipPay({ expenses: withBonus, payments, months });
    // The 20,000 is neither a contractor cost nor payroll.
    expect(amount(split.expenses, "2026-02", "contractors")).toBeUndefined();
    expect(amount(split.expenses, "2026-02", "payroll")).toBe(19000);
    expect(split.distributions).toEqual([{ person: "Steve", date: "2026-02-20", amount: 20000 }]);
  });

  it("moves a payment to one of them filed under marketing to payroll too", () => {
    const payments = [
      ...parseQuickbooksDetail(detail()).payments,
      { month: "2026-02", date: "2026-02-11", account: ["Advertising & Marketing"], sorting: "marketing" as const, payee: "Stephan Example", amount: 1500 },
    ];
    const withMarketing = [...expenses, { month: "2026-02", category: "marketing" as const, amount: 9500 }];
    const split = splitLeadershipPay({ expenses: withMarketing, payments, months });
    expect(amount(split.expenses, "2026-02", "marketing")).toBe(8000);
    expect(amount(split.expenses, "2026-02", "payroll")).toBe(19000 + 1500);
    expect(split.byAccount).toContainEqual({ person: "Steve", sorting: "marketing", count: 1, amount: 1500, moved: true });
    // The payment to him from the auto account is seen, and left where it is.
    expect(split.byAccount.find((a) => a.person === "Steve" && a.sorting === "auto")?.moved).toBe(false);
  });

  it("leaves out an entry that is not a real payment, and keeps a real one of the same size", () => {
    const phantom = PHANTOM_ENTRIES[0];
    const month = `${phantom.year}-03`;
    const entry = (date: string, memo: string, year = phantom.year) => ({
      month: `${year}-03`,
      date: `${year}-03-${date}`,
      account: ["Advertising & Marketing"],
      sorting: "marketing" as const,
      payee: "Stephan Example",
      memo,
      amount: phantom.amount,
    });
    const payments = [entry("01", ""), entry("09", "Zelle payment to Stephan Example 12345678")];
    const split = splitLeadershipPay({
      expenses: [{ month, category: "marketing", amount: phantom.amount * 2 + 500 }],
      payments,
      months: [month],
    });
    // Both leave marketing; only the one with the bank's line is pay.
    expect(amount(split.expenses, month, "marketing")).toBe(500);
    expect(amount(split.expenses, month, "payroll")).toBe(phantom.amount);
    expect(split.phantoms).toEqual([{ person: "Steve", count: 1, amount: phantom.amount }]);
    // The same entry in another year is not one of them.
    const other = splitLeadershipPay({
      expenses: [{ month: "2031-03", category: "marketing", amount: phantom.amount }],
      payments: [entry("01", "", "2031")],
      months: ["2031-03"],
    });
    expect(amount(other.expenses, "2031-03", "payroll")).toBe(phantom.amount);
    expect(other.phantoms).toEqual([]);
    // The entry recurs: it is left out for 2027 as well (Jeff, 2027-01-01), and only for the years he has named.
    expect(PHANTOM_ENTRIES.map((p) => p.year)).toEqual(["2026", "2027"]);
    const next = splitLeadershipPay({
      expenses: [{ month: "2027-03", category: "marketing", amount: phantom.amount }],
      payments: [entry("01", "", "2027")],
      months: ["2027-03"],
    });
    // Nothing of it is left under either line.
    expect(amount(next.expenses, "2027-03", "payroll") ?? 0).toBe(0);
    expect(amount(next.expenses, "2027-03", "marketing") ?? 0).toBe(0);
    expect(next.phantoms).toEqual([{ person: "Steve", count: 1, amount: phantom.amount }]);
  });

  it("leaves an agent's commission split out of Contractors, and counts it nowhere", () => {
    const month = "2026-03";
    const paid = (payee: string, sorting: "contractors" | "travel", amount: number) => ({
      month,
      date: `${month}-05`,
      account: [sorting === "contractors" ? "Contractors" : "Travel"],
      sorting,
      payee,
      memo: `Zelle payment to ${payee} 12345678`,
      amount,
    });
    const split = splitLeadershipPay({
      expenses: [
        { month, category: "contractors", amount: 1234.56 + 700 },
        { month, category: "travel", amount: 90 },
      ],
      payments: [paid("Michael Dailey", "contractors", 1234.56), paid("Some Freelancer", "contractors", 700), paid("Michael Dailey", "travel", 90)],
      months: [month],
    });
    expect(amount(split.expenses, month, "contractors")).toBe(700);
    expect(amount(split.expenses, month, "payroll")).toBeUndefined();
    // One filed anywhere else stays where it is.
    expect(amount(split.expenses, month, "travel")).toBe(90);
    expect(split.commissionSplits).toEqual([{ payee: "Michael Dailey", count: 1, amount: 1234.56 }]);
    expect(split.distributions).toEqual([]);
  });

  it("leaves off a smaller payment Jeff has named as a distribution", () => {
    const named = NAMED_DISTRIBUTIONS[0];
    const month = named.date.slice(0, 7);
    const payments = [
      { month, date: named.date, account: ["Contractors"], sorting: "contractors" as const, payee: "Jeffrey Example", amount: 3000 },
      { month, date: `${month}-02`, account: ["Contractors"], sorting: "contractors" as const, payee: "Jeffrey Example", amount: 5000 },
    ];
    const split = splitLeadershipPay({ expenses: [{ month, category: "contractors", amount: 8000 }], payments, months: [month] });
    expect(amount(split.expenses, month, "contractors")).toBeUndefined();
    expect(amount(split.expenses, month, "payroll")).toBe(5000);
    expect(split.distributions).toEqual([{ person: "Jeff", date: named.date, amount: 3000 }]);
  });

  it("knows a payment with no payee name by the memo that says who it went to", () => {
    const pay = (payee: string, memo: string, amount: number, date: string) => ({ month: "2026-03", date, account: ["Contractors"], sorting: "contractors" as const, payee, memo, amount });
    const payments = [
      pay("", "Zelle payment to Jeffrey Example 99887766", 5000, "2026-03-01"),
      // No name and a memo that names nobody: stays a contractor cost.
      pay("", "CHECK # 1001", 400, "2026-03-09"),
      // A named payee is never overridden by the memo.
      pay("Pixel Studio", "Invoice sent to Jeff", 750, "2026-03-12"),
    ];
    const split = splitLeadershipPay({ expenses: [{ month: "2026-03", category: "contractors", amount: 6150 }], payments, months: ["2026-03"] });
    expect(amount(split.expenses, "2026-03", "payroll")).toBe(5000);
    expect(amount(split.expenses, "2026-03", "contractors")).toBe(1150);
    expect(split.namedByMemo).toEqual([{ person: "Jeff", date: "2026-03-01", amount: 5000 }]);
    expect(split.contractorPayees.find((p) => p.payee === "(no name)")).toEqual({ payee: "(no name)", total: 400, person: null });
  });

  it("moves nothing, and says so, when the detail didn't come", () => {
    const split = splitLeadershipPay({ expenses, payments: null, months });
    const inOrder = (list: ExpenseEntry[]) => [...list].sort((x, y) => `${x.month}${x.category}`.localeCompare(`${y.month}${y.category}`));
    expect(inOrder(split.expenses)).toEqual(inOrder(expenses));
    expect(split.problems[0]).toContain("still under Contractors");
  });
});

describe("the owner's pay, from her draws", () => {
  const ledger = () => ({
    Header: { ReportName: "GeneralLedger" },
    Columns: {
      Column: [column("Date", "tx_date"), column("Transaction Type", "txn_type"), column("Name", "name"), column("Memo/Description", "memo"), column("Amount", "subt_nat_amount")],
    },
    Rows: {
      Row: [
        {
          Header: { ColData: [{ value: "Owner's Pay & Personal Expenses", id: "22" }] },
          Rows: {
            Row: [
              { ColData: [{ value: "Beginning Balance" }, { value: "" }, { value: "" }, { value: "" }, { value: "" }], type: "Data" },
              ...[
                ["2026-01-07", "Transfer to checking", "-5000.00"],
                ["2026-01-30", "Payroll tax", "-795.00"],
                ["2026-02-01", "Transfer to checking", "-5000.00"],
                ["2026-02-05", "Transfer to checking", "-10203.00"],
                ["2026-02-12", "Transfer to checking", "-50.00"],
                ["2026-03-14", "Transfer to checking", "-500.00"],
                ["2026-03-20", "Put back in", "300.00"],
              ].map(([date, memo, amount]) => ({
                ColData: [{ value: date }, { value: "Expense", id: "1" }, { value: "" }, { value: memo }, { value: amount }],
                type: "Data",
              })),
            ],
          },
          Summary: { ColData: [{ value: "Total" }] },
          type: "Section",
        },
      ],
    },
  });
  const expenses: ExpenseEntry[] = [
    { month: "2026-01", category: "payroll", amount: 300 },
    { month: "2026-02", category: "marketing", amount: 1000 },
    { month: "2026-03", category: "marketing", amount: 1000 },
  ];
  const months = ["2026-01", "2026-02", "2026-03"];

  it("reads what was taken out, with its account, and not what was put back", () => {
    const parsed = parseQuickbooksLedger({ response: { body: JSON.stringify(ledger()) } });
    expect(parsed.error).toBeNull();
    expect(parsed.draws).toHaveLength(6);
    expect(parsed.draws[0]).toEqual({
      month: "2026-01",
      date: "2026-01-07",
      account: "Owner's Pay & Personal Expenses",
      memo: "Transfer to checking",
      amount: 5000,
    });
  });

  it("counts each month's regular draws as payroll, up to her monthly pay", () => {
    const split = splitLeadershipPay({ expenses, payments: [], draws: parseQuickbooksLedger(ledger()).draws, months });
    const payroll = (month: string) => split.expenses.find((e) => e.month === month && e.category === "payroll")?.amount;
    // January: 5,000 and 795 are both small enough to be pay, and pay stops at 5,000.
    expect(payroll("2026-01")).toBe(300 + 5000);
    // February: the 10,203 is a larger draw, not pay.
    expect(payroll("2026-02")).toBe(5000);
    // March: only 500 was drawn, so only 500 counts.
    expect(payroll("2026-03")).toBe(500);
    expect(split.ownerPay.map((p) => p.amount)).toEqual([5000, 5000, 500]);
    expect(split.ownerOtherDraws).toEqual({ count: 1, amount: 10203 });
    // Not a round number of thousands: a commission split, not a distribution.
    expect(split.distributions).toEqual([]);
  });

  it("takes a larger draw of a round number of thousands as a distribution to her", () => {
    const draws = [
      { month: "2026-04", date: "2026-04-10", account: "Owner's Pay", memo: "", amount: 5000 },
      { month: "2026-04", date: "2026-04-18", account: "Owner's Pay", memo: "", amount: 30000 },
      { month: "2026-04", date: "2026-04-22", account: "Owner's Pay", memo: "", amount: 7411.36 },
    ];
    const split = splitLeadershipPay({ expenses: [], payments: [], draws, months: ["2026-04"] });
    expect(split.distributions).toEqual([{ person: "Lynn", date: "2026-04-18", amount: 30000 }]);
    // It is not an expense: only her monthly pay is.
    expect(split.expenses).toEqual([{ month: "2026-04", category: "payroll", amount: 5000 }]);
  });

  it("counts nothing for her, and says so, when the draws didn't come", () => {
    const split = splitLeadershipPay({ expenses, payments: [], draws: null, months });
    expect(split.ownerPay).toEqual([]);
    expect(split.problems.join(" ")).toContain("draws didn't come through");
  });
});
