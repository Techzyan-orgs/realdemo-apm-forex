import { ExternalLink } from "lucide-react";
import { GoogleG, GoogleGSymbol, Stars } from "@/components/icons";
import { ReviewRow } from "@/components/reviews/ReviewRow";
import { buttonClass } from "@/components/ui/Button";
import { getReviewsForDisplay } from "@/lib/reviews";
import { SITE } from "@/lib/site";

/** "What travellers say": Google rating header + two opposite-direction marquee rows. */
export async function Reviews() {
  const { summary, reviews, rows } = await getReviewsForDisplay();
  const mapsUri = summary?.mapsUri ?? SITE.mapsUrl;

  return (
    <section id="reviews" aria-labelledby="reviews-title" className="pt-20 sm:pt-28">
      <GoogleGSymbol />
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 sm:px-6 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl">
          <p className="text-sm font-semibold uppercase tracking-wider text-accent">Reviews</p>
          <h2
            id="reviews-title"
            className="mt-2 font-display text-3xl font-bold tracking-tight sm:text-4xl"
          >
            What travellers say
          </h2>
        </div>
        <div className="flex items-center gap-4 rounded-[20px] border border-line bg-surface px-5 py-4">
          <GoogleG className="h-9 w-9" />
          {summary ? (
            <div>
              <div className="flex items-center gap-2">
                <span className="num font-display text-3xl font-bold leading-none">
                  {summary.rating.toFixed(1)}
                </span>
                <Stars rating={summary.rating} size={18} />
              </div>
              <p className="num mt-1 text-xs text-ink-muted">
                {summary.totalRatings.toLocaleString("en-IN")} Google ratings
              </p>
            </div>
          ) : (
            <p className="text-sm text-ink-muted">Rated on Google</p>
          )}
          <a
            href={mapsUri}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-2 inline-flex items-center gap-1 text-sm font-medium text-accent underline-offset-4 hover:underline"
          >
            Read all reviews on Google <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      </div>

      {reviews.length > 0 && (
        <div className="mt-10 grid gap-4">
          <ReviewRow reviews={rows[0]} direction="rtl" label="Reviews, row 1" />
          <ReviewRow reviews={rows[1]} direction="ltr" label="Reviews, row 2" />
        </div>
      )}
      <div className="mt-8 flex justify-center px-4">
        <a
          href={mapsUri}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClass("secondary", "md", "gap-2")}
          data-testid="more-reviews"
        >
          More reviews <ExternalLink className="h-4 w-4" aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}
