import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const row = { id: "s1", name: "Shop", address: "Road 1", lat: 22.6, lng: 88.4, phone: "+91 83358 42778", hours: "Mon-Sat 10:00-19:00 (placeholder)", mapsUrl: "https://example.com", embedUrl: null };
vi.mock("@/lib/db", () => ({ prisma: { store: { findMany: async () => [row] } } }));
vi.mock("@/components/forms/CallbackForm", () => ({ CallbackForm: () => null }));

afterEach(() => vi.unstubAllEnvs());

/** the store locator, contact, grievance page and structured data, built with this setting */
async function shown(setting: string | undefined) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_STORE_HOURS", setting);
  const { getStores } = await import("@/lib/stores");
  const { StoreLocator } = await import("@/components/stores/StoreLocator");
  const { Contact } = await import("@/components/contact/Contact");
  const { default: Grievance } = await import("@/app/(site)/grievance/page");
  const { businessJsonLd } = await import("@/lib/jsonLd");
  const stores = await getStores();
  const html = [createElement(StoreLocator, { stores }), createElement(Contact), createElement(Grievance)].map((e) => renderToStaticMarkup(e));
  return { html, jsonLd: businessJsonLd(stores[0]), stores };
}

describe("opening hours", () => {
  it("are nowhere, with no label or gap, while none are set; the stored ones never show", async () => {
    for (const v of [undefined, "", "  ", "Mon-Sat 10:00-19:00 (placeholder)", "Placeholder"]) {
      const { html, jsonLd, stores } = await shown(v);
      for (const h of html) expect(h, String(v)).not.toMatch(/hours:|>(business )?hours<|placeholder\)|\d\d:\d\d|undefined/i);
      expect(html[0]).not.toContain("lucide-clock");
      expect(jsonLd).not.toHaveProperty("openingHoursSpecification");
      expect(JSON.stringify(stores)).not.toContain("hours");
    }
  });
  it("are the same everywhere when set", async () => {
    const { html, jsonLd } = await shown(" Mon-Fri 10:00-19:00, Sat 10:00-14:00 ");
    for (const h of html) expect(h.match(/Mon-Fri 10:00-19:00, Sat 10:00-14:00/g)).toHaveLength(1);
    expect(jsonLd).toHaveProperty("openingHoursSpecification.length", 2);
  });
  it("are shown as written, but not given to Google, when they cannot be read", async () => {
    const { html, jsonLd } = await shown("10am to 7pm, closed on Sunday");
    for (const h of html) expect(h).toContain("10am to 7pm, closed on Sunday");
    expect(jsonLd).not.toHaveProperty("openingHoursSpecification");
  });
  it("are read from the setting in one file only, and never from the store row", () => {
    const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f)).map((f) => [f, readFileSync(path.join("src", f), "utf8")]);
    expect(files.filter(([, s]) => s.includes("process.env.NEXT_PUBLIC_STORE_HOURS")).map(([f]) => f)).toEqual(["lib/site.ts"]);
    expect(files.filter(([, s]) => /\bhours: true\b|\b(s|store|stores\[0\])\??\.hours\b/.test(s)).map(([f]) => f)).toEqual([]);
  });
});
