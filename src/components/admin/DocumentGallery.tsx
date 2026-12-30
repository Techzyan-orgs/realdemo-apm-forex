"use client";
/* eslint-disable @next/next/no-img-element -- KYC files are served by a guarded no-store route, not next/image */
import { useState } from "react";
import { Download, FileText, Maximize2 } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Badge } from "@/components/ui/Badge";
import { COMPLIANCE } from "@/config/compliance";
import { cn, formatDate } from "@/lib/format";

export type GalleryDoc = { id: string; type: string; label: string; filename: string; mime: string; sizeBytes: number; sha256: string; superseded: boolean; createdAt: string | null; /** file of an earlier order of this customer */ reused?: { fromRef: string; uploadedAt: string; old: boolean } | null };

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Several files of one type: "2 of 3: Address proof". Number first, as small tiles cut long labels. Replaced files are not counted. */
export function numberedLabels(docs: Pick<GalleryDoc, "id" | "type" | "label" | "superseded">[]): Map<string, string> {
  const current = docs.filter((d) => !d.superseded);
  return new Map(
    docs.map((d) => {
      const same = current.filter((x) => x.type === d.type);
      return [d.id, d.superseded || same.length < 2 ? d.label : `${same.indexOf(d) + 1} of ${same.length}: ${d.label}`];
    }),
  );
}

/** Document tiles with inline preview (image or PDF) and individual downloads. `compact`: small tiles for the order drawer. */
export function DocumentGallery({ orderId, docs: given, compact = false }: { orderId: string; docs: GalleryDoc[]; compact?: boolean }) {
  const labels = numberedLabels(given);
  const docs = given.map((d) => ({ ...d, label: labels.get(d.id)! }));
  const [preview, setPreview] = useState<GalleryDoc | null>(null);
  const url = (d: GalleryDoc, inline: boolean) => `/api/admin/orders/${orderId}/documents/${d.id}${inline ? "?inline=1" : ""}`;
  if (!docs.length) return <p className={cn("rounded-xl border border-dashed border-line px-4 text-center text-ink-muted", compact ? "py-4" : "py-8 text-sm")}>No documents uploaded.</p>;
  return (
    <>
      <ul className={cn("grid", compact ? "grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2" : "grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-4")}>
        {docs.map((d) => (
          <li key={d.id} className={cn("flex flex-col overflow-hidden rounded-xl border border-line bg-surface", d.superseded && "opacity-60")} data-doc-type={d.type}>
            <button type="button" onClick={() => setPreview(d)} className={cn("group relative bg-bg", compact ? "h-28" : "aspect-[4/3]")} aria-label={`Preview ${d.label}`}>
              {d.mime.startsWith("image/") ? (
                <img src={url(d, true)} alt={d.label} loading="lazy" className="h-full w-full object-contain" />
              ) : (
                <span className="flex h-full flex-col items-center justify-center gap-2 text-ink-muted">
                  <FileText className="h-10 w-10" />
                  <span className="text-xs">PDF document</span>
                </span>
              )}
              <span className="absolute right-2 top-2 rounded-lg bg-surface/90 p-1.5 opacity-0 shadow transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                <Maximize2 className="h-4 w-4" />
              </span>
            </button>
            <div className={cn("flex items-start gap-2 border-t border-line", compact ? "p-2" : "flex-wrap p-3")}>
              {/* on a phone the button moves below the name */}
              <div className={cn("flex-1", compact ? "min-w-0" : "min-w-28")}>
                <p className={cn("font-medium leading-snug", compact ? "line-clamp-2 text-xs" : "text-sm")} title={compact ? d.label : undefined}>{d.label}</p>
                <p className="truncate text-xs text-ink-muted" title={d.filename}>{d.filename} · {kb(d.sizeBytes)}</p>
                {d.reused && (
                  <p className="mt-0.5 text-[11px] leading-snug text-warn" data-testid="doc-reused">
                    Reused from <span className="num">{d.reused.fromRef}</span>, uploaded {formatDate(d.reused.uploadedAt)}
                    {d.reused.old && !d.superseded && <strong className="block text-danger">More than {COMPLIANCE.kyc.addressProofMonths} months old</strong>}
                  </p>
                )}
                {!compact && <p className="truncate font-mono text-[10px] text-ink-muted" title={`SHA-256 ${d.sha256}`}>sha256 {d.sha256.slice(0, 16)}…</p>}
                {d.superseded && <Badge className="mt-1">Superseded</Badge>}
              </div>
              <a href={url(d, false)} download className={cn("inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg border border-line text-xs font-medium hover:border-ink/30", compact ? "w-8" : "px-2.5")} aria-label={`Download ${d.label}`} title={compact ? "Download" : undefined}>
                <Download className="h-3.5 w-3.5" /> {!compact && "Download"}
              </a>
            </div>
          </li>
        ))}
      </ul>
      <Modal open={!!preview} onOpenChange={(o) => !o && setPreview(null)} title={preview?.label ?? ""} description={preview?.filename} size="lg" className="sm:!max-w-4xl">
        {preview && (
          <div className="flex h-[70vh] items-center justify-center bg-bg p-3">
            {preview.mime.startsWith("image/") ? (
              <img src={url(preview, true)} alt={preview.label} className="max-h-full max-w-full object-contain" />
            ) : (
              <iframe src={url(preview, true)} title={preview.label} className="h-full w-full rounded-lg border border-line bg-white" />
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
