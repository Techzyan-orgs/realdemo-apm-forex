"use client";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Search } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { Flag } from "@/components/ui/Flag";
import { DIAL_COUNTRIES, type DialCountry } from "@/data/dialCodes";
import { cn } from "@/lib/format";

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function search(query: string): DialCountry[] {
  const q = norm(query.trim());
  if (!q) return DIAL_COUNTRIES;
  const digits = q.replace(/^(\+|00)/, "");
  if (/^\d+$/.test(digits)) return DIAL_COUNTRIES.filter((c) => c.dial.startsWith(digits)).sort((a, b) => a.dial.length - b.dial.length);
  const hit = DIAL_COUNTRIES.filter((c) => norm(c.name).includes(q) || c.iso2.toLowerCase() === q);
  return hit.sort((a, b) => Number(norm(b.name).startsWith(q)) - Number(norm(a.name).startsWith(q)));
}

/** Searchable country code button for a phone field. Search by country name or by code. */
export function DialCodePicker({ value, onChange }: { value: DialCountry; onChange: (c: DialCountry) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const items = useMemo(() => search(query), [query]);

  const reveal = (i: number) => requestAnimationFrame(() => listRef.current?.querySelector(`[data-index="${i}"]`)?.scrollIntoView({ block: "nearest" }));
  const move = (i: number) => {
    const n = Math.max(0, Math.min(items.length - 1, i));
    setActive(n);
    reveal(n);
  };
  const choose = (c: DialCountry) => {
    onChange(c);
    setOpen(false);
  };
  const keys: Record<string, () => void> = {
    ArrowDown: () => move(active + 1),
    ArrowUp: () => move(active - 1),
    Enter: () => items[active] && choose(items[active]),
  };

  return (
    // modal: this also opens inside the callback dialog, whose scroll lock would otherwise stop the list
    <Popover.Root
      modal
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) return;
        setQuery("");
        const i = DIAL_COUNTRIES.findIndex((c) => c.iso2 === value.iso2);
        setActive(i);
        reveal(i);
      }}
    >
      <Popover.Trigger
        type="button"
        aria-label={`Country code: ${value.name} +${value.dial}. Change`}
        className="flex h-full shrink-0 items-center gap-1 rounded-l-xl border-r border-line px-3 text-[15px] text-ink hover:bg-bg"
        data-testid="dial-code"
      >
        +{value.dial}
        <ChevronDown className="h-4 w-4 text-ink-muted" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="z-[70] flex max-h-[min(22rem,var(--radix-popover-content-available-height))] w-[min(320px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_24px_60px_-24px_rgba(14,23,38,0.4)]"
        >
          <div className="border-b border-line p-2">
            <div className="flex h-11 items-center gap-2 rounded-xl bg-bg px-3 ring-1 ring-inset ring-line focus-within:ring-2 focus-within:ring-accent/50">
              <Search className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
              {/* 16px text: smaller makes phones zoom in on focus */}
              <input
                autoFocus
                role="combobox"
                aria-expanded
                aria-controls={listId}
                aria-activedescendant={items[active] ? `${listId}-${items[active].iso2}` : undefined}
                aria-label="Search country or code"
                placeholder="Search country or code"
                autoComplete="off"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                onKeyDown={(e) => {
                  if (!keys[e.key]) return;
                  e.preventDefault();
                  keys[e.key]();
                }}
                className="focus-ring-none h-full min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-ink-muted/70"
                data-testid="dial-search"
              />
            </div>
          </div>
          <ul ref={listRef} id={listId} role="listbox" aria-label="Country codes" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
            {items.map((c, i) => (
              <li
                key={c.iso2}
                id={`${listId}-${c.iso2}`}
                data-index={i}
                role="option"
                aria-selected={c.iso2 === value.iso2}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(c)}
                className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2.5 py-1.5 text-sm", i === active && "bg-accent-soft")}
              >
                {c.flag ? <Flag iso2={c.iso2} /> : <span className="w-5 shrink-0 text-center text-[11px] font-semibold text-ink-muted">{c.iso2}</span>}
                <span className={cn("min-w-0 flex-1 truncate", c.iso2 === value.iso2 && "font-semibold text-accent")}>{c.name}</span>
                <span className="num text-ink-muted">+{c.dial}</span>
                {c.iso2 === value.iso2 && <Check className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />}
              </li>
            ))}
            {items.length === 0 && <li className="px-3 py-6 text-center text-sm text-ink-muted">No country matches &quot;{query}&quot;</li>}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
