import { describe, it, expect } from "vitest";
import {
  pickPlace,
  profileNumberFromMapsLink,
  profileNumberFromReviewLink,
} from "@/lib/reviews/reputation";

describe("profileNumberFromReviewLink", () => {
  it("reads the Google profile number out of a review link", () => {
    expect(profileNumberFromReviewLink("https://g.page/r/CRTw0_fakvjWEB0/review")).toBe(
      "15490292387499208724"
    );
  });
  it("gives a different number for a different location's link", () => {
    const lakewood = profileNumberFromReviewLink("https://g.page/r/CRTw0_fakvjWEB0/review");
    const wellen = profileNumberFromReviewLink("https://g.page/r/CavDJ-MQeVrZEBM/review");
    const parrish = profileNumberFromReviewLink("https://g.page/r/CSNYXbLVasjpEBM/review");
    expect(new Set([lakewood, wellen, parrish]).size).toBe(3);
    expect(wellen).toMatch(/^\d+$/);
  });
  it("makes nothing of a link that isn't one", () => {
    expect(profileNumberFromReviewLink(null)).toBeNull();
    expect(profileNumberFromReviewLink("https://example.com/reviews")).toBeNull();
    expect(profileNumberFromReviewLink("https://g.page/r/abc/review")).toBeNull();
  });
});

describe("pickPlace", () => {
  it("only believes the search result that is the same profile", () => {
    const places = [
      { id: "other", googleMapsUri: "https://maps.google.com/?cid=111", rating: 3.2, userRatingCount: 9 },
      { id: "ours", googleMapsUri: "https://maps.google.com/?cid=15490292387499208724", rating: 4.9, userRatingCount: 212 },
    ];
    expect(pickPlace(places, "15490292387499208724")?.id).toBe("ours");
    expect(pickPlace(places, "999")).toBeNull();
    expect(profileNumberFromMapsLink("https://maps.google.com/?hl=en&cid=42")).toBe("42");
  });
});
