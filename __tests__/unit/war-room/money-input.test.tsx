import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MoneyInput, dollarsTyped, formatDollars } from "@/app/dashboard/war-room/money-input";

describe("a dollar amount, as it is typed", () => {
  it("is written as money", () => {
    expect(formatDollars("2800000")).toBe("$2,800,000");
    expect(formatDollars("750000")).toBe("$750,000");
    expect(formatDollars("950")).toBe("$950");
    expect(formatDollars("1000")).toBe("$1,000");
    expect(formatDollars("1234567890")).toBe("$1,234,567,890");
  });

  it("reads the same whether or not it is already written as money", () => {
    for (const typed of ["$2,800,000", "2,800,000", " $2800000 ", "2800000"]) {
      expect(formatDollars(typed)).toBe("$2,800,000");
    }
  });

  it("keeps cents to two places, and only the first point", () => {
    expect(formatDollars("250000.5")).toBe("$250,000.5");
    expect(formatDollars("250000.")).toBe("$250,000.");
    expect(formatDollars("250000.567")).toBe("$250,000.56");
    expect(formatDollars("1.2.3")).toBe("$1.23");
    expect(formatDollars(".5")).toBe("$0.5");
  });

  it("drops what isn't part of a number, and leading zeros", () => {
    expect(formatDollars("12abc34")).toBe("$1,234");
    expect(formatDollars("-500")).toBe("$500");
    expect(formatDollars("007")).toBe("$7");
    expect(formatDollars("0")).toBe("$0");
  });

  it("leaves nothing as nothing, which is how a goal is removed", () => {
    expect(formatDollars("")).toBe("");
    expect(formatDollars("$")).toBe("");
    expect(formatDollars("abc")).toBe("");
  });

  it("gives back the number that was typed", () => {
    expect(dollarsTyped("$2,800,000")).toBe(2800000);
    expect(dollarsTyped("$250,000.5")).toBe(250000.5);
    expect(dollarsTyped("175")).toBe(175);
    expect(dollarsTyped("1,750")).toBe(1750);
    expect(dollarsTyped("abc")).toBeNaN();
    // Every amount survives being written as money and read back.
    for (const n of [1, 999, 1000, 250000.5, 2800000, 1234567.89]) {
      expect(dollarsTyped(formatDollars(String(n)))).toBe(n);
    }
  });

  it("is a box that opens a decimal keypad on a phone and shows what it is given", () => {
    const html = renderToStaticMarkup(
      createElement(MoneyInput, { id: "goal-profit", className: "form-input", value: "$750,000", onChange: () => {} }),
    );
    expect(html).toContain('inputMode="decimal"');
    expect(html).toContain('value="$750,000"');
    expect(html).toContain('id="goal-profit"');
  });
});
