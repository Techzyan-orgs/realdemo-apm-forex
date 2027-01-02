"use client";
/* eslint-disable @next/next/no-img-element */
import { useSyncExternalStore } from "react";
import { GoogleG, Stars } from "@/components/icons";
import { cn } from "@/lib/format";
import type { ReviewDTO } from "@/lib/reviews";

const noChange = () => () => {};

/** Google-style initial avatars: a stable colour per name. */
const AVATAR_COLOURS = [
  "#0F766E",
  "#B45309",
  "#7C3AED",
  "#BE185D",
  "#1D4ED8",
  "#15803D",
  "#C2410C",
  "#0E7490",
];
const avatarColour = (name: string) =>
  AVATAR_COLOURS[
    [...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % AVATAR_COLOURS.length
  ];

function ReviewCard({ r, tone }: { r: ReviewDTO; tone: "soft" | "surface" }) {
  const initial = r.authorName.trim().charAt(0).toUpperCase() || "G";
  return (
    <figure
      className={cn(
        "flex w-[300px] shrink-0 snap-start flex-col rounded-[20px] border p-5 sm:w-[340px]",
        tone === "soft" ? "border-accent/15 bg-accent-soft" : "border-line bg-surface",
      )}
      data-source={r.source}
    >
      <figcaption className="flex items-center gap-3">
        {r.authorPhotoUrl ? (
          <img
            src={r.authorPhotoUrl}
            alt=""
            width={40}
            height={40}
            referrerPolicy="no-referrer"
            loading="lazy"
            className="h-10 w-10 rounded-full object-cover"
          />
        ) : (
          <span
            className="grid h-10 w-10 place-items-center rounded-full font-semibold text-white"
            style={{ backgroundColor: avatarColour(r.authorName) }}
            aria-hidden="true"
          >
            {initial}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            {r.authorUri ? (
              <a
                href={r.authorUri}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:underline"
              >
                {r.authorName}
              </a>
            ) : (
              r.authorName
            )}
          </p>
          <div className="flex items-center gap-2 text-xs text-ink-muted">
            <Stars rating={r.rating} size={13} />
            <span>{r.relativeTime}</span>
          </div>
        </div>
        <GoogleG className="h-4 w-4 shrink-0" />
      </figcaption>
      <blockquote className="mt-3 line-clamp-5 text-sm leading-6 text-ink/85">{r.text}</blockquote>
    </figure>
  );
}

/**
 * One endless row. The row is there twice so that it can loop; the copy is added in the browser only, so that
 * neither the page sent nor a search engine has every review double. A client component, as its data is much
 * smaller than the finished cards.
 */
export function ReviewRow({
  reviews,
  direction,
  label,
}: {
  reviews: ReviewDTO[];
  direction: "rtl" | "ltr";
  label: string;
}) {
  const mounted = useSyncExternalStore(noChange, () => true, () => false);
  const cards = (dup: boolean) =>
    reviews.map((r, i) => (
      <li
        key={`${dup ? "d" : "o"}-${r.id}-${i}`}
        className={cn(dup && "motion-reduce:hidden")}
        aria-hidden={dup || undefined}
      >
        <ReviewCard
          r={r}
          tone={(i + (direction === "ltr" ? 1 : 0)) % 2 === 0 ? "soft" : "surface"}
        />
      </li>
    ));
  return (
    <div
      className="group relative overflow-hidden [mask-image:linear-gradient(to_right,transparent,#000_6%,#000_94%,transparent)] motion-reduce:snap-x motion-reduce:snap-mandatory motion-reduce:overflow-x-auto motion-reduce:[mask-image:none]"
      aria-label={label}
      role="region"
      tabIndex={0}
    >
      <ul
        data-testid={`reviews-row-${direction}`}
        // same scroll speed however many cards the row holds
        style={{ animationDuration: `${reviews.length * 10}s` }}
        className={cn(
          "flex w-max gap-4 py-1 pr-4 group-hover:[animation-play-state:paused] group-focus-within:[animation-play-state:paused] motion-reduce:animate-none",
          mounted && (direction === "rtl" ? "animate-marquee-rtl" : "animate-marquee-ltr"),
        )}
      >
        {cards(false)}
        {mounted && cards(true)}
      </ul>
    </div>
  );
}
