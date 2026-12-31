"use client";
import { useContext, useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { OrderDrawer } from "@/components/admin/OrderDrawer";
import { OrderRowContext } from "@/components/admin/orderRowContext";
import { clickTogglesRow } from "@/components/admin/rowClick";
import { cn } from "@/lib/format";

/** Matches duration-300 on the panel; the content unmounts once it has slid shut. */
const CLOSE_MS = 300;

type Props = Omit<React.ComponentProps<"tr">, "onClick"> & {
  orderId: string;
  orderRef: string;
  /** number of columns the drawer spans */
  colSpan: number;
  /** change it to re-read the details of an open drawer */
  refreshKey?: string;
  /** change it to try again if the details could not be loaded */
  retryKey?: number;
  /** the order is leaving the list: close the drawer with it */
  leaving?: boolean;
  /** re-read the list after an action on this order; default: refresh the page's server data */
  onChanged?: () => void;
};

/**
 * Order table row that expands into a details drawer below it. A click on the row toggles it, and
 * <DrawerToggle/> inside the row is the keyboard / screen-reader control. The table's scroll
 * wrapper must be an `@container`: the drawer takes that visible width, so on a phone it can be
 * read without scrolling sideways even though the table itself is wider.
 */
export function OrderRow({
  orderId,
  orderRef,
  colSpan,
  refreshKey = "",
  retryKey = 0,
  leaving = false,
  onChanged,
  className,
  children,
  ...tr
}: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const expanded = open && !leaving;
  // stays mounted while the closing animation runs
  const [mounted, setMounted] = useState(false);
  if (expanded && !mounted) setMounted(true);
  useEffect(() => {
    if (expanded || !mounted) return;
    const t = setTimeout(() => setMounted(false), CLOSE_MS);
    return () => clearTimeout(t);
  }, [expanded, mounted]);
  const toggle = () => setOpen((o) => !o);
  const router = useRouter();
  const [changes, setChanges] = useState(0);
  const changed = () => {
    if (onChanged) return onChanged(); // moves refreshKey if the order changed
    router.refresh();
    setChanges((n) => n + 1);
  };

  return (
    <OrderRowContext.Provider value={{ orderRef, expanded, panelId: mounted ? id : undefined, toggle, changed }}>
      <tr
        {...tr}
        className={cn("cursor-pointer", className)}
        onClick={(e) => {
          const target = e.target as HTMLElement;
          // React also delivers clicks from a dialog opened by a button in this row
          if (!e.currentTarget.contains(target)) return;
          if (clickTogglesRow(target, window.getSelection()?.toString())) toggle();
        }}
      >
        {children}
      </tr>
      {mounted && (
        <tr data-drawer-for={orderRef} className="border-b border-line bg-bg last:border-0">
          <td colSpan={colSpan} className="p-0">
            <div
              id={id}
              role="region"
              aria-label={`Details for order ${orderRef}`}
              inert={!expanded}
              className={cn(
                // 4px: room for the high-value rows' collapsed left border
                "sticky left-0 grid w-[calc(100cqw-4px)] transition-[grid-template-rows,opacity] duration-300 ease-out",
                expanded
                  ? "grid-rows-[1fr] opacity-100 starting:grid-rows-[0fr] starting:opacity-0"
                  : "grid-rows-[0fr] opacity-0",
              )}
            >
              <div className="min-h-0 min-w-0 overflow-hidden">
                <OrderDrawer orderId={orderId} orderRef={orderRef} refreshKey={`${refreshKey}#${changes}`} retryKey={retryKey} />
              </div>
            </div>
          </td>
        </tr>
      )}
    </OrderRowContext.Provider>
  );
}

/** Chevron button for the first cell of an <OrderRow>. */
export function DrawerToggle() {
  const row = useContext(OrderRowContext);
  if (!row) throw new Error("DrawerToggle must be inside an OrderRow");
  return (
    <button
      type="button"
      onClick={row.toggle}
      aria-expanded={row.expanded}
      aria-controls={row.panelId}
      aria-label={`Details for order ${row.orderRef}`}
      title={row.expanded ? "Hide details" : "Show details"}
      className={cn(
        "grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-line bg-surface text-ink-muted transition-colors hover:border-accent/40 hover:text-accent",
        row.expanded && "border-accent/40 bg-accent-soft text-accent",
      )}
    >
      <ChevronDown
        aria-hidden="true"
        className={cn("h-4 w-4 transition-transform duration-300", row.expanded && "rotate-180")}
      />
    </button>
  );
}
