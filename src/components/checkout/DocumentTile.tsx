"use client";
/* eslint-disable @next/next/no-img-element */
import { CheckCircle2, FileText, Loader2, Plus, RefreshCw, Trash2, UploadCloud } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { cn, formatDate } from "@/lib/format";
import { isPdf, pickedFileError, prepareImage, PrepareError } from "@/lib/prepareImage";
import { usePdfPicker } from "./usePdfPicker";

const ACCEPT = ".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf";

/** One picked file: preview, name (truncated, whatever its length), size and its own actions. */
function FileRow({ file, label, onRemove, onReplace }: { file: File; label: string; onRemove: () => void; onReplace?: () => void }) {
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!file.type.startsWith("image/")) return;
    const url = URL.createObjectURL(file);
    const t = setTimeout(() => setPreview(url), 0);
    return () => {
      clearTimeout(t);
      URL.revokeObjectURL(url);
    };
  }, [file]);

  return (
    <li className="flex min-w-0 items-center gap-3">
      <span className="grid h-16 w-20 shrink-0 place-items-center overflow-hidden rounded-xl bg-bg ring-1 ring-line">
        {preview ? <img src={preview} alt="" className="h-full w-full object-cover" /> : <FileText className="h-7 w-7 text-ink-muted" aria-hidden="true" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1 text-sm font-medium text-ink">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
          <span className="truncate" title={file.name}>
            {file.name}
          </span>
        </p>
        <p className="num text-xs text-ink-muted">{(file.size / 1024).toFixed(0)} KB</p>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {onReplace && (
            <button type="button" onClick={onReplace} className="inline-flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-xs font-medium hover:border-ink/30">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Replace
            </button>
          )}
          <button
            type="button"
            onClick={onRemove}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-danger hover:bg-danger/10"
            aria-label={`Remove ${file.name} from ${label}`}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Remove
          </button>
        </div>
      </div>
    </li>
  );
}

