import { describe, expect, it } from "vitest";
import { GOOGLE_REVIEWS } from "@/data/googleReviews";
import { reviewAge } from "@/lib/reviews";

describe("reviewAge", () => {
  const now = new Date("2027-01-01T12:00:00Z");
  it.each([
    ["2026-12-30", "this week"],
    ["2026-12-25", "a week ago"],
    ["2026-12-11", "3 weeks ago"],
    ["2026-12-02", "4 weeks ago"],
    ["2026-12-01", "a month ago"],
    ["2026-04-01", "9 months ago"],
    ["2026-01-01", "a year ago"],
    ["2024-12-31", "2 years ago"],
  ])("%s -> %s", (posted, label) => expect(reviewAge(posted, now)).toBe(label));
});

it("lists 20 different reviewers, newest first", () => {
  expect(new Set(GOOGLE_REVIEWS.map((r) => r.authorName)).size).toBe(20);
  const dates = GOOGLE_REVIEWS.map((r) => r.postedAround);
  expect(dates).toEqual([...dates].sort().reverse());
});
