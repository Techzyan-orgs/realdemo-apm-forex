/** Search behind the pickers of the admin currency form: country, currency code and currency name, or a flag's country. */
import { currencyName, currencySymbol, countriesUsing, defaultFlag, FLAGS, HOME_CURRENCY, ISO_COUNTRIES } from "@/data/isoCurrencies";

export type PickerOption = { key: string; flag: string; label: string; /** why it cannot be picked */ blocked?: string };

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** "Japan · JPY · Japanese Yen", one per country */
export function currencyOptions(existing: string[] = []): PickerOption[] {
  const have = new Set(existing);
  return ISO_COUNTRIES.map((c) => ({
    key: c.iso2,
    flag: c.iso2,
    label: `${c.name} · ${c.currency} · ${currencyName(c.currency)}`,
    blocked: c.currency === HOME_CURRENCY ? "Home currency" : have.has(c.currency) ? "Already in the list" : undefined,
  }));
}
export const flagOptions = (): PickerOption[] => FLAGS.map((f) => ({ key: f.iso2, flag: f.iso2, label: f.name }));

/** Every word must match. What starts with the search comes first: "us" gives the United States and USD before Australia. */
export function searchOptions(options: PickerOption[], query: string): PickerOption[] {
  const q = norm(query.trim());
  if (!q) return options;
  const words = q.split(/[\s·]+/).filter(Boolean);
  const rank = (o: PickerOption) => {
    const text = norm(`${o.label} · ${o.key}`);
    if (!words.every((w) => text.includes(w))) return 9;
    const parts = text.split(" · ");
    return parts.includes(q) ? 0 : parts.some((p) => p.startsWith(q)) ? 1 : text.split(/[\s·]+/).some((p) => p.startsWith(words[0])) ? 2 : 3;
  };
  return options.map((o) => ({ o, r: rank(o) })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r).map((x) => x.o);
}

/** What picking a country fills in. */
export function fillFromCountry(iso2: string) {
  const code = ISO_COUNTRIES.find((c) => c.iso2 === iso2)!.currency;
  return { code, name: currencyName(code), symbol: currencySymbol(code), flag: defaultFlag(code, iso2)!, countries: countriesUsing(code).map((c) => c.iso2) };
}
