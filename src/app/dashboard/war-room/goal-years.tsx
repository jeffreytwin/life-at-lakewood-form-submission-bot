"use client";

import { useEffect, useRef, useState } from "react";

/**
 * The years the Edit Goals windows offer (Jeff, 2026-12-19): the year in
 * progress and the next, so next year's goals are set before it begins.
 * They take over the page by themselves when the year turns.
 */
export const goalYears = (thisYear: number) => [thisYear, thisYear + 1];

/**
 * What is typed for each year in an Edit Goals window. The year in
 * progress starts from what the page already holds; another year is read
 * with `load` the first time it is picked. Switching years keeps what was
 * typed in each, and `dirtyYears` are the ones to save.
 */
export function useYearDrafts<T>(thisYear: number, initial: T, load: (year: number) => Promise<T>, openOn = thisYear) {
  // `openOn`: the year the window opens on, when it is opened from another year's view.
  const [year, setYear] = useState(openOn);
  const [drafts, setDrafts] = useState<Record<number, T>>({ [thisYear]: initial });
  const [dirtyYears, setDirtyYears] = useState<number[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  });

  const loaded = drafts[year] !== undefined;
  useEffect(() => {
    if (loaded) return;
    let live = true;
    loader
      .current(year)
      .then((draft) => {
        if (live) setDrafts((all) => ({ ...all, [year]: draft }));
      })
      .catch((e) => {
        if (live) setLoadError(`Couldn't load ${year}'s goals: ${e instanceof Error ? e.message : String(e)}`);
      });
    return () => {
      live = false;
    };
  }, [year, loaded]);

  return {
    year,
    pickYear: (next: number) => {
      setLoadError(null);
      setYear(next);
    },
    /** The picked year's draft; undefined while it is being read */
    draft: drafts[year] as T | undefined,
    drafts,
    dirtyYears,
    loadError,
    /** Change the picked year's draft */
    edit: (change: (draft: T) => T) => {
      setDrafts((all) => (all[year] === undefined ? all : { ...all, [year]: change(all[year]) }));
      setDirtyYears((ys) => (ys.includes(year) ? ys : [...ys, year].sort()));
    },
  };
}

/** A read of one of the goal routes, or its error as the route words it. */
export async function readGoals<T>(path: string, year: number): Promise<T[]> {
  const r = await fetch(`${path}?year=${year}`);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.error ?? `HTTP ${r.status}`);
  return data.goals ?? [];
}

/** Which year's goals the window is showing. */
export function YearTabs({
  years,
  year,
  onYear,
  disabled,
  inHead,
}: {
  years: number[];
  year: number;
  onYear: (year: number) => void;
  disabled?: boolean;
  /** Set in a card's heading, where the tabs sit beside the title */
  inHead?: boolean;
}) {
  return (
    <div className={`wr-year-tabs${inHead ? " wr-year-tabs-head" : ""}`} role="tablist" aria-label="Year">
      {years.map((y) => (
        <button
          key={y}
          type="button"
          role="tab"
          aria-selected={y === year}
          className={`wr-year-tab${y === year ? " wr-year-tab-on" : ""}`}
          onClick={() => onYear(y)}
          disabled={disabled}
        >
          {y}
        </button>
      ))}
    </div>
  );
}
