"use client";
import { Search } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { inputClass } from "@/components/ui/Field";
import { Flag } from "@/components/ui/Flag";
import { searchOptions, type PickerOption } from "@/lib/currencyPicker";
import { cn } from "@/lib/format";

/** Search box with its list below it, in the page flow: a floating list cannot be scrolled inside a dialog. */
export function SearchPicker({
  id,
  label,
  placeholder,
  options,
  onPick,
  keepOpen = false,
  describedBy,
  autoFocus,
  testId,
}: {
  id?: string;
  label: string;
  placeholder: string;
  options: PickerOption[];
  onPick: (o: PickerOption) => void;
  /** stay open to pick several */
  keepOpen?: boolean;
  describedBy?: string;
  autoFocus?: boolean;
  testId?: string;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const list = useRef<HTMLUListElement>(null);
  const found = useMemo(() => searchOptions(options, query), [options, query]);
  const at = Math.min(active, found.length - 1);

  const move = (to: number) => {
    setActive(to);
    list.current?.querySelector(`[data-index="${to}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const pick = (o: PickerOption | undefined) => {
    if (!o || o.blocked) return;
    onPick(o);
    setQuery("");
    setActive(0);
    if (!keepOpen) setOpen(false);
  };

  return (
    <div onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
        <input
          id={id}
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && found[at] ? `${listId}-${found[at].key}` : undefined}
          aria-describedby={describedBy}
          autoComplete="off"
          autoFocus={autoFocus}
          placeholder={placeholder}
          data-testid={testId}
          className={cn(inputClass, "pl-9")}
          value={query}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (!open) setOpen(true);
              else move(Math.max(0, Math.min(found.length - 1, at + (e.key === "ArrowDown" ? 1 : -1))));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (open) pick(found[at]);
            } else if (e.key === "Escape" && open) {
              e.stopPropagation(); // closes the list, not the dialog around it
              e.nativeEvent.stopImmediatePropagation();
              setOpen(false);
            }
          }}
        />
      </div>
      {open && (
        <ul ref={list} id={listId} role="listbox" aria-label={label} className="mt-1 max-h-60 overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-1">
          {found.map((o, i) => (
            <li
              key={o.key}
              id={`${listId}-${o.key}`}
              data-index={i}
              role="option"
              aria-selected={i === at}
              aria-disabled={!!o.blocked}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(o)}
              className={cn("flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm", o.blocked ? "cursor-not-allowed text-ink-muted" : "cursor-pointer", i === at && "bg-accent-soft")}
            >
              <Flag iso2={o.flag} className={o.blocked && "opacity-50"} />
              <span className="min-w-0 flex-1">{o.label}</span>
              {o.blocked && <span className="shrink-0 text-xs">{o.blocked}</span>}
            </li>
          ))}
          {!found.length && <li className="px-3 py-5 text-center text-sm text-ink-muted">Nothing matches “{query}”</li>}
        </ul>
      )}
    </div>
  );
}
