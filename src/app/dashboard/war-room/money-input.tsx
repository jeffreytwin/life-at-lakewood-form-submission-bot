"use client";

import { useLayoutEffect, useReducer, useRef } from "react";

/**
 * What is typed for a dollar amount, written as money (Jeff, 2026-12-19):
 * "2800000" is "$2,800,000", "250000.5" is "$250,000.5". Anything that
 * isn't a digit or the first decimal point is dropped; cents stop at two
 * places; nothing typed stays nothing, which is how a goal is removed.
 */
export function formatDollars(typed: string): string {
  const cleaned = typed.replace(/[^\d.]/g, "");
  if (cleaned === "") return "";
  const point = cleaned.indexOf(".");
  const whole = (point === -1 ? cleaned : cleaned.slice(0, point)).replace(/^0+(?=\d)/, "") || "0";
  const cents = point === -1 ? "" : `.${cleaned.slice(point + 1).replace(/\./g, "").slice(0, 2)}`;
  return `$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${cents}`;
}

/** The number in a box formatted by formatDollars, or typed plainly: NaN for one that can't be read. */
export const dollarsTyped = (text: string) => Number(text.replace(/[$,\s]/g, ""));

/**
 * A box for a dollar amount that writes itself as money while it is typed
 * in. The caret stays where the typing is: after the same digits as
 * before the commas moved.
 */
export function MoneyInput({
  value,
  onChange,
  ...rest
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "inputMode" | "type"> & {
  value: string;
  onChange: (formatted: string) => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  // How many digits (and the point) stood before the caret at the last keystroke; null: nothing to put back.
  const before = useRef<number | null>(null);
  // Every keystroke draws again, even one that changes nothing (a letter), so the caret is put back then too.
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || before.current === null) return;
    let at = value.startsWith("$") ? 1 : 0;
    for (let seen = 0; at < value.length && seen < before.current; at++) {
      if (/[\d.]/.test(value[at])) seen++;
    }
    el.setSelectionRange(at, at);
    before.current = null;
  });

  return (
    <input
      {...rest}
      ref={box}
      inputMode="decimal"
      value={value}
      onChange={(e) => {
        const caret = e.target.selectionStart ?? e.target.value.length;
        before.current = e.target.value.slice(0, caret).replace(/[^\d.]/g, "").length;
        redraw();
        onChange(formatDollars(e.target.value));
      }}
    />
  );
}