/** Drag-drop upload tile for one document type: one file, or up to `maxFiles` with add and remove for each. */
export function DocumentTile({
  code,
  label,
  hint,
  required,
  files,
  maxFiles,
  onFiles,
  error,
  onFileCount = 0,
  saved,
  againReason,
}: {
  code: string;
  label: string;
  hint?: string;
  required: boolean;
  files: File[];
  maxFiles: number;
  onFiles: (files: File[]) => void;
  error?: string;
  /** copies of this type already on file (re-submission / staff entry); new files replace all of them */
  onFileCount?: number;
  /** returning customer: stored documents that will be used unless a new file is added here */
  saved?: { names: string[]; uploadedOn: string; check?: string; onDrop: () => void } | null;
  /** why a stored document cannot be used any more */
  againReason?: string | null;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  /** files still being prepared must be added to the newest list, not the one of this render */
  const latest = useRef(files);
  useEffect(() => {
    latest.current = files;
  }, [files]);
  const [drag, setDrag] = useState(false);
  const [localErr, setLocalErr] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const pdf = usePdfPicker(label);
  const multi = maxFiles > 1;
  const full = multi && files.length >= maxFiles;

  /** Photos are made small and PDFs become one picture per page, one file after the other to spare phones. */
  const take = async (picked: File[]) => {
    if (!picked.length || working) return;
    setLocalErr(null);
    setWorking(true);
    let problem: string | null = null;
    const list = multi ? picked : picked.slice(0, 1);
    try {
      for (const p of list) {
        const which = list.length > 1 ? `${p.name}: ` : "";
        const room = multi ? maxFiles - latest.current.length : 1;
        if (room < 1) {
          problem ??= `Only ${maxFiles} files can be added here. The others were left out.`;
          break;
        }
        const refused = pickedFileError(p);
        if (refused) {
          problem ??= which + refused;
          continue;
        }
        try {
          const made = isPdf(p) ? await pdf.pick(p, room) : [await prepareImage(p)];
          if (!made) continue;
          latest.current = multi ? [...latest.current, ...made] : made;
          onFiles(latest.current);
        } catch (e) {
          problem ??= which + (e instanceof PrepareError ? e.message : "This file could not be added. Take a photo of the page and add that.");
        }
      }
    } finally {
      setWorking(false);
      setLocalErr(problem);
    }
  };
  const removeAt = (i: number) => {
    setLocalErr(null);
    latest.current = files.filter((_, n) => n !== i);
    onFiles(latest.current);
  };
  const shownError = localErr ?? error;
  const browse = () => input.current?.click();
  const onFileText = onFileCount === 1 ? "1 file on file" : `${onFileCount} files on file`;

  return (
    <div className="min-w-0" data-testid={`doc-${code}`} data-required={required ? "true" : "false"} id={`doc-${code}`}>
      <div className="mb-1.5 flex items-start justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
          {required ? (
            <span className="ml-0.5 text-danger" aria-hidden="true" data-required-marker>
              *
            </span>
          ) : (
            <span className="ml-1.5 text-xs font-normal text-ink-muted">(optional)</span>
          )}
        </label>
      </div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void take([...e.dataTransfer.files]);
        }}
        className={cn(
          "relative flex min-h-[112px] flex-col justify-center gap-3 rounded-2xl border border-dashed p-3 transition",
          drag ? "border-accent bg-accent-soft" : files.length ? "border-line bg-surface" : "border-line bg-bg hover:border-ink/25",
          shownError && "border-danger/50 bg-danger/5",
        )}
      >
        <input
          ref={input}
          id={id}
          type="file"
          accept={ACCEPT}
          multiple={multi}
          className="sr-only"
          data-testid={`doc-input-${code}`}
          aria-invalid={!!shownError}
          aria-describedby={`${id}-msg`}
          onChange={(e) => {
            void take([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        {working && (
          <p role="status" className="flex items-center gap-2 text-sm text-ink-muted" data-testid={`doc-working-${code}`}>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Preparing your file…
          </p>
        )}
        {files.length > 0 ? (
          <>
            <ul className="min-w-0 space-y-3">
              {files.map((f, i) => (
                // the same photo can be picked twice, so the position is part of the key
                <FileRow key={`${i}-${f.name}-${f.lastModified}`} file={f} label={label} onRemove={() => removeAt(i)} onReplace={multi ? undefined : browse} />
              ))}
            </ul>
            {multi && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {!full && (
                  <button type="button" onClick={browse} className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium hover:border-ink/30" data-testid={`doc-add-${code}`}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add another file
                  </button>
                )}
                <span className="num text-xs text-ink-muted">
                  {files.length} of {maxFiles} files
                </span>
              </div>
            )}
            {saved && (
              <p className="text-xs text-ink-muted" data-testid={`doc-replaces-${code}`}>
                {multi ? "These are used instead of your saved ones. Add every file you want us to use." : "This is used instead of your saved one."}
              </p>
            )}
            {onFileCount > 0 && (
              <p className="text-xs text-ink-muted" data-testid={`doc-replaces-${code}`}>
                {multi ? `These replace the ${onFileText}. Add every file you want us to use.` : `This replaces the ${onFileText}.`}
              </p>
            )}
          </>
        ) : saved ? (
          <div className="flex min-w-0 items-start gap-3" data-testid={`doc-saved-${code}`}>
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-ink">On file, uploaded on {formatDate(saved.uploadedOn)}</p>
              {saved.names.map((n, i) => (
                <p key={`${i}-${n}`} className="truncate text-xs text-ink-muted" title={n}>
                  {n}
                </p>
              ))}
              {saved.check && <p className="mt-1.5 rounded-lg bg-warn-soft p-2 text-xs text-ink">{saved.check}</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={browse} className="inline-flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-xs font-medium hover:border-ink/30">
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Replace
                </button>
                {!required && (
                  <button type="button" onClick={saved.onDrop} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-danger hover:bg-danger/10">
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Do not use
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <button type="button" onClick={browse} className="flex w-full items-center gap-3 text-left">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-surface text-accent ring-1 ring-line">
              <UploadCloud className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-medium text-ink">{onFileCount ? `${onFileText} - upload to replace` : "Drag & drop or browse"}</span>
              <span className="block text-xs text-ink-muted">JPG, PNG, WEBP or PDF · {multi ? `up to ${maxFiles} pages` : "one page"}</span>
            </span>
          </button>
        )}
      </div>
      {againReason && !files.length && (
        <p className="mt-1 text-xs font-medium text-warn" data-testid={`doc-again-${code}`}>
          {againReason}
        </p>
      )}
      <p id={`${id}-msg`} aria-live="polite" className={cn("mt-1 text-xs [overflow-wrap:anywhere]", shownError ? "text-danger" : "text-ink-muted", !shownError && !hint && "sr-only")}>
        {shownError ?? hint ?? ""}
      </p>
      {pdf.dialog}
    </div>
  );
}
