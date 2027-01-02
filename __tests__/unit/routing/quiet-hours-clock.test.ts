import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";

const single = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ single }) }) }) },
}));

import { isQuietHoursClockNow } from "@/lib/routing/quiet-hours";

const settings = {
  quiet_hours_enabled: true,
  quiet_hours_start: "21:00",
  quiet_hours_end: "08:30",
  quiet_hours_end_weekday: "06:30",
  quiet_hours_end_weekend: "08:30",
};

describe("isQuietHoursClockNow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    single.mockResolvedValue({ data: settings });
  });
  afterEach(() => vi.useRealTimers());

  // January, so Eastern is UTC-5.
  it.each([
    ["Tuesday 2pm", "2027-01-05T19:00:00Z", false],
    ["Tuesday 8:59pm", "2027-01-06T01:59:00Z", false],
    ["Tuesday 9pm", "2027-01-06T02:00:00Z", true],
    ["Wednesday 3am", "2027-01-06T08:00:00Z", true],
    ["Wednesday 7am", "2027-01-06T12:00:00Z", false],
    ["Saturday 7am", "2027-01-09T12:00:00Z", true],
    ["Saturday 9am", "2027-01-09T14:00:00Z", false],
  ])("%s", async (_label, at, expected) => {
    vi.setSystemTime(new Date(at));
    expect(await isQuietHoursClockNow()).toBe(expected);
  });

  it("goes by the clock even with Night Mode switched off", async () => {
    single.mockResolvedValue({ data: { ...settings, quiet_hours_enabled: false } });
    vi.setSystemTime(new Date("2027-01-06T08:00:00Z"));
    expect(await isQuietHoursClockNow()).toBe(true);
  });

  it("says night when the settings can't be read, so the text still goes out", async () => {
    single.mockRejectedValue(new Error("down"));
    vi.setSystemTime(new Date("2027-01-05T19:00:00Z"));
    expect(await isQuietHoursClockNow()).toBe(true);
  });
});
