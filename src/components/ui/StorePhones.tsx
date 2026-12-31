import { SUPPORT_PHONES, telHref } from "@/lib/site";

/** The store's numbers as call links: "a or b". */
export function StorePhones() {
  return SUPPORT_PHONES.map((p, i) => (
    <span key={p} className="whitespace-nowrap">
      {i > 0 && " or "}
      <a href={telHref(p)} className="font-medium text-accent underline">
        {p}
      </a>
    </span>
  ));
}
