/** The AI Recommendations' shapes, shared by the page and the server (Jeff, 2026-12-29). */

export const RECOMMENDATION_AREAS = ["Revenue", "Marketing", "Locations", "Agents", "Expenses", "Form Submissions", "Email"] as const;
export type RecommendationArea = (typeof RECOMMENDATION_AREAS)[number];

export const IMPACTS = ["high", "medium", "low"] as const;
export type Impact = (typeof IMPACTS)[number];

/** One insight as the commander writes it. */
export interface WrittenRecommendation {
  area: RecommendationArea;
  impact: Impact;
  headline: string;
  /** What the numbers say */
  insight: string;
  /** What to do about it */
  orders: string;
  /** What it is worth, or how to tell it worked */
  payoff: string;
}

/** 'retired' is one nobody kept, whose place the next run's took. */
export type RecommendationStatus = "open" | "kept" | "removed" | "retired";

export interface Recommendation extends WrittenRecommendation {
  id: string;
  status: RecommendationStatus;
  createdAt: string;
}

/** What the section shows (GET /api/internal/war-room/recommendations). */
export interface RecommendationBoard {
  /** What the commander opened with on the latest run; null before the first */
  briefing: string | null;
  /** When that run finished; null before the first */
  briefedAt: string | null;
  /** A run is at work now */
  running: boolean;
  /** Why the latest run came to nothing; null when it didn't */
  error: string | null;
  /** The kept ones, newest first */
  kept: Recommendation[];
  /** The latest run's that nobody has kept or removed, most important first */
  open: Recommendation[];
  /** Removed in the last thirty days, latest first: they can be put back */
  removed: Recommendation[];
}

/** The commander: an original character, not the businessman whose bluntness and beard he borrows. */
export const COMMANDER = "Major Leverage";
