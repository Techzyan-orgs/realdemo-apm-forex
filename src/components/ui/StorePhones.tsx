import { Fragment } from "react";
import { SUPPORT_PHONES, telHref } from "@/lib/site";

/** The store's numbers as call links: "a or b". A line may break between them, never inside one. */
export function StorePhones() {
  return SUPPORT_PHONES.map((p, i) => (
    <Fragment key={p}>
      {i > 0 && " or "}
      <a href={telHref(p)} className="whitespace-nowrap font-medium text-accent underline">
        {p}
      </a>
    </Fragment>
  ));
}
