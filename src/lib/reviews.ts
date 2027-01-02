/**
 * Reviews: the landing page shows the real Google reviews kept in src/data/googleReviews.ts.
 * The Review table is not read; only the overall rating comes from ReviewSummary, when it is filled in.
 */
import { GOOGLE_REVIEWS } from "@/data/googleReviews";
import { prisma, num } from "@/lib/db";
import { SITE } from "@/lib/site";

export type ReviewDTO = {
  id: string;
  source: "GOOGLE";
  authorName: string;
  authorPhotoUrl: string | null;
  authorUri: string | null;
  rating: number;
  text: string;
  relativeTime: string;
};

export type ReviewsPayload = {
  summary: { rating: number; totalRatings: number; mapsUri: string } | null;
  reviews: ReviewDTO[];
  rows: [ReviewDTO[], ReviewDTO[]];
};

/** Row 1 = even-indexed, row 2 = odd-indexed; with fewer than 6 reviews both rows loop the same list. */
export function splitRows(reviews: ReviewDTO[]): [ReviewDTO[], ReviewDTO[]] {
  if (reviews.length < 6) return [reviews, reviews];
  return [reviews.filter((_, i) => i % 2 === 0), reviews.filter((_, i) => i % 2 === 1)];
}

/** Google-style age ("3 weeks ago") of a YYYY-MM-DD date. */
export function reviewAge(postedAround: string, now = new Date()): string {
  const posted = new Date(`${postedAround}T00:00:00Z`);
  const ago = (n: number, unit: string) => (n === 1 ? `a ${unit} ago` : `${n} ${unit}s ago`);
  const months =
    (now.getUTCFullYear() - posted.getUTCFullYear()) * 12 +
    (now.getUTCMonth() - posted.getUTCMonth()) -
    (now.getUTCDate() < posted.getUTCDate() ? 1 : 0);
  if (months >= 12) return ago(Math.floor(months / 12), "year");
  if (months >= 1) return ago(months, "month");
  const weeks = Math.floor((now.getTime() - posted.getTime()) / (7 * 86_400_000));
  return weeks >= 1 ? ago(weeks, "week") : "this week";
}

export async function getReviewsForDisplay(): Promise<ReviewsPayload> {
  const summaryRow = await prisma.reviewSummary.findUnique({ where: { id: 1 } });
  const reviews: ReviewDTO[] = GOOGLE_REVIEWS.map((r, i) => ({
    id: `google-${i + 1}`,
    source: "GOOGLE",
    authorName: r.authorName,
    authorPhotoUrl: r.photo ?? null,
    authorUri: null,
    rating: r.rating,
    text: r.text,
    relativeTime: reviewAge(r.postedAround),
  }));
  const summary =
    summaryRow && summaryRow.totalRatings > 0
      ? {
          rating: num(summaryRow.rating),
          totalRatings: summaryRow.totalRatings,
          mapsUri: summaryRow.mapsUri ?? SITE.mapsUrl,
        }
      : null;
  return { summary, reviews, rows: splitRows(reviews) };
}
