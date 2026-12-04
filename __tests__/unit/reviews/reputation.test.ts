import { describe, it, expect } from "vitest";
import {
  pickPlace,
  placeIdFromMapsAddress,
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

describe("placeIdFromMapsAddress", () => {
  it("builds Google's place id from the address a review link leads to", () => {
    // Life At Lakewood: the id matches the one Google's own search gave.
    expect(
      placeIdFromMapsAddress(
        "https://www.google.com/maps/place//data=!4m3!3m2!1s0x88c339e6c40f496b:0xd6f892daf7d3f014!12e1?source=g.page"
      )
    ).toEqual({ placeId: "ChIJa0kPxOY5w4gRFPDT99qS-NY", profileNumber: "15490292387499208724" });
  });
  it("gives the same profile number as the review link itself", () => {
    const wellen = placeIdFromMapsAddress("!1s0x88c357d6671b3fbd:0xd95a7910e327c3ab!12e1");
    expect(wellen?.profileNumber).toBe(
      profileNumberFromReviewLink("https://g.page/r/CavDJ-MQeVrZEBM/review")
    );
    expect(wellen?.placeId).toBe("ChIJvT8bZ9ZXw4gRq8Mn4xB5Wtk");
  });
  it("makes nothing of an address without the pair", () => {
    expect(placeIdFromMapsAddress("https://www.google.com/maps")).toBeNull();
    expect(placeIdFromMapsAddress(null)).toBeNull();
  });
});
